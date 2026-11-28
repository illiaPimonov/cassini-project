using System.Globalization;
using NetTopologySuite.Geometries;

namespace Cassini.Api.Zones;

/// <summary>WGS84 bounding box: west, south, east, north (longitude/latitude order).</summary>
public sealed record Bbox(double West, double South, double East, double North)
{
    public const int Srid = 4326;
    private static readonly GeometryFactory Factory = new(new PrecisionModel(), Srid);

    public static bool TryParse(string? input, out Bbox bbox, out string error)
    {
        bbox = null!;
        if (string.IsNullOrWhiteSpace(input))
        {
            error = "bbox is required: west,south,east,north.";
            return false;
        }

        var parts = input.Split(',');
        var values = new double[parts.Length];
        for (var i = 0; i < parts.Length; i++)
        {
            if (!double.TryParse(parts[i].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out values[i]))
            {
                error = "bbox must contain four numbers: west,south,east,north.";
                return false;
            }
        }

        return TryCreate(values, out bbox, out error);
    }

    public static bool TryCreate(IReadOnlyList<double>? values, out Bbox bbox, out string error)
    {
        bbox = null!;
        if (values is null || values.Count != 4)
        {
            error = "bbox must contain four numbers: west,south,east,north.";
            return false;
        }

        if (values.Any(v => !double.IsFinite(v)))
        {
            error = "bbox values must be finite numbers.";
            return false;
        }

        var (w, s, e, n) = (values[0], values[1], values[2], values[3]);
        if (w < -180 || e > 180 || s < -90 || n > 90)
        {
            error = "bbox is outside WGS84 range (longitude -180..180, latitude -90..90).";
            return false;
        }

        if (w >= e || s >= n)
        {
            error = "bbox must have west < east and south < north.";
            return false;
        }

        bbox = new Bbox(w, s, e, n);
        error = "";
        return true;
    }

    /// <summary>Closed rectangle, exterior ring counter-clockwise (GeoJSON right-hand rule).</summary>
    public Polygon ToPolygon() => Factory.CreatePolygon(
    [
        new Coordinate(West, South),
        new Coordinate(East, South),
        new Coordinate(East, North),
        new Coordinate(West, North),
        new Coordinate(West, South),
    ]);
}
