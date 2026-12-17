#!/bin/bash
# Full moderation loop: report -> admin review -> ban -> ban enforcement ->
# appeal -> appeal status -> revoke. Uses cookie jar for the admin session.
set -u
BASE="http://127.0.0.1:3000"
JAR=$(mktemp)
PASS=0
FAIL=0

check() {
  if echo "$3" | grep -q "$2"; then
    PASS=$((PASS+1)); echo "PASS: $1"
  else
    FAIL=$((FAIL+1)); echo "FAIL: $1 — wanted [$2] got [$3]"
  fi
}

A_SID="dddddddd-1111-2222-3333-444444444444"
B_SID="eeeeeeee-1111-2222-3333-444444444445"

# 1. wrong passcode rejected
WRONG=$(curl -s -X POST "$BASE/api/admin/auth/login" -H 'content-type: application/json' -d '{"passcode":"nope"}')
check "wrong passcode rejected" '"error"' "$WRONG"

# 2. dev login ok
LOGIN=$(curl -s -c "$JAR" -X POST "$BASE/api/admin/auth/login" -H 'content-type: application/json' -d '{"passcode":"review-passcode-2024"}')
check "dev login ok" '"status":"ok"' "$LOGIN"

# 3. overview without cookie is rejected
NOAUTH=$(curl -s "$BASE/api/admin/overview")
check "overview requires auth" '"error"' "$NOAUTH"

# 4. A and B match
curl -s -X POST "$BASE/api/queue/join" -H 'content-type: application/json' -d "{\"sessionId\":\"$A_SID\",\"tags\":[],\"region\":\"worldwide\",\"language\":\"any\"}" > /dev/null
JOIN_B=$(curl -s -X POST "$BASE/api/queue/join" -H 'content-type: application/json' -d "{\"sessionId\":\"$B_SID\",\"tags\":[],\"region\":\"worldwide\",\"language\":\"any\"}")
ROOM=$(echo "$JOIN_B" | python3 -c 'import json,sys; print(json.load(sys.stdin)["roomId"])')
B_TOKEN=$(echo "$JOIN_B" | python3 -c 'import json,sys; print(json.load(sys.stdin)["reconnectToken"])')
POLL_A=$(curl -s -X POST "$BASE/api/queue/poll" -H 'content-type: application/json' -d "{\"sessionId\":\"$A_SID\"}")
A_TOKEN=$(echo "$POLL_A" | python3 -c 'import json,sys; print(json.load(sys.stdin)["reconnectToken"])')

# 5. B sends something bad, A reports
curl -s -X POST "$BASE/api/room/messages" -H 'content-type: application/json' \
  -d "{\"roomId\":\"$ROOM\",\"reconnectToken\":\"$B_TOKEN\",\"text\":\"send me your money\"}" > /dev/null
REPORT=$(curl -s -X POST "$BASE/api/report" -H 'content-type: application/json' \
  -d "{\"roomId\":\"$ROOM\",\"reconnectToken\":\"$A_TOKEN\",\"reason\":\"spam-scam\",\"note\":\"scam attempt\"}")
check "report accepted" '"reportRef"' "$REPORT"

# 6. admin overview lists the report
OVERVIEW=$(curl -s -b "$JAR" "$BASE/api/admin/overview")
check "report listed" '"reportRef"' "$OVERVIEW"
REPORT_ID=$(echo "$OVERVIEW" | python3 -c 'import json,sys; print(json.load(sys.stdin)["reports"][0]["id"])')
PARTNER_HASH=$(curl -s -b "$JAR" "$BASE/api/admin/reports/$REPORT_ID" | python3 -c 'import json,sys; print(json.load(sys.stdin)["report"]["partnerHash"])')

# 7. admin bans the partner hash for one hour
BAN=$(curl -s -b "$JAR" -X POST "$BASE/api/admin/bans" -H 'content-type: application/json' \
  -d "{\"identifierHash\":\"$PARTNER_HASH\",\"reason\":\"scam attempt in room\",\"durationMs\":3600000}")
check "ban issued" '"banId"' "$BAN"
BAN_ID=$(echo "$BAN" | python3 -c 'import json,sys; print(json.load(sys.stdin)["ban"]["banId"])')

# 8. B tries to join again → banned
REJOIN_B=$(curl -s -X POST "$BASE/api/queue/join" -H 'content-type: application/json' \
  -d "{\"sessionId\":\"$B_SID\",\"tags\":[],\"region\":\"worldwide\",\"language\":\"any\"}")
check "banned user rejected" '"status":"banned"' "$REJOIN_B"
check "ban id shown" "$BAN_ID" "$REJOIN_B"

# 9. B appeals (turnstile not configured in sandbox → passes through)
APPEAL=$(curl -s -X POST "$BASE/api/appeal" -H 'content-type: application/json' \
  -d "{\"banId\":\"$BAN_ID\",\"note\":\"I think this was a misunderstanding, I was joking around with a friend\"}")
check "appeal received" '"status":"received"' "$APPEAL"

# 10. admin marks appeal lifted, revokes ban
APPEALS=$(curl -s -b "$JAR" "$BASE/api/admin/overview" | python3 -c 'import json,sys; print(json.load(sys.stdin)["appeals"][0]["id"])')
LIFT=$(curl -s -b "$JAR" -X PATCH "$BASE/api/admin/appeals/$APPEALS" -H 'content-type: application/json' -d '{"status":"lifted"}')
check "appeal lifted" '"status":"ok"' "$LIFT"
REVOKE=$(curl -s -b "$JAR" -X PATCH "$BASE/api/admin/bans/$BAN_ID")
check "ban revoked" '"status":"ok"' "$REVOKE"

# 11. B can join again
REJOIN_B2=$(curl -s -X POST "$BASE/api/queue/join" -H 'content-type: application/json' \
  -d "{\"sessionId\":\"$B_SID\",\"tags\":[],\"region\":\"worldwide\",\"language\":\"any\"}")
check "restored user can queue" '"status":"queued"' "$REJOIN_B2"

# 12. logout clears the session
curl -s -b "$JAR" -c "$JAR" -X POST "$BASE/api/admin/auth/logout" > /dev/null
AFTER=$(curl -s -b "$JAR" "$BASE/api/admin/overview")
check "logout clears session" '"error"' "$AFTER"

# cleanup
curl -s -X POST "$BASE/api/queue/leave" -H 'content-type: application/json' -d "{\"sessionId\":\"$B_SID\"}" > /dev/null
curl -s -X POST "$BASE/api/queue/leave" -H 'content-type: application/json' -d "{\"sessionId\":\"$A_SID\"}" > /dev/null

echo ""
echo "RESULTS: $PASS passed, $FAIL failed"
