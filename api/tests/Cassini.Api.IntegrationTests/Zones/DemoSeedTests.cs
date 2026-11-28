using System.Text.Json;
using Cassini.Api.Data;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Zones;

[Collection(PostGisCollection.Name)]
public sealed class DemoSeedTests(PostGisFixture pg) : ApiTestBase(pg)
{
    // Ukraine, roughly: west, south, east, north.
    private const string Ukraine = "22.1,44.3,40.3,52.4";

    [Fact]
    public async Task Migrations_seed_three_explicitly_labelled_demo_zones_in_ukraine()
    {
        var collection = JsonDocument.Parse(await Client.GetStringAsync("/zones?bbox=" + Ukraine)).RootElement;

        var features = collection.GetProperty("features").EnumerateArray().ToList();
        Assert.Equal(3, features.Count);
        Assert.Equal(["snow", "vegetation", "water"],
            features.Select(f => f.GetProperty("properties").GetProperty("kind").GetString()).Order());

        foreach (var props in features.Select(f => f.GetProperty("properties")))
        {
            Assert.True(props.GetProperty("isDemo").GetBoolean());
            Assert.StartsWith("[DEMO] Synthetic data.", props.GetProperty("hypothesis").GetString());
            Assert.DoesNotMatch(@"\p{IsCyrillic}", props.GetProperty("hypothesis").GetString());
            Assert.Equal("pending", props.GetProperty("status").GetString());
            Assert.Equal(1, props.GetProperty("version").GetInt32());
        }

        var allInsideUkraine = await Sql.ScalarAsync<bool>(ConnectionString,
            "SELECT bool_and(ST_Within(geometry, ST_MakeEnvelope(22.1, 44.3, 40.3, 52.4, 4326))) FROM zones WHERE is_demo");
        Assert.True(allInsideUkraine);
    }

    [Fact]
    public async Task Reapplying_migrations_does_not_duplicate_demo_zones()
    {
        await DatabaseSetup.MigrateAsync(ConnectionString);

        Assert.Equal(3, await Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM zones WHERE is_demo"));
    }
}
