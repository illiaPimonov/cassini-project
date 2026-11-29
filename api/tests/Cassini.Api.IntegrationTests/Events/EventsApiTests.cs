using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Events;

[Collection(PostGisCollection.Name)]
public sealed class EventsApiTests(PostGisFixture pg) : ApiTestBase(pg)
{
    private static JsonNode Fixture(string name) => JsonNode.Parse(
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "contracts", "fixtures", $"{name}.json")))!;

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    /// <summary>Imports mock_v2 shifted by <paramref name="minutes"/> through the real ingest route.</summary>
    private async Task<Guid> IngestAsync(int minutes = 0, bool simulated = true)
    {
        var m = Fixture("mock_v2");
        var shift = TimeSpan.FromMinutes(minutes);
        string Shift(string path) => DateTimeOffset.Parse(path).Add(shift).ToString("yyyy-MM-ddTHH:mm:ss.fffZ");
        m["platformAt"] = Shift(m["platformAt"]!.GetValue<string>());
        m["simulated"] = simulated;
        var d = m["decoded"]!;
        d["messageAt"] = Shift(d["messageAt"]!.GetValue<string>());
        d["interval"]!["startAt"] = Shift(d["interval"]!["startAt"]!.GetValue<string>());
        d["interval"]!["endAt"] = Shift(d["interval"]!["endAt"]!.GetValue<string>());
        foreach (var imp in d["impulses"]!.AsArray())
            imp!["peakAt"] = Shift(imp["peakAt"]!.GetValue<string>());

        using var response = await Client.PostAsync("/ingest/messages",
            new StringContent(m.ToJsonString(), Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return Guid.Parse((await BodyAsync(response)).GetProperty("observationId").GetString()!);
    }

    private async Task<Guid> CreateEventAsync(Guid? zoneId = null, string title = "Test run")
    {
        using var response = await Client.PostAsJsonAsync("/events",
            new { title, occurredAt = "2026-11-28T10:00:00Z", zoneId, note = "synthetic test" });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return Guid.Parse((await BodyAsync(response)).GetProperty("id").GetString()!);
    }

    private Task<HttpResponseMessage> LinkAsync(Guid eventId, Guid observationId) =>
        Client.PutAsync($"/events/{eventId}/observations/{observationId}", null);

    private async Task<JsonElement> GetAsync(string url)
    {
        using var response = await Client.GetAsync(url);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await BodyAsync(response);
    }

    private static List<string> ItemIds(JsonElement page) =>
        page.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("id").GetString()!).ToList();

    // ---------- events ----------

    [Fact]
    public async Task Create_event_returns_201_with_location_and_optional_zone()
    {
        var zone = await InsertZoneAsync(30, 50, 30.1, 50.1);

        using var response = await Client.PostAsJsonAsync("/events",
            new { title = " Civil test ", occurredAt = "2026-11-28T12:00:00+02:00", zoneId = zone });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var body = await BodyAsync(response);
        var id = body.GetProperty("id").GetString();
        Assert.Equal($"/events/{id}", response.Headers.Location?.OriginalString);
        Assert.Equal("Civil test", body.GetProperty("title").GetString());
        Assert.Equal(DateTimeOffset.Parse("2026-11-28T10:00:00Z"), body.GetProperty("occurredAt").GetDateTimeOffset());
        Assert.Equal(zone.ToString(), body.GetProperty("zone").GetProperty("id").GetString());

        await CreateEventAsync(zoneId: null); // zone is optional
    }

    [Fact]
    public async Task Create_event_with_unknown_zone_or_bad_body_returns_400()
    {
        using var unknownZone = await Client.PostAsJsonAsync("/events",
            new { title = "t", occurredAt = "2026-11-28T10:00:00Z", zoneId = Guid.NewGuid() });
        using var noTitle = await Client.PostAsJsonAsync("/events", new { occurredAt = "2026-11-28T10:00:00Z" });
        using var naive = await Client.PostAsJsonAsync("/events", new { title = "t", occurredAt = "2026-11-28T10:00:00" });

        Assert.Equal(HttpStatusCode.BadRequest, unknownZone.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, noTitle.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, naive.StatusCode);
        Assert.Equal(0L, await Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM ingest.field_events"));
    }

    [Fact]
    public async Task Event_card_shows_zone_summary_and_linked_observations()
    {
        var zone = await InsertZoneAsync(30, 50, 30.1, 50.1, kind: "water");
        var eventId = await CreateEventAsync(zone);
        var later = await IngestAsync(minutes: 10);
        var earlier = await IngestAsync(minutes: 0);
        await IngestAsync(minutes: 20); // not linked
        (await LinkAsync(eventId, later)).Dispose();
        (await LinkAsync(eventId, earlier)).Dispose();

        var card = await GetAsync($"/events/{eventId}");

        Assert.Equal("Test run", card.GetProperty("title").GetString());
        Assert.Equal("synthetic test", card.GetProperty("note").GetString());
        var z = card.GetProperty("zone");
        Assert.Equal(("water", "pending"), (z.GetProperty("kind").GetString(), z.GetProperty("status").GetString()));
        var obs = card.GetProperty("observations").EnumerateArray().ToList();
        Assert.Equal([earlier.ToString(), later.ToString()], obs.Select(o => o.GetProperty("id").GetString()));
        Assert.Equal($"/observations/{earlier}", obs[0].GetProperty("href").GetString());
        Assert.True(obs[0].GetProperty("simulated").GetBoolean());
        Assert.Equal("dual", obs[0].GetProperty("impulseTypeName").GetString());
    }

    [Fact]
    public async Task Event_list_is_newest_first_with_observation_counts()
    {
        var older = await CreateEventAsync(title: "older");
        var newer = await CreateEventAsync(title: "newer");
        (await LinkAsync(older, await IngestAsync())).Dispose();

        var list = (await GetAsync("/events")).EnumerateArray().ToList();

        Assert.Equal([newer.ToString(), older.ToString()], list.Select(e => e.GetProperty("id").GetString()));
        Assert.Equal([0, 1], list.Select(e => e.GetProperty("observationCount").GetInt32()));
        Assert.Equal("newer", list[0].GetProperty("title").GetString());
        Assert.Equal(JsonValueKind.Null, list[0].GetProperty("zoneId").ValueKind);
        Assert.Equal(JsonValueKind.Null, list[0].GetProperty("zoneKind").ValueKind);
    }

    [Fact]
    public async Task Event_list_carries_the_kind_of_the_incident_zone()
    {
        var zone = await InsertZoneAsync(30, 50, 30.1, 50.1);
        var incident = await CreateEventAsync(zone, title: "Incident 1a2b3c4d");

        var row = (await GetAsync("/events")).EnumerateArray().Single(e => e.GetProperty("id").GetGuid() == incident);

        Assert.Equal(zone, row.GetProperty("zoneId").GetGuid());
        Assert.Equal("snow", row.GetProperty("zoneKind").GetString());
    }

    [Fact]
    public async Task Event_card_without_zone_has_null_zone()
    {
        var eventId = await CreateEventAsync();

        var card = await GetAsync($"/events/{eventId}");

        Assert.Equal(JsonValueKind.Null, card.GetProperty("zone").ValueKind);
        Assert.Empty(card.GetProperty("observations").EnumerateArray());
    }

    [Fact]
    public async Task Zone_observations_only_include_linked_acoustics_and_distinguish_empty_from_missing()
    {
        var zone = await InsertZoneAsync(30, 50, 30.1, 50.1);
        var emptyZone = await InsertZoneAsync(31, 50, 31.1, 50.1);
        var first = await IngestAsync();
        var second = await IngestAsync(minutes: 10, simulated: false);
        var other = await IngestAsync(minutes: 20);
        var incident = await CreateEventAsync(zone); // a zone has one incident
        (await LinkAsync(incident, first)).Dispose();
        (await LinkAsync(incident, second)).Dispose();
        (await LinkAsync(await CreateEventAsync(emptyZone), other)).Dispose();

        var rows = (await GetAsync($"/zones/{zone}/observations")).EnumerateArray().ToArray();

        Assert.Equal([second, first], rows.Select(row => row.GetProperty("id").GetGuid()));
        Assert.False(rows[0].GetProperty("simulated").GetBoolean());
        Assert.True(rows[1].GetProperty("simulated").GetBoolean());
        Assert.Equal("dual", rows[1].GetProperty("soundType").GetString());

        var withoutSound = await InsertZoneAsync(32, 50, 32.1, 50.1);
        Assert.Empty((await GetAsync($"/zones/{withoutSound}/observations")).EnumerateArray());
        using var missing = await Client.GetAsync($"/zones/{Guid.NewGuid()}/observations");
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
    }

    // ---------- linking ----------

    [Fact]
    public async Task Linking_is_idempotent()
    {
        var eventId = await CreateEventAsync();
        var observation = await IngestAsync();

        using var first = await LinkAsync(eventId, observation);
        using var again = await LinkAsync(eventId, observation);

        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.True((await BodyAsync(first)).GetProperty("changed").GetBoolean());
        Assert.Equal(HttpStatusCode.OK, again.StatusCode);
        Assert.False((await BodyAsync(again)).GetProperty("changed").GetBoolean());
        Assert.Equal(eventId, await Sql.ScalarAsync<Guid>(ConnectionString,
            $"SELECT field_event_id FROM ingest.observations WHERE id = '{observation}'"));
    }

    [Fact]
    public async Task Relinking_to_another_event_returns_409_and_keeps_the_first_link()
    {
        var first = await CreateEventAsync(title: "first");
        var second = await CreateEventAsync(title: "second");
        var observation = await IngestAsync();
        (await LinkAsync(first, observation)).Dispose();

        using var response = await LinkAsync(second, observation);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal(first, await Sql.ScalarAsync<Guid>(ConnectionString,
            $"SELECT field_event_id FROM ingest.observations WHERE id = '{observation}'"));
    }

    [Fact]
    public async Task Concurrent_links_to_two_events_let_exactly_one_win()
    {
        var a = await CreateEventAsync(title: "a");
        var b = await CreateEventAsync(title: "b");
        var observation = await IngestAsync();

        var responses = await Task.WhenAll(Enumerable.Range(0, 6).Select(i => LinkAsync(i % 2 == 0 ? a : b, observation)));

        var winner = await Sql.ScalarAsync<Guid>(ConnectionString,
            $"SELECT field_event_id FROM ingest.observations WHERE id = '{observation}'");
        Assert.Contains(winner, new[] { a, b });
        Assert.All(responses.Select((r, i) => (r, ev: i % 2 == 0 ? a : b)),
            x => Assert.Equal(x.ev == winner ? HttpStatusCode.OK : HttpStatusCode.Conflict, x.r.StatusCode));
        foreach (var r in responses)
            r.Dispose();
    }

    [Fact]
    public async Task Unknown_ids_return_404()
    {
        var eventId = await CreateEventAsync();
        var observation = await IngestAsync();

        using var unknownEventLink = await LinkAsync(Guid.NewGuid(), observation);
        using var unknownObservationLink = await LinkAsync(eventId, Guid.NewGuid());
        using var unknownEvent = await Client.GetAsync($"/events/{Guid.NewGuid()}");
        using var unknownObservation = await Client.GetAsync($"/observations/{Guid.NewGuid()}");

        Assert.Equal(HttpStatusCode.NotFound, unknownEventLink.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, unknownObservationLink.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, unknownEvent.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, unknownObservation.StatusCode);
    }

    // ---------- observations ----------

    [Fact]
    public async Task Observation_detail_has_interval_features_impulses_status_and_raw_message()
    {
        var observation = await IngestAsync();

        var o = await GetAsync($"/observations/{observation}");

        Assert.Equal(JsonValueKind.Null, o.GetProperty("eventId").ValueKind);
        var interval = o.GetProperty("interval");
        Assert.Equal(DateTimeOffset.Parse("2026-11-28T10:03:20Z"), interval.GetProperty("startAt").GetDateTimeOffset());
        Assert.Equal(60, interval.GetProperty("seconds").GetInt32());
        var a = o.GetProperty("acoustic");
        Assert.Equal(200, a.GetProperty("peakLevel").GetInt32());
        Assert.Equal(JsonValueKind.Null, a.GetProperty("widthLeftMs").ValueKind);
        var imps = o.GetProperty("impulses").EnumerateArray().ToList();
        Assert.Equal([1, 2], imps.Select(i => i.GetProperty("seq").GetInt32()));
        Assert.Equal(128, imps[0].GetProperty("durationMaxMs").GetInt32());
        Assert.Equal(50.45, o.GetProperty("kineis").GetProperty("doppler").GetProperty("lat").GetDouble());
        var raw = o.GetProperty("rawMessage");
        Assert.Equal(("decoded", "v2", true), (raw.GetProperty("decodeStatus").GetString(),
            raw.GetProperty("payloadFormat").GetString(), raw.GetProperty("simulated").GetBoolean()));
        Assert.Equal("cassini-mock", raw.GetProperty("sourceSystem").GetString());
        Assert.Equal("0c35000507b20fa3ffc0c8a52064b441be86e01d", raw.GetProperty("rawPayload").GetProperty("payload").GetString());
        Assert.True(Guid.TryParse(raw.GetProperty("id").GetString(), out _));
    }

    [Fact]
    public async Task Observation_list_filters_by_simulated_event_and_missing_link()
    {
        var eventId = await CreateEventAsync();
        var synthetic = await IngestAsync(minutes: 0, simulated: true);
        var real = await IngestAsync(minutes: 5, simulated: false);
        var linked = await IngestAsync(minutes: 10, simulated: true);
        (await LinkAsync(eventId, linked)).Dispose();

        Assert.Equal([linked.ToString(), real.ToString(), synthetic.ToString()], ItemIds(await GetAsync("/observations")));
        Assert.Equal([linked.ToString(), synthetic.ToString()], ItemIds(await GetAsync("/observations?simulated=true")));
        Assert.Equal([real.ToString()], ItemIds(await GetAsync("/observations?simulated=false")));
        Assert.Equal([linked.ToString()], ItemIds(await GetAsync($"/observations?eventId={eventId}")));
        Assert.Equal([real.ToString(), synthetic.ToString()], ItemIds(await GetAsync("/observations?unlinked=true")));
        Assert.Equal([synthetic.ToString()], ItemIds(await GetAsync("/observations?unlinked=true&simulated=true")));
    }

    [Fact]
    public async Task Observation_list_pages_with_next_cursor()
    {
        var ids = new List<string>();
        for (var i = 0; i < 5; i++)
            ids.Insert(0, (await IngestAsync(minutes: i)).ToString()); // newest first

        var seen = new List<string>();
        string? cursor = null;
        var pages = 0;
        do
        {
            var page = await GetAsync("/observations?limit=2" + (cursor is null ? "" : $"&cursor={cursor}"));
            seen.AddRange(ItemIds(page));
            cursor = page.GetProperty("nextCursor").ValueKind == JsonValueKind.Null ? null : page.GetProperty("nextCursor").GetString();
            pages++;
        } while (cursor is not null);

        Assert.Equal(ids, seen);
        Assert.Equal(3, pages);
    }

    [Theory]
    [InlineData("?simulated=maybe")]
    [InlineData("?eventId=x")]
    [InlineData("?limit=0")]
    [InlineData("?cursor=bad")]
    [InlineData("?unlinked=true&eventId=11111111-1111-1111-1111-111111111111")]
    public async Task Invalid_observation_query_returns_400(string query)
    {
        using var response = await Client.GetAsync("/observations" + query);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Unknown_event_filter_returns_an_empty_page()
    {
        await IngestAsync();

        Assert.Empty(ItemIds(await GetAsync($"/observations?eventId={Guid.NewGuid()}")));
    }
}
