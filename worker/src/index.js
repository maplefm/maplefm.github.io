// Club FM contributor accounts. Runs on Cloudflare Workers with one KV namespace (ACCOUNTS).
//
// Routes
//   GET  /login            start Discord sign-in
//   GET  /callback         Discord sends the person back here; a signed session cookie is set
//   POST /logout
//   GET  /me               the signed-in account (name, avatar, ign, paypal set?, link code, watchers)
//   POST /me               update ign, paypal email, adult checkbox
//   POST /link             a watcher binds itself to an account with the code the account page shows
//   GET  /twitch/login     connect a Twitch channel to the signed-in account (verified streamers earn)
//   GET  /twitch/callback  Twitch sends the person back here
//   POST /twitch/unlink
//   GET  /public/links     scanner tag -> in-game name, for the earn page's ranking (no other data)
//   GET  /admin            owner only: every account, for review and the weekly statement
//   POST /admin/note       owner only: set a note or lock on an account
//
// Storage (KV): acct:<discord id> -> account JSON; code:<link code> -> discord id; watcher:<hid> -> discord id
// Nothing here holds a watcher's real id or key: the watcher sends hid (its hashed id), and keys are masked.

import { setupWorlds, syncWorldRoles, worldIds, worldChannel, channelWorld, memberWorlds } from "./worlds.js";
import { statReport, densify, itemdb } from "./statcheck.js";
import { cleanAlert, runAlerts, reindex, ALERT_MAX } from "./alerts.js";
import { fastPut, fastPulled, fastDocs, LASTW, etDay } from "./fast.js";
import { holdTable, holdDeals, holdPosts, heldUntil, isHeld, itemOf, markHeld, mayHold } from "./hold.js";
import { shownName } from "./names.js";
import { dmSend } from "./dm.js";
import { sendKept, linkNote, flushKept, tally, tallies } from "./outbox.js";
import { feedCheck } from "./feedcheck.js";
import { switches, alertFor, alertEmbeds, urgentChecks, laterChecks, morningReport, morningMore, streamerNote, thanksText, ownerLines } from "./messages.js";
import { accessReport, accessLine, toEnd, nameState, nameButtons, nameAsk, nameAnswer, notNamed, MEGA_TIER } from "./kofi.js";
import { rewardRoute } from "./rewards.js";
import { earnRoute, earnInteraction, earnCron, hudSeen, crewJoin, crewCommand, crewSettings } from "./earn.js";
import { marketRoute, marketSync, marketCheck, marketShare, marketStats, setRows, snapShops, shopGet, marketCommand, coinE, kindId, channelByName, chPost } from "./market.js";
const DISCORD = "https://discord.com/api/v10";
const COOKIE = "fm_session";
const DAY = 86400;
const GUILD = "1562552872606892132";   // the Club FM Discord server
const TIERS = [[100000, "Mythic"], [50000, "Titan"], [25000, "Immortal"], [10000, "Legend"], [5000, "Monarch"], [2500, "Royal"], [1000, "Tycoon"], [400, "Broker"], [150, "Trader"], [50, "Merchant"], [10, "Apprentice"], [0, "Scout"]];
const MEGA_AT = 50000;   // sales caught that earn the Mega Deals role, the same perk the $100 Ko-fi tier gets

export default {
  async scheduled(ev, env, ctx) {
    // Reddit watch runs on its own trigger so it gets its own budget of outside requests
    if (ev.cron === REDDIT_CRON) { if (!REDDIT_ON) return; ctx.waitUntil(redditWatch(env).catch((e) => env.ACCOUNTS.put("reddit:err", String(e && e.stack || e).slice(0, 500)))); return; }
    // every 5 minutes: watchlist DMs; on the hourly run: the role sync too
    ctx.waitUntil(notifyWatchers(env).catch((e) => env.ACCOUNTS.put("dm:err", String(e && e.stack || e).slice(0, 300))));
    ctx.waitUntil(surpriseDMs(env).catch((e) => env.ACCOUNTS.put("sdm:err", String(e && e.stack || e).slice(0, 300))));
    ctx.waitUntil(watchdogAlert(env).catch(() => {}));
    ctx.waitUntil(flushKept(env).catch((e) => env.ACCOUNTS.put("dmwait:err", String(e && e.stack || e).slice(0, 300))));   // private messages Discord wouldn't take earlier
    ctx.waitUntil(dealFeedPublic(env).catch(() => {}));
    ctx.waitUntil(zenithOutbox(env).catch(() => {}));
    ctx.waitUntil(kofiRoleWatch(env).catch(() => {}));
    ctx.waitUntil(streamerWeek(env).catch((e) => env.ACCOUNTS.put("streamer-week:err", String(e && e.stack || e).slice(0, 300), { expirationTtl: 30 * DAY })));
    ctx.waitUntil(earnCron(env, { summaryRows, etParts, dmAdmins: async (embeds) => ownerNote(env, "scanners", embeds) }).catch((e) => env.ACCOUNTS.put("earn:err", String(e && e.stack || e).slice(0, 500))));
    ctx.waitUntil(trafficPost(env).catch(() => {}));
    ctx.waitUntil(marketSync(env, mkCtx(env)).catch(() => {}));
    // the stat check no longer DMs on its own: its findings ride in the 8:30 AM morning summary (owner, Nov 29 2026)
    ctx.waitUntil(statReport(env, { dm: (m) => env.ACCOUNTS.put("morning:stat:" + etParts(Date.now()).day, String(m), { expirationTtl: 3 * DAY }).then(() => 1), acc: () => accuracyReport(env) }).catch(() => {}));
    ctx.waitUntil((async () => { const et = etParts(Date.now()); if ((et.hour === 8 && et.minute >= 30) || (et.hour > 8 && et.hour < 12)) await morningScore(env); })().catch((e) => env.ACCOUNTS.put("score:err", String(e && e.stack || e).slice(0, 500))));
    if (!ev.cron || /^17 /.test(ev.cron)) { ctx.waitUntil(syncRoles(env)); ctx.waitUntil(worldIds(env).then((w) => feedCheck(env, GUILD, w, now())).catch(() => {})); ctx.waitUntil(syncWorldRoles(env, GUILD).then((r) => env.ACCOUNTS.put("worlds:sync", JSON.stringify(Object.assign({ at: now() }, r)))).catch((e) => env.ACCOUNTS.put("worlds:sync", JSON.stringify({ at: now(), error: String(e) })))); }
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = req.headers.get("Origin") || "";
    const cors = corsHeaders(env, origin);
    if (req.method === "OPTIONS" && PRICE_API.test(url.pathname)) return new Response(null, { status: 204, headers: PRICE_CORS });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      const r = await route(req, env, url);
      for (const [k, v] of Object.entries(cors)) r.headers.set(k, v);
      return r;
    } catch (e) {
      return json({ error: "server", detail: String(e && e.message || e) }, 500, cors);
    }
  },
};

async function route(req, env, url) {
  const p = url.pathname.replace(/\/+$/, "") || "/";
  if (p === "/" ) return json({ ok: true, service: "clubfm-accounts" });
  if (p === "/login") return login(req, env, url);
  if (p === "/callback") return callback(req, env, url);
  if (p === "/logout" && req.method === "POST") return logout(env);
  if (p === "/me" && req.method === "GET") return me(req, env);
  if (p === "/me" && req.method === "POST") return updateMe(req, env);
  if (p === "/me/quests" && req.method === "GET") return getQuests(req, env);
  if (p === "/me/quests" && req.method === "POST") return putQuests(req, env);
  if (p === "/me/build" && req.method === "GET") return getBuild(req, env);
  if (p === "/me/build" && req.method === "POST") return putBuild(req, env);
  if (p === "/watcher/quests" && req.method === "POST") return watcherQuests(req, env);
  if (p === "/me/alerts" && req.method === "GET") return alertsGet(req, env);
  if (p === "/me/alerts" && req.method === "POST") return alertsPut(req, env);
  if (p === "/me/settings" && req.method === "GET") return getSettings(req, env);
  if (p === "/me/settings" && req.method === "POST") return putSettings(req, env);
  if (p === "/link" && req.method === "POST") return link(req, env);
  if (p === "/twitch/login") return twitchLogin(req, env, url);
  if (p === "/twitch/callback") return twitchCallback(req, env, url);
  if (p === "/twitch/unlink" && req.method === "POST") return twitchUnlink(req, env);
  if (p === "/market/stats" && req.method === "GET") return json(await marketStats(env, Number(url.searchParams.get("days") || 7)), 200, { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" });
  if (p.startsWith("/l/") && req.method === "GET") return marketShare(env, p.slice(3));
  if (p === "/shop" && req.method === "GET") return shopGet(env, url);
  if (p === "/market" || p.startsWith("/market/")) return marketRoute(req, env, url, p, Object.assign(mkCtx(env), { rows: await mkRows(env) }));
  if (p === "/admin/stats-report") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await statReport(env, { force: true, acc: () => accuracyReport(env), dm: url.searchParams.get("dm") ? (m) => mkCtx(env).dmAdmins(m, "Club FM stat check") : null }), 200, { "Cache-Control": "no-store" }); }
  if (p === "/admin/worlds/setup" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); try { return json(await setupWorlds(env, GUILD, { dry: url.searchParams.get("dry") !== "0" }), 200, { "Cache-Control": "no-store" }); } catch (e) { return json({ error: String(e && e.message || e) }, 500, { "Cache-Control": "no-store" }); } }
  if (p === "/admin/worlds/sync" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await syncWorldRoles(env, GUILD), 200, { "Cache-Control": "no-store" }); }
  // the Zenith fast posting switch: off at once if Zenith's world labels go wrong again (the 5-minute path stays)
  if (p === "/admin/zfast" && (req.method === "GET" || req.method === "POST")) { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); if (req.method === "POST") { const on = url.searchParams.get("on") !== "0"; if (on) await env.ACCOUNTS.delete("zfast:off"); else await env.ACCOUNTS.put("zfast:off", JSON.stringify({ t: now(), by: me.id })); } return json(await zfastStatus(env), 200, { "Cache-Control": "no-store" }); }
  // the same counts for the pump's own report on the new messages (tools/msgreport.py)
  if (p === "/inbox/msgcounts" && req.method === "GET") { if (!(await pullOK(req, env))) return json({ error: "no" }, 403); return json({ counts: await tallies(env, 40) }, 200, { "Cache-Control": "no-store" }); }
  // what the check of the automatic posts found, and how many messages of each kind Discord took, refused or left unclear
  if (p === "/admin/feeds" && req.method === "GET") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json({ check: await env.ACCOUNTS.get("feed:check", "json").catch(() => null), counts: await tallies(env, 40).catch(() => []) }, 200, { "Cache-Control": "no-store" }); }
  if (p === "/admin/worlds" && req.method === "GET") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await worldIds(env), 200, { "Cache-Control": "no-store" }); }
  if (p === "/admin/market" && req.method === "GET") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await marketCheck(env), 200, { "Cache-Control": "no-store" }); }
  if (p === "/admin/market/sync" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await marketSync(env, mkCtx(env))); }
  // the buyer focus list (Nov 30 2026): items the owner picks, read by the site and the Discord bot. Public, no key.
  if (p === "/buyer/focus" && req.method === "GET") return buyerFocus(env);
  // the Mega Deals tab on the board (Dec 1 2026): the deals posted to #mega-deals in the last day, for holders only
  if (p === "/deals/mega" && req.method === "GET") return megaFeed(req, env);
  if (p === "/scan/hunt" && req.method === "GET") return scanHunt(env, url.searchParams.get("world") === "zenith" ? "Zenith" : "Windia",
    { hours: Number(url.searchParams.get("hours")) || 0, min: url.searchParams.has("min") ? Math.max(0, Number(url.searchParams.get("min")) || 0) : undefined });
  if (p === "/admin/buyer-focus" && (req.method === "GET" || req.method === "POST")) { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return buyerFocusSet(req, env); }
  if (p === "/data/fast" && req.method === "GET") return url.searchParams.get("club") ? clubFast(req, env) : publicFast(env, fastWorld(req));
  if (p === "/data/live" && req.method === "GET") return dataLive(req, env);
  // a protected link's code (Dec 22 2026): what the listing was, never its seller or price inside the members' hold
  if (p.startsWith("/link/") && req.method === "GET") return linkOpen(req, env, p.slice(6));
  // ?w=zenith: Zenith's own finished board, built by the pump from Zenith scans only (speed plan, Nov 28 2026)
  if (p === "/data/snap" && req.method === "GET") return dataSnap(env, snapWorld(url));
  if (p === "/data/card" && req.method === "GET") return dataCard(env, url);
  // Discord feed health for the watchdog: world channels set up, last world role sync, last feed post errors (no ids or secrets)
  if (p === "/data/feed-status" && req.method === "GET") {
    const [ids, sync, df, zo, fc] = await Promise.all(["worlds:ids", "worlds:sync", "dealfeed:err", "zout:err", "feed:check"].map((k) => env.ACCOUNTS.get(k, "json").catch(() => null)));
    const pick = (e) => e ? { t: e.t, status: e.status } : null;
    return json({ worlds: !!(ids && ids.Windia && ids.Zenith && ids.Windia.feed && ids.Zenith.feed), sync: sync ? { at: sync.at, members: sync.members, changed: sync.changed, failed: sync.failed, error: sync.error ? String(sync.error).slice(0, 120) : undefined } : null, dealFeedErr: pick(df), zenithErr: pick(zo),
      posts: fc ? { at: fc.at, faults: (fc.faults || []).length, error: fc.error } : null }, 200, { "Cache-Control": "no-store" });
  }
  if (p === "/data/snap-status" && req.method === "GET") return json((await env.ACCOUNTS.get("snap:last" + snapWorld(url), "json")) || {}, 200, { "Cache-Control": "no-store" });
  if (p === "/snap" && req.method === "POST") return snapPut(req, env);
  if (p === "/data/sig" && req.method === "GET") return dataSig(env);
  if (p === "/inbox" && req.method === "POST") return inboxPost(req, env);
  if (p === "/inbox/simple" && req.method === "POST") return inboxSimple(req, env);
  if (p === "/prices/typical" && (req.method === "GET" || req.method === "POST")) return typicalPrices(req, env, url);
  if (PRICE_API.test(p) && req.method === "GET") return priceApi(req, env, url, p);
  if (p === "/prices/bulk.json" && req.method === "GET") return bulkPrices(req, env, url);
  if (p === "/scanners/presence" && req.method === "POST") return presencePost(req, env);
  if (p === "/scanners/presence" && req.method === "GET") return presenceGet(env);
  if (p === "/tipimg" && req.method === "POST") return tipImgPut(req, env);
  if (p.startsWith("/tipimg/") && req.method === "GET") return tipImgGet(p, env);
  if (p === "/missimg" && req.method === "POST") return missPut(req, env);
  if (p === "/inbox/miss" && req.method === "GET") return missList(req, env, url);
  if (p.startsWith("/inbox/miss/") && req.method === "GET") return missGet(req, env, p);
  if (p === "/wrongprice" && req.method === "POST") return wrongPut(req, env);
  if (p === "/inbox/wrong" && req.method === "GET") return wrongList(req, env, url);
  if (p === "/inbox/pull" && req.method === "GET") return inboxPull(req, env, url);
  if (p === "/inbox/fast" && req.method === "GET") return inboxFast(req, env);
  if (p === "/store" && req.method === "GET") return storeList(req, env, url);
  if (p.startsWith("/store/") && (req.method === "PUT" || req.method === "GET")) return storeOne(req, env, p.slice(7));
  if (p === "/inbox/zflush" && req.method === "POST") return zenithFlush(req, env);
  if (p === "/inbox/rejects" && req.method === "GET") return inboxRejects(req, env);
  if (p === "/inbox/held" && req.method === "GET") return heldList(req, env, url);
  if (p === "/chat/price" && req.method === "GET") return chatPrice(req, env, url);
  // the meso coin emoji for Discord posts made outside the Worker (the site's webhook posts)
  if (p === "/public/coin" && req.method === "GET") return json({ coin: await coinE(env) }, 200, { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" });
  if (p === "/hit" && req.method === "POST") return hit(req, env);
  if (p === "/speed" && req.method === "POST") return speedPost(req, env);
  if (p === "/admin/speed" && req.method === "GET") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return speedReport(env, Math.min(30, Math.max(1, Number(url.searchParams.get("d")) || 1))); }
  if (p === "/reddit/push" && req.method === "POST") return redditPush(req, env);
  if (p === "/admin/reddit" && req.method === "GET") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); const st = (await env.ACCOUNTS.get("reddit:state", "json")) || {}; if (url.searchParams.get("log")) return json((await env.ACCOUNTS.get("reddit:log", "json")) || []); return json({ at: st.at, lastOk: st.lastOk, status: st.status, fails: st.fails, seen: (st.seen || []).length }, 200, { "Cache-Control": "no-store" }); }
  if (p === "/admin/live-feed" && req.method === "GET") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return adminLiveFeed(env, url); }
  if (p === "/admin/traffic" && req.method === "GET") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); const h = Number(url.searchParams.get("h") || 24); return json(await trafficStats(env, Date.now() - h * 3600e3, Date.now()), 200, { "Cache-Control": "no-store" }); }
  if (p === "/me/digest/test" && req.method === "POST") { const me = await whoami(req, env); if (!me) return json({ error: "sign in" }, 401); if (overLimit("dg:" + me.id, 3, 3600)) return json({ error: "slow down" }, 429); return json(await watchDigest(env, String(me.id))); }
  if (p === "/admin/score/post" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await morningScore(env, true)); }
  if (p === "/admin/weekly/post" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); const n = Date.now(); await env.ACCOUNTS.delete("weekly:sent:" + etParts(n).day); await weeklyTraffic(env, n); return json({ ok: true }); }
  if (p === "/admin/rdraft/post" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); await env.ACCOUNTS.delete("rdraft:sent:" + etParts(Date.now()).day); await redditDraft(env); return json(JSON.parse((await env.ACCOUNTS.get("rdraft:last")) || "{}")); }
  if (p === "/admin/traffic/post" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); { const n = Date.now(), e = etParts(n); return json(await trafficSend(env, n - 3600e3, n, "Traffic, last hour (test)", n - (e.hour * 60 + e.minute) * 60e3)); } }
  if (p === "/r" && req.method === "POST") return refHit(req, env, url);
  if (p === "/twitchbot/connect") return tbConnect(req, env, url);
  if (p === "/twitchbot/callback") return tbCallback(req, env, url);
  if (p === "/twitchbot/eventsub" && req.method === "POST") return tbEventsub(req, env);
  if (p === "/admin/twitchbot" && req.method === "GET") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await tbStatus(env), 200, { "Cache-Control": "no-store" }); }
  if (p === "/admin/refs" && req.method === "GET") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await refStats(env, url), 200, { "Cache-Control": "no-store" }); }
  if (p === "/public/links") return publicLinks(env);
  if (p === "/public/supporters") return publicSupporters(env);
  if (p === "/public/stats") return publicStats(env);
  if (p === "/public/scanners") return publicScanners(env);
  if (p === "/public/beacons") return publicBeacons(env, url);
  if (p === "/public/popular") return publicPopular(env);
  if (p === "/gone" && req.method === "POST") return gonePost(req, env);
  if (p === "/public/gone") return goneList(env);
  if (p === "/admin/gone-need" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); const n = Math.max(1, Math.min(20, Number(url.searchParams.get("n")) || 3)); await env.ACCOUNTS.put("gone:need", String(n)); return json({ need: n }); }
  if (p === "/public/kofi-income") return kofiIncome(env);
  if (p.startsWith("/earn/") || p === "/public/earners" || p.startsWith("/admin/payouts") || p === "/admin/overview") { const r = await earnRoute(req, env, url, { whoami, isAdmin, json, DISCORD, GUILD, newCode }); if (r) return r; }
  if (p === "/quest/report" || p === "/quest/reports/mine" || p === "/public/quest-reports" || p === "/admin/quest-reports") { const r = await rewardRoute(req, env, url, { whoami, isAdmin, isClub, json, overLimit, dmAdmins: (m, t) => mkCtx(env).dmAdmins(m, t) }); if (r) return r; }
  if (p === "/interactions" && req.method === "POST") return interactions(req, env);
  if (p === "/admin/feed" || p === "/admin/feed/quiet") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return adminFeed(req, env, url); }
  if (p === "/admin/hub" && req.method === "GET") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(ADMIN_HUB, 200, { "Cache-Control": "no-store" }); }
  if (p === "/admin" && req.method === "GET") return admin(req, env);
  if (p === "/admin/kofi" && req.method === "GET") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await kofiAdmin(env), 200, { "Cache-Control": "no-store" }); }
  if (p === "/admin/note" && req.method === "POST") return adminNote(req, env);
  if (p === "/admin/markcheck" && req.method === "POST") return markCheck(req, env);
  if (p === "/admin/channels" && req.method === "GET") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await channelAccess(env), 200, { "Cache-Control": "no-store" }); }
  if (p === "/admin/chanperm" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); let b = null; try { b = await req.json(); } catch (e) {} if (!b || !/^\d+$/.test(String(b.channel)) || !/^\d+$/.test(String(b.target))) return json({ error: "bad" }, 400); const r = await fetch(DISCORD + "/channels/" + b.channel + "/permissions/" + b.target, { method: "PUT", headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" }, body: JSON.stringify({ type: b.type === 1 ? 1 : 0, allow: String(b.allow || "0"), deny: String(b.deny || "0") }) }); return json({ status: r.status, body: r.ok ? null : await r.text() }); }
  if (p === "/admin/channel-intros" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await channelIntros(env)); }
  if (p === "/admin/watchdog/test" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await watchdogTest(me, env)); }
  if (p === "/admin/brand/fix" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await brandFix(req, env)); }
  if (p === "/admin/brand" && req.method === "GET") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await brandAudit(env), 200, { "Cache-Control": "no-store" }); }
  if (p === "/admin/voice" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await privateVoice(req, env)); }
  if (p === "/kofi" && req.method === "POST") return kofi(req, env);
  if (p === "/admin/setup-commands" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await setupCommands(env)); }
  if (p === "/admin/setup-roles" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await setupRoles(env)); }
  if (p === "/admin/hooks" && req.method === "GET") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); return json(await hookPack(env), 200, { "Cache-Control": "no-store" }); }
  if (p === "/admin/sync-roles" && req.method === "POST") { const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403); await syncRoles(env); return json({ ok: true }); }
  return json({ error: "not found" }, 404);
}

// ---------------------------------------------------------------- sign-in
function login(req, env, url) {
  const state = randomHex(16);
  const back = new URL(DISCORD.replace("/api/v10", "") + "/oauth2/authorize");
  back.searchParams.set("client_id", env.DISCORD_CLIENT_ID);
  back.searchParams.set("redirect_uri", url.origin + "/callback");
  back.searchParams.set("response_type", "code");
  // guilds.join (Nov 30 2026): signing in also adds you to the Club FM Discord, so joining is never a separate step for Earn
  back.searchParams.set("scope", "identify guilds.members.read guilds.join");
  back.searchParams.set("state", state);
  back.searchParams.set("prompt", "none");
  const h = new Headers({ Location: back.toString() });
  h.append("Set-Cookie", `fm_state=${state}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax`);
  // a crew invite (maplefm.gg/earn?r=CODE) rides through the Discord sign-in, so signing in joins that crew
  const ref = String(url.searchParams.get("r") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  if (ref) h.append("Set-Cookie", `fm_ref=${ref}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax`);
  h.append("Set-Cookie", `fm_back=${["home", "quests", "market", "shop", "scan", "admin", "focus", "payouts", "questreports", "hub"].includes(url.searchParams.get("back")) ? url.searchParams.get("back") : "earn"}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax`);
  return new Response(null, { status: 302, headers: h });
}

async function callback(req, env, url) {
  const code = url.searchParams.get("code"), state = url.searchParams.get("state");
  const want = cookie(req, "fm_state");
  if (!code || !state || state !== want) return text("Sign-in didn't complete. Go back to maplefm.gg/earn and try again.", 400);
  const body = new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET, grant_type: "authorization_code", code, redirect_uri: url.origin + "/callback" });
  const tok = await (await fetch(DISCORD + "/oauth2/token", { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded" } })).json();
  if (!tok.access_token) return text("Discord didn't accept the sign-in. Try again.", 400);
  const u = await (await fetch(DISCORD + "/users/@me", { headers: { Authorization: "Bearer " + tok.access_token } })).json();
  if (!u.id) return text("Couldn't read your Discord account.", 400);
  const key = "acct:" + u.id;
  const acct = (await env.ACCOUNTS.get(key, "json")) || { id: u.id, created: now(), watchers: [], ign: "", paypal: "", adult: false, paypalChanged: 0, locked: false, note: "" };
  acct.name = u.global_name || u.username || "";
  acct.username = u.username || "";
  acct.avatar = u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64` : "";
  acct.discordCreated = snowflakeTime(u.id);
  acct.lastSeen = now();
  // roles in the Club FM server: the Club role unlocks club features on the site, no key needed
  try {
    const m = await (await fetch(DISCORD + "/users/@me/guilds/" + GUILD + "/member", { headers: { Authorization: "Bearer " + tok.access_token } })).json();
    acct.roles = Array.isArray(m.roles) ? m.roles : [];
    if (m.user) acct.inGuild = true;
    else if (m.code === 10004) acct.inGuild = false;   // Unknown Guild: not a member; anything else (old scope, hiccup) leaves it unknown
    else delete acct.inGuild;
  } catch (e) { acct.roles = acct.roles || []; }
  // not in the Club FM Discord yet: the bot adds them with the sign-in they just gave (guilds.join)
  if (acct.inGuild !== true && env.DISCORD_BOT_TOKEN && /guilds\.join/.test(String(tok.scope || ""))) {
    const j = await fetch(DISCORD + "/guilds/" + GUILD + "/members/" + u.id, { method: "PUT", headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" }, body: JSON.stringify({ access_token: tok.access_token }) }).catch(() => null);
    if (j && (j.status === 201 || j.status === 204)) { acct.inGuild = true; acct.joinedVia = "signin"; }
  }
  if (!acct.code) acct.code = await newCode(env, u.id);
  await env.ACCOUNTS.put(key, JSON.stringify(acct));
  const ref = cookie(req, "fm_ref");
  if (ref && !(acct.crew && acct.crew.by)) await crewJoin(env, acct, ref, "link", { isAdmin, env }).catch(() => {});
  const session = await sign(env.SESSION_SECRET, u.id + "|" + (now() + 30 * DAY));
  const h = new Headers({ Location: env.SITE + ({ home: "/#signed-in", quests: "/quests.html#signed-in", market: "/market.html#signed-in", shop: "/shop.html#signed-in", scan: "/scan/#signed-in", admin: "/admin/live/#signed-in", focus: "/admin/focus/#signed-in", questreports: "/admin/quest-reports/#signed-in", payouts: "/admin/payouts/#signed-in", hub: "/admin/#signed-in" }[cookie(req, "fm_back")] || "/earn.html#signed-in") + "&fmt=" + encodeURIComponent(session) });
  h.append("Set-Cookie", `${COOKIE}=${session}; Path=/; Max-Age=${30 * DAY}; Secure; HttpOnly; SameSite=None`);
  h.append("Set-Cookie", `fm_state=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`);
  return new Response(null, { status: 302, headers: h });
}

function logout() {
  const h = new Headers({ "Content-Type": "application/json" });
  h.append("Set-Cookie", `${COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=None`);
  return new Response(JSON.stringify({ ok: true }), { headers: h });
}

async function whoami(req, env) {
  const c = sessTok(req);
  if (!c) return null;
  const payload = await verify(env.SESSION_SECRET, c);
  if (!payload) return null;
  const [id, exp] = payload.split("|");
  if (!id || Number(exp) < now()) return null;
  return env.ACCOUNTS.get("acct:" + id, "json");
}

// ---------------------------------------------------------------- site settings, kept with the account
// The price board's own settings (watchlist, positions, filters, theme...) as one small JSON blob, so a
// cleared browser or a second PC gets them back after signing in.
async function getSettings(req, env) {
  const a = await whoami(req, env);
  if (!a) return json({ signedIn: false });
  const s = (await env.ACCOUNTS.get("settings:" + a.id, "json")) || { settings: {}, updated: 0 };
  return json({ signedIn: true, settings: s.settings || {}, updated: s.updated || 0 });
}

async function putSettings(req, env) {
  const a = await whoami(req, env);
  if (!a) return json({ error: "sign in first" }, 401);
  const raw = await req.text();
  if (raw.length > 60000) return json({ error: "too big" }, 413);
  let b; try { b = JSON.parse(raw); } catch (e) { return json({ error: "bad json" }, 400); }
  if (!b || typeof b.settings !== "object") return json({ error: "bad body" }, 400);
  const updated = now();
  await env.ACCOUNTS.put("settings:" + a.id, JSON.stringify({ settings: b.settings, updated }));
  return json({ ok: true, updated });
}

// ---------------------------------------------------------------- the account page
// Club access on the site comes from one Discord role only: the one named "Club". Nothing else counts,
// not Crown, not the tier roles the bot hands out. Who holds that role is up to the server owner.
// Two roles open the deals: "Club" (the owner's door, handed out by hand) and "Mega Deals" (earned at
// MEGA_AT sales caught, or the $100 Ko-fi tier through Ko-fi's Discord link). Nothing else counts.
async function clubRoleIds(env) {
  const cached = await env.ACCOUNTS.get("clubroles2", "json");
  if (cached) return cached;
  if (!env.DISCORD_BOT_TOKEN) return [];
  const roles = await (await fetch(DISCORD + "/guilds/" + GUILD + "/roles", { headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN } })).json().catch(() => null);
  const ids = Array.isArray(roles) ? roles.filter(x => ["club", "mega deals"].includes(x.name.toLowerCase())).map(x => x.id) : [];
  if (ids.length) await env.ACCOUNTS.put("clubroles2", JSON.stringify(ids), { expirationTtl: 3600 });
  return ids;
}

async function isClub(a, env) {
  if (!a) return false;
  if (isAdmin(a, env)) return true;
  const ids = await clubRoleIds(env);
  return (a.roles || []).some(r => ids.includes(r));
}

function publicView(a) {
  return { id: a.id, name: a.name, avatar: a.avatar, ign: a.ign, paypalSet: !!a.paypal, paypalHint: a.paypal ? maskEmail(a.paypal) : "", adult: !!a.adult,
           code: a.code, watchers: (a.watchers || []).map(w => ({ tag: w.hid.slice(0, 4), linked: w.at })), created: a.created, locked: !!a.locked,
           payoutHold: a.paypalChanged && now() - a.paypalChanged < 7 * DAY ? a.paypalChanged + 7 * DAY : 0,
           twitch: a.twitch ? { login: a.twitch.login, name: a.twitch.name } : null };
}

async function me(req, env) {
  const a = await whoami(req, env);
  if (!a) return json({ signedIn: false });
  const v = publicView(a); v.club = await isClub(a, env); v.inGuild = a.inGuild === undefined ? null : !!a.inGuild;
  if (isAdmin(a, env)) v.admin = true;   // only ever present for the owner: shows the Admin button, which opens /admin/
  await logSignin(env, a.id).catch(() => {});
  return json({ signedIn: true, account: v });
}

async function updateMe(req, env) {
  const a = await whoami(req, env);
  if (!a) return json({ error: "sign in first" }, 401);
  const b = await req.json().catch(() => ({}));
  if (typeof b.ign === "string") a.ign = b.ign.replace(/[^A-Za-z0-9]/g, "").slice(0, 13);
  if (typeof b.paypal === "string") {
    const v = b.paypal.trim().toLowerCase();
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return json({ error: "That doesn't look like an email address." }, 400);
    if (v !== a.paypal) { a.paypal = v; a.paypalChanged = now(); }   // a changed handle holds payouts for 7 days
  }
  if (typeof b.adult === "boolean") a.adult = b.adult;
  a.updated = now();
  await env.ACCOUNTS.put("acct:" + a.id, JSON.stringify(a));
  return json({ ok: true, account: publicView(a) });
}

// ---------------------------------------------------------------- Twitch verification
// A streamer signs in with Discord first, then connects Twitch here. Only the Twitch login and id are kept.
// The Stream Reader's captures from that channel then earn like a watcher's scans (credits.py reads
// /public/links, where the stream shows up as "stream:<login>").
async function twitchLogin(req, env, url) {
  const a = await whoami(req, env);
  if (!a) return text("Sign in with Discord on maplefm.gg first, then connect Twitch.", 401);
  if (!env.TWITCH_CLIENT_ID) return text("Twitch connect isn't switched on yet.", 503);
  const state = randomHex(16);
  const back = new URL("https://id.twitch.tv/oauth2/authorize");
  back.searchParams.set("client_id", env.TWITCH_CLIENT_ID);
  back.searchParams.set("redirect_uri", url.origin + "/twitch/callback");
  back.searchParams.set("response_type", "code");
  back.searchParams.set("scope", "");
  back.searchParams.set("state", state);
  const h = new Headers({ Location: back.toString() });
  h.append("Set-Cookie", `fm_tstate=${state}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax`);
  return new Response(null, { status: 302, headers: h });
}

async function twitchCallback(req, env, url) {
  const a = await whoami(req, env);
  if (!a) return text("Sign in with Discord on maplefm.gg first, then connect Twitch.", 401);
  const code = url.searchParams.get("code"), state = url.searchParams.get("state");
  if (!code || !state || state !== cookie(req, "fm_tstate")) return text("Twitch connect didn't complete. Go back to maplefm.gg/earn and try again.", 400);
  const body = new URLSearchParams({ client_id: env.TWITCH_CLIENT_ID, client_secret: env.TWITCH_CLIENT_SECRET, grant_type: "authorization_code", code, redirect_uri: url.origin + "/twitch/callback" });
  const tok = await (await fetch("https://id.twitch.tv/oauth2/token", { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded" } })).json();
  if (!tok.access_token) return text("Twitch didn't accept the connection. Try again.", 400);
  const u = await (await fetch("https://api.twitch.tv/helix/users", { headers: { Authorization: "Bearer " + tok.access_token, "Client-Id": env.TWITCH_CLIENT_ID } })).json();
  const me = u && u.data && u.data[0];
  if (!me || !me.login) return text("Couldn't read your Twitch account.", 400);
  // one Twitch channel belongs to one account
  const owner = await env.ACCOUNTS.get("twitch:" + me.login.toLowerCase());
  if (owner && owner !== a.id) return text("That Twitch channel is already connected to another account.", 409);
  if (a.twitch && a.twitch.login && a.twitch.login !== me.login.toLowerCase()) await env.ACCOUNTS.delete("twitch:" + a.twitch.login);
  a.twitch = { login: me.login.toLowerCase(), id: me.id, name: me.display_name || me.login, at: now() };
  await env.ACCOUNTS.put("acct:" + a.id, JSON.stringify(a));
  await env.ACCOUNTS.put("twitch:" + a.twitch.login, a.id);
  const h = new Headers({ Location: env.SITE + "/earn.html#signed-in" });
  h.append("Set-Cookie", `fm_tstate=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`);
  return new Response(null, { status: 302, headers: h });
}

async function twitchUnlink(req, env) {
  const a = await whoami(req, env);
  if (!a) return json({ error: "sign in first" }, 401);
  if (a.twitch && a.twitch.login) await env.ACCOUNTS.delete("twitch:" + a.twitch.login);
  delete a.twitch;
  await env.ACCOUNTS.put("acct:" + a.id, JSON.stringify(a));
  return json({ ok: true, account: publicView(a) });
}

// ---------------------------------------------------------------- watcher linking
async function link(req, env) {
  const b = await req.json().catch(() => ({}));
  const code = String(b.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const hid = String(b.hid || "");
  if (code.length !== 6 || !/^[0-9a-f]{16}$/.test(hid)) return json({ error: "bad request" }, 400);
  const id = await env.ACCOUNTS.get("code:" + code);
  if (!id) return json({ error: "That code isn't valid. Open your account page on maplefm.gg/earn for the current one." }, 404);
  const a = await env.ACCOUNTS.get("acct:" + id, "json");
  if (!a) return json({ error: "account missing" }, 404);
  const owner = await env.ACCOUNTS.get("watcher:" + hid);
  if (owner && owner !== id) return json({ error: "This watcher is already linked to another account." }, 409);
  a.watchers = a.watchers || [];
  if (!a.watchers.some(w => w.hid === hid)) a.watchers.push({ hid, at: now() });
  a.code = await newCode(env, id, code);   // a code works once
  await env.ACCOUNTS.put("acct:" + id, JSON.stringify(a));
  await env.ACCOUNTS.put("watcher:" + hid, id);
  return json({ ok: true, name: a.name, ign: a.ign });
}

async function newCode(env, id, old) {
  if (old) await env.ACCOUNTS.delete("code:" + old);
  const code = randomCode();
  await env.ACCOUNTS.put("code:" + code, id, { expirationTtl: 30 * DAY });
  return code;
}

async function publicLinks(env) {
  // scanner tag (first 4 of the hashed watcher id) -> in-game name the person chose to show
  const out = {};
  let cursor;
  do {
    const page = await env.ACCOUNTS.list({ prefix: "acct:", cursor });
    // every account at once: one by one took 1 to 8 seconds with 100 accounts
    const accts = await Promise.all(page.keys.map((k) => env.ACCOUNTS.get(k.name, "json").catch(() => null)));
    for (const a of accts) {
      if (!a || !a.ign) continue;
      // the owner's and site names can't be claimed by typing them in: only an admin account links under them
      if (["maya", "streams", "guest", "clubfm"].includes(a.ign.toLowerCase()) && !isAdmin(a, env)) continue;
      for (const w of a.watchers || []) out[w.hid.slice(0, 4)] = a.ign;
      if (a.twitch && a.twitch.login) out["stream:" + a.twitch.login] = a.ign;   // a verified streamer's captures earn under this name
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return json(out, 200, { "Cache-Control": "public, max-age=300" });
}

// Who supports Club FM on Ko-fi, by in-game name: the highest tier role each account holds in the Discord, plus
// lifetime supporters. For the heart on the ranks board and the supporters wall. Nothing else leaves here.
const KOFI_TIERS = ["beta tester", "fangblade", "tiger", "curryishott", "suuushi"];
function tierLabel(t) { return t.replace(/\b\w/g, c => c.toUpperCase()).replace("Fangblade", "FangBlade").replace("Curryishott", "curryishott"); }
async function publicSupporters(env) {
  const out = [], seen = new Set(), hidden = new Set(), named = {};
  if (env.DISCORD_BOT_TOKEN) {
    // whoever pressed "Don't show my name" is nowhere in this list; shown is the name they said yes to for the market close
    const said = await env.ACCOUNTS.list({ prefix: "kofi-name:" });
    for (const k of said.keys) { const r = await env.ACCOUNTS.get(k.name, "json"); if (r && r.ok === false) hidden.add(k.name.slice(10)); }
    if (said.keys.length) for (const x of await supporterNames(env)) if (x.name) named[x.id] = { shown: x.name, nk: x.nk };
    const roles = await (await fetch(DISCORD + "/guilds/" + GUILD + "/roles", { headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN }, cf: { cacheTtl: 600 } })).json().catch(() => []);
    const byId = {}; if (Array.isArray(roles)) for (const r of roles) byId[r.id] = r.name.toLowerCase();
    let cursor;
    do {
      const page = await env.ACCOUNTS.list({ prefix: "acct:", cursor });
      for (const k of page.keys) {
        const a = await env.ACCOUNTS.get(k.name, "json");
        if (!a || !a.inGuild) continue;
        const names = (a.roles || []).map(id => byId[id]).filter(Boolean);
        const tier = KOFI_TIERS.find(t => names.includes(t));
        const lifetime = Number(a.kofiTotal || 0) >= KOFI_MEGA;
        if (!tier && !lifetime) continue;
        seen.add(a.id);
        if (hidden.has(a.id)) continue;
        out.push({ ign: a.ign || "", name: a.name || "", tier: tier ? tierLabel(tier) : "", lifetime, ...named[a.id] });
      }
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor);
    // supporters who haven't signed in on the site yet go up under their Discord name; signing in swaps in their IGN
    let after = "0";
    for (let pg = 0; pg < 5; pg++) {
      const ms = await (await fetch(DISCORD + "/guilds/" + GUILD + "/members?limit=1000&after=" + after, { headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN } })).json().catch(() => null);
      if (!Array.isArray(ms) || !ms.length) break;
      for (const m of ms) {
        if (!m.user || m.user.bot || seen.has(m.user.id)) continue;
        const names = (m.roles || []).map(id => byId[id]).filter(Boolean);
        const tier = KOFI_TIERS.find(t => names.includes(t));
        if (!tier || hidden.has(m.user.id)) continue;
        out.push({ ign: "", name: m.nick || m.user.global_name || m.user.username || "", tier: tierLabel(tier), lifetime: false, ...named[m.user.id] });
      }
      after = ms[ms.length - 1].user.id;
      if (ms.length < 1000) break;
    }
  }
  return json(out, 200, { "Cache-Control": "public, max-age=600" });
}

// Numbers for the header: Discord members and how many are online, cached ten minutes. Nothing per person.
async function publicStats(env) {
  const cached = await env.ACCOUNTS.get("stats", "json");
  if (cached && now() - (cached.at || 0) < 600) return json(cached, 200, { "Cache-Control": "public, max-age=300" });
  const out = { at: now(), members: 0, online: 0, accounts: 0 };
  if (env.DISCORD_BOT_TOKEN) {
    const g = await (await fetch(DISCORD + "/guilds/" + GUILD + "?with_counts=true", { headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN } })).json().catch(() => null);
    if (g) { out.members = g.approximate_member_count || 0; out.online = g.approximate_presence_count || 0; }
  }
  let cursor, n = 0;
  do { const page = await env.ACCOUNTS.list({ prefix: "acct:", cursor }); n += page.keys.length; cursor = page.list_complete ? null : page.cursor; } while (cursor);
  out.accounts = n;
  await env.ACCOUNTS.put("stats", JSON.stringify(out), { expirationTtl: 3600 });
  return json(out, 200, { "Cache-Control": "public, max-age=300" });
}

// Ko-fi income over the last four weeks, totals only. The pump reads it so the weekly Earn budget can follow support.
async function kofiIncome(env) {
  const since = now() - 28 * DAY, months = new Set();
  for (let k = 0; k < 2; k++) { const d = new Date(Date.now() - k * 28 * DAY * 1000); months.add(d.toISOString().slice(0, 7)); }
  let total = 0, n = 0; const weeks = [0, 0, 0, 0];
  for (const m of months) {
    const log = (await env.ACCOUNTS.get("kofi-log:" + m, "json")) || [];
    for (const e of log) { if (e.t < since) continue; total += e.a; n++; weeks[Math.min(3, Math.floor((now() - e.t) / (7 * DAY)))] += e.a; }
  }
  return json({ days: 28, total: Math.round(total * 100) / 100, payments: n, weeks: weeks.map((w) => Math.round(w * 100) / 100) }, 200, { "Cache-Control": "public, max-age=600" });
}

// ---------------------------------------------------------------- Discord slash commands
// /price <item>: typical price, the asks and the latest sale from the board's summary, in any channel the bot is in.
// Discord signs every request with the app's Ed25519 key (DISCORD_PUBLIC_KEY var); anything unsigned is refused.
// ---------------------------------------------------------------- the private data
// Listings, sellers and pay records live in the private maplefm/clubfm-archive repository. This Worker reads them
// with ARCHIVE_READ (a read-only GitHub token) and hands signed-in members their listings from /data/live.
const ARCH_RAW = "https://raw.githubusercontent.com/maplefm/clubfm-archive/live/";
const LIVE_RAW = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/";
// one cached copy per file for ttl seconds, shared by every member on this Cloudflare location
// The archive's newest commit, checked at most every 10 seconds. Files are then read at that exact commit, so a
// watcher's upload reaches the site within seconds instead of waiting out GitHub's 5-minute raw file cache.
async function archSig(env) {
  const key = new Request("https://archive.cache/sig?b=" + Math.floor(Date.now() / 10000));
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) return (await hit.text()) || null;
  if (!env.ARCHIVE_READ) return null;
  const r = await fetch("https://api.github.com/repos/maplefm/clubfm-archive/commits/live", { headers: { Authorization: "token " + env.ARCHIVE_READ, Accept: "application/vnd.github.sha", "User-Agent": "clubfm-worker" } }).catch(() => null);
  const sha = r && r.ok ? (await r.text()).trim().slice(0, 40) : "";
  if (!/^[0-9a-f]{40}$/.test(sha)) return null;
  await cache.put(key, new Response(sha, { headers: { "Cache-Control": "public, max-age=10" } }));
  return sha;
}
async function dataSig(env) {
  const sha = await archSig(env).catch(() => null);
  // the fast lane's newest row moves the stamp too, so open boards fetch a new deal as soon as it lands
  const f = await fastStamp(env);
  return json({ v: (sha ? sha.slice(0, 12) : "") + (f ? "-" + f : ""), at: Date.now() }, 200, { "Cache-Control": "no-store" });
}
async function fastStamp(env) {
  const key = new Request("https://archive.cache/faststamp?b=" + Math.floor(Date.now() / 5000));
  const hit = await caches.default.match(key);
  if (hit) return Number(await hit.text()) || 0;
  const v = (await fastDocs(env)).ver;
  await caches.default.put(key, new Response(String(v), { headers: { "Cache-Control": "public, max-age=5" } })).catch(() => {});
  return v;
}
async function archFetch(env, path, ttl = 60, ref = null) {
  const key = new Request("https://archive.cache/" + path + (ref ? "?ref=" + ref : "?b=" + Math.floor(Date.now() / 1000 / ttl)));
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) return hit;
  if (!env.ARCHIVE_READ) return null;
  const r = await fetch((ref ? ARCH_RAW.replace("/live/", "/" + ref + "/") : ARCH_RAW) + path, { headers: { Authorization: "token " + env.ARCHIVE_READ, "User-Agent": "clubfm-worker" } });
  if (!r.ok) return null;
  const res = new Response(r.body, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=" + ttl } });
  await cache.put(key, res.clone());
  return res;
}
async function vaultJSON(env, path, ttl) {
  const r = await archFetch(env, path, ttl || 60);
  return r ? r.json().catch(() => null) : null;
}
// what a member's board loads: the raw scans, joined into one object without parsing them
const MEMBER_FILES = ["watcher.json", "watcher-2.json", "watcher-3.json", "watcher-4.json", "streams.json", "streams-vods.json", "inbox.json",
  "watcher-sell.json", "watcher-2-sell.json", "watcher-3-sell.json", "watcher-4-sell.json"];
// Another world's board (Zenith, opened Nov 18 2026) loads only that world's scans, and Windia's never includes them.
const WORLD_FILES = { zenith: ["inbox-zenith.json"] };
// Per-account and per-address limits on the member bundle: the board asks about once every five minutes, a
// script pulling it in a loop gets cut off. Counted per Worker instance, with Cloudflare's limiter on top when bound.
const HITS = new Map();
// The in-memory count above is per Worker copy, so traffic spread over Cloudflare's locations can pass it. RL_PUB is
// Cloudflare's own rate limiter (120 requests a minute per key, counted across locations) as a backstop on the
// public routes. Missing binding or an error: allow, the in-memory limit still applies.
async function edgeOver(env, key) {
  if (!env.RL_PUB) return false;
  try { const r = await env.RL_PUB.limit({ key }); return !r.success; } catch (e) { return false; }
}
function overLimit(key, max, windowSec) {
  const t = Math.floor(Date.now() / 1000 / windowSec), k = key + "|" + t, n = (HITS.get(k) || 0) + 1;
  HITS.set(k, n);
  if (HITS.size > 5000) for (const x of HITS.keys()) { if (!x.endsWith("|" + t)) HITS.delete(x); }
  return n > max;
}
async function sessionId(req, env) {
  const c = sessTok(req); if (!c) return null;
  const payload = await verify(env.SESSION_SECRET, c); if (!payload) return null;
  const [id, exp] = payload.split("|");
  return id && Number(exp) >= now() ? id : null;
}
// ---------------------------------------------------------------- the price inbox
// Watchers without a GitHub key post their listings here (signed, compressed, in parts; tools/inbox.py checks
// them). Posts sit in D1 for 15 days and only the pump can read them back, with INBOX_PULL_KEY.
async function inboxPost(req, env) {
  if (!env.INBOX_DB) return json({ error: "inbox offline" }, 503);
  const TOOL = () => new URL(req.url).searchParams.get("via") === "browser" ? "browser" : "watcher";
  const ip = req.headers.get("CF-Connecting-IP") || "";
  if (overLimit("p:" + ip, 200, 600) || await edgeOver(env, "p:" + ip)) { await inboxReject(env, "slow down", { tool: TOOL() }); return json({ error: "slow down" }, 429, { "Retry-After": "120" }); }
  const body = await req.text();
  if (body.length > 60000) { await inboxReject(env, "too big", { tool: TOOL() }); return json({ error: "too big" }, 413); }
  let msg = "";
  try { msg = /json/.test(req.headers.get("Content-Type") || "") ? String(JSON.parse(body).m || "") : String(new URLSearchParams(body).get("m") || ""); } catch (e) {}
  let m = null; try { m = JSON.parse(msg); } catch (e) {}
  if (!m || ![1, 2, 3].includes(m.v) || !/^[0-9a-f]{16}$/.test(String(m.id || "")) || typeof m.z !== "string") { await inboxReject(env, "bad post", { tool: TOOL(), id: m && /^[0-9a-f]{16}$/.test(String(m.id || "")) ? m.id : "", nm: m && (m.nm || m.ign) }); return json({ error: "bad post" }, 400); }
  const viaB = new URL(req.url).searchParams.get("via") === "browser";
  if (viaB) { m.via = "b"; msg = JSON.stringify(m); }   // the browser scanner: kept with the post for the admin feed (not signed, never trusted)
  await env.INBOX_DB.prepare("INSERT INTO posts (t, msg) VALUES (?, ?)").bind(Date.now(), msg).run();
  // new shop rows also go to the fast lane, so a deal reaches the board in seconds instead of at the next pump pass
  const blocked = await blockedIds(env);
  await fastPut(env, msg, blocked);
  await scannerSeen(env, m, blocked, new URL(req.url).searchParams.get("via") === "browser" ? "b" : "w");
  await hudSeen(env, m, viaB, LASTW, sha256hex).catch(() => {});
  return json({ ok: true });
}
// ---------------------------------------------------------------- the simple inbox (POST /inbox/simple)
// For a partner's own price tool: plain JSON, no compression or signing. The sender makes one random key once
// (64 hex) and sends it as X-Source-Key on every post. Its hash is the sender's id, so posts can be traced, blocked
// and kept off scanner pay (pay.json unpaid_tags) like a watcher's. Each post becomes the same signed, compressed
// inbox post a watcher sends, so tools/inbox.py checks and stores it exactly the same way.
// Names are kept exactly as sent. An item_id that names a different item than "name" holds that item back.
const SIMPLE_STATS = { watk: "ATT", att: "ATT", matk: "MATT", matt: "MATT", wdef: "WDEF", mdef: "MDEF", hp: "HP", mp: "MP",
  acc: "ACC", accuracy: "ACC", avoid: "AVOID", avoidability: "AVOID", speed: "SPEED", jump: "JUMP", str: "STR", dex: "DEX",
  int: "INT", luk: "LUK", upgrade_slots: "SLOTS", slots: "SLOTS", upgrade_count: "UP", up: "UP",
  crit_rate: "CRIT", crit: "CRIT", crit_damage: "CRITDMG", crit_dmg: "CRITDMG" };   // crit as the board reads it (itemdb critRate, critDamage)
let SIMPLE_IDS = null, simpleIdsAt = 0;
// the name a partner feed shows under on the site, whatever it sends as "source" (owner's call, Nov 28 2026), and nobody
// else under the partner's names: worker/src/names.js (Dec 20 2026, P8: no install tag in this public code)
// ---------------------------------------------------------------- typical price lookup (owner's request, Nov 28 2026)
// For a scanner deciding whether a listing is a mega deal: the board's typical price by item name or game id.
//   GET  /prices/typical?name=Work%20Gloves      or ?id=1082000        -> { world, name, typical, updated, basis, equip }
//   &world=Windia (default) or Zenith; each world's prices come from its own board (Zenith's from
//   summary-zenith-public.json, built by tools/snapshot.py on Zenith's scans alone), never the other's
//   GET  /prices/typical?name=A&name=B&id=1082000                     -> { updated, items: [ ... ] }
//   POST /prices/typical { "names": [...], "ids": [...] }  (up to 200)  -> { updated, items: [ ... ] }
// Unknown items come back with typical null. The board's prices are read once a minute per Worker copy and kept as a
// lookup table, so a call is a table read; answers are cached 60 seconds.
let TYPX = null, TYPX_AT = 0, TYPZ = null, TYPZ_AT = 0;
async function zenithRows() {
  const r = await fetch("https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/summary-zenith-public.json", { cf: { cacheTtl: 120, cacheEverything: true } }).catch(() => null);
  const sm = r && r.ok ? await r.json().catch(() => null) : null;
  if (!sm || sm.world !== "Zenith" || !Array.isArray(sm.rows)) return { rows: [], at: 0 };
  return { rows: sm.rows.filter((x) => x && x.item && !/\u2026$|^scroll: |\|/i.test(x.item)), at: sm.at || 0 };
}
async function typicalIndex(env, world) {
  if (world === "Zenith") {
    if (TYPZ && Date.now() - TYPZ_AT < 60e3) return TYPZ;
    const z = await zenithRows();
    if (!z.rows.length && TYPZ) return TYPZ;
    const bz = new Map();
    z.rows.forEach((r) => { if (!(r.typ > 0)) return; const o = { name: r.item, typical: Math.round(r.typ), basis: r.basis || null, equip: !!r.equip, sure: priceSure(r) }; bz.set(r.item.toLowerCase(), o); bz.set(shown(r.item).toLowerCase(), o); });
    TYPZ = { by: bz, updated: z.at ? new Date(z.at).toISOString() : null }; TYPZ_AT = Date.now();
    return TYPZ;
  }
  if (TYPX && Date.now() - TYPX_AT < 60e3) return TYPX;
  const rows = await summaryRows(env).catch(() => []);
  if (!rows.length && TYPX) return TYPX;
  const by = new Map();
  rows.forEach((r) => {
    if (!(r.typ > 0)) return;
    const o = { name: r.item, typical: Math.round(r.typ), basis: r.basis || null, equip: !!r.equip, sure: priceSure(r) };
    by.set(r.item.toLowerCase(), o); by.set(shown(r.item).toLowerCase(), o);
  });
  TYPX = { by, updated: SUMMARY_AT ? new Date(SUMMARY_AT).toISOString() : null }; TYPX_AT = Date.now();
  return TYPX;
}
async function typicalPrices(req, env, url) {
  const ip = req.headers.get("CF-Connecting-IP") || "";
  if (overLimit("tp:" + ip, 3000, 600)) return json({ error: "slow down" }, 429, { "Retry-After": "60" });
  let names = url.searchParams.getAll("name"), ids = url.searchParams.getAll("id"), bulk = names.length + ids.length > 1;
  if (req.method === "POST") {
    let b = null; try { b = JSON.parse(await req.text()); } catch (e) {}
    if (!b || typeof b !== "object") return json({ error: "body: { \"names\": [...], \"ids\": [...] }" }, 400);
    names = Array.isArray(b.names) ? b.names : []; ids = Array.isArray(b.ids) ? b.ids : []; bulk = true;
  }
  if (!names.length && !ids.length) return json({ error: "give name=<item name> or id=<game id>" }, 400);
  if (names.length + ids.length > 200) return json({ error: "at most 200 items in one call" }, 400);
  // prices are per world: a Zenith ask is answered from Zenith's board only, never with a Windia price
  const world = String(url.searchParams.get("world") || "Windia").trim().toLowerCase() === "zenith" ? "Zenith" : "Windia";
  const [ix, idmap, items] = await Promise.all([typicalIndex(env, world), simpleIds(), vendorRows()]);
  const V = vendorIndex(items);
  // Dec 1 2026 (owner): typical is a real sale price or null, never an asking price; vendor is the NPC sell price
  const one = (q, isId) => {
    const nm = isId ? (idmap && idmap.get(Number(q))) || (V.byId.get(Number(q)) || {}).name || "" : String(q || "").trim();
    const hit = nm ? ix.by.get(nm.toLowerCase()) : null;
    const v = isId ? V.byId.get(Number(q)) : V.byName.get(nm.toLowerCase());
    const base = isId ? { id: Number(q) || q, world } : Object.assign(v ? { id: v.id } : {}, { world });
    const vendor = v ? v.vendor : null;
    return hit ? Object.assign(base, { name: hit.name, typical: hit.sure ? hit.typical : null, vendor, updated: ix.updated, basis: hit.basis, equip: hit.equip })
               : Object.assign(base, { name: nm || null, typical: null, vendor });
  };
  const out = names.map((n) => one(n, false)).concat(ids.map((i) => one(i, true)));
  const H = { "Cache-Control": "public, max-age=60", "Access-Control-Allow-Origin": "*" };
  const note = world === "Zenith" && !ix.by.size ? { note: "no Zenith prices right now" } : {};
  return json(bulk ? Object.assign({ world, updated: ix.updated, items: out }, note) : Object.assign(out[0], note), 200, H);
}

// ---------------------------------------------------------------- price API for the owner's own tools (Dec 1 2026)
// GET /prices.json            every item: { updated, world, items: { "<game id>": { name, vendor, fm } } }
// GET /item/<game id>.json    one item: { id, name, vendor, fm, updated, world }
// vendor is the NPC sell price from the game files (null for Cash items), fm the board's typical price (null when
// the board has none). ?world=zenith for Zenith. Only for the owner's tools: every call sends X-API-Key, checked against
// the PRICE_API_KEY secret, which the owner sets himself in Cloudflare (Claude never sees it; several keys may be listed
// with commas, so one can be swapped without a gap). No secret set means the API is off. Answers are built once a
// minute per Worker copy and marked private, so no shared cache keeps a copy.
// the same test the item pages use (item/live.js): a clean copy's price, or one from 3+ real sales that isn't
// flagged, rough or a lead. Asks alone (a 9,999,999 Chaos scroll nobody bought) never count as an FM price.
function priceSure(r) {
  if (r.equip && r.basis === "clean" && r.typ > 0) return true;
  return r.kind === "sale" && !r.check && r.conf !== "lead" && (r.salesN || 0) >= 3 && !(r.flags || []).some((f) => /^Rough price/.test(f));
}
const PRICE_API = /^\/(prices\.json|item\/\d{1,9}\.json)$/;
const PRICE_CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,OPTIONS", "Access-Control-Allow-Headers": "X-API-Key", "Access-Control-Max-Age": "86400" };
let VENDOR = null, vendorAt = 0;
const PRICE_ALL = {};
async function vendorRows() {
  if (VENDOR && Date.now() - vendorAt < 3600e3) return VENDOR;
  const r = await fetch("https://maplefm.gg/data/itemdb.json", { cf: { cacheTtl: 3600, cacheEverything: true } }).catch(() => null);
  const d = r && r.ok ? await r.json().catch(() => null) : null;
  if (!d || !Array.isArray(d.items)) return VENDOR;
  // [name, id, level, jobs, cash, kind, NPC sell price, ...]; NPC price 0 means unknown, Cash items have none
  VENDOR = d.items.map((x) => ({ id: Number(x[1]), name: String(x[0]), vendor: x[4] ? null : (Number(x[6]) > 0 ? Number(x[6]) : null) }))
    .filter((x) => x.id > 0).sort((a, b) => a.id - b.id);
  vendorAt = Date.now();
  return VENDOR;
}
function vendorIndex(items) {
  if (VIDX && VIDX.src === items) return VIDX;
  const byId = new Map(), byName = new Map();
  (items || []).forEach((x) => { byId.set(x.id, x); const k = x.name.toLowerCase(); if (!byName.has(k)) byName.set(k, x); });
  VIDX = { src: items, byId, byName }; return VIDX;
}
let VIDX = null;
// GET /prices/bulk.json[?world=zenith] (owner, Dec 1 2026): public, no key. Every item the board has a price row for,
// keyed by game id: { name, typical, vendor }. typical is a real sale price (priceSure) or null; vendor is the NPC
// sell price or null. Rebuilt from the board's latest prices at most once a minute, so it follows every pump pass.
const BULK = {};
async function bulkPrices(req, env, url) {
  const ip = req.headers.get("CF-Connecting-IP") || "";
  if (overLimit("bk:" + ip, 120, 600)) return json({ error: "slow down" }, 429, { "Retry-After": "60" });
  const world = String(url.searchParams.get("world") || "Windia").trim().toLowerCase() === "zenith" ? "Zenith" : "Windia";
  const H = { "Content-Type": "application/json", "Cache-Control": "public, max-age=60", "Access-Control-Allow-Origin": "*" };
  const [ix, items] = await Promise.all([typicalIndex(env, world), vendorRows()]);
  if (!items) return json({ error: "item list unavailable, try again in a minute" }, 503, { "Retry-After": "60" });
  const c = BULK[world];
  if (c && c.updated === ix.updated && c.n === items.length && Date.now() - c.at < 60e3) return new Response(c.body, { headers: H });
  const out = {}; let priced = 0;
  for (const it of items) {
    const hit = ix.by.get(it.name.toLowerCase());
    if (!hit) continue;
    const typical = hit.sure ? hit.typical : null; if (typical != null) priced++;
    out[it.id] = { name: it.name, typical, vendor: it.vendor };
  }
  const body = JSON.stringify({ world, updated: ix.updated, count: Object.keys(out).length, with_typical: priced, items: out });
  BULK[world] = { body, updated: ix.updated, n: items.length, at: Date.now() };
  return new Response(body, { headers: H });
}
function keyOk(req, env) {
  const got = req.headers.get("X-API-Key") || "";
  const keys = String(env.PRICE_API_KEY || "").split(",").map((k) => k.trim()).filter((k) => k.length >= 24);
  if (!got || !keys.length) return false;
  const eq = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
  return keys.some((k) => eq(got, k));
}
async function priceApi(req, env, url, p) {
  const H = Object.assign({ "Cache-Control": "private, max-age=60", "Vary": "X-API-Key" }, PRICE_CORS);
  const ip = req.headers.get("CF-Connecting-IP") || "";
  if (overLimit("pa:" + ip, 600, 600)) return json({ error: "slow down" }, 429, Object.assign({ "Retry-After": "60" }, H));
  if (!String(env.PRICE_API_KEY || "").trim()) return json({ error: "price API is not set up yet" }, 503, H);
  if (!keyOk(req, env)) return json({ error: "send your key in the X-API-Key header" }, 401, H);
  const world = String(url.searchParams.get("world") || "Windia").trim().toLowerCase() === "zenith" ? "Zenith" : "Windia";
  const [ix, items] = await Promise.all([typicalIndex(env, world), vendorRows()]);
  if (!items) return json({ error: "item list unavailable, try again in a minute" }, 503, Object.assign({ "Retry-After": "60" }, H));
  const fm = (name) => { const h = ix.by.get(name.toLowerCase()); return h && h.sure ? h.typical : null; };
  const one = p.match(/^\/item\/(\d+)\.json$/);
  if (one) {
    const it = items.find((x) => x.id === Number(one[1]));
    if (!it) return json({ error: "no item with that id", id: Number(one[1]) }, 404, H);
    return json({ id: it.id, name: it.name, vendor: it.vendor, fm: fm(it.name), updated: ix.updated, world }, 200, H);
  }
  const c = PRICE_ALL[world];
  if (c && c.updated === ix.updated && c.n === items.length && Date.now() - c.at < 60e3) return new Response(c.body, { status: 200, headers: Object.assign({ "Content-Type": "application/json" }, H) });
  const out = {};
  for (const it of items) out[it.id] = { name: it.name, vendor: it.vendor, fm: fm(it.name) };
  const body = JSON.stringify({ updated: ix.updated, world, items: out });
  PRICE_ALL[world] = { body, updated: ix.updated, n: items.length, at: Date.now() };
  return new Response(body, { status: 200, headers: Object.assign({ "Content-Type": "application/json" }, H) });
}

// ---------------------------------------------------------------- scanner presence (owner's request, Nov 28 2026)
// Scanners tell each other where they are, so two don't scan the same room. POST { id, channel, room } stores or
// updates that scanner's spot; GET lists the spots heard from in the last 2 minutes. Open, rate limited per address.
// Nothing here touches listings or prices. Rows older than 10 minutes are deleted as new ones arrive.
let presenceMade = false;
async function presenceTable(env) {
  if (presenceMade) return;
  await env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS presence (id TEXT PRIMARY KEY, ch INTEGER NOT NULL, room INTEGER NOT NULL, t INTEGER NOT NULL)").run();
  presenceMade = true;
}
async function presencePost(req, env) {
  const ip = req.headers.get("CF-Connecting-IP") || "";
  if (overLimit("pr:" + ip, 300, 600) || await edgeOver(env, "pr:" + ip)) return json({ error: "slow down" }, 429, { "Retry-After": "60" });
  let b = null; try { b = JSON.parse(await req.text()); } catch (e) {}
  const bad = [];
  if (!b || typeof b !== "object") bad.push("body is not JSON");
  else {
    if (typeof b.id !== "string" || !/^[A-Za-z0-9 _.-]{1,40}$/.test(b.id)) bad.push("id: 1 to 40 letters, digits, spaces, _ . -");
    if (!Number.isInteger(b.channel) || b.channel < 1 || b.channel > 40) bad.push("channel: a whole number from 1 to 40");
    if (!Number.isInteger(b.room) || b.room < 1 || b.room > 99) bad.push("room: a whole number from 1 to 99");
  }
  if (bad.length) return json({ error: "bad presence", problems: bad }, 400);
  await presenceTable(env);
  const now = Date.now();
  await env.INBOX_DB.prepare("INSERT INTO presence (id, ch, room, t) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET ch = excluded.ch, room = excluded.room, t = excluded.t").bind(b.id, b.channel, b.room, now).run();
  if (Math.random() < 0.05) await env.INBOX_DB.prepare("DELETE FROM presence WHERE t < ?").bind(now - 600e3).run().catch(() => {});
  return json({ ok: true });
}
async function presenceGet(env) {
  await presenceTable(env);
  const r = await env.INBOX_DB.prepare("SELECT id, ch, room FROM presence WHERE t > ? ORDER BY ch, room, id LIMIT 500").bind(Date.now() - 120e3).all();
  return json((r.results || []).map((x) => ({ id: x.id, channel: x.ch, room: x.room })), 200, { "Cache-Control": "public, max-age=5", "Access-Control-Allow-Origin": "*" });
}

async function simpleIds() {
  if (SIMPLE_IDS && Date.now() - simpleIdsAt < 3600e3) return SIMPLE_IDS;
  const r = await fetch("https://maplefm.gg/data/itemdb.json", { cf: { cacheTtl: 3600, cacheEverything: true } }).catch(() => null);
  const d = r && r.ok ? await r.json().catch(() => null) : null;
  if (!d || !Array.isArray(d.items)) return SIMPLE_IDS;
  const m = new Map(), byName = new Map(); d.items.forEach((x) => { m.set(Number(x[1]), String(x[0])); byName.set(String(x[0]).toLowerCase(), Number(x[1])); });
  m.byName = byName; SIMPLE_IDS = m; simpleIdsAt = Date.now();
  return m;
}
const hexBytes = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
async function hmacHexKey(keyHex, msg) {
  const k = await crypto.subtle.importKey("raw", hexBytes(keyHex), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)))].map((x) => x.toString(16).padStart(2, "0")).join("");
}
// rooms the way the watcher writes them, so the board shows them: "Free Market Room 3" -> "FM3", "Free Market Entrance" -> "FM Entrance"
function simpleRoom(r) {
  const m = /^(?:free\s*market|fm)?\s*(?:room)?\s*(\d{1,2})$/i.exec(r.trim());
  if (m && +m[1] >= 1 && +m[1] <= 40) return "FM" + +m[1];
  if (/^(free\s*market|fm)\s*entrance$/i.test(r.trim())) return "FM Entrance";
  return r;
}
async function inboxSimple(req, env) {
  if (!env.INBOX_DB) return json({ error: "inbox offline" }, 503);
  const ip = req.headers.get("CF-Connecting-IP") || "";
  // the partner runs several scanners from one address: its own, much higher limit, apart from the watcher's (owner's
  // call, Dec 4 2026, after 433 of his uploads were turned away in a day at the shared 200 per 10 minutes)
  if (overLimit("ps:" + ip, 3000, 600)) { await inboxReject(env, "simple: slow down", { tool: "partner" }); return json({ error: "slow down" }, 429, { "Retry-After": "60" }); }
  const key = String(req.headers.get("X-Source-Key") || "").toLowerCase();
  const SID = /^[0-9a-f]{64}$/.test(key) ? (await sha256hex("fm-simple:" + key)).slice(0, 16) : "";
  if (!/^[0-9a-f]{64}$/.test(key)) { await inboxReject(env, "simple: no key", { tool: "partner" }); return json({ error: "X-Source-Key header must be 64 hex characters you made once and keep" }, 401); }
  const body = await req.text();
  if (body.length > 200000) { await inboxReject(env, "simple: too big", { tool: "partner", id: SID }); return json({ error: "too big: send at most 200,000 characters, split bigger batches" }, 413); }
  let b = null, perr = "", ctl = 0; try { b = JSON.parse(body); } catch (e) { perr = String(e && e.message || e).slice(0, 80); }
  // a raw control character inside a string (a tab or line break read off the screen, a stray NUL) breaks JSON.
  // Taken as it comes: on a failed parse, tabs and line breaks become spaces and other control characters go, then
  // the body is read again. Outside strings a space is plain JSON whitespace, so nothing else changes (Nov 28 2026).
  if (!b && /[\u0000-\u001f]/.test(body)) {
    const fixed = body.replace(/[\u0000-\u001f]/g, (c) => { ctl++; return /[\t\n\r]/.test(c) ? " " : ""; });
    try { b = JSON.parse(fixed); perr = ""; } catch (e) { ctl = 0; }
  }
  const str = (v, n) => typeof v === "string" && v.length > 0 && v.length <= n;
  const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  // a sender that URL-encodes its text ("Red%20Potion") gets it read as plain text: only %XX escapes are undone,
  // never "+", and a string that doesn't decode cleanly is kept as sent
  const unurl = (v) => { if (typeof v !== "string" || !/%[0-9A-Fa-f]{2}/.test(v)) return v; try { return decodeURIComponent(v); } catch (e) { return v; } };
  if (b && typeof b === "object") {
    for (const k of ["seller", "room", "store_name", "source"]) b[k] = unurl(b[k]);
    if (Array.isArray(b.items)) b.items.forEach((it) => { if (it && typeof it === "object") it.name = unurl(it.name); });
  }
  const bad = [];
  // what was wrong, so the sender can find it: the parser's message and the body's length and first characters
  // (shop data only: the key travels in a header)
  if (!b || typeof b !== "object") bad.push("body is not JSON (" + (perr || "not an object") + "; " + String(body || "").length + " characters, starts " + JSON.stringify(String(body || "").slice(0, 24)) + ")");
  else {
    if (!str(b.source, 16)) bad.push("source: 1 to 16 characters");
    // the world, any case and spacing ("zenith", " Zenith "): the site keeps Windia and Zenith apart
    if (b.world != null) { const wn = String(b.world).trim().toLowerCase(); if (wn === "windia" || wn === "zenith") b.world = wn === "zenith" ? "Zenith" : "Windia";
      // the sender's tool couldn't tell the world: the post is kept, out of every board and price (a Zenith shop must never
      // price Windia), so it can be placed later if the world turns up; the reply says so
      else if (wn === "unknown" || wn === "") b.world = "Unknown";
      else bad.push("world: Windia or Zenith (got " + JSON.stringify(String(b.world).slice(0, 24)) + ")"); }
    if (!str(b.seller, 24)) bad.push("seller: 1 to 24 characters");
    if (b.channel != null && !int(b.channel, 1, 40)) bad.push("channel: a whole number from 1 to 40");
    if (b.room != null && !str(b.room, 40)) bad.push("room: 1 to 40 characters");
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 1500) bad.push("items: a list of 1 to 1,500");
  }
  // optional shop fields: the shop's title and where it stands on the map. A bad value is left out and named in the
  // reply (shop_fields_ignored); it never turns the post away
  const shopIgn = [];
  let shopName = "", shopX = null, shopY = null;
  if (b && typeof b === "object") {
    if (b.store_name != null) { const v = typeof b.store_name === "string" ? b.store_name.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim() : ""; if (v && v.length <= 60) shopName = v; else if (v || b.store_name !== "") shopIgn.push("store_name: text up to 60 characters"); }
    const coord = (v, k) => { if (v == null) return null; if (typeof v === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) v = Number(v);   // "412" read as 412
      if (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 100000) return Math.round(v); shopIgn.push(k + ": a number"); return null; };
    shopX = coord(b.x, "x"); shopY = coord(b.y, "y");
    if ((shopX == null) !== (shopY == null)) { if (shopX != null || shopY != null) shopIgn.push("x and y: send both"); shopX = shopY = null; }
  }
  if (bad.length) { await inboxReject(env, "simple: bad post: " + bad.join("; "), { tool: "partner", id: SID, nm: b && b.source }); return json({ error: "bad post", problems: bad }, 400); }
  const ids = await simpleIds();
  const t = Math.floor(Date.now() / 1000), rows = [], held = [], occ = new Map();
  let blankStats = 0;
  const TOP = ["source", "world", "channel", "room", "seller", "items", "store_name", "x", "y"], ITEM = ["name", "price", "quantity", "item_id", "stats", "sold"];
  const unknown = { post: Object.keys(b).filter((k) => !TOP.includes(k)).slice(0, 20), items: {} };
  b.items.forEach((it) => { if (it && typeof it === "object") Object.keys(it).forEach((k) => { if (!ITEM.includes(k)) unknown.items[k] = (unknown.items[k] || 0) + 1; }); });
  b.items.forEach((it, n) => {
    const why = [];
    if (!it || typeof it !== "object") { held.push({ index: n, why: ["not an object"] }); return; }
    if (!str(it.name, 64)) why.push("name: 1 to 64 characters");
    // any whole price is kept as sent (owner's call, Nov 28 2026): a silly one, like a 111,111,111,111 spot holder, is
    // filtered on the site against the item's other listings (board.js, spot holders), never refused here
    if (!int(it.price, 1, Number.MAX_SAFE_INTEGER)) why.push("price: a whole number of mesos, 1 or more (got " + JSON.stringify(it.price === undefined ? null : it.price).slice(0, 20) + ")");
    if (it.quantity != null && !int(it.quantity, 1, 32767)) why.push("quantity: 1 to 32,767");
    if (it.sold != null && typeof it.sold !== "boolean") why.push("sold: true or false");
    if (it.item_id != null) {
      if (!int(it.item_id, 1, 99999999)) why.push("item_id: a game item id");
      else if (!ids) why.push("item_id can't be checked right now, try again");
      else if (!ids.has(it.item_id)) why.push("item_id " + it.item_id + " is not in the game's item list");
      else if (str(it.name, 64) && ids.get(it.item_id).toLowerCase() !== it.name.toLowerCase()) why.push("item_id " + it.item_id + " is " + ids.get(it.item_id) + ", not " + it.name);
    }
    const x = {}, ignored = [];
    if (it.stats != null) {
      if (typeof it.stats !== "object" || Array.isArray(it.stats)) why.push("stats: an object");
      else for (const [k, v] of Object.entries(it.stats)) {
        const kk = SIMPLE_STATS[String(k).toLowerCase()] || (Object.values(SIMPLE_STATS).includes(String(k).toUpperCase()) ? String(k).toUpperCase() : "");
        if (!kk || !int(v, -9999, 99999)) { ignored.push(k); continue; }
        if (v === 0 && kk !== "SLOTS" && kk !== "UP") continue;   // the game's popup never shows a stat at 0: kept as the watcher reads it
        x[kk] = v;
      }
    }
    if (why.length) { held.push({ index: n, name: typeof it.name === "string" ? it.name.slice(0, 64) : null, why }); return; }
    // "price" is mesos per item. A listing row holds the price of the whole stack (p for q items, as FM Watcher reads a
    // shop), so p = price x quantity. Throwing stars and bullets are priced per set on the board (p is the set's price,
    // q how many are in it), so for them price stays as sent.
    const q = it.quantity || 1, gid = it.item_id || (ids && ids.byName ? ids.byName.get(it.name.toLowerCase()) : 0) || 0;
    const set = [207, 233].includes(Math.floor(gid / 10000)) || /throwing stars?$|^wooden top$/i.test(it.name);
    const p = set ? it.price : it.price * q;
    if (!set && p > Number.MAX_SAFE_INTEGER) { held.push({ index: n, name: it.name, why: ["price x quantity is too large to store"] }); return; }
    const base = JSON.stringify([b.seller, it.name, p, q, it.sold === true]);
    const o = occ.get(base) || 0; occ.set(base, o + 1);
    const row = { s: b.seller, i: it.name, p, q, t, _o: o };
    if (it.sold === true) row.so = true;   // a sold slot still showing in the shop (greyed out): how sales are caught
    if (b.channel != null) row.c = b.channel;
    if (b.room != null) row.r = simpleRoom(b.room);
    if (shopName) row.sh = shopName;                       // the shop's title, as the sender read it
    if (shopX != null) { row.sx = shopX; row.sy = shopY; } // where the shop stands in the room (map x, y)
    if (b.world === "Zenith" || b.world === "Unknown") row.w = b.world;
    // only upgrade slots and upgrades, both 0, says the popup wasn't read: kept, it reads as "every slot used, every
    // scroll failed" and prices the copy as a ruined one (tools/inbox.py blank_slots drops the same from stored rows)
    const xk = Object.keys(x);
    if (xk.length && xk.every((k) => k === "SLOTS" || k === "UP") && xk.every((k) => x[k] === 0)) blankStats++;
    else if (xk.length) row.x = x;
    rows.push(ignored.length ? Object.assign(row, { _ign: ignored }) : row);
  });
  const notes = rows.filter((r) => r._ign).map((r) => ({ name: r.i, stats_ignored: r._ign }));
  rows.forEach((r) => delete r._ign);
  const heldInfo = { tool: "partner", id: SID, world: b.world, channel: b.channel, room: b.room, seller: b.seller };
  if (held.length) await keepHeld(env, heldInfo, b.items, held, t);
  if (!rows.length) { await inboxReject(env, "simple: nothing kept: " + held.slice(0, 3).map((h) => (h.name || "#" + h.index) + " (" + h.why.join(", ") + ")").join("; "), { tool: "partner", id: SID, nm: b.source, n: held.length }); return json({ error: "no item could be kept", held }, 400); }
  const batch = [{ at: new Date(t * 1000).toISOString().replace(".000Z", "+00:00"), src: "watcher-shop", rows }];
  const raw = new TextEncoder().encode(JSON.stringify(batch));
  const zb = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  let bin = ""; for (let i = 0; i < zb.length; i += 8192) bin += String.fromCharCode.apply(null, zb.subarray(i, i + 8192));
  const z = btoa(bin), parts = [];
  for (let i = 0; i < z.length; i += 24000) parts.push(z.slice(i, i + 24000));
  if (parts.length > 8) return json({ error: "too many items in one post, split it" }, 413);
  const sid = SID, seq = Date.now();
  const myHid = (await sha256hex("fm-inbox:" + sid)).slice(0, 16), shown = await shownName(b.source, myHid, sha256hex);
  const blocked = await blockedIds(env);
  for (let k = 0; k < parts.length; k++) {
    const m = { v: 3, id: sid, nm: shown, ign: "", ver: "simple.2", seq, k, n: parts.length, z: parts[k],
      sig: await hmacHexKey(key, [sid, seq, k, parts.length, parts[k]].join("|")), reg: key };
    // what the post said about stats, for the admin feed (unsigned): items sent with a stats object, stat names not read, popups dropped as blank
    const sd = ["stats_sent:" + b.items.filter((it) => it && it.stats != null).length, shopX != null ? "xy:" + shopX + "," + shopY : "xy:" + (b.x === undefined ? "none" : typeof b.x)].concat(shopIgn.slice(0, 2).map((x) => "shop?" + x.slice(0, 18))).concat(blankStats ? ["stats_blank:" + blankStats] : [], ctl ? ["ctl:" + ctl] : [], [...new Set(notes.flatMap((x) => x.stats_ignored))].slice(0, 6).map((x) => "stat?" + String(x).slice(0, 18)));
    if (k === 0 && (unknown.post.length || Object.keys(unknown.items).length)) m.unk = [...new Set(unknown.post.concat(Object.keys(unknown.items)))].slice(0, 20);   // for the admin feed, not signed
    if (k === 0) m.sd = sd;
    const msg = JSON.stringify(m);
    await env.INBOX_DB.prepare("INSERT INTO posts (t, msg) VALUES (?, ?)").bind(Date.now(), msg).run();
    await fastPut(env, msg, blocked);
    if (k === 0) await scannerSeen(env, m, blocked, "s");
  }
  const worldNote = b.world === "Unknown" ? { world_unknown: "kept aside, not on any board or price: send \"Windia\" or \"Zenith\"" } : {};
  const blank = blankStats ? { blank_stats: { items: blankStats, note: "upgrade_slots and upgrade_count both 0 with no other stats were dropped as not read: leave stats out when the popup wasn't read" } } : {};
  const unk = unknown.post.length || Object.keys(unknown.items).length
    ? { unknown_fields: { post: unknown.post, items: unknown.items, note: "these fields aren't read; a sold slot is \"sold\": true on the item" } } : {};
  return json(Object.assign({ ok: true, kept: rows.length, held, notes, tag: (await sha256hex("fm-inbox:" + sid)).slice(0, 4) }, worldNote, blank, shopIgn.length ? { shop_fields_ignored: shopIgn } : {}, unk));
}
// ---------------------------------------------------------------- the admin live feed (GET /admin/live-feed)
// Owner only. Every upload of the last 2 hours as it arrived, newest first, read straight from the inbox (D1 posts):
// who sent it (name and tag, never the raw id or key), with which tool, the world, channels, rooms and sellers, and each
// row with what the site does with it. Read only. ?post=<id> gives one upload's rows; ?after=<id> only newer uploads.
const LIVE_DEC = new Map();   // post id -> decoded summary and rows (a post never changes once stored)
async function liveDecode(rows) {
  // a big upload comes in parts (k of n): put the parts together, then unpack
  const groups = new Map();
  for (const x of rows) {
    let m; try { m = JSON.parse(x.msg); } catch (e) { continue; }
    if (!m || typeof m !== "object") continue;
    const g = groups.get(m.id + "|" + m.seq) || { ids: [], parts: {}, n: m.n || 1, m, t: x.t };
    g.ids.push(x.id); g.parts[m.k || 0] = m.z; g.t = Math.max(g.t, x.t); groups.set(m.id + "|" + m.seq, g);
  }
  const out = [];
  for (const g of groups.values()) {
    const id = Math.max(...g.ids), m = g.m;
    if (LIVE_DEC.has(id)) { out.push(LIVE_DEC.get(id)); continue; }
    const tag = /^[0-9a-f]{16}$/.test(String(m.id || "")) ? (await sha256hex("fm-inbox:" + m.id)).slice(0, 4) : "????";
    const ver = String(m.ver || ""), tool = /^simple/.test(ver) ? "partner" : m.via === "b" ? "browser" : "watcher";
    const o = { id, t: g.t, tag, name: String(m.nm || m.ign || "").slice(0, 16) || "Guest-" + tag, tool, ver: ver.slice(0, 16), parts: g.n, docs: null, error: "",
      unk: Array.isArray(m.unk) ? m.unk.map((x) => String(x).slice(0, 24)).slice(0, 20) : [],
      sd: Array.isArray(m.sd) ? m.sd.map((x) => String(x).slice(0, 24)).slice(0, 8) : [] };
    if (Object.keys(g.parts).length < g.n) o.error = "waiting for " + (g.n - Object.keys(g.parts).length) + " more part(s)";
    else {
      try {
        const z = Array.from({ length: g.n }, (_, k) => g.parts[k]).join("");
        const bin = Uint8Array.from(atob(z), (c) => c.charCodeAt(0));
        const txt = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream("deflate"))).text();
        const docs = JSON.parse(txt);
        o.docs = (Array.isArray(docs) ? docs : []).filter((d) => d && Array.isArray(d.rows)).map((d) => ({ src: String(d.src || ""), at: d.at, rows: d.rows.slice(0, 3000) }));
      } catch (e) { o.error = "couldn't unpack: " + String(e).slice(0, 60); }
    }
    if (LIVE_DEC.size > 3000) LIVE_DEC.delete(LIVE_DEC.keys().next().value);
    if (!o.error) LIVE_DEC.set(id, o);
    out.push(o);
  }
  return out;
}
const LIVE_SETS = /throwing stars?$|^wooden top$|^icicle$|^snowball$|^steely throwing knives$/i;
function liveRow(r, d, hold, names, nowS) {
  const chat = /chat/.test(d.src), q = Math.max(1, r.q || 1), set = LIVE_SETS.test(String(r.i || ""));
  const each = set ? r.p : Math.round((r.p || 0) / q), ty = ((hold.table && itemOf(r.i, hold.table)) || {}).typ || 0;
  // equipment is never priced against typical alone: one copy's rolls move its price 10 times or more
  const gid = names ? names.get(String(r.i || "").toLowerCase()) : 0, equip = gid > 0 && gid < 2000000;
  let flag = "live", why = "";
  if (r.k === "b") { flag = "info"; why = "buy post, not a listing"; }
  else if (r.w && r.w !== "Windia") { flag = "info"; why = r.w + " board"; }
  else if (names && !names.has(String(r.i || "").toLowerCase())) { flag = "away"; why = "name isn't in the game's item list"; }
  else if (!(r.p > 0) || !r.s) { flag = "away"; why = "no price or seller"; }
  else if (chat) { flag = "info"; why = "trade chat post"; }
  else if (r.so && ty && !equip && each > ty * 30) { flag = "check"; why = "sold at over 30x typical: likely a spot swapped out, not counted as a sale"; }
  else if (r.so) { flag = "sold"; why = "sold slot: counts as a sale"; }
  else if (ty >= 2000 && each < ty * 0.03) { flag = "away"; why = "under 3% of typical: read as a misread"; }
  else if (ty && !equip && each < ty * 0.15) { flag = "check"; why = "under 15% of typical, likely a misread: listed, never cheapest or a deal"; }
  else if (ty && !equip && each > ty * 10) { flag = "check"; why = "over 10x typical: likely a spot holder, hidden on the board unless spot holders are shown"; }
  else if (isHeld(r, hold.table, hold.posts, nowS)) { flag = "held"; why = "deal, public at " + new Date(heldUntil(r, hold.table, hold.posts, nowS) * 1000).toISOString().slice(11, 16) + " UTC"; }
  return { item: r.i, each, stack: q, set, sold: !!r.so, seller: r.s, ch: r.c || 0, room: r.r || "", store: r.sh || "", xy: r.sx != null ? [r.sx, r.sy] : null, world: r.w || "Windia", stats: r.x || null, t: r.t || 0, typ: ty || 0, flag, why };
}
// the pump's hourly accuracy report (tools/accuracy.py, private archive): per source, the share of the last 24 hours'
// rows the board holds back as likely wrong, and the cross-check between scanners
async function accuracyReport(env) {
  const r = await archFetch(env, "data/accuracy.json", 300).catch(() => null);
  return r ? await r.clone().json().catch(() => null) : null;
}
async function adminLiveFeed(env, url) {
  const now = Date.now(), from = now - 2 * 3600e3, nowS = Math.floor(now / 1000);
  const r = await env.INBOX_DB.prepare("SELECT id, t, msg FROM posts WHERE t > ? ORDER BY id DESC LIMIT 1500").bind(from).all();
  const posts = (await liveDecode(r.results || [])).sort((a, b) => b.id - a.id);
  const hold = await holdRule(env, "Windia");
  const ids = await simpleIds(); const names = ids && ids.byName ? ids.byName : null;
  const want = Number(url.searchParams.get("post") || 0);
  if (want) {
    const p = posts.find((x) => x.id === want);
    if (!p) return json({ error: "not in the last 2 hours" }, 404, { "Cache-Control": "no-store" });
    const rows = []; (p.docs || []).forEach((d) => d.rows.forEach((x) => rows.push(Object.assign(liveRow(x, d, hold, names, nowS), { src: d.src }))));
    return json({ id: p.id, name: p.name, tag: p.tag, tool: p.tool, rows }, 200, { "Cache-Control": "no-store" });
  }
  const after = Number(url.searchParams.get("after") || 0);
  const list = posts.filter((p) => p.id > after).slice(0, 300).map((p) => {
    const worlds = {}, chs = {}, rooms = {}, sellers = {}, stores = {}, flags = { live: 0, held: 0, away: 0, sold: 0, info: 0, check: 0 };
    let n = 0;
    (p.docs || []).forEach((d) => d.rows.forEach((x) => {
      n++; const lr = liveRow(x, d, hold, names, nowS); flags[lr.flag]++;
      worlds[lr.world] = 1; if (lr.ch) chs[lr.ch] = 1; if (lr.room) rooms[lr.room] = 1; if (lr.seller) sellers[lr.seller] = (sellers[lr.seller] || 0) + 1; if (lr.store) stores[lr.store] = 1;
    }));
    const kinds = [...new Set((p.docs || []).map((d) => /chat/.test(d.src) ? "chat" : "shops"))];
    return { id: p.id, t: p.t, name: p.name, tag: p.tag, tool: p.tool, ver: p.ver, error: p.error, unk: p.unk || [], sd: p.sd || [], rows: n, kinds, worlds: Object.keys(worlds), chs: Object.keys(chs).map(Number).sort((a, b) => a - b).slice(0, 12),
      rooms: Object.keys(rooms).slice(0, 8), sellers: Object.keys(sellers).length, sellerTop: Object.keys(sellers).slice(0, 4), stores: Object.keys(stores).slice(0, 4), flags };
  });
  // scanning now: every sender in the last hour, active when heard from in the last 15 minutes
  const who = {};
  posts.filter((p) => p.t > now - 3600e3).forEach((p) => {
    const k = p.tag + "|" + p.tool, w = who[k] || (who[k] = { name: p.name, tag: p.tag, tool: p.tool, uploads: 0, rows: 0, last: 0 });
    w.uploads++; w.rows += (p.docs || []).reduce((a, d) => a + d.rows.length, 0); w.last = Math.max(w.last, p.t); if (p.name && !/^Guest-/.test(p.name)) w.name = p.name;
  });
  const scanners = Object.values(who).map((w) => Object.assign(w, { active: now - w.last <= 15 * 6e4 })).sort((a, b) => b.last - a.last);
  let rejects = [];
  try { rejects = ((await env.INBOX_DB.prepare("SELECT t, why, tool, tag, nm, n FROM rejlog WHERE t > ? ORDER BY t DESC LIMIT 100").bind(from).all()).results) || []; } catch (e) {}
  const accuracy = await accuracyReport(env).catch(() => null);   // cached 5 minutes
  return json({ at: now, window: "2h", posts: list, scanners, rejects, accuracy }, 200, { "Cache-Control": "no-store" });
}
// Scanners active right now, FM Watcher and the browser scanner alike: one row per scanner with its last upload
// time. A named scanner counts once even when it runs both; guests count by their hashed id. Blocked ids never count.
let seenMade = false;
async function sha256hex(x) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(x)))].map((b) => b.toString(16).padStart(2, "0")).join(""); }
async function scannerSeen(env, m, blocked, via) {
  try {
    const h = (await sha256hex("fm-inbox:" + m.id)).slice(0, 16);
    if (blocked && (blocked.has(h) || blocked.has(m.id))) return;
    const nm = String(m.nm || m.ign || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 16);
    const k = nm && nm !== "guest" ? "n:" + nm : "h:" + h;
    if (!seenMade) {
      await env.INBOX_DB.batch([
        env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS seen (k TEXT PRIMARY KEY, t INTEGER NOT NULL)"),
        // one row per scanner, tool (w FM Watcher, b browser) and hour, for the traffic report's scanner counts
        env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS scanhr (k TEXT NOT NULL, via TEXT NOT NULL, hr INTEGER NOT NULL, PRIMARY KEY (k, via, hr))"),
      ]);
      seenMade = true;
    }
    await env.INBOX_DB.batch([
      env.INBOX_DB.prepare("INSERT OR REPLACE INTO seen (k, t) VALUES (?, ?)").bind(k, Date.now()),
      env.INBOX_DB.prepare("INSERT OR IGNORE INTO scanhr (k, via, hr) VALUES (?, ?, ?)").bind(k, via || "w", Math.floor(Date.now() / 3600e3)),
    ]);
  } catch (e) {}
}
// Board health from real visitors, for the watchdog: how many visits started, crashed (a phone browser closing the
// page) and hit a script error in the last few minutes, by phone and desktop. Counts and short error texts only.
async function publicBeacons(env, url) {
  const mins = Math.max(5, Math.min(180, Number(url.searchParams.get("m")) || 15)), since = Date.now() - mins * 6e4, out = { m: mins, boot: {}, crash: {}, jserr: {}, errs: [] };
  try {
    await hitsTable(env);
    const r = await env.INBOX_DB.prepare("SELECT p, COUNT(*) AS n, COUNT(DISTINCT v) AS u FROM hits WHERE t > ? AND (p LIKE '#boot:%' OR p LIKE '#crash:%' OR p LIKE '#jserr:%') GROUP BY p").bind(since).all();
    for (const x of r.results || []) {
      const [k, dev, ...rest] = String(x.p).slice(1).split(":");
      if (k === "jserr") { out.jserr[dev] = (out.jserr[dev] || 0) + x.u; out.errs.push({ dev, msg: rest.join(":").slice(0, 70), n: x.n, u: x.u }); }
      else if (out[k]) out[k][dev] = (out[k][dev] || 0) + x.u;
    }
  } catch (e) { out.error = String(e).slice(0, 80); }
  out.errs.sort((a, b) => b.u - a.u); out.errs = out.errs.slice(0, 10);
  return json(out, 200, { "Cache-Control": "no-store" });
}
let liveCache = null;
async function publicScanners(env) {
  if (!liveCache || Date.now() - liveCache.at > 30e3) {
    let live = 0;
    try { const r = await env.INBOX_DB.prepare("SELECT COUNT(*) AS n FROM seen WHERE t > ?").bind(Date.now() - 15 * 60e3).first(); live = r ? r.n : 0; } catch (e) {}
    liveCache = { at: Date.now(), live };
  }
  return json({ live: liveCache.live, window: 15 }, 200, { "Cache-Control": "public, max-age=30" });
}
// Watchers the owner blocked (the archive's data/inbox_block.json, hashed ids), checked again every 10 minutes
async function blockedIds(env) {
  try {
    const r = await archFetch(env, "data/inbox_block.json", 600);
    const a = r ? await r.json() : [];
    return new Set(Array.isArray(a) ? a.map(String) : []);
  } catch (e) { return new Set(); }
}
// Rejected uploads, counted per UTC day and reason (KV inbox:rej:<day>, kept 15 days) for the daily scanner check.
let rejMade = false;
// Rows a sender's post had that the inbox turned away (a wrong item id, a name not in the game's list, a bad price),
// kept privately with why and when they arrived (Dec 21 2026, owner's Cycle 8 item 3). Before, they went back only in
// the reply to the sender, so a row turned away for an item missing from our list was lost for good. Kept as sent, never
// on a board or price, read only by the pump's key (/inbox/held).
// Duplicates: a row's key k is its sender's hashed id, tool, world, shop (seller, room, channel), item, item id, price,
// quantity, sold flag and stats, on its arrival day (UTC). A retried post or the same listing sent again that day is
// folded into the row already kept (n counts the sightings, last is the latest), never kept twice.
// Retention: nothing here deletes a row. At HELD_CAP rows in all, or HELD_DAY new rows in a day, further new rows are
// counted (heldstat.over) and not kept, and the morning summary says so; making room is the owner's decision.
// Replay (not built; needs the owner's yes): each row once by k, marked in rp when replayed, and skipped when the
// archive already has the same listing (world, seller, item, price, quantity) that day, so nothing counts twice.
export const HELD_CAP = 200000, HELD_DAY = 20000;
let heldMade = false;
export function heldReason(why) { return String((why || [])[0] || "unknown").replace(/\(got [^)]*\)/g, "").replace(/\d+/g, "#").replace(/, not .*$/, "").trim().slice(0, 80); }
async function heldTables(db) {
  if (heldMade) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS heldrows (t INTEGER NOT NULL, hid TEXT, tool TEXT, world TEXT, ch INTEGER, room TEXT, seller TEXT, item TEXT, item_id INTEGER, price TEXT, qty TEXT, sold INTEGER, stats TEXT, reason TEXT, why TEXT, k TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1, last INTEGER, rp INTEGER)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS heldrows_t ON heldrows (t)").run();
  await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS heldrows_k ON heldrows (k)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS heldstat (day TEXT PRIMARY KEY, stored INTEGER NOT NULL DEFAULT 0, dup INTEGER NOT NULL DEFAULT 0, over INTEGER NOT NULL DEFAULT 0)").run();
  heldMade = true;
}
export async function keepHeld(env, info, items, held, t) {
  if (!env.INBOX_DB || !Array.isArray(held) || !held.length) return null;
  try {
    const db = env.INBOX_DB; await heldTables(db);
    const i = info || {}, hid = i.id ? (await sha256hex("fm-inbox:" + i.id)).slice(0, 16) : "";
    const cut = (v, n) => v == null ? null : String(typeof v === "object" ? JSON.stringify(v) : v).slice(0, n);
    const day = new Date(t * 1000).toISOString().slice(0, 10);
    const seen = new Map();
    for (const h of held.slice(0, 500)) {
      const it = items && items[h.index] && typeof items[h.index] === "object" ? items[h.index] : {};
      const v = [t, hid, i.tool || "", cut(i.world, 12), Number.isInteger(i.channel) ? i.channel : null, cut(i.room, 16), cut(i.seller, 32), cut(it.name, 64),
        Number.isInteger(it.item_id) ? it.item_id : null, cut(it.price, 24), cut(it.quantity, 12), it.sold === true ? 1 : 0, cut(it.stats, 400), heldReason(h.why), cut((h.why || []).join("; "), 240)];
      const k = (await sha256hex(JSON.stringify([day].concat(v.slice(1, 13))))).slice(0, 32);
      if (seen.has(k)) seen.get(k).n++; else seen.set(k, { v, k, n: 1 });
    }
    const all = [...seen.values()], have = new Set();
    for (let a = 0; a < all.length; a += 90) {
      const part = all.slice(a, a + 90);
      const r = await db.prepare("SELECT k FROM heldrows WHERE k IN (" + part.map(() => "?").join(",") + ")").bind(...part.map((x) => x.k)).all();
      for (const x of (r.results || [])) have.add(x.k);
    }
    const st = (await db.prepare("SELECT day, stored FROM heldstat WHERE day IN ('all', ?)").bind(day).all()).results || [];
    const total = (st.find((x) => x.day === "all") || {}).stored || 0, today = (st.find((x) => x.day === day) || {}).stored || 0;
    const fresh = all.filter((x) => !have.has(x.k)), room = Math.max(0, Math.min(HELD_CAP - total, HELD_DAY - today));
    const take = fresh.slice(0, room);
    const dup = all.reduce((a, x) => a + (have.has(x.k) ? x.n : x.n - 1), 0);
    const over = fresh.length - take.length + Math.max(0, held.length - 500);
    const q = take.map((x) => db.prepare("INSERT OR IGNORE INTO heldrows (t, hid, tool, world, ch, room, seller, item, item_id, price, qty, sold, stats, reason, why, k, n, last) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(...x.v, x.k, x.n, t));
    all.filter((x) => have.has(x.k)).forEach((x) => q.push(db.prepare("UPDATE heldrows SET n = n + ?, last = ? WHERE k = ?").bind(x.n, t, x.k)));
    for (const d of ["all", day]) q.push(db.prepare("INSERT INTO heldstat (day, stored, dup, over) VALUES (?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET stored = stored + excluded.stored, dup = dup + excluded.dup, over = over + excluded.over").bind(d, take.length, dup, over));
    await db.batch(q);
    return { stored: take.length, dup, over };
  } catch (e) { return null; }
}
// counts only, for the morning summary and the pump's key: rows kept in all against the cap, and per day
export async function heldCounts(env) {
  try {
    await heldTables(env.INBOX_DB);
    const r = (await env.INBOX_DB.prepare("SELECT day, stored, dup, over FROM heldstat ORDER BY day DESC LIMIT 15").all()).results || [];
    const all = r.find((x) => x.day === "all") || { stored: 0, dup: 0, over: 0 };
    return { total: all.stored, dup: all.dup, over: all.over, cap: HELD_CAP, day_cap: HELD_DAY, days: r.filter((x) => x.day !== "all") };
  } catch (e) { return null; }
}
export function heldLine(c, day) {
  if (!c || (!c.total && !c.over)) return null;
  const d = (c.days || []).find((x) => x.day === day) || { stored: 0, dup: 0, over: 0 }, pct = Math.round(c.total / c.cap * 100);
  const n = (x) => Number(x || 0).toLocaleString("en-US");
  const text = n(c.total) + " kept in all (" + pct + "% of the " + n(c.cap) + " limit). " + day + ": " + n(d.stored) + " new, " + n(d.dup) + " repeats folded in" +
    (d.over ? ", **" + n(d.over) + " not kept: limit reached**" : "") + ". Private, never on a price; nothing is deleted.";
  return { text, loud: pct >= 80 || d.over > 0 };
}
async function heldList(req, env, url) {
  const want = env.INBOX_PULL_KEY || "", got = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  if (!want || got.length !== want.length || !(await same(got, want))) return json({ error: "no" }, 403);
  if (!env.INBOX_DB) return json({ error: "inbox offline" }, 503);
  if (url.searchParams.get("count") === "1") return json({ counts: await heldCounts(env) }, 200, { "Cache-Control": "no-store" });
  const after = Number(url.searchParams.get("after")) || 0;
  try {
    await heldTables(env.INBOX_DB);
    const r = await env.INBOX_DB.prepare("SELECT * FROM heldrows WHERE t > ? ORDER BY t LIMIT 5000").bind(after).all();
    const c = await env.INBOX_DB.prepare("SELECT substr(datetime(t, 'unixepoch'), 1, 10) AS day, reason, COUNT(*) AS n, SUM(n) AS seen FROM heldrows WHERE t > ? GROUP BY day, reason ORDER BY day").bind(after).all();
    return json({ rows: r.results || [], counts: c.results || [], totals: await heldCounts(env) }, 200, { "Cache-Control": "no-store" });
  } catch (e) { return json({ rows: [], counts: [] }, 200, { "Cache-Control": "no-store" }); }
}
async function inboxReject(env, why, info) {
  // the admin live feed's detail: when, why, which tool and which scanner when the post says (kept 2 hours)
  try {
    if (env.INBOX_DB) {
      if (!rejMade) { await env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS rejlog (t INTEGER NOT NULL, why TEXT, tool TEXT, tag TEXT, nm TEXT, n INTEGER)").run(); rejMade = true; }
      const i = info || {};
      const tag = i.id ? (await sha256hex("fm-inbox:" + i.id)).slice(0, 4) : "";
      await env.INBOX_DB.batch([
        env.INBOX_DB.prepare("INSERT INTO rejlog (t, why, tool, tag, nm, n) VALUES (?, ?, ?, ?, ?, ?)").bind(Date.now(), String(why).slice(0, 120), i.tool || "", tag, String(i.nm || "").slice(0, 16), i.n || 0),
        env.INBOX_DB.prepare("DELETE FROM rejlog WHERE t < ?").bind(Date.now() - 3 * 3600e3),
      ]);
    }
  } catch (e) {}
  try {
    const k = "inbox:rej:" + new Date().toISOString().slice(0, 10), o = (await env.ACCOUNTS.get(k, "json")) || {};
    o[why] = (o[why] || 0) + 1;
    await env.ACCOUNTS.put(k, JSON.stringify(o), { expirationTtl: 15 * 86400 });
  } catch (e) {}
}
// In-game popups for expensive equips: FM Watcher uploads a small picture of the item's popup the moment it reads it
// (items listed at 500K and up), keyed by the picture's own hash, and puts that hash in the listing's stats. The site
// shows the real popup on hover. Only PNGs the size of a popup are taken; they expire after 30 days.
async function tipImgPut(req, env) {
  const ip = req.headers.get("CF-Connecting-IP") || "";
  if (overLimit("ti:" + ip, 120, 600) || await edgeOver(env, "ti:" + ip)) return json({ error: "slow down" }, 429);
  if (!/^[0-9a-f]{16}$/.test(req.headers.get("X-Watcher") || "")) return json({ error: "no" }, 403);
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.length < 200 || buf.length > 160000) return json({ error: "size" }, 413);
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => buf[i] === v);
  const dv = new DataView(buf.buffer), w = png ? dv.getUint32(16) : 0, h = png ? dv.getUint32(20) : 0;
  if (!png || w < 120 || w > 420 || h < 80 || h > 800) return json({ error: "not a popup" }, 400);
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
  await env.ACCOUNTS.put("tipimg:" + hash, buf, { expirationTtl: 30 * 86400, metadata: { w, h, t: Date.now() } });
  return json({ ok: true, h: hash });
}
// Readings the watcher couldn't make (an item popup it couldn't read, a room title it couldn't place), sent as small
// pictures so the readers can be fixed without asking scanners for their review folders. Never public: only the
// pump (INBOX_PULL_KEY) lists and fetches them, into the private archive. 140 a day per watcher (most are chat name
// samples, letters only, for learning the chat font), kept 14 days.
async function missPut(req, env) {
  const ip = req.headers.get("CF-Connecting-IP") || "", hid = req.headers.get("X-Watcher") || "", kind = req.headers.get("X-Kind") || "";
  if (overLimit("mi:" + ip, 60, 600) || await edgeOver(env, "mi:" + ip)) return json({ error: "slow down" }, 429);
  if (!/^[0-9a-f]{16}$/.test(hid) || !/^(tip|room|bar|row|name)$/.test(kind)) return json({ error: "no" }, 403);
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.length < 200 || buf.length > 300000) return json({ error: "size" }, 413);
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => buf[i] === v);
  const dv = new DataView(buf.buffer), w = png ? dv.getUint32(16) : 0, h = png ? dv.getUint32(20) : 0;
  if (!png || w < 20 || w > 1000 || h < 8 || h > 1000) return json({ error: "not a picture" }, 400);
  const day = new Date().toISOString().slice(0, 10), ck = "misscnt:" + day + ":" + hid, n = Number(await env.ACCOUNTS.get(ck) || 0);
  if (n >= 140) return json({ ok: true, full: true });
  await env.ACCOUNTS.put(ck, String(n + 1), { expirationTtl: 2 * DAY });
  const info = String(req.headers.get("X-Info") || "").replace(/[^\x20-\x7e]/g, "").slice(0, 300), t = Date.now();
  await env.ACCOUNTS.put("miss:" + t + ":" + hid + ":" + kind, buf, { expirationTtl: 14 * DAY, metadata: { w, h, t, hid, kind, info, ver: String(req.headers.get("User-Agent") || "").slice(0, 40) } });
  return json({ ok: true });
}
// Report a wrong price, from the item card: the item, what the card showed and an optional note. No sign-in. 10 a day
// per visitor (a daily hash of the address, never the address itself), kept 30 days, pulled into the private archive
// by the pump. Admins get a DM for the first 30 reports a day so a broken price is seen the same day.
async function wrongPut(req, env) {
  const ip = req.headers.get("CF-Connecting-IP") || "", day = new Date().toISOString().slice(0, 10);
  if (overLimit("wp:" + ip, 10, 600) || await edgeOver(env, "wp:" + ip)) return json({ error: "slow down" }, 429);
  let b; try { b = JSON.parse(await req.text()); } catch (e) { return json({ error: "bad" }, 400); }
  const item = String(b && b.i || "").replace(/[^\x20-\x7e]/g, "").slice(0, 80).trim();
  if (item.length < 2) return json({ error: "bad" }, 400);
  const vh = (await hmac(env.SESSION_SECRET || "x", "wrong|" + day + "|" + ip)).slice(0, 12), ck = "wrongcnt:" + day + ":" + vh;
  const n = Number(await env.ACCOUNTS.get(ck) || 0);
  if (n >= 10) return json({ error: "limit" }, 429);
  await env.ACCOUNTS.put(ck, String(n + 1), { expirationTtl: 2 * DAY });
  const num = (v) => Math.max(0, Math.min(1e11, Math.round(Number(v) || 0)));
  const rec = { t: Date.now(), v: vh, i: item, typ: num(b.typ), best: num(b.best), last3: num(b.last3), ls: num(b.ls), note: String(b.note || "").replace(/[\u0000-\u001f]/g, " ").slice(0, 300) };
  while (new TextEncoder().encode(JSON.stringify(rec)).length > 1000 && rec.note) rec.note = rec.note.slice(0, -20);   // KV metadata holds 1 KB
  await env.ACCOUNTS.put("wrong:" + rec.t + ":" + vh, "1", { expirationTtl: 30 * DAY, metadata: rec });
  const dk = "wrongdm:" + day, dn = Number(await env.ACCOUNTS.get(dk) || 0);
  if (dn < 30) {
    await env.ACCOUNTS.put(dk, String(dn + 1), { expirationTtl: 2 * DAY });
    try { await mkCtx(env).dmAdmins("**" + item + "**\nCard showed: typical " + meso(rec.typ) + (rec.best ? " · cheapest " + meso(rec.best) : "") + (rec.last3 ? " · last 3 avg " + meso(rec.last3) : "") + (rec.note ? "\nNote: " + rec.note.replace(/[*_`~|<>@]/g, "") : "\nNo note"), "Wrong price report"); } catch (e) {}
  }
  return json({ ok: true });
}
async function wrongList(req, env, url) {
  if (!(await pullOK(req, env))) return json({ error: "no" }, 403);
  const after = Math.max(0, parseInt(url.searchParams.get("after") || "0", 10) || 0), out = [];
  let cursor;
  do {
    const l = await env.ACCOUNTS.list({ prefix: "wrong:", cursor, limit: 1000 });
    for (const k of l.keys) if (k.metadata && k.metadata.t > after) out.push(k.metadata);
    cursor = l.list_complete ? null : l.cursor;
  } while (cursor);
  out.sort((a, b) => a.t - b.t);
  return json({ items: out.slice(0, 1000) }, 200, { "Cache-Control": "no-store" });
}
async function pullOK(req, env) {
  const want = env.INBOX_PULL_KEY || "", got = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  return !!want && got.length === want.length && (await same(got, want));
}
// ---------------------------------------------------------------- Cloudflare R2 copy of the pump's data (Dec 1 2026)
// Week 1 of the move (project doc claude/cloudflare-move-plan-2026-12-01.md): the pump writes every archive data file
// here as well as to GitHub, and nothing reads it yet. Only the pump's key (INBOX_PULL_KEY) can write, list or read.
// Keys are archive paths ("archive/data/inbox.json"); each object carries the file's sha1 so the pump uploads only
// what changed and the nightly check can compare both copies file by file.
const STORE_KEY = /^(archive|public)\/[A-Za-z0-9_\-][A-Za-z0-9_.\-\/]{0,300}$/;
async function storeList(req, env, url) {
  if (!(await pullOK(req, env))) return json({ error: "no" }, 403);
  if (!env.DATA) return json({ error: "no bucket bound" }, 503);
  const prefix = String(url.searchParams.get("prefix") || "archive/"), out = {};
  let cursor;
  do {
    const l = await env.DATA.list({ prefix, cursor, limit: 1000, include: ["customMetadata"] });
    for (const o of l.objects) out[o.key] = { sha1: (o.customMetadata || {}).sha1 || "", size: o.size, at: o.uploaded };
    cursor = l.truncated ? l.cursor : null;
  } while (cursor);
  return json({ n: Object.keys(out).length, files: out }, 200, { "Cache-Control": "no-store" });
}
async function storeOne(req, env, key) {
  if (!(await pullOK(req, env))) return json({ error: "no" }, 403);
  if (!env.DATA) return json({ error: "no bucket bound" }, 503);
  key = decodeURIComponent(key);
  if (!STORE_KEY.test(key) || key.includes("..") || key.includes("//")) return json({ error: "bad key" }, 400);
  if (req.method === "GET") {
    const o = await env.DATA.get(key);
    if (!o) return json({ error: "not found" }, 404);
    return new Response(o.body, { headers: { "Content-Type": "application/octet-stream", "X-Sha1": (o.customMetadata || {}).sha1 || "", "Cache-Control": "no-store" } });
  }
  const sha1 = String(req.headers.get("X-Sha1") || "").toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(sha1)) return json({ error: "send X-Sha1" }, 400);
  const len = Number(req.headers.get("Content-Length") || -1);
  if (!(len >= 0)) return json({ error: "send Content-Length" }, 411);
  // the bytes are hashed as they stream in; a copy whose sha1 doesn't match what the pump sent is removed again
  const [toStore, toHash] = (req.body || new Response(new Uint8Array(0)).body).tee();
  const ds = new crypto.DigestStream("SHA-1");
  const hashed = toHash.pipeTo(ds);
  const o = await env.DATA.put(key, toStore.pipeThrough(new FixedLengthStream(len)), { customMetadata: { sha1 } });
  await hashed;
  const got = [...new Uint8Array(await ds.digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (got !== sha1) { await env.DATA.delete(key); return json({ error: "sha1 mismatch", got }, 422); }
  return json({ ok: true, key, size: o ? o.size : len }, 200, { "Cache-Control": "no-store" });
}
async function missList(req, env, url) {
  if (!(await pullOK(req, env))) return json({ error: "no" }, 403);
  const after = Math.max(0, parseInt(url.searchParams.get("after") || "0", 10) || 0), out = [];
  let cursor;
  do {
    const l = await env.ACCOUNTS.list({ prefix: "miss:", cursor, limit: 1000 });
    for (const k of l.keys) if (k.metadata && k.metadata.t > after) out.push({ key: k.name, ...k.metadata });
    cursor = l.list_complete ? null : l.cursor;
  } while (cursor && out.length < 400);
  out.sort((a, b) => a.t - b.t);
  return json({ items: out.slice(0, 400) }, 200, { "Cache-Control": "no-store" });
}
async function missGet(req, env, p) {
  if (!(await pullOK(req, env))) return json({ error: "no" }, 403);
  const key = decodeURIComponent(p.slice("/inbox/miss/".length));
  if (!/^miss:\d+:[0-9a-f]{16}:(tip|room|bar|row|name)$/.test(key)) return json({ error: "no" }, 400);
  const v = await env.ACCOUNTS.get(key, "arrayBuffer");
  return v ? new Response(v, { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } }) : json({ error: "gone" }, 404);
}
async function tipImgGet(p, env) {
  const m = /^\/tipimg\/([0-9a-f]{16})\.png$/.exec(p);
  const v = m ? await env.ACCOUNTS.get("tipimg:" + m[1], "arrayBuffer") : null;
  if (!v) return new Response("not found", { status: 404, headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" } });
  return new Response(v, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=31536000, immutable", "Access-Control-Allow-Origin": "*" } });
}
async function inboxPull(req, env, url) {
  const want = env.INBOX_PULL_KEY || "", got = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  if (!want || got.length !== want.length || !(await same(got, want))) return json({ error: "no" }, 403);
  const after = Math.max(0, parseInt(url.searchParams.get("after") || "0", 10) || 0);
  if (!after) await fastPulled(env);       // a pump pass starts: what it pulls now is in the board after this pass
  const r = await env.INBOX_DB.prepare("SELECT id, t, msg FROM posts WHERE id > ? ORDER BY id LIMIT 2000").bind(after).all();
  const rows = (r.results || []).map((x) => [new Date(x.t).toISOString(), x.msg, x.id]);
  if (!after) await env.INBOX_DB.prepare("DELETE FROM posts WHERE t < ?").bind(Date.now() - 15 * DAY * 1000).run();
  return json({ rows, last: rows.length ? rows[rows.length - 1][2] : after }, 200, { "Cache-Control": "no-store" });
}
// the fast lane's rows for the pump's quick deal check between passes (same key as /inbox/pull)
async function inboxFast(req, env) {
  const want = env.INBOX_PULL_KEY || "", got = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  if (!want || got.length !== want.length || !(await same(got, want))) return json({ error: "no" }, 403);
  const w = new URL(req.url).searchParams.get("world") === "zenith" ? "Zenith" : "Windia";
  return json((await fastDocs(env, w)).docs, 200, { "Cache-Control": "no-store" });
}
// Zenith's fast lane (Nov 29 2026): the pump's 15-second check runs Zenith's deals on the fast lane's rows (the same
// trusted scanners, world labels and daily ping cap as its 5-minute pass, and the same record of posted deals) and
// hands the new outbox entries here, so a Zenith Mega Deal posts within a minute instead of on the 5-minute tick.
// Each entry posts once (the zout:m: key the 5-minute path uses too). A post Discord rate-limits waits and is tried
// again; anything still unposted stays in the vault outbox for the 5-minute path. market-feed keeps its 30 minutes.
// KV zfast:off turns this off at once (/admin/zfast?on=0).
export async function zenithFlush(req, env) {
  const want = env.INBOX_PULL_KEY || "", got = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  if (!want || got.length !== want.length || !(await same(got, want))) return json({ error: "no" }, 403);
  if (await env.ACCOUNTS.get("zfast:off")) return json({ off: true });
  let body; try { body = await req.json(); } catch (e) { return json({ error: "bad body" }, 400); }
  const t = now();
  const box = (Array.isArray(body && body.box) ? body.box : []).filter((e) => e && e.id && e.kind === "mega_deals" && t - (e.t || 0) < 25 * 60).slice(-24);
  if (!box.length) return json({ posted: 0 });
  const before = {}; for (const e of box) before[e.id] = !!(await env.ACCOUNTS.get("zout:m:" + e.id));
  const r = await zenithOutbox(env, { box, now: t, megaOnly: true, retry429: true });
  const fresh = box.filter((e) => !before[e.id]);
  const done = []; for (const e of fresh) if (await env.ACCOUNTS.get("zout:m:" + e.id)) done.push({ id: e.id, lag: t - e.t, seen: e.seen || 0 });
  if (done.length) {
    const log = ((await env.ACCOUNTS.get("zfast:log", "json")) || []).concat(done.map((d) => Object.assign({ at: t }, d))).slice(-200);
    await env.ACCOUNTS.put("zfast:log", JSON.stringify(log));
  }
  // when Discord accepted each one, however it was posted: a deal's 10 minutes start then (tools/zflush.py, hold.js).
  // maybe: no clear answer (kept as a minus time), or a post that began and was cut off before its answer was noted
  const sent = {}, maybe = {};
  for (const e of box) {
    const k = "zout:m:" + e.id, v = await env.ACCOUNTS.get(k), at = Number(v);
    if (at > 1.7e9) sent[e.id] = at;
    else if (v) maybe[e.id] = at < -1.7e9 ? -at : e.until || t;
    else { const c = await zClaimed(env, k); if (c) maybe[e.id] = c + 60; }
  }
  return json(Object.assign({ posted: done.length, waiting: fresh.length - done.length }, r, { sent, maybe }));
}
async function zfastStatus(env) {
  const off = await env.ACCOUNTS.get("zfast:off", "json"), log = (await env.ACCOUNTS.get("zfast:log", "json")) || [];
  const lags = log.map((x) => x.lag).sort((a, b) => a - b);
  return { on: !off, off, posted: log.length, medianLagS: lags.length ? lags[Math.floor(lags.length / 2)] : null, last: log.slice(-10), err: await env.ACCOUNTS.get("zout:err", "json") };
}
// the last 7 days of rejected uploads, for the pump's daily scanner check (same key as /inbox/pull)
async function inboxRejects(req, env) {
  const want = env.INBOX_PULL_KEY || "", got = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  if (!want || got.length !== want.length || !(await same(got, want))) return json({ error: "no" }, 403);
  const out = {};
  for (let i = 0; i < 7; i++) { const d = new Date(Date.now() - i * DAY * 1000).toISOString().slice(0, 10); const o = await env.ACCOUNTS.get("inbox:rej:" + d, "json"); if (o) out[d] = o; }
  return json(out, 200, { "Cache-Control": "no-store" });
}
async function same(a, b) {
  const h = async (x) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(x)));
  const x = await h(a), y = await h(b); let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i]; return d === 0;
}

// The finished price board, built by the pump running the page itself (tools/snapshot.py), so a first visit shows
// live listings at once instead of building them on the phone. Same public view as /data/live.
async function snapPut(req, env) {
  const want = env.INBOX_PULL_KEY || "", got = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const w = snapWorld(new URL(req.url));
  const note = (r) => env.ACCOUNTS.put("snap:last" + w, JSON.stringify(Object.assign({ at: Date.now() }, r))).catch(() => {});
  if (!want || got !== want) { await note({ error: "key" }); return json({ error: "no" }, 403); }
  const body = await req.text();
  // the board is kept gzipped (about a fifth of its size), so it has room to grow far past KV's 25 MiB value limit
  if (body.length < 1000 || body.length > 95e6) { await note({ error: "size", bytes: body.length }); return json({ error: "size" }, 400); }
  let sj = null;
  try { sj = JSON.parse(body); if ((sj.v !== 2 && sj.v !== 3) || !sj.cols) throw 0; densify(sj); } catch (e) { await note({ error: "bad", bytes: body.length }); return json({ error: "bad" }, 400); }
  const gz = await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  if (gz.byteLength > 24e6) { await note({ error: "size", bytes: body.length, gz: gz.byteLength }); return json({ error: "size" }, 400); }
  await env.ACCOUNTS.put("snap:board" + w + ".gz", gz);
  // Zenith's board is for showing and for its own members' stat alerts: shops and Seen in game stay Windia's
  const alertsRun = (world) => runAlerts(env, sj, alertCtx(env), world).catch((e) => env.ACCOUNTS.put("alerts:err", String(e && e.stack || e).slice(0, 500)));
  if (w) { await alertsRun("Zenith"); await note({ ok: true, bytes: body.length }); return json({ ok: true, bytes: body.length, world: "Zenith" }); }
  await env.ACCOUNTS.delete("snap:board").catch(() => {});
  // shops by owner for the shop pages, and "Seen in game" on market listings
  const shopsN = await snapShops(env, sj).catch((e) => "error " + (e && e.message || e));
  // stat alerts: new listings with read stats against members' alerts
  await alertsRun("Windia");
  await note({ ok: true, bytes: body.length, seen: shopsN });
  return json({ ok: true, bytes: body.length });
}
// the stored board as text: the gzipped copy, or a plain one from before it was kept gzipped
// "" for Windia, "-zenith" for Zenith: the suffix of that world's stored board; any other world has none
function snapWorld(url) { return String(url.searchParams.get("w") || "").toLowerCase() === "zenith" ? "-zenith" : ""; }
export async function snapText(env, w = "") {
  const gz = await env.ACCOUNTS.get("snap:board" + w + ".gz", "arrayBuffer");
  if (gz) return await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  return w ? null : await env.ACCOUNTS.get("snap:board");
}
async function dataSnap(env, w = "") {
  const ck = new Request("https://archive.cache/snap" + w + "?b=" + Math.floor(Date.now() / 30000));
  let hit = await caches.default.match(ck);
  if (!hit) {
    const body = await snapText(env, w);
    if (!body) return json({ error: "not ready" }, 404, { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
    hit = new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=30" } });
    await caches.default.put(ck, hit.clone()).catch(() => {});
  }
  return new Response(hit.body, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=30", "Access-Control-Allow-Origin": "*" } });
}

// GET /data/card?item=Name[&w=zenith]: one item's slice of the finished board, for the item card popup on every page
// (Dec 4 2026). The pump cuts the board into one slice per item (tools/cardslice.py) and keeps them in R2 as one file
// per world plus an index of where each item sits, so this is a ranged read of a few KB. Same public view as /data/snap
// (fresh deals already held back). Two file slots take turns; a slice read while its slot was being rewritten doesn't
// end with its own item's name, and the index is fetched again.
const CARD_IDX = {};
async function cardIndex(env, w, fresh) {
  const c = CARD_IDX[w];
  if (!fresh && c && Date.now() - c.got < 20e3) return c;
  const o = await env.DATA.get("public/cards/" + w + ".json");
  if (!o) return null;
  const j = await o.json().catch(() => null);
  if (!j || !j.items) return null;
  CARD_IDX[w] = { got: Date.now(), at: j.at, slot: j.slot, items: j.items };
  return CARD_IDX[w];
}
async function dataCard(env, url) {
  const H = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };
  if (!env.DATA) return json({ error: "not ready" }, 503, { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
  const w = url.searchParams.get("w") === "zenith" ? "zenith" : "windia", name = String(url.searchParams.get("item") || "").slice(0, 120);
  if (!name) return json({ error: "item" }, 400, { "Access-Control-Allow-Origin": "*" });
  for (let tryN = 0; tryN < 2; tryN++) {
    const ix = await cardIndex(env, w, tryN > 0);
    if (!ix) return json({ error: "not ready" }, 404, { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
    const at = ix.items[name];
    if (!at) return json({ error: "no item" }, 404, { "Cache-Control": "public, max-age=60", "Access-Control-Allow-Origin": "*" });
    const ck = new Request("https://archive.cache/card/" + w + "/" + ix.at + "/" + encodeURIComponent(name));
    const hit = await caches.default.match(ck);
    if (hit) return new Response(hit.body, { headers: { ...H, "Cache-Control": "public, max-age=30" } });
    const o = await env.DATA.get("public/cards/" + w + "-" + ix.slot + ".txt", { range: { offset: at[0], length: at[1] } });
    if (!o) continue;
    const body = await o.text();
    if (!body.endsWith('"card":' + JSON.stringify(name) + "}")) continue;
    const res = new Response(body, { headers: { ...H, "Cache-Control": "public, max-age=30" } });
    await caches.default.put(ck, res.clone()).catch(() => {});
    return res;
  }
  return json({ error: "busy" }, 503, { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
}

// Mega Deals holders see a deal first; everyone else gets it 10 minutes later. The board hides those listings on
// the page too, but the raw data leaves them out as well, so nobody can read them out of the download. What counts as
// a deal and when it goes public is worker/src/hold.js, for every route here.
// GET /data/fast: shop listings that came in during the last 20 minutes and aren't in the board yet (the fast lane),
// for visitors on the server-built board, which only refreshes after a pump pass. Listings that could be a
// deal are held back (hold.js), as on the board, so Club and Mega Deals keep their head start. Shop rows only,
// Windia only (the fast lane's own rule). One read of the fast lane per 10 seconds, whoever asks.
// Zenith has its own lane (?world=zenith, Nov 29 2026), held against Zenith's own prices; Windia's never carries it.
const FAST_PUB = {};
const fastWorld = (req) => new URL(req.url).searchParams.get("world") === "zenith" ? "Zenith" : "Windia";
async function publicFast(env, world) {
  world = world === "Zenith" ? "Zenith" : "Windia";
  const c = FAST_PUB[world];
  if (!c || Date.now() - c.at > 10e3) {
    const docs = ((await fastDocs(env, world, { publicKeys: true })).docs || []).filter((d) => d && d.src === "watcher-shop");   // no install tag for visitors (Dec 20 2026)
    const h = await holdRule(env, world);
    holdDeals(docs, h.table, h.posts);
    FAST_PUB[world] = { at: Date.now(), body: JSON.stringify({ at: Date.now(), docs: docs.filter((d) => d.rows && d.rows.length) }) };
  }
  return new Response(FAST_PUB[world].body, { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=10", "Access-Control-Allow-Origin": "*" } });
}
// Club and Mega Deals: the same fast lane without the 10-minute deal hold, for the signed-in board's live updates
// (Nov 28 2026: /data/live?after= ran out of CPU on the grown inbox, so members get new listings this way, like
// everyone else, a few KB every 15 seconds). Anyone else asking gets the public copy.
const FAST_CLUB = {};
async function clubFast(req, env) {
  const world = fastWorld(req);
  const id = await sessionId(req, env);
  const acct = id ? await env.ACCOUNTS.get("acct:" + id, "json") : null;
  if (!acct || acct.locked || !(await isClub(acct, env))) return publicFast(env, world);
  const c = FAST_CLUB[world];
  if (!c || Date.now() - c.at > 5e3) {
    const docs = ((await fastDocs(env, world, { publicKeys: true })).docs || []).filter((d) => d && d.src === "watcher-shop" && d.rows && d.rows.length);
    FAST_CLUB[world] = { at: Date.now(), body: JSON.stringify({ at: Date.now(), club: true, docs }) };
  }
  return new Response(FAST_CLUB[world].body, { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" } });
}
// What the hold judges a world's listings by: the private summary (every line's price, and the protections already begun)
// and the members' own record of posted deals, both read at the archive's newest commit. Prices that can't be read are
// the last ones that could; with none at all, table is null and hold.js holds everything fresh. The posting job says which
// board it judged by (its report's "board"): when that is newer than ours, ours is read again at once.
const HOLD_T = {};
export async function holdRule(env, world) {
  world = world === "Zenith" ? "Zenith" : "Windia";
  const z = world === "Zenith" ? "-zenith" : "", ref = await archSig(env).catch(() => null);
  const read = (f, ttl) => archFetch(env, "data/" + f + ".json", ttl, ref).then((r) => (r ? r.json() : null)).catch(() => null);
  const feed = await read("discord_dealfeed" + z.replace("-", "_"), 30);
  const job = Array.isArray(feed) ? feed.find((d) => d && !d.item && d.asof) : null, c = HOLD_T[world];
  if (!c || Date.now() - c.at > 60e3 || (job && job.board > c.table.at)) {
    const v = await read("summary" + z, 60), t = v && (world === "Windia" || v.world === "Zenith") ? holdTable(v) : null;
    if (t) HOLD_T[world] = { at: Date.now(), table: t };
  }
  return { table: HOLD_T[world] ? HOLD_T[world].table : null, posts: holdPosts(feed, Math.floor(Date.now() / 1000)), feed };
}
export function holdForget() { delete HOLD_T.Windia; delete HOLD_T.Zenith; delete FAST_PUB.Windia; delete FAST_PUB.Zenith; }   // tests

// One archive file (a JSON array of upload docs) a doc at a time, straight off the network: inbox.json is past 45 MB and
// reading it whole (text, parse, stringify, marks) ran the Worker out of memory, which cut the full bundle off
// mid-file and left every board with only its first 30 hours. fn gets each doc's text and returns what to write.
async function eachDoc(resp, fn) {
  const rd = resp.body.pipeThrough(new TextDecoderStream()).getReader();
  let depth = 0, inStr = false, esc = false, carry = "";
  for (;;) {
    const { done, value } = await rd.read(); if (done) break;
    const s = value; let st = carry ? 0 : -1;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (inStr) { if (esc) esc = false; else if (c === 92) esc = true; else if (c === 34) inStr = false; continue; }
      if (c === 34) inStr = true;
      else if (c === 123 || c === 91) { depth++; if (depth === 2 && c === 123) st = i; }
      else if (c === 125 || c === 93) {
        depth--;
        if (depth === 1 && c === 125 && st >= 0) { await fn(carry + s.slice(st, i + 1)); carry = ""; st = -1; }
      }
    }
    if (st >= 0) carry += s.slice(st);
  }
}
const AT_RE = /"at":"([^"]+)"/;
function docAt(t) { const m = AT_RE.exec(t.length > 300 ? t.slice(0, 300) : t); return m ? Date.parse(m[1]) : NaN; }
// a full file to the writer, doc by doc: the deal hold on docs from the last 20 minutes, then the marks
// ak > 0: only the docs newer than that (an upload's at, or an inbox day copy's u)
// ib (optional, inboxMasker): swaps each document's install-tag key for its stand-in
export async function pipeFile(resp, w, enc, hp, mk, ak = 0, ib = null) {
  let out = "[", first = true;
  await eachDoc(resp, async (t) => {
    if (ak && !(docAt(t) > ak || docU(t) > ak)) return;
    // a document that should be read and can't be is left out: it could hold a deal
    if (hp && mayHold(t, docAt(t), hp.table, Date.now())) { try { const d = JSON.parse(t); holdDeals([d], hp.table, hp.posts); t = JSON.stringify(d); } catch (e) { return; } }
    if (ib) t = await ib(t);
    out += (first ? "" : ",") + (mk === null ? t : markTimes(t, mk)); first = false;
    if (out.length > 1 << 16) { await w.write(enc.encode(out)); out = ""; }
  });
  await w.write(enc.encode(out + "]"));
}
// Raw listings never carry a scanner's install tag (owner's Cycle 8 item 8, Dec 21 2026). Each archive document's
// "inbox" key is the tag (4 hex of the hashed scanner id, "c" added for chat). The board only needs a key that stays
// the same for the same scanner: it replaces a scanner's older copy of a day with the newer one by it and follows
// renames. So the bundle gets "m-" + 12 hex of an HMAC of the tag under the Worker's session secret, the same on every
// call. Pay, ranks and Discord read the tag from the archive on the server and are untouched. No secret bound: the
// key is left empty (the board then falls back to time and kind), never the tag. A JSON string inside a row can't
// match: its quotes are escaped.
const INBOX_KEY_RE = /"inbox":"([^"\\]{0,40})"/g;
export function inboxMasker(secret) {
  const memo = new Map();
  return async (t) => {
    if (t.indexOf('"inbox":"') < 0) return t;
    INBOX_KEY_RE.lastIndex = 0;
    let m; while ((m = INBOX_KEY_RE.exec(t))) if (!memo.has(m[1])) memo.set(m[1], secret && m[1] ? "m-" + (await hmac(secret, "clubfm-bundle-inbox|" + m[1])).slice(0, 12) : "");
    return t.replace(INBOX_KEY_RE, (_, v) => '"inbox":"' + memo.get(v) + '"');
  };
}
// An inbox day copy's u sits after its rows, so it is read from the text there: parsing every day copy to look at it
// (48 MB) ran the Worker out of resources, error 1102 on about half of all calls (Dec 8 2026).
function docU(t) { const i = t.lastIndexOf('],"who"'), m = i < 0 ? null : /"u":(\d+)/.exec(t.slice(i)); return m ? Number(m[1]) * 1000 : 0; }

async function dataLive(req, env) {
  // Open to everyone: the board shows every listing without signing in. Discord sign-in is for contributing and
  // earning. Bulk pulling is still held back per address (and per account when signed in), and every copy carries
  // timestamp marks: the account's when signed in, the address's otherwise.
  const id = await sessionId(req, env);
  const acct = id ? await env.ACCOUNTS.get("acct:" + id, "json") : null;
  if (acct && acct.locked) return json({ error: "locked" }, 403, { "Cache-Control": "no-store" });
  const ip = req.headers.get("CF-Connecting-IP") || "";
  const club = acct ? await isClub(acct, env) : false;     // Club and Mega Deals refresh every 15 seconds for deals
  if ((id && overLimit("a:" + id, club ? 90 : 30, 600)) || overLimit("i:" + ip, club ? 120 : id ? 60 : 24, 600)) return json({ error: "slow down" }, 429, { "Retry-After": "300" });
  if (env.RL && !club) { try { const ok = await env.RL.limit({ key: id ? "a:" + id : "i:" + ip }); if (!ok.success) return json({ error: "slow down" }, 429, { "Retry-After": "300" }); } catch (e) {} }
  const ref = await archSig(env).catch(() => null);
  const world = String(new URL(req.url).searchParams.get("world") || "").toLowerCase();
  const FILES = WORLD_FILES[world] || MEMBER_FILES;
  const parts = await Promise.all(FILES.map((f) => archFetch(env, "data/" + f, 60, ref).catch(() => null)));
  if (!parts.some(Boolean)) return WORLD_FILES[world] ? json({ "data/inbox-zenith.json": [] }, 200, { "Cache-Control": "no-store" }) : json({ error: "not ready" }, 503);
  const mk = await markKey(env, id || "ip:" + ip);
  // ?after=<ms>: only the uploads newer than that, so an open board refreshes with a few KB instead of the whole bundle
  const after = Number(new URL(req.url).searchParams.get("after")) || 0;
  // streamed a doc at a time like the full bundle: built whole in memory (parse, cache, parse, stringify, mark) it ran
  // the Worker out, error 1102, on most calls while the full bundle kept working (Dec 8 2026)
  const hp = club ? null : await holdRule(env, WORLD_FILES[world] ? "Zenith" : "Windia");
  const ib = inboxMasker(env.SESSION_SECRET);
  const { readable, writable } = new TransformStream();
  (async () => {
    const w = writable.getWriter(), enc = new TextEncoder();
    let first = true;
    await w.write(enc.encode("{"));
    for (let i = 0; i < FILES.length; i++) {
      if (!parts[i]) continue;
      await w.write(enc.encode((first ? "" : ",") + JSON.stringify("data/" + FILES[i]) + ":")); first = false;
      // everyone but deal holders: fresh deals stay out for their first 10 minutes (hp)
      try { await pipeFile(parts[i], w, enc, hp, mk, after, ib); } catch (e) { await w.write(enc.encode("]")); }
    }
    // the fast lane: new rows the pump hasn't folded in yet (Windia's board only), with the public keys (no tag)
    if (!WORLD_FILES[world]) {
      const fd = (await fastDocs(env, undefined, { publicKeys: true })).docs; if (hp) holdDeals(fd, hp.table, hp.posts);
      const ft = JSON.stringify(fd);
      await w.write(enc.encode((first ? "" : ",") + '"data/fast.json":' + (mk === null ? ft : markTimes(ft, mk))));
    }
    await w.write(enc.encode("}")); await w.close();
  })();
  return new Response(readable, { headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" } });
}

// ---------------------------------------------------------------- server channel access (admin)
// Who can see each channel: the server's roles and members run through Discord's permission rules
// (base role permissions, Administrator, then the channel's @everyone, role and member overwrites).
const P_ADMIN = 8n, P_VIEW = 1024n, P_CONNECT = 1048576n, P_SPEAK = 2097152n, P_SEND = 2048n;
// Every place the Club FM look shows up in Discord: server art, bot and app avatars, emojis, role icons, webhooks.
async function brandAudit(env) {
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN };
  const get = async (u) => { const r = await fetch(DISCORD + u, { headers: H }); return r.ok ? r.json() : { error: r.status }; };
  const [guild, me, app, emojis, roles, chans] = await Promise.all([get("/guilds/" + GUILD), get("/users/@me"), get("/applications/@me"), get("/guilds/" + GUILD + "/emojis"), get("/guilds/" + GUILD + "/roles"), get("/guilds/" + GUILD + "/channels")]);
  const cdn = "https://cdn.discordapp.com";
  const hooks = await get("/guilds/" + GUILD + "/webhooks");
  return {
    server: { name: guild.name, icon: guild.icon && `${cdn}/icons/${GUILD}/${guild.icon}.png?size=256`, banner: guild.banner, splash: guild.splash },
    bot: { name: me.username, avatar: me.avatar && `${cdn}/avatars/${me.id}/${me.avatar}.png?size=256` },
    app: { name: app.name, icon: app.icon && `${cdn}/app-icons/${app.id}/${app.icon}.png?size=256` },
    emojis: Array.isArray(emojis) ? emojis.map((e) => ({ name: e.name, id: e.id, url: `${cdn}/emojis/${e.id}.${e.animated ? "gif" : "png"}` })) : emojis,
    roles: Array.isArray(roles) ? roles.filter((r) => r.icon || r.unicode_emoji || /crown/i.test(r.name)).map((r) => ({ name: r.name, unicode: r.unicode_emoji, icon: r.icon && `${cdn}/role-icons/${r.id}/${r.icon}.png` })) : roles,
    channels: Array.isArray(chans) ? chans.map((c) => c.name).filter((n) => /👑|crown/i.test(n)) : chans,
    webhooks: Array.isArray(hooks) ? hooks.map((w) => ({ name: w.name, id: w.id, channel: w.channel_id, avatar: w.avatar && `${cdn}/avatars/${w.id}/${w.avatar}.png?size=256` })) : hooks,
  };
}

// Swap brand art in place: {appIcon: url} sets the Discord app icon; {emojis: [{name, url}]} replaces guild emojis by name.
async function brandFix(req, env) {
  const body = await req.json().catch(() => ({}));
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" };
  const dataUri = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error("fetch " + u + " " + r.status); const b = new Uint8Array(await r.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); const t = /\.gif(\?|$)/.test(u) ? "image/gif" : "image/png"; return "data:" + t + ";base64," + btoa(s); };
  const out = {};
  if (body.appIcon) { const r = await fetch(DISCORD + "/applications/@me", { method: "PATCH", headers: H, body: JSON.stringify({ icon: await dataUri(body.appIcon) }) }); out.appIcon = r.status + " " + (r.ok ? "" : (await r.text()).slice(0, 200)); }
  if (Array.isArray(body.emojis)) {
    const list = await (await fetch(DISCORD + "/guilds/" + GUILD + "/emojis", { headers: H })).json();
    out.emojis = [];
    for (const e of body.emojis.slice(0, 12)) {
      const img = await dataUri(e.url);
      const old = Array.isArray(list) ? list.find((x) => x.name === e.name) : null;
      if (old) { const d = await fetch(DISCORD + "/guilds/" + GUILD + "/emojis/" + old.id, { method: "DELETE", headers: { Authorization: H.Authorization } }); if (!d.ok) { out.emojis.push(e.name + " delete " + d.status + " " + (await d.text()).slice(0, 120)); continue; } }
      const c = await fetch(DISCORD + "/guilds/" + GUILD + "/emojis", { method: "POST", headers: H, body: JSON.stringify({ name: e.name, image: img }) });
      out.emojis.push(e.name + " " + c.status + (c.ok ? "" : " " + (await c.text()).slice(0, 160)));
    }
  }
  return out;
}

async function channelAccess(env) {
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN };
  const get = async (u) => { const r = await fetch(DISCORD + u, { headers: H }); return r.ok ? r.json() : { error: r.status, body: (await r.text()).slice(0, 200) }; };
  const [chans, roles, guild] = await Promise.all([get("/guilds/" + GUILD + "/channels"), get("/guilds/" + GUILD + "/roles"), get("/guilds/" + GUILD)]);
  let members = await get("/guilds/" + GUILD + "/members?limit=1000");
  if (!Array.isArray(chans) || !Array.isArray(roles)) return { error: "discord", chans, roles };
  const memberErr = Array.isArray(members) ? null : members;
  if (!Array.isArray(members)) {
    // no Server Members intent: look up everyone who has a site account, one by one
    members = []; let cursor; const ids = [];
    do { const l = await env.ACCOUNTS.list({ prefix: "acct:", cursor }); cursor = l.list_complete ? null : l.cursor; for (const k of l.keys) ids.push(k.name.slice(5)); } while (cursor);
    for (let i = 0; i < ids.length; i += 10) {
      const got = await Promise.all(ids.slice(i, i + 10).map((id) => fetch(DISCORD + "/guilds/" + GUILD + "/members/" + id, { headers: H }).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
      for (const m of got) if (m && m.user) members.push(m);
    }
  }
  const roleHolders = {}; for (const m of members) for (const id of m.roles || []) (roleHolders[id] || (roleHolders[id] = [])).push(m.nick || m.user.global_name || m.user.username);
  const rp = {}, rn = {}; for (const r of roles) { rp[r.id] = BigInt(r.permissions); rn[r.id] = r.name; }
  const ev = GUILD, owner = guild && guild.owner_id;
  const parent = {}; for (const c of chans) parent[c.id] = c;
  const canSee = (c, roleIds, uid) => {
    if (uid && uid === owner) return true;
    let base = rp[ev] || 0n; for (const id of roleIds) base |= rp[id] || 0n;
    if (base & P_ADMIN) return true;
    const ow = c.permission_overwrites || [];
    const e = ow.find((o) => o.id === ev); if (e) { base &= ~BigInt(e.deny); base |= BigInt(e.allow); }
    let a = 0n, d = 0n; for (const o of ow) if (o.type === 0 && o.id !== ev && roleIds.includes(o.id)) { a |= BigInt(o.allow); d |= BigInt(o.deny); }
    base &= ~d; base |= a;
    const m = uid && ow.find((o) => o.type === 1 && o.id === uid); if (m) { base &= ~BigInt(m.deny); base |= BigInt(m.allow); }
    return !!(base & P_VIEW);
  };
  const out = chans.filter((c) => c.type !== 4).sort((a, b) => ((parent[a.parent_id] || {}).position || 0) - ((parent[b.parent_id] || {}).position || 0) || a.position - b.position).map((c) => {
    const everyone = canSee(c, [], null);
    const rolesIn = roles.filter((r) => r.id !== ev && canSee(c, [r.id], null)).map((r) => r.name);
    const who = members.filter((m) => canSee(c, m.roles || [], m.user.id)).map((m) => (m.nick || m.user.global_name || m.user.username) + (m.user.bot ? " (bot)" : ""));
    return { name: c.name, type: c.type === 2 ? "voice" : c.type === 0 ? "text" : c.type === 5 ? "announcement" : c.type === 15 ? "forum" : String(c.type), category: (parent[c.parent_id] || {}).name || "", everyone, roles: rolesIn, members: everyone ? null : who };
  });
  const holders = {}; for (const r of roles) if (roleHolders[r.id]) holders[r.name] = roleHolders[r.id];
  return { members: members.length, memberErr: memberErr ? "member list needs the Server Members intent; showing members with site accounts" : null, ids: roles.reduce((o, r) => (o[r.name] = r.id, o), {}), chanIds: chans.reduce((o, c) => (o[c.name] = c.id, o), {}), holders, channels: out };
}
// a voice channel only the listed members (and admins) can see and join
async function privateVoice(req, env) {
  let b = null; try { b = await req.json(); } catch (e) {}
  const ids = (b && Array.isArray(b.users) ? b.users : []).filter((x) => /^\d{15,21}$/.test(String(x))).slice(0, 10);
  const name = String((b && b.name) || "private").slice(0, 60);
  if (!ids.length) return { error: "no users" };
  const allow = String(P_VIEW | P_CONNECT | P_SPEAK | P_SEND);
  const body = { name, type: 2, permission_overwrites: [{ id: GUILD, type: 0, deny: String(P_VIEW | P_CONNECT), allow: "0" }].concat(ids.map((id) => ({ id, type: 1, allow, deny: "0" }))) };
  if (b && b.parent) body.parent_id = String(b.parent);
  const r = await fetch(DISCORD + "/guilds/" + GUILD + "/channels", { method: "POST", headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return r.ok ? { ok: true, id: j.id, name: j.name } : { error: r.status, body: j };
}

// ---------------------------------------------------------------- quest log
// Each account keeps its quest progress: done and started quests by name, and the character's level.
// The site sets them by hand; a linked FM Watcher reports what it reads in the game's quest window.
const QKEY = (id) => "quests:" + id;
async function loadQ(env, id) { return (await env.ACCOUNTS.get(QKEY(id), "json")) || { done: {}, doing: {}, level: 0, updated: 0 }; }
function cleanName(n) { return String(n || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 80); }
async function getQuests(req, env) {
  const a = await whoami(req, env);
  if (!a) return json({ signedIn: false });
  return json(Object.assign({ signedIn: true }, await loadQ(env, a.id)), 200, { "Cache-Control": "no-store" });
}
async function putQuests(req, env) {
  const a = await whoami(req, env);
  if (!a) return json({ error: "sign in first" }, 401);
  const raw = await req.text(); if (raw.length > 40000) return json({ error: "too big" }, 413);
  let b; try { b = JSON.parse(raw); } catch (e) { return json({ error: "bad json" }, 400); }
  const q = await loadQ(env, a.id), t = now();
  // set: {"Quest name": "done" | "doing" | null}
  for (const [k0, v] of Object.entries(b.set || {}).slice(0, 400)) {
    const k = cleanName(k0); if (!k) continue;
    delete q.done[k]; delete q.doing[k];
    if (v === "done") q.done[k] = t; else if (v === "doing") q.doing[k] = t;
  }
  if (b.level != null) { const lv = Math.max(0, Math.min(250, parseInt(b.level, 10) || 0)); q.level = lv; }
  q.updated = t;
  await env.ACCOUNTS.put(QKEY(a.id), JSON.stringify(q));
  return json(Object.assign({ ok: true }, q));
}
// the training build: level, job, build type, stats, weapons and skill levels. Only known fields, only numbers and
// short names, so nothing else can be stored under it.
const BKEY = (id) => "build:" + id;
const BJOBS = ["Beginner", "Warrior", "Fighter", "Page", "Spearman", "Magician", "Fire Poison Wizard", "Ice Lightning Wizard", "Cleric", "Bowman", "Hunter", "Crossbowman", "Thief", "Assassin", "Bandit"];
const BTYPES = ["pure", "assassin", "bandit", "sindit", "sindit36", "sinditreset", "dexassassin", "dexbandit", "dexless", "lukmage"];
const BWEAP = ["1H Sword", "2H Sword", "1H Axe", "2H Axe", "1H Blunt", "2H Blunt", "Spear", "Polearm", "Dagger", "Claw", "Bow", "Crossbow", "Wand", "Staff"];
function cleanBuild(b) {
  const n = (v, lo, hi) => { const x = Math.round(Number(v)); return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : null; };
  const o = {};
  if (BJOBS.includes(b.job)) o.job = b.job;
  if (BTYPES.includes(b.type)) o.type = b.type;
  for (const [k, lo, hi] of [["lv", 1, 200], ["swap", 1, 200], ["str", 4, 999], ["dex", 4, 999], ["int", 4, 999], ["luk", 4, 999], ["matk", 0, 999], ["accTotal", 0, 999], ["gearAcc", 0, 999]]) { const v = n(b[k], lo, hi); if (v != null) o[k] = v; }
  if (Array.isArray(b.range) && b.range.length === 2) { const a = n(b.range[0], 0, 99999), c = n(b.range[1], 0, 99999); if (a != null && c != null) o.range = [a, c]; }
  if (BWEAP.includes(b.rangeW) || b.rangeW === "magic") o.rangeW = b.rangeW;
  for (const k of ["w", "w2"]) if (BWEAP.includes(b[k])) o[k] = b[k];
  o.gear = {};
  for (const [w, g] of Object.entries(b.gear || {}).slice(0, 3)) {
    if (!BWEAP.includes(w) || !g || typeof g !== "object") continue;
    o.gear[w] = { watk: n(g.watk, 0, 999) || 0, matk: n(g.matk, 0, 999) || 0, spd: n(g.spd, 2, 9) || 6, ammoAtk: n(g.ammoAtk, 0, 99) || 0, name: cleanName(String(g.name || "")).slice(0, 40), ammo: cleanName(String(g.ammo || "")).slice(0, 40) };
  }
  o.skills = {};
  for (const [k, v] of Object.entries(b.skills || {}).slice(0, 60)) { if (/^\d{7}$/.test(k)) { const x = n(v, 0, 30); if (x) o.skills[k] = x; } }
  return o;
}
async function getBuild(req, env) {
  const a = await whoami(req, env);
  if (!a) return json({ signedIn: false });
  const raw = await env.ACCOUNTS.get(BKEY(a.id));
  return json({ signedIn: true, build: raw ? JSON.parse(raw) : null }, 200, { "Cache-Control": "no-store" });
}
async function putBuild(req, env) {
  const a = await whoami(req, env);
  if (!a) return json({ error: "sign in first" }, 401);
  if (overLimit("bd:" + a.id, 60, 3600)) return json({ error: "slow down" }, 429);
  const raw = await req.text(); if (raw.length > 8000) return json({ error: "too big" }, 413);
  let b; try { b = JSON.parse(raw); } catch (e) { return json({ error: "bad json" }, 400); }
  const o = cleanBuild(b || {}); o.updated = now();
  await env.ACCOUNTS.put(BKEY(a.id), JSON.stringify(o));
  return json({ ok: true, build: o });
}
// a linked watcher: {hid, done: [...], doing: [...], level}. The watcher id is the credential, as for linking.
async function watcherQuests(req, env) {
  let b; try { b = await req.json(); } catch (e) { return json({ error: "bad json" }, 400); }
  const hid = String((b && b.hid) || "");
  if (!/^[0-9a-f]{16}$/.test(hid)) return json({ error: "bad watcher" }, 400);
  const ip = req.headers.get("CF-Connecting-IP") || "";
  if (overLimit("wq:" + hid, 60, 600) || overLimit("wqi:" + ip, 120, 600)) return json({ error: "slow down" }, 429);
  const id = await env.ACCOUNTS.get("watcher:" + hid);
  if (!id) return json({ error: "not linked" }, 404);
  const q = await loadQ(env, id), t = now();
  for (const n of (Array.isArray(b.done) ? b.done : []).slice(0, 400)) { const k = cleanName(n); if (k) { delete q.doing[k]; q.done[k] = q.done[k] || t; } }
  for (const n of (Array.isArray(b.doing) ? b.doing : []).slice(0, 100)) { const k = cleanName(n); if (k && !q.done[k]) q.doing[k] = q.doing[k] || t; }
  if (b.level != null) { const lv = parseInt(b.level, 10); if (lv > 0 && lv <= 250) q.level = lv; }
  q.updated = t; q.fromWatcher = t;
  await env.ACCOUNTS.put(QKEY(id), JSON.stringify(q));
  return json({ ok: true, done: Object.keys(q.done).length, doing: Object.keys(q.doing).length });
}

// ---------------------------------------------------------------- timestamp marks
// Every member's copy of the listings carries its own invisible mark: each row time ("t", in seconds) is nudged by
// 0, 1 or 2 seconds, picked from the account and the time itself. Nothing on the board reads seconds, so members see
// no difference, but a copy that turns up somewhere else matches exactly one account's pattern (/admin/markcheck).
// Off until MARK_KEY is set (rewriting the files needs more CPU than the free plan allows).
async function markKey(env, id) {
  if (!env.MARK_KEY) return null;
  return parseInt((await hmac(env.MARK_KEY, "mark|" + id)).slice(0, 8), 16) >>> 0;
}
function markShift(k, t) {
  let h = (k ^ Math.imul(t >>> 0, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0; h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0; h = (h ^ (h >>> 16)) >>> 0;
  return h % 3;
}
function markTimes(text, k) {
  return text.replace(/"t":(1[6-9]\d{8})(?=[,}])/g, (m, t) => '"t":' + (Number(t) + markShift(k, Number(t))));
}
// pairs of [archive time, time in the found copy] for the same rows; returns the accounts whose marks fit best
async function markCheck(req, env) {
  const me = await whoami(req, env); if (!isAdmin(me, env)) return json({ error: "admin only" }, 403);
  if (!env.MARK_KEY) return json({ error: "marks off" }, 503);
  let body = null; try { body = await req.json(); } catch (e) {}
  const pairs = (body && Array.isArray(body.pairs) ? body.pairs : []).filter((x) => Array.isArray(x) && x.length === 2 && x[1] - x[0] >= 0 && x[1] - x[0] <= 2).slice(0, 20000);
  if (pairs.length < 20) return json({ error: "need at least 20 matched rows" }, 400);
  const out = []; let cursor;
  do {
    const l = await env.ACCOUNTS.list({ prefix: "acct:", cursor }); cursor = l.list_complete ? null : l.cursor;
    for (const key of l.keys) {
      const id = key.name.slice(5), k = await markKey(env, id);
      let hit = 0; for (const [a, b] of pairs) if (markShift(k, a) === b - a) hit++;
      out.push({ id, hit, of: pairs.length });
    }
  } while (cursor);
  out.sort((a, b) => b.hit - a.hit);
  // chance alone fits about a third of rows; a real match fits all of them
  return json({ top: out.slice(0, 5), chance: Math.round(pairs.length / 3) }, 200, { "Cache-Control": "no-store" });
}

const hex2buf = (h) => new Uint8Array(h.match(/../g).map((b) => parseInt(b, 16)));

async function verifyDiscord(req, env, body) {
  const sig = req.headers.get("X-Signature-Ed25519"), ts = req.headers.get("X-Signature-Timestamp");
  if (!sig || !ts || !env.DISCORD_PUBLIC_KEY) return false;
  try {
    const key = await crypto.subtle.importKey("raw", hex2buf(env.DISCORD_PUBLIC_KEY), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, hex2buf(sig), new TextEncoder().encode(ts + body));
  } catch (e) { return false; }
}

let ABBR = null;
async function abbrMap() {
  if (ABBR) return ABBR;
  const r = await fetch("https://maplefm.gg/data/abbr.json", { cf: { cacheTtl: 3600, cacheEverything: true } }).catch(() => null);
  ABBR = r && r.ok ? await r.json().catch(() => ({})) : {};
  return ABBR;
}
// "gfa 60" is Gloves Attack Scroll 60%: chat shortcuts from the board's list, and the rate words the board uses
// trade-chat words the item names spell out: "glove for att 60" is Gloves Attack Scroll 60%
const FILLER = new Set(["for", "of", "the", "a", "an", "to", "scroll", "scrolls", "scr"]);
const SYN = { earing: "earring", earings: "earrings", att: "attack", atk: "attack", attk: "attack", matt: "magic attack", matk: "magic attack", ma: "magic attack", acc: "accuracy",
  luck: "luk", avoid: "avoidability", avo: "avoidability", spd: "speed", jmp: "jump", wep: "weapon", wpn: "weapon", crit: "crit", ohs: "one-handed sword",
  ths: "two-handed sword", glove: "gloves", shoe: "shoes", earrings: "earring", topwear: "topwear", ovr: "overall", ova: "overall" };
function expandQuery(q, abbr) {
  q = String(q || "").toLowerCase().replace(/[%]/g, " ").replace(/\s+/g, " ").trim();
  // "10 int earring" and "60 gfa": the rate can lead too
  const lead = /^(100|60|10)\s+(.+)$/.exec(q); if (lead && !/\d$/.test(lead[2])) q = lead[2] + " " + lead[1];
  const m = /^(.*?)\s*(100|60|10)$/.exec(q);
  let base = m ? m[1].trim() : q, tier = m ? { "100": "lesser", "60": "intermediate", "10": "greater" }[m[2]] : "";
  if (abbr[base]) base = String(abbr[base]).toLowerCase();
  else if (abbr[q]) { base = String(abbr[q]).toLowerCase(); tier = ""; }
  else {
    // "scroll for gloves for att" keeps the words that name the item, in the board's spelling
    const w = base.split(" ").filter((x) => x && !FILLER.has(x)).map((x) => SYN[x] || x);
    const joined = w.join(" ");
    base = abbr[joined] ? String(abbr[joined]).toLowerCase() : joined || base;
  }
  return tier ? base.replace(/\s*scroll:?.*$/, "") + " scroll: " + tier : base;
}
// what the market needs from here: the item list it checks names against, and the chat matcher for #selling posts
function mkCtx(env) { return { whoami, isAdmin, overLimit, findRows, splitRoll, expandQuery, rows: () => mkRows(env), abbr: abbrMap,
  // a world's own board rows: Zenith's from its own summary, never Windia's
  rowsFor: async (w) => w === "Zenith" ? (await zenithRows()).rows.map((x) => ({ item: x.item, typ: x.typ, n: x.n, equip: x.equip, vol: x.vol, lad: x.lad })) : mkRows(env),
  dmAdmins: async (m, title) => ownerNote(env, "report", [{ description: String(m).slice(0, 3900), color: 0xe74c3c, title: title || "Club FM market" }]) }; }
setRows((env) => mkRows(env));
let MKROWS = null, MKAT = 0;
async function mkRows(env) {
  if (MKROWS && Date.now() - MKAT < 600e3) return MKROWS;
  let rows = env ? await summaryRows(env).catch(() => []) : [];
  if (!rows.length) {
    const r = await fetch((env && env.MARKET_ROWS_URL) || "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/summary-public.json", { cf: { cacheTtl: 600, cacheEverything: true } }).catch(() => null);
    const d = r && r.ok ? await r.json().catch(() => null) : null;
    rows = d && Array.isArray(d.rows) ? d.rows.filter((x) => x && x.item && !/\u2026$|^scroll: |\|/i.test(x.item)) : [];
  }
  if (rows.length) { MKROWS = rows.map((x) => ({ item: x.item, typ: x.typ, n: x.n, equip: x.equip, vol: x.vol })); MKAT = Date.now(); }
  return MKROWS || [];
}
// every item name in the game, for telling "nobody sold one lately" apart from "no such item"
let DBN = null, DBS = {};   // item names, and each item's base stats ({ATT: 57, SLOTS: 7})
async function knownItem(env, q) {
  if (!DBN) {
    const r = await fetch((env && env.ITEMDB_URL) || "https://maplefm.gg/data/itemdb.json", { cf: { cacheTtl: 86400, cacheEverything: true } }).catch(() => null);
    const d = r && r.ok ? await r.json().catch(() => null) : null;
    DBN = d && d.items ? d.items.map((x) => String(x[0])) : [];
    if (d && d.items) for (const x of d.items) if (x[7] && typeof x[7] === "object") DBS[String(x[0]).toLowerCase()] = x[7];
  }
  q = String(q || "").toLowerCase().replace(/-/g, " ").trim();
  if (q.length < 3) return "";
  const norm = (n) => n.toLowerCase().replace(/-/g, " ");
  const exact = DBN.find((n) => norm(n) === q);
  if (exact) return exact;
  // every word starts a word of exactly one item: "zakum helm" is Zakum Helmet
  const qw = q.split(/\s+/).filter((w) => w.length >= 2);
  if (qw.length < 2) return "";
  const m = DBN.filter((n) => { const ws = norm(n).split(/[^a-z0-9%]+/); return qw.every((w) => ws.some((x) => x.startsWith(w))); });
  return m.length === 1 ? m[0] : "";
}
let SUMMARY_AT = 0;   // when the board behind summaryRows was made (ms), for answers that say how fresh a price is
async function summaryRows(env) {
  // two copies of the board: the vault's has roll prices and cheapest asks, the public one is sometimes a pump pass
  // newer. Answers use whichever is newer, with the vault's extra fields kept, so /price and !price match the site.
  const [v, pub] = await Promise.all([
    vaultJSON(env, "data/summary.json", 300).catch(() => null),
    fetch(env.MARKET_ROWS_URL || "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/summary-public.json", { cf: { cacheTtl: 120, cacheEverything: true } }).then((r) => (r.ok ? r.json() : null)).catch(() => null)]);
  let sm = v && Array.isArray(v.rows) ? v : pub;
  if (v && Array.isArray(v.rows) && pub && Array.isArray(pub.rows) && (pub.at || 0) > (v.at || 0)) {
    const extra = {}; v.rows.forEach((r) => { if (r && r.item) extra[r.item] = r; });
    sm = { at: pub.at, rows: pub.rows.map((r) => { const x = extra[r && r.item]; if (!x) return r; const o = Object.assign({}, r); for (const k of ["rt", "ra", "rk", "best", "bestS", "deal", "equip"]) if (o[k] == null && x[k] != null) o[k] = x[k]; return o; }) };
  }
  if (sm && sm.at) SUMMARY_AT = sm.at;
  return sm && Array.isArray(sm.rows) ? sm.rows.filter((r) => r && r.item && !/\u2026$|^scroll: |\|/i.test(r.item)) : [];
}

// GET /scan/hunt (Nov 30 2026): equipment listings still up whose stats nobody has read, so a scanner can go hover
// them: [{"seller","channel","room","item","price","seen"}], dearest first, [] when there are none. No key. The pump
// builds the list each pass (tools/hunt.py: equips with slots, still up, a channel and room read, not in the Mega
// Deals hold); a listing read in the fast lane since then drops off at once. Cached 30 seconds.
// GET /deals/mega[?world=zenith]: every Mega Deal caught in the last 24 hours, the ones under the Discord ping bar
// included (the channel only gets the big ones), newest first, for a signed-in account
// that holds Mega Deals (Club or Mega Deals role, Ko-fi Mega Deals, admins). The board's Mega Deals tab reads it.
// Read from the notifier's own record (data/discord_dealfeed.json in the private archive), so the tab shows exactly
// what the channel got. Nothing for anyone else: 401 signed out, 403 without Mega Deals.
const MEGA_ROWS = 400;
export async function megaFeed(req, env, opts) {
  opts = opts || {};
  const H = { "Cache-Control": "private, no-store" };
  const id = opts.acct ? "x" : await sessionId(req, env);
  const acct = opts.acct || (id ? await env.ACCOUNTS.get("acct:" + id, "json") : null);
  if (!acct) return json({ error: "sign in" }, 401, H);
  if (acct.locked || !(await hasMega(acct, env))) return json({ error: "mega deals only" }, 403, H);
  const zen = String(new URL(req.url).searchParams.get("world") || "").toLowerCase() === "zenith";
  const feed = opts.feed || await vaultJSON(env, "data/discord_dealfeed" + (zen ? "_zenith" : "") + ".json", 30).catch(() => null);
  const t = opts.now || now();
  // A busy Windia day has about 1,300, most of them small ones Discord never pinged (ping false). Today's tab draws every
  // row at once, which froze a slow phone for 3 seconds at that many, so it gets MEGA_ROWS: every deal posted to members
  // first, then the newest small ones. ?all=1 is the whole day, for a page that draws them a part at a time.
  const had = new Set(), once = (x) => { const k = [x.t, x.s, x.item, x.p].join("|"); return !had.has(k) && !!had.add(k); };
  const day = (Array.isArray(feed) ? feed : []).filter((x) => x && x.item && x.t && t - x.t <= 86400 && once(x)).sort((a, b) => b.t - a.t);
  const all = new URL(req.url).searchParams.get("all") === "1", small = (x) => x.ping === false;
  const deals = (all ? day.slice(0, 5000) : day.filter((x) => !small(x)).concat(day.filter(small)).slice(0, MEGA_ROWS).sort((a, b) => b.t - a.t))
    .map((x) => ({ t: x.t, item: x.item, s: x.s, p: x.p, q: x.q || 1, where: x.where || "", flip: x.flip || 0, off: x.off || 0, typ: x.typ || 0, roll: x.roll || "" }));
  return json({ world: zen ? "Zenith" : "Windia", total: day.length, deals }, 200, H);
}
const HUNT = {};
// Defaults agreed with the partner (Nov 30 2026): seen in the last hour (an older one has likely closed; this list only,
// nothing else on the site assumes it) and priced 100K or more. ?hours= and ?min= change them. Each listing adds
// "ago" (minutes since last seen), "clean" (a clean copy's typical, when the board prices the item clean), "read"
// (the middle price of copies whose stats were read, from 3 copies) and "statItem" (gloves, earrings, weapons, or
// read copies selling 5x apart). Polled every 60 seconds.
export async function scanHunt(env, world, opts) {
  opts = opts || {};
  const hours = opts.hours > 0 ? Math.min(12, opts.hours) : 1, min = opts.min >= 0 ? opts.min : 100000, now = opts.now || Math.floor(Date.now() / 1000);
  const c = HUNT[world];
  if (!c || Date.now() - c.at > 30e3 || opts.fresh) {
    let items = null;
    try {
      const r = await fetch("https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/hunt" + (world === "Zenith" ? "-zenith" : "") + ".json", { cf: { cacheTtl: 60, cacheEverything: true } });
      const j = r.ok ? await r.json() : null; items = j && Array.isArray(j.items) ? j.items : null;
    } catch (e) {}
    // a failed fetch is not an empty list (Dec 1 2026: it answered [] with 200 for 30 seconds): keep the last good
    // list, and with none yet, say the list couldn't be read
    if (!items) {
      if (!c) return new Response(JSON.stringify({ error: "hunt list unavailable, try again shortly" }), { status: 503, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Retry-After": "30", "Access-Control-Allow-Origin": "*" } });
      items = null;
    }
    // read since the pump's pass: the fast lane has the same seller, item and price with its slots and a stat
    const read = new Set();
    for (const d of ((await fastDocs(env, world).catch(() => ({ docs: [] }))).docs || [])) for (const x of d.rows || []) {
      const st = x && x.x; if (!st || st.SLOTS == null || !Object.keys(st).some((k) => k !== "SLOTS" && k !== "UP" && k[0] !== "_" && typeof st[k] === "number")) continue;
      read.add(String(x.s).toLowerCase() + "|" + x.i + "|" + Math.round(x.p / Math.max(1, x.q || 1)));
    }
    if (items) {
      items = items.filter((e) => e && !read.has(String(e.seller).toLowerCase() + "|" + e.item + "|" + e.price));
      HUNT[world] = { at: Date.now(), items };
    } else HUNT[world].at = Date.now() - 20e3;      // keep the last good list; try GitHub again in 10 seconds
  }
  const out = HUNT[world].items.filter((e) => e.price >= min && now - e.seen <= hours * 3600).map((e) => ({ seller: e.seller, channel: e.channel, room: e.room, item: e.item, price: e.price, seen: e.seen,
    ago: Math.max(0, Math.round((now - e.seen) / 60)), clean: e.clean ?? null, read: e.read ?? null, statItem: !!e.statItem }));
  return new Response(JSON.stringify(out), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=30", "Access-Control-Allow-Origin": "*" } });
}
// GET /buyer/focus: [{"name": "Work Gloves"}, ...], the names exactly as the site shows them (scrolls by success
// rate, "Gloves Attack Scroll 60%"), in the order set. [] when the list is empty. Cached a minute.
export async function buyerFocus(env) {
  const list = (await env.ACCOUNTS.get("buyer:focus", "json")) || [];
  return json((Array.isArray(list) ? list : []).map((n) => ({ name: shown(n) })), 200, { "Cache-Control": "public, max-age=60", "Access-Control-Allow-Origin": "*" });
}
// GET shows the list; POST {"names": [...]} replaces it. Each name must be an item in the item database, matched
// exactly (any case, a hyphen read as a space, or the site's "Scroll 60%" form); anything else comes back in
// "unknown" and isn't saved, so the list never holds a wrong or made-up name.
export async function buyerFocusSet(req, env) {
  if (req.method === "POST") {
    let b; try { b = await req.json(); } catch (e) { return json({ error: "send {\"names\": [...]}" }, 400); }
    const names = Array.isArray(b && b.names) ? b.names.slice(0, 200) : null;
    if (!names) return json({ error: "send {\"names\": [...]}" }, 400);
    await knownItem(env, "");
    const norm = (n) => String(n || "").toLowerCase().replace(/-/g, " ").replace(/\s+/g, " ").trim();
    const by = {}; for (const n of DBN) { by[norm(n)] = n; by[norm(shown(n))] = n; }
    const set = [], unknown = [];
    for (const n of names) { const hit = by[norm(n)]; if (hit) { if (set.indexOf(hit) < 0) set.push(hit); } else unknown.push(String(n).slice(0, 80)); }
    await env.ACCOUNTS.put("buyer:focus", JSON.stringify(set));
    return json({ set: set.map(shown), unknown });
  }
  return json({ set: ((await env.ACCOUNTS.get("buyer:focus", "json")) || []).map(shown) });
}
// Zenith's board for /price in Zenith channels: the vault's copy (roll prices and cheapest asks), the same shape
async function zenithPriceRows(env) {
  const v = await vaultJSON(env, "data/summary-zenith.json", 300).catch(() => null);
  return v && Array.isArray(v.rows) && v.rows.length ? v.rows.filter((r) => r && r.item && !/\u2026$|^scroll: |\|/i.test(r.item)) : null;
}
// ---------------------------------------------------------------- protected links (owner directive Dec 22 2026, s14)
// A link sent while its listing is still inside the members' 10-minute hold (watchlist and stat-alert DMs here, the
// #mega-deals post from the pump) names no seller and no price: it carries a random 16-character code. The code is
// 12 random bytes, so it says nothing and can't be guessed or worked back from seller names and likely prices (a hash
// of those could). /link/<code> gives the item, world and time to anyone, and the seller and price only once the listing's
// protection has ended (hold.js, the same answer every other public route gets) or to a signed-in account it doesn't apply
// to (the same isClub rule as /data/live). A code alone opens nothing. Codes made here live in KV for 30 days; the pump's
// are in the deal feed it already keeps. ask: the price asked for the whole listing, which is what hold.js knows it by (p
// may be the price each); q and x: how many, and the stats read.
export function newLinkCode() {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const linkStats = (x) => (x && typeof x === "object" ? Object.fromEntries(Object.entries(x).filter(([k, v]) => /^[A-Z_a-z]{1,12}$/.test(k) && Number.isFinite(v)).slice(0, 24)) : undefined);
export async function linkCode(env, rec) {
  const code = newLinkCode();
  await env.ACCOUNTS.put("link:" + code, JSON.stringify({ item: String(rec.item || "").slice(0, 80), w: rec.w || "Windia", s: String(rec.s || "").slice(0, 24), p: Math.round(Number(rec.p) || 0), t: Math.floor(Number(rec.t) > 1e12 ? Number(rec.t) / 1000 : Number(rec.t) || now()), sold: !!rec.sold,
    ask: Math.round(Number(rec.ask || rec.p) || 0), q: Math.max(1, Math.round(Number(rec.q) || 1)), x: linkStats(rec.x) }), { expirationTtl: 30 * DAY });
  return code;
}
const LINK_CODE = /^[A-Za-z0-9_-]{16}$/;
export async function linkOpen(req, env, code, deps) {
  const D = deps || {};
  const H = { "Cache-Control": "no-store" };
  if (!LINK_CODE.test(code || "")) return json({ error: "not found" }, 404, H);
  const ip = req.headers.get("CF-Connecting-IP") || "";
  if ((D.overLimit || overLimit)("lk:" + ip, 60, 600)) return json({ error: "slow down" }, 429, { ...H, "Retry-After": "300" });
  const rules = {}, rule = async (w) => rules[w] || (rules[w] = await (D.holdRule || holdRule)(env, w).catch(() => null) || { table: null, posts: null });
  let rec = await env.ACCOUNTS.get("link:" + code, "json").catch(() => null);
  if (!rec) {
    // the pump's #mega-deals codes: the deal feed it keeps (Windia, then Zenith)
    for (const w of ["Windia", "Zenith"]) {
      const feed = (await rule(w)).feed, d = Array.isArray(feed) ? feed.find((x) => x && x.lid === code) : null;
      if (d) { rec = { item: d.item, w, s: d.s, p: d.p, ask: d.ask || d.p, q: d.q, t: d.start || d.t, sold: false }; break; }      // start: the scan its protection began at
    }
  }
  if (!rec || !rec.item) return json({ error: "not found" }, 404, H);
  const t = Math.floor(Number(rec.t) || 0), nowS = (D.now || now)(), R = await rule(rec.w === "Zenith" ? "Zenith" : "Windia");
  const row = { s: rec.s, i: rec.item, p: rec.ask || rec.p, q: rec.q || 1, t, x: rec.x }, held = !rec.sold && isHeld(row, R.table, R.posts, nowS);
  let open = !held;
  if (held) {
    const id = await (D.sessionId || sessionId)(req, env);
    const acct = id ? await env.ACCOUNTS.get("acct:" + id, "json") : null;
    open = !!(acct && !acct.locked && await (D.isClub || isClub)(acct, env));
  }
  const out = { item: rec.item, w: rec.w || "Windia", t, sold: !!rec.sold };
  if (open) { out.s = rec.s || ""; out.p = rec.p || 0; } else { out.held = true; out.until = heldUntil(row, R.table, R.posts, nowS); }      // until: when to ask again
  return json(out, 200, H);
}
// Every bot link carries its world and a ref tag by post type and world (Nov 29 2026). A deal or sale link names the
// seller and price, so the board opens that item with that listing first and highlighted; t is when it was posted, so
// a listing still inside the 10-minute Mega Deals hold says so instead of looking gone.
export function siteLink(kind, world, o) {
  o = o || {}; const w = String(world || "Windia").toLowerCase(), e = (v, n) => encodeURIComponent(String(v == null ? "" : v).slice(0, n));
  let u = "https://maplefm.gg/";
  // o.code (Dec 22 2026, owner directive section 14): a link sent inside the members' hold carries a random code instead
  // of the seller and price; the board asks /link/<code> for them, which keeps them back until the hold ends
  if (o.item) u += "?q=" + e(o.item, 64) + (o.code ? "&L=" + o.code : (o.s ? "&s=" + e(o.s, 24) : "") + (o.p ? "&p=" + Math.round(o.p) : "")) + (o.sold ? "&k=sold" : "") + (o.t ? "&t=" + Math.floor(o.t) : "") + "&";
  else u += "?";
  return u + "w=" + w + "&ref=dc-" + kind + "-" + w;
}
// scrolls are shown by success rate, as on the board: Lesser 100%, Intermediate 60%, Greater 10%
const shown = (name) => String(name || "").replace(/ Scroll: (Lesser|Intermediate|Greater|Chaos|Superior)$/, (m, t) => " Scroll " + ({ Lesser: "100%", Intermediate: "60%", Greater: "10%", Chaos: "Chaos", Superior: "Superior" })[t]);
// exact under 10K (1,888 not 2K), then 12.5K, 790K, 1.15M, 1.2B
const meso = (n) => n > 0 && n < 10 && Math.round(n) !== n ? n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "") : n >= 999.5e6 ? (n / 1e9).toFixed(2).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") + "B" : n >= 999.5e3 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 2).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") + "M" : n >= 99.95e3 ? Math.round(n / 1e3) + "K" : n >= 9999.5 ? (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K" : Math.round(n).toLocaleString("en-US");

function findRows(rows, q, abbr) {
  q = expandQuery(String(q || "").replace(/[^\p{L}\p{N}\s%:'+.&-]/gu, " "), abbr || {});   // emoji and symbols out
  // "a", "the", or two letters no shortcut knows ("ab"): no item, rather than a guess
  if (q.replace(/[^a-z0-9]/g, "").length < 3 || FILLER.has(q)) return [];
  const qw = q.split(/[\s:]+/).filter((w) => w && !FILLER.has(w));
  const tierQ = /scroll: (lesser|intermediate|greater)$/.exec(q);
  // a typo or two in a word ("wrok", "lable", "crusadr")
  const near = (a, b) => { if (Math.abs(a.length - b.length) > 2) return false; const d = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) { let prev = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } }
    // a swap of two letters ("wrok", "lable") counts as one typo
    let swap = false; if (a.length === b.length) { const diff = []; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i); swap = diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]; }
    return swap || d[b.length] <= (a.length >= 7 ? 2 : 1); };
  const score = (r) => {
    const raw = String(r.item || "").toLowerCase(), n = shown(r.item).toLowerCase(), words = (n + " " + raw).split(/[^a-z0-9%]+/);
    if (tierQ && !raw.endsWith(": " + tierQ[1])) return 9;
    if (n === q || raw === q) return 0; if (n.startsWith(q) || raw.startsWith(q)) return 1;
    // inside the name only from the start of a word: "ab" is not Sabre, "ed 60" is not Shoes Speed, "sb" is not Crossbow
    if ((" " + n).includes(" " + q) || (" " + raw).includes(" " + q)) return 2;
    // a typed word may run past the name's word ("steelies" for Steely), but only by a few letters: "bathrobe" is not "Bat"
    const hit = (w) => words.some((x) => x.startsWith(w) || (x.length >= 3 && x.length >= w.length - 3 && w.startsWith(x)));
    // a one- or two-letter word must start a word in the name: "el" is not inside "shield"
    if (qw.every((w) => w.length < 3 ? words.some((x) => x.startsWith(w)) : n.includes(w) || raw.includes(w))) return 3;
    // each query word is the start of some word in the name, so "gloves magical" finds "Gloves Magic Attack Scroll"
    if (qw.every(hit)) return 4;
    // a typo or an extra word: most of the words still land
    const k = qw.filter(hit).length;
    // one word off is fine in a longer name ("dark crusadr chainmail"), but two words where only one lands
    // ("zakum helm", "maple claw") is a different item, not a typo
    // ...and the word that missed must still be close to a word in the name ("helmet int 60" is not a cape scroll)
    return qw.length >= 3 && k >= qw.length - 1 && qw.every((w) => hit(w) || (w.length >= 4 && words.some((x) => near(w, x)))) ? 5 : 9;
  };
  const exact = (r) => { const words = shown(r.item).toLowerCase().split(/[^a-z0-9%]+/); return qw.filter((w) => words.includes(w)).length; };
  // misread one-off names (a single listing) sort under real items
  const junk = (r) => ((r.n || 0) < 2 ? 1 : 0);
  const out = rows.map((r) => [score(r), r]).filter((x) => x[0] < 9);
  // nothing landed: allow a typo or two in each word ("wrok gloves", "nakamaky", "white lable")
  if (!out.length && qw.length) {
    for (const r of rows) {
      const words = (shown(r.item) + " " + r.item).toLowerCase().split(/[^a-z0-9%]+/).filter(Boolean);
      const k = qw.filter((w) => words.some((x) => x === w || x.startsWith(w) || (w.length >= 4 && near(w, x)))).length;
      if (k === qw.length) out.push([6, r]);
    }
  }
  return out.sort((a, b) => a[0] - b[0] || junk(a[1]) - junk(b[1]) || exact(b[1]) - exact(a[1]) ||
    // tiers of one scroll: the most traded first, so "gfa" is the 60% people mean
    (a[1].item.replace(/: \w+$/, "") === b[1].item.replace(/: \w+$/, "") ? (b[1].n || 0) - (a[1].n || 0) : 0) || a[1].item.length - b[1].item.length || (b[1].n || 0) - (a[1].n || 0)).map((x) => x[1]);
}

async function interactions(req, env) {
  const body = await req.text();
  if (!(await verifyDiscord(req, env, body))) return new Response("bad signature", { status: 401 });
  const it = JSON.parse(body);
  if (it.type === 1) return json({ type: 1 });
  if (it.type === 3 && it.data && /^fm(claim|usual):/.test(String(it.data.custom_id || ""))) return json(await earnInteraction(env, it));
  if ((it.type === 3 || it.type === 5) && it.data && /^fmname:/.test(String(it.data.custom_id || ""))) return json(await kofiNamePress(env, it));
  if (it.type === 2 && it.data && it.data.name === "crew") return json(await crewCommand(env, it));
  const opt = ((it.data && it.data.options) || []).find((o) => o.name === "item");
  const q = opt ? String(opt.value || "") : "";
  if (it.type === 4 && it.data && it.data.name === "build") return json(await buildChoices(it));
  if (it.type === 4) {                                   // autocomplete: the closest item names
    const rows = await mkRows(env), ab = await abbrMap();
    // nothing typed yet: the busiest items, so the list shows as soon as the box opens
    let pick = q.trim() ? findRows(rows, q, ab) : rows.filter((r) => (r.n || 0) >= 2).sort((a, b) => (b.vol || b.n || 0) - (a.vol || a.n || 0));
    if (!pick.length && /\s\d{1,2}$/.test(q.trim())) pick = findRows(rows, q.trim().replace(/\s+\d{1,2}$/, ""), ab);   // "gfa 6" on the way to "gfa 60"
    return json({ type: 8, data: { choices: pick.slice(0, 25).map((r) => ({ name: shown(r.item).slice(0, 100), value: r.item.slice(0, 100) })) } });
  }
  if (it.type === 2 && it.data && (it.data.name === "market" || it.data.name === "sell"))
    return json(await marketCommand(env, it, Object.assign(mkCtx(env), { rows: await mkRows(env), abbr: await abbrMap() })));
  if (it.type === 2 && it.data && it.data.name === "build") {
    const counted = logHit(env, "#dbuild", String(it.guild_id || "dm"), "", "dc:" + String((it.member && it.member.user && it.member.user.id) || (it.user && it.user.id) || "")).catch(() => {});
    const [built] = await Promise.all([discordBuild(it), counted]);   // the count lands before the reply ends the request
    return json(built);
  }
  if (it.type === 2 && it.data && it.data.name === "price") {
    const counted = logHit(env, "#dprice", String(it.guild_id || "dm"), "", "dc:" + String((it.member && it.member.user && it.member.user.id) || (it.user && it.user.id) || "")).catch(() => {});
    const W = await worldIds(env).catch(() => null), roles = (it.member && it.member.roles) || [];
    const world = channelWorld(W, it.channel_id, it.channel && it.channel.parent_id) || (memberWorlds(W, roles).length === 1 ? memberWorlds(W, roles)[0] : "Windia");
    const [priced] = await Promise.all([discordPrice(env, q, world), counted]);
    return json(priced);
  }
  return json({ type: 4, data: { content: "Unknown command", flags: 64 } });
}

// ---------------------------------------------------------------- /build: a build guide at one level
// builds/discord.json is written from the guide pages themselves (builds/tools/discordbuilds.py), so the bot and the site
// always say the same thing. Cached an hour, like the shortcut list.
let BUILDS = null, BUILDS_AT = 0;
async function buildData() {
  if (BUILDS && Date.now() - BUILDS_AT < 3600e3) return BUILDS;
  const r = await fetch("https://maplefm.gg/builds/discord.json", { cf: { cacheTtl: 3600, cacheEverything: true } }).catch(() => null);
  const d = r && r.ok ? await r.json().catch(() => null) : null;
  if (d && d.builds) { BUILDS = d.builds; BUILDS_AT = Date.now(); }
  return BUILDS || {};
}
const buildKey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
function findBuild(B, q) {
  const k = buildKey(q);
  if (!k) return null;
  if (B[q]) return q;
  return Object.keys(B).find((s) => buildKey(s) === k || buildKey(B[s].name) === k) ||
    Object.keys(B).find((s) => buildKey(B[s].name).includes(k) || buildKey(s).includes(k)) || null;
}
async function buildChoices(it) {
  const B = await buildData(), f = ((it.data.options || []).find((o) => o.focused) || {}).value || "";
  const k = buildKey(f);
  const list = Object.keys(B).filter((s) => !k || buildKey(B[s].name).includes(k) || buildKey(s).includes(k));
  return { type: 8, data: { choices: list.slice(0, 25).map((s) => ({ name: B[s].name, value: s })) } };
}
async function discordBuild(it) {
  const B = await buildData(), opts = it.data.options || [];
  const q = String((opts.find((o) => o.name === "build") || {}).value || ""), slug = findBuild(B, q);
  const names = Object.values(B).map((b) => b.name).join(" · ");
  if (!slug) return { type: 4, data: { content: "No guide for " + (q || "that") + " yet. Guides so far: " + names + ". All builds: https://maplefm.gg/builds/", flags: 64 } };
  const b = B[slug], cap = b.cap || 70;
  const lvOpt = opts.find((o) => o.name === "level"), want = lvOpt ? Number(lvOpt.value) : cap;
  if (want > cap) return { type: 4, data: { content: cap < 70 && b.next && b.next.length
    ? b.name + " stops at " + cap + ", the 2nd job advance. For later levels pick your 2nd job guide in /build: " + b.next.join(" · ") + "."
    : b.name + " guides stop at " + cap + ": 3rd job isn't in Classic World yet. Try a level from 1 to " + cap + ".", flags: 64 } };
  const L = Math.max(1, Math.min(cap, Math.round(want) || cap)), x = b.levels[String(L)];
  if (!x) return { type: 4, data: { content: "Couldn't read that level of the " + b.name + " guide. The full guide: " + b.url, flags: 64 } };
  const K = ["STR", "DEX", "INT", "LUK"];
  const stats = x.s.map((v, i) => "**" + K[i] + "** " + v).join(" · ");
  const skills = x.have.length ? x.have.map(([n, v]) => n + " " + v).join(", ") + (x.spare ? "\n" + x.spare + " SP spare" + (L === cap && cap >= 70 ? ", save for 3rd job" : "") : "")
    : (L < 10 ? "No skills before the job advance at 10." : "None yet.");
  const sp = [x.note ? "**" + x.note + "**" : "", x.put.map(([n, v]) => n + " +" + v).join(", "), x.gone.length ? "Taken out: " + x.gone.map(([n, v]) => n + " " + v).join(", ") : ""]
    .filter(Boolean).join("\n") || (L < 10 ? "No SP before 10." : "Nothing new this level.");
  const fields = [{ name: "AP this level", value: x.ap, inline: true }, { name: "SP this level", value: sp.slice(0, 1024), inline: true },
    { name: "Skills at " + L, value: skills.slice(0, 1024) }];
  if (x.w || x.next) fields.push({ name: "Weapon", value: (x.w ? x.w[0] : "None yet") + (x.next ? "\nNext: " + x.next[0] + " at " + x.next[1] : ""), inline: true });
  return { type: 4, data: { embeds: [{ title: b.name + " at level " + L, url: b.url + "#lv" + L, color: 0xf2c14e, description: stats,
    fields, footer: { text: "Club FM build guide · stats and skills by level, 1 to " + cap + " · maplefm.gg/builds" } }] } };
}

// A price the board states as a fact: 3+ sales, nothing flagged, not rough, not a lead (same rule as the site and the
// Discord posts). Anything else answers with the range it was seen at, never one number.
function firmRow(r) {
  return !!r && r.kind === "sale" && !!r.typ && !r.check && r.conf !== "lead" && (r.salesN || 0) >= 3 &&
    !(Array.isArray(r.flags) && r.flags.some((f) => /^Rough price/.test(String(f))));
}
function roughLine(r, money) {
  const n = r.kind === "sale" && !/^ask/.test(r.basis || "") ? (r.salesN || 0) + " sales" : "asking prices";
  return r.lo && r.hi && meso(r.lo) !== meso(r.hi) ? "no sure price yet, seen " + meso(r.lo) + " to " + money(r.hi) + " (" + n + ")" : "no sure price yet (" + n + ")";
}

// /price in Discord: the embed for one item, with the roll's own sales when a roll is asked for
export async function discordPrice(env, q, world) {
  world = world === "Zenith" ? "Zenith" : "Windia";
  const C = " " + await coinE(env), mz = (n) => meso(n) + C;   // every amount carries the meso coin
  const ab = await abbrMap(), sr = splitRoll(q);
  // asked in a Zenith channel (or by a Zenith-only member): Zenith's prices, or Windia's said plainly when Zenith has none
  let rows = world === "Zenith" ? await zenithPriceRows(env) : null, fromW = world;
  if (rows && !findRows(rows, sr.roll && SLOT_ONLY.test(sr.q.trim()) && !sr.plus ? q : sr.q, ab).length) rows = null;
  if (!rows) { rows = await summaryRows(env); fromW = "Windia"; }
  // the same checks as !price: a bare slot word is a scroll search, and a real item nobody sold lately says so
  if (sr.roll && SLOT_ONLY.test(sr.q.trim()) && !sr.plus) { sr.q = q; sr.roll = ""; }
  else if (sr.roll && SLOT_ONLY.test(sr.q.trim())) return ({ type: 4, data: { content: "Which " + sr.q.trim().toLowerCase() + "? Try `/price emerald earrings " + (sr.g || 5) + " " + (sr.stat || "int").toLowerCase() + "`", flags: 64 } });
  const hits = findRows(rows, sr.q, ab);
  const kn = await knownItem(env, expandQuery(sr.q, ab));
  if (kn && (!hits.length || hits[0].item.toLowerCase() !== kn.toLowerCase())) return ({ type: 4, data: { content: "**" + shown(kn) + "**: no sales caught in the last few days, so no price yet. Star it on https://maplefm.gg to get told when one shows up.", flags: 64 } });
  if (!hits.length) return ({ type: 4, data: { content: "No listings for **" + q.slice(0, 60) + "** in the last few days. Try a shorter name, or check https://maplefm.gg", flags: 64 } });
  const r = hits[0], rawG = sr.g;
  const link = siteLink("price", world) + "#item=" + encodeURIComponent(r.item);
  const lines = [];
  if (world === "Zenith" && fromW !== "Zenith") lines.push("_No Zenith price for this yet. These are Windia's prices._");
  // equips: the grades from the item card's price ladder in place of one typical that mixes clean and scrolled copies
  const ladL = Array.isArray(r.lad) && Array.isArray(r.lad[0]) ? (r.lad[0][1] || []).filter((g) => g[1] === "sold" || g[1] === "asking") : [];
  const ladRange = (g) => (meso(g[2]) === meso(g[3]) ? mz(g[2]) : meso(g[2]) + " to " + mz(g[3])) + (g[1] === "sold" ? "  from " + g[5] + " sales" : "  asking, " + g[6] + " listed");
  if (ladL.length && !sr.roll) {
    ladL.slice(0, 6).forEach((g) => lines.push((g[7] ? "**" : "") + g[0] + ": " + ladRange(g) + (g[7] ? "**" : "")));
    if (r.lad.length > 1) lines.push("Also priced by " + r.lad.slice(1, 5).map((x) => x[0]).join(", ") + " on the [item's card](" + link + ")");
  }
  else if (r.typ && !firmRow(r)) lines.push("**" + roughLine(r, mz).replace(/^no/, "No") + "**");
  else if (r.typ) lines.push("**" + (r.v2p || (r.v2 && r.v2.live) ? "Sells for" : "Typical") + ": " + meso(r.typ) + "**" + C + (r.lo && r.hi ? "  (" + meso(r.lo) + " to " + mz(r.hi) + ")" : "") + (r.kind === "sale" && !/^ask/.test(r.basis || "") ? "  from " + (r.salesN || 0) + " watched sales" : "  from asking prices"));
  if (r.best) lines.push("Cheapest ask now: " + mz(r.best) + "" + (r.deal >= 0.1 && firmRow(r) ? "  (" + Math.round(r.deal * 100) + "% under typical)" : ""));
  // where to find it: the seller, channel and room of that cheapest listing, when they were read
  if (r.best && r.bestS && r.bestW) lines.push("Where: " + String(r.bestS).replace(/[*_`~|<>@]/g, "").slice(0, 20) + " · " + String(r.bestW).replace(/[*_`~|<>@]/g, "").slice(0, 40) + (r.bestT > 0 ? " · <t:" + Math.floor(r.bestT / 1000) + ":R>" : ""));
  // mv[0] is the last 24 hours against the 24 before; daily is the typical per day, so the week comes from its ends
  const d = Array.isArray(r.daily) ? r.daily.filter((x) => x && x[1] > 0) : [];
  const wk = d.length >= 3 ? d[d.length - 1][1] / d[0][1] - 1 : null;
  if (!firmRow(r)) { /* a price the board isn't sure of has no move worth stating */ }
  else if (Array.isArray(r.mv) && typeof r.mv[0] === "number" && Math.abs(r.mv[0]) >= 0.03) lines.push((r.mv[0] > 0 ? "Up " : "Down ") + Math.round(Math.abs(r.mv[0]) * 100) + "% in 24h");
  else if (wk != null && Math.abs(wk) >= 0.03) lines.push((wk > 0 ? "Up " : "Down ") + Math.round(Math.abs(wk) * 100) + "% over " + d.length + " days");
  // "2 crit" on a 1 crit pair is the total: the grade is +1 (the same reading as !price and the site's search)
  if (sr.roll && sr.g != null && /^CRIT/.test(sr.stat || "") && !sr.plus) {
    await knownItem(env, "");
    const bc = DBS[String(r.item).toLowerCase()] || {};
    if (!bc[sr.stat] && bc[sr.stat === "CRIT" ? "CRITDMG" : "CRIT"]) sr.stat = sr.stat === "CRIT" ? "CRITDMG" : "CRIT";
    const v0 = parseInt(sr.g, 10), b0c = bc[sr.stat] || 0; if (b0c && v0 >= b0c) { sr.g = String(v0 - b0c); sr.plus = true; }
  }
  const lgD = sr.roll ? ladderGrade(r, sr, rawG) : null;
  if (lgD) { lines.unshift("**" + lgD.g[0] + ": " + ladRange(lgD.g) + "**"); }
  else if (sr.roll && sr.g != null) {
    // the exact roll and scroll state: "work gloves clean 2 crit" is a clean pair with crit rate 1 above base
    await knownItem(env, "");
    const b0 = DBS[String(r.item).toLowerCase()] || {};
    if (/^CRIT/.test(sr.stat || "")) {
      if (!b0[sr.stat] && b0[sr.stat === "CRIT" ? "CRITDMG" : "CRIT"]) sr.stat = sr.stat === "CRIT" ? "CRITDMG" : "CRIT";
      const v = parseInt(sr.g, 10), bs = b0[sr.stat] || 0; if (!sr.plus && bs && v >= bs) sr.g = String(v - bs);
    }
    if ((sr.stat === "ATT" || sr.stat === "MATT") && b0[sr.stat]) { const v = parseInt(sr.g, 10); if (v >= 15 && v >= b0[sr.stat] - 15) sr.g = String(v - b0[sr.stat]); }
    const rq = rollQuote(r, sr), rl = rq.label.charAt(0).toUpperCase() + rq.label.slice(1);
    if (/^CRIT/.test(sr.stat || "") && !b0.CRIT && !b0.CRITDMG) lines.push(shown(r.item) + " has no crit line of its own, so crit on one only comes from scrolls.");
    if (rq.sale) lines.push("**" + rl + ": " + meso(rq.sale.p) + "**" + C + " from " + rq.sale.n + " sales" + (rq.saleRoll || "") + (rq.sale.su > 0 ? " (" + slotsTxt(rq.sale.su) + ")" : "") + (rq.ask ? " · cheapest up now " + mz(rq.ask.pr) + (rq.askRoll || "") : ""));
    else if (rq.ask) lines.push("**" + rl + "**: no sales caught yet · cheapest up now " + mz(rq.ask.pr) + (rq.askRoll || ""));
    else lines.push(rl + ": no sales caught at that roll lately.");
    if (!rq.sale && rq.near.length) lines.push("Closest rolls that sold: " + rq.near.map((x) => x.label + " **" + meso(x.p) + "**" + C + " (" + x.n + " sales)").join(" · "));
    if (!rq.sale) lines.push("Every roll's price is on the [item's card](" + link + ")");
  } else if (r.rk && r.equip && !ladL.length) lines.push((firmRow(r) ? "Typical is for clean copies. " : "") + "Rolls are priced by **" + statLabel(r.rk) + "** on the [item's card](" + link + ")");
  lines.push(r.n + " listings seen" + (r.cat ? " · " + r.cat : "") + " · [open on the board](" + link + ")");
  const more = hits.slice(1, 4).map((h) => shown(h.item)).join(", ");
  return ({ type: 4, data: { embeds: [{ title: shown(r.item) + (fromW === "Zenith" ? " · Zenith" : ""), description: lines.join("\n"), url: link, color: 0x5b4bdb, footer: { text: (more ? "Also matched: " + more + " · " : "") + "Club FM, priced by watched sales · add /price: maplefm.gg/bot" } }] } });
}

// ---------------------------------------------------------------- !price for Twitch chat
// Plain text for chat bots (Nightbot, StreamElements, Fossabot): one line under 400 characters.
// Nightbot: !commands add !price $(urlfetch https://api.maplefm.gg/chat/price?q=$(querystring))
async function chatPrice(req, env, url) {
  const ip = req.headers.get("CF-Connecting-IP") || "";
  const txt = (t) => new Response(t.slice(0, 390), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
  if (overLimit("cp:" + ip, 120, 60) || await edgeOver(env, "cp:" + ip)) return txt("Club FM: slow down a little, try again in a minute.");
  // Nightbot says which channel asked (Nightbot-Channel: name=...&provider=twitch...), StreamElements doesn't
  // Fossabot too (x-fossabot-channellogin). With neither, the caller's own program name, so a drop in use can be traced
  // (8,794 answers to Dec 7 2026 all had a blank caller)
  let chan = ""; try { chan = new URLSearchParams(req.headers.get("Nightbot-Channel") || "").get("name") || ""; } catch (e) {}
  chan = chan || req.headers.get("x-fossabot-channellogin") || "";
  if (!chan) { const ua = req.headers.get("User-Agent") || ""; chan = "via:" + (/mozilla/i.test(ua) ? "browser" : (/^[\w.-]+/.exec(ua) || ["unknown"])[0]); }
  // counted together with the answer: a write left running after the reply can be cut off before it lands
  const about = {}, [line] = await Promise.all([priceLine(env, String(url.searchParams.get("q") || ""), about), logHit(env, "!price", chan.toLowerCase().slice(0, 40), "", ip).catch(() => {})]);
  await countAsked(env, about.item);
  return txt(line);
}
// "5 att wg", "work gloves +3 att": the roll comes off before the name is matched, and the answer points at the
// board's price-by-attack table for that item
// Stat words a player might use for a roll, and the label the answer shows
const ROLL_STATS = [
  [/^(magic ?attack|m\.? ?att(ack)?|matt|matk|ma)$/i, "MATT"], [/^(w\.? ?att(ack)?|watk|watt|attack|attk|atk|att|a)$/i, "ATT"],
  [/^(str|strength)$/i, "STR"], [/^(dex|dexterity)$/i, "DEX"], [/^(int|intelligence|intel)$/i, "INT"], [/^(luk|luck|lk)$/i, "LUK"],
  [/^(acc|accuracy)$/i, "ACC"], [/^(avoid|avoidability|avo|eva)$/i, "AVOID"], [/^(speed|spd)$/i, "SPEED"], [/^(jump|jmp)$/i, "JUMP"],
  [/^(hp|maxhp)$/i, "HP"], [/^(mp|maxmp)$/i, "MP"], [/^(wdef|w\.?def|def)$/i, "WDEF"], [/^(mdef|m\.?def)$/i, "MDEF"],
  [/^(crit ?rate|cr|crit)$/i, "CRIT"], [/^(crit ?dmg|crit ?damage|cd|cdmg)$/i, "CRITDMG"]];
// how a roll's stat reads in a reply: "+1 crit damage", "+6 LUK"
const STAT_LABEL = { ATT: "ATT", MATT: "MATT", STR: "STR", DEX: "DEX", INT: "INT", LUK: "LUK", HP: "HP", MP: "MP", ACC: "Accuracy", AVOID: "Avoidability", SPEED: "Speed", JUMP: "Jump",
  WDEF: "Weapon Defense", MDEF: "Magic Defense", CRIT: "Crit Rate", CRITDMG: "Crit Damage", TOTAL: "total stats" };
const statLabel = (k) => STAT_LABEL[k] || k || "";
// Roll prices in the members' summary. rt: sold typical per "roll|slots used|stat|moves" ([price, sales]), where moves
// is every paid-for stat that moved, "CRIT+1" or "ATT+1.CRIT+1" ("" is base). ra: cheapest listed per
// "roll|stat|moves|slots used". Older summaries stop after the stat or the slots. rk is the stat most rolls are about.
function parseMoves(t) { const o = {}; for (const c of String(t || "").split(".")) { const m = /^([A-Z]+)([+-]\d+)$/.exec(c); if (m) o[m[1]] = Number(m[2]); } return o; }
function movesLabel(o, su) { const ks = Object.keys(o || {}).filter((k) => o[k]); return ks.length ? ks.map((k) => (o[k] > 0 ? "+" : "") + o[k] + " " + statLabel(k)).join(", ") : su > 0 ? "no gain" : "base"; }
const slotsTxt = (n) => n + (n === 1 ? " slot" : " slots") + " used";
function rollEntries(r) {
  const out = [];
  for (const [key, v] of Object.entries((r && r.rt) || {})) {
    if (!Array.isArray(v)) continue;
    const [a, b, c, d] = key.split("|"), g = Number(a);
    out.push({ g, su: Number(b) || 0, k: c || "", mv: d !== undefined ? parseMoves(d) : (g && c ? { [c]: g } : {}), p: v[0], n: v[1] });
  }
  return out;
}
function askEntries(r) {
  const out = [];
  for (const [key, pr] of Object.entries((r && r.ra) || {})) {
    const [a, c, d, e] = String(key).split("|"), g = Number(a);
    out.push({ g, k: c || "", mv: d !== undefined ? parseMoves(d) : (g && c ? { [c]: g } : {}), su: e === undefined || e === "" ? null : Number(e), pr });
  }
  return out;
}
function rollSales(r, g, stat) { return rollEntries(r).filter((x) => x.g === Number(g) && (!stat || !x.k || x.k === stat)).sort((x, y) => (x.su > 0) - (y.su > 0) || y.n - x.n); }
function rollAsks(r, stat) { return askEntries(r).filter((x) => !stat || !x.k || x.k === stat); }
// What a roll goes for. sr: { g, stat, clean }. With a stat, the match is that stat moved by g and nothing else
// ("+1 crit": crit rate +1, attack at base); clean means no scrolls used. Without a stat, the item's usual roll stat.
// No sale of that exact roll: the closest rolls that did sell, same scroll state, are returned as near.
function rollQuote(r, sr) {
  const g = parseInt(sr.g, 10), clean = !!sr.clean, stat = sr.stat || (g ? "" : "");
  const same = (mv) => {
    const ks = Object.keys(mv).filter((k) => mv[k]);
    if (!g) return ks.length === 0;
    if (stat) return ks.length === 1 && (sr.ge ? mv[stat] >= g : mv[stat] === g);
    return ks.length >= 1 && ks.some((k) => mv[k] === g) && (!r.rk || mv[r.rk] === g || ks.length === 1);
  };
  const okSu = (su) => !clean || su === 0;
  const sales = rollEntries(r).filter((x) => okSu(x.su) && same(x.mv)).sort((x, y) => (x.su > 0) - (y.su > 0) || y.n - x.n);
  const asks = askEntries(r).filter((x) => (!clean || x.su === 0 || x.su == null) && same(x.mv)).sort((x, y) => x.pr - y.pr);
  const sale = sales[0] || null, ask = asks[0] || null;
  const mv0 = sale ? sale.mv : ask ? ask.mv : stat ? { [stat]: g } : {};
  const label = (clean || (sale && sale.su === 0) ? "clean, " : "") + (g && !stat && !sale && !ask ? "+" + g : g || stat ? movesLabel(mv0) : "base");
  let near = [];
  if (!sale) {
    const want = stat ? { [stat]: g } : mv0, dist = (mv) => { const ks = new Set([...Object.keys(mv), ...Object.keys(want)]); let d = 0; for (const k of ks) d += Math.abs((mv[k] || 0) - (want[k] || 0)); return d; };
    const pool = rollEntries(r).filter((x) => (clean ? x.su === 0 : true) && (!stat || Object.keys(x.mv).length === 0 || x.mv[stat] != null));
    const withStat = stat ? pool.filter((x) => x.mv[stat] != null) : [];
    near = (withStat.length ? withStat : pool)
      .sort((x, y) => dist(x.mv) - dist(y.mv) || (x.su > 0) - (y.su > 0) || y.n - x.n).slice(0, 2)
      .map((x) => ({ label: (x.su === 0 ? "clean, " : "") + movesLabel(x.mv, x.su) + (x.su > 0 ? " (" + slotsTxt(x.su) + ")" : ""), p: x.p, n: x.n }));
  }
  // "5+ att" names what was asked; the copy found may be +6, so its own roll goes on the price line (rollOf)
  const geLabel = (clean ? "clean, " : "") + (stat ? movesLabel({ [stat]: g }) : "+" + g);
  const rollOf = (x) => x && sr.ge && movesLabel(x.mv) !== movesLabel({ [stat]: g }) ? " (" + movesLabel(x.mv) + ")" : "";
  return { label: sr.ge ? geLabel + " or more" : label, sale, ask, near, saleRoll: rollOf(sale), askRoll: rollOf(ask) };
}
const ROLL_WORD = "(crit ?damage|crit ?dmg|crit ?rate|cdmg|crit|magic ?attack|m\\.? ?att(?:ack)?|matt|matk|w\\.? ?att(?:ack)?|watk|watt|attack|attk|atk|att|str|strength|dex|dexterity|int|intelligence|intel|luk|luck|acc|accuracy|avoid|avoidability|speed|spd|jump|jmp|hp|mp|w\\.?def|m\\.?def|wdef|mdef|def)";
// "7 att wg", "wg 7 attack", "bandana +3 str", "luk 5 earring" (with +), "clean wg", "7a wg": the roll comes off the
// front so the rest can name the item. Anything with scroll or % stays a scroll search.
function splitRoll(q0) {
  if (/scroll|%/i.test(q0)) return { q: q0, roll: "" };
  // "clean 2 crit work gloves": clean means no scrolls used, and the rest is the roll
  const cm = /(^|\s)(clean|stock|unscrolled)(?=\s|$)/i.exec(q0);
  const q = cm ? q0.replace(cm[0], " ").replace(/\s+/g, " ").trim() : q0;
  const sr = splitRoll0(q);
  if (cm) { if (sr.roll) { sr.clean = true; sr.roll = "clean " + sr.roll; return sr; } return q ? { q, roll: "clean", g: "0", stat: "", plus: true, clean: true } : { q: q0, roll: "" }; }
  return sr;
}
function splitRoll0(q) {
  const lab = (w) => { for (const [re, l] of ROLL_STATS) if (re.test(String(w).trim())) return l; return ""; };
  const tidy = (m) => q.replace(m, " ").replace(/\s+/g, " ").trim();
  // "5+ att" or "5 or more att": that total or higher, the same as the site's search
  let m = new RegExp("(^|\\s)\\+?(\\d{1,2})(\\+|\\s?or more)?\\s*" + ROLL_WORD + "(?=\\s|$)", "i").exec(q);
  if (m) { const rest = tidy(m[0]); const ge = !!m[3]; return rest ? { q: rest, roll: m[2] + (ge ? "+" : "") + " " + statLabel(lab(m[4])), g: m[2], stat: lab(m[4]), plus: /^\s*\+/.test(m[0].replace(/^\s+/, " ")) && !ge, ge } : { q, roll: "" }; }
  m = new RegExp("(^|\\s)" + ROLL_WORD + "\\s*\\+(\\d{1,2})(?=\\s|$)", "i").exec(q);
  if (m) { const rest = tidy(m[0]); return rest ? { q: rest, roll: m[3] + " " + statLabel(lab(m[2])), g: m[3], stat: lab(m[2]), plus: true } : { q, roll: "" }; }
  m = /(^|\s)(\d{1,2})a(?=\s|$)/i.exec(q);                       // "7a wg"
  if (m) { const rest = tidy(m[0]); if (rest) return { q: rest, roll: m[2] + " ATT", g: m[2], stat: "ATT" }; }
  m = /(^|\s)\+(\d{1,2})(?=\s|$)/.exec(q);                       // "nakamaki +3": the item's main stat
  if (m) { const rest = tidy(m[0]); if (rest) return { q: rest, roll: "+" + m[2], g: m[2], stat: "", plus: true }; }
  m = /(^|\s)(clean|stock|unscrolled|base)(?=\s|$)/i.exec(q);     // "clean wg": no scroll taken
  if (m) { const rest = tidy(m[0]); if (rest) return { q: rest, roll: "clean", g: "0", stat: "", plus: true }; }
  return { q, roll: "" };
}
// Words that only name an equip slot: "10 int earring" is the scroll, "emerald earrings 5 int" is a roll
const SLOT_ONLY = /^(the |a |an )?(earrings?|ear|hat|helm|helmet|cap|gloves?|glove|cape|capes|shoes?|boots?|top|tops|topwear|bottom|bottoms|pants|overall|ova|ovr|shield|weapon|wep|claw|bow|crossbow|xbow|cbow|dagger|spear|polearm|pole|wand|staff|sword|axe|blunt|bw|ohs|ths|1h|2h|1hs|2hs|1ha|2ha|1hbw|2hbw|knuckle|gun|face|eye|accessory|ring|pendant|belt)$/i;
// A typed roll on the item's price ladder (summary row lad), matched the way the board's search matches it:
// "wg 4 att" is the +4 ATT grade, "wg 1 crit" the clean +1 crit rate grade, "clean wg" Clean, "steel avarice 28 att"
// Clean 28 ATT. Grades without a price are passed over, so the exact-roll answer below still covers them.
const LAD_STAT = { CRIT: ["crit rate", "crit damage"], CRITDMG: ["crit damage", "crit rate"] };
function ladderGrade(r, sr, rawG) {
  if (!r || !Array.isArray(r.lad) || sr.ge) return null;   // "or more" spans grades: the roll quote below answers it
  // weapons are graded by the total ("Clean 28 ATT"); every other grade by the gain over base ("Clean, +1 crit rate"),
  // which is sr.g once a total like "2 crit" on a 1 crit pair has been turned into +1
  const v = parseInt(rawG, 10), gv = parseInt(sr.g, 10), want = (LAD_STAT[sr.stat] || [sr.stat ? statLabel(sr.stat) : ""]).map((x) => String(x).toLowerCase());
  const priced = (g) => g[1] === "sold" || g[1] === "asking";
  for (const lab of want) {
    for (const sv of r.lad) {
      for (const g of sv[1] || []) {
        const name = String(g[0]), lo = name.toLowerCase();
        if (!priced(g)) continue;
        // "clean wg", and a total that is just the item's base ("1 crit wg", "emerald earrings 2 crit"): the Clean grade
        if (name === "Clean" && ((sr.clean && !sr.stat && !v) || (sr.stat && v > 0 && gv === 0))) return { g };
        let m = /^(clean|scrolled) (\d+) (m?att)( or more| or less)?$/.exec(lo);
        if (m && lab && m[3] === lab.toLowerCase() && (!sr.clean || m[1] === "clean") && (+m[2] === v || (m[4] === " or more" && v >= +m[2]) || (m[4] === " or less" && v <= +m[2]))) return { g };
        m = /^clean, \+(\d+) (.+)$/.exec(lo);
        if (m && lab && m[2] === lab && +m[1] === gv) return { g };
        m = /^\+(\d+) (.+?)( or more)?$/.exec(lo);
        if (m && lab && !sr.clean && m[2] === lab && (+m[1] === gv || (m[3] && gv >= +m[1]))) return { g };
      }
    }
  }
  return null;
}
// seen, when given, is told which item the answer is about
async function priceLine(env, raw, seen) {
  seen = seen || {};
  let q = String(raw || "");
  // the query arrives decoded already; decode again only when it still looks encoded ("work%20gloves")
  if (/%[0-9a-f]{2}/i.test(q) && !/%25/i.test(q) && !/\s/.test(q)) { try { q = decodeURIComponent(q); } catch (e) {} }
  q = q.replace(/[\u0000-\u001f\u200b-\u200d\ufeff]/g, " ").replace(/^!?(price|pc|fm)\s*/i, "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!q) return "Usage: !price item name, like !price work gloves or !price claw 60. Prices from real FM sales at maplefm.gg";
  const full = q, rows = await summaryRows(env), ab = await abbrMap();
  let sr = splitRoll(q), hits;
  const rawG = sr.g;   // the number as typed: grades on the site read "+1 crit rate" and "Clean 28 ATT" the same way
  if (sr.roll) {
    hits = findRows(rows, sr.q, ab);
    const isEquip = (r) => r && (r.equip || /^(weapons|equips)$/i.test(r.cat || "")) && !/scroll/i.test(r.item);
    // a bare slot word ("10 int earring", "gloves 10 att") is a scroll search; "+5 int earring" needs an item name
    if (SLOT_ONLY.test(sr.q.trim()) && !sr.plus) { sr = { q: full, roll: "" }; }
    else if (SLOT_ONLY.test(sr.q.trim())) return "Which " + sr.q.trim().toLowerCase() + "? Try !price emerald earrings " + (sr.g || 5) + " " + (sr.stat || "int").toLowerCase() + ", or check maplefm.gg";
    else if (!hits.length) {
      // a real equip nobody has sold lately: say so for the item, not "no listings for red markers 2 att"
      const kn = await knownItem(env, expandQuery(sr.q, ab));
      if (kn) return shown(kn) + " " + sr.roll + ": no sales caught lately, so no price yet. Star it on maplefm.gg to get told when one shows up.";
      sr = { q: full, roll: "" };
    }
    else if (!isEquip(hits[0])) sr = { q: full, roll: "" };
    // "crit" is whichever crit line the item has; "2 crit" on 1 crit gloves is the total, so +1
    if (sr.roll && hits.length && /^CRIT/.test(sr.stat || "")) {
      await knownItem(env, "");
      const b0 = DBS[String(hits[0].item).toLowerCase()] || {};
      if (!b0[sr.stat] && b0[sr.stat === "CRIT" ? "CRITDMG" : "CRIT"]) sr.stat = sr.stat === "CRIT" ? "CRITDMG" : "CRIT";
      const v = parseInt(sr.g, 10), bs = b0[sr.stat] || 0;
      if (!sr.plus && bs && v >= bs) sr.g = String(v - bs);
      sr.roll = (sr.clean ? "clean " : "") + (sr.plus || !bs ? "+" + sr.g : v) + " " + statLabel(sr.stat);
    }
    // weapons are listed by total attack: "nakamaki 60 att" is base 57 plus 3
    if (sr.roll && hits.length && (sr.stat === "ATT" || sr.stat === "MATT")) {
      await knownItem(env, "");
      const base = (DBS[String(hits[0].item).toLowerCase()] || {})[sr.stat];
      const v = parseInt(sr.g, 10);
      if (base && v >= 15 && v >= base - 15) { sr.g = String(v - base); sr.roll = v + " " + sr.stat + " (" + (v - base >= 0 ? "+" : "") + (v - base) + ")"; }
    }
  }
  q = sr.q;
  if (!sr.roll) hits = findRows(rows, q, ab);
  if (hits.length && sr.roll) {
    seen.item = hits[0].item;
    // the item card's price ladder first, read the way the site's search reads it, so chat and the card agree
    const lg = ladderGrade(hits[0], sr, rawG);
    if (lg) {
      const slugG = shown(hits[0].item).toLowerCase().replace(/%/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      const g0 = lg.g, price = g0[1] === "sold" || g0[1] === "asking" ? (meso(g0[2]) === meso(g0[3]) ? meso(g0[2]) : meso(g0[2]) + " to " + meso(g0[3])) + (g0[1] === "sold" ? " from " + g0[5] + " sales" : " asking, " + g0[6] + " listed") : "not enough sales yet";
      return (shown(hits[0].item) + " " + g0[0].replace(/^Clean, /, "clean ").replace(/^Clean$/, "clean").replace(/^Slots used, no gain$/, "no gain") + ": " + price + " · maplefm.gg/c/" + slugG).slice(0, 390);
    }
    const r0 = hits[0], g = String(parseInt(sr.g, 10)), slug0 = shown(r0.item).toLowerCase().replace(/%/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    // the exact roll (every paid-for stat that moved) and scroll state; without a sale, the closest rolls that sold
    const rq = rollQuote(r0, sr), b00 = DBS[String(r0.item).toLowerCase()] || {};
    const head = shown(r0.item) + " " + rq.label + ":" + (/^CRIT/.test(sr.stat || "") && !b00.CRIT && !b00.CRITDMG ? " (it has no crit line of its own, so crit only comes from scrolls)" : "");
    if (rq.sale || rq.ask) {
      const b1 = [head];
      if (rq.sale) b1.push("typical " + meso(rq.sale.p) + " from " + rq.sale.n + " sales" + (rq.saleRoll || "") + (rq.sale.su > 0 ? " (" + slotsTxt(rq.sale.su) + ")" : ""));
      if (rq.ask) b1.push((rq.sale ? "· " : "") + "cheapest up now " + meso(rq.ask.pr) + (rq.askRoll || ""));
      if (!rq.sale && rq.near.length) b1.push("· no sales of this exact roll yet, closest: " + rq.near.map((x) => x.label + " " + meso(x.p)).join(", "));
      b1.push("· maplefm.gg/c/" + slug0);
      return b1.join(" ").slice(0, 390);
    }
    if (rq.near.length) return (head + " no sales of this exact roll yet. Closest that sold: " + rq.near.map((x) => x.label + " " + meso(x.p) + " (" + x.n + " sales)").join(", ") + ". Every roll: maplefm.gg/item/" + slug0).slice(0, 390);
    const b0 = [shown(r0.item) + " " + sr.roll + ": no sales caught at that roll lately."];
    if (r0.rk && sr.stat && sr.stat !== r0.rk && /DEF$/.test(sr.stat)) b0.push("Defense isn't what this sells by: rolls go by " + statLabel(r0.rk) + ".");
    if (r0.typ && firmRow(r0)) b0.push("Clean ones typical " + meso(r0.typ) + ".");
    b0.push("Every roll's price: maplefm.gg/c/" + slug0);
    return b0.join(" ").slice(0, 390);
  }
  // a real item nobody has sold lately ("ilbi", "zakum helm"): say so, instead of answering with a different item
  const known = await knownItem(env, expandQuery(q, ab));
  if (known && (!hits.length || hits[0].item.toLowerCase() !== known.toLowerCase())) {
    seen.item = known;
    return shown(known) + ": no sales caught in the last few days, so no price yet. Star it on maplefm.gg to get told when one shows up.";
  }
  // asked for a scroll, don't answer with a robe
  if (hits.length && /\bscr(oll)?s?\b/i.test(q) && !/scroll/i.test(hits[0].item)) return "No recent listings for " + q + ". Try the full name, like gloves attack scroll 60, or check maplefm.gg";
  if (!hits.length) return "No recent listings for " + q + ". Check maplefm.gg";
  const r = hits[0], bits = [shown(r.item) + ":"];
  seen.item = r.item;
  // equips answer with their price ladder (the grades on the item card), busiest stat first, so a chat doesn't get one
  // number that mixes clean and scrolled copies
  const lad = Array.isArray(r.lad) && Array.isArray(r.lad[0]) && Array.isArray(r.lad[0][1]) ? r.lad[0][1].filter((g) => g[1] === "sold" || g[1] === "asking") : [];
  if (lad.length) {
    const slugL = shown(r.item).toLowerCase().replace(/%/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const parts = lad.slice(0, 4).map((g) => g[0].replace(/^Clean, /, "clean ").replace(/^Clean$/, "clean").replace(/^Slots used, no gain$/, "no gain") + " " + (meso(g[2]) === meso(g[3]) ? meso(g[2]) : meso(g[2]) + " to " + meso(g[3])) + (g[1] === "sold" ? " (" + g[5] + " sold)" : " (asking)"));
    return (shown(r.item) + ": " + parts.join(" · ") + (r.lad.length > 1 ? " · by " + r.lad.slice(1, 4).map((x) => x[0]).join(", ") + " too" : "") + " · maplefm.gg/c/" + slugL).slice(0, 390);
  }
  if (r.typ && !firmRow(r)) bits.push(roughLine(r, meso));
  else if (r.typ) bits.push((r.v2p || (r.v2 && r.v2.live) ? "sells for " : "typical ") + meso(r.typ) + (r.lo && r.hi && meso(r.lo) !== meso(r.hi) ? " (" + meso(r.lo) + " to " + meso(r.hi) + ")" : "") + (r.kind === "sale" && !/^ask/.test(r.basis || "") ? " from " + (r.salesN || 0) + " sales" : " from asks"));
  if (r.best) bits.push("· cheapest now " + meso(r.best) + (r.bestS && r.bestW ? " (" + String(r.bestS).replace(/[^A-Za-z0-9]/g, "").slice(0, 20) + ", " + String(r.bestW).replace(/[^A-Za-z0-9 ,()]/g, "").slice(0, 40) + ")" : ""));
  if (firmRow(r) && Array.isArray(r.mv) && typeof r.mv[0] === "number" && Math.abs(r.mv[0]) >= 0.03) bits.push("· " + (r.mv[0] > 0 ? "up " : "down ") + Math.round(Math.abs(r.mv[0]) * 100) + "% today");
  const slug = shown(r.item).toLowerCase().replace(/%/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  bits.push("· maplefm.gg/c/" + slug);
  return bits.join(" ").slice(0, 390);
}

// ---------------------------------------------------------------- Club FM Twitch chat bot
// Our own bot in a streamer's chat, no Nightbot needed. Built on Twitch's chat bot model:
// 1. The owner connects the bot account once (/twitchbot/connect?as=bot): scopes user:read:chat user:write:chat user:bot.
// 2. A streamer clicks "Add the Club FM bot" (/twitchbot/connect?as=channel): scope channel:bot. That subscribes an
//    EventSub webhook (channel.chat.message) for their chat, delivered to /twitchbot/eventsub.
// 3. !price, !pc and !fm get answered with the same line as /chat/price, sent through Helix Send Chat Message
//    with an app token, as a reply to the asker. 3 second cooldown per channel, 20 answers a minute per channel.
// KV: tb:bot {id, login}, tb:ch:<broadcaster id> {login, name, at, sub}, tb:apptoken {t, exp}.
// Needs Worker secrets TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET, and the redirect URL
// https://api.maplefm.gg/twitchbot/callback added to the Twitch app.
const TB_CMDS = /^!(price|pc|fm)\b/i;
const TBLAST = new Map();   // last answer per channel: 3 seconds between answers
async function tbSecret(env) { return (await hmac(env.SESSION_SECRET || "x", "eventsub-secret")).slice(0, 48); }
async function tbAppToken(env) {
  const c = await env.ACCOUNTS.get("tb:apptoken", "json");
  if (c && c.exp > now() + 600) return c.t;
  const body = new URLSearchParams({ client_id: env.TWITCH_CLIENT_ID, client_secret: env.TWITCH_CLIENT_SECRET, grant_type: "client_credentials" });
  const t = await (await fetch("https://id.twitch.tv/oauth2/token", { method: "POST", body })).json();
  if (!t.access_token) throw new Error("twitch app token: " + JSON.stringify(t).slice(0, 200));
  await env.ACCOUNTS.put("tb:apptoken", JSON.stringify({ t: t.access_token, exp: now() + (t.expires_in || 3600) }));
  return t.access_token;
}
async function helix(env, method, path, body) {
  const tok = await tbAppToken(env);
  const r = await fetch("https://api.twitch.tv/helix" + path, { method, headers: { Authorization: "Bearer " + tok, "Client-Id": env.TWITCH_CLIENT_ID, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (e) {}
  return { status: r.status, j };
}
async function tbConnect(req, env, url) {
  if (!env.TWITCH_CLIENT_ID) return text("The Club FM bot isn't switched on yet.", 503);
  const as = url.searchParams.get("as") === "bot" ? "bot" : "channel";
  if (as === "bot") { const me = await whoami(req, env); if (!isAdmin(me, env)) return text("Admin only. Sign in on maplefm.gg first.", 403); }
  const state = as + "." + randomHex(16);
  const u = new URL("https://id.twitch.tv/oauth2/authorize");
  u.searchParams.set("client_id", env.TWITCH_CLIENT_ID);
  u.searchParams.set("redirect_uri", url.origin + "/twitchbot/callback");
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", as === "bot" ? "user:read:chat user:write:chat user:bot" : "channel:bot");
  u.searchParams.set("force_verify", "true");
  u.searchParams.set("state", state);
  const h = new Headers({ Location: u.toString() });
  h.append("Set-Cookie", `fm_tbstate=${state}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax`);
  return new Response(null, { status: 302, headers: h });
}
async function tbCallback(req, env, url) {
  const code = url.searchParams.get("code"), state = url.searchParams.get("state") || "";
  const done = (msg, ok) => new Response(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Club FM bot</title><body style="font:16px system-ui;background:#140f22;color:#efe9ff;display:grid;place-items:center;min-height:90vh;margin:0;padding:16px"><div style="max-width:460px;text-align:center"><h1 style="font-size:1.5rem">${ok ? "Club FM bot is in" : "Not connected"}</h1><p>${msg}</p><p><a style="color:#a78bfa" href="${env.SITE}/streamers.html">Back to Club FM</a></p></div>`, { status: ok ? 200 : 400, headers: { "Content-Type": "text/html; charset=utf-8", "Set-Cookie": "fm_tbstate=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax" } });
  if (!code || !state || state !== cookie(req, "fm_tbstate")) return done("The Twitch sign-in didn't complete. Try the button again.", false);
  const as = state.split(".")[0];
  const body = new URLSearchParams({ client_id: env.TWITCH_CLIENT_ID, client_secret: env.TWITCH_CLIENT_SECRET, grant_type: "authorization_code", code, redirect_uri: url.origin + "/twitchbot/callback" });
  const tok = await (await fetch("https://id.twitch.tv/oauth2/token", { method: "POST", body })).json();
  if (!tok.access_token) return done("Twitch didn't accept the connection. Try again.", false);
  const u = await (await fetch("https://api.twitch.tv/helix/users", { headers: { Authorization: "Bearer " + tok.access_token, "Client-Id": env.TWITCH_CLIENT_ID } })).json();
  const me = u && u.data && u.data[0];
  if (!me) return done("Couldn't read the Twitch account.", false);
  if (as === "bot") {
    const a = await whoami(req, env); if (!isAdmin(a, env)) return done("Admin only.", false);
    await env.ACCOUNTS.put("tb:bot", JSON.stringify({ id: me.id, login: me.login, name: me.display_name, at: now() }));
    return done("Bot account set to " + me.display_name + ". Streamers can now add it from maplefm.gg/streamers.html.", true);
  }
  const bot = await env.ACCOUNTS.get("tb:bot", "json");
  if (!bot) return done("The bot account isn't set up yet. Message Maya in the Club FM Discord.", false);
  const sub = await tbSubscribe(env, url.origin, me.id, bot.id);
  if (!sub.ok) return done("Twitch wouldn't start the chat feed (" + sub.why + "). Message Maya in the Club FM Discord.", false);
  await env.ACCOUNTS.put("tb:ch:" + me.id, JSON.stringify({ login: me.login, name: me.display_name, at: now(), sub: sub.id }));
  return done(me.display_name + ": type !price work gloves in your chat to try it. Prices come from real Free Market sales on maplefm.gg. Remove it anytime under Twitch Settings, Connections.", true);
}
async function tbSubscribe(env, origin, broadcasterId, botId) {
  const r = await helix(env, "POST", "/eventsub/subscriptions", { type: "channel.chat.message", version: "1", condition: { broadcaster_user_id: broadcasterId, user_id: botId }, transport: { method: "webhook", callback: origin + "/twitchbot/eventsub", secret: await tbSecret(env) } });
  if (r.status === 202) return { ok: true, id: r.j.data[0].id };
  if (r.status === 409) return { ok: true, id: "existing" };
  return { ok: false, why: (r.j && r.j.message) || String(r.status) };
}
// How often stream chats asked about each item, one number per item and Eastern day. Never who asked or in which channel
// (owner, Dec 22 2026: "Keep individual streamer information private"). A count that can't be written never stops an answer.
let ASKED_READY = false;
async function countAsked(env, item) {
  if (!item || !env.INBOX_DB) return;
  try {
    if (!ASKED_READY) { await env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS asked (day TEXT NOT NULL, item TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, item))").run(); ASKED_READY = true; }
    await env.INBOX_DB.prepare("INSERT INTO asked (day, item, n) VALUES (?, ?, 1) ON CONFLICT(day, item) DO UPDATE SET n = n + 1").bind(etParts(Date.now()).day, String(item).slice(0, 100)).run();
  } catch (e) {}
}
// Monday, 10 AM Eastern: the week's totals for the private streamers' room (messages.js streamerNote). Off until
// data/messages.json says streamer_week.
export async function streamerWeek(env) {
  if (!env.DISCORD_BOT_TOKEN || !env.INBOX_DB) return "off";
  const et = etParts(Date.now()); if (et.hour < 10 || et.hour > 12 || new Date(Date.parse(et.day + "T12:00:00Z")).getUTCDay() !== 1) return "not now";
  if (!(await switches(env)).streamer_week) return "off";
  const key = "streamer-week:" + et.day; if (await env.ACCOUNTS.get(key)) return "done";
  const from = dayShift(et.day, -7), last = dayShift(et.day, -1), q = (sql, ...a) => env.INBOX_DB.prepare(sql).bind(...a).all().then((r) => r.results || []);
  await hitsTable(env);
  const chans = await q("SELECT r k, COUNT(*) n FROM hits WHERE t >= ? AND t < ? AND p LIKE '!%' GROUP BY r", etMidnight(from), etMidnight(et.day));
  const [b] = await q("SELECT COUNT(*) n FROM hits WHERE t >= ? AND t < ? AND p LIKE '!%'", etMidnight(dayShift(et.day, -14)), etMidnight(from));
  const items = await q("SELECT item, SUM(n) n FROM asked WHERE day >= ? AND day <= ? GROUP BY item ORDER BY n DESC, item LIMIT 5", from, last).catch(() => []);
  const rows = Object.fromEntries((await summaryRows(env)).map((r) => [r.item, r]));
  const price = (item) => { const r = rows[item]; if (!r || !firmRow(r) || r.equip) return null; const d = (r.daily || []).filter((x) => x && x[1]), o = d[Math.max(0, d.length - 8)]; return { typ: r.typ, chg: d.length >= 5 && (r.salesN || 0) >= 25 ? r.typ / o[1] - 1 : 0 }; };
  // what players were told is new in that week, in the words they were told it
  const notes = await fetch("https://raw.githubusercontent.com/maplefm/maplefm.github.io/main/data/site-notes.json", { cf: { cacheTtl: 600 } }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
  const said = ((await vaultJSON(env, "data/discord_news.json", 600).catch(() => null)) || {}).record || [];
  const news = (Array.isArray(notes) ? notes : []).filter((n) => said.some((r) => r.kind === "note" && r.name === n.id && /^posted/.test(r.status) && r.day >= from && r.day <= last)).map((n) => n.changed + " " + n.helps);
  const say = (day, m) => new Date(Date.parse(day + "T12:00:00Z")).toLocaleDateString("en-US", m ? { month: "short", day: "numeric", timeZone: "UTC" } : { day: "numeric", timeZone: "UTC" });
  const emb = streamerNote({ from: say(from, true), to: say(last, from.slice(5, 7) !== last.slice(5, 7)), n: chans.reduce((a, c) => a + c.n, 0), before: (b && b.n) || 0, channels: chans.filter((c) => c.k && !/^via:/.test(c.k)).length, items, price, news, shown, meso });
  if (!emb) { await env.ACCOUNTS.put(key, "quiet week", { expirationTtl: 8 * DAY }); return "nothing to say"; }
  const r = await fetch((env.DISCORD_API || DISCORD) + "/channels/" + PARTNER_LOUNGE + "/messages", { method: "POST", headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" }, body: JSON.stringify({ embeds: [emb], allowed_mentions: { parse: [] } }) }).catch(() => null);
  const st = !r || r.status >= 500 ? "unclear" : r.ok ? "sent" : "refused";
  await tally(env, "streamers' weekly note", st);
  if (st !== "refused") await env.ACCOUNTS.put(key, st, { expirationTtl: 8 * DAY });       // refused: the next run tries again, until 1 PM
  return st;
}
async function tbEventsub(req, env) {
  const raw = await req.text();
  const id = req.headers.get("Twitch-Eventsub-Message-Id") || "", ts = req.headers.get("Twitch-Eventsub-Message-Timestamp") || "";
  const sig = req.headers.get("Twitch-Eventsub-Message-Signature") || "";
  if ("sha256=" + await hmac(await tbSecret(env), id + ts + raw) !== sig) return new Response("bad signature", { status: 403 });
  if (Math.abs(Date.now() - Date.parse(ts)) > 10 * 60 * 1000) return new Response("old", { status: 403 });
  const kind = req.headers.get("Twitch-Eventsub-Message-Type");
  let m; try { m = JSON.parse(raw); } catch (e) { return new Response("bad json", { status: 400 }); }
  if (kind === "webhook_callback_verification") return new Response(m.challenge, { headers: { "Content-Type": "text/plain" } });
  if (kind === "revocation") { const b = m.subscription && m.subscription.condition && m.subscription.condition.broadcaster_user_id; if (b) await env.ACCOUNTS.delete("tb:ch:" + b); return new Response("ok"); }
  if (kind !== "notification") return new Response("ok");
  const e = m.event || {}, said = String(e.message && e.message.text || "").trim();
  if (!TB_CMDS.test(said)) return new Response("ok");
  if (await env.ACCOUNTS.get("tbseen:" + id)) return new Response("ok");
  const b = e.broadcaster_user_id;
  const bot = await env.ACCOUNTS.get("tb:bot", "json");
  if (!bot || e.chatter_user_id === bot.id) return new Response("ok");   // its own replies never use up the cooldown
  if (Date.now() - (TBLAST.get(b) || 0) < 3000 || overLimit("tbmin:" + b, 20, 60)) return new Response("ok");
  TBLAST.set(b, Date.now());
  await env.ACCOUNTS.put("tbseen:" + id, "1", { expirationTtl: 900 });
  const about = {}, line = await priceLine(env, said, about);
  await logHit(env, "!price bot", e.broadcaster_user_login || "", "", "tb:" + e.chatter_user_id).catch(() => {});
  await helix(env, "POST", "/chat/messages", { broadcaster_id: b, sender_id: bot.id, message: line, reply_parent_message_id: e.message_id });
  await countAsked(env, about.item);
  const day = new Date().toISOString().slice(0, 10), k = "tbuse:" + b + ":" + day;
  await env.ACCOUNTS.put(k, String(Number(await env.ACCOUNTS.get(k) || 0) + 1), { expirationTtl: 400 * 86400 });
  return new Response("ok");
}
async function tbStatus(env) {
  const bot = await env.ACCOUNTS.get("tb:bot", "json"), out = { switchedOn: !!env.TWITCH_CLIENT_ID, bot, channels: [] };
  const l = await env.ACCOUNTS.list({ prefix: "tb:ch:" });
  for (const k of l.keys) { const c = await env.ACCOUNTS.get(k.name, "json"); const b = k.name.slice(6); const use = await env.ACCOUNTS.list({ prefix: "tbuse:" + b + ":" }); let n = 0; for (const u of use.keys) n += Number(await env.ACCOUNTS.get(u.name) || 0); out.channels.push({ ...c, id: b, answers: n }); }
  return out;
}

// ---------------------------------------------------------------- partner links (maplefm.gg/niru)
// A partner's link pings here once per visitor per day; visits, unique visitors and sign-ins are counted per day.
const PARTNERS = ["niru"];
async function refHit(req, env, url) {
  const who = String(url.searchParams.get("p") || "").toLowerCase();
  if (!PARTNERS.includes(who)) return json({ ok: false }, 404);
  const ip = req.headers.get("CF-Connecting-IP") || "", day = new Date().toISOString().slice(0, 10);
  if (overLimit("ref:" + ip, 20, 600) || await edgeOver(env, "ref:" + ip)) return json({ ok: true });
  const vh = (await hmac(env.SESSION_SECRET || "x", "ref|" + day + "|" + ip)).slice(0, 16);
  const seenKey = "refseen:" + who + ":" + day + ":" + vh;
  const k = "ref:" + who + ":" + day, c = (await env.ACCOUNTS.get(k, "json")) || { visits: 0, uniques: 0 };
  c.visits++;
  if (!(await env.ACCOUNTS.get(seenKey))) { c.uniques++; await env.ACCOUNTS.put(seenKey, "1", { expirationTtl: 2 * 86400 }); }
  await env.ACCOUNTS.put(k, JSON.stringify(c), { expirationTtl: 400 * 86400 });
  return json({ ok: true }, 200, { "Cache-Control": "no-store" });
}
async function refStats(env, url) {
  const out = {};
  for (const who of PARTNERS) {
    const l = await env.ACCOUNTS.list({ prefix: "ref:" + who + ":" });
    let tv = 0, tu = 0; const days = {};
    for (const k of l.keys) { const c = (await env.ACCOUNTS.get(k.name, "json")) || {}; days[k.name.split(":")[2]] = c; tv += c.visits || 0; tu += c.uniques || 0; }
    out[who] = { visits: tv, uniques: tu, days };
  }
  return out;
}

// ---------------------------------------------------------------- Reddit watch
// Every 5 minutes: new posts on the Classic subreddits that talk prices or the Free Market get DMed to the admins,
// so Maya can answer while the post is fresh. Reads Reddit's public feeds only; nothing is posted or voted.
const REDDIT_CRON = "2-59/5 * * * *";
// Off since Nov 15 2026: the owner asked for no more Reddit DMs. The watch, the PC push and the Sunday recap draft all stop.
// Set true to bring them back.
const REDDIT_ON = false;
const REDDIT_SUBS = ["MSClassicWorld", "MapleStoryClassic"];
// What counts as a price or Free Market post. One loose word ("scroll", "shop", "worth", "pc", "deal") used to be enough,
// which flagged build questions, cash shop chatter and "is it worth it" posts. Now a post needs one clear market signal
// (price check, WTS/WTB, how much is, free market, an amount in mesos next to a trade word...) or two weaker ones
// together with an amount. Talk about classes, bosses, training and the game client is left out.
const RD_STRONG = [
  [/\b(price ?check|pc ?(pls|please|plz|\?))|^\s*\[?pc\]?\s*[:\-]/i, "price check"],
  [/\b(wts|wtb|wtt|lf seller|lf buyer)\b/i, "WTS/WTB"],
  [/\bhow much (is|are|for|would|do|does|should|to|can|did)\b/i, "how much"],
  [/\bwhat(?:'s| is| are|s)? (?:the |a |an )?(?:going |market |fair |current )?(?:price|rate|value)\b/i, "what's the price"],
  [/\b(fair|good|bad|current|market|going|fm|average|typical|asking|selling|buying|sale|sold for|lowball|low ?ball)\s+price[sd]?\b/i, "price"],
  [/\bprice[sd]?\s+(check|of|for|on|range|history|trend|drop|crash|went|go(ing)? (up|down))\b/i, "price"],
  [/\b(pricing|overpriced|underpriced|price ?gouging)\b/i, "pricing"],
  [/\bfree ?market\b|\bin (the )?fm\b|\bfm (price|prices|shop|shops|room|merch|flipping|sniping)\b/i, "free market"],
  [/\b(merch(ing|ant)?s?|flipp(ing|ed|er)|snip(ing|ed)|hired merchant|player shops?)\b/i, "merching"],
  [/\b(economy|inflation|deflation|meso (market|value|price|rate)|mesos? per (nx|hour)|nx (rate|to mesos?)|mesos? (crash|inflat))/i, "economy"],
  [/\b\d+(\.\d+)?\s?(k|m|mil|mill|million|b|bil)\b[^.?!\n]{0,40}\b(each|ea|for it|offer|sold|selling|buy|bought|asking|price)\b|\b(sold|bought|selling|buying|offer(ed)?|asking)\b[^.?!\n]{0,40}\b\d+(\.\d+)?\s?(k|m|mil|mill|million|b|bil)\b/i, "amount"],
  [/\b(going|goes|go|sells?|selling|sold|worth|priced)\s+(for\s+|at\s+|around\s+|about\s+)?\d+(\.\d+)?\s?(k|m|mil|mill|million|b|bil|mesos?)\b/i, "amount"],
  [/\b(make|making|farm(ing)?|earn(ing)?)\s+(more\s+|some\s+|good\s+)?mesos?\b|\bmesos?\s+(making|farm(ing)?|per hour|an hour|\/\s?h(ou)?r)\b/i, "making mesos"],
  [/\b(maplefm|club ?fm|fm watcher)\b/i, "Club FM"]
];
const RD_WEAK = /\b(sell(ing|s)?|buy(ing|s)?|trad(e|ing|ed)|worth|value|cheap|expensive|deal|market|mesos?|scroll(s|ed)?|\d+% ?scroll|gfa|gfdex|ggl?|clean|slots?|att(ack)?|nx)\b/gi;
const RD_AMOUNT = /\b\d+(\.\d+)?\s?(k|m|mil|mill|million|b|bil|mesos?)\b/i;
// "worth it", "worth leveling", cash-shop-only and game-client posts read like market talk but aren't
const RD_NOT = /\b(worth (it|playing|leveling|levell?ing|the grind|maining|trying|getting into|returning)|is (it|this|classic) worth(?! anything| much| selling)|cash shop (sale|update|items? (are|is) (back|out))|pc (specs?|build|crash(es)?|lag|requirements?|version|client|players?|gaming)|on (my|a|the) pc|gaming pc|new pc|mac|steam deck|controller)\b/i;
// A post is worth a ping when someone is asking what gear is worth, or selling or buying it, or talking about the
// site. Market words alone ("economy", "merchants", "in the FM", a meso amount) are not enough: they caught tier
// lists and server-lock rants. Rules, in order:
// 1. a market flair; 2. the site or the watcher named; 3. a price question (how much, price check, what's it worth,
// WTS/WTB) anywhere; 4. a price word in the title with gear in the post; 5. a sell or buy word in the title with gear
// and an amount.
const RD_ASK = /\b(how much|price ?check|pc (pls|please|plz)|what(?:'s| is| are|s)? (?:it|this|that|they|these|my \w+|a \w+)? ?(?:worth|going for|selling for)|worth anything|any idea (?:what|how much)|wts|wtb|wtt|lf (?:seller|buyer)|taking offers|accepting offers|best offer|lowball(?:ed|ing)?|fair price|good price|going rate|market value|sells? for how much|(?:what|where) (?:does|do) (?:it|they|this|these) drop|drop(?:s|ped)? from|where (?:can|do|would) i (?:get|find|buy)|seen (?:any|one) (?:in the fm|for sale)|anyone (?:selling|have one|got one))\b/i;
const RD_PRICEW = /\b(price[sd]?|pricing|worth|value[ds]?|cost[s]?|overpriced|underpriced|sell(?:ing|s)?|sold|buy(?:ing)?|offer)\b/i;
const RD_SELLW = /\b(sell(?:ing|s)?|sold|buy(?:ing)?|bought|trade|trading|offer)\b/i;
const RD_GEAR = /(^|[\s(])[+-]\d{1,2}\b|\b\d\/\d{1,2}\b|\bclean\b|\b\d{1,3}\s?(?:att|attack|matk|m\.?att|wa|ma|str|dex|int|luk|acc|avoid|slots?)\b|\b(?:gfa|gfdex|gfluk|gfint|gfstr|wg|bwg|ggl?|nlc|zhelm|pac|sauna|gach|tgh)\b|\b(?:weapons?|claw|glove|gloves|scroll|scrolls|wand|staff|bow|crossbow|xbow|helm|hat|cape|earrings?|shoes?|overall|top|bottom|shield|spear|polearm|pole ?arm|axe|sword|dagger|mace|knuckle|fan|throwing stars?|stars|wings|ring|pendant|coupon|chair)\b/i;
const RD_SITE = /\b(maplefm|club ?fm|fm ?watcher)\b/i;
function redditScore(title, flair, body) {
  const head = (title || "") + " " + (flair || ""), text = head + " " + String(body || "").slice(0, 3000);
  if (/\b(price ?check|market|trading|economy|buying|selling|wts|wtb)\b/i.test(flair || "")) return { hit: true, why: "flair: " + flair };
  let m = RD_SITE.exec(text); if (m) return { hit: true, why: "mentions " + m[0] };
  if (RD_NOT.test(head)) return { hit: false, why: "off topic: " + (RD_NOT.exec(head) || [""])[0] };
  m = RD_ASK.exec(text); if (m) return { hit: true, why: "asks: " + m[0].trim().slice(0, 40) };
  const g = RD_GEAR.exec(text), p = RD_PRICEW.exec(head);
  if (p && g) return { hit: true, why: "price " + p[0] + " + " + g[0].trim() };
  const sw = RD_SELLW.exec(head);
  if (sw && g && RD_AMOUNT.test(text)) return { hit: true, why: sw[0] + " + " + g[0].trim() + " + amount" };
  return { hit: false, why: [p && p[0], g && g[0].trim()].filter(Boolean).join(", ") };
}
// every post the watch looked at, with the call it made, for /admin/reddit (the last 200)
async function redditLog(env, rows) {
  if (!rows.length) return;
  const cur = (await env.ACCOUNTS.get("reddit:log", "json")) || [];
  await env.ACCOUNTS.put("reddit:log", JSON.stringify(rows.concat(cur).slice(0, 200)));
}
async function redditFeed(sub) {
  const H = { "User-Agent": "web:gg.maplefm.redditwatch:v1 (by Club FM)", Accept: "application/json" };
  for (const u of ["https://www.reddit.com/r/" + sub + "/new.json?limit=25&raw_json=1", "https://old.reddit.com/r/" + sub + "/new.json?limit=25&raw_json=1"]) {
    const r = await fetch(u, { headers: H, cf: { cacheTtl: 0 } }).catch(() => null);
    if (r && r.ok) { const j = await r.json().catch(() => null); if (j && j.data) return { ok: true, posts: j.data.children.map((c) => c.data) }; }
    if (r && r.status === 404) return { ok: true, posts: [] };
    var last = r ? r.status : 0;
  }
  // the RSS feed answers when the JSON one is refused
  const r = await fetch("https://www.reddit.com/r/" + sub + "/new/.rss?limit=25", { headers: { "User-Agent": H["User-Agent"] } }).catch(() => null);
  if (!r || !r.ok) return { ok: false, status: r ? r.status : last };
  const x = await r.text(), posts = [];
  for (const m of x.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1], g = (t) => { const k = new RegExp("<" + t + "[^>]*>([\\s\\S]*?)</" + t + ">").exec(e); return k ? k[1] : ""; };
    const link = (/<link href="([^"]+)"/.exec(e) || [])[1] || "", id = (g("id").split("_")[1] || g("id"));
    const un = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
    posts.push({ id, title: un(g("title")), selftext: un(g("content")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), permalink: link.replace("https://www.reddit.com", ""), author: (g("name").replace("/u/", "")), created_utc: Date.parse(g("published") || g("updated")) / 1000, link_flair_text: "" });
  }
  return { ok: true, posts };
}
// Reddit refuses requests from Cloudflare (429), so the stream reader on Maya's PC reads the feeds and pushes new
// posts here; the matching and the DMs stay in one place.
async function redditPush(req, env) {
  const k = req.headers.get("X-Push-Key") || "";
  if (!env.REDDIT_PUSH_KEY || k !== env.REDDIT_PUSH_KEY) return json({ error: "no" }, 403);
  if (!REDDIT_ON) return json({ ok: true, new: 0, off: true });   // the PC reader keeps working, nothing is sent
  const body = await req.json().catch(() => null);
  const posts = body && Array.isArray(body.posts) ? body.posts.slice(0, 60) : [];
  const st = (await env.ACCOUNTS.get("reddit:state", "json")) || { seen: [] };
  const seen = new Set(st.seen || []), first = !(st.seen || []).length, hits = [], log = [];
  for (const p of posts) {
    if (!p || !p.id || seen.has(p.id)) continue;
    seen.add(p.id);
    if (first || Date.now() / 1000 - (Number(p.created_utc) || 0) > 6 * 3600) continue;
    const text = (p.title || "") + " " + (p.link_flair_text || "") + " " + String(p.selftext || "").slice(0, 3000);
    const sub = String(p.sub || "MSClassicWorld");
    if (/^maplestory$/i.test(sub) && !/\b(classic|mscw|classic ?world)\b/i.test(text)) { log.push({ t: Date.now(), sub, title: String(p.title || "").slice(0, 140), hit: false, why: "modern game sub" }); continue; }   // the main sub is mostly the modern game
    const sc = redditScore(p.title, p.link_flair_text, p.selftext);
    log.push({ t: Date.now(), sub, id: p.id, title: String(p.title || "").slice(0, 140), hit: sc.hit, why: sc.why });
    if (sc.hit) hits.push({ sub, p, why: sc.why });
  }
  await redditLog(env, log);
  st.seen = [...seen].slice(-600); st.at = Date.now(); st.lastOk = Date.now(); st.status = 200; st.fails = 0; st.via = "pc";
  await env.ACCOUNTS.put("reddit:state", JSON.stringify(st));
  for (const h of hits) h.reply = await redditReply(env, h.p).catch(() => "");
  if (hits.length) {
    // the post as a card, then the reply as a plain message under it: Discord on a phone can copy a message, not a card
    const embs = redditEmbeds(hits);
    for (let i = 0; i < Math.min(hits.length, 10); i++) {
      await ownerNote(env, "reddit", [embs[i]], hits[i].reply || "");
    }
  }
  return json({ ok: true, new: hits.length });
}
// A reply ready to paste: for each item the post names, what it sells for, what's listed, where it drops, and the link.
// Written plain and lowercase like a player would. Never says who runs the site.
// An item's link: its own page when it has one (Discord and Reddit show that page's picture and price), else the board
function itemUrl(name, priced) {
  const m = /^(.*Scroll): (Lesser|Intermediate|Greater|Chaos|Superior)$/.exec(String(name));
  const shown = m ? m[1] + " " + ({ Lesser: "100%", Intermediate: "60%", Greater: "10%", Chaos: "Chaos", Superior: "Superior" })[m[2]] : String(name);
  const slug = shown.toLowerCase().replace(/%/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return priced && slug ? "https://maplefm.gg/c/" + slug : "https://maplefm.gg/#item=" + encodeURIComponent(name);
}
async function redditReply(env, p) {
  const LIVE = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/";
  const [sum, guide] = await Promise.all([
    fetch(LIVE + "summary-public.json", { cf: { cacheTtl: 600, cacheEverything: true } }).then((r) => r.json()).catch(() => null),
    fetch(LIVE + "itemguide.json", { cf: { cacheTtl: 3600, cacheEverything: true } }).then((r) => r.json()).catch(() => null)]);
  const rows = {}; for (const r of (sum && sum.rows) || []) if (r && r.item) rows[r.item.toLowerCase()] = r;
  const gi = (guide && guide.items) || {};
  // "michael's wings" finds Michael Wings: apostrophes and possessive s don't count on either side
  const flat = (x) => " " + String(x).toLowerCase().replace(/[\u2019']s\b/g, "").replace(/[\u2019']/g, "").replace(/[^a-z0-9%+ ]+/g, " ").replace(/\s+/g, " ").trim() + " ";
  const text = flat((p.title || "") + " " + (p.selftext || ""));
  const names = new Set(Object.keys(rows).concat(Object.keys(gi).map((n) => n.toLowerCase())));
  const found = [];
  for (const n of [...names].sort((a, b) => b.length - a.length)) {
    if (n.length < 5 || /cut off|\u2026/.test(n) || !text.includes(flat(n))) continue;
    if (found.some((f) => f.includes(n))) continue;
    found.push(n); if (found.length >= 2) break;
  }
  const k = (n) => { n = +n || 0; if (n > 0 && n < 10 && Math.round(n) !== n) return String(Math.round(n * 100) / 100); n = Math.round(n); const t = (s) => (s.indexOf(".") < 0 ? s : s.replace(/0+$/, "").replace(/\.$/, "")); return n >= 999.5e6 ? t((n / 1e9).toFixed(2)) + "B" : n >= 999.5e3 ? t((n / 1e6).toFixed(n >= 9.95e6 ? 1 : 2)) + "M" : n >= 1e4 ? t((n / 1e3).toFixed(n >= 99.95e3 ? 0 : 1)) + "K" : n.toLocaleString("en-US"); };
  // roll prices live in the members' summary: rt = sold typical per "roll|slots", ra = cheapest listed per roll
  const vault = found.length ? await vaultJSON(env, "data/summary.json", 600).catch(() => null) : null;
  const vrows = {}; for (const r of (vault && vault.rows) || []) if (r && r.item) vrows[r.item.toLowerCase()] = r;
  // the roll: a popup's "(0 +10)" is the stat gain and wins; "Star Earrings (+5)" is how many scrolls passed, not a
  // roll; otherwise "+3 steel avarice" is the gain
  const raw = String((p.title || "") + " " + (p.selftext || ""));
  const gains = [...raw.matchAll(/\(\s*\d+\s*\+\s*(\d{1,2})\s*\)/g)].map((m2) => Number(m2[1]));
  const upg = /[a-z]\s*\(\+\d{1,2}\)/i.test(raw);
  const rollM = /(?:^|\s)\+(\d{1,2})\b/.exec(text);
  const roll = gains.length ? Math.max(...gains) : upg ? null : rollM ? Number(rollM[1]) : null;
  const asksDrop = /\b(drop|drops|dropped|farm|where (?:can|do|would) i (?:get|find))\b/.test(text);
  const lines = [];
  let plug = "";
  for (const n of found) {
    const r = rows[n], v = vrows[n] || {}, gk = Object.keys(gi).find((x) => x.toLowerCase() === n), g = gk ? gi[gk] : null, name = (r && r.item) || gk || n, low = name.toLowerCase();
    const url = itemUrl(name, !!(r && r.typ));
    if (r && r.typ && (r.salesN || 0) >= 3) lines.push((roll != null ? "Clean " + name : name) + " has been selling for around " + k(r.typ) + (r.lo && r.hi && k(r.lo) !== k(r.hi) ? " (" + k(r.lo) + " to " + k(r.hi) + ")" : "") + ", from " + r.salesN + " sales.");
    else if (r && r.typ) lines.push("Not many " + name + " have sold yet. The ones listed go for around " + k(r.typ) + ".");
    if (roll != null) {
      // the stat the post names ("+5 int"), else the stat this item's rolls are usually about
      const sm = /\+\d{1,2}\s*(str|dex|int|luk|att|matt|crit)/i.exec(raw), stat = sm ? { str: "STR", dex: "DEX", int: "INT", luk: "LUK", att: "ATT", matt: "MATT", crit: "CRITDMG" }[sm[1].toLowerCase()] : "";
      const s0 = rollSales(v, roll, stat)[0], sold = s0 ? [null, [s0.p, s0.n]] : null, sk = statLabel((s0 && s0.k) || stat || v.rk);
      if (sold) lines.push("A +" + roll + (sk ? " " + sk : "") + " has sold for around " + k(sold[1][0]) + " (" + sold[1][1] + " sales).");
      else lines.push("No +" + roll + (sk ? " " + sk : "") + " " + name + " has sold yet, so there's no exact comp.");
      const ra = rollAsks(v, stat).filter((x) => x.g > 0 && Math.abs(x.g - roll) <= 3).sort((x, y) => x.g - y.g || x.pr - y.pr).map((x) => [x.g, x.pr, x.k]);
      if (ra.length) lines.push("Listed right now: " + ra.slice(0, 4).map(([g2, pr, kk]) => "+" + g2 + (kk ? " " + statLabel(kk) : "") + " at " + k(pr)).join(", ") + ".");
      // no sale at this roll: the same kind of gear at about the same roll, listed now (earrings for earrings)
      if (!sold && v.cat) {
        const idb = await fetch(LIVE + "itemdb.json", { cf: { cacheTtl: 3600, cacheEverything: true } }).then((r2) => r2.json()).catch(() => null);
        const meta = {}; for (const row of (idb && idb.items) || []) meta[String(row[0]).toLowerCase()] = { lv: row[2] || 0, kind: row[5] };
        const me = meta[low];
        const sim = me ? Object.values(vrows).filter((x) => { const m2 = meta[x.item.toLowerCase()]; return x.item !== name && m2 && m2.kind === me.kind && Math.abs(m2.lv - me.lv) <= 10; })
          .flatMap((x) => rollAsks(x, "").map((a2) => ({ n: x.item.toLowerCase(), nm: x.item, g: a2.g, k: a2.k, pr: a2.pr, typ: x.typ || 0 })))
          .filter((x) => Math.abs(x.g - roll) <= 2 && x.g > 0 && x.pr >= Math.max(3 * x.typ, 50000) && (!x.typ || x.pr <= 30 * x.typ))
          .sort((x, y) => Math.abs(x.g - roll) - Math.abs(y.g - roll) || y.pr - x.pr).slice(0, 3) : [];
        if (sim.length) lines.push("Similar ones listed: " + sim.map((x) => x.nm + " +" + x.g + (x.k ? " " + statLabel(x.k) : "") + " at " + k(x.pr)).join(", ") + ".");
      }
      plug = "You can see what's listed and sold by roll here: " + url;
    } else if (!plug) plug = "Every sale and what's listed right now is here: " + url;
    const drops = g && g.d ? g.d.slice().sort((x, y) => (y[6] || 0) - (x[6] || 0)).slice(0, 2).map((d) => d[0] + (d[1] ? " (Lv. " + d[1] + ")" : "")) : [];
    if (drops.length && (asksDrop || !(r && r.typ))) lines.push(name + " drops from " + drops.join(" and ") + ".");
  }
  if (!found.length) plug = "You can look up what things actually sold for and what's listed right now at https://maplefm.gg";
  if (plug) lines.push("", plug);
  return lines.join("\n").slice(0, 900);
}
function redditEmbeds(hits) {
  return hits.slice(0, 10).map(({ sub, p, why, reply }) => ({
    title: String(p.title || "New post").slice(0, 250), url: "https://www.reddit.com" + String(p.permalink || "").replace(/^https:\/\/www\.reddit\.com/, ""), color: 0x6d3fd1,
    description: String(p.selftext || "").replace(/\s+/g, " ").slice(0, 300),
    fields: [{ name: "Where", value: "r/" + sub + (p.link_flair_text ? " · " + p.link_flair_text : ""), inline: true }, { name: "By", value: "u/" + (p.author || "?"), inline: true }, { name: "Matched", value: why, inline: true }]
      .concat(reply ? [{ name: "Reply to paste", value: "In the next message. Press and hold it, then Copy Text.", inline: false }] : []),
    footer: { text: "Reddit watch · reply while it's fresh" }, timestamp: new Date((Number(p.created_utc) || Date.now() / 1000) * 1000).toISOString()
  }));
}
async function redditWatch(env) {
  const st = (await env.ACCOUNTS.get("reddit:state", "json")) || { seen: [], fails: 0 };
  if (st.via === "pc" && Date.now() - (st.lastOk || 0) < 30 * 60e3) return { ok: 0, hits: 0, pc: true };   // the PC is feeding it
  const seen = new Set(st.seen || []), first = !(st.seen || []).length, hits = [];
  let ok = 0, status = 0;
  for (const sub of REDDIT_SUBS) {
    const f = await redditFeed(sub);
    if (!f.ok) { status = f.status; continue; }
    ok++;
    for (const p of f.posts) {
      if (!p.id || seen.has(p.id)) continue;
      seen.add(p.id);
      if (first || Date.now() / 1000 - (p.created_utc || 0) > 6 * 3600) continue;   // the first run only learns what is already there
      const sc = redditScore(p.title, p.link_flair_text, p.selftext);
      if (sc.hit) hits.push({ sub, p, why: sc.why });
    }
  }
  st.seen = [...seen].slice(-400); st.at = Date.now(); st.lastOk = ok ? Date.now() : st.lastOk; st.status = ok ? 200 : status;
  st.fails = ok ? 0 : (st.fails || 0) + 1;
  // tell the admins once if Reddit keeps refusing, then stay quiet
  if (st.fails === 12) await ownerNote(env, "reddit", [{ title: "Reddit watch can't reach Reddit", description: "Reddit has refused the last hour of checks (status " + status + "). New posts won't be flagged until it answers again.", color: 0xe74c3c }]);
  await env.ACCOUNTS.put("reddit:state", JSON.stringify(st));
  if (!hits.length) return { ok, hits: 0 };
  const embeds = redditEmbeds(hits);
  await ownerNote(env, "reddit", embeds);
  return { ok, hits: hits.length };
}
// ---------------------------------------------------------------- traffic
// Every page loads /assets/hit.js, which posts the page, the referring site and a ?ref= tag here. Stored in D1 with a
// daily scrambled visitor id (hmac of the day and address); the address itself is never kept. Bots are skipped.
// Reports go to a private Discord channel only the owner sees: hourly 9 AM to 11 PM Eastern, overnight at 8 AM.
const TRAFFIC_CH = "1563607619468394537";
let HITS_READY = false;
async function hitsTable(env) {
  if (HITS_READY || !env.INBOX_DB) return;
  await env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS hits (t INTEGER, p TEXT, r TEXT, q TEXT, v TEXT)").run();
  await env.INBOX_DB.prepare("CREATE INDEX IF NOT EXISTS hits_t ON hits (t)").run();
  // ret: 1 when this browser first came on an earlier day (a date kept in its own storage, never sent), 0 on a first day
  await env.INBOX_DB.prepare("ALTER TABLE hits ADD COLUMN ret INTEGER").run().catch(() => {});
  // who opened the site signed in with Discord, one row per account per day (Eastern), the time of the latest visit
  await env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS signin (id TEXT, day TEXT, t INTEGER, PRIMARY KEY (id, day))").run();
  await env.INBOX_DB.prepare("CREATE INDEX IF NOT EXISTS signin_t ON signin (t)").run();
  HITS_READY = true;
}
async function logHit(env, page, ref, tag, who, ret, anon) {
  if (!env.INBOX_DB) return;
  await hitsTable(env);
  const day = new Date().toISOString().slice(0, 10), v = anon ? "" : (await hmac(env.SESSION_SECRET || "x", "v|" + day + "|" + who)).slice(0, 12);
  await env.INBOX_DB.prepare("INSERT INTO hits (t, p, r, q, v, ret) VALUES (?, ?, ?, ?, ?, ?)").bind(Date.now(), page, ref, tag, v, ret == null ? null : ret ? 1 : 0).run();
}
async function logSignin(env, id) {
  if (!env.INBOX_DB || !id) return;
  await hitsTable(env);
  const t = Date.now();
  await env.INBOX_DB.prepare("INSERT INTO signin (id, day, t) VALUES (?, ?, ?) ON CONFLICT (id, day) DO UPDATE SET t = excluded.t").bind(String(id), etParts(t).day, t).run();
}
// not Akamai, Cloudflare or Fastly: iCloud Private Relay and WARP send real people through those
const HOSTING = /amazon|aws|google cloud|google llc|microsoft|azure|digitalocean|hetzner|ovh|linode|vultr|choopa|oracle|alibaba|tencent|huawei cloud|contabo|scaleway|leaseweb|m247|datacamp|cdn77|hostinger|ionos|hostroyale|psychz|quadranet|colocrossing|zenlayer|g-core|gcore|servers\.com|data ?center|hosting|server/i;
const SKIPS = {};
function skipCount(env) {
  const day = new Date().toISOString().slice(0, 10); SKIPS[day] = (SKIPS[day] || 0) + 1;
  if (SKIPS[day] % 25 !== 1) return;          // write every 25th, so a burst can't flood KV
  env.ACCOUNTS.get("hit:skip:" + day).then((v) => env.ACCOUNTS.put("hit:skip:" + day, String(Math.max(Number(v) || 0, 0) + 25), { expirationTtl: 40 * 86400 })).catch(() => {});
}
async function hit(req, env) {
  const ok = new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": "*" } });
  const ua = req.headers.get("User-Agent") || "", ip = req.headers.get("CF-Connecting-IP") || "";
  if (/bot|crawl|spider|slurp|headless|preview|lighthouse|playwright|python|curl/i.test(ua) || !ua) return ok;
  if (overLimit("hit:" + ip, 60, 60) || await edgeOver(env, "hit:" + ip)) return ok;
  // visits from cloud servers are automated browsers, not players: on Nov 11 at 04:22 UTC about 1,200 single-page
  // "visitors" arrived inside one minute from as many addresses, each on a different page, with a normal Chrome name.
  // Only the network's name is looked at (never stored); skipped visits are counted per day in KV hit:skip:<day>.
  const org = String((req.cf && req.cf.asOrganization) || "");
  if (HOSTING.test(org)) { skipCount(env); return ok; }
  let b = {}; try { b = JSON.parse(await req.text()); } catch (e) { return ok; }
  let page = String(b.p || "/").slice(0, 120), ref = String(b.r || "").toLowerCase().replace(/^www\./, "").slice(0, 80), tag = String(b.q || "").replace(/[^\w-]/g, "").slice(0, 24);
  if (/(^|\.)maplefm\.gg$/.test(ref)) ref = "";
  // a typed search ("#find:...") is kept as text for search demand, but never tied to a visitor: no daily visitor code
  const anon = /^#find:/.test(page);
  await logHit(env, page, ref, tag, anon ? "" : ip, b.ret === 1 ? 1 : b.ret === 0 ? 0 : null, anon);
  return ok;
}
// Real visitors' waits (speed plan, Nov 28 2026): page kind, phone or desktop, and first paint, largest paint, load,
// the slowest tap, and for the board the time to the live board, all in ms. Counted into buckets per day; nothing else
// about the visit is kept. /admin/speed?d=7 gives the 75th percentile of each.
const SPEED_B = [100, 200, 300, 500, 800, 1200, 2000, 3000, 5000, 8000, 15000, 1e9];
let SPEED_READY = false;
async function speedPost(req, env) {
  const ok = new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": "*" } });
  const ua = req.headers.get("User-Agent") || "", ip = req.headers.get("CF-Connecting-IP") || "";
  if (!env.INBOX_DB || !ua || /bot|crawl|spider|slurp|headless|preview|lighthouse|playwright|python|curl/i.test(ua)) return ok;
  if (overLimit("speed:" + ip, 30, 60)) return ok;
  if (HOSTING.test(String((req.cf && req.cf.asOrganization) || ""))) return ok;
  let b = {}; try { b = JSON.parse((await req.text()).slice(0, 600)); } catch (e) { return ok; }
  const k = /^(board|item|quest|map|monster|market|other)$/.test(b.k) ? b.k : "other", dv = b.dv === "m" ? "m" : "d";
  const day = new Date().toISOString().slice(0, 10);
  if (!SPEED_READY) { await env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS speed (day TEXT, k TEXT, dv TEXT, m TEXT, b INTEGER, n INTEGER, PRIMARY KEY (day, k, dv, m, b))").run(); SPEED_READY = true; }
  const st = [];
  for (const m of ["fcp", "lcp", "load", "inp", "board"]) {
    const v = Number(b[m]); if (!(v >= 0 && v < 600000) || (m === "board" && k !== "board")) continue;
    const bi = SPEED_B.findIndex((x) => v <= x);
    st.push(env.INBOX_DB.prepare("INSERT INTO speed (day, k, dv, m, b, n) VALUES (?, ?, ?, ?, ?, 1) ON CONFLICT (day, k, dv, m, b) DO UPDATE SET n = n + 1").bind(day, k, dv, m, bi));
  }
  if (st.length) await env.INBOX_DB.batch(st).catch(() => {});
  return ok;
}
async function speedReport(env, days) {
  if (!env.INBOX_DB) return json({ error: "no db" }, 503);
  const since = new Date(Date.now() - (days - 1) * 864e5).toISOString().slice(0, 10);
  const r = await env.INBOX_DB.prepare("SELECT k, dv, m, b, SUM(n) n FROM speed WHERE day >= ? GROUP BY k, dv, m, b").bind(since).all().catch(() => ({ results: [] }));
  const g = {};
  for (const x of r.results || []) { const key = x.k + "|" + x.dv + "|" + x.m; (g[key] || (g[key] = [])).push([x.b, x.n]); }
  const out = {};
  for (const [key, arr] of Object.entries(g)) {
    arr.sort((a, b) => a[0] - b[0]); const tot = arr.reduce((t, x) => t + x[1], 0); let c = 0, p75 = null;
    for (const [bi, n] of arr) { c += n; if (p75 == null && c >= tot * 0.75) p75 = SPEED_B[bi]; }
    const [k, dv, m] = key.split("|"); ((out[k] || (out[k] = {}))[dv === "m" ? "phone" : "desktop"] || (out[k][dv === "m" ? "phone" : "desktop"] = {}))[m] = { visits: tot, p75_under_ms: p75 };
  }
  return json({ since, days, pages: out }, 200, { "Cache-Control": "no-store" });
}
// Sold buttons: players mark a listing in Where to buy as sold. One vote per person per listing (a scrambled
// address, never the address itself). The site hides a listing once enough people mark it and no scan has seen it
// since. How many it takes lives in KV gone:need (default 3), changed with POST /admin/gone-need?n=3.
let GONE_READY = false;
async function goneTable(env) {
  if (GONE_READY || !env.INBOX_DB) return;
  await env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS gone (k TEXT, v TEXT, t INTEGER, PRIMARY KEY (k, v))").run();
  await env.INBOX_DB.prepare("CREATE INDEX IF NOT EXISTS gone_t ON gone (t)").run();
  GONE_READY = true;
}
async function gonePost(req, env) {
  const h = { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" };
  const ua = req.headers.get("User-Agent") || "", ip = req.headers.get("CF-Connecting-IP") || "";
  if (!ua || /bot|crawl|spider|headless|python|curl/i.test(ua)) return json({ ok: false }, 200, h);
  if (overLimit("gone:" + ip, 20, 600) || await edgeOver(env, "gone:" + ip)) return json({ ok: false, error: "slow down" }, 429, h);
  let b = {}; try { b = JSON.parse(await req.text()); } catch (e) { return json({ ok: false }, 400, h); }
  const k = String(b.k || "").toLowerCase().slice(0, 160);
  if (!/^[^|]{1,40}\|[^|]{1,100}\|\d{1,12}$/.test(k) || !env.INBOX_DB) return json({ ok: false }, 400, h);
  await goneTable(env);
  const v = (await hmac(env.SESSION_SECRET || "x", "gone|" + ip)).slice(0, 16);
  await env.INBOX_DB.prepare("INSERT INTO gone (k, v, t) VALUES (?, ?, ?) ON CONFLICT (k, v) DO UPDATE SET t = excluded.t").bind(k, v, Date.now()).run();
  const r = await env.INBOX_DB.prepare("SELECT COUNT(*) n FROM gone WHERE k = ? AND t >= ?").bind(k, Date.now() - 48 * 3600e3).first();
  return json({ ok: true, n: (r && r.n) || 1 }, 200, h);
}
async function goneList(env) {
  const h = { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=30" };
  const need = Number(await env.ACCOUNTS.get("gone:need")) || 3, out = { need, items: {} };
  if (env.INBOX_DB) {
    await goneTable(env);
    const r = await env.INBOX_DB.prepare("SELECT k, COUNT(*) n, MIN(t) t FROM gone WHERE t >= ? GROUP BY k").bind(Date.now() - 48 * 3600e3).all().catch(() => ({ results: [] }));
    const rows = r.results || [], t = Date.now();
    const worlds = rows.length ? await Promise.all(["Windia", "Zenith"].map((w) => holdRule(env, w))) : [];
    rows.forEach((x) => { if (!markHeld(x.k, x.t, worlds, t)) out.items[x.k] = [x.n, x.t]; });
  }
  return json(out, 200, h);
}
// Popular right now: items people opened on the board in the last two days, one vote per visitor per item.
// Feeds the quick picks under the search. Cached for 10 minutes; the site falls back to sales volume when it is thin.
async function publicPopular(env) {
  const h = { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" };
  const c = await env.ACCOUNTS.get("popular", "json");
  if (c && now() - (c.at || 0) < 600) return json(c, 200, h);
  const out = { at: now(), items: [] };
  if (env.INBOX_DB) {
    await hitsTable(env);
    const r = await env.INBOX_DB.prepare("SELECT substr(p, 7) i, COUNT(DISTINCT v) n FROM hits WHERE t >= ? AND p LIKE '#open:%' GROUP BY i ORDER BY n DESC LIMIT 20").bind(Date.now() - 48 * 3600e3).all().catch(() => ({ results: [] }));
    out.items = (r.results || []).map((x) => [x.i, x.n]);
  }
  await env.ACCOUNTS.put("popular", JSON.stringify(out), { expirationTtl: 3600 });
  return json(out, 200, h);
}
function pageLabel(p) {
  if (p === "/" || p === "/index.html") return "Price board";
  const m = p.match(/^\/item\/([^/]+)/); if (m) return "Item: " + m[1].replace(/-/g, " ");
  return p.replace(/^\//, "").replace(/\.html$/, "").replace(/\/$/, "") || "Price board";
}
async function trafficStats(env, from, to) {
  await hitsTable(env);
  const q = (sql, ...a) => env.INBOX_DB.prepare(sql).bind(...a).all().then((r) => r.results || []);
  // crawler minutes: over 25 first-time visitors in one minute, nearly each on a different page. The busiest real
  // minute Oct 20 to Nov 11 had 11; the crawler minutes (Oct 30 02:44, Nov 1 02:22, Nov 11 04:22 UTC) had 32 to 956
  // one page each. A crowd from one shared link lands on the same page, so it stays counted. Those minutes are left
  // out of every web count below and reported as burst.
  const bm = await q(`SELECT CAST(t / 60000 AS INTEGER) mi, COUNT(DISTINCT v) n FROM hits WHERE t >= ? AND t < ? AND p NOT LIKE '!%' AND p NOT LIKE '#%' AND ret = 0 GROUP BY mi HAVING n > 25 AND COUNT(DISTINCT p) * 10 >= n * 8`, from, to).catch(() => []);
  const burst = bm.reduce((s, r) => s + r.n, 0);
  const web = "p NOT LIKE '!%' AND p NOT LIKE '#%'" + (bm.length ? " AND CAST(t / 60000 AS INTEGER) NOT IN (" + bm.map((r) => Number(r.mi)).join(",") + ")" : "");
  const [tot] = await q(`SELECT COUNT(*) n, COUNT(DISTINCT v) u FROM hits WHERE t >= ? AND t < ? AND ${web}`, from, to);
  const pages = await q(`SELECT p, COUNT(*) n FROM hits WHERE t >= ? AND t < ? AND ${web} GROUP BY p ORDER BY n DESC LIMIT 40`, from, to);
  const refs = await q(`SELECT r, COUNT(DISTINCT v) n FROM hits WHERE t >= ? AND t < ? AND ${web} AND r != '' GROUP BY r ORDER BY n DESC LIMIT 6`, from, to);
  const tags = await q(`SELECT q, COUNT(DISTINCT v) n FROM hits WHERE t >= ? AND t < ? AND q != '' GROUP BY q ORDER BY n DESC LIMIT 6`, from, to);
  const price = await q(`SELECT p, COUNT(*) n FROM hits WHERE t >= ? AND t < ? AND p LIKE '!%' GROUP BY p`, from, to);
  const opens = await q(`SELECT substr(p, 7) i, COUNT(DISTINCT v) n FROM hits WHERE t >= ? AND t < ? AND p LIKE '#open:%' GROUP BY i ORDER BY n DESC LIMIT 5`, from, to);
  const [ev] = await q(`SELECT SUM(p LIKE '#find:%') f, SUM(p LIKE '#pick:%') k FROM hits WHERE t >= ? AND t < ?`, from, to);
  const [rt] = await q(`SELECT COUNT(DISTINCT CASE WHEN ret = 1 THEN v END) back, COUNT(DISTINCT CASE WHEN ret IS NOT NULL THEN v END) known FROM hits WHERE t >= ? AND t < ? AND ${web}`, from, to);
  const [si] = await q(`SELECT COUNT(DISTINCT id) n FROM signin WHERE t >= ? AND t < ?`, from, to);
  // scanners that sent listings in the window, by tool; someone running both counts once in the total
  let scan = null;
  try {
    const h0 = Math.floor(from / 3600e3), h1 = Math.ceil(to / 3600e3);
    const [sc] = await q(`SELECT COUNT(DISTINCT k) n, COUNT(DISTINCT CASE WHEN via = 'w' THEN k END) w, COUNT(DISTINCT CASE WHEN via = 'b' THEN k END) b FROM scanhr WHERE hr >= ? AND hr < ?`, h0, h1);
    scan = { n: (sc && sc.n) || 0, w: (sc && sc.w) || 0, b: (sc && sc.b) || 0 };
  } catch (e) {}
  const by = {}; pages.forEach((r) => { const k = pageLabel(r.p).startsWith("Item: ") ? "Item pages" : pageLabel(r.p); by[k] = (by[k] || 0) + r.n; });
  const items = pages.filter((r) => /^\/item\//.test(r.p)).slice(0, 3).map((r) => pageLabel(r.p).slice(6) + " " + r.n);
  return { burst, scan, returning: (rt && rt.back) || 0, retKnown: (rt && rt.known) || 0, signedIn: (si && si.n) || 0, views: (tot && tot.n) || 0, visitors: (tot && tot.u) || 0, pages: Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 6), items, refs, tags, price, opens, finds: (ev && ev.f) || 0, picks: (ev && ev.k) || 0 };
}
function totalsLine(t) { const pc = t.price.reduce((s, r) => s + r.n, 0); return "**" + t.visitors + "** visitors · **" + t.returning + "** returning · **" + t.signedIn + "** signed in · **" + t.views + "** views · **" + pc + "** !price" + (t.scan ? " · **" + t.scan.n + "** scanners (" + t.scan.w + " FM Watcher, " + t.scan.b + " browser)" : ""); }
function trafficEmbed(st, prev, title, from, to, extra) {
  // change against the same hours yesterday, as a count and a percent: "(+12, ▲ 25% vs yesterday)"
  const d = (a, b) => {
    if (b == null) return "";
    if (a === b) return " (same as yesterday)";
    const pct = b > 0 ? Math.round((a - b) / b * 100) : null;
    return " (" + (a > b ? "+" : "") + (a - b) + (pct == null ? ", new" : ", " + (pct >= 0 ? "▲ " : "▼ ") + Math.abs(pct) + "%") + " vs yesterday)";
  };
  const f = [];
  f.push({ name: "Visitors", value: "**" + st.visitors + "**" + d(st.visitors, prev && prev.visitors), inline: true });
  f.push({ name: "Page views", value: "**" + st.views + "**" + d(st.views, prev && prev.views), inline: true });
  const pc = st.price.reduce((s, r) => s + r.n, 0);
  const ppc = prev && prev.price ? prev.price.reduce((s, r) => s + r.n, 0) : null;
  f.push({ name: "!price answers", value: "**" + pc + "**" + d(pc, ppc), inline: true });
  // returning: came back from an earlier day; new: first day on the site. Counted from browsers that report it.
  f.push({ name: "Returning visitors", value: "**" + st.returning + "**" + d(st.returning, prev && prev.returning) + (st.retKnown ? "\n" + Math.max(0, st.retKnown - st.returning) + " new" : ""), inline: true });
  f.push({ name: "Signed in with Discord", value: "**" + st.signedIn + "**" + d(st.signedIn, prev && prev.signedIn) + (st.accounts != null ? "\n" + st.accounts + " accounts all time" : ""), inline: true });
  if (st.scan) f.push({ name: "Scanners", value: "**" + st.scan.n + "**" + d(st.scan.n, prev && prev.scan && prev.scan.n) + "\n⬇ FM Watcher " + st.scan.w + " · 🌐 Browser " + st.scan.b, inline: true });
  if (st.pages.length) f.push({ name: "Top pages", value: st.pages.map((x) => x[0] + " · " + x[1]).join("\n") + (st.items.length ? "\nMost viewed items: " + st.items.join(", ") : "") });
  if (st.opens && st.opens.length) f.push({ name: "Most opened on the board", value: st.opens.slice(0, 3).map((x) => x.i + " · " + x.n).join("\n") + "\nSearches " + st.finds + " · quick picks clicked " + st.picks });
  if (st.refs.length) f.push({ name: "Came from", value: st.refs.map((x) => x.r + " · " + x.n).join("\n"), inline: true });
  if (st.tags.length) f.push({ name: "Partner links", value: st.tags.map((x) => x.q + " · " + x.n).join("\n"), inline: true });
  (extra || []).forEach((x) => f.push({ name: x[0], value: totalsLine(x[1]), inline: false }));
  return { title, color: 0x6d3fd1, fields: f, description: "<t:" + Math.floor(from / 1000) + ":t> to <t:" + Math.floor(to / 1000) + ":t>", footer: { text: "Visitors are counted once a day each. No cookies, no IPs kept." + (st.burst ? " Left out: " + st.burst + " one-minute crawler visits." : "") } };
}
// Visitors in a total are counted once per day each (the id changes daily), so "all time" visitors are visitor-days.
// accounts made with Discord sign-in, all time (a KV listing, kept for an hour)
async function accountCount(env) {
  const c = await env.ACCOUNTS.get("acctcount", "json");
  if (c && Date.now() - c.at < 3600e3) return c.n;
  let n = 0, cursor;
  do { const r = await env.ACCOUNTS.list({ prefix: "acct:", cursor }); n += r.keys.length; cursor = r.list_complete ? null : r.cursor; } while (cursor);
  await env.ACCOUNTS.put("acctcount", JSON.stringify({ n, at: Date.now() }));
  return n;
}
async function trafficSend(env, from, to, title, dayStart) {
  const st = await trafficStats(env, from, to), prev = await trafficStats(env, from - 864e5, to - 864e5);
  st.accounts = await accountCount(env).catch(() => null);
  const extra = [];
  if (dayStart != null && dayStart < from) extra.push(["Today so far", await trafficStats(env, dayStart, to)]);
  extra.push(["All time (since Oct 24)", await trafficStats(env, 0, to)]);
  const r = await fetch((env.DISCORD_API || DISCORD) + "/channels/" + TRAFFIC_CH + "/messages", { method: "POST", headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" }, body: JSON.stringify({ embeds: [trafficEmbed(st, prev, title, from, to, extra)] }) }).catch(() => ({ status: 0 }));
  return { status: r.status, st };
}
function etParts(ms) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: "America/Detroit", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const o = {}; f.formatToParts(new Date(ms)).forEach((x) => { o[x.type] = x.value; });
  return { day: o.year + "-" + o.month + "-" + o.day, hour: Number(o.hour) % 24, minute: Number(o.minute) };
}
export async function trafficPost(env) {
  if (!env.DISCORD_BOT_TOKEN || !env.INBOX_DB ) return;
  const nowMs = Date.now(), et = etParts(nowMs);
  if (et.minute > 14) return;
  const top = nowMs - et.minute * 60e3 - (new Date(nowMs).getUTCSeconds()) * 1e3;   // the top of this hour
  const key = "traffic:posted:" + et.day + ":" + et.hour;
  if (await env.ACCOUNTS.get(key)) return;
  // the hour's other jobs run once even when its post is tried again
  const posts = et.hour === 0 || et.hour >= 8, again = posts && (await env.ACCOUNTS.get(key + ":jobs"));
  if (posts && !again) await env.ACCOUNTS.put(key + ":jobs", "1", { expirationTtl: 2 * DAY });
  // The hour used to be marked done before the post, so a refused one was lost (Dec 21 2026, 9 to 10 PM). Now it is marked
  // once Discord took it, or gave no clear answer; a refusal is tried again on the next run, for 15 minutes.
  const post = async (...a) => { const st = await trafficSend(env, ...a).then((x) => x.status, () => 499);   // 499: it broke before anything was sent
    if (!st || st < 300 || st >= 500) await env.ACCOUNTS.put(key, "1", { expirationTtl: 2 * DAY }); await tally(env, "traffic report", st >= 200 && st < 300 ? "sent" : !st || st >= 500 ? "unclear" : "refused"); };
  const midnight = top - et.hour * 3600e3;
  if ((await switches(env)).morning_report) await env.ACCOUNTS.put(key, "1", { expirationTtl: 2 * DAY });   // traffic is in the morning report
  else if (et.hour === 0) {
    // end of day: the whole day that just finished, plus all time
    const y = etParts(top - 3600e3).day;
    await post(top - 24 * 3600e3, top, "End of day " + y + ": full day's traffic");
  } else if (et.hour === 8) {
    await post(top - 9 * 3600e3, top, "Overnight traffic, 11 PM to 8 AM", midnight);
  } else if (et.hour >= 9 && et.hour <= 23) {
    const h = et.hour - 1, lab = (x) => (x % 12 || 12) + (x < 12 ? " AM" : " PM");
    await post(top - 3600e3, top, "Traffic, " + lab(h) + " to " + lab(et.hour), midnight);
  }
  if (again) return;
  if (et.hour === 10) await watchDigest(env).catch((e) => env.ACCOUNTS.put("digest:err", String(e && e.stack || e).slice(0, 500)));
  if (et.hour === 4) await env.INBOX_DB.prepare("DELETE FROM hits WHERE t < ?").bind(nowMs - 120 * 864e5).run();
  const dow = new Date(top - 4 * 3600e3).getUTCDay();   // 0 Sunday, Eastern near enough at these hours
  if (dow === 1 && et.hour === 9) await weeklyTraffic(env, top).catch((e) => env.ACCOUNTS.put("weekly:err", String(e && e.stack || e).slice(0, 500)));
  if (REDDIT_ON && dow === 0 && et.hour === 22) await redditDraft(env).catch((e) => env.ACCOUNTS.put("rdraft:err", String(e && e.stack || e).slice(0, 500)));
  await kofiWeekDraft(env).catch((e) => env.ACCOUNTS.put("kofiweek:err", String(e && e.stack || e).slice(0, 500)));
  await ghSchedule(env, et, dow).catch((e) => env.ACCOUNTS.put("ghsched:err", String(e && e.stack || e).slice(0, 500)));
  await partnerMarket(env).catch((e) => env.ACCOUNTS.put("partnermkt:err", String(e && e.stack || e).slice(0, 500)));
}

// ---------------------------------------------------------------- the day's market in partner servers
// Once Club FM's own #nightly-report has the day's market close (the archive marks report_day), the bot posts the
// same day to each partner channel here. Gainers and losers only count items seen often enough to mean something.
const PARTNER_MARKET = [{ guild: "125395305725165569", channel: "1564670451727474808", ref: "theclub" }];
async function partnerMarket(env) {
  if (!env.DISCORD_BOT_TOKEN) return;
  const st = await vaultJSON(env, "data/discord_report.json", 300);
  const day = st && st.report_day; if (!day) return;
  const todo = [];
  for (const p of PARTNER_MARKET) if (!(await env.ACCOUNTS.get("partnermkt:" + p.channel + ":" + day))) todo.push(p);
  if (!todo.length) return;
  const LIVE = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/";
  const rep = await fetch(LIVE + "report.json?b=" + Date.now()).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!rep || rep.day !== day || !rep.market) return;
  const idb = await fetch(LIVE + "itemdb.json", { cf: { cacheTtl: 3600, cacheEverything: true } }).then((r) => r.json()).catch(() => null);
  const ids = {}; for (const r of (idb && idb.items) || []) ids[String(r[0]).toLowerCase()] = r[1];
  const k = (n) => { n = +n || 0; if (n > 0 && n < 10 && Math.round(n) !== n) return String(Math.round(n * 100) / 100); n = Math.round(n); const t = (s) => (s.indexOf(".") < 0 ? s : s.replace(/0+$/, "").replace(/\.$/, "")); return n >= 999.5e6 ? t((n / 1e9).toFixed(2)) + "B" : n >= 999.5e3 ? t((n / 1e6).toFixed(n >= 9.95e6 ? 1 : 2)) + "M" : n >= 1e4 ? t((n / 1e3).toFixed(n >= 99.95e3 ? 0 : 1)) + "K" : n.toLocaleString("en-US"); };
  const pct = (x) => (x >= 0 ? "+" : "") + (Math.abs(x) <= 5 ? x * 100 : x).toFixed(1).replace(/\.0$/, "") + "%";
  const real = (x) => x && x.item && (x.seen || 0) >= 5 && Math.max(x.price || 0, x.was || 0) >= 5000;
  const g = (rep.gainers || []).filter(real).slice(0, 4), l = (rep.losers || []).filter(real).slice(0, 4);
  const m = rep.market, s2 = rep.stats || {}, b = rep.biggest_sale || {};
  const fields = [
    { name: "FM index", value: Number(m.value || 0).toFixed(2) + " (" + pct(m.chg || 0) + ")", inline: true },
    { name: "Sales caught", value: (s2.sales || 0).toLocaleString("en-US") + " for " + k(s2.volume) + " meso", inline: true },
    { name: "For sale", value: (s2.listings || 0).toLocaleString("en-US") + " listings", inline: true }];
  if (g.length) fields.push({ name: "📈 Up", value: g.map((x) => x.item + " " + pct(x.chg) + " (" + k(x.price) + ")").join("\n"), inline: true });
  if (l.length) fields.push({ name: "📉 Down", value: l.map((x) => x.item + " " + pct(x.chg) + " (" + k(x.price) + ")").join("\n"), inline: true });
  if (b.item) fields.push({ name: "Biggest sale", value: b.item + " for " + k(b.price) + " meso", inline: false });
  const cats = (rep.categories || []).filter((c) => c && c.name);
  if (cats.length) fields.push({ name: "By category", value: cats.map((c) => c.name + " " + pct(c.chg || 0)).join(" · ").slice(0, 1000), inline: false });
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" };
  for (const p of todo) {
    const url = "https://maplefm.gg/report.html?ref=" + p.ref;
    const emb = { title: "Classic market close · " + day, url, color: (m.chg || 0) >= 0 ? 0x2ecc71 : 0xe74c3c, fields,
      ...(b.item && ids[String(b.item).toLowerCase()] ? { thumbnail: { url: "https://maplefm.gg/i/" + ids[String(b.item).toLowerCase()] + ".png" } } : {}),
      footer: { text: "From real FM sales caught by Club FM scanners · full report and every item at maplefm.gg" } };
    const r = await fetch(DISCORD + "/channels/" + p.channel + "/messages", { method: "POST", headers: H, body: JSON.stringify({ embeds: [emb], allowed_mentions: { parse: [] } }) });
    if (r.ok) await env.ACCOUNTS.put("partnermkt:" + p.channel + ":" + day, "1", { expirationTtl: 30 * DAY });
    else {
      const why = r.status + " " + (await r.text()).slice(0, 200);
      await env.ACCOUNTS.put("partnermkt:err", p.channel + " " + why, { expirationTtl: 7 * DAY });
      if (!(await env.ACCOUNTS.get("partnermkt:told:" + p.channel))) {
        await env.ACCOUNTS.put("partnermkt:told:" + p.channel, "1", { expirationTtl: DAY });
        await ownerNote(env, "alert", [{ title: "Couldn't post the market close in The Club", color: 0xe74c3c, description: "Discord said " + why + ". The Club FM bot needs View Channel, Send Messages and Embed Links in #classic-market." }]);
      }
    }
  }
}

// ---------------------------------------------------------------- on-time GitHub jobs
// GitHub's own schedule runs hours late, so the Worker starts the jobs people see at the Eastern hour they belong
// to (workflow_dispatch, token GH_DISPATCH: a fine-grained token with Actions write on maplefm.github.io only).
// GitHub's crons stay as a fallback; every job skips work it already did that day.
// Not running: the Worker has no GH_DISPATCH secret, so ghSchedule returns at once. The pump starts the market close
// and the Monday search check instead (tools/jobstart.py), and the watchdog and coverage map itself.
const GH_JOBS = [
  { wf: "report.yml", hour: 0 },        // the market close, right after midnight Eastern (GitHub's own cron runs hours late)
  { wf: "itempages.yml", hour: 6 },
  { wf: "seo.yml", hour: 7, dow: 1 },
  { wf: "news.yml", hour: 18, inputs: { mode: "digest" } },
  { wf: "weekly.yml", hour: 18, dow: 0 },
  { wf: "weeklyrecap.yml", hour: 21, dow: 0 },
  { wf: "watchdog.yml", every: 1 },     // GitHub runs its 15-minute cron only every 4 to 6 hours; this makes it hourly
  { wf: "covmap.yml", every: 2 },       // the coverage map picture for #scanners
];
async function ghSchedule(env, et, dow) {
  if (!env.GH_DISPATCH) return;
  for (const j of GH_JOBS) {
    if (j.every ? et.hour % j.every !== 0 : et.hour !== j.hour || (j.dow != null && j.dow !== dow)) continue;
    const key = "ghsched:" + j.wf + ":" + et.day + (j.every ? ":" + et.hour : "");
    if (await env.ACCOUNTS.get(key)) continue;
    const r = await fetch("https://api.github.com/repos/maplefm/maplefm.github.io/actions/workflows/" + j.wf + "/dispatches", {
      method: "POST", headers: { Authorization: "Bearer " + env.GH_DISPATCH, Accept: "application/vnd.github+json", "User-Agent": "clubfm-worker", "Content-Type": "application/json" },
      body: JSON.stringify({ ref: "main", inputs: j.inputs || {} }) });
    await env.ACCOUNTS.put(key, String(r.status), { expirationTtl: 3 * DAY });
    if (!r.ok) await env.ACCOUNTS.put("ghsched:err", j.wf + " " + r.status + " " + (await r.text()).slice(0, 300), { expirationTtl: 7 * DAY });
  }
}

// ---------------------------------------------------------------- Ko-fi weekly update, for the owner to approve
// Sunday's site digest leaves the week's update in the archive (data/shots/kofi-week.json and .png: the pages that
// changed, before and now, and a numbered list). The first hourly run after it lands DMs it to the admins with the
// picture, ready to post on Ko-fi. Nothing is posted on Ko-fi by itself.
async function kofiWeekDraft(env) {
  if (!env.DISCORD_BOT_TOKEN || (await switches(env)).fewer_repeats) return;   // it reused the site note's internal wording
  const j = await vaultJSON(env, "data/shots/kofi-week.json", 300);
  if (!j || !j.day) return;
  const key = "kofiweek:sent:" + j.day;
  if (await env.ACCOUNTS.get(key)) return;
  const tries = Number(await env.ACCOUNTS.get(key + ":tries")) || 0;
  if (tries >= 4) return;
  await env.ACCOUNTS.put(key + ":tries", String(tries + 1), { expirationTtl: 30 * DAY });
  const r = j.png ? await archFetch(env, "data/shots/kofi-week.png", 300) : null;
  const png = r ? await r.arrayBuffer() : null;
  let open = 0;
  for (const id of await wdAdmins(env)) {
    if (await env.ACCOUNTS.get(key + ":" + id)) continue;
    const fd = new FormData();
    fd.append("payload_json", JSON.stringify({ embeds: [{ title: "Ko-fi update for the week", color: 0xf6c94a, url: "https://ko-fi.com/maplefm",
      description: ("Ready for a Ko-fi post (ko-fi.com/maplefm, Create, Post something, Blog post). Nothing has been posted. Copy it from here if you want it.\n\n**Title**\n```" + j.title + "```\n**Text**\n```" + j.text + "```").slice(0, 4000),
      ...(png ? { image: { url: "attachment://club-fm-week.png" } } : {}) }] }));
    if (png) fd.append("files[0]", new Blob([png], { type: "image/png" }), "club-fm-week.png");
    const st = (await dmSend(env, id, fd)).status;
    await tally(env, "owner:kofi-week", st);
    if (st === "later" || st === "refused") open++; else await env.ACCOUNTS.put(key + ":" + id, "1", { expirationTtl: 30 * DAY });
  }
  if (!open) await env.ACCOUNTS.put(key, "1", { expirationTtl: 30 * DAY });     // done only once nobody is left to hear it
}

// ---------------------------------------------------------------- Monday report: the week, and search health
// Monday 9 AM Eastern, a DM to the admins: this week against last week by source and page type, the top pages, and the
// weekly search check the seo workflow writes to the live branch (data/seo.json).
async function weeklyTraffic(env, top) {
  const key = "weekly:sent:" + etParts(top).day;
  if (await env.ACCOUNTS.get(key)) return;
  await env.ACCOUNTS.put(key, "1", { expirationTtl: 8 * DAY });
  await hitsTable(env);
  const q = (sql, ...a) => env.INBOX_DB.prepare(sql).bind(...a).all().then((r) => r.results || []);
  const web = "p NOT LIKE '!%' AND p NOT LIKE '#%'";
  const src = "CASE WHEN r LIKE '%google%' THEN 'Google' WHEN r LIKE '%bing%' OR r LIKE '%duckduckgo%' OR r LIKE '%brave%' OR r LIKE '%yahoo%' THEN 'Other search' WHEN r LIKE '%reddit%' THEN 'Reddit' WHEN r LIKE '%discord%' OR q = 'discord' THEN 'Discord' WHEN r LIKE '%twitch%' THEN 'Twitch' WHEN r LIKE '%youtube%' THEN 'YouTube' WHEN q != '' THEN 'Tagged links' WHEN r = '' THEN 'Direct or app' ELSE 'Other sites' END";
  const kind = "CASE WHEN p = '/' OR p = '/index.html' THEN 'Home (board)' WHEN p LIKE '/item/%' OR p LIKE '/items/%' THEN 'Item pages' WHEN p LIKE '/map%' THEN 'Maps' WHEN p LIKE '/monster%' THEN 'Monsters' WHEN p LIKE '/quest%' THEN 'Quests' WHEN p LIKE '/training%' THEN 'Training' ELSE 'Other pages' END";
  // visitors are counted once a day each, so a week is the sum of its days
  const week = async (from, to) => {
    const [t] = await q(`SELECT COUNT(*) views, COUNT(DISTINCT v || (t / 86400000)) vis FROM hits WHERE t >= ? AND t < ? AND ${web}`, from, to);
    const bySrc = await q(`SELECT ${src} k, COUNT(DISTINCT v || (t / 86400000)) n FROM hits WHERE t >= ? AND t < ? AND ${web} GROUP BY k`, from, to);
    const byKind = await q(`SELECT ${kind} k, COUNT(DISTINCT v || (t / 86400000)) n FROM hits WHERE t >= ? AND t < ? AND ${web} GROUP BY k`, from, to);
    return { views: (t && t.views) || 0, vis: (t && t.vis) || 0, src: Object.fromEntries(bySrc.map((r) => [r.k, r.n])), kind: Object.fromEntries(byKind.map((r) => [r.k, r.n])) };
  };
  const now = week(top - 7 * 864e5, top), before = week(top - 14 * 864e5, top - 7 * 864e5);
  const [a, b] = await Promise.all([now, before]);
  const ch = (x, y) => (y ? " (" + (x >= y ? "▲ " : "▼ ") + Math.abs(Math.round((x - y) / y * 100)) + "%)" : y === 0 && x ? " (new)" : "");
  const lines = (o, p) => Object.entries(o).sort((m, n) => n[1] - m[1]).map(([k, n]) => k + ": **" + n + "**" + ch(n, (p || {})[k] || 0)).join("\n") || "none";
  const pages = await q(`SELECT p, COUNT(DISTINCT v) n FROM hits WHERE t >= ? AND t < ? AND ${web} AND p != '/' GROUP BY p ORDER BY n DESC LIMIT 8`, top - 7 * 864e5, top);
  const [pc] = await q("SELECT COUNT(*) n FROM hits WHERE t >= ? AND t < ? AND p LIKE '!%'", top - 7 * 864e5, top);
  const f = [
    { name: "Visitors", value: "**" + a.vis + "**" + ch(a.vis, b.vis), inline: true },
    { name: "Page views", value: "**" + a.views + "**" + ch(a.views, b.views), inline: true },
    { name: "!price answers", value: "**" + ((pc && pc.n) || 0) + "**", inline: true },
    { name: "Where they came from", value: lines(a.src, b.src).slice(0, 1000), inline: true },
    { name: "What they opened", value: lines(a.kind, b.kind).slice(0, 1000), inline: true },
    { name: "Top pages", value: pages.map((r) => r.p + " · " + r.n).join("\n").slice(0, 1000) || "none" },
  ];
  // the scoreboard's numbers summed over the last 7 full days against the 7 before, as what grew and what didn't
  try {
    const today = etParts(top).day, pulse = await vaultJSON(env, "data/pulse.json", 300);
    const sum = async (off) => {
      const o = {};
      for (let i = 1; i <= 7; i++) {
        const d = dayShift(today, -i - off), sd = await siteDay(env, d), sc = scanDay(pulse, d) || {};
        for (const k of ["visitors", "returning", "fresh", "signedIn", "bang", "dprice", "dl"]) o[k] = (o[k] || 0) + (sd[k] || 0);
        for (const k of ["watchers", "shops", "sellers", "full"]) o[k] = (o[k] || 0) + (sc[k] || 0);
        (sc.who || []).forEach((w) => { (o.who || (o.who = new Set())).add(w.toLowerCase()); });
      }
      o.people = o.who ? o.who.size : 0; return o;
    };
    const [cw, pw] = [await sum(0), await sum(7)];
    const lab = { visitors: "Visitor-days", returning: "Returning visitor-days", fresh: "New visitors", signedIn: "Signed-in member-days", bang: "!price answers", dprice: "Discord /price", dl: "Watcher downloads", people: "Different people scanning", shops: "Shops seen (daily, summed)", sellers: "Sellers seen (daily, summed)", full: "Fully covered hours" };
    const up = [], down = [];
    Object.keys(lab).forEach((k) => { const a1 = cw[k] || 0, b1 = pw[k] || 0, line = lab[k] + " " + a1 + (b1 ? " (" + (a1 >= b1 ? "+" : "") + Math.round((a1 - b1) / b1 * 100) + "%)" : " (no week before)"); (a1 > b1 ? up : down).push(line); });
    f.push({ name: "Grew", value: (up.map((x, i) => (i + 1) + ". " + x).join("\n") || "Nothing").slice(0, 1000) });
    f.push({ name: "Flat or down", value: (down.map((x, i) => (i + 1) + ". " + x).join("\n") || "Nothing").slice(0, 1000) });
  } catch (e) { await env.ACCOUNTS.put("weekly:err", String(e && e.stack || e).slice(0, 500)); }
  const seo = await fetch("https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/seo.json?b=" + Date.now()).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (seo && seo.pages) {
    const iss = Object.entries(seo.issues || {}).filter(([, n]) => n).map(([k, n]) => k + " " + n);
    f.push({ name: "Search check (" + (seo.day || "") + ")", value: (seo.pages + " pages in the sitemap · median load " + seo.ms + " ms\n" + (iss.length ? "Needs a look: " + iss.join(", ") : "All pages pass: titles, descriptions, canonicals, no errors")).slice(0, 1000) });
  }
  await ownerNote(env, "weekly", [{ title: "Club FM, the week to Monday 9 AM", color: 0x6d3fd1, fields: f, footer: { text: "Compared with the week before. Visitors counted once a day each." } }]);
}

// ---------------------------------------------------------------- daily watchlist DM
// Free for anyone signed in with Discord who turns on "Daily DM" next to the board's Watchlist button (fm-digest in
// their synced settings). Once a day at 10 AM Eastern: each watched item's typical price, the change since the day
// before, and its page. Mega Deals keeps the instant alerts; this is the once-a-day look. At most 15 items per DM.
async function watchDigest(env, onlyId) {
  if (!env.DISCORD_BOT_TOKEN) return { error: "offline" };
  const day = etParts(Date.now()).day;
  const sum = await fetch("https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/summary-public.json?b=" + Date.now()).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!sum || !Array.isArray(sum.rows)) return { error: "no prices" };
  const by = {}; sum.rows.forEach((x) => { if (x && x.item) by[String(x.item).toLowerCase()] = x; });
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" };
  let cursor, sent = 0, people = 0;
  do {
    const page = await env.ACCOUNTS.list({ prefix: "settings:", cursor });
    for (const k of page.keys) {
      const id = k.name.slice(9);
      if (onlyId && id !== onlyId) continue;
      const st = await env.ACCOUNTS.get(k.name, "json"), s = (st && st.settings) || {};
      // "true" is the daily DM; "\"week\"" is the weekly one, sent on Mondays with the change over the week
      const weekly = s["fm-digest"] === '"week"';
      if (s["fm-digest"] !== "true" && !weekly) continue;
      if (weekly && !onlyId && new Date(day + "T12:00:00Z").getUTCDay() !== 1) continue;
      let watch = {}; try { watch = JSON.parse(s["fm-watch"] || "{}") || {}; } catch (e) {}
      const names = Object.keys(watch); if (!names.length) continue;
      people++;
      const key = "digest:" + id + ":" + day;
      if (!onlyId && (await env.ACCOUNTS.get(key))) continue;
      const lines = names.slice(0, 15).map((n) => {
        const r = by[n.toLowerCase()];
        const slug = shown(n).toLowerCase().replace(/%/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
        if (!r || !r.typ) return "**" + shown(n) + "**: no recent sales";
        // equips move with their busiest grade's own daily middle (dailyC), the line their typical price comes from;
        // the all-copies daily mixes clean and scrolled copies and can point the other way
        const dd = r.equip && Array.isArray(r.dailyC) && r.dailyC.length ? r.dailyC : r.daily;
        const d = Array.isArray(dd) ? dd.filter((x) => Array.isArray(x) && x[1] > 0) : [];
        // weekly: the newest day against the day a week before it (within a day either way), never just 7 entries back
        const last = d.length ? d[d.length - 1] : null, wk = last && weekly ? d.find((x) => Math.abs(last[0] - 7 * 864e5 - x[0]) <= 864e5) : null;
        const a = weekly ? (wk ? last[1] : 0) : d.length >= 2 ? d[d.length - 1][1] : 0, b = weekly ? (wk ? wk[1] : 0) : d.length >= 2 ? d[d.length - 2][1] : 0;
        const ch = a && b ? Math.round((a - b) / b * 100) : null;
        const under = watch[n] && watch[n].under ? " · your alert under " + meso(watch[n].under) : "";
        return "**[" + shown(n) + "](https://maplefm.gg/c/" + slug + "?w=windia&ref=dc-digest-windia)** " + meso(r.typ) + (ch == null || ch === 0 ? "" : " (" + (ch > 0 ? "▲ " : "▼ ") + Math.abs(ch) + (weekly ? "% over the week)" : "% vs the day before)")) + under;
      });
      const c = await (await fetch((env.DISCORD_API || DISCORD) + "/users/@me/channels", { method: "POST", headers: H, body: JSON.stringify({ recipient_id: id }) })).json().catch(() => null);
      if (!c || !c.id) continue;
      const r = await fetch((env.DISCORD_API || DISCORD) + "/channels/" + c.id + "/messages", { method: "POST", headers: H, body: JSON.stringify({ embeds: [{ title: weekly ? "Your watchlist this week" : "Your watchlist today", url: "https://maplefm.gg/?ref=digest", color: 0x6d3fd1, description: lines.join("\n").slice(0, 4000) + (names.length > 15 ? "\n…and " + (names.length - 15) + " more on the board" : ""), footer: { text: "Typical sale price on maplefm.gg right now. Change it with the DM button next to Watchlist on the board." } }], allowed_mentions: { parse: [] } }) });
      if (r.ok) { sent++; await env.ACCOUNTS.put(key, "1", { expirationTtl: 3 * DAY }); }
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  await env.ACCOUNTS.put("digest:last", JSON.stringify({ day, people, sent }), { expirationTtl: 40 * DAY });
  return { day, people, sent };
}

// ---------------------------------------------------------------- morning scoreboard
// 8 AM Eastern, a DM to the admins: yesterday as a full day against the day before and the same day last week.
// Site numbers come from D1 (hits, signin); scanning numbers from the pulse file the pump keeps in the archive
// (tools/pulse.py). Anything down 10% or more is flagged with the reason the data shows. Test: POST /admin/score/post.
function etMidnight(day) {
  for (const off of [4, 5]) { const t = Date.parse(day + "T00:00:00Z") + off * 3600e3; const e = etParts(t); if (e.day === day && e.hour === 0) return t; }
  return Date.parse(day + "T04:00:00Z");
}
function dayShift(day, n) { return new Date(Date.parse(day + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10); }
const SRC_SQL = "CASE WHEN r LIKE '%google%' THEN 'Google' WHEN r LIKE '%bing%' OR r LIKE '%duckduckgo%' OR r LIKE '%brave%' OR r LIKE '%yahoo%' THEN 'Other search' WHEN r LIKE '%reddit%' THEN 'Reddit' WHEN r LIKE '%discord%' OR q = 'discord' THEN 'Discord' WHEN r LIKE '%twitch%' THEN 'Twitch' WHEN r LIKE '%youtube%' THEN 'YouTube' WHEN q != '' THEN 'Tagged links' WHEN r = '' THEN 'Direct or app' ELSE 'Other sites' END";
async function siteDay(env, day) {
  await hitsTable(env);
  const from = etMidnight(day), to = etMidnight(dayShift(day, 1));
  const q = (sql, ...a) => env.INBOX_DB.prepare(sql).bind(...a).all().then((r) => r.results || []);
  const web = "p NOT LIKE '!%' AND p NOT LIKE '#%'";
  const [t] = await q(`SELECT COUNT(DISTINCT v) vis, COUNT(DISTINCT CASE WHEN ret = 1 THEN v END) back, COUNT(DISTINCT CASE WHEN ret = 0 THEN v END) fresh FROM hits WHERE t >= ? AND t < ? AND ${web}`, from, to);
  const [pc] = await q("SELECT SUM(p LIKE '!%') bang, SUM(p = '#dprice') dc, COUNT(DISTINCT CASE WHEN p = '#dl' THEN v END) dl, COUNT(DISTINCT CASE WHEN p = '/contribute.html' THEN v END) earn FROM hits WHERE t >= ? AND t < ?", from, to);
  const [si] = await q("SELECT COUNT(*) n FROM signin WHERE day = ?", day);
  const src = await q(`SELECT ${SRC_SQL} k, COUNT(DISTINCT v) n FROM hits WHERE t >= ? AND t < ? AND ${web} GROUP BY k`, from, to);
  const chans = await q("SELECT r k, COUNT(*) n FROM hits WHERE t >= ? AND t < ? AND p LIKE '!%' GROUP BY r", from, to);
  return { visitors: (t && t.vis) || 0, returning: (t && t.back) || 0, fresh: (t && t.fresh) || 0, signedIn: (si && si.n) || 0,
    bang: (pc && pc.bang) || 0, dprice: (pc && pc.dc) || 0, dl: (pc && pc.dl) || 0, earn: (pc && pc.earn) || 0,
    src: Object.fromEntries(src.map((r) => [r.k, r.n])), chans: Object.fromEntries(chans.map((r) => [r.k || "Nightbot and others", r.n])) };
}
// the spots that matter: read with shops in them on 3 or more of the 7 days before. An hour is fully covered when
// every one of them was read in that hour.
function coreSpots(pulse, day) {
  const cnt = {};
  for (let i = 1; i <= 7; i++) { const d = pulse.days[dayShift(day, -i)]; if (!d) continue; const s = new Set(); Object.values(d.hours || {}).forEach((h) => Object.keys(h.n || {}).forEach((k) => s.add(k))); s.forEach((k) => { cnt[k] = (cnt[k] || 0) + 1; }); }
  return Object.keys(cnt).filter((k) => cnt[k] >= 3);
}
function scanDay(pulse, day) {
  const d = pulse && pulse.days && pulse.days[day];
  if (!d) return null;
  const core = coreSpots(pulse, day), hrs = {};
  let full = 0, read = 0;
  for (let h = 0; h < 24; h++) {
    const n = (d.hours[String(h)] || {}).n || {}, got = core.filter((k) => n[k] != null).length;
    hrs[h] = { got, w: (d.hours[String(h)] || {}).w || [] };
    read += got; if (core.length && got === core.length) full++;
  }
  const before = new Set(); for (let i = 1; i <= 14; i++) ((pulse.days[dayShift(day, -i)] || {}).who || []).forEach((x) => before.add(x.toLowerCase()));
  const fresh = (d.who || []).filter((x) => !before.has(x.toLowerCase()));
  return { watchers: (d.who || []).length, who: d.who || [], newWatchers: fresh.length, newNames: fresh, placedPct: d.shops ? Math.round((d.placed || 0) / d.shops * 100) : 0, streams: d.streams || 0, shops: d.shops || 0, sellers: d.sellers || 0, full, core: core.length, pct: core.length ? Math.round(read / (core.length * 24) * 100) : 0, hrs,
    active: Object.values(d.hours || {}).filter((h) => (h.w || []).length || h.s).length };
}
function scoreWhy(key, y, p, sy, sp) {
  // the biggest losers behind a drop, from the day's own breakdowns
  const diff = (a, b) => Object.keys(Object.assign({}, a, b)).map((k) => [k, (a[k] || 0) - (b[k] || 0)]).filter((x) => x[1] < 0).sort((m, n) => m[1] - n[1]).slice(0, 2).map((x) => x[0] + " " + x[1]).join(", ");
  if (["visitors", "fresh", "returning"].includes(key)) { const w = diff(y.src, p.src); return w ? "by source: " + w : ""; }
  if (key === "bang") { const w = diff(y.chans, p.chans); return w ? "by channel: " + w : ""; }
  if (!sy || !sp) return "";
  const gone = sp.who.filter((w) => !sy.who.includes(w));
  if (key === "watchers") return gone.length ? "not seen: " + gone.slice(0, 5).join(", ") : "";
  if (key === "shops" || key === "sellers") return (gone.length ? "not seen: " + gone.slice(0, 4).join(", ") + ". " : "") + "hours with a scanner " + sy.active + " vs " + sp.active;
  if (key === "full" || key === "pct") {
    const lost = []; for (let h = 0; h < 24; h++) if (sy.hrs[h].got < sp.hrs[h].got) lost.push(h);
    const lab = (x) => (x % 12 || 12) + (x < 12 ? "a" : "p");
    return lost.length ? "thinner at " + lost.slice(0, 8).map(lab).join(" ") + (gone.length ? "; not seen: " + gone.slice(0, 4).join(", ") : "") : "";
  }
  return "";
}
export function unreadLines(hj) {
  const u = hj && hj.unread; if (!u || !u.eq24) return "";
  const pc = (x) => Math.round(x * 100) + "%", out = [pc(u.rate24) + " of " + u.eq24.toLocaleString("en-US") + " equipment rows had no stats read"];
  Object.entries(u.tools || {}).sort((a, b) => b[1].eq24 - a[1].eq24).forEach(([t, o]) => { if (o.eq24) out.push(t + ": " + pc(o.unread_rate24) + " unread of " + o.eq24.toLocaleString("en-US")); });
  const bar = (hj.bars && hj.bars.unread) || 0.5, min = (hj.bars && hj.bars.min_eq) || 20;
  Object.entries(hj.scanners || {}).filter(([, s]) => s.eq24 >= min && s.unread_rate24 > bar).sort((a, b) => b[1].equnread24 - a[1].equnread24).forEach(([w, s]) => {
    out.push("**" + w + "** " + pc(s.unread_rate24) + " unread (" + s.equnread24 + " of " + s.eq24 + "). Most: " + Object.entries(s.equnread_items || {}).slice(0, 4).map(([k, v]) => k + " " + v).join(", "));
  });
  return out.map((x, i) => (i + 1) + ". " + x).join("\n");
}
// what the morning report says about supporters: access that doesn't match a membership, and a mention that was missed
async function kofiMorning(env, today) {
  const out = [], line = accessLine(await env.ACCOUNTS.get("kofi-access", "json"), now()); if (line) out.push(line);
  if ((await switches(env)).kofi_names) {
    const st = await vaultJSON(env, "data/discord_close.json", 300).catch(() => null), late = notNamed((await supporterNames(env)).map((x) => ({ shown: x.name, nk: x.nk })), st && (st.named || {}), today);
    if (late.length) out.push(late.length + (late.length === 1 ? " supporter hasn't" : " supporters haven't") + " been thanked in the market close this month. It's tried again every night.");
  }
  return out;
}
export async function morningScore(env, force) {
  if (!env.DISCORD_BOT_TOKEN || !env.INBOX_DB) return { error: "offline" };
  const today = etParts(Date.now()).day, Y = dayShift(today, -1), P = dayShift(Y, -1), W = dayShift(Y, -7);
  const key = "score:sent:" + today;
  if (!force && (await env.ACCOUNTS.get(key))) return { skipped: true };
  // kept from here on by ownerNote when Discord won't take it; only a crash while adding it up gives the day back
  const tries = Number(await env.ACCOUNTS.get(key + ":tries")) || 0;
  if (!force && tries >= 4) return { skipped: "tried 4 times" };
  await env.ACCOUNTS.put(key + ":tries", String(tries + 1), { expirationTtl: 3 * DAY });
  await env.ACCOUNTS.put(key, "1", { expirationTtl: 3 * DAY });
  try { return await morningSend(env, today, Y, P, W); } catch (e) { if (!force) await env.ACCOUNTS.delete(key); throw e; }
}
async function morningSend(env, today, Y, P, W) {
  const [y, p, w] = await Promise.all([siteDay(env, Y), siteDay(env, P), siteDay(env, W)]);
  const pulse = await vaultJSON(env, "data/pulse.json", 300);
  const sy = scanDay(pulse, Y), sp = scanDay(pulse, P), sw = scanDay(pulse, W);
  const rows = [
    ["Visitors", "visitors", y, p, w], ["Returning", "returning", y, p, w], ["New", "fresh", y, p, w], ["Signed in", "signedIn", y, p, w],
    ["!price answers", "bang", y, p, w], ["Discord /price", "dprice", y, p, w],
    ["Earn page visitors", "earn", y, p, w], ["Watcher downloads", "dl", y, p, w],
    ["Watchers active", "watchers", sy, sp, sw], ["First-day watchers", "newWatchers", sy, sp, sw], ["Shops seen", "shops", sy, sp, sw], ["Unique sellers", "sellers", sy, sp, sw], ["Shops placed in a room", "placedPct", sy, sp, sw],
    ["Fully covered hours", "full", sy, sp, sw], ["Core spots read per hour", "pct", sy, sp, sw]];
  const ch = (a, b) => (b == null ? "n/a" : a === b ? "=" : (a > b ? "▲" : "▼") + (b ? Math.abs(Math.round((a - b) / b * 100)) + "%" : " new"));
  const lines = [], flags = [];
  for (const [lab, k, a, b, c] of rows) {
    if (!a) { lines.push(lab + ": no data yet"); continue; }
    const v = a[k], vb = b ? b[k] : null, vc = c ? c[k] : null, unit = k === "pct" || k === "placedPct" ? "%" : k === "full" ? "/24" : "";
    lines.push("**" + lab + "** " + v + unit + " · " + ch(v, vb) + " vs day before · " + ch(v, vc) + " vs last " + new Date(Date.parse(W + "T12:00:00Z")).toLocaleDateString("en-US", { weekday: "short" }));
    const small = ["watchers", "signedIn", "dl", "full"].includes(k);   // counts where losing one matters
    const drop = (x) => k !== "newWatchers" && x != null && x > 0 && (x - v) / x >= 0.1 && x - v >= (k === "pct" || k === "placedPct" ? 5 : small ? 1 : 2);
    if (drop(vb) || drop(vc)) {
      const why = (k === "placedPct" ? "the FM room couldn't be read off the minimap for most shops" : scoreWhy(k, a, b || c, k in (sy || {}) ? sy : null, drop(vb) ? sp : sw)) || "";
      flags.push(lab + " down " + (drop(vb) ? "vs day before" : "vs last week") + (why ? ": " + why : ""));
    }
  }
  if (sy && sy.newNames && sy.newNames.length) lines.push("New watchers: " + sy.newNames.slice(0, 8).join(", "));
  if (sy && sy.core) lines.push("Core spots: " + sy.core + " room and channel spots with shops on 3 of the last 7 days.");
  const num = lines.map((x, i) => (/^\*\*/.test(x) ? (i + 1) + ". " : "") + x), cut = 8;   // site lines, then scanning
  const f = [{ name: Y + " site (full day, Eastern)", value: num.slice(0, cut).join("\n").slice(0, 1024) }, { name: "Scanning", value: num.slice(cut).join("\n").slice(0, 1024) || "no data yet" }];
  f.push({ name: flags.length ? "Flagged" : "Nothing dropped 10% or more", value: flags.length ? flags.map((x, i) => (i + 1) + ". " + x).join("\n").slice(0, 1024) : "All steady or up." });
  // the morning summary: everything routine in one DM. The stat check's findings, scanner quality, and what the watchdog
  // fixed on its own since yesterday; site down, a job failing twice or stale data still DM at once (watchdogAlert)
  const stat = await env.ACCOUNTS.get("morning:stat:" + today);
  if (stat) f.push({ name: "Stat check", value: stat.replace(/^Stat accuracy report, [0-9-]+\n\n/, "").slice(0, 1024) });
  const wd = await env.ACCOUNTS.get("wd:last", "json").catch(() => null);
  const scan = ((wd && wd.failing) || []).filter((x) => /^scanner health/i.test(String(x)));
  // the unread-stats flags have their own field below, so they're cut from this one
  const scanTx = scan.map((x) => String(x).replace(/^scanner health:\s*/i, "").split("; ").filter((y) => !/no stats read/.test(y)).join("; ")).filter(Boolean);
  if (scanTx.length) f.push({ name: "Scanner quality", value: scanTx.map((x, i) => (i + 1) + ". " + x).join("\n").slice(0, 1024) });
  // the other checks that wait for this summary instead of a DM (wdWorth): still failing as of the last watchdog run
  const other = ((wd && wd.failing) || []).filter((x) => /^(search basics|visitors' browsers|scheduled jobs|jobs on schedule|discord feeds)/i.test(String(x)));
  if (other.length) f.push({ name: "Also needs a look", value: other.map((x, i) => (i + 1) + ". " + String(x)).join("\n").slice(0, 1024) });
  // equipment rows that came in with no stats read, per tool and per scanner, last 24 hours (Nov 30 2026: 34% of equip
  // listings on the board had none). A scanner over half unread is named with its items.
  const hj = await fetch(LIVE_RAW + "data/health.json", { cf: { cacheTtl: 300, cacheEverything: true } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const ur = unreadLines(hj);
  if (ur) f.push({ name: "Equipment stats read, last 24 hours", value: ur.slice(0, 1024) });
  // partner rows the inbox turned away, kept privately for replay (PR 1014): how many, against the limit
  const hl = heldLine(await heldCounts(env), dayShift(new Date().toISOString().slice(0, 10), -1));
  if (hl) f.push({ name: "Turned-away partner rows (kept privately)", value: hl.text.slice(0, 1024) });
  const fixed = ((wd && wd.repairs) || []).filter((x) => x && x.ok && (!x.t || x.t > now() - DAY));
  if (fixed.length) f.push({ name: "The watchdog fixed on its own", value: fixed.map((x, i) => (i + 1) + ". " + x.what).join("\n").slice(0, 1024) });
  // pings only on a day with something to act on: a drop, a scanner or job problem, or a clean copy reading 6 off base
  const loud = flags.length > 0 || scanTx.length > 0 || other.length > 0 || /6 off base/i.test(stat || "") || !!(hl && hl.loud);
  const full = [{ title: "Club FM morning summary", color: flags.length ? 0xe67e22 : 0x2ecc71, fields: f, footer: { text: "Visitors once a day each. Coverage from the pulse file; hours Eastern." } }];
  let sent = 0;
  if ((await switches(env)).morning_report) {
    // one short report every morning; every number goes to the admin inbox without a message
    const traffic = await trafficStats(env, etMidnight(Y), etMidnight(today)).catch(() => null), last = wd || {};
    const says = (n) => { const c = (last.checks || []).find((x) => x.name === n); return n + (c && c.detail ? ": " + c.detail : ""); };
    full[0].fields = morningMore(y, p, traffic).concat(full[0].fields).slice(0, 25);
    await ownerNote(env, "morning", full, "", { keep: true });
    // is the site up and are the prices fresh, as the checks and the board itself say right now
    const board = await fetch(LIVE_RAW + "data/summary-public.json", { headers: { Range: "bytes=0-300" } }).then((r) => (r.ok ? r.text() : "")).catch(() => ""), at = Number((/"at":\s*(\d{10,13})/.exec(board) || [])[1]) || 0;
    const told = await env.INBOX_DB.prepare("SELECT COUNT(*) n FROM ownerfeed WHERE kind = 'alert' AND t > ? AND title LIKE '⚠️%'").bind(now() - DAY).first().catch(() => null);
    const site = { checked: last.at && now() - last.at < 6 * 3600 ? last.at : 0, down: urgentChecks(last), fresh: at > 1e12 ? Math.floor(at / 1000) : at, alerts: (told && told.n) || 0 };
    sent = await ownerNote(env, "morning-flag", [morningReport({ day: Y, last: new Date(Date.parse(W + "T12:00:00Z")).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }), y, p, w, sy, sp, sw, site,
      urgent: urgentChecks(last), later: laterChecks(last).filter((n) => !/^scanner health/i.test(n)).map(says), stat, scanners: scanTx, report: await vaultJSON(env, "data/discord_report.json", 300).then((r) => (r && r.day === today ? r : null)).catch(() => null), held: hl, kofi: await kofiMorning(env, today).catch(() => []) })]);
  } else sent = await ownerNote(env, loud ? "morning-flag" : "morning", full);
  await env.ACCOUNTS.put("score:last", JSON.stringify({ day: Y, y, sy: sy && Object.assign({}, sy, { hrs: undefined }), flags, sent }), { expirationTtl: 40 * DAY });
  return { day: Y, sent, flags, y, sy: sy && Object.assign({}, sy, { hrs: undefined }) };
}

// ---------------------------------------------------------------- Sunday: the weekly recap for Reddit
// Sunday 10 PM Eastern, a DM to the admins: the week's market report as a picture and a PDF (made at 9 PM by the
// weeklyrecap workflow into data/weekly/ on the live branch) with a title, ready for an r/MSClassicWorld image post.
// Nothing is posted anywhere; the owner posts it.
async function redditDraft(env) {
  const day = etParts(Date.now()).day, key = "rdraft:sent:" + day;
  if (await env.ACCOUNTS.get(key)) return;
  const RAW = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/", b = "?b=" + Date.now();
  const rep = await fetch(RAW + "report.json" + b).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [png, pdf] = await Promise.all(["weekly/club-fm-weekly.png", "weekly/club-fm-weekly.pdf"].map((f) => fetch(RAW + f + b).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null)));
  const wk = rep && rep.ranges && rep.ranges.week;
  if (!wk || !png) return;
  await env.ACCOUNTS.put(key, "1", { expirationTtl: 8 * DAY });
  const pct = (x) => (x > 0 ? "+" : "") + Math.round(x) + "%";
  // the title names movers people care about: seen often and worth something, not a 200 meso shirt
  const real = (x) => x && (x.seen || 0) >= 20 && Math.max(x.price || 0, x.was || 0) >= 10000;
  const g = (wk.gainers || []).find(real), l = (wk.losers || []).find(real), st = wk.stats || {};
  const chg = (x) => (x && x.chg != null ? pct(Math.abs(x.chg) <= 5 ? x.chg * 100 : x.chg) : "");
  const title = "FM market recap for the week: " + [g && shown(g.item) + " " + chg(g), l && shown(l.item) + " " + chg(l)].filter(Boolean).join(", ");
  const comment = "weekly recap from " + (st.sales ? st.sales.toLocaleString("en-US") + " " : "") + "real FM sales. every item and category is on maplefm.gg/report.html?ref=reddit#week";
  const fd = new FormData();
  fd.append("payload_json", JSON.stringify({ embeds: [{ title: "Weekly recap for r/MSClassicWorld", color: 0xff4500, description: ("Post the picture as an image post with this title, then the comment under it. Nothing has been posted.\n\n**Title**\n```" + title + "```\n**First comment**\n```" + comment + "```").slice(0, 4000) }] }));
  fd.append("files[0]", new Blob([png], { type: "image/png" }), "club-fm-weekly-" + day + ".png");
  if (pdf) fd.append("files[1]", new Blob([pdf], { type: "application/pdf" }), "Club FM Market Week " + day + ".pdf");
  await env.ACCOUNTS.put("rdraft:last", JSON.stringify({ day, title, comment }), { expirationTtl: 30 * DAY });
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN };
  for (const id of await wdAdmins(env)) {
    const c = await (await fetch((env.DISCORD_API || DISCORD) + "/users/@me/channels", { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, H), body: JSON.stringify({ recipient_id: id }) })).json().catch(() => null);
    if (c && c.id) await fetch((env.DISCORD_API || DISCORD) + "/channels/" + c.id + "/messages", { method: "POST", headers: H, body: fd });
  }
}

// ---------------------------------------------------------------- #deal-feed: Mega Deals, 30 minutes later
// Every deal the board posts to #mega-deals shows up in the public #deal-feed 30 minutes after, so everyone sees
// what the site catches while Mega Deals members keep first look. At most 6 a run, each deal once.
const DEAL_FEED = "1562554135126216804", PRICE_CHECK = "1563559723540815924", PARTNER_LOUNGE = "1563560597864583248";
export async function dealFeedPublic(env, opts) {
  opts = opts || {};
  if (!env.DISCORD_BOT_TOKEN) return;
  const feed = opts.feed || await vaultJSON(env, FEED, 60).catch(() => null);
  if (!Array.isArray(feed) || !feed.length) return;
  // a deal is due 30 minutes after it was caught and stays due for 3 hours, so a run that fails is made up by the next
  // only deals that pinged #mega-deals (10,000+ profit, owner Dec 1 2026): the small ones stay on the board's Mega Deals
  // tab and in watchlist DMs. Dec 5 2026: the public feed was posting +11 and +23 meso flips on snail shells
  const t = opts.now || now(), due = feed.filter((d) => d && d.item && d.key && d.ping !== false && d.t <= t - 30 * 60 && d.t > t - 3 * 3600).sort((a, b) => a.t - b.t);
  if (!due.length) return;
  if ((opts.on || await switches(env)).deal_digest) return;      // the pump's grouped post every 3 hours instead (tools/dealdigest.py)
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" };
  const C = await coinE(env);
  // Windia's market-feed by id once the worlds setup ran; the old #deal-feed until then
  const feedCh = opts.channel || (await worldChannel(env, "Windia", "feed").catch(() => null)) || DEAL_FEED;
  let n = 0;
  for (const d of due) {
    if (n >= 6) break;
    const k = "dealfeed:" + d.key;
    if (await env.ACCOUNTS.get(k)) continue;
    // the item's name as the site shows it: "Hat HP Scroll 10%", not the game's "Hat HP Scroll: Greater" (Dec 5 2026)
    const emb = { title: shown(d.item).slice(0, 80), color: 0xf5c542, url: siteLink("feed", "Windia", { item: d.item, s: d.s, p: d.p, t: d.t }),
      description: "Listed at **" + meso(d.p) + "** " + C + (d.q > 1 ? " each ×" + d.q : "") + " · " + Math.round((d.off || 0) * 100) + "% under typical " + meso(d.typ) + " " + C + (d.flip ? "\n**+" + meso(d.flip) + "** " + C + " to flip" : "") + (d.roll ? " · " + d.roll : ""),
      fields: [{ name: "Spot", value: String(d.where || "?").slice(0, 40), inline: true }, { name: "Caught by", value: String(d.by || "?").slice(0, 24), inline: true }, { name: "Spotted", value: "<t:" + d.t + ":R>", inline: true }],
      footer: { text: "Mega Deals members saw this 30 minutes ago, so it may be gone." } };
    const iid = await kindId(env, d.item).catch(() => 0); if (iid) emb.thumbnail = { url: "https://maplefm.gg/i/" + iid + ".png" };   // the item's own picture
    const r = await fetch(DISCORD + "/channels/" + feedCh + "/messages", { method: "POST", headers: H, body: JSON.stringify({ embeds: [emb] }) }).catch((e) => ({ ok: false, status: 0, text: () => String(e) }));
    // marked done only once Discord took it: Nov 28 the Sai 499,999 deal was marked first, its post failed, and it never showed
    const how = r.ok ? "sent" : r.status && r.status < 500 ? "refused" : "unclear";
    await tally(env, "public deal Windia", how, how === "sent" ? t - d.t : 0);
    if (!r.ok) await env.ACCOUNTS.put("dealfeed:err", JSON.stringify({ t, key: d.key, status: r.status, body: String(await r.text().catch(() => "")).slice(0, 300) }), { expirationTtl: 14 * DAY });
    // refused: nothing is up. Busy, everything waits for the next run; refused for itself, only this one does, and the
    // rest go out (one bad post used to hold back all the others). No clear answer: it may be up, so never again
    if (r.status === 429) break;
    if (how === "refused") continue;
    await env.ACCOUNTS.put(k, how === "sent" ? "1" : "0", { expirationTtl: 3 * DAY });
    n++;
  }
}
// ---------------------------------------------------------------- #zenith-market
// The pump runs big sales and deals on Zenith's scans alone and leaves each post in data/discord_zenith_out.json; this
// posts them in #zenith-market with the bot: a big sale right away, a deal 30 minutes after it was caught (as the
// public #deal-feed does for Windia). Each entry once; nothing older than 3 hours, so a stalled run never floods.
// true: this caller may post k; false: another already did (or is); null: no D1 here, the KV key alone decides
let ZP_MADE = false;
async function zClaim(env, k, t) {
  if (!env.INBOX_DB) return null;
  try {
    if (!ZP_MADE) { await env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS zposted (k TEXT PRIMARY KEY, t INTEGER NOT NULL)").run(); ZP_MADE = true; }
    const r = await env.INBOX_DB.prepare("INSERT OR IGNORE INTO zposted (k, t) VALUES (?, ?)").bind(k, t).run();
    if (Math.random() < 0.02) await env.INBOX_DB.prepare("DELETE FROM zposted WHERE t < ?").bind(t - 3 * DAY).run();
    return !!(r && r.meta && r.meta.changes === 1);
  } catch (e) { return null; }
}
async function zClaimed(env, k) { try { const r = await env.INBOX_DB.prepare("SELECT t FROM zposted WHERE k = ?").bind(k).first(); return (r && r.t) || 0; } catch (e) { return 0; } }
async function zUnclaim(env, k) { try { await env.INBOX_DB.prepare("DELETE FROM zposted WHERE k = ?").bind(k).run(); } catch (e) {} }
export async function zenithOutbox(env, opts) {
  opts = opts || {};
  if (!env.DISCORD_BOT_TOKEN) return { skipped: "no bot" };
  const box = opts.box || await vaultJSON(env, "data/discord_zenith_out.json", 60).catch(() => null);
  if (!Array.isArray(box) || !box.length) return { posted: 0 };
  // Zenith's own channels by id (worlds:ids, from setupWorlds); before the setup ran, the old #zenith-market
  const feedId = opts.feed !== undefined ? opts.feed : await worldChannel(env, "Zenith", "feed");
  const megaId = opts.mega !== undefined ? opts.mega : await worldChannel(env, "Zenith", "mega");
  const old = feedId ? null : await channelByName(env, "zenith-market");
  const feed = feedId || old;
  if (!feed) return { skipped: "no Zenith channel" };
  const t = opts.now || now(), t0 = Date.now(); let n = 0;
  const grouped = !opts.megaOnly && (opts.on || await switches(env)).deal_digest;
  // for the day's totals: what kind of post this is, and how long after it was queued Discord took it
  let cur = null;
  const kindOf = (k, embeds) => { const x = String((embeds[0] || {}).title || ""); return k.startsWith("zout:m:") ? (cur.kind === "recap" ? "Zenith weekly recap" : "Zenith member deal") : cur.kind === "mega_deals" ? "Zenith public deal" : x === "Zenith deals" ? "Zenith deal digest" : /market close/.test(x) ? "Zenith market close" : /wrap/.test(x) ? "Zenith daily wrap" : /^The week in/.test(x) ? "Zenith weekly recap (public)" : "Zenith sale"; };
  const at = () => t + Math.floor((Date.now() - t0) / 1000);      // the moment Discord answered, not the moment this began
  // true: done with it. false: stop here (rate limited, or the channel itself refuses). null: Discord won't take this one
  // post (400), so the ones after it go on (Dec 22 2026: one such post held up all the others for 3 hours)
  const one = async (k, ch, title, embeds) => {
    if (await env.ACCOUNTS.get(k)) return true;
    // one shared record for the fast and 5-minute paths: a claim in D1 (one copy, unlike KV, so two Workers can't
    // both see "not posted" for the same deal). A failed post gives the claim back, so it's tried again.
    const claimed = await zClaim(env, k, t);
    if (claimed === false) return true;
    let r = await chPost(env, ch, title, { embeds, allowed_mentions: { parse: [] } }).catch(() => null);
    // rate limited: wait what Discord asks (up to 10 seconds) and try once more; still limited, it stays queued
    if (r && r.status === 429 && opts.retry429) {
      const j = await r.clone().json().catch(() => ({})), wait = Math.min(10, Number(j.retry_after) || Number(r.headers.get("retry-after")) || 2);
      await (opts.sleep || ((s) => new Promise((ok) => setTimeout(ok, s * 1000))))(wait);
      r = await chPost(env, ch, title, { embeds, allowed_mentions: { parse: [] } }).catch(() => null);
    }
    // no clear answer (Discord failing part way, or none at all): it may have arrived, so it is never sent twice, and
    await tally(env, kindOf(k, embeds), !r || !r.status || r.status >= 500 ? "unclear" : r.ok ? "sent" : "refused", r && r.ok ? at() - cur.t : 0);
    // the minus keeps its time from counting as sent
    if (!r || !r.status || r.status >= 500) { await env.ACCOUNTS.put(k, "-" + at(), { expirationTtl: 2 * DAY }); await env.ACCOUNTS.put("zout:err", JSON.stringify({ t, k, status: r && r.status })); return true; }
    if (!r.ok) { if (claimed) await zUnclaim(env, k); await env.ACCOUNTS.put("zout:err", JSON.stringify({ t, k, status: r && r.status })); return r.status === 400 ? null : false; }
    await env.ACCOUNTS.put(k, String(at()), { expirationTtl: 2 * DAY }); n++; return true;
  };
  for (const e of box.slice().sort((a, b) => a.t - b.t)) {
    if (n >= 6) break;
    if (!e || !e.id || t - e.t > 3 * 3600) continue;
    const deal = e.kind === "mega_deals"; cur = e;
    if (e.kind === "recap") {            // members' weekly recap: their channel only, never the public one
      if (!opts.megaOnly && megaId && (await one("zout:m:" + e.id, megaId + "|forum", e.thread || "The week in the FM", e.embeds || [])) === false) break;
      continue;
    }
    // a deal goes to Zenith's mega-deals forum at once (Mega Deals members), and to market-feed 30 minutes later
    // not after the listing's 12 minutes (until): it is about to be public, and a late post would only disappoint
    const m = deal && megaId && !(e.until && t > e.until) ? await one("zout:m:" + e.id, megaId + "|forum", e.thread || "Zenith deal", (e.embeds || []).map((m) => Object.assign({}, m, { title: "Mega deal" }))) : true;
    if (m === false) break;
    if (m === null) continue;
    if (deal && (opts.megaOnly || t - e.t < 30 * 60)) continue;
    if (opts.megaOnly) continue;
    if (deal && grouped) continue;          // no public copy of each deal: tools/dealdigest.py posts the best few together
    const embeds = (e.embeds || []).map((m) => deal ? Object.assign({}, m, { title: "Zenith deal", url: m.url ? String(m.url).replace("ref=dc-mega-", "ref=dc-feed-") : m.url, footer: { text: "Mega Deals members saw this 30 minutes ago, so it may be gone." } })
      : m);   // sales and the daily wrap keep their own titles (surprise kind, "Zenith daily wrap")
    if ((await one(feedId ? "zout:f:" + e.id : "zout:" + e.id, feed, e.thread || "Zenith", embeds)) === false) break;
  }
  return { posted: n };
}

// One-time intro posts for #deal-feed, #price-check and #partner-lounge, pinned when the bot can pin.
async function channelIntros(env) {
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" };
  const posts = [
    [DEAL_FEED, { embeds: [{ title: "What this channel is", color: 0xf5c542, description: "Every deal Club FM catches in the Free Market lands here **30 minutes after** Mega Deals members see it. Some will be gone by the time you look, and that's the point: it shows what the site finds every day.\n\nWant them the moment they're caught? Mega Deals unlocks by climbing the Scanner Ranks with FM Watcher: https://maplefm.gg/contribute.html" }] }],
    [PRICE_CHECK, { embeds: [{ title: "Price check here", color: 0x6d3fd1, description: "Type **/price** and an item, like `/price work gloves` or `/price claw 60`. The bot answers with the typical sale price, the cheapest listing up right now and today's move, from real Free Market sales.\n\nShort names work: wg, gfa 60, 10 int earring. Full list: https://maplefm.gg/shortcuts.html\nQuestions about a price? Ask in #market-talk." }] }],
    [PARTNER_LOUNGE, { embeds: [{ title: "Welcome, partners", color: 0x9b59b6, description: "This is the private room for streamers who partner with Club FM.\n\n1. Feature requests for your stream go here first.\n2. Setup help for !price and the chat bot: https://maplefm.gg/streamers.html\n3. Your channel's numbers and anything else you need, just ask Maya." }] }],
  ];
  const out = [];
  for (const [ch, body] of posts) {
    const r = await fetch(DISCORD + "/channels/" + ch + "/messages", { method: "POST", headers: H, body: JSON.stringify(body) });
    const m = r.ok ? await r.json() : null;
    let pin = "";
    if (m) { const p = await fetch(DISCORD + "/channels/" + ch + "/pins/" + m.id, { method: "PUT", headers: { Authorization: H.Authorization } }); pin = p.status === 204 ? "pinned" : "pin " + p.status; }
    out.push(ch + " " + r.status + " " + pin);
  }
  return out;
}

// ---------------------------------------------------------------- watchdog DMs
// The Watchdog workflow writes data/watchdog.json on the live branch every 15 minutes. When the set of failing
// checks changes, or it repaired something, every admin gets one DM: what broke, what it fixed, what still needs a hand.
const WD_URL = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/watchdog.json";
function wdEmbeds(wd, prev) {
  const failing = wd.failing || [], was = (prev && prev.failing) || [], fixed = (wd.repairs || []).filter((r) => r.ok);
  const byName = {}; (wd.checks || []).forEach((c) => { byName[c.name] = c; });
  const when = "Checked <t:" + wd.at + ":t>";
  if (failing.length) {
    const lines = failing.map((n) => "**" + n + "**: " + ((byName[n] && byName[n].detail) || "failing"));
    const fields = [{ name: "What's wrong", value: lines.join("\n").slice(0, 1000) }];
    if (fixed.length) fields.push({ name: "Already tried", value: fixed.map((r) => r.what).join("\n").slice(0, 1000) });
    fields.push({ name: "Next", value: fixed.length ? "Watching to see if the fix holds. The daily check-up picks up anything still broken." : "Can't fix this one on its own. The daily check-up will look at it, or ask Claude now." });
    return [{ title: "\u26a0\ufe0f Club FM: " + failing.length + (failing.length === 1 ? " check failing" : " checks failing"), color: 0xe5484d, fields, footer: { text: "Watchdog" }, description: when }];
  }
  const back = was.filter((n) => !failing.includes(n));
  const fields = [];
  if (back.length) fields.push({ name: "Back up", value: back.join(", ").slice(0, 1000) });
  if (fixed.length) fields.push({ name: "Fixed on its own", value: fixed.map((r) => r.what).join("\n").slice(0, 1000) });
  fields.push({ name: "All checks", value: (wd.checks || []).length + " of " + (wd.checks || []).length + " passing" });
  return [{ title: "\u2705 Club FM is healthy", color: 0x2ecc71, fields, footer: { text: "Watchdog" }, description: when }];
}
async function wdAdmins(env) {
  const ids = String(env.ADMIN_IDS || "").split(",").map((x) => x.trim()).filter((x) => /^\d{15,}$/.test(x));
  const saved = (await env.ACCOUNTS.get("wd:admins", "json")) || [];
  return [...new Set(ids.concat(saved))];
}
// Every message the server would DM the owner is kept in the admin inbox (owner, Dec 10 2026: "so I don't need to get
// pings so much on Discord... everything could just be viewed from the admin page"). A kind the owner set to quiet is
// kept and not sent. Site problems, player reports and supporters ping unless the owner turns them off.
export const NOTE_KINDS = [
  { id: "alert", name: "Site problems", what: "A check started failing, a job could not post, or everything is green again.", quiet: false },
  { id: "morning-flag", name: "Morning summary, something flagged", what: "The 8:30 AM summary on a day it has a flag, such as a clean copy reading 6 off base.", quiet: false },
  { id: "report", name: "Player reports", what: "A wrong price, a market trade that did not happen, a quest reward waiting for your OK.", quiet: false },
  { id: "kofi", name: "Ko-fi supporters", what: "A new supporter, or a supporter who connected Discord.", quiet: false },
  { id: "reddit", name: "Reddit watch", what: "Posts worth a reply, with a draft. The watch is switched off right now.", quiet: false },
  { id: "morning", name: "Morning summary, all clear", what: "The 8:30 AM summary on a day with nothing flagged.", quiet: true },
  { id: "scanners", name: "Scanners today", what: "The nightly scanner and credits report.", quiet: true },
  { id: "weekly", name: "Weekly summary", what: "Monday's traffic and coverage numbers against the week before.", quiet: true },
];
let FEED_READY = false;
async function feedReady(env) {
  if (FEED_READY) return;
  await env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS ownerfeed (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT, body TEXT, pinged INTEGER NOT NULL DEFAULT 0)").run();
  await env.INBOX_DB.prepare("CREATE INDEX IF NOT EXISTS ownerfeed_t ON ownerfeed (t)").run();
  FEED_READY = true;
}
export async function noteQuiet(env) {
  const saved = (await env.ACCOUNTS.get("feed:quiet", "json")) || {}, out = {};
  for (const k of NOTE_KINDS) out[k.id] = typeof saved[k.id] === "boolean" ? saved[k.id] : k.quiet;
  return out;
}
// returns how many DMs went out; a quiet kind returns 0 and is still kept. opts.keep: only for the inbox, never a DM
export async function ownerNote(env, kind, embeds, text, opts) {
  opts = opts || {};
  const quiet = opts.keep || (await noteQuiet(env).catch(() => ({})))[kind] === true, has = !!(embeds && embeds.length), kept = [[], []];
  let sent = 0;
  if (!quiet) {
    const ids = await wdAdmins(env), stamp = Date.now();
    const to = async (id, body, part) => {
      const key = "owner|" + kind + "|" + id + "|" + stamp + "|" + part, st = await sendKept(env, id, body, key, "owner:" + kind, { retry: opts.retry, replace: kind === "alert" && !part });
      if (st === "waiting") kept[part].push(key);
      return st === "sent";
    };
    for (const id of ids) {
      if (has && (await to(id, { embeds }, 0))) sent++;
      if (text && (await to(id, { content: String(text).slice(0, 1900), allowed_mentions: { parse: [] }, flags: 4 }, 1)) && !has) sent++;
    }
  }
  try {
    await feedReady(env);
    const t = Math.floor(Date.now() / 1000);
    const keep = async (title, body, part) => {
      const x = await env.INBOX_DB.prepare("INSERT INTO ownerfeed (t, kind, title, body, pinged) VALUES (?, ?, ?, ?, ?)").bind(t, kind, String(title || "").slice(0, 200), JSON.stringify(body).slice(0, 12000), sent ? 1 : 0).run();
      for (const key of kept[part]) await linkNote(env, key, x && x.meta && x.meta.last_row_id);
    };
    for (const e of (has ? embeds : [{ description: String(text || "") }])) await keep(e.title, { description: e.description || "", fields: (e.fields || []).map((f) => ({ name: f.name, value: f.value })), url: e.url || "", footer: (e.footer && e.footer.text) || "", text: "" }, has ? 0 : 1);
    if (text && has) await keep("Draft reply", { description: String(text).slice(0, 4000), fields: [] }, 1);
    await env.INBOX_DB.prepare("DELETE FROM ownerfeed WHERE t < ?").bind(t - 90 * 86400).run();
  } catch (e) { await env.ACCOUNTS.put("feed:err", String(e && e.stack || e).slice(0, 300)).catch(() => {}); }
  return sent;
}
async function saidLately(env, title, secs) {
  try { return !!(await env.INBOX_DB.prepare("SELECT 1 x FROM ownerfeed WHERE title = ? AND t > ? AND pinged > 0 LIMIT 1").bind(title, now() - secs).first()); } catch (e) { return false; }
}
async function adminFeed(req, env, url) {
  if (req.method === "POST") {
    const b = await req.json().catch(() => ({})), k = NOTE_KINDS.find((x) => x.id === b.kind);
    if (!k || typeof b.quiet !== "boolean") return json({ error: "bad kind" }, 400);
    const saved = (await env.ACCOUNTS.get("feed:quiet", "json")) || {}; saved[k.id] = b.quiet;
    await env.ACCOUNTS.put("feed:quiet", JSON.stringify(saved));
    return json({ ok: true, kind: k.id, quiet: b.quiet });
  }
  await feedReady(env);
  const kind = url.searchParams.get("kind") || "", before = Number(url.searchParams.get("before")) || 0;
  let q = "SELECT id, t, kind, title, body, pinged FROM ownerfeed WHERE 1=1", a = [];
  if (kind && NOTE_KINDS.some((x) => x.id === kind)) { q += " AND kind = ?"; a.push(kind); }
  if (before) { q += " AND id < ?"; a.push(before); }
  const rows = (await env.INBOX_DB.prepare(q + " ORDER BY id DESC LIMIT 40").bind(...a).all()).results || [];
  const quiet = await noteQuiet(env);
  return json({ items: rows.map((r) => { let b = {}; try { b = JSON.parse(r.body || "{}"); } catch (e) {} return { id: r.id, t: r.t, kind: r.kind, title: r.title, pinged: !!r.pinged, description: b.description || "", fields: b.fields || [], url: b.url || "", footer: b.footer || "" }; }),
    more: rows.length === 40, kinds: NOTE_KINDS.map((k) => ({ id: k.id, name: k.name, what: k.what, quiet: quiet[k.id] })), jobs: ADMIN_JOBS }, 200, { "Cache-Control": "no-store" });
}
// what runs on its own, in plain words, for the admin page's Schedule list. `file` is the workflow the page looks up for its last run.
const ADMIN_JOBS = [
  { group: "Every few minutes", items: [
    { name: "Live pump", when: "Around the clock", what: "Turns scans into the board's prices and listings.", file: "pump.yml" },
    { name: "Watchdog", when: "Every 15 minutes", what: "Checks the site and data, and repairs what it can.", file: "watchdog.yml" },
    { name: "Maintenance check", when: "Twice an hour", what: "Looks for a Nexon maintenance notice.", file: "maintenance.yml" },
    { name: "Icon shards", when: "Hourly", what: "Keeps item pictures current.", file: "icons.yml" },
    { name: "Coverage map", when: "Every 2 hours", what: "Which Free Market rooms scanners covered.", file: "covmap.yml" },
    { name: "Server jobs", when: "Every 5 minutes", what: "Watchlist DMs, deal feed, Earn name reads, role sync on the hour." } ] },
  { group: "Every day", items: [
    { name: "Morning summary", when: "8:30 AM Eastern", what: "Yesterday's visitors, coverage, flags and the stat check. Lands in this inbox." },
    { name: "Scanners today", when: "Just before midnight Eastern", what: "Each scanner's day and credits. Lands in this inbox." },
    { name: "Market report", when: "Nightly, about 11:55 PM Eastern", what: "The market close and coverage posts in Discord.", file: "report.yml" },
    { name: "Nightly site check", when: "Overnight", what: "Opens every kind of page and checks it.", file: "sitecheck.yml" },
    { name: "Item list", when: "Early morning", what: "Rebuilds the item list scanners read names from.", file: "itemdb.yml" },
    { name: "Scan vault", when: "Early morning", what: "Files the day's scan screenshots.", file: "scanvault.yml" },
    { name: "Item guide", when: "Early morning", what: "Quests, drops, crafting and shops on item cards.", file: "itemguide.yml" },
    { name: "Item pages", when: "Morning", what: "Rebuilds item, monster and map pages.", file: "itempages.yml" },
    { name: "Maps and training data", when: "Morning", what: "Rebuilds maps, monsters and training ranks.", file: "world.yml" },
    { name: "Speed watch", when: "Morning", what: "Times the pages and flags a slowdown.", file: "speedwatch.yml" },
    { name: "Site updates", when: "Evening", what: "The day's plain-English update post in Discord.", file: "news.yml" } ] },
  { group: "Every week", items: [
    { name: "Payday", when: "Friday 8:30 AM Eastern", what: "Builds the week's meso claims. Results are on the Pay tab." },
    { name: "Weekly summary", when: "Monday 9 AM Eastern", what: "The week's numbers against the week before. Lands in this inbox." },
    { name: "Weekly digest", when: "Sunday evening", what: "The week's digest post.", file: "weekly.yml" },
    { name: "Weekly recap files", when: "Sunday night", what: "Builds the recap data.", file: "weeklyrecap.yml" },
    { name: "Search check", when: "Monday morning", what: "Checks how search engines see the site.", file: "seo.yml" },
    { name: "Partner check", when: "Monday morning", what: "Checks the partner listings.", file: "partners.yml" },
    { name: "Fact check", when: "Tuesday morning", what: "Checks skills, maps and monsters against the sources.", file: "factcheck.yml" } ] },
  { group: "Claude tasks", items: [
    { name: "Daily check-up", when: "Daily", what: "Reads the site's health and fixes what it can. Its report is saved in the Claude project." },
    { name: "Watchdog responder", when: "When the watchdog flags something", what: "Looks into a failing check. Its report is saved in the Claude project." },
    { name: "Discord check", when: "Weekly", what: "Tidies the Discord channels. Its report is saved in the Claude project." },
    { name: "Weekly growth", when: "Weekly", what: "Traffic and growth review. Its report is saved in the Claude project." },
    { name: "Patch follow-up", when: "4:23 PM Eastern, through Dec 14", what: "Checks whether the game files have the v3.0.0 numbers still missing." } ] },
];
async function wdDM(env, ids, embeds) {
  let sent = 0;
  for (const id of ids) if ((await dmSend(env, id, { embeds })).status === "sent") sent++;
  return sent;
}
// One DM per incident: when a check starts failing that wasn't failing before, when everything is green again after a
// failure, or when the watchdog fixed something new. A failing check whose wording changes, or one of several clearing
// while others still fail, sends nothing (Nov 15 to 29: 5 of 21 alerts were the same problem reworded).
export function wdWorth(wd, prev) {
  // Only the site being down, a job failing twice (Jobs still failing) or stale data DM at once (Nov 29 2026). Scanner
  // quality, search basics, a first job failure the watchdog re-runs, late jobs, Discord feeds and its own fixes wait
  // for the 8:30 morning summary. One alert when an urgent check starts failing, one all-clear when none is left.
  const nm = (x) => String(x).split(":")[0].trim().toLowerCase();
  const LATER = new Set(["scanner health", "search basics", "visitors' browsers", "scheduled jobs", "jobs on schedule", "discord feeds"]);
  const urgent = (list) => (list || []).map(nm).filter((x) => !LATER.has(x));
  const now = new Set(urgent(wd.failing)), before = new Set(urgent(prev && prev.failing));
  const fresh = [...now].some((x) => !before.has(x));
  const clear = before.size > 0 && now.size === 0;
  return fresh || clear;
}
export async function watchdogAlert(env) {
  if (!env.DISCORD_BOT_TOKEN) return;
  const r = await fetch(WD_URL + "?b=" + Math.floor(Date.now() / 60000), { headers: { "User-Agent": "clubfm-worker" } });
  if (!r.ok) return;
  const wd = await r.json().catch(() => null);
  if (!wd || !wd.at) return;
  const prev = (await env.ACCOUNTS.get("wd:last", "json")) || null;
  if (prev && prev.at >= wd.at) return;
  const sig = (wd.failing || []).join("|") + "#" + (wd.repairs || []).map((x) => x.what).join("|");
  const prevSig = prev ? (prev.failing || []).join("|") + "#" + (prev.repairs || []).map((x) => x.what).join("|") : null;
  const plainOn = (await switches(env)).plain_alerts, news = plainOn ? alertFor(wd, prev) : null;
  // since: when the urgent trouble began, for the message that says it is over
  const urgent = urgentChecks(wd), since = urgent.length ? (prev && prev.since) || wd.at : 0;
  const reminded = urgent.length ? (news === "still" ? wd.at : (prev && prev.reminded) || 0) : 0;
  await env.ACCOUNTS.put("wd:last", JSON.stringify({ at: wd.at, failing: wd.failing || [], repairs: wd.repairs || [], urgent, since, reminded, checks: (wd.checks || []).filter((c) => c && c.ok === false).map((c) => ({ name: c.name, ok: false, detail: c.detail })) }));
  if (plainOn) {
    // the silence alert (wd:silent) says "stopped updating" and "updating again" itself. While it stands, no reminder on
    // top of it; once it said it's over, or is still trying to, no second all-clear
    const quiet = (await env.ACCOUNTS.get("wd:silent", "json").catch(() => null)) || {};
    if (news === "still" && quiet.told) return;
    if (news === "over" && (quiet.over || await saidLately(env, "✅ Club FM is updating again", 2 * 3600))) return;
    if (news) await ownerNote(env, "alert", alertEmbeds(wd, prev));
    return;
  }
  if (prevSig === null || sig === prevSig) return;
  if (!wdWorth(wd, prev)) return;
  await ownerNote(env, "alert", wdEmbeds(wd, prev));
}
async function watchdogTest(me, env) {
  const saved = (await env.ACCOUNTS.get("wd:admins", "json")) || [];
  if (!saved.includes(String(me.id))) await env.ACCOUNTS.put("wd:admins", JSON.stringify(saved.concat([String(me.id)])));
  const r = await fetch(WD_URL + "?b=" + Date.now(), { headers: { "User-Agent": "clubfm-worker" } });
  const live = r.ok ? await r.json().catch(() => null) : null;
  const at = Math.floor(Date.now() / 1000);
  const broken = { at, failing: ["Fresh prices", "!price (api.maplefm.gg)"], repairs: [{ what: "restarted the live pump (prices were stale)", ok: true }],
    checks: [{ name: "Fresh prices", detail: "updated 52 min ago" }, { name: "!price (api.maplefm.gg)", detail: "status 522" }] };
  const healed = { at: at + 900, failing: [], repairs: [], checks: (live && live.checks) || new Array(14).fill({}) };
  const embeds = [{ title: "Sample alerts", description: "This is a test. Here's what the watchdog sends when something breaks, then when it's fixed.", color: 0x6d3fd1 }]
    .concat(wdEmbeds(broken, { failing: [] })).concat(wdEmbeds(healed, broken));
  if (live) embeds.push({ title: "Right now", color: live.ok ? 0x2ecc71 : 0xe5484d, description: (live.ok ? "All " + live.checks.length + " checks passing. " : "Failing: " + live.failing.join(", ") + ". ") + "Last check <t:" + live.at + ":R>." });
  return { sent: await wdDM(env, [String(me.id)], embeds) };
}

// ---------------------------------------------------------------- watchlist DMs
// Mega Deals holders get a Discord DM when a deal lands on an item they star on the board. The board's notifier
// writes the deals it posted to data/discord_dealfeed.json on the live branch (another world's to its own file); every
// account's watchlist is in its synced settings (fm-watch). At most 10 DMs an account a day, one per deal.
const FEED = "data/discord_dealfeed.json", WATCH_FEEDS = { Windia: FEED, Zenith: "data/discord_dealfeed_zenith.json" };
async function hasMega(a, env) {
  if (!a) return false;
  if ((a.kofiTotal || 0) >= KOFI_MEGA || isAdmin(a, env)) return true;
  const ids = await clubRoleIds(env);
  return Array.isArray(a.roles) && a.roles.some((r) => ids.includes(r));
}
// Surprise sale DMs (Nov 29 2026): anyone who stars an item on the board gets a DM when a scanner catches a surprise
// sale of it in their world (well above usual, a record, or a first sale), instead of more server posts. The sales job
// writes every surprise, posted or past the daily cap, to data/discord_surprises.json in the vault. One DM per sale,
// at most 5 an account a day, only sales from the last 30 minutes.
const SUR_DM = { above: "Sold well above usual", record: "Record sale", first: "First sale seen" };
export async function surpriseDMs(env, opts) {
  opts = opts || {};
  if (!env.DISCORD_BOT_TOKEN) return { skipped: "no bot" };
  const box = opts.box || await vaultJSON(env, "data/discord_surprises.json", 60).catch(() => null);
  const t = opts.now || now();
  const fresh = (Array.isArray(box) ? box : []).filter((x) => x && x.item && x.key && t - (x.t || 0) < 30 * 60);
  if (!fresh.length) return { sent: 0 };
  const w = await worldIds(env).catch(() => null), chans = {};
  let cursor, sent = 0, stop = false;
  do {
    const page = await env.ACCOUNTS.list({ prefix: "settings:", cursor });
    for (const k of page.keys) {
      const id = k.name.slice(9);
      const st = await env.ACCOUNTS.get(k.name, "json");
      const set = (st && st.settings) || {};
      let watch = {}; try { watch = JSON.parse(set["fm-watch"] || "{}") || {}; } catch (e) {}
      const names = Object.keys(watch).map((n) => n.toLowerCase());
      if (!names.length) continue;
      const a = await env.ACCOUNTS.get("acct:" + id, "json");
      // their world: their Discord world role (Windia, Zenith or Both; none = Windia)
      const worlds = memberWorlds(w, ((a && a.roles) || []).map(String));
      const hits = fresh.filter((x) => names.includes(String(x.item).toLowerCase()) && worlds.includes(x.world || "Windia"));
      if (!hits.length) continue;
      const dayKey = "sdm-day:" + id + ":" + etDay(t * 1000);
      const had = Number(await env.ACCOUNTS.get(dayKey) || 0); let n = had;
      for (const x of hits) {
        if (n >= 5) break;
        const seenKey = "sdm:" + id + ":" + x.key;
        if (await env.ACCOUNTS.get(seenKey)) continue;
        const why = x.why === "above" ? "well above its usual price" : x.why === "record" ? "a new record" + (x.was ? " (the highest before was " + meso(x.was) + ")" : "") : "the first sale of it our scanners have seen";
        const emb = { title: (SUR_DM[x.why] || "Surprise sale") + ": " + shown(x.item).slice(0, 80), color: 0xf5c542, url: siteLink("sdm", x.world || "Windia", { item: x.item, s: x.s, p: x.p, sold: true }),
          description: "**" + shown(x.item).slice(0, 64) + "**" + (x.cw ? " (" + String(x.cw).slice(0, 40) + ")" : "") + (x.q > 1 ? " ×" + x.q : "") + " sold for **" + meso(x.p) + "** in " + (x.world || "Windia") + ", " + why + ".",
          fields: [{ name: "Seller", value: String(x.s || "?").slice(0, 24), inline: true }, { name: "Spot", value: String(x.where || "?").slice(0, 40), inline: true }, { name: "Caught by", value: String(x.by || "?").slice(0, 24), inline: true }],
          footer: { text: "You star this item on maplefm.gg. Unstar it on the board to stop these." } };
        const r = await dmSend(env, id, { embeds: [emb], allowed_mentions: { parse: [] } }, { key: seenKey, rest: true, chans, sleep: opts.sleep });
        if (r.all) stop = true;
        if (r.status === "closed" || r.status === "later") break;
        if (r.status === "refused") continue;      // the next run tries again while the sale is fresh
        await env.ACCOUNTS.put(seenKey, "1", { expirationTtl: 2 * DAY });
        if (r.status === "sent") { n++; sent++; }
      }
      if (n > had) await env.ACCOUNTS.put(dayKey, String(n), { expirationTtl: 2 * DAY });
      if (stop) return { sent, stopped: "rate limited" };
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return { sent };
}

// Dec 22 2026: only deals of the member's own world(s), as with the surprise DMs (it read Windia's deals alone and sent
// them to everyone, never saying which world); only deals members already have ("sent", tools/discord.py), so a DM never
// comes before their post; and a DM counts as sent only when Discord took it (a refused one was never tried again).
// opts (tests): feeds { world: [deals] }, now.
export async function notifyWatchers(env, opts) {
  opts = opts || {};
  if (!env.DISCORD_BOT_TOKEN) return { skipped: "no bot" };
  const t = opts.now || now(), fresh = []; let total = 0;
  for (const world of Object.keys(WATCH_FEEDS)) {
    const feed = opts.feeds ? opts.feeds[world] : await vaultJSON(env, WATCH_FEEDS[world], 60).catch(() => null);
    if (Array.isArray(feed)) feed.forEach((d) => { if (d && d.t >= t - 20 * 60 && d.item && d.sent) fresh.push(Object.assign({}, d, { world })); });
  }
  if (!fresh.length) return { sent: 0 };
  const w = await worldIds(env).catch(() => null), chans = {};
  let cursor, stop = false;
  do {
    const page = await env.ACCOUNTS.list({ prefix: "settings:", cursor });
    for (const k of page.keys) {
      const id = k.name.slice(9);
      const st = await env.ACCOUNTS.get(k.name, "json");
      let watch = {}; try { watch = JSON.parse((st && st.settings && st.settings["fm-watch"]) || "{}"); } catch (e) {}
      const names = Object.keys(watch || {}).map((n) => n.toLowerCase());
      if (!names.length) continue;
      const starred = fresh.filter((d) => names.includes(String(d.item).toLowerCase()));
      if (!starred.length) continue;
      const a = await env.ACCOUNTS.get("acct:" + id, "json");
      // their world: their Discord world role (Windia, Zenith or Both; none = Windia)
      const worlds = memberWorlds(w, ((a && a.roles) || []).map(String)), hits = starred.filter((d) => worlds.includes(d.world));
      if (!hits.length || !(await hasMega(a, env))) continue;
      const dayKey = "dm-day:" + id + ":" + etDay(t * 1000), had = Number(await env.ACCOUNTS.get(dayKey) || 0);
      let sent = had;
      for (const d of hits) {
        if (sent >= 10) break;
        const seenKey = "dm:" + id + ":" + (d.world === "Windia" ? "" : d.world + "|") + d.key;
        if (await env.ACCOUNTS.get(seenKey)) continue;
        const emb = { title: "Watchlist deal: " + shown(d.item).slice(0, 80), color: 0x2ecc71,
          description: "**" + shown(d.item).slice(0, 64) + "** listed at **" + meso(d.p) + "**" + (d.q > 1 ? " each ×" + d.q : "") + " in " + d.world + "\n**+" + meso(d.flip) + "** to flip · " + Math.round(d.off * 100) + "% under typical " + meso(d.typ) + (d.roll ? " · " + d.roll : ""),
          fields: [{ name: "Seller", value: String(d.s || "?").slice(0, 24), inline: true }, { name: "Spot", value: String(d.where || "?").slice(0, 40), inline: true }, { name: "Caught by", value: String(d.by || "?").slice(0, 24), inline: true }],
          url: siteLink("watch", d.world, { item: d.item, t: d.t, code: await linkCode(env, { item: d.item, w: d.world, s: d.s, p: d.p, ask: d.ask, q: d.q, t: d.start || d.t }) }), footer: { text: "You star this item on maplefm.gg. Listed in the last 20 minutes; it may already be gone." } };
        const r = await dmSend(env, id, { embeds: [emb] }, { key: seenKey, rest: true, chans, sleep: opts.sleep });
        if (r.all) stop = true;
        if (r.status === "closed" || r.status === "later") break;      // closed: asked again tomorrow; later: the next run, while the deal is fresh
        if (r.status === "refused") continue;                           // the next run tries again
        await env.ACCOUNTS.put(seenKey, "1", { expirationTtl: 2 * DAY });   // taken, or no clear answer: it may have arrived, so never twice
        if (r.status === "sent") { sent++; total++; }
      }
      if (sent > had) await env.ACCOUNTS.put(dayKey, String(sent), { expirationTtl: 2 * DAY });
      if (stop) return { sent: total, stopped: "rate limited" };
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return { sent: total };
}

// stat alerts (alerts.js): saved per account, only for Mega Deals holders
async function alertsGet(req, env) {
  const a = await whoami(req, env);
  if (!a) return json({ signedIn: false, allowed: false, alerts: [] });
  const allowed = await hasMega(a, env);
  return json({ signedIn: true, allowed, max: ALERT_MAX, alerts: allowed ? ((await env.ACCOUNTS.get("alerts:" + a.id, "json")) || []) : [] }, 200, { "Cache-Control": "no-store" });
}
async function alertsPut(req, env) {
  const a = await whoami(req, env);
  if (!a) return json({ error: "sign in first" }, 401);
  if (!(await hasMega(a, env))) return json({ error: "Stat alerts are for Mega Deals: Ko-fi Tiger tier and up, $100 of Ko-fi support in total, or 50,000 sales caught scanning." }, 403);
  const b = await req.json().catch(() => ({}));
  const list = (Array.isArray(b.alerts) ? b.alerts : []).map(cleanAlert).filter(Boolean);
  if (list.length > ALERT_MAX) return json({ error: "Up to " + ALERT_MAX + " alerts." }, 400);
  const seen = new Set(), out = list.filter((x) => !seen.has(x.id) && seen.add(x.id));
  await env.ACCOUNTS.put("alerts:" + a.id, JSON.stringify(out));
  await reindex(env, String(a.id), out);
  return json({ ok: true, alerts: out });
}
function alertCtx(env) {
  const chans = {}; let w;
  return {
    hasMega: (acct) => hasMega(acct, env), meso, linkCode: (rec) => linkCode(env, rec),
    worlds: async (acct) => { if (w === undefined) w = await worldIds(env).catch(() => null); return memberWorlds(w, ((acct && acct.roles) || []).map(String)); },
    base: async (item) => { const d = await itemdb(env); return (d[String(item).toLowerCase()] || {}).base || null; },
    dm: (id, emb, key) => dmSend(env, id, { embeds: [emb] }, { key, rest: true, chans }),
  };
}

// ---------------------------------------------------------------- admin
// The owner's admin page (maplefm.gg/admin/, Dec 10 2026): every admin page, report and outside dashboard in one place.
// The list lives here, behind the admin check, so the page itself holds nothing for anyone else to read.
// The Home, Pay and Scanners tabs are built by /admin/overview (earn.js). These are the other tabs.
// page: a page on the site. report: a read on this Worker, shown as a table inside the admin page. link: an outside
// dashboard. Nothing listed here changes anything when opened.
const ADMIN_HUB = { tabs: [
  { id: "market", title: "Market", blurb: "Listings, deals and stat reads.", items: [
    { name: "Live feed", what: "Listings and sales as scanners send them, with who sent each.", page: "/admin/live/" },
    { name: "Buyer focus", what: "The items you want watched closely for deals.", page: "/admin/focus/" },
    { name: "Quest reward reports", what: "Rewards players reported, waiting for a second report or your OK.", page: "/admin/quest-reports/" },
    { name: "Stat read report", what: "Impossible stat reads set aside, and any unscrolled copy reading 6 off base.", report: "/admin/stats-report" },
    { name: "Player market check", what: "The player market's listings against the Discord posts.", report: "/admin/market" } ] },
  { id: "site", title: "Site", blurb: "Who is visiting and how fast it loads.", items: [
    { name: "Traffic", what: "Visitors and what they opened, last 24 hours.", report: "/admin/traffic" },
    { name: "Speed", what: "How fast the site loaded for real visitors, last 7 days.", report: "/admin/speed?d=7" },
    { name: "Referrals", what: "Visits that came from partner links such as Leafline.", report: "/admin/refs" } ] },
  { id: "discord", title: "Discord", blurb: "The server, its roles and the bots.", items: [
    { name: "Open the Discord server", what: "The Club FM server.", link: "https://discord.com/channels/1562552872606892132" },
    { name: "Channel access", what: "Which roles can see and post in each channel.", report: "/admin/channels" },
    { name: "World roles", what: "The Windia and Zenith roles and channels.", report: "/admin/worlds" },
    { name: "Mega Deals and Ko-fi", what: "Who has Mega Deals and why, who has it after leaving, who should have it, and who may be named in the market close.", report: "/admin/kofi" },
    { name: "Brand check", what: "Server icon, bot names and avatars against the Club FM look.", report: "/admin/brand" },
    { name: "Price bot on Twitch", what: "Where the !price bot is running and its last replies.", report: "/admin/twitchbot" } ] },
  { id: "links", title: "Dashboards", blurb: "Everything that lives outside the site.", items: [
    { name: "Cloudflare", what: "The server, its database and storage, and the bill.", link: "https://dash.cloudflare.com/" },
    { name: "GitHub checks and builds", what: "Every scheduled job and site check, with pass or fail.", link: "https://github.com/maplefm/maplefm.github.io/actions" },
    { name: "Ko-fi", what: "Donations and memberships.", link: "https://ko-fi.com/manage" },
    { name: "Google Ads", what: "The search ad test.", link: "https://ads.google.com/" },
    { name: "Google Search Console", what: "How the site shows on Google.", link: "https://search.google.com/search-console" },
    { name: "Bing Webmaster", what: "How the site shows on Bing.", link: "https://www.bing.com/webmasters" },
    { name: "Hetzner", what: "The stream reader's server.", link: "https://console.hetzner.cloud/" },
    { name: "Porkbun", what: "The maplefm.gg domain.", link: "https://porkbun.com/account/domainsSpeedy" },
    { name: "Google Workspace", what: "The hello@maplefm.gg mailbox.", link: "https://admin.google.com/" } ] } ],
  // every signed-in account, for the Scanners tab's "All accounts" view
  accounts: "/admin" };

function isAdmin(a, env) {
  // By Discord account id only (Dec 10 2026). It used to accept a username too, and a Discord username can be changed
  // and then taken by someone else, so a name in ADMIN_IDS would have let whoever holds that name in. An id never changes
  // hands. Anything in ADMIN_IDS that isn't a numeric id is ignored.
  const ids = String(env.ADMIN_IDS || "").split(",").map(s => s.trim()).filter((x) => /^\d{15,}$/.test(x));
  return !!a && /^\d{15,}$/.test(String(a.id)) && ids.includes(String(a.id));
}

async function admin(req, env) {
  const me = await whoami(req, env);
  if (!isAdmin(me, env)) return json({ error: "admin only" }, 403);
  const rows = [];
  const rolesAt = Number(await env.ACCOUNTS.get("roles:at")) || 0;
  let cursor;
  do {
    const page = await env.ACCOUNTS.list({ prefix: "acct:", cursor });
    for (const k of page.keys) {
      const a = await env.ACCOUNTS.get(k.name, "json");
      if (a) rows.push({ ...publicView(a), username: a.username, paypal: a.paypal, kofiTotal: a.kofiTotal || 0, roles: a.roles || [], rolesSynced: Math.max(a.rolesSynced || 0, a.inGuild === false ? 0 : rolesAt), rolesFailed: a.rolesFailed || 0, inGuild: a.inGuild, discordCreated: a.discordCreated, lastSeen: a.lastSeen, note: a.note || "" });
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  rows.sort((x, y) => (y.created || 0) - (x.created || 0));
  return json({ accounts: rows });
}

async function adminNote(req, env) {
  const me = await whoami(req, env);
  if (!isAdmin(me, env)) return json({ error: "admin only" }, 403);
  const b = await req.json().catch(() => ({}));
  const a = await env.ACCOUNTS.get("acct:" + String(b.id || ""), "json");
  if (!a) return json({ error: "no such account" }, 404);
  if (typeof b.note === "string") a.note = b.note.slice(0, 500);
  if (typeof b.locked === "boolean") a.locked = b.locked;
  await env.ACCOUNTS.put("acct:" + a.id, JSON.stringify(a));
  return json({ ok: true });
}

// ---------------------------------------------------------------- Discord roles from the ranks
// Hourly, with the bot token set: every account that set an in-game name gets the tier role its sales
// caught earn (Scout up to Mythic), the number one scanner gets Crown. Roles are matched by name, so
// renaming a role in Discord is enough to change what is handed out. Nothing is removed from the owner.
// What Discord says about everyone is read first, in one list, and saved before anything else is needed: a role taken away
// (Mega Deals above all) has to show on the site within the hour, also when the ranks can't be read (Dec 22 2026: it was
// one question per account, answered "too many" part of the way, and none at all without the ranks).
async function serverMembers(H) {
  const out = new Map(); let after = "0";
  for (let page = 0; page < 20; page++) {
    let r = null;
    for (let i = 0; i < 3; i++) {
      r = await fetch(DISCORD + "/guilds/" + GUILD + "/members?limit=1000&after=" + after, { headers: H }).catch(() => null);
      if (!r || r.status !== 429) break;
      const j = await r.json().catch(() => ({})); await new Promise((ok) => setTimeout(ok, Math.min(Number(j.retry_after) || 1, 10) * 1000 + 50));
    }
    const ms = r && r.ok ? await r.json().catch(() => null) : null;
    if (!Array.isArray(ms)) return null;                 // half a list would read as people who left
    for (const m of ms) if (m.user && !m.user.bot) out.set(String(m.user.id), { roles: (m.roles || []).map(String), name: m.nick || m.user.global_name || m.user.username || "" });
    if (ms.length < 1000) return out.size ? out : null;
    after = ms[ms.length - 1].user.id;
  }
  return null;
}
const sameRoles = (a, b) => (a || []).length === b.length && b.every((x) => (a || []).includes(x));
export async function syncRoles(env) {
  if (!env.DISCORD_BOT_TOKEN) return;
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" };
  const roles = await (await fetch(DISCORD + "/guilds/" + GUILD + "/roles", { headers: H })).json().catch(() => null);
  const members = await serverMembers(H);
  if (!members) { await env.ACCOUNTS.put("roles:err", String(now()), { expirationTtl: 30 * DAY }); return; }      // the next hour tries again; what the site knew stays
  const accounts = []; let cursor;
  do {
    const page = await env.ACCOUNTS.list({ prefix: "acct:", cursor });
    for (const k of page.keys) {
      const a = await env.ACCOUNTS.get(k.name, "json");
      if (!a) continue;
      const m = members.get(String(a.id)), have = m ? m.roles : [];
      if (!sameRoles(a.roles, have) || (a.inGuild !== false) !== !!m) { a.roles = have; a.inGuild = !!m; await env.ACCOUNTS.put(k.name, JSON.stringify(a)); }
      if (m) accounts.push({ key: k.name, id: String(a.id), ign: a.ign || "", total: a.kofiTotal || 0, failedBefore: a.rolesFailedBefore || 0 });
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  await env.ACCOUNTS.put("roles:at", String(now()));
  if (!Array.isArray(roles)) return;
  const byName = {}; for (const r of roles) byName[r.name.toLowerCase()] = r.id;
  const tierIds = TIERS.map(t => byName[t[1].toLowerCase()]).filter(Boolean);
  const crownId = byName["crown"], megaId = byName["mega deals"];
  const ranks = await (await fetch("https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/ranks.json", { cf: { cacheTtl: 300 } })).json().catch(() => null);
  const sales = ranks && ranks.who ? {} : null;
  if (sales) for (const [n, days] of Object.entries(ranks.who)) { let t = 0; for (const v of Object.values(days)) t += v[0] || 0; const k = n.toLowerCase(); sales[k] = Math.max(sales[k] || 0, t); }
  const top = sales && Object.entries(sales).sort((a, b) => b[1] - a[1])[0];
  if (sales) for (const a of accounts) {
    if (!a.ign) continue;
    const n = sales[a.ign.toLowerCase()] || 0;
    const tier = TIERS.find(t => n >= t[0]);
    const want = new Set(); if (tier && byName[tier[1].toLowerCase()]) want.add(byName[tier[1].toLowerCase()]);
    if (crownId && top && top[0] === a.ign.toLowerCase() && n > 0) want.add(crownId);
    const m = members.get(a.id), have = new Set(m.roles);
    // Mega Deals is earned by scanning, or by $100 on Ko-fi; it is never taken here (kofiAccess below looks after that)
    const lifetime = Number(await env.ACCOUNTS.get("kofi:" + a.id) || 0);
    if (megaId && (n >= MEGA_AT || lifetime >= KOFI_MEGA)) want.add(megaId);
    let changed = false, failed = 0;
    const managed = tierIds.concat(crownId ? [crownId] : []).concat(megaId && want.has(megaId) ? [megaId] : []);
    for (const id of managed) {
      if (want.has(id) && !have.has(id)) { if (await setRole(H, a.id, id, true)) { have.add(id); changed = true; } else failed++; }
      if (!want.has(id) && have.has(id) && !isAdmin(a, env)) { if (await setRole(H, a.id, id, false)) { have.delete(id); changed = true; } else failed++; }
    }
    m.roles = [...have];
    // a failed call (bot role below the tier roles, say) is retried next hour. Read again first: the player may have saved
    // something while Discord was answering
    if (changed || failed !== a.failedBefore) await patchAccount(env, a.key, { roles: m.roles, rolesSynced: now(), rolesFailed: failed, rolesFailedBefore: failed });
  }
  await kofiAccess(env, H, roles, members, accounts, sales).catch((e) => env.ACCOUNTS.put("kofi-access:err", String(e && e.stack || e).slice(0, 300), { expirationTtl: 30 * DAY }));
}
async function setRole(H, uid, rid, on) {
  const r = await fetch(DISCORD + "/guilds/" + GUILD + "/members/" + uid + "/roles/" + rid, { method: on ? "PUT" : "DELETE", headers: on ? H : { Authorization: H.Authorization } }).catch(() => ({}));
  return !!r.ok;
}
async function patchAccount(env, key, what) {
  const a = await env.ACCOUNTS.get(key, "json"); if (a) await env.ACCOUNTS.put(key, JSON.stringify(Object.assign(a, what)));
}
// Hourly, after the roles: everyone with Mega Deals and what stands behind it (kofi.js). It only counts, unless a switch
// says more. kofi_truth: whoever is owed Mega Deals and hasn't got it gets it (Ko-fi's bot can add the tier role to someone
// who comes back long after the thank-you went out). kofi_end: a role left behind by a membership that ended is taken
// back after 3 days. A role someone was given by hand is never touched.
async function kofiAccess(env, H, roles, members, accounts, sales) {
  const id = (n) => (roles.find((r) => r.name.toLowerCase() === n.toLowerCase()) || {}).id, ids = { mega: id("Mega Deals"), club: id("Club"), tiers: KOFI_PERKS.map((t) => id(t[0])) };
  if (!ids.mega) return;
  const on = await switches(env), subs = {}, totals = {}, knew = {}, caught = sales ? {} : null;
  if (sales) for (const a of accounts) if (a.ign) caught[a.id] = sales[a.ign.toLowerCase()] || 0;
  // only the people this is about are looked up: holders, tier members, and everyone Ko-fi ever told us about
  const known = new Set(); let cursor;
  do { const p = await env.ACCOUNTS.list({ prefix: "kofi:", cursor }); p.keys.forEach((k) => known.add(k.name.slice(5))); cursor = p.list_complete ? null : p.cursor; } while (cursor);
  const flat = new Map([...members].map(([u, m]) => [u, m.roles]));
  for (const [u, r] of flat) if (known.has(u) || r.includes(ids.mega) || ids.tiers.some((x) => x && r.includes(x))) {
    subs[u] = await env.ACCOUNTS.get("kofi-sub:" + u, "json"); totals[u] = known.has(u) ? Number(await env.ACCOUNTS.get("kofi:" + u) || 0) : 0;
    for (const t of KOFI_PERKS.slice(MEGA_TIER)) if (await env.ACCOUNTS.get("kofi-welcomed:" + u + ":" + t[0])) knew[u] = true;
  }
  const rep = accessReport({ now: now(), members: flat, ids, subs, totals, knew, sales: caught, owners: await wdAdmins(env), was: await env.ACCOUNTS.get("kofi-access", "json") });
  const move = async (list, want) => { const ok = []; for (const u of list.slice(0, 10)) if (await setRole(H, u, ids.mega, want)) { ok.push(u); await patchAccountRole(env, u, ids.mega, want); } return ok; };
  if (on.kofi_truth) { rep.given = await move(rep.missing, true); rep.missing = rep.missing.filter((u) => !rep.given.includes(u)); }
  if (on.kofi_end) { rep.taken = await move(toEnd(rep), false); rep.ended = rep.ended.filter((u) => !rep.taken.includes(u)); rep.taken.forEach((u) => delete rep.since[u]); }
  await env.ACCOUNTS.put("kofi-access", JSON.stringify(rep));
  if ((rep.taken || []).length) await ownerNote(env, "kofi", [{ title: "Mega Deals ended for " + (rep.taken.length === 1 ? "1 former member" : rep.taken.length + " former members"), color: 0xf6c94a, description: rep.taken.map((u) => "<@" + u + ">").join(", ") + "\nTheir Ko-fi membership is over. If one of them should keep it, give the Club role by hand." }]).catch(() => {});
}
async function patchAccountRole(env, id, role, on) {
  const a = await env.ACCOUNTS.get("acct:" + id, "json"); if (!a) return;
  const r = (a.roles || []).filter((x) => x !== role); if (on) r.push(role); await env.ACCOUNTS.put("acct:" + id, JSON.stringify(Object.assign(a, { roles: r })));
}
// the owner's view of it, names included: /admin/kofi. Reading it changes nothing.
async function kofiAdmin(env) {
  const rep = (await env.ACCOUNTS.get("kofi-access", "json")) || null, names = await supporterNames(env), at = await env.ACCOUNTS.get("roles:at");
  if (!rep) return { checked: "Not yet. It runs once an hour." };
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN }, who = (await serverMembers(H)) || new Map();
  const list = (a) => a.map((id) => ({ name: (who.get(id) || {}).name || "left the server", since: rep.since[id] ? new Date(rep.since[id] * 1000).toISOString().slice(0, 10) : "" }));
  return { checked: new Date(rep.at * 1000).toISOString(), rolesReadFromDiscord: at ? new Date(Number(at) * 1000).toISOString() : "", haveMegaDeals: rep.holders, because: rep.why,
    membershipEndedButStillHaveIt: list(rep.ended), givenByHand: list(rep.byHand), shouldHaveItAndDont: list(rep.missing), noPaymentIn35Days: list(rep.unpaid), noPaymentSeenYet: list(rep.unseen), couldntTell: list(rep.unsure),
    marketCloseNames: names.map((x) => ({ supporter: (who.get(x.id) || {}).name || "", tier: x.tier, shownAs: x.name || "", why: x.why || "" })) };
}
// every supporter in a tier that comes with a mention: the name to print, or why there is none
async function supporterNames(env, members, roles) {
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN };
  roles = roles || await (await fetch(DISCORD + "/guilds/" + GUILD + "/roles", { headers: H })).json().catch(() => null); members = members || await serverMembers(H);
  if (!Array.isArray(roles) || !members) return [];
  const tiers = KOFI_PERKS.map((t) => (roles.find((r) => r.name.toLowerCase() === t[0].toLowerCase()) || {}).id), out = [];
  for (const [id, m] of members) {
    const ti = Math.max(-1, ...tiers.map((r, i) => (r && m.roles.includes(r) ? i : -1)));
    if (ti < MEGA_TIER) continue;
    const [sub, rec, a] = await Promise.all([env.ACCOUNTS.get("kofi-sub:" + id, "json"), env.ACCOUNTS.get("kofi-name:" + id, "json"), env.ACCOUNTS.get("acct:" + id, "json")]);
    out.push(Object.assign({ id, tier: KOFI_PERKS[ti][0], nk: (await hmac(env.SESSION_SECRET || "x", "kofi-name|" + id)).slice(0, 12) }, nameState(ti, sub, rec, a && a.ign, now())));
  }
  return out;
}
async function kofiNamePress(env, it) {
  const id = String(((it.member && it.member.user) || it.user || {}).id || ""); if (!id) return { type: 4, data: { content: "Discord didn't say who pressed it. Try again.", flags: 64 } };
  const a = await env.ACCOUNTS.get("acct:" + id, "json"), r = nameAnswer(it, a && a.ign, now());
  if (r.save) {
    await env.ACCOUNTS.put("kofi-name:" + id, JSON.stringify(r.save));
    await ownerNote(env, "kofi", [{ title: "💛 A supporter answered about their name", color: 0xf6c94a, description: "<@" + id + "> " + (r.save.ok ? "may be named in the market close as **" + (r.save.name || a.ign) + "**." : "doesn't want their name shown.") }]).catch(() => {});
  }
  return r.reply;
}

// The roles the site and Ko-fi hand out, created once if missing. Tier roles come from TIERS; the rest are
// the Ko-fi tiers (Famed, Chill Guy, Scroll Boomer, Whale, Jimothy) and the two deal doors (Club, Mega Deals).
const ROLE_COLORS = { Immortal: 0x4b3ad1, Titan: 0x1fa3a3, "Mega Deals": 0xff5c5c, Suuushi: 0x61d4f0, curryishott: 0x3ddc84, Tiger: 0xf6c94a, FangBlade: 0x7c4dff, "Beta Tester": 0xf0c040 };
// the Ko-fi tier roles, a nod to the first GMS #1 race; older names fold into the new ones so Ko-fi's mapping holds
const ROLE_RENAMES = { Famed: "Suuushi", "Chill Guy": "curryishott", "Scroll Boomer": "Tiger", Whale: "FangBlade", Jimothy: "Beta Tester" };
// Registers the slash commands on the Club FM server. Run once, and again whenever a command changes.
const APP_ID = "1562655420441694289";
// /price everywhere: a global command that any server can add (guild install) and any player can carry into any
// chat or DM (user install). The guild-only copy on the Club FM server is cleared so it doesn't show twice.
async function setupCommands(env) {
  if (!env.DISCORD_BOT_TOKEN) return { error: "no bot token" };
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" };
  const cmds = [{ name: "price", description: "Price check a MapleStory Classic item from Club FM's watched sales",
    integration_types: [0, 1], contexts: [0, 1, 2],
    options: [{ type: 3, name: "item", description: "Item name or chat shortcut (gfa 60, wg), start typing for suggestions", required: true, autocomplete: true }] },
    { name: "build", description: "A Club FM build guide at any level: stats, AP, skills and SP", integration_types: [0, 1], contexts: [0, 1, 2],
      options: [{ type: 3, name: "build", description: "The build, start typing for suggestions (Sindit, Assassin, Hunter...)", required: true, autocomplete: true },
        { type: 4, name: "level", description: "Character level, 1 to 70 (empty shows the finished build at 70)", required: false, min_value: 1, max_value: 70 }] },
    { name: "market", description: "What Club FM members are selling, cheapest first", integration_types: [0, 1], contexts: [0, 1, 2],
      options: [{ type: 3, name: "item", description: "An item, or leave empty for the newest listings", required: false, autocomplete: true }] },
    { name: "sell", description: "List an item for sale on maplefm.gg and in #selling", integration_types: [0], contexts: [0],
      options: [{ type: 3, name: "item", description: "The item, start typing for suggestions", required: true, autocomplete: true },
        { type: 3, name: "price", description: "Price each in mesos, like 15m or 800k", required: true },
        { type: 4, name: "qty", description: "How many (default 1)", required: false, min_value: 1, max_value: 9999 },
        { type: 3, name: "ign", description: "Your in-game name (saved from the site if you set one)", required: false },
        { type: 3, name: "stats", description: "Equip stats, like +5 ATT", required: false },
        { type: 3, name: "note", description: "Anything a buyer should know", required: false }] }];
  // /crew goes live with Crew Pay (pay.json crew.on); until then it isn't registered
  const cs = await crewSettings(env).catch(() => null);
  if (cs && cs.on) cmds.push({ name: "crew", description: "Your Club FM crew link and this week's crew mesos (only you see it)", integration_types: [0, 1], contexts: [0, 1, 2] });
  const g = await fetch(DISCORD + "/applications/" + APP_ID + "/commands", { method: "PUT", headers: H, body: JSON.stringify(cmds) });
  const clear = await fetch(DISCORD + "/applications/" + APP_ID + "/guilds/" + GUILD + "/commands", { method: "PUT", headers: H, body: "[]" });
  const inst = { scopes: ["applications.commands"], permissions: "0" };
  const app = await fetch(DISCORD + "/applications/@me", { method: "PATCH", headers: H, body: JSON.stringify({
    integration_types_config: { "0": { oauth2_install_params: inst }, "1": { oauth2_install_params: inst } },
    description: "Price checks for the MapleStory Classic Free Market. /price any item, from sales players watched happen. maplefm.gg" }) });
  return { global: g.status, guildCleared: clear.status, app: app.status, appResult: app.ok ? "ok" : await app.text() };
}

// The webhooks on the Club FM server, as the GitHub secrets want them (DISCORD_HOOKS is a JSON map by kind).
const HOOK_KIND = { "big sales": "big_sales", "ranks": "ranks", "market close": "market_close", "site updates": "site", "maple news": "news" };
async function hookPack(env) {
  const r = await fetch(DISCORD + "/guilds/" + GUILD + "/webhooks", { headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN } });
  if (!r.ok) return { error: "discord " + r.status, detail: await r.text() };
  const list = await r.json(), map = {}, out = { found: [] };
  for (const w of list) {
    if (!w.token) continue;
    const url = "https://discord.com/api/webhooks/" + w.id + "/" + w.token, n = String(w.name || "").toLowerCase();
    out.found.push(w.name);
    if (HOOK_KIND[n]) map[HOOK_KIND[n]] = url;
    if (n === "mega deals") out.DISCORD_HOOK_DEALS = url;
    if (n === "weekly digest") out.DISCORD_HOOK_DIGEST = url;
  }
  out.DISCORD_HOOKS = JSON.stringify(map);
  return out;
}

async function setupRoles(env) {
  if (!env.DISCORD_BOT_TOKEN) return { error: "no bot token" };
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" };
  const roles = await (await fetch(DISCORD + "/guilds/" + GUILD + "/roles", { headers: H })).json();
  if (!Array.isArray(roles)) return { error: "couldn't list roles", detail: roles };
  const made = [], failed = [], renamed = [];
  for (const r of roles) {
    const to = ROLE_RENAMES[r.name]; if (!to) continue;
    const body = { name: to, hoist: to === "Beta Tester" || to === "FangBlade" }; if (ROLE_COLORS[to]) body.color = ROLE_COLORS[to];
    const x = await fetch(DISCORD + "/guilds/" + GUILD + "/roles/" + r.id, { method: "PATCH", headers: H, body: JSON.stringify(body) });
    if (x.ok) { r.name = to; renamed.push(to); } else failed.push([r.name + " -> " + to, x.status]);
  }
  const have = new Set(roles.map(r => r.name.toLowerCase()));
  const want = TIERS.map(t => t[1]).concat(["Crown", "Club", "Mega Deals", "Suuushi", "curryishott", "Tiger", "FangBlade", "Beta Tester"]);
  for (const name of want) {
    if (have.has(name.toLowerCase())) continue;
    const body = { name, hoist: name === "Mega Deals" || name === "FangBlade" || name === "Beta Tester", mentionable: false };
    if (ROLE_COLORS[name]) body.color = ROLE_COLORS[name];
    const r = await fetch(DISCORD + "/guilds/" + GUILD + "/roles", { method: "POST", headers: H, body: JSON.stringify(body) });
    if (r.ok) made.push(name); else failed.push([name, r.status]);
  }
  await env.ACCOUNTS.delete("clubroles2");
  return { made, renamed, failed };
}

// ---------------------------------------------------------------- Ko-fi
// Ko-fi posts every payment here (Settings, API, webhook URL). Tips and memberships from a supporter who linked
// Discord on Ko-fi add up under their Discord id; at KOFI_MEGA lifetime dollars they get the Mega Deals role for
// good. Ko-fi hands it to the Tiger tier and up while the membership runs. Nothing but the running total is kept.
const KOFI_MEGA = 100;
export async function kofi(req, env) {
  if (!env.KOFI_TOKEN) return json({ error: "not set up" }, 503);
  let d;
  try {
    const ct = req.headers.get("Content-Type") || "";
    if (ct.includes("application/json")) d = await req.json();
    else { const f = await req.formData(); d = JSON.parse(f.get("data") || "{}"); }
  } catch (e) { return json({ error: "bad body" }, 400); }
  if (!d || d.verification_token !== env.KOFI_TOKEN) return json({ error: "bad token" }, 403);
  const id = String(d.discord_userid || "");
  // one payment is at most $500 and in USD: the token is a shared secret, not a signature, so the amounts are bounded
  const amount = Math.min(500, Number(d.amount || 0));
  if (d.currency && String(d.currency).toUpperCase() !== "USD") {      // can't be added to a dollar total, but never lost in silence
    const k = "kofi-cur:" + String(d.kofi_transaction_id || d.message_id || "");
    if (!(await env.ACCOUNTS.get(k))) { await env.ACCOUNTS.put(k, "1", { expirationTtl: 90 * DAY });
      await ownerNote(env, "kofi", [{ title: "💛 Ko-fi payment in " + String(d.currency).slice(0, 5).toUpperCase(), color: 0xf6c94a, description: "**" + String(d.from_name || "Someone").slice(0, 60) + "** paid in another currency, so the bot didn't count it, thank them or give roles. Please do those by hand.", url: "https://ko-fi.com/manage/supportreceived" }]).catch(() => {}); }
    return json({ ok: true, skipped: "currency" });
  }
  const seenKey = "kofi-tx:" + String(d.kofi_transaction_id || d.message_id || "");
  if (!(amount > 0) || await env.ACCOUNTS.get(seenKey)) return json({ ok: true, dup: true });
  // no more than 30 payments an hour, whatever ids they claim
  const hourKey = "kofi-hour:" + Math.floor(now() / 3600), hn = Number(await env.ACCOUNTS.get(hourKey) || 0);
  if (hn >= 30) return json({ ok: true, skipped: "rate" });
  await env.ACCOUNTS.put(hourKey, String(hn + 1), { expirationTtl: 7200 });
  await env.ACCOUNTS.put(seenKey, "1", { expirationTtl: 90 * DAY });
  // a running log of every payment by month, so the public income total can be summed without any names
  const mon = new Date().toISOString().slice(0, 7), logKey = "kofi-log:" + mon;
  const log = (await env.ACCOUNTS.get(logKey, "json")) || [];
  log.push({ t: now(), a: amount, m: d.is_subscription_payment ? "sub" : "tip" });
  await env.ACCOUNTS.put(logKey, JSON.stringify(log.slice(-5000)), { expirationTtl: 400 * DAY });
  const on = await switches(env);
  if (!on.kofi_truth || !id) await kofiAlert(env, d, amount, id).catch(() => {});
  if (!id) return json({ ok: true, unlinked: true });   // a tip without Discord linked on Ko-fi can't earn a role
  const key = "kofi:" + id;
  const total = Number(await env.ACCOUNTS.get(key) || 0) + amount;
  await env.ACCOUNTS.put(key, String(total));
  const a = await env.ACCOUNTS.get("acct:" + id, "json");
  if (a) { a.kofiTotal = total; await env.ACCOUNTS.put("acct:" + id, JSON.stringify(a)); }
  // the last membership payment: Ko-fi never tells us that a membership ended, so this is how we know one is still paid
  if (d.is_subscription_payment && kofiTier(d) >= 0) await env.ACCOUNTS.put("kofi-sub:" + id, JSON.stringify({ ti: kofiTier(d), t: now() }), { expirationTtl: 400 * DAY });
  if (total >= KOFI_MEGA && env.DISCORD_BOT_TOKEN) {
    const roles = await (await fetch(DISCORD + "/guilds/" + GUILD + "/roles", { headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN } })).json().catch(() => []);
    const mega = Array.isArray(roles) ? roles.find(r => r.name.toLowerCase() === "mega deals") : null;
    if (mega) await fetch(DISCORD + "/guilds/" + GUILD + "/members/" + id + "/roles/" + mega.id, { method: "PUT", headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN } });
  }
  // with kofi_truth on, the owner's note comes after the thank-you, so it can say what really happened
  const done = await kofiWelcome(env, d, id, total, on).catch(() => ({ error: true }));
  if (on.kofi_truth) await kofiAlert(env, d, amount, id, done, on).catch(() => {});
  return json({ ok: true });
}

// What each Ko-fi tier gets, word for word with the tier list on ko-fi.com/maplefm/tiers. A tier includes every
// tier below it, so the welcome lists the whole stack.
const KOFI_PERKS = [
  ["Suuushi", "Suuushi role in the Club FM Discord, with a name color", ["Supporter heart next to your name on the ranks board at maplefm.gg", "Your name on the supporters wall"]],
  ["curryishott", "curryishott role in the Club FM Discord, with a name color, sitting above Suuushi", ["A vote on every new custom server emoji"]],
  ["Tiger", "Tiger role in the Club FM Discord, with a name color", ["Mega Deals: underpriced listings the moment a watcher catches them, on maplefm.gg and in the private #mega-deals channel, while your membership runs", "One custom server emoji of your choosing", "Your name in the nightly market close once a month"]],
  ["FangBlade", "FangBlade role, shown at the top of the member list", ["A server sticker of your character", "A shoutout in #announcements"]],
  ["Beta Tester", "Beta Tester role, at the very top of the member list", ["Your character featured on the supporters wall at maplefm.gg", "Mega Deals for good: $100 of lifetime support keeps it even after you cancel"]],
];
function kofiTier(d) {
  const n = String(d.tier_name || "").replace(/\s*tier$/i, "").trim().toLowerCase();
  return KOFI_PERKS.findIndex(t => t[0].toLowerCase() === n);
}
// Ko-fi's own bot hands out the tier role when a supporter connects Discord, which can be well after they paid (the
// webhook then had no Discord id to thank). Every 5 minutes: anyone holding a Ko-fi tier role who hasn't been thanked
// for that tier gets the thank-you DM and Mega Deals for Tiger and up. The first run only records who already holds one.
export async function kofiRoleWatch(env) {
  if (!env.DISCORD_BOT_TOKEN) return;
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN };
  const roles = await (await fetch(DISCORD + "/guilds/" + GUILD + "/roles", { headers: H })).json().catch(() => null);
  if (!Array.isArray(roles)) return;
  const tierOf = {}; for (const r of roles) { const i = KOFI_PERKS.findIndex(t => t[0].toLowerCase() === r.name.toLowerCase()); if (i >= 0) tierOf[r.id] = i; }
  const megaId = (roles.find(r => r.name.toLowerCase() === "mega deals") || {}).id;
  const seeded = await env.ACCOUNTS.get("kofi-rolewatch:seeded"), on = await switches(env);
  let after = "0", sent = 0;
  for (let page = 0; page < 10; page++) {
    const ms = await (await fetch(DISCORD + "/guilds/" + GUILD + "/members?limit=1000&after=" + after, { headers: H })).json().catch(() => null);
    if (!Array.isArray(ms) || !ms.length) break;
    for (const m of ms) {
      if (!m.user || m.user.bot) continue;
      const ti = Math.max(-1, ...(m.roles || []).map(r => (r in tierOf ? tierOf[r] : -1)));
      if (ti < 0) continue;
      const key = "kofi-welcomed:" + m.user.id + ":" + KOFI_PERKS[ti][0];
      if (await env.ACCOUNTS.get(key)) {
        // thanked before anyone was asked about their name: one question, once
        if (on.kofi_names && ti >= MEGA_TIER && sent < 5 && !(await env.ACCOUNTS.get("kofi-asked:" + m.user.id)) && !(await env.ACCOUNTS.get("kofi-name:" + m.user.id))) {
          await env.ACCOUNTS.put("kofi-asked:" + m.user.id, String(now()), { expirationTtl: 400 * DAY }); sent++;
          const a = await env.ACCOUNTS.get("acct:" + m.user.id, "json").catch(() => null);
          await sendKept(env, m.user.id, { embeds: [{ title: "💛 A question from Club FM", color: 0xf6c94a, description: nameAsk() }], components: nameButtons(ti, a && a.ign) }, "kofi-ask|" + m.user.id, "supporter name question");
        }
        continue;
      }
      await env.ACCOUNTS.put(key, "1", { expirationTtl: 400 * DAY });
      if (!seeded || sent >= 5) continue;
      const mega = ti >= 2;
      let gave = (m.roles || []).includes(megaId);
      if (mega && megaId && !gave) gave = !!(await fetch(DISCORD + "/guilds/" + GUILD + "/members/" + m.user.id + "/roles/" + megaId, { method: "PUT", headers: H }).catch(() => ({}))).ok;
      if (on.kofi_truth) {
        const got = { role: true, mega: mega && gave && await openMega(env, H, m.user.id), ign: await hasIgn(env, m.user.id), failed: mega && !gave ? ["Mega Deals"] : [] };
        const dm = await kofiThanks(env, m.user.id, ti, mega, on, got);
        await ownerNote(env, "kofi", [{ title: "💛 Ko-fi supporter connected Discord", color: 0xf6c94a, description: ["<@" + m.user.id + "> now holds the " + KOFI_PERKS[ti][0] + " role."].concat(ownerLines(ti, on, got, dm)).join("\n").slice(0, 4000) }]);
        sent++; continue;
      }
      await kofiThanks(env, m.user.id, ti, mega);
      await ownerNote(env, "kofi", [{ title: "💛 Ko-fi supporter connected Discord", color: 0xf6c94a, description: "<@" + m.user.id + "> now holds the " + KOFI_PERKS[ti][0] + " role. The Club FM bot sent them the thank-you and perks" + (mega ? " and Mega Deals." : ".") }]);
      sent++;
    }
    after = ms[ms.length - 1].user.id;
    if (ms.length < 1000) break;
  }
  if (!seeded) await env.ACCOUNTS.put("kofi-rolewatch:seeded", String(now()));
}
// The owner hears about every payment right away: who, how much, which tier, and whether the supporter can be reached.
async function kofiAlert(env, d, amount, id, done, on) {
  if (!env.DISCORD_BOT_TOKEN) return;
  const ti = kofiTier(d), tier = ti >= 0 ? KOFI_PERKS[ti][0] : "";
  const kind = d.is_subscription_payment ? (d.is_first_subscription_payment ? "New member" : "Membership renewed") : "New tip";
  const lines = [
    "**" + String(d.from_name || "Someone").slice(0, 60) + "**, $" + amount + (tier ? ", " + tier + " tier" : ""),
    id ? "Discord linked: <@" + id + ">. The Club FM bot sent the thank-you and perks, and gave the roles." : "Discord not linked on Ko-fi, so the bot can't reach them. Ko-fi showed them the tier's welcome message; a personal note goes through ko-fi.com, Messages.",
  ];
  if (done) lines.splice(1, 1, ...(done.got ? ["Discord linked: <@" + id + ">."].concat(ownerLines(done.ti, on, done.got, done.dm)) : done.error ? ["Discord linked: <@" + id + ">. **The thank-you and roles failed.** Check their roles by hand."] : ["Discord linked: <@" + id + ">. Thanked before, so no new message."]));
  if (d.message) lines.push("Their message: " + String(d.message).slice(0, 300));
  await ownerNote(env, "kofi", [{ title: "💛 " + kind + " on Ko-fi", color: 0xf6c94a, description: lines.join("\n"), url: "https://ko-fi.com/manage/supportreceived" }]);
}
// A supporter who linked Discord on Ko-fi gets a thank-you DM from the bot with every perk of their tier, and their
// roles straight away (Ko-fi's own bot hands out the tier roles too; this covers a slow or missed hand-off). Once per
// supporter per tier, on the first payment, so renewals don't repeat it.
async function hasIgn(env, id) { const a = await env.ACCOUNTS.get("acct:" + id, "json").catch(() => null); return !!(a && a.ign); }
// The Mega Deals role alone opens nothing yet: the channel goes by the role of each world and the site by the roles saved
// with the account, both from the hourly run. This does both now, so "On now" in the thank-you is true when it's read.
// false: something isn't open yet, and the hourly run will do it
async function openMega(env, H, id) {
  try {
    const m = await (await fetch(DISCORD + "/guilds/" + GUILD + "/members/" + id, { headers: H })).json(); if (!m || !Array.isArray(m.roles)) return false;
    const w = await worldIds(env), roles = m.roles.map(String); let all = !!(w && w.roles && w.roles.mega);
    if (all) for (const world of memberWorlds(w, roles)) { const r = w.roles.mega[world]; if (r && !roles.includes(String(r))) { if (await setRole(H, id, r, true)) roles.push(String(r)); else all = false; } }
    const a = await env.ACCOUNTS.get("acct:" + id, "json"); if (a) await env.ACCOUNTS.put("acct:" + id, JSON.stringify(Object.assign(a, { roles, inGuild: true })));
    return all;
  } catch (e) { return false; }
}
async function kofiWelcome(env, d, id, total, on) {
  if (!env.DISCORD_BOT_TOKEN || !id) return;
  const ti = kofiTier(d), sub = !!d.is_subscription_payment;
  if (sub && ti < 0) return;
  const seen = "kofi-welcomed:" + id + ":" + (sub ? KOFI_PERKS[ti][0] : "tip");
  if (await env.ACCOUNTS.get(seen)) return;
  await env.ACCOUNTS.put(seen, "1", { expirationTtl: 400 * DAY });
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN };
  const roles = await (await fetch(DISCORD + "/guilds/" + GUILD + "/roles", { headers: H })).json().catch(() => []);
  const rid = (n) => (Array.isArray(roles) ? (roles.find(r => r.name.toLowerCase() === n.toLowerCase()) || {}).id : null);
  const mega = sub ? ti >= 2 : total >= KOFI_MEGA;
  const give = sub ? [KOFI_PERKS[ti][0]] : []; if (mega) give.push("Mega Deals");
  const failed = [];
  for (const n of give) { const r = rid(n); const x = r ? await fetch(DISCORD + "/guilds/" + GUILD + "/members/" + id + "/roles/" + r, { method: "PUT", headers: H }).catch(() => ({})) : {}; if (!x.ok) failed.push(n); }
  if (on && on.kofi_truth) {
    const t = sub ? ti : -1, got = { role: sub && !failed.includes(KOFI_PERKS[ti][0]), mega: mega && !failed.includes("Mega Deals") && await openMega(env, H, id), ign: await hasIgn(env, id), failed };
    return { ti: t, got, dm: await kofiThanks(env, id, t, mega, on, got) };
  }
  await kofiThanks(env, id, sub ? ti : -1, mega);
}
// The thank-you DM: the tier's whole perk list, with the Mega Deals congrats when it comes with it. ti -1 is a tip.
async function kofiThanks(env, id, ti, mega, on, got) {
  const sub = ti >= 0;
  let desc;
  if (on && on.kofi_truth) desc = thanksText(ti, mega, on, got);
  else if (sub) {
    const t = KOFI_PERKS[ti], perks = [];
    // the tier's own role, then its perks, then every lower tier's perks (one role: the tier's own)
    perks.push(t[1]);
    for (let i = ti; i >= 0; i--) for (const p of KOFI_PERKS[i][2]) if (!(/^Mega Deals/.test(p) && perks.some(x => /^Mega Deals/.test(x)))) perks.push(p);
    desc = "Thank you so much for joining the **" + t[0] + " tier**. It keeps the FM Watchers scanning, and it honestly means a lot.\n\n" +
      (mega ? "🔔 **Congrats, you just unlocked Mega Deals.** Open the private #mega-deals channel, or sign in with Discord on maplefm.gg to see them on the board.\n\n" : "") +
      "**Everything you get**\n" + perks.map((p, i) => (i + 1) + ". " + p).join("\n") +
      (ti >= 2 ? "\n\nReply here or DM Maya with the emoji you want added" + (ti >= 3 ? " and a picture of your character for the sticker" : "") + "." : "") +
      "\n\nYour roles are on now. Thanks again, see you in the FM.\nMaya";
  } else {
    desc = "Thank you so much for the support on Ko-fi. It keeps the FM Watchers scanning, and it honestly means a lot." +
      (mega ? "\n\n🔔 **Congrats, your support passed $100, so Mega Deals is yours for good.** Open the private #mega-deals channel, or sign in with Discord on maplefm.gg to see them on the board." : "") +
      "\n\nSee you in the FM.\nMaya";
  }
  const body = { embeds: [{ title: "💛 Thank you from Club FM", color: 0xf6c94a, description: desc.slice(0, 4000), url: "https://maplefm.gg/?ref=kofi" }] };
  if (on && on.kofi_names && ti >= 0) {
    const a = await env.ACCOUNTS.get("acct:" + id, "json").catch(() => null);
    if (ti >= MEGA_TIER) { body.embeds.push({ color: 0xf6c94a, description: nameAsk() }); await env.ACCOUNTS.put("kofi-asked:" + id, String(now()), { expirationTtl: 400 * DAY }); }
    body.components = nameButtons(ti, a && a.ign);
  }
  return sendKept(env, id, body, "kofi|" + id + "|" + ti + "|" + (mega ? 1 : 0), "supporter thank-you");
}

// ---------------------------------------------------------------- helpers
function corsHeaders(env, origin) {
  const ok = origin === env.SITE || origin === "https://maplefm.github.io";
  return ok ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Watcher, X-Kind, X-Info", "Vary": "Origin" } : {};
}
function json(obj, status = 200, extra = {}) { return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...extra } }); }
function text(s, status = 200) { return new Response(s, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } }); }
function now() { return Math.floor(Date.now() / 1000); }
// the session: the cookie, or the same signed token sent as a header. Browsers that block cross-site cookies
// (Safari, iPhones, Chrome with third-party cookies off) keep the sign-in through the header instead.
function sessTok(req) {
  const c = cookie(req, COOKIE); if (c) return c;
  const m = /^Bearer\s+(\S+)$/.exec(req.headers.get("Authorization") || ""); return m ? m[1] : "";
}
function cookie(req, name) { const m = (req.headers.get("Cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]*)")); return m ? decodeURIComponent(m[1]) : ""; }
function randomHex(n) { const b = new Uint8Array(n); crypto.getRandomValues(b); return [...b].map(x => x.toString(16).padStart(2, "0")).join(""); }
function randomCode() { const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const b = new Uint8Array(6); crypto.getRandomValues(b); return [...b].map(x => A[x % A.length]).join(""); }
function maskEmail(e) { const [u, d] = e.split("@"); return (u.slice(0, 2) + "***@" + d); }
function snowflakeTime(id) { try { return Number((BigInt(id) >> 22n) + 1420070400000n) / 1000 | 0; } catch (e) { return 0; } }
async function hmac(secret, msg) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map(x => x.toString(16).padStart(2, "0")).join("");
}
async function sign(secret, payload) { return btoa(payload) + "." + await hmac(secret, payload); }
async function verify(secret, token) {
  const i = token.lastIndexOf("."); if (i < 0) return null;
  let payload; try { payload = atob(token.slice(0, i)); } catch (e) { return null; }
  const want = await hmac(secret, payload);
  const got = token.slice(i + 1);
  if (want.length !== got.length) return null;
  let diff = 0; for (let k = 0; k < want.length; k++) diff |= want.charCodeAt(k) ^ got.charCodeAt(k);
  return diff ? null : payload;
}
