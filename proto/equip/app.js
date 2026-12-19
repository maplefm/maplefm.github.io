// Equipment listings prototype (Cycle 5, thread 01): three layouts over one model, so they can be compared on the
// same data and the same tasks. Offline and inactive. Reads window.__EQUIP_DATA (standalone file) or data/equip-sample.json.
(function () {
  "use strict";
  var M = window.EquipModel, $ = function (id) { return document.getElementById(id); };
  var DATA = null, S = { w: "Windia", d: "a", cls: "", q: "", f: null, more: 60, open: {}, overview: false, ladK: null, filtersOpen: false };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var W = function () { return DATA.worlds[S.w]; };
  var heads = function (it) { return M.headline(it, S.cls); };
  var CLASSES = ["Warrior", "Magician", "Bowman", "Thief", "Pirate", "Beginner"];
  var phone = function () { return window.matchMedia("(max-width: 700px)").matches; };

  // ------------------------------------------------------------ state <-> link
  // A link reproduces the view: #w=Windia&d=a&q=work gloves 10%2B, or an item link #item=Work Gloves&ATT=10-12&cond=clean
  function readHash() {
    var h = new URLSearchParams(location.hash.slice(1));
    if (h.get("w") && DATA.worlds[h.get("w")]) S.w = h.get("w");
    if (/^[abc]$/.test(h.get("d") || "")) S.d = h.get("d");
    S.cls = CLASSES.indexOf(h.get("cls")) >= 0 ? h.get("cls") : "";
    if (h.get("item")) {
      var it = h.get("item"), q = it;
      ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "CRIT", "CRITDMG", "ACC", "AVOID", "SPEED", "JUMP", "HP", "MP", "WDEF", "MDEF"].forEach(function (k) { var v = h.get(k); if (v) { var m = /^(\d+)(?:-(\d+)?)?$/.exec(v); if (m) q += " " + (m[2] ? m[1] + "-" + m[2] + " " + k : /-$/.test(v) ? m[1] + "+ " + k : m[1] + " " + k); } });
      if (h.get("cond") === "clean") q += " clean"; if (h.get("cond") === "enhanced") q += " enhanced";
      if (h.get("left")) q += " " + h.get("left") + " slots";
      S.q = q;
    } else S.q = h.get("q") || "Work Gloves";
    if (h.get("show")) S.show = { now: /n/.test(h.get("show")), older: /o/.test(h.get("show")), sold: /s/.test(h.get("show")) };
  }
  function writeHash() {
    var p = new URLSearchParams(); p.set("w", S.w); p.set("d", S.d); p.set("q", S.q); if (S.cls) p.set("cls", S.cls);
    var sh = S.f && S.f.show; if (sh) p.set("show", (sh.now ? "n" : "") + (sh.older ? "o" : "") + (sh.sold ? "s" : ""));
    history.replaceState(null, "", "#" + p.toString().replace(/\+/g, "%20"));
  }

  // ------------------------------------------------------------ search
  function run(q, keep) {
    S.q = q; $("q").value = q;
    var f = M.parse(q, W());
    var old = keep && S.f;
    f.show = old ? old.show : (S.show || { now: true, older: false, sold: false });
    f.cond = f.clean ? "clean" : f.enhanced ? "enhanced" : "any";
    f.sortKey = f.sort === "price" ? "price" : f.sort === "new" ? "new" : f.sort === "stat" ? "stat" : null;
    S.f = f; S.more = 60; S.open = {}; S.ladK = null;
    render();
  }
  function rebuildQuery() {
    // the filters write the search back in words, so the box always says what is shown
    var f = S.f, parts = [];
    if (f.sort === "price" || f.sortKey === "price") parts.push("cheapest");
    f.stats.forEach(function (s) {
      if (s.lo != null && s.hi != null && s.lo === s.hi) parts.push(s.lo + " " + s.k.toLowerCase());
      else if (s.lo != null && s.hi != null) parts.push(s.lo + "-" + s.hi + " " + s.k.toLowerCase());
      else if (s.lo != null) parts.push(s.lo + "+ " + s.k.toLowerCase());
      else if (s.hi != null) parts.push("at most " + s.hi + " " + s.k.toLowerCase());
    });
    parts.push(f.item || (f.kind ? f.kind.toLowerCase() + "s" : ""));
    if (f.cond === "clean") parts.push("clean"); if (f.cond === "enhanced") parts.push("enhanced");
    if (f.leftMin != null) parts.push(f.leftMin === 1 ? "with slots" : f.leftMin + " slots");
    if (f.leftMax === 0) parts.push("no slots");
    if (f.priceMax != null) parts.push("under " + M.fmt(f.priceMax).toLowerCase());
    S.q = parts.filter(Boolean).join(" "); $("q").value = S.q;
  }

  function readOut() {
    var f = S.f, chips = [];
    if (f.item) chips.push(["item", esc(f.item)]);
    else if (f.kind) chips.push(["kind", "Every " + esc(f.kind.toLowerCase())]);
    f.stats.forEach(function (s, i) {
      var t = s.lo != null && s.lo === s.hi ? "exactly " + s.lo : s.lo != null && s.hi != null ? s.lo + " to " + s.hi : s.lo != null ? s.lo + " or more" : "at most " + s.hi;
      chips.push(["stat:" + i, M.LABEL[s.k] + " " + t]);
    });
    if (f.cond === "clean") chips.push(["cond", "Clean (no scrolls used)"]);
    if (f.cond === "enhanced") chips.push(["cond", "Enhanced (scrolls used)"]);
    if (f.leftMin != null) chips.push(["left", f.leftMin + "+ slots left"]);
    if (f.leftMax === 0) chips.push(["leftmax", "No slots left"]);
    if (f.priceMax != null) chips.push(["pmax", "Up to " + M.fmt(f.priceMax)]);
    if (f.priceMin != null) chips.push(["pmin", "From " + M.fmt(f.priceMin)]);
    if (f.sortKey === "price") chips.push(["sort", "Cheapest first"]);
    var h = "";
    if (chips.length) h += '<span class="lbl">Showing</span>' + chips.map(function (c) { return '<span class="chip">' + c[1] + (c[0] === "item" || c[0] === "kind" ? "" : '<button type="button" data-drop="' + c[0] + '" aria-label="Remove ' + esc(c[1]) + '">×</button>') + "</span>"; }).join("");
    if (f.unused && f.unused.length) h += '<span class="unused">Not used from your search: <b>' + esc(f.unused.join(" ")) + "</b></span>";
    $("read").innerHTML = h;
  }
  function drop(key) {
    var f = S.f;
    if (/^stat:/.test(key)) f.stats.splice(+key.split(":")[1], 1);
    if (key === "cond") f.cond = "any", f.clean = f.enhanced = false;
    if (key === "left") f.leftMin = null; if (key === "leftmax") f.leftMax = null;
    if (key === "pmax") f.priceMax = null; if (key === "pmin") f.priceMin = null;
    if (key === "sort") f.sortKey = null, f.sort = null;
    rebuildQuery(); render();
  }

  // ------------------------------------------------------------ pieces shared by the layouts
  function itemHead(it, R) {
    if (!it) {
      var kinds = R.items.length;
      return '<h1>' + (S.f.kind ? "Every " + esc(S.f.kind.toLowerCase()) : "No item found") + '</h1><p class="sub">' + (kinds ? kinds + " items of this kind in the recorded data" : "Try an item name, like Work Gloves or Emerald Earrings.") + "</p>";
    }
    var b = it.base, base = [];
    Object.keys(b).forEach(function (k) { if (k !== "SLOTS" && b[k]) base.push(M.statText(k, b[k])); });
    var nCopies = it.copies.filter(function (c) { return c.k === "now" && c.st !== "gone"; }).length, nSold = it.copies.filter(function (c) { return c.k === "sold"; }).length;
    return '<h1>' + esc(it.name) + '</h1><p class="sub">' + esc(it.kind) + (base.length ? " · Base " + esc(base.join(" · ")) : "") + (b.SLOTS ? " · " + b.SLOTS + " upgrade slots" : "") + "</p>" +
      '<p class="sub2">' + nCopies + " listed now · " + nSold + " sold in 14 days · " + S.w + "</p>";
  }
  function statFilters(it, R) {
    var f = S.f, hl = it ? heads(it) : f.kind === "Glove" ? ["ATT", "CRIT"] : (R.items[0] ? heads(R.items[0]) : []);
    f.stats.forEach(function (s) { if (hl.indexOf(s.k) < 0) hl.push(s.k); });
    var slots = it ? (it.rec && it.rec.slots) || it.base.SLOTS || 7 : 7, quick = "", more = "";
    // what most players filter on stays in view (the two main stats, condition, what to show); the rest is one tap away
    var statBox = function (k) {
      var s = f.stats.filter(function (x) { return x.k === k; })[0] || {};
      return '<fieldset class="fs"><legend>' + esc(M.LABEL[k]) + '</legend><label><span>min</span><input type="number" inputmode="numeric" min="0" data-stat="' + k + '" data-end="lo" value="' + (s.lo != null ? s.lo : "") + '" aria-label="' + esc(M.LABEL[k]) + ' at least"></label><label><span>max</span><input type="number" inputmode="numeric" min="0" data-stat="' + k + '" data-end="hi" value="' + (s.hi != null ? s.hi : "") + '" aria-label="' + esc(M.LABEL[k]) + ' at most"></label></fieldset>';
    };
    hl.forEach(function (k, i) { var active = f.stats.some(function (x) { return x.k === k; }); if (i < 2 || active) quick += statBox(k); else more += statBox(k); });
    quick += '<fieldset class="fs"><legend>Condition</legend><div class="seg" role="group" aria-label="Condition">' + [["any", "Any"], ["clean", "Clean"], ["enhanced", "Enhanced"]].map(function (o) { return '<button type="button" data-cond="' + o[0] + '" aria-pressed="' + (f.cond === o[0]) + '">' + o[1] + "</button>"; }).join("") + "</div></fieldset>";
    quick += '<fieldset class="fs"><legend>Show</legend><div class="seg" role="group" aria-label="Show">' + [["now", "Listed now"], ["older", "Older (7 days)"], ["sold", "Sold (14 days)"]].map(function (o) { return '<button type="button" data-show="' + o[0] + '" aria-pressed="' + !!f.show[o[0]] + '">' + o[1] + "</button>"; }).join("") + "</div></fieldset>";
    more = '<fieldset class="fs"><legend>Stats that matter for</legend><select data-cls aria-label="Class">' + ['<option value="">Any class</option>'].concat(CLASSES.map(function (c) { return '<option' + (S.cls === c ? " selected" : "") + ">" + c + "</option>"; })).join("") + "</select></fieldset>" + more;
    var lo = ['<option value="">Any</option>']; for (var i = 1; i <= slots; i++) lo.push('<option value="' + i + '"' + (f.leftMin === i ? " selected" : "") + ">" + i + "+ left</option>");
    more += '<fieldset class="fs"><legend>Slots left</legend><select data-left aria-label="Upgrade slots left">' + lo.join("") + "</select></fieldset>";
    more += '<fieldset class="fs"><legend>Max price</legend><input type="text" inputmode="decimal" data-pmax placeholder="e.g. 20m" value="' + (f.priceMax != null ? M.fmt(f.priceMax) : "") + '" aria-label="Highest price"></fieldset>';
    more += '<fieldset class="fs"><legend>Sort</legend><select data-sort aria-label="Sort">' + [["price", "Price, low to high"], ["price-desc", "Price, high to low"], ["stat", "Stat, high to low"], ["stat-asc", "Stat, low to high"], ["new", "Newest first"]].map(function (o) { return '<option value="' + o[0] + '"' + (R.sortKey === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></fieldset>";
    var mopen = S.moreOpen || S.cls || f.leftMin != null || f.priceMax != null;
    var h = quick + '<button type="button" class="moreb" data-moref aria-expanded="' + !!mopen + '">' + (mopen ? "Fewer filters" : "More filters: class, slots, price, sort") + '</button><div class="fmore' + (mopen ? " open" : "") + '">' + more + "</div>";
    var n = f.stats.length + (f.cond !== "any" ? 1 : 0) + (f.leftMin != null ? 1 : 0) + (f.priceMax != null ? 1 : 0);
    return '<button type="button" class="ftoggle" data-ftoggle aria-expanded="' + (S.filtersOpen || !phone()) + '">Filters' + (n ? " (" + n + ")" : "") + '</button><div class="fbody' + (S.filtersOpen || !phone() ? " open" : "") + '">' + h + "</div>";
  }
  function where(c) { return [c.ch ? "Ch " + c.ch : null, c.room ? c.room.replace(/^FM/, "FM ") : null].filter(Boolean).join(" · "); }
  function status(c) {
    if (c.k === "sold") return { t: "Sold " + M.ago(c.ago), cls: "sold" };
    if (c.k === "older") return { t: "Older listing · seen " + M.ago(c.ago), cls: "older" };
    return c.st === "old" ? { t: "May be gone · seen " + M.ago(c.ago), cls: "maybe" } : { t: "Likely up · seen " + M.ago(c.ago), cls: "up" };
  }
  // the copy's condition in words; a copy that could be a low roll plus a scroll is never called clean
  function cond(it, c) {
    var k = M.condition(it, c), sb = (it.rec && it.rec.slots) || it.base.SLOTS, left = c.left != null && sb ? c.left + " of " + sb + " slots left" : "";
    var fl = M.flags(it, c).filter(function (f) { return /^(above_computed_ceiling|unexplained_by_scroll_table|outside_natural_roll|stat_this_item_cannot_have)/.test(f); });
    var chk = fl.length ? "Check in game: more than known scrolls or rolls explain" : "";
    if (k === "unknown") return { k: k, t: "Slots not read", s: left, chk: chk };
    if (k === "clean") return { k: k, t: "Clean", s: left, chk: chk };
    var failed = c.passed != null ? c.used - c.passed : null, sc = c.passed != null ? c.passed + " passed" + (failed ? ", " + failed + " failed" : "") : c.used + " used";
    if (k === "no-gain") return { k: k, t: "Scrolls failed", s: "nothing added · " + left, chk: chk };
    if (k === "uncertain") return { k: k, t: "Scrolled, gain unclear", s: sc + " · " + left, chk: chk };
    return { k: k, t: "Enhanced", s: sc + " · " + left, chk: chk };
  }
  function priceLabel(c) { return c.k === "sold" ? "Sold for" : "Asking"; }
  function statV(it, c, k) { var t = M.total(it, c, k); return t == null ? null : t; }
  function badge(it, c, k, big) {
    var t = statV(it, c, k);
    if (t == null) return '<span class="bdg unk' + (big ? " big" : "") + '"><b>?</b> <i>' + esc(M.SHORT[k]) + '</i><span class="sr"> not read</span></span>';
    return '<span class="bdg' + (big ? " big" : "") + (t === 0 ? " zero" : "") + '"><b>' + t + (k === "CRIT" || k === "CRITDMG" ? "%" : "") + "</b> <i>" + esc(M.SHORT[k]) + "</i></span>";
  }
  function rungStrip(it, k) {
    var L = M.ladder(it, k, function (c) { return c.k === "now" && c.st !== "gone"; }), f = S.f, sel = f.stats.filter(function (s) { return s.k === k; })[0];
    if (!L.steps.length) return "";
    return '<div class="rungs" role="group" aria-label="Exact ' + esc(M.LABEL[k]) + ' listed now"><span class="lbl">' + esc(M.LABEL[k]) + ' listed now</span>' + L.steps.map(function (s) {
      var on = sel && sel.lo === s.v && sel.hi === s.v;
      return '<button type="button" data-rung="' + k + ':' + s.v + '" aria-pressed="' + !!on + '"><b>' + s.v + "</b> <small>" + s.now.length + "</small></button>";
    }).join("") + "</div>";
  }
  function answer(R) {
    var f = S.f, it = f.item ? W().items[f.item] : null;
    if (!R.items.length) {
      var q = (S.q || "").toLowerCase().replace(/[^a-z ]/g, " ").trim().split(/\s+/).filter(function (w) { return w.length > 2; });
      var sug = Object.keys(W().items).filter(function (n) { var l = n.toLowerCase(); return q.some(function (w) { return l.indexOf(w) >= 0; }); }).slice(0, 8);
      return '<p class="msg">No item matched <b>' + esc(S.q) + "</b>." + (sug.length ? " Did you mean:" : "") + "</p>" + (sug.length ? '<div class="sugg">' + sug.map(function (n) { return '<button type="button" data-go="' + esc(n) + '">' + esc(n) + "</button>"; }).join("") + "</div>" : "");
    }
    var nowRows = R.rows.filter(function (r) { return r.c.k === "now"; }), h = "";
    var desc = f.stats.map(function (s) { return s.lo != null && s.lo === s.hi ? s.lo + " " + M.SHORT[s.k] : s.lo != null && s.hi != null ? s.lo + "–" + s.hi + " " + M.SHORT[s.k] : s.lo != null ? s.lo + "+ " + M.SHORT[s.k] : "≤" + s.hi + " " + M.SHORT[s.k]; }).join(", ");
    var what = (f.cond === "clean" ? "clean " : f.cond === "enhanced" ? "enhanced " : "") + (it ? it.name : (f.kind || "").toLowerCase() + "s") + (desc ? " with " + desc : "");
    if (f.show.now && nowRows.length) {
      var ch = nowRows.slice().sort(function (a, b) { return a.c.u - b.c.u; })[0];
      h += '<p class="msg ok"><b>' + nowRows.length + "</b> listed now: " + esc(what) + ". Cheapest: <b>" + M.fmt(ch.c.u) + "</b> (" + esc(R.hk ? M.statText(R.hk, M.total(ch.item, ch.c, R.hk)) : "") + (it ? "" : ", " + esc(ch.item.name)) + ", seen " + M.ago(ch.c.ago) + ").</p>";
    } else if (f.show.now && f.stats.length) {
      var A = it ? M.answerFor(W(), f) : null;
      h += '<p class="msg none">No ' + esc(what) + " listed now.";
      if (A && A.everSeen) {
        var last = []; A.steps.forEach(function (s) { if (s.lastSold) last.push(s.v + " " + M.SHORT[A.stat.k] + " sold " + M.ago(s.lastSold.ago) + " for " + M.fmt(s.lastSold.u)); if (s.lastOlder) last.push(s.v + " " + M.SHORT[A.stat.k] + " listed " + M.ago(s.lastOlder.ago) + " at " + M.fmt(s.lastOlder.u) + " (asking)"); });
        h += " Last seen: " + esc(last.slice(0, 3).join("; ")) + '.</p><button type="button" class="act" data-older>Show older listings and sales</button>';
      } else if (A) {
        h += " None seen in this data (7 days of listings, 14 days of sales). That means no record here, not that it can't exist.</p>";
      } else h += "</p>";
      if (A && A.listedElsewhere.length) h += '<p class="msg dim">' + esc(M.LABEL[A.stat.k]) + " values listed now: " + A.listedElsewhere.join(", ") + ". Their prices are not this item's value at " + esc(desc) + ".</p>";
    } else if (!R.rows.length) h += '<p class="msg none">Nothing matches these filters.</p>';
    if (R.unsure) h += '<p class="msg dim">' + R.unsure + " more " + (R.unsure === 1 ? "copy" : "copies") + " might match, but the stat or slot line you filter on wasn't read clearly. They are left out: a stat is never guessed.</p>";
    if (R.unread) h += '<p class="msg dim">' + R.unread + " listing" + (R.unread === 1 ? "" : "s") + " had no stats read at all (nobody hovered it in game).</p>";
    return h;
  }

  // ------------------------------------------------------------ layout A: stat table
  function designA(R) {
    var it = S.f.item ? W().items[S.f.item] : null, hl = it ? heads(it) : (S.f.kind === "Glove" ? ["ATT", "CRIT"] : R.items[0] ? heads(R.items[0]) : []);
    var cols = hl.slice(0, 3), multi = !it, rows = R.rows.slice(0, S.more), h = "";
    if (it) h += rungStrip(it, (S.f.stats[0] || {}).k || cols[0]);
    if (!rows.length) return h;
    var sortH = function (key, label, cls) { var on = R.sortKey === key || R.sortKey === key + "-desc" || R.sortKey === key + "-asc"; return '<th scope="col" class="' + (cls || "") + '"><button type="button" data-sorth="' + key + '" aria-label="Sort by ' + label + '">' + label + (on ? (/desc|^stat$/.test(R.sortKey) ? " ▼" : " ▲") : "") + "</button></th>"; };
    h += '<table class="tA"><thead><tr>' + (multi ? '<th scope="col">Item</th>' : "") + cols.map(function (k, i) { return i === 0 ? sortH("stat", M.SHORT[k], "num st") : '<th scope="col" class="num st2">' + esc(M.SHORT[k]) + "</th>"; }).join("") +
      '<th scope="col">Condition</th>' + sortH("price", "Price", "num") + '<th scope="col">Seller · where</th>' + sortH("new", "Seen", "") + "</tr></thead><tbody>";
    var lastK = null;
    rows.forEach(function (r) {
      if (r.c.k !== lastK) { h += '<tr class="grp"><th colspan="' + (cols.length + 4 + (multi ? 1 : 0)) + '" scope="rowgroup">' + (r.c.k === "now" ? "Listed now" : r.c.k === "older" ? "Older listings (last 7 days, may be gone)" : "Sold (last 14 days)") + "</th></tr>"; lastK = r.c.k; }
      var cd = cond(r.item, r.c), st = status(r.c);
      h += '<tr class="' + r.c.k + '">' + (multi ? '<td class="iname">' + esc(r.item.name) + "</td>" : "") + cols.map(function (k, i) { var t = statV(r.item, r.c, k); return '<td class="num ' + (i ? "st2" : "st") + (t == null ? " unk" : t === 0 && i ? " z" : "") + '">' + (t == null ? '<span title="not read">?</span><span class="sr">not read</span>' : t + (k === "CRIT" || k === "CRITDMG" ? "%" : "")) + '<span class="m"> ' + esc(M.SHORT[k]) + "</span></td>"; }).join("") +
        '<td class="cond"><b class="' + cd.k + '">' + cd.t + "</b><small>" + esc(cd.s) + "</small>" + (cd.chk ? '<small class="chk">' + esc(cd.chk) + "</small>" : "") + "</td>" +
        '<td class="num price"><b>' + M.fmt(r.c.u) + '</b><small>' + priceLabel(r.c) + (r.c.q > 1 ? " · " + r.c.q + " in stock" : "") + "</small></td>" +
        '<td class="whr">' + esc(r.c.seller) + "<small>" + esc(where(r.c)) + "</small></td>" +
        '<td class="seen ' + st.cls + '">' + esc(st.t) + "</td></tr>";
    });
    h += "</tbody></table>";
    if (R.rows.length > S.more) h += '<button type="button" class="act more" data-more>Show ' + Math.min(60, R.rows.length - S.more) + " more of " + R.rows.length + "</button>";
    return h;
  }

  // ------------------------------------------------------------ layout B: stat ladder
  function designB(R) {
    var f = S.f, its = R.items, h = "";
    if (!its.length) return "";
    var it0 = its[0], hl = heads(it0), k = S.ladK || (f.stats[0] && f.stats[0].k) || hl[0];
    // the ladder is price evidence: it always shows listed, sold and older copies side by side (Show only steers lists)
    var others = function (it) { return function (c) {
      if (c.k === "now" && (c.st === "gone" || c.st === "sold")) return false;
      if (f.cond !== "any" && M.condition(it, c) !== f.cond) return false;   // "uncertain" and "unknown" are neither
      if (f.leftMin != null && !(c.left != null && c.left >= f.leftMin)) return false;
      if (f.priceMax != null && c.u > f.priceMax) return false;
      for (var i = 0; i < f.stats.length; i++) { var s = f.stats[i]; if (s.k === k) continue; var t = M.total(it, c, s.k); if (t == null || (s.lo != null && t < s.lo) || (s.hi != null && t > s.hi)) return false; }
      return true; }; };
    var rng = f.stats.filter(function (s) { return s.k === k; })[0];
    h += '<div class="ladtools"><label>Price by exact <select data-ladk aria-label="Stat for the ladder">' + hl.map(function (x) { return '<option value="' + x + '"' + (x === k ? " selected" : "") + ">" + esc(M.LABEL[x]) + "</option>"; }).join("") + '</select></label><label class="ov"><input type="checkbox" data-overview' + (S.overview ? " checked" : "") + "> Overview (group into 3 bands; every value still opens)</label></div>";
    its.slice(0, 12).forEach(function (it) {
      var L = M.ladder(it, k, others(it)), steps = L.steps.filter(function (s) { return !rng || ((rng.lo == null || s.v >= rng.lo) && (rng.hi == null || s.v <= rng.hi)); });
      if (!steps.length) return;
      if (its.length > 1) h += '<h3 class="lit">' + esc(it.name) + "</h3>";
      var body = function (s) {
        var key = it.name + "|" + k + "|" + s.v, op = !!S.open[key];
        var sold = s.ev.met ? s.ev.sales + " sold by " + s.ev.sellers + " sellers · middle " + M.fmt(s.soldMid) : s.sold.length ? s.sold.length + " sold · " + s.sold.slice().sort(function (a, b) { return a.ago - b.ago; }).slice(0, 4).map(function (c) { return M.fmt(c.u); }).join(", ") + " · no estimate: " + s.ev.why : "none sold";
        var r = '<tr class="rung' + (op ? " open" : "") + '"><th scope="row"><button type="button" data-open="' + esc(key) + '" aria-expanded="' + op + '"><b>' + s.v + (k === "CRIT" || k === "CRITDMG" ? "%" : "") + "</b> " + esc(M.SHORT[k]) + "</button></th>" +
          '<td class="num">' + (s.now.length ? "<b>" + s.now.length + "</b> listed · from <b>" + M.fmt(s.cheapest) + "</b>" : '<span class="dim">none listed now</span>') + "</td>" +
          '<td class="num">' + esc(sold) + "</td>" +
          '<td class="num">' + (s.older.length ? s.older.length + " older" : '<span class="dim">–</span>') + "</td>" +
          "<td>" + (s.now.length ? "" : "last seen " + M.ago(s.seen)) + "</td></tr>";
        if (op) r += '<tr class="rows"><td colspan="5">' + cards(s.now.concat(s.older, s.sold).map(function (c) { return { item: it, c: c }; }).sort(function (a, b) { var o = { now: 0, older: 1, sold: 2 }; return o[a.c.k] - o[b.c.k] || a.c.u - b.c.u; }), [k].concat(hl.filter(function (x) { return x !== k; })).slice(0, 3), true) + "</td></tr>";
        return r;
      };
      h += '<table class="tB"><thead><tr><th scope="col">' + esc(M.LABEL[k]) + '</th><th scope="col">Listed now</th><th scope="col">Sold (14 days)</th><th scope="col">Older</th><th scope="col">Note</th></tr></thead><tbody>';
      if (S.overview && steps.length > 4) {
        var n = steps.length, cut = [0, Math.ceil(n / 3), Math.ceil(2 * n / 3), n];
        for (var b = 0; b < 3; b++) {
          var band = steps.slice(cut[b], cut[b + 1]); if (!band.length) continue;
          var bk = it.name + "|" + k + "|band" + b, bo = !!S.open[bk], nn = band.reduce(function (a, s) { return a + s.now.length; }, 0), ss = band.reduce(function (a, s) { return a + s.sold.length; }, 0);
          h += '<tr class="band"><th scope="row"><button type="button" data-open="' + esc(bk) + '" aria-expanded="' + bo + '">' + band[0].v + (band.length > 1 ? "–" + band[band.length - 1].v : "") + " " + esc(M.SHORT[k]) + '</button></th><td class="num">' + nn + ' listed</td><td class="num">' + ss + ' sold</td><td></td><td class="dim">overview only: open for each value’s own prices</td></tr>';
          if (bo) band.forEach(function (s) { h += body(s); });
        }
      } else steps.forEach(function (s) { h += body(s); });
      h += "</tbody></table>";
      if (L.unknown) h += '<p class="msg dim">' + L.unknown + " copies of " + esc(it.name) + " didn't show their " + esc(M.LABEL[k]) + " clearly, so they aren't on this ladder.</p>";
    });
    return h;
  }

  // ------------------------------------------------------------ layout C: stat badges
  function cards(rows, ks, compact) {
    return '<ol class="cards' + (compact ? " compact" : "") + '">' + rows.map(function (r) {
      var cd = cond(r.item, r.c), st = status(r.c), multi = !S.f.item || compact === "multi";
      return '<li class="card ' + r.c.k + '"><div class="cl">' + badge(r.item, r.c, ks[0], true) + '<div class="sec">' + ks.slice(1).filter(function (k) { return M.total(r.item, r.c, k) !== 0; }).map(function (k) { return badge(r.item, r.c, k, false); }).join("") + "</div></div>" +
        '<div class="cm">' + (multi && !compact ? '<b class="iname">' + esc(r.item.name) + "</b>" : "") + '<span class="cd ' + cd.k + '"><b>' + cd.t + "</b> " + esc(cd.s) + '</span>' + (cd.chk ? '<span class="chk">' + esc(cd.chk) + "</span>" : "") + '<span class="who">' + esc(r.c.seller) + " · " + esc(where(r.c)) + '</span></div>' +
        '<div class="cr"><b class="pz">' + M.fmt(r.c.u) + '</b><small>' + priceLabel(r.c) + '</small><small class="' + st.cls + '">' + esc(st.t) + "</small></div></li>";
    }).join("") + "</ol>";
  }
  function designC(R) {
    var it = S.f.item ? W().items[S.f.item] : null, hl = it ? heads(it) : (S.f.kind === "Glove" ? ["ATT", "CRIT"] : R.items[0] ? heads(R.items[0]) : []);
    var k0 = (S.f.stats[0] || {}).k || hl[0], ks = [k0].concat(hl.filter(function (x) { return x !== k0; })).slice(0, 3), h = "";
    if (it) h += rungStrip(it, k0);
    var rows = R.rows.slice(0, S.more), lastK = null, groups = [];
    rows.forEach(function (r) { if (r.c.k !== lastK) { groups.push({ k: r.c.k, rows: [] }); lastK = r.c.k; } groups[groups.length - 1].rows.push(r); });
    groups.forEach(function (g) { h += '<h3 class="gh">' + (g.k === "now" ? "Listed now" : g.k === "older" ? "Older listings (last 7 days, may be gone)" : "Sold (last 14 days)") + "</h3>" + cards(g.rows, ks, it ? false : "multi"); });
    if (R.rows.length > S.more) h += '<button type="button" class="act more" data-more>Show ' + Math.min(60, R.rows.length - S.more) + " more of " + R.rows.length + "</button>";
    return h;
  }

  // ------------------------------------------------------------ render
  function render() {
    var f = S.f, R = M.select(W(), f), it = f.item ? W().items[f.item] : null;
    document.body.dataset.design = S.d;
    [].forEach.call(document.querySelectorAll("button[data-world]"), function (b) { b.setAttribute("aria-pressed", b.dataset.world === S.w); });
    [].forEach.call(document.querySelectorAll("button[data-design]"), function (b) { b.setAttribute("aria-pressed", b.dataset.design === S.d); });
    readOut();
    $("item").innerHTML = R.items.length ? itemHead(it, R) : "";
    $("filters").innerHTML = R.items.length ? statFilters(it, R) : "";
    $("answer").innerHTML = answer(R);
    $("out").innerHTML = !R.items.length ? "" : S.d === "a" ? designA(R) : S.d === "b" ? designB(R) : designC(R);
    var at = new Date(W().at);
    $("foot").textContent = "Recorded market pack of " + at.toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET (" + S.w + "). Seller names are the pack's made-up ones. Times are relative to the pack. Prototype only: not the live board.";
    writeHash();
  }

  // ------------------------------------------------------------ events
  document.addEventListener("click", function (e) {
    var t = e.target.closest("button"); if (!t) return;
    var f = S.f;
    if (t.dataset.world) { S.w = t.dataset.world; run(S.q, true); return; }
    if (t.dataset.design) { S.d = t.dataset.design; render(); return; }
    if (t.id === "theme") { var r = document.documentElement; r.dataset.theme = r.dataset.theme === "dark" ? "light" : "dark"; return; }
    if (t.dataset.drop) { drop(t.dataset.drop); return; }
    if (t.dataset.go) { run(t.dataset.go); return; }
    if (t.hasAttribute("data-moref")) { S.moreOpen = !S.moreOpen; render(); return; }
    if (t.hasAttribute("data-ftoggle")) { S.filtersOpen = !S.filtersOpen; render(); return; }
    if (t.dataset.cond) { f.cond = t.dataset.cond; f.clean = f.cond === "clean"; f.enhanced = f.cond === "enhanced"; rebuildQuery(); render(); return; }
    if (t.dataset.show) { f.show[t.dataset.show] = !f.show[t.dataset.show]; if (!f.show.now && !f.show.older && !f.show.sold) f.show.now = true; render(); return; }
    if (t.hasAttribute("data-older")) { f.show.older = true; f.show.sold = true; render(); return; }
    if (t.dataset.rung) { var a = t.dataset.rung.split(":"), k = a[0], v = +a[1], s = f.stats.filter(function (x) { return x.k === k; })[0]; if (s && s.lo === v && s.hi === v) f.stats.splice(f.stats.indexOf(s), 1); else if (s) { s.lo = v; s.hi = v; } else f.stats.unshift({ k: k, lo: v, hi: v }); S.more = 60; rebuildQuery(); render(); return; }
    if (t.dataset.sorth) { var key = t.dataset.sorth, cur = f.sortKey; f.sortKey = key === "price" ? (cur === "price" ? "price-desc" : "price") : key === "stat" ? (cur === "stat" ? "stat-asc" : "stat") : "new"; f.sort = null; render(); return; }
    if (t.dataset.open) { S.open[t.dataset.open] = !S.open[t.dataset.open]; render(); return; }
    if (t.hasAttribute("data-more")) { S.more += 60; render(); return; }
  });
  document.addEventListener("change", function (e) {
    var t = e.target, f = S.f; if (!f) return;
    if (t.dataset.stat) {
      var k = t.dataset.stat, v = t.value === "" ? null : Math.max(0, Math.round(+t.value)), s = f.stats.filter(function (x) { return x.k === k; })[0];
      if (!s) { s = { k: k, lo: null, hi: null }; f.stats.push(s); }
      s[t.dataset.end] = v; if (s.lo == null && s.hi == null) f.stats.splice(f.stats.indexOf(s), 1);
      rebuildQuery(); render(); return;
    }
    if (t.hasAttribute("data-left")) { f.leftMin = t.value === "" ? null : +t.value; rebuildQuery(); render(); return; }
    if (t.hasAttribute("data-pmax")) { var m = /^\s*(\d+(?:\.\d+)?)\s*([kmb])?\s*$/i.exec(t.value); f.priceMax = m ? Math.round(+m[1] * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || "").toLowerCase()] || 1)) : null; rebuildQuery(); render(); return; }
    if (t.hasAttribute("data-sort")) { f.sortKey = t.value; f.sort = null; render(); return; }
    if (t.hasAttribute("data-cls")) { S.cls = t.value; S.ladK = null; render(); return; }
    if (t.hasAttribute("data-ladk")) { S.ladK = t.value; render(); return; }
    if (t.hasAttribute("data-overview")) { S.overview = t.checked; render(); return; }
  });
  $("sf").addEventListener("submit", function (e) { e.preventDefault(); run($("q").value); });
  window.addEventListener("hashchange", function () { var q0 = S.q, w0 = S.w, d0 = S.d; readHash(); if (S.q !== q0 || S.w !== w0) run(S.q); else if (S.d !== d0) render(); });

  function boot(raw, reg) { DATA = M.decode(raw); if (reg) M.attachRegistry(DATA, reg); readHash(); run(S.q); document.documentElement.dataset.ready = "1"; }
  window.__equipState = function () { return S; };
  if (window.__EQUIP_DATA) boot(window.__EQUIP_DATA, window.__EQUIP_REG);
  else Promise.all([fetch("data/equip-sample.json").then(function (r) { return r.json(); }), fetch("data/equip-registry.slim.json").then(function (r) { return r.json(); })]).then(function (a) { boot(a[0], a[1]); });
})();
