using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace Cassini.Api.Data;

/// <summary>Used only by `dotnet ef migrations add`; never connects to a database.</summary>
public sealed class DesignTimeDbContextFactory : IDesignTimeDbContextFactory<CassiniDbContext>
{
    public CassiniDbContext CreateDbContext(string[] args)
    {
        var builder = new DbContextOptionsBuilder<CassiniDbContext>();
        DatabaseSetup.Configure(builder, "Host=design-time-only");
        return new CassiniDbContext(builder.Options);
    }
}
