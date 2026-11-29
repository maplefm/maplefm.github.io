// Worlds on Discord (Nov 29 2026): a WINDIA MARKET and a ZENITH MARKET category with the same four channels
// (selling, mega-deals, market-talk, market-feed), gated by world roles, plus an ARCHIVE for the retired channels.
// setupWorlds() builds or repairs all of it through the bot, by name inside each category, so running it twice changes
// nothing. Every feed then posts by the channel ids saved in KV "worlds:ids", never by channel name, since both worlds
// use the same names.

const API = "https://discord.com/api/v10";
const B = (n) => (1n << BigInt(n));
export const P = {
  VIEW: B(10), SEND: B(11), MANAGE_MSG: B(13), EMBED: B(14), ATTACH: B(15), HISTORY: B(16), REACT: B(6),
  MANAGE_THREADS: B(34), PUB_THREADS: B(35), PRIV_THREADS: B(36), SEND_THREADS: B(38),
};
// only what the bot holds through @everyone (its role has just Manage Roles and Manage Channels): Discord refuses an
// overwrite that grants a permission the bot doesn't have
const BOT_ALLOW = P.VIEW | P.SEND | P.EMBED | P.ATTACH | P.HISTORY | P.REACT | P.PUB_THREADS | P.SEND_THREADS;
const POSTING = P.SEND | P.SEND_THREADS | P.PUB_THREADS | P.PRIV_THREADS | P.REACT;
export const WORLD_ROLES = { Windia: "Windia", Zenith: "Zenith", Both: "Both" };
export const MEGA_ROLES = { Windia: "Mega Deals Windia", Zenith: "Mega Deals Zenith" };
const CAT = { Windia: "WINDIA MARKET", Zenith: "ZENITH MARKET", Archive: "ARCHIVE" };
const OLD_MARKET = "market";
const RETIRE = ["price-check", "big-sales", "deal-feed", "nightly-report", "zenith-market", "mega-deals-archive"];
const ROLE_COLORS = { Windia: 0x3ba55d, Zenith: 0x5b8def, Both: 0x9b59b6 };

// one overwrite list, edited: add bits to an id's allow or deny, taking them off the other side
export function ov(list, id, allow, deny, type = 0) {
  const out = (list || []).map((o) => ({ id: String(o.id), type: o.type, allow: BigInt(o.allow || 0), deny: BigInt(o.deny || 0) }));
  let o = out.find((x) => x.id === String(id));
  if (!o) { o = { id: String(id), type, allow: 0n, deny: 0n }; out.push(o); }
  if (allow) { o.allow |= allow; o.deny &= ~allow; }
  if (deny) { o.deny |= deny; o.allow &= ~deny; }
  return out;
}
export function drop(list, id) { return (list || []).filter((o) => String(o.id) !== String(id)); }
export function wire(list) { return list.map((o) => ({ id: o.id, type: o.type, allow: String(o.allow), deny: String(o.deny) })); }

// The rules for a world's channel, as overwrites on top of whatever the channel already had.
// gate: "role" hides the category from @everyone and shows it to the world role and Both (everyone has a role, new
// members from onboarding, older ones given Windia); "deny" is the fallback when the bot can't list members: Windia
// stays open to @everyone and only Zenith-only members are kept out of it.
export function worldOverwrites(base, kind, world, ids, gate) {
  let o = base || [];
  const ev = ids.guild, both = ids.roles.Both, mine = ids.roles[world], other = ids.roles[world === "Windia" ? "Zenith" : "Windia"];
  if (kind === "mega") {
    o = ov(o, ev, 0n, P.VIEW);
    for (const old of ids.oldMega || []) o = drop(o, old);
    o = ov(o, ids.roles.mega[world], P.VIEW | P.HISTORY | P.SEND_THREADS | P.REACT, P.SEND | P.PUB_THREADS | P.PRIV_THREADS);
    if (ids.roles.club) o = ov(o, ids.roles.club, P.VIEW | P.HISTORY | P.SEND_THREADS | P.REACT, P.SEND | P.PUB_THREADS);
  } else if (world === "Windia" && gate === "deny") {
    o = drop(o, mine); o = ov(o, ev, P.VIEW, 0n); o = ov(o, other, 0n, P.VIEW); o = ov(o, both, P.VIEW, 0n);
  } else {
    o = ov(o, ev, 0n, P.VIEW); o = ov(o, mine, P.VIEW, 0n); o = ov(o, both, P.VIEW, 0n);
  }
  if (kind === "feed") { o = ov(o, ev, 0n, POSTING); }   // read only; nobody but the bot posts
  if (ids.bot) o = ov(o, ids.bot, BOT_ALLOW, 0n);
  return o;
}

