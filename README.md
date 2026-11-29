# CASSINI MVP

A civilian demonstration MVP: a map of Ukraine with synthetic zones of snow, water and vegetation change, manual review of those zones, and a test humidity sensor. All data is synthetic.

Specification: [docs/cassini-architecture-v2.md](docs/cassini-architecture-v2.md).

## PostGIS image

The project uses `imresamu/postgis:16-3.4`, a multi-arch (amd64 + arm64) build of PostGIS 3.4 on PostgreSQL 16 published by a docker-postgis maintainer. The official `postgis/postgis:16-3.4` is amd64-only and runs under emulation on Apple Silicon. The same image is used by `docker-compose.yml` and by the integration tests (Testcontainers).

## Quick start (Docker Compose)

Both projects are checked out side by side:

```
~/cassini-project   this repository: API, web, collector/, docker-compose.yml
~/cassini-client    git clone https://github.com/Cobak171717/cassini-client   (unchanged upstream code)
```

```bash
cp .env.example .env                          # set your own POSTGRES_PASSWORD
docker compose up                             # map on http://localhost:3000; the collector sends 20 mock packets
docker compose --profile demo up generator    # one synthetic day of humidity readings
docker compose up collector                   # repeat the mock import: same keys, no duplicates
```

Services and start order: `db` (PostGIS, healthcheck) -> `migrate` (applies EF Core migrations once and exits) -> `api` (ready when `/health/ready` passes) -> `web` and `collector`. Only `web` is published, on `localhost:3000` (127.0.0.1 and ::1); `api` and `db` are reachable only inside the Compose network. Data lives in the `pgdata` volume and survives `docker compose down && docker compose up` (do not pass `-v`).

### Collector service

- **Build.** `collector` is built with the cassini-client checkout as its build context (`CASSINI_CLIENT_DIR`, default `../cassini-client`). The `collector/` package of this repository is added through `additional_contexts`, and the upstream files are copied unchanged. The external acoustic analyzer (`SENSOR_ANALYSIS_DIR`, default `../sensor-analysis`) is a second additional context: only its features module is copied, and the build fails if it is missing or its hash differs from the pinned one.
- **Mock mode (default).** It runs `mock --count 20 --seed 1 --start 2026-11-28T00:00:00Z --max-wait 600`. The 20 synthetic packets have deterministic keys. Delivery is retried while the API is unavailable, and the service exits when the queue is empty. No AllThingsTalk token is needed.
- **Live mode.** Set `COLLECTOR_ARGS=run`, `COLLECTOR_RESTART=unless-stopped`, `ATT_DEVICE_ID` and `ATT_TOKEN` in `.env`. Only the `collector` service receives `ATT_TOKEN`.
- **Queue.** The durable queue lives in the `collector-data` volume, so messages that were not delivered survive a restart.
- **Write route.** `POST /ingest/messages` is reachable only inside the Compose network: `api` is not published, and the web proxy answers 404 for `/api/ingest/*`.

The API reads its connection string from the environment only: `ConnectionStrings__Cassini` (Compose builds it from `POSTGRES_*` in `.env`).

### Demo generator

`generator/` is a dependency-free Node.js script (profile `demo`). It waits for the API, creates the session `DEMO_SESSION_ID` (default `d3e0c001-0000-4000-8000-000000000001`) for `DEMO_DAY` (default `2026-03-01`), sends 288 readings, one every 5 minutes, with sequences 1..288 in batches of 96, and closes the session at the end of the day. The values are deterministic, so a re-run sends exactly the same readings and the API counts them as duplicates (`0 accepted, 288 duplicates`). `REPLAY_DELAY_MS` slows the replay down between batches; observation times stay as generated.

```bash
cd generator && npm test     # node:test, no dependencies
```

### Verifying the stack

`scripts/verify-compose.sh` checks the Compose acceptance criteria end to end. It never removes the volume. The checks are:
- start order and published ports;
- three demo zones;
- the generator run twice (288 readings, no duplicates);
- a decision surviving `docker compose down && docker compose up`;
- the collector: 20 synthetic observations, a repeated import with no duplicates, `/api/ingest` closed, `ATT_TOKEN` only in `collector`, an event link surviving `down && up`;
- the external acoustic analysis: the collector image has the pinned analyzer, `mock_v2` is replayed through the Compose collector, `GET /observations/{id}` returns exactly the fixture's analysis, the observation is linked to an event, and after `down && up` the event still holds it with the same analysis; a repeated replay changes nothing;
- the full Playwright suite against `http://localhost:3000`, with `E2E_COLLECTOR="docker compose run --rm -T --no-deps collector"` so the analysis scenario imports through the Compose collector.

Real output of the last run (2026-11-29, macOS arm64, Docker Desktop):

```
PASS stack is up; migrate exited 0; api and web are healthy
PASS only web is published, on localhost:3000 (127.0.0.1 and ::1)
PASS map page renders and the API returns 3 demo zones in Ukraine
Session closed at 2026-03-02T00:00:00Z. Total: 288 readings, 0 accepted, 288 duplicates.
PASS 288 readings, 5-minute steps, sequences 1..288; the re-run added nothing
PASS decision 'confirmed' (version 10) survived down && up
PASS docker compose up delivered 20 synthetic observations through the collector
PASS repeated import: queue empty, nothing rejected, still 20 observations
PASS /ingest is not reachable from outside (proxy 404, api unpublished); ATT_TOKEN only reaches collector
PASS event link survived down && up; collector re-run after restart added nothing
PASS mock_v2 via collector: analysis v1 ok on observation and event card, kept after down && up and a repeat
  11 passed (9.7s)
PASS full e2e passed against docker compose
```

