using System.Text.Json;
using System.Text.Json.Serialization;

namespace Cassini.Api.Ingest;

/// <summary>
/// Ingest message v1 sent by cassini-client to POST /ingest/messages.
/// Schema and fixtures: /contracts/ingest-message.v1.schema.json (canonical copy, mirrored in cassini-client).
/// Timestamps stay strings here; the endpoint validates them with <see cref="IsoTime"/>.
/// </summary>
public sealed record IngestMessage(
    int SchemaVersion,
    string SourceSystem,
    string DeviceExternalId,
    string Asset,
    string PlatformAt,
    bool Simulated,
    string PayloadFormat,
    JsonElement RawPayload,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DecodedPayload? Decoded = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DecodeFailure? DecodeError = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] AcousticAnalysis? AcousticAnalysis = null);

public sealed record DecodeFailure(string DecoderVersion, string Message);

public sealed record DecodedPayload(
    string DecoderVersion,
    int SensorType,
    string SensorTypeName,
    string PayloadHex,
    string MessageAt,
    int StartTimeMs,
    MeasurementInterval Interval,
    int? TemplateId,
    string? TemplateDataHex,
    IReadOnlyList<string> Warnings,
    IReadOnlyDictionary<string, JsonElement> Codes,
    KineisMetadata Kineis,
    AcousticFeatures? Acoustic,
    IReadOnlyList<ImpulseFeatures> Impulses);

public sealed record MeasurementInterval(string StartAt, string EndAt, int Seconds);

public sealed record KineisMetadata(
    string? DeviceId,
    string? MessageUid,
    string? Satellite,
    double? SignalLevel,
    double? Snr,
    double? Frequency,
    string? Modulation,
    bool? CrcOk,
    int? MessageCounter,
    DopplerPosition? Doppler);

public sealed record DopplerPosition(
    string? At,
    double? Lat,
    double? Lon,
    double? Altitude,
    double? ErrorRadius,
    string? LocationClass,
    int? NumberOfMessages);

/// <summary>Levels are raw codes 0..255; shares are codes 0..63; null = not available or undefined.</summary>
public sealed record AcousticFeatures(
    bool Clipping,
    int StartLevel,
    int EndLevel,
    int PeakLevel,
    int PeakOffsetMs,
    int? WidthLeftMs,
    int? WidthRightMs,
    int LowShare,
    int MidShare,
    int? HighShare,
    int ImpulseType,
    string ImpulseTypeName,
    int? DualExtraCount,
    int? PeriodicFirstPeakOffsetMs,
    int? PeriodicMeanPeriodMs,
    int? PeriodicImpulseCount,
    int? PeriodicMeanPeakLevel,
    int? PeriodicPeriodJitter,
    int? PeriodicMeanDurationMs,
    double? PeriodicDominantFreqHz);

public sealed record ImpulseFeatures(
    int Seq,
    int PeakOffsetMs,
    string PeakAt,
    int PeakLevel,
    int? DurationMs,
    int? DurationMaxMs,
    int? AttackMs,
    int? DecayMs,
    double? DominantFreqHz,
    int? LowShare,
    int? MidShare,
    int? HighShare);

public static class AnalysisStatus
{
    public const string Ok = "ok";
    public const string Failed = "failed";
    /// <summary>Set by the API only: the stored result belongs to an older decoding.</summary>
    public const string Stale = "stale";
}

/// <summary>
/// Result of the external acoustic analyzer, computed by the collector from <see cref="DecodedPayload"/>.
/// Ingest accepts status ok (with features) or failed (with errorCode, features null). AnalyzerVersion is an ordered integer.
/// </summary>
public sealed record AcousticAnalysis(
    int AnalyzerVersion,
    string Status,
    AnalysisFeatures? Features,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ErrorCode = null);

/// <summary>
/// Generic features of one acoustic observation. Levels are uncalibrated codes 0..255 (no unit);
/// only times (ms) and frequencies (Hz) carry units. null = unknown, never replaced with 0.
/// </summary>
public sealed record AnalysisFeatures(
    double PeakContrast,
    double PeakPositionRatio,
    double? WidthAsymmetryMs,
    int? ImpulseCount,
    double? MaxImpulseLevel,
    double? MeanImpulseLevel,
    double? ImpulseTimeSpanMs,
    double? MeanDominantFreqHz);

public static class IngestJson
{
    /// <summary>camelCase, unknown members rejected so contract drift fails loudly instead of losing data.</summary>
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true,
    };
}
