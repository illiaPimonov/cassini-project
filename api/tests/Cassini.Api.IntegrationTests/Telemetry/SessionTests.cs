using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Telemetry;

[Collection(PostGisCollection.Name)]
public sealed class SessionTests(PostGisFixture pg) : TelemetryTestBase(pg)
{
    [Fact]
    public async Task Devices_lists_the_seeded_virtual_humidity_sensor()
    {
        var devices = JsonDocument.Parse(await Client.GetStringAsync("/devices")).RootElement;

        var device = Assert.Single(devices.EnumerateArray());
        Assert.Equal(DemoDeviceId, device.GetProperty("id").GetGuid());
        Assert.Equal("humidity", device.GetProperty("sensorType").GetString());
        Assert.Equal("%", device.GetProperty("unit").GetString());
        Assert.Contains("demo", device.GetProperty("label").GetString(), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Creates_session_with_client_id_and_returns_201()
    {
        var id = Guid.NewGuid();

        using var response = await Client.PostAsJsonAsync("/sessions",
            new { id, deviceId = DemoDeviceId, startedAt = "2026-03-01T02:00:00+02:00" });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        Assert.Equal($"/sessions/{id}", response.Headers.Location?.OriginalString);
        var session = await JsonAsync(response);
        Assert.Equal(id, session.GetProperty("id").GetGuid());
        Assert.Equal(DemoDeviceId, session.GetProperty("deviceId").GetGuid());
        Assert.Equal("2026-03-01T00:00:00+00:00", session.GetProperty("startedAt").GetString());
        Assert.Equal(JsonValueKind.Null, session.GetProperty("endedAt").ValueKind);
        Assert.Equal(0, session.GetProperty("readingCount").GetInt64());
    }

    [Fact]
    public async Task Repeating_the_same_session_is_safe_and_returns_200()
    {
        var id = await CreateSessionAsync();

        using var repeat = await Client.PostAsJsonAsync("/sessions", new { id, deviceId = DemoDeviceId, startedAt = Start });

        Assert.Equal(HttpStatusCode.OK, repeat.StatusCode);
        Assert.Equal(1, await Sql.ScalarAsync<long>(ConnectionString, $"SELECT count(*) FROM sessions WHERE id = '{id}'"));
    }

    [Fact]
    public async Task Reusing_a_session_id_with_different_content_is_409()
    {
        var id = await CreateSessionAsync();

        using var response = await Client.PostAsJsonAsync("/sessions",
            new { id, deviceId = DemoDeviceId, startedAt = "2026-03-02T00:00:00Z" });

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
    }

    public static TheoryData<string> InvalidSessions => new()
    {
        """{"deviceId":"d3e0b001-0000-4000-8000-000000000001","startedAt":"2026-03-01T00:00:00Z"}""",
        """{"id":"5b0e1d2c-0000-4000-8000-000000000001","startedAt":"2026-03-01T00:00:00Z"}""",
        """{"id":"5b0e1d2c-0000-4000-8000-000000000001","deviceId":"00000000-0000-0000-0000-00000000dead","startedAt":"2026-03-01T00:00:00Z"}""",
        """{"id":"5b0e1d2c-0000-4000-8000-000000000001","deviceId":"d3e0b001-0000-4000-8000-000000000001","startedAt":"2026-03-01T00:00:00"}""",
        """{"id":"5b0e1d2c-0000-4000-8000-000000000001","deviceId":"d3e0b001-0000-4000-8000-000000000001"}""",
        "not json",
    };

    [Theory]
    [MemberData(nameof(InvalidSessions))]
    public async Task Invalid_session_returns_400(string body)
    {
        using var response = await Client.PostAsync("/sessions", new StringContent(body, Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(0, await Sql.ScalarAsync<long>(ConnectionString, "SELECT count(*) FROM sessions"));
    }

    [Fact]
    public async Task Lists_sessions_newest_first_with_intervals_and_device_filter()
    {
        var older = await CreateSessionAsync("2026-03-01T00:00:00Z");
        var newer = await CreateSessionAsync("2026-03-05T00:00:00Z");
        (await CloseAsync(older, "2026-03-02T00:00:00Z")).EnsureSuccessStatusCode();

        var all = JsonDocument.Parse(await Client.GetStringAsync("/sessions")).RootElement;
        Assert.Equal([newer, older], all.EnumerateArray().Select(s => s.GetProperty("id").GetGuid()));
        Assert.Equal("2026-03-02T00:00:00+00:00", all[1].GetProperty("endedAt").GetString());

        var forDevice = JsonDocument.Parse(await Client.GetStringAsync($"/sessions?deviceId={DemoDeviceId}")).RootElement;
        Assert.Equal(2, forDevice.GetArrayLength());
        var forOther = JsonDocument.Parse(await Client.GetStringAsync($"/sessions?deviceId={Guid.NewGuid()}")).RootElement;
        Assert.Equal(0, forOther.GetArrayLength());

        using var bad = await Client.GetAsync("/sessions?deviceId=not-a-guid");
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
    }

    [Fact]
    public async Task Patch_closes_the_session_and_repeating_the_same_end_returns_200()
    {
        var id = await CreateSessionAsync();

        using var first = await CloseAsync(id, "2026-03-02T00:00:00Z");
        using var repeat = await CloseAsync(id, "2026-03-02T02:00:00+02:00"); // same instant, other offset

        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal(HttpStatusCode.OK, repeat.StatusCode);
        Assert.Equal("2026-03-02T00:00:00+00:00", (await JsonAsync(repeat)).GetProperty("endedAt").GetString());
    }

    [Fact]
    public async Task Patch_with_a_different_end_on_a_closed_session_is_409()
    {
        var id = await CreateSessionAsync();
        (await CloseAsync(id, "2026-03-02T00:00:00Z")).EnsureSuccessStatusCode();

        using var response = await CloseAsync(id, "2026-03-03T00:00:00Z");

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal("2026-03-02 00:00:00+00", await Sql.ScalarAsync<string>(ConnectionString,
            $"SELECT to_char(ended_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') || '+00' FROM sessions WHERE id = '{id}'"));
    }

    [Theory]
    [InlineData("2026-02-28T23:59:59Z")]   // before startedAt
    [InlineData("2026-03-02T00:00:00")]    // no time zone
    [InlineData("")]
    public async Task Patch_with_invalid_end_is_400(string endedAt)
    {
        var id = await CreateSessionAsync();

        using var response = await CloseAsync(id, endedAt);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Patch_cannot_end_a_session_before_readings_it_already_holds()
    {
        var id = await CreateSessionAsync();
        (await PostReadingsAsync(id, new[] { Reading(1, "2026-03-01T12:00:00Z") })).EnsureSuccessStatusCode();

        using var response = await CloseAsync(id, "2026-03-01T12:00:00Z"); // reading would fall outside [start, end)

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Unknown_session_returns_404()
    {
        using var patch = await CloseAsync(Guid.NewGuid(), "2026-03-02T00:00:00Z");

        Assert.Equal(HttpStatusCode.NotFound, patch.StatusCode);
    }
}
