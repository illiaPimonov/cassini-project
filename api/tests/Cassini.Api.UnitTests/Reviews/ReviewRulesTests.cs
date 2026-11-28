using Cassini.Api.Reviews;

namespace Cassini.Api.UnitTests.Reviews;

public sealed class ReviewRulesTests
{
    [Theory]
    [InlineData("confirmed")]
    [InlineData("rejected")]
    [InlineData("inconclusive")]
    public void Accepts_allowed_decisions(string decision) => Assert.True(ReviewRules.IsValidDecision(decision));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("pending")]      // pending is a status, never a decision
    [InlineData("Confirmed")]
    [InlineData("approved")]
    public void Rejects_other_decisions(string? decision) => Assert.False(ReviewRules.IsValidDecision(decision));

    public static TheoryData<string, string> Transitions()
    {
        var data = new TheoryData<string, string>();
        foreach (var from in new[] { "pending", "confirmed", "rejected", "inconclusive" })
        foreach (var decision in new[] { "confirmed", "rejected", "inconclusive" })
            data.Add(from, decision);
        return data;
    }

    [Theory]
    [MemberData(nameof(Transitions))]
    public void Decision_becomes_new_status_and_bumps_version(string currentStatus, string decision)
    {
        var outcome = ReviewRules.Decide(currentStatus, currentVersion: 4, decision, expectedVersion: 4, note: null);

        var accepted = Assert.IsType<ReviewOutcome.Accepted>(outcome);
        Assert.Equal(decision, accepted.NewStatus);
        Assert.Equal(5, accepted.NewVersion);
        Assert.Equal(4, accepted.ReviewedVersion);
        Assert.Null(accepted.Note);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("pending")]
    [InlineData("approved")]
    public void Invalid_decision_is_rejected(string? decision)
    {
        var outcome = ReviewRules.Decide("pending", 1, decision, expectedVersion: 1, note: null);

        Assert.IsType<ReviewOutcome.Invalid>(outcome);
    }

    [Theory]
    [InlineData(null)]
    [InlineData(0)]
    [InlineData(-1)]
    public void Missing_or_non_positive_expected_version_is_rejected(int? expectedVersion)
    {
        var outcome = ReviewRules.Decide("pending", 1, "confirmed", expectedVersion, note: null);

        Assert.IsType<ReviewOutcome.Invalid>(outcome);
    }

    [Fact]
    public void Too_long_note_is_rejected()
    {
        var note = new string('n', ReviewRules.MaxNoteLength + 1);

        Assert.IsType<ReviewOutcome.Invalid>(ReviewRules.Decide("pending", 1, "confirmed", 1, note));
    }

    [Theory]
    [InlineData("  looks right  ", "looks right")]
    [InlineData("   ", null)]
    [InlineData("", null)]
    public void Note_is_trimmed_and_blank_note_becomes_null(string note, string? expected)
    {
        var accepted = Assert.IsType<ReviewOutcome.Accepted>(ReviewRules.Decide("pending", 1, "confirmed", 1, note));

        Assert.Equal(expected, accepted.Note);
    }

    [Theory]
    [InlineData(1, 2)]
    [InlineData(3, 2)]
    public void Stale_expected_version_is_a_conflict(int expectedVersion, int currentVersion)
    {
        var outcome = ReviewRules.Decide("pending", currentVersion, "confirmed", expectedVersion, note: null);

        var conflict = Assert.IsType<ReviewOutcome.Conflict>(outcome);
        Assert.Equal(currentVersion, conflict.CurrentVersion);
    }

    [Fact]
    public void Invalid_input_wins_over_version_conflict()
    {
        Assert.IsType<ReviewOutcome.Invalid>(ReviewRules.Decide("pending", 2, "approved", 1, note: null));
    }
}
