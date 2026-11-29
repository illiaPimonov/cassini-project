#!/usr/bin/env bash
# Verifies the compose-demo acceptance criteria against the real Docker Compose stack.
# Needs Docker, Node.js and curl; run from the repository root with a .env file present and the
# cassini-client and external analyzer checkouts next to it (or CASSINI_CLIENT_DIR / SENSOR_ANALYSIS_DIR).
# It never deletes the pgdata volume (`down` without -v).
set -euo pipefail

BASE=http://127.0.0.1:3000
SESSION=${DEMO_SESSION_ID:-d3e0c001-0000-4000-8000-000000000001}
VEGETATION=d3e0a001-0000-4000-8000-000000000003

pass() { printf '\033[32mPASS\033[0m %s\n' "$1"; }
fail() { printf '\033[31mFAIL\033[0m %s\n' "$1"; exit 1; }
json() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const d=JSON.parse(s);console.log(($1))})"; }

echo "== 1. docker compose up (db healthy -> migrate -> api ready -> web)"
docker compose up -d --build --wait >/dev/null 2>&1 || fail "docker compose up failed"
[[ "$(docker compose ps -a migrate --format '{{.State}} {{.ExitCode}}')" == "exited 0" ]] || fail "migrate did not exit 0"
pass "stack is up; migrate exited 0; api and web are healthy"

published=$(docker compose ps --format '{{.Service}} {{.Ports}}' | grep -- '->' || true)
[[ "$published" == "web 127.0.0.1:3000->3000/tcp, [::1]:3000->3000/tcp" ]] || fail "unexpected published ports: $published"
pass "only web is published, on localhost:3000 (127.0.0.1 and ::1)"

curl -fsS "$BASE/" | grep -q "CASSINI" || fail "web page did not render"
demo=$(curl -fsS "$BASE/api/zones?bbox=22.1,44.3,40.3,52.4" | json 'd.features.filter(f=>f.properties.isDemo).length')
[[ "$demo" == 3 ]] || fail "expected 3 demo zones, got $demo"
pass "map page renders and the API returns 3 demo zones in Ukraine"

echo "== 2. generator (profile demo), run twice"
count() { curl -fsS "$BASE/api/sessions/$SESSION/readings?limit=5000" | json 'd.readings.length'; }
docker compose --profile demo up generator --build --no-log-prefix 2>/dev/null | grep -E "Total:" || fail "generator run 1 failed"
[[ "$(count)" == 288 ]] || fail "expected 288 readings after run 1"
second=$(docker compose --profile demo up generator --no-log-prefix 2>/dev/null | grep -E "Total:")
echo "$second"
[[ "$second" == *"0 accepted, 288 duplicates"* ]] || fail "second run was not a pure repeat"
[[ "$(count)" == 288 ]] || fail "expected 288 readings after run 2"
steps=$(curl -fsS "$BASE/api/sessions/$SESSION/readings?limit=5000" | json \
  'd.readings.every((r,i,a)=>i===0||Date.parse(r.observedAt)-Date.parse(a[i-1].observedAt)===300000)&&d.readings.map(r=>r.sequence).join()===Array.from({length:288},(_,i)=>i+1).join()')
[[ "$steps" == true ]] || fail "readings are not 5 minutes apart with sequences 1..288"
pass "288 readings, 5-minute steps, sequences 1..288; the re-run added nothing"

echo "== 3. a decision survives docker compose down && up (no -v)"
zone=$(curl -fsS "$BASE/api/zones/$VEGETATION")
version=$(echo "$zone" | json 'd.properties.version')
current=$(echo "$zone" | json 'd.properties.status')
decision=confirmed; [[ "$current" == confirmed ]] && decision=rejected
curl -fsS -X POST "$BASE/api/zones/$VEGETATION/reviews" -H 'content-type: application/json' \
  -d "{\"decision\":\"$decision\",\"note\":\"verify-compose\",\"expectedVersion\":$version}" >/dev/null
docker compose down >/dev/null 2>&1
docker compose up -d --wait >/dev/null 2>&1 || fail "docker compose up after down failed"
after=$(curl -fsS "$BASE/api/zones/$VEGETATION" | json '`${d.properties.status} ${d.properties.version}`')
[[ "$after" == "$decision $((version + 1))" ]] || fail "after restart got '$after', expected '$decision $((version + 1))'"
pass "decision '$decision' (version $((version + 1))) survived down && up"

echo "== 4. collector (mock mode, cassini-client from \${CASSINI_CLIENT_DIR:-../cassini-client})"
WATER=d3e0a001-0000-4000-8000-000000000002
# A zone has one incident: every incident of this script gets its own small civil test zone near Kyiv.
civil_zone() { local x=$((RANDOM % 80 + 10)) y=$((RANDOM % 80 + 10)); curl -fsS -X POST "$BASE/api/zones" -H 'content-type: application/json' -d "{\"bbox\":[30.$x,50.$y,30.${x}5,50.${y}5],\"kind\":\"water\",\"observedAt\":\"2026-11-28T00:00:00Z\",\"hypothesis\":\"verify-compose civil test zone\"}" | json 'd.id'; }
[[ "$(docker compose ps -a collector --format '{{.State}} {{.ExitCode}}')" == "exited 0" ]] || fail "collector did not exit 0"
mock() { curl -fsS "$BASE/api/observations?simulated=true&limit=200" | json \
  'd.items.filter(o=>o.sourceSystem==="cassini-mock"&&o.deviceExternalId==="mock-device-001").length'; }
