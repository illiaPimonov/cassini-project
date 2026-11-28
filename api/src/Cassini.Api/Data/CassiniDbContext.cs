using Microsoft.EntityFrameworkCore;

namespace Cassini.Api.Data;

public sealed class CassiniDbContext(DbContextOptions<CassiniDbContext> options) : DbContext(options)
{
    public DbSet<Zone> Zones => Set<Zone>();
    public DbSet<Review> Reviews => Set<Review>();
    public DbSet<Device> Devices => Set<Device>();
    public DbSet<Session> Sessions => Set<Session>();
    public DbSet<Reading> Readings => Set<Reading>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.HasPostgresExtension("postgis");

        b.Entity<Zone>(e =>
        {
            e.ToTable("zones");
            e.Property(z => z.Geometry).HasColumnType("geometry(Polygon,4326)");
            e.HasIndex(z => z.Geometry).HasMethod("gist");
            e.HasIndex(z => z.ObservedAt);
            e.HasMany(z => z.Reviews).WithOne().HasForeignKey(r => r.ZoneId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<Review>(e =>
        {
            e.ToTable("reviews");
            e.HasIndex(r => new { r.ZoneId, r.ZoneVersion }).IsUnique();
        });

        b.Entity<Device>(e => e.ToTable("devices"));

        b.Entity<Session>(e =>
        {
            e.ToTable("sessions", t => t.HasCheckConstraint(
                "ck_sessions_ended_after_started", "ended_at IS NULL OR ended_at >= started_at"));
            e.HasOne<Device>().WithMany().HasForeignKey(s => s.DeviceId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<Reading>(e =>
        {
            e.ToTable("readings");
            e.HasKey(r => new { r.SessionId, r.Sequence });
            e.HasIndex(r => new { r.SessionId, r.ObservedAt });
            e.Property(r => r.Data).HasColumnType("jsonb").HasDefaultValueSql("'{}'::jsonb");
            e.HasOne<Session>().WithMany().HasForeignKey(r => r.SessionId).OnDelete(DeleteBehavior.Cascade);
        });
    }
}
