using System.Text.Json;
using Cassini.Api.Data;
using Cassini.Api.Ingest;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Cassini.Api.Events;

public sealed record IntervalDto(DateTimeOffset StartAt, DateTimeOffset EndAt, int Seconds);

public sealed record ObservationSummary(
    Guid Id, Guid RawMessageId, Guid? EventId, bool Simulated, string SourceSystem, string DeviceExternalId,
    string PayloadFormat, string DecodeStatus, string DecoderVersion, string SensorTypeName, IntervalDto Interval,
    DateTimeOffset PlatformAt, string? ImpulseTypeName, int ImpulseCount)
{
    public string Href => $"/observations/{Id}";
}

public sealed record ObservationPage(IReadOnlyList<ObservationSummary> Items, string? NextCursor);

public sealed record RawMessageDto(
    Guid Id, string SourceSystem, string DeviceExternalId, string Asset, DateTimeOffset PlatformAt, DateTimeOffset ReceivedAt,
    bool Simulated, string PayloadFormat, string DecodeStatus, string? DecodeError, string? DecoderVersion, JsonElement RawPayload);

public sealed record ImpulseDto(
    int Seq, int PeakOffsetMs, DateTimeOffset PeakAt, int PeakLevel, int? DurationMs, int? DurationMaxMs, int? AttackMs,
    int? DecayMs, double? DominantFreqHz, int? LowShare, int? MidShare, int? HighShare);

public sealed record ObservationDetail(
    Guid Id, Guid? EventId, string DecoderVersion, int SensorType, string SensorTypeName, string PayloadHex,
    DateTimeOffset MessageAt, int StartTimeMs, IntervalDto Interval, int? TemplateId, string? TemplateDataHex,
    JsonElement Warnings, JsonElement Codes, JsonElement Kineis, AcousticFeatures? Acoustic, IReadOnlyList<ImpulseDto> Impulses,
    RawMessageDto RawMessage, DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt, ObservationAnalysisDto? Analysis);

/// <summary>Current external analysis result; status ok | failed | stale (stale = computed from an older decoding).</summary>
public sealed record ObservationAnalysisDto(
    int AnalyzerVersion, string Status, string? ErrorCode, AnalysisFeatures? Features, string DecoderVersion, DateTimeOffset UpdatedAt);

public sealed record ZoneSummary(Guid Id, string Kind, string Status, string Hypothesis, bool IsDemo, int Version)
{
    public string Href => $"/zones/{Id}";
}

public sealed record EventCard(
    Guid Id, string Title, DateTimeOffset OccurredAt, string? Note, DateTimeOffset CreatedAt, ZoneSummary? Zone,
    IReadOnlyList<ObservationSummary> Observations);

public sealed record LinkResult(Guid EventId, Guid ObservationId, bool Changed);

/// <summary>An event; with a zone it is that zone's incident (one per zone), with the zone kind for the incident list.</summary>
public sealed record EventListItem(
    Guid Id, string Title, DateTimeOffset OccurredAt, Guid? ZoneId, DateTimeOffset CreatedAt, int ObservationCount, string? ZoneKind)
{
    public string Href => $"/events/{Id}";
}

public static class EventsEndpoints
{
    public static IEndpointRouteBuilder MapEvents(this IEndpointRouteBuilder app)
    {
        app.MapPost("/events", CreateEventAsync);
        app.MapGet("/events", ListEventsAsync);
        app.MapGet("/events/{id:guid}", GetEventAsync);
        app.MapPut("/events/{id:guid}/observations/{observationId:guid}", LinkAsync);
        app.MapGet("/observations", ListObservationsAsync);
        app.MapGet("/observations/{id:guid}", GetObservationAsync);
        return app;
    }

    private static IResult Problem(int status, string detail) => Results.Problem(detail: detail, statusCode: status);

    // ---------- events ----------

