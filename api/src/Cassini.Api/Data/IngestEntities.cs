namespace Cassini.Api.Data;

// Tables of PostgreSQL schema "ingest" (stage 2). They live apart from the cassini-client Python tables
// (raw_messages, observations, acoustic, impulses, v_acoustic in its own schema/DB), which EF never touches.

/// <summary>A test run that groups observations; the zone is optional.</summary>
public sealed class FieldEvent
{
    public Guid Id { get; set; }
    public Guid? ZoneId { get; set; }
    public required string Title { get; set; }
    public DateTimeOffset OccurredAt { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>
/// One platform message exactly as delivered. Redelivery key: (SourceSystem, Simulated, ExternalDeviceId, Asset, PlatformAt).
/// ExternalDeviceId is the source platform's device ID; it is not mapped to <see cref="Device"/>, which registers
/// humidity test sensors with a unit, a different kind of device with a different life cycle.
/// </summary>
public sealed class RawMessage
{
    public Guid Id { get; set; }
    public required string SourceSystem { get; set; }
    public required string ExternalDeviceId { get; set; }
    public required string Asset { get; set; }
    public DateTimeOffset PlatformAt { get; set; }
    /// <summary>Assigned by the server; not part of the redelivery key.</summary>
    public DateTimeOffset ReceivedAt { get; set; }
    public bool Simulated { get; set; }
    /// <summary>v2 | demo_sketch.</summary>
    public required string PayloadFormat { get; set; }
    /// <summary>Asset value as received, jsonb.</summary>
    public required string RawPayload { get; set; }
    /// <summary>decoded | failed | raw_only.</summary>
    public required string DecodeStatus { get; set; }
    public string? DecodeError { get; set; }
    public string? DecoderVersion { get; set; }
}

public sealed class Observation
{
    public Guid Id { get; set; }
    public Guid RawMessageId { get; set; }
    public Guid? FieldEventId { get; set; }
    public required string DecoderVersion { get; set; }
    public short SensorType { get; set; }
    public required string SensorTypeName { get; set; }
    public required string PayloadHex { get; set; }
    /// <summary>Message time used to resolve the measurement hour (Kinéis date, else platform time).</summary>
    public DateTimeOffset MessageAt { get; set; }
    public int StartTimeMs { get; set; }
    public DateTimeOffset IntervalStart { get; set; }
    public DateTimeOffset IntervalEnd { get; set; }
    public int IntervalSeconds { get; set; }
    public short? TemplateId { get; set; }
    public string? TemplateDataHex { get; set; }
    /// <summary>Decoder warnings, jsonb array.</summary>
    public string Warnings { get; set; } = "[]";
    /// <summary>All raw codes, jsonb object.</summary>
    public string Codes { get; set; } = "{}";
    /// <summary>Kinéis metadata (satellite, signal, Doppler position), jsonb object.</summary>
    public string Kineis { get; set; } = "{}";
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

/// <summary>Acoustic features (sensor type 0). Levels and shares are raw codes; null = not available.</summary>
public sealed class AcousticDetails
{
    public Guid ObservationId { get; set; }
    public bool Clipping { get; set; }
    public short StartLevel { get; set; }
    public short EndLevel { get; set; }
    public short PeakLevel { get; set; }
    public int PeakOffsetMs { get; set; }
    public int? WidthLeftMs { get; set; }
    public int? WidthRightMs { get; set; }
    public short LowShare { get; set; }
    public short MidShare { get; set; }
    public short? HighShare { get; set; }
    public short ImpulseType { get; set; }
    public required string ImpulseTypeName { get; set; }
    public short? DualExtraCount { get; set; }
    public int? PeriodicFirstPeakOffsetMs { get; set; }
    public int? PeriodicMeanPeriodMs { get; set; }
    public short? PeriodicImpulseCount { get; set; }
    public short? PeriodicMeanPeakLevel { get; set; }
    public short? PeriodicPeriodJitter { get; set; }
    public int? PeriodicMeanDurationMs { get; set; }
    public double? PeriodicDominantFreqHz { get; set; }
}

public sealed class Impulse
{
    public Guid ObservationId { get; set; }
    public short Seq { get; set; }
    public int PeakOffsetMs { get; set; }
    public DateTimeOffset PeakAt { get; set; }
    public short PeakLevel { get; set; }
    public int? DurationMs { get; set; }
    /// <summary>Dual only: upper bound; null with dual = more than 1024 ms.</summary>
    public int? DurationMaxMs { get; set; }
    public int? AttackMs { get; set; }
    public int? DecayMs { get; set; }
    public double? DominantFreqHz { get; set; }
    public short? LowShare { get; set; }
    public short? MidShare { get; set; }
    public short? HighShare { get; set; }
}

/// <summary>
/// Current result of the external acoustic analysis of an observation (one row, replaced by newer results).
/// status ok has features, failed has an error code; stale keeps the previous values of an older decoding.
/// </summary>
public sealed class ObservationAnalysis
{
    public Guid ObservationId { get; set; }
    /// <summary>Ordered integer set by the collector adapter.</summary>
    public int AnalyzerVersion { get; set; }
    /// <summary>ok | failed | stale.</summary>
    public required string Status { get; set; }
    public string? ErrorCode { get; set; }
    /// <summary>Contract features (camelCase), jsonb; null when the analysis failed.</summary>
    public string? Features { get; set; }
    /// <summary>Decoding the result was computed from.</summary>
    public required string DecoderVersion { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}
