using System.Text.Json;
using System.Text.RegularExpressions;

namespace Cassini.Api.Ingest;

public static class DecodeStatus
{
    public const string Decoded = "decoded";
    public const string Failed = "failed";
    public const string RawOnly = "raw_only";
}

/// <summary>Decoded part with its timestamps parsed; PeakAt[i] belongs to Impulses[i].</summary>
public sealed record ValidDecoded(
    DecodedPayload Payload, DateTimeOffset MessageAt, DateTimeOffset IntervalStart, DateTimeOffset IntervalEnd,
    IReadOnlyList<DateTimeOffset> PeakAt);

public sealed record ValidIngest(
    IngestMessage Message, DateTimeOffset PlatformAt, string RawPayloadJson, string DecodeStatus,
    string? DecodeError, string? DecoderVersion, ValidDecoded? Decoded);

/// <summary>What is already stored under the redelivery key of an incoming message.</summary>
public sealed record StoredRaw(
    bool SameRawPayload, string PayloadFormat, string? DecoderVersion, bool HasObservation, bool LinkedToEvent);

public enum RedeliveryOutcome { Identical, Reprocess, Conflict }

/// <summary>Current stored result of the external analysis of an observation.</summary>
public sealed record StoredAnalysis(int AnalyzerVersion, string Status);

/// <summary>What to do with the stored analysis: keep it, write the incoming one, or mark it stale.</summary>
public enum AnalysisChange { None, Write, MarkStale }

public static partial class IngestRules
{
    public const int SchemaVersion = 1;
    public const int MaxIdLength = 200;
    public const int MaxVersionLength = 100;
    public const int MaxErrorLength = 2000;
    private const int MaxCode = 255;
    private const int MaxShare = 63;

    [GeneratedRegex("^[a-z0-9][a-z0-9._:/-]{0,99}$")]
    private static partial Regex SourceSystemPattern();

    [GeneratedRegex("^[0-9a-f]{40,46}$")]
    private static partial Regex PayloadHexPattern();

    // Contract timestamps always carry seconds (stricter than IsoTime, which also accepts hh:mm).
    [GeneratedRegex(@"T\d{2}:\d{2}:\d{2}")]
    private static partial Regex HasSeconds();

    public static bool TryValidate(IngestMessage m, out ValidIngest valid, out string error)
    {
        valid = null!;
        error = Check(m, out var platformAt, out var decoded) ?? "";
        if (error.Length > 0)
            return false;

        var (status, decodeError, version) = m switch
        {
            { Decoded: { } d } => (DecodeStatus.Decoded, (string?)null, d.DecoderVersion),
            { DecodeError: { } f } => (DecodeStatus.Failed, f.Message, f.DecoderVersion),
            _ => (DecodeStatus.RawOnly, null, (string?)null),
        };
        valid = new ValidIngest(m, platformAt, m.RawPayload.GetRawText(), status, decodeError, version, decoded);
        return true;
    }

    private static string? Check(IngestMessage m, out DateTimeOffset platformAt, out ValidDecoded? decoded)
    {
        platformAt = default;
        decoded = null;
        if (m.SchemaVersion != SchemaVersion)
            return $"schemaVersion must be {SchemaVersion}.";
        if (!SourceSystemPattern().IsMatch(m.SourceSystem))
            return "sourceSystem must match ^[a-z0-9][a-z0-9._:/-]{0,99}$.";
        if (m.DeviceExternalId.Length is 0 or > MaxIdLength)
            return $"deviceExternalId must be 1..{MaxIdLength} characters.";
        if (m.Asset.Length is 0 or > MaxIdLength)
            return $"asset must be 1..{MaxIdLength} characters.";
        if (!TryTime(m.PlatformAt, out platformAt))
            return "platformAt must be ISO 8601 with seconds and a time zone.";
        if (m.RawPayload.ValueKind == JsonValueKind.Undefined)
            return "rawPayload is required.";

        var formatError = m.PayloadFormat switch
        {
            "demo_sketch" => m.Decoded is null && m.DecodeError is null
                ? null
                : "payloadFormat demo_sketch is stored raw only and must not carry decoded or decodeError.",
            "v2" when (m.Decoded is null) == (m.DecodeError is null) =>
                "payloadFormat v2 needs exactly one of decoded or decodeError.",
            "v2" => m.Decoded is { } d ? CheckDecoded(d, out decoded) : CheckFailure(m.DecodeError!),
            _ => "payloadFormat must be v2 or demo_sketch.",
        };
        if (formatError is not null || m.AcousticAnalysis is not { } analysis)
            return formatError;
        if (m.Decoded is not { SensorType: 0, Acoustic: not null })
            return "acousticAnalysis is only accepted next to a decoded acoustic (sensorType 0) payload.";
        return CheckAnalysis(analysis);
    }

    [GeneratedRegex("^[a-z][a-z0-9_]{0,63}$")]
    private static partial Regex ErrorCodePattern();

