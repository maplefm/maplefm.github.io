// Which copy of a player's saved data wins, and what is kept of the others (Dec 22 2026, owner's review of the saved-data
// server change). The real Worker code, made-up accounts, in-memory storage (tests/signedin/rig.mjs).
//   An out-of-date page used to bring back a deleted trade and an old quantity.
//   Four quick saves, back to the previous server, a save there, forward: that save was lost.
//   A second copy that failed twice was never written again, and nothing said so.
//   30 saves from one out-of-date page pushed out all 14 daily copies.
//
//   node --experimental-sqlite tests/saved-versions.mjs        ROOT=<another checkout> tests that Worker instead
import { fileURLToPath, pathToFileURL } from "url"; import path from "path";
const R = process.env.ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), imp = (f) => import(pathToFileURL(path.join(R, f)).href);
const { makeRig, IDS } = await imp("tests/signedin/rig.mjs"), S = await imp("worker/src/settings.js").catch(() => ({ repairMirrors: async () => 0 }));
let n = 0, bad = 0; const ok = (id, t, c, x) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + id + " " + t + (c ? "" : " | " + JSON.stringify(x))); };
const only = (process.env.ONLY || "").split(",").filter(Boolean), run = async (id, f) => { if (only.length && !only.includes(id)) return; try { await f(); } catch (e) { ok(id, "could not run", false, String(e && e.stack || e).slice(0, 400)); } };
const tr = (id) => ({ id, i: "Item " + id, side: "buy", q: 1, p: 5, t: 1 }), STEEL = "Steely Throwing Knives";
const body = (ids, q, more) => Object.assign({ "fm-trades": JSON.stringify(ids.map(tr)), "fm-sell": JSON.stringify(q ? [{ i: STEEL, q, t: 1 }] : []) }, more);
async function fresh() {
  const rig = await makeRig({}), KEY = "settings:" + IDS.member, sq = rig.DB.sq;
  // the Worker remembers that it made its tables, and one process holds several made-up stores in turn: made here for each
  sq.exec("CREATE TABLE IF NOT EXISTS settings (id TEXT PRIMARY KEY, updated INTEGER NOT NULL, body TEXT NOT NULL, mirrored INTEGER NOT NULL DEFAULT 0, kvseen TEXT NOT NULL DEFAULT ''); CREATE TABLE IF NOT EXISTS settings_old (id TEXT NOT NULL, k TEXT NOT NULL, at INTEGER NOT NULL, updated INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (id, k))");
  const call = async (o, who = "member", h) => { const r = await rig.call("/me/settings", who, o ? { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, h), body: JSON.stringify(o) } : {}); return Object.assign(await r.json(), { st: r.status }); };
  const save = async (settings, who) => call({ settings, base: (await call(null, who)).updated }, who);
  const see = async (who) => { const s = (await call(null, who)).settings || {}; return JSON.parse(s["fm-trades"] || "[]").map((x) => x.id).join() + "|" + ((JSON.parse(s["fm-sell"] || "[]")[0] || {}).q || 0); };
  const old = (id = IDS.member) => { try { return sq.prepare("SELECT k, body FROM settings_old WHERE id = ? ORDER BY at, updated").all(id); } catch (e) { return []; } };
  const log = (k) => { try { return (sq.prepare("SELECT SUM(n) AS n FROM saves_log WHERE k = ?").get(k) || {}).n || 0; } catch (e) { return 0; } };
  // the previous Worker: one record in KV, the last save wins, the time in whole seconds
  const before = { put: (settings) => rig.KV.put(KEY, JSON.stringify({ settings, updated: Math.floor(Date.now() / 1000) })), get: async () => (await rig.KV.get(KEY, "json")) || { settings: {} } };
  const seen = (s) => JSON.parse(s["fm-trades"] || "[]").map((x) => x.id).join() + "|" + ((JSON.parse(s["fm-sell"] || "[]")[0] || {}).q || 0);
  return { rig, KEY, sq, call, save, see, old, log, before, seen };
}
const secondDown = (rig) => { const put = rig.KV.put; rig.KV.put = async (k, v) => { if (/^settings:/.test(k)) throw new Error("429"); return put(k, v); }; return () => { rig.KV.put = put; }; };

