// Signed-in behaviour of the real Worker, with made-up accounts only (Cycle 6, engineering item 4).
//   node --experimental-sqlite tests/signedin/signedin.mjs
// Who is tried: a visitor, a signed-in member without Club, a Club member, Ko-fi supporters (Tiger with the Mega Deals
// role; Club and Tiger; Tiger without that role; a smaller tier; $100 in total without a role), the admin, a locked
// account, a forged sign-in and an expired one. What is checked: who gets which listings (the members' 10-minute
// head start on deals 25%+ under typical, per world), that the member copy is the public copy plus exactly the held
// deals, the Mega Deals feed, and that nothing leaves the process or leaks a sign-in.
import { makeRig, IDS, CLUB_ROLE, MEGA_ROLE, TIGER_ROLE } from "./rig.mjs";
let fails = 0; const ok = (name, c, x) => { console.log((c ? "ok   " : "FAIL ") + name + (c ? "" : " | " + JSON.stringify(x).slice(0, 400))); if (!c) fails++; };
const NOW = Date.UTC(2026, 11, 19, 12, 0, 0), S = Math.floor(NOW / 1000), iso = (sAgo) => new Date(NOW - sAgo * 1000).toISOString();
const row = (i, s, p, ago, o) => Object.assign({ s, i, p, q: 1, t: S - ago, r: "FM 1", c: 1 }, o || {});
// prices: Windia's Synthetic Ore sells at 10,000, Zenith's at 4,000. 5,000 is a held deal in Windia and a fair price in Zenith.
const sumW = { at: NOW - 60e3, world: "Windia", rows: [{ item: "Synthetic Ore", typ: 10000, kind: "sale", salesN: 30, basis: "all" }, { item: "Synthetic Gauntlets", typ: 2000000, kind: "sale", salesN: 12, equip: true, basis: "clean" }] };
const sumZ = { at: NOW - 60e3, world: "Zenith", rows: [{ item: "Synthetic Ore", typ: 4000, kind: "sale", salesN: 15, basis: "all" }] };
const docW = (sAgo, rows, who) => ({ at: iso(sAgo), src: "watcher-shop", who: who || "Synthetic Watcher", inbox: "syn1", day: iso(sAgo).slice(0, 10), rows });
const inboxW = [
  docW(7200, [row("Synthetic Ore", "SynOld", 9500, 7200)]),
  docW(900, [row("Synthetic Ore", "SynPast", 5100, 900)]),                       // a deal, but 15 minutes old: public now
  docW(120, [row("Synthetic Ore", "SynDeal", 5000, 120), row("Synthetic Ore", "SynFair", 9800, 120),
    row("Synthetic Gauntlets", "SynGloveDeal", 900000, 100, { x: { ATT: 9, WDEF: 6, SLOTS: 0, UP: 5 } })]),
];
const inboxZ = [docW(120, [row("Synthetic Ore", "SynZen", 5000, 120, { w: "Zenith" }), row("Synthetic Ore", "SynZenDeal", 2000, 120, { w: "Zenith" })])].map((d) => Object.assign(d, { world: "Zenith" }));
const feed = [{ t: S - 60, sent: S - 60, item: "Synthetic Ore", s: "SynDeal", p: 5000, q: 1, typ: 10000, off: 0.5 }, { t: S - 2 * 86400, item: "Synthetic Ore", s: "SynAncient", p: 1, typ: 10000 }];
const report = { asof: S - 30, gaps: [] };      // the posting job's own entry: it has run and written down everything it posted
const rig = await makeRig({ now: NOW, env: { DISCORD_BOT_TOKEN: "synthetic-not-real" },
  archive: { "data/inbox.json": inboxW, "data/inbox-zenith.json": inboxZ, "data/summary.json": sumW, "data/summary-zenith.json": sumZ, "data/discord_dealfeed.json": feed.concat(report), "data/discord_dealfeed_zenith.json": [report] },
  live: { "data/summary-public.json": sumW, "data/summary-zenith-public.json": sumZ } });