    /// <summary>Ingest accepts ok (features, no errorCode) or failed (errorCode, no features); stale is set by the API only.</summary>
    private static string? CheckAnalysis(AcousticAnalysis a)
    {
        if (a.AnalyzerVersion < 1)
            return "acousticAnalysis.analyzerVersion must be an integer >= 1.";
        switch (a.Status)
        {
            case AnalysisStatus.Ok:
                if (a.ErrorCode is not null)
                    return "acousticAnalysis.errorCode is only allowed with status failed.";
                return a.Features is { } f ? CheckAnalysisFeatures(f) : "acousticAnalysis.features are required with status ok.";
            case AnalysisStatus.Failed:
                if (a.ErrorCode is null || !ErrorCodePattern().IsMatch(a.ErrorCode))
                    return "acousticAnalysis.errorCode must match ^[a-z][a-z0-9_]{0,63}$ with status failed.";
                return a.Features is null ? null : "acousticAnalysis.features must be null with status failed.";
            default:
                return "acousticAnalysis.status must be ok or failed.";
        }
    }

    private static string? CheckAnalysisFeatures(AnalysisFeatures f)
    {
        static bool In(double? v, double min, double max) => v is not { } x || double.IsFinite(x) && x >= min && x <= max;
        foreach (var (name, value, min, max) in new (string, double?, double, double)[]
                 {
                     ("peakContrast", f.PeakContrast, -MaxCode, MaxCode),
                     ("peakPositionRatio", f.PeakPositionRatio, 0, 1),
                     ("widthAsymmetryMs", f.WidthAsymmetryMs, 0, double.MaxValue),
                     ("impulseCount", f.ImpulseCount, 0, double.MaxValue),
                     ("maxImpulseLevel", f.MaxImpulseLevel, 0, MaxCode),
                     ("meanImpulseLevel", f.MeanImpulseLevel, 0, MaxCode),
                     ("impulseTimeSpanMs", f.ImpulseTimeSpanMs, 0, double.MaxValue),
                     ("meanDominantFreqHz", f.MeanDominantFreqHz, 0, double.MaxValue),
                 })
            if (!In(value, min, max))
                return $"acousticAnalysis.features.{name} must be a finite number "
                       + (max == double.MaxValue ? $">= {min}." : $"in {min}..{max}.");
        return null;
    }

    private static string? CheckFailure(DecodeFailure f)
    {
        if (f.DecoderVersion.Length is 0 or > MaxVersionLength)
            return $"decodeError.decoderVersion must be 1..{MaxVersionLength} characters.";
        if (f.Message.Length is 0 or > MaxErrorLength)
            return $"decodeError.message must be 1..{MaxErrorLength} characters.";
        return null;
    }

    private static string? CheckDecoded(DecodedPayload d, out ValidDecoded? decoded)
    {
        decoded = null;
        if (d.DecoderVersion.Length is 0 or > MaxVersionLength)
            return $"decoded.decoderVersion must be 1..{MaxVersionLength} characters.";
        if (d.SensorType is < 0 or > 7)
            return "decoded.sensorType must be 0..7.";
        if (!PayloadHexPattern().IsMatch(d.PayloadHex))
            return "decoded.payloadHex must be 20..23 bytes as lower-case hex.";
        if (!TryTime(d.MessageAt, out var messageAt))
            return "decoded.messageAt must be ISO 8601 with seconds and a time zone.";
        if (d.StartTimeMs < 0)
            return "decoded.startTimeMs must be >= 0.";
        if (!TryTime(d.Interval.StartAt, out var start) || !TryTime(d.Interval.EndAt, out var end))
            return "decoded.interval startAt and endAt must be ISO 8601 with seconds and a time zone.";
        if (end < start)
            return "decoded.interval endAt must not be before startAt.";
        if (d.Interval.Seconds < 1)
            return "decoded.interval seconds must be >= 1.";
        if (d.TemplateId is < 0 or > short.MaxValue)
            return "decoded.templateId is out of range.";

        if (d.SensorType == 0 && d.Acoustic is null)
            return "decoded.acoustic is required for sensorType 0 (acoustic).";
        if (d.Acoustic is null && d.Impulses.Count > 0)
            return "decoded.impulses need decoded.acoustic.";
        if (d.Acoustic is { } a && CheckAcoustic(a) is { } acousticError)
            return acousticError;

        var peakAt = new List<DateTimeOffset>();
        var seen = new HashSet<int>();
        for (var i = 0; i < d.Impulses.Count; i++)
        {
            var imp = d.Impulses[i];
            if (imp.Seq is < 1 or > short.MaxValue || !seen.Add(imp.Seq))
                return $"decoded.impulses[{i}].seq must be a unique number >= 1.";
            if (!TryTime(imp.PeakAt, out var at))
                return $"decoded.impulses[{i}].peakAt must be ISO 8601 with seconds and a time zone.";
            if (CheckImpulse(imp) is { } impulseError)
                return $"decoded.impulses[{i}].{impulseError}";
            peakAt.Add(at);
        }

        decoded = new ValidDecoded(d, messageAt, start, end, peakAt);
        return null;
    }

