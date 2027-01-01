// The accounts backup Worker (worker-backup/), offline, with made-up accounts. No network, no real key.
// Run: node --experimental-sqlite tests/backup-worker.mjs            planted faults: add "faults"
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os"; import { join } from "node:path"; import { pathToFileURL } from "node:url";
import { fakeEnv, fill, A, trades, ODD } from "./backup-fake.mjs";
import { tick } from "../worker-backup/src/index.js";
import worker from "../worker-backup/src/index.js";
import { makeRecoveryKey, unlock, pubOf, fingerprint } from "../worker-backup/src/seal.js";
import { leftOut, newer as since, openCopy, testKey, putBack, oneAccount, savedLists, sealKept } from "../worker-backup/src/open.js";
import { toDelete, makeId, idTime, V1, STATUS, stored } from "../worker-backup/src/copy.js";
import { RECOVERY_PUBLIC_KEY } from "../worker-backup/src/key.js";
import { keyKind, tableKind } from "../worker-backup/src/kinds.js";
const wait = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...x) => wait(f, ms / 50, ...x);      // the pauses between tries, made short
let bad = 0, n = 0; const ok = (what, x, seen) => { n++; if (!x) { bad++; console.log("FAIL " + what + (seen === undefined ? "" : "  saw: " + JSON.stringify(seen).slice(0, 300))); } else console.log("ok   " + what); };
const throws = async (fn) => { try { await fn(); return ""; } catch (e) { return e.message; } };
const owner = await makeRecoveryKey(), other = await makeRecoveryKey(), T0 = 1798000000;
const rig = async (o = {}) => { const clock = { t: T0 }, f = fakeEnv(clock); await fill((k, v, x) => f.env.ACCOUNTS.put(k, v, x), async (s, ...a) => f.env.INBOX_DB.sq.prepare(s).run(...a), T0, o.n || 60, o.big || [600, 9000, 9000, 9000]); f.writes.kv = f.writes.db = 0;
  const logs = [], go = (pub = owner.pub) => tick(f.env, { pub, now: () => clock.t, log: (x) => logs.push(x) }), b = f.env.DATA.b, J = (k) => JSON.parse(new TextDecoder().decode(b.get(k).u));
  return { ...f, clock, logs, go, b, J, copies: () => [...b.keys()].filter((k) => k.endsWith("/manifest.json")).map((k) => k.slice(V1.length, -14)).sort(), marks: () => [...b.keys()].filter((k) => k.startsWith(STATUS)).map((k) => k.slice(STATUS.length)), get: (id) => async (p) => (b.get(V1 + id + "/" + p) || {}).u || null, last: () => J(STATUS + "last.json") }; };

// ---- a copy, what is in it, and what is not
let r = await rig(), m = await r.go();
ok("a first copy is made and marked ok", m.state === "ok" && r.copies().length === 1 && r.marks().includes(m.id + ".ok"), [m.state, m.why, r.marks()]);
ok("nothing is written to the accounts store or the database", r.writes.kv === 0 && r.writes.db === 0, r.writes);
ok("a long history is spread over parts, none read whole into one", m.parts.length > 1, m.parts.length);
let recs = await openCopy(m, r.get(m.id), owner.key); const keys = new Set(recs.filter((x) => x.k).map((x) => x.k));
ok("every lasting record is in it, character for character", [...r.env.ACCOUNTS.m].filter(([k]) => keyKind(k)[1] === "copy").every(([k, v]) => JSON.stringify(stored(recs.find((x) => x.k === k) || {})) === JSON.stringify(v.v)));
ok("a name with an unreadable character saved in it is copied as the text it is; a value that isn't text, byte for byte", recs.some((x) => x.k === "acct:" + A(3) && !x.enc && x.v.includes("Synth\ufffdtic 3")) && recs.some((x) => x.k === "feed:bytes" && x.enc === "base64" && String(stored(x)) === String(ODD)));
ok("quest logs and training builds are in it (the earlier backup left them out)", keys.has("quests:" + A(1)) && keys.has("build:" + A(3)));
ok("sign-in codes, tokens, counters and pictures are not", !["code:123456", "tb:apptoken", "hit:skip:1", "snap:board", "tipimg:0123"].some((k) => keys.has(k)));
ok("the database's own account tables are in it, turns, posts and visit days are not", recs.some((x) => x.t === "settings" && x.row) && recs.some((x) => x.t === "claims") && !recs.some((x) => ["turns", "posts", "signin"].includes(x.t)));
ok("earlier versions of the last day are in it, older ones were in earlier copies", recs.filter((x) => x.t === "settings_old" && x.row).length === 6, recs.filter((x) => x.t === "settings_old" && x.row).length);
const blob = [...r.b].map(([k, v]) => k + new TextDecoder("latin1").decode(v.u)).join("\n");
ok("nothing stored, listed or logged names an account or shows a value", !/90000000000000\d{4}|Synth|Work Gloves|hid1/.test(blob + r.logs.join()));
ok("the owner's page file holds the counts", r.last().last_copy.accounts === 60 && r.last().state === "ok" && r.last().copies === 1, r.last());

// ---- opening it
ok("copies are locked to the key the owner sent on Dec 23 2026, and to no other", (await fingerprint(RECOVERY_PUBLIC_KEY)) === "bd2fdb590a0107fe");
ok("another recovery key can't open it", (await throws(() => openCopy(m, r.get(m.id), other.key))) === "other_recovery_key" && (await throws(() => unlock(other.key, m.id, m.locks.map((l) => ({ ...l, to: "" }))))) !== "");
ok("the key test works from the manifest alone", (await testKey(m, owner.key)) === true && (await throws(() => testKey(m, other.key))) === "other_recovery_key");
ok("a mistyped recovery key is refused", (await throws(() => testKey(m, owner.key.slice(0, 20) + (owner.key[20] === "A" ? "B" : "A") + owner.key.slice(21)))) !== "");
const flip = (u, i) => { const c = u.slice(); c[i] ^= 1; return c; }, P = m.parts[0].name, whole = r.b.get(V1 + m.id + "/" + P).u;
ok("one changed byte: refused", (await throws(() => openCopy(m, async (p) => (p === P ? flip(whole, 500) : r.get(m.id)(p)), owner.key))) === "part_damaged");
ok("a cut part: refused", (await throws(() => openCopy(m, async (p) => (p === P ? whole.slice(0, -40) : r.get(m.id)(p)), owner.key))) === "part_damaged");
ok("a missing part: refused", (await throws(() => openCopy(m, async (p) => (p === P ? null : r.get(m.id)(p)), owner.key))) === "part_missing");
ok("a manifest that hides a part: refused", (await throws(() => openCopy({ ...m, parts: m.parts.slice(0, -1) }, r.get(m.id), owner.key))) === "manifest_damaged");

