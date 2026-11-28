using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Cassini.Api.IntegrationTests.Infrastructure;

/// <summary>Runs the real API in-process against the given database.</summary>
public sealed class CassiniApiFactory(string connectionString) : WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(IWebHostBuilder builder) =>
        builder.UseSetting("ConnectionStrings:Cassini", connectionString);
}