async function call(env, method, path, body) {
  const r = await fetch(API + path, { method, headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json", "X-Audit-Log-Reason": "Club FM worlds setup" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  let j = null; try { j = t ? JSON.parse(t) : null; } catch (e) {}
  if (!r.ok) throw new Error(method + " " + path + " " + r.status + " " + t.slice(0, 200));
  return j;
}

export async function setupWorlds(env, guild, opts) {
  opts = opts || {};
  const dry = !!opts.dry, log = [];
  const act = async (what, fn) => { log.push((dry ? "would " : "") + what); if (!dry) return fn(); return null; };
  const roles = await call(env, "GET", `/guilds/${guild}/roles`);
  const rn = (n) => roles.find((r) => r.name.toLowerCase() === n.toLowerCase());
  const me = await call(env, "GET", "/users/@me");
  const botMember = await call(env, "GET", `/guilds/${guild}/members/${me.id}`);
  const botRole = roles.filter((r) => botMember.roles.includes(r.id) && r.tags && r.tags.bot_id === me.id)[0] || roles.filter((r) => botMember.roles.includes(r.id)).sort((a, b) => b.position - a.position)[0];
  // can the bot list members (the Server Members switch)? Then everyone gets a world role; else the "deny" fallback
  let canList = true;
  try { await call(env, "GET", `/guilds/${guild}/members?limit=1`); } catch (e) { canList = false; }
  const gate = canList ? "role" : "deny";
  const ids = { guild, bot: botRole && botRole.id, roles: { mega: {} }, gate, canList };
  for (const [w, name] of Object.entries(WORLD_ROLES)) {
    let r = rn(name);
    if (!r) r = await act(`create role ${name}`, () => call(env, "POST", `/guilds/${guild}/roles`, { name, color: ROLE_COLORS[w] || 0, hoist: false, mentionable: false, permissions: "0" }));
    ids.roles[w] = r ? r.id : "new-" + name;
  }
  for (const [w, name] of Object.entries(MEGA_ROLES)) {
    let r = rn(name);
    if (!r) r = await act(`create role ${name}`, () => call(env, "POST", `/guilds/${guild}/roles`, { name, color: 0, hoist: false, mentionable: false, permissions: "0" }));
    ids.roles.mega[w] = r ? r.id : "new-" + name;
  }
  const club = rn("Club"), oldMega = rn("Mega Deals");
  ids.roles.club = club && club.id; ids.oldMega = oldMega ? [oldMega.id] : [];
  ids.roles.megaDeals = oldMega && oldMega.id;

  let chans = await call(env, "GET", `/guilds/${guild}/channels`);
  const cats = () => chans.filter((c) => c.type === 4);
  const catByName = (n) => cats().find((c) => c.name.toLowerCase() === n.toLowerCase());
  const inCat = (cat, name, type) => chans.find((c) => c.parent_id === (cat && cat.id) && c.name === name && (type === undefined || c.type === type));
  const market = catByName(OLD_MARKET) || catByName(CAT.Windia);
  if (!market) throw new Error("no MARKET category");
  const basePos = market.position;

  // categories: MARKET becomes WINDIA MARKET; ZENITH MARKET and ARCHIVE are made
  const catIds = {};
  const catOv = (world) => worldOverwrites(market.permission_overwrites, "talk", world, ids, gate);
  await act(`set category ${market.name} -> ${CAT.Windia} with world rules`, () => call(env, "PATCH", `/channels/${market.id}`, { name: CAT.Windia, permission_overwrites: wire(catOv("Windia")) }));
  catIds.Windia = market.id;
  let zc = catByName(CAT.Zenith);
  if (!zc) zc = await act(`create category ${CAT.Zenith}`, () => call(env, "POST", `/guilds/${guild}/channels`, { name: CAT.Zenith, type: 4, position: basePos + 1, permission_overwrites: wire(worldOverwrites([], "talk", "Zenith", ids, gate)) }));
  else await act(`set ${CAT.Zenith} rules`, () => call(env, "PATCH", `/channels/${zc.id}`, { permission_overwrites: wire(worldOverwrites(zc.permission_overwrites, "talk", "Zenith", ids, gate)) }));
  catIds.Zenith = zc ? zc.id : "new-zenith-cat";
  let ac = catByName(CAT.Archive);
  const archOv = (base) => wire(ov(ids.bot ? ov(base || [], ids.bot, BOT_ALLOW, 0n) : (base || []), guild, 0n, POSTING));
  if (!ac) ac = await act(`create category ${CAT.Archive}`, () => call(env, "POST", `/guilds/${guild}/channels`, { name: CAT.Archive, type: 4, permission_overwrites: archOv([]) }));
  catIds.Archive = ac ? ac.id : "new-archive-cat";
  if (!dry) chans = await call(env, "GET", `/guilds/${guild}/channels`);

  // Windia: the existing channels stay (same ids, history, webhooks), with world rules added
  const W = { selling: inCat(market, "selling", 15), mega: inCat(market, "mega-deals", 15), talk: inCat(market, "market-talk", 0), feed: inCat(market, "market-feed", 0) };
  const out = { Windia: {}, Zenith: {} };
  for (const [k, c] of Object.entries(W)) {
    const kind = k === "mega" ? "mega" : k === "feed" ? "feed" : "talk";
    if (c) { await act(`set Windia ${c.name} rules`, () => call(env, "PATCH", `/channels/${c.id}`, { permission_overwrites: wire(worldOverwrites(c.permission_overwrites, kind, "Windia", ids, gate)) })); out.Windia[k] = c.id; }
    else if (k === "feed") {
      const n = await act("create Windia market-feed", () => call(env, "POST", `/guilds/${guild}/channels`, { name: "market-feed", type: 0, parent_id: catIds.Windia, topic: "Surprise sales, deals 30 minutes after Mega Deals, the nightly market close and the daily wrap. Windia only. Bot only.", permission_overwrites: wire(worldOverwrites([], "feed", "Windia", ids, gate)) }));
      out.Windia.feed = n ? n.id : "new";
    } else throw new Error("Windia " + k + " not found in MARKET");
  }
  // Zenith: the same four, copied from Windia's settings
  const Zc = catIds.Zenith;
  const zin = (name, type) => chans.find((c) => c.parent_id === Zc && c.name === name && c.type === type);
  const copyForum = (src) => ({ topic: src.topic, rate_limit_per_user: src.rate_limit_per_user, default_thread_rate_limit_per_user: src.default_thread_rate_limit_per_user,
    default_sort_order: src.default_sort_order, default_forum_layout: src.default_forum_layout, default_reaction_emoji: src.default_reaction_emoji, flags: src.flags,
    available_tags: (src.available_tags || []).map((t) => ({ name: t.name, moderated: t.moderated, emoji_id: t.emoji_id, emoji_name: t.emoji_name })) });
  const plan = [["selling", 15, "talk", W.selling], ["mega", 15, "mega", W.mega], ["talk", 0, "talk", W.talk], ["feed", 0, "feed", null]];
  const names = { selling: "selling", mega: "mega-deals", talk: "market-talk", feed: "market-feed" };
  for (const [k, type, kind, src] of plan) {
    const have = zin(names[k], type);
    if (have) { await act(`set Zenith ${names[k]} rules`, () => call(env, "PATCH", `/channels/${have.id}`, { permission_overwrites: wire(worldOverwrites(have.permission_overwrites, kind, "Zenith", ids, gate)) })); out.Zenith[k] = have.id; continue; }
    // Windia's own rules for the channel (slow mode, who may post) carried over, minus Windia's world rules
    let base = src ? (src.permission_overwrites || []).filter((o) => ![ids.roles.Windia, ids.roles.Zenith, ids.roles.Both, ids.roles.mega.Windia, ...(ids.oldMega || [])].includes(String(o.id))) : [];
    const body = Object.assign({ name: names[k], type, parent_id: Zc }, src ? (type === 15 ? copyForum(src) : { topic: src.topic, rate_limit_per_user: src.rate_limit_per_user }) : { topic: "Surprise sales, deals 30 minutes after Mega Deals, and the daily wrap. Zenith only. Bot only." });
    for (const x of Object.keys(body)) if (body[x] === undefined || body[x] === null) delete body[x];
    body.permission_overwrites = wire(worldOverwrites(base, kind, "Zenith", ids, gate));
    const n = await act(`create Zenith ${names[k]}`, () => call(env, "POST", `/guilds/${guild}/channels`, body));
    out.Zenith[k] = n ? n.id : "new";
  }
  // retired channels move to ARCHIVE, read only, history kept
  const retired = {};
  for (const name of RETIRE) {
    const c = chans.find((x) => x.name === name && x.type !== 4 && x.type !== 15);
    if (!c) continue;
    retired[name] = c.id;
    if (c.parent_id === catIds.Archive) continue;
    await act(`move ${name} to ARCHIVE, read only`, () => call(env, "PATCH", `/channels/${c.id}`, { parent_id: catIds.Archive, permission_overwrites: archOv(c.permission_overwrites) }));
  }
  // order: WINDIA MARKET, ZENITH MARKET right under it, ARCHIVE last
  if (!dry) {
    chans = await call(env, "GET", `/guilds/${guild}/channels`);
    const order = cats().sort((a, b) => a.position - b.position).map((c) => c.id).filter((id) => id !== catIds.Zenith && id !== catIds.Archive);
    const wi = order.indexOf(catIds.Windia); order.splice(wi + 1, 0, catIds.Zenith); order.push(catIds.Archive);
    await call(env, "PATCH", `/guilds/${guild}/channels`, order.map((id, i) => ({ id, position: i })));
    log.push("ordered categories");
  }
  const saved = { at: Math.floor(Date.now() / 1000), gate, canList, botPerms: botRole ? String(botRole.permissions) : null, roles: ids.roles, cats: catIds, Windia: out.Windia, Zenith: out.Zenith, retired, bot: ids.bot };
  if (!dry) await env.ACCOUNTS.put("worlds:ids", JSON.stringify(saved));
  return { dry, log, ids: saved };
}

// Channel ids by world and kind, from KV (written by setupWorlds). Nothing is looked up by name.
export async function worldIds(env) { return (await env.ACCOUNTS.get("worlds:ids", "json")) || null; }
export async function worldChannel(env, world, kind) {
  const w = await worldIds(env); const x = w && w[world === "Zenith" ? "Zenith" : "Windia"];
  return (x && x[kind]) || null;
}
// the world a channel belongs to, for /price and the market: Zenith only for a Zenith market channel (or a thread in one)
export function channelWorld(w, channelId, parentId) {
  if (!w) return null;
  for (const world of ["Windia", "Zenith"]) {
    const x = w[world] || {}; const ids = Object.values(x).map(String).concat([String((w.cats || {})[world] || "")]);
    if (ids.includes(String(channelId)) || (parentId && ids.includes(String(parentId)))) return world;
  }
  return null;
}
// the world a member reads: Zenith only with the Zenith role and neither Windia nor Both
export function memberWorlds(w, roles) {
  roles = (roles || []).map(String); const r = (w && w.roles) || {};
  const both = roles.includes(String(r.Both)) || (roles.includes(String(r.Windia)) && roles.includes(String(r.Zenith)));
  if (both) return ["Windia", "Zenith"];
  if (roles.includes(String(r.Zenith))) return ["Zenith"];
  return ["Windia"];
}
// Hourly: members without a world role get Windia (only those who joined before the switch; newer ones answered the
// onboarding question), and the two Mega Deals world roles follow Mega Deals plus the member's worlds.
export async function syncWorldRoles(env, guild, opts) {
  opts = opts || {};
  const w = await worldIds(env); if (!w || !w.canList) return { skipped: "no member list" };
  const R = w.roles, H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN };
  let after = "0", n = 0, changed = 0, failed = 0;
  // Discord rate-limits role changes: on a 429 wait the retry_after it gives (capped) and try again, up to 3 times
  const wait = opts.sleep || ((ms) => new Promise((res) => setTimeout(res, ms)));
  const put = async (uid, rid, on) => {
    for (let i = 0; i < 4; i++) {
      const r = await fetch(`${API}/guilds/${guild}/members/${uid}/roles/${rid}`, { method: on ? "PUT" : "DELETE", headers: H });
      if (r.ok) { changed++; return; }
      if (r.status !== 429 || i === 3) break;
      let ra = 1; try { ra = Number((await r.json()).retry_after) || Number(r.headers.get("retry-after")) || 1; } catch (e) {}
      await wait(Math.min(ra, 10) * 1000 + 50);
    }
    failed++;
  };
  for (;;) {
    const r = await fetch(`${API}/guilds/${guild}/members?limit=1000&after=${after}`, { headers: H });
    if (!r.ok) return { error: r.status };
    const page = await r.json(); if (!Array.isArray(page) || !page.length) break;
    for (const m of page) {
      if (m.user && m.user.bot) continue;
      n++; const roles = (m.roles || []).map(String);
      const hasWorld = [R.Windia, R.Zenith, R.Both].some((x) => roles.includes(String(x)));
      const joined = Date.parse(m.joined_at || 0) / 1000;
      if (!hasWorld && joined && joined < w.at) { await put(m.user.id, R.Windia, true); roles.push(String(R.Windia)); }
      const worlds = memberWorlds(w, roles), mega = R.megaDeals && roles.includes(String(R.megaDeals));
      for (const world of ["Windia", "Zenith"]) {
        const want = !!mega && worlds.includes(world), has = roles.includes(String(R.mega[world]));
        if (want !== has) await put(m.user.id, R.mega[world], want);
      }
    }
    after = page[page.length - 1].user.id;
    if (page.length < 1000) break;
  }
  return { members: n, changed, failed };
}