// ---- putting it back into an empty store, and into one that has moved on
let e = fakeEnv(r.clock); let rep = await putBack(recs, e.env, { now: T0 }); ok("without 'apply' nothing is written", e.writes.kv + e.writes.db === 0 && rep.would === rep.looked, rep);
rep = await putBack(recs, e.env, { now: T0, apply: true });
const dump = (x, t) => { try { return JSON.stringify(x.env.INBOX_DB.sq.prepare(`SELECT * FROM ${t}${t === "settings_old" ? " WHERE at > " + (T0 - 26 * 3600) : ""} ORDER BY 1, 2`).all()); } catch (x) { return "none"; } };
ok("a full restore gives back the same records, metadata and expiry", [...r.env.ACCOUNTS.m].filter(([k]) => keyKind(k)[1] === "copy").every(([k, v]) => JSON.stringify(e.env.ACCOUNTS.m.get(k)) === JSON.stringify(v)) && e.env.ACCOUNTS.m.size === keys.size, [e.env.ACCOUNTS.m.size, keys.size]);
ok("and the same tables, equal pay log rows included", ["settings", "settings_old", "claims", "paylog", "market_listings", "saves_log"].every((t) => dump(r, t) === dump(e, t) && dump(e, t) !== "none"), ["settings", "claims", "paylog"].filter((t) => dump(r, t) !== dump(e, t)));
e.writes.kv = e.writes.db = 0; rep = await putBack(recs, e.env, { now: T0, apply: true }); ok("doing it twice changes nothing more", e.writes.kv + e.writes.db === 0 && rep.wrote === 0, rep);
await e.env.ACCOUNTS.put("acct:" + A(999), "{}"); await putBack(recs, e.env, { now: T0, apply: true }); ok("a record the copy doesn't have is left alone", e.env.ACCOUNTS.m.has("acct:" + A(999)));
await e.env.ACCOUNTS.delete("kofi-tx:x1"); rep = await putBack(recs, e.env, { now: T0 + 91 * 86400, apply: true }); ok("a record that has lapsed since stays gone", !e.env.ACCOUNTS.m.has("kofi-tx:x1") && rep.lapsed === 1, rep.lapsed);
const one = oneAccount(recs, A(6)); ok("one player's things can be taken out alone", one.mine.some((x) => x.k === "settings:" + A(6)) && one.mine.some((x) => x.t === "claims") && one.mine.filter((x) => x.t === "paylog").length === 3 && one.linked.some((x) => x.k === "watcher:hid6") && !one.mine.some((x) => (x.k || "").includes(A(5))), one.mine.map((x) => x.k || x.t));
// the player has saved since the copy: a new trade, in both places, and one record more in the older-versions table's own slot
const newer = { "fm-trades": trades(1, "since-the-copy") }, kv6 = JSON.stringify({ settings: newer, updated: T0 + 50, v: T0 + 50 }), q = (sql, ...a) => e.env.INBOX_DB.sq.prepare(sql).all(...a).map((x) => ({ ...x }));
await e.env.ACCOUNTS.put("settings:" + A(6), kv6); e.env.INBOX_DB.sq.prepare("UPDATE settings SET body = ?, updated = ? WHERE id = ?").run(JSON.stringify(newer), T0 + 50, A(6)); const was6 = q("SELECT * FROM settings WHERE id = ?", A(6));
e.writes.kv = e.writes.db = 0; const dry = await putBack(one.mine, e.env, { now: T0 + 100, fresh: T0 + 100 }); ok("the dry run says how many newer records a restore would replace", dry.over === 2 && e.writes.kv + e.writes.db === 0, dry);
ok("with nowhere to keep them, a restore over newer records stops before the first write", (await throws(() => putBack(one.mine, e.env, { now: T0 + 100, apply: true, fresh: T0 + 100 }))) === "nothing_kept" && e.writes.kv + e.writes.db === 0, e.writes);
ok("so it does when keeping them fails", (await throws(() => putBack(one.mine, e.env, { now: T0 + 100, apply: true, fresh: T0 + 100, keep: async () => { throw new Error("bucket down"); } }))) === "bucket down" && e.writes.kv + e.writes.db === 0, e.writes);
let held = null, early = -1; rep = await putBack(one.mine, e.env, { now: T0 + 100, apply: true, fresh: T0 + 100, keep: async (old) => { early = e.writes.kv + e.writes.db; held = await sealKept(old, await pubOf(owner.key), T0 + 100); } });
const keptFiles = new Map(held.files), prior = await openCopy(JSON.parse(new TextDecoder().decode(keptFiles.get("manifest.json"))), async (n) => keptFiles.get(n), owner.key);
ok("the newer save is kept, sealed, before anything is written over it", early === 0 && prior.length === 2 && prior.some((x) => x.k === "settings:" + A(6) && x.v === kv6) && prior.some((x) => x.t === "settings" && JSON.stringify(x.row) === JSON.stringify(was6[0])), prior.length);
ok("and the kept file names nobody", !/90000000000000\d{4}|since-the-copy/.test([...keptFiles].map(([n, b]) => n + new TextDecoder("latin1").decode(b)).join()));
const s6 = JSON.parse(e.env.ACCOUNTS.m.get("settings:" + A(6)).v); ok("a player's list goes back as the newest save, in both places", s6.updated === T0 + 100 && JSON.parse(s6.settings["fm-trades"]).length === 6 && e.env.INBOX_DB.sq.prepare("SELECT updated u FROM settings WHERE id = ?").get(A(6)).u === T0 + 100, s6.updated);
await putBack(oneAccount(prior, A(6)).mine, e.env, { now: T0 + 200, apply: true, keep: async () => {} }); ok("what was kept can be put back: the restore is undone", e.env.ACCOUNTS.m.get("settings:" + A(6)).v === kv6 && JSON.stringify(q("SELECT * FROM settings WHERE id = ?", A(6))) === JSON.stringify(was6));
const kv7 = JSON.stringify({ settings: newer, updated: T0 + 260, v: T0 + 260 }); rep = await putBack(one.mine, e.env, { now: T0 + 250, apply: true, fresh: T0 + 250, keep: async () => { await e.env.ACCOUNTS.put("settings:" + A(6), kv7); } });
ok("a save that lands while a restore is running is left alone and counted", e.env.ACCOUNTS.m.get("settings:" + A(6)).v === kv7 && rep.moved === 1, rep);
// one player's lists go back without the rest of the account. Since the copy: a claim was paid, a listing sold, a pay name corrected
{ const id = A(6), sold = { t: "market_listings", row: { id: "LX", seller_id: id, seller_name: "Synthetic 6", item: "Work Gloves", status: "open", price: 5 } }, all = [...recs, sold], mine = oneAccount(all, id).mine;
  const l = savedLists(mine), z = fakeEnv(r.clock), s = z.env.INBOX_DB.sq; await putBack(all, z.env, { now: T0, apply: true }); const named = "{\"pay\":{\"ign\":\"Corrected\"}}";
  s.prepare("UPDATE claims SET status = 'paid' WHERE acct = ?").run(id); s.exec("UPDATE market_listings SET status = 'sold' WHERE id = 'LX'"); await z.env.ACCOUNTS.put("acct:" + id, named); await z.env.ACCOUNTS.put("settings:" + id, "{}");
  const q = await putBack(l.lists, z.env, { now: T0, apply: true, keep: async () => {} }); ok("one player's lists go back alone: a paid claim stays paid, a sold listing sold, a corrected pay name corrected", q.wrote > 0 && z.env.ACCOUNTS.m.get("settings:" + id).v !== "{}" && s.prepare("SELECT status FROM claims WHERE acct = ?").get(id).status === "paid" && z.env.ACCOUNTS.m.get("acct:" + id).v === named && s.prepare("SELECT status FROM market_listings WHERE id = 'LX'").get().status === "sold", q);
  ok("  and what was left alone is named, nothing is dropped in silence", [...l.rest.keys()].sort().join() === "acct:,claims,market_listings,paylog" && l.lists.length + [...l.rest.values()].flat().length === mine.length, [...l.rest.keys()]); }
