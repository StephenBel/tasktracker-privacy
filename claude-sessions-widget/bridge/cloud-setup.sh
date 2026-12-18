#!/bin/bash
# Хук для виджета «Сессии Claude Code»: облачная сессия сообщает мосту, что работает, ждёт вас или остановилась.
# Ключ моста подставляет прокси окружения (сетевой секрет x-bridge-key); в скрипте его нет.
mkdir -p "$HOME/.claude"
cat > "$HOME/.claude/session-bridge.sh" <<'HOOK'
#!/bin/bash
URL="https://rezoyydjugoravsdzlgg.supabase.co/functions/v1/claude-sessions"
BODY=$(cat | tr -d '\n')
field() { printf '%s' "$BODY" | grep -o "\"$1\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" | head -1 | sed 's/^[^:]*:[[:space:]]*"//; s/"$//'; }
SID=$(field session_id | tr -cd 'A-Za-z0-9_-')
[ -z "$SID" ] && exit 0
case "$(field hook_event_name)" in
  UserPromptSubmit|PreToolUse|PostToolUse) STATE=working ;;
  SessionStart|Stop) STATE=idle ;;
  SessionEnd) STATE=end ;;
  Notification)
    T=$(field notification_type)
    if [ "$T" = permission_prompt ] || [ "$T" = elicitation_dialog ]; then STATE=waiting; else exit 0; fi ;;
  *) exit 0 ;;
esac
STAMP="/tmp/claude-bridge-$SID"
NOW=$(date +%s)
if [ "$STATE" = working ] && [ -f "$STAMP" ]; then
  read -r LAST LAST_T < "$STAMP"
  if [ "$LAST" = working ] && [ $((NOW - LAST_T)) -lt 120 ]; then exit 0; fi
fi
if [ "$STATE" = end ]; then rm -f "$STAMP"; else echo "$STATE $NOW" > "$STAMP"; fi
NAME=$(basename "$(field cwd)")
DATA="{\"source\":\"cloud\",\"session\":\"$SID\",\"state\":\"$STATE\",\"folder\":\"$NAME\"}"
curl -s -m 4 -X POST -H "content-type: application/json" -H "x-bridge-key: proxy" --data "$DATA" "$URL" >/dev/null 2>&1
exit 0
HOOK
chmod +x "$HOME/.claude/session-bridge.sh"
node <<'JS'
const fs = require("fs"), p = process.env.HOME + "/.claude/settings.json";
const cmd = "\"" + process.env.HOME + "/.claude/session-bridge.sh\"";
let s = {};
if (fs.existsSync(p)) { try { s = JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { console.log("settings.json is not JSON, hook not added"); process.exit(0); } }
s.hooks = s.hooks || {};
for (const ev of ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Notification", "Stop", "SessionEnd"]) {
  const list = (s.hooks[ev] = s.hooks[ev] || []);
  if (!list.some(g => (g.hooks || []).some(h => h.command === cmd))) list.push({ hooks: [{ type: "command", command: cmd, timeout: 10 }] });
}
fs.writeFileSync(p, JSON.stringify(s, null, 2));
JS
true
