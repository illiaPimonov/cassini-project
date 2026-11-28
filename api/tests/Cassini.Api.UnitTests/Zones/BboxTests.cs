using Cassini.Api.Zones;

namespace Cassini.Api.UnitTests.Zones;

public sealed class BboxTests
{
    [Fact]
    public void Parses_west_south_east_north()
    {
        Assert.True(Bbox.TryParse("22.1,44.3,40.2,52.4", out var bbox, out _));
        Assert.Equal(new Bbox(22.1, 44.3, 40.2, 52.4), bbox);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("1,2,3")]
    [InlineData("1,2,3,4,5")]
    [InlineData("a,2,3,4")]
    [InlineData("1;2;3;4")]
    [InlineData("NaN,2,3,4")]
    [InlineData("Infinity,2,3,4")]
    [InlineData("10,2,5,4")]      // west > east
    [InlineData("1,10,3,4")]      // south > north
    [InlineData("1,2,1,4")]       // zero width
    [InlineData("1,2,3,2")]       // zero height
    [InlineData("-181,2,3,4")]    // longitude out of range
    [InlineData("1,-91,3,4")]     // latitude out of range
    [InlineData("1,2,181,4")]
    [InlineData("1,2,3,91")]
    public void Rejects_invalid_bbox_string(string? input)
    {
        Assert.False(Bbox.TryParse(input, out _, out var error));
        Assert.False(string.IsNullOrWhiteSpace(error));
    }

    [Fact]
    public void Rejects_invalid_bbox_array()
    {
        Assert.False(Bbox.TryCreate(null, out _, out _));
        Assert.False(Bbox.TryCreate([1, 2, 3], out _, out _));
        Assert.False(Bbox.TryCreate([3, 2, 1, 4], out _, out _));
        Assert.True(Bbox.TryCreate([30, 50, 31, 51], out var ok, out _));
        Assert.Equal(new Bbox(30, 50, 31, 51), ok);
    }

    [Fact]
    public void Builds_closed_counter_clockwise_rectangle_in_srid_4326()
    {
        var polygon = new Bbox(30, 50, 31, 51).ToPolygon();

        Assert.Equal(4326, polygon.SRID);
        Assert.True(polygon.IsValid);
        var coords = polygon.ExteriorRing.Coordinates.Select(c => (c.X, c.Y)).ToArray();
        Assert.Equal([(30.0, 50.0), (31.0, 50.0), (31.0, 51.0), (30.0, 51.0), (30.0, 50.0)], coords);
        Assert.True(polygon.Shell.IsCCW); // GeoJSON right-hand rule
    }
}
