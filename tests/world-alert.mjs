// The owner is told when one world's shops stop coming in (Zenith, Dec 22 2026, 5:58 AM Eastern: nothing said so).
// Made-up rows only.   node --experimental-sqlite tests/world-alert.mjs [REPO_ROOT]      exit 0 only if every case holds
import { DatabaseSync } from "node:sqlite"; import { pathToFileURL } from "node:url"; import path from "node:path";
const M = await import(pathToFileURL(path.resolve(process.argv[2] || new URL("..", import.meta.url).pathname) + "/worker/src/index.js"));
const real = Date.now, MIN = 60e3, T0 = Date.UTC(2026, 11, 22, 10, 58); let T = T0, fails = 0; Date.now = () => T;
const is = (n, ok, x) => { console.log((ok ? "ok   " : "FAIL ") + n, x === undefined ? "" : "| " + x); if (!ok) fails++; };
globalThis.caches = { default: { match: async () => null, put: async () => {} } };

function world() {
  T = T0; const kv = new Map(), sq = new DatabaseSync(":memory:"), said = [];
  sq.exec("CREATE TABLE fast (h TEXT NOT NULL, k TEXT NOT NULL, posted INTEGER NOT NULL, row TEXT NOT NULL, nm TEXT, PRIMARY KEY (h, k))");
  const mk = (s, a) => ({ bind: (...b) => mk(s, b), all: async () => { if (w.dbDown) throw new Error("down"); return { results: sq.prepare(s).all(...a) }; }, run: async () => sq.prepare(s).run(...a), first: async () => sq.prepare(s).get(...a) });
  const w = { said, kv, main: { Windia: true, Zenith: true }, others: {}, parts: false, refuse: false, reports: true, dbDown: false, tries: 0, silent: false, n: 0, rows: {} };
  const env = { ARCHIVE_READ: "t", INBOX_DB: { prepare: (s) => mk(s, []) }, ACCOUNTS: { get: async (k, t) => { const v = kv.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; }, put: async (k, v) => void kv.set(k, v), delete: async (k) => void kv.delete(k) } };
  const last = { Windia: {}, Zenith: {} }; let rep = null;
  globalThis.fetch = async (u) => String(u).includes("source-watch.json") && rep ? new Response(JSON.stringify(rep)) : new Response("", { status: 404 });
  const put = (h, nm, wd, extra) => sq.prepare("INSERT OR REPLACE INTO fast VALUES (?, ?, ?, ?, ?)").run(h, String(w.n++), T, JSON.stringify({ s: "Seller", i: "Item", p: 1, q: 1, t: Math.floor(T / 1000), ...(wd === "Zenith" ? { w: wd } : {}), ...extra }), nm);
  w.step = async () => {          // 5 minutes: uploads, a report every half hour, the server's look
    T += 5 * MIN; sq.prepare("DELETE FROM fast WHERE posted < ?").run(T - 120 * MIN);
    for (const wd of ["Windia", "Zenith"]) {
      if (w.main[wd]) { if (!w.parts) put("a", "Partner", wd); last[wd].main = T; }
      if (w.others[wd]) { put("b", "Guest-b", wd); last[wd].other = T; }
      if (w.ahead) sq.prepare("INSERT OR REPLACE INTO fast VALUES (?, ?, ?, ?, ?)").run("d", "ahead" + wd, T0 + 600 * MIN, JSON.stringify(wd === "Zenith" ? { w: wd } : {}), "Partner");
      if (w.chat) put("c", "Partner", wd, { chat: 1 });
    }
    if (w.reports && (T - T0) % (30 * MIN) === 0) rep = { at: T / 1000, worlds: Object.fromEntries(["Windia", "Zenith"].map((x) => [x, { partner_last_min: last[x].main ? Math.round((T - last[x].main) / MIN) : null, ours_last_min: last[x].other ? Math.round((T - last[x].other) / MIN) : null }])) };
    await M.worldAlert(env, w.silent, async (_, e, again) => { if (w.crash) { w.tries++; throw new Error("stopped right after sending"); } if (w.refuse) { w.tries++; if (!again) w.fresh = (w.fresh || 0) + 1; return false; } said.push({ t: (T - T0) / MIN, title: e.title, text: e.title + " " + e.description + " " + (e.fields || []).map((f) => f.value).join(" ") }); return true; }).catch(() => {});
  };
  w.run = async (min) => { for (let i = 0; i < min / 5; i++) await w.step(); };
  return w;
}
const list = (w) => w.said.map((x) => x.t + " min: " + x.title).join(" / ") || "nothing said";

