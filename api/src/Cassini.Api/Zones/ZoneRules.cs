namespace Cassini.Api.Zones;

public enum ZoneSort
{
    Newest,
    Oldest,
}

public static class ZoneRules
{
    public const string InitialStatus = ZoneStatus.Pending;
    public const int InitialVersion = 1;
    public const int MaxFeatures = 500;
    public const int MaxHypothesisLength = 2000;

    public static readonly IReadOnlyList<string> Kinds = ["snow", "water", "vegetation"];

    public static readonly IReadOnlyList<string> Statuses =
        [ZoneStatus.Pending, ZoneStatus.Confirmed, ZoneStatus.Rejected, ZoneStatus.Inconclusive];

    public static bool IsValidKind(string? kind) => kind is not null && Kinds.Contains(kind);

    public static bool IsValidHypothesis(string? hypothesis) =>
        !string.IsNullOrWhiteSpace(hypothesis) && hypothesis.Trim().Length <= MaxHypothesisLength;

    public static bool IsValidStatus(string? status) => status is not null && Statuses.Contains(status);

    public static bool TryParseSort(string? input, out ZoneSort sort)
    {
        switch (input)
        {
            case null or "newest":
                sort = ZoneSort.Newest;
                return true;
            case "oldest":
                sort = ZoneSort.Oldest;
                return true;
            default:
                sort = default;
                return false;
        }
    }
}

public static class ZoneStatus
{
    public const string Pending = "pending";
    public const string Confirmed = "confirmed";
    public const string Rejected = "rejected";
    public const string Inconclusive = "inconclusive";
}