// a trade written down after the copy, in one store only; a sale noted on an old one; and a list that only lost entries
{ const kv = (t, s = []) => ({ k: "settings:" + A(1), v: JSON.stringify({ settings: { "fm-trades": JSON.stringify(t), "fm-sell": JSON.stringify(s), "fm-night": "1" }, updated: 1 }) }), db = (t) => ({ t: "settings", row: { id: A(1), updated: 1, body: JSON.stringify({ "fm-trades": JSON.stringify(t) }) } }), a = { id: "a", p: 1 }, b = { id: "b", p: 2 }, c = { id: "c", p: 3 }, was = [kv([a, b], [{ i: "x" }]), db([a, b])];
  ok("what the player wrote down since the copy is counted, whichever store has it", since(was, [kv([a, b, c]), db([a, b])]) === 1 && since(was, [kv([a, b]), db([a, b, c])]) === 1 && since(was, [kv([a, b, c]), db([a, b, c])]) === 1);
  ok("  so is a sale noted on an old entry, and a new line on the sell list", since(was, [db([{ ...a, sold: 9 }, b])]) === 1 && since(was, [kv([a], [{ i: "x" }, { i: "y" }])]) === 1);
  ok("  a list that only lost entries, is damaged or has its fields in another order counts nothing", since(was, [kv([{ p: 2, id: "b" }]), db([])]) === 0 && since(was, [{ k: "settings:" + A(1), v: "not JSON" }, { t: "settings", row: { id: A(1), body: null } }]) === 0);
  const z = fakeEnv(r.clock); await putBack([kv([a])], z.env, { now: T0, apply: true }); let seen = null, err = ""; const now = z.env.ACCOUNTS.m.get("settings:" + A(1)).v; await putBack([kv([b])], z.env, { now: T0, show: async (x) => { seen = x; } });
  try { await putBack([kv([b])], z.env, { now: T0, apply: true, keep: async () => { err = "kept"; }, show: async () => { throw new Error("no"); } }); } catch (e) { err += e.message; }
  ok("  what would be written over is shown first, and a no then stops it with nothing kept or written", seen && seen.length === 1 && seen[0].v === now && err === "no" && z.env.ACCOUNTS.m.get("settings:" + A(1)).v === now, [seen, err]); }
{ const z = fakeEnv(r.clock); z.env.INBOX_DB.sq.exec("CREATE TABLE market_listings (id TEXT PRIMARY KEY, slot TEXT UNIQUE, price INTEGER); INSERT INTO market_listings VALUES ('new', 's1', 7)"); let got = []; await putBack([{ t: "market_listings", row: { id: "old", slot: "s1", price: 5 } }], z.env, { now: T0, apply: true, keep: async (x) => { got = x; } });
  ok("a row that would go because it shares another unique column is kept too", got.length === 1 && got[0].row.id === "new", got); }

// ---- the first real copy is made before the saved-data update has created its tables
{ const z = await rig({ n: 40, big: [600] }); for (const t of ["settings", "settings_old", "saves_log", "turns"]) z.env.INBOX_DB.sq.exec("DROP TABLE " + t); const a = await z.go();
  ok("tables that don't exist yet are normal: the copy is ok and every saved list is in it", a.state === "ok" && a.kinds["settings:"].n === 40 && !a.kinds["d1.settings"], [a.state, a.why, a.concerns]);
  z.env.INBOX_DB.sq.exec("CREATE TABLE settings (id TEXT PRIMARY KEY, updated INTEGER NOT NULL, body TEXT NOT NULL); INSERT INTO settings VALUES ('" + A(3) + "', 1, '{}')"); z.clock.t += 6 * 3600; const c = await z.go();
  ok("and once they appear they are picked up without a change here", c.state === "ok" && c.kinds["d1.settings"].n === 1, [c.state, c.why, c.concerns]); }

