// The owner's Discord messages (Dec 22 2026: "one private traffic and performance report each morning, immediate alerts
// for genuine operational emergencies, remove undelivered Ko-fi perks from future advertising until functional").
// Everything here is off until data/messages.json on main says true, read every few minutes, so no deploy is needed to
// turn one off again. This file only decides and words; index.js sends.

export const SWITCHES = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/main/data/messages.json";
// Only a plain true is on. When the file can't be read, the last one that could be is used (three days at most), so a
// GitHub hiccup never brings the old messages back beside the new ones.
export async function switches(env, get) {
  const j = await (get || fetch)(SWITCHES, { cf: { cacheTtl: 300, cacheEverything: true } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const good = j && typeof j === "object" && !Array.isArray(j) ? j : null;
  const kept = (await env.ACCOUNTS.get("messages:on", "json").catch(() => null)) || {};
  if (!good) return kept;
  const on = {}; for (const k of Object.keys(good)) if (good[k] === true) on[k] = true;
  if (JSON.stringify(on) !== JSON.stringify(kept)) await env.ACCOUNTS.put("messages:on", JSON.stringify(on), { expirationTtl: 3 * 86400 }).catch(() => {});
  return on;
}

// ---------------------------------------------------------------- site problems
// What waits for the morning report: the same list as wdWorth in index.js. Everything else, and any check added later,
// alerts at once.
const LATER = new Set(["scanner health", "search basics", "visitors' browsers", "scheduled jobs", "jobs on schedule", "discord feeds", "windia listings", "zenith listings"]);     // the last two have an alert of their own (worldAlert)
export const REMIND = 4 * 3600;     // an urgent problem still there this long after its message gets one reminder
export const checkName = (x) => String(x).split(":")[0].trim();
const detailOf = (wd, name) => String((((wd && wd.checks) || []).find((c) => c.name === name && c.ok === false) || {}).detail || "");
export function urgentChecks(wd) {
  if (wd && Array.isArray(wd.urgent)) return wd.urgent;           // the last run, as it was judged then
  return [...new Set(((wd && wd.failing) || []).map(checkName))].filter((n) => !LATER.has(n.toLowerCase())
    // the ledger check that had nothing to compare found nothing wrong
    && !(n === "Ledger vs backup" && /skipped/i.test(detailOf(wd, n))));
}
export const laterChecks = (wd) => { const u = new Set(urgentChecks(wd)); return [...new Set(((wd && wd.failing) || []).map(checkName))].filter((n) => !u.has(n)); };

const RUNS = "https://github.com/maplefm/maplefm.github.io/actions";
const PUMP = ["Look at [GitHub's status](https://www.githubstatus.com). If GitHub is down, prices come back with it.", "If GitHub is fine, open [the price job](" + RUNS + "/workflows/pump.yml) and press Run workflow."];
const SERVER = ["Look at [Cloudflare's status](https://www.cloudflarestatus.com). If Cloudflare is down, this comes back with it.", "If Cloudflare is fine, a developer needs to look at the server."];
// title, what visitors notice, what to do
const PLAIN = {
  "Fresh prices": ["Prices are late", "Visitors still see the older prices.", PUMP],
  "Price data": ["The price data can't be read", "Visitors may see an empty board.", PUMP],
  "Server-built board": ["The board is slow to open", "It still works, but the ready-made copy isn't being updated.", PUMP],
  "Price board": ["The price board won't load", "Visitors can't see prices.", ["Open [the board](https://maplefm.gg) yourself.", PUMP[0]]],
  "Board on a phone": ["The board isn't working on phones", "It opens, but the search or the item cards don't work.", ["Open [the board](https://maplefm.gg) on your phone and search for an item.", "If it fails for you too, a developer needs to look at the last change to the site."]],
  "Board on a desktop": ["The board isn't working on computers", "It opens, but the search or the item cards don't work.", ["Open [the board](https://maplefm.gg) on a computer and search for an item.", "If it fails for you too, a developer needs to look at the last change to the site."]],
  "!price (api.maplefm.gg)": ["The server isn't answering", "Sign-in, saved lists and price checks in chat may not work.", SERVER],
  "Player market": ["The player market has a problem", "Listings may not reach Discord.", SERVER],
  "Accounts backup": ["The account backup is late or damaged", "Visitors notice nothing, but accounts aren't protected until it runs.", ["Open [the site's jobs](" + RUNS + ") and look for a red mark.", "A developer needs to look today."]],
  "Ledger vs backup": ["The sales record and its backup don't match", "Visitors notice nothing.", ["Nothing to restart. A developer needs to compare the two before anything is deleted."]],
  "Windia listings": ["No new listings from Windia", "Visitors still see the last ones, but they are getting old.", ["Check that the scanners are on and signed in to Windia.", "If they are, a developer needs to look at how the scans arrive."]],
  "Zenith listings": ["No new listings from Zenith", "Visitors still see the last ones, but they are getting old.", ["Check that the scanners are on and signed in to Zenith.", "If they are, a developer needs to look at how the scans arrive."]],
  "Mega Deals list": ["Mega Deals members may be missing deals", "Some deals were late, or are missing from the list on the site.", ["Nothing to restart. A developer needs to look today."]],
  "Private archive": ["The private archive has a problem", "It keeps the scans and sales. Visitors notice nothing at first.", ["If the check says the access key is refused or about to run out, it needs renewing on GitHub.", "Otherwise a developer needs to look today."]],
  "Board in a browser": ["The board couldn't be tested in a browser", "It may still work for visitors.", ["Open [the board](https://maplefm.gg) yourself and search for an item.", "If it fails for you too, a developer needs to look at the last change to the site."]],
  "Jobs still failing": ["A job keeps failing", "Parts of the site may get old.", ["Open [the site's jobs](" + RUNS + ") and look for a red mark.", "Press Re-run on the job named above. If it fails again, a developer needs to look."]],
};
const low = (x) => x.charAt(0).toLowerCase() + x.slice(1);
const plain = (n) => PLAIN[n] || [n + " isn't working", "", ["Open the page yourself to see what visitors see.", PUMP[0]]];

// null: nothing to say. One message when an urgent check starts failing, one reminder if it is still failing hours
// later (after that the morning report has it every day), and one when the last of them is over. That one says so even
// if a small check is still failing.
export function alertFor(wd, prev) {
  const now = urgentChecks(wd), was = prev ? urgentChecks(prev) : [];
  if (now.some((n) => !was.includes(n))) return "problem";
  if (was.length && !now.length) return "over";
  return now.length && prev.since && !prev.reminded && wd.at - prev.since >= REMIND ? "still" : null;
}
export function alertEmbeds(wd, prev) {
  const now = urgentChecks(wd), was = prev ? urgentChecks(prev) : [], news = alertFor(wd, prev), later = laterChecks(wd).length;
  const small = later ? [{ name: "Can wait", value: (later === 1 ? "One smaller check needs" : later + " smaller checks need") + " a look. It will be in the morning report." }] : [];
  if (news === "over") {
    const since = (prev && prev.since) || 0, one = was.length === 1 ? plain(was[0])[0] : "";
    return [{ title: "✅ " + (was.includes("Fresh prices") ? "Prices are updating again" : one ? "Fixed: " + low(one) : "Everything urgent is fixed"), color: 0x2ecc71,
      description: (since ? "It lasted from <t:" + since + ":t> to <t:" + wd.at + ":t>. " : "") + "You don't need to do anything.", fields: small }];
  }
  const fixed = (wd.repairs || []).filter((r) => r && r.ok).map((r) => r.what);
  const fresh = now.filter((n) => !was.includes(n)), order = fresh.concat(now.filter((n) => was.includes(n)));
  const steps = [], what = order.map((n) => { const p = plain(n), d = detailOf(wd, n); p[2].forEach((s) => { if (!steps.includes(s)) steps.push(s); }); return (order.length > 1 || news === "still" ? "**" + p[0] + ".** " : "") + p[1] + (d ? (p[1] ? "\n" : "") + "The check says: " + d.slice(0, 200) : ""); });
  const title = news === "still" ? "⏰ Not fixed yet: " + (now.length === 1 ? low(plain(now[0])[0]) : now.length + " problems")
    : "⚠️ " + (fresh.length === 1 ? plain(fresh[0])[0] : fresh.length + " things broke at once");
  return [{ title, color: 0xe5484d,
    description: ((news === "still" ? "It started <t:" + prev.since + ":R>.\n\n" : "") + what.join("\n\n")).slice(0, 3000),
    fields: [{ name: "What to do", value: (fixed.length ? ["Give it an hour. The site already tried: " + fixed.join(", ") + "."] : []).concat(steps).map((s, i) => (i + 1) + ". " + s).join("\n").slice(0, 1000) }].concat(small),
    footer: { text: news === "still" ? "This is the only reminder. The morning report will list it until it's over." : "The checks run about once an hour. You'll get one message when it's over." } }];
}

// ---------------------------------------------------------------- the morning report
const num = (n) => Number(n || 0).toLocaleString("en-US");
const versus = (a, b, what) => (b == null || !b ? "" : a === b ? "same as " + what : (a > b ? "up " : "down ") + Math.abs(Math.round((a - b) / b * 100)) + "% on " + what);
// It answers four questions, in this order: does anything need me, is the site up and fresh, how many people came, did
// anything grow or fall a lot. Every other number is in the admin page (owner, Dec 22 2026: "Place secondary breakdowns in
// the private administrative dashboard").
const BIG = 0.2, ENOUGH = 20;           // a change worth a line: a fifth or more, on a number that isn't tiny
// d: { day, last: "Tue", y, p, w (site days), sy, sp, sw (scanning days or null), site: { checked, down: [name], fresh (seconds
//      of the newest prices or 0), alerts (problems told about in the last day) }, urgent, later: ["name: detail"], stat,
//      scanners: [..], held: {text, loud}, kofi: [..], report }
export function morningReport(d) {
  const needs = [], small = [], out = [];
  (d.urgent || []).forEach((n) => needs.push("**" + plain(n)[0] + ".** It's still broken this morning. " + plain(n)[2][0]));
  if (/6 off base/i.test(d.stat || "")) needs.push("**Some equipment stats read wrong.** The stat read report in the admin page has the items.");
  if (d.held && d.held.loud) needs.push("**Partner scans are being turned away.** " + d.held.text);
  (d.scanners || []).forEach((x) => small.push("Scanning: " + x));
  (d.later || []).forEach((x) => small.push(x));
  (d.kofi || []).forEach((x) => small.push(x));
  const list = (a, n) => a.slice(0, n).map((x, i) => (i + 1) + ". " + String(x).slice(0, 260)).join("\n") + (a.length > n ? "\nand " + (a.length - n) + " more in the admin page" : "");
  // the site
  const st = d.site || {}, up = [];
  if (!st.checked) up.push("The checks haven't reported, so this is unknown.");
  else {
    up.push((st.down || []).length ? "Not working at <t:" + st.checked + ":t>: " + st.down.map((n) => low(plain(n)[0])).join(", ") + "." : "Working when last checked, at <t:" + st.checked + ":t>.");
    if (st.alerts && !(st.down || []).length) up.push(st.alerts === 1 ? "One problem in the last day, now over." : st.alerts + " problems in the last day, now over.");
  }
  up.push(st.fresh ? "Newest prices: <t:" + st.fresh + ":t>." : "The age of the prices couldn't be read.");
  // visitors, then whatever else moved a lot
  const y = d.y, cmp = [versus(y.visitors, d.p && d.p.visitors, "the day before"), versus(y.visitors, d.w && d.w.visitors, "last " + d.last)].filter(Boolean).join(", ");
  const moves = [];
  for (const [what, k, a, b] of [["Signed in", "signedIn", y, d.w], ["Price checks in stream chat", "bang", y, d.w], ["Price checks in Discord", "dprice", y, d.w], ["FM Watcher downloads", "dl", y, d.w], ["Shops scanned", "shops", d.sy, d.sw], ["Scanners at work", "watchers", d.sy, d.sw]]) {
    const n = a && a[k], o = b && b[k];
    if (n == null || !o || Math.max(n, o) < (k === "watchers" ? 5 : ENOUGH) || Math.abs(n - o) / o < BIG) continue;
    moves.push([Math.abs(n - o) / o, "**" + what + "** " + num(n) + ", " + versus(n, o, "last " + d.last)]);
  }
  moves.sort((x, z) => z[0] - x[0]);
  if (!d.sy) small.push("There are no scanning numbers for this day.");
  if (needs.length) out.push("**Needs you**\n" + list(needs, 5));
  out.push("**The site**\n" + up.join(" "));
  out.push("**Visitors yesterday**\n" + num(y.visitors) + (cmp ? ", " + cmp : ""));
  if (moves.length) out.push("**Big changes**\n" + moves.slice(0, 3).map((x) => x[1]).join("\n"));
  if (d.report && (d.report.lines || []).length) out.push("**The new Discord messages after " + d.report.days + " days**\n" + d.report.lines.map((x) => "• " + x).join("\n").slice(0, 1400));
  if (small.length) out.push("**When you have time**\n" + list(small, 3));
  return { title: "Good morning. " + (needs.length ? (needs.length === 1 ? "One thing needs you." : needs.length + " things need you.") : small.length ? "Nothing urgent." : "Nothing needs you."),
    color: needs.length ? 0xe67e22 : 0x2ecc71, description: out.join("\n\n").slice(0, 4000), url: "https://maplefm.gg/admin/",
    footer: { text: "Yesterday is " + new Date(Date.parse(d.day + "T12:00:00Z")).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }) + ", Eastern time. Everything else is in the admin page." } };
}
// what the short report leaves out, kept in the admin page beside the full numbers
export function morningMore(y, p, t) {
  const f = [], src = Object.entries(y.src || {}).sort((a, b) => b[1] - a[1]).slice(0, 8).map((x) => x[0] + " " + num(x[1])).join(" · ");
  if (src) f.push({ name: "Came from", value: src });
  const most = ((t && t.opens) || []).slice(0, 10).map((x) => x.i + " " + num(x.n)).join(" · ");
  if (most) f.push({ name: "Items looked at most", value: most });
  f.push({ name: "Searches", value: (t ? num(t.finds) + " on the board · " : "") + num(y.bang) + " price checks in stream chat · " + num(y.dprice) + " in Discord" });
  if (t) f.push({ name: "Pages opened", value: num(t.views) });
  return f.map((x) => ({ name: x.name, value: x.value.slice(0, 1024) }));
}

