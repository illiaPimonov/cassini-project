namespace Cassini.Api.Telemetry;

/// <summary>Half-open time window [from, to); a missing bound is open.</summary>
public readonly record struct TimeWindow(DateTimeOffset? From, DateTimeOffset? To)
{
    public static bool TryCreate(DateTimeOffset? from, DateTimeOffset? to, out TimeWindow window, out string error)
    {
        window = default;
        if (from is not null && to is not null && from >= to)
        {
            error = "from must be earlier than to (the window is [from, to)).";
            return false;
        }

        window = new TimeWindow(from, to);
        error = "";
        return true;
    }

    public bool Contains(DateTimeOffset t) => (From is null || t >= From) && (To is null || t < To);
}

public enum CloseOutcome
{
    Closed,
    AlreadyClosed,
    Conflict,
    Invalid,
}

public static class SessionRules
{
    public static bool IsValidEnd(DateTimeOffset startedAt, DateTimeOffset endedAt) => endedAt >= startedAt;

    /// <summary>
    /// A session covers [started_at, ended_at); while open it covers [started_at, ∞).
    /// Late delivery into a closed session is fine as long as the observation is inside that interval.
    /// </summary>
    public static bool AcceptsObservation(DateTimeOffset startedAt, DateTimeOffset? endedAt, DateTimeOffset observedAt) =>
        new TimeWindow(startedAt, endedAt).Contains(observedAt);

    public static CloseOutcome Close(DateTimeOffset startedAt, DateTimeOffset? currentEnd, DateTimeOffset requestedEnd)
    {
        if (!IsValidEnd(startedAt, requestedEnd))
            return CloseOutcome.Invalid;
        if (currentEnd is null)
            return CloseOutcome.Closed;
        return currentEnd == requestedEnd ? CloseOutcome.AlreadyClosed : CloseOutcome.Conflict;
    }
}