    private static string? CheckAcoustic(AcousticFeatures a)
    {
        foreach (var (name, value) in new (string, int?)[]
                 {
                     ("startLevel", a.StartLevel), ("endLevel", a.EndLevel), ("peakLevel", a.PeakLevel),
                     ("dualExtraCount", a.DualExtraCount), ("periodicImpulseCount", a.PeriodicImpulseCount),
                     ("periodicMeanPeakLevel", a.PeriodicMeanPeakLevel), ("periodicPeriodJitter", a.PeriodicPeriodJitter),
                 })
            if (value is < 0 or > MaxCode)
                return $"decoded.acoustic.{name} must be a code 0..{MaxCode}.";
        foreach (var (name, value) in new (string, int?)[] { ("lowShare", a.LowShare), ("midShare", a.MidShare), ("highShare", a.HighShare) })
            if (value is < 0 or > MaxShare)
                return $"decoded.acoustic.{name} must be 0..{MaxShare}.";
        foreach (var (name, value) in new (string, int?)[]
                 {
                     ("peakOffsetMs", a.PeakOffsetMs), ("widthLeftMs", a.WidthLeftMs), ("widthRightMs", a.WidthRightMs),
                     ("periodicFirstPeakOffsetMs", a.PeriodicFirstPeakOffsetMs), ("periodicMeanPeriodMs", a.PeriodicMeanPeriodMs),
                     ("periodicMeanDurationMs", a.PeriodicMeanDurationMs),
                 })
            if (value < 0)
                return $"decoded.acoustic.{name} must be >= 0.";
        if (a.ImpulseType is < 0 or > 3)
            return "decoded.acoustic.impulseType must be 0..3.";
        if (a.PeriodicDominantFreqHz is < 0 || a.PeriodicDominantFreqHz is { } hz && !double.IsFinite(hz))
            return "decoded.acoustic.periodicDominantFreqHz must be a finite number >= 0.";
        return null;
    }

    private static string? CheckImpulse(ImpulseFeatures imp)
    {
        if (imp.PeakLevel is < 0 or > MaxCode)
            return $"peakLevel must be a code 0..{MaxCode}.";
        foreach (var (name, value) in new (string, int?)[] { ("lowShare", imp.LowShare), ("midShare", imp.MidShare), ("highShare", imp.HighShare) })
            if (value is < 0 or > MaxShare)
                return $"{name} must be 0..{MaxShare}.";
        foreach (var (name, value) in new (string, int?)[]
                 {
                     ("peakOffsetMs", imp.PeakOffsetMs), ("durationMs", imp.DurationMs), ("durationMaxMs", imp.DurationMaxMs),
                     ("attackMs", imp.AttackMs), ("decayMs", imp.DecayMs),
                 })
            if (value < 0)
                return $"{name} must be >= 0.";
        if (imp.DominantFreqHz is < 0 || imp.DominantFreqHz is { } hz && !double.IsFinite(hz))
            return "dominantFreqHz must be a finite number >= 0.";
        return null;
    }

    private static bool TryTime(string value, out DateTimeOffset at)
    {
        at = default;
        if (!HasSeconds().IsMatch(value) || !IsoTime.TryParse(value, out var parsed))
            return false;
        at = IsoTime.TruncateToMicroseconds(parsed);
        return true;
    }

    /// <summary>
    /// A message whose key is already stored. A different rawPayload is a conflict. The same payload with the same
    /// payload format and decoder version is a safe repeat. Otherwise the stored message is decoded anew
    /// (reprocessing), which keeps the observation ID and its event link and may not drop a linked observation.
    /// </summary>
    /// <summary>
    /// Analysis rule on a stored observation. Same decoding: only a newer analyzerVersion replaces the result
    /// (or the same version, if the stored one is stale); a message without analysis or with an older version
    /// changes nothing. New decoding (reprocessing): the incoming analysis is written; without one the stored
    /// result is marked stale.
    /// </summary>
    public static AnalysisChange DecideAnalysis(StoredAnalysis? stored, int? incomingVersion, bool newDecoding)
    {
        if (incomingVersion is not { } incoming)
            return newDecoding && stored is { Status: not AnalysisStatus.Stale } ? AnalysisChange.MarkStale : AnalysisChange.None;
        if (stored is null || newDecoding)
            return AnalysisChange.Write;
        if (incoming > stored.AnalyzerVersion)
            return AnalysisChange.Write;
        return stored.Status == AnalysisStatus.Stale && incoming == stored.AnalyzerVersion
            ? AnalysisChange.Write
            : AnalysisChange.None;
    }

    public static RedeliveryOutcome Classify(StoredRaw stored, string payloadFormat, string? decoderVersion, bool hasDecoded)
    {
        if (!stored.SameRawPayload)
            return RedeliveryOutcome.Conflict;
        if (stored.PayloadFormat == payloadFormat && stored.DecoderVersion == decoderVersion)
            return RedeliveryOutcome.Identical;
        if (stored.LinkedToEvent && !hasDecoded)
            return RedeliveryOutcome.Conflict;
        return RedeliveryOutcome.Reprocess;
    }
}
