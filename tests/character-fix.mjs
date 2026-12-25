// The owner corrects a scanner's character on the admin page (worker/src/earn.js /admin/payouts/confirm with payto and
// drop): the right character becomes the one pay goes to, the wrong one leaves the account and is freed, the wrong
// name is never offered to the player again, and every claim not paid yet follows. Made-up names and accounts, a fake
// KV and a real SQLite standing in for D1; no network. Run: node tests/character-fix.mjs   EARN=<file> checks another copy
import { DatabaseSync } from "node:sqlite"; import path from "node:path"; import { fileURLToPath, pathToFileURL } from "node:url";
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "../worker/src/");
const { earnRoute, status } = await import(pathToFileURL(process.env.EARN || SRC + "earn.js").href);
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 400))); if (!c) fails++; };
globalThis.fetch = async (u) => { u = String(u); if (u.includes("classicrank.com")) return new Response(JSON.stringify({ name: decodeURIComponent(u.split("/characters/")[1].split("?")[0]) })); return new Response("{}", { status: 404 }); };
let sq, kv, env, ME;
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });
const H = { whoami: async () => ME, isAdmin: (a) => !!a && a.id === "admin1", json, newCode: async () => "LNK234" };
const call = async (p, body) => { const url = new URL("https://api.maplefm.gg" + p); const r = await earnRoute(new Request(url, { method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined }), env, url, H); return { s: r.status, j: await r.json() }; };
const A = (id) => JSON.parse(kv.get("acct:" + id) || "null");
const claims = (acct) => sq.prepare("SELECT week, status, world, ign FROM claims WHERE acct = ? ORDER BY week").all(acct).map((r) => Object.assign({}, r));
const logs = (w) => sq.prepare("SELECT detail FROM paylog WHERE what = ?").all(w).map((r) => JSON.parse(r.detail));
async function fresh() {
  if (!sq) sq = new DatabaseSync(":memory:"); else for (const t of ["hud", "claims", "paylog", "nxrate"]) sq.exec("DELETE FROM " + t); kv = new Map();   // the Worker makes its tables once per load
  const D1 = { prepare(sql) { const st = { a: [], bind(...a) { st.a = a.map((v) => v === undefined ? null : v); return st; }, async run() { return { meta: { changes: Number(sq.prepare(sql).run(...st.a).changes) } }; }, async all() { return { results: sq.prepare(sql).all(...st.a) }; }, async first() { return sq.prepare(sql).get(...st.a) || null; } }; return st; }, async batch(v) { for (const s of v) await s.run(); return []; } };
  const KV = { async get(k, t) { const v = kv.get(k); return v == null ? null : t === "json" || (t && t.type === "json") ? JSON.parse(v) : v; }, async put(k, v) { kv.set(k, String(v)); }, async delete(k) { kv.delete(k); }, async list({ prefix }) { return { keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; } };
  env = { INBOX_DB: D1, ACCOUNTS: KV, DISCORD_BOT_TOKEN: "t" };
  ME = { id: "admin1", name: "Owner" }; kv.set("acct:admin1", JSON.stringify(ME));
  await call("/admin/payouts");                                    // makes the tables the first time
  // the player: their scanner misread the name as "Tiwe" and they confirmed it on Earn; pay goes to it
  kv.set("acct:301", JSON.stringify({ id: "301", name: "playerone", inGuild: true, watchers: [{ hid: "aaaa111122223333", at: 1 }], ign: "Tiwe", payTo: { ign: "Tiwe", world: "Zenith" }, chars: [{ ign: "Tiwe", world: "Zenith", at: 1, how: "screen", lookup: true }] }));
  kv.set("char:Zenith:tiwe", "301");
  // someone else, set up properly
  kv.set("acct:302", JSON.stringify({ id: "302", name: "playertwo", inGuild: true, watchers: [{ hid: "bbbb111122223333", at: 1 }], ign: "Otherone", payTo: { ign: "Otherone", world: "Windia" }, chars: [{ ign: "Otherone", world: "Windia", at: 1, how: "screen" }] }));
  kv.set("char:Windia:otherone", "302");
  const add = (week, acct, world, ign, st) => sq.prepare("INSERT INTO claims (week, acct, world, ign, credits, mesos, rate, status, t_open) VALUES (?, ?, ?, ?, 10, 1000, 100, ?, 1)").run(week, acct, world, ign, st);
  add("2026-12-07", "301", "Zenith", "Tiwe", "paid"); add("2026-12-14", "301", "Zenith", "Tiwe", "claimed"); add("2026-12-21", "301", "Zenith", "Tiwe", "open"); add("2026-12-28", "301", "Zenith", "Tiwe", "setup");
  add("2026-12-21", "302", "Windia", "Otherone", "open");
}
const FIX = { to: "301", ign: "Rightname", world: "Zenith", payto: true, drop: { ign: "Tiwe", world: "Zenith" }, note: "corrected" };

await fresh();
let r = await call("/admin/payouts/confirm", FIX), a = A("301");
ok("the owner's correction is accepted, and says where pay goes and how many claims moved", r.s === 200 && r.j.payTo.ign === "Rightname" && r.j.payTo.world === "Zenith" && r.j.claims === 3, r);
ok("pay goes to the right character, and the account's name is it", a.payTo.ign === "Rightname" && a.payTo.world === "Zenith" && a.ign === "Rightname", a);
ok("the wrong character leaves the account; the right one is there, set by the owner", a.chars.length === 1 && a.chars[0].ign === "Rightname" && a.chars[0].how === "admin", a.chars);
ok("the right name is held for this account; the wrong one is freed", kv.get("char:Zenith:rightname") === "301" && !kv.has("char:Zenith:tiwe"));
ok("the wrong name is never offered to the player again", (a.notMine || []).includes("tiwe"), a.notMine);
let c = claims("301");
ok("the open, claimed and waiting claims now say the right character", c.filter((x) => x.status !== "paid").every((x) => x.ign === "Rightname" && x.world === "Zenith"), c);
ok("a claim already paid keeps the name it was paid to", c.find((x) => x.status === "paid").ign === "Tiwe", c);
ok("nobody else's claim or account changes", claims("302")[0].ign === "Otherone" && A("302").payTo.ign === "Otherone" && kv.get("char:Windia:otherone") === "302");
const lg = logs("char-admin").at(-1);
ok("the change is in the pay log: who, the old and new character, how many claims", lg && lg.payTo.ign === "Rightname" && lg.drop.ign === "Tiwe" && lg.claims === 3, lg);
const st = await status(env, a);
ok("Earn shows setup done with pay to the right character", st.ready !== undefined && st.payTo.ign === "Rightname" && st.steps.character, st.payTo);
r = await call("/admin/payouts/confirm", FIX);
ok("pressed twice: accepted, nothing more changes (the wrong name is already gone, no claim moves again)", r.s === 200 && r.j.claims === 0 && A("301").payTo.ign === "Rightname" && A("301").chars.length === 1 && claims("301").filter((x) => x.ign === "Rightname").length === 3, r);
r = await call("/admin/payouts/confirm", Object.assign({}, FIX, { ign: "Fourthone" }));
ok("but removing a name that's already gone while setting a NEW character is refused", r.s === 400 && A("301").payTo.ign === "Rightname", r);
r = await call("/admin/payouts/confirm", Object.assign({}, FIX, { drop: undefined }));
ok("confirmed again without removing anything: same result, no claim touched twice", r.s === 200 && r.j.claims === 0 && A("301").chars.length === 1, r);
const ov = (await call("/admin/overview")).j, row = (ov.scanners || []).find((x) => x.acct === "301");
ok("the admin page's Scanners row shows the right character", row && row.ign === "Rightname" && row.world === "Zenith", row);

// the freed name can be set up by whoever really plays it
kv.set("acct:303", JSON.stringify({ id: "303", name: "realtiwe", inGuild: true, watchers: [{ hid: "cccc111122223333", at: 1 }], chars: [] }));
r = await call("/admin/payouts/confirm", { to: "303", ign: "Tiwe", world: "Zenith" });
ok("the freed name can go to the person who really plays it", r.s === 200 && kv.get("char:Zenith:tiwe") === "303" && A("303").payTo.ign === "Tiwe", r);

// the wrong name's key belongs to someone else: it stays theirs
await fresh(); kv.set("char:Zenith:tiwe", "302");
r = await call("/admin/payouts/confirm", FIX);
ok("the removed name's key stays with the account that really holds it", r.s === 200 && kv.get("char:Zenith:tiwe") === "302" && !A("301").chars.some((c) => c.ign === "Tiwe"), r);
// an expired claim keeps its name; names match whatever the case
await fresh(); sq.prepare("INSERT INTO claims (week, acct, world, ign, credits, mesos, rate, status, t_open) VALUES ('2026-11-30', '301', 'Zenith', 'Tiwe', 1, 1, 1, 'expired', 1)").run();
r = await call("/admin/payouts/confirm", Object.assign({}, FIX, { drop: { ign: "tIWE", world: "Zenith" } }));
ok("the name to remove matches whatever its case", r.s === 200 && !A("301").chars.some((c) => c.ign === "Tiwe") && !kv.has("char:Zenith:tiwe"), r);
ok("an expired claim keeps the name it had", claims("301").find((x) => x.status === "expired").ign === "Tiwe" && r.j.claims === 3, claims("301"));
// the claim update fails after the account was saved: pressing again finishes the job
await fresh();
{ const real = env.INBOX_DB.prepare; env.INBOX_DB.prepare = (sql) => { const st = real(sql); if (/^UPDATE claims/.test(sql)) st.run = async () => { throw new Error("db down"); }; return st; };
  let threw = false; try { await call("/admin/payouts/confirm", FIX); } catch (e) { threw = true; } env.INBOX_DB.prepare = real;
  ok("the database fails on the claims: the account is already fixed, the claims still old", threw && A("301").payTo.ign === "Rightname" && claims("301").some((x) => x.ign === "Tiwe" && x.status === "open")); }
r = await call("/admin/payouts/confirm", FIX);
ok("pressing again with the same boxes ticked finishes it: the claims move", r.s === 200 && r.j.claims === 3 && claims("301").filter((x) => x.status !== "paid").every((x) => x.ign === "Rightname"), r);

// a name that isn't on the account, beside a character that is but isn't the pay-to: refused, not taken as a retry
await fresh(); { const x = A("301"); x.chars.push({ ign: "Secondone", world: "Windia", at: 1, how: "screen" }); kv.set("acct:301", JSON.stringify(x)); kv.set("char:Windia:secondone", "301"); }
r = await call("/admin/payouts/confirm", { to: "301", ign: "Secondone", world: "Windia", payto: true, drop: { ign: "Nothere", world: "Zenith" } });
ok("removing a name that was never there is refused even when the new character is already on the account", r.s === 400 && A("301").payTo.ign === "Tiwe" && claims("301").every((x) => x.ign === "Tiwe"), r);

// refusals change nothing at all
for (const [name, body, code] of [
  ["a character that isn't on the account", Object.assign({}, FIX, { drop: { ign: "Nothere", world: "Zenith" } }), 400],
  ["the same character in another world", Object.assign({}, FIX, { drop: { ign: "Tiwe", world: "Windia" } }), 400],
  ["dropping the very character being set", Object.assign({}, FIX, { ign: "Tiwe" }), 400],
  ["a right name already on someone else's account", Object.assign({}, FIX, { ign: "Otherone", world: "Windia" }), 409],
  ["no world", Object.assign({}, FIX, { world: "Nowhere" }), 400]]) {
  await fresh(); const before = JSON.stringify([...kv.entries()].sort()) + JSON.stringify(claims("301"));
  r = await call("/admin/payouts/confirm", body);
  ok("refused, and nothing changed: " + name, r.s === code && JSON.stringify([...kv.entries()].sort()) + JSON.stringify(claims("301")) === before, r);
}
await fresh(); ME = { id: "301", name: "playerone" };
r = await call("/admin/payouts/confirm", FIX);
ok("only the owner can do it", r.s === 403 && A("301").payTo.ign === "Tiwe" && kv.get("char:Zenith:tiwe") === "301", r);

// the old use of the button (no payto, no drop) works as before
await fresh();
r = await call("/admin/payouts/confirm", { to: "301", ign: "Secondone", world: "Windia" }); a = A("301");
ok("adding a second character without payto keeps pay where it was, and moves no claim", r.s === 200 && a.payTo.ign === "Tiwe" && a.chars.length === 2 && r.j.claims === 0 && claims("301").every((x) => x.ign === "Tiwe"), r);
r = await call("/admin/payouts/confirm", { to: "301", ign: "Secondone", world: "Windia", drop: { ign: "Tiwe", world: "Zenith" } }); a = A("301");
ok("removing the pay-to character moves pay to the new one even without payto", r.s === 200 && a.payTo.ign === "Secondone" && a.payTo.world === "Windia" && r.j.claims === 3, r);
r = await call("/admin/payouts/confirm", { to: "301", ign: "Thirdone", world: "Zenith", payto: true }); a = A("301");
ok("with payto and nothing removed, pay moves to the new character and the old one stays on the account", r.s === 200 && a.payTo.ign === "Thirdone" && a.ign === "Thirdone" && a.chars.length === 2 && r.j.claims === 3 && kv.get("char:Windia:secondone") === "301", r);
kv.set("acct:304", JSON.stringify({ id: "304", name: "fresh", inGuild: true, watchers: [{ hid: "dddd111122223333", at: 1 }], chars: [] }));
r = await call("/admin/payouts/confirm", { to: "304", ign: "Newplayer", world: "Windia" });
ok("a scanner with no character yet: confirmed and pay goes to it, as before", r.s === 200 && A("304").payTo.ign === "Newplayer", r);
console.log(fails ? fails + " FAILED" : "all passed"); process.exit(fails ? 1 : 0);
