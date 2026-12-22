// Who a Ko-fi membership opens Mega Deals for, from the first payment to the last (owner, Dec 22 2026: "Verify the
// complete grant and revocation lifecycle across Ko-fi, Discord and the website. Do not make unsupported assumptions
// about what Ko-fi's bot handles automatically"), and which supporters said yes to being named in the market close.
// This file only decides and words; index.js reads, sends and changes roles.
//
// What is known for certain:
//   Ko-fi tells us about payments, never about a membership ending. So each membership payment is remembered here
//     (kofi-sub:<discord id>), and one older than PAID_FOR is a membership nobody has paid for.
//   Ko-fi's own bot gives the tier roles, and its help page says it takes them back when the paid time is over. That is
//     Ko-fi's word, not something we have seen, so a tier role with no recent payment is counted, never assumed fine.
//   Our server gives the Mega Deals role to Tiger and up. Until this file, nothing of ours ever took it back.
//   The website follows the roles Discord says a member has, read again every hour (syncRoles).
const DAY = 86400;
export const PAID_FOR = 35 * DAY;      // a month, and a few days for a card that needs a second try
export const END_AFTER = 3 * DAY;      // how long a role has to be without a reason before kofi_end takes it back
export const MEGA_TIER = 2;            // Tiger, in the order of PERKS
export const MEGA_TOTAL = 100, MEGA_SALES = 50000;

export const paidNow = (sub, t) => !!sub && t - (sub.t || 0) <= PAID_FOR;

// Everyone who holds Mega Deals and why, and everyone who should and doesn't. Counts and Discord ids; the ids stay in the
// admin page.
//   d.members  Map of Discord id -> role ids, the whole server
//   d.ids      { mega, club, tiers: [role id of each tier, lowest first] }
//   d.subs     { id: { ti, t } } the last membership payment; d.totals { id: dollars }; d.knew { id: true } a member of a
//              Mega Deals tier at some time
//   d.sales    { id: sales caught }, or null when the ranks couldn't be read
//   d.owners   ids that see everything anyway
//   d.was      the last report, for how long a role has been without a reason
export function accessReport(d) {
  const out = { at: d.now, holders: 0, why: { membership: 0, total: 0, scanning: 0, club: 0, owner: 0 }, ended: [], byHand: [], unsure: [], unpaid: [], unseen: [], missing: [], since: {} };
  const was = (d.was && d.was.since) || {};
  for (const [id, roles] of d.members) {
    const ti = Math.max(-1, ...d.ids.tiers.map((r, i) => (r && roles.includes(r) ? i : -1))), sub = d.subs[id], has = roles.includes(d.ids.mega);
    const paying = paidNow(sub, d.now) && sub.ti >= MEGA_TIER, member = ti >= MEGA_TIER || paying, total = (d.totals[id] || 0) >= MEGA_TOTAL, scans = !!d.sales && (d.sales[id] || 0) >= MEGA_SALES;
    if (member && !sub) out.unseen.push(id);
    else if (member && !paying) out.unpaid.push(id);        // the role is there, the money isn't, or it is for a smaller tier
    if (!has) { if (member || total || scans) out.missing.push(id); continue; }
    out.holders++;
    if (member) out.why.membership++;
    else if (total) out.why.total++;
    else if (scans) out.why.scanning++;
    else if (d.owners.includes(id)) out.why.owner++;
    else if (d.ids.club && roles.includes(d.ids.club)) out.why.club++;
    else if (!d.sales) { out.unsure.push(id); if (was[id]) out.since[id] = was[id]; }          // it may be earned by scanning
    else { out.since[id] = was[id] || d.now; (sub || d.knew[id] ? out.ended : out.byHand).push(id); }
  }
  return out;
}
// whose Mega Deals role may be taken back: the membership is over, and it has been for days. Never one given by hand
export const toEnd = (rep) => rep.ended.filter((id) => rep.at - (rep.since[id] || rep.at) >= END_AFTER);

