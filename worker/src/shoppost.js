// One selling post for a seller's whole batch (owner, Dec 22 2026: "Group bulk selling submissions to reduce channel
// flooding... updating an existing grouped message where appropriate"). Off until data/messages.json says
// "group_selling": true.
//
// A new site listing waits for the next 5-minute run. One or two in an hour still get a post each, with the item in its
// title. From the third on, everything waiting goes into one post for that seller and world: every item on its own line
// with its stats, amount and price, linking to its listing. The post is rewritten when something changes, never sent
// again: a new price replaces the old one, a sold item is struck through for a day, a removed or expired one goes away.
// When nothing is left the post is closed. The site's listing is the record; this only shows it.
const DAY = 86400, HOUR = 3600, SINGLES = 2, PER_RUN = 10, LINE_ROOM = 3900;
const now = () => Math.floor(Date.now() / 1000);
const OPEN = ["active", "pending"];

// who goes where: waiting listings of one seller in one world, how many were posted alone in the last hour
export const grouped = (waiting, recentSingles, hasShop) => hasShop || waiting + recentSingles > SINGLES;

export function shopTitle(ls, f) {
  const names = [...new Set(ls.filter((l) => OPEN.includes(l.status)).map((l) => f.shown(l.item)))], who = ls[0].ign || ls[0].seller_name || "Shop";
  let t = who + "'s shop: ", n = 0;
  for (const x of names) { const left = names.length - n - 1, tail = left ? " and " + left + " more" : ""; const next = (n ? ", " : "") + x; if ((t + next + tail).length > 98 && n) break; t += next; n++; }
  return (t + (names.length > n ? " and " + (names.length - n) + " more" : "")).slice(0, 100);
}
// the open ones by price, highest first, then what sold in the last day
export function shopLines(ls, f, t) {
  const line = (l) => "[" + f.shown(l.item) + (l.stats ? " (" + l.stats + ")" : "") + "](" + f.url(l.id) + ")" + " · " + (l.qty > 1 ? l.qty + " at " : "") + "**" + f.meso(l.price) + "**" + (l.qty > 1 ? " each" : "");
  const open = ls.filter((l) => OPEN.includes(l.status)).sort((a, b) => b.price - a.price || (a.id < b.id ? -1 : 1));
  const sold = ls.filter((l) => l.status === "sold" && (l.sold_at || l.updated || 0) > t - DAY).sort((a, b) => (b.sold_at || 0) - (a.sold_at || 0));
  // two lists, never mixed: what can be bought, then what is gone, with no link and no price to act on
  return (open.length ? ["**For sale**"] : []).concat(open.map((l) => line(l) + (l.status === "pending" ? " · on hold for a buyer" : "")),
    sold.length ? ["\n**Sold in the last day, no longer available**"].concat(sold.map((l) => "~~" + f.shown(l.item) + (l.stats ? " (" + l.stats + ")" : "") + (l.qty > 1 ? " ×" + l.qty : "") + "~~")) : []);
}
export function shopEmbeds(ls, f, t) {
  const lines = shopLines(ls, f, t), open = ls.filter((l) => OPEN.includes(l.status)), out = [];
  let cur = "", left = 0;
  // Discord takes 6,000 characters in all the embeds of a message together
  let room = 5400;
  for (const x of lines) {
    if (x.length + 1 > room) { left++; continue; }
    if (cur.length + x.length + 1 > LINE_ROOM) { out.push(cur); cur = ""; }
    cur += (cur ? "\n" : "") + x; room -= x.length + 1;
  }
  if (cur) out.push(cur);
  return out.map((d, i) => ({ color: 0xffb020, description: d + (i === out.length - 1 && left ? "\nand " + left + " more on maplefm.gg" : ""),
    ...(i ? {} : { title: (ls[0].ign || ls[0].seller_name || "This shop") + ": " + open.length + (open.length === 1 ? " item" : " items") + " for sale in " + f.world(ls[0]), url: f.sellerUrl(ls[0]) }),
    ...(i === out.length - 1 ? { footer: { text: "Open an item to buy it or make an offer. Prices here follow maplefm.gg." } } : {}) }));
}
const sign = (x) => { let h = 5381; for (const c of JSON.stringify(x)) h = ((h * 33) ^ c.codePointAt(0)) >>> 0; return h.toString(36); };