// ---------------------------------------------------------------- the streamers' weekly note
// Monday 10 AM Eastern, in the private streamers' room: totals of every channel together. No channel, viewer or streamer is
// ever named or can be worked out: nothing is posted for a week in which fewer than 3 channels used !price, and an item
// is listed only from 10 questions up.
// d: { from: "Dec 14", to: "20", n, before (the week before, or null), channels, items: [{ item, n }], price(item) -> { typ, chg } or null, news: [text], shown, meso }
export function streamerNote(d) {
  if (!d.n || d.channels < 3) return null;
  const top = d.items.filter((x) => x.n >= 10).slice(0, 5);
  const f = [];
  if (top.length) f.push({ name: "Asked about most", value: top.map((x, i) => (i + 1) + ". **" + d.shown(x.item) + "** " + num(x.n) + " times").join("\n") });
  const m = top.map((x) => [x, d.price(x.item)]).filter((x) => x[1] && x[1].typ && Math.abs(x[1].chg || 0) >= 0.05 && Math.abs(x[1].chg) <= 1).sort((a, b) => Math.abs(b[1].chg) - Math.abs(a[1].chg))[0];
  if (m) f.push({ name: "Worth mentioning on stream", value: d.shown(m[0].item) + " is " + (m[1].chg > 0 ? "up " : "down ") + Math.round(Math.abs(m[1].chg) * 100) + "% in Windia this week, to about " + d.meso(m[1].typ) + "." });
  if ((d.news || []).length) f.push({ name: "New on Club FM", value: d.news.slice(0, 2).join("\n") });
  return { title: "!price last week · " + d.from + " to " + d.to, color: 0x9b59b6,
    description: "Your chats asked for **" + num(d.n) + "** prices" + (d.before ? ", " + versus(d.n, d.before, "the week before") : "") + ".",
    fields: f.map((x) => ({ name: x.name, value: x.value.slice(0, 1024) })), footer: { text: "Totals for all channels together. Ask Maya for your own channel's numbers." } };
}

