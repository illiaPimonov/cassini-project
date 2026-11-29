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
            e.Property(z => z.Provenance).HasColumnType("jsonb");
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

        ConfigureIngest(b);
    }

    public DbSet<FieldEvent> FieldEvents => Set<FieldEvent>();
    public DbSet<RawMessage> RawMessages => Set<RawMessage>();
    public DbSet<Observation> Observations => Set<Observation>();
    public DbSet<AcousticDetails> AcousticDetails => Set<AcousticDetails>();
    public DbSet<ObservationAnalysis> ObservationAnalyses => Set<ObservationAnalysis>();
    public DbSet<Impulse> Impulses => Set<Impulse>();

    /// <summary>Schema of the stage-2 ingest tables, separate from the cassini-client Python tables of the same names.</summary>
    public const string IngestSchema = "ingest";

    private static void ConfigureIngest(ModelBuilder b)
    {
        b.Entity<FieldEvent>(e =>
        {
            e.ToTable("field_events", IngestSchema);
            e.HasOne<Zone>().WithMany().HasForeignKey(f => f.ZoneId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(f => f.ZoneId).IsUnique(); // a zone has at most one incident
        });

        b.Entity<RawMessage>(e =>
        {
            e.ToTable("raw_messages", IngestSchema, t =>
            {
                t.HasCheckConstraint("ck_raw_messages_payload_format", "payload_format IN ('v2', 'demo_sketch')");
                t.HasCheckConstraint("ck_raw_messages_decode_status", "decode_status IN ('decoded', 'failed', 'raw_only')");
            });
            e.Property(r => r.RawPayload).HasColumnType("jsonb");
            e.HasIndex(r => new { r.SourceSystem, r.Simulated, r.ExternalDeviceId, r.Asset, r.PlatformAt })
                .IsUnique()
                .HasDatabaseName("ux_raw_messages_redelivery_key");
        });

        b.Entity<Observation>(e =>
        {
            e.ToTable("observations", IngestSchema, t => t.HasCheckConstraint(
                "ck_observations_interval", "interval_end >= interval_start"));
            e.Property(o => o.Warnings).HasColumnType("jsonb");
            e.Property(o => o.Codes).HasColumnType("jsonb");
            e.Property(o => o.Kineis).HasColumnType("jsonb");
            e.HasOne<RawMessage>().WithOne().HasForeignKey<Observation>(o => o.RawMessageId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(o => o.RawMessageId).IsUnique();
            e.HasOne<FieldEvent>().WithMany().HasForeignKey(o => o.FieldEventId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(o => o.FieldEventId);
            e.HasIndex(o => o.IntervalStart);
        });

        b.Entity<AcousticDetails>(e =>
        {
            e.ToTable("acoustic_details", IngestSchema);
            e.HasKey(a => a.ObservationId);
            e.HasOne<Observation>().WithOne().HasForeignKey<AcousticDetails>(a => a.ObservationId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<Impulse>(e =>
        {
            e.ToTable("impulses", IngestSchema);
            e.HasKey(i => new { i.ObservationId, i.Seq });
            e.HasOne<AcousticDetails>().WithMany().HasForeignKey(i => i.ObservationId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<ObservationAnalysis>(e =>
        {
            e.ToTable("observation_analysis", IngestSchema, t =>
            {
                t.HasCheckConstraint("ck_observation_analysis_version", "analyzer_version >= 1");
                t.HasCheckConstraint("ck_observation_analysis_status",
                    "(status = 'ok' AND features IS NOT NULL AND error_code IS NULL)" +
                    " OR (status = 'failed' AND error_code IS NOT NULL AND features IS NULL)" +
                    " OR status = 'stale'");
            });
            e.HasKey(a => a.ObservationId);
            e.Property(a => a.Features).HasColumnType("jsonb");
            e.HasOne<Observation>().WithOne().HasForeignKey<ObservationAnalysis>(a => a.ObservationId).OnDelete(DeleteBehavior.Cascade);
        });
    }
}
