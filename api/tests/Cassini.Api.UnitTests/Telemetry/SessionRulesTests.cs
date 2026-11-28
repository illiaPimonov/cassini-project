using Cassini.Api.Telemetry;

namespace Cassini.Api.UnitTests.Telemetry;

public sealed class TimeWindowTests
{
    private static readonly DateTimeOffset T0 = new(2026, 3, 1, 0, 0, 0, TimeSpan.Zero);

    [Fact]
    public void From_is_inclusive_and_to_is_exclusive()
    {
        Assert.True(TimeWindow.TryCreate(T0, T0.AddHours(1), out var window, out _));

        Assert.True(window.Contains(T0));
        Assert.True(window.Contains(T0.AddMinutes(59)));
        Assert.False(window.Contains(T0.AddHours(1)));
        Assert.False(window.Contains(T0.AddTicks(-10)));
    }

    [Fact]
    public void Missing_bounds_are_open()
    {
        Assert.True(TimeWindow.TryCreate(null, null, out var all, out _));
        Assert.True(all.Contains(DateTimeOffset.MinValue.AddYears(1)));

        Assert.True(TimeWindow.TryCreate(T0, null, out var fromOnly, out _));
        Assert.False(fromOnly.Contains(T0.AddTicks(-10)));
        Assert.True(fromOnly.Contains(T0.AddYears(5)));

        Assert.True(TimeWindow.TryCreate(null, T0, out var toOnly, out _));
        Assert.True(toOnly.Contains(T0.AddTicks(-10)));
        Assert.False(toOnly.Contains(T0));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    public void From_must_be_before_to(int minutes)
    {
        Assert.False(TimeWindow.TryCreate(T0, T0.AddMinutes(minutes), out _, out var error));
        Assert.Contains("from", error);
    }
}

public sealed class SessionRulesTests
{
    private static readonly DateTimeOffset Start = new(2026, 3, 1, 0, 0, 0, TimeSpan.Zero);

    [Fact]
    public void Ended_at_may_equal_or_follow_started_at()
    {
        Assert.True(SessionRules.IsValidEnd(Start, Start));
        Assert.True(SessionRules.IsValidEnd(Start, Start.AddDays(1)));
        Assert.False(SessionRules.IsValidEnd(Start, Start.AddTicks(-10)));
    }

    [Fact]
    public void Open_session_accepts_observations_from_its_start()
    {
        Assert.True(SessionRules.AcceptsObservation(Start, null, Start));
        Assert.True(SessionRules.AcceptsObservation(Start, null, Start.AddDays(30)));
        Assert.False(SessionRules.AcceptsObservation(Start, null, Start.AddTicks(-10)));
    }

    [Fact]
    public void Closed_session_accepts_only_observations_inside_started_at_ended_at_half_open()
    {
        var end = Start.AddDays(1);

        Assert.True(SessionRules.AcceptsObservation(Start, end, Start));
        Assert.True(SessionRules.AcceptsObservation(Start, end, end.AddMinutes(-5)));
        Assert.False(SessionRules.AcceptsObservation(Start, end, end));
        Assert.False(SessionRules.AcceptsObservation(Start, end, end.AddMinutes(5)));
        Assert.False(SessionRules.AcceptsObservation(Start, end, Start.AddMinutes(-5)));
    }

    [Fact]
    public void Closing_an_open_session_sets_the_end()
    {
        Assert.Equal(CloseOutcome.Closed, SessionRules.Close(Start, currentEnd: null, requestedEnd: Start.AddDays(1)));
    }

    [Fact]
    public void Repeating_the_same_end_is_idempotent()
    {
        var end = Start.AddDays(1);

        Assert.Equal(CloseOutcome.AlreadyClosed, SessionRules.Close(Start, end, end));
    }

    [Fact]
    public void Closing_again_with_a_different_end_is_a_conflict()
    {
        var end = Start.AddDays(1);

        Assert.Equal(CloseOutcome.Conflict, SessionRules.Close(Start, end, end.AddMinutes(1)));
    }

    [Fact]
    public void End_before_start_is_invalid()
    {
        Assert.Equal(CloseOutcome.Invalid, SessionRules.Close(Start, null, Start.AddMinutes(-1)));
    }
}