// ---- the timetable
r.clock.t += 3600; let x = await r.go(); ok("an hour later: no new copy, the stored one is re-read", x.state === "checked" && x.bad === 0 && r.copies().length === 1 && r.marks().includes("checked"), x);
r.clock.t += 5 * 3600; x = await r.go(); ok("six hours later: a second copy, the first untouched", x.state === "ok" && r.copies().length === 2 && r.env.DATA.over === 0 && x.previous === m.id, x);
r.b.get(V1 + m.id + "/" + P).u = flip(whole, 900); r.clock.t += 3600; x = await r.go(); ok("a stored copy that changed is noticed within the hour", x.bad === 1 && r.marks().includes(m.id + ".damaged") && r.last().last_check.damaged === 1, x);
r.b.delete(V1 + m.id + "/" + P); r.clock.t += 3600; ok("so is one with a part gone", (await r.go()).bad === 1);

// ---- a new recovery key
r = await rig({ n: 12, big: [] }); const k1 = await r.go(); r.clock.t += 6 * 3600; const k2 = await r.go(); const stored0 = JSON.stringify([...r.b].filter(([k]) => k.startsWith(V1)).map(([k, v]) => [k, String(v.u)])); r.clock.t += 3600; x = await r.go(other.pub);
ok("a new recovery key: the next hour makes a copy, it doesn't wait for the six hours", x.state === "ok" && x.key === (await fingerprint(other.pub)) && r.copies().length === 3, [x.state, r.copies().length]);
ok("  the new copy opens with the new key only", !!x.parts && (await openCopy(x, r.get(x.id), other.key)).length === x.records && (await throws(() => openCopy(x, r.get(x.id), owner.key))) === "other_recovery_key");
ok("  the earlier ones are untouched and still open with the earlier key only", JSON.stringify([...r.b].filter(([k]) => k.startsWith(V1) && !k.includes(x.id)).map(([k, v]) => [k, String(v.u)])) === stored0 && r.env.DATA.deletes === 0 && (await openCopy(k1, r.get(k1.id), owner.key)).length === k1.records && (await openCopy(k2, r.get(k2.id), owner.key)).length === k2.records && (await throws(() => openCopy(k2, r.get(k2.id), other.key))) === "other_recovery_key");
const same = []; for (let h = 1; h <= 6; h++) { r.clock.t += 3600; const y = await r.go(other.pub); same.push([y.state, y.bad]); } ok("  then every six hours as before, and the earlier copies are re-read like all others", same.map(([s]) => s).join() === "checked,checked,checked,checked,checked,ok" && same.slice(0, 5).every(([, b]) => b === 0), same);
r = await rig({ n: 12, big: [] }); await r.go(); r.fail.get = 99; r.clock.t += 3600; const f1 = await r.go(other.pub); r.fail.get = 0; r.clock.t += 3600; const f2 = await r.go(other.pub); ok("  a first try that fails is made up the next hour", f1.state === "failed" && f2.state === "ok" && f2.key !== k1.key, [f1.state, f2.state]);
r = await rig({ n: 12, big: [] }); await r.go(); r.clock.t += 6 * 3600; const k3 = V1 + (await r.go()).id + "/manifest.json", list3 = r.J(k3), odd = [];
for (const text of ["{not json", JSON.stringify({ ...list3, key: "not a fingerprint" })]) { r.b.get(k3).u = new TextEncoder().encode(text); r.clock.t += 3600; odd.push((await r.go(other.pub)).state); }
ok("  a newest copy whose list can't be read, or names no proper key: no early copy, the six hours count", odd.join() === "checked,checked" && r.copies().length === 2, odd);

// ---- failures
r = await rig({ n: 10, big: [] }); for (let i = 0; i < 40; i++) { await r.go(); r.clock.t += 6 * 3600; } const victim = r.copies()[17]; r.b.delete(V1 + victim + "/part-0001"); r.clock.t -= 5 * 3600; let hours = 0; const noticed = () => r.marks().includes(victim + ".damaged"); for (; hours < 30 && !noticed(); hours++) { await r.go(); r.clock.t += 3600; } ok("any one of 40 stored copies is re-read within a day (this one: " + hours + " hours)", noticed() && hours <= 24);

const small = { n: 30, big: [] };
// a list where only OPEN entries have to differ: closed ones that share a name all come back, and an open one replaces only an open one
{ const p = await rig(small), T = "CREATE TABLE market_reports (id INTEGER PRIMARY KEY, k TEXT, state TEXT)", U = "CREATE UNIQUE INDEX one_open ON market_reports (k) WHERE state = 'open'", D = p.env.INBOX_DB.sq; D.exec(T); D.exec(U);
  for (let i = 1; i <= 40; i++) D.prepare("INSERT INTO market_reports VALUES (?, ?, ?)").run(i, "k" + i % 4, i > 36 ? "open" : "over");
  const c = await p.go(), list = await openCopy(c, p.get(c.id), owner.key), to = fakeEnv(p.clock), rows = (d) => JSON.stringify(d.sq.prepare("SELECT * FROM market_reports ORDER BY id").all());
  let q = await putBack(list, to.env, { now: T0, apply: true }); ok("entries that may share a name once they are closed all come back", rows(to.env.INBOX_DB) === rows(p.env.INBOX_DB) && !q.moved, q);
  const g = to.env.INBOX_DB.sq; g.exec("DELETE FROM market_reports WHERE id = 37"); g.exec("INSERT INTO market_reports VALUES (99, 'k1', 'open')"); g.exec("INSERT INTO market_reports VALUES (98, 'k1', 'over')"); const kept = [];
  q = await putBack(list, to.env, { now: T0, apply: true, keep: async (x) => { kept.push(...x); } }); ok("  a newer open one that has to make room is kept first, a closed one stays", q.over === 1 && kept.length === 1 && kept[0].row.id === 99 && !!g.prepare("SELECT 1 FROM market_reports WHERE id = 98").get() && !!g.prepare("SELECT 1 FROM market_reports WHERE id = 37").get() && !g.prepare("SELECT 1 FROM market_reports WHERE id = 99").get(), [q, kept]); }
