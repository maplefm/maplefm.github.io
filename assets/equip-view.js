/* MapleFM equipment view (Cycle 6 release candidate, owner decisions K4/K5: design A listing table + design B
 * exact-stat price table, plus side-by-side compare). Loaded by board.js the first time an equipment card opens.
 *
 * Rules (owner Cycle 5 sections 4-7, Cycle 6 sections 6-8, reviewer findings A-F):
 *  - a copy's stat is the TOTAL its popup showed ("9 ATT" is the item's attack), shown big and first, no hover needed;
 *  - a missing line is 0 only on a complete read (slots line read) where the stat can roll to 0; otherwise "not read";
 *  - every observed value is its own row: no "or more" group, no cap, values past 15 appear by themselves;
 *  - a value's price comes only from copies at that value. A sold "estimate" needs 3+ sales from 2+ known sellers
 *    (EquipEvidence, the same rules as the engine); fewer shows the sales themselves and says why there is no estimate;
 *  - a table by one stat says it is "stat only" when slots left differ; an exact line is same stat AND same slots left;
 *  - finding J (Cycle 7): an exact version is thread 04's variant_key (item, condition, slots left, every priced stat).
 *    A value whose copies or sales are more than one version, or anything not fully read, shows each version's own
 *    price and never one number; a number is "exact" only when the evidence that made it says so: the engine's public
 *    copy ("ex", equipprice.public/2, exact_line / lines[].exact) or this board's own copies of one exact version.
 *    Which copies a visitor happens to see never turns a pooled number into an exact one;
 *  - asking prices, older listings and sales are labelled as what they are; nothing is filled in.
 * Current listings come from the board's own data, so the members' head start and privacy rules carry over unchanged.
 */