// ---------------------------------------------------------------- Ko-fi
// What each tier gets. by: "site" happens on its own, "you" the owner does by hand, "none" nothing does it yet. A "none"
// perk is never listed to a new supporter; whoever joined while it was on the Ko-fi page is still owed it.
export const PERKS = [
  ["Suuushi", [["Suuushi role and name color", "role"], ["Your name on the supporters wall at maplefm.gg", "site"], ["A heart by your name on the ranks board", "ign"]]],
  ["curryishott", [["curryishott role and name color", "role"], ["A vote whenever we add a server emoji", "you"]]],
  ["Tiger", [["Tiger role and name color", "role"], ["Mega Deals while your membership runs: #mega-deals here, and maplefm.gg when you sign in with Discord", "mega"], ["A server emoji you choose. Reply here with it", "you"], ["Your name in the Windia market close once a month, if you say yes below", "names"]]],
  ["FangBlade", [["FangBlade role, at the top of the member list", "role"], ["A server sticker of your character. Reply here with a picture", "you"], ["A shoutout in #announcements", "none"]]],
  ["Beta Tester", [["Beta Tester role, at the very top of the member list", "role"], ["A gold card at the top of the supporters wall", "site"], ["Your character's picture on that card", "none"], ["Mega Deals for good once your support reaches $100 in total", "mega"]]],
];
// a tier's own list and every tier below it: { now, soon, owed (the owner's to do), missing (promised, nothing does it) }
export function perksOf(ti, on, got) {
  const out = { now: [], soon: [], owed: [], missing: [] };
  for (let i = ti; i >= 0; i--) for (const [text, by] of PERKS[i][1]) {
    if (by === "role") { if (i === ti) (got.role ? out.now : out.soon).push(text); }
    else if (by === "mega") { if (i !== ti && out.now.concat(out.soon).some((x) => /^Mega Deals/.test(x))) continue; (got.mega ? out.now : out.soon).push(text); }
    else if (by === "site") out.now.push(text);
    else if (by === "ign") (got.ign ? out.now : out.soon).push(got.ign ? text : text + ", once you add your in-game name on maplefm.gg");
    else if (by === "you") { out.soon.push(text); out.owed.push(text); }
    else if (by === "names" && on.kofi_names) out.soon.push(text);         // theirs to say yes to: never "on" before they do
    else out.missing.push(text);
  }
  return out;
}
// got: { role, mega, ign } as Discord and the account answered. ti -1: a tip.
export function thanksText(ti, mega, on, got) {
  const deals = "Open #mega-deals in the Club FM Discord, or sign in with Discord on maplefm.gg.";
  if (ti < 0) return "Thank you for the support on Ko-fi. It keeps the scanners running, and it means a lot."
    + (mega ? "\n\n" + (got.mega ? "🔔 **Your support passed $100, so Mega Deals is yours for good.** " + deals : "🔔 **Your support passed $100, so Mega Deals is yours for good.** Discord wouldn't add the role just now. Maya has been told and will turn it on.") : "") + "\n\nSee you in the FM.\nMaya";
  const p = perksOf(ti, on, got), n = (a, mark) => a.map((x) => mark + " " + x).join("\n");
  return "Thank you for joining the **" + PERKS[ti][0] + " tier**. It keeps the scanners running, and it means a lot.\n\n"
    + (p.now.length ? "**On now**\n" + n(p.now, "✅") + "\n\n" : "") + (p.soon.length ? "**Still to come**\n" + n(p.soon, "⏳") + "\n\n" : "") + "See you in the FM.\nMaya";
}
// the owner's copy: what really happened, then what is theirs to do. dm: sendKept's answer
export function ownerLines(ti, on, got, dm) {
  const lines = [{ sent: "The thank-you reached them.", waiting: "**The thank-you hasn't reached them yet.** Discord was busy; it's tried again on its own for a day.",
    unclear: "**Discord didn't confirm the thank-you.** It may have arrived; it won't be sent twice.", closed: "**The thank-you couldn't be delivered.** They don't take messages from the bot." }[dm]
    || "**The thank-you didn't reach them.** Discord refused it."];
  if (got.failed && got.failed.length) lines.push("**Discord wouldn't add: " + got.failed.join(", ") + ".** Give it by hand in Server Settings, Members.");
  if (ti >= 0) {
    const p = perksOf(ti, on, got), n = (a) => a.map((x, i) => (i + 1) + ". " + x.replace(/\. Reply here.*$|, if you say yes below$/, "").replace("you choose", "they choose")).join("\n");
    if (p.owed.length) lines.push("\n**Yours to do**\n" + n(p.owed));
    if (p.missing.length) lines.push("\n**Not built yet.** If your Ko-fi page listed these when they joined, they're owed them:\n" + n(p.missing));
  }
  return lines;
}
