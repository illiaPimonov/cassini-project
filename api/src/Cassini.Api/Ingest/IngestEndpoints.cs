using System.Text.Json;
using Cassini.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace Cassini.Api.Ingest;

/// <param name="Outcome">created | duplicate | analysis_updated | reprocessed.</param>
public sealed record IngestResult(Guid RawMessageId, Guid? ObservationId, string DecodeStatus, string Outcome);

public static class IngestEndpoints
{
    /// <summary>Internal write route for cassini-client; the browser proxy must not forward /ingest/*.</summary>
    public static IEndpointRouteBuilder MapIngest(this IEndpointRouteBuilder app)
    {
        app.MapPost("/ingest/messages", PostMessageAsync);
        return app;
    }

    private static IResult Problem(int status, string detail) => Results.Problem(detail: detail, statusCode: status);

    private sealed record StoredRow(
        Guid Id, string PayloadFormat, string? DecoderVersion, string DecodeStatus, bool SamePayload,
        Guid? ObservationId, Guid? FieldEventId);

    private sealed record StoredAnalysisRow(int AnalyzerVersion, string Status);

    private static async Task<IResult> PostMessageAsync(HttpRequest request, CassiniDbContext db, CancellationToken ct)
    {
        IngestMessage? message;
        try
        {
            message = await JsonSerializer.DeserializeAsync<IngestMessage>(request.Body, IngestJson.Options, ct);
        }
        catch (JsonException e)
        {
            return Problem(StatusCodes.Status400BadRequest, $"Body is not a valid ingest message v1: {e.Message}");
        }

        if (message is null)
            return Problem(StatusCodes.Status400BadRequest, "Body must be an ingest message object.");
        if (!IngestRules.TryValidate(message, out var valid, out var error))
            return Problem(StatusCodes.Status400BadRequest, error);

        var m = valid.Message;
        var rawId = Guid.NewGuid();
        var receivedAt = IsoTime.TruncateToMicroseconds(DateTimeOffset.UtcNow); // assigned by the server, not part of the key

        // One transaction for the raw message and everything derived from it. ON CONFLICT makes a parallel
        // redelivery wait for the first transaction and then fall through to the stored-row branch.
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var inserted = await db.Database.ExecuteSqlAsync($"""
            INSERT INTO ingest.raw_messages (id, source_system, external_device_id, asset, platform_at, received_at,
                                             simulated, payload_format, raw_payload, decode_status, decode_error, decoder_version)
            VALUES ({rawId}, {m.SourceSystem}, {m.DeviceExternalId}, {m.Asset}, {valid.PlatformAt}, {receivedAt},
                    {m.Simulated}, {m.PayloadFormat}, {valid.RawPayloadJson}::jsonb, {valid.DecodeStatus},
                    {valid.DecodeError}, {valid.DecoderVersion})
            ON CONFLICT (source_system, simulated, external_device_id, asset, platform_at) DO NOTHING
            """, ct);

        if (inserted == 1)
        {
            var observationId = valid.Decoded is { } decoded ? await InsertObservationAsync(db, rawId, decoded, ct) : (Guid?)null;
            if (observationId is { } created && m.AcousticAnalysis is { } analysis)
                await WriteAnalysisAsync(db, created, analysis, valid.DecoderVersion!, ct);
            await tx.CommitAsync(ct);
            return Results.Json(new IngestResult(rawId, observationId, valid.DecodeStatus, "created"),
                statusCode: StatusCodes.Status201Created);
        }

        // Columns are matched by the snake_case naming convention.
        var rows = await db.Database.SqlQuery<StoredRow>($"""
            SELECT r.id, r.payload_format, r.decoder_version, r.decode_status,
                   r.raw_payload = {valid.RawPayloadJson}::jsonb AS same_payload,
                   o.id AS observation_id, o.field_event_id
            FROM ingest.raw_messages r
            LEFT JOIN ingest.observations o ON o.raw_message_id = r.id
            WHERE r.source_system = {m.SourceSystem} AND r.simulated = {m.Simulated}
              AND r.external_device_id = {m.DeviceExternalId} AND r.asset = {m.Asset} AND r.platform_at = {valid.PlatformAt}
            FOR UPDATE OF r
            """).ToListAsync(ct);
        var stored = rows.Single(); // the key is unique, and the conflicting row is committed by now

        var outcome = IngestRules.Classify(
            new StoredRaw(stored.SamePayload, stored.PayloadFormat, stored.DecoderVersion,
                stored.ObservationId is not null, stored.FieldEventId is not null),
            m.PayloadFormat, valid.DecoderVersion, valid.Decoded is not null);

        // Read after the raw row lock, in its own statement: under READ COMMITTED a row joined into the locking
        // query would come from the snapshot taken before the lock was granted.
        var storedAnalysis = stored.ObservationId is { } analysed
            ? (await db.Database.SqlQuery<StoredAnalysisRow>($"""
                    SELECT analyzer_version, status FROM ingest.observation_analysis WHERE observation_id = {analysed}
                    """).ToListAsync(ct))
                .Select(a => new StoredAnalysis(a.AnalyzerVersion, a.Status)).SingleOrDefault()
            : null;
        var incomingAnalysis = m.AcousticAnalysis;

        switch (outcome)
        {
            case RedeliveryOutcome.Identical:
                // Same decoding: only a newer analysis result is written (the raw row lock serializes this).
                if (stored.ObservationId is { } current && incomingAnalysis is not null &&
                    IngestRules.DecideAnalysis(storedAnalysis, incomingAnalysis.AnalyzerVersion, newDecoding: false) == AnalysisChange.Write)
                {
                    await WriteAnalysisAsync(db, current, incomingAnalysis, valid.DecoderVersion!, ct);
                    await tx.CommitAsync(ct);
                    return Results.Ok(new IngestResult(stored.Id, current, stored.DecodeStatus, "analysis_updated"));
                }
                await tx.RollbackAsync(ct);
                return Results.Ok(new IngestResult(stored.Id, stored.ObservationId, stored.DecodeStatus, "duplicate"));

            case RedeliveryOutcome.Conflict:
                await tx.RollbackAsync(ct);
                return Problem(StatusCodes.Status409Conflict, stored.SamePayload
                    ? $"Raw message {stored.Id} has observation {stored.ObservationId} linked to event {stored.FieldEventId}; " +
                      "reprocessing would remove it."
                    : $"A message with the same key (sourceSystem, simulated, deviceExternalId, asset, platformAt) " +
                      $"was already received with a different rawPayload as {stored.Id}.");
        }

        // Reprocessing: same raw message decoded by another decoder version or as another payload format.
        await db.Database.ExecuteSqlAsync($"""
            UPDATE ingest.raw_messages
            SET payload_format = {m.PayloadFormat}, decode_status = {valid.DecodeStatus},
                decode_error = {valid.DecodeError}, decoder_version = {valid.DecoderVersion}
            WHERE id = {stored.Id}
            """, ct);

        Guid? reprocessedId = null;
        if (valid.Decoded is { } d)
        {
            reprocessedId = stored.ObservationId is { } existing
                ? await ReplaceObservationAsync(db, existing, d, ct)
                : await InsertObservationAsync(db, stored.Id, d, ct);
        }
        else if (stored.ObservationId is { } unlinked)
        {
            await db.Observations.Where(o => o.Id == unlinked).ExecuteDeleteAsync(ct); // cascades to acoustic, impulses, analysis
        }

        if (reprocessedId is { } kept)
        {
            switch (IngestRules.DecideAnalysis(storedAnalysis, incomingAnalysis?.AnalyzerVersion, newDecoding: true))
            {
                case AnalysisChange.Write:
                    await WriteAnalysisAsync(db, kept, incomingAnalysis!, valid.DecoderVersion!, ct);
                    break;
                case AnalysisChange.MarkStale:
                    await db.ObservationAnalyses.Where(a => a.ObservationId == kept)
                        .ExecuteUpdateAsync(u => u.SetProperty(a => a.Status, AnalysisStatus.Stale), ct);
                    break;
            }
        }

        await tx.CommitAsync(ct);
        return Results.Ok(new IngestResult(stored.Id, reprocessedId, valid.DecodeStatus, "reprocessed"));
    }

