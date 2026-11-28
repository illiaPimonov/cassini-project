using Cassini.Api.Data;
using Cassini.Api.IntegrationTests.Infrastructure;
using Npgsql;

namespace Cassini.Api.IntegrationTests.Db;

[Collection(PostGisCollection.Name)]
public sealed class ConstraintTests(PostGisFixture pg) : IAsyncLifetime
{
    private const string ZoneId = "11111111-1111-1111-1111-111111111111";
    private const string DeviceId = "22222222-2222-2222-2222-222222222222";
    private const string SessionId = "33333333-3333-3333-3333-333333333333";

    private string _cs = "";

    public async Task InitializeAsync()
    {
        _cs = await pg.CreateEmptyDatabaseAsync();
        await DatabaseSetup.MigrateAsync(_cs);
        await Sql.ExecAsync(_cs, $"""
            INSERT INTO zones (id, kind, geometry, hypothesis, observed_at, status, version)
            VALUES ('{ZoneId}', 'snow',
                    ST_GeomFromText('POLYGON((30 50, 31 50, 31 51, 30 51, 30 50))', 4326),
                    'demo', '2026-01-01T00:00:00Z', 'pending', 1);
            INSERT INTO devices (id, label, sensor_type, unit) VALUES ('{DeviceId}', 'demo', 'humidity', '%');
            INSERT INTO sessions (id, device_id, started_at) VALUES ('{SessionId}', '{DeviceId}', '2026-01-01T00:00:00Z');
            """);
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private static async Task<string> SqlStateOf(Func<Task> action)
    {
        var ex = await Assert.ThrowsAsync<PostgresException>(action);
        return ex.SqlState;
    }

    private string Review(int zoneVersion) => $"""
        INSERT INTO reviews (id, zone_id, decision, note, reviewed_at, zone_version)
        VALUES (gen_random_uuid(), '{ZoneId}', 'confirmed', NULL, now(), {zoneVersion})
        """;

    [Fact]
    public async Task Review_pair_zone_id_and_zone_version_is_unique()
    {
        await Sql.ExecAsync(_cs, Review(1));

        var state = await SqlStateOf(() => Sql.ExecAsync(_cs, Review(1)));

        Assert.Equal(PostgresErrorCodes.UniqueViolation, state);
        await Sql.ExecAsync(_cs, Review(2)); // next version is fine
    }

    [Fact]
    public async Task Review_requires_existing_zone()
    {
        var state = await SqlStateOf(() => Sql.ExecAsync(_cs, """
            INSERT INTO reviews (id, zone_id, decision, reviewed_at, zone_version)
            VALUES (gen_random_uuid(), gen_random_uuid(), 'confirmed', now(), 1)
            """));

        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, state);
    }

    [Fact]
    public async Task Reading_primary_key_is_session_id_and_sequence()
    {
        const string insert = $"""
            INSERT INTO readings (session_id, sequence, observed_at, received_at, value)
            VALUES ('{SessionId}', 1, '2026-01-01T00:05:00Z', now(), 40.5)
            """;
        await Sql.ExecAsync(_cs, insert);

        var state = await SqlStateOf(() => Sql.ExecAsync(_cs, insert));

        Assert.Equal(PostgresErrorCodes.UniqueViolation, state);
        var pk = await Sql.ScalarAsync<string>(_cs,
            "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'readings'::regclass AND contype = 'p'");
        Assert.Equal("PRIMARY KEY (session_id, sequence)", pk);
    }

    [Fact]
    public async Task Session_ended_at_cannot_be_before_started_at()
    {
        var state = await SqlStateOf(() => Sql.ExecAsync(_cs,
            $"UPDATE sessions SET ended_at = '2025-12-31T23:59:59Z' WHERE id = '{SessionId}'"));

        Assert.Equal(PostgresErrorCodes.CheckViolation, state);
    }

    [Fact]
    public async Task Session_ended_at_may_equal_started_at_or_be_null()
    {
        await Sql.ExecAsync(_cs, $"UPDATE sessions SET ended_at = started_at WHERE id = '{SessionId}'");
        await Sql.ExecAsync(_cs, $"UPDATE sessions SET ended_at = NULL WHERE id = '{SessionId}'");
    }

    [Theory]
    [InlineData("zones", "gist", "(geometry)")]
    [InlineData("zones", "btree", "(observed_at)")]
    [InlineData("readings", "btree", "(session_id, observed_at)")]
    public async Task Required_index_exists(string table, string method, string columns)
    {
        var count = await Sql.ScalarAsync<long>(_cs, $"""
            SELECT count(*) FROM pg_indexes
            WHERE schemaname = 'public' AND tablename = '{table}'
              AND indexdef LIKE '% USING {method} {columns}'
            """);

        Assert.Equal(1, count);
    }
}
