using System.Text.Json;
using System.Text.Json.Nodes;
using Cassini.Api.Ingest;

namespace Cassini.Api.UnitTests.Ingest;

/// <summary>Canonical fixtures in /contracts must round-trip through the real DTO without losing anything.</summary>
public class IngestContractTests
{
    public static TheoryData<string> Fixtures => new() { "mock_v2", "demo_sketch", "decode_error" };

    private static string FixtureJson(string name) =>
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "contracts", "fixtures", $"{name}.json"));

    [Theory]
    [MemberData(nameof(Fixtures))]
    public void Fixture_round_trips_through_dto_without_loss(string name)
    {
        var original = JsonNode.Parse(FixtureJson(name));

        var dto = JsonSerializer.Deserialize<IngestMessage>(FixtureJson(name), IngestJson.Options);
        var roundTripped = JsonNode.Parse(JsonSerializer.Serialize(dto, IngestJson.Options));

        Assert.True(JsonNode.DeepEquals(original, roundTripped),
            $"{name} changed after round trip:\n{roundTripped?.ToJsonString(new() { WriteIndented = true })}");
    }

    [Fact]
    public void Mock_v2_features_and_impulses_are_typed_fields()
    {
        var m = JsonSerializer.Deserialize<IngestMessage>(FixtureJson("mock_v2"), IngestJson.Options)!;

        Assert.True(m.Simulated);
        Assert.Equal("v2", m.PayloadFormat);
        var d = m.Decoded!;
        Assert.Equal("mvp-kineis-v2/1", d.DecoderVersion);
        Assert.Equal("2026-11-28T10:03:20.000Z", d.Interval.StartAt);
        var a = d.Acoustic!;
        Assert.Equal("dual", a.ImpulseTypeName);
        Assert.Null(a.WidthLeftMs);
        Assert.Equal(800, a.WidthRightMs);
        Assert.Equal(33, a.HighShare);
        Assert.Collection(d.Impulses,
            i => { Assert.Equal(1, i.Seq); Assert.Equal(128, i.DurationMaxMs); Assert.Equal(1000.0, i.DominantFreqHz); },
            i => { Assert.Equal(2, i.Seq); Assert.Null(i.DurationMaxMs); Assert.Null(i.DominantFreqHz); });
        Assert.Equal(50.45, d.Kineis.Doppler!.Lat);
    }

    [Fact]
    public void Demo_sketch_and_decode_error_carry_no_decoded_part()
    {
        var sketch = JsonSerializer.Deserialize<IngestMessage>(FixtureJson("demo_sketch"), IngestJson.Options)!;
        var failed = JsonSerializer.Deserialize<IngestMessage>(FixtureJson("decode_error"), IngestJson.Options)!;

        Assert.Equal(("demo_sketch", null, null), (sketch.PayloadFormat, sketch.Decoded, sketch.DecodeError));
        Assert.Equal(JsonValueKind.String, sketch.RawPayload.ValueKind);
        Assert.Null(failed.Decoded);
        Assert.Equal("expected 20..23 bytes, got 2", failed.DecodeError!.Message);
    }

    [Fact]
    public void Unknown_field_is_rejected_so_contract_drift_is_visible()
    {
        var json = JsonNode.Parse(FixtureJson("mock_v2"))!;
        json["decoded"]!["acoustic"]!["newFeature"] = 1;

        Assert.Throws<JsonException>(() =>
            JsonSerializer.Deserialize<IngestMessage>(json.ToJsonString(), IngestJson.Options));
    }
}
