using Cassini.Api;

namespace Cassini.Api.UnitTests;

public sealed class IsoTimeTests
{
    [Theory]
    [InlineData("2026-03-01T10:00:00Z", "2026-03-01T10:00:00+00:00")]
    [InlineData("2026-03-01T12:00:00+02:00", "2026-03-01T10:00:00+00:00")]
    [InlineData("2026-03-01T10:00:00.123-01:30", "2026-03-01T11:30:00.123+00:00")]
    public void Parses_iso_8601_with_offset_and_normalises_to_utc(string input, string expectedUtc)
    {
        Assert.True(IsoTime.TryParse(input, out var value));
        Assert.Equal(TimeSpan.Zero, value.Offset);
        Assert.Equal(DateTimeOffset.Parse(expectedUtc), value);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("2026-03-01T10:00:00")]   // no time zone
    [InlineData("2026-03-01")]
    [InlineData("01.03.2026 10:00 +02:00")]
    [InlineData("yesterday")]
    public void Rejects_values_without_offset_or_not_iso(string? input) =>
        Assert.False(IsoTime.TryParse(input, out _));
}
