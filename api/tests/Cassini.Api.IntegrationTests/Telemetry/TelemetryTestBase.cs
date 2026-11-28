using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Cassini.Api.IntegrationTests.Infrastructure;

namespace Cassini.Api.IntegrationTests.Telemetry;

public abstract class TelemetryTestBase(PostGisFixture pg) : ApiTestBase(pg)
{
    /// <summary>Virtual humidity sensor seeded by migrations.</summary>
    protected static readonly Guid DemoDeviceId = Guid.Parse("d3e0b001-0000-4000-8000-000000000001");

    protected const string Start = "2026-03-01T00:00:00Z";

    protected async Task<Guid> CreateSessionAsync(string startedAt = Start, Guid? id = null)
    {
        var sessionId = id ?? Guid.NewGuid();
        using var response = await Client.PostAsJsonAsync("/sessions", new { id = sessionId, deviceId = DemoDeviceId, startedAt });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return sessionId;
    }

    protected Task<HttpResponseMessage> PostReadingsAsync(Guid sessionId, object readings) =>
        Client.PostAsJsonAsync($"/sessions/{sessionId}/readings", new { readings });

    protected Task<HttpResponseMessage> CloseAsync(Guid sessionId, string endedAt) =>
        Client.PatchAsJsonAsync($"/sessions/{sessionId}", new { endedAt });

    protected static object Reading(long sequence, string observedAt, double value = 40, object? data = null) =>
        new { sequence, observedAt, value, data };

    protected async Task<long> CountReadingsAsync(Guid sessionId) =>
        await Sql.ScalarAsync<long>(ConnectionString, $"SELECT count(*) FROM readings WHERE session_id = '{sessionId}'");

    protected static async Task<JsonElement> JsonAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
}