The generator line shows duplicates because the volume already held that day from earlier runs. The collector restart scenario was also checked by hand in Compose:
1. With `api` stopped, `docker compose run --rm --no-deps collector mock --count 3 ...` printed `{"pending": 3, "review": 0}`.
2. After `api` became healthy, a new `collector flush` process using the same queue volume printed `{"pending": 0, "review": 0}`.
3. A repeated import also printed `{"pending": 0, "review": 0}`.
4. The API then held exactly 3 observations from 3 distinct raw messages for that device.

## Stage 5: a zone is an incident

- A change zone found on satellite imagery is an **incident**: acoustic sensors are dispatched to it (scenario only, not modelled), and their observations are assigned to the incident. A zone has at most one incident (`ingest.field_events.zone_id` is unique; a second one is 409).
- The incident number is `Incident <8 hex>`: the first 8 hex digits of SHA-256 of the zone id, so it is stable across reruns.
- Web: the **Incidents** tab (`/incidents`, old `/events` links redirect) lists incidents with number, time, zone kind and observation count, and the unassigned observations with **Assign to incident**. The zone card shows its incident and the acoustic observations; the incident page (`/incidents/<id>`) shows a mini-map of the zone polygon and the **Acoustic** section.
- The map's first view without `?zone=` fits all existing zones (they may lie outside the default view of Ukraine).
- All product text is English (`web/src/test/englishOnly.test.ts` scans the web sources for Cyrillic).

## Sentinel-2 demo: ten incidents in Crimea (stage 6)

Ten exercise scenarios on natural areas of Crimea (plateaus, lakes, the Sivash lagoon, steppe, reserves). Each one is a real Copernicus Sentinel-2 L2A frame of about 3 x 3 km and a copy of it with a **simulated** compact change; the change detection finds the patch, which becomes a zone and its incident `Incident <8 hex>`. Acoustic sensors are "dispatched" to the zone (scenario only): 1-3 synthetic sound packets per incident, 20 in total, go through the collector and are linked to the incident.

The earlier single Krkonose (Czech Republic) scenario of stage 4 was removed: the demo covers Ukrainian territory only.

### Run

```bash
docker compose up -d --wait                                   # the usual stack (map on http://localhost:3000)
docker compose --profile sentinel up sentinel-demo            # 10 zones + 10 incidents + 20 sound packets + links; safe to repeat
SENTINEL_ARGS="run --reset" docker compose --profile sentinel up sentinel-demo   # delete the demo records first, then run
```

Open the map: <http://localhost:3000/> (the first view fits all zones, so it opens on Crimea) or the list of incidents: <http://localhost:3000/incidents>. Ids are deterministic (UUIDv5 of scenario, case, source, scene ids, bbox, CRS and algorithm version), so the links stay the same for the committed input.

`--reset` (or the `reset` command) deletes only the demo zones and incidents, found by `provenance.scenario` (`crimea-demo`, and the old `krkonose-snow-demo` if a database still has it); the demo observations stay in ingest, unlinked, and a new run links them again.

`fetch` (network) re-downloads the frames and rebuilds the synthetic copies and previews: `cd sentinel-demo && .venv/bin/python -m sentinel_demo fetch [--case crimea-01 ...]`, or `SENTINEL_ARGS="fetch" docker compose --profile sentinel run --rm sentinel-demo`. `run` works offline from the committed files.

### Frames

Source: Earth Search STAC (`https://earth-search.aws.element84.com/v1`, collection `sentinel-2-c1-l2a`), Cloud-Optimized GeoTIFFs on AWS Open Data, no credentials; only the window is read (HTTP range requests). Per case the clearest frame of the season over the point is used, provided the window has at most 1 % cloud, shadow or no-data pixels (SCL). Seasons: snow cases use snow-free autumn frames (snow is the simulated change), water and vegetation cases spring frames.

| Case | Kind | Place | Point (lat, lon) | Scene | Acquired (UTC) | Scene cloud | CRS | Changed pixels |
|---|---|---|---|---|---|---|---|---|
| crimea-01 | snow | Ai-Petri plateau | 44.470, 34.020 | `S2C_T36TWQ_20250922T083737_L2A` | 2025-09-22 08:48 | 0.00 % | EPSG:32636 | 1976 |
| crimea-02 | snow | Chatyr-Dag | 44.750, 34.300 | `S2A_T36TXQ_20250924T084643_L2A` | 2025-09-24 08:48 | 0.00 % | EPSG:32636 | 1781 |
| crimea-03 | snow | Karabi plateau | 44.870, 34.600 | `S2A_T36TXQ_20250924T084643_L2A` | 2025-09-24 08:48 | 0.00 % | EPSG:32636 | 1319 |
| crimea-04 | water | Lake Sasyk-Sivash | 45.180, 33.530 | `S2B_T36TWR_20250609T084325_L2A` | 2025-06-09 08:47 | 0.01 % | EPSG:32636 | 1326 |
| crimea-05 | water | Sivash lagoon | 45.735, 34.750 | `S2C_T36TXR_20250415T084550_L2A` | 2025-04-15 08:47 | 0.03 % | EPSG:32636 | 1797 |
| crimea-06 | water | Lake Aktash | 45.380, 35.830 | `S2B_T36TYR_20250430T084046_L2A` | 2025-04-30 08:47 | 0.01 % | EPSG:32636 | 1838 |
| crimea-07 | water | Lake Koyash (Opuk) | 45.040, 36.190 | `S2B_T36TYR_20250606T083407_L2A` | 2025-06-06 08:37 | 0.72 % | EPSG:32636 | 2020 |
| crimea-08 | vegetation | Tarkhankut steppe | 45.340, 32.580 | `S2A_T36TVR_20250420T085541_L2A` | 2025-04-20 08:57 | 0.01 % | EPSG:32636 | 1544 |
| crimea-09 | vegetation | Kazantip reserve | 45.470, 35.850 | `S2B_T36TYR_20250430T084046_L2A` | 2025-04-30 08:47 | 0.01 % | EPSG:32636 | 1380 |
| crimea-10 | vegetation | Bakhchysarai valley slopes | 44.720, 33.920 | `S2B_T36TWQ_20250430T084046_L2A` | 2025-04-30 08:47 | 0.17 % | EPSG:32636 | 1618 |

