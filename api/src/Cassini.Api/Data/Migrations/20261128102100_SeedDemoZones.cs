using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Cassini.Api.Data.Migrations
{
    /// <summary>
    /// Three synthetic, explicitly labelled demonstration zones in Ukraine (is_demo = true, "[ДЕМО]" prefix).
    /// Fixed ids keep the seed reproducible; EF's migration history guarantees it runs once.
    /// </summary>
    public partial class SeedDemoZones : Migration
    {
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                INSERT INTO zones (id, kind, geometry, hypothesis, observed_at, status, version, is_demo) VALUES
                ('d3e0a001-0000-4000-8000-000000000001', 'snow',
                 ST_MakeEnvelope(24.40, 48.08, 24.62, 48.22, 4326),
                 '[ДЕМО] Синтетические данные. Сокращение снежного покрова на склонах Карпат (район Говерлы) относительно предыдущего снимка.',
                 '2026-01-15T09:00:00Z', 'pending', 1, true),
                ('d3e0a001-0000-4000-8000-000000000002', 'water',
                 ST_MakeEnvelope(30.35, 50.75, 30.60, 50.95, 4326),
                 '[ДЕМО] Синтетические данные. Изменение площади водной поверхности Киевского водохранилища.',
                 '2026-04-10T08:30:00Z', 'pending', 1, true),
                ('d3e0a001-0000-4000-8000-000000000003', 'vegetation',
                 ST_MakeEnvelope(34.40, 49.50, 34.70, 49.70, 4326),
                 '[ДЕМО] Синтетические данные. Изменение индекса растительности на сельскохозяйственных полях под Полтавой.',
                 '2026-06-20T10:15:00Z', 'pending', 1, true)
                ON CONFLICT (id) DO NOTHING;
                """);
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DELETE FROM zones WHERE id IN (
                  'd3e0a001-0000-4000-8000-000000000001',
                  'd3e0a001-0000-4000-8000-000000000002',
                  'd3e0a001-0000-4000-8000-000000000003');
                """);
        }
    }
}