for (const [what, set, why] of [["the accounts store is down", (q) => { q.fail.get = 99; }, "kv_get"], ["its listing is down", (q) => { q.fail.list = 99; }, "kv_list"], ["the database is down", (q) => { q.fail.db = 99; }, "db_list"], ["the bucket refuses parts", (q) => { q.fail.put = 99; }, "save"]]) {
  r = await rig(small); set(r); x = await r.go(); ok(what + ": no copy is listed, the marker and the page file say failed", x.state === "failed" && x.why === why && !r.copies().length && r.marks().some((k) => k.endsWith(".failed-" + why)) && r.last().state === "failed", [x, r.marks()]);
  ok("  and no error text gets out", !/90000|acct:9/.test([...r.b.keys()].join() + r.logs.join()));
  r.fail.get = r.fail.list = r.fail.db = r.fail.put = 0; r.clock.t += 3600; ok("  the next hour makes the copy", (await r.go()).state === "ok" && r.last().last_copy);
}
r = await rig(small); await r.go(); r.clock.t += 6 * 3600; const g0 = r.env.DATA.get; r.env.DATA.get = async (k) => { if (k.endsWith("manifest.json")) throw new Error("unexpected, about acct:" + A(1)); return g0(k); }; x = await r.go();
ok("an error nobody foresaw: marked failed, and its words stay out", x.why === "error_start" && r.marks().some((k) => k.endsWith(".failed-error_start")) && !/90000/.test([...r.b.keys()].join() + r.logs.join() + JSON.stringify(r.last())), [x, r.marks()]);
r = await rig(small); r.fail.get = 2; r.fail.db = 1; r.fail.list = 1; ok("short outages are ridden out in the same run", (await r.go()).state === "ok");
r = await rig(small); for (let i = 0; i < 40; i++) await r.env.ACCOUNTS.put("weekly:" + i, "w".repeat(1e6)); x = await r.go(); ok("40 records of 1 MB in a row, more than one answer can hold: still a whole copy", x.state === "ok" && x.kinds["weekly:"].n === 40, x);
r = await rig(small); r.fail.lost = 1; x = await r.go(); ok("a write whose answer was lost: still one good copy, nothing written over", x.state === "ok" && r.env.DATA.over === 0, x);
r = await rig(small); r.env.DATA.onPut = (k) => { if (k.endsWith("part-0001")) { const o = r.b.get(k); o.u = flip(o.u, 60); } }; x = await r.go(); ok("a part the bucket stored wrongly: the copy is never listed", x.why === "read_back" && !r.copies().length, x);
r = await rig(small); x = await r.go(""); ok("no recovery key: it refuses, and reads nothing", x.why === "no_recovery_key" && !r.copies().length, x);
r = await rig(small); x = await r.go("CFMPUB1-nonsense"); ok("a damaged public key: it refuses", x.why === "no_recovery_key", x);
r = await rig(small); r.env.ACCOUNTS.m.clear(); ok("an empty accounts store is a failure, not a copy", (await r.go()).why === "empty_store");

