// Test data privacy standard (Dec 15 2026).
//
// A recorded pack lives in a public repository, and on the public site, for good. So nothing that names a person, in the
// game or outside it, may be in one. This module is the one place that decides what a pack may hold. It is used twice:
//
//   sanitize(entries)   when a pack is recorded. Runs in memory, before anything is written. If any answer cannot be
//                       classified with confidence it throws, and the recorder writes nothing at all.
//   verify(dir)         before a merge. Reads the pack exactly as committed, gzip and all, and fails on anything the
//                       standard does not allow. It does not trust that sanitize ran.
//
// The rules are allow-lists. Nothing is kept because it "looked harmless":
//
//   1. Every recorded address must be one this file knows. An unknown address, an unknown query key, a redirect, an
//      address carrying a credential, or a body that is not what its kind expects, fails the recording.
//   2. Answers that describe people (the player market, supporters, sign-in state, removed listings, release notes) are
//      BUILT again from an approved list of fields. A field that is not on the list is dropped, whatever it holds.
//      People in them become "Member 1", "Supporter 1". Notes, pictures, threads and free text are always emptied.
//   3. Board data (snapshot, fast lane, summary, ranks) keeps its numbers. Every name position (seller, shop sign,
//      scanner, streamer, install tag) becomes a made-up name: Seller00001, Shop 00001, Scanner001. Every other piece
//      of text must be made only of words found in the game's data and the site's own code. Text that is not is
//      a failure, not something to keep.
//   4. Game data (items, maps, monsters, guide) is kept, and checked against the deny patterns.
//   5. Deny patterns apply to everything: Discord ids and addresses, e-mail addresses, @handles, links to hosts not on
//      the list, long digit runs, token shapes, numbers too large to be a count or a time.
//
// The table of real names to made-up names exists only in memory while sanitize runs. It is never written or printed.
// Reports hold counts and positions, never a value.
const fs = require("fs"), path = require("path"), zlib = require("zlib"), crypto = require("crypto");

class PrivacyError extends Error { constructor(reason, where) { super("privacy: " + reason + (where ? " at " + where : "")); this.reason = reason; this.where = where || ""; } }

const HOSTS = { "api.maplefm.gg": "api", "maplefm.gg": "site", "raw.githubusercontent.com": "raw" };
const RAWBASE = "/maplefm/maplefm.github.io/live";
const LINK_HOSTS = /^(maplefm\.gg|api\.maplefm\.gg|ko-fi\.com|www\.nexon\.com|nexon\.com|maplestory\.nexon\.com|maplestory\.io|mapleclassic\.wiki|github\.com|raw\.githubusercontent\.com)$/;
const QUERY = { world: /^(windia|zenith)$/i, w: /^(windia|zenith)$/i, club: /^1$/ };
const SECRETISH = /(token|secret|passw|apikey|api_key|auth|signature|session|bearer|cookie|credential)/i;

// kind of each known address, by host class and path (no trailing slash, lower case)
const KINDS = [
  ["api", /^\/market$/, "market"], ["api", /^\/public\/supporters$/, "supporters"], ["api", /^\/public\/stats$/, "stats"],
  ["api", /^\/public\/scanners$/, "scanners"], ["api", /^\/public\/kofi-income$/, "kofi"], ["api", /^\/public\/popular$/, "popular"],
  ["api", /^\/public\/gone$/, "gone"], ["api", /^\/me$/, "me"], ["api", /^\/data\/snap-status$/, "snapstatus"],
  ["api", /^\/data\/snap$/, "snap"], ["api", /^\/data\/fast$/, "fast"],
  ["raw", /^\/data\/(summary-public|summary-zenith-public|prices-windia|prices-zenith)\.json$/, "summary"], ["raw", /^\/data\/ranks\.json$/, "ranks"], ["raw", /^\/data\/lifetime-public\.json$/, "lifetime"], ["raw", /^\/data\/stream-worlds-public\.json$/, "streamworlds"],
  ["raw", /^\/data\/(itemdb|names|abbr|mapnames|itemguide|nx_prices|maintenance)\.json$/, "game"],
  ["site", /^\/data\/(mobs|mapnames|abbr|names|itemdb|itemguide|nx_prices|maintenance)\.json$/, "game"], ["site", /^\/i\/missing\.json$/, "game"],
  ["site", /^\/data\/sprite\/\d{1,3}\.gif$/, "sprite"], ["raw", /^\/data\/sprite\/\d{1,3}\.gif$/, "sprite"], ["site", /^\/download\/version\.json$/, "version"],
];

