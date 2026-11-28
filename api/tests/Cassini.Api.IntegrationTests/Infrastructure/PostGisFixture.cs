using Npgsql;
using Testcontainers.PostgreSql;

namespace Cassini.Api.IntegrationTests.Infrastructure;

/// <summary>
/// One PostGIS container per test run. Each test gets its own empty database,
/// so tests never share state and migrations are always applied to a clean DB.
/// </summary>
public sealed class PostGisFixture : IAsyncLifetime
{
    // Same image as docker-compose.yml (multi-arch: amd64 + arm64).
    public const string Image = "imresamu/postgis:16-3.4";

    private readonly PostgreSqlContainer _container = new PostgreSqlBuilder()
        .WithImage(Image)
        .Build();

    public Task InitializeAsync() => _container.StartAsync();

    public Task DisposeAsync() => _container.DisposeAsync().AsTask();

    /// <summary>Creates a brand-new database (no extensions, no tables) and returns its connection string.</summary>
    public async Task<string> CreateEmptyDatabaseAsync()
    {
        var name = "t_" + Guid.NewGuid().ToString("N");
        await using (var conn = new NpgsqlConnection(_container.GetConnectionString()))
        {
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand($"CREATE DATABASE \"{name}\" TEMPLATE template0", conn);
            await cmd.ExecuteNonQueryAsync();
        }

        return new NpgsqlConnectionStringBuilder(_container.GetConnectionString())
        {
            Database = name,
            Pooling = false,
        }.ConnectionString;
    }
}

[CollectionDefinition(Name)]
public sealed class PostGisCollection : ICollectionFixture<PostGisFixture>
{
    public const string Name = "postgis";
}