// for the morning report: nothing when all is well
export function accessLine(rep, t) {
  if (!rep || !rep.at) return "";
  if (t - rep.at > 26 * 3600) return "Who has Mega Deals hasn't been checked since <t:" + rep.at + ":f>.";
  const n = (a, one, many) => (a.length ? [a.length === 1 ? "1 " + one : a.length + " " + many] : []);
  const x = [].concat(n(rep.ended, "person still has it after their membership ended", "people still have it after their membership ended"),
    n(rep.missing, "supporter should have it and doesn't", "supporters should have it and don't"),
    n(rep.unpaid, "member has a Tiger or higher role without a payment for it in 35 days", "members have a Tiger or higher role without a payment for it in 35 days"));
  return x.length ? "Mega Deals: " + x.join(", ") + ". The admin page has the names." : "";
}

// ---------------------------------------------------------------- a name in the market close, once a month
// kofi-name:<id> { ok, how: "ign" | "own", name, t }. No answer is a no. The last press of a button counts, any time.
export const cleanName = (s) => { const x = String(s || "").replace(/\s+/g, " ").trim(); return /^[\p{L}\p{N} _'-]{2,20}$/u.test(x) && /[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(x) ? x : ""; };
// the name to print, or why there is none. ti: the tier role held now; sub: the last payment; ign: the name on the account
export function nameState(ti, sub, rec, ign, t) {
  if (ti < MEGA_TIER) return { why: "tier" };                                        // left, or moved to a smaller tier
  if (!sub) return { why: "no payment seen" };
  if (!paidNow(sub, t) || sub.ti < MEGA_TIER) return { why: "not paid" };
  if (!rec) return { why: "no answer" };
  if (!rec.ok) return { why: "said no" };
  const name = cleanName(rec.how === "ign" ? ign : rec.name);
  return name ? { name } : { why: "no name" };
}
const btn = (id, label, style) => ({ type: 2, style: style || 2, custom_id: "fmname:" + id, label: label.slice(0, 80) });
export const nameButtons = (ti, ign) => [{ type: 1, components: (ti >= MEGA_TIER ? (cleanName(ign) ? [btn("ign", "Use " + ign, 1)] : []).concat([btn("pick", cleanName(ign) ? "Use another name" : "Choose a name", cleanName(ign) ? 2 : 1)]) : []).concat([btn("no", "Don't show my name")]) }];
export const nameAsk = () => "**May we thank you by name?** Your tier comes with a mention in the Windia market close once a month. We only print it if you say yes, and you can change your mind here any time.";
const say = (content) => ({ type: 4, data: { content, flags: 64 } });
// a press of one of those buttons, or the filled-in form: { save, reply }
export function nameAnswer(it, ign, t) {
  const what = String((it.data && it.data.custom_id) || "").split(":")[1];
  if (what === "pick") return { reply: { type: 9, data: { custom_id: "fmname:set", title: "Your name in the market close", components: [{ type: 1, components: [{ type: 4, custom_id: "n", style: 1, label: "Name to show", min_length: 2, max_length: 20, required: true }] }] } } };
  if (what === "no") return { save: { ok: false, t }, reply: say("Done. Your name won't be in the market close, and it comes off the supporters wall within the hour.") };
  if (what === "ign") {
    if (!cleanName(ign)) return { reply: say("There's no in-game name on your account yet. Add one on maplefm.gg, or press the other button and type a name.") };
    return { save: { ok: true, how: "ign", t }, reply: say("Thank you. You'll be in the Windia market close once a month as **" + ign + "**, for as long as your membership runs.") };
  }
  if (what === "set") {
    const row = ((it.data && it.data.components) || [])[0], name = cleanName(row && row.components && row.components[0] && row.components[0].value);
    if (!name) return { reply: say("That name can't be shown. Use 2 to 20 letters, numbers or spaces.") };
    return { save: { ok: true, how: "own", name, t }, reply: say("Thank you. You'll be in the Windia market close once a month as **" + name + "**, for as long as your membership runs.") };
  }
  return { reply: say("That button is out of date.") };
}
// from the 3rd of a month: supporters who said yes and haven't been in a market close this month. named: { key: "2026-12" }
// from data/discord_close.json, which the market close writes only after Discord took the post
export function notNamed(list, named, day) {
  return Number(day.slice(8)) < 3 || !named ? [] : list.filter((x) => x.shown && named[x.nk] !== day.slice(0, 7));
}
