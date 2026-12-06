// Quest reward reports (worker/src/rewards.js): who is trusted for what, and the routes against a fake KV.
// Run: node tests/quest-reports.mjs
import { cleanReport, decide, publicEntry, vkey, rewardRoute, streamFact } from "../worker/src/rewards.js";
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 400)));
const R = (uid, tier, f, t, n) => ({ uid, tier, n: n || "Roger's Apple", f, t: t || 1 });

// 1. cleaning
ok("a plain report is kept", JSON.stringify(cleanReport({ qid: 1002, n: "Roger's Apple", exp: 2, get: [["Apple", 3]] })) === JSON.stringify({ qid: "1002", n: "Roger's Apple", f: { exp: 2, get: [["Apple", 3]] } }));
ok("nothing reported is refused", cleanReport({ qid: 1, n: "Quest" }) === null);
ok("a negative or silly EXP is refused", cleanReport({ qid: 1, n: "Quest", exp: -5 }) === null && cleanReport({ qid: 1, n: "Quest", exp: 9e9 }) === null && cleanReport({ qid: 1, n: "Quest", exp: 1.5 }) === null);
ok("markup in a name is stripped", cleanReport({ qid: 1, n: "<b>Quest</b>", exp: 1 }).n === "b Quest /b");
ok("more than 8 items or a zero count is refused", cleanReport({ qid: 1, n: "Quest", get: Array(9).fill(["Apple", 1]) }) === null && cleanReport({ qid: 1, n: "Quest", get: [["Apple", 0]] }) === null);
ok("fame may be negative", cleanReport({ qid: 1, n: "Quest", fame: -2 }).f.fame === -2);
ok("item lists compare without order or case", vkey("get", [["Apple", 3], ["red potion", 1]]) === vkey("get", [["Red Potion", 1], ["apple", 3]]));

// 2. trust
let d = decide([R("a", "member", { exp: 50 })]);
ok("one ordinary player: nothing live, value waits", !d.live.exp && d.pending.exp[0].v === 50);
d = decide([R("a", "member", { exp: 50 }), R("b", "member", { exp: 50 })]);
ok("two players agreeing: live", d.live.exp.v === 50 && d.live.exp.by === "players" && !d.pending.exp);
d = decide([R("a", "member", { exp: 50 }), R("a", "member", { exp: 50 })]);
ok("the same player twice is still one player", !d.live.exp);
d = decide([R("a", "member", { exp: 50 }), R("b", "member", { exp: 60 })]);
ok("two players disagreeing: nothing live", !d.live.exp && d.pending.exp.length === 2);
d = decide([R("a", "member", { exp: 50 }), R("b", "member", { exp: 50 }), R("c", "member", { exp: 60 }), R("e", "member", { exp: 60 })]);
ok("a 2 against 2 tie: nothing live", !d.live.exp);
d = decide([R("a", "member", { exp: 50 }), R("b", "member", { exp: 50 }), R("c", "member", { exp: 60 })]);
ok("2 against 1: the pair is live, the odd one still shows as waiting", d.live.exp.v === 50 && d.pending.exp[0].v === 60);
d = decide([R("c", "club", { exp: 70 })]);
ok("one Club member: live", d.live.exp.v === 70 && d.live.exp.by === "club");
d = decide([R("a", "member", { exp: 50 }), R("b", "member", { exp: 50 }), R("c", "club", { exp: 70 })]);
ok("a Club member beats two players", d.live.exp.v === 70);
d = decide([R("c", "club", { exp: 70 }), R("o", "owner", { exp: 80 }, 1)]);
ok("the owner beats everyone, even with an older report", d.live.exp.v === 80 && d.live.exp.by === "owner");
d = decide([R("a", "member", { exp: 50 }), R("b", "member", { exp: 60 })], { exp: "60" });
ok("the owner's approval makes one player's value live", d.live.exp.v === 60 && d.live.exp.by === "approved");
d = decide([R("a", "member", { exp: 50, meso: 100 })], {}, { exp: 50, meso: 999 });
ok("a matching stream read makes it live, per field", d.live.exp.v === 50 && d.live.exp.by === "stream" && !d.live.meso);
d = decide([R("a", "member", { exp: 50 }), R("c", "club", { get: [["Apple", 3]] })]);
ok("fields are judged one at a time", !d.live.exp && d.live.get.v[0][0] === "Apple");
d = decide([R("c", "club", { exp: 70 }, 5, "Roger's Apple"), R("x", "member", { exp: 1 }, 6, "Wrong Name")]);
ok("a report under another quest name is ignored", d.n === "Roger's Apple" && d.live.exp.v === 70 && !d.pending.exp);
const e = publicEntry(decide([R("o", "owner", { exp: 2, get: [["Apple", 3]] }, Date.UTC(2026, 11, 5))]));
ok("public entry has the quests_seen shape and no player id", e.n === "Roger's Apple" && e.fields.join() === "exp,get" && e.exp === 2 && e.seen === "2026-12-05" && e.by === "the owner, in game" && !JSON.stringify(e).includes('"o"'), e);
ok("nothing live gives no public entry", publicEntry(decide([R("a", "member", { exp: 1 })])) === null);

