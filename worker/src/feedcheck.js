// Are the automatic Discord posts arriving, each once and in the right world's channel? Read only, every 6 hours: it looks
// at the newest 50 messages of the two market-feeds and at the newest posts of the two Mega Deals forums. It takes the
// place of the part of a weekly by-hand check the site depends on. The findings go to KV "feed:check" for the owner;
// /data/feed-status (public) says only how many there are, and the watchdog's "Discord feeds" check goes red on any.
const API = "https://discord.com/api/v10", HOUR = 3600, EVERY = 6 * HOUR;
// how long each channel can be quiet before it means something: a market close every night in a feed, a deal most hours
export const QUIET = { feed: 36 * HOUR, mega: 72 * HOUR }, NAME = { feed: "market-feed", mega: "mega-deals" };
const idTime = (id) => Number((BigInt(id) >> 22n) + 1420070400000n) / 1000;
const face = (m) => { const e = (m.embeds || [])[0]; return e && (e.title || e.description) ? JSON.stringify([e.title || "", e.description || "", e.url || "", (e.fields || []).map((f) => f.value).join("|")]) : m.content || ""; };

// { feed|mega: { Windia: messages, Zenith: messages } }, newest first, each { id, author: { bot }, embeds }. A message this
// bot isn't allowed to read comes with no text: it counts as a post, and the other two questions skip it.
export function feedFaults(chans, t) {
  const bad = [];
  for (const kind of ["feed", "mega"]) for (const world of ["Windia", "Zenith"]) {
    const ms = (chans[kind] || {})[world], at = world + " " + NAME[kind];
    if (!ms) continue;                                                   // not read this time: nothing to say about it
    const posts = ms.filter((m) => m.webhook_id || (m.author && m.author.bot));
    const age = posts.length ? t - Math.max(...posts.map((m) => idTime(m.id))) : Infinity;
    if (age > QUIET[kind]) bad.push(at + (posts.length ? " has had no automatic post for " + Math.floor(age / HOUR) + " hours" : " has no automatic posts"));
    const seen = new Set(); let twice = 0, strange = 0; const other = world === "Windia" ? "zenith" : "windia";
    for (const m of posts) {
      const f = face(m); if (!f) continue;
      if (seen.has(f)) twice++; seen.add(f);
      const e = (m.embeds || [])[0] || {};
      if (new RegExp("[?&]w=" + other + "(&|$)", "i").test(String(e.url || "")) || new RegExp("^" + other + "\\b", "i").test(String(e.title || ""))) strange++;
    }
    if (twice) bad.push(at + " shows " + twice + (twice === 1 ? " post" : " posts") + " twice");
    if (strange) bad.push(at + " has " + strange + (strange === 1 ? " post" : " posts") + " from the other world");
  }
  return bad;
}

// ids: worlds:ids. Returns what it saved, or null when it wasn't time. Discord not answering is noted, never called a fault.
export async function feedCheck(env, guild, ids, t) {
  if (!env.DISCORD_BOT_TOKEN || !ids || !ids.Windia || !ids.Zenith) return null;
  const last = await env.ACCOUNTS.get("feed:check", "json").catch(() => null);
  if (last && t - last.at < (last.error ? HOUR : EVERY) - 300) return null;
  const read = async (path) => { const r = await fetch((env.DISCORD_API || API) + path, { headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN } }).catch(() => null); return r && r.ok ? await r.json().catch(() => null) : null; };
  const chans = { feed: {}, mega: {} }; let missed = 0;
  for (const w of ["Windia", "Zenith"]) { const m = ids[w].feed && await read("/channels/" + ids[w].feed + "/messages?limit=50"); if (Array.isArray(m)) chans.feed[w] = m; else missed++; }
  // a forum's posts are threads: a thread's id is its first message's, and the bot or webhook that opened it owns it
  const open = await read("/guilds/" + guild + "/threads/active");
  for (const w of ["Windia", "Zenith"]) {
    if (!open || !Array.isArray(open.threads) || !ids[w].mega) { missed++; continue; }
    let ths = open.threads.filter((x) => String(x.parent_id) === String(ids[w].mega));
    if (!ths.length) { const old = await read("/channels/" + ids[w].mega + "/threads/archived/public?limit=5"); if (!old) { missed++; continue; } ths = old.threads || []; }
    chans.mega[w] = ths.map((x) => ({ id: x.id, author: { bot: true }, content: "" }));   // members can't start posts there
  }
  const out = { at: t, faults: feedFaults(chans, t) };
  if (missed) out.error = missed + " of 4 channels not read";
  await env.ACCOUNTS.put("feed:check", JSON.stringify(out));
  return out;
}
