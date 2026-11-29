using System.Text.Json;
using Cassini.Api.Data;
using NetTopologySuite.Geometries;

namespace Cassini.Api.Zones;

public sealed record GeoJsonPolygon(double[][][] Coordinates)
{
    public string Type => "Polygon";

    /// <summary>GeoJSON positions are [longitude, latitude].</summary>
    public static GeoJsonPolygon From(Polygon polygon) => new(
        new[] { polygon.ExteriorRing }.Concat(polygon.InteriorRings)
            .Select(ring => ring.Coordinates.Select(c => new[] { c.X, c.Y }).ToArray())
            .ToArray());
}

public sealed record ZoneProperties(
    string Kind,
    string Hypothesis,
    DateTimeOffset ObservedAt,
    string Status,
    int Version,
    bool IsDemo,
    JsonElement? Provenance);

public sealed record ZoneFeature(Guid Id, GeoJsonPolygon Geometry, ZoneProperties Properties)
{
    public string Type => "Feature";

    public static ZoneFeature From(Zone z) => new(
        z.Id,
        GeoJsonPolygon.From(z.Geometry),
        new ZoneProperties(z.Kind, z.Hypothesis, z.ObservedAt, z.Status, z.Version, z.IsDemo, ProvenanceJson.Read(z.Provenance)));
}

public sealed record ZoneFeatureCollection(IReadOnlyList<ZoneFeature> Features, bool Truncated)
{
    public string Type => "FeatureCollection";
}

public sealed record ReviewDto(Guid Id, string Decision, string? Note, DateTimeOffset ReviewedAt, int ZoneVersion)
{
    public static ReviewDto From(Review r) => new(r.Id, r.Decision, r.Note, r.ReviewedAt, r.ZoneVersion);
}

public sealed record ZoneDetailProperties(
    string Kind,
    string Hypothesis,
    DateTimeOffset ObservedAt,
    string Status,
    int Version,
    bool IsDemo,
    JsonElement? Provenance,
    IReadOnlyList<ReviewDto> Reviews);

/// <summary>Zone card: the Feature plus its review history (oldest version first).</summary>
public sealed record ZoneDetail(Guid Id, GeoJsonPolygon Geometry, ZoneDetailProperties Properties)
{
    public string Type => "Feature";

    public static ZoneDetail From(Zone z) => new(
        z.Id,
        GeoJsonPolygon.From(z.Geometry),
        new ZoneDetailProperties(z.Kind, z.Hypothesis, z.ObservedAt, z.Status, z.Version, z.IsDemo, ProvenanceJson.Read(z.Provenance),
            z.Reviews.OrderBy(r => r.ZoneVersion).Select(ReviewDto.From).ToList()));
}