[[ "$(mock)" == 20 ]] || fail "expected 20 synthetic observations from the collector, got $(mock)"
pass "docker compose up delivered 20 synthetic observations through the collector"

again=$(docker compose up collector --no-log-prefix 2>/dev/null | grep -E '"pending"')
[[ "$again" == '{"pending": 0, "review": 0}' ]] || fail "repeated collector run: $again"
[[ "$(mock)" == 20 ]] || fail "repeated import created duplicates: $(mock)"
pass "repeated import: queue empty, nothing rejected, still 20 observations"

status=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/ingest/messages" -H 'content-type: application/json' -d '{}')
[[ "$status" == 404 ]] || fail "POST /api/ingest/messages through the web proxy returned $status"
holders=$(docker compose config --format json | json \
  'Object.entries(d.services).filter(([,s])=>s.environment&&"ATT_TOKEN" in s.environment).map(([n])=>n).join()')
[[ "$holders" == collector ]] || fail "ATT_TOKEN is passed to: $holders"
pass "/ingest is not reachable from outside (proxy 404, api unpublished); ATT_TOKEN only reaches collector"

event=$(curl -fsS -X POST "$BASE/api/events" -H 'content-type: application/json' \
  -d "{\"title\":\"verify-compose\",\"occurredAt\":\"2026-11-28T00:00:00Z\",\"zoneId\":\"$(civil_zone)\"}" | json 'd.id')
obs=$(curl -fsS "$BASE/api/observations?simulated=true&unlinked=true&limit=1" | json 'd.items[0].id')
curl -fsS -X PUT "$BASE/api/events/$event/observations/$obs" >/dev/null || fail "linking failed"
docker compose down >/dev/null 2>&1
docker compose up -d --wait >/dev/null 2>&1 || fail "docker compose up after down failed"
linked=$(curl -fsS "$BASE/api/events/$event" | json 'd.observations.map(o=>o.id).join()')
[[ "$linked" == "$obs" ]] || fail "after restart event $event has '$linked', expected '$obs'"
[[ "$(mock)" == 20 ]] || fail "after restart: $(mock) synthetic observations"
pass "event link survived down && up; collector re-run after restart added nothing"

echo "== 5. external acoustic analysis of mock_v2, imported through the collector, survives down && up"
COLLECTOR_RUN="docker compose run --rm -T --no-deps collector"
docker compose run --rm --no-deps --entrypoint python collector -m cassini_collector.analysis --check >/dev/null 2>&1 \
  || fail "collector image has no matching external analyzer (SENSOR_ANALYSIS_DIR)"
device="verify-analysis-$RANDOM$RANDOM"
node -e "const m=require('./contracts/fixtures/mock_v2.json');console.log(JSON.stringify({at:m.platformAt,value:m.rawPayload}))" \
  | $COLLECTOR_RUN replay --device "$device" --asset payload --max-wait 60 2>/dev/null | grep -q '"pending": 0, "review": 0' \
  || fail "collector replay of mock_v2 did not deliver"
aobs=$(curl -fsS "$BASE/api/observations?simulated=true&unlinked=true&limit=200" | json \
  "d.items.filter(o=>o.deviceExternalId==='$device').map(o=>o.id).join()")
[[ "$aobs" =~ ^[0-9a-f-]{36}$ ]] || fail "expected one observation for $device, got '$aobs'"
same_analysis() { curl -fsS "$BASE/api/observations/$aobs" | json \
  "(()=>{const a=d.analysis,f=require('./contracts/fixtures/mock_v2.json').acousticAnalysis;const k=Object.keys(f.features);return !!a&&a.status===f.status&&a.analyzerVersion===f.analyzerVersion&&k.length===Object.keys(a.features).length&&k.every(x=>a.features[x]===f.features[x])})()"; }
[[ "$(same_analysis)" == true ]] || fail "GET /observations/$aobs does not return the mock_v2 analysis"
aevent=$(curl -fsS -X POST "$BASE/api/events" -H 'content-type: application/json' \
  -d "{\"title\":\"verify-compose analysis\",\"occurredAt\":\"2026-11-28T00:00:00Z\",\"zoneId\":\"$(civil_zone)\"}" | json 'd.id')
curl -fsS -X PUT "$BASE/api/events/$aevent/observations/$aobs" >/dev/null || fail "linking the analysed observation failed"
docker compose down >/dev/null 2>&1
docker compose up -d --wait >/dev/null 2>&1 || fail "docker compose up after down failed"
alinked=$(curl -fsS "$BASE/api/events/$aevent" | json 'd.observations.map(o=>o.href).join()')
[[ "$alinked" == "/observations/$aobs" ]] || fail "after restart event $aevent has '$alinked'"
[[ "$(same_analysis)" == true ]] || fail "analysis of $aobs changed after down && up"
again=$(node -e "const m=require('./contracts/fixtures/mock_v2.json');console.log(JSON.stringify({at:m.platformAt,value:m.rawPayload}))" \
  | $COLLECTOR_RUN replay --device "$device" --asset payload --max-wait 60 2>/dev/null | grep -c '"pending": 0, "review": 0')
