// Мост «сессии Claude Code на Маке → виджет iPhone».
// GET            — сводка для виджета (без ключа: только числа и имена папок).
// GET ?install   — скрипт установки хука для Мака.
// POST           — событие от хука на Маке (заголовок x-bridge-key).
import { createClient } from "npm:@supabase/supabase-js@2";

const SELF = "https://rezoyydjugoravsdzlgg.supabase.co/functions/v1/claude-sessions";
const STALE_WORKING_MIN = 15; // «работает» без вестей дольше — считаем остановившейся
const DROP_AFTER_H = 12; // забытые строки (Мак уснул, сессию убили) — удаляем

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function summary() {
  const now = Date.now();
  await db.from("claude_bridge_sessions").delete()
    .lt("updated_at", new Date(now - DROP_AFTER_H * 3600e3).toISOString());
  const { data: rows, error } = await db.from("claude_bridge_sessions")
    .select("source,folder,title,url,state,state_since,updated_at").order("state_since", { ascending: true });
  if (error) throw error;
  const { data: keys } = await db.from("claude_bridge_keys").select("source,last_event_at");
  const list = (rows ?? []).map((r) => {
    let state = r.state;
    // «Работает» без вестей дольше 15 минут — её остановили (Esc не шлёт сигнала): считаем завершённой.
    let since = r.state_since;
    if (state === "working" && now - Date.parse(r.updated_at) > STALE_WORKING_MIN * 60e3) { state = "done"; since = r.updated_at; }
    return { name: r.title || r.folder || "Без папки", folder: r.folder ?? "", source: r.source, state, since, url: r.url ?? null };
  });
  const active = list.filter((s) => s.state === "working" || s.state === "waiting");
  const done = list.filter((s) => s.state === "done").sort((a, b) => Date.parse(b.since) - Date.parse(a.since)).slice(0, 15);
  const part = (src: string) => {
    const k = (keys ?? []).find((x) => x.source === src);
    const a = active.filter((s) => s.source === src);
    return {
      connected: !!k,
      lastEvent: k?.last_event_at ?? null,
      working: a.filter((s) => s.state === "working").length,
      waiting: a.filter((s) => s.state === "waiting").length,
      open: list.filter((s) => s.source === src).length,
    };
  };
  return {
    at: new Date(now).toISOString(),
    working: active.filter((s) => s.state === "working").length,
    waiting: active.filter((s) => s.state === "waiting").length,
    done: done.length,
    mac: part("mac"),
    cloud: part("cloud"),
    // Сначала ждущие вас, потом работающие, потом завершённые (новые выше).
    sessions: [...active.filter((s) => s.state === "waiting"), ...active.filter((s) => s.state === "working"), ...done].slice(0, 40),
  };
}

async function event(req: Request) {
  // Ключ — в x-bridge-key (Мак) или в Authorization: Bearer (так его подставляет прокси облака).
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const xk = req.headers.get("x-bridge-key") ?? "";
  const key = xk.length >= 24 ? xk : bearer;
  if (key.length < 24) return json({ error: "no key" }, 401);
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: "bad body" }, 400); }
  const source = b.source === "cloud" ? "cloud" : "mac";
  const hash = await sha256(key);
  const { data: own } = await db.from("claude_bridge_keys").select("key_hash").eq("source", source).maybeSingle();
  if (!own) {
    const { error } = await db.from("claude_bridge_keys").insert({ source, key_hash: hash });
    if (error) return json({ error: "claim failed" }, 409);
  } else if (own.key_hash !== hash) {
    return json({ error: source === "mac" ? "К мосту уже подключён другой Мак" : "Ключ облачных сессий не совпадает" }, 403);
  }
  const nowIso = new Date().toISOString();
  await db.from("claude_bridge_keys").update({ last_event_at: nowIso }).eq("source", source);
  if (b.event === "Install") return json({ ok: true, claimed: !own });

  const sid = String(b.session ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  const state = String(b.state ?? "");
  if (!sid || !["working", "waiting", "idle", "done", "end"].includes(state)) return json({ error: "bad event" }, 400);
  // Приложение Claude на Маке раз в 5 минут само вызывает служебный инструмент
  // в каждой открытой сессии. Это не работа сессии — пропускаем.
  if (String(b.ev ?? "").includes(":mcp__ccd_session_mgmt__")) return json({ ok: true, ignored: true });
  const { data: prev } = await db.from("claude_bridge_sessions").select("state").eq("session_id", sid).maybeSingle();
  if (state === "end") {
    // Закрытую сессию, которая что-то сделала, оставляем в «завершённых»; пустую — убираем.
    if (prev && prev.state !== "done") {
      if (prev.state === "working") await db.from("claude_bridge_sessions").update({ state: "done", state_since: nowIso, updated_at: nowIso }).eq("session_id", sid);
      else await db.from("claude_bridge_sessions").delete().eq("session_id", sid);
    }
    return json({ ok: true });
  }
  const folder = String(b.folder ?? "").replace(/[\u0000-\u001f]/g, "").slice(0, 60);
  const title = String(b.title ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 80);
  // Облачная (или подключённая через Remote Control) сессия знает свой номер на claude.ai — из него ссылка.
  const remote = String(b.remote ?? "").match(/^(?:cse_|session_)([A-Za-z0-9]{10,40})$/);
  const row: Record<string, string> = { session_id: sid, source, state, updated_at: nowIso };
  if (folder) row.folder = folder;
  if (title) row.title = title;
  if (remote) row.url = "https://claude.ai/code/session_" + remote[1];
  const ev = String(b.ev ?? "").replace(/[^A-Za-z0-9_:.-]/g, "").slice(0, 60);
  if (ev) row.last_event = ev;
  if (state === "idle" && prev?.state === "done") row.state = "done";
  else if (!prev || prev.state !== state) row.state_since = nowIso;
  const { error } = await db.from("claude_bridge_sessions").upsert(row, { onConflict: "session_id" });
  if (error) return json({ error: error.message }, 500);
  return json({ ok: true });
}

