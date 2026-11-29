using System.Text.Json;
using Cassini.Api.Zones;

namespace Cassini.Api.UnitTests.Zones;

public sealed class ZoneGeometryTests
{
    private static JsonElement Json(string json) => JsonDocument.Parse(json).RootElement.Clone();

    private const string Pentagon =
        """{"type":"Polygon","coordinates":[[[15.60,50.70],[15.65,50.70],[15.67,50.73],[15.62,50.75],[15.58,50.72],[15.60,50.70]]]}""";

    [Fact]
    public void Parses_a_polygon_keeping_longitude_latitude_order_and_vertices()
    {
        Assert.True(ZoneGeometry.TryParse(Json(Pentagon), out var polygon, out var error), error);

        Assert.Equal(4326, polygon.SRID);
        Assert.Equal(
            [(15.60, 50.70), (15.65, 50.70), (15.67, 50.73), (15.62, 50.75), (15.58, 50.72), (15.60, 50.70)],
            polygon.ExteriorRing.Coordinates.Select(c => (c.X, c.Y)));
    }

    [Fact]
    public void Parses_a_polygon_with_a_hole()
    {
        var json = """
            {"type":"Polygon","coordinates":[
              [[10,50],[11,50],[11,51],[10,51],[10,50]],
              [[10.2,50.2],[10.2,50.4],[10.4,50.4],[10.4,50.2],[10.2,50.2]]]}
            """;

        Assert.True(ZoneGeometry.TryParse(Json(json), out var polygon, out var error), error);
        Assert.Single(polygon.InteriorRings);
    }

    public static TheoryData<string, string> Invalid => new()
    {
        { """[]""", "object" },
        { """{"type":"Point","coordinates":[1,2]}""", "Polygon" },
        { """{"type":"MultiPolygon","coordinates":[]}""", "Polygon" },
        { """{"type":"Polygon"}""", "coordinates" },
        { """{"type":"Polygon","coordinates":[]}""", "ring" },
        { """{"type":"Polygon","coordinates":[[[1,1],[2,1],[1,1]]]}""", "4 positions" },
        // not closed
        { """{"type":"Polygon","coordinates":[[[1,1],[2,1],[2,2],[1,2]]]}""", "closed" },
        { """{"type":"Polygon","coordinates":[[[1,1],[2,1],[2,2],[1,2],[1.5,1.5]]]}""", "closed" },
        // self-intersecting bow tie
        { """{"type":"Polygon","coordinates":[[[0,0],[2,2],[2,0],[0,2],[0,0]]]}""", "valid" },
        // zero area (all points on a line)
        { """{"type":"Polygon","coordinates":[[[0,0],[1,0],[2,0],[1,0],[0,0]]]}""", "valid" },
        { """{"type":"Polygon","coordinates":[[[181,1],[182,1],[182,2],[181,1]]]}""", "range" },
        { """{"type":"Polygon","coordinates":[[[1,91],[2,91],[2,92],[1,91]]]}""", "range" },
        { """{"type":"Polygon","coordinates":[[[1,1,5],[2,1,5],[2,2,5],[1,1,5]]]}""", "[longitude, latitude]" },
        { """{"type":"Polygon","coordinates":[[["1",1],[2,1],[2,2],["1",1]]]}""", "[longitude, latitude]" },
        // [lat, lon] by mistake: a longitude of 120 in the latitude slot is out of range
        {"""{"type":"Polygon","coordinates":[[[50,120],[51,120],[51,121],[50,120]]]}""", "range" },
    };

    [Theory]
    [MemberData(nameof(Invalid))]
    public void Rejects_invalid_geometry_with_a_specific_error(string json, string expected)
    {
        Assert.False(ZoneGeometry.TryParse(Json(json), out _, out var error));
        Assert.Contains(expected, error, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void Rejects_too_many_vertices()
    {
        var n = ZoneGeometry.MaxVertices; // a closed ring of n distinct points has n + 1 positions
        var ring = Enumerable.Range(0, n)
            .Select(i => new[] { 15 + 0.01 * Math.Cos(2 * Math.PI * i / n), 50 + 0.01 * Math.Sin(2 * Math.PI * i / n) })
            .ToList();
        ring.Add(ring[0]);
        var json = JsonSerializer.Serialize(new { type = "Polygon", coordinates = new[] { ring } });

        Assert.False(ZoneGeometry.TryParse(Json(json), out _, out var error));
        Assert.Contains("vertices", error);
    }
}
