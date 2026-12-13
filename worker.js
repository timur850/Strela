// STRELA CASE — бот + мини-апп на Cloudflare Workers (бесплатно, 24/7, без ПК и VPS)
// Секрет BOT_TOKEN задаётся в Cloudflare: Settings → Variables and Secrets.
// После деплоя один раз открой https://<твой-воркер>.workers.dev/setup

import { Game, GameError, demoStore } from "./game.js";
import { CONFIG } from "./config.js";
const { DEF_TASKS } = globalThis.STRELA;

const OWNERS = CONFIG.OWNERS;                 // владельцы админки — меняются в config.js
const SUPPORT = CONFIG.SUPPORT;
const NAME = CONFIG.NAME || "STRELA CASE";   // название бота/мини-аппа
const DEFAULT_ORIGIN = CONFIG.DEFAULT_ORIGIN || ""; // адрес воркера (для автопочинки вебхука)
// токен: секрет BOT_TOKEN в Cloudflare, а если его нет — из config.js
const withCfg = env => env.BOT_TOKEN || !CONFIG.BOT_TOKEN ? env : { ...env, BOT_TOKEN: CONFIG.BOT_TOKEN };
// юзернейм бота узнаём сами (getMe) — чтобы копии работали без правки кода
let _botName = "", _botTok = "";
async function botName(env) {
  if (_botTok !== env.BOT_TOKEN) { _botName = ""; _botTok = env.BOT_TOKEN; }
  if (_botName) return _botName;
  const bk = "botname:" + String(env.BOT_TOKEN || "").split(":")[0];   // свой ключ на каждый токен — смена токена = новый юзернейм
  let n = await getKey(env, bk);
  if (!n && env.BOT_TOKEN) { const me = await tg(env, "getMe", {}); if (me.ok) { n = me.result.username; await putKey(env, bk, n); } }
  if (n) for (const t of DEF_TASKS) if (t.url && t.url.includes("StrelaCase_bot")) t.url = t.url.replace("StrelaCase_bot", n);
  _botName = n || "";
  return _botName;
}
// TON-кошелёк для пополнений (можно поменять в мини-аппе: Админ → 💎 Оплата)
const TON_WALLET = CONFIG.TON_WALLET || "ВСТАВЬ_СЮДА_АДРЕС_TON_КОШЕЛЬКА";   // по умолчанию — из config.js
const TON_STARS = 150;                 // сколько ★ даём за 1 TON (тоже меняется в админке)
const UPDATES = ["message", "pre_checkout_query", "business_connection"];
const hookBad = (r, origin) => r.url !== origin + "/webhook" || UPDATES.some(x => !(r.allowed_updates || []).includes(x));
const BUTTON_TEXT = "🏝 Играть";
const WELCOME = "🏹 <b>" + NAME + "</b>\n\nКейсы, краш, мины, plinko, PvP и подарки Telegram 🎁\nЖми кнопку ниже, чтобы открыть игру 👇";
const WELCOME_EN = "🏹 <b>" + NAME + "</b>\n\nCases, crash, mines, plinko, PvP and Telegram gifts 🎁\nTap the button below to open the game 👇";
// язык игрока по Telegram: русскоязычные регионы — русский, остальные — английский
const RU_LANGS = ["ru", "uk", "be", "kk", "uz", "ky", "tg", "az", "hy", "ka"];
const isEn = from => { const l = String((from && from.language_code) || "ru").toLowerCase().slice(0, 2); return !RU_LANGS.includes(l); };

const enc = new TextEncoder();
const isOwner = u => OWNERS.some(o => o.toLowerCase() === String(u || "").toLowerCase());
const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

async function hmac(key, data) {
  const k = await crypto.subtle.importKey("raw", typeof key === "string" ? enc.encode(key) : key,
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}
const hex = b => [...b].map(x => x.toString(16).padStart(2, "0")).join("");
async function sha256hex(s) { return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)))); }