// 3. routes
function KV() { const m = new Map();
  return { m, async get(k, t) { const v = m.get(k); if (!v) return null; return t === "json" ? JSON.parse(v.v) : v.v; },
    async getWithMetadata(k) { const v = m.get(k); return v ? { value: v.v, metadata: v.md } : { value: null, metadata: null }; },
    async put(k, v, o) { m.set(k, { v: String(v), md: o && o.metadata ? JSON.parse(JSON.stringify(o.metadata)) : null }); }, async delete(k) { m.delete(k); },
    async list({ prefix }) { return { keys: [...m].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => ({ name: k, metadata: v.md })), list_complete: true }; } }; }
const env = { ACCOUNTS: KV() }, dms = [];
let who = null;
const H = { whoami: async () => who, isAdmin: (a) => !!a && a.id === "owner", isClub: async (a) => !!a && (a.id === "owner" || a.id === "club1"), overLimit: () => false,
  json: (o, s, h) => new Response(JSON.stringify(o), { status: s || 200, headers: h || {} }), dmAdmins: async (m) => dms.push(m) };
const call = async (path, method, body) => { const url = new URL("https://api.maplefm.gg" + path); const r = await rewardRoute(new Request(url, { method: method || "GET", body: body ? JSON.stringify(body) : undefined }), env, url, H); return r ? { s: r.status, j: await r.json() } : null; };
let r = await call("/quest/report", "POST", { qid: 5, n: "Quest Five", exp: 100 });
ok("signed out: refused", r.s === 401);
who = { id: "u1", name: "Player One" };
r = await call("/quest/report", "POST", { qid: 5, n: "Quest Five", exp: 100, meso: 500 });
ok("first ordinary report: saved, waiting", r.s === 200 && r.j.status.exp === "waiting" && r.j.status.meso === "waiting");
ok("the owner gets one DM about it, naming the reporter only in the DM", dms.length === 1 && dms[0].includes("Quest Five") && dms[0].includes("Player One"));
r = await call("/public/quest-reports");
ok("public list is empty while waiting", r.s === 200 && Object.keys(r.j.quests).length === 0 && !JSON.stringify(r.j).includes("Player One"));
r = await call("/quest/reports/mine?qid=5");
ok("the player sees their own report and that it is waiting", r.j.report.f.exp === 100 && r.j.status.exp === "waiting");
who = { id: "u2", name: "Player Two" };
r = await call("/quest/report", "POST", { qid: 5, n: "Quest Five", exp: 100 });
ok("a second player with the same EXP: live", r.j.status.exp === "live");
r = await call("/public/quest-reports");
ok("public list now carries EXP only, in the guide's shape", r.j.quests["5"].exp === 100 && r.j.quests["5"].fields.join() === "exp" && r.j.quests["5"].by === "two players, in game" && r.j.quests["5"].meso === undefined, r.j);
r = await call("/admin/quest-reports");
ok("not the owner: admin list refused", r.s === 403);
who = { id: "owner", name: "Maya" };
r = await call("/admin/quest-reports");
ok("owner sees the waiting meso value and who sent it", r.j.pending.length === 1 && r.j.pending[0].field === "meso" && r.j.pending[0].from[0] === "Player One", r.j);
r = await call("/admin/quest-reports", "POST", { qid: "5", field: "meso", key: r.j.pending[0].key, ok: true });
ok("owner approves: meso goes live", r.j.live.meso.v === 500 && r.j.live.meso.by === "approved");
who = { id: "u3", name: "Player Three" };
await call("/quest/report", "POST", { qid: 6, n: "Quest Six", fame: 1 });
who = { id: "owner", name: "Maya" };
r = await call("/admin/quest-reports"); const pend = r.j.pending.find((x) => x.qid === "6");
r = await call("/admin/quest-reports", "POST", { qid: "6", field: "fame", key: pend.key, ok: false });
ok("owner rejects: the report is gone", !r.j.live.fame && !Object.keys(r.j.pending).length && ![...env.ACCOUNTS.m.keys()].some((k) => k.startsWith("qrep:6:")));
who = { id: "club1", name: "Clubber" };
r = await call("/quest/report", "POST", { qid: 7, n: "Quest Seven", get: [["Red Potion", 5]] });
ok("a Club member's report is live at once and sends no DM", r.j.status.get === "live" && dms.length === 2);
who = { id: "u4", name: "Player Four" };
await call("/quest/report", "POST", { qid: 8, n: "Quest Eight", exp: 300 });
await streamFact(env, 8, { n: "Quest Eight", exp: 300 });
r = await call("/public/quest-reports");
ok("a stream read that matches makes a single report live", r.j.quests["8"] && r.j.quests["8"].by === "a player, matched on a stream", r.j.quests["8"]);
who = { id: "u5", name: "Locked", locked: true };
r = await call("/quest/report", "POST", { qid: 9, n: "Quest Nine", exp: 1 });
ok("a locked account can't report", r.s === 403);
console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
console.log(bad ? bad + " FAILED" : "all " + log.length + " passed"); process.exit(bad ? 1 : 0);