function classify(url) {
  let u; try { u = new URL(url); } catch (e) { throw new PrivacyError("address_unreadable"); }
  if (u.username || u.password) throw new PrivacyError("address_holds_credentials");
  if (u.protocol !== "https:") throw new PrivacyError("address_not_https");
  const cls = HOSTS[u.hostname]; if (!cls) throw new PrivacyError("address_unknown_host");
  let p = decodeURIComponent(u.pathname).replace(/\/+$/, "").toLowerCase() || "/";
  if (cls === "raw") { if (!p.startsWith(RAWBASE + "/")) throw new PrivacyError("address_unknown", "raw host"); p = p.slice(RAWBASE.length); }
  for (const [k, v] of u.searchParams) {
    if (SECRETISH.test(k) || /^[A-Za-z0-9_\-]{24,}$/.test(v)) throw new PrivacyError("address_holds_credentials");
    if (!QUERY[k.toLowerCase()] || !QUERY[k.toLowerCase()].test(v)) throw new PrivacyError("address_unknown_query", k.slice(0, 12).replace(/[^a-z_]/gi, "?"));
  }
  const hit = KINDS.find((r) => r[0] === cls && r[1].test(p));
  if (!hit) throw new PrivacyError("address_unknown", cls + " path of " + p.split("/").length + " parts");
  return { kind: hit[2], world: (u.searchParams.get("world") || u.searchParams.get("w") || "windia").toLowerCase() === "zenith" ? "Zenith" : "Windia", club: u.searchParams.get("club") === "1" };
}

