#!/usr/bin/env bash
# Verifies the compose-demo acceptance criteria against the real Docker Compose stack.
# Needs Docker, Node.js and curl; run from the repository root with a .env file present.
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

echo "== 4. full Playwright e2e against the running stack"
(cd web && E2E_BASE_URL=http://localhost:3000 npx playwright test --reporter=line) || fail "e2e against compose failed"
pass "full e2e passed against docker compose"
