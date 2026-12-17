#!/usr/bin/env bash
# Live-site flow check: practice room -> computed glass styles + screenshots.
set -uo pipefail
OUT=/tmp/render/live
mkdir -p "$OUT" && rm -f "$OUT"/*.png

ref_for() {
  agent-browser snapshot -i 2>/dev/null | rg -i "$1" | head -1 | rg -o 'ref=e[0-9]+' | head -1 | sed 's/^ref=/@/'
}

agent-browser set viewport 1280 900 >/dev/null 2>&1
agent-browser open https://strangers-chat-ivek.zai-ai.site/ >/dev/null 2>&1
sleep 2.5
agent-browser screenshot "$OUT/landing.png" >/dev/null 2>&1

PRACTICE_REF=$(ref_for 'practice room')
echo "practice ref: $PRACTICE_REF"
agent-browser click "$PRACTICE_REF" >/dev/null 2>&1
sleep 6
agent-browser screenshot "$OUT/room.png" >/dev/null 2>&1

echo "-- room glass computed styles:"
agent-browser eval "JSON.stringify({
  partnerBubble: (() => { const el = document.querySelector('.msg-row[data-side=\"partner\"] .bubble'); return el ? getComputedStyle(el).backdropFilter : 'no bubble yet'; })(),
  youBubble: (() => { const el = document.querySelector('.msg-row[data-side=\"you\"] .bubble'); return el ? getComputedStyle(el).backgroundColor : 'none yet'; })(),
  composer: getComputedStyle(document.querySelector('.composer-wrap')).backdropFilter,
  roomHead: getComputedStyle(document.querySelector('.room-head')).backdropFilter,
  msgRowAnimation: (() => { const el = document.querySelector('.msg-row'); return el ? getComputedStyle(el).animationName : 'none'; })(),
  enterVar: document.querySelectorAll('.msg-row').length
})" 2>/dev/null

echo "-- waiting view glass (back from room):"
REPORT_REF=$(ref_for 'button "Report"')
echo "report ref: $REPORT_REF"
agent-browser click "$REPORT_REF" >/dev/null 2>&1
sleep 1.4
agent-browser screenshot "$OUT/report.png" >/dev/null 2>&1
agent-browser eval "JSON.stringify({
  dialog: getComputedStyle(document.querySelector('.dialog')).backdropFilter,
  scrim: getComputedStyle(document.querySelector('.scrim')).backdropFilter
})" 2>/dev/null

echo "-- errors:"
agent-browser errors 2>/dev/null | head -3
agent-browser close >/dev/null 2>&1
echo done
