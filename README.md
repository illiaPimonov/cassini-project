# CASSINI MVP

A civilian demonstration MVP: a map of Ukraine with synthetic zones of snow, water and vegetation change, manual review of those zones, and a test humidity sensor. All data is synthetic.

Specification: [docs/cassini-architecture-v2.md](docs/cassini-architecture-v2.md).

## PostGIS image

The project uses `imresamu/postgis:16-3.4`, a multi-arch (amd64 + arm64) build of PostGIS 3.4 on PostgreSQL 16 published by a docker-postgis maintainer. The official `postgis/postgis:16-3.4` is amd64-only and runs under emulation on Apple Silicon. The same image is used by `docker-compose.yml` and by the integration tests (Testcontainers).

## Configuration

The API reads its connection string from the environment only: `ConnectionStrings__Cassini`.

```bash
cp .env.example .env   # set your own POSTGRES_PASSWORD
docker compose up -d db
```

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

`GET /health/ready` returns 200 when the database is reachable and every migration is applied, otherwise 503.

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
