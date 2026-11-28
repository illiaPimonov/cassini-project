using System.Net;
using Cassini.Api.Health;

namespace Cassini.Api.UnitTests;

public sealed class HealthProbeTests
{
    private sealed class StubHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> respond) : HttpMessageHandler
    {
        public Uri? LastUri { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            LastUri = request.RequestUri;
            return respond(request, ct);
        }
    }

    [Fact]
    public async Task Returns_0_when_ready()
    {
        var handler = new StubHandler((_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)));

        Assert.Equal(0, await HealthProbe.RunAsync(new Uri("http://127.0.0.1:8080/health/ready"), handler));
        Assert.Equal("http://127.0.0.1:8080/health/ready", handler.LastUri?.ToString());
    }

    [Fact]
    public async Task Returns_1_when_not_ready()
    {
        var handler = new StubHandler((_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)));

        Assert.Equal(1, await HealthProbe.RunAsync(new Uri("http://127.0.0.1:8080/health/ready"), handler));
    }

    [Fact]
    public async Task Returns_1_when_unreachable()
    {
        var handler = new StubHandler((_, _) => throw new HttpRequestException("connection refused"));

        Assert.Equal(1, await HealthProbe.RunAsync(new Uri("http://127.0.0.1:8080/health/ready"), handler));
    }

    [Fact]
    public async Task Returns_1_on_timeout()
    {
        var handler = new StubHandler(async (_, ct) =>
        {
            await Task.Delay(Timeout.Infinite, ct); // never answers; cancelled by the probe timeout
            return new HttpResponseMessage(HttpStatusCode.OK);
        });

        Assert.Equal(1, await HealthProbe.RunAsync(new Uri("http://127.0.0.1:8080/health/ready"), handler, TimeSpan.FromMilliseconds(100)));
    }

    [Theory]
    [InlineData(null, "http://127.0.0.1:8080/health/ready")]
    [InlineData("http://+:8080", "http://127.0.0.1:8080/health/ready")]
    [InlineData("http://0.0.0.0:5000;http://[::]:5001", "http://127.0.0.1:5000/health/ready")]
    public void Builds_local_url_from_aspnetcore_urls(string? urls, string expected) =>
        Assert.Equal(expected, HealthProbe.LocalReadyUri(urls, portFallback: "8080").ToString());
}
