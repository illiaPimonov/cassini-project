using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Ingest;

/// <summary>Stored result of the external acoustic analysis: ingest.observation_analysis and GET /observations/{id}.</summary>
[Collection(PostGisCollection.Name)]
public sealed class AnalysisApiTests(PostGisFixture pg) : ApiTestBase(pg)
{
    private static JsonNode Fixture(string name) => JsonNode.Parse(
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "contracts", "fixtures", $"{name}.json")))!;

    /// <summary>mock_v2 with another analyzer version and a recognisable peakContrast; null removes the field.</summary>
    private static JsonNode Message(int? analyzerVersion = 1, double peakContrast = 170, string decoderVersion = "mvp-kineis-v2/1")
    {
        var m = Fixture("mock_v2");
        m["decoded"]!["decoderVersion"] = decoderVersion;
        if (analyzerVersion is null)
            m.AsObject().Remove("acousticAnalysis");
        else
        {
            m["acousticAnalysis"]!["analyzerVersion"] = analyzerVersion;
            m["acousticAnalysis"]!["features"]!["peakContrast"] = peakContrast;
        }
        return m;
    }

    private static JsonNode Failed(int version = 1, string code = "analyzer_error")
    {
        var m = Fixture("mock_v2");
        m["acousticAnalysis"] = new JsonObject
        {
            ["analyzerVersion"] = version, ["status"] = "failed", ["errorCode"] = code, ["features"] = null,
        };
        return m;
    }

    private async Task<HttpResponseMessage> PostAsync(JsonNode message) =>
        await Client.PostAsync("/ingest/messages", new StringContent(message.ToJsonString(), Encoding.UTF8, "application/json"));

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    private async Task<(string Raw, string Observation, string Outcome, HttpStatusCode Status)> SendAsync(JsonNode message)
    {
        using var response = await PostAsync(message);
        var body = await BodyAsync(response);
        return response.StatusCode is HttpStatusCode.Created or HttpStatusCode.OK
            ? (body.GetProperty("rawMessageId").GetString()!, body.GetProperty("observationId").GetString() ?? "",
               body.GetProperty("outcome").GetString()!, response.StatusCode)
            : ("", "", "", response.StatusCode);
    }

    private sealed record Row(int AnalyzerVersion, string Status, string? ErrorCode, string? Features, string DecoderVersion);

    private async Task<Row?> StoredAsync()
    {
        await using var conn = new Npgsql.NpgsqlConnection(ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new Npgsql.NpgsqlCommand(
            "SELECT analyzer_version, status, error_code, features::text, decoder_version FROM ingest.observation_analysis", conn);
        await using var r = await cmd.ExecuteReaderAsync();
        if (!await r.ReadAsync())
            return null;
        var row = new Row(r.GetInt32(0), r.GetString(1), r.IsDBNull(2) ? null : r.GetString(2),
            r.IsDBNull(3) ? null : r.GetString(3), r.GetString(4));
        Assert.False(await r.ReadAsync(), "more than one analysis row");
        return row;
    }

    private async Task<double?> StoredPeakContrastAsync() =>
        await Sql.ScalarAsync<double?>(ConnectionString,
            "SELECT (features ->> 'peakContrast')::float8 FROM ingest.observation_analysis");

    private async Task<Guid> LinkToEventAsync(string observationId)
    {
        var eventId = Guid.NewGuid();
        await Sql.ExecAsync(ConnectionString, $"""
            INSERT INTO ingest.field_events (id, title, occurred_at, created_at) VALUES ('{eventId}', 'test run', now(), now());
            UPDATE ingest.observations SET field_event_id = '{eventId}' WHERE id = '{observationId}';
            """);
        return eventId;
    }

    private async Task<string?> EventOfAsync(string observationId) =>
        await Sql.ScalarAsync<string?>(ConnectionString,
            $"SELECT field_event_id::text FROM ingest.observations WHERE id = '{observationId}'");

    private async Task<JsonElement> ObservationAsync(string id)
    {
        using var response = await Client.GetAsync($"/observations/{id}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await BodyAsync(response);
    }

    // ---------- first import ----------

    [Fact]
    public async Task First_import_stores_the_analysis_and_get_returns_the_same_fields()
    {
        var (_, observation, outcome, status) = await SendAsync(Fixture("mock_v2"));

        Assert.Equal((HttpStatusCode.Created, "created"), (status, outcome));
        var row = await StoredAsync();
        Assert.Equal((1, "ok", (string?)null, "mvp-kineis-v2/1"), (row!.AnalyzerVersion, row.Status, row.ErrorCode, row.DecoderVersion));

        var analysis = (await ObservationAsync(observation)).GetProperty("analysis");
        Assert.Equal(1, analysis.GetProperty("analyzerVersion").GetInt32());
        Assert.Equal("ok", analysis.GetProperty("status").GetString());
        Assert.Equal(JsonValueKind.Null, analysis.GetProperty("errorCode").ValueKind);
        Assert.Equal("mvp-kineis-v2/1", analysis.GetProperty("decoderVersion").GetString());
        Assert.True(JsonNode.DeepEquals(Fixture("mock_v2")["acousticAnalysis"]!["features"],
            JsonNode.Parse(analysis.GetProperty("features").GetRawText())), analysis.GetRawText());
    }

    [Fact]
    public async Task Observation_without_analysis_returns_null()
    {
        var (_, observation, _, _) = await SendAsync(Message(analyzerVersion: null));

        Assert.Null(await StoredAsync());
        Assert.Equal(JsonValueKind.Null, (await ObservationAsync(observation)).GetProperty("analysis").ValueKind);
    }

    [Fact]
    public async Task Failed_analysis_is_stored_apart_from_the_decode_status()
    {
        var (_, observation, _, _) = await SendAsync(Failed());

        var row = await StoredAsync();
        Assert.Equal(("failed", "analyzer_error", (string?)null), (row!.Status, row.ErrorCode, row.Features));
        var o = await ObservationAsync(observation);
        Assert.Equal("decoded", o.GetProperty("rawMessage").GetProperty("decodeStatus").GetString());
        Assert.Equal("failed", o.GetProperty("analysis").GetProperty("status").GetString());
        Assert.Equal("analyzer_error", o.GetProperty("analysis").GetProperty("errorCode").GetString());
        Assert.Equal(JsonValueKind.Null, o.GetProperty("analysis").GetProperty("features").ValueKind);
    }

    // ---------- same decoding, rule 2 ----------

    [Fact]
    public async Task Newer_analyzer_version_updates_the_result_keeping_observation_and_event()
    {
        var (raw, observation, _, _) = await SendAsync(Message(1));
        var eventId = await LinkToEventAsync(observation);

        var again = await SendAsync(Message(2, peakContrast: 99));

        Assert.Equal((raw, observation, "analysis_updated", HttpStatusCode.OK), again);
        Assert.Equal((2, "ok"), ((await StoredAsync())!.AnalyzerVersion, (await StoredAsync())!.Status));
        Assert.Equal(99, await StoredPeakContrastAsync());
        Assert.Equal(eventId.ToString(), await EventOfAsync(observation));
        Assert.Equal(1L, await Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM ingest.observations"));

        // The updated result is now the identical state.
        Assert.Equal("duplicate", (await SendAsync(Message(2, peakContrast: 99))).Outcome);
    }

    [Fact]
    public async Task Newer_ok_analysis_replaces_a_failed_one()
    {
        await SendAsync(Failed(version: 1));

        var again = await SendAsync(Message(2));

        Assert.Equal("analysis_updated", again.Outcome);
        var row = await StoredAsync();
        Assert.Equal((2, "ok", (string?)null), (row!.AnalyzerVersion, row.Status, row.ErrorCode));
    }

    [Fact]
    public async Task Message_without_analysis_does_not_erase_the_stored_result()
    {
        await SendAsync(Message(1));

        var again = await SendAsync(Message(analyzerVersion: null));

        Assert.Equal(("duplicate", HttpStatusCode.OK), (again.Outcome, again.Status));
        Assert.Equal((1, "ok"), ((await StoredAsync())!.AnalyzerVersion, (await StoredAsync())!.Status));
    }

    [Fact]
    public async Task Older_analyzer_version_changes_nothing()
    {
        await SendAsync(Message(2, peakContrast: 99));

        var late = await SendAsync(Message(1, peakContrast: 170));

        Assert.Equal("duplicate", late.Outcome);
        Assert.Equal(2, (await StoredAsync())!.AnalyzerVersion);
        Assert.Equal(99, await StoredPeakContrastAsync());
    }

    [Fact]
    public async Task Analysis_added_later_to_a_stored_observation_is_written()
    {
        var (raw, observation, _, _) = await SendAsync(Message(analyzerVersion: null));

        var again = await SendAsync(Message(1));

        Assert.Equal((raw, observation, "analysis_updated", HttpStatusCode.OK), again);
        Assert.Equal(1, (await StoredAsync())!.AnalyzerVersion);
    }

    [Fact]
    public async Task Different_raw_payload_with_the_same_key_is_still_409_and_keeps_the_result()
    {
        await SendAsync(Message(1));
        var changed = Message(2, peakContrast: 99);
        changed["rawPayload"]!["snr"] = 3.0;

        var response = await SendAsync(changed);

        Assert.Equal(HttpStatusCode.Conflict, response.Status);
        Assert.Equal(1, (await StoredAsync())!.AnalyzerVersion);
        Assert.Equal(170, await StoredPeakContrastAsync());
    }

    // ---------- new decoding (reprocessing) ----------

    [Fact]
    public async Task Reprocessing_without_analysis_marks_the_result_stale_keeping_ids_and_event()
    {
        var (raw, observation, _, _) = await SendAsync(Message(1));
        var eventId = await LinkToEventAsync(observation);

        var reprocessed = await SendAsync(Message(analyzerVersion: null, decoderVersion: "mvp-kineis-v2/2"));

        Assert.Equal((raw, observation, "reprocessed", HttpStatusCode.OK), reprocessed);
        var row = await StoredAsync();
        Assert.Equal((1, "stale", "mvp-kineis-v2/1"), (row!.AnalyzerVersion, row.Status, row.DecoderVersion));
        Assert.Equal(170, await StoredPeakContrastAsync()); // the old values stay visible, marked stale
        Assert.Equal(eventId.ToString(), await EventOfAsync(observation));
        Assert.Equal("stale", (await ObservationAsync(observation)).GetProperty("analysis").GetProperty("status").GetString());

        // A recomputed analysis of the current decoding replaces the stale result, even with the same analyzer version.
        var recomputed = await SendAsync(Message(1, peakContrast: 150, decoderVersion: "mvp-kineis-v2/2"));
        Assert.Equal("analysis_updated", recomputed.Outcome);
        row = await StoredAsync();
        Assert.Equal(("ok", "mvp-kineis-v2/2"), (row!.Status, row.DecoderVersion));
        Assert.Equal(150, await StoredPeakContrastAsync());
    }

    [Fact]
    public async Task Reprocessing_with_analysis_replaces_it_and_a_late_older_analysis_does_not_spoil_it()
    {
        var (raw, observation, _, _) = await SendAsync(Message(2, peakContrast: 99));
        var eventId = await LinkToEventAsync(observation);

        var reprocessed = await SendAsync(Message(3, peakContrast: 120, decoderVersion: "mvp-kineis-v2/2"));

        Assert.Equal((raw, observation, "reprocessed", HttpStatusCode.OK), reprocessed);
        var row = await StoredAsync();
        Assert.Equal((3, "ok", "mvp-kineis-v2/2"), (row!.AnalyzerVersion, row.Status, row.DecoderVersion));
        Assert.Equal(eventId.ToString(), await EventOfAsync(observation));

        var late = await SendAsync(Message(2, peakContrast: 1, decoderVersion: "mvp-kineis-v2/2"));
        Assert.Equal("duplicate", late.Outcome);
        Assert.Equal(120, await StoredPeakContrastAsync());
        Assert.Equal(eventId.ToString(), await EventOfAsync(observation));
    }

    [Fact]
    public async Task Reprocessing_to_a_decode_error_removes_the_analysis_with_the_unlinked_observation()
    {
        await SendAsync(Message(1));
        var failed = Fixture("decode_error");
        foreach (var key in new[] { "sourceSystem", "deviceExternalId", "asset", "platformAt", "simulated", "rawPayload" })
            failed[key] = Fixture("mock_v2")[key]!.DeepClone();
        failed["decodeError"]!["decoderVersion"] = "mvp-kineis-v2/2";

        var reprocessed = await SendAsync(failed);

        Assert.Equal("reprocessed", reprocessed.Outcome);
        Assert.Null(await StoredAsync());
    }

    // ---------- concurrency and transaction ----------

    [Fact]
    public async Task Parallel_redelivery_stores_one_analysis_row()
    {
        var json = Message(1).ToJsonString();

        var responses = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ =>
            Client.PostAsync("/ingest/messages", new StringContent(json, Encoding.UTF8, "application/json"))));

        Assert.Equal(1, responses.Count(r => r.StatusCode == HttpStatusCode.Created));
        Assert.Equal(7, responses.Count(r => r.StatusCode == HttpStatusCode.OK));
        Assert.Equal(1L, await Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM ingest.observation_analysis"));
        foreach (var r in responses)
            r.Dispose();
    }

    [Fact]
    public async Task Parallel_newer_versions_leave_exactly_one_current_result()
    {
        await SendAsync(Message(1));
        var json = Message(2, peakContrast: 99).ToJsonString();

        var responses = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ =>
            Client.PostAsync("/ingest/messages", new StringContent(json, Encoding.UTF8, "application/json"))));

        var outcomes = await Task.WhenAll(responses.Select(async r => (await BodyAsync(r)).GetProperty("outcome").GetString()));
        Assert.Equal(1, outcomes.Count(o => o == "analysis_updated"));
        Assert.Equal(7, outcomes.Count(o => o == "duplicate"));
        Assert.Equal(2, (await StoredAsync())!.AnalyzerVersion);
        foreach (var r in responses)
            r.Dispose();
    }

    [Fact]
    public async Task Analysis_is_written_in_the_same_transaction_as_the_observation()
    {
        await Sql.ExecAsync(ConnectionString, """
            CREATE FUNCTION ingest.fail_analysis() RETURNS trigger LANGUAGE plpgsql AS
              $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$;
            CREATE TRIGGER fail_analysis BEFORE INSERT OR UPDATE ON ingest.observation_analysis
              FOR EACH ROW EXECUTE FUNCTION ingest.fail_analysis();
            """);

        HttpStatusCode? status = null;
        try
        {
            using var response = await PostAsync(Message(1));
            status = response.StatusCode;
        }
        catch (Exception)
        {
            // TestServer may rethrow the unhandled server exception instead of returning 500.
        }

        Assert.True(status is null or HttpStatusCode.InternalServerError, $"unexpected {status}");
        Assert.Equal(0L, await Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM ingest.raw_messages"));
        Assert.Equal(0L, await Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM ingest.observations"));
    }
}
