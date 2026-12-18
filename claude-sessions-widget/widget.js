// Сколько сессий Claude Code работает сейчас: на Маке (хук) и в облаке (хук в облачном окружении).
// Данные — мост claude-sessions в Supabase. Только числа, имена папок и состояния.
const API = "https://rezoyydjugoravsdzlgg.supabase.co/functions/v1/claude-sessions";
const REFRESH = 5;

const FULL = { maxWidth: "infinity", maxHeight: "infinity" };
const system = ({ ground = { light: "#FFFFFF", dark: "#1F1F1F" }, well = { light: "#F4F4F4", dark: "#2C2C2C" }, ink = { light: "#1A1A1A", dark: "#EFEFEF" }, gray = { light: "#1A1A1AB3", dark: "#EFEFEFB3" }, accent = ink, muted = { light: "#1A1A1A9E", dark: "#EFEFEF8C" } } = {}) => {
  const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: ink, lineLimit: 1, ...o }), pill = (label, color, { icon, font = 15, ...o }) => HStack({ spacing: 6, clip: "capsule", ...o }, icon ? Icon(icon, { font: 17, weight: "semibold", color }) : null, t(label, font, "semibold", { color, padding: { trailing: icon ? 4 : 0 } }));
  return { ground, well, ink, gray, accent, muted, t, second: (s, font = 15, o = {}) => t(s, font, "regular", { color: gray, ...o }),
    main: (label, action, args, o = {}) => Button({ action, args }, pill(label, ground, { height: 40, padding: { horizontal: 16 }, background: ink, ...o })),
    quiet: (label, action, args, o = {}) => Button({ action, args }, pill(label, ink, { height: 32, padding: { horizontal: 12 }, border: { color: { color: ink, opacity: 0.2 }, width: 1 }, ...o })),
    round: (icon, label, action, args, o = {}) => Button({ action, args }, Icon(icon, { label, font: 17, color: gray, width: 32, height: 32, ...o })),
    tile: (name, o = {}) => Icon(name, { font: 20, color: accent, width: 36, height: 36, background: well, cornerRadius: 12, ...o }),
    hero: (label, value, font = 34, o = {}) => VStack({ align: "leading", spacing: 2 }, t(label, 15, "regular", { color: gray }), t(value, font, "bold", { contentTransition: "numericText", accentable: true, ...o })),
    pair: (title, line, font = 15, o = {}) => VStack({ align: "leading", spacing: font > 13 ? 6 : 4, maxWidth: "infinity", frameAlign: "leading" }, t(title, font, "semibold", o), line ? t(line, font, "regular", { color: gray, ...o }) : null),
    chip: (value, font = 15, o = {}) => t(value, font, "bold", { color: ground, background: accent, cornerRadius: 10, height: 36, padding: { horizontal: 8 }, ...o }),
    box: (o, ...kids) => VStack({ align: "leading", spacing: 6, padding: 12, background: well, cornerRadius: 16, ...o }, kids),
    root: { containerBackground: { linear: [ground, ground] }, tint: accent, color: ink, lineGap: 3, padding: 4, ...FULL } }; };

const S = system({ ground: { light: "#FFBFDC", dark: "#3E162B" }, well: { light: "#FFA3CF", dark: "#53223B" }, ink: { light: "#331123", dark: "#FFECF4" }, gray: { light: "#331123BF", dark: "#FFECF4B8" }, accent: { light: "#800953", dark: "#FFA9D2" }, muted: { light: "#331123B8", dark: "#FFECF49E" } });
const { t, second, root, accent } = S;
const LEFT = { maxWidth: "infinity", frameAlign: "leading" };

const plural = (n, one, few, many) => { const a = Math.abs(n) % 100, b = a % 10; return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many; };
const where = s => (s.source === "cloud" ? "облако" : "Мак");
const ago = (from, now) => { const m = Math.floor((now - Date.parse(from)) / 60000); if (!(m >= 1)) return "только что"; if (m < 60) return m + " мин"; const h = Math.floor(m / 60); return h + " ч" + (m % 60 ? " " + (m % 60) + " мин" : ""); };

