using Cassini.Api.Data;
using Cassini.Api.Zones;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Cassini.Api.Reviews;

public sealed record SubmitReviewRequest(string? Decision, string? Note, int? ExpectedVersion);

public static class ReviewsEndpoints
{
    public static IEndpointRouteBuilder MapReviews(this IEndpointRouteBuilder app)
    {
        app.MapPost("/zones/{id:guid}/reviews", SubmitAsync);
        return app;
    }

    private static async Task<IResult> SubmitAsync(
        Guid id, SubmitReviewRequest request, CassiniDbContext db, HttpResponse response, CancellationToken ct)
    {
        var current = await db.Zones.AsNoTracking()
            .Where(z => z.Id == id)
            .Select(z => new { z.Status, z.Version })
            .SingleOrDefaultAsync(ct);
        if (current is null)
            return Results.Problem(detail: $"Zone {id} not found.", statusCode: StatusCodes.Status404NotFound);

        var outcome = ReviewRules.Decide(
            current.Status, current.Version, request.Decision, request.ExpectedVersion, request.Note);

        switch (outcome)
        {
            case ReviewOutcome.Invalid invalid:
                return Results.Problem(detail: invalid.Error, statusCode: StatusCodes.Status400BadRequest);
            case ReviewOutcome.Conflict conflict:
                return VersionConflict(conflict.CurrentVersion);
        }

        var accepted = (ReviewOutcome.Accepted)outcome;

        // The decision and the zone change are one transaction. The version check is repeated
        // in the UPDATE itself, so a concurrent writer that got there first makes this a no-op.
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            var updated = await db.Zones
                .Where(z => z.Id == id && z.Version == accepted.ReviewedVersion)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(z => z.Status, accepted.NewStatus)
                    .SetProperty(z => z.Version, accepted.NewVersion), ct);

            if (updated == 0)
            {
                await tx.RollbackAsync(ct);
                return VersionConflict(await CurrentVersionAsync(db, id, ct));
            }

            db.Reviews.Add(new Review
            {
                Id = Guid.NewGuid(),
                ZoneId = id,
                Decision = accepted.NewStatus,
                Note = accepted.Note,
                ReviewedAt = DateTimeOffset.UtcNow,
                ZoneVersion = accepted.ReviewedVersion,
            });

            try
            {
                await db.SaveChangesAsync(ct);
            }
            catch (DbUpdateException ex) when (ex.InnerException is PostgresException
                                               { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                // A review for this zone version already exists: someone else decided first.
                await tx.RollbackAsync(ct);
                db.ChangeTracker.Clear();
                return VersionConflict(await CurrentVersionAsync(db, id, ct));
            }

            await tx.CommitAsync(ct);
        }

        var zone = await db.Zones.AsNoTracking().Include(z => z.Reviews).SingleAsync(z => z.Id == id, ct);
        response.Headers.Location = $"/zones/{id}";
        return Results.Json(ZoneDetail.From(zone), contentType: ZonesEndpoints.GeoJsonContentType,
            statusCode: StatusCodes.Status201Created);
    }

    private static Task<int> CurrentVersionAsync(CassiniDbContext db, Guid id, CancellationToken ct) =>
        db.Zones.AsNoTracking().Where(z => z.Id == id).Select(z => z.Version).SingleAsync(ct);

    private static IResult VersionConflict(int currentVersion) => Results.Problem(
        title: "Version conflict",
        detail: "The zone was changed by another review. Reload the zone card and submit again.",
        statusCode: StatusCodes.Status409Conflict,
        extensions: new Dictionary<string, object?> { ["currentVersion"] = currentVersion });
}
