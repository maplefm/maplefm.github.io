// Worlds on Discord (Nov 29 2026): world channels gated by role, mega-deals by the world's Mega Deals role, feeds read
// only, the bot always able to post, and nothing found by channel name.
import { worldOverwrites, channelWorld, memberWorlds, syncWorldRoles, P } from "../worker/src/worlds.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x, (k, v) => typeof v === "bigint" ? String(v) : v))); if (!c) fails++; };
const ids = { guild: "G", bot: "BOT", roles: { Windia: "W", Zenith: "Z", Both: "B", mega: { Windia: "MW", Zenith: "MZ" }, club: "CLUB" }, oldMega: ["MEGA"] };
const get = (o, id) => o.find((x) => x.id === id) || { allow: 0n, deny: 0n };
// who can see: Discord's rule, @everyone first, then all role allows win over role denies
function sees(o, roles) {
  let p = P.VIEW | P.SEND | P.SEND_THREADS | P.PUB_THREADS;   // base: everyone may view and post
  const ev = get(o, "G"); p = (p & ~ev.deny) | ev.allow;
  let a = 0n, d = 0n; for (const r of roles) { const x = get(o, r); a |= x.allow; d |= x.deny; }
  return (p & ~d) | a;
}
const can = (o, roles, bit) => (sees(o, roles) & bit) !== 0n;
const wt = worldOverwrites([], "talk", "Windia", ids, "role"), zt = worldOverwrites([], "talk", "Zenith", ids, "role");
ok("no world role sees neither market", !can(wt, [], P.VIEW) && !can(zt, [], P.VIEW));
ok("Windia sees Windia only", can(wt, ["W"], P.VIEW) && !can(zt, ["W"], P.VIEW));
ok("Zenith sees Zenith only", can(zt, ["Z"], P.VIEW) && !can(wt, ["Z"], P.VIEW));
ok("Both sees both", can(wt, ["B"], P.VIEW) && can(zt, ["B"], P.VIEW));
ok("members can talk in market-talk", can(wt, ["W"], P.SEND));
const wf = worldOverwrites([], "feed", "Windia", ids, "role");
ok("market-feed is read only for members", can(wf, ["W"], P.VIEW) && !can(wf, ["W"], P.SEND));
ok("the bot posts in market-feed", can(wf, ["BOT"], P.SEND) && can(wf, ["BOT"], P.VIEW));
const wm = worldOverwrites([{ id: "MEGA", type: 0, allow: String(P.VIEW), deny: "0" }], "mega", "Windia", ids, "role");
const zm = worldOverwrites([], "mega", "Zenith", ids, "role");
ok("old Mega Deals rule removed", !wm.find((x) => x.id === "MEGA"), wm);
ok("Mega Deals Windia sees Windia mega-deals only", can(wm, ["MW", "W"], P.VIEW) && !can(zm, ["MW", "W"], P.VIEW));
ok("Mega Deals Zenith sees Zenith mega-deals only", can(zm, ["MZ", "Z"], P.VIEW) && !can(wm, ["MZ", "Z"], P.VIEW));
ok("a Windia member without Mega Deals doesn't see mega-deals", !can(wm, ["W"], P.VIEW));
ok("Mega Deals members reply in threads but can't start posts", can(wm, ["MW"], P.SEND_THREADS) && !can(wm, ["MW"], P.SEND) && !can(wm, ["MW"], P.PUB_THREADS));
ok("Club sees both mega-deals", can(wm, ["CLUB"], P.VIEW) && can(zm, ["CLUB"], P.VIEW));
ok("the bot starts mega-deals posts", can(zm, ["BOT"], P.SEND) && can(zm, ["BOT"], P.PUB_THREADS));
const wd = worldOverwrites([], "talk", "Windia", ids, "deny");
ok("fallback: no role sees Windia, not Zenith", can(wd, [], P.VIEW) && !can(zt, [], P.VIEW));
ok("fallback: Zenith-only is kept out of Windia", !can(wd, ["Z"], P.VIEW));
ok("fallback: Both sees Windia", can(wd, ["Z", "B"], P.VIEW));
const w = { cats: { Windia: "CW", Zenith: "CZ" }, Windia: { selling: "1", mega: "2", talk: "3", feed: "4" }, Zenith: { selling: "5", mega: "6", talk: "7", feed: "8" }, roles: ids.roles };
ok("channel world: Zenith market-talk", channelWorld(w, "7") === "Zenith");
ok("channel world: a thread in Zenith selling", channelWorld(w, "999", "5") === "Zenith");
ok("channel world: Windia mega-deals", channelWorld(w, "2") === "Windia");
ok("channel world: general is neither", channelWorld(w, "100") === null);
ok("member worlds: none -> Windia", JSON.stringify(memberWorlds(w, [])) === '["Windia"]');
ok("member worlds: Zenith", JSON.stringify(memberWorlds(w, ["Z"])) === '["Zenith"]');
ok("member worlds: Both", JSON.stringify(memberWorlds(w, ["B"])) === '["Windia","Zenith"]');
ok("member worlds: Windia and Zenith roles -> both", JSON.stringify(memberWorlds(w, ["W", "Z"])) === '["Windia","Zenith"]');
// role sync rides out Discord's rate limit: a 429 waits retry_after and tries again instead of counting a failure
{
  const kv = { "worlds:ids": JSON.stringify({ canList: true, at: 2000000000, roles: { Windia: "W", Zenith: "Z", Both: "B", megaDeals: "MEGA", mega: { Windia: "MW", Zenith: "MZ" } } }) };
  const env = { DISCORD_BOT_TOKEN: "x", ACCOUNTS: { get: async (k, t) => kv[k] ? (t === "json" ? JSON.parse(kv[k]) : kv[k]) : null } };
  const members = [{ user: { id: "1" }, roles: [], joined_at: "2026-01-01T00:00:00Z" }, { user: { id: "2" }, roles: ["MEGA", "B"], joined_at: "2026-01-01T00:00:00Z" }];
  let calls = 0, limited = 0; const waits = [];
  globalThis.fetch = async (url, init) => {
    if (url.includes("/members?")) return { ok: true, status: 200, json: async () => url.includes("after=0") ? members : [] };
    calls++;
    if (calls % 2 === 1) { limited++; return { ok: false, status: 429, headers: { get: () => null }, json: async () => ({ retry_after: 0.5 }) }; }
    return { ok: true, status: 204 };
  };
  const r = await syncWorldRoles(env, "G", { sleep: async (ms) => { waits.push(ms); } });
  ok("role sync retries after a rate limit and nothing fails", r.failed === 0 && r.changed === 3 && limited === 3, { r, limited });
  ok("and waits what Discord asked", waits.length === 3 && waits.every((x) => x >= 500 && x < 1000), waits);
}
process.exit(fails ? 1 : 0);
