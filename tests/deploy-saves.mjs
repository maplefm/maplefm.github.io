// Saves going on while the Worker is changed, forward and back (owner, Dec 22 2026: "deployment interruptions" and
// "rollback during active saves"). Several devices of made-up accounts keep saving while one version takes over from the
// other. As at Cloudflare, both versions answer for a while, and a KV read can be up to a minute old.
//
//   OLD_ROOT=<checkout of the previous version> node --experimental-sqlite tests/deploy-saves.mjs [runs]
//
//   paused    the procedure: previous version, saving paused, new version, and back the same way. No confirmed save may
//             be lost, except one the PREVIOUS version confirmed (it has always let two devices overwrite each other)
//   stuck     a deployment that stops halfway: some places keep saving paused for minutes. Nothing confirmed may be lost
//   direct    without the pause. Must lose some, or this test couldn't see a loss
import { fileURLToPath, pathToFileURL } from "url"; import fs from "fs"; import os from "os"; import path from "path"; import { execFileSync } from "child_process";
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), OLD = process.env.OLD_ROOT, RUNS = Number(process.argv[2] || 60);
if (!OLD) { console.log("FAIL deploy-saves needs OLD_ROOT=<checkout of the previous version>"); process.exit(1); }
let bad = 0; const ok = (t, c, x) => { console.log((c ? "ok   " : "FAIL ") + t + (c && x === undefined ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
// the paused versions, made by the same tool that is used for the real thing
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "saves-")), paused = (root, n) => { const d = path.join(tmp, n); fs.mkdirSync(path.join(d, "tests/signedin"), { recursive: true }); fs.copyFileSync(path.join(HERE, "tests/signedin/rig.mjs"), path.join(d, "tests/signedin/rig.mjs")); fs.mkdirSync(path.join(d, "worker")); execFileSync("python3", [path.join(HERE, "worker/tools/pause-saves.py"), path.join(root, "worker/src"), path.join(d, "worker/src")]); return d; };
const ROOT = { old: OLD, oldpaused: paused(OLD, "oldpaused"), new: HERE, newpaused: paused(HERE, "newpaused") };
const makers = {}; for (const [k, r] of Object.entries(ROOT)) makers[k] = (await import(pathToFileURL(path.join(r, "tests/signedin/rig.mjs")).href)).makeRig;
const J = JSON.stringify, tr = (id) => ({ id, i: "Item " + id, side: "buy", q: 1, p: 5, t: 1 });

async function run(seed, plan, nomarks) {
  let s = seed * 7919 + 17; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }, pick = (l) => l[Math.floor(rnd() * l.length)];
  const base = await makers.new({}), KV = base.KV, raw = { get: KV.get, put: KV.put }, seen = {}; let place = "a", t = 0;
  // Cloudflare's KV: each place keeps what it last read for a minute, a write shows at once only where it was made
  KV.get = async (k, ty) => { if (!/^settings:/.test(k)) return raw.get(k, ty); const c = seen[place + k]; let v; if (c && t - c.t < 60) v = c.v; else { v = await raw.get(k); seen[place + k] = { v, t }; } return v == null ? null : ty === "json" ? JSON.parse(v) : v; };
  KV.put = async (k, v) => { await raw.put(k, v); if (/^settings:/.test(k)) seen[place + k] = { v, t }; };
  const rigs = {}; for (const k of Object.keys(ROOT)) rigs[k] = await makers[k]({ env: { ACCOUNTS: KV, INBOX_DB: base.DB } });
  const tick = (x) => { t += x; for (const r of Object.values(rigs)) r.clock.off += x * 1000; };
  // which version answers: for half a minute after a change it can be either, and in a stuck one a place stays behind
  let from = "old", to = "old", since = -99, stay = null; const ver = () => (stay === place ? from : t - since > 30 || rnd() < (t - since) / 30 ? to : from);
  const go = (v) => { from = to; to = v; since = t; };
  // a device as the page works: reads the account, puts its own changes on top, says what it started from
  const devs = []; for (const [who, n] of [["member", 3], ["club", 2]]) for (let i = 0; i < n; i++) devs.push({ who, name: who[0] + i, place: "ab"[i % 2], list: [], base: [], at: 0, n: 0, phase: 0, undo: [], chain: ["0"], nomarks });
  const confirmed = {}, end = {}; let refused = 0, saves = 0;
  // (with the page's marks: a copy built on one this device's save was built on, but not on that save, passed it over)
  const take = (d, s2) => {
    const at = Number(s2.updated || 0); if (at < d.at) return at; const st = s2.settings || {}, th = JSON.parse(st["fm-trades"] || "[]").map((x) => x.id), m = st["fm-seen"] ? JSON.parse(st["fm-seen"]) : null, c = m ? [m.id].concat(m.on) : [at ? "r" + at : "0"], was = new Set(d.base), mine = new Set(d.list), over = new Set();
    if (m && !d.nomarks) for (const u of d.undo.filter((u) => !c.includes(u.id) && u.on.some((x) => over.has(x) || c.includes(x)) && over.add(u.id))) { u.add.forEach((x) => was.delete(x)); u.del.forEach((x) => was.add(x)); d.undo = d.undo.filter((y) => y !== u); }
    d.list = th.filter((x) => mine.has(x) || !was.has(x)).concat(d.list.filter((x) => !th.includes(x) && !was.has(x))); d.base = th; d.at = at; d.chain = c; return at;
  };
  const step = async (d) => {
    place = d.place; const v = ver(), r = rigs[v];
    if (d.phase === 0) { if (!d.quiet) { if (d.list.length > 2 && rnd() < 0.2) { const x = pick(d.list); d.list = d.list.filter((y) => y !== x); (d.off = d.off || []).push(x); } else { const x = d.name + "-" + d.n++; d.list.push(x); } } const g = await r.call("/me/settings", d.who); if (g.status !== 200) return; d.from = take(d, await g.json()); d.phase = 1; return; }
    const sent = d.list.slice(), id = "s" + ++saves, mark = J({ id, on: d.chain.slice(0, 60) }), res = await r.call("/me/settings", d.who, { method: "POST", headers: { "Content-Type": "application/json" }, body: J({ settings: { "fm-trades": J(sent.map(tr)), "fm-seen": mark }, base: d.from }) }), j = await res.json();
    if (res.status === 200) { const was = new Set(d.base); for (const x of sent) if (!was.has(x)) confirmed[d.who + "|" + x] = v; for (const x of d.off || []) if (!sent.includes(x) && confirmed[d.who + "|" + x]) end[d.who + "|" + x] = v; d.off = []; d.undo = d.undo.concat({ id, on: d.chain.slice(0, 20), add: sent.filter((x) => !was.has(x)), del: d.base.filter((x) => !sent.includes(x)) }).slice(-200); d.chain = [id].concat(d.chain).slice(0, 61); d.base = sent; d.at = j.updated; d.phase = 0; }
    else if (res.status === 409 && j.settings) d.from = take(d, j); else { refused++; d.phase = 0; }
  };
  const play = async (secs, who = devs) => { const stop = t + secs; while (t < stop) { tick(1 + Math.floor(rnd() * 5)); await step(pick(who)); } };
  // until now one device an account, so what the previous version loses on an ordinary day isn't counted
  await play(90, [devs[0], devs[3]]); tick(70); await plan({ go, play, stick: (p) => { stay = p; }, tick });
  // the end: everyone comes back to the new version until nothing changes
  stay = null; if (to !== "new") go("new"); tick(100); for (let k = 0; k < 3; k++) for (const d of devs) { d.quiet = 1; d.phase = 0; for (let i = 0; i < 6; i++) { await step(d); if (d.phase === 0) break; } tick(3); }
  const lost = { old: 0, new: 0, kept: 0, back: 0 }; for (const who of ["member", "club"]) { place = "a"; const have = new Set(JSON.parse((await (await rigs.new.call("/me/settings", who)).json()).settings["fm-trades"]).map((x) => x.id)), copies = base.DB.sq.prepare("SELECT body FROM settings_old").all().map((x) => x.body).join();
    for (const [k, v] of Object.entries(end)) { const [w, x] = k.split("|"); if (w === who && v === "new" && have.has(x)) lost.back++; }
    for (const [k, v] of Object.entries(confirmed)) { const [w, x] = k.split("|"); if (w !== who || have.has(x) || end[k]) continue; lost[v === "old" ? "old" : "new"]++; if (copies.includes('\\"' + x + '\\"')) lost.kept++; } }
  return { n: Object.keys(confirmed).length, refused, lost };
}
const PLANS = {
  paused: async ({ go, play }) => { go("oldpaused"); await play(100); go("new"); await play(240); go("newpaused"); await play(100); go("oldpaused"); await play(100); go("new"); await play(120); },
  stuck: async ({ go, play, stick }) => { go("oldpaused"); await play(100); stick("b"); go("new"); await play(240); stick(null); await play(120); stick("a"); go("newpaused"); await play(200); stick(null); await play(60); go("new"); await play(120); },
  direct: async ({ go, play }) => { go("new"); await play(240); go("old"); await play(240); go("new"); await play(120); },
};
for (const [name, plan] of Object.entries(PLANS)) for (const nomarks of name === "stuck" ? [false] : [false, true]) {
  const sum = { runs: RUNS, confirmed: 0, refused: 0, lostNew: 0, lostOld: 0, stillKept: 0, back: 0 };
  for (let i = 1; i <= RUNS; i++) { const r = await run(i, plan, nomarks); sum.confirmed += r.n; sum.refused += r.refused; sum.lostNew += r.lost.new; sum.lostOld += r.lost.old; sum.stillKept += r.lost.kept; sum.back += r.lost.back; }
  const n = name + (nomarks ? ", pages without the marks" : "");
  if (nomarks) ok(n + ": this test does see confirmed saves passed over", sum.lostNew + sum.lostOld > 0, sum);
  else if (name === "direct") console.log("     " + n + " (for comparison, not the procedure) | " + J(sum));
  else ok(n + ": no confirmed save is lost, whichever version confirmed it, no removal comes back, and saves were refused while paused", sum.lostNew + sum.lostOld === 0 && sum.back === 0 && sum.refused > 0 && sum.confirmed > RUNS * 20, sum);
}
fs.rmSync(tmp, { recursive: true, force: true }); console.log(bad ? bad + " failed" : "all ok"); process.exit(bad ? 1 : 0);