- Grid: the scene's UTM zone (all ten tiles are in zone 36, EPSG:32636; crimea-07 at 36.19 E lies on tile 36TYR, so it is in 32636 too), 20 m, 150 x 150 pixels; bands B02, B03, B04, B08, B11 and SCL. Reflectance = DN x scale + offset from `raster:bands` of the item.
- Points were moved from the specification where needed: crimea-05 (Sivash) to 45.735, 34.750, because the original point 45.50, 34.55 is farmland (no water within 15 km); crimea-01, crimea-04, crimea-08, crimea-09, crimea-10 by a few km to stay on the plateau, lake, steppe or forest and away from villages, the Ai-Petri station and Bakhchysarai.
- Files: `demo/sentinel2/crimea-NN/{before,after}/*.tif` and `manifest.json` (about 2 MB in total); previews `web/public/demo/sentinel2/crimea-NN/{before,after}.png` (true colour B04/B03/B02 at 10 m, 512 px).

Contains modified Copernicus Sentinel data 2025.

### Simulated change

- The "after" frame is a copy of the real frame with a patch (`sentinel_demo/synthetic.py`): an irregular, star-shaped blob of 0.4-0.9 km2 whose shape (five harmonics), size and texture come from the case seed. It is placed where the window has most of the matching surface: snow on land, a dried lake bed only on water pixels, vegetation loss only on vegetated pixels.
- The manifest, the zone provenance, the map and the cards say **Simulated change on Copernicus Sentinel-2 imagery**; provenance holds `synthetic: true`, the source scene id, the dates, bbox, CRS, method and the preview paths.
- Detection (`sentinel_demo/change.py`): snow = SCL 11 or NDSI > 0.4; water = SCL 6 or NDWI > 0.2; vegetation = NDVI > 0.4 and not water. SCL 0, 1, 3, 8, 9, 10 are excluded. The largest 4-connected change component of at least 20 000 m2 is vectorised, simplified, reprojected to EPSG:4326 and sent to `POST /zones` as a GeoJSON polygon.

### Sound

Per incident 1-3 synthetic v2 packets (`sentinel_demo/sound.py`), devices `sensor-<case-id>-<n>`, encoded with the unchanged cassini-client encoder: impulse types none, single, dual and periodic, levels, band shares and frequencies within the protocol ranges, fixed by the case seed. They are sent 2-13 hours after the frame time (one day), placed inside the zone, and go through the collector (`replay`: decoding, external analysis, queue, `POST /ingest/messages`, `simulated: true`, `sourceSystem: cassini-mock`). There is no audio and no classification.

**Not done on purpose:** the specification's label "Simulated result: Rain, 82%". There is no classifier in the system, and a number that looks like a classifier output would mislead even when marked as simulated.

### Idempotency

Zones and incidents are created with client ids (new -> 201, same content -> 200, other content -> 409), each observation has a deterministic ingest key (device + platform time), and linking is idempotent. Two runs, and a rerun after a run stopped after the zone, the incident or the sound, end with exactly 10 zones, 10 incidents and 20 linked observations (`sentinel-demo/tests/test_demo_integration.py`, `scripts/verify-compose.sh` step 5b).

### Stage 5-6 test results (2026-11-29)

| Suite | Command | Result |
|---|---|---|
| .NET unit | `dotnet test api/tests/Cassini.Api.UnitTests` | 237 passed |
| .NET integration (Testcontainers PostGIS) | `dotnet test api/tests/Cassini.Api.IntegrationTests` | 235 passed (incl. one incident per zone, 409, concurrent creates) |
| Web unit (Vitest) | `cd web && npx vitest run` | 137 passed (incl. the Cyrillic scan of web sources) |
| Playwright, local backend (runs `next build`) | `cd web && npx playwright test` | 13 passed (incl. `crimea.spec.ts`) |
| sentinel-demo (Python 3.12) with a real API + collector | `SENTINEL_API_URL_E2E=... SENTINEL_DATABASE_URL_E2E=... SENTINEL_COLLECTOR=... pytest -q tests` | 60 passed: two runs, runs stopped after zone / incident / sound, and reset each end with 10 zones, 10 incidents, 20 observations |
| Playwright `crimea.spec.ts` against Compose | `E2E_BASE_URL=http://localhost:3000 E2E_SENTINEL="docker compose --profile sentinel run --rm -T sentinel-demo" npx playwright test e2e/crimea.spec.ts` | 2 passed |
| Compose, by hand | two runs, `docker compose down && docker compose up`, a third run | identical results; 10 zones, 10 incidents, 20 observations; links survive; previews served with 200 |
| Compose script | `scripts/verify-compose.sh` | all PASS, incl. 5b (interrupted run + two runs -> 10 zones, 10 incidents, 20 observations, previews served), 5c (survives `down && up`), 13/13 e2e against Compose. Before the run the seed demo zones and the demo humidity device were restored in the local database (they had been deleted there); the script now gives every incident its own civil test zone, since a zone has one incident |
| Cyrillic | `grep -rnP '[\x{0400}-\x{04FF}]' api/src web/src web/app web/e2e sentinel-demo/sentinel_demo sentinel-demo/tests demo collector/cassini_collector docker-compose.yml README.md` | no matches |

