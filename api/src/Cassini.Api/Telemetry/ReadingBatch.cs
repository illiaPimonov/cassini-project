using System.Text;
using System.Text.Json;

namespace Cassini.Api.Telemetry;

/// <summary>One reading as sent by a source; every field is optional so validation can report what is missing.</summary>
public sealed record ReadingInput(long? Sequence, string? ObservedAt, double? Value, JsonElement? Data);

public sealed record ValidReading(long Sequence, DateTimeOffset ObservedAt, double Value, string DataJson);

public static class ReadingBatch
{
    public const int MaxSize = 500;

    public static bool TryValidate(IReadOnlyList<ReadingInput>? items, out List<ValidReading> batch, out string error)
    {
        batch = [];
        if (items is null || items.Count == 0)
        {
            error = "readings must contain at least one reading.";
            return false;
        }

        if (items.Count > MaxSize)
        {
            error = $"A batch may contain at most {MaxSize} readings; got {items.Count}.";
            return false;
        }

        var bySequence = new Dictionary<long, ValidReading>();
        for (var i = 0; i < items.Count; i++)
        {
            var item = items[i];
            if (item.Sequence is not >= 0)
                return Fail(out error, $"readings[{i}].sequence is required and must be >= 0.");
            if (!IsoTime.TryParse(item.ObservedAt, out var observedAt))
                return Fail(out error, $"readings[{i}].observedAt must be ISO 8601 with a time zone.");
            if (item.Value is not { } value || !double.IsFinite(value))
                return Fail(out error, $"readings[{i}].value is required and must be a finite number.");

            string dataJson;
            switch (item.Data?.ValueKind)
            {
                case null or JsonValueKind.Null or JsonValueKind.Undefined:
                    dataJson = "{}";
                    break;
                case JsonValueKind.Object:
                    dataJson = Compact(item.Data.Value);
                    break;
                default:
                    return Fail(out error, $"readings[{i}].data must be a JSON object.");
            }

            // PostgreSQL keeps microseconds; truncate so a repeated delivery compares equal.
            var reading = new ValidReading(item.Sequence.Value, IsoTime.TruncateToMicroseconds(observedAt), value, dataJson);
            if (bySequence.TryGetValue(reading.Sequence, out var earlier))
            {
                if (earlier != reading)
                    return Fail(out error, $"sequence {reading.Sequence} appears twice in the batch with different content.");
                continue;
            }

            bySequence.Add(reading.Sequence, reading);
            batch.Add(reading);
        }

        error = "";
        return true;
    }

    private static bool Fail(out string error, string message)
    {
        error = message;
        return false;
    }

    private static string Compact(JsonElement element)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
            element.WriteTo(writer);
        return Encoding.UTF8.GetString(stream.ToArray());
    }
}

/// <summary>Opaque keyset cursor over (observed_at, sequence).</summary>
public static class ReadingCursor
{
    public static string Encode(DateTimeOffset observedAt, long sequence) =>
        Convert.ToBase64String(Encoding.UTF8.GetBytes($"{observedAt.UtcTicks}:{sequence}"))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');

    public static bool TryDecode(string? token, out DateTimeOffset observedAt, out long sequence)
    {
        observedAt = default;
        sequence = default;
        if (string.IsNullOrEmpty(token))
            return false;

        try
        {
            var base64 = token.Replace('-', '+').Replace('_', '/');
            base64 = base64.PadRight(base64.Length + (4 - base64.Length % 4) % 4, '=');
            var parts = Encoding.UTF8.GetString(Convert.FromBase64String(base64)).Split(':');
            if (parts.Length != 2
                || !long.TryParse(parts[0], out var ticks)
                || !long.TryParse(parts[1], out sequence)
                || ticks < DateTimeOffset.MinValue.UtcTicks || ticks > DateTimeOffset.MaxValue.UtcTicks)
                return false;
            observedAt = new DateTimeOffset(ticks, TimeSpan.Zero);
            return true;
        }
        catch (FormatException)
        {
            return false;
        }
    }
}
