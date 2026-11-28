namespace Cassini.Api.Health;

/// <summary>
/// `Cassini.Api healthcheck`: calls the local /health/ready and exits 0 (ready) or 1.
/// Used by the Docker healthcheck, because the runtime image has no curl or wget.
/// </summary>
public static class HealthProbe
{
    public static async Task<int> RunAsync(Uri readyUri, HttpMessageHandler? handler = null, TimeSpan? timeout = null)
    {
        using var client = handler is null ? new HttpClient() : new HttpClient(handler, disposeHandler: false);
        client.Timeout = timeout ?? TimeSpan.FromSeconds(3);
        try
        {
            using var response = await client.GetAsync(readyUri);
            return response.IsSuccessStatusCode ? 0 : 1;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or OperationCanceledException)
        {
            return 1;
        }
    }

    /// <summary>First ASPNETCORE_URLS entry (wildcard hosts mapped to 127.0.0.1), else http://127.0.0.1:{port}.</summary>
    public static Uri LocalReadyUri(string? aspNetCoreUrls, string portFallback)
    {
        var first = aspNetCoreUrls?.Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .FirstOrDefault();
        string port = portFallback;
        if (first is not null)
        {
            var hostAndPort = first[(first.IndexOf("://", StringComparison.Ordinal) + 3)..].TrimEnd('/');
            var colon = hostAndPort.LastIndexOf(':');
            if (colon >= 0)
                port = hostAndPort[(colon + 1)..];
        }

        return new Uri($"http://127.0.0.1:{port}/health/ready");
    }
}
