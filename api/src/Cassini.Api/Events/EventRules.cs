using System.Text;

namespace Cassini.Api.Events;

/// <summary>Optional client-chosen <paramref name="Id"/> makes a repeated create safe (201, then 200; other content 409).</summary>
public sealed record CreateEventRequest(string? Title, string? OccurredAt, string? ZoneId, string? Note, string? Id = null);

public sealed record ValidEvent(string Title, DateTimeOffset OccurredAt, Guid? ZoneId, string? Note, Guid? Id = null);

public enum LinkDecision { Link, Unchanged, Conflict }

public static class EventRules
{
    public const int MaxTitleLength = 200;
    public const int MaxNoteLength = 2000;

    public static bool TryValidate(CreateEventRequest request, out ValidEvent valid, out string error)
    {
        valid = null!;
        Guid? id = null;
        if (request.Id is not null)
        {
            if (!Guid.TryParse(request.Id, out var parsedId) || parsedId == Guid.Empty)
                return Fail(out error, "id must be a non-empty UUID when given.");
            id = parsedId;
        }

        var title = request.Title?.Trim();
        if (string.IsNullOrEmpty(title) || title.Length > MaxTitleLength)
            return Fail(out error, $"title is required, 1..{MaxTitleLength} characters.");
        if (!IsoTime.TryParse(request.OccurredAt, out var occurredAt))
            return Fail(out error, "occurredAt is required, ISO 8601 with a time zone.");

        Guid? zoneId = null;
        if (request.ZoneId is not null)
        {
            if (!Guid.TryParse(request.ZoneId, out var z))
                return Fail(out error, "zoneId must be a UUID.");
            zoneId = z;
        }

        var note = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim();
        if (note is { Length: > MaxNoteLength })
            return Fail(out error, $"note may have at most {MaxNoteLength} characters.");

        valid = new ValidEvent(title, IsoTime.TruncateToMicroseconds(occurredAt), zoneId, note, id);
        error = "";
        return true;
    }

    /// <summary>An observation belongs to at most one event; repeating the same link is safe.</summary>
    public static LinkDecision DecideLink(Guid? currentEventId, Guid requestedEventId) => currentEventId switch
    {
        null => LinkDecision.Link,
        { } current when current == requestedEventId => LinkDecision.Unchanged,
        _ => LinkDecision.Conflict,
    };

    private static bool Fail(out string error, string message)
    {
        error = message;
        return false;
    }
}

/// <summary>GET /observations filters and keyset page (newest interval first).</summary>
public sealed record ObservationQuery(
    bool? Simulated, Guid? EventId, bool Unlinked, int Limit, (DateTimeOffset IntervalStart, Guid Id)? After)
{
    public const int DefaultLimit = 50;
    public const int MaxLimit = 200;

    public static bool TryParse(string? simulated, string? eventId, string? unlinked, string? limit, string? cursor,
        out ObservationQuery query, out string error)
    {
        query = null!;
        error = "";
        bool? sim = null;
        if (simulated is not null)
        {
            if (!bool.TryParse(simulated, out var s))
                return Fail(out error, "simulated must be true or false.");
            sim = s;
        }

        Guid? evt = null;
        if (eventId is not null)
        {
            if (!Guid.TryParse(eventId, out var e))
                return Fail(out error, "eventId must be a UUID.");
            evt = e;
        }

        var withoutEvent = false;
        if (unlinked is not null && !bool.TryParse(unlinked, out withoutEvent))
            return Fail(out error, "unlinked must be true or false.");
        if (withoutEvent && evt is not null)
            return Fail(out error, "eventId and unlinked=true exclude each other.");

        var size = DefaultLimit;
        if (limit is not null && (!int.TryParse(limit, out size) || size is < 1 or > MaxLimit))
            return Fail(out error, $"limit must be between 1 and {MaxLimit}.");

        (DateTimeOffset, Guid)? after = null;
        if (cursor is not null)
        {
            if (!ObservationCursor.TryDecode(cursor, out var at, out var id))
                return Fail(out error, "cursor is not valid.");
            after = (at, id);
        }

        query = new ObservationQuery(sim, evt, withoutEvent, size, after);
        return true;
    }

    private static bool Fail(out string error, string message)
    {
        error = message;
        return false;
    }
}

public static class ObservationCursor
{
    public static string Encode(DateTimeOffset intervalStart, Guid id) =>
        Convert.ToBase64String(Encoding.UTF8.GetBytes($"{intervalStart.UtcTicks}:{id:N}"))
            .TrimEnd('=').Replace('+', '-').Replace('/', '_');

    public static bool TryDecode(string? token, out DateTimeOffset intervalStart, out Guid id)
    {
        intervalStart = default;
        id = default;
        if (string.IsNullOrEmpty(token))
            return false;
        try
        {
            var base64 = token.Replace('-', '+').Replace('_', '/');
            base64 = base64.PadRight(base64.Length + (4 - base64.Length % 4) % 4, '=');
            var parts = Encoding.UTF8.GetString(Convert.FromBase64String(base64)).Split(':');
            if (parts.Length != 2 || !long.TryParse(parts[0], out var ticks) || !Guid.TryParseExact(parts[1], "N", out id)
                || ticks < DateTimeOffset.MinValue.UtcTicks || ticks > DateTimeOffset.MaxValue.UtcTicks)
                return false;
            intervalStart = new DateTimeOffset(ticks, TimeSpan.Zero);
            return true;
        }
        catch (FormatException)
        {
            return false;
        }
    }
}