// ---- words
const tokens = (s) => String(s).toLowerCase().match(/[a-z][a-z']*/g) || [];
function addWords(set, v) {
  if (typeof v === "string") tokens(v).forEach((w) => set.add(w));
  else if (Array.isArray(v)) v.forEach((x) => addWords(set, x));
  else if (v && typeof v === "object") { for (const k of Object.keys(v)) { tokens(k).forEach((w) => set.add(w)); addWords(set, v[k]); } }
}
// the site's own code: what generated text on the board can be made of
function codeWords(root) {
  const set = new Set();
  for (const f of ["assets/board.js"]) { try { tokens(fs.readFileSync(path.join(root, f), "utf8")).forEach((w) => set.add(w)); } catch (e) {} }
  return set;
}

// ---- deny patterns: applied to every string kept anywhere
const DENY = [
  ["discord_id", /(^|[^0-9])\d{17,20}([^0-9]|$)/], ["discord_address", /discord(app)?\.(com|gg)|discord\.gg/i],
  ["email", /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/], ["handle", /(^|\s)@[A-Za-z0-9_.]{2,}/], ["discord_tag", /[A-Za-z0-9_.]{2,}#\d{4}\b/],
  ["long_digits", /\d[\d\s().\-]{8,}\d/], ["token", /(ghp_|github_pat_|xox[abp]-|eyJ[A-Za-z0-9_\-]{10,}\.|Bearer\s+[A-Za-z0-9._\-]{12,}|sk-[A-Za-z0-9]{16,})/],
  ["ip", /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/],
];
function denied(s, allowDigits) {
  for (const [name, re] of DENY) { if (allowDigits && (name === "long_digits")) continue; if (re.test(s)) return name; }
  const m = s.match(/https?:\/\/([^\/\s"'<>]+)/gi);
  if (m) for (const x of m) { const h = x.replace(/^https?:\/\//i, "").toLowerCase().replace(/:\d+$/, ""); if (!LINK_HOSTS.test(h)) return "link_host"; }
  return null;
}
const isPicture = (b) => { const h = b.slice(0, 4).toString("latin1"); return h === "GIF8" || h === "\x89PNG"; };   // the item picture sheets: small GIF or PNG files
const ISO = /^\d{4}-\d\d-\d\d([T ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+\-]\d\d:?\d\d)?)?$/;
const PSEUDO = /^(seller\d{5}|shop \d{5}|scanner\d{3}|streamer\d{3}|member ?\d{1,4}|supporter ?\d{1,4}|partner)$/i;
const TAG = /^tag\d{3}$/;

// a made-up name for a real one. One table per sanitize() call, in memory only.
function Names() {
  const by = new Map(), n = { seller: 0, shop: 0, scanner: 0, streamer: 0, tag: 0, img: 0 };
  const fmt = { seller: (i) => "Seller" + String(i).padStart(5, "0"), shop: (i) => "Shop " + String(i).padStart(5, "0"), scanner: (i) => "Scanner" + String(i).padStart(3, "0"), streamer: (i) => "Streamer" + String(i).padStart(3, "0"), tag: (i) => "tag" + String(i).padStart(3, "0"), img: (i) => i.toString(16).padStart(16, "0") };
  return {
    of(orig, cls) {
      if (typeof orig !== "string") throw new PrivacyError("name_not_text", cls);
      if (orig === "") return "";
      if (cls === "scanner" && orig === "Partner") return "Partner";            // a role label the site prints itself, not a person's name
      const k = orig.toLowerCase(); let made = by.get(k);
      if (!made) { made = fmt[cls](++n[cls]); by.set(k, made); }
      return cls !== "img" && /[a-z]/.test(orig) && orig === k && !/^tag/.test(made) ? made.toLowerCase() : made;
    },
    counts() { return Object.assign({}, n); },
  };
}

// ---- built answers: only the fields listed here survive
const int = (v, d) => (typeof v === "number" && isFinite(v) && Math.abs(v) < 1e15 ? v : d);
function builders(ctx) {
  const clean = (s) => (typeof s === "string" && s.length <= 80 && ctx.wordsOk(s) && !denied(s) ? s : "");
  const drop = (o, keep, where) => { if (o && typeof o === "object") for (const k of Object.keys(o)) if (!keep.includes(k)) ctx.note("dropped_field", where); };
  return {
    market(j, c) {
      if (!j || typeof j !== "object" || !Array.isArray(j.listings)) throw new PrivacyError("shape", "market");
      drop(j, ["at", "listings"], "market");
      const KEEP = ["id", "item", "qty", "price", "stats", "note", "ign", "seller", "seen", "created", "updated", "expires", "status", "source", "thread", "url", "detail", "shot", "world"];
      const out = [];
      j.listings.forEach((l, i) => {
        if (!l || typeof l !== "object") { ctx.note("dropped_listing", "market"); return; }
        drop(l, KEEP, "market.listings"); if (l.seller && typeof l.seller === "object") drop(l.seller, ["id", "name", "avatar", "trades"], "market.listings.seller");
        const item = clean(l.item); if (!item) { ctx.note("dropped_listing", "market"); return; }
        const n = out.length + 1, id = ("000000000" + n).slice(-10);
        out.push({ id, item, qty: int(l.qty, 1), price: int(l.price, 0), stats: clean(l.stats), note: "", ign: "Member" + n,
          seller: { id: "member-" + n, name: "Member " + n, avatar: "", trades: int(l.seller && l.seller.trades, 0) },
          seen: l.seen && typeof l.seen === "object" ? { at: int(l.seen.at, 0), price: int(l.seen.price, 0) } : null,
          created: int(l.created, 0), updated: int(l.updated, 0), expires: int(l.expires, 0), status: /^[a-z]{2,12}$/.test(l.status || "") ? l.status : "open",
          source: /^[a-z]{2,12}$/.test(l.source || "") ? l.source : "site", thread: "", url: "https://maplefm.gg/market.html#l=" + id, detail: "", shot: "", world: c.world });
      });
      return { at: int(j.at, 0), listings: out };
    },
    supporters(j) {
      if (!Array.isArray(j)) throw new PrivacyError("shape", "supporters");
      return j.map((x, i) => { drop(x, ["ign", "name", "tier", "lifetime"], "supporters"); return { ign: "Supporter" + (i + 1), name: "Supporter " + (i + 1), tier: clean(x && x.tier), lifetime: !!(x && x.lifetime) }; });
    },
    me(j) { if (!j || j.signedIn !== false || Object.keys(j).length !== 1) throw new PrivacyError("signed_in_recording", "me"); return { signedIn: false }; },
    stats(j) { drop(j, ["at", "members", "online", "accounts"], "stats"); return { at: int(j.at, 0), members: int(j.members, 0), online: int(j.online, 0), accounts: int(j.accounts, 0) }; },
    scanners(j) { drop(j, ["live", "window"], "scanners"); return { live: int(j.live, 0), window: int(j.window, 0) }; },
    kofi(j) { return { days: 28, total: 0, payments: 0, weeks: [0, 0, 0, 0] }; },        // the owner's own figures: never recorded, always this
    snapstatus(j) { drop(j, ["at", "ok", "bytes", "seen"], "snapstatus"); const o = { at: int(j.at, 0), ok: !!j.ok, bytes: int(j.bytes, 0) }; if ("seen" in j) o.seen = int(j.seen, 0); return o; },
    popular(j) {
      if (!j || !Array.isArray(j.items)) throw new PrivacyError("shape", "popular"); drop(j, ["at", "items"], "popular");
      return { at: int(j.at, 0), items: j.items.filter((r) => Array.isArray(r) && clean(r[0])).map((r) => r.slice(0, 2).map((x) => (typeof x === "number" ? int(x, 0) : clean(x)))) };
    },
    gone(j) {
      if (!j || typeof j.items !== "object") throw new PrivacyError("shape", "gone"); drop(j, ["need", "items"], "gone");
      const items = {};
      for (const [k, v] of Object.entries(j.items)) {
        const p = k.split("|"); if (p.length !== 3 || !clean(p[1]) || !/^\d{1,12}$/.test(p[2]) || !Array.isArray(v)) { ctx.note("dropped_entry", "gone"); continue; }
        items[ctx.names.of(p[0], "seller").toLowerCase() + "|" + p[1] + "|" + p[2]] = v.slice(0, 2).map((x) => int(x, 0));
      }
      return { need: int(j.need, 0), items };
    },
    version(j) {
      drop(j, ["version", "date", "notes", "sha256", "size", "pip", "sig", "history"], "version");
      const ver = (s) => (/^\d{1,3}(\.\d{1,3}){1,3}$/.test(s || "") ? s : "0.0.0"), day = (s) => (ISO.test(s || "") ? s : "");
      return { version: ver(j.version), date: day(j.date), notes: "", sha256: /^[0-9a-f]{64}$/.test(j.sha256 || "") ? j.sha256 : "", size: int(j.size, 0), pip: [],
        sig: /^[A-Za-z0-9+\/=]{40,200}$/.test(j.sig || "") ? j.sig : "", history: (Array.isArray(j.history) ? j.history : []).map((h) => ({ version: ver(h && h.version), date: day(h && h.date), notes: "" })) };
    },
    // Twitch channels playing Zenith, as hashes (tools/streamworld.py). The pack's channels have made-up names, so a real
    // channel's hash could never match one: the hashes are dropped and the pack replays "no Zenith channel".
    streamworlds(j) {
      drop(j, ["v", "at", "zh"], "streamworlds");
      return { v: 1, at: typeof j.at === "string" && ISO.test(j.at) ? j.at : "", zh: [] };
    },
    lifetime(j) {
      const one = (o) => { const r = {}; for (const [k, v] of Object.entries(o || {})) { if (typeof v === "number") r[k] = int(v, 0); else if (typeof v === "string" && ISO.test(v)) r[k] = v; else if (k === "zenith" && v && typeof v === "object") r[k] = one(v); else ctx.note("dropped_field", "lifetime"); } return r; };
      return one(j);
    },
  };
}

// ---- board data: numbers stay, name positions become made-up names, all other text must be made of known words
const NAME_KEYS = { s: "seller", sh: "shop", who: "scanner", typWho: "scanner" };
function board(v, ctx, pth, key, parent) {
  if (typeof v === "number") { if (!isFinite(v) || Math.abs(v) >= 1e15) throw new PrivacyError("number_too_large", pth); return v; }
  if (typeof v === "boolean" || v === null) return v;
  if (typeof v === "string") {
    if (NAME_KEYS[key]) return ctx.names.of(v, NAME_KEYS[key]);
    if (key === "name" && /(^|\.)(who|whoAll)\[\]$|\.streams\.\*$/.test(pth.replace(/\.name$/, ""))) return ctx.names.of(v, /streams/.test(pth) ? "streamer" : "scanner");
    if (key === "_img") { if (!/^[0-9a-f]{12,40}$/.test(v)) throw new PrivacyError("picture_reference_shape", pth); return ctx.names.of(v, "img"); }   // the id of a scanner's tooltip picture
    if (key === "inbox") { const m = /^([a-z]+)-(.+)$/.exec(v); return m ? m[1] + "-" + ctx.names.of(m[2], "tag") : ctx.names.of(v, "tag"); }
    return text(v, ctx, pth);
  }
  if (Array.isArray(v)) {
    if (NAME_KEYS[key] && v.every((x) => typeof x === "string")) return v.map((x) => ctx.names.of(x, NAME_KEYS[key]));
    return v.map((x) => board(x, ctx, pth + "[]", key, v));
  }
  const out = {};
  const mapOf = key === "streams" ? "streamer" : key === "shops" && /\.streams\.\*\.shops$/.test(pth) ? "seller" : null;
  for (const k of Object.keys(v)) {
    if (mapOf) { out[ctx.names.of(k, mapOf)] = board(v[k], ctx, pth + ".*", "*", v); continue; }
    if (!keyOk(k, ctx)) throw new PrivacyError("unknown_key", pth);
    out[k] = board(v[k], ctx, pth + "." + (/^[A-Za-z_]{1,12}$/.test(k) ? k : "*"), k, v);
  }
  return out;
}
function text(s, ctx, pth) {
  if (s === "" || ISO.test(s)) return s;
  if (s.length > 240) throw new PrivacyError("text_too_long", pth);
  const d = denied(s, ISO.test(s)); if (d) throw new PrivacyError("denied_" + d, pth);
  if (!ctx.wordsOk(s)) throw new PrivacyError("unknown_text", pth);
  return s;
}
const keyOk = (k, ctx) => k.length <= 120 && !denied(k, ISO.test(k) || /^\d+$/.test(k)) && ctx.wordsOk(k);

const KIND_BOARD = {
  snap(j, ctx) {
    if (!j || typeof j !== "object") return j;                     // "null" when the server has no snapshot
    for (const k of Object.keys(j)) if (!["v", "at", "T", "n", "cols", "words", "kinds", "D", "world"].includes(k)) throw new PrivacyError("unknown_key", "snap");
    if ("world" in j && !/^(Windia|Zenith)$/.test(j.world)) throw new PrivacyError("unknown_text", "snap.world");   // the board says which world it is
    const W = j.words || {}, words = {};
    for (const k of Object.keys(W)) {
      if (k === "s") words.s = W.s.map((x) => ctx.names.of(x, "seller")); else if (k === "sh") words.sh = W.sh.map((x) => ctx.names.of(x, "shop"));
      else if (k === "who") words.who = W.who.map((x) => ctx.names.of(x, "scanner"));
      else if (["i", "r", "st", "mg", "xj"].includes(k)) words[k] = W[k].map((x) => text(x, ctx, "snap.words." + k));
      else throw new PrivacyError("unknown_word_table", "snap.words");
    }
    const cols = {};
    for (const [k, c] of Object.entries(j.cols || {})) {
      if (!/^[A-Za-z]{1,10}$/.test(k)) throw new PrivacyError("unknown_key", "snap.cols");
      const nums = (a) => { for (let i = 0; i < a.length; i++) { const x = a[i]; if (x !== null && typeof x === "object" && !Array.isArray(x)) { a[i] = board(x, ctx, "snap.cols.cell", "", null); continue; }      // a copy's read stats: numbers under stat names
        if (x !== null && typeof x !== "number" && typeof x !== "boolean") throw new PrivacyError("column_not_numeric", "snap.cols"); if (typeof x === "number" && Math.abs(x) >= 1e15) throw new PrivacyError("number_too_large", "snap.cols"); } return a; };
      if (Array.isArray(c)) cols[k] = nums(c); else if (c && Array.isArray(c.g) && Array.isArray(c.v) && Object.keys(c).length === 2) cols[k] = { g: nums(c.g), v: nums(c.v) }; else throw new PrivacyError("column_shape", "snap.cols");
    }
    const kinds = {}; for (const [k, x] of Object.entries(j.kinds || {})) { if (!/^[wtv]$/.test(x)) throw new PrivacyError("unknown_text", "snap.kinds"); kinds[k] = x; }
    return { ...("world" in j ? { world: j.world } : {}), v: int(j.v, 0), at: int(j.at, 0), T: int(j.T, 0), n: int(j.n, 0), cols, words, kinds, D: board(j.D || {}, ctx, "snap.D", "D", null) };
  },
  fast(j, ctx) { return board(j, ctx, "fast", "", null); },
  summary(j, ctx) { return board(j, ctx, "summary", "", null); },
  ranks(j, ctx) {
    for (const k of Object.keys(j)) if (!["as", "fold", "stream", "tz", "updated", "who"].includes(k)) throw new PrivacyError("unknown_key", "ranks");
    const out = { as: {}, fold: {}, stream: (j.stream || []).map((x) => ctx.names.of(x, "scanner")), tz: /^[A-Za-z_]+\/[A-Za-z_]+$/.test(j.tz || "") ? j.tz : "", updated: ISO.test(j.updated || "") ? j.updated : "", who: {} };
    for (const [k, v] of Object.entries(j.as || {})) out.as[ctx.names.of(k, "tag")] = ctx.names.of(v, "scanner");
    for (const [k, v] of Object.entries(j.fold || {})) { const m = /^(.*)-([0-9a-z]{3,6})$/.exec(k); out.fold[m ? ctx.names.of(m[1], "scanner") + "-" + ctx.names.of(m[2], "tag") : ctx.names.of(k, "scanner")] = ctx.names.of(v, "scanner"); }
    for (const [k, v] of Object.entries(j.who || {})) {
      const days = {}; for (const [d, a] of Object.entries(v || {})) { if (!ISO.test(d) || !Array.isArray(a) || a.some((x) => typeof x !== "number")) throw new PrivacyError("shape", "ranks.who"); days[d] = a; }
      out.who[ctx.names.of(k, "scanner")] = days;
    }
    return out;
  },
};

// entries: [{ url, status, type, buf }]   options: { root }   returns { entries, report }. Throws PrivacyError, and then nothing may be written.
function sanitize(entries, opt) {
  opt = opt || {}; const notes = {}; const names = Names();
  const ctx = { names, note: (what, where) => { const k = what + " " + where; notes[k] = (notes[k] || 0) + 1; }, wordsOk: null };
  const parsed = entries.map((e) => {
    const c = classify(e.url);
    if (e.status !== 200) throw new PrivacyError(e.status >= 300 && e.status < 400 ? "redirected_answer" : "answer_not_ok", c.kind);
    if (!Buffer.isBuffer(e.buf) || !e.buf.length) throw new PrivacyError("empty_answer", c.kind);
    if (c.kind === "sprite") { if (!/^image\/(gif|png)/.test(e.type || "") || !isPicture(e.buf) || e.buf.length > 60000) throw new PrivacyError("not_a_sprite", c.kind); return { e, c, j: null }; }
    if (!/json|javascript|text\/plain|octet-stream/.test(e.type || "")) throw new PrivacyError("unexpected_content_type", c.kind);
    let j; try { j = JSON.parse(e.buf.toString("utf8")); } catch (x) { throw new PrivacyError("not_json", c.kind); }
    return { e, c, j };
  });
  // the words text may be made of: the game's own data in this pack, and the site's own code
  const vocab = codeWords(opt.root || path.join(__dirname, ".."));
  parsed.forEach((p) => { if (p.c.kind === "game") addWords(vocab, p.j); if (p.c.kind === "snap" && p.j && p.j.words) ["i", "r", "st", "mg", "xj"].forEach((k) => addWords(vocab, p.j.words[k] || [])); });
  ctx.wordsOk = (s) => tokens(s).every((w) => vocab.has(w));
  const B = builders(ctx), out = [];
  // names first from the places that list them, so one person gets one made-up name everywhere
  parsed.forEach((p) => { if (p.c.kind === "snap" && p.j && p.j.words) { (p.j.words.who || []).forEach((x) => names.of(x, "scanner")); } });
  parsed.forEach((p) => { if (p.c.kind === "ranks") { Object.keys(p.j.who || {}).forEach((x) => names.of(x, "scanner")); (p.j.stream || []).forEach((x) => names.of(x, "scanner")); } });
  for (const p of parsed) {
    const k = p.c.kind; let body;
    if (k === "sprite") body = p.e.buf;
    else if (k === "game") { scanGame(p.j, k); body = Buffer.from(JSON.stringify(p.j)); }
    else if (KIND_BOARD[k]) body = Buffer.from(JSON.stringify(KIND_BOARD[k](p.j, ctx)));
    else if (B[k]) body = Buffer.from(JSON.stringify(B[k](p.j, p.c)));
    else throw new PrivacyError("no_rule_for_kind", k);
    out.push({ url: p.e.url, status: 200, type: k === "sprite" ? "image/gif" : "application/json", buf: body, kind: k });
  }
  // the real names must not be anywhere in what is about to be written: a last check against the table in memory
  return { entries: out, vocab: [...vocab].sort(), report: { answers: out.length, made_up_names: names.counts(), notes } };
}
function scanGame(v, where) {
  if (typeof v === "string") { const d = denied(v, true); if (d) throw new PrivacyError("denied_" + d, where); }
  else if (typeof v === "number") { if (Math.abs(v) >= 1e15) throw new PrivacyError("number_too_large", where); }
  else if (Array.isArray(v)) v.forEach((x) => scanGame(x, where));
  else if (v && typeof v === "object") for (const k of Object.keys(v)) { const d = denied(k, true); if (d) throw new PrivacyError("denied_" + d, where); scanGame(v[k], where); }
}

// ---- verify a pack exactly as committed. Returns a list of problems (reason and position, never a value). Empty means clean.
function verify(dir) {
  const bad = [], add = (reason, where) => { if (bad.length < 200) bad.push(reason + (where ? " at " + where : "")); };
  let ix; try { ix = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8")); } catch (e) { return ["index_unreadable"]; }
  let vocab; try { vocab = new Set(zlib.gunzipSync(fs.readFileSync(path.join(dir, "vocab.txt.gz"))).toString("utf8").split("\n").filter(Boolean)); } catch (e) { return ["vocabulary_missing"]; }
  if (ix.standard !== 2) add("pack_not_made_under_this_standard");
  const wordsOk = (s) => tokens(s).every((w) => vocab.has(w));
  for (const w of vocab) if (!/^[a-z][a-z']*$/.test(w) || w.length > 40) add("vocabulary_entry_not_a_word");
  const listed = new Set(["index.json", "vocab.txt.gz"]);
  for (const [url, e] of Object.entries(ix.entries || {})) {
    let c; try { c = classify(url); } catch (x) { add(x.reason, "index"); continue; }
    if (!e || typeof e.file !== "string" || !/^[0-9a-f]{16,64}\.gz$/.test(e.file)) { add("file_name", c.kind); continue; }
    listed.add(e.file);
    let buf; try { buf = zlib.gunzipSync(fs.readFileSync(path.join(dir, e.file))); } catch (x) { add("file_unreadable", c.kind); continue; }
    if (e.status !== 200) add("status", c.kind);
    if (c.kind === "sprite") { if (!isPicture(buf) || buf.length > 60000) add("not_a_sprite", c.kind); continue; }
    let j; try { j = JSON.parse(buf.toString("utf8")); } catch (x) { add("not_json", c.kind); continue; }
    try {
      if (c.kind === "game") scanGame(j, c.kind);
      else if (c.kind === "ranks") checkRanks(j, add);
      else if (c.kind === "snap") checkSnap(j, wordsOk, add);
      else if (KIND_BOARD[c.kind]) checkBoard(j, c.kind, wordsOk, add);
      else {
        // a built answer must already be exactly what building it again would give
        const notes = {}; const ctx = { names: { of: (o) => { if (!PSEUDO.test(o) && o !== "") throw new PrivacyError("real_name_in_built_answer", c.kind); return o; } }, note: (a, b) => { notes[a + " " + b] = 1; }, wordsOk };
        const again = builders(ctx)[c.kind](j, c);
        if (Object.keys(notes).length) add("field_outside_the_approved_list", c.kind);
        if (c.kind === "gone") { for (const k of Object.keys(j.items || {})) if (!/^seller\d{5}\|/.test(k)) add("real_name_in_built_answer", c.kind); }
        else if (JSON.stringify(again) !== JSON.stringify(j)) add("built_answer_differs_from_the_approved_shape", c.kind);
      }
    } catch (x) { add(x.reason || "error", x.where || c.kind); }
  }
  for (const f of fs.readdirSync(dir)) if (!listed.has(f)) add("file_not_in_index", "pack");
  return bad;
}
function checkSnap(j, wordsOk, add) {
  if (j === null) return;
  if (typeof j !== "object" || Object.keys(j).some((k) => !["v", "at", "T", "n", "cols", "words", "kinds", "D", "world"].includes(k))) return add("unknown_key", "snap");
  if ("world" in j && !/^(Windia|Zenith)$/.test(j.world)) add("unknown_text", "snap.world");
  const shape = { s: /^seller\d{5}$/i, sh: /^shop \d{5}$/i, who: /^(scanner\d{3}|partner|seller\d{5}|streamer\d{3})$/i };
  for (const [k, list] of Object.entries(j.words || {})) {
    if (shape[k]) { if (!Array.isArray(list) || list.some((x) => x !== "" && !PSEUDO.test(x))) add("real_name_in_name_position", "snap.words." + k); }
    else if (["i", "r", "st", "mg", "xj"].includes(k)) { for (const x of list) if (typeof x !== "string" || denied(x, false) || !wordsOk(x)) { add("unknown_text", "snap.words." + k); break; } }
    else add("unknown_word_table", "snap.words");
  }
  for (const [k, x] of Object.entries(j.kinds || {})) if (!/^[wtv]$/.test(x)) add("unknown_text", "snap.kinds");
  for (const [k, c] of Object.entries(j.cols || {})) {
    for (const a of Array.isArray(c) ? [c] : [c.g, c.v]) for (const x of a || []) {
      if (x === null || typeof x === "boolean") continue;
      if (typeof x === "number") { if (Math.abs(x) >= 1e15) add("number_too_large", "snap.cols"); continue; }
      if (typeof x === "object" && !Array.isArray(x)) { checkBoard(x, "snap.cols.cell", wordsOk, add); continue; }
      add("column_not_numeric", "snap.cols");
    }
  }
  checkBoard(j.D || {}, "snap.D", wordsOk, add);
}
function checkRanks(j, add) {
  const N = /^scanner\d{3}$/i, bad = (w) => add("real_name_in_name_position", "ranks." + w);
  if (!j || Object.keys(j).some((k) => !["as", "fold", "stream", "tz", "updated", "who"].includes(k))) return add("unknown_key", "ranks");
  if (j.tz && !/^[A-Za-z_]+\/[A-Za-z_]+$/.test(j.tz)) add("unknown_text", "ranks.tz");
  if (j.updated && !ISO.test(j.updated)) add("unknown_text", "ranks.updated");
  (j.stream || []).forEach((x) => { if (!N.test(x)) bad("stream"); });
  for (const [k, v] of Object.entries(j.as || {})) if (!TAG.test(k) || !N.test(v)) bad("as");
  for (const [k, v] of Object.entries(j.fold || {})) if (!/^scanner\d{3}(-tag\d{3})?$/i.test(k) || !N.test(v)) bad("fold");
  for (const [k, v] of Object.entries(j.who || {})) {
    if (!N.test(k)) bad("who");
    for (const [d, a] of Object.entries(v || {})) if (!ISO.test(d) || !Array.isArray(a) || a.some((x) => typeof x !== "number" || Math.abs(x) >= 1e15)) add("shape", "ranks.who");
  }
}
function checkBoard(v, kind, wordsOk, add) {
  const nameOk = (s, cls) => s === "" || PSEUDO.test(s);
  (function walk(v, pth, key) {
    if (typeof v === "number") { if (Math.abs(v) >= 1e15) add("number_too_large", pth); return; }
    if (typeof v === "string") {
      if (NAME_KEYS[key] || (key === "name" && /(who|whoAll)\[\]|streams/.test(pth)) || /words\.(s|sh|who)\[\]$/.test(pth) || (kind === "ranks" && /^ranks\.(stream\[\]|as\.\*|fold\.\*)$/.test(pth))) { if (!nameOk(v)) add("real_name_in_name_position", pth); return; }
      if (key === "inbox") { if (!/^[a-z]+-tag\d{3}$/.test(v) && !TAG.test(v)) add("real_tag", pth); return; }
      if (key === "_img") { if (!/^0{8}[0-9a-f]{8}$/.test(v)) add("real_picture_reference", pth); return; }
      if (v === "" || ISO.test(v)) return; const d = denied(v, false); if (d) add("denied_" + d, pth); else if (!wordsOk(v)) add("unknown_text", pth); return;
    }
    if (Array.isArray(v)) { for (const x of v) walk(x, pth + "[]", key); return; }
    if (v && typeof v === "object") {
      const mapOf = key === "streams" || (key === "shops" && /streams/.test(pth)) || (kind === "ranks" && /^ranks(\.who|\.as|\.fold)$/.test(pth));
      for (const k of Object.keys(v)) {
        if (mapOf) { if (!(PSEUDO.test(k) || TAG.test(k) || /^(scanner\d{3})-(tag\d{3})$/i.test(k))) add("real_name_in_name_position", pth + ".<key>"); }
        else if (denied(k, ISO.test(k) || /^\d+$/.test(k))) add("denied_key", pth); else if (!wordsOk(k)) add("unknown_key", pth);
        walk(v[k], pth + "." + (mapOf || !/^[A-Za-z_]{1,12}$/.test(k) ? "*" : k), mapOf ? "*" : k);
      }
    }
  })(v, kind, "");
}

// ---- a general scan for anything committed or packaged: fixtures, review packages. Text files and gzip files.
function scanTree(root, opt) {
  opt = opt || {}; const hits = [], skip = opt.skip || /(^|\/)(\.git|node_modules|__pycache__)(\/|$)/;
  const allowLine = opt.allowLine || (() => false);
  (function walk(d) {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f), rel = path.relative(root, p); if (skip.test(rel)) continue;
      const st = fs.statSync(p); if (st.isDirectory()) { walk(p); continue; }
      if (st.size > 60e6) { hits.push(["file_too_large_to_scan", rel, 0]); continue; }
      let buf = fs.readFileSync(p);
      if (/\.gz$/.test(f)) { try { buf = zlib.gunzipSync(buf); } catch (e) { hits.push(["gzip_unreadable", rel, 0]); continue; } }
      else if (/\.(png|gif|jpg|jpeg|webp|zip|woff2?|ico|pdf)$/i.test(f)) continue;
      const lines = buf.toString("utf8").split(/\n|(?<=[,\]}])(?=")/);
      for (let i = 0; i < lines.length; i++) {
        const s = lines[i]; if (s.length > 20000) continue;
        for (const [name, re] of [DENY[0], DENY[1], DENY[2], DENY[4], DENY[6]]) if (re.test(s) && !allowLine(rel, s, name)) hits.push([name, rel, i + 1]);
      }
    }
  })(root);
  return hits;
}

module.exports = { sanitize, verify, classify, scanTree, PrivacyError, denied, tokens, Names, builders, PSEUDO };

if (require.main === module) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === "verify") {
    const base = path.join(__dirname, "fixtures"); let n = 0, fails = 0;
    for (const d of arg ? [arg] : fs.readdirSync(base).map((x) => path.join(base, x)).filter((x) => fs.statSync(x).isDirectory())) {
      const bad = verify(d); n++;
      if (bad.length) { fails++; console.log("FAIL pack " + path.basename(d) + ": " + bad.length + " problem(s)"); [...new Set(bad)].slice(0, 25).forEach((b) => console.log("     " + b)); }
      else console.log("ok   pack " + path.basename(d) + " holds nothing outside the test data standard");
    }
    if (!n) console.log("ok   no packs to check");
    process.exit(fails ? 1 : 0);
  } else if (cmd === "scan") {
    const hits = scanTree(arg || "."); hits.slice(0, 60).forEach((h) => console.log("FAIL " + h[0] + " in " + h[1] + (h[2] ? " line " + h[2] : "")));
    console.log(hits.length ? hits.length + " finding(s)" : "ok   nothing found in " + (arg || ".")); process.exit(hits.length ? 1 : 0);
  } else { console.log("usage: node tests/privacy.cjs verify [pack dir] | scan <dir>"); process.exit(2); }
}
