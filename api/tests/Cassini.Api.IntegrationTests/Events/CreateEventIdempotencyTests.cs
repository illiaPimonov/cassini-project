using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Events;

/// <summary>POST /events with a client-chosen id: new → 201, same content → 200, other content → 409.</summary>
[Collection(PostGisCollection.Name)]
public sealed class CreateEventIdempotencyTests(PostGisFixture pg) : ApiTestBase(pg)
{
    private const string Title = "Incident 1a2b3c4d";
    private const string Note = "Training scenario. Snow cover change detected on Copernicus Sentinel-2 imagery; acoustic sensors dispatched to the zone.";

    private Task<HttpResponseMessage> PostAsync(Guid id, Guid? zoneId, string title = Title, string note = Note,
        string occurredAt = "2026-03-05T10:06:21.024Z") =>
        Client.PostAsJsonAsync("/events", new { id, title, occurredAt, zoneId, note });

    private Task<long> CountAsync() => Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM ingest.field_events");

    private static async Task<JsonElement> JsonAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    [Fact]
    public async Task New_id_is_201_and_the_same_content_again_is_200_with_the_same_card()
    {
        var zone = await InsertZoneAsync(15.5, 50.6, 15.8, 50.8);
        var id = Guid.NewGuid();

        using var first = await PostAsync(id, zone);
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        Assert.Equal(id, (await JsonAsync(first)).GetProperty("id").GetGuid());
        Assert.Equal($"/events/{id}", first.Headers.Location?.OriginalString);

        using var repeat = await PostAsync(id, zone);
        Assert.Equal(HttpStatusCode.OK, repeat.StatusCode);
        var card = await JsonAsync(repeat);
        Assert.Equal(id, card.GetProperty("id").GetGuid());
        Assert.Equal(Title, card.GetProperty("title").GetString());
        Assert.Equal(Note, card.GetProperty("note").GetString());
        Assert.Equal(zone, card.GetProperty("zone").GetProperty("id").GetGuid());
        Assert.Equal(1, await CountAsync());
    }

    public static TheoryData<string> Changes => new() { "title", "note", "occurredAt", "zone" };

    [Theory]
    [MemberData(nameof(Changes))]
    public async Task Same_id_with_different_content_is_409_and_changes_nothing(string field)
    {
        var zone = await InsertZoneAsync(15.5, 50.6, 15.8, 50.8);
        var otherZone = await InsertZoneAsync(30, 50, 30.1, 50.1);
        var id = Guid.NewGuid();
        (await PostAsync(id, zone)).Dispose();

        using var response = field switch
        {
            "title" => await PostAsync(id, zone, title: "Other"),
            "note" => await PostAsync(id, zone, note: "Other"),
            "occurredAt" => await PostAsync(id, zone, occurredAt: "2026-03-06T00:00:00Z"),
            _ => await PostAsync(id, otherZone),
        };

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var card = JsonDocument.Parse(await Client.GetStringAsync($"/events/{id}")).RootElement;
        Assert.Equal(Title, card.GetProperty("title").GetString());
        Assert.Equal(zone, card.GetProperty("zone").GetProperty("id").GetGuid());
        Assert.Equal(1, await CountAsync());
    }

    [Fact]
    public async Task Concurrent_creates_with_the_same_id_store_one_event()
    {
        var zone = await InsertZoneAsync(15.5, 50.6, 15.8, 50.8);
        var id = Guid.NewGuid();

        var responses = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => PostAsync(id, zone)));

        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.Created);
        Assert.All(responses, r => Assert.True(r.StatusCode is HttpStatusCode.Created or HttpStatusCode.OK, r.StatusCode.ToString()));
        Assert.Equal(1, await CountAsync());
        foreach (var r in responses) r.Dispose();
    }

    [Fact]
    public async Task A_second_incident_for_the_same_zone_is_409_and_changes_nothing()
    {
        var zone = await InsertZoneAsync(15.5, 50.6, 15.8, 50.8);
        var first = Guid.NewGuid();
        (await PostAsync(first, zone)).Dispose();

        using var withId = await PostAsync(Guid.NewGuid(), zone, title: "Incident 99999999");
        using var withoutId = await Client.PostAsJsonAsync("/events",
            new { title = "Incident 88888888", occurredAt = "2026-03-05T10:06:21.024Z", zoneId = zone });

        Assert.Equal(HttpStatusCode.Conflict, withId.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, withoutId.StatusCode);
        Assert.Contains(first.ToString(), await withId.Content.ReadAsStringAsync());
        Assert.Equal(1, await CountAsync());
        Assert.Equal(Title, JsonDocument.Parse(await Client.GetStringAsync($"/events/{first}")).RootElement
            .GetProperty("title").GetString());
    }

    [Fact]
    public async Task Concurrent_incidents_for_one_zone_store_one()
    {
        var zone = await InsertZoneAsync(15.5, 50.6, 15.8, 50.8);

        var responses = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => PostAsync(Guid.NewGuid(), zone)));

        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.Created);
        Assert.All(responses, r => Assert.True(r.StatusCode is HttpStatusCode.Created or HttpStatusCode.Conflict, r.StatusCode.ToString()));
        Assert.Equal(1, await CountAsync());
        foreach (var r in responses) r.Dispose();
    }

    [Fact]
    public async Task Events_without_a_zone_are_not_limited()
    {
        (await PostAsync(Guid.NewGuid(), null)).Dispose();
        (await PostAsync(Guid.NewGuid(), null)).Dispose();

        Assert.Equal(2, await CountAsync());
    }

    [Fact]
    public async Task Event_without_id_still_gets_a_server_id()
    {
        using var response = await Client.PostAsJsonAsync("/events",
            new { title = "t", occurredAt = "2026-11-28T10:00:00Z" });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        Assert.NotEqual(Guid.Empty, (await JsonAsync(response)).GetProperty("id").GetGuid());
    }

    [Theory]
    [InlineData("\"not-a-uuid\"")]
    [InlineData("\"00000000-0000-0000-0000-000000000000\"")]
    public async Task Bad_id_is_400(string id)
    {
        using var response = await Client.PostAsync("/events", new StringContent(
            $$"""{"id":{{id}},"title":"t","occurredAt":"2026-11-28T10:00:00Z"}""",
            System.Text.Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(0, await CountAsync());
    }
}
