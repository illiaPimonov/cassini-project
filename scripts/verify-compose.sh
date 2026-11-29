#!/usr/bin/env bash
# Read-only checks of the running Docker Compose demo stack. It never writes data: no zones, reviews, incidents,
# observations, sessions or readings are created, and no demo or collector command is run. Load the demo first with
#   docker compose --profile sentinel up sentinel-demo
# It restarts the stack once (`down` without -v, so the pgdata volume stays). Needs Docker, Node.js and curl;
# run from the repository root with a .env file present.
set -euo pipefail

BASE=http://127.0.0.1:3000

pass() { printf '\033[32mPASS\033[0m %s\n' "$1"; }
fail() { printf '\033[31mFAIL\033[0m %s\n' "$1"; exit 1; }
json() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const d=JSON.parse(s);console.log(($1))})"; }

echo "== 1. docker compose up (db healthy -> migrate -> api ready -> web)"
docker compose up -d --build --wait >/dev/null 2>&1 || fail "docker compose up failed"
[[ "$(docker compose ps -a migrate --format '{{.State}} {{.ExitCode}}')" == "exited 0" ]] || fail "migrate did not exit 0"
running=$(docker compose ps --format '{{.Service}}' | sort | tr '\n' ' ')
[[ "$running" == "api db web " ]] || fail "plain up started other services: $running"
pass "stack is up; migrate exited 0; only db, api and web run (no collector, no generator)"

published=$(docker compose ps --format '{{.Service}} {{.Ports}}' | grep -- '->' || true)
[[ "$published" == "web 127.0.0.1:3000->3000/tcp, [::1]:3000->3000/tcp" ]] || fail "unexpected published ports: $published"
pass "only web is published, on localhost:3000 (127.0.0.1 and ::1)"

curl -fsS "$BASE/" | grep -q "CASSINI" || fail "web page did not render"
status=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/ingest/messages")
[[ "$status" == 404 ]] || fail "GET /api/ingest/messages through the web proxy returned $status"
holders=$(docker compose --profile collector config --format json | json \
  'Object.entries(d.services).filter(([,s])=>s.environment&&"ATT_TOKEN" in s.environment).map(([n])=>n).join()')
[[ "$holders" == collector ]] || fail "ATT_TOKEN is passed to: $holders"
pass "map page renders; /ingest is closed through the proxy; ATT_TOKEN only reaches collector"

echo "== 2. the stack holds exactly the ten Crimea scenarios"
snapshot() {
  local zones events
  zones=$(curl -fsS "$BASE/api/zones?bbox=-180,-90,180,90")
  events=$(curl -fsS "$BASE/api/events")
  node -e '
    const [zones, events] = [JSON.parse(process.argv[1]), JSON.parse(process.argv[2])];
    const f = zones.features;
    const bad = f.filter((z) => (z.properties.provenance || {}).scenario !== "crimea-demo").map((z) => z.id);
    if (bad.length) { console.log("other zones: " + bad.join()); process.exit(1); }
    const cases = f.map((z) => z.properties.provenance.case).sort();
    const want = Array.from({ length: 10 }, (_, i) => "crimea-" + String(i + 1).padStart(2, "0"));
    if (cases.join() !== want.join()) { console.log("cases: " + cases.join()); process.exit(1); }
    if (events.length !== 10) { console.log(events.length + " incidents"); process.exit(1); }
    const ids = new Set(f.map((z) => z.id));
    if (!events.every((e) => ids.has(e.zoneId)) || new Set(events.map((e) => e.zoneId)).size !== 10) {
      console.log("incidents do not map 1:1 to the zones"); process.exit(1);
    }
    if (!events.every((e) => /^Incident [0-9a-f]{8}$/.test(e.title) && e.observationCount > 0)) {
      console.log("an incident has no number or no observations"); process.exit(1);
    }
    console.log(events.map((e) => e.id + ":" + e.zoneId + ":" + e.observationCount).sort().join(" "));
  ' "$zones" "$events"
}
before=$(snapshot) || fail "$before"
total=$(echo "$before" | tr ' ' '\n' | awk -F: '{s+=$3} END {print s}')
unlinked=$(curl -fsS "$BASE/api/observations?unlinked=true&limit=200" | json 'd.items.length')
all=$(curl -fsS "$BASE/api/observations?limit=200" | json 'd.items.length')
[[ "$unlinked" == 0 && "$all" == "$total" ]] || fail "observations: $all in total, $unlinked unlinked, $total linked to the incidents"
pass "10 Crimea zones, 10 incidents (one per zone), $total observations, all linked to them"

for id in $(echo "$before" | tr ' ' '\n' | cut -d: -f1); do
  card=$(curl -fsS "$BASE/api/events/$id" | json \
    "[/acoustic sensors dispatched to the zone\.\$/.test(d.note),d.observations.every(o=>o.simulated)].join()")
  [[ "$card" == "true,true" ]] || fail "unexpected incident card $id: $card"
done
for n in $(seq -w 1 10); do
  for role in before after; do
    curl -fsS -o /dev/null "$BASE/demo/sentinel2/crimea-$n/$role.png" || fail "preview crimea-$n/$role.png is not served"
  done
done
pass "incident cards carry the scenario note and synthetic observations; all 20 previews are served"

echo "== 3. the demo survives docker compose down && up (no -v), and up adds nothing"
docker compose down >/dev/null 2>&1
docker compose up -d --wait >/dev/null 2>&1 || fail "docker compose up after down failed"
after=$(snapshot) || fail "$after"
[[ "$after" == "$before" ]] || fail "after down && up the zones, incidents or observation counts changed"
[[ "$(curl -fsS "$BASE/api/observations?limit=200" | json 'd.items.length')" == "$total" ]] || fail "up added observations"
pass "same zones, incidents and observations after down && up"