const HOOK = String.raw`#!/bin/bash
# Хук Claude Code: сообщает мосту, что сессия работает, ждёт вас или остановилась.
# Отправляет только id сессии, её состояние и имя папки проекта.
URL="__URL__"
KEY=$(cat "$HOME/.claude/session-bridge.key" 2>/dev/null) || exit 0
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
curl -s -m 4 -X POST -H "content-type: application/json" -H "x-bridge-key: $KEY" \
  --data "{\"session\":\"$SID\",\"state\":\"$STATE\",\"folder\":\"$NAME\",\"title\":\"$TITLE\",\"remote\":\"$RID\",\"ev\":\"$EV\"}" "$URL" >/dev/null 2>&1
exit 0
`;

const INSTALL = String.raw`#!/bin/bash
# Установка моста «сессии Claude Code → виджет iPhone» на этот Мак.
set -e
URL="__URL__"
DIR="$HOME/.claude"
mkdir -p "$DIR"
KEYF="$DIR/session-bridge.key"
if [ ! -s "$KEYF" ]; then
  ( umask 077; LC_ALL=C tr -dc 'a-f0-9' < /dev/urandom | head -c 48 > "$KEYF" )
fi
curl -fsS -m 15 "$URL?hook" -o "$DIR/session-bridge.sh"
chmod +x "$DIR/session-bridge.sh"
[ -f "$DIR/settings.json" ] && cp "$DIR/settings.json" "$DIR/settings.json.before-session-bridge"
osascript -l JavaScript >/dev/null <<'JXA'
ObjC.import('Foundation');
var home = $.NSHomeDirectory().js;
var p = home + '/.claude/settings.json';
var cmd = '"' + home + '/.claude/session-bridge.sh"';
var s = {};
if ($.NSFileManager.defaultManager.fileExistsAtPath(p)) {
  var txt = $.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null).js;
  if (txt && txt.trim()) s = JSON.parse(txt);
}
if (!s.hooks) s.hooks = {};
['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification', 'Stop', 'SessionEnd'].forEach(function (ev) {
  var list = s.hooks[ev] || (s.hooks[ev] = []);
  var has = list.some(function (g) { return (g.hooks || []).some(function (h) { return h.command === cmd; }); });
  if (!has) list.push({ hooks: [{ type: 'command', command: cmd, timeout: 10 }] });
});
$(JSON.stringify(s, null, 2)).writeToFileAtomicallyEncodingError(p, true, $.NSUTF8StringEncoding, null);
JXA
ANSWER=$(curl -sS -m 15 -X POST -H "content-type: application/json" -H "x-bridge-key: $(cat "$KEYF")" --data '{"event":"Install"}' "$URL")
case "$ANSWER" in
  *'"ok":true'*) echo "Готово. Новые сессии Claude Code будут видны в виджете на iPhone (уже открытые — после перезапуска)." ;;
  *) echo "Хук поставлен, но мост ответил: $ANSWER"; exit 1 ;;
esac
`;

Deno.serve(async (req) => {
  const u = new URL(req.url);
  try {
    if (req.method === "GET" && u.searchParams.has("install")) {
      return new Response(INSTALL.replaceAll("__URL__", SELF), { headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    if (req.method === "GET" && u.searchParams.has("hook")) {
      return new Response(HOOK.replaceAll("__URL__", SELF), { headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    if (req.method === "GET") return json(await summary());
    if (req.method === "POST") return await event(req);
    return json({ error: "method" }, 405);
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