// Что видит виджет: ждущие вас, потом работающие, потом завершённые (новые выше).
const ORDER = { waiting: 0, working: 1, done: 2 };
const view = ctx => {
  const st = ctx.state, list = Array.isArray(st.sessions) ? st.sessions : [];
  const rows = list.filter(s => s && s.state in ORDER)
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || (a.state === "done" ? Date.parse(b.since) - Date.parse(a.since) : Date.parse(a.since) - Date.parse(b.since)));
  const working = rows.filter(s => s.state === "working").length, waiting = rows.filter(s => s.state === "waiting").length;
  return { has: !!st.at, rows, working, waiting, done: rows.length - working - waiting,
    linked: !!(st.mac?.connected || st.cloud?.connected), old: !!st.at && ctx.now - Date.parse(st.at) > 2 * REFRESH * 60000 };
};

// Огоньки: по точке на сессию. Горит — работает, вполсилы — ждёт вас, бледная — свободное место.
const lights = (v, n, w, h) => Dots({ data: Array.from({ length: n }, (_, i) => (i < v.working ? 1 : i < v.working + v.waiting ? 0.45 : 0)), columns: n, gap: 0.6, shape: "circle", color: accent, width: w, height: h, label: v.working + " в работе, " + v.waiting + " ждут вас" });

const number = (v, font) => t(v.has ? String(v.working) : "—", font, "bold", { contentTransition: "numericText", accentable: true, minScale: 0.5 });

// Вторая строка у числа: кто ждёт, или откуда сессии, или почему пусто.
const status = v => !v.has ? "загрузка"
  : v.waiting ? v.waiting + " " + plural(v.waiting, "ждёт", "ждут", "ждут") + " вас"
  : v.working ? "ждущих нет"
  : v.linked ? "всё тихо" : "нет связи";

const statusText = (v, ctx, font) => v.old
  ? HStack({ spacing: 4 }, second("от", font, { fixedSize: true }), Text({ date: Date.parse(ctx.state.at), style: "time" }, { font, color: S.gray, lineLimit: 1, fixedSize: true }))
  : second(status(v), font);

const short = (from, now) => { const m = Math.floor((now - Date.parse(from)) / 60000); return !(m >= 1) ? "< 1 мин" : m < 60 ? m + " мин" : Math.floor(m / 60) + " ч " + (m % 60) + " м"; };
const mark = s => s.state === "waiting"
  ? Icon("bell", { font: 17, style: "fill", color: accent, width: 20, label: "Ждёт вас" })
  : s.state === "done"
    ? Icon("check", { font: 17, weight: "bold", color: S.gray, width: 20, label: "Завершена" })
    : Circle({ fill: accent, width: 10, height: 10, padding: { horizontal: 5 }, label: "Работает" });