await rig.fastRows([{ row: row("Synthetic Ore", "SynFastDeal", 4000, 60), postedAgoS: 50 }, { row: row("Synthetic Ore", "SynFastFair", 9900, 60), postedAgoS: 50 },
  { row: row("Synthetic Ore", "SynFastZen", 3900, 60, { w: "Zenith" }), postedAgoS: 50 }]);
const WHO = ["visitor", "member", "club", "kofi", "admin", "locked", "forged", "expired", "tiger", "both", "tierOnly", "small"];
const MEMBERS = ["club", "admin", "tiger", "both"];      // who has the head start
const sellers = (j) => Object.values(j).flatMap((v) => Array.isArray(v) ? v : (v && v.docs) || []).flatMap((d) => (d && d.rows) || []).map((r) => r.s).sort();
const live = async (who, q = "") => { const r = await rig.call("/data/live" + q, who); return { status: r.status, j: r.status === 200 ? JSON.parse(await r.text()) : null }; };

// 1. who the Worker thinks each one is
for (const who of WHO) {
  const j = await (await rig.call("/me", who)).json();
  const want = { visitor: [false], member: [true, false], club: [true, true], kofi: [true, false], admin: [true, true], locked: [true], forged: [false], expired: [false], tiger: [true, true], both: [true, true], tierOnly: [true, false], small: [true, false] }[who];
  ok("1. /me as " + who + ": signed in " + want[0] + (want.length > 1 ? ", Club " + want[1] : ""), j.signedIn === want[0] && (want.length < 2 || j.account.club === want[1]), j);
}
const adm = await (await rig.call("/me", "admin")).json();
ok("1. only the admin's /me carries admin", adm.account.admin === true && !(await Promise.all(["member", "club", "kofi"].map(async (w) => (await (await rig.call("/me", w)).json()).account.admin))).some(Boolean));

// 2. Windia listings by who asks
const L = {}; for (const who of WHO) L[who] = await live(who);
const pub = sellers(L.visitor.j);
ok("2. the harness serves a full board: old, past-deal, fair and fast rows reach a visitor", ["SynOld", "SynPast", "SynFair", "SynFastFair"].every((s) => pub.includes(s)), pub);
for (const who of ["visitor", "member", "forged", "expired", "kofi", "tierOnly", "small"]) ok("2. " + who + ": no fresh deal in the bundle (archive or fast lane)", L[who].status === 200 && !["SynDeal", "SynGloveDeal", "SynFastDeal"].some((s) => sellers(L[who].j).includes(s)), sellers(L[who].j || {}));
for (const who of MEMBERS) ok("2. " + who + ": the fresh deals are there", ["SynDeal", "SynGloveDeal", "SynFastDeal"].every((s) => sellers(L[who].j).includes(s)), sellers(L[who].j));
ok("2. locked account: refused", L.locked.status === 403, L.locked.status);
const extra = sellers(L.club.j).filter((s) => !pub.includes(s)), missing = pub.filter((s) => !sellers(L.club.j).includes(s));
ok("2. member copy = public copy + exactly the held deals (nothing else differs)", missing.length === 0 && JSON.stringify(extra.sort()) === JSON.stringify(["SynDeal", "SynFastDeal", "SynGloveDeal"]), { extra, missing });
// Ko-fi supporters (owner, Dec 22 2026: a tier that includes Mega Deals gets the same access and head start as Club). The
// Mega Deals role opens it, given to Tiger and up by kofiWelcome and kofiRoleWatch; $100 in total without the role opens
// the Mega Deals feed (6.) and nothing here.
ok("2. a Tiger supporter gets exactly what a Club member gets", JSON.stringify(sellers(L.tiger.j)) === JSON.stringify(sellers(L.club.j)), sellers(L.tiger.j));
ok("2. $100 in total without a role: exactly the public copy", JSON.stringify(sellers(L.kofi.j)) === JSON.stringify(pub), sellers(L.kofi.j));
ok("2. a 15-minute-old deal is public for everyone", pub.includes("SynPast"));
ok("2. Windia's bundle never carries a Zenith row", !sellers(L.club.j).some((s) => /Zen/.test(s)), sellers(L.club.j));

