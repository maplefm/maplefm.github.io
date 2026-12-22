// The server's side of "what was saved is still there" (Dec 22 2026, saved-data audit): the real Worker code, made-up
// accounts, in-memory storage (tests/signedin/rig.mjs). Two requests that overlap, a request sent twice, an hourly job
// that overlaps a player's save, and storage that answers a little late, the way Cloudflare documents it: a KV value
// written in one place can take 60 seconds to be seen in another, and the last write to a key wins.
//
//   node --experimental-sqlite tests/saved-data-worker.mjs        ROOT=<another checkout> tests that Worker instead
import { fileURLToPath, pathToFileURL } from "url"; import path from "path";
const R = process.env.ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { makeRig, IDS } = await import(pathToFileURL(path.join(R, "tests/signedin/rig.mjs")).href);
// one process holds several made-up stores in turn, and the Worker remembers that it made its tables: made here for each
const newRig = async (o) => { const r = await makeRig(o); r.DB.sq.exec("CREATE TABLE IF NOT EXISTS settings (id TEXT PRIMARY KEY, updated INTEGER NOT NULL, body TEXT NOT NULL, mirrored INTEGER NOT NULL DEFAULT 0, kvseen TEXT NOT NULL DEFAULT ''); CREATE TABLE IF NOT EXISTS settings_old (id TEXT NOT NULL, k TEXT NOT NULL, at INTEGER NOT NULL, updated INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (id, k))"); return r; };
let n = 0, bad = 0; const ok = (id, t, c, x) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + id + " " + t + (c ? "" : " | " + JSON.stringify(x))); };
const J = (b) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
const acct = async (rig) => JSON.parse(await rig.KV.get("acct:" + IDS.member));
const only = (process.env.ONLY || "").split(",").filter(Boolean);
// storage takes a moment, as the real one does, so requests that arrive together really overlap
const slow = (rig) => { const g = rig.KV.get, p = rig.KV.put, w = (ms) => new Promise((r) => setTimeout(r, ms)); rig.KV.get = async (k, t) => { const v = await g(k, t); await w(8); return v; }; rig.KV.put = async (k, v) => { await w(8); return p(k, v); }; };
const run = async (id, f) => { if (only.length && !only.includes(id)) return; try { await f(); } catch (e) { ok(id, "could not run", false, String(e && e.stack || e).slice(0, 400)); } };

