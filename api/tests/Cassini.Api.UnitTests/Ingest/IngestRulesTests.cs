using System.Text.Json;
using System.Text.Json.Nodes;
using Cassini.Api.Ingest;

namespace Cassini.Api.UnitTests.Ingest;

public class IngestRulesTests
{
    private static JsonNode Fixture(string name) => JsonNode.Parse(
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "contracts", "fixtures", $"{name}.json")))!;

    private static IngestMessage Message(JsonNode node) =>
        JsonSerializer.Deserialize<IngestMessage>(node.ToJsonString(), IngestJson.Options)!;

    private static string? ErrorOf(JsonNode node) =>
        IngestRules.TryValidate(Message(node), out _, out var error) ? null : error;

    [Theory]
    [InlineData("mock_v2", "decoded")]
    [InlineData("demo_sketch", "raw_only")]
    [InlineData("decode_error", "failed")]
    public void Fixtures_are_valid_with_their_decode_status(string name, string status)
    {
        Assert.True(IngestRules.TryValidate(Message(Fixture(name)), out var valid, out var error), error);
        Assert.Equal(status, valid.DecodeStatus);
        Assert.Equal(name == "mock_v2", valid.Decoded is not null);
    }

    [Fact]
    public void Valid_message_carries_normalized_times()
    {
        IngestRules.TryValidate(Message(Fixture("mock_v2")), out var v, out _);

        Assert.Equal(DateTimeOffset.Parse("2026-11-28T10:05:00Z"), v.PlatformAt);
        Assert.Equal(TimeSpan.Zero, v.PlatformAt.Offset);
        Assert.Equal(DateTimeOffset.Parse("2026-11-28T10:03:20Z"), v.Decoded!.IntervalStart);
        Assert.Equal(DateTimeOffset.Parse("2026-11-28T10:03:21.6Z"), v.Decoded.PeakAt[0]);
        Assert.Equal("mvp-kineis-v2/1", v.DecoderVersion);
    }

    [Fact]
    public void Decode_error_keeps_reason_and_version()
    {
        IngestRules.TryValidate(Message(Fixture("decode_error")), out var v, out _);

        Assert.Equal(("expected 20..23 bytes, got 2", "mvp-kineis-v2/1"), (v.DecodeError, v.DecoderVersion));
    }

    public static TheoryData<string, Action<JsonNode>> Broken => new()
    {
        { "schemaVersion", n => n["schemaVersion"] = 2 },
        { "sourceSystem", n => n["sourceSystem"] = "Bad Source" },
        { "deviceExternalId", n => n["deviceExternalId"] = "" },
        { "asset", n => n["asset"] = new string('a', 201) },
        { "platformAt", n => n["platformAt"] = "2026-11-28T10:05:00" },
        { "payloadFormat", n => n["payloadFormat"] = "v3" },
        { "decoded or decodeError", n => n.AsObject().Remove("decoded") },
        { "decoded or decodeError", n => n["decodeError"] = new JsonObject { ["decoderVersion"] = "x", ["message"] = "y" } },
        { "decoderVersion", n => n["decoded"]!["decoderVersion"] = "" },
        { "interval", n => n["decoded"]!["interval"]!["endAt"] = "2026-11-28T10:00:00.000Z" },
        { "interval", n => n["decoded"]!["interval"]!["seconds"] = 0 },
        { "messageAt", n => n["decoded"]!["messageAt"] = "yesterday" },
        { "sensorType", n => n["decoded"]!["sensorType"] = 8 },
        { "seq", n => n["decoded"]!["impulses"]![1]!["seq"] = 1 },
        { "seq", n => n["decoded"]!["impulses"]![0]!["seq"] = 0 },
        { "peakAt", n => n["decoded"]!["impulses"]![0]!["peakAt"] = "soon" },
        { "acoustic", n => n["decoded"]!["acoustic"] = null },
        { "peakLevel", n => n["decoded"]!["acoustic"]!["peakLevel"] = 256 },
        { "lowShare", n => n["decoded"]!["impulses"]![0]!["lowShare"] = 64 },
        { "payloadHex", n => n["decoded"]!["payloadHex"] = "zz" },
    };

    [Theory]
    [MemberData(nameof(Broken))]
    public void Broken_v2_message_is_rejected_naming_the_field(string field, Action<JsonNode> breakIt)
    {
        var node = Fixture("mock_v2");
        breakIt(node);

        var error = ErrorOf(node);

        Assert.NotNull(error);
        Assert.Contains(field, error);
    }

    [Fact]
    public void Demo_sketch_must_not_carry_a_decoding_result()
    {
        var node = Fixture("demo_sketch");
        node["decodeError"] = new JsonObject { ["decoderVersion"] = "x", ["message"] = "y" };

        Assert.Contains("demo_sketch", ErrorOf(node));
    }

    [Fact]
    public void Missing_raw_payload_is_rejected_by_the_contract_deserializer()
    {
        var node = Fixture("demo_sketch");
        node.AsObject().Remove("rawPayload");

        var ex = Assert.Throws<JsonException>(() => Message(node));
        Assert.Contains("rawPayload", ex.Message);
    }

    [Fact]
    public void Gnss_payload_without_acoustic_part_is_valid()
    {
        var node = Fixture("mock_v2");
        node.AsObject().Remove("acousticAnalysis");
        var d = node["decoded"]!;
        d["sensorType"] = 2;
        d["sensorTypeName"] = "gnss";
        d["acoustic"] = null;
        d["impulses"] = new JsonArray();

        Assert.Null(ErrorOf(node));
    }

    // ---------- external acoustic analysis ----------

    private static JsonObject FailedAnalysis(string? code = "invalid_input") => new()
    {
        ["analyzerVersion"] = 1, ["status"] = "failed", ["errorCode"] = code, ["features"] = null,
    };

    [Fact]
    public void Mock_v2_analysis_is_valid_and_optional()
    {
        Assert.True(IngestRules.TryValidate(Message(Fixture("mock_v2")), out var v, out var error), error);
        Assert.Equal("ok", v.Message.AcousticAnalysis!.Status);

        var without = Fixture("mock_v2");
        without.AsObject().Remove("acousticAnalysis");
        Assert.Null(ErrorOf(without));
    }

    [Fact]
    public void Failed_analysis_with_error_code_is_valid_and_leaves_decode_status_alone()
    {
        var node = Fixture("mock_v2");
        node["acousticAnalysis"] = FailedAnalysis();

        Assert.True(IngestRules.TryValidate(Message(node), out var v, out var error), error);
        Assert.Equal(DecodeStatus.Decoded, v.DecodeStatus);
    }

    public static TheoryData<string, Action<JsonNode>> BrokenAnalysis => new()
    {
        { "acousticAnalysis.analyzerVersion", n => n["acousticAnalysis"]!["analyzerVersion"] = 0 },
        { "acousticAnalysis.status", n => n["acousticAnalysis"]!["status"] = "stale" },
        { "acousticAnalysis.status", n => n["acousticAnalysis"]!["status"] = "OK" },
        { "acousticAnalysis.errorCode", n => n["acousticAnalysis"]!["errorCode"] = "unexpected" },
        { "acousticAnalysis.features", n => n["acousticAnalysis"]!["features"] = null },
        { "acousticAnalysis.errorCode", n => n["acousticAnalysis"] = FailedAnalysis(null) },
        { "acousticAnalysis.errorCode", n => n["acousticAnalysis"] = FailedAnalysis("Bad Code") },
        { "acousticAnalysis.errorCode", n => n["acousticAnalysis"] = FailedAnalysis(new string('e', 65)) },
        { "acousticAnalysis.features", n => { n["acousticAnalysis"] = FailedAnalysis(); n["acousticAnalysis"]!["features"] = Fixture("mock_v2")["acousticAnalysis"]!["features"]!.DeepClone(); } },
        { "peakPositionRatio", n => n["acousticAnalysis"]!["features"]!["peakPositionRatio"] = 1.5 },
        { "widthAsymmetryMs", n => n["acousticAnalysis"]!["features"]!["widthAsymmetryMs"] = -1 },
        { "impulseCount", n => n["acousticAnalysis"]!["features"]!["impulseCount"] = -1 },
        { "maxImpulseLevel", n => n["acousticAnalysis"]!["features"]!["maxImpulseLevel"] = 256 },
        { "meanImpulseLevel", n => n["acousticAnalysis"]!["features"]!["meanImpulseLevel"] = -0.5 },
        { "impulseTimeSpanMs", n => n["acousticAnalysis"]!["features"]!["impulseTimeSpanMs"] = -1 },
        { "meanDominantFreqHz", n => n["acousticAnalysis"]!["features"]!["meanDominantFreqHz"] = -1 },
        { "peakContrast", n => n["acousticAnalysis"]!["features"]!["peakContrast"] = 256 },
    };

    [Theory]
    [MemberData(nameof(BrokenAnalysis))]
    public void Broken_analysis_is_rejected_naming_the_field(string field, Action<JsonNode> breakIt)
    {
        var node = Fixture("mock_v2");
        breakIt(node);

        var error = ErrorOf(node);

        Assert.NotNull(error);
        Assert.Contains(field, error);
    }

    [Fact]
    public void Analysis_is_only_accepted_next_to_a_decoded_acoustic_payload()
    {
        var analysis = Fixture("mock_v2")["acousticAnalysis"]!;

        var sketch = Fixture("demo_sketch");
        sketch["acousticAnalysis"] = analysis.DeepClone();
        var failed = Fixture("decode_error");
        failed["acousticAnalysis"] = analysis.DeepClone();
        var gnss = Fixture("mock_v2");
        var d = gnss["decoded"]!;
        d["sensorType"] = 2;
        d["sensorTypeName"] = "gnss";
        d["acoustic"] = null;
        d["impulses"] = new JsonArray();

        foreach (var node in new[] { sketch, failed, gnss })
            Assert.Contains("acousticAnalysis", ErrorOf(node));
    }

    // ---------- repeated delivery of an already stored key ----------

    private static StoredRaw Stored(bool samePayload = true, string format = "v2", string? version = "mvp-kineis-v2/1",
        bool hasObservation = true, bool linked = false) => new(samePayload, format, version, hasObservation, linked);

    [Fact]
    public void Same_payload_format_and_decoder_version_is_an_identical_repeat()
    {
        Assert.Equal(RedeliveryOutcome.Identical, IngestRules.Classify(Stored(), "v2", "mvp-kineis-v2/1", hasDecoded: true));
        Assert.Equal(RedeliveryOutcome.Identical,
            IngestRules.Classify(Stored(format: "demo_sketch", version: null, hasObservation: false), "demo_sketch", null, false));
    }

    [Fact]
    public void Changed_raw_payload_is_a_conflict_whatever_the_decoder_says()
    {
        Assert.Equal(RedeliveryOutcome.Conflict, IngestRules.Classify(Stored(samePayload: false), "v2", "mvp-kineis-v2/1", true));
        Assert.Equal(RedeliveryOutcome.Conflict, IngestRules.Classify(Stored(samePayload: false), "v2", "mvp-kineis-v2/2", true));
    }

    [Fact]
    public void New_decoder_version_or_payload_format_reprocesses_the_stored_message()
    {
        Assert.Equal(RedeliveryOutcome.Reprocess, IngestRules.Classify(Stored(), "v2", "mvp-kineis-v2/2", true));
        Assert.Equal(RedeliveryOutcome.Reprocess,
            IngestRules.Classify(Stored(format: "demo_sketch", version: null, hasObservation: false), "v2", "mvp-kineis-v2/1", true));
        Assert.Equal(RedeliveryOutcome.Reprocess, IngestRules.Classify(Stored(linked: true), "v2", "mvp-kineis-v2/2", true));
    }

    [Fact]
    public void Reprocessing_may_not_drop_an_observation_linked_to_an_event()
    {
        Assert.Equal(RedeliveryOutcome.Conflict, IngestRules.Classify(Stored(linked: true), "demo_sketch", null, false));
        Assert.Equal(RedeliveryOutcome.Reprocess, IngestRules.Classify(Stored(linked: false), "demo_sketch", null, false));
    }

    // ---------- stored analysis result on redelivery ----------

    private static StoredAnalysis Analysis(int version, string status = "ok") => new(version, status);

    [Fact]
    public void Same_decoding_newer_analyzer_version_updates_the_result()
    {
        Assert.Equal(AnalysisChange.Write, IngestRules.DecideAnalysis(Analysis(1), incomingVersion: 2, newDecoding: false));
        Assert.Equal(AnalysisChange.Write, IngestRules.DecideAnalysis(Analysis(1, "failed"), 2, false));
    }

    [Fact]
    public void Same_or_older_analyzer_version_changes_nothing()
    {
        Assert.Equal(AnalysisChange.None, IngestRules.DecideAnalysis(Analysis(2), 2, false));
        Assert.Equal(AnalysisChange.None, IngestRules.DecideAnalysis(Analysis(2), 1, false));
        Assert.Equal(AnalysisChange.None, IngestRules.DecideAnalysis(Analysis(10), 9, false)); // numeric, not text order
    }

    [Fact]
    public void Message_without_analysis_never_erases_or_marks_the_same_decoding()
    {
        Assert.Equal(AnalysisChange.None, IngestRules.DecideAnalysis(Analysis(1), null, false));
        Assert.Equal(AnalysisChange.None, IngestRules.DecideAnalysis(null, null, false));
    }

    [Fact]
    public void First_analysis_of_a_stored_observation_is_written()
    {
        Assert.Equal(AnalysisChange.Write, IngestRules.DecideAnalysis(null, 1, false));
        Assert.Equal(AnalysisChange.Write, IngestRules.DecideAnalysis(null, 1, true));
    }

    [Fact]
    public void Stale_result_is_replaced_by_an_analysis_of_the_current_decoding_with_the_same_or_newer_version()
    {
        Assert.Equal(AnalysisChange.Write, IngestRules.DecideAnalysis(Analysis(1, "stale"), 1, false));
        Assert.Equal(AnalysisChange.Write, IngestRules.DecideAnalysis(Analysis(1, "stale"), 2, false));
        Assert.Equal(AnalysisChange.None, IngestRules.DecideAnalysis(Analysis(2, "stale"), 1, false));
    }

    [Fact]
    public void New_decoding_replaces_the_result_or_marks_it_stale_without_analysis()
    {
        Assert.Equal(AnalysisChange.Write, IngestRules.DecideAnalysis(Analysis(3), 1, true));
        Assert.Equal(AnalysisChange.MarkStale, IngestRules.DecideAnalysis(Analysis(1), null, true));
        Assert.Equal(AnalysisChange.MarkStale, IngestRules.DecideAnalysis(Analysis(1, "failed"), null, true));
        Assert.Equal(AnalysisChange.None, IngestRules.DecideAnalysis(Analysis(1, "stale"), null, true));
        Assert.Equal(AnalysisChange.None, IngestRules.DecideAnalysis(null, null, true));
    }
}