**Checked in a browser.** Only headless Chromium (Playwright) against the Compose stack with real OpenStreetMap tiles, using screenshots: `/` opens on Crimea with ten zones (each with a marker, since the ~1 km polygons are a few pixels at that zoom); a zone card shows the simulation label, the scene ids, the before/after previews (both loaded, 512 px), the incident `Incident <8 hex>` and its acoustic observations; the incident page shows the mini-map with the polygon, the previews, the note and the Acoustic section with features, analysis and impulses; `/incidents` lists the incidents. No product text contains Cyrillic; the only Cyrillic on screen is place names drawn in the OpenStreetMap tiles. Nothing was checked by hand in a desktop browser.

### Stage 3 test results (2026-11-29)

| Suite | Command | Result |
|---|---|---|
| .NET unit | `dotnet test api/tests/Cassini.Api.UnitTests` | 216 passed |
| .NET integration (Testcontainers PostGIS) | `dotnet test api/tests/Cassini.Api.IntegrationTests` | 198 passed |
| Web unit (Vitest) | `cd web && npm test` | 17 files, 104 tests passed |
| Web build | `cd web && npm run build` | ok |
| Playwright, local backend | `cd web && npx playwright test` | 11 passed (1 analysis, 3 events, 7 stage 1) |
| Playwright, against Compose | `scripts/verify-compose.sh` step 6 | 11 passed |
| Collector (Python 3.12, throw-away PostgreSQL 16, real Cassini.Api) | `CASSINI_API_URL_E2E=... .venv/bin/python -m pytest -q tests` | 106 passed |
| Collector without the analyzer checkout | `SENSOR_ANALYSIS_DIR=/nonexistent ... pytest -q tests` | analyzer tests skipped with a message, the rest passed |
| Collector image from scratch | `docker compose build --no-cache collector` | ok; a changed or missing analyzer fails the build |
| Compose | `scripts/verify-compose.sh` | all PASS (above) |

### Stage 2 test results (2026-11-28)

| Suite | Command | Result |
|---|---|---|
| .NET unit | `dotnet test api/tests/Cassini.Api.UnitTests` | 186 passed |
| .NET integration (Testcontainers PostGIS) | `dotnet test api/tests/Cassini.Api.IntegrationTests` | 166 passed |
| Web unit (Vitest) | `cd web && npm test` | 17 files, 100 tests passed |
| Web build | `cd web && npm run build` | ok |
| Playwright, local backend | `cd web && npx playwright test` | 10 passed (3 events, 7 stage 1) |
| Playwright, against Compose | `E2E_BASE_URL=http://localhost:3000 npx playwright test` | 10 passed |
| Collector (Python 3.12, throw-away PostgreSQL 16) | `cd collector && .venv/bin/python -m pytest -q tests` | 39 passed, 2 skipped (real-API variants) |
| Collector against a real Cassini.Api | `CASSINI_API_URL_E2E=... pytest tests/test_history.py tests/test_restart.py` | 8 passed |
| Compose | `scripts/verify-compose.sh` | all PASS (above) |

## API (.NET)

```bash
cd api
dotnet build
dotnet test            # integration tests start PostGIS via Testcontainers (Docker required)
```

EF Core migrations live in `api/src/Cassini.Api/Data/Migrations` and are applied as a separate step before the API starts:

```bash
ConnectionStrings__Cassini="Host=...;Database=cassini;Username=...;Password=..." \
  dotnet run --project api/src/Cassini.Api -- migrate
```

To add a migration: `cd api && dotnet tool restore && dotnet ef migrations add <Name> -p src/Cassini.Api -o Data/Migrations`.

`GET /health/ready` returns 200 when the database is reachable and every migration is applied, otherwise 503. `Cassini.Api healthcheck` calls it locally and exits 0 or 1; the Docker healthcheck uses it because the runtime image has no curl.

### Zones

| Method | Route | Description |
|---|---|---|
| GET | `/zones?bbox=west,south,east,north[&status=pending\|confirmed\|rejected\|inconclusive][&sort=newest\|oldest]` | `FeatureCollection` of zones intersecting the window, including partial overlap. Sorted by `observedAt`, `newest` by default. At most 500 features; `truncated: true` when there are more. |
| POST | `/zones` | Body `{ "bbox": [w, s, e, n], "kind": "snow\|water\|vegetation", "observedAt": "2026-03-01T10:00:00Z", "hypothesis": "..." }`. The server builds a rectangular Polygon and returns 201 with a `Feature`, `status: pending`, `version: 1`. |
| GET | `/zones/{id}` | `Feature` with the hypothesis, current `status` and `version`, and the review history in `properties.reviews` (oldest version first). |

Geometry responses use `application/geo+json`, positions are `[longitude, latitude]`, SRID 4326. Errors use `application/problem+json`: 400 for an invalid bbox, geometry, kind, status, sort or a timestamp without a time zone; 404 for an unknown zone.

The `SeedDemoZones` migration adds three synthetic demonstration zones in Ukraine (snow in the Carpathians, water on the Kyiv Reservoir, vegetation near Poltava), marked with `isDemo: true` and a `[DEMO]` prefix in the hypothesis.

### Reviews

| Method | Route | Description |
|---|---|---|
| POST | `/zones/{id}/reviews` | Body `{ "decision": "confirmed\|rejected\|inconclusive", "note": "optional", "expectedVersion": 1 }`. Returns 201 with the updated zone card. |

Rules:

- The decision becomes the zone status and the version grows by one. A zone may be reviewed again from any status.
- The review and the zone update are written in one transaction. `observedAt` never changes; `reviewedAt` is assigned by the server.
- `expectedVersion` must equal the current zone version. Otherwise the API returns **409** with `currentVersion`, and neither the zone nor its history changes. The client should reload the card. Two cards opened at the same version cannot silently overwrite each other.
- An unknown decision, a missing or non-positive `expectedVersion`, a note longer than 2000 characters or malformed JSON returns 400; an unknown zone returns 404.

