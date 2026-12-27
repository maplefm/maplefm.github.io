// The scan check's messages to the owner. The pump's private report (tools/scanwatch.py, data/scan-stages.json in
// the archive) names, for each world and source of scans, the steps that fail. Nothing public holds any of it. Plain code on
// the server's own 5-minute timer: no AI, no other service.
//
// Every step of every line stands by itself. A new failure gets its message at once, also while other lines, or another step of
// the same line, have been failing for days. A line is over when each step told of was SEEN working ("fine" in the report); a
// step that is only missing, or can't be judged now ("held"), stays open and is no news, so a lost report never reads as an
// all-clear. After 15 days without anything to judge by, a step is closed and the message says it isn't proven fixed.
// Failed uploads are over when newer ones from the same tool and world are kept. The report holds no scanner, so the message says
// that this proves nothing about one particular player. The message about an end names the lines, and what is still open, the main scan feeds of the other alarm included.
// A message counts as sent only once Discord took it, or the owner has this kind switched off. Until then it is tried again
// every half hour, and the try is written down before it is made, so storage that can't save never means a message each 5 minutes.
// No report was ever made, or the check is switched off: nothing is said. A report that stops coming is a failure of its own,
// unless another alarm has told what stopped it.
export const STEP_WORDS = {
  unsent: "The hourly test scan isn't being sent, so nothing proves that scans can come in.",
  door: "Our server refuses the hourly test scan, or doesn't answer.",
  arrive: "The hourly test scan is taken in, then gets lost.",
  swap: "The hourly test scan comes out in the wrong world or as the wrong tool.",
  world: "A scanner's shops are filed under the wrong world.",
  lost: "Uploads from known scanners arrive, but nothing can be kept from them.",
  new: "Uploads from first-time scanners arrive, but nothing can be kept from them. This can be a new player, or somebody sending junk.",
  file: "Scans were kept, but they're missing from this world's list.",
  board: "Scans are in, but the prices don't count them.",
  public: "New prices are ready, but visitors still see older ones.",
  placed: "Stream reads can't be given a world, because the list of worlds is old.",
  refused: "Our server can't save uploads.",
  credit: "Scanning credits aren't being worked out.",
};
const KEY = "wd:scans", STALE = 3 * 3600, RETRY = 1800, GIVE_UP = 15 * 86400;
const FEEDS = { "Windia listings": "Windia's main scan feed", "Zenith listings": "Zenith's main scan feed" };

// what another alarm already tells: old prices of a world ("Price data" names it), and a server that is down altogether
export function toldElsewhere(name, step, wd) {
  const red = {}; ((wd && wd.checks) || []).forEach((c) => { if (!c.ok) red[c.name] = String(c.detail || ""); });
  if (step === "board" || step === "public") return (red["Price data"] || "").includes(name.split(" ")[0] + " prices");
  return step === "door" && ["!price (api.maplefm.gg)", "Server-built board", "Player market"].every((n) => n in red);
}

