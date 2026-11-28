using System.Text.Json;
using Cassini.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace Cassini.Api.Telemetry;

public sealed record ReadingsBatchRequest(List<ReadingInput>? Readings);

public sealed record BatchResult(long Accepted, long Duplicates);

public sealed record ReadingDto(long Sequence, DateTimeOffset ObservedAt, DateTimeOffset ReceivedAt, double Value, JsonElement Data);

public sealed record ReadingsPage(
    Guid SessionId, DateTimeOffset? From, DateTimeOffset? To, IReadOnlyList<ReadingDto> Readings, string? NextCursor);

public static partial class TelemetryEndpoints
{
    public const int DefaultPageSize = 1000;
    public const int MaxPageSize = 5000;

    private static IEndpointRouteBuilder MapReadings(this IEndpointRouteBuilder app)
    {
        app.MapPost("/sessions/{id:guid}/readings", PostReadingsAsync);
        app.MapGet("/sessions/{id:guid}/readings", GetReadingsAsync);
        return app;
    }

    private static async Task<IResult> PostReadingsAsync(
        Guid id, ReadingsBatchRequest request, CassiniDbContext db, CancellationToken ct)
    {
        if (!ReadingBatch.TryValidate(request.Readings, out var batch, out var error))
            return Problem(StatusCodes.Status400BadRequest, error);

        // The whole batch is one transaction. FOR SHARE keeps the session interval stable
        // while we write (PATCH takes FOR UPDATE on the same row).
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var session = await db.Sessions
            .FromSql($"SELECT * FROM sessions WHERE id = {id} FOR SHARE")
            .AsNoTracking()
            .SingleOrDefaultAsync(ct);
        if (session is null)
            return SessionNotFound(id);

        var outside = batch.FirstOrDefault(r => !SessionRules.AcceptsObservation(session.StartedAt, session.EndedAt, r.ObservedAt));
        if (outside is not null)
            return Problem(StatusCodes.Status400BadRequest,
                $"sequence {outside.Sequence}: observedAt {outside.ObservedAt:O} is outside the session interval " +
                $"[{session.StartedAt:O}, {(session.EndedAt is { } end ? end.ToString("O") : "open")}).");

        var sequences = batch.Select(r => r.Sequence).ToArray();
        var observed = batch.Select(r => r.ObservedAt).ToArray();
        var values = batch.Select(r => r.Value).ToArray();
        var data = batch.Select(r => r.DataJson).ToArray();
        var receivedAt = IsoTime.TruncateToMicroseconds(DateTimeOffset.UtcNow); // assigned by the server

        var accepted = await db.Database.ExecuteSqlAsync($"""
            INSERT INTO readings (session_id, sequence, observed_at, received_at, value, data)
            SELECT {id}, i.sequence, i.observed_at, {receivedAt}, i.value, i.data::jsonb
            FROM unnest({sequences}, {observed}, {values}, {data}) AS i(sequence, observed_at, value, data)
            ON CONFLICT (session_id, sequence) DO NOTHING
            """, ct);

        // A repeat is safe only if it matches what is stored; anything else rolls back the whole batch.
        var conflicting = await db.Database.SqlQuery<long>($"""
            SELECT i.sequence AS "Value"
            FROM unnest({sequences}, {observed}, {values}, {data}) AS i(sequence, observed_at, value, data)
            JOIN readings r ON r.session_id = {id} AND r.sequence = i.sequence
            WHERE r.observed_at <> i.observed_at OR r.value <> i.value OR r.data <> i.data::jsonb
            ORDER BY i.sequence
            LIMIT 1
            """).ToListAsync(ct);
        if (conflicting.Count > 0)
        {
            await tx.RollbackAsync(ct);
            return Problem(StatusCodes.Status409Conflict,
                $"sequence {conflicting[0]} was already received with different content; the batch was not applied.");
        }

        await tx.CommitAsync(ct);
        return Results.Ok(new BatchResult(accepted, batch.Count - accepted));
    }

    private static async Task<IResult> GetReadingsAsync(
        Guid id, string? from, string? to, string? limit, string? cursor, CassiniDbContext db, CancellationToken ct)
    {
        DateTimeOffset? fromAt = null, toAt = null;
        if (from is not null)
        {
            if (!IsoTime.TryParse(from, out var f))
                return Problem(StatusCodes.Status400BadRequest, "from must be ISO 8601 with a time zone.");
            fromAt = IsoTime.TruncateToMicroseconds(f);
        }

        if (to is not null)
        {
            if (!IsoTime.TryParse(to, out var t))
                return Problem(StatusCodes.Status400BadRequest, "to must be ISO 8601 with a time zone.");
            toAt = IsoTime.TruncateToMicroseconds(t);
        }

        if (!TimeWindow.TryCreate(fromAt, toAt, out _, out var windowError))
            return Problem(StatusCodes.Status400BadRequest, windowError);

        var pageSize = DefaultPageSize;
        if (limit is not null && (!int.TryParse(limit, out pageSize) || pageSize is < 1 or > MaxPageSize))
            return Problem(StatusCodes.Status400BadRequest, $"limit must be between 1 and {MaxPageSize}.");

        DateTimeOffset afterAt = default;
        long afterSequence = default;
        if (cursor is not null && !ReadingCursor.TryDecode(cursor, out afterAt, out afterSequence))
            return Problem(StatusCodes.Status400BadRequest, "cursor is not valid.");

        if (!await db.Sessions.AnyAsync(s => s.Id == id, ct))
            return SessionNotFound(id);

        var query = db.Readings.AsNoTracking().Where(r => r.SessionId == id);
        if (fromAt is not null)
            query = query.Where(r => r.ObservedAt >= fromAt);
        if (toAt is not null)
            query = query.Where(r => r.ObservedAt < toAt);
        if (cursor is not null)
            query = query.Where(r => r.ObservedAt > afterAt || (r.ObservedAt == afterAt && r.Sequence > afterSequence));

        var rows = await query
            .OrderBy(r => r.ObservedAt).ThenBy(r => r.Sequence)
            .Take(pageSize + 1)
            .ToListAsync(ct);

        var page = rows.Take(pageSize).ToList();
        var next = rows.Count > pageSize ? ReadingCursor.Encode(page[^1].ObservedAt, page[^1].Sequence) : null;
        var readings = page.Select(r => new ReadingDto(
            r.Sequence, r.ObservedAt, r.ReceivedAt, r.Value, JsonDocument.Parse(r.Data).RootElement.Clone())).ToList();

        return Results.Ok(new ReadingsPage(id, fromAt, toAt, readings, next));
    }
}
