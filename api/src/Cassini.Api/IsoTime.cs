using System.Globalization;
using System.Text.RegularExpressions;

namespace Cassini.Api;

/// <summary>ISO 8601 date-time that must carry an explicit time zone (Z or ±hh:mm).</summary>
public static partial class IsoTime
{
    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,7})?)?(Z|[+-]\d{2}:\d{2})$")]
    private static partial Regex Pattern();

    public static bool TryParse(string? input, out DateTimeOffset value)
    {
        value = default;
        if (input is null || !Pattern().IsMatch(input))
            return false;
        if (!DateTimeOffset.TryParse(input, CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed))
            return false;
        value = parsed.ToUniversalTime();
        return true;
    }

    /// <summary>PostgreSQL timestamptz keeps microseconds; truncate so repeated values compare equal.</summary>
    public static DateTimeOffset TruncateToMicroseconds(DateTimeOffset t) => t.AddTicks(-(t.Ticks % 10));
}