// report: the private report, null when it can't be read. wd: the public health file, asked for only when needed.
// tell: sends one message, true when Discord took it or the owner switched this kind off
// kept: { at: the newest report's time, tried: the last try that failed, open: { line: { step: [told, gone, over] } } }, where told and
// gone are report times (gone: first report that said nothing of the step) and over is 1 seen working, 2 closed unproven
export async function scanAlert(env, { report, wd, tell, now = Math.floor(Date.now() / 1000) }) {
  const st = (await env.ACCOUNTS.get(KEY, "json").catch(() => null)) || {}, was = JSON.stringify(st), rep = await report().catch(() => null);
  if (rep && rep.off) { if (st.at) await env.ACCOUNTS.delete(KEY); return; }
  if (!st.at && !(rep && rep.at)) return;
  const at = Math.max(st.at || 0, (rep && rep.at) || 0), open = JSON.parse(JSON.stringify(st.open || {})); st.at = at;
  const starts = [], ends = [];
  let health; const red = async () => { if (health === undefined) health = await wd().catch(() => null); return health; };
  const failing = async (names) => (((await red()) || {}).checks || []).filter((c) => !c.ok && names.includes(c.name)).map((c) => c.name);
  const stale = now - at > STALE;
  if (stale && !open.report) {
    const silent = await env.ACCOUNTS.get("wd:silent", "json").catch(() => null);      // the health check itself has stopped, and the owner knows
    if (!(silent && silent.told) && !(await failing(["Fresh prices", "Private archive"])).length)
      starts.push({ name: "report", why: ["report"], text: "**The scan check itself** hasn't reported since <t:" + at + ":f>, so scan problems could go unseen." });
  }
  if (!stale && open.report) ends.push({ name: "report", seen: true });
  if (!stale && rep && rep.at === at && Array.isArray(rep.lines)) for (const l of rep.lines) {
    const o = open[l.name] || {}, why = l.why || [], held = l.held || [], fine = l.fine || [], fresh = [];
    for (const s of why) {
      if (o[s] && !o[s][2]) o[s][1] = 0;
      else if (!(["board", "public", "door"].includes(s) && toldElsewhere(l.name, s, await red()))) fresh.push(s);
    }
    if (fresh.length) starts.push({ name: l.name, why: fresh, text: "**" + l.name + "**: " + fresh.map((s) => STEP_WORDS[s] || s).join(" ") });
    for (const s of Object.keys(o)) {
      const x = o[s]; if (x[2] || why.includes(s)) continue;
      if (held.includes(s)) { x[1] = 0; continue; }
      if (fine.includes(s)) x[2] = 1;
      else if ((rep.ended || []).some((e) => e.name === l.name && e.id && e.id[2] === s && e.seen === false && e.until > x[0]) || (x[1] && at - x[1] >= GIVE_UP)) x[2] = 2;
      else if (!x[1]) x[1] = at;
    }
    if (Object.keys(o).length && !why.length && Object.values(o).every((x) => x[2])) ends.push({ name: l.name, seen: Object.values(o).every((x) => x[2] === 1), some: !!(o.lost || o.new) });
  }
  const wait = st.tried && now - st.tried < RETRY, send = !wait && (starts.length || ends.length); let failed = false;
  const say = async (m) => { failed = failed || !(await Promise.resolve().then(() => tell(m)).catch(() => false)); return !failed; };
  if (send) { st.tried = now; await env.ACCOUNTS.put(KEY, JSON.stringify(st)); }
  if (send && starts.length && await say({ title: "\u26a0\ufe0f Scanning: " + (starts.length === 1 ? "something stopped working" : starts.length + " things stopped working"), color: 0xe5484d, description: starts.map((x) => x.text).join("\n").slice(0, 3500), footer: { text: "You'll get one message when it's over." } }))
    for (const x of starts) for (const s of x.why) (open[x.name] = open[x.name] || {})[s] = [at, 0, 0];
  if (send && ends.length && !failed) {
    const label = (n) => (n === "report" ? "the scan check itself" : n), feeds = (await failing(Object.keys(FEEDS))).map((n) => FEEDS[n]);
    const left = feeds.concat(Object.keys(open).filter((n) => !ends.some((x) => x.name === n)).map(label));
    const rest = (left.length ? "Still open: " + left.join(", ") + "." : "") + (health ? "" : (left.length ? " " : "") + "The main scan feeds couldn't be checked just now.");
    for (const seen of [true, false]) {
      const l = ends.filter((x) => x.seen === seen).map((x) => label(x.name)); if (!l.length) continue;
      if (await say({ title: (seen ? "\u2705 Fixed: " : "Closed, not proven fixed: ") + (l.length > 3 ? l.length + " scan checks" : l.join(", ")), color: seen ? 0x2ecc71 : 0x8b8d98,
        description: (l.length > 3 ? l.join("\n") + "\n" : "") + (seen ? "Seen working again." + (ends.some((x) => x.seen && x.some) ? " Uploads are being kept again; that doesn't prove it for each player who had the problem." : "") : "For 15 days there was nothing to judge by, so this check was closed.") + (rest ? "\n" + rest : "") }))
        for (const x of ends) if (x.seen === seen) delete open[x.name];
    }
  }
  st.open = open; if (send && !failed) delete st.tried;
  if (JSON.stringify(st) !== was) await env.ACCOUNTS.put(KEY, JSON.stringify(st));
}