### Telemetry

| Method | Route | Description |
|---|---|---|
| GET | `/devices` | Test devices: `id`, `label`, `sensorType`, `unit`. Migrations seed one virtual humidity sensor (`d3e0b001-0000-4000-8000-000000000001`). |
| POST | `/sessions` | Body `{ "id": "<uuid>", "deviceId": "<uuid>", "startedAt": "2026-03-01T00:00:00Z" }`. 201 on create; repeating the same session returns 200; the same id with a different device or start returns 409; an unknown device returns 400. |
| GET | `/sessions[?deviceId=<uuid>]` | Sessions newest first with `startedAt`, `endedAt` and `readingCount`. |
| PATCH | `/sessions/{id}` | Body `{ "endedAt": "..." }`. Closes the session; repeating the same `endedAt` returns 200, a different one on a closed session returns 409. `endedAt` must not be before `startedAt` or before readings already stored (400). |
| POST | `/sessions/{id}/readings` | Body `{ "readings": [{ "sequence": 1, "observedAt": "...", "value": 41.5, "data": { } }] }`, 1 to 500 readings. Returns 200 `{ "accepted": n, "duplicates": m }`. |
| GET | `/sessions/{id}/readings[?from=&to=&limit=&cursor=]` | Readings in `[from, to)`, sorted by `observedAt`, then `sequence`, with `nextCursor` for the next page (`limit` 1 to 5000, default 1000). |

Rules:

- A session covers `[startedAt, endedAt)`, or `[startedAt, ∞)` while open. A reading outside that interval returns 400; a late reading into a closed session is accepted when it falls inside the interval.
- A batch is one transaction. Repeating a reading with the same `sequence` and identical content is safe and counted as a duplicate; the same `sequence` with a different `observedAt`, `value` or `data` returns 409 and nothing from the batch is stored. `data` is compared as JSON, so key order does not matter.
- `receivedAt` is assigned by the server; `observedAt` comes from the source. Times are stored with microsecond precision.

### Ingest contract (cassini-client → API)

