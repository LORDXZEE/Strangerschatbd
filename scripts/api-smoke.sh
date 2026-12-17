#!/bin/bash
# End-to-end API smoke test for Strangers.chat (sandbox adapters).
set -u
BASE="http://127.0.0.1:3000"
PASS=0
FAIL=0

check() {
  local name="$1" expected="$2" actual="$3"
  if echo "$actual" | grep -q "$expected"; then
    PASS=$((PASS+1)); echo "PASS: $name"
  else
    FAIL=$((FAIL+1)); echo "FAIL: $name — wanted [$expected] got [$actual]"
  fi
}

A_SID="aaaaaaaa-1111-2222-3333-444444444444"
B_SID="bbbbbbbb-1111-2222-3333-444444444444"

# 1. config
CONF=$(curl -s "$BASE/api/config")
check "config" '"demoPartner":true' "$CONF"

# 2. A joins queue (tags: coding, anime; region bangladesh; lang any)
JOIN_A=$(curl -s -X POST "$BASE/api/queue/join" -H 'content-type: application/json' \
  -d "{\"sessionId\":\"$A_SID\",\"tags\":[\"coding\",\"anime\"],\"region\":\"bangladesh\",\"language\":\"any\"}")
check "A queued" '"status":"queued"' "$JOIN_A"

# 3. B joins with shared tag → strict match with A
JOIN_B=$(curl -s -X POST "$BASE/api/queue/join" -H 'content-type: application/json' \
  -d "{\"sessionId\":\"$B_SID\",\"tags\":[\"anime\",\"music\"],\"region\":\"bangladesh\",\"language\":\"any\"}")
check "B matched" '"status":"matched"' "$JOIN_B"
B_ROOM=$(echo "$JOIN_B" | python3 -c 'import json,sys; print(json.load(sys.stdin)["roomId"])')
B_TOKEN=$(echo "$JOIN_B" | python3 -c 'import json,sys; print(json.load(sys.stdin)["reconnectToken"])')

# 4. A polls → matched with own token
POLL_A=$(curl -s -X POST "$BASE/api/queue/poll" -H 'content-type: application/json' -d "{\"sessionId\":\"$A_SID\"}")
check "A poll matched" '"status":"matched"' "$POLL_A"
A_ROOM=$(echo "$POLL_A" | python3 -c 'import json,sys; print(json.load(sys.stdin)["roomId"])')
A_TOKEN=$(echo "$POLL_A" | python3 -c 'import json,sys; print(json.load(sys.stdin)["reconnectToken"])')
check "same room" "$B_ROOM" "$A_ROOM"
A_SHARED=$(echo "$POLL_A" | python3 -c 'import json,sys; print(json.load(sys.stdin)["partner"]["sharedTags"])')
check "shared tag anime" "anime" "$A_SHARED"

# 5. A opens SSE stream in background, then B sends masked content
SSE_OUT=$(mktemp)
curl -s -N --max-time 8 "$BASE/api/room/stream?roomId=$B_ROOM&token=$A_TOKEN" > "$SSE_OUT" &
SSE_PID=$!
sleep 1.5

MSG_B=$(curl -s -X POST "$BASE/api/room/messages" -H 'content-type: application/json' \
  -d "{\"roomId\":\"$B_ROOM\",\"reconnectToken\":\"$B_TOKEN\",\"text\":\"Call me at 01711 234 567 or add me on telegram: scammer_99 or visit www.example.com and email me at a@b.com\"}")
check "masking phone" '\[number hidden\]' "$MSG_B"
check "masking handle" '\[handle hidden\]' "$MSG_B"
check "masking link" '\[link hidden\]' "$MSG_B"
check "masking email" '\[email hidden\]' "$MSG_B"

MSG_ID=$(echo "$MSG_B" | python3 -c 'import json,sys; print(json.load(sys.stdin)["message"]["id"])')

# Bangla digits
MSG_BN=$(curl -s -X POST "$BASE/api/room/messages" -H 'content-type: application/json' \
  -d "{\"roomId\":\"$B_ROOM\",\"reconnectToken\":\"$B_TOKEN\",\"text\":\"আমাকে কল করো ০১৭১২ ৩৪৫৬৭৮ নম্বরে\"}")
check "masking bangla digits" '\[number hidden\]' "$MSG_BN"

# 6. typing
TYPING=$(curl -s -X POST "$BASE/api/room/typing" -H 'content-type: application/json' \
  -d "{\"roomId\":\"$B_ROOM\",\"reconnectToken\":\"$B_TOKEN\",\"isTyping\":true}")
check "typing ok" '"status":"ok"' "$TYPING"