[[ "$again" == 1 && "$(curl -fsS "$BASE/api/observations/$aobs" | json 'd.eventId')" == "$aevent" ]] \
  || fail "repeated replay changed the analysed observation"
pass "mock_v2 via collector: analysis $(curl -fsS "$BASE/api/observations/$aobs" | json '`v${d.analysis.analyzerVersion} ${d.analysis.status}`') on observation and event card, kept after down && up and a repeat"

echo "== 5b. Sentinel-2 demo (profile sentinel): interrupted run, then two runs -> 10 zones, 10 incidents, 20 observations"
SENTINEL_RUN="docker compose --profile sentinel run --rm -T sentinel-demo"
docker compose --profile sentinel build sentinel-demo >/dev/null 2>&1 || fail "sentinel-demo image did not build"
$SENTINEL_RUN reset >/dev/null 2>&1 || fail "sentinel-demo reset failed"
docker compose --profile sentinel run --rm -T -e SENTINEL_DEMO_STOP_AFTER=event sentinel-demo >/dev/null 2>&1 \
  && fail "the interrupted run did not stop"
result=$($SENTINEL_RUN 2>/dev/null | tail -1)
[[ "$($SENTINEL_RUN 2>/dev/null | tail -1)" == "$result" ]] || fail "second sentinel-demo run returned other ids"
[[ "$(echo "$result" | json '[d.zones,d.incidents,d.observations].join()')" == "10,10,20" ]] \
  || fail "unexpected demo totals: $(echo "$result" | json '[d.zones,d.incidents,d.observations].join()')"
szones=$(curl -fsS "$BASE/api/zones?bbox=-180,-90,180,90" | json \
  "d.features.filter(f=>(f.properties.provenance||{}).scenario==='crimea-demo').map(f=>f.id).sort().join()")
[[ "$szones" == "$(echo "$result" | json 'd.cases.map(c=>c.zoneId).sort().join()')" ]] || fail "expected exactly the 10 demo zones, got '$szones'"
for i in $(seq 0 9); do
  sevent=$(echo "$result" | json "d.cases[$i].eventId"); sobs=$(echo "$result" | json "d.cases[$i].observationIds.slice().sort().join()")
  scard=$(curl -fsS "$BASE/api/events/$sevent" | json \
    "[/^Incident [0-9a-f]{8}\$/.test(d.title),/acoustic sensors dispatched to the zone\.\$/.test(d.note),d.observations.map(o=>o.id).sort().join(),d.observations.every(o=>o.simulated)].join('|')")
  [[ "$scard" == "true|true|$sobs|true" ]] || fail "unexpected incident card $sevent: $scard"
  [[ "$(curl -fsS "$BASE/api/events" | json "d.filter(e=>e.zoneId==='$(echo "$result" | json "d.cases[$i].zoneId")').length")" == 1 ]] \
    || fail "zone of case $i does not have exactly one incident"
done
sobs=$(echo "$result" | json 'd.cases[0].observationIds[0]')
[[ "$(curl -fsS "$BASE/api/observations/$sobs" | json 'd.analysis&&d.analysis.status')" == ok ]] || fail "demo observation has no analysis"
for c in $(echo "$result" | json "d.cases.map(c=>c.case).join(' ')"); do
  for role in before after; do
    curl -fsS -o /dev/null "$BASE/demo/sentinel2/$c/$role.png" || fail "preview $c/$role.png is not served"
  done
done
pass "sentinel-demo: after an interrupted run and two runs exactly 10 zones, 10 incidents, 20 synthetic observations, previews served"

echo "== 5c. the Sentinel-2 demo survives docker compose down && up"
snapshot() { for i in $(seq 0 9); do curl -fsS "$BASE/api/events/$(echo "$result" | json "d.cases[$i].eventId")" \
  | json "d.zone.id+'|'+d.observations.map(o=>o.id).sort().join()"; done; }
before_down=$(snapshot)
docker compose down >/dev/null 2>&1
docker compose up -d --wait >/dev/null 2>&1 || fail "docker compose up after down failed"
[[ "$(snapshot)" == "$before_down" ]] || fail "after down && up an incident lost its zone or observations"
[[ "$($SENTINEL_RUN 2>/dev/null | tail -1)" == "$result" ]] || fail "demo rerun after down && up returned other ids"
pass "sentinel-demo: zones, incidents and links survive down && up; a rerun changes nothing"

echo "== 6. full Playwright e2e against the running stack (collector import through Compose)"
(cd web && E2E_BASE_URL=http://localhost:3000 E2E_COLLECTOR="$COLLECTOR_RUN" E2E_SENTINEL="$SENTINEL_RUN" \
  npx playwright test --reporter=line) \
  || fail "e2e against compose failed"
pass "full e2e passed against docker compose"
