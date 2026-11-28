using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Cassini.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddIngestSchema : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.EnsureSchema(
                name: "ingest");

            migrationBuilder.CreateTable(
                name: "field_events",
                schema: "ingest",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    zone_id = table.Column<Guid>(type: "uuid", nullable: true),
                    title = table.Column<string>(type: "text", nullable: false),
                    occurred_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    note = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_field_events", x => x.id);
                    table.ForeignKey(
                        name: "fk_field_events_zones_zone_id",
                        column: x => x.zone_id,
                        principalTable: "zones",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "raw_messages",
                schema: "ingest",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    source_system = table.Column<string>(type: "text", nullable: false),
                    external_device_id = table.Column<string>(type: "text", nullable: false),
                    asset = table.Column<string>(type: "text", nullable: false),
                    platform_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    received_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    simulated = table.Column<bool>(type: "boolean", nullable: false),
                    payload_format = table.Column<string>(type: "text", nullable: false),
                    raw_payload = table.Column<string>(type: "jsonb", nullable: false),
                    decode_status = table.Column<string>(type: "text", nullable: false),
                    decode_error = table.Column<string>(type: "text", nullable: true),
                    decoder_version = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_raw_messages", x => x.id);
                    table.CheckConstraint("ck_raw_messages_decode_status", "decode_status IN ('decoded', 'failed', 'raw_only')");
                    table.CheckConstraint("ck_raw_messages_payload_format", "payload_format IN ('v2', 'demo_sketch')");
                });

            migrationBuilder.CreateTable(
                name: "observations",
                schema: "ingest",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    raw_message_id = table.Column<Guid>(type: "uuid", nullable: false),
                    field_event_id = table.Column<Guid>(type: "uuid", nullable: true),
                    decoder_version = table.Column<string>(type: "text", nullable: false),
                    sensor_type = table.Column<short>(type: "smallint", nullable: false),
                    sensor_type_name = table.Column<string>(type: "text", nullable: false),
                    payload_hex = table.Column<string>(type: "text", nullable: false),
                    message_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    start_time_ms = table.Column<int>(type: "integer", nullable: false),
                    interval_start = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    interval_end = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    interval_seconds = table.Column<int>(type: "integer", nullable: false),
                    template_id = table.Column<short>(type: "smallint", nullable: true),
                    template_data_hex = table.Column<string>(type: "text", nullable: true),
                    warnings = table.Column<string>(type: "jsonb", nullable: false),
                    codes = table.Column<string>(type: "jsonb", nullable: false),
                    kineis = table.Column<string>(type: "jsonb", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_observations", x => x.id);
                    table.CheckConstraint("ck_observations_interval", "interval_end >= interval_start");
                    table.ForeignKey(
                        name: "fk_observations_field_events_field_event_id",
                        column: x => x.field_event_id,
                        principalSchema: "ingest",
                        principalTable: "field_events",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_observations_raw_messages_raw_message_id",
                        column: x => x.raw_message_id,
                        principalSchema: "ingest",
                        principalTable: "raw_messages",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "acoustic_details",
                schema: "ingest",
                columns: table => new
                {
                    observation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    clipping = table.Column<bool>(type: "boolean", nullable: false),
                    start_level = table.Column<short>(type: "smallint", nullable: false),
                    end_level = table.Column<short>(type: "smallint", nullable: false),
                    peak_level = table.Column<short>(type: "smallint", nullable: false),
                    peak_offset_ms = table.Column<int>(type: "integer", nullable: false),
                    width_left_ms = table.Column<int>(type: "integer", nullable: true),
                    width_right_ms = table.Column<int>(type: "integer", nullable: true),
                    low_share = table.Column<short>(type: "smallint", nullable: false),
                    mid_share = table.Column<short>(type: "smallint", nullable: false),
                    high_share = table.Column<short>(type: "smallint", nullable: true),
                    impulse_type = table.Column<short>(type: "smallint", nullable: false),
                    impulse_type_name = table.Column<string>(type: "text", nullable: false),
                    dual_extra_count = table.Column<short>(type: "smallint", nullable: true),
                    periodic_first_peak_offset_ms = table.Column<int>(type: "integer", nullable: true),
                    periodic_mean_period_ms = table.Column<int>(type: "integer", nullable: true),
                    periodic_impulse_count = table.Column<short>(type: "smallint", nullable: true),
                    periodic_mean_peak_level = table.Column<short>(type: "smallint", nullable: true),
                    periodic_period_jitter = table.Column<short>(type: "smallint", nullable: true),
                    periodic_mean_duration_ms = table.Column<int>(type: "integer", nullable: true),
                    periodic_dominant_freq_hz = table.Column<double>(type: "double precision", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_acoustic_details", x => x.observation_id);
                    table.ForeignKey(
                        name: "fk_acoustic_details_observations_observation_id",
                        column: x => x.observation_id,
                        principalSchema: "ingest",
                        principalTable: "observations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "impulses",
                schema: "ingest",
                columns: table => new
                {
                    observation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    seq = table.Column<short>(type: "smallint", nullable: false),
                    peak_offset_ms = table.Column<int>(type: "integer", nullable: false),
                    peak_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    peak_level = table.Column<short>(type: "smallint", nullable: false),
                    duration_ms = table.Column<int>(type: "integer", nullable: true),
                    duration_max_ms = table.Column<int>(type: "integer", nullable: true),
                    attack_ms = table.Column<int>(type: "integer", nullable: true),
                    decay_ms = table.Column<int>(type: "integer", nullable: true),
                    dominant_freq_hz = table.Column<double>(type: "double precision", nullable: true),
                    low_share = table.Column<short>(type: "smallint", nullable: true),
                    mid_share = table.Column<short>(type: "smallint", nullable: true),
                    high_share = table.Column<short>(type: "smallint", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_impulses", x => new { x.observation_id, x.seq });
                    table.ForeignKey(
                        name: "fk_impulses_acoustic_details_observation_id",
                        column: x => x.observation_id,
                        principalSchema: "ingest",
                        principalTable: "acoustic_details",
                        principalColumn: "observation_id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_field_events_zone_id",
                schema: "ingest",
                table: "field_events",
                column: "zone_id");

            migrationBuilder.CreateIndex(
                name: "ix_observations_field_event_id",
                schema: "ingest",
                table: "observations",
                column: "field_event_id");

            migrationBuilder.CreateIndex(
                name: "ix_observations_interval_start",
                schema: "ingest",
                table: "observations",
                column: "interval_start");

            migrationBuilder.CreateIndex(
                name: "ix_observations_raw_message_id",
                schema: "ingest",
                table: "observations",
                column: "raw_message_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_raw_messages_redelivery_key",
                schema: "ingest",
                table: "raw_messages",
                columns: new[] { "source_system", "simulated", "external_device_id", "asset", "platform_at" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "impulses",
                schema: "ingest");

            migrationBuilder.DropTable(
                name: "acoustic_details",
                schema: "ingest");

            migrationBuilder.DropTable(
                name: "observations",
                schema: "ingest");

            migrationBuilder.DropTable(
                name: "field_events",
                schema: "ingest");

            migrationBuilder.DropTable(
                name: "raw_messages",
                schema: "ingest");
        }
    }
}
