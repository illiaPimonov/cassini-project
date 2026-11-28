using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Cassini.Api.Data.Migrations
{
    /// <summary>One virtual humidity sensor for the telemetry demo (fixed id, synthetic).</summary>
    public partial class SeedDemoDevice : Migration
    {
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                INSERT INTO devices (id, label, sensor_type, unit)
                VALUES ('d3e0b001-0000-4000-8000-000000000001', 'Virtual humidity sensor (demo)', 'humidity', '%')
                ON CONFLICT (id) DO NOTHING;
                """);
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DELETE FROM devices WHERE id = 'd3e0b001-0000-4000-8000-000000000001';");
        }
    }
}
