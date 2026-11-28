using System.Text.Json;
using Cassini.Api.Telemetry;

namespace Cassini.Api.UnitTests.Telemetry;

public sealed class ReadingBatchTests
{
    private static ReadingInput R(long sequence, string observedAt = "2026-03-01T00:05:00Z", double? value = 40.5, string? data = null) =>
        new(sequence, observedAt, value, data is null ? null : JsonDocument.Parse(data).RootElement);

    [Fact]
    public void Normalises_valid_readings()
    {
        Assert.True(ReadingBatch.TryValidate([R(1, "2026-03-01T02:05:00+02:00", 41.25, """{"battery":97}""")], out var batch, out _));

        var reading = Assert.Single(batch);
        Assert.Equal(1, reading.Sequence);
        Assert.Equal(new DateTimeOffset(2026, 3, 1, 0, 5, 0, TimeSpan.Zero), reading.ObservedAt);
        Assert.Equal(41.25, reading.Value);
        Assert.Equal("""{"battery":97}""", reading.DataJson);
    }

    [Fact]
    public void Missing_data_becomes_empty_object()
    {
        Assert.True(ReadingBatch.TryValidate([R(1)], out var batch, out _));
        Assert.Equal("{}", batch[0].DataJson);
    }

    [Fact]
    public void Observed_at_is_truncated_to_microseconds_like_postgres()
    {
        Assert.True(ReadingBatch.TryValidate([R(1, "2026-03-01T00:05:00.1234567Z")], out var batch, out _));
        Assert.Equal(0, batch[0].ObservedAt.Ticks % 10);
        Assert.Equal(new DateTimeOffset(2026, 3, 1, 0, 5, 0, TimeSpan.Zero).AddTicks(1234560), batch[0].ObservedAt);
    }

    [Fact]
    public void Accepts_exactly_500_readings()
    {
        var items = Enumerable.Range(1, ReadingBatch.MaxSize).Select(i => R(i)).ToList();

        Assert.True(ReadingBatch.TryValidate(items, out var batch, out _));
        Assert.Equal(500, batch.Count);
    }

    [Fact]
    public void Rejects_more_than_500_readings()
    {
        var items = Enumerable.Range(1, ReadingBatch.MaxSize + 1).Select(i => R(i)).ToList();

        Assert.False(ReadingBatch.TryValidate(items, out _, out var error));
        Assert.Contains("500", error);
    }

    public static TheoryData<string, ReadingInput[]?> Invalid => new()
    {
        { "null batch", null },
        { "empty batch", [] },
        { "negative sequence", [R(-1)] },
        { "missing sequence", [new ReadingInput(null, "2026-03-01T00:05:00Z", 1, null)] },
        { "no time zone", [R(1, "2026-03-01T00:05:00")] },
        { "missing observedAt", [R(1, null!)] },
        { "missing value", [R(1, value: null)] },
        { "NaN value", [R(1, value: double.NaN)] },
        { "infinite value", [R(1, value: double.PositiveInfinity)] },
        { "data not an object", [R(1, data: "[1,2]")] },
        { "same sequence twice with different content", [R(1, value: 1), R(1, value: 2)] },
    };

    [Theory]
    [MemberData(nameof(Invalid))]
    public void Rejects_invalid_batches(string because, ReadingInput[]? items)
    {
        Assert.False(ReadingBatch.TryValidate(items, out _, out var error), because);
        Assert.False(string.IsNullOrWhiteSpace(error));
    }

    [Fact]
    public void Identical_repeat_inside_one_batch_is_collapsed()
    {
        Assert.True(ReadingBatch.TryValidate([R(1), R(2), R(1)], out var batch, out _));

        Assert.Equal([1L, 2L], batch.Select(r => r.Sequence));
    }
}

public sealed class ReadingCursorTests
{
    [Fact]
    public void Round_trips_observed_at_and_sequence()
    {
        var at = new DateTimeOffset(2026, 3, 1, 12, 34, 56, TimeSpan.Zero).AddTicks(1230);
        var token = ReadingCursor.Encode(at, 42);

        Assert.True(ReadingCursor.TryDecode(token, out var decodedAt, out var sequence));
        Assert.Equal(at, decodedAt);
        Assert.Equal(42, sequence);
    }

    [Theory]
    [InlineData("")]
    [InlineData("not-base64!")]
    [InlineData("MTIz")]          // "123": no separator
    [InlineData("YWJjOjE=")]      // "abc:1"
    public void Rejects_malformed_cursors(string token) =>
        Assert.False(ReadingCursor.TryDecode(token, out _, out _));
}
