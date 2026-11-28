using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Zones;

[Collection(PostGisCollection.Name)]
public sealed class CreateZoneTests(PostGisFixture pg) : ApiTestBase(pg)
{
    private static object ValidBody() => new
    {
        bbox = new[] { 101.5, -9.5, 102.5, -8.5 },
        kind = "water",
        observedAt = "2026-03-01T12:00:00+02:00",
        hypothesis = "Seasonal flooding near the river bend",
    };

    [Fact]
    public async Task Creates_rectangular_pending_zone_version_1_and_returns_201_feature()
    {
        using var response = await Client.PostAsJsonAsync("/zones", ValidBody());

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var feature = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        var id = feature.GetProperty("id").GetGuid();
        Assert.Equal($"/zones/{id}", response.Headers.Location?.OriginalString);
        Assert.Equal("Feature", feature.GetProperty("type").GetString());

        var ring = feature.GetProperty("geometry").GetProperty("coordinates")[0]
            .EnumerateArray().Select(p => (p[0].GetDouble(), p[1].GetDouble())).ToArray();
        Assert.Equal([(101.5, -9.5), (102.5, -9.5), (102.5, -8.5), (101.5, -8.5), (101.5, -9.5)], ring);

        var props = feature.GetProperty("properties");
        Assert.Equal("water", props.GetProperty("kind").GetString());
        Assert.Equal("Seasonal flooding near the river bend", props.GetProperty("hypothesis").GetString());
        Assert.Equal("2026-03-01T10:00:00+00:00", props.GetProperty("observedAt").GetString());
        Assert.Equal("pending", props.GetProperty("status").GetString());
        Assert.Equal(1, props.GetProperty("version").GetInt32());
        Assert.False(props.GetProperty("isDemo").GetBoolean());
    }

    [Fact]
    public async Task Created_zone_is_persisted_and_returned_by_bbox_query()
    {
        using var created = await Client.PostAsJsonAsync("/zones", ValidBody());
        var id = JsonDocument.Parse(await created.Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetGuid();

        var stored = await Sql.ScalarAsync<string>(ConnectionString,
            $"SELECT status || ':' || version || ':' || ST_SRID(geometry) || ':' || ST_IsValid(geometry) FROM zones WHERE id = '{id}'");
        Assert.Equal("pending:1:4326:true", stored);

        var list = JsonDocument.Parse(await Client.GetStringAsync("/zones?bbox=100,-10,110,0")).RootElement;
        Assert.Contains(id, list.GetProperty("features").EnumerateArray().Select(f => f.GetProperty("id").GetGuid()));
    }

    public static TheoryData<string> InvalidBodies => new()
    {
        """{"bbox":[1,2,3],"kind":"water","observedAt":"2026-03-01T10:00:00Z","hypothesis":"h"}""",
        """{"bbox":[5,2,1,4],"kind":"water","observedAt":"2026-03-01T10:00:00Z","hypothesis":"h"}""",
        """{"bbox":[0,0,200,4],"kind":"water","observedAt":"2026-03-01T10:00:00Z","hypothesis":"h"}""",
        """{"kind":"water","observedAt":"2026-03-01T10:00:00Z","hypothesis":"h"}""",
        """{"bbox":[1,2,3,4],"kind":"fire","observedAt":"2026-03-01T10:00:00Z","hypothesis":"h"}""",
        """{"bbox":[1,2,3,4],"observedAt":"2026-03-01T10:00:00Z","hypothesis":"h"}""",
        """{"bbox":[1,2,3,4],"kind":"water","observedAt":"2026-03-01T10:00:00","hypothesis":"h"}""",
        """{"bbox":[1,2,3,4],"kind":"water","hypothesis":"h"}""",
        """{"bbox":[1,2,3,4],"kind":"water","observedAt":"2026-03-01T10:00:00Z","hypothesis":"  "}""",
        """{"bbox":[1,2,3,4],"kind":"water","observedAt":"2026-03-01T10:00:00Z"}""",
        """{"bbox":"1,2,3,4","kind":"water","observedAt":"2026-03-01T10:00:00Z","hypothesis":"h"}""",
        """not json""",
    };

    [Theory]
    [MemberData(nameof(InvalidBodies))]
    public async Task Invalid_body_returns_400_and_creates_nothing(string body)
    {
        using var response = await Client.PostAsync("/zones",
            new StringContent(body, Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(0, await Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM zones WHERE NOT is_demo"));
    }
}