// ---- one odd record can't cost everybody else the backup
const open = (x) => (x.parts ? openCopy(x, r.get(x.id), owner.key) : []), tryBack = (...a) => putBack(...a).catch((e) => ({ threw: e.message })), raw = (v) => Buffer.from(v).toString("base64"), others = (x, not) => [...r.env.ACCOUNTS.m].filter(([k]) => keyKind(k)[1] === "copy" && !not.includes(k)).every(([k, v]) => { const y = x.find((z) => z.k === k); return y && raw(stored(y)) === raw(v.v); });
const LOTS = "\u6f22\ud83c\udf41".repeat(400000), odds = { empty: "", nul: "a\0b", halfJSON: "{\"id\":", lines: "a\u2028b\r\nc\n", emoji: "\ud83c\udf41 \u202eabc", proto: "{\"__proto__\":{\"x\":1}}", mark: "\ufffd", long: LOTS, half: new Uint8Array([0x7b, 0xed, 0xa0, 0x80, 0x7d]), bytes: ODD, zeros: new Uint8Array(20000) };
r = await rig(small); for (const [k, v] of Object.entries(odds)) await r.env.ACCOUNTS.put("acct:odd-" + k, v, { metadata: { k: "\ufffd\u0000" } }); await r.env.ACCOUNTS.put("acct:\u00fc \ud83c\udf41/..%00", "odd name"); await r.env.ACCOUNTS.put("settings:" + A(2), "not JSON at all");
x = await r.go(); recs = await open(x); ok("eleven odd values, an odd name and settings that aren't JSON: a whole copy, everything exact", x.state === "ok" && x.unread === 0 && others(recs, []), [x.state, x.why]);
e = fakeEnv(r.clock); rep = await tryBack(recs, e.env, { now: T0, apply: true }); ok("  and all of it goes back exactly", rep.failed === 0 && [...r.env.ACCOUNTS.m].filter(([k]) => keyKind(k)[1] === "copy").every(([k, v]) => { const g = e.env.ACCOUNTS.m.get(k); return g && raw(g.v) === raw(v.v) && JSON.stringify([g.exp, g.meta]) === JSON.stringify([v.exp, v.meta]); }), rep);
rep = await tryBack(oneAccount(recs, A(2)).mine, e.env, { now: T0, apply: true, fresh: T0 + 9, keep: async () => {} }); ok("  one player whose saved settings are damaged can still be put back", rep.wrote > 0 && rep.failed === 0 && e.env.ACCOUNTS.m.get("settings:" + A(2)).v === "not JSON at all", rep);
r = await rig(small); r.env.ACCOUNTS.bad = new Set(["acct:" + A(7)]); x = await r.go(); recs = await open(x); ok("a record that can't be read: left out and counted, everybody else is in the copy", x.state === "incomplete" && x.unread === 1 && !recs.some((y) => y.k === "acct:" + A(7)) && others(recs, ["acct:" + A(7)]), [x.state, x.unread, x.why]);
ok("  it isn't silent: the marker and the page file say so, without naming it", r.marks().includes(x.id + ".incomplete") && r.last().last_copy.unread === 1 && /1 records could not be read/.test(r.logs.join()) && !/90000/.test([...r.b.keys()].join() + r.logs.join() + JSON.stringify([x, r.last()])), r.last());
r.env.ACCOUNTS.bad = null; r.clock.t += 6 * 3600; x = await r.go(); ok("  once it can be read again, the next copy is whole", x.state === "ok" && x.unread === 0, x.state);
r = await rig(small); r.env.ACCOUNTS.bad = new Set([1, 2, 3, 4, 5, 6].map((i) => "acct:" + A(i))); x = await r.go(); ok("six that can't be read looks like an outage: no copy, marked failed", x.why === "kv_get" && !r.copies().length && r.marks().some((k) => k.endsWith(".failed-kv_get")), x.why);
r.clock.t += 3600; x = await r.go(); ok("  so does the next hour", x.why === "kv_get" && !r.copies().length, x);
r.clock.t += 3600; x = await r.go(); recs = await open(x); const gone6 = [...r.env.ACCOUNTS.bad]; ok("  the third time everybody else is copied, and the six are counted", x.state === "incomplete" && x.unread === 6 && others(recs, gone6), [x.state, x.why, x.unread]);
ok("  which six is in the copy, sealed, and nowhere else", JSON.stringify((await leftOut(x, owner.key).catch(() => [])).sort()) === JSON.stringify(gone6.sort()) && !/90000/.test(JSON.stringify([x, r.last()]) + r.logs.join()));
r.clock.t += 6 * 3600; x = await r.go(); ok("  six hours later it doesn't wait two hours again", x.state === "incomplete" && r.copies().length === 2, [x.state, x.why]);
r.env.ACCOUNTS.bad = new Set([...r.env.ACCOUNTS.m.keys()].filter((k) => /^(acct|quests):/.test(k))); r.clock.t += 6 * 3600; x = await r.go(); ok("  more than a tenth missing is never called a copy", x.state === "failed" && r.copies().length === 2, x);
r = await rig(small); r.env.ACCOUNTS.bad = new Set([1, 2, 3, 4, 5].map((i) => "acct:" + A(i))); x = await r.go(); ok("five is still a copy", x.state === "incomplete" && x.unread === 5, [x.state, x.why]);
r = await rig(small); r.env.INBOX_DB.bad = (y) => y.acct === A(6) && y.week; x = await r.go(); recs = await open(x); ok("a database row that can't be read: left out and counted, its table's other rows are in", x.state === "incomplete" && x.unread === 1 && recs.filter((y) => y.t === "claims" && y.row).length === 4 && others(recs, []), [x.state, x.unread, x.why]);
r = await rig(small); r.env.INBOX_DB.sq.prepare("UPDATE claims SET note = ? WHERE acct = ?").run(ODD, A(12)); x = await r.go(); ok("raw bytes in a database row: said, not copied wrongly", x.state === "incomplete" && x.unread === 1 && x.kinds["d1.claims"].n === 4, [x.state, x.unread]);
r = await rig(small); x = await r.go(); recs = await open(x); e = fakeEnv(r.clock); e.env.ACCOUNTS.refuse = (k) => k === "acct:" + A(4); rep = await tryBack(recs, e.env, { now: T0, apply: true }); ok("a restore where the store refuses one record: said, the rest is back", rep.failed === 1 && e.env.ACCOUNTS.m.has("acct:" + A(30)) && dump(r, "claims") === dump(e, "claims"), rep);
e = fakeEnv(r.clock); e.env.ACCOUNTS.refuse = () => true; ok("  a store that refuses everything stops it", (await throws(() => putBack(recs, e.env, { now: T0, apply: true }))) === "made-up refusal");

// ---- things nobody has classified, and a store that suddenly shrinks
r = await rig(small); await r.env.ACCOUNTS.put("newthing:" + A(1), "secret words"); r.env.INBOX_DB.sq.exec("CREATE TABLE newtable (a TEXT)"); x = await r.go(); recs = await open(x).catch(() => []);
ok("a new kind of record: the copy says incomplete, and its name and value stay out", x.state === "incomplete" && x.skipped.unknown === 1 && x.skipped.unknown_table === 1 && !recs.some((y) => JSON.stringify(y).includes("secret words")) && !JSON.stringify(x).includes("newthing"), x.skipped);
const later = mkdtempSync(join(tmpdir(), "later-")); cpSync(new URL("../worker-backup/src", import.meta.url), later, { recursive: true }); const kf = join(later, "kinds.js");
writeFileSync(join(later, "package.json"), '{"type":"module"}'); writeFileSync(kf, readFileSync(kf, "utf8").replace('all("acct: ', 'all("newthing: tb:newer: acct: ').replace('all("settings settings_old ', 'all("newtable settings settings_old '));
r = await rig(small); await r.env.ACCOUNTS.put("newthing:" + A(1), "kept words"); await r.env.ACCOUNTS.put("tb:newer:1", "kept too"); r.env.INBOX_DB.sq.exec("CREATE TABLE newtable (a TEXT); INSERT INTO newtable VALUES ('row')");
x = await (await import(pathToFileURL(join(later, "index.js")).href)).tick(r.env, { pub: owner.pub, now: () => r.clock.t, log: () => {} }); rmSync(later, { recursive: true }); recs = []; const late1 = await throws(async () => { recs = await openCopy(x, r.get(x.id), owner.key); });
ok("a page saved today opens a copy made later, with kinds of record it has never heard of", x.state === "ok" && !late1 && recs.some((y) => y.k === "newthing:" + A(1) && y.v === "kept words") && recs.some((y) => y.k === "tb:newer:1") && recs.some((y) => y.t === "newtable" && y.row && y.row.a === "row"), [x.state, x.why, late1]);
ok("  and still refuses one whose counts don't add up", (await throws(() => openCopy({ ...x, kinds: { ...x.kinds, "newthing:": { ...x.kinds["newthing:"], n: 2 }, "acct:": { ...x.kinds["acct:"], n: x.kinds["acct:"].n - 1 } } }, r.get(x.id), owner.key))) === "count_differs");
// payday's own note of what a week started from: without it a payday put back halfway would count carried pay twice
{ const p = await rig(small); p.env.INBOX_DB.sq.exec("CREATE TABLE paysnap (week TEXT PRIMARY KEY, body TEXT NOT NULL, t INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0)");
  const row = p.env.INBOX_DB.sq.prepare("INSERT INTO paysnap VALUES (?, ?, ?, ?)"); row.run("2026-12-14", "", T0 - 7 * 86400, 1); row.run("2026-12-21", JSON.stringify({ t: T0, carry: { [A(1)]: 40000 } }), T0, 0);
  const c = await p.go(), all = (d) => JSON.stringify(d.sq.prepare("SELECT * FROM paysnap ORDER BY week").all()), to = fakeEnv(p.clock);
  ok("payday's saved copy is in it, a finished week's empty one too, and the copy is whole", c.state === "ok" && c.kinds["d1.paysnap"] && c.kinds["d1.paysnap"].n === 2, [c.state, c.why, c.skipped]);
  await putBack(await openCopy(c, p.get(c.id), owner.key), to.env, { now: T0, apply: true }); ok("  and comes back the same", to.env.INBOX_DB.sq.prepare("SELECT name FROM sqlite_master WHERE name = 'paysnap'").get() && all(to.env.INBOX_DB) === all(p.env.INBOX_DB)); }
