#!/usr/bin/env bash
# Starts a throwaway PostGIS + the .NET API for local Playwright runs.
# Playwright launches this as a webServer and stops it with SIGTERM when the run ends.
set -euo pipefail

PG_PORT="${E2E_PG_PORT:-55440}"
API_PORT="${E2E_API_PORT:-58180}"
CONTAINER=cassini-e2e-db
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
IMAGE=imresamu/postgis:16-3.4
PASSWORD="e2e-$RANDOM$RANDOM"

API_PID=""
cleanup() {
  [[ -n "$API_PID" ]] && kill "$API_PID" 2>/dev/null || true
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
docker run -d --rm --name "$CONTAINER" -e POSTGRES_PASSWORD="$PASSWORD" \
  -p "127.0.0.1:${PG_PORT}:5432" "$IMAGE" >/dev/null
until docker exec "$CONTAINER" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; do sleep 1; done

export ConnectionStrings__Cassini="Host=127.0.0.1;Port=${PG_PORT};Database=postgres;Username=postgres;Password=${PASSWORD}"
dotnet build "$ROOT/api/src/Cassini.Api" -v q --nologo >/dev/null
dotnet run --project "$ROOT/api/src/Cassini.Api" --no-build -- migrate

ASPNETCORE_ENVIRONMENT=Production dotnet run --project "$ROOT/api/src/Cassini.Api" --no-build \
  --urls "http://127.0.0.1:${API_PORT}" &
API_PID=$!
wait "$API_PID"
