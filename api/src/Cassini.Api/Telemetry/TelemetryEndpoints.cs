using Cassini.Api.Data;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Cassini.Api.Telemetry;

public sealed record DeviceDto(Guid Id, string Label, string SensorType, string Unit);

public sealed record SessionDto(Guid Id, Guid DeviceId, DateTimeOffset StartedAt, DateTimeOffset? EndedAt, long ReadingCount);

public sealed record CreateSessionRequest(Guid? Id, Guid? DeviceId, string? StartedAt);

public sealed record CloseSessionRequest(string? EndedAt);

public static partial class TelemetryEndpoints
{
    public static IEndpointRouteBuilder MapTelemetry(this IEndpointRouteBuilder app)
    {
        app.MapGet("/devices", ListDevicesAsync);
        app.MapPost("/sessions", CreateSessionAsync);
        app.MapGet("/sessions", ListSessionsAsync);
        app.MapPatch("/sessions/{id:guid}", CloseSessionAsync);
        app.MapReadings();
        return app;
    }

    internal static IResult Problem(int status, string detail) => Results.Problem(detail: detail, statusCode: status);

    internal static IResult SessionNotFound(Guid id) => Problem(StatusCodes.Status404NotFound, $"Session {id} not found.");

    private static async Task<IResult> ListDevicesAsync(CassiniDbContext db, CancellationToken ct) =>
        Results.Ok(await db.Devices.AsNoTracking()
            .OrderBy(d => d.Label)
            .Select(d => new DeviceDto(d.Id, d.Label, d.SensorType, d.Unit))
            .ToListAsync(ct));

    /// <summary>Projects sessions with their reading count. Filter and sort before calling this.</summary>
    private static IQueryable<SessionDto> ToDtos(this IQueryable<Session> sessions, CassiniDbContext db) =>
        sessions.Select(s => new SessionDto(
            s.Id, s.DeviceId, s.StartedAt, s.EndedAt,
            db.Readings.LongCount(r => r.SessionId == s.Id)));

    internal static Task<SessionDto> GetSessionDtoAsync(CassiniDbContext db, Guid id, CancellationToken ct) =>
        db.Sessions.AsNoTracking().Where(s => s.Id == id).ToDtos(db).SingleAsync(ct);

    private static async Task<IResult> ListSessionsAsync(string? deviceId, CassiniDbContext db, CancellationToken ct)
    {
        var query = db.Sessions.AsNoTracking();
        if (deviceId is not null)
        {
            if (!Guid.TryParse(deviceId, out var device))
                return Problem(StatusCodes.Status400BadRequest, "deviceId must be a UUID.");
            query = query.Where(s => s.DeviceId == device);
        }

        return Results.Ok(await query.OrderByDescending(s => s.StartedAt).ThenBy(s => s.Id).ToDtos(db).ToListAsync(ct));
    }

    private static async Task<IResult> CreateSessionAsync(
        CreateSessionRequest request, CassiniDbContext db, HttpResponse response, CancellationToken ct)
    {
        if (request.Id is not { } id || id == Guid.Empty)
            return Problem(StatusCodes.Status400BadRequest, "id is required (a client-chosen UUID).");
        if (request.DeviceId is not { } deviceId)
            return Problem(StatusCodes.Status400BadRequest, "deviceId is required.");
        if (!IsoTime.TryParse(request.StartedAt, out var parsed))
            return Problem(StatusCodes.Status400BadRequest, "startedAt must be ISO 8601 with a time zone.");
        var startedAt = IsoTime.TruncateToMicroseconds(parsed);
        if (!await db.Devices.AnyAsync(d => d.Id == deviceId, ct))
            return Problem(StatusCodes.Status400BadRequest, $"Unknown deviceId {deviceId}.");

        var existing = await db.Sessions.AsNoTracking().SingleOrDefaultAsync(s => s.Id == id, ct);
        if (existing is null)
        {
            db.Sessions.Add(new Session { Id = id, DeviceId = deviceId, StartedAt = startedAt });
            try
            {
                await db.SaveChangesAsync(ct);
                response.Headers.Location = $"/sessions/{id}";
                return Results.Json(await GetSessionDtoAsync(db, id, ct),
                    statusCode: StatusCodes.Status201Created);
            }
            catch (DbUpdateException ex) when (ex.InnerException is PostgresException
                                               { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                // Created concurrently by an identical or conflicting request; compare below.
                db.ChangeTracker.Clear();
                existing = await db.Sessions.AsNoTracking().SingleAsync(s => s.Id == id, ct);
            }
        }

        // Repeating the same session (e.g. a generator re-run) is safe; reusing the id for other content is not.
        if (existing.DeviceId != deviceId || existing.StartedAt != startedAt)
            return Problem(StatusCodes.Status409Conflict, $"Session {id} already exists with a different device or start.");
        return Results.Ok(await GetSessionDtoAsync(db, id, ct));
    }

    private static async Task<IResult> CloseSessionAsync(
        Guid id, CloseSessionRequest request, CassiniDbContext db, CancellationToken ct)
    {
        if (!IsoTime.TryParse(request.EndedAt, out var parsed))
            return Problem(StatusCodes.Status400BadRequest, "endedAt must be ISO 8601 with a time zone.");
        var endedAt = IsoTime.TruncateToMicroseconds(parsed);

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        // Row lock: closing is serialised with other closes and with readings being written.
        var session = await db.Sessions.FromSql($"SELECT * FROM sessions WHERE id = {id} FOR UPDATE").SingleOrDefaultAsync(ct);
        if (session is null)
            return SessionNotFound(id);

        switch (SessionRules.Close(session.StartedAt, session.EndedAt, endedAt))
        {
            case CloseOutcome.Invalid:
                return Problem(StatusCodes.Status400BadRequest, "endedAt must not be earlier than startedAt.");
            case CloseOutcome.Conflict:
                return Problem(StatusCodes.Status409Conflict,
                    $"Session is already closed at {session.EndedAt:O}; a different endedAt cannot be applied.");
            case CloseOutcome.Closed:
                var readingOutside = await db.Readings.AnyAsync(r => r.SessionId == id && r.ObservedAt >= endedAt, ct);
                if (readingOutside)
                    return Problem(StatusCodes.Status400BadRequest,
                        "endedAt would leave existing readings outside the session interval [startedAt, endedAt).");
                session.EndedAt = endedAt;
                await db.SaveChangesAsync(ct);
                break;
            case CloseOutcome.AlreadyClosed:
                break;
        }

        await tx.CommitAsync(ct);
        return Results.Ok(await GetSessionDtoAsync(db, id, ct));
    }
}
