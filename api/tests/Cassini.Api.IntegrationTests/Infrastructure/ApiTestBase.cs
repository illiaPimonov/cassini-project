using System.Globalization;
using Cassini.Api.Data;

namespace Cassini.Api.IntegrationTests.Infrastructure;

/// <summary>Per-test API instance over its own freshly migrated database.</summary>
public abstract class ApiTestBase(PostGisFixture pg) : IAsyncLifetime
{
    protected string ConnectionString { get; private set; } = "";
    protected HttpClient Client { get; private set; } = null!;
    private CassiniApiFactory? _factory;

    public async Task InitializeAsync()
    {
        ConnectionString = await pg.CreateEmptyDatabaseAsync();
        await DatabaseSetup.MigrateAsync(ConnectionString);
        _factory = new CassiniApiFactory(ConnectionString);
        Client = _factory.CreateClient();
    }

    public async Task DisposeAsync()
    {
        Client.Dispose();
        if (_factory is not null)
            await _factory.DisposeAsync();
    }

    /// <summary>Inserts a rectangular zone directly in the DB and returns its id.</summary>
    protected async Task<Guid> InsertZoneAsync(
        double west, double south, double east, double north,
        string observedAt = "2026-01-01T00:00:00Z", string status = "pending", string kind = "snow", int version = 1)
    {
        var id = Guid.NewGuid();
        var inv = CultureInfo.InvariantCulture;
        await Sql.ExecAsync(ConnectionString, string.Format(inv, """
            INSERT INTO zones (id, kind, geometry, hypothesis, observed_at, status, version)
            VALUES ('{0}', '{1}', ST_MakeEnvelope({2}, {3}, {4}, {5}, 4326), 'test zone', '{6}', '{7}', {8})
            """, id, kind, west, south, east, north, observedAt, status, version));
        return id;
    }
}
