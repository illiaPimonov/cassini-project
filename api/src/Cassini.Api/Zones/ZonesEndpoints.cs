using System.Text.Json;
using Cassini.Api.Data;
using Microsoft.EntityFrameworkCore;
using NetTopologySuite.Geometries;
using Npgsql;

namespace Cassini.Api.Zones;

public static class ZonesEndpoints
{
    public const string GeoJsonContentType = "application/geo+json";

    public static IEndpointRouteBuilder MapZones(this IEndpointRouteBuilder app)
    {
        var zones = app.MapGroup("/zones");
        zones.MapGet("", ListAsync);
        zones.MapPost("", CreateAsync);
        zones.MapGet("{id:guid}", GetAsync);
        zones.MapGet("{id:guid}/observations", ListObservationsAsync);
        return app;
    }

    private static IResult BadRequest(string detail) =>
        Results.Problem(detail: detail, statusCode: StatusCodes.Status400BadRequest);

    private static async Task<IResult> ListAsync(
        string? bbox, string? status, string? sort, CassiniDbContext db, CancellationToken ct)
    {
        if (!Bbox.TryParse(bbox, out var window, out var bboxError))
            return BadRequest(bboxError);
        if (status is not null && !ZoneRules.IsValidStatus(status))
            return BadRequest($"Unknown status. Allowed: {string.Join(", ", ZoneRules.Statuses)}.");
        if (!ZoneRules.TryParseSort(sort, out var order))
            return BadRequest("Unknown sort. Allowed: newest, oldest.");

        var envelope = window.ToPolygon();
        var query = db.Zones.AsNoTracking().Where(z => z.Geometry.Intersects(envelope));
        if (status is not null)
            query = query.Where(z => z.Status == status);
        query = order == ZoneSort.Newest
            ? query.OrderByDescending(z => z.ObservedAt).ThenBy(z => z.Id)
            : query.OrderBy(z => z.ObservedAt).ThenBy(z => z.Id);

        var rows = await query.Take(ZoneRules.MaxFeatures + 1).ToListAsync(ct);
        var truncated = rows.Count > ZoneRules.MaxFeatures;
        var features = rows.Take(ZoneRules.MaxFeatures).Select(ZoneFeature.From).ToList();

        return Results.Json(new ZoneFeatureCollection(features, truncated), contentType: GeoJsonContentType);
    }

    private static async Task<IResult> GetAsync(Guid id, CassiniDbContext db, CancellationToken ct)
    {
        var zone = await db.Zones.AsNoTracking().Include(z => z.Reviews).SingleOrDefaultAsync(z => z.Id == id, ct);
        return zone is null
            ? Results.Problem(detail: $"Zone {id} not found.", statusCode: StatusCodes.Status404NotFound)
            : Results.Json(ZoneDetail.From(zone), contentType: GeoJsonContentType);
    }

    private static async Task<IResult> ListObservationsAsync(Guid id, CassiniDbContext db, CancellationToken ct)
    {
        if (!await db.Zones.AnyAsync(z => z.Id == id, ct))
            return Results.Problem(detail: $"Zone {id} not found.", statusCode: StatusCodes.Status404NotFound);

        var rows = await (
            from e in db.FieldEvents.AsNoTracking()
            where e.ZoneId == id
            join o in db.Observations on e.Id equals o.FieldEventId
            where o.SensorType == 0
            join r in db.RawMessages on o.RawMessageId equals r.Id
            join a in db.AcousticDetails on o.Id equals a.ObservationId into acoustics
            from a in acoustics.DefaultIfEmpty()
            orderby o.IntervalStart descending, o.Id
            select new
            {
                o.Id, ObservedAt = o.IntervalStart, r.SourceSystem, r.Simulated,
                ImpulseType = a == null ? null : a.ImpulseTypeName,
            }).ToListAsync(ct);

        return Results.Ok(rows.Select(row => new ZoneObservation(
            row.Id, row.ObservedAt, row.ImpulseType ?? "Acoustic",
            row.SourceSystem, row.Simulated)));
    }

