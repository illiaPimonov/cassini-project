using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Ingest;

[Collection(PostGisCollection.Name)]
public sealed class IngestApiTests(PostGisFixture pg) : ApiTestBase(pg)
{
    private static JsonNode Fixture(string name) => JsonNode.Parse(
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "contracts", "fixtures", $"{name}.json")))!;

    private Task<HttpResponseMessage> PostAsync(string json) =>
        Client.PostAsync("/ingest/messages", new StringContent(json, Encoding.UTF8, "application/json"));

    private Task<HttpResponseMessage> PostAsync(JsonNode message) => PostAsync(message.ToJsonString());

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    private async Task<(long Raw, long Observations, long Acoustic, long Impulses)> CountsAsync() => (
        await Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM ingest.raw_messages"),
        await Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM ingest.observations"),
        await Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM ingest.acoustic_details"),
        await Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM ingest.impulses"));

    private static (string Raw, string? Observation) Ids(JsonElement body) => (
        body.GetProperty("rawMessageId").GetString()!,
        body.GetProperty("observationId").ValueKind == JsonValueKind.Null ? null : body.GetProperty("observationId").GetString());

    [Fact]
    public async Task First_import_returns_201_with_ids_and_stores_raw_and_derived_records()
    {
        using var response = await PostAsync(Fixture("mock_v2"));

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var body = await BodyAsync(response);
        var (raw, observation) = Ids(body);
        Assert.True(Guid.TryParse(raw, out _));
        Assert.True(Guid.TryParse(observation, out _));
        Assert.Equal("decoded", body.GetProperty("decodeStatus").GetString());
        Assert.Equal("created", body.GetProperty("outcome").GetString());
        Assert.Equal((1L, 1L, 1L, 2L), await CountsAsync());

        Assert.True(await Sql.ScalarAsync<bool>(ConnectionString, $"""
            SELECT r.simulated AND r.source_system = 'cassini-mock' AND r.payload_format = 'v2'
               AND r.decoder_version = 'mvp-kineis-v2/1' AND r.platform_at = '2026-11-28T10:05:00Z'
               AND o.interval_start = '2026-11-28T10:03:20Z' AND o.interval_end = '2026-11-28T10:04:20Z'
               AND o.message_at = '2026-11-28T10:04:58Z' AND o.field_event_id IS NULL
               AND a.width_left_ms IS NULL AND a.width_right_ms = 800 AND a.high_share = 33
               AND o.kineis -> 'doppler' ->> 'lat' = '50.45' AND o.codes ->> 'slow_peak_level' = '200'
            FROM ingest.raw_messages r
            JOIN ingest.observations o ON o.raw_message_id = r.id
            JOIN ingest.acoustic_details a ON a.observation_id = o.id
            WHERE r.id = '{raw}' AND o.id = '{observation}'
            """));
        Assert.Equal("1:1600:128:1000|2:32000:-:-", await Sql.ScalarAsync<string>(ConnectionString, """
            SELECT string_agg(seq || ':' || peak_offset_ms || ':' || coalesce(duration_max_ms::text, '-') || ':'
                              || coalesce(dominant_freq_hz::text, '-'), '|' ORDER BY seq)
            FROM ingest.impulses
            """));
    }

    [Fact]
    public async Task Raw_payload_is_stored_as_received()
    {
        var message = Fixture("mock_v2");
        using var _ = await PostAsync(message);

        var stored = await Sql.ScalarAsync<string>(ConnectionString, "SELECT raw_payload::text FROM ingest.raw_messages");
        Assert.True(JsonNode.DeepEquals(message["rawPayload"], JsonNode.Parse(stored!)));
    }

    [Fact]
    public async Task Identical_repeat_returns_200_with_the_same_ids_and_writes_nothing()
    {
        using var first = await PostAsync(Fixture("mock_v2"));
        var receivedAt = await Sql.ScalarAsync<DateTime>(ConnectionString, "SELECT received_at FROM ingest.raw_messages");

        using var second = await PostAsync(Fixture("mock_v2"));

        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        var body = await BodyAsync(second);
        Assert.Equal(Ids(await BodyAsync(first)), Ids(body));
        Assert.Equal("duplicate", body.GetProperty("outcome").GetString());
        Assert.Equal((1L, 1L, 1L, 2L), await CountsAsync());
        Assert.Equal(receivedAt, await Sql.ScalarAsync<DateTime>(ConnectionString, "SELECT received_at FROM ingest.raw_messages"));
    }

    [Fact]
    public async Task Same_key_written_with_other_time_zone_notation_is_the_same_message()
    {
        using var first = await PostAsync(Fixture("mock_v2"));
        var other = Fixture("mock_v2");
        other["platformAt"] = "2026-11-28T12:05:00+02:00";

        using var second = await PostAsync(other);

        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        Assert.Equal(Ids(await BodyAsync(first)), Ids(await BodyAsync(second)));
    }

    [Fact]
    public async Task Parallel_double_delivery_stores_one_raw_message_and_one_observation()
    {
        var json = Fixture("mock_v2").ToJsonString();

        var responses = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => PostAsync(json)));

        var statuses = responses.Select(r => r.StatusCode).ToList();
        Assert.Equal(1, statuses.Count(s => s == HttpStatusCode.Created));
        Assert.Equal(7, statuses.Count(s => s == HttpStatusCode.OK));
        var ids = await Task.WhenAll(responses.Select(async r => Ids(await BodyAsync(r))));
        Assert.Single(ids.Distinct());
        Assert.Equal((1L, 1L, 1L, 2L), await CountsAsync());
        foreach (var r in responses)
            r.Dispose();
    }

    [Fact]
    public async Task Changed_raw_payload_with_the_same_key_returns_409_and_changes_nothing()
    {
        using var _ = await PostAsync(Fixture("mock_v2"));
        var changed = Fixture("mock_v2");
        changed["rawPayload"]!["snr"] = 3.0;

        using var response = await PostAsync(changed);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal((1L, 1L, 1L, 2L), await CountsAsync());
        Assert.Equal("12.5", await Sql.ScalarAsync<string>(ConnectionString, "SELECT raw_payload ->> 'snr' FROM ingest.raw_messages"));
    }

    [Fact]
    public async Task Demo_sketch_is_stored_raw_only_with_a_clear_status()
    {
        using var response = await PostAsync(Fixture("demo_sketch"));

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var body = await BodyAsync(response);
        Assert.Null(Ids(body).Observation);
        Assert.Equal("raw_only", body.GetProperty("decodeStatus").GetString());
        Assert.Equal((1L, 0L, 0L, 0L), await CountsAsync());
        Assert.True(await Sql.ScalarAsync<bool>(ConnectionString, """
            SELECT payload_format = 'demo_sketch' AND decode_status = 'raw_only' AND NOT simulated
               AND decoder_version IS NULL AND decode_error IS NULL
               AND raw_payload = '"F4082100F20310281F0000000000000000000000"'::jsonb
            FROM ingest.raw_messages
            """));
    }

    [Fact]
    public async Task Decode_error_keeps_the_original_and_the_reason()
    {
        using var response = await PostAsync(Fixture("decode_error"));

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        Assert.Equal("failed", (await BodyAsync(response)).GetProperty("decodeStatus").GetString());
        Assert.Equal((1L, 0L, 0L, 0L), await CountsAsync());
        Assert.True(await Sql.ScalarAsync<bool>(ConnectionString, """
            SELECT decode_status = 'failed' AND decode_error = 'expected 20..23 bytes, got 2'
               AND decoder_version = 'mvp-kineis-v2/1' AND raw_payload = '{"payload": "0102"}'::jsonb
            FROM ingest.raw_messages
            """));
    }

    public static TheoryData<string, string> BrokenContracts => new()
    {
        { "not json", "{ this is not json" },
        { "empty body", "" },
        { "array", "[]" },
        { "unknown field", Fixture("mock_v2").AsObject().Also(o => o["extra"] = 1).ToJsonString() },
        { "missing field", Fixture("mock_v2").AsObject().Also(o => o.Remove("asset")).ToJsonString() },
        { "wrong type", Fixture("mock_v2").AsObject().Also(o => o["simulated"] = "yes").ToJsonString() },
        { "null string", Fixture("mock_v2").AsObject().Also(o => o["asset"] = null).ToJsonString() },
        { "v2 without result", Fixture("mock_v2").AsObject().Also(o => o.Remove("decoded")).ToJsonString() },
        { "naive time", Fixture("mock_v2").AsObject().Also(o => o["platformAt"] = "2026-11-28T10:05:00").ToJsonString() },
        { "analysis status stale", Fixture("mock_v2").AsObject().Also(o => o["acousticAnalysis"]!["status"] = "stale").ToJsonString() },
        { "unknown analysis feature", Fixture("mock_v2").AsObject().Also(o => o["acousticAnalysis"]!["features"]!["extra"] = 1).ToJsonString() },
        { "analysis on decode error", Fixture("decode_error").AsObject().Also(o => o["acousticAnalysis"] = Fixture("mock_v2")["acousticAnalysis"]!.DeepClone()).ToJsonString() },
        { "analysis on demo_sketch", Fixture("demo_sketch").AsObject().Also(o => o["acousticAnalysis"] = Fixture("mock_v2")["acousticAnalysis"]!.DeepClone()).ToJsonString() },
    };

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Message_with_or_without_analysis_is_accepted(bool withAnalysis)
    {
        var message = Fixture("mock_v2");
        if (!withAnalysis)
            message.AsObject().Remove("acousticAnalysis");

        using var response = await PostAsync(message);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        Assert.Equal("decoded", (await BodyAsync(response)).GetProperty("decodeStatus").GetString());
        Assert.Equal((1L, 1L, 1L, 2L), await CountsAsync());
    }

    [Fact]
    public async Task Failed_analysis_keeps_the_message_and_its_decode_status()
    {
        var message = Fixture("mock_v2");
        message["acousticAnalysis"] = new JsonObject
        {
            ["analyzerVersion"] = 1, ["status"] = "failed", ["errorCode"] = "analyzer_error", ["features"] = null,
        };

        using var response = await PostAsync(message);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        Assert.Equal("decoded", (await BodyAsync(response)).GetProperty("decodeStatus").GetString());
        Assert.Equal((1L, 1L, 1L, 2L), await CountsAsync());
    }

    [Theory]
    [MemberData(nameof(BrokenContracts))]
    public async Task Broken_http_contract_returns_400_and_stores_nothing(string _, string json)
    {
        using var response = await PostAsync(json);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal((0L, 0L, 0L, 0L), await CountsAsync());
    }

    [Fact]
    public async Task Everything_is_written_in_one_transaction()
    {
        // Fault injection: the last insert (impulses) fails, so nothing of the message may remain.
        await Sql.ExecAsync(ConnectionString, """
            CREATE FUNCTION ingest.fail_impulse() RETURNS trigger LANGUAGE plpgsql AS
              $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$;
            CREATE TRIGGER fail_impulse BEFORE INSERT ON ingest.impulses FOR EACH ROW EXECUTE FUNCTION ingest.fail_impulse();
            """);

        HttpStatusCode? status = null;
        try
        {
            using var response = await PostAsync(Fixture("mock_v2"));
            status = response.StatusCode;
        }
        catch (Exception)
        {
            // TestServer may rethrow the unhandled server exception instead of returning 500.
        }

        Assert.True(status is null or HttpStatusCode.InternalServerError, $"unexpected {status}");
        Assert.Equal((0L, 0L, 0L, 0L), await CountsAsync());
    }

    [Fact]
    public async Task New_decoder_version_reprocesses_keeping_observation_id_and_event_link()
    {
        using var first = await PostAsync(Fixture("mock_v2"));
        var (raw, observation) = Ids(await BodyAsync(first));
        var eventId = Guid.NewGuid();
        await Sql.ExecAsync(ConnectionString, $"""
            INSERT INTO ingest.field_events (id, title, occurred_at, created_at) VALUES ('{eventId}', 'test run', now(), now());
            UPDATE ingest.observations SET field_event_id = '{eventId}' WHERE id = '{observation}';
            """);

        var reprocessed = Fixture("mock_v2");
        var d = reprocessed["decoded"]!;
        d["decoderVersion"] = "mvp-kineis-v2/2";
        d["acoustic"]!["peakLevel"] = 201;
        d["impulses"]!.AsArray().RemoveAt(1);
        d["warnings"] = new JsonArray("level scale changed");
        using var response = await PostAsync(reprocessed);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await BodyAsync(response);
        Assert.Equal((raw, observation), Ids(body));
        Assert.Equal("reprocessed", body.GetProperty("outcome").GetString());
        Assert.Equal((1L, 1L, 1L, 1L), await CountsAsync());
        Assert.True(await Sql.ScalarAsync<bool>(ConnectionString, $"""
            SELECT r.decoder_version = 'mvp-kineis-v2/2' AND o.decoder_version = 'mvp-kineis-v2/2'
               AND o.field_event_id = '{eventId}' AND a.peak_level = 201
               AND o.warnings = '["level scale changed"]'::jsonb AND o.updated_at >= o.created_at
            FROM ingest.raw_messages r
            JOIN ingest.observations o ON o.raw_message_id = r.id
            JOIN ingest.acoustic_details a ON a.observation_id = o.id
            """));

        // Repeating the reprocessed message is now an identical repeat.
        using var again = await PostAsync(reprocessed);
        Assert.Equal("duplicate", (await BodyAsync(again)).GetProperty("outcome").GetString());
    }

    [Fact]
    public async Task Reprocessing_cannot_drop_an_observation_linked_to_an_event()
    {
        using var first = await PostAsync(Fixture("mock_v2"));
        var (_, observation) = Ids(await BodyAsync(first));
        await Sql.ExecAsync(ConnectionString, $"""
            INSERT INTO ingest.field_events (id, title, occurred_at, created_at) VALUES ('{Guid.Empty}', 't', now(), now());
            UPDATE ingest.observations SET field_event_id = '{Guid.Empty}' WHERE id = '{observation}';
            """);
        var failed = Fixture("mock_v2");
        failed.AsObject().Remove("decoded");
        failed.AsObject().Remove("acousticAnalysis");
        failed["decodeError"] = new JsonObject { ["decoderVersion"] = "mvp-kineis-v2/2", ["message"] = "new rule" };

        using var response = await PostAsync(failed);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal((1L, 1L, 1L, 2L), await CountsAsync());
    }

    [Fact]
    public async Task Reprocessing_to_a_decode_error_removes_an_unlinked_observation_and_keeps_the_raw_message()
    {
        using var first = await PostAsync(Fixture("mock_v2"));
        var (raw, _) = Ids(await BodyAsync(first));
        var failed = Fixture("mock_v2");
        failed.AsObject().Remove("decoded");
        failed.AsObject().Remove("acousticAnalysis");
        failed["decodeError"] = new JsonObject { ["decoderVersion"] = "mvp-kineis-v2/2", ["message"] = "new rule" };

        using var response = await PostAsync(failed);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await BodyAsync(response);
        Assert.Equal((raw, (string?)null), Ids(body));
        Assert.Equal("failed", body.GetProperty("decodeStatus").GetString());
        Assert.Equal((1L, 0L, 0L, 0L), await CountsAsync());
    }

    [Fact]
    public async Task Demo_sketch_retagged_as_v2_is_decoded_into_an_observation()
    {
        var sketch = Fixture("demo_sketch");
        using var first = await PostAsync(sketch);
        var (raw, _) = Ids(await BodyAsync(first));
        var v2 = Fixture("mock_v2");
        foreach (var key in new[] { "sourceSystem", "deviceExternalId", "asset", "platformAt", "simulated" })
            v2[key] = sketch[key]!.DeepClone();
        v2["rawPayload"] = sketch["rawPayload"]!.DeepClone();

        using var response = await PostAsync(v2);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await BodyAsync(response);
        Assert.Equal(raw, Ids(body).Raw);
        Assert.NotNull(Ids(body).Observation);
        Assert.Equal((1L, 1L, 1L, 2L), await CountsAsync());
    }
}

internal static class JsonNodeTestExtensions
{
    public static JsonObject Also(this JsonObject node, Action<JsonObject> change)
    {
        change(node);
        return node;
    }
}