const clock = (iso, now) => { const d = new Date(Date.parse(iso)); return now - d.getTime() > 20 * 3600e3 ? "вчера" : String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
const word = s => (s.state === "waiting" ? "ждёт вас" : s.state === "done" ? "готово" : "работает");
// kind: "name" — только название в 2 строки (маленький); "two" — название в 2 строки и стрелка, если сессию можно открыть;
// "wide" — справа ещё колонка: время и где идёт сессия.
// Строка — ссылка на саму сессию, если у неё есть адрес на claude.ai (облако, Remote Control).
const row = (s, ctx, h, font, kind) => {
  const off = s.state === "done" ? { color: S.gray } : {};
  const body = HStack({ spacing: 8, height: h, maxWidth: "infinity" },
    mark(s),
    t(s.name || "Без названия", font, "semibold", { ...LEFT, lineLimit: 2, ...off }),
    kind === "wide" ? VStack({ align: "trailing", spacing: font > 13 ? 8 : 6, width: font * 4.4 },
      t(s.state === "done" ? clock(s.since, ctx.now) : short(s.since, ctx.now), font, "semibold", { monospacedDigit: true, ...off }),
      second(where(s), font)) : null,
    kind === "name" ? null : Icon("caret-right", { font: 17, weight: "bold", color: S.gray, width: 20, label: "Открыть", hidden: !s.url }));
  return s.url ? Link(s.url, body) : body;
};

const quiet = (v, font) => VStack({ spacing: 8, ...FULL },
  Icon("moon-stars", { font: 28, style: "duotone", color: S.ink, fill: accent }),
  second(v.has ? (v.linked ? "Сессий пока нет" : "Мак и облако не подключены") : "Загружаю сессии", font, { textAlign: "center", lineLimit: 2 }));

// Список всех активных сессий: листается страницами, кнопки страниц рисует iPhone.
// С заголовком title — шапка списка «Сессии» и кнопка обновления в её правом углу.
const refresh = o => S.round("arrow-clockwise", "Обновить", "refresh", undefined, o);
const sessions = (v, ctx, rowH, font, kind, title) => {
  const body = v.rows.length
    ? List({ id: "sessions", spacing: 0 },
      title ? Header({ height: 32, padding: { trailing: 32 } }, t(title, font, "semibold", { maxWidth: "infinity", frameAlign: "leading", minScale: 0.8 })) : null,
      v.rows.map(s => row(s, ctx, rowH, font, kind)))
    : quiet(v, font);
  return title ? ZStack({ align: "topTrailing", ...FULL }, body, refresh({ frameAlign: "trailing" })) : body;
};

// Шапка больших размеров: название и обновление, ниже — число, огоньки и статус.
const head = (v, ctx, w, withRefresh = true) => VStack({ align: "leading", spacing: 0, maxWidth: "infinity" },
  HStack({ spacing: 8, height: 32, maxWidth: "infinity" }, t("Claude Code", 17, "semibold", LEFT), withRefresh ? refresh({ frameAlign: "trailing" }) : null),
  HStack({ spacing: 12, height: 58, maxWidth: "infinity" },
    number(v, 48),
    VStack({ align: "leading", spacing: 10 }, second("в работе", 15), statusText(v, ctx, 15)),
    Spacer({ minLength: 8 }),
    lights(v, 6, Math.min(w - 170, 132), 18)));

const sourceBox = (name, icon, part, rows, now) => {
  const w = rows.filter(s => s.state === "working").length, q = rows.filter(s => s.state === "waiting").length;
  const seen = part?.lastEvent ? ago(part.lastEvent, now) : null;
  return S.box({ maxWidth: "infinity", height: 88, cornerRadius: "concentric" },
    HStack({ spacing: 6 }, Icon(icon, { font: 17, color: accent }), t(name, 15, "semibold")),
    t(part?.connected ? w + " в работе" : "не подключено", 15, "regular"),
    second(q ? q + " " + plural(q, "ждёт", "ждут", "ждут") + " вас" : !seen ? "сигналов нет" : seen === "только что" ? seen : seen + " назад", 13));
};

const sources = (v, ctx) => HStack({ spacing: 8, maxWidth: "infinity" },
  sourceBox("Мак", "laptop", ctx.state.mac, v.rows.filter(s => s.source !== "cloud"), ctx.now),
  sourceBox("Облако", "cloud", ctx.state.cloud, v.rows.filter(s => s.source === "cloud"), ctx.now));

const fit = (room, pitch) => { const n = Math.max(1, Math.floor(room / pitch)); return Math.floor(room / n); };

widget = {
  layout: 2,
  initialState: { at: null, mac: null, cloud: null, sessions: [] },
  refreshMinutes: REFRESH,
  async load(ctx) {
    const r = await fetch(API);
    if (!r.ok) throw new Error("HTTP " + r.status + " for sessions: " + (await r.text()).slice(0, 200));
    const d = await r.json();
    if (!d || typeof d.at !== "string") throw new Error("bad sessions reply");
    const part = p => (p && typeof p === "object" ? { connected: !!p.connected, lastEvent: typeof p.lastEvent === "string" ? p.lastEvent : null } : null);
    ctx.state.at = d.at;
    ctx.state.mac = part(d.mac);
    ctx.state.cloud = part(d.cloud);
    ctx.state.sessions = (Array.isArray(d.sessions) ? d.sessions : []).slice(0, 30).map(s => ({
      name: String(s?.name ?? "").slice(0, 60), source: s?.source === "cloud" ? "cloud" : "mac",
      state: s?.state === "waiting" || s?.state === "done" ? s.state : "working", since: typeof s?.since === "string" ? s.since : d.at,
      url: typeof s?.url === "string" && /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+$/.test(s.url) ? s.url : null,
    }));
  },
  actions: { async refresh(ctx) { await widget.load(ctx); } },
  leftOut: { small: ["refresh"] },
  render(ctx) {
    const v = view(ctx), f = ctx.family, W = ctx.width, H = ctx.height, col = { ...root, align: "leading", spacing: 0 };
    // Маленький: только число в работе и одна строка — сколько ждут вас и сколько готово.
    if (f === "small") return VStack(col,
      t("Claude Code", 15, "semibold"),
      Spacer({ minLength: 0 }),
      number(v, 48),
      second("в работе", 15),
      Spacer({ minLength: 0 }),
      t(!v.has ? "загрузка" : v.waiting ? v.waiting + " " + plural(v.waiting, "ждёт", "ждут", "ждут") + " вас" : v.done ? v.done + " готово" : status(v), 15, "semibold", { color: v.waiting ? accent : S.gray, minScale: 0.6 }));
    if (f === "medium") return HStack({ ...root, align: "top", spacing: 16 },
      VStack({ align: "leading", spacing: 0, width: 100, maxHeight: "infinity" },
        second("Claude Code", 15),
        HStack({ spacing: 6, align: "baseline", height: 34 }, number(v, 28), second("в работе", 15, { fixedSize: true })),
        VStack({ align: "leading", padding: { top: 6 } }, statusText(v, ctx, 15)),
        Spacer({ minLength: 0 }),
        refresh({ frameAlign: "leading", width: 32, offset: { x: 0, y: 4 } })),
      VStack({ ...FULL }, sessions(v, ctx, fit(H - 40 - 24, 45), 13, "two")));
    if (f === "extraWide") return HStack({ ...root, align: "top", spacing: 32 },
      VStack({ align: "leading", spacing: 16, ...FULL }, head(v, ctx, (W - 72) / 2, false), Spacer({ minLength: 0 }), sources(v, ctx)),
      VStack({ ...FULL }, sessions(v, ctx, fit(H - 40 - 32, 56), 15, "wide", "Сессии")));
    const xl = f === "extraLarge", room = H - 40 - 90 - 12 - (xl ? 88 + 16 : 0) - 24;
    return VStack(col,
      head(v, ctx, W - 40),
      VStack({ ...FULL, padding: { top: 12 } }, sessions(v, ctx, fit(room, 56), xl ? 15 : 13, "wide")),
      xl ? VStack({ maxWidth: "infinity", padding: { top: 16 } }, sources(v, ctx)) : null);
  },
  extraWide: ctx => widget.render(ctx),
  lockScreen: {
    circular: ctx => { const v = view(ctx); return VStack({ spacing: 0 }, Icon("terminal-window", { font: 15, label: "Claude Code" }), Text(v.has ? String(v.working) : "—", { font: 20, weight: "bold", lineLimit: 1, minScale: 0.6 })); },
    rectangular: ctx => { const v = view(ctx); return VStack({ align: "leading", spacing: 0, maxWidth: "infinity", frameAlign: "leading" },
      Text("Claude Code", { font: 15, weight: "semibold", lineLimit: 1 }),
      Text(v.has ? v.working + " в работе" : "жду данных", { font: 15, lineLimit: 1, minScale: 0.6 }),
      Text(status(v), { font: 15, lineLimit: 1, minScale: 0.6, color: "secondary" })); },
    inline: ctx => { const v = view(ctx); return Text(v.has ? "Claude Code: " + v.working + " в работе" : "Claude Code"); },
  },
};
