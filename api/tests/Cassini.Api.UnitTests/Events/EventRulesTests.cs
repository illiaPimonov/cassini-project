using Cassini.Api.Events;

namespace Cassini.Api.UnitTests.Events;

public class EventRulesTests
{
    [Fact]
    public void Valid_event_is_trimmed_and_normalized()
    {
        Assert.True(EventRules.TryValidate(new CreateEventRequest("  Test run 1 ", "2026-11-28T12:00:00+02:00", null, " note "),
            out var e, out var error), error);

        Assert.Equal("Test run 1", e.Title);
        Assert.Equal(DateTimeOffset.Parse("2026-11-28T10:00:00Z"), e.OccurredAt);
        Assert.Equal(TimeSpan.Zero, e.OccurredAt.Offset);
        Assert.Equal("note", e.Note);
        Assert.Null(e.ZoneId);
    }

    [Theory]
    [InlineData(null, "2026-11-28T10:00:00Z", null, "title")]
    [InlineData("  ", "2026-11-28T10:00:00Z", null, "title")]
    [InlineData("t", null, null, "occurredAt")]
    [InlineData("t", "2026-11-28T10:00:00", null, "occurredAt")]
    [InlineData("t", "2026-11-28T10:00:00Z", "not-a-uuid", "zoneId")]
    public void Invalid_event_is_rejected_naming_the_field(string? title, string? occurredAt, string? zoneId, string field)
    {
        Assert.False(EventRules.TryValidate(new CreateEventRequest(title, occurredAt, zoneId, null), out _, out var error));
        Assert.Contains(field, error);
    }

    [Fact]
    public void Too_long_title_or_note_is_rejected()
    {
        Assert.False(EventRules.TryValidate(new CreateEventRequest(new string('a', 201), "2026-11-28T10:00:00Z", null, null), out _, out _));
        Assert.False(EventRules.TryValidate(new CreateEventRequest("t", "2026-11-28T10:00:00Z", null, new string('a', 2001)), out _, out _));
    }

    [Fact]
    public void Empty_note_becomes_null_and_zone_id_is_parsed()
    {
        var zone = Guid.NewGuid();
        EventRules.TryValidate(new CreateEventRequest("t", "2026-11-28T10:00:00Z", zone.ToString(), "   "), out var e, out _);

        Assert.Null(e.Note);
        Assert.Equal(zone, e.ZoneId);
    }

    // ---------- linking ----------

    [Fact]
    public void Linking_an_unlinked_observation_links_it()
    {
        Assert.Equal(LinkDecision.Link, EventRules.DecideLink(currentEventId: null, Guid.NewGuid()));
    }

    [Fact]
    public void Repeating_the_same_link_is_unchanged()
    {
        var e = Guid.NewGuid();
        Assert.Equal(LinkDecision.Unchanged, EventRules.DecideLink(e, e));
    }

    [Fact]
    public void Relinking_to_another_event_is_a_conflict()
    {
        Assert.Equal(LinkDecision.Conflict, EventRules.DecideLink(Guid.NewGuid(), Guid.NewGuid()));
    }

    // ---------- observation list query ----------

    [Fact]
    public void Default_query_has_no_filters_and_default_limit()
    {
        Assert.True(ObservationQuery.TryParse(null, null, null, null, null, out var q, out var error), error);

        Assert.Equal((null, null, false, ObservationQuery.DefaultLimit, null), (q.Simulated, q.EventId, q.Unlinked, q.Limit, q.After));
    }

    [Fact]
    public void Filters_are_parsed()
    {
        var e = Guid.NewGuid();
        ObservationQuery.TryParse("true", e.ToString(), null, "10", null, out var q, out _);
        Assert.Equal((true, e, false, 10), (q.Simulated, q.EventId, q.Unlinked, q.Limit));

        ObservationQuery.TryParse("false", null, "true", null, null, out q, out _);
        Assert.Equal((false, (Guid?)null, true), (q.Simulated, q.EventId, q.Unlinked));
    }

    [Theory]
    [InlineData("yes", null, null, null, null, "simulated")]
    [InlineData(null, "x", null, null, null, "eventId")]
    [InlineData(null, null, "maybe", null, null, "unlinked")]
    [InlineData(null, "11111111-1111-1111-1111-111111111111", "true", null, null, "eventId")]
    [InlineData(null, null, null, "0", null, "limit")]
    [InlineData(null, null, null, "201", null, "limit")]
    [InlineData(null, null, null, null, "garbage", "cursor")]
    public void Invalid_query_is_rejected(string? simulated, string? eventId, string? unlinked, string? limit, string? cursor, string field)
    {
        Assert.False(ObservationQuery.TryParse(simulated, eventId, unlinked, limit, cursor, out _, out var error));
        Assert.Contains(field, error);
    }

    [Fact]
    public void Cursor_round_trips()
    {
        var at = DateTimeOffset.Parse("2026-11-28T10:03:20.123456Z");
        var id = Guid.NewGuid();

        var token = ObservationCursor.Encode(at, id);

        Assert.True(ObservationQuery.TryParse(null, null, null, null, token, out var q, out _));
        Assert.Equal((at, id), q.After);
        Assert.DoesNotContain('+', token);
        Assert.DoesNotContain('/', token);
    }

    [Fact]
    public void Optional_client_id_is_kept()
    {
        var id = Guid.NewGuid();

        Assert.True(EventRules.TryValidate(new CreateEventRequest("t", "2026-11-28T10:00:00Z", null, null, id.ToString()),
            out var valid, out _));
        Assert.Equal(id, valid.Id);
        Assert.True(EventRules.TryValidate(new CreateEventRequest("t", "2026-11-28T10:00:00Z", null, null), out var noId, out _));
        Assert.Null(noId.Id);
    }

    [Theory]
    [InlineData("not-a-uuid")]
    [InlineData("00000000-0000-0000-0000-000000000000")]
    public void Bad_client_id_is_rejected(string id)
    {
        Assert.False(EventRules.TryValidate(new CreateEventRequest("t", "2026-11-28T10:00:00Z", null, null, id), out _, out var error));
        Assert.Contains("id", error);
    }
}
