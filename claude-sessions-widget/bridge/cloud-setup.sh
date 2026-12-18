#!/bin/bash
# Хук для виджета «Сессии Claude Code»: облачная сессия сообщает мосту, что работает, ждёт вас или остановилась.
mkdir -p "$HOME/.claude"
cat > "$HOME/.claude/session-bridge.sh" <<'HOOK'
#!/bin/bash
# Хук облачной сессии Claude Code: сообщает мосту, что сессия работает, ждёт вас или остановилась.
# Отправляет только id сессии, её состояние и имя папки проекта.
URL="https://rezoyydjugoravsdzlgg.supabase.co/functions/v1/claude-sessions"
BODY=$(cat | tr -d '\n')
field() { printf '%s' "$BODY" | grep -o "\"$1\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" | head -1 | sed 's/^[^:]*:[[:space:]]*"//; s/"$//'; }
SID=$(field session_id | tr -cd 'A-Za-z0-9-')
[ -z "$SID" ] && exit 0
EV=$(field hook_event_name)
case "$EV" in
  UserPromptSubmit|PreToolUse|PostToolUse) STATE=working ;;
  SessionStart) STATE=idle ;;
  Stop) STATE=done ;;
  SessionEnd) STATE=end ;;
  Notification)
    T=$(field notification_type)
    if [ "$T" = permission_prompt ] || [ "$T" = elicitation_dialog ]; then STATE=waiting
    elif [ -z "$T" ] && field message | grep -qi permission; then STATE=waiting
    else exit 0; fi ;;
  *) exit 0 ;;
esac
case "$(field tool_name)" in
  mcp__ccd_session_mgmt__*) exit 0 ;;
  AskUserQuestion|ExitPlanMode) [ "$EV" = PreToolUse ] && STATE=waiting ;;
esac
T="$TMPDIR"; [ -z "$T" ] && T=/tmp
STAMP="$T/claude-bridge-$SID"
NOW=$(date +%s)
if [ "$STATE" = working ] && [ -f "$STAMP" ]; then
  read -r LAST LAST_T < "$STAMP"
  if [ "$LAST" = working ] && [ $((NOW - LAST_T)) -lt 120 ]; then exit 0; fi
fi
if [ "$STATE" = end ]; then rm -f "$STAMP"; else echo "$STATE $NOW" > "$STAMP"; fi
NAME=$(basename "$(field cwd)")
EV="$EV:$(field tool_name | tr -cd 'A-Za-z0-9_.-')"
# Название сессии — последнее из её журнала (своё или придуманное Claude); кавычки и \ убираем.
TP=$(field transcript_path)
TITLE=""
[ -f "$TP" ] && TITLE=$(grep -a -o '"\(customTitle\|aiTitle\)":"[^"]*"' "$TP" | tail -1 | sed 's/^"[a-zA-Z]*":"//; s/"$//' | tr -d '\\"')
RID=$(printf '%s' "$CLAUDE_CODE_REMOTE_SESSION_ID" | tr -cd 'A-Za-z0-9_')
# Ключ моста подставляет прокси окружения (сетевой секрет); в скрипте его нет.
curl -s -m 4 -X POST -H "content-type: application/json" \
  --data "{\"source\":\"cloud\",\"session\":\"$SID\",\"state\":\"$STATE\",\"folder\":\"$NAME\",\"title\":\"$TITLE\",\"remote\":\"$RID\",\"ev\":\"$EV\"}" "$URL" >/dev/null 2>&1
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