# 7. reply
REPLY=$(curl -s -X POST "$BASE/api/room/messages" -H 'content-type: application/json' \
  -d "{\"roomId\":\"$B_ROOM\",\"reconnectToken\":\"$B_TOKEN\",\"text\":\"replying now\",\"replyTo\":\"$MSG_ID\"}")
check "reply excerpt attached" '"excerpt"' "$REPLY"

wait $SSE_PID 2>/dev/null
sleep 0.3
SSE_TEXT=$(cat "$SSE_OUT")
check "A received message via SSE" "$MSG_ID" "$SSE_TEXT"
check "A received typing via SSE" '"type":"typing"' "$SSE_TEXT"

# 8. rejoin returns snapshot
REJOIN=$(curl -s -X POST "$BASE/api/room/rejoin" -H 'content-type: application/json' \
  -d "{\"roomId\":\"$B_ROOM\",\"reconnectToken\":\"$A_TOKEN\"}")
check "rejoin snapshot" '"status":"ok"' "$REJOIN"
check "rejoin has messages" '"messages"' "$REJOIN"

# 9. A reports B → reportRef, room purged
REPORT=$(curl -s -X POST "$BASE/api/report" -H 'content-type: application/json' \
  -d "{\"roomId\":\"$B_ROOM\",\"reconnectToken\":\"$A_TOKEN\",\"reason\":\"spam-scam\",\"note\":\"kept sending numbers\"}")
check "report ref" '"reportRef":"RP-' "$REPORT"

# 10. room gone after purge
REJOIN2=$(curl -s -X POST "$BASE/api/room/rejoin" -H 'content-type: application/json' \
  -d "{\"roomId\":\"$B_ROOM\",\"reconnectToken\":\"$A_TOKEN\"}")
check "room purged" '"status":"gone"' "$REJOIN2"

# 11. practice room
PRACTICE=$(curl -s -X POST "$BASE/api/queue/practice" -H 'content-type: application/json' \
  -d "{\"sessionId\":\"$A_SID\",\"region\":\"worldwide\",\"language\":\"any\"}")
check "practice room" '"label":"Scripted partner"' "$PRACTICE"
P_ROOM=$(echo "$PRACTICE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["roomId"])')
P_TOKEN=$(echo "$PRACTICE" | python3 -c 'import json,sys; print(json.load(sys.stdin)["reconnectToken"])')

# 12. practice script greeting arrives via SSE
SSE_P=$(mktemp)
curl -s -N --max-time 8 "$BASE/api/room/stream?roomId=$P_ROOM&token=$P_TOKEN" > "$SSE_P" &
P_PID=$!
sleep 5.5
grep -q "scripted partner" "$SSE_P" && echo "PASS: scripted greeting arrived" || { echo "FAIL: scripted greeting missing"; FAIL=$((FAIL+1)); }
kill $P_PID 2>/dev/null; wait $P_PID 2>/dev/null

# 13. invalid inputs rejected
BAD_JOIN=$(curl -s -X POST "$BASE/api/queue/join" -H 'content-type: application/json' -d '{"sessionId":"x"}')
check "bad session rejected" '"error"' "$BAD_JOIN"
BAD_TAG=$(curl -s -X POST "$BASE/api/queue/join" -H 'content-type: application/json' \
  -d '{"sessionId":"cccccccc-1111-2222-3333-444444444444","tags":["hacker"]}')
check "unknown tag dropped" '"status":"queued"' "$BAD_TAG"
curl -s -X POST "$BASE/api/queue/leave" -H 'content-type: application/json' -d '{"sessionId":"cccccccc-1111-2222-3333-444444444444"}' >/dev/null

# 14. empty message rejected
EMPTY=$(curl -s -X POST "$BASE/api/room/messages" -H 'content-type: application/json' \
  -d "{\"roomId\":\"$P_ROOM\",\"reconnectToken\":\"$P_TOKEN\",\"text\":\"   \"}")
check "empty message rejected" '"error"' "$EMPTY"

# 15. appeal validation
APPEAL_BAD=$(curl -s -X POST "$BASE/api/appeal" -H 'content-type: application/json' -d '{"banId":"SC-XXXX","note":"too short"}')
check "appeal ban id format" '"error"' "$APPEAL_BAD"

# cleanup practice room
curl -s -X POST "$BASE/api/room/leave" -H 'content-type: application/json' \
  -d "{\"roomId\":\"$P_ROOM\",\"reconnectToken\":\"$P_TOKEN\",\"reason\":\"left\"}" >/dev/null

echo ""
echo "RESULTS: $PASS passed, $FAIL failed"