    /// <summary>Inserts or replaces the single current analysis row of an observation.</summary>
    private static async Task WriteAnalysisAsync(
        CassiniDbContext db, Guid observationId, AcousticAnalysis a, string decoderVersion, CancellationToken ct)
    {
        var features = a.Features is null ? null : JsonSerializer.Serialize(a.Features, IngestJson.Options);
        var now = IsoTime.TruncateToMicroseconds(DateTimeOffset.UtcNow);
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO ingest.observation_analysis (observation_id, analyzer_version, status, error_code, features,
                                                     decoder_version, updated_at)
            VALUES ({observationId}, {a.AnalyzerVersion}, {a.Status}, {a.ErrorCode}, {features}::jsonb, {decoderVersion}, {now})
            ON CONFLICT (observation_id) DO UPDATE
            SET analyzer_version = excluded.analyzer_version, status = excluded.status, error_code = excluded.error_code,
                features = excluded.features, decoder_version = excluded.decoder_version, updated_at = excluded.updated_at
            """, ct);
    }

    private static async Task<Guid> InsertObservationAsync(CassiniDbContext db, Guid rawId, ValidDecoded d, CancellationToken ct)
    {
        var now = IsoTime.TruncateToMicroseconds(DateTimeOffset.UtcNow);
        var observation = new Observation
        {
            Id = Guid.NewGuid(), RawMessageId = rawId, DecoderVersion = d.Payload.DecoderVersion,
            SensorTypeName = d.Payload.SensorTypeName, PayloadHex = d.Payload.PayloadHex, CreatedAt = now,
        };
        Apply(observation, d, now);
        db.Observations.Add(observation);
        AddFeatures(db, observation.Id, d);
        await db.SaveChangesAsync(ct);
        return observation.Id;
    }

    /// <summary>Keeps the observation row (ID, raw message, event link, created_at); replaces its features.</summary>
    private static async Task<Guid> ReplaceObservationAsync(CassiniDbContext db, Guid observationId, ValidDecoded d, CancellationToken ct)
    {
        await db.AcousticDetails.Where(a => a.ObservationId == observationId).ExecuteDeleteAsync(ct); // cascades to impulses
        var observation = await db.Observations.SingleAsync(o => o.Id == observationId, ct);
        Apply(observation, d, IsoTime.TruncateToMicroseconds(DateTimeOffset.UtcNow));
        AddFeatures(db, observationId, d);
        await db.SaveChangesAsync(ct);
        return observationId;
    }

    private static void Apply(Observation o, ValidDecoded d, DateTimeOffset now)
    {
        var p = d.Payload;
        o.DecoderVersion = p.DecoderVersion;
        o.SensorType = (short)p.SensorType;
        o.SensorTypeName = p.SensorTypeName;
        o.PayloadHex = p.PayloadHex;
        o.MessageAt = d.MessageAt;
        o.StartTimeMs = p.StartTimeMs;
        o.IntervalStart = d.IntervalStart;
        o.IntervalEnd = d.IntervalEnd;
        o.IntervalSeconds = p.Interval.Seconds;
        o.TemplateId = (short?)p.TemplateId;
        o.TemplateDataHex = p.TemplateDataHex;
        o.Warnings = JsonSerializer.Serialize(p.Warnings, IngestJson.Options);
        o.Codes = JsonSerializer.Serialize(p.Codes, IngestJson.Options);
        o.Kineis = JsonSerializer.Serialize(p.Kineis, IngestJson.Options);
        o.UpdatedAt = now;
    }

    private static void AddFeatures(CassiniDbContext db, Guid observationId, ValidDecoded d)
    {
        if (d.Payload.Acoustic is not { } a)
            return;
        db.AcousticDetails.Add(new AcousticDetails
        {
            ObservationId = observationId, Clipping = a.Clipping,
            StartLevel = (short)a.StartLevel, EndLevel = (short)a.EndLevel, PeakLevel = (short)a.PeakLevel,
            PeakOffsetMs = a.PeakOffsetMs, WidthLeftMs = a.WidthLeftMs, WidthRightMs = a.WidthRightMs,
            LowShare = (short)a.LowShare, MidShare = (short)a.MidShare, HighShare = (short?)a.HighShare,
            ImpulseType = (short)a.ImpulseType, ImpulseTypeName = a.ImpulseTypeName, DualExtraCount = (short?)a.DualExtraCount,
            PeriodicFirstPeakOffsetMs = a.PeriodicFirstPeakOffsetMs, PeriodicMeanPeriodMs = a.PeriodicMeanPeriodMs,
            PeriodicImpulseCount = (short?)a.PeriodicImpulseCount, PeriodicMeanPeakLevel = (short?)a.PeriodicMeanPeakLevel,
            PeriodicPeriodJitter = (short?)a.PeriodicPeriodJitter, PeriodicMeanDurationMs = a.PeriodicMeanDurationMs,
            PeriodicDominantFreqHz = a.PeriodicDominantFreqHz,
        });
        for (var i = 0; i < d.Payload.Impulses.Count; i++)
        {
            var imp = d.Payload.Impulses[i];
            db.Impulses.Add(new Impulse
            {
                ObservationId = observationId, Seq = (short)imp.Seq, PeakOffsetMs = imp.PeakOffsetMs, PeakAt = d.PeakAt[i],
                PeakLevel = (short)imp.PeakLevel, DurationMs = imp.DurationMs, DurationMaxMs = imp.DurationMaxMs,
                AttackMs = imp.AttackMs, DecayMs = imp.DecayMs, DominantFreqHz = imp.DominantFreqHz,
                LowShare = (short?)imp.LowShare, MidShare = (short?)imp.MidShare, HighShare = (short?)imp.HighShare,
            });
        }
    }
}
