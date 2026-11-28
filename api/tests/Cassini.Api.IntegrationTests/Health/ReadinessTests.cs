using System.Net;
using Cassini.Api.Data;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Health;

[Collection(PostGisCollection.Name)]
public sealed class ReadinessTests(PostGisFixture pg)
{
    private static async Task<HttpStatusCode> GetReadyAsync(string connectionString)
    {
        await using var factory = new CassiniApiFactory(connectionString);
        using var client = factory.CreateClient();
        using var response = await client.GetAsync("/health/ready");
        return response.StatusCode;
    }

    [Fact]
    public async Task Ready_returns_200_when_database_is_reachable_and_schema_is_applied()
    {
        var cs = await pg.CreateEmptyDatabaseAsync();
        await DatabaseSetup.MigrateAsync(cs);

        Assert.Equal(HttpStatusCode.OK, await GetReadyAsync(cs));
    }

    [Fact]
    public async Task Ready_returns_503_when_database_has_no_schema()
    {
        var cs = await pg.CreateEmptyDatabaseAsync();

        Assert.Equal(HttpStatusCode.ServiceUnavailable, await GetReadyAsync(cs));
    }

    [Fact]
    public async Task Ready_returns_503_when_database_is_unreachable()
    {
        const string unreachable = "Host=127.0.0.1;Port=1;Database=none;Username=none;Password=none;Timeout=2;Pooling=false";

        Assert.Equal(HttpStatusCode.ServiceUnavailable, await GetReadyAsync(unreachable));
    }
}