// a copy whose contents its own list of kinds doesn't cover: forged in the test, everything else about it is in order
const forged = async (list, kinds) => { const c = await sealKept(list, owner.pub, T0), f = Object.fromEntries(c.files); return throws(() => openCopy(kinds ? { ...c.man, kinds } : c.man, async (p) => f[p], owner.key)); };
const fine = { k: "acct:" + A(1), v: "{}" };
ok("a copy with a newer kind of record, kept before a restore, opens again", (await forged([fine, { k: "newthing:" + A(1), v: "x" }, { t: "newtable", row: { a: "row" } }])) === "");
ok("a sign-in code in a copy is refused", (await forged([fine, { k: "code:123456", v: "x" }])) === "record_damaged" && (await forged([fine, { k: "tb:apptoken", v: "x" }], { "acct:": { n: 1 }, "tb:": { n: 1 } })) === "record_damaged");
ok("a record of a kind the copy doesn't name is refused", (await forged([fine, { k: "newthing:1", v: "x" }], { "acct:": { n: 1 }, undefined: { n: 1 } })) === "record_damaged");
ok("a row of a table the copy doesn't name, or of the database's own, is refused", (await forged([fine, { t: "newtable", row: { a: "x" } }], { "acct:": { n: 1 }, "d1.claims": { n: 1 } })) === "record_damaged" && (await forged([fine, { t: "sqlite_sequence", row: { name: "x" } }])) === "record_damaged");
r = await rig(small); await r.go(); r.env.ACCOUNTS.m.forEach((v, k) => { if (k.startsWith("quests:")) r.env.ACCOUNTS.m.delete(k); }); r.clock.t += 6 * 3600; x = await r.go(); ok("a kind of record that vanished: marked for review, both copies kept", x.state === "review" && r.copies().length === 2, x.concerns);
const first = r.copies()[0]; r.clock.t += 40 * 86400; x = await r.go(); ok("and while it is under review nothing old is deleted", x.state === "review" && r.copies().includes(first) && r.env.DATA.deletes === 0, x.concerns);
await r.env.DATA.put("accounts-backup/accept/" + x.id, ""); r.clock.t += 6 * 3600; x = await r.go(); ok("once a person accepts it, it is the new normal", x.state === "ok", x.concerns);
r = await rig({ n: 30, big: [2000] }); await r.go(); await r.env.ACCOUNTS.put("settings:" + A(1), JSON.stringify({ settings: { "fm-trades": trades(1) }, updated: T0 })); r.clock.t += 6 * 3600; x = await r.go(); ok("one long history wiped (2,000 trades to 1): marked for review", x.state === "review", x.concerns);
r = await rig(small); let once = 0; r.env.ACCOUNTS.onGet = (k) => { if (!once++) { r.env.ACCOUNTS.m.set("acct:" + A(777), { v: "{\"new\":1}" }); r.env.ACCOUNTS.m.delete("quests:" + A(1)); } }; x = await r.go(); recs = await openCopy(x, r.get(x.id), owner.key);
ok("an account made while the copy runs is in it, a record deleted meanwhile is counted", recs.some((y) => y.k === "acct:" + A(777)) && x.window.added === 1 && x.window.gone === 1 && x.state === "ok", x.window);