let w = world(); await w.run(48 * 60); is("two healthy days: nothing said", w.said.length === 0, list(w));
w = world(); await w.run(60); w.main.Zenith = false; await w.run(115); is("Zenith silent for under 2 hours: nothing yet", w.said.length === 0, list(w));
await w.run(10); is("Zenith stops while Windia goes on: told within 5 minutes of the 2 hours, once", w.said.length === 1 && w.said[0].t <= 185 && /No Zenith shops/.test(w.said[0].title), list(w));
is("  it says since when, which world only, and what to do", /<t:\d+:f>/.test(w.said[0].text) && /Zenith only, not Windia/.test(w.said[0].text) && /signed in to Zenith/.test(w.said[0].text) && !/Claude/.test(w.said[0].text));
is("  the time is the last shop's", w.said[0].text.includes("<t:" + (T0 / 1000 + 3600) + ":f>"));
await w.run(4 * 60); is("  one reminder after 4 hours", w.said.length === 2 && /Not fixed yet: No Zenith/.test(w.said[1].title) && w.said[1].t - w.said[0].t === 240, list(w));
await w.run(48 * 60); is("  then one a day", w.said.length === 4 && w.said[3].t - w.said[2].t === 1440, list(w));
w.main.Zenith = true; await w.run(120); is("  back: one message, with start and end", w.said.length === 5 && /Fixed: Zenith/.test(w.said[4].title) && (w.said[4].text.match(/<t:/g) || []).length === 2, list(w));
w.main.Zenith = false; await w.run(130); is("  a second stop is told as a new one", w.said.length === 6 && /⚠️ No Zenith/.test(w.said[5].title), list(w));