// 3. Zenith is held against Zenith's own prices
const Zv = await live("visitor", "?world=zenith"), Zc = await live("club", "?world=zenith");
ok("3. Zenith visitor: 5,000 is fair in Zenith (typical 4,000): shown; 2,000 is a deal: held", sellers(Zv.j).includes("SynZen") && !sellers(Zv.j).includes("SynZenDeal"), sellers(Zv.j));
ok("3. Zenith Club: both", ["SynZen", "SynZenDeal"].every((s) => sellers(Zc.j).includes(s)), sellers(Zc.j));
ok("3. Zenith, Tiger supporter: the same as Club", JSON.stringify(sellers((await live("tiger", "?world=zenith")).j)) === JSON.stringify(sellers(Zc.j)), "differs");
ok("3. Zenith's bundle never carries a Windia row", !sellers(Zc.j).some((s) => /SynDeal|SynFair|SynOld|SynFast/.test(s)), sellers(Zc.j));

// 4. the fast lane on its own
const fast = async (who, q) => JSON.parse(await (await rig.call("/data/fast" + q, who)).text());
const fv = await fast("visitor", ""), fm = await fast("member", "?club=1"), fc = await fast("club", "?club=1");
ok("4. fast lane, visitor: fair row yes, deal no", sellers(fv).includes("SynFastFair") && !sellers(fv).includes("SynFastDeal"), sellers(fv));
ok("4. fast lane, member without Club asking for the Club copy: gets the public copy", !fm.club && !sellers(fm).includes("SynFastDeal"), sellers(fm));
ok("4. fast lane, Club: the deal too", fc.club === true && sellers(fc).includes("SynFastDeal"), sellers(fc));
const ft = await fast("tiger", "?club=1"), fo = await fast("tierOnly", "?club=1");
ok("4. fast lane, Tiger supporter: the same as Club", ft.club === true && JSON.stringify(sellers(ft)) === JSON.stringify(sellers(fc)), sellers(ft));
ok("4. fast lane, tier role without Mega Deals: the public copy", !fo.club && !sellers(fo).includes("SynFastDeal"), sellers(fo));

// 4b. protected links: a code names the item and nothing else until the listing is public, whoever holds the link
await rig.KV.put("link:SynHeldCode00001", JSON.stringify({ item: "Synthetic Ore", w: "Windia", s: "SynDeal", p: 5000, t: S - 60 }));
await rig.KV.put("link:SynZenCode000001", JSON.stringify({ item: "Synthetic Ore", w: "Zenith", s: "SynZenDeal", p: 2000, t: S - 60 }));
await rig.KV.put("link:SynOldCode000001", JSON.stringify({ item: "Synthetic Ore", w: "Windia", s: "SynGoneLongAgo", p: 5200, t: S - 5 * 86400 }));      // sold or gone days ago
for (const [code, who1] of [["SynHeldCode00001", "SynDeal"], ["SynZenCode000001", "SynZenDeal"]]) for (const who of WHO) {
  const r = await rig.call("/link/" + code, who), t = await r.text(), sees = MEMBERS.includes(who);
  ok("4b. " + who1 + "'s link opened by " + who + ": " + (sees ? "the listing" : "the item only, and when to ask again"), r.status === 200 && t.includes(who1) === sees && /"p":/.test(t) === sees && t.includes('"held":true') === !sees && r.headers.get("Cache-Control") === "no-store", t);
}
for (const who of ["visitor", "member"]) { const t = await (await rig.call("/link/SynOldCode000001", who)).text(); ok("4b. a link to a listing gone for days opens for " + who + " (it stopped being protected long ago)", t.includes("SynGoneLongAgo") && !t.includes("held"), t); }