// ---- what stays
const ids = []; for (let t = T0; t < T0 + 400 * 86400; t += 6 * 3600) ids.push(makeId(t)); const end = T0 + 400 * 86400, gone = new Set(toDelete(ids, end)), left = ids.filter((i) => !gone.has(i)), age = (i) => (end - idTime(i)) / 86400;
ok("a year on: every copy of the last 31 days", ids.filter((i) => age(i) <= 31).every((i) => !gone.has(i)));
ok("one a week back to 26 weeks, none older", left.filter((i) => age(i) > 31).length >= 20 && left.filter((i) => age(i) > 31).length <= 23 && left.every((i) => age(i) <= 182.01), [left.length, Math.max(...left.map(age))]);
ok("if copies stopped long ago, the newest 8 stay", toDelete(ids.slice(0, 20), end).length === 12);
// ---- an incomplete copy is never taken for a complete one, and never costs one
r = await rig({ n: 30, big: [] }); x = await r.go(); const good1 = x.id; ok("a complete copy: called complete, nothing marked as left out", r.last().last_copy.complete === true && !r.marks().some((k) => k.includes(".left-")));
r.env.ACCOUNTS.bad = new Set(["acct:" + A(7), "quests:" + A(1)]); await r.env.ACCOUNTS.put("newthing:1", "x"); r.env.INBOX_DB.sq.exec("CREATE TABLE newtable (a TEXT)"); r.clock.t += 6 * 3600; x = await r.go();
ok("an incomplete one: the count is in the marker and the page file, and it isn't called complete", x.state === "incomplete" && r.marks().includes(x.id + ".left-3-1") && !r.marks().includes(x.id + ".ok") && r.last().last_copy.complete === false && r.last().last_copy.left_out.records === 3 && r.last().last_copy.left_out.tables === 1, [r.marks(), r.last()]);
for (let d = 0; d < 40 * 4; d++) { r.clock.t += 6 * 3600; await r.go(); } ok("40 days of incomplete copies: nothing is deleted, the last complete one is still there", r.copies().includes(good1) && r.env.DATA.deletes === 0 && r.last().last_copy.complete === false, [r.copies().length, r.env.DATA.deletes]);
r.env.ACCOUNTS.bad = null; r.env.ACCOUNTS.m.delete("newthing:1"); r.env.INBOX_DB.sq.exec("DROP TABLE newtable"); r.clock.t += 6 * 3600; x = await r.go(); ok("  once a complete one is made, old ones are thinned again", x.state === "ok" && r.last().last_copy.complete === true && r.env.DATA.deletes > 0, [x.state, r.env.DATA.deletes]);
// 60 days in which the first copy of every week lacks a record, and in one week the first complete one is found damaged later
r = await rig({ n: 8, big: [] }); { const wk = (t) => Math.floor((t / 86400 + 3) / 7), made = new Map(); let w0 = null, hurt = null;
  for (let d = 0; d < 60 * 4; d++) { const w = wk(r.clock.t); r.env.ACCOUNTS.bad = w !== w0 ? new Set(["acct:" + A(2)]) : null; x = await r.go(); made.set(x.id, x.state); if (w0 !== null && !hurt && w !== w0 && d > 8) { hurt = "next"; } else if (hurt === "next") { hurt = x.id; await r.env.DATA.put(STATUS + x.id + ".damaged", ""); } w0 = w; r.clock.t += 6 * 3600; }
  const old = r.copies().filter((i) => r.clock.t - idTime(i) > 32 * 86400), weeks = new Set([...made.keys()].filter((i) => r.clock.t - idTime(i) > 32 * 86400).map((i) => wk(idTime(i))));
  ok("the copy that stands for an old week is a complete one, though the week began with an incomplete one", [...made.values()].filter((v) => v === "incomplete").length >= 8 && old.length >= 3 && [...weeks].filter((w) => !old.some((i) => wk(idTime(i)) === w && made.get(i) === "ok")).length === 0, [old.map((i) => made.get(i)), weeks.size]);
  ok("  and not the one found damaged", made.get(hurt) === "ok" && !r.copies().includes(hurt), hurt);
  ok("  a stored copy keeps the marker that says what it is; those of deleted copies go", old.every((i) => r.marks().includes(i + ".ok")) && r.marks().filter((k) => /\.(ok|incomplete)$/.test(k)).length < r.copies().length + 8, [r.marks().length, r.copies().length]); }
ok("a week without a complete copy keeps its first", (() => { const a = ids.slice(0, 400), g = new Set(toDelete(a, idTime(a[0]) + 60 * 86400, () => false)); return !g.has(a[0]) && g.has(a[1]); })());
r = await rig({ n: 10, big: [] }); for (let d = 0; d < 45 * 4; d++) { await r.go(); r.clock.t += 6 * 3600; } ok("45 days of running: old ones thinned, none in the window lost", r.copies().length >= 125 && r.copies().length <= 135 && r.last().state === "ok", r.copies().length);
r.clock.t += 5 * 365 * 86400; const before = r.copies().length; await r.go(); ok("a clock years off can delete at most 8 copies in a run", before + 1 - r.copies().length <= 8, [before, r.copies().length]);

// ---- it can't be called, and it covers what the site's server saves
ok("it answers nobody", (await worker.fetch()).status === 404 && /workers_dev = false/.test(readFileSync(new URL("../worker-backup/wrangler.toml", import.meta.url), "utf8")) && !/\broutes?\b\s*=/.test(readFileSync(new URL("../worker-backup/wrangler.toml", import.meta.url), "utf8")));
const src = readdirSync(new URL("../worker/src/", import.meta.url)).map((f) => readFileSync(new URL("../worker/src/" + f, import.meta.url), "utf8")).join("\n");
const names = [...src.matchAll(/ACCOUNTS\.(?:get|put|delete|getWithMetadata)\(\s*["'`]([a-z][a-zA-Z0-9_-]*:?)/g), ...src.matchAll(/prefix: ["'`]([a-z][a-zA-Z0-9_-]*:)/g), ...src.matchAll(/(?:^|[^a-zA-Z])(?:[A-Z]?KEY|kv) = \([a-z]*\) => ["'`]([a-z]+:)/g)].map((y) => y[1]);
// a name built a line earlier and passed on as a variable: ACCOUNTS.put(restKey, ...) with restKey = "dm-off:" + id
for (const v of new Set([...src.matchAll(/ACCOUNTS\.(?:get|put|delete|getWithMetadata)\(\s*([a-zA-Z_]\w*)\s*[,)]/g)].map((y) => y[1]))) for (const y of src.matchAll(new RegExp("[ ,;(]" + v + " = [\"'`]([a-z][a-zA-Z0-9_-]*:)", "g"))) names.push(y[1]);
ok("  also one that is passed on as a variable", names.includes("dm-off:") && names.includes("ch2:"));
ok("every kind of record the server's code names is classified (" + new Set(names).size + " names)", names.length > 60 && names.every((k) => keyKind(k)[1] !== "unknown"), [...new Set(names)].filter((k) => keyKind(k)[1] === "unknown"));
const tables = [...src.matchAll(/CREATE TABLE IF NOT EXISTS ([a-z_]+)/g)].map((y) => y[1]); ok("and every table it makes (" + new Set(tables).size + ")", tables.length > 15 && tables.every((t) => tableKind(t) !== "unknown"), tables.filter((t) => tableKind(t) === "unknown"));
console.log(`\n${n} checks, ${bad} failed`); process.exit(bad ? 1 : 0);
