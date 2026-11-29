using NetTopologySuite.Geometries;

namespace Cassini.Api.Data;

public sealed class Zone
{
    public Guid Id { get; set; }
    public required string Kind { get; set; }
    public required Polygon Geometry { get; set; }
    public required string Hypothesis { get; set; }
    public DateTimeOffset ObservedAt { get; set; }
    public required string Status { get; set; }
    public int Version { get; set; }
    /// <summary>Synthetic demonstration zone (seeded), shown with an explicit label.</summary>
    public bool IsDemo { get; set; }
    /// <summary>Optional jsonb: where the geometry came from (source, scene ids, dates, bbox, CRS, method, synthetic).</summary>
    public string? Provenance { get; set; }
    public List<Review> Reviews { get; set; } = [];
}

public sealed class Review
{
    public Guid Id { get; set; }
    public Guid ZoneId { get; set; }
    public required string Decision { get; set; }
    public string? Note { get; set; }
    public DateTimeOffset ReviewedAt { get; set; }
    public int ZoneVersion { get; set; }
}

public sealed class Device
{
    public Guid Id { get; set; }
    public required string Label { get; set; }
    public required string SensorType { get; set; }
    public required string Unit { get; set; }
}

public sealed class Session
{
    public Guid Id { get; set; }
    public Guid DeviceId { get; set; }
    public DateTimeOffset StartedAt { get; set; }
    public DateTimeOffset? EndedAt { get; set; }
}

public sealed class Reading
{
    public Guid SessionId { get; set; }
    public long Sequence { get; set; }
    public DateTimeOffset ObservedAt { get; set; }
    public DateTimeOffset ReceivedAt { get; set; }
    public double Value { get; set; }
    /// <summary>Extra fields for the card, stored as jsonb.</summary>
    public string Data { get; set; } = "{}";
}