[`contracts/ingest-message.v1.schema.json`](contracts/ingest-message.v1.schema.json) is the canonical JSON Schema (draft 2020-12) of one message that [cassini-client](https://github.com/Cobak171717/cassini-client) sends to `POST /ingest/messages`. Example messages live in [`contracts/fixtures/`](contracts/fixtures):

| Fixture | What it shows |
|---|---|
| `mock_v2.json` | Synthetic (`simulated: true`) protocol v2 acoustic payload with a dual impulse block, Kinéis metadata, `null` for values the decoder cannot determine and the optional `acousticAnalysis` result. |
| `demo_sketch.json` | Packet in `demo_sketch` format: raw payload only, no `decoded` part. |
| `decode_error.json` | Correctly delivered v2 message the decoder rejected: original `rawPayload` plus `decodeError`. |

- The redelivery key is `(sourceSystem, simulated, deviceExternalId, asset, platformAt)`. Reception time and random IDs are not part of it.
- `rawPayload` is the asset value exactly as the platform delivered it (the content of `value` on MQTT or `data` on HTTP history), so both transports produce the same message.
- With `payloadFormat: v2` exactly one of `decoded` / `decodeError` is present. `demo_sketch` has neither.
- The measurement interval (`decoded.interval`) is separate from the platform time (`platformAt`). Levels and spectral shares are raw codes. Field suffixes `Ms` and `Hz` give units where the decoder defines them.

#### Optional `acousticAnalysis`

An acoustic v2 message (`decoded.sensorType` 0) may carry the result of the external analyzer, computed by the collector from `decoded`. Messages without it are still accepted; `demo_sketch`, decode errors and other sensor types never carry it.

```json
"acousticAnalysis": { "analyzerVersion": 1, "status": "ok", "features": { "peakContrast": 170, ... } }
"acousticAnalysis": { "analyzerVersion": 1, "status": "failed", "errorCode": "invalid_input", "features": null }
```

- `analyzerVersion` is an integer >= 1; a higher number is newer. `status` is `ok` (with `features`) or `failed` (short `errorCode` matching `^[a-z][a-z0-9_]{0,63}$`, `features: null`). A failed analysis never changes the decode status. `stale` is a stored status set by the API only and is rejected on ingest.
- `features` holds exactly these values; `null` means unknown and is never replaced with 0. Levels are uncalibrated codes 0..255 without a unit; only times (`Ms`) and frequencies (`Hz`) carry units.

| Feature | Meaning |
|---|---|
| `peakContrast` | `peakLevel - max(startLevel, endLevel)`, level codes |
| `peakPositionRatio` | `peakOffsetMs` / interval length, 0..1 |
| `widthAsymmetryMs` | `abs(widthLeftMs - widthRightMs)`; `null` if either width is undefined |
| `impulseCount` | number of listed impulses; `null` for a periodic block, whose impulses are not listed in `decoded.impulses` |
| `maxImpulseLevel`, `meanImpulseLevel` | impulse peak level codes; `null` without impulses |
| `impulseTimeSpanMs` | first to last impulse peak; `null` with fewer than two impulses |
| `meanDominantFreqHz` | mean of the determined impulse frequencies; `null` if none is determined |

`collector/tests/test_analysis_contract.py` pins which `decoded` fields the analyzer reads and their nullability, and, when the external checkout is present (`SENSOR_ANALYSIS_DIR`, default `../sensor-analysis`), checks the fixture features against the analyzer itself. Otherwise that one test is skipped with a message.

The collector (`collector/`, see below) builds these messages and its tests check them against the canonical schema and fixtures here. The .NET DTO is `Cassini.Api.Ingest.IngestMessage`; `IngestContractTests` round-trips every fixture through it and rejects unknown fields.

### Ingest API

`POST /ingest/messages` is an internal route for cassini-client. Its body is one ingest message v1 (see above). The browser proxy must not forward it; closing that is part of the web-events and compose-integration modules.

| Case | Response |
|---|---|
| New key | `201 { rawMessageId, observationId, decodeStatus, outcome: "created" }`. `observationId` is `null` when there is no decoded part. |
| Same key, same `rawPayload`, same `payloadFormat` and decoder version | `200` with the same IDs, `outcome: "duplicate"`. Nothing is written. |
| As above, with an `acousticAnalysis` of a newer `analyzerVersion` (or the first one for this observation) | `200` with the same IDs, `outcome: "analysis_updated"`. Only the analysis result is replaced; the observation ID and its event link stay. A message without `acousticAnalysis` or with an older version changes nothing (`duplicate`). |
| Same key, same `rawPayload`, another decoder version or `payloadFormat` (reprocessing) | `200`, `outcome: "reprocessed"`. The raw message and observation IDs and the event link stay; features and impulses are replaced. The analysis is replaced by the incoming one; without one the stored result is marked `stale`. An unlinked observation is removed (with its analysis) if the new result has no decoded part. |
| Same key, different `rawPayload` | `409`. Nothing changes. |
| Reprocessing that would remove an observation linked to an event | `409`. |
| Body does not match the contract (bad JSON, unknown or missing field, wrong type, naive time, v2 without a result, ...) | `400`. Nothing is stored. |

- `decode_status` is `decoded` when `decoded` is present and `failed` when `decodeError` is present; the original is kept and the reason goes to `decode_error`. It is `raw_only` for `demo_sketch`.
- The raw message and all derived rows are written in one transaction. A parallel redelivery waits on the unique key (`INSERT … ON CONFLICT DO NOTHING`, then `SELECT … FOR UPDATE`). The result is one raw message and at most one observation.
- `received_at` is set by the server and is not part of the key. Times are compared with microsecond precision, so `Z` and `+02:00` spellings of the same instant are the same key.
- The decoder is assumed deterministic per `decoderVersion`: a repeat with the same version is a duplicate even if its `decoded` part differs. The analyzer is assumed deterministic per `analyzerVersion` in the same way.
- A `stale` result is replaced by an analysis of the current decoding with the same or a newer `analyzerVersion`.
- The analysis row is read after the raw row lock in a separate statement, so parallel deliveries of a newer analysis give one `analysis_updated` and duplicates for the rest.

### Events and observations

| Method | Route | Description |
|---|---|---|
| GET | `/observations[?simulated=&eventId=&unlinked=true&limit=&cursor=]` | Observations, newest measurement interval first: `{ items, nextCursor }`. `limit` is 1 to 200, default 50. `eventId` and `unlinked=true` exclude each other. Each item has `href`, `eventId` (`null` = no event), `simulated`, `sourceSystem`, `payloadFormat`, `decodeStatus`, `interval`, `platformAt`, `impulseTypeName` and `impulseCount`. |
| GET | `/observations/{id}` | Interval, message time, Kinéis metadata, acoustic features (`null` where not available), impulses, warnings, raw codes, `rawMessage` (origin, `simulated`, format, decode status and error, `rawPayload`) and `analysis`: `{ analyzerVersion, status: ok\|failed\|stale, errorCode, features, decoderVersion, updatedAt }`, or `null` when the observation has no analysis. |
| POST | `/events` | Body `{ "title": "...", "occurredAt": "...", "zoneId": "<uuid, optional>", "note": "..." }`. Returns 201 with the event card and `Location`. An unknown zone returns 400. |
| PUT | `/events/{id}/observations/{observationId}` | Links an observation to an event: `200 { eventId, observationId, changed }`. Repeating the same link returns `changed: false`. A link to another event returns 409, and the first link stays. Unknown IDs return 404. |
| GET | `/events/{id}` | Event card: event, zone summary (`null` without a zone) and linked observations in time order, each with `href` to its details. |

An observation belongs to at most one event. Concurrent links are serialized by a row lock; one wins and the others get 409.

### Ingest storage (schema `ingest`)

The cassini-client Python database already uses the names `raw_messages`, `observations`, `acoustic`, `impulses` and `v_acoustic`. EF therefore puts the stage-2 tables in a separate PostgreSQL schema, `ingest`, and never creates, migrates or drops the Python tables. A migration test runs against a database that already contains those Python tables and checks they stay unchanged.

| Table | Key and constraints |
|---|---|
| `ingest.field_events` | `id` uuid. `zone_id` is nullable, FK → `zones`, indexed. Also `title`, `occurred_at`, `note`. |
| `ingest.raw_messages` | `id` uuid. Redelivery key `UNIQUE (source_system, simulated, external_device_id, asset, platform_at)`. `raw_payload` is jsonb. `payload_format` is `v2` or `demo_sketch`. `decode_status` is `decoded`, `failed` or `raw_only`; it comes with `decode_error` and `decoder_version`. `received_at` is set by the server. |
| `ingest.observations` | `id` uuid. `raw_message_id` is `UNIQUE`, FK → `raw_messages`. `field_event_id` is nullable, FK → `field_events`, indexed. The measurement interval (`interval_start <= interval_end`) is stored apart from the message time (`message_at`) and the platform time (`raw_messages.platform_at`). Decoder warnings, raw codes and Kinéis metadata are jsonb. |
| `ingest.acoustic_details` | PK and FK `observation_id` → `observations` (cascade). Values the decoder cannot determine are stored as `NULL`. |
| `ingest.impulses` | PK `(observation_id, seq)`, FK → `acoustic_details` (cascade). |
| `ingest.observation_analysis` | PK and FK `observation_id` → `observations` (cascade): one current result per observation. `analyzer_version >= 1`, `status` `ok` (with `features` jsonb, no `error_code`), `failed` (with `error_code`, no `features`) or `stale` (keeps the previous values). `decoder_version` names the decoding the result was computed from. Written in the same transaction as the observation. |

Every foreign key is covered by an index; a test checks this. `raw_messages.external_device_id` keeps the source platform's device ID as text. It is not mapped to `devices`: that table registers humidity test sensors with a unit, which is a different kind of device.

## Collector (Python, `collector/`)

The collector connects [cassini-client](https://github.com/Cobak171717/cassini-client) to the API. It imports the **unchanged** upstream `decoder.py` and `att_client.py` from a neighbouring checkout and never edits them. Then it sends every message through a durable local queue to `POST /ingest/messages`.

```
~/cassini-project   this repository (collector/ lives here)
~/cassini-client    git clone https://github.com/Cobak171717/cassini-client  (read-only for the collector)
```

`CASSINI_CLIENT_DIR` overrides the checkout path; the default is `../cassini-client`. The external acoustic analyzer is another local checkout, `SENSOR_ANALYSIS_DIR` (default `../sensor-analysis`). Without it the analyzer tests are skipped with a message and all other tests run.

```sh
cd collector
uv venv -p 3.12 .venv && uv pip install -p .venv -r requirements.txt   # or python3.12 -m venv + pip
CASSINI_API_URL=http://localhost:8080 .venv/bin/python -m cassini_collector mock --count 20   # synthetic, no ATT_TOKEN
.venv/bin/python -m cassini_collector replay --device demo-1 < messages.jsonl   # synthetic {"at", "value"} lines
.venv/bin/python -m cassini_collector flush --max-wait 60   # deliver what is still queued
.venv/bin/python -m cassini_collector review                # messages the API rejected
ATT_DEVICE_ID=... ATT_TOKEN=... .venv/bin/python -m cassini_collector run   # live: HTTP backfill + MQTT
.venv/bin/python -m pytest -q tests
```

- **Pipeline.** The upstream `split_message` and `decoder.py` run first; `cassini_collector.contract` then turns the result into ingest message v1. Live mode drives the upstream `AttApi` and `run_mqtt` with the collector's `handle`, so MQTT and HTTP history give the same message and key.
- **Queue.** The queue is a SQLite file (`COLLECTOR_QUEUE`, default `data/outbox.sqlite3`, WAL, `synchronous=FULL`). A message is deleted only after a 2xx. Network errors, 5xx, 408 and 429 are retried with exponential backoff (`COLLECTOR_BASE_DELAY_S` × 2^attempts, capped at `COLLECTOR_MAX_DELAY_S`, with jitter). 400, 409 and other 4xx move to the `review` table and are not retried. Restarting the collector resumes from the same file.
- **Mock mode.** Mock messages are synthetic (`simulated: true`, `sourceSystem: cassini-mock`) and deterministic: the same `--seed`, `--start` and `--step` give the same keys, so repeating the import creates no duplicates. Mock mode needs no `ATT_TOKEN`; live modes still exit without one. Real messages use `sourceSystem: allthingstalk:<ATT_API_HOST>`.
- **Decoder version.** `contract.DECODER_VERSION` names the decoding of the pinned upstream `decoder.py`. A test checks the file's hash, so a change upstream fails the test until the version is bumped. The API reprocesses stored messages when the version changes.
- **Acoustic analysis.** After a successful decoding of an acoustic payload and before the message is queued, `cassini_collector.analysis` calls the external analyzer and adds `acousticAnalysis` (see the contract above). The analyzer is a separate local checkout (`SENSOR_ANALYSIS_DIR`, default `../sensor-analysis`); only its `src/<package>/processing/features.py` is loaded, from its file, and nothing is installed or copied into this repository. Each message is analysed once: a redelivery resends the queued body. An analyzer exception gives `status: failed` with `errorCode` `invalid_input` (input rejected), `analyzer_error` (any other exception) or `unexpected_output`; the raw payload and `decoded` are still sent and the decode status does not change. `demo_sketch`, decode errors and other sensor types get no analysis. Without the checkout the collector logs a warning and sends messages without the field. Queue bodies are serialized with `allow_nan=False`.
- **Analyzer version.** `analysis.ANALYZER_VERSION` is an integer naming the results of the pinned features module; a test and the image build (`python -m cassini_collector.analysis --check`) compare the module's SHA-256 prefix with `ANALYZER_SHA256_PREFIX`. Bump the version when the module changes.
- **Exit codes.** `mock`, `flush` and `backfill` exit with 0 when the queue is empty and 2 when messages are still pending after `--max-wait`.

### History import

`import-history` sends the existing cassini-client PostgreSQL history through the same contract, queue and delivery. It reads `raw_messages` (PG* variables, `--schema`, default `PGSCHEMA` or `public`) over a connection with `default_transaction_read_only=on`. It never calls the upstream `DB()` constructor, which would run `CREATE` and `GRANT`, so the source database is not changed. Each raw row is decoded again by the upstream decoder. Real rows get `sourceSystem: allthingstalk:<ATT_API_HOST>` and mock rows get `cassini-mock`. The source's own key column `platform_ts` becomes `platformAt`.

The report compares source rows and accepted messages per `payload_format` and `simulated`. Here is a real run against a local Cassini.Api with a source schema filled by the upstream `Collector`: 12 mock messages, 1 real v2, 1 real Boolean value and 3 `demo_sketch`.

```
--- run 1
payload_format simulated    source  accepted  created  duplicate  rejected  pending
demo_sketch    false             3         3        3          0         0        0
v2             false             2         2        2          0         0        0
v2             true             12        12       12          0         0        0
total                           17        17       17          0         0        0
--- run 2 (repeated: nothing new)
demo_sketch    false             3         3        0          3         0        0
v2             false             2         2        0          2         0        0
v2             true             12        12        0         12         0        0
total                           17        17        0         17         0        0
```

That run predates the `updated` column. `updated` counts messages the API answered with `analysis_updated` or `reprocessed`: the same message got a newer analysis or decoding, and nothing was duplicated. Here is a real run of `test_history_reimport_after_an_analyzer_update_against_the_real_api` (6 source rows; the analyzer version is bumped before run 2):

```
--- run 2 (analyzer version bumped)
payload_format simulated    source  accepted  created  duplicate  updated  rejected  pending
demo_sketch    false             1         1        0          1        0         0        0
v2             false             3         3        0          1        2         0        0
v2             true              2         2        0          0        2         0        0
total                            6         6        0          2        4         0        0
--- run 3 (repeated)
total                            6         6        0          6        0         0        0
```

The `demo_sketch` row and the Boolean value (a decode error) carry no analysis, so they stay duplicates.

Exit code 0 means every source row was accepted (`created + duplicate + updated = source`). Exit code 2 means some messages were rejected (they are in `review`) or are still pending (a later run sends them). Real raw rows do not store the Kinéis Device ID; pass `--kineis-device-id` to add it.

`tests/test_restart.py` covers this scenario: the API is down, the collector exits with messages queued, a new collector process flushes after the API is back, and a repeated import changes nothing; each message arrives exactly once. By default it runs against an in-process fake API. Set `CASSINI_API_URL_E2E` to run it against a real Cassini.Api with PostgreSQL.

## Web (Next.js)

```bash
cd web
npm ci
npm test              # Vitest: components and request logic
npm run build         # next build (standalone output)
npx playwright install chromium
npm run e2e           # Playwright, see below
```

- **Design.** Dark theme on Tailwind CSS v4 and shadcn/ui (Radix primitives, `src/components/ui/`), lucide-react icons. Geist and Geist Mono (Latin and Cyrillic) come from the `geist` npm package through `next/font/local`, so `npm run build` and the Docker build need no access to Google Fonts. The design was ported from the separate frontend repository `Cobak171717/cassini-project-frontend` (commit `d969d54`); logic, API calls and tests are unchanged.
- The browser calls `/api/*`; the Next.js route `app/api/[...path]` forwards it to `API_URL` (default `http://api:8080`). The URL is read at request time, so one image works in any environment.
- Leaflet map of Ukraine with the zone layer, a zone card (hypothesis, status, version, review history, decision form), status filter and sort, and rectangle drawing (click two opposite corners) to create a zone. Save errors are shown in the card or form; a 409 shows the conflict and reloads the card.
- When the map moves, the previous zone request is aborted with `AbortController`, and a late response is discarded so it never replaces the current layer.
- The **Telemetry** tab (`/telemetry`) shows one session at a time: choose a session and a `[From, To)` window in UTC (by default the whole session). One request loads every reading of the window (following `nextCursor`), and the chart, the table and the min / max / average panel all render that same list with the same bounds. An empty selection shows "No measurements".
- The **Events** tab (`/events`) lists observations, newest first, with a filter: all, only those without an event, synthetic only or real only. The previous list request is aborted when the filter changes. Each row shows the origin badge (`synthetic` or `real`) and the event, or "No event". Selecting a row opens the observation:
  - origin: source, device and asset, format, decode status (with the error if any), decoder version, platform time;
  - the measurement interval;
  - acoustic features (`—` where not available);
  - the external analysis: analyzer version, status (`ok`, `failed` with its error code, or `stale` with the older decoder version) and the labelled features. Levels are shown as uncalibrated codes; only times (ms) and frequencies (Hz) carry units. Observations stored without an analysis show "No analysis";
  - the impulses table.

  An unlinked observation can be linked to an event. A 409 (already linked elsewhere) shows the conflict and re-reads the observation. The tab also has a form that creates a test event, with an optional zone (the demo zones are offered).
- The event card (`/events/{id}`) shows the event, its zone summary ("No zone" without one) and the full details of every linked observation. There is no audio player, because packets carry acoustic features, not recordings.
- The proxy never forwards `/api/ingest/*`: it returns 404 in any letter case, with or without empty segments. Only the collector writes, from inside the Compose network.
- Tiles come from `NEXT_PUBLIC_TILE_URL` (default OpenStreetMap).
- All product text is in English: for example "No measurements", "No incident" and the badges `synthetic` / `real`.

### End-to-end tests

By default `npm run e2e` starts a throwaway PostGIS container and the API (`e2e/backend.sh`, needs Docker and the .NET SDK), builds the web app and runs it on port 3100. To run against an already running stack instead:

```bash
E2E_BASE_URL=http://localhost:3000 npm run e2e
```

Tile requests are intercepted with `page.route` and answered with a local stub (`e2e/assets/tile.png`); any other external request is blocked, so the tests never depend on the network.

`e2e/events.spec.ts` covers the events flow. Synthetic packets cannot go through the browser proxy, so the test posts them straight to the API: the throwaway API of `e2e/backend.sh`, or `E2E_API_URL` if set. Against a Compose stack without `E2E_API_URL` it uses an unlinked synthetic observation the collector delivered, and skips if there is none. The tests check three things:
- the proxy answers 404 for `/api/ingest/messages`;
- create an event for the demo water zone, link a synthetic observation, open the card after a reload and see its origin, features and impulses;
- an observation without an event is shown as "No event".

`e2e/analysis.spec.ts` imports `mock_v2` through the real collector (`collector replay`: decoding, external analysis, durable queue, HTTP delivery), checks the exact analysis on the observation, links it to an event and checks the same analysis on the event card after a reload. Locally it runs `collector/.venv` against the throwaway API; against a running stack set `E2E_COLLECTOR` (for Compose: `docker compose run --rm -T --no-deps collector`), otherwise it is skipped.
