using Cassini.Api.Data;
using Cassini.Api.Events;
using Cassini.Api.Health;
using Cassini.Api.Ingest;
using Cassini.Api.Reviews;
using Cassini.Api.Telemetry;
using Cassini.Api.Zones;

if (args.Contains("healthcheck"))
{
    var port = Environment.GetEnvironmentVariable("ASPNETCORE_HTTP_PORTS")?.Split(';')[0] ?? "8080";
    Environment.ExitCode = await HealthProbe.RunAsync(
        HealthProbe.LocalReadyUri(Environment.GetEnvironmentVariable("ASPNETCORE_URLS"), port));
    return;
}

var builder = WebApplication.CreateBuilder(args);

if (args.Contains("migrate"))
{
    await DatabaseSetup.MigrateAsync(DatabaseSetup.GetConnectionString(builder.Configuration));
    return;
}

builder.Services.AddDbContext<CassiniDbContext>((sp, o) =>
    DatabaseSetup.Configure(o, DatabaseSetup.GetConnectionString(sp.GetRequiredService<IConfiguration>())));

builder.Services.AddProblemDetails();
builder.Services.AddHealthChecks().AddCheck<DatabaseReadyCheck>("database", tags: ["ready"]);

var app = builder.Build();

app.UseStatusCodePages();
app.MapHealthChecks("/health/ready", new() { Predicate = c => c.Tags.Contains("ready") });
app.MapZones();
app.MapReviews();
app.MapTelemetry();
app.MapIngest();
app.MapEvents();

app.Run();

public partial class Program;