await run("oldpage", async () => {
  const x = await fresh(); await x.save(body(["old1"], 14)); await x.save(body(["new1"], 9));
  const r = await x.call({ settings: body(["old1"], 14) });
  ok("oldpage", "a trade deleted and sets sold elsewhere, then an old tab saves: the deleted trade stays gone and 9 sets stay 9", (await x.see()) === "new1|9", { now: await x.see(), answered: r.st });
  ok("oldpage", "the old tab isn't told it saved, and gets no version it could mistake for its own", r.st === 409 && !("updated" in r) && !r.ok, r);
  ok("oldpage", "what it sent is kept", x.old().some((o) => /^page/.test(o.k) && /old1/.test(o.body)), x.old().map((o) => o.k));
  await x.call({ settings: body(["old1", "typed"], 14) }); await x.call({ settings: body(["old1", "typed"], 13) });
  ok("oldpage", "with what was typed there later, once and not once a save", x.old().filter((o) => /^page/.test(o.k)).length === 1 && /typed/.test(x.old().find((o) => /^page/.test(o.k)).body), x.old().map((o) => o.k));
  await x.save(body(["new1", "new2"], 7)); ok("oldpage", "after a refresh and the next save on the newer device it is still right", (await x.see()) === "new1,new2|7", await x.see());
  const y = await fresh(), f = await y.call({ settings: body(["first"], 3) }); ok("oldpage", "an account with nothing saved takes an old page's save", f.st === 200 && (await y.see()) === "first|3", f);
  const same = await y.call({ settings: body(["first"], 3) }); ok("oldpage", "sending exactly what the account holds is answered ok and changes nothing", same.st === 200 && same.updated === f.updated, same);
  await y.before.put(body(["only-kv"], 2)); const z = await fresh(); await z.before.put(body(["kv"], 5)); const q = await z.call({ settings: body(["stale"], 9) }); ok("oldpage", "nor does it change an account saved before this update", q.st === 409 && (await z.see()) === "kv|5", { q, now: await z.see() });
});
await run("versions", async () => {
  const x = await fresh(); await x.save(body(["a", "b"], 14)); const at = (await x.call()).updated;
  const pc = await x.call({ settings: body(["a"], 14), base: at }), phone = await x.call({ settings: body(["a", "b", "c"], 9), base: at });
  ok("versions", "one device deletes a trade while another, from the same copy, adds one and sells sets: the second is told and handed the newer copy", pc.st === 200 && phone.st === 409 && x.seen(phone.settings) === "a|14" && phone.updated === pc.updated, { pc: pc.st, phone: phone.st });
  const again = await x.call({ settings: body(["a", "c"], 9), base: phone.updated, again: 1 }); ok("versions", "it adds its own changes to that and saves: the deletion, the new trade and the 9 sets are all there", again.st === 200 && (await x.see()) === "a,c|9", await x.see());
  const twice = await x.call({ settings: body(["a", "c"], 9), base: phone.updated, again: 1 }); ok("versions", "the same save sent again because its answer was lost is not applied twice", (twice.st === 409 || twice.updated === again.updated) && (await x.see()) === "a,c|9", { twice: twice.st, now: await x.see() });
  ok("versions", "conflicts and how many were settled are counted", x.log("conflict") >= 1 && x.log("merged") === 1, { conflict: x.log("conflict"), merged: x.log("merged") });
  const all = await Promise.all([...Array(6)].map((_, i) => x.call({ settings: body(["d" + i], i + 1), base: again.updated }))), won = all.findIndex((r) => r.st === 200);
  ok("versions", "six devices save from one copy at the same moment: exactly one is told it saved, and the account holds that one", all.filter((r) => r.st === 200).length === 1 && (await x.see()) === "d" + won + "|" + (won + 1), { answered: all.map((r) => r.st), now: await x.see() });
});
await run("accounts", async () => {
  const x = await fresh(); await x.save(body(["mine"], 1)); await x.save(body(["club"], 2), "club");
  const s = await x.call(null, "club"), r = await x.call({ settings: body(["mine"], 1), base: s.updated, who: IDS.member }, "club");
  ok("accounts", "someone else signed in from another tab: a page still open for the first person can't save into their account", r.st === 403 && (await x.see("club")) === "club|2" && (await x.see()) === "mine|1", { r, club: await x.see("club") });
  ok("accounts", "the answer says whose copy it is", s.id === IDS.club && (await x.call()).id === IDS.member, s.id);
  ok("accounts", "signed out: nothing is read or saved", !(await x.call(null, "visitor")).settings && (await x.call({ settings: body([], 0) }, "visitor")).st === 401, 0);
});
await run("goback", async () => {
  const x = await fresh(); for (const i of [1, 2, 3, 4]) await x.save(body(["a", "b", "c", "d"].slice(0, i), 5));
  ok("goback", "the previous server opens the newest save", x.seen((await x.before.get()).settings) === "a,b,c,d|5", x.seen((await x.before.get()).settings));
  await x.before.put(body(["a", "b", "c", "d", "e"], 4)); ok("goback", "four saves in one second, back, a save there at once, forward: that save is what opens", (await x.see()) === "a,b,c,d,e|4", await x.see());
  const st = (await x.save(body(["a", "b", "c", "d", "e", "f"], 4))).st; ok("goback", "and the next save builds on it, for both servers", st === 200 && (await x.see()) === "a,b,c,d,e,f|4" && x.seen((await x.before.get()).settings) === "a,b,c,d,e,f|4", await x.see());
  await x.before.put(body(["e"], 1)); await x.see(); await x.before.put(body(["e", "g"], 1)); ok("goback", "back and forward twice: the last save each time", (await x.see()) === "e,g|1", await x.see());
  // KV may still show another part of the world the record from before the update for a minute
  const y = await fresh(); await y.before.put(body(["v1"], 1)); const v1 = y.rig.KV.m.get(y.KEY); await y.save(body(["v1", "v2"], 1)); y.rig.KV.m.set(y.KEY, v1); ok("goback", "a late look at the record from before the update doesn't undo a save", (await y.see()) === "v1,v2|1", await y.see());
  // the previous server never got the last save, then saved something itself
  const z = await fresh(); await z.save(body(["a"], 1)); const up = secondDown(z.rig); const r = await z.save(body(["a", "late"], 1)); up(); await z.before.put(body(["a", "there"], 1)); await z.see();
  ok("goback", "a save the previous server never saw and one it made itself: one opens, the other is kept and counted as open", r.st === 200 && z.old().some((o) => /^split/.test(o.k) && /late/.test(o.body)) && z.log("split") === 1, { now: await z.see(), kept: z.old().map((o) => o.k) });
  // a history the previous server can't take: it still opens it, and says no to saving instead of cutting it
  const w = await fresh(), many = [...Array(3000)].map((_, i) => "t" + i); await w.save(body(many, 1)); ok("goback", "3,000 trades, five times what the previous server saves, still open there in full", JSON.parse((await w.before.get()).settings["fm-trades"]).length === 3000, 0);
});
await run("second", async () => {
  const x = await fresh(); await x.save(body(["a"], 1)); const up = secondDown(x.rig), r = await x.save(body(["a", "b"], 1)); const st = await (await x.rig.call("/data/saves-status", "visitor")).json();
  ok("second", "the second copy fails twice: the save is in the database, so it is answered ok and opens everywhere", r.st === 200 && (await x.see()) === "a,b|1", { r, now: await x.see() });
  ok("second", "and the late copy shows, without saying whose", st.late === 1 && Object.keys(st).every((k) => ["ok", "late", "seconds"].includes(k)) && x.log("secondfailed") === 1, st);
  x.rig.step(2000); ok("second", "after half an hour the site's watchdog sees it as a fault", (await (await x.rig.call("/data/saves-status", "visitor")).json()).ok === false, 0);
  up(); await S.repairMirrors(x.rig.env); const after = await (await x.rig.call("/data/saves-status", "visitor")).json(); ok("second", "the five-minute job writes it again", x.seen((await x.before.get()).settings) === "a,b|1" && after.late === 0 && after.ok, { kv: x.seen((await x.before.get()).settings), after });
  // two saves whose second copies overtake each other
  const y = await fresh(), put = y.rig.KV.put; let k = 0; y.rig.KV.put = async (a, b) => { if (/^settings:/.test(a) && k++ === 0) await new Promise((r) => setTimeout(r, 300)); return put(a, b); };
  const first = y.save(body(["one"], 1)); await new Promise((r) => setTimeout(r, 80)); await Promise.all([first, y.save(body(["one", "two"], 1))]); y.rig.KV.put = put;
  ok("second", "a slow second copy never lands on top of a newer one", y.seen((await y.before.get()).settings) === "one,two|1", y.seen((await y.before.get()).settings));
  // something else changed or removed the second copy
  await y.rig.KV.put(y.KEY, JSON.stringify({ settings: body(["one"], 1), updated: 1, v: 1 })); y.rig.step(300); await S.repairMirrors(y.rig.env, true); ok("second", "the hourly check finds a second copy that is not the newest and puts it right", y.seen((await y.before.get()).settings) === "one,two|1", y.seen((await y.before.get()).settings));
  await y.rig.KV.delete(y.KEY); await S.repairMirrors(y.rig.env, true); ok("second", "or one that is gone", y.seen((await y.before.get()).settings) === "one,two|1", 0);
});
await run("failures", async () => {
  // the database stops answering at every step of a save, one step at a time
  let steps = 0, wrong = [];
  for (let k = 0; k < 60; k++) {
    const x = await fresh(); await x.save(body(["a"], 1)); const at = (await x.call()).updated; let c = 0, hit = false; const boom = () => { if (c++ === k) { hit = true; throw new Error("storage failed"); } };
    const P = x.rig.DB.prepare, wrap = (s) => ({ run: async () => { boom(); return s.run(); }, all: async () => { boom(); return s.all(); }, first: async () => { boom(); return s.first(); }, bind: (...a) => wrap(s.bind(...a)) }); x.rig.DB.prepare = (q) => wrap(P(q));
    const r = await x.call({ settings: body(["a", "b"], 1), base: at }); x.rig.DB.prepare = P; if (!hit) break; steps++; const now = await x.see(); if (r.st === 200 ? now !== "a,b|1" : now !== "a|1") wrong.push({ step: k + 1, answered: r.st, now });
  }
  ok("failures", "the database fails at each of " + steps + " steps of a save: the answer always matches what is stored", steps > 5 && !wrong.length, { steps, wrong });
  const y = await fresh(); await y.save(body(["a"], 1)); const at = (await y.call()).updated, P = y.rig.DB.prepare; y.rig.DB.prepare = () => { throw new Error("down"); }; const r = await y.call({ settings: body(["b"], 1), base: at }), g = await y.call(); y.rig.DB.prepare = P;
  ok("failures", "the database down altogether: the save is refused, reading says try again, and nothing is lost", r.st === 503 && !r.ok && g.st === 503 && (await y.see()) === "a|1", { r, g });
  // the move from the old storage is cut off after any step
  const z = await fresh(); await z.before.put(body(["kv"], 3)); const Q = z.rig.DB.prepare; z.rig.DB.prepare = (q) => { if (/INSERT INTO settings \(/.test(q)) throw new Error("cut off"); return Q(q); }; const m = await z.call(); z.rig.DB.prepare = Q;
  ok("failures", "an account's move to the database cut off half way: nothing is lost and the next try finishes it", m.st === 503 && (await z.see()) === "kv|3" && (await z.save(body(["kv", "n"], 3))).st === 200 && (await z.see()) === "kv,n|3", await z.see());
  const w = await fresh(); await w.before.put(body(["kv"], 3)); const both = await Promise.all([w.call(), w.call(), w.call()]); ok("failures", "three devices open an account for the first time after the update at once: one copy, the same for all", new Set(both.map((b) => b.updated + w.seen(b.settings))).size === 1 && w.sq.prepare("SELECT COUNT(*) AS n FROM settings").get().n === 1, both.map((b) => b.st));
});
await run("size", async () => {
  const x = await fresh(), many = (n) => ({ "fm-trades": JSON.stringify([...Array(n)].map((_, i) => ({ id: "mc" + i.toString(36).padStart(10, "0"), i: STEEL, side: "buy", q: 1, p: 13000000, t: 1797000000000 + i }))) }), count = async () => JSON.parse((await x.call()).settings["fm-trades"] || "[]").length;
  for (const k of [599, 600, 601, 1200, 5000, 12000]) { const r = await x.save(many(k)); ok("size", k + " trades are saved and all open again", r.st === 200 && (await count()) === k, { answered: r.st, open: await count() }); }
  const r = await x.save(many(16000)); ok("size", "16,000 are past the limit: refused, and the 12,000 stay", r.st === 413 && (await count()) === 12000, r.st);
  const s = await x.call(), l = JSON.parse(s.settings["fm-trades"]); l.pop(); const d = await x.call({ settings: { "fm-trades": JSON.stringify(l) }, base: s.updated }); ok("size", "near the limit one can still be taken off", d.st === 200 && (await count()) === 11999, d.st);
});
await run("copies", async () => {
  const x = await fresh(); for (let d = 0; d < 14; d++) { await x.save(body(["day" + d], 1)); x.rig.step(86400); } const days = () => x.old().filter((o) => /^day/.test(o.k)).length, had = days();
  for (let i = 0; i < 60; i++) await x.call({ settings: body(["page" + i], 2) }); ok("copies", "60 saves from an out-of-date page push out no daily copy", had >= 12 && days() === had, { had, now: days() });
  for (let i = 0; i < 40; i++) await x.save(body(["busy" + i], 1)); ok("copies", "nor do 40 saves in an hour on a busy account", days() >= had, { had, now: days() });
  const y = await fresh(), all = [...Array(30)].map((_, i) => "t" + i); await y.save(body(all, 1)); await y.save(body(all.concat("last"), 1)); await y.save(body([], 0)); ok("copies", "a save that empties a list keeps the list as it was just before", y.old().some((o) => /^cut/.test(o.k) && /last/.test(o.body)), y.old().map((o) => o.k));
  const z = await fresh(), big = (k) => ({ "fm-trades": JSON.stringify([...Array(10000)].map((_, i) => ({ id: k + i, i: STEEL, side: "buy", q: 1, p: 13000000, t: 1797000000000 + i }))) }); for (let i = 0; i < 16; i++) { await z.save(big("h" + i)); z.rig.step(3600); } const sum = z.old().reduce((a, o) => a + o.body.length, 0);
  ok("copies", "a very large account's copies stay under 12 MB together, the daily one kept", sum <= 12e6 && z.old().some((o) => /^day/.test(o.k)), { mb: sum / 1e6, kinds: z.old().map((o) => o.k) });
  ok("copies", "one account's copies are never another's", !x.old(IDS.club).length && !(await x.call(null, "club")).updated, 0);
});
console.log(bad ? bad + " of " + n + " failed" : "all " + n + " ok"); process.exit(bad ? 1 : 0);
