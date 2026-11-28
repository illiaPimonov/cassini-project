using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Reviews;

[Collection(PostGisCollection.Name)]
public sealed class SubmitReviewTests(PostGisFixture pg) : ApiTestBase(pg)
{
    private const string ObservedAt = "2026-02-03T04:05:06Z";

    private Task<HttpResponseMessage> ReviewAsync(Guid zoneId, string decision, int expectedVersion, string? note = null) =>
        Client.PostAsJsonAsync($"/zones/{zoneId}/reviews", new { decision, note, expectedVersion });

    private async Task<string> ZoneStateAsync(Guid zoneId) => (await Sql.ScalarAsync<string>(ConnectionString, $"""
        SELECT z.status || '|' || z.version || '|' || to_char(z.observed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')
               || '|' || (SELECT count(*) FROM reviews r WHERE r.zone_id = z.id)
        FROM zones z WHERE z.id = '{zoneId}'
        """))!;

    [Fact]
    public async Task Accepted_review_returns_201_with_new_card_version_and_keeps_observed_at()
    {
        var zoneId = await InsertZoneAsync(102, -8, 103, -7, observedAt: ObservedAt);
        var before = DateTimeOffset.UtcNow;

        using var response = await ReviewAsync(zoneId, "confirmed", expectedVersion: 1, note: "  clear on imagery ");

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        Assert.Equal($"/zones/{zoneId}", response.Headers.Location?.OriginalString);
        var card = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        var props = card.GetProperty("properties");
        Assert.Equal("confirmed", props.GetProperty("status").GetString());
        Assert.Equal(2, props.GetProperty("version").GetInt32());
        Assert.Equal("2026-02-03T04:05:06+00:00", props.GetProperty("observedAt").GetString());

        var review = Assert.Single(props.GetProperty("reviews").EnumerateArray());
        Assert.Equal("confirmed", review.GetProperty("decision").GetString());
        Assert.Equal("clear on imagery", review.GetProperty("note").GetString());
        Assert.Equal(1, review.GetProperty("zoneVersion").GetInt32());
        var reviewedAt = review.GetProperty("reviewedAt").GetDateTimeOffset();
        Assert.InRange(reviewedAt, before.AddSeconds(-5), DateTimeOffset.UtcNow.AddSeconds(5));
        Assert.Equal(TimeSpan.Zero, reviewedAt.Offset);

        Assert.Equal("confirmed|2|2026-02-03T04:05:06|1", await ZoneStateAsync(zoneId));
    }

    [Fact]
    public async Task Card_returns_full_review_history_after_successive_reviews()
    {
        var zoneId = await InsertZoneAsync(102, -8, 103, -7);
        (await ReviewAsync(zoneId, "inconclusive", 1)).EnsureSuccessStatusCode();
        (await ReviewAsync(zoneId, "rejected", 2, "false positive")).EnsureSuccessStatusCode();

        var card = JsonDocument.Parse(await Client.GetStringAsync($"/zones/{zoneId}")).RootElement;

        var props = card.GetProperty("properties");
        Assert.Equal("rejected", props.GetProperty("status").GetString());
        Assert.Equal(3, props.GetProperty("version").GetInt32());
        var history = props.GetProperty("reviews").EnumerateArray()
            .Select(r => (r.GetProperty("zoneVersion").GetInt32(), r.GetProperty("decision").GetString())).ToList();
        Assert.Equal([(1, "inconclusive"), (2, "rejected")], history);
    }

    [Fact]
    public async Task Stale_expected_version_returns_409_and_changes_nothing()
    {
        var zoneId = await InsertZoneAsync(102, -8, 103, -7, observedAt: ObservedAt);
        (await ReviewAsync(zoneId, "confirmed", 1)).EnsureSuccessStatusCode();
        var before = await ZoneStateAsync(zoneId);

        using var response = await ReviewAsync(zoneId, "rejected", expectedVersion: 1);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        var problem = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal(2, problem.GetProperty("currentVersion").GetInt32());
        Assert.Equal(before, await ZoneStateAsync(zoneId));
        Assert.Equal("confirmed|2|2026-02-03T04:05:06|1", before);
    }

    [Fact]
    public async Task Zone_update_is_rolled_back_when_review_insert_fails()
    {
        var zoneId = await InsertZoneAsync(102, -8, 103, -7, observedAt: ObservedAt);
        // A history row for version 1 already exists (as if a concurrent writer got there first),
        // so inserting the new review violates unique (zone_id, zone_version) after the zone update.
        await Sql.ExecAsync(ConnectionString, $"""
            INSERT INTO reviews (id, zone_id, decision, reviewed_at, zone_version)
            VALUES (gen_random_uuid(), '{zoneId}', 'inconclusive', now(), 1)
            """);

        using var response = await ReviewAsync(zoneId, "confirmed", expectedVersion: 1);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal("pending|1|2026-02-03T04:05:06|1", await ZoneStateAsync(zoneId));
    }

    [Fact]
    public async Task Two_cards_with_the_same_version_cannot_both_save()
    {
        var zoneId = await InsertZoneAsync(102, -8, 103, -7);

        var responses = await Task.WhenAll(
            ReviewAsync(zoneId, "confirmed", 1),
            ReviewAsync(zoneId, "rejected", 1));

        Assert.Equal([HttpStatusCode.Created, HttpStatusCode.Conflict],
            responses.Select(r => r.StatusCode).Order());
        var state = await ZoneStateAsync(zoneId);
        Assert.Matches(@"^(confirmed|rejected)\|2\|.*\|1$", state);
    }

    public static TheoryData<string> InvalidBodies => new()
    {
        """{"decision":"approved","expectedVersion":1}""",
        """{"decision":"pending","expectedVersion":1}""",
        """{"expectedVersion":1}""",
        """{"decision":"confirmed"}""",
        """{"decision":"confirmed","expectedVersion":0}""",
        """{"decision":"confirmed","expectedVersion":"one"}""",
        "not json",
    };

    [Theory]
    [MemberData(nameof(InvalidBodies))]
    public async Task Invalid_body_returns_400_and_changes_nothing(string body)
    {
        var zoneId = await InsertZoneAsync(102, -8, 103, -7, observedAt: ObservedAt);

        using var response = await Client.PostAsync($"/zones/{zoneId}/reviews",
            new StringContent(body, Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("pending|1|2026-02-03T04:05:06|0", await ZoneStateAsync(zoneId));
    }

    [Fact]
    public async Task Unknown_zone_returns_404()
    {
        using var response = await ReviewAsync(Guid.NewGuid(), "confirmed", 1);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Equal(0, await Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM reviews"));
    }
}
