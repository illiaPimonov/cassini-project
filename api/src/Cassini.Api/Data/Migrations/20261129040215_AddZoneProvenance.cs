using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Cassini.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddZoneProvenance : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "provenance",
                table: "zones",
                type: "jsonb",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "provenance",
                table: "zones");
        }
    }
}
