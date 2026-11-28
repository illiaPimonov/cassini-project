using Cassini.Api.Data;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Db;

[Collection(PostGisCollection.Name)]
public sealed class MigrationTests(PostGisFixture pg)
{
    [Fact]
    public async Task Migrations_apply_to_empty_postgis_and_create_all_tables()
    {
        var cs = await pg.CreateEmptyDatabaseAsync();

        await DatabaseSetup.MigrateAsync(cs);

        var tables = await Sql.ScalarAsync<long>(cs, """
            SELECT count(*) FROM information_schema.tables
            WHERE table_schema = 'public'
              AND table_name IN ('zones', 'reviews', 'devices', 'sessions', 'readings')
            """);
        Assert.Equal(5, tables);

        var postgis = await Sql.ScalarAsync<long>(cs, "SELECT count(*) FROM pg_extension WHERE extname = 'postgis'");
        Assert.Equal(1, postgis);
    }

    [Fact]
    public async Task Zone_geometry_is_polygon_with_srid_4326()
    {
        var cs = await pg.CreateEmptyDatabaseAsync();
        await DatabaseSetup.MigrateAsync(cs);

        var type = await Sql.ScalarAsync<string>(cs,
            "SELECT type || ':' || srid FROM geometry_columns WHERE f_table_name = 'zones' AND f_geometry_column = 'geometry'");
        Assert.Equal("POLYGON:4326", type);
    }

    [Fact]
    public async Task Migrations_are_idempotent_when_applied_twice()
    {
        var cs = await pg.CreateEmptyDatabaseAsync();
        await DatabaseSetup.MigrateAsync(cs);

        await DatabaseSetup.MigrateAsync(cs);

        var applied = await Sql.ScalarAsync<long>(cs, "SELECT count(*) FROM \"__EFMigrationsHistory\"");
        Assert.True(applied >= 1);
    }
}
