using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Zones;

/// <summary>POST /zones with a GeoJSON polygon, a client-chosen id and provenance.</summary>
[Collection(PostGisCollection.Name)]
public sealed class CreateZoneGeometryTests(PostGisFixture pg) : ApiTestBase(pg)
{
    private static readonly double[][] Ring =
    [
        [15.60, 50.70], [15.65, 50.70], [15.67, 50.73], [15.62, 50.75], [15.58, 50.72], [15.60, 50.70],
    ];

    private static JsonObject Body(Guid? id = null, string hypothesis = "Snow cover change (exercise)") => new()
    {
        ["id"] = id?.ToString(),
        ["geometry"] = new JsonObject
        {
            ["type"] = "Polygon",
            ["coordinates"] = JsonSerializer.SerializeToNode(new[] { Ring }),
        },
        ["kind"] = "snow",
        ["observedAt"] = "2026-03-05T10:06:21.024Z",
        ["hypothesis"] = hypothesis,
        ["provenance"] = new JsonObject
        {
            ["source"] = "earth-search",
            ["sceneIds"] = new JsonArray("S2B_33UWS_20260301_0_L2A", "S2A_33UWS_20260305_0_L2A"),
            ["dates"] = new JsonArray("2026-03-01", "2026-03-05"),
            ["bbox"] = new JsonArray(15.55, 50.68, 15.70, 50.77),
            ["crs"] = "EPSG:32633",
            ["method"] = "ndsi>0.4|scl=11",
            ["synthetic"] = false,
            ["algorithmVersion"] = 1,
        },
    };

