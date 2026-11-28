using System.Net;
using System.Text;
using System.Text.Json;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Telemetry;

[Collection(PostGisCollection.Name)]
public sealed class ReadingTests(PostGisFixture pg) : TelemetryTestBase(pg)
{
    private static string At(int minutes) =>
        DateTimeOffset.Parse(Start).AddMinutes(minutes).ToString("yyyy-MM-ddTHH:mm:ssZ");

    private static object[] Day(int count = 288) =>
        Enumerable.Range(0, count).Select(i => Reading(i + 1, At(i * 5), 40 + i % 10, new { battery = 100 - i % 3 })).ToArray();

    private static async Task<(long Accepted, long Duplicates)> CountsAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await JsonAsync(response);
        return (body.GetProperty("accepted").GetInt64(), body.GetProperty("duplicates").GetInt64());
    }

    private async Task<JsonElement> GetReadingsAsync(Guid sessionId, string query = "")
    {
        using var response = await Client.GetAsync($"/sessions/{sessionId}/readings{query}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await JsonAsync(response);
    }

    [Fact]
    public async Task Accepts_a_batch_and_reports_accepted_and_duplicate_counts()
    {
        var id = await CreateSessionAsync();

        Assert.Equal((288L, 0L), await CountsAsync(await PostReadingsAsync(id, Day())));
        Assert.Equal(288, await CountReadingsAsync(id));
    }

    [Fact]
    public async Task Repeating_a_batch_does_not_add_records()
    {
        var id = await CreateSessionAsync();
        await CountsAsync(await PostReadingsAsync(id, Day()));

        Assert.Equal((0L, 288L), await CountsAsync(await PostReadingsAsync(id, Day())));
        Assert.Equal(288, await CountReadingsAsync(id));
    }

    [Fact]
    public async Task Concurrent_identical_batches_store_each_reading_once()
    {
        var id = await CreateSessionAsync();

        var responses = await Task.WhenAll(PostReadingsAsync(id, Day()), PostReadingsAsync(id, Day()));

        var counts = await Task.WhenAll(responses.Select(CountsAsync));
        Assert.Equal(288, counts.Sum(c => c.Accepted));
        Assert.Equal(288, counts.Sum(c => c.Duplicates));
        Assert.Equal(288, await CountReadingsAsync(id));
    }

    [Fact]
    public async Task Partly_repeated_batch_counts_both()
    {
        var id = await CreateSessionAsync();
        await CountsAsync(await PostReadingsAsync(id, Day(10)));

        Assert.Equal((5L, 10L), await CountsAsync(await PostReadingsAsync(id, Day(15))));
        Assert.Equal(15, await CountReadingsAsync(id));
    }

    [Fact]
    public async Task Same_sequence_with_different_content_is_409_and_the_whole_batch_is_rolled_back()
    {
        var id = await CreateSessionAsync();
        await CountsAsync(await PostReadingsAsync(id, new[] { Reading(1, At(0), 40) }));

        using var response = await PostReadingsAsync(id, new[]
        {
            Reading(2, At(5), 41),          // new and valid, must not be kept
            Reading(1, At(0), 99),          // conflicts with the stored value
        });

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Contains("sequence 1", (await JsonAsync(response)).GetProperty("detail").GetString());
        Assert.Equal(1, await CountReadingsAsync(id));
        Assert.Equal(40, await Sql.ScalarAsync<double>(ConnectionString,
            $"SELECT value FROM readings WHERE session_id = '{id}' AND sequence = 1"));
    }

    [Theory]
    [InlineData("""{"battery":1}""")]
    [InlineData("""{}""")]
    public async Task Different_data_or_time_for_the_same_sequence_is_also_409(string otherData)
    {
        var id = await CreateSessionAsync();
        await CountsAsync(await PostReadingsAsync(id, new[] { Reading(1, At(0), 40, new { battery = 2 }) }));

        using var otherDataResponse = await PostReadingsAsync(id, new[] { Reading(1, At(0), 40, JsonDocument.Parse(otherData).RootElement) });
        using var otherTimeResponse = await PostReadingsAsync(id, new[] { Reading(1, At(1), 40, new { battery = 2 }) });

        Assert.Equal(HttpStatusCode.Conflict, otherDataResponse.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, otherTimeResponse.StatusCode);
    }

    [Fact]
    public async Task Equivalent_json_data_with_other_key_order_is_a_safe_repeat()
    {
        var id = await CreateSessionAsync();
        await CountsAsync(await PostReadingsAsync(id, new[] { Reading(1, At(0), 40, JsonDocument.Parse("""{"a":1,"b":2}""").RootElement) }));

        Assert.Equal((0L, 1L), await CountsAsync(await PostReadingsAsync(id,
            new[] { Reading(1, At(0), 40, JsonDocument.Parse("""{"b":2,"a":1}""").RootElement) })));
    }

    [Fact]
    public async Task Batch_of_500_is_accepted_and_501_is_400()
    {
        var id = await CreateSessionAsync();
        var many = Enumerable.Range(1, 501).Select(i => Reading(i, At(i))).ToArray();

        using var tooMany = await PostReadingsAsync(id, many);
        Assert.Equal(HttpStatusCode.BadRequest, tooMany.StatusCode);
        Assert.Equal(0, await CountReadingsAsync(id));

        Assert.Equal((500L, 0L), await CountsAsync(await PostReadingsAsync(id, many[..500])));
    }

    [Fact]
    public async Task Received_at_is_assigned_by_the_server()
    {
        var id = await CreateSessionAsync();
        var before = DateTimeOffset.UtcNow;
        var body = """{"readings":[{"sequence":1,"observedAt":"2026-03-01T00:05:00Z","value":40,"receivedAt":"2000-01-01T00:00:00Z"}]}""";

        using var response = await Client.PostAsync($"/sessions/{id}/readings", new StringContent(body, Encoding.UTF8, "application/json"));
        await CountsAsync(response);

        var reading = (await GetReadingsAsync(id)).GetProperty("readings")[0];
        var receivedAt = reading.GetProperty("receivedAt").GetDateTimeOffset();
        Assert.InRange(receivedAt, before.AddSeconds(-5), DateTimeOffset.UtcNow.AddSeconds(5));
        Assert.Equal("2026-03-01T00:05:00+00:00", reading.GetProperty("observedAt").GetString());
    }

    [Fact]
    public async Task Reading_before_session_start_is_400()
    {
        var id = await CreateSessionAsync();

        using var response = await PostReadingsAsync(id, new[] { Reading(1, At(10)), Reading(2, "2026-02-28T23:59:00Z") });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(0, await CountReadingsAsync(id));
    }

    [Fact]
    public async Task Late_reading_into_a_closed_session_is_accepted_inside_its_interval_and_400_outside()
    {
        var id = await CreateSessionAsync();
        (await CloseAsync(id, At(24 * 60))).EnsureSuccessStatusCode();

        Assert.Equal((1L, 0L), await CountsAsync(await PostReadingsAsync(id, new[] { Reading(1, At(24 * 60 - 5)) })));

        using var atEnd = await PostReadingsAsync(id, new[] { Reading(2, At(24 * 60)) });
        using var afterEnd = await PostReadingsAsync(id, new[] { Reading(3, At(24 * 60 + 5)) });
        Assert.Equal(HttpStatusCode.BadRequest, atEnd.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, afterEnd.StatusCode);
        Assert.Equal(1, await CountReadingsAsync(id));
    }

    public static TheoryData<string> InvalidBatches => new()
    {
        """{"readings":[]}""",
        """{}""",
        """{"readings":[{"observedAt":"2026-03-01T00:05:00Z","value":1}]}""",
        """{"readings":[{"sequence":-1,"observedAt":"2026-03-01T00:05:00Z","value":1}]}""",
        """{"readings":[{"sequence":1,"observedAt":"2026-03-01T00:05:00","value":1}]}""",
        """{"readings":[{"sequence":1,"observedAt":"2026-03-01T00:05:00Z"}]}""",
        """{"readings":[{"sequence":1,"observedAt":"2026-03-01T00:05:00Z","value":"wet"}]}""",
        """{"readings":[{"sequence":1,"observedAt":"2026-03-01T00:05:00Z","value":1,"data":[1]}]}""",
        "not json",
    };

    [Theory]
    [MemberData(nameof(InvalidBatches))]
    public async Task Invalid_batch_is_400(string body)
    {
        var id = await CreateSessionAsync();

        using var response = await Client.PostAsync($"/sessions/{id}/readings", new StringContent(body, Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(0, await CountReadingsAsync(id));
    }

    [Fact]
    public async Task Unknown_session_is_404_for_write_and_read()
    {
        using var write = await PostReadingsAsync(Guid.NewGuid(), new[] { Reading(1, At(0)) });
        using var read = await Client.GetAsync($"/sessions/{Guid.NewGuid()}/readings");

        Assert.Equal(HttpStatusCode.NotFound, write.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, read.StatusCode);
    }

    [Fact]
    public async Task Readings_are_sorted_by_observed_at_then_sequence()
    {
        var id = await CreateSessionAsync();
        await CountsAsync(await PostReadingsAsync(id, new[]
        {
            Reading(5, At(10)), Reading(3, At(0)), Reading(4, At(10)), Reading(1, At(20)), Reading(2, At(0)),
        }));

        var readings = (await GetReadingsAsync(id)).GetProperty("readings").EnumerateArray()
            .Select(r => (r.GetProperty("observedAt").GetString(), r.GetProperty("sequence").GetInt64())).ToList();

        Assert.Equal(
        [
            (At(0).Replace("Z", "+00:00"), 2L), (At(0).Replace("Z", "+00:00"), 3L),
            (At(10).Replace("Z", "+00:00"), 4L), (At(10).Replace("Z", "+00:00"), 5L),
            (At(20).Replace("Z", "+00:00"), 1L),
        ], readings);
    }

    [Fact]
    public async Task Window_includes_from_and_excludes_to()
    {
        var id = await CreateSessionAsync();
        await CountsAsync(await PostReadingsAsync(id, Day(12))); // 00:00 .. 00:55

        var body = await GetReadingsAsync(id, $"?from={Uri.EscapeDataString(At(10))}&to={Uri.EscapeDataString(At(30))}");

        var sequences = body.GetProperty("readings").EnumerateArray().Select(r => r.GetProperty("sequence").GetInt64());
        Assert.Equal([3L, 4L, 5L, 6L], sequences); // 00:10, 00:15, 00:20, 00:25
        Assert.Equal(JsonValueKind.Null, body.GetProperty("nextCursor").ValueKind);
    }

    [Fact]
    public async Task Pages_through_the_window_with_next_cursor()
    {
        var id = await CreateSessionAsync();
        await CountsAsync(await PostReadingsAsync(id, Day()));

        var seen = new List<long>();
        string? cursor = null;
        var pages = 0;
        do
        {
            var query = $"?limit=100{(cursor is null ? "" : "&cursor=" + Uri.EscapeDataString(cursor))}";
            var page = await GetReadingsAsync(id, query);
            seen.AddRange(page.GetProperty("readings").EnumerateArray().Select(r => r.GetProperty("sequence").GetInt64()));
            cursor = page.GetProperty("nextCursor").GetString();
            pages++;
        } while (cursor is not null);

        Assert.Equal(3, pages);
        Assert.Equal(Enumerable.Range(1, 288).Select(i => (long)i), seen);
    }

    [Fact]
    public async Task Readings_include_value_and_data()
    {
        var id = await CreateSessionAsync();
        await CountsAsync(await PostReadingsAsync(id, new[] { Reading(1, At(0), 41.5, new { battery = 97 }) }));

        var reading = (await GetReadingsAsync(id)).GetProperty("readings")[0];

        Assert.Equal(41.5, reading.GetProperty("value").GetDouble());
        Assert.Equal(97, reading.GetProperty("data").GetProperty("battery").GetInt32());
    }

    [Theory]
    [InlineData("?from=2026-03-01T01:00:00Z&to=2026-03-01T01:00:00Z")]
    [InlineData("?from=2026-03-01T02:00:00Z&to=2026-03-01T01:00:00Z")]
    [InlineData("?from=2026-03-01T01:00:00")]
    [InlineData("?limit=0")]
    [InlineData("?limit=5001")]
    [InlineData("?cursor=garbage!")]
    public async Task Invalid_read_query_is_400(string query)
    {
        var id = await CreateSessionAsync();

        using var response = await Client.GetAsync($"/sessions/{id}/readings{query}");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }
}
