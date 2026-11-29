using System.Text.Json.Nodes;
using Cassini.Api.Data;
using Cassini.Api.IntegrationTests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Cassini.Api.IntegrationTests.Ingest;

[Collection(PostGisCollection.Name)]
public sealed class IngestSchemaTests(PostGisFixture pg) : IAsyncLifetime
{
    private string _cs = "";

    public async Task InitializeAsync()
    {
        _cs = await pg.CreateEmptyDatabaseAsync();
        await DatabaseSetup.MigrateAsync(_cs);
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private CassiniDbContext Db()
    {
        var builder = new DbContextOptionsBuilder<CassiniDbContext>();
        DatabaseSetup.Configure(builder, _cs);
        return new CassiniDbContext(builder.Options);
    }

    private static async Task<string> SqlStateOf(Func<Task> action) =>
        (await Assert.ThrowsAsync<PostgresException>(action)).SqlState;

    private static string RawInsert(string id, string platformAt = "2026-11-28T10:05:00Z", string payload = "\"00\"") => $"""
        INSERT INTO ingest.raw_messages (id, source_system, external_device_id, asset, platform_at, received_at,
                                         simulated, payload_format, raw_payload, decode_status)
        VALUES ('{id}', 'cassini-mock', 'dev-1', 'payload', '{platformAt}', now(), true, 'v2', '{payload}', 'decoded')
        """;

    private static string ObservationInsert(string id, string rawId) => $"""
        INSERT INTO ingest.observations (id, raw_message_id, decoder_version, sensor_type, sensor_type_name, payload_hex,
                                         message_at, start_time_ms, interval_start, interval_end, interval_seconds,
                                         warnings, codes, kineis, created_at, updated_at)
        VALUES ('{id}', '{rawId}', 'v1', 0, 'acoustic', '00', '2026-11-28T10:04:58Z', 200000,
                '2026-11-28T10:03:20Z', '2026-11-28T10:04:20Z', 60, '[]', jsonb_build_object(), jsonb_build_object(), now(), now())
        """;

    private static string AcousticInsert(string observationId) => $"""
        INSERT INTO ingest.acoustic_details (observation_id, clipping, start_level, end_level, peak_level, peak_offset_ms,
                                             low_share, mid_share, impulse_type, impulse_type_name)
        VALUES ('{observationId}', false, 20, 30, 200, 16000, 10, 20, 2, 'dual')
        """;

    private static string ImpulseInsert(string observationId, int seq) => $"""
        INSERT INTO ingest.impulses (observation_id, seq, peak_offset_ms, peak_at, peak_level)
        VALUES ('{observationId}', {seq}, 1600, '2026-11-28T10:03:21.6Z', 180)
        """;

    private const string Raw1 = "aaaaaaaa-0000-4000-8000-000000000001";
    private const string Raw2 = "aaaaaaaa-0000-4000-8000-000000000002";
    private const string Obs1 = "bbbbbbbb-0000-4000-8000-000000000001";
    private const string Obs2 = "bbbbbbbb-0000-4000-8000-000000000002";

    [Fact]
    public async Task Migration_creates_ingest_tables_in_their_own_schema()
    {
        var tables = await Sql.ScalarAsync<string[]>(_cs, """
            SELECT array_agg(table_name::text ORDER BY table_name) FROM information_schema.tables
            WHERE table_schema = 'ingest'
            """);

        Assert.Equal(["acoustic_details", "field_events", "impulses", "observation_analysis", "observations", "raw_messages"], tables!);
        Assert.Equal(0, await Sql.ScalarAsync<long>(_cs, """
            SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'
              AND table_name IN ('raw_messages', 'observations', 'acoustic', 'acoustic_details', 'impulses', 'field_events')
            """));
    }

    [Fact]
    public async Task Migration_leaves_existing_python_tables_with_the_same_names_untouched()
    {
        var cs = await pg.CreateEmptyDatabaseAsync();
        await Sql.ExecAsync(cs, """
            CREATE TABLE raw_messages (id bigint PRIMARY KEY, device_id text NOT NULL);
            CREATE TABLE observations (id bigint PRIMARY KEY, raw_message_id bigint UNIQUE REFERENCES raw_messages(id));
            CREATE TABLE acoustic (observation_id bigint PRIMARY KEY REFERENCES observations(id));
            CREATE TABLE impulses (id bigint PRIMARY KEY, observation_id bigint REFERENCES observations(id));
            CREATE VIEW v_acoustic AS SELECT o.id FROM observations o JOIN acoustic a ON a.observation_id = o.id;
            INSERT INTO raw_messages VALUES (1, 'legacy');
            """);

        await DatabaseSetup.MigrateAsync(cs);

        Assert.Equal("legacy", await Sql.ScalarAsync<string>(cs, "SELECT device_id FROM public.raw_messages WHERE id = 1"));
        Assert.Equal(1L, await Sql.ScalarAsync<long>(cs, "SELECT count(*) FROM pg_views WHERE viewname = 'v_acoustic'"));
        Assert.Equal(6L, await Sql.ScalarAsync<long>(cs,
            "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'ingest'"));
    }

    [Fact]
    public async Task Raw_message_redelivery_key_is_unique()
    {
        await Sql.ExecAsync(_cs, RawInsert(Raw1));

        var state = await SqlStateOf(() => Sql.ExecAsync(_cs, RawInsert(Raw2)));

        Assert.Equal(PostgresErrorCodes.UniqueViolation, state);
        await Sql.ExecAsync(_cs, RawInsert(Raw2, platformAt: "2026-11-28T10:06:00Z")); // another platform time is fine
        var key = await Sql.ScalarAsync<string>(_cs, """
            SELECT pg_get_indexdef(i.indexrelid) FROM pg_index i
            WHERE i.indrelid = 'ingest.raw_messages'::regclass AND i.indisunique AND NOT i.indisprimary
            """);
        Assert.Contains("(source_system, simulated, external_device_id, asset, platform_at)", key);
    }

    [Fact]
    public async Task Observation_raw_message_id_is_unique()
    {
        await Sql.ExecAsync(_cs, RawInsert(Raw1));
        await Sql.ExecAsync(_cs, ObservationInsert(Obs1, Raw1));

        var state = await SqlStateOf(() => Sql.ExecAsync(_cs, ObservationInsert(Obs2, Raw1)));

        Assert.Equal(PostgresErrorCodes.UniqueViolation, state);
    }

    [Fact]
    public async Task Impulse_pair_observation_id_and_seq_is_unique()
    {
        await Sql.ExecAsync(_cs, RawInsert(Raw1));
        await Sql.ExecAsync(_cs, ObservationInsert(Obs1, Raw1));
        await Sql.ExecAsync(_cs, AcousticInsert(Obs1));
        await Sql.ExecAsync(_cs, ImpulseInsert(Obs1, 1));

        var state = await SqlStateOf(() => Sql.ExecAsync(_cs, ImpulseInsert(Obs1, 1)));

        Assert.Equal(PostgresErrorCodes.UniqueViolation, state);
        await Sql.ExecAsync(_cs, ImpulseInsert(Obs1, 2));
    }

    [Fact]
    public async Task Every_foreign_key_in_ingest_schema_has_an_index()
    {
        // FK columns must be the leading columns of some index on the same table.
        const string unindexedFks = """
            SELECT coalesce(array_agg(c.conname::text), '{}') FROM pg_constraint c
            WHERE c.contype = 'f' AND c.connamespace = 'ingest'::regnamespace
              AND NOT EXISTS (
                SELECT 1 FROM pg_index i
                WHERE i.indrelid = c.conrelid
                  AND (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] = c.conkey)
            """;
        var fkCount = await Sql.ScalarAsync<long>(_cs,
            "SELECT count(*) FROM pg_constraint WHERE contype = 'f' AND connamespace = 'ingest'::regnamespace");

        Assert.Empty((await Sql.ScalarAsync<string[]>(_cs, unindexedFks))!);
        Assert.Equal(6, fkCount); // events->zones, raw<-obs, events<-obs, obs<-acoustic, acoustic<-impulses, obs<-analysis

        // The check itself must notice a missing index.
        await Sql.ExecAsync(_cs, "DROP INDEX ingest.ix_observations_field_event_id");
        Assert.Equal(["fk_observations_field_events_field_event_id"], (await Sql.ScalarAsync<string[]>(_cs, unindexedFks))!);
    }

    [Theory]
    [InlineData("""{"payload":"0c35","nested":{"list":[1,2.5,-121.5,null,true],"big":123456789012345678901234567890},"text":"Zürich é ✓"}""")]
    [InlineData("\"F4082100F20310281F0000000000000000000000\"")]
    [InlineData("true")]
    [InlineData("[1,2,3]")]
    public async Task Raw_payload_jsonb_is_stored_without_loss(string payload)
    {
        await using (var db = Db())
        {
            db.RawMessages.Add(new RawMessage
            {
                Id = Guid.Parse(Raw1), SourceSystem = "allthingstalk", ExternalDeviceId = "dev-1", Asset = "payload",
                PlatformAt = DateTimeOffset.Parse("2026-11-28T10:05:00Z"), ReceivedAt = DateTimeOffset.UtcNow,
                Simulated = false, PayloadFormat = "v2", RawPayload = payload, DecodeStatus = "failed",
                DecodeError = "test", DecoderVersion = "v1",
            });
            await db.SaveChangesAsync();
        }

        await using var read = Db();
        var stored = await read.RawMessages.AsNoTracking().SingleAsync();
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(payload), JsonNode.Parse(stored.RawPayload)), stored.RawPayload);
        Assert.Equal("jsonb", await Sql.ScalarAsync<string>(_cs, "SELECT pg_typeof(raw_payload)::text FROM ingest.raw_messages"));
    }

    [Fact]
    public async Task Unavailable_acoustic_values_are_stored_as_null()
    {
        await Sql.ExecAsync(_cs, RawInsert(Raw1));
        await Sql.ExecAsync(_cs, ObservationInsert(Obs1, Raw1));
        await using (var db = Db())
        {
            db.AcousticDetails.Add(new AcousticDetails
            {
                ObservationId = Guid.Parse(Obs1), Clipping = false, StartLevel = 20, EndLevel = 30, PeakLevel = 200,
                PeakOffsetMs = 16000, WidthLeftMs = null, WidthRightMs = 800, LowShare = 10, MidShare = 20,
                HighShare = 33, ImpulseType = 2, ImpulseTypeName = "dual", DualExtraCount = 1,
            });
            db.Impulses.Add(new Impulse
            {
                ObservationId = Guid.Parse(Obs1), Seq = 2, PeakOffsetMs = 32000,
                PeakAt = DateTimeOffset.Parse("2026-11-28T10:03:52Z"), PeakLevel = 220,
            });
            await db.SaveChangesAsync();
        }

        Assert.True(await Sql.ScalarAsync<bool>(_cs, """
            SELECT width_left_ms IS NULL AND periodic_mean_period_ms IS NULL AND periodic_dominant_freq_hz IS NULL
               AND width_right_ms = 800
            FROM ingest.acoustic_details
            """));
        Assert.True(await Sql.ScalarAsync<bool>(_cs, """
            SELECT duration_ms IS NULL AND duration_max_ms IS NULL AND dominant_freq_hz IS NULL AND low_share IS NULL
            FROM ingest.impulses
            """));
    }

    [Theory]
    [InlineData("payload_format", "'v3'")]
    [InlineData("decode_status", "'unknown'")]
    public async Task Raw_message_enumerations_are_checked(string column, string value)
    {
        await Sql.ExecAsync(_cs, RawInsert(Raw1));

        var state = await SqlStateOf(() => Sql.ExecAsync(_cs,
            $"UPDATE ingest.raw_messages SET {column} = {value} WHERE id = '{Raw1}'"));

        Assert.Equal(PostgresErrorCodes.CheckViolation, state);
    }

    [Fact]
    public async Task Observation_interval_end_cannot_be_before_start()
    {
        await Sql.ExecAsync(_cs, RawInsert(Raw1));
        await Sql.ExecAsync(_cs, ObservationInsert(Obs1, Raw1));

        var state = await SqlStateOf(() => Sql.ExecAsync(_cs,
            $"UPDATE ingest.observations SET interval_end = interval_start - interval '1 second' WHERE id = '{Obs1}'"));

        Assert.Equal(PostgresErrorCodes.CheckViolation, state);
    }

    [Fact]
    public async Task Field_event_zone_is_optional_but_must_exist_when_set()
    {
        await Sql.ExecAsync(_cs, """
            INSERT INTO ingest.field_events (id, zone_id, title, occurred_at, created_at)
            VALUES (gen_random_uuid(), NULL, 'no zone', '2026-11-28T10:00:00Z', now())
            """);

        var state = await SqlStateOf(() => Sql.ExecAsync(_cs, """
            INSERT INTO ingest.field_events (id, zone_id, title, occurred_at, created_at)
            VALUES (gen_random_uuid(), gen_random_uuid(), 'bad zone', '2026-11-28T10:00:00Z', now())
            """));

        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, state);
    }

    [Fact]
    public async Task Field_event_zone_is_unique_one_incident_per_zone()
    {
        var zone = Guid.NewGuid();
        await Sql.ExecAsync(_cs, $"""
            INSERT INTO zones (id, kind, geometry, hypothesis, observed_at, status, version, is_demo)
            VALUES ('{zone}', 'snow', ST_MakeEnvelope(15, 50, 15.1, 50.1, 4326), 'h', '2026-11-28T10:00:00Z', 'pending', 1, false)
            """);
        string Insert() => $"""
            INSERT INTO ingest.field_events (id, zone_id, title, occurred_at, created_at)
            VALUES (gen_random_uuid(), '{zone}', 'Incident', '2026-11-28T10:00:00Z', now())
            """;
        await Sql.ExecAsync(_cs, Insert());

        Assert.Equal(PostgresErrorCodes.UniqueViolation, await SqlStateOf(() => Sql.ExecAsync(_cs, Insert())));
    }

    private static string AnalysisInsert(string observationId, string status = "'ok'", string errorCode = "NULL",
        string features = "'{\"peakContrast\": 170}'", int version = 1) => $"""
        INSERT INTO ingest.observation_analysis (observation_id, analyzer_version, status, error_code, features,
                                                 decoder_version, updated_at)
        VALUES ('{observationId}', {version}, {status}, {errorCode}, {features}, 'v1', now())
        """;

    [Fact]
    public async Task Observation_has_at_most_one_analysis_removed_with_the_observation()
    {
        await Sql.ExecAsync(_cs, RawInsert(Raw1));
        await Sql.ExecAsync(_cs, ObservationInsert(Obs1, Raw1));
        await Sql.ExecAsync(_cs, AnalysisInsert(Obs1));

        Assert.Equal(PostgresErrorCodes.UniqueViolation, await SqlStateOf(() => Sql.ExecAsync(_cs, AnalysisInsert(Obs1))));
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateOf(() => Sql.ExecAsync(_cs, AnalysisInsert(Obs2))));

        await Sql.ExecAsync(_cs, $"DELETE FROM ingest.observations WHERE id = '{Obs1}'");
        Assert.Equal(0L, await Sql.ScalarAsync<long>(_cs, "SELECT count(*) FROM ingest.observation_analysis"));
    }

    [Theory]
    [InlineData("'unknown'", "NULL", "'{}'", 1)]       // status enumeration
    [InlineData("'ok'", "NULL", "NULL", 1)]            // ok needs features
    [InlineData("'ok'", "'x'", "'{}'", 1)]             // ok has no error code
    [InlineData("'failed'", "NULL", "NULL", 1)]        // failed needs an error code
    [InlineData("'failed'", "'x'", "'{}'", 1)]         // failed has no features
    [InlineData("'ok'", "NULL", "'{}'", 0)]            // versions start at 1
    public async Task Analysis_status_error_code_and_features_are_checked(string status, string errorCode, string features, int version)
    {
        await Sql.ExecAsync(_cs, RawInsert(Raw1));
        await Sql.ExecAsync(_cs, ObservationInsert(Obs1, Raw1));

        var state = await SqlStateOf(() => Sql.ExecAsync(_cs, AnalysisInsert(Obs1, status, errorCode, features, version)));

        Assert.Equal(PostgresErrorCodes.CheckViolation, state);
    }

    [Theory]
    [InlineData("'stale'", "NULL", "'{}'")]
    [InlineData("'stale'", "'invalid_input'", "NULL")]
    [InlineData("'failed'", "'invalid_input'", "NULL")]
    public async Task Stale_keeps_whatever_the_previous_result_had(string status, string errorCode, string features)
    {
        await Sql.ExecAsync(_cs, RawInsert(Raw1));
        await Sql.ExecAsync(_cs, ObservationInsert(Obs1, Raw1));

        await Sql.ExecAsync(_cs, AnalysisInsert(Obs1, status, errorCode, features));
    }
}