    private Task<HttpResponseMessage> PostAsync(JsonNode body) =>
        Client.PostAsync("/zones", new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"));

    private static async Task<JsonElement> JsonAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    private static (double, double)[] RingOf(JsonElement feature) =>
        feature.GetProperty("geometry").GetProperty("coordinates")[0].EnumerateArray()
            .Select(p => (p[0].GetDouble(), p[1].GetDouble())).ToArray();

    private Task<long> CountAsync() => Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM zones WHERE NOT is_demo");

    [Fact]
    public async Task Polygon_is_stored_valid_and_returned_without_distortion()
    {
        using var response = await PostAsync(Body());

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var feature = await JsonAsync(response);
        var expected = Ring.Select(p => (p[0], p[1])).ToArray();
        Assert.Equal(expected, RingOf(feature));
        Assert.Equal("pending", feature.GetProperty("properties").GetProperty("status").GetString());

        var id = feature.GetProperty("id").GetGuid();
        Assert.Equal(expected, RingOf(JsonDocument.Parse(await Client.GetStringAsync($"/zones/{id}")).RootElement));
        Assert.Equal("true:4326:6", await Sql.ScalarAsync<string>(ConnectionString,
            $"SELECT ST_IsValid(geometry) || ':' || ST_SRID(geometry) || ':' || ST_NPoints(geometry) FROM zones WHERE id = '{id}'"));

        var list = JsonDocument.Parse(await Client.GetStringAsync("/zones?bbox=15.5,50.6,15.8,50.8")).RootElement;
        Assert.Contains(id, list.GetProperty("features").EnumerateArray().Select(f => f.GetProperty("id").GetGuid()));
    }

    [Fact]
    public async Task Provenance_is_stored_and_returned_by_the_zone_card_and_list()
    {
        var body = Body();
        using var response = await PostAsync(body);
        var id = (await JsonAsync(response)).GetProperty("id").GetGuid();

        var card = JsonDocument.Parse(await Client.GetStringAsync($"/zones/{id}")).RootElement;
        var provenance = JsonNode.Parse(card.GetProperty("properties").GetProperty("provenance").GetRawText());
        Assert.True(JsonNode.DeepEquals(body["provenance"], provenance), provenance?.ToJsonString());

        var list = JsonDocument.Parse(await Client.GetStringAsync("/zones?bbox=15.5,50.6,15.8,50.8")).RootElement;
        var listed = list.GetProperty("features").EnumerateArray().Single(f => f.GetProperty("id").GetGuid() == id);
        Assert.Equal("earth-search", listed.GetProperty("properties").GetProperty("provenance").GetProperty("source").GetString());
    }

    [Fact]
    public async Task Zone_without_provenance_returns_null_provenance()
    {
        using var response = await Client.PostAsJsonAsync("/zones", new
        {
            bbox = new[] { 30.0, 50.0, 30.1, 50.1 }, kind = "water", observedAt = "2026-03-01T10:00:00Z", hypothesis = "h",
        });
        var id = (await JsonAsync(response)).GetProperty("id").GetGuid();

        var card = JsonDocument.Parse(await Client.GetStringAsync($"/zones/{id}")).RootElement;
        Assert.Equal(JsonValueKind.Null, card.GetProperty("properties").GetProperty("provenance").ValueKind);
    }

    public static TheoryData<string> InvalidGeometries => new()
    {
        // self-intersecting bow tie
        """{"type":"Polygon","coordinates":[[[15,50],[15.2,50.2],[15.2,50],[15,50.2],[15,50]]]}""",
        // not closed
        """{"type":"Polygon","coordinates":[[[15,50],[15.2,50],[15.2,50.2],[15,50.2]]]}""",
        // zero area
        """{"type":"Polygon","coordinates":[[[15,50],[15.1,50],[15.2,50],[15,50]]]}""",
        // out of range
        """{"type":"Polygon","coordinates":[[[195,50],[195.2,50],[195.2,50.2],[195,50]]]}""",
        """{"type":"Point","coordinates":[15,50]}""",
        "\"POLYGON((15 50, 15.2 50, 15.2 50.2, 15 50))\"",
    };

    [Theory]
    [MemberData(nameof(InvalidGeometries))]
    public async Task Invalid_geometry_returns_400_and_creates_nothing(string geometry)
    {
        var body = Body();
        body["geometry"] = JsonNode.Parse(geometry);

        using var response = await PostAsync(body);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(0, await CountAsync());
    }

    [Fact]
    public async Task Bbox_and_geometry_together_return_400()
    {
        var body = Body();
        body["bbox"] = new JsonArray(15.5, 50.6, 15.8, 50.8);

        using var response = await PostAsync(body);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("exclude", await response.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("[1,2]")]
    [InlineData("\"earth-search\"")]
    public async Task Provenance_that_is_not_an_object_returns_400(string provenance)
    {
        var body = Body();
        body["provenance"] = JsonNode.Parse(provenance);

        using var response = await PostAsync(body);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Client_id_is_idempotent_201_then_200_with_the_same_zone()
    {
        var id = Guid.NewGuid();
        using var first = await PostAsync(Body(id));
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        Assert.Equal(id, (await JsonAsync(first)).GetProperty("id").GetGuid());
        Assert.Equal($"/zones/{id}", first.Headers.Location?.OriginalString);

        using var repeat = await PostAsync(Body(id));
        Assert.Equal(HttpStatusCode.OK, repeat.StatusCode);
        var feature = await JsonAsync(repeat);
        Assert.Equal(id, feature.GetProperty("id").GetGuid());
        Assert.Equal(Ring.Select(p => (p[0], p[1])).ToArray(), RingOf(feature));
        Assert.Equal(1, await CountAsync());
    }

    [Fact]
    public async Task Repeat_after_a_review_is_still_200_and_keeps_the_review()
    {
        var id = Guid.NewGuid();
        (await PostAsync(Body(id))).Dispose();
        using var review = await Client.PostAsJsonAsync($"/zones/{id}/reviews",
            new { decision = "confirmed", expectedVersion = 1 });
        Assert.Equal(HttpStatusCode.Created, review.StatusCode);

        using var repeat = await PostAsync(Body(id));

        Assert.Equal(HttpStatusCode.OK, repeat.StatusCode);
        var props = (await JsonAsync(repeat)).GetProperty("properties");
        Assert.Equal("confirmed", props.GetProperty("status").GetString());
        Assert.Equal(2, props.GetProperty("version").GetInt32());
    }

    public static TheoryData<string> Changes => new() { "hypothesis", "kind", "observedAt", "geometry", "provenance" };

    [Theory]
    [MemberData(nameof(Changes))]
    public async Task Same_id_with_different_content_returns_409_and_changes_nothing(string field)
    {
        var id = Guid.NewGuid();
        (await PostAsync(Body(id))).Dispose();
        var changed = Body(id);
        switch (field)
        {
            case "hypothesis": changed["hypothesis"] = "Other"; break;
            case "kind": changed["kind"] = "water"; break;
            case "observedAt": changed["observedAt"] = "2026-03-06T10:00:00Z"; break;
            case "geometry":
                changed["geometry"] = JsonNode.Parse(
                    """{"type":"Polygon","coordinates":[[[15.6,50.7],[15.7,50.7],[15.7,50.8],[15.6,50.7]]]}""");
                break;
            case "provenance": changed["provenance"]!["algorithmVersion"] = 2; break;
        }

        using var response = await PostAsync(changed);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var card = JsonDocument.Parse(await Client.GetStringAsync($"/zones/{id}")).RootElement;
        Assert.Equal("Snow cover change (exercise)", card.GetProperty("properties").GetProperty("hypothesis").GetString());
        Assert.Equal(1, await CountAsync());
    }

    [Fact]
    public async Task Provenance_key_order_does_not_count_as_a_change()
    {
        var id = Guid.NewGuid();
        (await PostAsync(Body(id))).Dispose();
        var reordered = Body(id);
        var original = reordered["provenance"]!.AsObject();
        var reversed = new JsonObject();
        foreach (var (key, value) in original.Reverse().ToList())
            reversed[key] = value?.DeepClone();
        reordered["provenance"] = reversed;

        using var response = await PostAsync(reordered);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task Concurrent_creates_with_the_same_id_store_one_zone()
    {
        var id = Guid.NewGuid();
        var responses = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => PostAsync(Body(id))));

        Assert.All(responses, r => Assert.True(r.StatusCode is HttpStatusCode.Created or HttpStatusCode.OK, r.StatusCode.ToString()));
        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.Created);
        Assert.Equal(1, await CountAsync());
        foreach (var r in responses) r.Dispose();
    }

    [Fact]
    public async Task Empty_id_returns_400()
    {
        var body = Body();
        body["id"] = Guid.Empty.ToString();

        using var response = await PostAsync(body);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }
}