let READY = false;
// d: { one, all, run (D1 helpers), call(path, method, body) -> { ok, code, j }, forum(world), tags(item, sold, forum), single(l) }
export async function shopSync(env, d, f, at) {
  const t = at || now(), out = { singles: 0, opened: 0, edited: 0, closed: 0, refused: 0 };
  if (!READY) { await d.run(env, "CREATE TABLE IF NOT EXISTS market_shops (seller_id TEXT NOT NULL, world TEXT NOT NULL, thread_id TEXT NOT NULL, sig TEXT, PRIMARY KEY (seller_id, world))"); READY = true; }
  const rows = await d.all(env, "SELECT * FROM market_listings WHERE source = 'site' AND ((status = 'active' AND thread_id IS NULL AND dsc_err = 'queued') OR shop = 1) AND (status IN ('active','pending') OR updated > ?)", t - 2 * DAY);
  const shops = new Map((await d.all(env, "SELECT * FROM market_shops")).map((s) => [s.seller_id + "|" + s.world, s])), by = new Map();
  for (const l of rows) { const k = l.seller_id + "|" + f.world(l); if (!by.has(k)) by.set(k, []); by.get(k).push(l); }
  for (const k of shops.keys()) if (!by.has(k)) by.set(k, []);
  let calls = 0;
  for (const [k, ls] of by) {
    if (calls >= PER_RUN) break;                      // the rest wait for the next run
    const cut = k.lastIndexOf("|"), seller = k.slice(0, cut), world = k.slice(cut + 1);
    let shop = shops.get(k) || null;
    const waiting = ls.filter((l) => !l.shop && l.status === "active");
    if (waiting.length && !shop) {
      const r = await d.one(env, "SELECT COUNT(*) AS n FROM market_listings WHERE seller_id = ? AND source = 'site' AND COALESCE(shop, 0) = 0 AND thread_id IS NOT NULL AND created > ? AND COALESCE(world, 'Windia') = ?", seller, t - HOUR, world);
      if (!grouped(waiting.length, (r && r.n) || 0, false)) {
        for (const l of waiting) { calls++; if (await d.single(l)) out.singles++; else out.refused++; }
        continue;
      }
    }
    const mine = ls.filter((l) => l.shop || l.status === "active"), open = mine.filter((l) => OPEN.includes(l.status));
    if (!open.length) {
      if (!shop) continue;
      calls++;
      const r = await d.call("/channels/" + shop.thread_id, "PATCH", { archived: true, locked: true });
      if (r.ok || r.code === 404) { await d.run(env, "DELETE FROM market_shops WHERE seller_id = ? AND world = ?", seller, world); await d.run(env, "UPDATE market_listings SET shop = 0 WHERE thread_id = ?", shop.thread_id); out.closed++; } else out.refused++;
      continue;
    }
    const name = shopTitle(mine, f), embeds = shopEmbeds(mine, f, t), sig = sign([name, embeds]);
    if (!shop) {
      const forum = await d.forum(world); if (!forum) continue;
      calls++;
      const r = await d.call("/channels/" + forum + "/threads", "POST", { name, message: { content: "Seller <@" + seller + ">", embeds, allowed_mentions: { parse: [] } }, applied_tags: await d.tags(open[0].item, false, forum) });
      // no clear answer: it may be up, and a second one would be the flood this exists to stop. The items stay on the
      // site and join the seller's next post
      if (!r.ok || !r.j.id) { out.refused++; if (!r.code || r.code >= 500) for (const l of waiting) await d.run(env, "UPDATE market_listings SET dsc_err = 'post not confirmed' WHERE id = ?", l.id); continue; }
      shop = { thread_id: r.j.id };
      await d.run(env, "INSERT OR REPLACE INTO market_shops (seller_id, world, thread_id, sig) VALUES (?, ?, ?, ?)", seller, world, shop.thread_id, sig);
      out.opened++;
    } else if (shop.sig !== sig) {
      calls += 2;
      const m = await d.call("/channels/" + shop.thread_id + "/messages/" + shop.thread_id, "PATCH", { embeds });
      if (m.code === 404) {                            // someone deleted the post: start a new one next time
        await d.run(env, "DELETE FROM market_shops WHERE seller_id = ? AND world = ?", seller, world);
        await d.run(env, "UPDATE market_listings SET shop = 0, thread_id = NULL, dsc_err = 'queued' WHERE thread_id = ? AND status IN ('active','pending')", shop.thread_id);
        continue;
      }
      if (!m.ok) { out.refused++; continue; }          // the old text stays; the next run tries again
      await d.call("/channels/" + shop.thread_id, "PATCH", { name });
      await d.run(env, "UPDATE market_shops SET sig = ? WHERE seller_id = ? AND world = ?", sig, seller, world);
      out.edited++;
    }
    for (const l of waiting) await d.run(env, "UPDATE market_listings SET shop = 1, thread_id = ?, title = ?, dsc_err = NULL WHERE id = ?", shop.thread_id, name, l.id);
  }
  return out;
}