    private static async Task<IResult> CreateAsync(
        CreateZoneRequest request, CassiniDbContext db, HttpResponse response, CancellationToken ct)
    {
        if (request.Id == Guid.Empty)
            return BadRequest("id must be a non-empty UUID when given.");
        if (request.Bbox is not null && request.Geometry is not null)
            return BadRequest("bbox and geometry exclude each other; send one of them.");

        Polygon geometry;
        if (request.Geometry is { } geoJson)
        {
            if (!ZoneGeometry.TryParse(geoJson, out geometry, out var geometryError))
                return BadRequest(geometryError);
        }
        else
        {
            if (!Bbox.TryCreate(request.Bbox, out var rectangle, out var bboxError))
                return BadRequest(bboxError);
            geometry = rectangle.ToPolygon();
        }

        if (!ZoneRules.IsValidKind(request.Kind))
            return BadRequest($"Unknown kind. Allowed: {string.Join(", ", ZoneRules.Kinds)}.");
        if (!IsoTime.TryParse(request.ObservedAt, out var parsedAt))
            return BadRequest("observedAt must be ISO 8601 with a time zone, e.g. 2026-03-01T10:00:00Z.");
        if (!ZoneRules.IsValidHypothesis(request.Hypothesis))
            return BadRequest($"hypothesis is required (up to {ZoneRules.MaxHypothesisLength} characters).");
        if (!ProvenanceJson.TryRead(request.Provenance, out var provenance, out var provenanceError))
            return BadRequest(provenanceError);

        var zone = new Zone
        {
            Id = request.Id ?? Guid.NewGuid(),
            Kind = request.Kind!,
            Geometry = geometry,
            Hypothesis = request.Hypothesis!.Trim(),
            ObservedAt = IsoTime.TruncateToMicroseconds(parsedAt),
            Status = ZoneRules.InitialStatus,
            Version = ZoneRules.InitialVersion,
            IsDemo = false,
            Provenance = provenance,
        };

        if (request.Id is null || !await db.Zones.AnyAsync(z => z.Id == zone.Id, ct))
        {
            db.Zones.Add(zone);
            try
            {
                await db.SaveChangesAsync(ct);
                response.Headers.Location = $"/zones/{zone.Id}";
                return Results.Json(ZoneFeature.From(zone), contentType: GeoJsonContentType,
                    statusCode: StatusCodes.Status201Created);
            }
            catch (DbUpdateException ex) when (request.Id is not null &&
                                               ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                // Created concurrently by an identical or conflicting request; compare below.
                db.ChangeTracker.Clear();
            }
        }

        // A repeated create (e.g. a demo re-run) is safe; reusing the id for other content is not.
        var existing = await db.Zones.AsNoTracking().SingleAsync(z => z.Id == zone.Id, ct);
        var sameProvenance = await db.Database.SqlQuery<bool>(
            $"SELECT provenance IS NOT DISTINCT FROM {provenance}::jsonb AS \"Value\" FROM zones WHERE id = {zone.Id}")
            .SingleAsync(ct);
        if (existing.Kind != zone.Kind || existing.Hypothesis != zone.Hypothesis || existing.ObservedAt != zone.ObservedAt ||
            !existing.Geometry.EqualsExact(zone.Geometry) || !sameProvenance)
            return Results.Problem(detail: $"Zone {zone.Id} already exists with different content.",
                statusCode: StatusCodes.Status409Conflict);
        return Results.Json(ZoneFeature.From(existing), contentType: GeoJsonContentType);
    }
}

public sealed record CreateZoneRequest(
    double[]? Bbox, string? Kind, string? ObservedAt, string? Hypothesis,
    Guid? Id = null, JsonElement? Geometry = null, JsonElement? Provenance = null);

public sealed record ZoneObservation(Guid Id, DateTimeOffset ObservedAt, string SoundType, string SourceSystem, bool Simulated);
