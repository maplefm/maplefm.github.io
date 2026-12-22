// What the accounts store and the database hold, and what of it goes into a backup (Dec 22 2026).
// Started from tools/kvbackup.py on branch accounts-backup (Dec 15 2026) and corrected against today's server code:
// quests: and build: were listed there as "rebuilt by the server". They are what a player saved, so they are copied.
//   copy    a person's or the site's lasting record: copied
//   code    signs someone in for a short while: never copied, the value is never read
//   short   counters, cooldowns, locks, pictures that lapse: never copied
//   made    rebuilt by the server from other data: never copied
// A name that is in no list is NOT copied. It is counted, the copy is marked "incomplete" and the watchdog says so, until
// a person adds it here. Its value is never read and its name is never written anywhere.
const all = (names, kind) => names.trim().split(/\s+/).map((n) => [n, kind]);
export const KEYS = new Map([
  ...all("acct: char: settings: quests: build: alerts: watcher: fm-inbox: twitch:", "copy"),
  ...all("earn: ref: refseen: crewdays: crewhold: carry: rollusd: nxlock: fmclaim: fmusual:", "copy"),
  ...all("worlds: inbox: ctl: bot: kofi: kofi-log: kofi-tx: kofi-welcomed: kofiweek: kofi-rolewatch: feed: reddit:", "copy"),
  ...all("qrep: tb: mk: buyer: gone: zout: wd: sdm: weekly: stataudit:", "copy"),
  ...all("kofi-sub: kofi-name: kofi-asked: kofi-cur:", "copy"),
  // tb:apptoken is a sign-in token for Twitch; the longer name wins over tb:
  ...all("code: tb:apptoken", "code"),
  ...all("inbox:rej: wrongcnt: wrongdm: misscnt: miss: wrong: qrepcnt: qrepdm: mkdm: mkc: alertdm: alertday: dm: dm-day: sdm-day: kofi-hour: tbseen: tbmin: tbuse: ghsched: hit: stats_sent: stats_blank: clubroles clubroles2 morning: score: digest: dealfeed: rdraft: tipimg: mshot: partnermkt: ip: link:", "short"),
  // messages: is a copy of the public data/messages.json; dmwait: a message Discord was too busy for, dropped after a day
  // dm-off: this person takes no messages from the bot, not asked again for a day; ch2: a Discord channel looked up by name, kept a day
  ...all("messages: dmwait: dm-off: ch2: roles: kofi-access streamer-week:", "short"),
  ...all("snap: zfast: stats popular acctcount speed: data: stream: traffic:", "made"),
]);
export const TABLES = new Map([
  ...all("settings settings_old saves_log claims paylog nxrate hud market_listings market_offers market_reports market_seen market_shops msgcount market_deals", "copy"),
  ...all("turns fast fastmeta seen zposted presence gone dmwait", "short"),
  // scanner posts and refused rows have their own backup (tools/scanvault.py); signin, hits, uses and asked are counts
  ...all("posts heldrows heldstat rejlog scanhr hits signin speed uses asked ownerfeed", "made"),
]);
// The longest of these names that fits. A name without ":" has to match whole: "stats" must not swallow a new "statsheet:"
const byLength = (names) => [...names].sort((a, b) => b.length - a.length), PREFIXES = byLength(KEYS.keys());
const fits = (name, x) => (x.endsWith(":") ? name.startsWith(x) : name === x || name.startsWith(x + ":") || name.startsWith(x + "_"));
export const matchKind = (name, names) => byLength(names).find((x) => fits(name, x));
export function keyKind(name) {
  const p = PREFIXES.find((x) => fits(name, x));
  return p ? [p, KEYS.get(p)] : ["?", "unknown"];
}
export const tableKind = (name) => (/^(sqlite_|_cf_|d1_)/.test(name) ? "made" : TABLES.get(name) || "unknown");

// The kinds whose sudden shrinking means something went wrong, not that a market list was tidied.
export const CORE = ["acct:", "char:", "settings:", "quests:", "build:", "alerts:", "watcher:", "twitch:", "d1.settings", "d1.claims", "d1.paylog"];