    private static async Task<IResult> CreateEventAsync(CreateEventRequest request, CassiniDbContext db, CancellationToken ct)
    {
        if (!EventRules.TryValidate(request, out var valid, out var error))
            return Problem(StatusCodes.Status400BadRequest, error);
        if (valid.ZoneId is { } zoneId && !await db.Zones.AnyAsync(z => z.Id == zoneId, ct))
            return Problem(StatusCodes.Status400BadRequest, $"Zone {zoneId} does not exist.");

        var entity = new FieldEvent
        {
            Id = valid.Id ?? Guid.NewGuid(), ZoneId = valid.ZoneId, Title = valid.Title, OccurredAt = valid.OccurredAt,
            Note = valid.Note, CreatedAt = IsoTime.TruncateToMicroseconds(DateTimeOffset.UtcNow),
        };
        if (valid.Id is null || !await db.FieldEvents.AnyAsync(f => f.Id == entity.Id, ct))
        {
            if (await ZoneIncidentConflictAsync(db, entity, ct) is { } taken)
                return taken;
            db.FieldEvents.Add(entity);
            try
            {
                await db.SaveChangesAsync(ct);
                return Results.Created($"/events/{entity.Id}", await LoadCardAsync(db, entity.Id, ct));
            }
            catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } pg)
            {
                // Created concurrently: the same id (compare below) or another incident of the same zone (409).
                db.ChangeTracker.Clear();
                if (pg.ConstraintName == ZoneIncidentIndex && await ZoneIncidentConflictAsync(db, entity, ct) is { } raced)
                    return raced;
                if (valid.Id is null)
                    throw;
            }
        }

        // A repeated create (e.g. a demo re-run) is safe; reusing the id for other content is not.
        var existing = await db.FieldEvents.AsNoTracking().SingleAsync(f => f.Id == entity.Id, ct);
        if (existing.Title != entity.Title || existing.OccurredAt != entity.OccurredAt || existing.ZoneId != entity.ZoneId ||
            existing.Note != entity.Note)
            return Problem(StatusCodes.Status409Conflict, $"Event {entity.Id} already exists with different content.");
        return Results.Ok(await LoadCardAsync(db, entity.Id, ct));
    }

    /// <summary>Unique index of ingest.field_events(zone_id): a zone has at most one incident.</summary>
    private const string ZoneIncidentIndex = "ix_field_events_zone_id";

    /// <summary>409 when the zone of <paramref name="candidate"/> already has an incident with another id.</summary>
    private static async Task<IResult?> ZoneIncidentConflictAsync(CassiniDbContext db, FieldEvent candidate, CancellationToken ct)
    {
        if (candidate.ZoneId is not { } zoneId)
            return null;
        var existing = await db.FieldEvents.AsNoTracking().Where(f => f.ZoneId == zoneId && f.Id != candidate.Id)
            .Select(f => (Guid?)f.Id).FirstOrDefaultAsync(ct);
        return existing is { } other
            ? Problem(StatusCodes.Status409Conflict, $"Zone {zoneId} already has incident {other}; a zone has one incident.")
            : null;
    }

    public const int MaxEvents = 200;

    /// <summary>Newest test events first, for choosing where to link an observation.</summary>
    private static async Task<IResult> ListEventsAsync(CassiniDbContext db, CancellationToken ct) =>
        Results.Ok(await db.FieldEvents.AsNoTracking()
            .OrderByDescending(e => e.CreatedAt).ThenByDescending(e => e.Id)
            .Take(MaxEvents)
            .Select(e => new EventListItem(e.Id, e.Title, e.OccurredAt, e.ZoneId, e.CreatedAt,
                db.Observations.Count(o => o.FieldEventId == e.Id),
                db.Zones.Where(z => z.Id == e.ZoneId).Select(z => z.Kind).FirstOrDefault()))
            .ToListAsync(ct));

    private static async Task<IResult> GetEventAsync(Guid id, CassiniDbContext db, CancellationToken ct) =>
        await LoadCardAsync(db, id, ct) is { } card ? Results.Ok(card) : EventNotFound(id);

    private static IResult EventNotFound(Guid id) => Problem(StatusCodes.Status404NotFound, $"Event {id} not found.");

    private static IResult ObservationNotFound(Guid id) => Problem(StatusCodes.Status404NotFound, $"Observation {id} not found.");

    private static async Task<EventCard?> LoadCardAsync(CassiniDbContext db, Guid id, CancellationToken ct)
    {
        var e = await db.FieldEvents.AsNoTracking().SingleOrDefaultAsync(f => f.Id == id, ct);
        if (e is null)
            return null;
        var zone = e.ZoneId is { } zoneId
            ? await db.Zones.AsNoTracking().Where(z => z.Id == zoneId)
                .Select(z => new ZoneSummary(z.Id, z.Kind, z.Status, z.Hypothesis, z.IsDemo, z.Version))
                .SingleOrDefaultAsync(ct)
            : null;
        var observations = await Summaries(db, db.Observations.Where(o => o.FieldEventId == id))
            .ToListAsync(ct);
        observations = observations.OrderBy(o => o.Interval.StartAt).ThenBy(o => o.Id).ToList();
        return new EventCard(e.Id, e.Title, e.OccurredAt, e.Note, e.CreatedAt, zone, observations);
    }

    private sealed record LockedObservation(Guid Id, Guid? FieldEventId);

    private static async Task<IResult> LinkAsync(Guid id, Guid observationId, CassiniDbContext db, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        if (!await db.FieldEvents.AnyAsync(f => f.Id == id, ct))
            return EventNotFound(id);

        // The row lock serializes concurrent links of the same observation.
        var rows = await db.Database.SqlQuery<LockedObservation>(
            $"SELECT id, field_event_id FROM ingest.observations WHERE id = {observationId} FOR UPDATE").ToListAsync(ct);
        if (rows.Count == 0)
            return ObservationNotFound(observationId);

        switch (EventRules.DecideLink(rows[0].FieldEventId, id))
        {
            case LinkDecision.Unchanged:
                await tx.RollbackAsync(ct);
                return Results.Ok(new LinkResult(id, observationId, Changed: false));
            case LinkDecision.Conflict:
                await tx.RollbackAsync(ct);
                return Problem(StatusCodes.Status409Conflict,
                    $"Observation {observationId} is already linked to event {rows[0].FieldEventId}.");
        }

        await db.Observations.Where(o => o.Id == observationId)
            .ExecuteUpdateAsync(s => s.SetProperty(o => o.FieldEventId, id), ct);
        await tx.CommitAsync(ct);
        return Results.Ok(new LinkResult(id, observationId, Changed: true));
    }

    // ---------- observations ----------

    /// <summary>Projects observations to list items; filter <paramref name="source"/> before projecting.</summary>
    private static IQueryable<ObservationSummary> Summaries(CassiniDbContext db, IQueryable<Observation> source) =>
        from o in source.AsNoTracking()
        join r in db.RawMessages on o.RawMessageId equals r.Id
        join a in db.AcousticDetails on o.Id equals a.ObservationId into acoustic
        from a in acoustic.DefaultIfEmpty()
        select new ObservationSummary(
            o.Id, r.Id, o.FieldEventId, r.Simulated, r.SourceSystem, r.ExternalDeviceId, r.PayloadFormat, r.DecodeStatus,
            o.DecoderVersion, o.SensorTypeName, new IntervalDto(o.IntervalStart, o.IntervalEnd, o.IntervalSeconds),
            r.PlatformAt, a == null ? null : a.ImpulseTypeName, db.Impulses.Count(i => i.ObservationId == o.Id));

    private static async Task<IResult> ListObservationsAsync(
        string? simulated, string? eventId, string? unlinked, string? limit, string? cursor, CassiniDbContext db, CancellationToken ct)
    {
        if (!ObservationQuery.TryParse(simulated, eventId, unlinked, limit, cursor, out var q, out var error))
            return Problem(StatusCodes.Status400BadRequest, error);

        // Keyset page in SQL (row comparison on (interval_start, id)), newest first.
        var afterAt = q.After?.IntervalStart;
        var afterId = q.After?.Id;
        var ids = await db.Database.SqlQuery<Guid>($"""
            SELECT o.id AS "Value"
            FROM ingest.observations o JOIN ingest.raw_messages r ON r.id = o.raw_message_id
            WHERE ({q.Simulated}::boolean IS NULL OR r.simulated = {q.Simulated})
              AND ({q.EventId}::uuid IS NULL OR o.field_event_id = {q.EventId})
              AND (NOT {q.Unlinked} OR o.field_event_id IS NULL)
              AND ({afterAt}::timestamptz IS NULL OR (o.interval_start, o.id) < ({afterAt}::timestamptz, {afterId}::uuid))
            ORDER BY o.interval_start DESC, o.id DESC
            LIMIT {q.Limit + 1}
            """).ToListAsync(ct);

        var page = ids.Take(q.Limit).ToList();
        var byId = (await Summaries(db, db.Observations.Where(o => page.Contains(o.Id))).ToListAsync(ct)).ToDictionary(o => o.Id);
        var items = page.Select(i => byId[i]).ToList();
        var next = ids.Count > q.Limit ? ObservationCursor.Encode(items[^1].Interval.StartAt, items[^1].Id) : null;
        return Results.Ok(new ObservationPage(items, next));
    }

    private static async Task<IResult> GetObservationAsync(Guid id, CassiniDbContext db, CancellationToken ct)
    {
        var o = await db.Observations.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct);
        if (o is null)
            return ObservationNotFound(id);
        var r = await db.RawMessages.AsNoTracking().SingleAsync(x => x.Id == o.RawMessageId, ct);
        var a = await db.AcousticDetails.AsNoTracking().SingleOrDefaultAsync(x => x.ObservationId == id, ct);
        var stored = await db.ObservationAnalyses.AsNoTracking().SingleOrDefaultAsync(x => x.ObservationId == id, ct);
        var analysis = stored is null
            ? null
            : new ObservationAnalysisDto(stored.AnalyzerVersion, stored.Status, stored.ErrorCode,
                stored.Features is null ? null : JsonSerializer.Deserialize<AnalysisFeatures>(stored.Features, IngestJson.Options),
                stored.DecoderVersion, stored.UpdatedAt);
        var impulses = await db.Impulses.AsNoTracking().Where(i => i.ObservationId == id).OrderBy(i => i.Seq)
            .Select(i => new ImpulseDto(i.Seq, i.PeakOffsetMs, i.PeakAt, i.PeakLevel, i.DurationMs, i.DurationMaxMs, i.AttackMs,
                i.DecayMs, i.DominantFreqHz, i.LowShare, i.MidShare, i.HighShare))
            .ToListAsync(ct);

        var acoustic = a is null
            ? null
            : new AcousticFeatures(a.Clipping, a.StartLevel, a.EndLevel, a.PeakLevel, a.PeakOffsetMs, a.WidthLeftMs, a.WidthRightMs,
                a.LowShare, a.MidShare, a.HighShare, a.ImpulseType, a.ImpulseTypeName, a.DualExtraCount,
                a.PeriodicFirstPeakOffsetMs, a.PeriodicMeanPeriodMs, a.PeriodicImpulseCount, a.PeriodicMeanPeakLevel,
                a.PeriodicPeriodJitter, a.PeriodicMeanDurationMs, a.PeriodicDominantFreqHz);
        var raw = new RawMessageDto(r.Id, r.SourceSystem, r.ExternalDeviceId, r.Asset, r.PlatformAt, r.ReceivedAt, r.Simulated,
            r.PayloadFormat, r.DecodeStatus, r.DecodeError, r.DecoderVersion, Json(r.RawPayload));

        return Results.Ok(new ObservationDetail(o.Id, o.FieldEventId, o.DecoderVersion, o.SensorType, o.SensorTypeName,
            o.PayloadHex, o.MessageAt, o.StartTimeMs, new IntervalDto(o.IntervalStart, o.IntervalEnd, o.IntervalSeconds),
            o.TemplateId, o.TemplateDataHex, Json(o.Warnings), Json(o.Codes), Json(o.Kineis), acoustic, impulses, raw,
            o.CreatedAt, o.UpdatedAt, analysis));
    }

    private static JsonElement Json(string json)
    {
        using var doc = JsonDocument.Parse(json);
        return doc.RootElement.Clone();
    }
}