// quest log: two marks at the same moment (two quick taps, or the site and a linked watcher)
await run("quests", async () => {
  const rig = await newRig({}); slow(rig); const names = ["Quest A", "Quest B", "Quest C"];
  const r = await Promise.all(names.map((q) => rig.call("/me/quests", "member", J({ set: { [q]: "done" } }))));
  const done = Object.keys((await (await rig.call("/me/quests", "member")).json()).done);
  ok("quests", "three quests marked at once, all answered ok: all three are kept", done.length === r.filter((x) => x.ok).length, { answered: r.map((x) => x.status), kept: done });
});
// stat alerts: a phone and a PC each add one to the list they loaded
await run("alerts", async () => {
  const rig = await newRig({}), al = (id, item) => ({ id, item, stats: [{ k: "ATT", min: 10 }], on: true });
  const phone = (await (await rig.call("/me/alerts", "kofi")).json()).alerts, pc = (await (await rig.call("/me/alerts", "kofi")).json()).alerts;
  const a = await rig.call("/me/alerts", "kofi", J({ was: phone, alerts: phone.concat(al("aaaaaa1", "Work Gloves")) })), b = await rig.call("/me/alerts", "kofi", J({ was: pc, alerts: pc.concat(al("bbbbbb2", "Steel Slain")) }));
  const kept = (await (await rig.call("/me/alerts", "kofi")).json()).alerts.map((x) => x.item);
  ok("alerts", "an alert added on each of two devices, both answered ok: both are kept", kept.length === [a, b].filter((x) => x.ok).length, { answered: [a.status, b.status], kept });
  // then one is taken off on the PC while the phone, which still shows both, changes the other
  const both = (await (await rig.call("/me/alerts", "kofi")).json()).alerts; await rig.call("/me/alerts", "kofi", J({ was: both, alerts: both.filter((x) => x.item !== "Work Gloves") }));
  await rig.call("/me/alerts", "kofi", J({ was: both, alerts: both.map((x) => x.item === "Steel Slain" ? Object.assign({}, x, { on: false }) : x) }));
  const l = (await (await rig.call("/me/alerts", "kofi")).json()).alerts;
  ok("alerts", "one alert removed on the PC, the other switched off on the phone: both changes stay", l.length === 1 && l[0].item === "Steel Slain" && l[0].on === false, l.map((x) => x.item + (x.on ? " on" : " off")));
});
// one record tells the message job which players watch an item: two players saving at once
await run("alertindex", async () => {
  const rig = await newRig({}), al = (id, item) => ({ id, item, stats: [{ k: "ATT", min: 10 }], on: true }), b = (x) => J({ was: [], alerts: [x] }); await rig.KV.put("acct:" + IDS.member, JSON.stringify({ id: IDS.member, name: "Synthetic 01", kofiTotal: 1e6, watchers: [] })); await rig.KV.put("kofi:" + IDS.member, "1000"); await rig.KV.put("kofi:" + IDS.kofi, "1000"); slow(rig);
  const r = await Promise.all([rig.call("/me/alerts", "kofi", b(al("aaaaaa1", "Work Gloves"))), rig.call("/me/alerts", "member", b(al("bbbbbb2", "Work Gloves")))]), idx = JSON.parse(await rig.KV.get("alerts:index") || "{}");
  ok("alertindex", "two players save an alert at once, both answered ok: both are on the list the message job reads", r.every((x) => x.ok) && (idx["work gloves"] || []).length === 2, { answered: r.map((x) => x.status), onTheList: (idx["work gloves"] || []).length });
});
// the owner locks an account while its player saves something
await run("lock", async () => {
  const rig = await newRig({}); slow(rig); const r = await Promise.all([rig.call("/admin/note", "admin", J({ id: IDS.member, locked: true })), rig.call("/me", "member", J({ ign: "SynthName" }))]), a = await acct(rig);
  ok("lock", "an account locked while its player saves a name, both answered ok: it stays locked and the name is kept", a.locked === true && a.ign === "SynthName", { answered: r.map((x) => x.status), locked: a.locked, ign: a.ign || "" });
});
// the hourly job that puts missing alerts back reads every player's list, which can take longer than one turn lasts
await run("alerthour", async () => {
  const rig = await newRig({}), { reindex, reindexAll } = await import(pathToFileURL(path.join(R, "worker/src/alerts.js")).href), w = (ms) => new Promise((r) => setTimeout(r, ms)), al = (item) => [{ id: "a1", item, on: true }];
  for (let i = 0; i < 130; i++) await rig.KV.put("alerts:8000000000" + String(i).padStart(8, "0"), JSON.stringify(al("Item " + i)));
  const g = rig.KV.get; rig.KV.get = async (k, t) => { if (/^alerts:\d/.test(k)) await w(50); return g(k, t); };
  const t0 = Date.now(), all = reindexAll(rig.env); await w(5400); const t1 = Date.now(); await rig.KV.put("alerts:" + IDS.member, JSON.stringify(al("Work Gloves"))); await reindex(rig.env, IDS.member, al("Work Gloves")); const waited = Date.now() - t1;
  await all; rig.KV.get = g; const idx = JSON.parse(await rig.KV.get("alerts:index") || "{}");
  ok("alerthour", "an alert saved while the hourly job is still reading: it stays on the list, and so do the ones the job found", (idx["work gloves"] || []).includes(IDS.member) && (idx["item 0"] || []).length === 1 && (idx["item 129"] || []).length === 1, { kept: (idx["work gloves"] || []).length, jobMs: Date.now() - t0 });
  ok("alerthour", "and the player's save didn't wait for the job", waited < 1000, { ms: waited });
});
// a scanner linked in the second a sign-in takes: linking uses up the code and makes a new one
await run("signin", async () => {
  const rig = await newRig({}), was = globalThis.fetch; await rig.KV.put("acct:" + IDS.member, JSON.stringify({ id: IDS.member, name: "Synthetic 01", code: "ABC234", watchers: [] })); await rig.KV.put("code:ABC234", IDS.member); let who = IDS.member, linked = 0;
  globalThis.fetch = async (u, o) => {
    const url = String(u && u.url || u), js = (x) => new Response(JSON.stringify(x), { status: 200, headers: { "Content-Type": "application/json" } });
    if (/oauth2\/token$/.test(url)) return js({ access_token: "synthetic-not-real" });
    if (/users\/@me$/.test(url)) return js({ id: who, username: "synthetic" });
    if (/users\/@me\/guilds\//.test(url)) { if (who === IDS.member) linked = (await rig.call("/link", "visitor", J({ code: "ABC234", hid: "aaaaaaaaaaaaaaaa" }))).status; return js({ roles: [], user: { id: who } }); }
    return was(u, o);
  };
  const go = () => rig.call("/callback?code=x&state=s", "visitor", { headers: { Cookie: "fm_state=s" }, redirect: "manual" }), r = await go(), a = await acct(rig);
  ok("signin", "a scanner linked while its player signs in: both stay, and the page shows the new code, not the used one", r.status === 302 && linked === 200 && (a.watchers || []).length === 1 && a.code !== "ABC234" && (await rig.KV.get("code:" + a.code)) === IDS.member, { answered: [r.status, linked], scanners: (a.watchers || []).length, usedCodeBack: a.code === "ABC234" });
  who = "800000000000000099"; const q = await go(); globalThis.fetch = was; const b = JSON.parse(await rig.KV.get("acct:" + who) || "{}");
  ok("signin", "a first sign-in still gets a working code", q.status === 302 && !!b.created && (await rig.KV.get("code:" + b.code)) === who, { answered: q.status, code: !!b.code });
});
// two scanners linked at once, and the database that hands out turns not answering
await run("turns", async () => {
  const rig = await newRig({}); await rig.KV.put("code:ABC234", IDS.member); await rig.KV.put("code:DEF567", IDS.member); slow(rig);
  await Promise.all([["ABC234", "aaaaaaaaaaaaaaaa"], ["DEF567", "bbbbbbbbbbbbbbbb"]].map(([code, hid]) => rig.call("/link", "visitor", J({ code, hid })))); const a = await acct(rig);
  ok("turns", "two scanners linked at once: both stay", (a.watchers || []).length === 2, { scanners: (a.watchers || []).length });
  const p = rig.DB.prepare; rig.DB.prepare = (s) => { if (/turns/.test(s)) throw new Error("synthetic database failure"); return p(s); };
  const r = await rig.call("/me", "member", J({ ign: "NoTurn" })); rig.DB.prepare = p;
  ok("turns", "the database doesn't answer: the player's save still goes through", r.ok && (await acct(rig)).ign === "NoTurn", { answered: r.status });
  try { rig.DB.sq.prepare("INSERT OR REPLACE INTO turns (k, who, until) VALUES (?, 'crashed', ?)").run("acct:" + IDS.member, Date.now() + 5000); } catch (e) {}
  let asks = 0; rig.DB.prepare = (x) => { asks++; return p(x); };
  const t = Date.now(), q = await rig.call("/me", "member", J({ ign: "AfterCrash" })), took = Date.now() - t; rig.DB.prepare = p;
  ok("turns", "a turn left behind by a crash: the next save waits at most 7 seconds and is kept", q.ok && took < 7500 && (await acct(rig)).ign === "AfterCrash", { answered: q.status, ms: took });
  ok("turns", "and it asks the database fewer than 50 times, Cloudflare's lowest limit for one request", asks < 50, { asks });
});
// the hourly Discord role job reads an account, asks Discord, then writes the whole account back
await run("rolesync", async () => {
  const rig = await newRig({ env: { DISCORD_BOT_TOKEN: "synthetic-not-real" } }), was = globalThis.fetch; let mid = 0, saved = 0;
  globalThis.fetch = async (u, o) => {
    const url = String(u && u.url || u), js = (x) => new Response(JSON.stringify(x), { status: 200, headers: { "Content-Type": "application/json" } });
    if (/\/guilds\/\d+\/roles$/.test(url)) return js([{ id: "1", name: "Scout" }]);
    if (/ranks\.json/.test(url)) return js({ who: { Someone: { d: [5] } } });
    if (new RegExp("/members/" + IDS.member + "$").test(url)) { mid++; const r = await rig.call("/me", "member", J({ ign: "SynthName", paypal: "synthetic@example.com" })); saved = r.status; return js({ roles: [], user: { id: IDS.member } }); }
    if (/\/members\//.test(url)) return js({ roles: [], user: {} });
    return was(u, o);
  };
  await rig.call("/admin/sync-roles", "admin", { method: "POST" }); globalThis.fetch = was; const a = await acct(rig);
  ok("rolesync", "a player saves their account details while the hourly role job is on them, answered ok: the save stays", mid && saved === 200 && a.ign === "SynthName" && a.paypal === "synthetic@example.com", { overlapped: mid, answered: saved, ign: a.ign || "", payAddressKept: !!a.paypal });
});
// linking a scanner while the site saves the same account
await run("link", async () => {
  const rig = await newRig({}), code = "ABC234", hid = "abababababababab"; await rig.KV.put("code:" + code, IDS.member); slow(rig);
  const [l, m] = await Promise.all([rig.call("/link", "visitor", J({ code, hid })), rig.call("/me", "member", J({ ign: "SynthName" }))]), a = await acct(rig);
  ok("link", "a scanner linked while the name is saved, both answered ok: both stay", (a.watchers || []).length === 1 && a.ign === "SynthName", { answered: [l.status, m.status], scanners: (a.watchers || []).length, ign: a.ign || "" });
});
// the player market: List it pressed twice
await run("market", async () => {
  const day = [{ item: "Work Gloves", equip: true, typ: 1000, n: 9 }], rig = await newRig({ live: { "data/summary-public.json": { at: Date.now(), rows: day }, "data/summary-zenith-public.json": { at: Date.now(), rows: day } } });
  const body = { item: "Work Gloves", price: 1500000, qty: 1, ign: "SynthName", world: "Windia" }, u = "/market"; await acct(rig); slow(rig);
  await rig.call("/market/mine", "member"); const r = await Promise.all([rig.call(u, "member", J(body)), rig.call(u, "member", J(body))]);
  const t = await Promise.all(r.map((x) => x.text())); let rows = []; try { rows = rig.DB.sq.prepare("SELECT id FROM market_listings").all(); } catch (e) {}
  ok("market", "the same listing sent twice at once: one listing", rows.length === 1, { answered: r.map((x) => x.status), rows: rows.length, said: t.map((x) => x.slice(0, 90)) });
});
// pay claim pressed twice
await run("claim", async () => {
  const rig = await newRig({}); await rig.call("/earn/status", "member"); const DB = rig.DB.sq;
  DB.prepare("INSERT INTO claims (week, acct, world, ign, credits, mesos, rate, status, t_open) VALUES (?,?,?,?,?,?,?,?,?)").run("2026-12-18", IDS.member, "Windia", "SynthName", 10, 1000, 100, "open", 1);
  const r = await Promise.all([1, 2].map(() => rig.call("/earn/claim", "member", J({ week: "2026-12-18" })))), row = DB.prepare("SELECT status, mesos FROM claims").all();
  ok("claim", "pay claimed twice at once: one claim, one amount", row.length === 1 && row[0].status === "claimed" && row[0].mesos === 1000 && r.every((x) => x.ok), { answered: r.map((x) => x.status), row });
});
// the owner's count of affected saves: right numbers, nothing personal in the answer, nothing written, owner only
await run("savedcheck", async () => {
  const rig = await newRig({}), KV = rig.KV, put = (k, v) => KV.put(k, typeof v === "string" ? v : JSON.stringify(v)), tr = (n) => ({ settings: { "fm-trades": JSON.stringify([...Array(n)].map((_, i) => ({ id: "mc" + i.toString(36).padStart(10, "0"), i: "Steely Throwing Knives", side: "buy", q: 1, p: 13000000, t: 1797000000000 + i }))) }, updated: 1 });
  await put("settings:" + IDS.member, tr(465)); await put("settings:" + IDS.club, tr(3)); await put("settings:" + IDS.kofi, { settings: {}, updated: 1 });
  await put("acct:" + IDS.member, { id: IDS.member, name: "SecretName", paypal: "secret@example.com", watchers: [{ hid: "aaaaaaaaaaaaaaaa", at: 1 }], chars: [{ ign: "SynthOne", world: "Windia" }] });
  await put("watcher:aaaaaaaaaaaaaaaa", IDS.member); await put("watcher:bbbbbbbbbbbbbbbb", IDS.member); await put("char:Windia:synthone", IDS.member); await put("char:Zenith:synthtwo", IDS.member); await put("twitch:synthtv", IDS.member);
  await put("alerts:" + IDS.kofi, [{ id: "a1", item: "Work Gloves", on: true }, { id: "a2", item: "Steel Slain", on: true }]); await put("alerts:index", { "work gloves": [IDS.kofi] });
  const before = JSON.stringify([...KV.m]), ask = async (p, who) => { const r = await rig.call("/admin/saved-check?part=" + p, who || "admin"); return [r.status, await r.json()]; };
  const [, s] = await ask("settings"), [, a] = await ask("accounts"), [, l] = await ask("alerts"), all = JSON.stringify([s, a, l]);
  ok("savedcheck", "sizes and trades are counted", s.accountsWithSavedSettings === 3 && s.characters["54,000 to 59,999 (at the old limit)"] === 1 && s.trades["100 to 499"] === 1 && s.trades["1 to 99"] === 1 && s.trades.none === 1, s);
  ok("savedcheck", "links missing from an account are counted", a.scanners.kept === 2 && a.scanners.missingFromTheAccount === 1 && a.characters.missingFromTheAccount === 1 && a.twitch.missingFromTheAccount === 1, a);
  ok("savedcheck", "alerts that never send are counted", l.alertsSwitchedOn === 2 && l.neverSent === 1 && l.accountsAffected === 1, l);
  ok("savedcheck", "no name, id, item, address or character in the answer", !/Secret|secret|Synth|synth|Work Gloves|Steel|aaaaaaaa|9000000000/.test(all), all);
  ok("savedcheck", "nothing was written", JSON.stringify([...KV.m]) === before, "storage changed"); const no = await Promise.all(["visitor", "member", "club"].map((w) => ask("accounts", w)));
  ok("savedcheck", "owner only", no.every((x) => x[0] === 403 && Object.keys(x[1]).join() === "error"), no.map((x) => x[0]));
});
// settings: an empty or damaged body must not wipe what is there
await run("emptybody", async () => {
  const rig = await newRig({}), set = { "fm-trades": JSON.stringify([{ id: "a1", i: "Work Gloves", side: "buy", q: 1, p: 5, t: 1 }]) }; await rig.call("/me/settings", "member", J({ settings: set }));
  for (const [t, b] of [["null", { settings: null }], ["a list", { settings: [] }], ["{}", { settings: {} }]]) {
    const r = await rig.call("/me/settings", "member", J(b)), s = (await (await rig.call("/me/settings", "member")).json()).settings || {};
    ok("emptybody", "a save holding " + t + " doesn't wipe the trades", !!s["fm-trades"], { answered: r.status }); await rig.call("/me/settings", "member", J({ settings: set }));
  }
});
// storage answering late: the second device's reads come from another place, up to 60 s behind
await run("stale", async () => {
  const rig = await newRig({}), KV = rig.KV, get0 = KV.get, put0 = KV.put; const old = new Map(); let far = false;
  const tr = (id) => ({ id, i: "Item " + id, side: "buy", q: 1, p: 5, t: 1 }), blob = (l) => ({ "fm-trades": JSON.stringify(l) });
  KV.put = async (k, v) => { if (KV.m.has(k)) old.set(k, KV.m.get(k)); return put0(k, v); };
  KV.get = async (k, t) => { if (far && old.has(k)) { const v = old.get(k); return t === "json" ? JSON.parse(v) : v; } return get0(k, t); };
  // what the merging page (PR 1038) does: read, add its trade to what it read, save; and again when told of a conflict
  const save = async (t) => { for (let k = 0; k < 4; k++) { const s = await (await rig.call("/me/settings", "member")).json(), have = JSON.parse((s.settings || {})["fm-trades"] || "[]"); const r = await rig.call("/me/settings", "member", J({ settings: blob(have.concat(t)), base: s.updated, rev: s.rev })); if (r.status !== 409) return r.status; } return 409; };
  const a = [await save(tr("one"))]; rig.step(1); a.push(await save(tr("two"))); rig.step(1); far = true; a.push(await save(tr("three"))); far = false;
  const kept = JSON.parse((await (await rig.call("/me/settings", "member")).json()).settings["fm-trades"]).map((x) => x.id);
  ok("stale", "a second device saves 1 s later from another place, answered ok: no trade is lost", kept.length === a.filter((x) => x === 200).length, { answered: a, kept });
});
// two merging devices saving at the very same moment
await run("overlap", async () => {
  const rig = await newRig({}), tr = (id) => ({ id, i: "Item " + id, side: "buy", q: 1, p: 5, t: 1 });
  const save = async (t) => { for (let k = 0; k < 12; k++) { const s = await (await rig.call("/me/settings", "member")).json(), have = JSON.parse((s.settings || {})["fm-trades"] || "[]"); const r = await rig.call("/me/settings", "member", J({ settings: { "fm-trades": JSON.stringify(have.concat(t)) }, base: s.updated, rev: s.rev })); if (r.status !== 409) return r.status; } return 409; };
  const a = await Promise.all(["a", "b", "c", "d"].map((x) => save(tr(x)))), kept = JSON.parse((await (await rig.call("/me/settings", "member")).json()).settings["fm-trades"]).map((x) => x.id);
  ok("overlap", "four devices save at the same moment, all answered ok: all four trades are kept", kept.length === a.filter((x) => x === 200).length, { answered: a, kept });
});
await run("size", async () => {
  const rig = await newRig({}); for (const k of [500, 600, 700, 5000, 10000]) {
    const v = JSON.stringify([...Array(k)].map((_, i) => ({ id: "mc" + i.toString(36).padStart(10, "0"), i: "Steely Throwing Knives", side: "buy", q: 1, p: 13000000, t: 1797000000000 + i }))), at = (await (await rig.call("/me/settings", "member")).json()).updated, r = await rig.call("/me/settings", "member", J({ settings: { "fm-trades": v }, base: at }));
    ok("size", k + " trades (" + Math.round(JSON.stringify({ settings: { "fm-trades": v } }).length / 1000) + " KB sent) are accepted", r.ok, { answered: r.status });
  }
  // past whatever the limit is: said no to, and what was there is still there
  const kept = async () => JSON.parse(((await (await rig.call("/me/settings", "member")).json()).settings || {})["fm-trades"] || "[]").length, was = await kept();
  const r = await rig.call("/me/settings", "member", J({ settings: { "fm-trades": JSON.stringify([...Array(40000)].map((_, i) => ({ id: "zz" + i, i: "Steely Throwing Knives", side: "buy", q: 1, p: 13000000, t: 1797000000000 + i }))) }, base: (await (await rig.call("/me/settings", "member")).json()).updated }));
  ok("size", "40,000 trades are refused, not half kept, and the account still has its " + was, r.status === 413 && was > 0 && (await kept()) === was, { answered: r.status, kept: await kept() });
});
console.log(bad ? bad + " of " + n + " failed" : "all " + n + " ok"); process.exit(bad ? 1 : 0);