// 4c. the site follows the roles Discord has, which syncRoles writes to the account every hour
const roles = async (who, list) => { const a = JSON.parse(await rig.KV.get("acct:" + IDS[who])); a.roles = list; await rig.KV.put("acct:" + IDS[who], JSON.stringify(a)); };
const sees = async (who) => [sellers((await live(who)).j).includes("SynDeal"), sellers(await fast(who, "?club=1")).includes("SynFastDeal"), (await (await rig.call("/link/SynHeldCode00001", who)).text()).includes("SynDeal"), (await rig.call("/deals/mega", who)).status === 200];
const all = (l, v) => l.length === 4 && l.every((x) => x === v);
await roles("tiger", []); let now4 = await sees("tiger"); ok("4c. the membership ends and its roles go: listings, fast lane, links and the feed all close", all(now4, false), now4);
await roles("tiger", [TIGER_ROLE, MEGA_ROLE]); now4 = await sees("tiger"); ok("4c. and all open again when the role is back", all(now4, true), now4);
await roles("both", [CLUB_ROLE]); now4 = await sees("both"); ok("4c. access from two sides: Ko-fi ends, Club keeps it all", all(now4, true), now4);
await roles("both", [MEGA_ROLE]); now4 = await sees("both"); ok("4c. ... and the other way round", all(now4, true), now4);
await roles("both", []); now4 = await sees("both"); ok("4c. ... both gone, all closed", all(now4, false), now4);
await roles("both", [CLUB_ROLE, TIGER_ROLE, MEGA_ROLE]);

// 5. the head start ends: 10 minutes after the members' post, or 15 after the scan for a deal that was never posted
rig.step(9.5 * 60);
const late = sellers((await live("visitor")).j);
ok("5. 10 minutes after its post the archive deal is public, one never posted still waits", late.includes("SynDeal") && !late.includes("SynGloveDeal"), late);
rig.step(5 * 60);
ok("5. ... and as long as the posting job hasn't said it wasn't posted, it waits on", !sellers((await live("visitor")).j).includes("SynGloveDeal"), "public already");
rig.setArchive("data/discord_dealfeed.json", feed.concat({ asof: S + 14 * 60, gaps: [] })); rig.step(90);
const later = sellers((await live("visitor")).j);
ok("5. 15 minutes after the scan the deal that was never posted is public too", later.includes("SynDeal") && later.includes("SynGloveDeal"), later);
ok("5. ... and the fast-lane deal", sellers(await fast("visitor", "")).includes("SynFastDeal"), sellers(await fast("visitor", "")));

// 6. Mega Deals feed
const mega = async (who) => { const r = await rig.call("/deals/mega", who); return [r.status, r.status === 200 ? await r.json() : null]; };
const M = {}; for (const who of WHO) M[who] = await mega(who);
ok("6. Mega Deals: signed out 401, plain member 403, locked 403, forged/expired 401", M.visitor[0] === 401 && M.member[0] === 403 && M.locked[0] === 403 && M.forged[0] === 401 && M.expired[0] === 401, Object.fromEntries(Object.entries(M).map(([k, v]) => [k, v[0]])));
ok("6. Mega Deals: a tier role without Mega Deals and a smaller tier are refused", M.tierOnly[0] === 403 && M.small[0] === 403, [M.tierOnly[0], M.small[0]]);
ok("6. Mega Deals: Club, Ko-fi and admin get the last 24 hours only", ["club", "kofi", "admin", "tiger", "both"].every((w) => M[w][0] === 200 && M[w][1].deals.length === 1 && M[w][1].deals[0].s === "SynDeal"), M.club);

// 7. nothing left the process; no sign-in in any answer
ok("7. no request left the process (archive and live-branch reads were all answered from synthetic files)", rig.outside.length === 0, rig.outside.slice(0, 5));
const bodies = JSON.stringify([L, Zv, Zc, fv, fm, fc, M]);
const toks = await Promise.all(["member", "club", "kofi", "admin", "tiger", "both", "tierOnly", "small"].map((w) => rig.tok(w)));
ok("7. no session token appears in any answer", !toks.some((t) => bodies.includes(t.split(".")[1])));
ok("7. no account id appears in a listing answer", !Object.values(IDS).some((id) => JSON.stringify([L, Zv, Zc, fv, fm, fc]).includes(id)));
rig.restore();
console.log(fails ? fails + " failed" : "all passed");
process.exit(fails ? 1 : 0);
