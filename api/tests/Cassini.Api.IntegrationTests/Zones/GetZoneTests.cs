using System.Net;
using System.Text.Json;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Zones;

[Collection(PostGisCollection.Name)]
public sealed class GetZoneTests(PostGisFixture pg) : ApiTestBase(pg)
{
    [Fact]
    public async Task Returns_polygon_hypothesis_status_version_and_empty_history()
    {
        var id = await InsertZoneAsync(102, -8, 103, -7, observedAt: "2026-02-03T04:05:06Z");

        using var response = await Client.GetAsync($"/zones/{id}");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("application/geo+json", response.Content.Headers.ContentType?.MediaType);
        var feature = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("Feature", feature.GetProperty("type").GetString());
        Assert.Equal(id, feature.GetProperty("id").GetGuid());
        Assert.Equal("Polygon", feature.GetProperty("geometry").GetProperty("type").GetString());
        Assert.Equal(102, feature.GetProperty("geometry").GetProperty("coordinates")[0][0][0].GetDouble());
        var props = feature.GetProperty("properties");
        Assert.Equal("test zone", props.GetProperty("hypothesis").GetString());
        Assert.Equal("pending", props.GetProperty("status").GetString());
        Assert.Equal(1, props.GetProperty("version").GetInt32());
        Assert.Equal("2026-02-03T04:05:06+00:00", props.GetProperty("observedAt").GetString());
        Assert.Equal(0, props.GetProperty("reviews").GetArrayLength());
    }

    [Fact]
    public async Task Returns_review_history_in_version_order()
    {
        var id = await InsertZoneAsync(102, -8, 103, -7, status: "rejected", version: 3);
        await Sql.ExecAsync(ConnectionString, $"""
            INSERT INTO reviews (id, zone_id, decision, note, reviewed_at, zone_version) VALUES
              (gen_random_uuid(), '{id}', 'rejected', 'second look', '2026-02-02T00:00:00Z', 2),
              (gen_random_uuid(), '{id}', 'confirmed', NULL, '2026-02-01T00:00:00Z', 1)
            """);

        var feature = JsonDocument.Parse(await Client.GetStringAsync($"/zones/{id}")).RootElement;

        var reviews = feature.GetProperty("properties").GetProperty("reviews").EnumerateArray().ToList();
        Assert.Equal(2, reviews.Count);
        Assert.Equal(1, reviews[0].GetProperty("zoneVersion").GetInt32());
        Assert.Equal("confirmed", reviews[0].GetProperty("decision").GetString());
        Assert.Equal(JsonValueKind.Null, reviews[0].GetProperty("note").ValueKind);
        Assert.Equal("2026-02-01T00:00:00+00:00", reviews[0].GetProperty("reviewedAt").GetString());
        Assert.Equal("rejected", reviews[1].GetProperty("decision").GetString());
        Assert.Equal("second look", reviews[1].GetProperty("note").GetString());
    }

    [Theory]
    [InlineData("00000000-0000-0000-0000-000000000001")]
    [InlineData("not-a-guid")]
    public async Task Unknown_id_returns_404(string id)
    {
        using var response = await Client.GetAsync($"/zones/{id}");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }
}
