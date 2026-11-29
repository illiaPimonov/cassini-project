using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Cassini.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class OneIncidentPerZone : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_field_events_zone_id",
                schema: "ingest",
                table: "field_events");

            migrationBuilder.CreateIndex(
                name: "ix_field_events_zone_id",
                schema: "ingest",
                table: "field_events",
                column: "zone_id",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_field_events_zone_id",
                schema: "ingest",
                table: "field_events");

            migrationBuilder.CreateIndex(
                name: "ix_field_events_zone_id",
                schema: "ingest",
                table: "field_events",
                column: "zone_id");
        }
    }
}
