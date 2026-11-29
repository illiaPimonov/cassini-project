using System.Text.Json;
using Cassini.Api.Data;
using Microsoft.EntityFrameworkCore;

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
                DemoPayload = r.Simulated && r.SourceSystem == "cassini-ecology-demo" ? r.RawPayload : null,
            }).ToListAsync(ct);

        return Results.Ok(rows.Select(row => new ZoneObservation(
            row.Id, row.ObservedAt, DemoLabel(row.DemoPayload) ?? row.ImpulseType ?? "Acoustic",
            row.SourceSystem, row.Simulated)));
    }

    private static string? DemoLabel(string? payload)
    {
        if (payload is null)
            return null;

        using var document = JsonDocument.Parse(payload);
        return document.RootElement.ValueKind == JsonValueKind.Object &&
               document.RootElement.TryGetProperty("label", out var label) &&
               label.ValueKind == JsonValueKind.String
            ? label.GetString()
            : null;
    }

    private static async Task<IResult> CreateAsync(
        CreateZoneRequest request, CassiniDbContext db, HttpResponse response, CancellationToken ct)
    {
        if (!Bbox.TryCreate(request.Bbox, out var rectangle, out var bboxError))
            return BadRequest(bboxError);
        if (!ZoneRules.IsValidKind(request.Kind))
            return BadRequest($"Unknown kind. Allowed: {string.Join(", ", ZoneRules.Kinds)}.");
        if (!IsoTime.TryParse(request.ObservedAt, out var observedAt))
            return BadRequest("observedAt must be ISO 8601 with a time zone, e.g. 2026-03-01T10:00:00Z.");
        if (!ZoneRules.IsValidHypothesis(request.Hypothesis))
            return BadRequest($"hypothesis is required (up to {ZoneRules.MaxHypothesisLength} characters).");

        var zone = new Zone
        {
            Id = Guid.NewGuid(),
            Kind = request.Kind!,
            Geometry = rectangle.ToPolygon(),
            Hypothesis = request.Hypothesis!.Trim(),
            ObservedAt = observedAt,
            Status = ZoneRules.InitialStatus,
            Version = ZoneRules.InitialVersion,
            IsDemo = false,
        };
        db.Zones.Add(zone);
        await db.SaveChangesAsync(ct);

        response.Headers.Location = $"/zones/{zone.Id}";
        return Results.Json(ZoneFeature.From(zone), contentType: GeoJsonContentType,
            statusCode: StatusCodes.Status201Created);
    }
}

public sealed record CreateZoneRequest(double[]? Bbox, string? Kind, string? ObservedAt, string? Hypothesis);

public sealed record ZoneObservation(Guid Id, DateTimeOffset ObservedAt, string SoundType, string SourceSystem, bool Simulated);
