using System.Net;
using System.Text.Json;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Zones;

[Collection(PostGisCollection.Name)]
public sealed class ListZonesTests(PostGisFixture pg) : ApiTestBase(pg)
{
    // Test window far from Ukraine so seeded demo zones never interfere.
    private const string Window = "100,-10,110,0";

    private async Task<JsonElement> GetCollectionAsync(string query)
    {
        using var response = await Client.GetAsync("/zones?" + query);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("application/geo+json", response.Content.Headers.ContentType?.MediaType);
        var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("FeatureCollection", json.GetProperty("type").GetString());
        return json;
    }

    private static List<Guid> Ids(JsonElement collection) =>
        collection.GetProperty("features").EnumerateArray().Select(f => f.GetProperty("id").GetGuid()).ToList();

    [Fact]
    public async Task Returns_zones_inside_and_partially_intersecting_bbox_but_not_outside()
    {
        var inside = await InsertZoneAsync(102, -8, 103, -7);
        var partial = await InsertZoneAsync(109, -1, 112, 2);   // sticks out of the north-east corner
        var outside = await InsertZoneAsync(120, -8, 121, -7);

        var ids = Ids(await GetCollectionAsync("bbox=" + Window));

        Assert.Contains(inside, ids);
        Assert.Contains(partial, ids);
        Assert.DoesNotContain(outside, ids);
        Assert.Equal(2, ids.Count);
    }

    [Fact]
    public async Task Feature_is_geojson_with_longitude_latitude_order_and_iso_dates()
    {
        var id = await InsertZoneAsync(102, -8, 103, -7, observedAt: "2026-02-03T04:05:06Z");

        var feature = (await GetCollectionAsync("bbox=" + Window)).GetProperty("features")[0];

        Assert.Equal("Feature", feature.GetProperty("type").GetString());
        Assert.Equal(id, feature.GetProperty("id").GetGuid());
        var geometry = feature.GetProperty("geometry");
        Assert.Equal("Polygon", geometry.GetProperty("type").GetString());
        var ring = geometry.GetProperty("coordinates")[0];
        Assert.Equal(5, ring.GetArrayLength());
        Assert.Equal(102, ring[0][0].GetDouble()); // longitude first
        Assert.Equal(-8, ring[0][1].GetDouble());
        var props = feature.GetProperty("properties");
        Assert.Equal("snow", props.GetProperty("kind").GetString());
        Assert.Equal("pending", props.GetProperty("status").GetString());
        Assert.Equal(1, props.GetProperty("version").GetInt32());
        Assert.Equal("2026-02-03T04:05:06+00:00", props.GetProperty("observedAt").GetString());
        Assert.False(props.GetProperty("isDemo").GetBoolean());
    }

    [Fact]
    public async Task Filters_by_status()
    {
        var pending = await InsertZoneAsync(101, -9, 102, -8, status: "pending");
        var confirmed = await InsertZoneAsync(103, -9, 104, -8, status: "confirmed");

        var ids = Ids(await GetCollectionAsync($"bbox={Window}&status=confirmed"));

        Assert.Equal([confirmed], ids);
        Assert.DoesNotContain(pending, ids);
    }

    [Fact]
    public async Task Sorts_by_observed_at_newest_first_by_default_and_oldest_on_request()
    {
        var old = await InsertZoneAsync(101, -9, 102, -8, observedAt: "2025-01-01T00:00:00Z");
        var mid = await InsertZoneAsync(103, -9, 104, -8, observedAt: "2025-06-01T00:00:00Z");
        var recent = await InsertZoneAsync(105, -9, 106, -8, observedAt: "2026-01-01T00:00:00Z");

        Assert.Equal([recent, mid, old], Ids(await GetCollectionAsync("bbox=" + Window)));
        Assert.Equal([recent, mid, old], Ids(await GetCollectionAsync($"bbox={Window}&sort=newest")));
        Assert.Equal([old, mid, recent], Ids(await GetCollectionAsync($"bbox={Window}&sort=oldest")));
    }

    [Theory]
    [InlineData(500, false)]
    [InlineData(501, true)]
    public async Task Limits_to_500_features_and_flags_truncation(int count, bool truncated)
    {
        await Sql.ExecAsync(ConnectionString, $"""
            INSERT INTO zones (id, kind, geometry, hypothesis, observed_at, status, version)
            SELECT gen_random_uuid(), 'water', ST_MakeEnvelope(101, -9, 102, -8, 4326), 'bulk',
                   '2026-01-01T00:00:00Z'::timestamptz + make_interval(secs => g), 'pending', 1
            FROM generate_series(1, {count}) AS g
            """);

        var collection = await GetCollectionAsync("bbox=" + Window);

        Assert.Equal(Math.Min(count, 500), collection.GetProperty("features").GetArrayLength());
        Assert.Equal(truncated, collection.GetProperty("truncated").GetBoolean());
    }

    [Theory]
    [InlineData("")]
    [InlineData("bbox=")]
    [InlineData("bbox=1,2,3")]
    [InlineData("bbox=a,b,c,d")]
    [InlineData("bbox=10,0,5,5")]
    [InlineData("bbox=0,0,200,5")]
    [InlineData("bbox=100,-10,110,0&status=done")]
    [InlineData("bbox=100,-10,110,0&sort=latest")]
    public async Task Invalid_query_returns_400(string query)
    {
        using var response = await Client.GetAsync("/zones?" + query);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }
}