// Проверка подписи Telegram WebApp initData → user или null
export async function checkInitData(initData, token) {
  try {
    const p = new URLSearchParams(initData);
    const got = p.get("hash"); if (!got) return null;
    p.delete("hash");
    const dcs = [...p.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${k}=${v}`).join("\n");
    const secret = await hmac("WebAppData", token);
    if (hex(await hmac(secret, dcs)) !== got) return null;
    return JSON.parse(p.get("user") || "{}");
  } catch { return null; }
}

async function tg(env, method, params) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(params) });
  return r.json();
}

// ---- хранилище общих настроек админки (Durable Object, SQLite — бесплатно) ----
export class Store {
  constructor(state, env) {
    this.state = state; this.env = env;
    // разовая починка: минимальный вывод случайно сохранили как 50100 вместо 50
    state.blockConcurrencyWhile(async () => {
      if (await state.storage.get("mig:minwd50")) return;
      try {
        const raw = await state.storage.get("settings");
        if (raw) { const st = typeof raw === "string" ? JSON.parse(raw) : raw;
          if (+st.minWd === 50100) { st.minWd = 50; await state.storage.put("settings", typeof raw === "string" ? JSON.stringify(st) : st); } }
      } catch (e) { console.log("mig minwd", e); }
      await state.storage.put("mig:minwd50", 1);
    });
    // разовая: вывод от 100 ★ и новые кейсы (Halloween с моделями, Mini Stars, Stars Case, Sexy Case) поверх старых настроек
    state.blockConcurrencyWhile(async () => {
      if (await state.storage.get("mig:cases1020")) return;
      try {
        const raw = await state.storage.get("settings");
        if (raw) { const st = typeof raw === "string" ? JSON.parse(raw) : raw;
          st.minWd = 100;
          if (st.caseCfg) for (const n of ["Halloween", "Mini Stars", "Stars Case", "Sexy Case"]) delete st.caseCfg[n];
          await state.storage.put("settings", typeof raw === "string" ? JSON.stringify(st) : st); }
      } catch (e) { console.log("mig cases", e); }
      await state.storage.put("mig:cases1020", 1);
    });
    // разовая: в Free 24h NFT только в рулетке (вес 0), выпадают звёзды
    state.blockConcurrencyWhile(async () => {
      if (await state.storage.get("mig:free24nft")) return;
      try {
        const raw = await state.storage.get("settings");
        if (raw) { const st = typeof raw === "string" ? JSON.parse(raw) : raw; const cf = st.caseCfg && st.caseCfg["Free 24h"];
          if (cf && Array.isArray(cf.items)) { cf.items = cf.items.map(([s, w]) => [s, String(s).startsWith("stars") ? w : 0]);
            await state.storage.put("settings", typeof raw === "string" ? JSON.stringify(st) : st); } }
      } catch (e) { console.log("mig free24", e); }
      await state.storage.put("mig:free24nft", 1);
    });
    state.blockConcurrencyWhile(async () => {
      if (await state.storage.get("mig:free24tiny")) return;
      try {
        const raw = await state.storage.get("settings");
        if (raw) { const st = typeof raw === "string" ? JSON.parse(raw) : raw; const cf = st.caseCfg && st.caseCfg["Free 24h"];
          if (cf && Array.isArray(cf.items)) { cf.items = cf.items.map(([s, w]) => [s, String(s).startsWith("stars") ? w : 1e-6]);
            await state.storage.put("settings", typeof raw === "string" ? JSON.stringify(st) : st); } }
      } catch (e) { console.log("mig free24 tiny", e); }
      await state.storage.put("mig:free24tiny", 1);
    });
    state.blockConcurrencyWhile(async () => {   // разово: пополнения = 5300 ★ (по просьбе владельца)
      if (await state.storage.get("mig:dep5300")) return;
      try { const st = (await state.storage.get("stats")) || { dep: 0, bets: 0, wins: 0 }; st.dep = 5300; await state.storage.put("stats", st); } catch (e) { console.log("mig dep", e); }
      await state.storage.put("mig:dep5300", 1);
    });
    state.blockConcurrencyWhile(async () => {   // разово: комиссия за вывод 5%
      if (await state.storage.get("mig:wdfee5")) return;
      try { const raw = await state.storage.get("settings");
        if (raw) { const st = typeof raw === "string" ? JSON.parse(raw) : raw; st.wdFee = 5; await state.storage.put("settings", typeof raw === "string" ? JSON.stringify(st) : st); }
      } catch (e) { console.log("mig wdfee", e); }
      await state.storage.put("mig:wdfee5", 1);
    });
    state.blockConcurrencyWhile(async () => {   // разово: фонд ежедневного дропа 200 ★
      if (await state.storage.get("mig:drop200")) return;
      try { const raw = await state.storage.get("settings");
        if (raw) { const st = typeof raw === "string" ? JSON.parse(raw) : raw; if (st.drop && st.drop.period !== "week") { st.drop.budget = 200; await state.storage.put("settings", typeof raw === "string" ? JSON.stringify(st) : st); } }
      } catch (e) { console.log("mig drop200", e); }
      await state.storage.put("mig:drop200", 1);
    });
    state.blockConcurrencyWhile(async () => {   // разово: дроп временно выключен, награды охоты слабее
      if (await state.storage.get("mig:dropoff_hunt1")) return;
      try { const raw = await state.storage.get("settings");
        const st = raw ? (typeof raw === "string" ? JSON.parse(raw) : raw) : {};
        st.drop = Object.assign({}, st.drop, { on: false });
        if (st.hunt) st.hunt.prizes = [[25, 45], [50, 30], [100, 18], [200, 7]];
        await state.storage.put("settings", typeof raw === "string" ? JSON.stringify(st) : st);
      } catch (e) { console.log("mig dropoff", e); }
      await state.storage.put("mig:dropoff_hunt1", 1);
    });
    state.blockConcurrencyWhile(async () => {   // разово: ещё слабее награды охоты
      if (await state.storage.get("mig:hunt2")) return;
      try { const raw = await state.storage.get("settings");
        if (raw) { const st = typeof raw === "string" ? JSON.parse(raw) : raw; st.hunt = Object.assign({}, st.hunt, { prizes: [[10, 45], [15, 30], [25, 18], [50, 7]] });
          await state.storage.put("settings", typeof raw === "string" ? JSON.stringify(st) : st); }
      } catch (e) { console.log("mig hunt2", e); }
      await state.storage.put("mig:hunt2", 1);
    });
    state.blockConcurrencyWhile(async () => {   // разово: максимум приза дропа — 50 ★
      if (await state.storage.get("mig:drop50")) return;
      try { const raw = await state.storage.get("settings");
        if (raw) { const st = typeof raw === "string" ? JSON.parse(raw) : raw;
          if (st.drop && Array.isArray(st.drop.prizes)) { st.drop.prizes = st.drop.prizes.filter(([v]) => v <= 50); if (!st.drop.prizes.length) delete st.drop.prizes; }
          await state.storage.put("settings", typeof raw === "string" ? JSON.stringify(st) : st); }
      } catch (e) { console.log("mig drop50", e); }
      await state.storage.put("mig:drop50", 1);
    });
    state.blockConcurrencyWhile(async () => {   // разово: цены NFT теперь по Fragment × курс бота — снимаем ручные цены NFT
      if (await state.storage.get("mig:nftton1")) return;
      try { const raw = await state.storage.get("settings");
        if (raw) { const st = typeof raw === "string" ? JSON.parse(raw) : raw; const T = globalThis.STRELA.NFT_TON || {};
          if (st.prices) for (const k of Object.keys(st.prices)) if (T[k]) delete st.prices[k];
          await state.storage.put("settings", typeof raw === "string" ? JSON.stringify(st) : st); }
      } catch (e) { console.log("mig nftton", e); }
      await state.storage.put("mig:nftton1", 1);
    });
    state.blockConcurrencyWhile(async () => {   // разово: обнулить статистику и графики (как просил владелец, 06.11)
      if (await state.storage.get("mig:statreset2")) return;
      try {
        await state.storage.put("stats", { dep: 0, bets: 0, wins: 0 }); await state.storage.delete("gstats");
        const sd = [...(await state.storage.list({ prefix: "sd:" })).keys()];
        for (let i = 0; i < sd.length; i += 100) await state.storage.delete(sd.slice(i, i + 100));
      } catch (e) { console.log("mig statreset", e); }
      await state.storage.put("mig:statreset2", 1);
    });
    state.blockConcurrencyWhile(async () => {   // разово: выплаты за ролики TikTok/Shorts ×2 (как просил владелец)
      if (await state.storage.get("mig:earnx2")) return;
      try { const raw = await state.storage.get("settings");
        if (raw) { const st = typeof raw === "string" ? JSON.parse(raw) : raw;
          if (st.earn && Array.isArray(st.earn.rows)) { st.earn.rows = st.earn.rows.map(r => Array.isArray(r[3]) ? [r[0], r[1], r[2], r[3].map(v => Math.round(v * 2))] : r);
            await state.storage.put("settings", typeof raw === "string" ? JSON.stringify(st) : st); } }
      } catch (e) { console.log("mig earnx2", e); }
      await state.storage.put("mig:earnx2", 1);
    });
    state.blockConcurrencyWhile(async () => {   // разово: включаем тёмную тему (как просил владелец)
      if (await state.storage.get("mig:darktheme")) return;
      try { const raw = await state.storage.get("settings");
        const st = raw ? (typeof raw === "string" ? JSON.parse(raw) : raw) : {}; st.theme = "dark";
        await state.storage.put("settings", typeof raw === "string" ? JSON.stringify(st) : st);
      } catch (e) { console.log("mig dark", e); }
      await state.storage.put("mig:darktheme", 1);
    });
  }
  async fetch(req) {
    const key = new URL(req.url).pathname.slice(1) || "settings";
    // игровые операции: всё считается здесь, атомарно, в одном месте
    if (key.startsWith("op/") && req.method === "POST") {
      const b = await req.json(), name = key.slice(3);
      try {
        const res = await (b.demo ? new Game(demoStore(this.state.storage), true) : new Game(this.state.storage)).run(name, b.uid, b.name, b.d || {}, b.admin);
        if (name.startsWith("pvp") || name.startsWith("admin/bc")) await this.schedule();
        return json(res);
      }
      catch (e) { if (e instanceof GameError) return json({ ok: false, err: e.message }); console.log("op error", e); return json({ ok: false, err: "Ошибка сервера" }); }
    }
    if (req.method === "POST") { await this.state.storage.put(key, await req.text()); return new Response("ok"); }
    return new Response((await this.state.storage.get(key)) || (key === "settings" ? "{}" : ""));
  }
  // будильник: итог PvP-раунда и рассылка пачками
  async alarm() {
    const g = new Game(this.state.storage); await g.init();
    try { await g.pvpTick(); } catch (e) { console.log("pvp tick", e); }
    try { await this.bcStep(); } catch (e) { console.log("broadcast", e); }
    await this.schedule();
  }
  async schedule() {
    const s = this.state.storage, g = new Game(s);
    const times = [await g.pvpDue()];
    const job = await s.get("bc:job");
    if (job && !job.done) times.push(job.next || Date.now());
    const t = times.filter(Boolean);
    if (t.length) await s.setAlarm(Math.max(Date.now() + 50, Math.min(...t)));
  }
  async bcStep() {
    const s = this.state.storage, job = await s.get("bc:job");
    if (!job || job.done || (job.next && Date.now() < job.next - 50)) return;
    const origin = (await s.get("origin")) || DEFAULT_ORIGIN;
    const kb = [];
    if (job.btnText && job.btnUrl) kb.push([{ text: job.btnText, url: job.btnUrl }]);
    if (job.play) kb.push([{ text: BUTTON_TEXT, web_app: { url: origin + "/" } }]);
    const end = Math.min(job.ids.length, job.pos + 25);        // ≤ 25 сообщений за раз — в лимитах Telegram и Cloudflare
    for (; job.pos < end; job.pos++) {
      const r = await tg(this.env, "sendMessage", { chat_id: job.ids[job.pos], text: job.text, disable_web_page_preview: true, ...(kb.length ? { reply_markup: { inline_keyboard: kb } } : {}) });
      if (r.ok) job.sent++; else job.failed++;
    }
    if (job.pos >= job.ids.length) { job.done = true; job.finished = Date.now(); } else job.next = Date.now() + 1100;
    await s.put("bc:job", job);
  }
}
const store = env => env.STORE.get(env.STORE.idFromName("main"));
async function ipHash(env, ip) {
  if (!ip) return "";
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("strela-ip:" + (env.BOT_TOKEN || "").slice(-12) + ":" + ip));
  return [...new Uint8Array(b)].slice(0, 8).map(x => x.toString(16).padStart(2, "0")).join("");
}
async function loadSettings(env) {
  let st; try { st = JSON.parse(await (await store(env).fetch("https://s/")).text()); } catch { st = {}; }
  if (st.freeGate === undefined && CONFIG.FREE_GATE) st.freeGate = CONFIG.FREE_GATE;   // по умолчанию — из config.js
  return st;
}
// друг «настоящий»: есть NFT-подарок в профиле или уровень (звёздный рейтинг) 2+
async function refInfo(env, uid) {
  const out = { level: null, rating: null, nft: 0, gifts: 0, errChat: "", errGifts: "" };
  try {
    const c = await tg(env, "getChat", { chat_id: uid });
    if (!c.ok) out.errChat = c.description || "getChat";
    else if (c.result.rating) { out.level = +c.result.rating.level; out.rating = c.result.rating.rating ?? null; }
  } catch (e) { out.errChat = String(e); }
  try {
    const g = await tg(env, "getUserGifts", { user_id: uid, limit: 100 });
    if (!g.ok) out.errGifts = g.description || "getUserGifts";
    else { const L = g.result.gifts || []; out.gifts = L.length; out.nft = L.filter(x => x.type === "unique").length; }
  } catch (e) { out.errGifts = String(e); }
  return out;
}
async function refGood(env, uid, prem) {   // друг засчитывается: NFT-подарок в профиле или Telegram Premium
  if (prem) return "Premium";
  const i = await refInfo(env, uid);
  return i.nft > 0 ? `NFT: ${i.nft}` : "";
}
const REF_LEVEL = 2;   // минимальный уровень профиля для кейса Friends
// технический перерыв: игрокам всё закрыто, админам и владельцам — открыто
async function maintStop(env, u) {
  const st = await loadSettings(env), m = st.maint;
  if (!m || !m.on) return null;
  if (!isBannedUn(u.username) && (isOwner(u.username) || (st.admins || []).map(String).includes(String(u.id)))) return null;
  return json({ ok: false, maint: true, err: "🛠 Технический перерыв" + (m.text ? ": " + m.text : ". Скоро вернёмся!") });
}
// подписан ли игрок на канал (бот должен быть админом канала)
async function isSub(env, channel, uid) {
  const ch = "@" + String(channel || "").replace(/^@|^(?:https?:\/\/)?t\.me\//g, "").replace(/\/$/, "");
  const r = await tg(env, "getChatMember", { chat_id: ch, user_id: uid });
  if (!r.ok) return { ok: false, why: "Бот не может проверить подписку на " + ch + " — админ, добавь бота админом канала" };
  const s = r.result.status;
  const ok = ["creator", "administrator", "member"].includes(s) || (s === "restricted" && r.result.is_member);
  return { ok, why: ok ? "" : "Подпишись на канал " + ch };
}

async function setupBot(env, origin, hookKey, dropPending) {
  await store(env).fetch("https://s/origin", { method: "POST", body: origin });
  const a = await tg(env, "setWebhook", { url: `${origin}/webhook`, secret_token: hookKey, drop_pending_updates: !!dropPending, allowed_updates: UPDATES });
  const b = await tg(env, "setChatMenuButton", { menu_button: { type: "web_app", text: BUTTON_TEXT, web_app: { url: origin + "/" } } });
  await tg(env, "setMyCommands", { commands: [{ command: "start", description: "Открыть " + NAME }, { command: "admin", description: "Админ-панель" }, { command: "id", description: "Мой ID" }, { command: "help", description: "Поддержка" }] });
  await tg(env, "setMyCommands", { language_code: "en", commands: [{ command: "start", description: "Open " + NAME }, { command: "admin", description: "Admin panel" }, { command: "id", description: "My ID" }, { command: "help", description: "Support" }] });
  return { a, b };
}

const op = async (env, name, uid, uname, d, admin, demo) =>
  (await store(env).fetch("https://s/op/" + name, { method: "POST", body: JSON.stringify({ uid, name: uname, d, admin, demo: !!demo }) })).json();
const uname = u => u.username ? "@" + u.username : ([u.first_name, u.last_name].filter(Boolean).join(" ") || "Игрок");
const PUBLIC_OPS = new Set(["bp_claim", "advent", "pvp_state", "me", "case", "egg", "upgrade", "contract", "crash_state", "crash_bet", "crash_cash", "mines_bet", "mines_open", "mines_cash", "plinko", "dice", "slots", "pvp", "sell", "sellall", "task_start", "share", "dig", "drop", "drop_state", "hunt_state", "hunt_claim", "earn_apply", "earn_mine", "wallet", "level_claim", "chick_state", "chick_bet", "chick_step", "chick_cash", "promo", "boss_state"]);   // ref_qualify / ref_pending вызывает только сервер
const ADMIN_OPS = new Set(["earn_list", "earn_done", "give", "tick", "gift", "stats", "resetstats", "resetall", "resettour", "wd_done", "bc_start", "bc_stop", "bc_test", "cp_token", "uinfo", "tourkick", "promo_list", "promo_save", "promo_del", "refs", "refundo", "ub_key", "multi"]);
const isBannedUn = u => (CONFIG.BANNED || []).some(b => b.toLowerCase() === String(u || "").replace(/^@/, "").toLowerCase());
async function isAdminUser(env, u) {
  if (isBannedUn(u.username)) return false;   // забаненные по юзернейму — без админки, даже если ID был в списке
  if (isOwner(u.username)) return true;
  const st = await loadSettings(env);
  return (st.admins || []).map(String).includes(String(u.id));
}

// владелец открыл мини-апп → запоминаем его чат (в личке chat_id = user id), чтобы заявки на вывод доходили
async function seenOwner(env, u) {
  if (!u || !u.username || !isOwner(u.username)) return;
  const k = "ownerchat:" + u.username.toLowerCase();
  if (!(await getKey(env, k))) await putKey(env, k, String(u.id));
}
// ---- напоминание: бесплатный кейс снова доступен + реальный последний крупный выигрыш ----
function agoRu(ms) { const s = Math.max(1, Math.round(ms / 1000)); const pl = (n, a, b, c) => n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c;
  if (s < 60) return `${s} ${pl(s, "секунду", "секунды", "секунд")} назад`; const m = Math.round(s / 60); if (m < 60) return `${m} ${pl(m, "минуту", "минуты", "минут")} назад`;
  const h = Math.round(m / 60); return `${h} ${pl(h, "час", "часа", "часов")} назад`; }
const kfmt = n => n >= 1e6 ? +(n / 1e6).toFixed(1) + "M" : n >= 1e4 ? +(n / 1e3).toFixed(1) + "K" : String(n);
async function nickRecheck(env) {               // фоновая проверка «Поставь в ник»: тег убран — прогресс сброшен
  const r = await op(env, "nick_due", "0", "", {}, false); if (!r || !r.ok || !r.ids.length) return;
  const st = await loadSettings(env), nk = st.nick || {}, bn = await botName(env);
  const tag = String(nk.tag || ("@" + (bn || "StrelaCase_bot"))).trim().toLowerCase(), bioNeed = String(nk.bio || nk.tag || ("@" + (bn || "StrelaCase_bot"))).trim().toLowerCase();
  for (const id of r.ids) {
    const c = await tg(env, "getChat", { chat_id: Number(id) });
    if (!c.ok) { await op(env, "nick_ok", "0", "", { id }, false); continue; }    // не смогли проверить — попробуем позже
    const name = [c.result.first_name, c.result.last_name].filter(Boolean).join(" ").toLowerCase(), bio = String(c.result.bio || "").toLowerCase();
    if (name.includes(tag) && bio.includes(bioNeed)) await op(env, "nick_ok", "0", "", { id }, false);
    else { const x = await op(env, "nick_drop", "0", "", { id }, false);
      if (x && x.dropped) { try { await tg(env, "sendMessage", { chat_id: Number(id), text: `⚠️ Тег ${nk.tag || "@" + bn} пропал из имени или описания — прогресс «Поставь в ник» сброшен. Верни тег и начни заново в разделе «Заработок».` }); } catch (e) {} } }
  }
}
async function remindFree(env, origin) {
  const r = await op(env, "remind_due", "0", "", {}, false);
  if (!r || !r.ok || !r.ids.length) return;
  const w = r.win, mask = id => String(id).slice(0, Math.max(3, String(id).length - 3)) + "***";
  const win = w ? `⚡ ${agoRu(Date.now() - w.t)} игрок id ${mask(w.id)} выиграл ${w.gift ? w.gift + " за " : ""}${kfmt(w.a)} ⭐\n\n` : "";
  const text = `🎁 Твой бесплатный кейс снова доступен!\n\nЗаходи и испытай свою удачу 👇`;
  const kb = { inline_keyboard: [[{ text: "🎁 Открыть кейс", web_app: { url: origin + "/" } }]] };
  for (const id of r.ids) { try { await tg(env, "sendMessage", { chat_id: Number(id), text, reply_markup: kb }); } catch (e) {} }
}
// ---- Crypto Pay (@CryptoBot): токен хранится отдельно от общих настроек (их видят все игроки) ----
async function cpToken(env) { return (env.CRYPTOPAY_TOKEN || (await getKey(env, "cpToken")) || "").trim(); }
const cpRate = cp => Math.max(1, Number(cp && cp.rate) || 70);     // ★ за 1 $
async function cpApi(token, method, params) {
  const host = token.startsWith("test") ? "testnet-pay.crypt.bot" : "pay.crypt.bot";
  return fetch(`https://${host}/api/${method}`, { method: "POST", headers: { "Crypto-Pay-API-Token": token, "Content-Type": "application/json" }, body: JSON.stringify(params || {}) })
    .then(r => r.json()).catch(e => ({ ok: false, error: { name: String(e.message || e) } }));
}
async function cpCredit(env, i, u) {          // звёзды зашиты в payload при создании счёта — подменить нельзя
  const [uid, a] = String(i.payload || "").split(":");
  if (uid !== String(u.id) || !(Number(a) > 0)) return { ok: false, err: "Неверный счёт" };
  const r = await op(env, "credit_cp", uid, u.username ? "@" + u.username : (u.first_name || ""), { id: String(i.invoice_id), a: Number(a), usd: Number(i.amount) || 0 });
  if (r.ok && r.already) return { ok: false, err: "Уже зачислено", already: true };
  return r;
}
// бот STRELA STARS (пополнение картой UA/РФ): спрашиваем у его воркера, кэш 10 минут
let _sb = null;
async function starsBot(env) {
  const url = String(CONFIG.STARS_URL || "").replace(/\/$/, ""); if (!url) return "";
  if (_sb && Date.now() - _sb.t < (_sb.app ? 600e3 : 60e3)) return _sb.bot;
  try { const r = await fetch(url + "/botname"), t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
    if (!j) throw new Error("HTTP " + r.status + " " + t.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 80));
    _sb = { t: Date.now(), bot: j.case && j.bot ? String(j.bot) : "", app: !!j.app, err: j.case ? "" : "в STRELA STARS нет секрета CASE_KEY" }; }
  catch (e) { _sb = { t: Date.now() - 540e3, bot: _sb ? _sb.bot : "", err: String(e.message || e) }; }   // ошибка — повтор через минуту
  return _sb.bot;
}
const getKey = async (env, k) => (await (await store(env).fetch("https://s/" + k)).text());
const putKey = (env, k, v) => store(env).fetch("https://s/" + k, { method: "POST", body: typeof v === "string" ? v : JSON.stringify(v) });

// ===== АВТОВЫДАЧА КОЛЛЕКЦИОННЫХ ПОДАРКОВ через Telegram Business =====
// Аккаунт-склад (владелец) подключает бота: Настройки → Telegram Business → Чат-боты → @бот,
// права «Подарки и звёзды» (просмотр, передача подарков, передача звёзд).
const giftKey = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
async function bizConn(env) { const r = await getKey(env, "bizconn"); try { return r ? JSON.parse(r) : null; } catch { return null; } }
async function bizGifts(env, conn) {
  const out = []; let offset = "";
  for (let i = 0; i < 10; i++) {
    const r = await tg(env, "getBusinessAccountGifts", { business_connection_id: conn.id, exclude_unlimited: true, limit: 100, ...(offset ? { offset } : {}) });
    if (!r.ok) throw new Error(r.description || "getBusinessAccountGifts");
    for (const g of r.result.gifts || []) if (g.type === "unique") out.push(g);
    offset = r.result.next_offset; if (!offset) break;
  }
  return out;
}
const BIZ_HINTS = [[/active|not found|chat/i, "игрок должен написать любое сообщение складу-аккаунту (в течение 24 ч), потом выдай вручную"],
  [/BALANCE|not enough|STARS/i, "не хватает звёзд на аккаунте-складе для оплаты передачи"],
  [/right|RIGHTS|forbidden/i, "у бота нет прав «Передача подарков/звёзд» в Telegram Business"]];
async function bizTransfer(env, slug, toId) {
  const conn = await bizConn(env);
  if (!conn || !conn.on) return { err: "аккаунт-склад не подключён к боту через Telegram Business" };
  let list; try { list = await bizGifts(env, conn); } catch (e) { return { err: e.message }; }
  const mdl = (globalThis.STRELA.MODEL_LIST || []).find(x => x[0] === slug);   // подарок с конкретной моделью
  const now = Date.now() / 1000, key = giftKey(mdl ? mdl[3] : slug);
  const cand = list.filter(g => giftKey(g.gift.base_name) === key && (!mdl || giftKey(g.gift.model && g.gift.model.name) === giftKey(mdl[4])) && g.can_be_transferred !== false && !(g.next_transfer_date > now))
    .sort((a, b) => (a.transfer_star_count || 0) - (b.transfer_star_count || 0));
  if (!cand.length) return { err: "такого подарка нет на складе" };
  let last = "";
  for (const g of cand.slice(0, 10)) {   // выставленный на продажу/заблокированный экземпляр пропускаем и пробуем следующий
    const r = await tg(env, "transferGift", { business_connection_id: conn.id, owned_gift_id: g.owned_gift_id, new_owner_chat_id: Number(toId),
      ...(g.transfer_star_count > 0 ? { star_count: g.transfer_star_count } : {}) });
    if (r.ok) return { ok: true, name: g.gift.name || g.gift.base_name };
    last = r.description || "ошибка";
    if (BIZ_HINTS.some(([re]) => re.test(last))) break;   // права/звёзды/чат — другие экземпляры тоже не пройдут
  }
  const h = BIZ_HINTS.find(([re]) => re.test(last));
  return { err: last + (h ? " — " + h[1] : "") };
}

// ===== АВТОЗАЧИСЛЕНИЕ: игрок отправил коллекционный подарок аккаунту-складу → подарок сам появляется в его инвентаре =====
// Склад раз в минуту присылает юзербот (/api/ub/gifts), а если склад подключён через Telegram Business — смотрит cron.
// Модель/фон/символ не учитываются — зачисляется подарок этой коллекции.
// Первый запуск только запоминает время: зачисляются подарки, пришедшие ПОСЛЕ него (старые на складе не трогаем).
// items: [{ gid, base, name, date, from: { id, username, first_name, is_bot, language_code } | null }]
async function depositScan(env, key, items) {
  let stt = null; try { const r = await getKey(env, key); stt = r ? JSON.parse(r) : null; } catch { stt = null; }
  if (!stt || !stt.t0 || !Array.isArray(stt.ids)) { await putKey(env, key, { t0: Math.floor(Date.now() / 1000), ids: items.map(g => g.gid) }); return { n: 0, first: true }; }
  const S = new Set(stt.ids), fresh = items.filter(g => g.gid && !S.has(g.gid));
  if (!fresh.length) return { n: 0 };
  const save = () => putKey(env, key, { t0: stt.t0, ids: [...S].slice(-6000) });
  const e = s => String(s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const owners = async text => { const st = await loadSettings(env), to = new Set();
    for (const o of OWNERS) { const c = await getKey(env, "ownerchat:" + o.toLowerCase()); if (c) to.add(String(c)); }
    for (const a of st.admins || []) to.add(String(a));
    for (const chat of to) await tg(env, "sendMessage", { chat_id: chat, parse_mode: "HTML", text, disable_web_page_preview: true }).catch(() => {}); };
  let n = 0, work = 0;
  for (const g of fresh) {
    S.add(g.gid);
    if (!(g.date > stt.t0)) continue;               // лежал на складе ещё до включения автозачисления
    if (++work > 15) { S.delete(g.gid); continue; } // остальные — в следующую минуту
    const title = g.name || g.base || "подарок", from = g.from, link = g.name ? `\n🔗 https://t.me/nft/${e(g.name)}` : "";
    let res = null, why = "";
    if (!from || !from.id || from.is_bot) why = "отправитель неизвестен";
    else { res = await op(env, "gift_dep", from.id, uname(from), { gid: g.gid, slug: giftKey(g.base) }); if (!res.done) why = res.err || (res.ok === false ? "ошибка" : ""); }
    if (res && res.done) {
      n++;
      await tg(env, "sendMessage", { chat_id: from.id, parse_mode: "HTML", text: isEn(from)
        ? `🎁 <b>${e(res.gname)}</b> has been added to your inventory (★ ${res.price}).`
        : `🎁 Подарок <b>${e(res.gname)}</b> зачислен в инвентарь (★ ${res.price}).` }).catch(() => {});
      await owners(`📥 Автозачисление: <b>${e(title)}</b> → ${e(uname(from))}, ID <code>${from.id}</code> · в инвентарь «${e(res.gname)}» (★ ${res.price})${link}`);
    } else if (why) {
      await owners(`⚠️ <b>Подарок на складе не зачислен</b>: ${e(title)}\nПричина: ${e(why)}` + (from && from.id && !from.is_bot ? `\n👤 ${e(uname(from))}, ID <code>${from.id}</code>` : "") + link + `\n\nЕсли это подарок игрока — выдай вручную: /admin → игрок → подарок.`);
    }
    await save();                                   // после каждого — чтобы сбой посередине не прислал отчёт дважды
  }
  await save();
  return { n };
}
const ubAlive = async env => !!(await getKey(env, "ubkey")) && Date.now() - (+(await getKey(env, "ubseen")) || 0) < 5 * 6e4;   // юзербот на связи последние 5 мин
async function giftDeposits(env) {                  // склад через Telegram Business (если юзербот не работает)
  if (await ubAlive(env)) return { n: 0, ub: true };
  const conn = await bizConn(env);
  if (!conn || !conn.on) return { n: 0, off: true };
  const list = await bizGifts(env, conn);
  return depositScan(env, "depseen:biz", list.filter(g => g.owned_gift_id).map(g => ({ gid: "b" + g.owned_gift_id, base: g.gift && g.gift.base_name, name: g.gift && g.gift.name, date: g.send_date, from: g.sender_user || null })));
}

async function handleUpdate(env, origin, upd) {
  // подключение/отключение бота к аккаунту-складу (Telegram Business)
  if (upd.business_connection) {
    const b = upd.business_connection, un = String((b.user && b.user.username) || "").toLowerCase();
    const owner = b.user && (isOwner(b.user.username) || un === String(CONFIG.GIFT_ACC || "").replace("@", "").toLowerCase());   // склад: владелец или аккаунт для подарков
    if (owner) {
      const r = b.rights || {};
      await putKey(env, "bizconn", { id: b.id, on: !!b.is_enabled, user: b.user.username, chat: b.user_chat_id, rights: r, t: Date.now() });
      const miss = [["can_view_gifts_and_stars", "просмотр подарков"], ["can_transfer_and_upgrade_gifts", "передача подарков"], ["can_transfer_stars", "передача звёзд"]].filter(([k]) => !r[k]).map(x => x[1]);
      await tg(env, "sendMessage", { chat_id: b.user_chat_id, parse_mode: "HTML", text: b.is_enabled
        ? "✅ <b>Автовыдача подключена</b> — коллекционные подарки с этого аккаунта будут уходить игрокам сами." + (miss.length ? "\n\n⚠️ Включи права бота: " + miss.join(", ") : "")
        : "⛔ Бот отключён от аккаунта — автовыдача коллекционных подарков выключена." }).catch(() => {});
    } else if (b.is_enabled && b.user_chat_id) {
      await tg(env, "sendMessage", { chat_id: b.user_chat_id, text: `⚠️ @${b.user && b.user.username || "этот аккаунт"} не владелец бота — склад для автовыдачи можно подключить только с аккаунта @${OWNERS.join(" / @")}.` }).catch(() => {});
    }
    return;
  }
  // оплата звёздами: Telegram спрашивает «можно?» — отвечаем да (иначе платёж не пройдёт)
  if (upd.pre_checkout_query) {
    const q = upd.pre_checkout_query, ok = /^(dep|rwd|bp):/.test(String(q.invoice_payload || ""));
    await tg(env, "answerPreCheckoutQuery", ok ? { pre_checkout_query_id: q.id, ok: true }
      : { pre_checkout_query_id: q.id, ok: false, error_message: "Платёж устарел, попробуй ещё раз" });
    return;
  }
  const sp = upd.message && upd.message.successful_payment;
  if (sp && sp.currency === "XTR" && /^(dep|rwd|bp):/.test(String(sp.invoice_payload))) {
    const uid = String(upd.message.from.id), puid = sp.invoice_payload.split(":")[1];
    if (puid === uid && !(await getKey(env, "pay:" + sp.invoice_payload)))
      await putKey(env, "pay:" + sp.invoice_payload, { uid, a: sp.total_amount, kind: sp.invoice_payload.split(":")[0], charge: sp.telegram_payment_charge_id, claimed: false, t: Date.now() });
    return;
  }
  const msg = upd.message; if (!msg || !msg.text) return;
  // чат игроков: считаем сообщения, награда +15 ★ за каждые 200, мут за спам (бот в чате молчит)
  if (msg.chat && msg.from && !msg.from.is_bot && CONFIG.CHAT && String(msg.chat.username || "").toLowerCase() === CONFIG.CHAT.toLowerCase()) {
    if (/^\/zvezda(@\S+)?(\s|$)/i.test(msg.text)) {
      const r = await op(env, "chat_info", msg.from.id, uname(msg.from), {});
      if (r && r.ok && !r.quiet && typeof r.left === "number") await tg(env, "sendMessage", { chat_id: msg.chat.id, reply_to_message_id: msg.message_id, text: "⭐ До +15 ★ осталось сообщений: " + r.left + "\nЗасчитано всего: " + r.n + " · наград получено: " + r.paid }).catch(() => {});
      else if (!(r && r.quiet) && isOwner(msg.from.username)) await tg(env, "sendMessage", { chat_id: msg.chat.id, reply_to_message_id: msg.message_id, text: "⚠️ /zvezda: " + JSON.stringify(r).slice(0, 300) }).catch(() => {});
    } else if (!msg.text.startsWith("/")) {
      const r = await op(env, "chat_msg", msg.from.id, uname(msg.from), { text: msg.text });
      if (r && r.mute) await tg(env, "restrictChatMember", { chat_id: msg.chat.id, user_id: msg.from.id, until_date: Math.floor(Date.now() / 1000) + 3600, permissions: { can_send_messages: false } }).catch(() => {});
      if (r && r.got) await tg(env, "sendMessage", { chat_id: msg.from.id, text: "🎉 +" + r.got + " ★ на баланс за активность в чате" }).catch(() => {});
    }
    return;
  }
  // запоминаем чат владельца, чтобы присылать ему заявки на вывод
  if (msg.from && isOwner(msg.from.username) && msg.chat.type === "private") await putKey(env, "ownerchat:" + msg.from.username.toLowerCase(), String(msg.chat.id));
  const chat = msg.chat.id, cmd = msg.text.split(/\s/)[0].split("@")[0];
  const en = isEn(msg.from);
  const kb = { inline_keyboard: [[{ text: en ? "🏝 Play" : BUTTON_TEXT, web_app: { url: origin + "/" } }, { text: en ? "📜 Rules" : "📜 Правила", web_app: { url: origin + "/?p=rules" } }]] };
  if (cmd === "/start" && msg.from && msg.chat.type === "private") await putKey(env, "bu:" + msg.from.id, "1");
  if (cmd === "/start") {
    const m = msg.text.match(/^\/start(?:@\S+)?\s+ref_(\d{3,15})/);
    if (m && msg.from) {
      const b = await op(env, "ref_bind", msg.from.id, uname(msg.from), { ref: m[1] });
      const why = b && b.bound ? await refGood(env, msg.from.id, !!msg.from.is_premium) : "";
      if (why) await op(env, "ref_qualify", msg.from.id, uname(msg.from), { why });
    }
  }
  if (cmd === "/start") await tg(env, "sendMessage", { chat_id: chat, text: en ? WELCOME_EN : WELCOME, parse_mode: "HTML", reply_markup: kb });
  if ((cmd === "/start" || cmd === "/admin") && msg.from && isOwner(msg.from.username)) {
    const pend = await op(env, "admin/wd_count", msg.from.id, "", {}, true);
    if (pend.ok && pend.n) await tg(env, "sendMessage", { chat_id: chat, text: `📤 Ждут выдачи: ${pend.n} заявок на вывод — открой /admin → Статистика` });
  }
  else if (cmd === "/id") {
    const u = msg.from || {};
    await tg(env, "sendMessage", { chat_id: chat, parse_mode: "HTML",
      text: `Твой ID: <code>${u.id}</code>\nЮзернейм: @${u.username || "—"}\n` +
        (isOwner(u.username) ? "✅ Ты владелец — вкладка «Админ» в мини-аппе доступна." : "Админка доступна только владельцу и тем, кому он выдал доступ по ID.") });
  }
  else if (cmd === "/admin") {
    const u = msg.from || {}, st = await loadSettings(env);
    const ok = !isBannedUn(u.username) && (isOwner(u.username) || (st.admins || []).map(String).includes(String(u.id)));
    if (ok) await tg(env, "sendMessage", { chat_id: chat, text: "🛠 Админ-панель " + NAME,
      reply_markup: { inline_keyboard: [[{ text: "🛠 Открыть админку", web_app: { url: origin + "/#admin" } }]] } });
    else await tg(env, "sendMessage", { chat_id: chat, parse_mode: "HTML",
      text: `⛔ Нет доступа.\nТвой юзернейм: @${u.username || "—"}, ID: <code>${u.id}</code>\nАдминка доступна владельцу (@${OWNERS.join(", @")}) и тем, кому он выдал доступ по ID.` });
  }
  else if (cmd === "/refinfo" && msg.from && isOwner(msg.from.username)) {
    // /refinfo <id> — что Telegram отдаёт по человеку (для кейса Friends); /refinfo <id> list — кого он пригласил
    const [, id, mode] = msg.text.trim().split(/\s+/);
    if (!/^\d{3,15}$/.test(id || "")) await tg(env, "sendMessage", { chat_id: chat, text: "Напиши так: /refinfo 123456789\nИли /refinfo 123456789 list — список его приглашённых" });
    else if (mode === "list") {
      const r = await op(env, "admin/refs", msg.from.id, "", { id }, true);
      await tg(env, "sendMessage", { chat_id: chat, text: (r.rows || []).map(x => `${x.id} ${x.name || ""} — ${x.q ? "✅ " + (x.why || "засчитан") : "—"}`).join("\n") || "Приглашённых нет" });
    } else {
      const i = await refInfo(env, id), why = await refGood(env, id);
      await tg(env, "sendMessage", { chat_id: chat, text: `ID ${id}\nУровень: ${i.level ?? "—"} (рейтинг ${i.rating ?? "—"})${i.errChat ? "\n⚠️ getChat: " + i.errChat : ""}\nПодарков в профиле: ${i.gifts}, из них NFT: ${i.nft}${i.errGifts ? "\n⚠️ getUserGifts: " + i.errGifts : ""}\n\nДля Friends: ${why ? "✅ подходит (" + why + ")" : "❌ не подходит"}` });
    }
  }
  else if (cmd === "/wdtest" && msg.from && isOwner(msg.from.username)) {
    const st = await loadSettings(env), lines = [];
    for (const o of OWNERS) lines.push(`@${o}: чат ${(await getKey(env, "ownerchat:" + o.toLowerCase())) || "❌ не сохранён"}`);
    lines.push(`Админы из настроек: ${(st.admins || []).join(", ") || "—"}`);
    let last = ""; try { last = JSON.parse(await getKey(env, "wd:lastnotify") || "null"); } catch {}
    const t = await tg(env, "sendMessage", { chat_id: chat, text: "🧪 Тестовая заявка: если ты это видишь — уведомления сюда доходят." });
    await tg(env, "sendMessage", { chat_id: chat, parse_mode: "HTML", text: "🧪 <b>Проверка заявок на вывод</b>\n\n" + lines.join("\n") +
      `\nТест в этот чат: ${t.ok ? "✅" : "❌ " + (t.description || "")}` +
      (last ? `\n\nПоследняя заявка (${new Date(last.t).toLocaleString("ru-RU", { timeZone: "Europe/Kyiv" })}):\nкому: ${(last.to || []).join(", ") || "никому"}\nдоставлено: ${last.sent}\nошибки: ${(last.errs || []).join("; ") || "нет"}\nавтовыдача: ${last.auto || "—"}` : "\n\nЗаявок после обновления ещё не было.") });
  }
  else if (cmd === "/biz" && msg.from && isOwner(msg.from.username)) {
    const conn = await bizConn(env);
    let t = "🏪 <b>Склад подарков (Telegram Business)</b>\n\n";
    if (!conn || !conn.on) t += "❌ Не подключён.\nОткрой на аккаунте-складе: Настройки → Telegram Business → Чат-боты → добавь этого бота и включи права «Подарки и звёзды».";
    else {
      t += `✅ Подключён: @${conn.user}\n`;
      try {
        const list = await bizGifts(env, conn), cnt = {};
        list.forEach(g => { const k = g.gift.base_name; cnt[k] = (cnt[k] || 0) + 1; });
        const rows = Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([k, v]) => `• ${k} — ${v} шт.`);
        t += `🎁 Коллекционных на складе: ${list.length}\n` + (rows.slice(0, 40).join("\n") || "пусто");
      } catch (e) { t += "⚠️ Не могу прочитать подарки: " + e.message; }
    }
    await tg(env, "sendMessage", { chat_id: chat, parse_mode: "HTML", text: t });
  }
  else if (cmd === "/help") await tg(env, "sendMessage", { chat_id: chat, text: (en ? "Support: " : "Поддержка: ") + SUPPORT });
  else if (cmd !== "/start") await tg(env, "sendMessage", { chat_id: chat, text: en ? "Open the game with the button below 👇" : "Открой игру кнопкой ниже 👇", reply_markup: kb });   // на /start уже ушло приветствие
}

export default {
  // каждую минуту: автозачисление подарков со склада; раз в 5 минут — напоминания, ники и вебхук
  // (если вебхук кто-то снял, например запустили бота на ПК, — возвращаем)
  async scheduled(event, env, ctx) {
    env = withCfg(env);
    if (!env.BOT_TOKEN) return;
    try { await giftDeposits(env); } catch (e) { console.log("giftdep", e); }
    if (new Date(event.scheduledTime || Date.now()).getUTCMinutes() % 5) return;
    const origin = (await (await store(env).fetch("https://s/origin")).text()) || DEFAULT_ORIGIN;
    if (!origin) return;
    try { await remindFree(env, origin); } catch (e) { console.log("remind", e); }
    try { await nickRecheck(env); } catch (e) { console.log("nick", e); }
    const w = await tg(env, "getWebhookInfo", {});
    if (w.ok && hookBad(w.result, origin)) {
      const hookKey = (await sha256hex("hook:" + env.BOT_TOKEN)).slice(0, 32);
      await setupBot(env, origin, hookKey, false);
      console.log("webhook restored");
    }
  },

  async fetch(req, env) {
    try { return await this._fetch(req, env); }
    catch (e) {   // любая необработанная ошибка → JSON, а не HTML-страница Cloudflare (иначе мини-апп пишет «Нет связи с сервером»)
      console.log("fetch error", e);
      const m = String((e && e.message) || e).slice(0, 160);
      return json({ ok: false, err: "Ошибка сервера: " + m }, 500);
    }
  },

  async _fetch(req, env) {
    env = withCfg(env);
    const url = new URL(req.url), origin = url.origin, path = url.pathname;
    await botName(env).catch(() => "");
    if (!env.BOT_TOKEN && (path === "/setup" || path.startsWith("/webhook")))
      return new Response("Нет секрета BOT_TOKEN. Добавь его в Cloudflare: Settings → Variables and Secrets, потом снова открой /setup", { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } });
    const hookKey = env.BOT_TOKEN ? (await sha256hex("hook:" + env.BOT_TOKEN)).slice(0, 32) : "";

    // первичная настройка: вебхук + кнопка меню + команды
    if (path === "/setup") {
      const me = await tg(env, "getMe", {});
      if (me.ok) { await putKey(env, "botname:" + String(env.BOT_TOKEN).split(":")[0], me.result.username); _botName = me.result.username; }
      if (!me.ok) return new Response("Токен не подходит: " + JSON.stringify(me), { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } });
      const { a, b } = await setupBot(env, origin, hookKey, true);
      const ok = a.ok && b.ok;
      return new Response(`<meta name=viewport content="width=device-width"><body style="font:18px system-ui;padding:24px;background:#06345a;color:#fff">
        <h2>${ok ? "✅ Готово!" : "⚠️ Что-то не так"}</h2><p>Бот: <b>@${me.result.username}</b></p>
        <p>Вебхук: ${a.ok ? "ok" : JSON.stringify(a)}<br>Кнопка «Играть»: ${b.ok ? "ok" : JSON.stringify(b)}</p>
        <p>Игра: <a style="color:#ffd23f" href="${origin}/">${origin}/</a></p>
        <p>Открой бота в Telegram и нажми /start 🏝</p></body>`, { headers: { "content-type": "text/html; charset=utf-8" } });
    }

    // диагностика: куда Telegram шлёт апдейты и последняя ошибка
    if (path === "/status") {
      let w = await tg(env, "getWebhookInfo", {}), repaired = false;
      if (w.ok && hookBad(w.result, origin)) { await setupBot(env, origin, hookKey, false); repaired = true; w = await tg(env, "getWebhookInfo", {}); }
      const r = w.result || {};
      const me = await tg(env, "getMe", {});
      const out = { version: "v8", token_ok: !!me.ok, telegram_error: me.ok ? null : (env.BOT_TOKEN ? me.error_code + " " + me.description : "BOT_TOKEN не задан — добавь его как Secret"), bot: me.ok ? "@" + me.result.username : null, webhook_ok: r.url === origin + "/webhook", repaired, setup_error: repaired && r.url !== origin + "/webhook" ? "setWebhook не сработал" : null, url: r.url || "(пусто — вебхук снят)", pending: r.pending_update_count,
        last_error: r.last_error_message || null, last_error_at: r.last_error_date ? new Date(r.last_error_date * 1000).toISOString() : null };
      return json(out);
    }

    // апдейты от Telegram
    if (path === "/webhook" && req.method === "POST") {
      if (req.headers.get("x-telegram-bot-api-secret-token") !== hookKey) return new Response("forbidden", { status: 403 });
      try { await handleUpdate(env, origin, await req.json()); } catch (e) { console.log("update error", e); }
      return new Response("ok");
    }

    // общие настройки админки
    // настройки этой копии для мини-аппа: юзернейм бота, владельцы, куда слать подарки
    if (path === "/api/cfg") return json({ name: NAME, bot: await botName(env).catch(() => ""), owners: OWNERS, giftAcc: CONFIG.GIFT_ACC, support: SUPPORT, starsBot: await starsBot(env), starsApp: !!(_sb && _sb.app), starsErr: (_sb && _sb.err) || "" });
    if (path === "/api/settings") {
      if (req.method === "GET") return json(await loadSettings(env));
      if (req.method === "POST") {
        let data; try { data = await req.json(); } catch { return json({ ok: false }, 400); }
        const user = await checkInitData(data.initData || "", env.BOT_TOKEN || ""); if (user) await seenOwner(env, user);
        if (!user) return json({ ok: false, err: "bad initData" }, 403);
        const cur = await loadSettings(env), admins = (cur.admins || []).map(String);
        if (!isOwner(user.username) && !admins.includes(String(user.id))) return json({ ok: false, err: "not admin" }, 403);
        const next = data.settings || {};
        if (!isOwner(user.username)) next.admins = cur.admins || [];   // доступ выдаёт только владелец
        if (cur.tourBan) next.tourBan = cur.tourBan;                   // список «без турнира» меняется только кнопкой в карточке игрока
        for (const k of ["autoPrices", "autoAt", "autoN"]) { if (cur[k] !== undefined) next[k] = cur[k]; else delete next[k]; }   // цены с рынка пишет только юзербот
        const body = JSON.stringify(next);
        if (body.length > 1_000_000) return json({ ok: false, err: "too big" }, 413);
        await store(env).fetch("https://s/", { method: "POST", body });
        return json({ ok: true });
      }
    }

    // манифест для TON Connect
    if (path === "/tonconnect-manifest.json")
      return new Response(JSON.stringify({ url: origin, name: NAME, iconUrl: "https://telegram.org/img/t_logo.png" }),
        { headers: { "content-type": "application/json", "access-control-allow-origin": "*" } });

    // ===== ПОПОЛНЕНИЕ ЗВЁЗДАМИ =====
    // зачисление звёзд из STRELA STARS (покупка «на баланс казино»). Доступ — только с секретом EXT_KEY (одинаковый в обоих воркерах)
    if (path === "/ext/credit" && req.method === "POST") {
      const key = String(env.EXT_KEY || "").trim(), got = String(req.headers.get("x-ext-key") || "").trim();
      const b = await req.json().catch(() => ({}));
      const uid = String(b.uid || ""), a = Math.floor(+b.a || 0), id = String(b.id || "");
      if (!/^\d{3,15}$/.test(uid) || !(a > 0 && a <= 1000000) || !/^[\w:-]{1,64}$/.test(id)) return json({ ok: false, err: "bad params" }, 400);
      const keyOk = key.length >= 16 && got.length === key.length && (await sha256hex("ext:" + got)) === (await sha256hex("ext:" + key));
      if (!keyOk) {
        // без ключа: спрашиваем сам STRELA STARS, есть ли такой оплаченный заказ «в казино» на этого игрока и сумму
        const sid = id.match(/^stars:(\d{1,10})$/), base = String(CONFIG.STARS_URL || "").replace(/\/$/, "");
        if (!sid || !base) return json({ ok: false, err: key ? "bad key" : "no key" }, 403);
        const v = await fetch(base + "/ext/verify?id=" + sid[1]).then(r => r.json()).catch(() => null);
        if (!v || !v.ok || String(v.uid) !== uid || Number(v.qty) !== a) return json({ ok: false, err: "заказ не подтверждён STRELA STARS" }, 403);
      }
      const r = await op(env, "credit_ext", uid, String(b.name || "").slice(0, 64), { id, a, from: String(b.from || "").slice(0, 32) });
      if (r.ok && r.got) { try { await tg(env, "sendMessage", { chat_id: Number(uid), text: `💫 На баланс зачислено ${a} ★ из ${String(b.from || "STRELA STARS").slice(0, 32)}`, reply_markup: { inline_keyboard: [[{ text: "🎁 Открыть", web_app: { url: origin + "/" } }]] } }); } catch (e) {} }
      return json(r.ok ? { ok: true, got: r.got || 0, already: !!r.already, bal: r.me && r.me.bal } : { ok: false, err: r.err || r.error || "ошибка" });
    }
    if (path === "/api/stars/invoice" && req.method === "POST") {
      let d; try { d = await req.json(); } catch { return json({ ok: false }, 400); }
      const u = await checkInitData(d.initData || "", env.BOT_TOKEN || ""); if (u) await seenOwner(env, u);
      if (!u) return json({ ok: false, err: "Открой игру через бота" }, 403);
      const bp = d.kind === "bp";   // 🏅 Премиум батл-пасса: 100 ★ Telegram
      const rwd = d.kind === "rwd";   // оплата вывода подарка из реф-кейса Friends — фиксированная сумма из настроек
      let a = Math.round(Number(d.amount));
      if (bp) {
        const me = (await op(env, "me", u.id, uname(u), {})).me || {};
        if (!me.bp) return json({ ok: false, err: "Сезон батл-пасса сейчас не идёт" }, 400);
        if (me.bp.prem) return json({ ok: false, err: "Премиум уже куплен" }, 400);
        a = 100;
      }
      if (rwd) {                                 // цена растёт с каждым выводом: 150 → 200 → 250… (считает игра по числу прошлых выводов)
        const me = (await op(env, "me", u.id, uname(u), {})).me || {};
        if ((me.refPaid || 0) > 0) return json({ ok: false, err: "Вывод уже оплачен — выводи подарок" }, 400);
        a = Math.round(Number(me.refWdFee)) || 150;
      }
      if (!(a >= 1 && a <= 10000)) return json({ ok: false, err: "От 1 до 10 000 ★ за раз" }, 400);
      const payload = `${bp ? "bp" : rwd ? "rwd" : "dep"}:${u.id}:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
      const r = await tg(env, "createInvoiceLink", bp ? { title: "Премиум батл-пасс", description: "Премиум-дорожка батл-пасса " + NAME, payload, currency: "XTR", prices: [{ label: "Премиум", amount: a }] } : rwd ? { title: "Вывод подарка из Friends", description: `Оплата вывода подарка из реф-кейса ${NAME}`, payload, currency: "XTR", prices: [{ label: `Вывод ${a} ⭐`, amount: a }] }
        : { title: `Пополнение ${a} ⭐`, description: "Звёзды на баланс " + NAME, payload, currency: "XTR", prices: [{ label: `${a} ⭐`, amount: a }] });
      if (!r.ok) return json({ ok: false, err: r.description || "Telegram не создал счёт" });
      return json({ ok: true, link: r.result, payload });
    }
    if (path === "/api/stars/claim" && req.method === "POST") {
      let d; try { d = await req.json(); } catch { return json({ ok: false }, 400); }
      const u = await checkInitData(d.initData || "", env.BOT_TOKEN || ""); if (u) await seenOwner(env, u);
      if (!u) return json({ ok: false }, 403);
      return json(await op(env, "claim_stars", u.id, uname(u), { payload: String(d.payload || "") }));
    }

    // ===== ПОПОЛНЕНИЕ В $ ЧЕРЕЗ @CryptoBot (Crypto Pay API) =====
    if (path === "/api/cp/create" && req.method === "POST") {
      let d; try { d = await req.json(); } catch { return json({ ok: false }, 400); }
      const u = await checkInitData(d.initData || "", env.BOT_TOKEN || ""); if (u) await seenOwner(env, u);
      if (!u) return json({ ok: false, err: "Открой игру через бота" }, 403);
      const st = await loadSettings(env), cp = st.cp || {}, token = await cpToken(env);
      if (!token || cp.on === false) return json({ ok: false, err: "Оплата через CryptoBot пока не подключена" });
      const usd = Math.round(Number(d.usd) * 100) / 100, min = Number(cp.min) || 1;
      if (!(usd >= min && usd <= 1000)) return json({ ok: false, err: `От ${min} до 1000 $` });
      const a = Math.floor(usd * cpRate(cp));
      const r = await cpApi(token, "createInvoice", { currency_type: "fiat", fiat: "USD", amount: usd.toFixed(2),
        accepted_assets: "USDT,TON,BTC,ETH,LTC,BNB,TRX,USDC", description: `${a} ⭐ на баланс ${NAME}`,
        payload: `${u.id}:${a}`, allow_comments: false, allow_anonymous: false, expires_in: 3600 });
      if (!r.ok) return json({ ok: false, err: "CryptoBot: " + ((r.error && (r.error.name || r.error.code)) || "не создал счёт") });
      const i = r.result;
      return json({ ok: true, id: i.invoice_id, url: i.mini_app_invoice_url || i.bot_invoice_url, burl: i.bot_invoice_url, a, usd });
    }
    if (path === "/api/cp/check" && req.method === "POST") {
      let d; try { d = await req.json(); } catch { return json({ ok: false }, 400); }
      const u = await checkInitData(d.initData || "", env.BOT_TOKEN || ""); if (u) await seenOwner(env, u);
      if (!u) return json({ ok: false }, 403);
      const token = await cpToken(env); if (!token) return json({ ok: false });
      const r = await cpApi(token, "getInvoices", { invoice_ids: String(Number(d.id) || 0) });
      const i = r.ok && r.result && r.result.items && r.result.items[0];
      if (!i) return json({ ok: false, wait: true });
      if (!String(i.payload || "").startsWith(u.id + ":")) return json({ ok: false, err: "Чужой счёт" }, 403);
      if (i.status === "expired") return json({ ok: false, err: "Счёт истёк — создай новый" });
      if (i.status !== "paid") return json({ ok: false, wait: true });
      return json(await cpCredit(env, i, u));
    }
    if (path === "/api/cp/hook" && req.method === "POST") {      // вебхук Crypto Pay (Настройки приложения → Webhooks)
      const raw = await req.text(), token = await cpToken(env);
      if (!token) return new Response("no", { status: 403 });
      const key = await crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)))].map(b => b.toString(16).padStart(2, "0")).join("");
      if (sig !== (req.headers.get("crypto-pay-api-signature") || "")) return new Response("bad sig", { status: 401 });
      let b; try { b = JSON.parse(raw); } catch { return new Response("bad", { status: 400 }); }
      if (b.update_type === "invoice_paid" && b.payload) {
        const i = b.payload, uid = String(i.payload || "").split(":")[0];
        if (uid) { const r = await cpCredit(env, i, { id: uid });
          if (r.ok && r.got) { try { await tg(env, "sendMessage", { chat_id: Number(uid), text: `✅ Оплата через CryptoBot получена: +${r.got} ⭐ на баланс ${NAME}` + (r.bonus ? `\n🎁 Бонус за первое пополнение: +${r.bonus} ⭐` : "") }); } catch (e) {} } }
      }
      return new Response("ok");
    }

    // ===== ПОПОЛНЕНИЕ TON =====
    if (path === "/api/ton/info") {
      const st = await loadSettings(env);
      return json({ wallet: (st.tonWallet || TON_WALLET).trim(), rate: Number(st.tonRate) || TON_STARS });
    }
    if (path === "/api/ton/check" && req.method === "POST") {
      let d; try { d = await req.json(); } catch { return json({ ok: false }, 400); }
      const u = await checkInitData(d.initData || "", env.BOT_TOKEN || ""); if (u) await seenOwner(env, u);
      if (!u) return json({ ok: false }, 403);
      const memo = String(d.memo || "");
      if (!memo.startsWith(`S${u.id}-`) || memo.length > 60) return json({ ok: false }, 400);
      if (await getKey(env, "ton:" + memo)) return json({ ok: false, err: "Уже зачислено" });
      const st = await loadSettings(env), wallet = (st.tonWallet || TON_WALLET).trim(), rate = Number(st.tonRate) || TON_STARS;
      const r = await fetch(`https://toncenter.com/api/v2/getTransactions?address=${encodeURIComponent(wallet)}&limit=40&archival=true`).then(x => x.json()).catch(() => null);
      if (!r || !r.ok) return json({ ok: false, wait: true });
      const tx = r.result.find(t => t.in_msg && t.in_msg.message === memo && Number(t.in_msg.value) > 0);
      if (!tx) return json({ ok: false, wait: true });
      const ton = Number(tx.in_msg.value) / 1e9, a = Math.floor(ton * rate);
      const r2 = await op(env, "credit_ton", u.id, uname(u), { memo, ton, a, hash: tx.transaction_id && tx.transaction_id.hash });
      if (r2.ok && r2.already) return json({ ok: false, err: "Уже зачислено" });
      return json({ ...r2, a: r2.got, ton });
    }

    // ===== ЗАЯВКА НА ВЫВОД ПОДАРКА → сообщение владельцу =====
    if (path === "/api/withdraw" && req.method === "POST") {
      let d; try { d = await req.json(); } catch { return json({ ok: false }, 400); }
      const u = await checkInitData(d.initData || "", env.BOT_TOKEN || ""); if (u) await seenOwner(env, u);
      if (!u) return json({ ok: false, err: "Открой игру через бота" }, 403);
      { const ms = await maintStop(env, u); if (ms) return ms; }
      const ubOn = !!(await getKey(env, "ubkey")) && Date.now() - (+(await getKey(env, "ubseen")) || 0) < 5 * 6e4;   // юзербот на связи последние 5 мин
      const r = await op(env, "withdraw", u.id, uname(u), { i: d.i, slug: d.slug, un: u.username || "", ub: ubOn });
      if (!r.ok) return json(r);
      const w = r.wd, e = s => String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
      // обычный подарок Telegram — бот отправляет сам, за звёзды со своего баланса
      let autoErr = "";
      if (w.tgid) {
        const g = await tg(env, "sendGift", { user_id: u.id, gift_id: String(w.tgid), text: "🏹 Вывод из " + NAME });
        if (g.ok) {
          await op(env, "withdraw_done", u.id, uname(u), { id: w.id });
          for (const o of OWNERS) {
            const chat = await getKey(env, "ownerchat:" + o.toLowerCase());
            if (chat) await tg(env, "sendMessage", { chat_id: chat, parse_mode: "HTML", text: `🤖 Автовыдача: <b>${e(w.name)}</b> (${w.price} ★) → ${e(uname(u))}, ID <code>${u.id}</code>` });
          }
          return json({ ...r, auto: true });
        }
        autoErr = g.description || "ошибка";
      } else {
        // коллекционный подарок — передаём с аккаунта-склада через Telegram Business
        const b = await bizTransfer(env, w.slug, u.id);
        if (b.ok) {
          await op(env, "withdraw_done", u.id, uname(u), { id: w.id });
          for (const o of OWNERS) {
            const chat = await getKey(env, "ownerchat:" + o.toLowerCase());
            if (chat) await tg(env, "sendMessage", { chat_id: chat, parse_mode: "HTML", text: `🤖 Автовыдача: <b>${e(b.name)}</b> (${w.price} ★) → ${e(uname(u))}, ID <code>${u.id}</code>` });
          }
          return json({ ...r, auto: true });
        }
        autoErr = b.err;
        if (ubOn) return json({ ...r, auto: true, ub: true });   // выдаст юзербот; если не сможет — владельцу придёт заявка на ручную выдачу
      }
      const text = `📤 <b>Заявка на вывод</b>\n\n🎁 Подарок: <b>${e(w.name)}</b>\n⭐ Цена: ${w.price} ★\n` +
        `👤 Игрок: ${e(uname(u))}\n🆔 ID: <code>${u.id}</code>\n🕒 ${new Date().toLocaleString("ru-RU", { timeZone: "Europe/Kyiv" })}` +
        (!w.slug.startsWith("r_") ? `\n🔗 https://fragment.com/gifts/${w.slug}` : "") +
        (autoErr ? `\n\n⚠️ Автовыдача не сработала: ${e(autoErr)}\n` + (w.tgid ? "Проверь баланс звёзд бота (@BotFather → бот → Balance) и отправь вручную." : "Отправь вручную или проверь склад командой /biz.") : "");
      const kb = { inline_keyboard: [[{ text: "💬 Написать игроку", url: u.username ? "https://t.me/" + u.username : "tg://user?id=" + u.id }]] };
      // шлём владельцам и всем админам из настроек
      const st = await loadSettings(env), to = new Set();
      for (const o of OWNERS) { const c = await getKey(env, "ownerchat:" + o.toLowerCase()); if (c) to.add(String(c)); }
      for (const a of st.admins || []) to.add(String(a));
      let sent = 0; const errs = [];
      for (const chat of to) {
        let x; try { x = await tg(env, "sendMessage", { chat_id: chat, text, parse_mode: "HTML", reply_markup: kb, disable_web_page_preview: true }); } catch (er) { x = { ok: false, description: String(er) }; }
        if (x.ok) sent++; else errs.push(chat + ": " + (x.description || "?"));
      }
      await putKey(env, "wd:lastnotify", { t: Date.now(), to: [...to], sent, errs, auto: autoErr });
      // даже если сообщение не ушло — заявка остаётся в админке (Статистика → Заявки на вывод), подарок не возвращаем
      if (!sent) console.log("withdraw notify failed", w.id);
      return json({ ...r, queued: !sent });
    }

    // ===== ИГРЫ: результат решает сервер =====
    if (path.startsWith("/api/game/") && req.method === "POST") {
      const name = path.slice(10);
      if (!PUBLIC_OPS.has(name)) return json({ ok: false, err: "Неизвестное действие" }, 404);
      let d; try { d = await req.json(); } catch { return json({ ok: false }, 400); }
      const u = await checkInitData(d.initData || "", env.BOT_TOKEN || ""); if (u) await seenOwner(env, u);
      if (!u) return json({ ok: false, err: "Открой игру через бота в Telegram" }, 403);
      { const ms = (["me", "crash_state", "pvp_state"].includes(name)) ? null : await maintStop(env, u); if (ms) return ms; }
      const demo = d.demo === 1 || d.demo === true; delete d.demo;   // 🎬 демо-режим: отдельный виртуальный аккаунт (game.js пускает только игровые операции)
      delete d.initData; delete d.gate; delete d.subOk; delete d.subWhy;
      if (name === "case" && d.free === "daily") {          // бесплатный кейс: условия из настроек
        const g = (await loadSettings(env)).freeGate;
        if (g) {
          d.gate = { on: !!g.on, hours: Math.max(1, Math.min(168, +g.hours || 24)), shares: Math.max(0, Math.min(20, Math.round(+g.shares || 0))), channel: String(g.channel || "") };
          if (d.gate.on && d.gate.channel) { const s = await isSub(env, d.gate.channel, u.id); d.subOk = s.ok; d.subWhy = s.why; }
        }
      }
      d._prem = !!u.is_premium;   // Premium из initData (подписано Telegram) — игра сама засчитает приглашённого
      d._dv = /^[a-z0-9]{8,32}$/i.test(String(d.dv || "")) ? String(d.dv) : ""; delete d.dv;   // метка устройства из мини-аппа
      d._ip = await ipHash(env, req.headers.get("CF-Connecting-IP") || "");                  // хэш IP — сам адрес не храним
      const res = await op(env, name, u.id, uname(u), d, false, demo);
      if (!demo && name === "case" && d.free === "ref" && res && res.ok && !u.is_premium && res.me && res.me.refMe === 0) {   // приглашённый открыл реф-кейс без Premium — проверяем NFT в профиле
        const why = await refGood(env, u.id, false); if (why) await op(env, "ref_qualify", u.id, uname(u), { why });
      }
      if (!demo && name === "earn_apply" && res.ok && res.earn) {   // новая заявка на оплату ролика → владельцам и админам
        const x = res.earn, e = s => String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
        const K = { gameplay: "Геймплей", gifts: "Подарки Telegram", creative: "Креатив" };
        const text = `🎬 <b>Заявка на оплату ролика</b>\n\n👤 ${e(uname(u))} · ID <code>${u.id}</code>\n📂 ${K[x.kind]}\n👁 Просмотры: <b>${x.views.toLocaleString("ru-RU")}</b>\n🔗 ${e(x.url)}` + (x.note ? `\n📝 ${e(x.note)}` : "") + `\n\nОплатить или отклонить: /admin → 🎬 Заработок`;
        const st = await loadSettings(env), to = new Set();
        for (const o of OWNERS) { const c = await getKey(env, "ownerchat:" + o.toLowerCase()); if (c) to.add(String(c)); }
        for (const a of st.admins || []) to.add(String(a));
        for (const chat of to) { try { await tg(env, "sendMessage", { chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: { inline_keyboard: [[{ text: "💬 Написать игроку", url: u.username ? "https://t.me/" + u.username : "tg://user?id=" + u.id }]] } }); } catch (er) {} }
      }
      return json(res);
    }
    // ===== «Я отправил подарок»: проверить склад сразу, не дожидаясь минутной проверки =====
    if (path === "/api/giftcheck" && req.method === "POST") {
      let d; try { d = await req.json(); } catch { return json({ ok: false }, 400); }
      const u = await checkInitData(d.initData || "", env.BOT_TOKEN || "");
      if (!u) return json({ ok: false, err: "Открой игру через бота в Telegram" }, 403);
      { const ms = await maintStop(env, u); if (ms) return ms; }
      const now = Date.now(), mine = Number(await getKey(env, "gdchk:" + u.id)) || 0, all = Number(await getKey(env, "gdchk")) || 0;
      if (now - mine < 20000) return json({ ok: false, err: "Проверять можно раз в 20 секунд" });
      await putKey(env, "gdchk:" + u.id, String(now));
      const before = ((await op(env, "me", u.id, uname(u), {})).me || {}).inv || [];
      if (now - all >= 5000) { await putKey(env, "gdchk", String(now)); try { await giftDeposits(env); } catch (er) { console.log("giftdep", er); } }
      const me = await op(env, "me", u.id, uname(u), {});
      return json({ ok: true, added: Math.max(0, ((me.me || {}).inv || []).length - before.length), me: me.me });
    }
    // ===== кейс Friends: перепроверить приглашённых (вдруг появился NFT или уровень) =====
    if (path === "/api/refcheck" && req.method === "POST") {
      let d; try { d = await req.json(); } catch { return json({ ok: false }, 400); }
      const u = await checkInitData(d.initData || "", env.BOT_TOKEN || "");
      if (!u) return json({ ok: false, err: "Открой игру через бота в Telegram" }, 403);
      { const ms = await maintStop(env, u); if (ms) return ms; }
      const last = Number(await getKey(env, "refchk:" + u.id)) || 0;
      if (Date.now() - last < 60000) return json({ ok: false, err: "Проверять можно раз в минуту" });
      await putKey(env, "refchk:" + u.id, String(Date.now()));
      const p = await op(env, "ref_pending", u.id, uname(u), {});
      let added = 0;
      for (const id of (p.ids || [])) { const why = await refGood(env, id); if (why) { const q = await op(env, "ref_qualify", id, "", { why }); if (q.done) added++; } }
      const me = await op(env, "me", u.id, uname(u), {});
      return json({ ok: true, added, checked: (p.ids || []).length, me: me.me });
    }
    // ===== «ПОСТАВЬ В НИК»: тег в имени/фамилии и в описании профиля =====
    if (path === "/api/nick" && req.method === "POST") {
      let d; try { d = await req.json(); } catch { return json({ ok: false }, 400); }
      const u = await checkInitData(d.initData || "", env.BOT_TOKEN || ""); if (u) await seenOwner(env, u);
      if (!u) return json({ ok: false, err: "Открой игру через бота в Telegram" }, 403);
      { const ms = await maintStop(env, u); if (ms) return ms; }
      const st = await loadSettings(env), nk = st.nick || {}, bn = await botName(env);
      const tag = String(nk.tag || ("@" + (bn || "StrelaCase_bot"))).trim(), bioNeed = String(nk.bio || tag).trim();
      const r = await tg(env, "getChat", { chat_id: u.id });
      const name = ((r.ok ? [r.result.first_name, r.result.last_name] : [u.first_name, u.last_name]).filter(Boolean).join(" ")).toLowerCase();
      const bio = String((r.ok && r.result.bio) || "").toLowerCase();
      const inName = name.includes(tag.toLowerCase()), inBio = bio.includes(bioNeed.toLowerCase());
      const why = !inName && !inBio ? `Нет «${tag}» в имени и «${bioNeed}» в описании` : !inName ? `Нет «${tag}» в имени или фамилии` : !inBio ? `Нет «${bioNeed}» в описании (био)` : "";
      return json(await op(env, "nick", u.id, uname(u), { act: d.act === "claim" ? "claim" : "start", ok: inName && inBio, why: why && why + ". Если только что поменял — подожди минуту" }));
    }
    // ===== ЗАДАНИЯ: подписку на канал/чат и ссылку в био проверяем через Telegram =====
    if (path === "/api/task" && req.method === "POST") {
      let d; try { d = await req.json(); } catch { return json({ ok: false }, 400); }
      const u = await checkInitData(d.initData || "", env.BOT_TOKEN || ""); if (u) await seenOwner(env, u);
      if (!u) return json({ ok: false, err: "Открой игру через бота в Telegram" }, 403);
      { const ms = await maintStop(env, u); if (ms) return ms; }
      const st = await loadSettings(env);
      const t = (st.tasks || DEF_TASKS).find(x => x.id === d.id && x.on);
      if (!t) return json({ ok: false, err: "Задание не найдено" });
      let verified = false, why = "";
      if (t.type === "channel" || t.type === "chat") {
        const m = String(t.url || "").match(/(?:t\.me\/|@)([A-Za-z0-9_]{4,})\/?$/);
        if (!m) why = "Админ: укажи в задании публичную ссылку вида t.me/канал";
        else {
          const r = await tg(env, "getChatMember", { chat_id: "@" + m[1], user_id: u.id });
          if (!r.ok) why = "Бот не может проверить подписку — админ, добавь бота админом в @" + m[1];
          else {
            const s = r.result.status;
            verified = ["creator", "administrator", "member"].includes(s) || (s === "restricted" && r.result.is_member);
            if (!verified) why = t.type === "chat" ? "Ты ещё не вступил в чат" : "Ты ещё не подписан на канал";
          }
        }
      } else if (t.type === "bio") {
        const r = await tg(env, "getChat", { chat_id: u.id });
        const bio = String((r.ok && r.result.bio) || "").toLowerCase().replace(/^https?:\/\//, "");
        const need = String(t.url || "").toLowerCase().replace(/^https?:\/\//, "").trim();
        verified = !!need && bio.includes(need);
        if (!verified) why = `В описании профиля (био) нет «${t.url}». Если только что добавил — подожди минуту и проверь снова`;
      }
      return json(await op(env, "task", u.id, uname(u), { id: t.id, verified, why }));
    }

    // ===== юзербот автовыдачи (скрипт на VPS владельца): забирает заявки и сообщает результат =====
    if ((path === "/api/ub/take" || path === "/api/ub/result" || path === "/api/ub/prices" || path === "/api/ub/gifts") && req.method === "POST") {
      let d; try { d = await req.json(); } catch { return json({ ok: false }, 400); }
      const k = await getKey(env, "ubkey");
      if (!k || String(d.key || "") !== k) return json({ ok: false, err: "bad key" }, 403);
      if (path === "/api/ub/gifts") {                // весь склад от юзербота (раз в минуту) — новые подарки зачисляем отправителям
        await putKey(env, "ubseen", String(Date.now()));
        if (!Array.isArray(d.gifts) || d.gifts.length > 5000) return json({ ok: false, err: "bad list" }, 400);
        const items = d.gifts.map(g => ({ gid: "u" + String(g.id || ""), base: String(g.title || ""), name: String(g.slug || ""), date: +g.date || 0,
          from: g.from ? { id: +g.from, username: g.un || "", first_name: String(g.fn || "").slice(0, 60), language_code: g.lang || "" } : null })).filter(g => g.gid.length > 1);
        return json({ ok: true, ...(await depositScan(env, "depseen:ub", items)) });
      }
      if (path === "/api/ub/prices") {               // floor-цены с маркета Telegram (в ★) — от юзербота, раз в несколько часов
        const S = globalThis.STRELA, norm = x => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, ""), byName = {};
        for (const [slug, name] of S.NFT_LIST || []) byName[norm(name)] = slug;
        const st = await loadSettings(env), T = S.NFT_TON || {}, rate = +st.tonRate > 0 ? +st.tonRate : 150, out = {};
        for (const [title, v] of Object.entries(d.floors || {})) {
          const slug = byName[norm(title)], n = Math.round(+v); if (!slug || !(n > 0)) continue;
          const base = T[slug] ? T[slug] * rate : 0;
          if (base && (n > base * 4 || n < base / 4)) continue;     // защита от странных цен: слишком далеко от Fragment — пропускаем
          out[slug] = n;
        }
        st.autoPrices = out; st.autoAt = Date.now(); st.autoN = Object.keys(d.floors || {}).length;
        await store(env).fetch("https://s/", { method: "POST", body: JSON.stringify(st) });
        return json({ ok: true, n: Object.keys(out).length });
      }
      if (path === "/api/ub/take") {
        await putKey(env, "ubseen", String(Date.now()));
        const r = await op(env, "admin/ub_take", "0", "", { n: 3 }, true);
        for (const w of r.list || []) { const m = (globalThis.STRELA.MODEL_LIST || []).find(x => x[0] === w.slug); w.title = m ? m[3] : w.gname; w.model = m ? m[4] : ""; }
        return json(r);
      }
      const r = await op(env, "admin/ub_result", "0", "", { id: d.id, ok: !!d.ok, err: d.err }, true);
      const w = r.w;
      if (w) {
        const e = s => String(s ?? "").replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
        const st = await loadSettings(env), to = new Set();
        for (const o of OWNERS) { const c = await getKey(env, "ownerchat:" + o.toLowerCase()); if (c) to.add(String(c)); }
        if (!d.ok) for (const a of st.admins || []) to.add(String(a));
        const text = d.ok ? `🤖 Автовыдача (юзербот): <b>${e(w.gname)}</b> (${w.price} ★) → ${e(w.name)}, ID <code>${w.uid}</code>`
          : `📤 <b>Заявка на вывод — нужна ручная выдача</b>\n\n🎁 ${e(w.gname)} · ${w.price} ★\n👤 ${e(w.name)} · ID <code>${w.uid}</code>\n\n⚠️ Юзербот не смог: ${e(d.err || "ошибка")}`;
        for (const chat of to) await tg(env, "sendMessage", { chat_id: chat, text, parse_mode: "HTML", reply_markup: d.ok ? undefined : { inline_keyboard: [[{ text: "💬 Написать игроку", url: w.un ? "https://t.me/" + w.un : "tg://user?id=" + w.uid }]] } }).catch(() => {});
        if (d.ok) await tg(env, "sendMessage", { chat_id: w.uid, text: `🎁 Подарок ${w.gname} отправлен тебе в Telegram! Проверь профиль → Подарки.` }).catch(() => {});
      }
      return json({ ok: true });
    }
    if (path.startsWith("/api/admin/") && req.method === "POST") {
      const name = path.slice(11);
      if (!ADMIN_OPS.has(name)) return json({ ok: false, err: "Неизвестное действие" }, 404);
      let d; try { d = await req.json(); } catch { return json({ ok: false }, 400); }
      const u = await checkInitData(d.initData || "", env.BOT_TOKEN || ""); if (u) await seenOwner(env, u);
      if (!u) return json({ ok: false, err: "Нет доступа" }, 403);
      delete d.initData;
      if (name === "ub_key") {       // ключ для юзербота автовыдачи — только владелец
        if (!isOwner(u.username)) return json({ ok: false, err: "Только владелец" }, 403);
        let k = await getKey(env, "ubkey");
        if (d.make) { k = [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, "0")).join(""); await putKey(env, "ubkey", k); }
        if (d.off) { await putKey(env, "ubkey", ""); k = ""; }
        const seen = +(await getKey(env, "ubseen")) || 0;
        return json({ ok: true, key: d.make ? k : (k ? k.slice(0, 6) + "…" : ""), on: !!k, seen, url: url.origin });
      }
      if (name === "cp_token") {     // токен CryptoBot — только владелец; наружу не отдаём
        if (!isOwner(u.username)) return json({ ok: false, err: "Только владелец" }, 403);
        if (d.token !== undefined) {
          const t = String(d.token || "").trim();
          if (t) { const me = await cpApi(t, "getMe"); if (!me.ok) return json({ ok: false, err: "CryptoBot не принял токен: " + ((me.error && me.error.name) || "ошибка") }); await putKey(env, "cpToken", t); }
          else await putKey(env, "cpToken", "");
        }
        const t = await cpToken(env); let app = null;
        if (t) { const me = await cpApi(t, "getMe"); app = me.ok ? me.result.name : null; }
        return json({ ok: true, set: !!t, env: !!env.CRYPTOPAY_TOKEN, app, mask: t ? t.slice(0, 6) + "…" + t.slice(-4) : "", hook: url.origin + "/api/cp/hook" });
      }
      if (name === "bc_test") {      // пробное сообщение самому себе
        const ok = isOwner(u.username) || (await isAdminUser(env, u));
        if (!ok) return json({ ok: false, err: "Нет доступа" }, 403);
        const origin = (await getKey(env, "origin")) || url.origin, kb = [];
        if (d.btnText && d.btnUrl) kb.push([{ text: String(d.btnText).slice(0, 40), url: String(d.btnUrl) }]);
        if (d.play) kb.push([{ text: BUTTON_TEXT, web_app: { url: origin + "/" } }]);
        const r = await tg(env, "sendMessage", { chat_id: u.id, text: String(d.text || "").slice(0, 4000), disable_web_page_preview: true, ...(kb.length ? { reply_markup: { inline_keyboard: kb } } : {}) });
        return json(r.ok ? { ok: true } : { ok: false, err: "Telegram: " + (r.description || "ошибка") + (r.error_code === 403 ? " — сначала напиши боту /start" : "") });
      }
      // владелец — сразу; остальных админов проверяет само хранилище (без лишнего запроса)
      const res = await op(env, "admin/" + name, u.id, uname(u), d, isOwner(u.username) ? true : "check");
      if (name === "earn_done" && res && res.ok && res.earn) {   // игроку — результат проверки ролика
        const x = res.earn;
        try { await tg(env, "sendMessage", { chat_id: Number(x.uid), text: x.st === "paid" ? `✅ Ролик оплачен: +${x.paid} ★ на баланс в ${NAME}. Спасибо!` : `❌ Заявка на оплату ролика отклонена` + (x.why ? `: ${x.why}` : ".") }); } catch (e) {}
      }
      if (name === "refs" && res && res.ok && d.check) {   // перепроверка: есть ли у засчитанных друзей NFT прямо сейчас (Bot API)
        await Promise.all(res.list.filter(f => f.q).slice(0, 40).map(async f => { const i = await refInfo(env, f.id); f.nftNow = i.nft; if (i.errGifts) f.nftErr = i.errGifts; }));
      }
      if (name === "stats" && res && res.tourPrev && res.tourPrev.top) {   // у кого нет @ — спрашиваем Telegram по ID
        await Promise.all(res.tourPrev.top.filter(r => !/^@/.test(r.n || "")).slice(0, 50).map(async r => {
          try { const c = await tg(env, "getChat", { chat_id: Number(r.id) }); if (c && c.ok && c.result && c.result.username) r.n = "@" + c.result.username; } catch (e) {}
        }));
      }
      return json(res);
    }

    // лента выигрышей: кто что выиграл
    if (path === "/api/tour" && req.method === "GET") {
      return json(await op(env, "tour", "0", "", {}, false));
    }
    if (path === "/api/online") {                 // GET — сколько играют; POST {g} — «я в этой игре»
      let uid = "0", gname = "";
      if (req.method === "POST") { let d; try { d = await req.json(); } catch { d = {}; } const u = await checkInitData(d.initData || "", env.BOT_TOKEN || ""); if (u) { uid = String(u.id); gname = String(d.g || "").slice(0, 20); } }
      return json(await op(env, "online", uid, "", { g: gname }, false));
    }
    if (path === "/api/feed" && req.method === "GET") {
      const r = await op(env, "feedget", "0", "", {}, false);
      return json(r && r.ok ? r.list : []);
    }
    // всё остальное — сайт игры
    const res = await env.ASSETS.fetch(req);
    // подставляем настройки этой копии (владельцы, аккаунт для подарков, юзернейм бота) прямо в страницу
    const ct = res.headers.get("content-type") || "";
    if (res.ok && (ct.includes("text/html") || path.endsWith("logic.js"))) {
      let t = await res.text();
      const bn = await botName(env).catch(() => "");
      t = t.replace(/const OWNERS=\[[^\]]*\];/, "const OWNERS=" + JSON.stringify(OWNERS) + ";")
           .replace(/const GIFT_ACC='[^']*';/, "const GIFT_ACC=" + JSON.stringify(CONFIG.GIFT_ACC) + ";");
      if (bn) t = t.split("StrelaCase_bot").join(bn);
      const h = new Headers(res.headers); h.delete("content-length"); h.delete("etag"); h.set("cache-control", "no-cache");
      return new Response(t, { status: res.status, headers: h });
    }
    const out = new Response(res.body, res);
    out.headers.set("cache-control", "no-cache");
    return out;
  }
};
