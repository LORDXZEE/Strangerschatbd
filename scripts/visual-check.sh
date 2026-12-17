#!/usr/bin/env bash
# One-shot visual verification: boots the staged server, walks the
# landing -> queue (waiting) -> practice room -> report dialog flow with
# agent-browser, captures screenshots into /tmp/render, then shuts down.
set -uo pipefail

PORT=3100
OUT=/tmp/render
STAGE=/home/z/my-project/.zcode-site/stage.new
mkdir -p "$OUT" && rm -f "$OUT"/*.png

cd "$STAGE"
HOSTNAME=127.0.0.1 PORT=$PORT DEMO_PARTNER=1 DB_DIR=/tmp/sc-visual-db \
  node server.js > /tmp/sc-local.log 2>&1 &
SERVER_PID=$!

cleanup() {
  kill "$SERVER_PID" 2>/dev/null
  agent-browser close >/dev/null 2>&1
}
trap cleanup EXIT

# Wait for the server to accept requests.
for _ in $(seq 1 40); do
  code=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$PORT/" 2>/dev/null)
  [ "$code" = "200" ] && break
  sleep 0.5
done
if [ "${code:-000}" != "200" ]; then echo "SERVER FAILED"; tail -20 /tmp/sc-local.log; exit 1; fi

# Pull the first ref for a given accessible-name pattern, as "@eNN".
ref_for() {
  agent-browser snapshot -i 2>/dev/null | rg -i "$1" | head -1 | rg -o 'ref=e[0-9]+' | head -1 | sed 's/^ref=/@/'
}

agent-browser set viewport 1280 900 >/dev/null 2>&1
agent-browser open "http://127.0.0.1:$PORT/" >/dev/null 2>&1
sleep 2.5   # entrance choreography finishes

# 1. Landing: glass chips, frosted header, ambient orbs.
agent-browser screenshot "$OUT/01-landing.png" >/dev/null 2>&1

# Pointer light over the hero (pointer-fine only): move and capture.
agent-browser mouse move 420 320 >/dev/null 2>&1
sleep 0.8
agent-browser screenshot "$OUT/02-hero-light.png" >/dev/null 2>&1

# 2. Waiting view: odometer + glass icebreaker carousel.
START_REF=$(ref_for 'Start chat')
echo "start ref: $START_REF"
agent-browser click "$START_REF" >/dev/null 2>&1
sleep 2.2
agent-browser screenshot "$OUT/03-waiting.png" >/dev/null 2>&1

# Back to the landing, then into the practice room.
CANCEL_REF=$(ref_for 'Cancel and go back')
echo "cancel ref: $CANCEL_REF"
agent-browser click "$CANCEL_REF" >/dev/null 2>&1
sleep 1.5

PRACTICE_REF=$(ref_for 'practice room')
echo "practice ref: $PRACTICE_REF"
agent-browser click "$PRACTICE_REF" >/dev/null 2>&1
sleep 4   # fan-out match + room + first scripted messages
agent-browser screenshot "$OUT/04-room.png" >/dev/null 2>&1
sleep 5   # more scripted messages arrive
agent-browser screenshot "$OUT/05-room-live.png" >/dev/null 2>&1

# 3. Report dialog glass.
REPORT_REF=$(ref_for 'button "Report"')
echo "report ref: $REPORT_REF"
agent-browser click "$REPORT_REF" >/dev/null 2>&1
sleep 1.4
agent-browser screenshot "$OUT/06-report-dialog.png" >/dev/null 2>&1

echo "console errors:"
agent-browser errors 2>/dev/null | head -5
echo "done"
ls -la "$OUT"/*.png 2>/dev/null
