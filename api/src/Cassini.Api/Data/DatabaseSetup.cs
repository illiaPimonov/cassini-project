using Microsoft.EntityFrameworkCore;

namespace Cassini.Api.Data;

public static class DatabaseSetup
{
    public const string ConnectionStringName = "Cassini";

    public static string GetConnectionString(IConfiguration configuration) =>
        configuration.GetConnectionString(ConnectionStringName)
        ?? throw new InvalidOperationException(
            $"Connection string is not set. Provide environment variable ConnectionStrings__{ConnectionStringName}.");

    public static void Configure(DbContextOptionsBuilder options, string connectionString) =>
        options.UseNpgsql(connectionString, npgsql => npgsql.UseNetTopologySuite())
            .UseSnakeCaseNamingConvention();

    public static async Task MigrateAsync(string connectionString, CancellationToken ct = default)
    {
        var builder = new DbContextOptionsBuilder<CassiniDbContext>();
        Configure(builder, connectionString);
        await using var db = new CassiniDbContext(builder.Options);
        await db.Database.MigrateAsync(ct);
    }
}