(function () {
  "use strict";
  var S = null, EV = null, REG = null, REGC = null, CSS_DONE = false, DAY = 864e5;
  var SHORTN = { ATT: "ATT", MATT: "M.ATT", STR: "STR", DEX: "DEX", INT: "INT", LUK: "LUK", HP: "HP", MP: "MP", WDEF: "W.DEF", MDEF: "M.DEF", ACC: "ACC", AVOID: "Avoid", SPEED: "Speed", JUMP: "Jump", CRIT: "Crit", CRITDMG: "Crit dmg" };
  var MAINS = ["STR", "DEX", "INT", "LUK"];
  var STATE = {};   // per item: filters, sort, compare picks

  function natRange(b) { return b > 0 ? Math.min(Math.floor(b / 10) + 1, 5) : 0; }
  // the total this copy shows for k; null = not known (finding D)
  function total(name, l, k) {
    var x = l && l.x; if (!x) return null;
    var v = x[k]; if (typeof v === "number") return isFinite(v) ? v : null;
    if (typeof x.SLOTS !== "number") return null;              // the slots line is the popup's last line: no slots, no complete read
    var b = S.fullBase(name).s[k] || 0;
    return b - natRange(b) <= 0 ? 0 : null;
  }
  // the full number, for anyone who wants the exact amount (finding A: the short label is never the only one)
  function exact(n) { return typeof n === "number" && isFinite(n) ? Math.round(n).toLocaleString("en-US") + " mesos" : ""; }
  function el(t, c, x) { return S.el(t, c, x); }
  function statKeys(name) {
    var o = [];
    S.valueOrder(name).forEach(function (k) { (k === "MAIN" ? MAINS : [k]).forEach(function (m) { if (o.indexOf(m) < 0) o.push(m); }); });
    var rr = REG && REG.items && REG.items[name];
    if (rr && rr.own_price_lines) rr.own_price_lines.forEach(function (k) { if (o.indexOf(k) < 0 && k !== "MAIN") o.push(k); });
    return o;
  }
  function keyOf(name) {
    var k = S.keyStat(name, null); if (S.isWeapon(name)) return k;
    var ks = statKeys(name); return ks[0] === "MAIN" ? "STR" : ks[0] || k;
  }
  // finding J: a version key in thread 04's variant_key form, "<id>|<condition>|slots_left=<n>|ATT=9,...". "?" = not read.
  // Exact only with nothing unknown and a game id (thread 04: id-less items once shared id 0).
  function keyExact(key) { if (!key || String(key).indexOf("?") > -1) return false; var id = String(key).split("|")[0]; return id !== "" && id !== "0"; }
  function parseKey(key) {
    var o = { cond: null, left: null, stats: {} }, p = String(key || "").split("|");
    if (p.length < 4) return o;
    o.cond = p[1] === "?" ? null : p[1];
    var sl = (p[2].split("=")[1] || "?"); o.left = sl === "?" ? null : +sl;
    p.slice(3).join("|").split(",").forEach(function (kv) { if (!kv) return; var q = kv.split("="); o.stats[q[0]] = q[1] === "?" ? null : +q[1]; });
    return o;
  }
  function gameId(name) { var r = S.dbRow ? S.dbRow(name) : null; return r && r[1] != null ? String(r[1]) : ""; }
  // without the registry: slots left, clean or enhanced, and the item's priced stats; anything unread is "?"
  function ownKey(name, l, w) {
    var left = l.x && typeof l.x.SLOTS === "number" ? l.x.SLOTS : "?";
    return gameId(name) + "|" + (w === "clean" || w === "enhanced" ? w : "?") + "|slots_left=" + left + "|" +
      statKeys(name).map(function (k) { var t = total(name, l, k); return k + "=" + (t == null ? "?" : t); }).join(",");
  }
  function condition(name, l) {
    var c0 = condition0(name, l); c0.key = c0.key || ownKey(name, l, c0.w); return c0;
  }
  function condition0(name, l) {
    if (!l.x || typeof l.x.SLOTS !== "number") return { w: "unknown", t: "Slots not read" };
    var rr = REG && REG.items && REG.items[name];
    if (rr && REGC) {
      var st = {}; REGC.STATS.forEach(function (k) { var t = total(name, l, k); if (t != null && (t || (rr.base || {})[k] != null || (rr.scrollable_stats || []).indexOf(k) > -1)) st[k] = t; });
      var c = REGC.classify(rr, REG.categories[rr.category] || null, { stats: st, slots_left: l.x.SLOTS, passed: S.scrollsPassed(name, l), tooltip_complete: true });
      var odd = c.flags.filter(function (f) { return /^(unexplained_by_scroll_table|slots_impossible|above_computed_ceiling|stat_this_item_cannot_have|passed_impossible)/.test(f); });
      var w = c.condition === "clean" ? "clean" : c.condition === "enhanced" ? "enhanced" : c.condition === "unknown" ? "unknown" : "uncertain";
      return { w: w, t: w === "clean" ? "Clean" : w === "enhanced" ? "Enhanced" : w === "unknown" ? "Not sure" : c.condition === "slots used, no gain" ? "Slots used, no gain" : "Slots used",
               odd: odd.length ? "Doesn't add up with the known scrolls: check it in game" : "", key: c.variant_key || "" };
    }
    var su = S.slotsUsed(name, l); if (su == null) return { w: "unknown", t: "Not sure" };
    return su === 0 ? { w: "clean", t: "Clean" } : { w: "enhanced", t: "Enhanced" };
  }

  // every copy of the item the board holds, newest kept once: listed now, then older listings (7 days), then sales (14 days)
  function copies(i) {
    var now = Date.now(), seen = {}, out = [], name = i.item;
    function key(l) { var x = l.x || {}; return String(l.s).toLowerCase() + "|" + l.u + "|" + x.SLOTS + "|" + S.BSTATS.map(function (k) { return typeof x[k] === "number" ? x[k] : ""; }).join(","); }
    function add(l, kind) {
      if (!l || l.chat || l.b) return;
      var k0 = kind + "|" + key(l); if (seen[k0]) { seen[k0].n++; seen[k0].ls.push(l); return; }
      var c = { l: l, kind: kind, n: 1, id: out.length, ls: [l] };   // ls: every identical copy, each priced as its own (finding O)
      seen[k0] = c; out.push(c);
    }
    var inBuy = new Set(i.buy || []);
    (i.buy || []).forEach(function (l) { if (l.st !== "gone" && l.st !== "sold") add(l, "now"); });
    (i.asks || []).forEach(function (l) { if (!inBuy.has(l) && now - l.t <= 7 * DAY && l.st !== "gone" && l.st !== "sold") add(l, "older"); });
    (i.sales || []).forEach(function (l) { if (now - l.t <= 14 * DAY) add(l, "sold"); });
    var nowKeys = {}; out.forEach(function (c) { if (c.kind === "now") nowKeys[key(c.l)] = 1; });
    out = out.filter(function (c) { return c.kind !== "older" || !nowKeys[key(c.l)]; });
    out.forEach(function (c) { c.cond = condition(name, c.l); });
    return out;
  }
  // the board's copies as the engine's rows, for EquipEvidence (same checks, same de-duplication, same rules)
  function evRows(name, cs) {
    // the board already keeps one row per seller, price, slots and stats for each kind, so repeat sightings never
    // count twice; identical copies (one card copy, c.ls) each become a row with their own copy number (l.oc), so the
    // engine counts two identical sold gloves as two sales (finding O); a seller name the board flags as misread (nu) or a placeholder is unknown, never a second seller
    var rows = [];
    cs.forEach(function (c) { (c.ls || [c.l]).forEach(function (l) { rows.push({ l: l, kind: c.kind }); }); });
    return rows.map(function (c) {
      var l = c.l, x = {}; if (l.x) Object.keys(l.x).forEach(function (k) { if (k === "SLOTS" || k === "UP" || S.BSTATS.indexOf(k) > -1) x[k] = l.x[k]; });
      return { i: name, p: Math.round(l.u * (l.q || 1)), q: l.q || 1, t: Math.floor(l.t / 1000), fs: l.ft ? Math.floor(l.ft / 1000) : undefined, s: typeof l.s === "string" && !/^\s*(\?+|unknown|none|null|undefined|-+|\u2013)\s*$/i.test(l.s) && !l.nu && !(l.stream && l.ns) ? l.s : null, x: l.x ? x : null, so: c.kind === "sold", b: !!l.b, _o: l.oc >= 0 && l.oc <= 999 ? l.oc : 0 };   // copy number: identical copies in one shop stay separate (finding O)
    });
  }
  // the exact-value table for stat k: one row per value seen, each priced only by its own copies
  function ladder(i, cs, k) {
    var name = i.item, now = Date.now(), vals = {};
    cs.forEach(function (c) { var t = total(name, c.l, k); if (t == null) return; (vals[t] = vals[t] || []).push(c); });
    var ev = null, dbE = {};
    if (EV) {
      var base = {}; var fb = S.fullBase(name).s; Object.keys(fb).forEach(function (q) { base[q] = fb[q]; });
      var db = dbE; db[name] = { base: base };
      var P = EV.prepare(evRows(name, cs), db, Math.floor(now / 1000));
      ev = EV.statValues(P.items[name] || [], db[name], k, Math.floor(now / 1000));
      ev.rejected = P.rejected;
    }
    var evBy = {}; if (ev) ev.values.forEach(function (e) { evBy[e.value] = e; });
    // the exact-stat engine's public numbers (equipprice.public/2), once the owner publishes them as the summary rows'
    // "ex" field (vault KEEP): absent today, so the view prices from the board's own copies. A copy of another version
    // (version 1 pooled each value's sales into one middle: finding J) is not used at all.
    var exBy = {}, exLines = {}, ex = i.ex && i.ex.sv === 2 ? i.ex : null;
    if (ex) {
      (ex.lines || []).forEach(function (ln) { if (ln && ln.key) exLines[ln.key] = ln; });
      if (ex.stats && ex.stats[k]) ex.stats[k].forEach(function (e) { exBy[e.value] = e; });
    }
    Object.keys(exBy).forEach(function (v) { if (!vals[v]) vals[v] = []; });
    var nowS = Math.floor(now / 1000);
    var rows = Object.keys(vals).map(Number).sort(function (a, b) { return b - a; }).map(function (v) {
      var L = vals[v], nowL = L.filter(function (c) { return c.kind === "now"; }), sold = L.filter(function (c) { return c.kind === "sold"; });
      // one group per version: the board's own copies by their key, plus every version the engine's copy names for this
      // value (a version with sales but no copy on this board, for example when nothing is listed now)
      var groups = {}, order = [], xr = exBy[v] || null;
      L.forEach(function (c) { var key = c.cond.key || "?"; if (!groups[key]) { groups[key] = []; order.push(key); } groups[key].push(c); });
      if (xr) (xr.line_keys || []).forEach(function (key) { if (exLines[key] && !groups[key]) { groups[key] = []; order.push(key); } });
      var lines = order.map(function (key) {
        var LL = groups[key], ln = LL.filter(function (c) { return c.kind === "now"; }), lev = null, xl = exLines[key] || null;
        // each version's own evidence, under the same rules; never a blend of versions
        if (EV && LL.length) { var Pg = EV.prepare(evRows(name, LL), dbE, nowS); lev = EV.evidence(Pg.items[name] || [], nowS); }
        var pk = xl ? { cond: xl.condition, left: xl.slots_left, stats: xl.stats || {} } : parseKey(key);
        return { key: key, exact: keyExact(key) && (!xl || xl.exact === true), left: pk.left == null ? "?" : String(pk.left), cond: pk.cond, stats: pk.stats,
                 now: ln.length, sold: LL.filter(function (c) { return c.kind === "sold"; }).length, older: LL.filter(function (c) { return c.kind === "older"; }).length,
                 cheapest: ln.length ? Math.min.apply(null, ln.map(function (c) { return c.l.u; })) : null, ev: lev, ex: xl };
      });
      // the engine says this value's sales are not all one exact version, but fewer than two versions are on show (some
      // sales were not fully read): those sales get their own group, so the row can never look like one exact version
      if (xr && xr.pooled && lines.length < 2) lines.push({ key: "", exact: false, left: "?", cond: null, stats: {}, now: 0, sold: 0, older: 0, cheapest: null, ev: null, ex: null, exRow: xr, rest: 1 });
      lines.sort(function (a, b) { return a.rest ? 1 : b.rest ? -1 : a.left === "?" ? 1 : b.left === "?" ? -1 : b.left - a.left || (a.key < b.key ? -1 : 1); });
      var one = lines.length === 1 ? lines[0] : null;
      return { v: v, now: nowL.length, older: L.filter(function (c) { return c.kind === "older"; }).length, sold: sold.length,
               cheapest: nowL.length ? Math.min.apply(null, nowL.map(function (c) { return c.l.u; })) : null,
               last: L.length ? Math.max.apply(null, L.map(function (c) { return c.l.t; })) : null, lines: lines,
               exact: !!(one && one.exact), mixed: lines.length > 1, ev: evBy[v] || null, ex: xr };
    });
    rows.forEach(function (r) { r.lines.forEach(function (ln) { ln.label = lineLabel(r, ln, name, k); }); });
    return { k: k, rows: rows, rule: EV ? EV.RULES : null, rejected: ev ? ev.rejected : null };
  }
  // what tells one version of a value from the others in its row: slots left first, then the condition and any other
  // priced stat that differs between them ("2 slots left, 2 Crit")
  function lineLabel(r, ln, name, k) {
    if (ln.rest) return "Sales not fully read";
    var t = ln.left === "?" ? "Slots not read" : ln.left + " slot" + (ln.left === "1" ? "" : "s") + " left", extra = [];
    var others = r.lines.filter(function (o) { return !o.rest; });
    if (others.some(function (o) { return o.cond !== ln.cond; }) && ln.cond) extra.push(ln.cond);
    var ks = {}; others.forEach(function (o) { Object.keys(o.stats || {}).forEach(function (q) { if (q !== k) ks[q] = 1; }); });
    Object.keys(ks).sort().forEach(function (q) {
      if (others.every(function (o) { return (o.stats || {})[q] === (ln.stats || {})[q]; })) return;
      var v = (ln.stats || {})[q]; extra.push(v == null ? (SHORTN[q] || q) + " not read" : v + " " + (SHORTN[q] || q));
    });
    return t + (extra.length ? ", " + extra.join(", ") : "");
  }
  // what the sold column says for one version, never a middle the rules do not allow, and never an exact-looking number
  // for anything that is not one exact version
  function lineSold(ln) {
    var x = ln.ex, e = ln.ev, xr = ln.exRow;
    if (ln.rest) return { big: "", list: xr.sales_seen, t: xr.sales + " sale" + (xr.sales === 1 ? "" : "s") + (xr.sold_low != null ? " between " + S.short(xr.sold_low) + " and " + S.short(xr.sold_high) : "") + " that are not one exact version (" + (xr.why || "mixed") + "): no estimate", conf: "insufficient evidence", notExact: 1 };
    if (!ln.exact) {
      var n = x ? x.sales : e ? e.sales : ln.sold;
      return { big: "", list: x ? x.sales_seen : e && e.sales_seen, t: (n ? n + " sale" + (n === 1 ? "" : "s") + " seen" : "No sales seen") + ". Not an exact match: " + (ln.left === "?" ? "slots left were not read" : "a stat or the condition was not read") + ", so no estimate", conf: "insufficient evidence", notExact: 1 };
    }
    if (x && x.estimate != null) return { big: S.short(x.estimate), ex: exact(x.estimate), t: "Estimate from " + x.sales + " sales of this exact version (" + x.confidence + ")", conf: x.confidence, src: "engine" };
    if (x && x.sales) return { big: "", list: x.sales_seen, t: x.sales + " sale" + (x.sales > 1 ? "s" : "") + " seen, too few for an estimate", conf: "insufficient evidence", src: "engine" };
    return soldText({ ev: e, sold: ln.sold });
  }
  // what the sold column says for one value, never a middle the rules do not allow
  function soldText(r) {
    if (r.mixed) return { big: "", t: "Different versions (slots left, condition or other stats): each is priced on its own, below", conf: "see versions", mixed: 1 };
    if (r.lines && r.lines.length === 1) return lineSold(r.lines[0]);
    var e = r.ev;
    if (!e) return { big: "", t: r.sold ? r.sold + " sold (rules not loaded, no estimate)" : "No sales seen", conf: "insufficient evidence" };
    if (e.basis === "sold") return { big: S.short(e.estimate), ex: exact(e.estimate), t: "Middle of " + e.sales + " sales by " + e.sale_sellers + " sellers" + (e.sale_lines > 1 ? ". Stat only: their other stats or condition differ, so it is not one exact match" : ""), conf: e.confidence };
    if (e.basis === "few sales") {
      var why = e.sale_sellers < 2 ? (e.sales > 1 ? "all from " + (e.sale_sellers ? "one seller" : "unknown sellers") : "one sale") : "fewer than 3 sales";
      return { big: "", list: e.sales_seen, t: "No estimate: " + why, conf: "insufficient evidence" };
    }
    if (e.basis === "asking only") return { big: "", t: "No sales seen, asking prices only", conf: "insufficient evidence" };
    return { big: "", t: "No sales seen", conf: "insufficient evidence" };
  }

  // ------------------------------------------------------------------ filters, from the user's own words
  function st(i) {
    var s = STATE[i.item]; if (s) return s;
    s = STATE[i.item] = { k: null, exact: null, min: "", max: "", left: "", cond: "", show: { now: 1, older: 1, sold: 1 }, sort: "stat", pick: [], diff: true, more: 0, minT: "", maxT: "", vopen: {} };
    // opened from a stat search ("10+ att work gloves"): start with that search's numbers
    try {
      var q = (document.getElementById("q") || {}).value || "", f = q && S.statQuery(q);
      if (f && f.stats.length) {
        var w = f.stats[0], kk = S.critLine ? S.critLine(i.item, w.k) : w.k;
        if (statKeys(i.item).indexOf(kk) > -1 || kk === keyOf(i.item)) {
          s.k = kk; if (w.ge) { s.min = String(w.v); s.minT = String(w.v); } else s.exact = w.v;
        }
        if (f.clean) s.cond = "clean";
        if (f.slots != null) s.left = String(f.slots);
      }
    } catch (e) {}
    return s;
  }
  // a typed number: kept as typed, read as a whole number; "" or anything else means no limit
  function num(t) { var m = /^\s*(\d{1,4})\s*$/.exec(String(t || "")); return m ? +m[1] : null; }
  function passes(i, s, c) {
    var name = i.item, k = s.k || keyOf(name), t = total(name, c.l, k);
    if (!s.show[c.kind]) return false;
    if (s.exact != null && t !== s.exact) return false;
    var mn = num(s.min), mx = num(s.max);
    if (mn != null && (t == null || t < mn)) return false;
    if (mx != null && (t == null || t > mx)) return false;
    if (s.left !== "") { var sl = c.l.x && c.l.x.SLOTS; if (s.left === "1+" ? !(sl >= 1) : sl !== +s.left) return false; }
    if (s.cond && c.cond.w !== s.cond) return false;
    return true;
  }

  // ------------------------------------------------------------------ drawing
  function css() {
    if (CSS_DONE) return; CSS_DONE = true;
    var t = document.createElement("style"); t.id = "eqx-css";
    t.textContent = [
      ".eqv{margin:6px 0 14px;font-size:14.5px;color:var(--ink);max-width:100%}",
      ".eqv h4{margin:14px 0 6px;font:600 1rem Outfit,Inter,sans-serif;color:var(--ink)}",
      ".eqv .eq-sum{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:baseline;margin:2px 0 8px;color:var(--muted)}",
      ".eqv .eq-sum b{color:var(--ink)}",
      ".eqv .eq-chips{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 8px}",
      ".eqv .eq-chip{border:1px solid var(--line2);background:var(--panel);border-radius:999px;padding:6px 12px;min-height:36px;font:600 13.5px Inter,sans-serif;color:var(--ink);cursor:pointer}",
      ".eqv .eq-chip[aria-pressed=true]{background:var(--fill,#6d3fd1);border-color:var(--fill,#6d3fd1);color:#fff}",
      ".eqv .eq-f{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;margin:4px 0 10px}",
      ".eqv .eq-f label{display:flex;gap:6px;align-items:center;font-size:13.5px;color:var(--muted);min-height:36px}",
      ".eqv .eq-f input[type=text],.eqv .eq-f select{font:14px Inter,sans-serif;min-height:36px;border:1px solid var(--line2);border-radius:10px;padding:4px 8px;background:var(--panel);color:var(--ink)}",
      ".eqv .eq-f input[type=text]{width:64px}",
      ".eqv input[type=checkbox]{width:20px;height:20px;margin:0;flex:0 0 20px;accent-color:var(--accent)}",
      ".eqv table{width:100%;border-collapse:collapse;table-layout:auto}",
      ".eqv th{font:600 12px Inter,sans-serif;text-transform:uppercase;letter-spacing:.03em;color:var(--muted);text-align:left;padding:6px 8px;border-bottom:1px solid var(--line)}",
      ".eqv tbody td{padding:8px;height:auto;white-space:normal;border-bottom:1px solid var(--line);vertical-align:top;text-align:left}",
      ".eqv .eq-sv{font:700 18px Outfit,Inter,sans-serif;white-space:nowrap;color:var(--ink)}",
      ".eqv .eq-sv.eq-nr{font:600 13px Inter,sans-serif;color:var(--muted);font-style:italic}",
      ".eqv .eq-pr{font:700 16px Inter,sans-serif;white-space:nowrap;display:block}",
      ".eqv .eq-ex{display:block;font-size:12px;color:var(--muted);white-space:nowrap}",
      ".eqv .eq-tag{display:inline-block;font:600 12px Inter,sans-serif;border-radius:6px;padding:2px 7px;white-space:nowrap;border:1px solid var(--line2);background:var(--panel2);color:var(--ink)}",
      ".eqv .eq-k-now{border-color:#12895f;color:#12895f}.eqv .eq-k-sold{border-color:#d0402f;color:#d0402f}",
      ".eqv .eq-c-enhanced{border-color:var(--accent);color:var(--accent-ink)}",
      ".eqv .eq-odd{display:block;color:#d0402f;font-size:12px;margin-top:2px}",
      ".eqv .eq-oth{font-size:13px;color:var(--muted)}",
      ".eqv .eq-conf{font-size:12.5px;color:var(--muted);display:block}",
      ".eqv .eq-ln{font-size:12.5px;color:var(--muted);display:block}",
      ".eqv .eq-lns{margin:4px 0 2px 18px;padding:0;font-size:13px;color:var(--ink)}",
      ".eqv .eq-lns li{margin:2px 0;line-height:1.45;white-space:normal}",
      ".eqv .eq-vmore,.eqv .eq-jump{border:1px solid var(--line2);background:var(--panel);color:var(--ink);border-radius:10px;padding:6px 12px;font:600 13.5px Inter,sans-serif;cursor:pointer;min-height:36px;margin:4px 0}",
      ".eqv .eq-pkl{display:inline-flex;align-items:center;justify-content:center;min-width:32px;min-height:32px;margin:-6px 0;cursor:pointer}",
      ".eqv .eq-pk{width:20px;height:20px;margin:0;cursor:pointer}",
      ".eqv .note{font-size:13px;color:var(--muted);margin:6px 0}",
      ".eqv .eq-more{margin:8px 0;border:1px solid var(--line2);background:var(--panel);color:var(--ink);border-radius:10px;padding:8px 14px;font:600 14px Inter,sans-serif;cursor:pointer;min-height:40px}",
      ".eqv .eq-cmpbar{position:sticky;bottom:0;z-index:5;display:flex;gap:10px;align-items:center;justify-content:space-between;background:var(--ink);color:var(--panel);border-radius:12px;padding:8px 12px;margin:10px 0}",
      ".eqv .eq-cmpbar button{background:var(--panel);color:var(--ink);border:0;border-radius:9px;padding:8px 12px;font:600 14px Inter,sans-serif;cursor:pointer;min-height:36px}",
      ".eqv .eq-cmp{border:1px solid var(--line);border-radius:14px;padding:10px;margin:8px 0;overflow-x:auto}",
      ".eqv .eq-cmp tbody th{text-transform:none;letter-spacing:0;font-size:13px;color:var(--muted);vertical-align:top;min-width:96px}",
      ".eqv .eq-cmp tbody td{min-width:120px}",
      ".eqv .eq-cmp tr.eq-grp th{background:var(--panel2);color:var(--ink);font-size:12.5px;text-transform:uppercase;letter-spacing:.03em}",
      ".eqv .eq-best{display:inline-block;margin-left:6px;font:600 11.5px Inter,sans-serif;color:#12895f}",
      ".eqv .eq-vt td.eq-vv{white-space:nowrap}",
      ".eqv .eq-vt tr.eq-sel td{background:var(--accent-soft)}",
      ".eqv .eq-vt button.eq-vb{border:0;background:none;padding:2px 4px;margin:-2px -4px;cursor:pointer;color:var(--accent);font:700 18px Outfit,Inter,sans-serif;min-height:32px;text-decoration:underline;text-underline-offset:3px}",
      ".eqv .eq-scope{font-size:12.5px;color:var(--muted);margin:2px 0 6px}",
      "body.eqon .gladder,body.eqon .rollbox,body.eqon .pbs,body.eqon .rollmiss,body.eqon .pbstat{display:none!important}",
      // 641-1024 px (tablets, narrow windows): the 8-column copies table keeps to its window. Headings, the full meso
      // number and the tags wrap instead of setting column widths (it ran 106-135 px past a 641 px window, Dec 21 2026)
      "@media (max-width:1024px){.eqv table.eq-ct th,.eqv table.eq-ct .eq-ex,.eqv table.eq-ct .eq-tag{white-space:normal}}",
      // a shop title with no spaces (a 32-digit one seen on Zenith) can break anywhere, so "Seen / where" never widens the table
      ".eqv table.eq-ct td.eq-c-w{overflow-wrap:anywhere}",
      "@media (max-width:640px){",
      " .eqv table.eq-ct thead{display:none}",
      " .eqv table.eq-ct,.eqv table.eq-ct tbody{display:block}",
      " .eqv table.eq-ct tr{display:block;position:relative;padding:10px 0 10px 42px;border-bottom:1px solid var(--line)}",
      " .eqv table.eq-ct td{display:inline-block;border:0;padding:0 8px 2px 0;height:auto}",
      " .eqv table.eq-ct td.eq-c-p{position:absolute;left:0;top:2px;padding:0}",
      " .eqv .eq-pkl{min-width:40px;min-height:40px;margin:0}",
      " .eqv table.eq-ct td.eq-c-s{display:block;padding-right:110px;min-height:24px}",
      " .eqv table.eq-ct td.eq-c-pr{position:absolute;right:0;top:10px;text-align:right;padding:0}",
      " .eqv table.eq-ct td.eq-c-o{display:block}",
      " .eqv table.eq-ct td.eq-c-w{display:block;font-size:12.5px;color:var(--muted)}",
      " .eqv .eq-vt td,.eqv .eq-vt th{padding:6px 4px}",
      " .eqv .eq-vt .eq-hide-s{display:none}",
      " .eqv .eq-vt .eq-ex{white-space:normal}",
      " .eqv .eq-vt th{white-space:normal}",
      "}"
    ].join("\n");
    document.head.appendChild(t);
  }
  function statCell(name, c, k, big) {
    var t = total(name, c.l, k);
    if (t == null) return el("span", "eq-sv eq-nr", "not read");
    return el("span", big ? "eq-sv" : "eq-oth", t + " " + (SHORTN[k] || k));
  }
  function others(name, c, k) {
    var b = S.fullBase(name).s, out = [];
    statKeys(name).concat(["WDEF", "MDEF", "HP", "MP", "ACC", "AVOID", "SPEED", "JUMP"]).forEach(function (q) {
      if (q === k || out.some(function (o) { return o.k === q; })) return;
      var t = total(name, c.l, q); if (t == null) { if (b[q] > 0 || statKeys(name).indexOf(q) > -1) out.push({ k: q, t: null }); return; }
      if (t || b[q]) out.push({ k: q, t: t });
    });
    return out.slice(0, 5);
  }
  function kindTag(c) { return el("span", "eq-tag k-" + c.kind, c.kind === "now" ? "Listed now" : c.kind === "older" ? "Older listing" : "Sold"); }
  function slotsText(name, c) {
    var x = c.l.x, b = S.fullBase(name).s.SLOTS;
    if (!x || typeof x.SLOTS !== "number") return "slots not read";
    return x.SLOTS + (b ? " of " + b : "") + " slots left";
  }
  function whereText(c) {
    if (c.kind !== "now") return S.ago(c.l.t);
    return S.ago(c.l.t) + " · " + S.where(c.l);
  }

  function render(i, host) {
    css();
    var name = i.item, s = st(i), k = s.k || keyOf(name), cs = copies(i);
    var PHONE = !!(window.matchMedia && window.matchMedia("(max-width: 640px)").matches);
    host.textContent = ""; host.className = "eqv"; host.setAttribute("data-item", name);
    document.body.classList.add("eqon");
    // ---- the answer first: what is out there now, at a glance
    var nowC = cs.filter(function (c) { return c.kind === "now"; }), known = nowC.filter(function (c) { return total(name, c.l, k) != null; });
    var top = known.length ? Math.max.apply(null, known.map(function (c) { return total(name, c.l, k); })) : null;
    var sum = el("div", "eq-sum");
    var a = el("span"); a.appendChild(el("b", null, nowC.length + " listed now")); a.appendChild(document.createTextNode(" · " + cs.filter(function (c) { return c.kind === "sold"; }).length + " sold in 14 days")); sum.appendChild(a);
    if (top != null) sum.appendChild(el("span", null, "Highest " + (SHORTN[k] || k) + " listed now: " + top));
    var enh = nowC.filter(function (c) { return c.cond.w === "enhanced"; }).length; if (enh) sum.appendChild(el("span", null, enh + " enhanced"));
    // the card's shop list sits under this view: one tap gets there (Dec 20 2026, it was 3,000+ px down on a phone)
    var jb = el("button", "eq-jump", "Jump to Where to buy"); jb.type = "button";
    jb.onclick = function () { var t = host.parentNode && host.parentNode.querySelector(".ltabs, .wtb, .lhead, .list"); if (t) t.scrollIntoView({ block: "start" }); };
    sum.appendChild(jb);
    host.appendChild(sum);

    // ---- B: the exact-value price table
    var LD = ladder(i, cs, k);
    var h = el("h4", null, "Price by exact " + (SHORTN[k] || k)); host.appendChild(h);
    var ks = statKeys(name).filter(function (q) { return cs.some(function (c) { var t = total(name, c.l, q); return t != null && t !== (S.fullBase(name).s[q] || 0); }); });
    if (ks.indexOf(k) < 0) ks.unshift(k);
    if (ks.length > 1) {
      var kc = el("div", "eq-chips"); kc.setAttribute("role", "group"); kc.setAttribute("aria-label", "Which stat");
      ks.forEach(function (q) { var b = el("button", "eq-chip", SHORTN[q] || q); b.type = "button"; b.setAttribute("aria-pressed", q === k ? "true" : "false");
        b.onclick = function () { s.k = q; s.exact = null; s.min = s.max = s.minT = s.maxT = ""; render(i, host); }; kc.appendChild(b); });
      host.appendChild(kc);
    }
    host.appendChild(el("p", "eq-scope", "Each row is one exact value, priced only by copies with that value. When its copies are different versions (slots left, condition or other stats), the line under it prices each version on its own."));
    var vt = el("table", "eq-vt"), th = el("thead"), hr = el("tr");
    [SHORTN[k] || k, "Listed now", "Cheapest now", "Sold (14 days)", "Last seen"].forEach(function (x, j) { var c0 = el("th", j === 4 ? "eq-hide-s" : null, x); hr.appendChild(c0); });
    th.appendChild(hr); vt.appendChild(th); var tb = el("tbody");
    var lnSaid = false;
    LD.rows.forEach(function (r) {
      var tr = el("tr"); if (s.exact === r.v) tr.className = "eq-sel";
      var td = el("td", "eq-vv"); var vb = el("button", "eq-vb", String(r.v)); vb.type = "button"; vb.title = "Show only " + r.v + " " + (SHORTN[k] || k);
      vb.setAttribute("aria-label", "Show only " + r.v + " " + (SHORTN[k] || k) + " copies");
      vb.onclick = function () { s.exact = s.exact === r.v ? null : r.v; s.min = s.max = s.minT = s.maxT = ""; s.more = 0; render(i, host); };
      td.appendChild(vb); tr.appendChild(td);
      tr.appendChild(el("td", null, r.now ? String(r.now) : "none"));
      var cp = el("td"); if (r.mixed) { cp.appendChild(el("span", "eq-conf", r.now ? "By version, below" : "none")); }
      else if (r.cheapest != null) { cp.appendChild(el("span", "eq-pr", S.short(r.cheapest))); cp.appendChild(el("span", "eq-ex", exact(r.cheapest))); } else cp.textContent = "–"; tr.appendChild(cp);
      var so = soldText(r), sd = el("td");
      if (so.big) { sd.appendChild(el("span", "eq-pr", so.big)); sd.appendChild(el("span", "eq-ex", so.ex)); }
      if (so.list && so.list.length) sd.appendChild(el("span", "eq-oth", "Sold at " + so.list.slice(-4).map(S.short).join(", ")));
      sd.appendChild(el("span", "eq-conf", so.t + (so.big ? "" : "")));
      if (so.big) sd.appendChild(el("span", "eq-conf", "Confidence: " + so.conf));
      tr.appendChild(sd);
      tr.appendChild(el("td", "eq-hide-s", r.last ? S.ago(r.last) : (r.ex && r.ex.last_seen_day ? r.ex.last_seen_day : "–")));
      tb.appendChild(tr);
      if (r.lines.length > 1) {
        var tr2 = el("tr", "eq-lnrow"), t2 = el("td"); t2.colSpan = 5;
        // a phone says the full sentence once; later rows keep a short form that still says each version is priced alone
        t2.appendChild(el("span", "eq-ln", PHONE && lnSaid ? "Versions with " + r.v + " " + (SHORTN[k] || k) + ", each priced on its own:" : "Not one exact match: these copies have " + r.v + " " + (SHORTN[k] || k) + " but differ in slots left, condition or other stats, so each version has its own price."));
        lnSaid = true;
        var ul = el("ul", "eq-lns");
        // a long list of versions (one clean value can hold 80+) shows the VMAX with the most copies, in their usual
        // order, and a button for all of them: every version stays one tap away, none is merged or dropped (Dec 20 2026)
        // on a phone the list starts at 2 (Dec 21 2026: a version line is 3-4 phone lines of text)
        var VMAX = PHONE ? 2 : 6, many = r.lines.length > VMAX, open = !many || s.vopen[r.v], shown = r.lines;
        if (!open) {
          var rank = r.lines.map(function (ln, j) { return { j: j, w: (ln.now || 0) * 1e6 + (ln.sold || 0) * 1e3 + (ln.older || 0) }; });
          rank.sort(function (a, b) { return b.w - a.w || a.j - b.j; });
          var keep = {}; rank.slice(0, VMAX).forEach(function (q) { keep[q.j] = 1; });
          shown = r.lines.filter(function (ln, j) { return keep[j]; });
        }
        shown.forEach(function (ln) {
          var li = el("li"), so = lineSold(ln); li.setAttribute("data-key", ln.key || ""); if (!ln.exact) li.className = "eq-notex";
          li.appendChild(el("b", null, ln.label));
          li.appendChild(document.createTextNode(": " + (ln.now ? ln.now + " listed now, cheapest " + S.short(ln.cheapest) + " (" + exact(ln.cheapest) + ")" : "none listed now")));
          li.appendChild(document.createTextNode(". " + (so.big ? "Sold: " + so.big + " (" + so.ex + "), " + so.t + ", confidence " + so.conf : (so.list && so.list.length ? "Sold at " + so.list.slice(-4).map(S.short).join(", ") + ". " : "") + so.t) + "."));
          ul.appendChild(li);
        });
        t2.appendChild(ul);
        if (many) {
          var vb2 = el("button", "eq-vmore", open ? "Show the " + VMAX + " with the most copies" : "Show all " + r.lines.length + " versions (" + (r.lines.length - VMAX) + " more)");
          vb2.type = "button"; vb2.setAttribute("aria-expanded", open ? "true" : "false");
          vb2.onclick = (function (v) { return function () { s.vopen[v] = !s.vopen[v]; render(i, host); }; })(r.v);
          t2.appendChild(vb2);
        }
        tr2.appendChild(t2); tb.appendChild(tr2);
      }
    });
    vt.appendChild(tb); host.appendChild(vt);
    if (!LD.rows.length) host.appendChild(el("p", "note", "No copy with a readable " + (SHORTN[k] || k) + " in the last 14 days."));
    if (EV) host.appendChild(el("p", "note", "An estimate needs " + EV.RULES.sold_min + "+ sales of that exact value from " + EV.RULES.sold_sellers + "+ different sellers in " + EV.RULES.window_days + " days. Fewer: the sales are shown and there is no estimate."));

    // ---- A: the copies table with filters
    host.appendChild(el("h4", null, "Copies"));
    var f = el("div", "eq-f");
    function inp(lbl, key, keyT) {
      var L0 = el("label"); L0.appendChild(document.createTextNode(lbl)); var x = document.createElement("input"); x.type = "text"; x.inputMode = "numeric"; x.value = s[keyT] || s[key] || ""; x.setAttribute("aria-label", lbl + " " + (SHORTN[k] || k));
      x.addEventListener("change", function () { s[keyT] = x.value; s[key] = x.value; s.exact = null; s.more = 0; render(i, host); }); L0.appendChild(x); return L0;
    }
    f.appendChild(inp("Min " + (SHORTN[k] || k), "min", "minT")); f.appendChild(inp("Max", "max", "maxT"));
    function sel(lbl, key, opts) {
      var L0 = el("label"); L0.appendChild(document.createTextNode(lbl)); var x = document.createElement("select");
      opts.forEach(function (o) { var op = document.createElement("option"); op.value = o[0]; op.textContent = o[1]; if (String(s[key]) === o[0]) op.selected = true; x.appendChild(op); });
      x.addEventListener("change", function () { s[key] = x.value; s.more = 0; render(i, host); }); L0.appendChild(x); return L0;
    }
    var bs = S.fullBase(name).s.SLOTS || 7, lo = [["", "Any"], ["1+", "1 or more"]]; for (var q = bs; q >= 0; q--) lo.push([String(q), String(q)]);
    f.appendChild(sel("Slots left", "left", lo));
    f.appendChild(sel("Condition", "cond", [["", "Any"], ["clean", "Clean"], ["enhanced", "Enhanced"], ["unknown", "Not sure"]]));
    f.appendChild(sel("Sort", "sort", [["stat", "Highest " + (SHORTN[k] || k)], ["price", "Lowest price"], ["new", "Newest"]]));
    ["now", "older", "sold"].forEach(function (kd) {
      var L0 = el("label"), x = document.createElement("input"); x.type = "checkbox"; x.checked = !!s.show[kd];
      x.addEventListener("change", function () { s.show[kd] = x.checked ? 1 : 0; s.more = 0; render(i, host); });
      L0.appendChild(x); L0.appendChild(document.createTextNode(kd === "now" ? "Listed now" : kd === "older" ? "Older" : "Sold")); f.appendChild(L0);
    });
    host.appendChild(f);
    if (s.exact != null) {
      var cl = el("p", "note"); cl.appendChild(document.createTextNode("Showing " + s.exact + " " + (SHORTN[k] || k) + " only. "));
      var cb = el("button", "eq-chip", "Show all values"); cb.type = "button"; cb.onclick = function () { s.exact = null; render(i, host); }; cl.appendChild(cb); host.appendChild(cl);
    }
    var mnT = s.minT || s.min, mxT = s.maxT || s.max;
    if ((mnT && num(mnT) == null) || (mxT && num(mxT) == null)) host.appendChild(el("p", "note", "\u201c" + (num(mnT) == null ? mnT : mxT) + "\u201d is not a whole number, so that limit is not applied."));
    var list = cs.filter(function (c) { return passes(i, s, c); });
    var kw = { now: 0, older: 1, sold: 2 };
    list.sort(function (a, b) {
      if (s.sort === "price") return (kw[a.kind] === 2) - (kw[b.kind] === 2) || a.l.u - b.l.u;
      if (s.sort === "new") return b.l.t - a.l.t;
      var ta = total(name, a.l, k), tb2 = total(name, b.l, k);
      return (tb2 == null ? -1 : tb2) - (ta == null ? -1 : ta) || kw[a.kind] - kw[b.kind] || a.l.u - b.l.u;
    });
    host.appendChild(el("p", "note", list.length + " cop" + (list.length === 1 ? "y" : "ies") + " match" + (list.length === 1 ? "es" : "") + ". Prices are per item; the full number is under each one."));
    var ct = el("table", "eq-ct"), cth = el("thead"), chr = el("tr");
    ["Compare", SHORTN[k] || k, "Other stats", "Price", "Listing", "Slots", "Condition", "Seen / where"].forEach(function (x) { chr.appendChild(el("th", null, x)); });
    cth.appendChild(chr); ct.appendChild(cth); var ctb = el("tbody");
    // on a phone the copies start at 8, then 20 more per tap (40 copies were about 4,900 px, Dec 21 2026); desktop 40
    var STEP = PHONE ? 20 : 40, lim = (PHONE ? 8 : 40) + s.more;
    list.slice(0, lim).forEach(function (c) {
      var tr = el("tr"); tr.setAttribute("data-copy", c.id);
      var tp = el("td", "eq-c-p"), pk = document.createElement("input"); pk.type = "checkbox"; pk.className = "eq-pk"; pk.checked = s.pick.indexOf(c.id) > -1;
      pk.setAttribute("aria-label", "Compare this copy");
      var pkl = el("label", "eq-pkl");
      pk.addEventListener("change", function () {
        var max = window.matchMedia && window.matchMedia("(max-width: 640px)").matches ? 2 : 4;
        if (pk.checked) { if (s.pick.length >= max) { pk.checked = false; s.msg = "Compare holds " + max + " copies on this screen. Untick one first."; } else s.pick.push(c.id); }
        else s.pick = s.pick.filter(function (z) { return z !== c.id; });
        render(i, host);
      });
      pkl.appendChild(pk); tp.appendChild(pkl); tr.appendChild(tp);
      var ts = el("td", "eq-c-s"); ts.appendChild(statCell(name, c, k, true)); tr.appendChild(ts);
      var to = el("td", "eq-c-o"); var oo = others(name, c, k); to.appendChild(el("span", "eq-oth", oo.map(function (o) { return o.t == null ? (SHORTN[o.k] || o.k) + " not read" : o.t + " " + (SHORTN[o.k] || o.k); }).join(" · ") || "–")); tr.appendChild(to);
      var tpr = el("td", "eq-c-pr"); tpr.appendChild(el("span", "eq-pr", S.short(c.l.u))); tpr.appendChild(el("span", "eq-ex", exact(c.l.u))); tr.appendChild(tpr);
      var tk = el("td", "eq-c-k"); tk.appendChild(kindTag(c)); tr.appendChild(tk);
      var tsl = el("td", "eq-c-sl"); tsl.appendChild(el("span", "eq-oth", slotsText(name, c))); tr.appendChild(tsl);
      var tc = el("td", "eq-c-t"); tc.appendChild(el("span", "eq-tag c-" + c.cond.w, c.cond.t)); if (c.cond.odd) tc.appendChild(el("span", "eq-odd", c.cond.odd)); tr.appendChild(tc);
      var tw = el("td", "eq-c-w"); tw.textContent = whereText(c);
      if (c.kind === "now" && c.l.s) { tw.appendChild(document.createTextNode(" · ")); tw.appendChild(S.sellerEl(c.l, "span")); }
      tr.appendChild(tw);
      ctb.appendChild(tr);
    });
    ct.appendChild(ctb); host.appendChild(ct);
    if (list.length > lim) { var mb = el("button", "eq-more", "Show " + Math.min(STEP, list.length - lim) + " more (" + (list.length - lim) + " not shown yet)"); mb.type = "button"; mb.onclick = function () { s.more += STEP; render(i, host); }; host.appendChild(mb); }
    if (!list.length) {
      var near = LD.rows.filter(function (r) { return r.now; }).map(function (r) { return r.v; });
      host.appendChild(el("p", "note", "Nothing matches." + (near.length ? " Values listed now: " + near.slice(0, 8).join(", ") + "." : "") + " Older and sold copies count only when their boxes are ticked."));
    }

    // ---- compare
    if (s.msg) { host.appendChild(el("p", "note", s.msg)); s.msg = ""; }
    var picked = s.pick.map(function (id) { return cs.filter(function (c) { return c.id === id; })[0]; }).filter(Boolean);
    if (picked.length) {
      var bar = el("div", "eq-cmpbar"); bar.appendChild(el("span", null, picked.length + " picked to compare"));
      var clr = el("button", null, "Clear"); clr.type = "button"; clr.onclick = function () { s.pick = []; render(i, host); }; bar.appendChild(clr); host.appendChild(bar);
    }
    if (picked.length >= 2) host.appendChild(compare(i, picked, LD, s));
  }

  function compare(i, P, LD, s) {
    var name = i.item, k = LD.k, box = el("div", "eq-cmp");
    box.appendChild(el("h4", null, "Side by side"));
    var dl = el("label", "note"), dx = document.createElement("input"); dx.type = "checkbox"; dx.checked = s.diff;
    dx.addEventListener("change", function () { s.diff = dx.checked; var host = box.parentNode; if (host) render(i, host); });
    dl.appendChild(dx); dl.appendChild(document.createTextNode(" Only rows that differ")); box.appendChild(dl);
    var t = el("table"), tb = el("tbody");
    var hr = el("tr"); hr.appendChild(el("th", null, "")); P.forEach(function (c, j) { hr.appendChild(el("th", null, "Copy " + (j + 1))); }); tb.appendChild(hr);
    // a group's heading is drawn only once one of its rows is (no empty headings when every row is the same)
    var pend = null;
    function group(title) { pend = title; }
    function head() { if (!pend) return; var r = el("tr", "eq-grp"), th = el("th", null, pend); th.colSpan = P.length + 1; r.appendChild(th); tb.appendChild(r); pend = null; }
    // one row: cells are {t: text, v: number|null}; better marks the best known number with a word (never colour alone)
    function row(label, cells, better) {
      var texts = cells.map(function (c) { return c.t; });
      if (s.diff && texts.every(function (x) { return x === texts[0]; })) return 0;
      head(); var r = el("tr"); r.appendChild(el("th", null, label));
      var nums = cells.map(function (c) { return c.v; }).filter(function (v) { return typeof v === "number"; }), best = null;
      if (better && nums.length > 1 && Math.min.apply(null, nums) !== Math.max.apply(null, nums)) best = better === "low" ? Math.min.apply(null, nums) : Math.max.apply(null, nums);
      cells.forEach(function (c) { var td = el("td", null, c.t); if (best != null && c.v === best) td.appendChild(el("span", "eq-best", better === "low" ? "lowest" : "highest")); r.appendChild(td); });
      tb.appendChild(r); return 1;
    }
    group("Price and evidence");
    row("Price", P.map(function (c) { return { t: S.short(c.l.u) + " (" + exact(c.l.u) + ")", v: c.l.u }; }), "low");
    row("Listing", P.map(function (c) { return { t: c.kind === "now" ? "Listed now" : c.kind === "older" ? "Older listing" : "Sold" }; }));
    row("Same-value sales", P.map(function (c) {
      var v = total(name, c.l, k), r = LD.rows.filter(function (x) { return x.v === v; })[0];
      if (v == null || !r) return { t: (SHORTN[k] || k) + " not read: no same-value evidence" };
      var gl = r.mixed ? r.lines.filter(function (ln) { return ln.key === (c.cond.key || "?"); })[0] : null;
      var so = gl ? lineSold(gl) : soldText(r), lab = v + " " + (SHORTN[k] || k) + (gl ? ", " + gl.label.charAt(0).toLowerCase() + gl.label.slice(1) : "");
      return { t: lab + ": " + (so.big ? so.big + ", " : "") + so.t + (so.big ? " (" + so.conf + ")" : "") };
    }));
    group("Main stats");
    var ks = statKeys(name); var shown = 0;
    ks.forEach(function (q) { shown += row(SHORTN[q] || q, P.map(function (c) { var v = total(name, c.l, q); return { t: v == null ? "not read" : String(v), v: v }; }), "high"); });
    group("Other stats");
    ["WDEF", "MDEF", "HP", "MP", "ACC", "AVOID", "SPEED", "JUMP"].filter(function (q) { return ks.indexOf(q) < 0; }).forEach(function (q) {
      var cells = P.map(function (c) { var v = total(name, c.l, q); return { t: v == null ? "not read" : String(v), v: v }; });
      if (cells.every(function (c) { return c.v === 0; })) return;
      row(SHORTN[q] || q, cells, "high");
    });
    group("Slots and scrolls");
    row("Slots left", P.map(function (c) { var x = c.l.x; return { t: x && typeof x.SLOTS === "number" ? String(x.SLOTS) : "not read", v: x && typeof x.SLOTS === "number" ? x.SLOTS : null }; }), "high");
    row("Condition", P.map(function (c) { return { t: c.cond.t + (c.cond.odd ? " (check it in game)" : "") }; }));
    row("Scrolls that worked", P.map(function (c) { var u = S.scrollsPassed(name, c.l); return { t: u == null ? "not known" : String(u) }; }));
    var rr = REG && REG.items && REG.items[name];
    if (rr && rr.valued_by_class) row("Who pays for these stats", P.map(function (c) {
      var b = S.fullBase(name).s, who = Object.keys(rr.valued_by_class).filter(function (cl) { return rr.valued_by_class[cl].some(function (q) { var v = total(name, c.l, q); return v != null && v > (b[q] || 0); }); });
      return { t: who.length ? who.join(", ") : "no stat above base" };
    }));
    group("Where and when");
    row("Seen", P.map(function (c) { return { t: S.ago(c.l.t) }; }));
    row("Where", P.map(function (c) { return { t: c.kind === "now" ? S.where(c.l) : "not for sale now" }; }));
    t.appendChild(tb); box.appendChild(t);
    box.appendChild(el("p", "note", "No overall score: which copy is better depends on your class and budget. \u201chighest\u201d and \u201clowest\u201d mark the best number on each row."));
    return box;
  }

  function loadScript(src, glob) {
    if (window[glob]) return Promise.resolve(window[glob]);
    return new Promise(function (ok) { var sc = document.createElement("script"); sc.src = src; sc.async = true; sc.onload = function () { ok(window[glob] || null); }; sc.onerror = function () { ok(null); }; document.head.appendChild(sc); });
  }
  function loadJSON(u) { return fetch(u, { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
  var READY = null;
  function ready(v) {
    if (READY) return READY;
    READY = Promise.all([
      loadScript("/assets/equip-evidence.js?v=" + v, "EquipEvidence"),
      loadScript("/assets/equip-registry.js?v=" + v, "EquipRegistry"),
      window.__EQREG ? Promise.resolve(window.__EQREG) : loadJSON("/data/equip-registry.json?v=" + v)   // the offline preview carries its own copy
    ]).then(function (r) {
      EV = r[0]; REGC = r[1]; REG = r[2] && r[2].items ? reIndex(r[2]) : null;
      return true;
    });
    return READY;
  }
  // the registry's items by name (several items share a name: the first of a name is kept only when it is not ambiguous)
  function reIndex(reg) {
    var by = {}, amb = reg.ambiguous_names || {};
    Object.keys(reg.items).forEach(function (id) { var r = reg.items[id]; if (amb[r.name]) return; by[r.name] = r; });
    return { items: by, categories: reg.categories || {}, schema: reg.schema, version: reg.classifier_version };
  }
  window.FMEQ = {
    init: function (fms) { S = fms; },
    // the copy popup's scroll check, from the registry (empty until the view has loaded it)
    odd: function (name, l) { try { return S && REG ? condition(name, l).odd || "" : ""; } catch (e) { return ""; } },
    render: function (i, host, v) { return ready(v || "1").then(function () { if (host.isConnected !== false) render(i, host); }); },
    // for tests: the pure parts
    _t: { fms: function () { return S; }, total: function (n, l, k) { return total(n, l, k); }, exact: exact, copies: copies, ladder: ladder, evRows: function (n, cs) { return evRows(n, cs); }, soldText: soldText, lineSold: lineSold, keyExact: keyExact, parseKey: parseKey, state: STATE, passes: passes }
  };
})();
