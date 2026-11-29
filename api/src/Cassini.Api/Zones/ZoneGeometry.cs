using System.Text.Json;
using NetTopologySuite.Geometries;

namespace Cassini.Api.Zones;

/// <summary>GeoJSON Polygon (WGS84, positions [longitude, latitude]) accepted by POST /zones.</summary>
public static class ZoneGeometry
{
    /// <summary>Upper bound on positions over all rings (closing positions included).</summary>
    public const int MaxVertices = 1000;

    private static readonly GeometryFactory Factory = new(new PrecisionModel(), Bbox.Srid);

    public static bool TryParse(JsonElement geometry, out Polygon polygon, out string error)
    {
        polygon = null!;
        if (geometry.ValueKind != JsonValueKind.Object)
            return Fail(out error, "geometry must be a GeoJSON object.");
        if (!geometry.TryGetProperty("type", out var type) || type.ValueKind != JsonValueKind.String ||
            type.GetString() != "Polygon")
            return Fail(out error, "geometry.type must be Polygon.");
        if (!geometry.TryGetProperty("coordinates", out var coordinates) || coordinates.ValueKind != JsonValueKind.Array)
            return Fail(out error, "geometry.coordinates must be an array of rings.");
        if (coordinates.GetArrayLength() == 0)
            return Fail(out error, "geometry needs at least one ring.");

        var rings = new List<LinearRing>();
        var total = 0;
        foreach (var ringJson in coordinates.EnumerateArray())
        {
            if (ringJson.ValueKind != JsonValueKind.Array || ringJson.GetArrayLength() < 4)
                return Fail(out error, "each ring must have at least 4 positions.");
            total += ringJson.GetArrayLength();
            if (total > MaxVertices)
                return Fail(out error, $"geometry may have at most {MaxVertices} vertices.");

            var positions = new List<Coordinate>();
            foreach (var p in ringJson.EnumerateArray())
            {
                if (p.ValueKind != JsonValueKind.Array || p.GetArrayLength() != 2 ||
                    p[0].ValueKind != JsonValueKind.Number || p[1].ValueKind != JsonValueKind.Number)
                    return Fail(out error, "each position must be [longitude, latitude].");
                var (lon, lat) = (p[0].GetDouble(), p[1].GetDouble());
                if (!double.IsFinite(lon) || !double.IsFinite(lat) || lon is < -180 or > 180 || lat is < -90 or > 90)
                    return Fail(out error, "position is outside WGS84 range (longitude -180..180, latitude -90..90).");
                positions.Add(new Coordinate(lon, lat));
            }

            if (!positions[0].Equals2D(positions[^1]))
                return Fail(out error, "each ring must be closed (first position equals last).");
            rings.Add(Factory.CreateLinearRing(positions.ToArray()));
        }

        var candidate = Factory.CreatePolygon(rings[0], rings.Skip(1).ToArray());
        if (!candidate.IsValid || candidate.Area <= 0)
            return Fail(out error, "geometry is not a valid polygon (self-intersection, zero area or bad holes).");

        polygon = candidate;
        error = "";
        return true;
    }

    private static bool Fail(out string error, string message)
    {
        error = message;
        return false;
    }
}