w = world(); w.others.Windia = true; await w.run(60); w.main.Windia = false; await w.run(130); is("the main scanner stops, others go on: told as that", w.said.length === 1 && /main scanner has stopped sending Windia/.test(w.said[0].title), list(w));
w = world(); await w.run(60); w.main.Windia = w.main.Zenith = false; await w.run(130); is("both worlds stop together: one message that names both, with both times", w.said.length === 1 && /No Windia or Zenith shops/.test(w.said[0].title) && (w.said[0].text.match(/<t:/g) || []).length === 2, list(w));
w.main.Windia = true; await w.run(30); is("  one comes back: its own message, the other stays open", w.said.length === 2 && /Fixed: Windia shops/.test(w.said[1].title), list(w));
for (const [x, o] of [["Windia", "Zenith"], ["Zenith", "Windia"]]) {      // the same for either world, and each world on its own
  w = world(); await w.run(60); w.main[x] = false; await w.run(235); is(x + " alone stops: one message that names " + x + " as stopped and " + o + " as not", w.said.length === 1 && w.said[0].title === "⚠️ No " + x + " shops are coming in" && w.said[0].text.includes("about " + x + " only, not " + o) && w.said[0].text.includes("Last " + x + " shop: <t:" + (T0 / 1000 + 3600) + ":f>"), list(w));
  w.main[o] = false; await w.run(130); is("  " + o + " stops later: its own message, with its own start", w.said.filter((m) => m.title === "⚠️ No " + o + " shops are coming in" && m.text.includes("Last " + o + " shop: <t:" + (T0 / 1000 + 295 * 60) + ":f>")).length === 1 && w.said.every((m) => !/ and | or /.test(m.title)), list(w));
  w.main[x] = true; await w.run(60); is("  " + x + " is back: one all-clear, for " + x + " only", w.said.filter((m) => /^✅/.test(m.title)).map((m) => m.title).join() === "✅ Fixed: " + x + " shops are coming in again", list(w)); { const e = w.said.filter((m) => /^✅/.test(m.title))[0] || {}, o = x === "Windia" ? "Zenith" : "Windia"; is("  and it says that " + o + " is still off", !!e.text && e.text.includes("Still open: no " + o + " shops") && !/don't need to do anything/.test(e.text), e.text); }
}
w = world(); w.chat = true; await w.run(60); w.main.Zenith = false; await w.run(130); is("trade chat lines are not shops", w.said.length === 1, list(w));
w = world(); w.parts = true; await w.run(24 * 60); is("uploads in several parts, seen only in the report: no false alarm", w.said.length === 0, list(w));
w = world(); await w.run(60); w.dbDown = true; await w.run(12 * 60); is("the server's own table can't be read, the report is fine: nothing said", w.said.length === 0, list(w));
w.main.Zenith = false; await w.run(155); is("  and a stop is still told from the report alone", w.said.length === 1 && /No Zenith/.test(w.said[0].title), list(w));
w = world(); await w.run(60); w.reports = false; await w.run(12 * 60); is("the report stops, shops keep arriving: nothing said", w.said.length === 0, list(w));
w = world(); await w.run(60); w.reports = false; w.main.Zenith = false; await w.run(250); is("no shops and no report: it says it can't tell, not that the world stopped", w.said.length === 1 && /Can't tell if Zenith/.test(w.said[0].title) && /scanning may be fine/.test(w.said[0].text), list(w));
await w.run(240); is("  still so after 4 hours: one reminder, still as can't tell", w.said.length === 2 && /Not fixed yet: Can't tell/.test(w.said[1].title), list(w)); w.said.pop();
w.reports = true; await w.run(35); is("  the report is back and confirms the stop: told as that", w.said.length === 2 && /⚠️ No Zenith/.test(w.said[1].title), list(w));
w = world(); await w.run(60); w.main.Zenith = false; await w.run(30); w.main.Windia = false; w.reports = false; await w.run(300); is("two worlds that stopped at different times in one message: each with its own last shop", w.said.length >= 1 && w.said[0].text.includes("Last Windia shop: <t:" + (T0 / 1000 + 90 * 60) + ":f>") && w.said[0].text.includes("Last Zenith shop: <t:" + (T0 / 1000 + 60 * 60) + ":f>"), list(w));
w = world(); await w.run(60); w.main.Zenith = false; await w.run(130); w.reports = false; await w.run(300); is("a stop already told, then the report ends too: the reminder keeps to what was known", w.said.length === 2 && /Not fixed yet: No Zenith/.test(w.said[1].title), list(w));
w = world(); await w.run(60); w.reports = false; w.dbDown = true; await w.run(250); w.dbDown = false; w.reports = true; await w.run(60); is("both sources lost, then back: no claim of an outage", w.said.length === 2 && w.said.every((x) => !/lasted|No (Windia|Zenith) shops/.test(x.text)), list(w));
w = world(); await w.run(60); w.main.Zenith = false; w.silent = true; await w.run(300); is("the whole site is silent: the other alert has told that", w.said.length === 0, list(w));
w = world(); await w.run(60); w.main.Zenith = false; w.refuse = true; await w.run(240); is("Discord refuses: tried again half-hourly, kept once in the owner's list", w.said.length === 0 && w.tries >= 4 && w.tries <= 5 && w.fresh === 1, w.tries + " tries, " + w.fresh + " kept");
w.refuse = false; await w.run(35); is("  then it arrives once, as the first message", w.said.length === 1 && /⚠️/.test(w.said[0].title), list(w));
w.refuse = true; w.tries = 0; w.main.Zenith = true; await w.run(90); const n = w.tries; w.refuse = false; await w.run(35); is("  a refused all-clear arrives later, once", w.said.length === 2 && /Fixed/.test(w.said[1].title) && n <= 4, n + " tries, " + list(w));
w = world(); await w.run(60); w.main.Zenith = false; await w.run(130); w.refuse = true; w.main.Zenith = true; await w.run(20); w.main.Zenith = false; await w.run(115); w.refuse = false; await w.run(30); is("stopped again before the all-clear got through: told as a new stop", w.said.length === 2 && w.said.every((x) => /^⚠️/.test(x.title)), list(w));
w = world(); w.ahead = true; await w.run(60); w.main.Zenith = false; await w.run(130); is("a scanner whose clock runs hours ahead doesn't hide a stop", w.said.length === 1, list(w));
w = world(); await w.run(60); w.main.Zenith = false; w.refuse = true; await w.run(150); w.main.Zenith = true; w.refuse = false; await w.run(60); is("never told and over by itself: no lone all-clear", w.said.length === 0, list(w));
w = world(); await w.run(60); w.main.Zenith = false; w.crash = true; await w.run(180); is("the server stops right after sending: not sent again every 5 minutes", w.tries >= 1 && w.tries <= 3, w.tries + " in an hour");
const kept = [...w.kv.values()].join();  is("only times and counts are kept", !/Seller|Item|Guest|Partner/.test(kept));

// through the server's own 5-minute timer, with the real message path
{ T = T0; const O = "111111111111111111", kv = new Map([["wd:worlds", JSON.stringify({ at: T / 1000, seen: { Windia: { main: T / 1000 - 60, any: T / 1000 - 60 }, Zenith: { main: T / 1000 - 7300, any: T / 1000 - 7300 } } })]]), sent = [];
  const none = { bind: () => none, run: async () => ({}), all: async () => ({ results: [] }), first: async () => null };
  const env = { SITE: "https://maplefm.gg", ADMIN_IDS: O, SESSION_SECRET: "t", DISCORD_BOT_TOKEN: "t", DISCORD_API: "https://discord.test", ARCHIVE_READ: "t", INBOX_DB: { prepare: () => none, batch: async () => [] },
    ACCOUNTS: { get: async (k, t) => { const v = kv.get(k); return v == null ? null : t === "json" || (t && t.type === "json") ? JSON.parse(v) : v; }, put: async (k, v) => void kv.set(k, String(v)), delete: async (k) => void kv.delete(k), list: async () => ({ keys: [], list_complete: true }) } };
  globalThis.fetch = async (u, o) => { u = String(u && u.url || u);
    if (u.includes("source-watch.json")) return new Response(JSON.stringify({ at: T / 1000 - 600, worlds: { Windia: { partner_last_min: 1 }, Zenith: { partner_last_min: 111 } } }));
    if (u.includes("summary-public.json")) return new Response('{"v":1,"at":' + built() + ',"rows":[]}', { status: 206 });
    if (u.includes("watchdog.json")) return new Response(JSON.stringify({ at: wdAt, failing: [], repairs: [], checks: [{}] }));
    if (u.endsWith("/users/@me/channels")) return new Response(JSON.stringify({ id: "c1" }));
    if (u.endsWith("/channels/c1/messages")) { sent.push(...JSON.parse(o.body).embeds.map((e) => e.title)); return new Response("{}"); }
    return new Response("{}", { status: 404 }); };
  let built = () => T;
  const run = async () => { const p = []; await M.default.scheduled({ cron: "*/5 * * * *" }, env, { waitUntil: (x) => p.push(x) }); await Promise.allSettled(p); };
  kv.set("wd:first", kv.get("wd:worlds")); let wdAt = T / 1000 - 7 * 3600;       // the health check itself has been silent for 7 hours: that must not hold this one back
  await run(); const at1 = sent.length; T += 5 * MIN; await run();
  is("through the server's timer: one real message, not repeated 5 minutes later", sent.filter((x) => /Zenith/.test(x)).length === 1 && sent.some((x) => /silent/.test(x)) && at1 === 2, sent.join());
  sent.length = 0; kv.set("wd:worlds", kv.get("wd:first")); kv.delete("wd:silent"); const stopped = T - 3 * 60 * MIN; built = () => stopped; wdAt = T / 1000;
  await run(); T += 5 * MIN; await run();
  is("through the server's timer, prices themselves stopped: only the whole-site message, no world message", sent.join() === "🔕 Club FM has gone silent", sent.join());
  sent.length = 0; T += 40 * MIN; built = () => T; wdAt = T / 1000; kv.set("wd:worlds", JSON.stringify({ at: T / 1000, seen: { Windia: { main: T / 1000 - 60, any: T / 1000 - 60 }, Zenith: { main: T / 1000 - 7300, any: T / 1000 - 7300 } } })); kv.delete("wd:silent");
  const get = env.ACCOUNTS.get; let broke = 0; env.ACCOUNTS.get = async (k, t) => { if (k === "feed:quiet") { broke++; throw new Error("store down"); } return get(k, t); };
  await run(); const inc = (JSON.parse(kv.get("wd:worlds")).inc || {}).Zenith || {};
  is("the send step itself breaks: not counted as told", broke > 0 && sent.length === 0 && inc.tried && !inc.told, JSON.stringify(inc));
  env.ACCOUNTS.get = get; T += 31 * MIN; await run(); is("  half an hour later it arrives, once", sent.filter((x) => /Zenith/.test(x)).length === 1, sent.join()); }
// the watchdog's own checks for this wait for the morning summary, so one stop is one message
is("the watchdog's per-world checks no longer DM by themselves", !M.wdWorth({ failing: ["Zenith listings"] }, { failing: [] }) && M.wdWorth({ failing: ["Fresh prices"] }, { failing: ["Zenith listings"] }));
// what an outside monitor reads: old prices are not "ok"
T = T0; is("board status: fresh is ok, over 90 minutes old is not, an error stays one", M.snapStatus({ at: T - 60 * MIN, ok: true }).ok === true && M.snapStatus({ at: T - 91 * MIN, ok: true }).ok === false && M.snapStatus({ at: T, error: "size" }).error === "size" && JSON.stringify(M.snapStatus(null)) === "{}");
Date.now = real; console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
