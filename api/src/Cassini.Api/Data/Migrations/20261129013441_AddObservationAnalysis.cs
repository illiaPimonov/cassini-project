using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Cassini.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddObservationAnalysis : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "observation_analysis",
                schema: "ingest",
                columns: table => new
                {
                    observation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    analyzer_version = table.Column<int>(type: "integer", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    error_code = table.Column<string>(type: "text", nullable: true),
                    features = table.Column<string>(type: "jsonb", nullable: true),
                    decoder_version = table.Column<string>(type: "text", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_observation_analysis", x => x.observation_id);
                    table.CheckConstraint("ck_observation_analysis_status", "(status = 'ok' AND features IS NOT NULL AND error_code IS NULL) OR (status = 'failed' AND error_code IS NOT NULL AND features IS NULL) OR status = 'stale'");
                    table.CheckConstraint("ck_observation_analysis_version", "analyzer_version >= 1");
                    table.ForeignKey(
                        name: "fk_observation_analysis_observations_observation_id",
                        column: x => x.observation_id,
                        principalSchema: "ingest",
                        principalTable: "observations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "observation_analysis",
                schema: "ingest");
        }
    }
}
