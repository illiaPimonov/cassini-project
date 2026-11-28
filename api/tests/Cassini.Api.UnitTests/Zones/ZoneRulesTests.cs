using Cassini.Api.Zones;

namespace Cassini.Api.UnitTests.Zones;

public sealed class ZoneRulesTests
{
    [Theory]
    [InlineData("snow")]
    [InlineData("water")]
    [InlineData("vegetation")]
    public void Accepts_known_kinds(string kind) => Assert.True(ZoneRules.IsValidKind(kind));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("Snow")]
    [InlineData("fire")]
    public void Rejects_unknown_kinds(string? kind) => Assert.False(ZoneRules.IsValidKind(kind));

    [Theory]
    [InlineData("pending")]
    [InlineData("confirmed")]
    [InlineData("rejected")]
    [InlineData("inconclusive")]
    public void Accepts_known_statuses(string status) => Assert.True(ZoneRules.IsValidStatus(status));

    [Theory]
    [InlineData("")]
    [InlineData("done")]
    [InlineData("PENDING")]
    public void Rejects_unknown_statuses(string status) => Assert.False(ZoneRules.IsValidStatus(status));

    [Theory]
    [InlineData(null, ZoneSort.Newest)]
    [InlineData("newest", ZoneSort.Newest)]
    [InlineData("oldest", ZoneSort.Oldest)]
    public void Parses_sort(string? input, ZoneSort expected)
    {
        Assert.True(ZoneRules.TryParseSort(input, out var sort));
        Assert.Equal(expected, sort);
    }

    [Theory]
    [InlineData("")]
    [InlineData("latest")]
    [InlineData("Newest")]
    public void Rejects_unknown_sort(string input) => Assert.False(ZoneRules.TryParseSort(input, out _));

    [Fact]
    public void New_zone_starts_pending_with_version_1()
    {
        Assert.Equal("pending", ZoneRules.InitialStatus);
        Assert.Equal(1, ZoneRules.InitialVersion);
    }
}

public sealed class HypothesisRulesTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void Rejects_blank_hypothesis(string? h) => Assert.False(ZoneRules.IsValidHypothesis(h));

    [Fact]
    public void Rejects_too_long_hypothesis() =>
        Assert.False(ZoneRules.IsValidHypothesis(new string('x', ZoneRules.MaxHypothesisLength + 1)));

    [Fact]
    public void Accepts_normal_hypothesis() => Assert.True(ZoneRules.IsValidHypothesis("Snow cover loss"));
}
