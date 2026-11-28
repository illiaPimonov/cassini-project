using Cassini.Api.Zones;

namespace Cassini.Api.Reviews;

/// <summary>Result of applying a manual review to a zone.</summary>
public abstract record ReviewOutcome
{
    private ReviewOutcome() { }

    /// <param name="ReviewedVersion">Zone version the reviewer saw; stored as reviews.zone_version.</param>
    public sealed record Accepted(string NewStatus, int NewVersion, int ReviewedVersion, string? Note) : ReviewOutcome;

    public sealed record Invalid(string Error) : ReviewOutcome;

    /// <summary>The zone changed since the reviewer loaded it; the card must be re-read.</summary>
    public sealed record Conflict(int CurrentVersion) : ReviewOutcome;
}

public static class ReviewRules
{
    public const int MaxNoteLength = 2000;

    public static readonly IReadOnlyList<string> Decisions =
        [ZoneStatus.Confirmed, ZoneStatus.Rejected, ZoneStatus.Inconclusive];

    public static bool IsValidDecision(string? decision) => decision is not null && Decisions.Contains(decision);

    /// <summary>
    /// Status transitions: any current status (including a previous decision) may be reviewed again;
    /// the decision becomes the new status and the version grows by one. Input errors are reported
    /// before version conflicts.
    /// </summary>
    public static ReviewOutcome Decide(
        string currentStatus, int currentVersion, string? decision, int? expectedVersion, string? note)
    {
        if (!ZoneRules.IsValidStatus(currentStatus))
            throw new ArgumentOutOfRangeException(nameof(currentStatus), currentStatus, "Unknown zone status.");

        if (!IsValidDecision(decision))
            return new ReviewOutcome.Invalid($"Unknown decision. Allowed: {string.Join(", ", Decisions)}.");
        if (expectedVersion is not > 0)
            return new ReviewOutcome.Invalid("expectedVersion is required and must be a positive integer.");

        var trimmed = string.IsNullOrWhiteSpace(note) ? null : note.Trim();
        if (trimmed is { Length: > MaxNoteLength })
            return new ReviewOutcome.Invalid($"note must be at most {MaxNoteLength} characters.");

        if (expectedVersion != currentVersion)
            return new ReviewOutcome.Conflict(currentVersion);

        return new ReviewOutcome.Accepted(decision!, currentVersion + 1, currentVersion, trimmed);
    }
}
