-- The canonical synthetic v2 fixture contains features verified against the external analyzer.
\set mock_v2 `cat /mock_v2.json`
BEGIN;
CREATE TEMP TABLE sample_payload ON COMMIT DROP AS
SELECT :'mock_v2'::jsonb AS payload;

-- Replace the three legacy map fixtures in this demo database.
DELETE FROM zones WHERE id IN (
    'd3e0a001-0000-4000-8000-000000000001',
    'd3e0a001-0000-4000-8000-000000000002',
    'd3e0a001-0000-4000-8000-000000000003'
);

CREATE TEMP TABLE demo_zones ON COMMIT DROP AS
SELECT n, ('d3e0a002-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid AS id,
       name, kind, lon, lat
FROM (VALUES
    (1, 'Прага',          'water',      14.42, 50.08),
    (2, 'Пльзень',        'vegetation', 13.38, 49.74),
    (3, 'Карловы Вары',   'water',      12.87, 50.23),
    (4, 'Ческе-Будеёвице','water',      14.47, 48.97),
    (5, 'Либерец',        'vegetation', 15.05, 50.77),
    (6, 'Градец-Кралове', 'water',      15.83, 50.21),
    (7, 'Йиглава',        'vegetation', 15.59, 49.40),
    (8, 'Брно',           'vegetation', 16.61, 49.19),
    (9, 'Оломоуц',        'water',      17.25, 49.59),
    (10, 'Острава',       'vegetation', 18.27, 49.82)
) AS locations(n, name, kind, lon, lat);

INSERT INTO zones (id, kind, geometry, hypothesis, observed_at, status, version, is_demo)
SELECT id, kind, ST_MakeEnvelope(lon - 0.12, lat - 0.07, lon + 0.12, lat + 0.07, 4326),
       'Симуляция · ' || name, '2026-11-28T08:00:00Z', 'pending', 1, true
FROM demo_zones
ON CONFLICT (id) DO NOTHING;

INSERT INTO ingest.field_events (id, zone_id, title, occurred_at, created_at)
SELECT ('d3e0e002-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
       id, 'Симуляция · ' || name, '2026-11-28T08:00:00Z', '2026-11-28T08:00:00Z'
FROM demo_zones
WHERE n < 10
ON CONFLICT (id) DO NOTHING;

CREATE TEMP TABLE demo_sounds ON COMMIT DROP AS
SELECT ('d3e0b002-0000-4000-8000-' || lpad(serial::text, 12, '0'))::uuid AS raw_id,
       ('d3e0c002-0000-4000-8000-' || lpad(serial::text, 12, '0'))::uuid AS observation_id,
       ('d3e0e002-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid AS event_id,
       'cz-demo-' || n AS device,
       timestamptz '2026-11-28T08:00:00Z' + serial * interval '10 minutes' AS at,
       (ARRAY['Дождь', 'Ветер', 'Птицы'])[sound] AS label
FROM (VALUES (1,1,1), (1,2,2), (1,3,3), (2,4,2), (3,5,1), (4,6,3),
             (5,7,2), (6,8,1), (7,9,3), (8,10,2), (9,11,1)) AS samples(n, serial, sound);

INSERT INTO ingest.raw_messages
    (id, source_system, external_device_id, asset, platform_at, received_at, simulated, payload_format,
     raw_payload, decode_status)
SELECT raw_id, 'cassini-ecology-demo', device, 'sound', at, at, true, 'demo_sketch',
       jsonb_build_object('label', label), 'raw_only'
FROM demo_sounds
ON CONFLICT (id) DO NOTHING;

-- These observation rows are prepared simulation results. No audio was decoded or classified.
INSERT INTO ingest.observations
    (id, raw_message_id, field_event_id, decoder_version, sensor_type, sensor_type_name, payload_hex,
     message_at, start_time_ms, interval_start, interval_end, interval_seconds, warnings, codes, kineis,
     created_at, updated_at)
SELECT observation_id, raw_id, event_id, 'ecology-demo-fixture-v1', 0, 'acoustic', '',
       at, 0, at, at + make_interval(secs => sample.seconds), sample.seconds, '[]', '{}', '{}', at, at
FROM demo_sounds
CROSS JOIN sample_payload
CROSS JOIN LATERAL jsonb_to_record(payload #> '{decoded,interval}') AS sample(seconds integer)
ON CONFLICT (id) DO UPDATE
SET interval_end = EXCLUDED.interval_end, interval_seconds = EXCLUDED.interval_seconds
WHERE observations.decoder_version = 'ecology-demo-fixture-v1'
  AND observations.raw_message_id = EXCLUDED.raw_message_id
  AND observations.interval_seconds IS DISTINCT FROM EXCLUDED.interval_seconds;

-- Copy the reference measurement and its precomputed features into the existing schema.
-- The ecological label is independent of this shared acoustic example.
INSERT INTO ingest.acoustic_details
    (observation_id, clipping, start_level, end_level, peak_level, peak_offset_ms,
     width_left_ms, width_right_ms, low_share, mid_share, high_share, impulse_type,
     impulse_type_name, dual_extra_count, periodic_first_peak_offset_ms, periodic_mean_period_ms,
     periodic_impulse_count, periodic_mean_peak_level, periodic_period_jitter,
     periodic_mean_duration_ms, periodic_dominant_freq_hz)
SELECT observation_id, a.*
FROM demo_sounds
CROSS JOIN sample_payload
CROSS JOIN LATERAL jsonb_to_record(payload #> '{decoded,acoustic}') AS a(
    clipping boolean, "startLevel" smallint, "endLevel" smallint, "peakLevel" smallint,
    "peakOffsetMs" integer, "widthLeftMs" integer, "widthRightMs" integer, "lowShare" smallint,
    "midShare" smallint, "highShare" smallint, "impulseType" smallint, "impulseTypeName" text,
    "dualExtraCount" smallint, "periodicFirstPeakOffsetMs" integer, "periodicMeanPeriodMs" integer,
    "periodicImpulseCount" smallint, "periodicMeanPeakLevel" smallint, "periodicPeriodJitter" smallint,
    "periodicMeanDurationMs" integer, "periodicDominantFreqHz" double precision)
ON CONFLICT (observation_id) DO NOTHING;

INSERT INTO ingest.impulses
    (observation_id, seq, peak_offset_ms, peak_at, peak_level, duration_ms, duration_max_ms,
     attack_ms, decay_ms, dominant_freq_hz, low_share, mid_share, high_share)
SELECT observation_id, i.seq, i."peakOffsetMs", at + i."peakOffsetMs" * interval '1 millisecond',
       i."peakLevel", i."durationMs", i."durationMaxMs", i."attackMs", i."decayMs",
       i."dominantFreqHz", i."lowShare", i."midShare", i."highShare"
FROM demo_sounds
CROSS JOIN sample_payload
CROSS JOIN LATERAL jsonb_to_recordset(payload #> '{decoded,impulses}') AS i(
    seq smallint, "peakOffsetMs" integer, "peakLevel" smallint, "durationMs" integer,
    "durationMaxMs" integer, "attackMs" integer, "decayMs" integer, "dominantFreqHz" double precision,
    "lowShare" smallint, "midShare" smallint, "highShare" smallint)
ON CONFLICT (observation_id, seq) DO NOTHING;

INSERT INTO ingest.observation_analysis
    (observation_id, analyzer_version, status, features, decoder_version, updated_at)
SELECT s.observation_id, a."analyzerVersion", a.status, a.features, o.decoder_version, s.at
FROM demo_sounds s
JOIN ingest.observations o ON o.id = s.observation_id
CROSS JOIN sample_payload
CROSS JOIN LATERAL jsonb_to_record(payload -> 'acousticAnalysis') AS a(
    "analyzerVersion" integer, status text, features jsonb)
ON CONFLICT (observation_id) DO NOTHING;
COMMIT;
