(function () {
  "use strict";
  // ENGINE: this file is running inside fmengine.js, the background worker that builds the board for club members
  var ENGINE = !!(typeof self !== "undefined" && self.FM_ENGINE && typeof importScripts === "function");
  // phones and small-memory devices: never the full listing history (see bundlePoll)
  var LITE = (function () { try { return /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent) || (navigator.deviceMemory && navigator.deviceMemory <= 4) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)); } catch (e) { return false; } })();
  var MYSRC = !ENGINE && document.currentScript ? document.currentScript.src : "";
  // ---------- card mode (Dec 4 2026): /?card=1#item=Name is one item's card on its own, shown in the popup that
  // opens over every other page (assets/quickcard.js). It loads that item's slice of the finished board
  // (/data/card, tools/cardslice.py) instead of the whole board, skips everything the card doesn't show, never adds
  // a history step (the page around it owns Back), and asks the page around it to close or to open another item.
  var CARD = (function () {
    if (ENGINE || !/[?&]card=1(&|$)/.test(location.search)) return "";
    var m = /item=([^&]+)/.exec(location.hash); try { return m ? decodeURIComponent(m[1]) : ""; } catch (e) { return ""; }
  })();
  function cardSay(m) { try { if (window.parent !== window) window.parent.postMessage(Object.assign({ fmcard: 1 }, m), location.origin); } catch (e) {} }
  if (CARD) (function () {
    document.documentElement.classList.add("cardonly");
    // the board's side lists (scanners, ranks, the market, supporters) aren't in a card: those requests never go out
    var SKIP = /public\/(supporters|stats|scanners|popular|kofi-income|gone-board)|\/market\?|lifetime-public|classicrank\.com|ranks\.json|maintenance\.json|download\/version\.json|\/data\/snap(\?|$)|\/data\/live(\?|$)|\/hit(\?|$)/;
    var f0 = window.fetch;
    window.fetch = function (u) { var url = typeof u === "string" ? u : u && u.url || ""; if (SKIP.test(url)) return Promise.resolve(new Response("null", { status: 404 })); return f0.apply(this, arguments); };
    try { history.pushState = function (st, t, u) { history.replaceState(st, t, u); }; } catch (e) {}
    // links inside the card: another item opens in the same popup, any other page opens around it
    document.addEventListener("click", function (e) {
      var a = e.target && e.target.closest ? e.target.closest("a[href]") : null; if (!a || e.defaultPrevented) return;
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target === "_blank") return;
      var u; try { u = new URL(a.getAttribute("href"), location.href); } catch (er) { return; }
      if (u.origin !== location.origin) return;
      var m = /item=([^&]+)/.exec(u.hash), slug = /^\/(?:item|c)\/([^\/]+)\/?$/.exec(u.pathname);
      e.preventDefault();
      if (a.hasAttribute("data-go")) cardSay({ go: u.href }); else if (m) cardSay({ open: decodeURIComponent(m[1]) }); else if (slug) cardSay({ openSlug: slug[1] }); else cardSay({ go: u.href });
    }, true);
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") cardSay({ close: 1 }); });
  })();
  // The world this board shows. Windia is the server's board, the bots and every post; Zenith (opened Nov 18 2026, its
  // own economy) is built here from Zenith scans only. Picked with the World button, kept in fm-world, or ?w=zenith.
  // Chromium (Chrome, Edge, Android) has navigator.userAgentData; styles tuned for its renderer hang off .ce
  try { if (navigator.userAgentData) document.documentElement.classList.add("ce"); } catch (e) {}
  var WORLDS = ["Windia", "Zenith"];
  var WORLD = (function () {
    if (ENGINE) return "Windia";
    try {
      var m = /[?&]w=([a-z]+)/i.exec(location.search), w = m ? m[1] : localStorage.getItem("fm-world");
      w = w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : "Windia";
      return WORLDS.indexOf(w) >= 0 ? w : "Windia";
    } catch (e) { return "Windia"; }
  })();
  var ALTW = WORLD !== "Windia";
  // Club members' own shops are left out of prices. Stored as fingerprints, not names.
  var OWNH = { "a4959daa": 1, "bd22ad91": 1, "6d3b4a44": 1, "5b5738ce": 1, "7528a716": 1 }, OWNC = {};
  function ownShop(sl) {
    if (OWNC[sl] != null) return OWNC[sl];
    var x = 0x811c9dc5, t = unescape(encodeURIComponent("clubfm:" + sl));
    for (var k = 0; k < t.length; k++) { x ^= t.charCodeAt(k); x = Math.imul(x, 0x01000193) >>> 0; }
    return (OWNC[sl] = !!OWNH[("0000000" + x.toString(16)).slice(-8)]);
  }
  var LIVE = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/";
  var CREW = ["Maya", "Jack", "Matt", "Jimmy", "Partner", "VioletScanner"];   // Partner (was VioletScanner): the owner's partner, scanning full time
  // the owner's partner, paid outside Club FM (pay settings unpaid_tags): his scans count everywhere else, but never
  // appear on the ladder, in tiers or in rank-up notices. Matched by the name the Worker files his scans under, so no
  // install tag ships in this public file (Dec 19 2026)
  var OFF_LADDER_WHO = { Partner: 1, VioletScanner: 1 };
  var QTY_HELD = 0;   // shop rows held back by the last build because their count is in doubt (summary kpi.qtyHeld)
  // the partner's stat reads lack crit, crit damage and base vs bonus: shown on his listings, never used to price rolls
  // or an equip's headline, whichever way they reached the listing (his own read, or carried onto a sale)
  // Only on items that carry crit or crit damage (in the item list or on any read of the item): there a +1 crit pair
  // reads as a plain one in his feed (Work Gloves went from 3.5K to 341K typical on Nov 28). Elsewhere his reads count.
  // Since the evening of Nov 28 2026 his feed sends crit rate and crit damage as totals, the same way the watchers do,
  // so a read of his that carries a crit line prices rolls like anyone's. One without: on an item that comes with crit
  // the line was missed (never priced or a deal); on one that doesn't, it means no crit from that evening on.
  var CRITI = {}, PXFIX = Date.UTC(2026, 10, 28, 23, 0);
  function pxp(l) {
    if (!(l && (l.xp || l.who === "Partner" || l.who === "VioletScanner") && CRITI[l.i])) return false;
    var x = l.x; if (x && (x.CRIT != null || x.CRITDMG != null)) return false;
    var fb = fullBase(l.i).s || {}; if (fb.CRIT || fb.CRITDMG) return true;
    return !(l.t >= PXFIX);
  }
  function sure(l) { return l && (l.who === "Partner" || l.who === "VioletScanner"); }   // the partner's names are taken as fact
  function offLadder(s) { return !!(s && OFF_LADDER_WHO.hasOwnProperty(String(s.who || ""))); }
  // trade chat rows read wrong before a reader fix, corrected by hand: seller|item as read|price -> real item
  var CHATFIX = { "videogame|Claw Attack Scroll: Intermediate|140000": "Earring LUK Scroll: Intermediate" };
  // Which world each stream-read row belongs to (tools/streamworld.py; owner decision S1 and finding M, Dec 20 2026).
  // The stream reader can't tell worlds apart. The public file says, by hash only (swHash, the same as streamworld.py),
  // which channels are Windia's (wh) or Zenith's (zh), which channel and seller pairs their seller places in Windia (pw)
  // and which contradict their channel (px). Owner's rule: a row whose world is unknown, conflicting or stale counts for
  // no world, and nothing defaults to Windia. A missing, late (4 s), old (12 h) or older-format file places nothing.
  var STREAM_W = null, STREAM_H = {}, STREAMW_P = null, STREAM_STALE = 12 * 36e5;
  function swHash(str) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0, ch; i < str.length; i++) { ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
  }
  function swSet(a) { var o = {}; if (Array.isArray(a)) a.forEach(function (k) { o[String(k)] = 1; }); return o; }
  function streamWorlds() {
    if (!STREAMW_P) STREAMW_P = Promise.race([fetch(LIVE + "data/stream-worlds-public.json?t=" + Math.floor(Date.now() / 36e5), { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      var age = j ? Date.now() - Date.parse(j.at) : NaN;
      if (j && j.v === 2 && age >= -6e5 && age <= STREAM_STALE) STREAM_W = { wh: swSet(j.wh), zh: swSet(j.zh), pw: swSet(j.pw), px: swSet(j.px), pairs: (j.pw || []).length + (j.px || []).length > 0 };
    }).catch(function () {}), new Promise(function (ok) { setTimeout(ok, 4000); })]);
    return STREAMW_P;
  }
  // "Windia", "Zenith" or null (no world) for one row: its own seller first, then its channel
  function streamRowWorld(by, seller) {
    var W = STREAM_W, own = Object.prototype.hasOwnProperty;
    if (!W || !by) return null;
    if (W.pairs) {
      var k = swHash("clubfm-stream-row:" + by + "|" + String(seller == null ? "" : seller).trim().toLowerCase());
      if (own.call(W.px, k)) return null;
      if (own.call(W.pw, k)) return "Windia";
    }
    var h = own.call(STREAM_H, by) ? STREAM_H[by] : (STREAM_H[by] = swHash("clubfm-stream-world:" + by));
    return own.call(W.wh, h) ? "Windia" : own.call(W.zh, h) ? "Zenith" : null;
  }
  // a stream doc keeps its Windia rows; every other row is marked with its world ("?" for none) and so never prices
  // Windia (build() drops marked rows); a doc with no Windia row is Zenith's when all its rows are, else no world's
  function streamWorld(s, f) {
    if (f[1] !== "Streams" || !s) return;
    var by = s.by ? String(s.by) : "", rows = Array.isArray(s.rows) ? s.rows : [], win = false, zen = rows.length > 0;
    rows.forEach(function (r) {
      if (!r || typeof r !== "object") return;
      var w = streamRowWorld(by, r.s);
      if (w === "Windia") { win = true; zen = false; return; }
      if (w !== "Zenith") zen = false;
      r.w = w || "?";
    });
    if (!win) s.world = zen ? "Zenith" : "?";
  }
  var FILES = [["data/watcher.json", "Maya"], ["data/watcher-2.json", "Jack"], ["data/watcher-3.json", "Matt"], ["data/watcher-4.json", "Jimmy"], ["data/streams.json", "Streams"], ["data/streams-vods.json", "Streams"], ["data/inbox.json", null], ["data/fast.json", null], ["data/inbox-zenith.json", null, "Zenith"]];   // fast.json: new rows from the Worker before the pump folds them in
  var MIN = 5, HOT = 0.5, H = 36e5, DAY = 864e5;
  var $ = function (id) { return document.getElementById(id); };
  var ICONS = {}; try { ICONS = JSON.parse($("icon-ids").textContent); } catch (e) {}
  var base = []; try { base = JSON.parse($("scan-data").textContent); } catch (e) {}
  base.forEach(function (s) { s.who = "Maya"; });
  var live = {}, scans = base.slice(), D = null;
  var BUYSORT = "price";   // every card opens on Where to buy, cheapest shop first (since Dec 22 2026; most recently seen first before that)
  var state = { tab: "prices", cat: "All", sub: "", sortK: "vol", sortDir: -1, sel: null, chart: "time", list: "buy", actDays: 7 };
  var BACKAT = null; try { BACKAT = JSON.parse(sessionStorage.getItem("fm-board-at") || "null"); if (!BACKAT || !(BACKAT.n > 0) || BACKAT.h !== location.hash || BACKAT.w !== WORLD || performance.getEntriesByType("navigation")[0].type !== "back_forward") BACKAT = null; } catch (e) { BACKAT = null; }
  if (BACKAT) { state.cat = BACKAT.c || "All"; state.sub = BACKAT.u || ""; state.sortK = BACKAT.k || "vol"; state.sortDir = BACKAT.d === 1 ? 1 : -1; }
  // Names the watcher already knows, plus full Classic names that shop windows cut short.
  var KNOWN = ["Adamantium Ore","Amethyst Ore","Angel Halo","Angel Wand","Animal Fur Bundle","Aquamarine","Aquamarine Ore","Arrows for Bows","Arrows for Crossbows","Baby Angel Wings","Battle Axe","Beetle Long Sleeve","Beige Nitty","Beige Plain Robe","Beret","Black Bandana","Black Cat Beanie","Black Enamel Shoes","Black Kitty","Black Knucklevest Pants","Black Pig","Black Sneak Pants","Black Sunglasses","Blue Bucket Hat","Blue Cap","Blue Guise","Blue Hawkeye","Blue Headband","Blue Jewelry Boots","Blue Lappy Boots","Blue Mushroom Cap","Blue Pao","Blue Qi Pao","Blue Qi Pao Pants","Blue Snail Shell","Blue Training Shirt","Blue Watch","Blue Wizardry Hat","Blue Woodsman Boots","Bronze Aroa Boots","Bronze Helmet","Bronze Ingot","Bronze Koif","Bronze Ore","Brown Bamboo Hat","Brown Doloress Robe","Brown Hard Leather Boots","Brown Kitty","Brown Lamelle","Brown Puppy","Bubbling's Huge Bubble","Bunny Earmuffs","Bunny Ears","Butterfly Skirt","Cake","Cape STR Scroll: Lesser","Cat Hat","Cat Suit","Charm of the Undead","Cherub's Bow","Chocolate Chat Ring","Chocolate Label Ring","Claw Attack Scroll: Intermediate","Composite Bow","Crossbow Attack Scroll: Intermediate","Cutlus","Dagger Attack Scroll: Intermediate","Dark Master Sergeant","Diamond Ore","Dollish Pink","Double Axe","Eagle Crow","Earring DEX Scroll: Intermediate","Earring INT Scroll: Intermediate","Earring LUK Scroll: Intermediate","Earring STR Scroll: Intermediate","Emerald Ore","Emerald Staff","Evil Eye Tail","Firewood","Fish Spear","Fork on a Stick","Fragment of Magic","Fruit Knife","Garnet","Garnet Ore","Gloves Magic Attack Scroll: Greater","Gold Kitty Slippers","Gold Ore","Green Armine Skirt","Green Bamboo Hat","Green Bennis Chainmail","Green Feather Hat","Green Mushroom Cap","Green Woodsman Boots","Grey Able Armor","Hardwood Wand","Hat Accuracy Scroll: Greater","Hat Accuracy Scroll: Intermediate","Hat Accuracy Scroll: Lesser","Heart Sunglasses","Holy Water","Horny Mushroom Cap","Ink-and-Wash Chat Ring","Ink-and-Wash Label Ring","Iron Ball","Iron Dagger","Iron Ingot","Iron Ore","Jr. Necki Skin","Kitty Chat Ring","Leaf","Leaf Earrings","Leather","Lemon","Lemona","Lined Hip-Hop Pants","Long Sword","Mace","Magic Potion","Meba","Meshcap","Metal Axe","Metal Gear","Metal Wand","Mithril Ore","Mithril Pole Arm","Mushroom Spore","Mystery Face Coupon","Mystery Hair Coupon","Nakamaki","Octopus Leg","Opal Ore","Orange Baseball Jacket","Orange Hooded Shirt","Orange Mushroom Balloon","Orange Mushroom Cap","Orange Split Piece","Orange Toy Hammer","Orihalcon Ore","Overall Armor INT Scroll: Greater","Pan Lid","Patissier Hat","Patissier Uniform","Pet Equip Speed Scroll: Intermediate","Pet Equip Speed Scroll: Lesser","Pig & Mushroom Omok Set","Pig & Octopus Omok Set","Pig Illustrated","Pig's Head","Pig's Ribbon","Pink Allstar","Pink Bunny","Pink Bunny Sweater","Pole Arm","Polearm Attack Scroll: Intermediate","Processed Cloth","Processed Leather","Processed Wood","Pure Water","Purple Dorothy Dress","Rainbow Knit","Red Bandana","Red Check Rider","Red Hwarang Shirt","Red Loosecap","Red Ninja Sandals","Red Potion","Red Sailor Shirt","Red Sailor Skirt","Red Snail Shell","Red Thief Hood","Red Trainer Jacket","Red Trainer Pants","Reggae Hat","Ribboned Pig Headband","Ripped Jeans","Sailor Hat","Sailor Outfit","Sandblasted Jeans","Sap of Ancient Tree","Sapphire Ore","Screw","Selective 5-slot Coupon","Set of Match Cards","Shoes Jump Scroll: Greater","Shoes Speed Scroll: Intermediate","Signature Hair Coupon","Silver Ore","Slime & Octopus Omok Set","Slime & Pig Omok Set","Slime Bubble","Slime Earrings","Slime Slippers","Slime T-Shirt","Snail Shell","Spear","Spear Attack Scroll: Intermediate","Splash Choco Boy","Splash Choco Girl","Squishy Liquid","Staff Magic Attack Scroll: Intermediate","Steel Fingerless Gloves","Steel Igor","Steel Shield","Stiff Feather","Stirge Wing","Sword","Toga","Topaz Ore","Topwear DEF Scroll: Lesser","Tourist T","Tree Branch","Triangular Zamadar","Unagi","Warrior Potion","Weighted Earrings","White Bunny","White Gomushin","White Hooded Vest","White Jeans","White Label Ring","White Rabbit","Wizard Staff","Wooden Buckler","Wooden Club","Wooden Mallet","Wooden Staff","Work Gloves","Yellow Bandana","Yellow Rainbow Sneaks","Yellow Spatula","Yellow Square"].concat(["Ink-and-Wash Thought Bubble Ring", "Ink-and-Wash Painting Name Tag Ring", "Ink-and-Wash Chat Ring", "Ink-and-Wash Label Ring", "Founder's Mystery Fashion Crate", "White Ribboned Sailor Dress", "Soft Chocolate Fondue Scepter", "Starlight Heart Scepter", "Arwen's Glass Shoe", "Selective 5-slot Coupon", "Kumbi Throwing Stars", "Mokbi Throwing Stars", "Wooden Top"]);

  // ---------- formatting
  // bundle items like arrows cost a fraction of a meso each, so small prices keep a decimal instead of rounding to 0
  function fmt(n) { return n > 0 && n < 10 && Math.round(n) !== n ? (Math.round(n * 100) / 100).toLocaleString("en-US") : Math.round(n).toLocaleString("en-US"); }
  function short(n) {
    if (n > 0 && n < 10 && Math.round(n) !== n) return String(Math.round(n * 100) / 100);
    n = Math.round(n);
    // a number that would print as 1000K or 10000K rolls up: 999,999 is 1M, not 1000K. Rounded in whole numbers before
    // printing: 9.95 is 9.9499... to a computer, so toFixed printed 9,950,000 as 9.9M beside a smaller 9,949,999 as 9.95M
    if (n >= 999.5e6) return (Math.round(n / 1e7) / 100).toFixed(2).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") + "B";
    if (n >= 999.5e3) return (n >= 9.995e6 ? Math.round(n / 1e5) / 10 : Math.round(n / 1e4) / 100).toFixed(n >= 9.995e6 ? 1 : 2).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") + "M";
    if (n >= 1e4) return (n >= 99.95e3 ? Math.round(n / 1e3) : Math.round(n / 100) / 10).toFixed(n >= 99.95e3 ? 0 : 1).replace(/\.0$/, "") + "K";
    return n.toLocaleString("en-US");
  }
  function ago(t) {
    var m = Math.max(0, Math.round((Date.now() - t) / 6e4));
    if (m < 1) return "just now"; if (m < 60) return m + "m ago";
    var h = Math.round(m / 60); if (h < 48) return h + "h ago"; return Math.round(h / 24) + "d ago";
  }
  // M(n) / MF(n) mark a meso amount inside a sentence; el() and rich() draw each mark as the number plus the meso coin
  function M(n) { return "\uE000" + short(n) + "\uE001"; }
  function MF(n) { return "\uE000" + fmt(n) + "\uE001"; }
  function rich(e, t) {
    e.textContent = ""; String(t).split(/(\uE000[^\uE001]*\uE001)/).forEach(function (p) {
      if (!p) return; if (p.charCodeAt(0) === 0xE000) { var z = document.createElement("span"); z.className = "mz"; z.textContent = p.slice(1, -1); e.appendChild(z); } else e.appendChild(document.createTextNode(p)); });
    return e;
  }
  function plain(t) { return String(t).replace(/[\uE000\uE001]/g, ""); }
  // a heading inside an item's window: looks like the others, and comes right after the item's name for a screen reader
  function sub4(txt) { var h = el("h4", null, txt); h.setAttribute("aria-level", "3"); return h; }
  function name3(txt) { var h = el("h3", null, txt); h.setAttribute("aria-level", "2"); return h; }
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) { if (typeof txt === "string" && txt.indexOf("\uE000") >= 0) rich(e, txt); else e.textContent = txt; } return e; }
  function coin() { return el("span", "coin"); }
  function money(n, cls) { return el("span", "num mz" + (cls ? " " + cls : ""), short(n)); }
  // ---------- New pricing (v2): Sells for, List at, Good buy under
  // 1. Sells for: sales of the last 7 days, newest counting most (half weight after 8 hours); sales 4x away from the
  //    middle are misreads and left out; a sale counts only when its listing never came back (same seller, same price
  //    seen 10+ minutes later means pulled or missed, not sold). Capped by the third-cheapest of 3+ sellers seen in the
  //    last 3 hours when they ask under 90% of it (never under 75%); raised to the cheapest shop when every shop is 5%+
  //    above it and the last 6 hours of sales are too.
  // 2. List at: just under the cheapest other shop up now, between 95% and 100% of Sells for.
  // 3. Good buy under: 75% of Sells for.
  // Under 3 counted sales in 7 days: the range they sold at and "not sure yet", no single number.
  // Each stack size that sells at its own price gets its own Sells for (crates: one at a time vs a stack of 11).
  // Backtest Dec 1 2026: within 10% of the next day's middle sale 80.7% (old typical 77.6%), worst 5% 22.5% (28.6%).
  var V2_LIVE = true;
  // the price labels that say what a number rests on: asking prices, sales seen by our scanners, a doubted price, profit
  // before fees; ?labels=0 shows the labels without them
  var LABELFIX = true; try { if (/[?&]labels=0/.test(location.search)) LABELFIX = false; } catch (e) {}
  // the same words wherever a line names the typical (the card's top bar, the trade log's hint) as in the card's numbers
  function typSay(i, f) { return LABELFIX && i.v2 && i.v2.live && !firm(i) && !cleanTyp(i) ? "No sure typical yet" : (askTyp(i) ? "Typical asking price " : "Typical ") + f(i.typ); }
  // 4x-off prices someone has looked at and found the new one right (guard 2 below):
  // Super Megaphone, Dec 2 2026: singles sold at 60K and 66.7K and a stack of 30 at 30K each; the 555K to 1.1M asks the
  // old price followed are stacks read as one megaphone.
  var V2_LOOKED = { "Super Megaphone": 1 };
  // Bundle sizes known for named items (Dec 22 2026, Holiday Mystery Fashion Crate): crates sell in stacks of 11, and
  // a crate whose "11" has never been read can't learn it for itself, so its stacks went out as one crate at the stack's
  // price. On by the owner's yes of Dec 22 2026, for the fashion crates in both worlds; false turns it off. See "A known
  // bundle size" above priceV2.
  var BUNDLE_KIN = true;
  // item -> bundle size, only where the size is known: the Mystery and Black Friday crates' counts read as 11 every
  // time, and the owner confirmed on Dec 22 2026 that the Holiday crates sell in stacks of 11. These are one family:
  // their prices each are compared with each other. Add an item only on that kind of proof; an item not listed is never
  // touched (a new crate could sell one at a time).
  var KIN_SIZE = { "Mystery Fashion Crate": 11, "Black Friday Mystery Fashion Crate": 11, "Holiday Mystery Fashion Crate": 11 };
  var KIN_UNCLEAR = {};   // items of the list whose prices don't say which listings are stacks: flagged, never guessed
  // the pump's own headless build (tools/snapshot.py serves the site as maplefm.test): the only place the summary's
  // extra work (stack prices, equips by grade) runs, so a visitor's browser never pays for it
  var PUMP_BUILD = false; try { PUMP_BUILD = location.hostname === "maplefm.test"; } catch (e) {}
  // A known bundle size (BUNDLE_KIN): an item of KIN_SIZE with no usual bundle of its own (its count never read) gets
  // that size, with a price each worked out from its own "1 for" prices.
  // 1. Singles and stacks of its own: the price each that explains the most listings, as a single (within 1.6 times
  //    of it) or as a stack (within 1.6 times of the size times it). It needs 3+ singles, 2+ stacks and 3 of 4
  //    listings explained, so a few joke prices, under the singles or over the stacks, can't decide it. When siblings
  //    have a price each, this one must be within 4 times of theirs, else case 2 decides.
  // 2. Otherwise, against the siblings' price each: every price must be a single (up to 2.5 times it) or a stack (5.5
  //    to 22 times it); one under 1/2.5 of it or in between, or more than 2 beyond, makes the item unclear. Its price each is then its
  //    singles' middle, or its stacks' middle / size when it shows only stacks.
  // Siblings' price each: learned bundles and case 1, else the cheapest item whose prices are one group (where no
  // count is ever read); any 4 times the cheapest or more is left out. With nothing to compare with, case 2 changes
  // nothing. An unclear item gets no bundle and a self check flag: its price is not stated as a fact, and its deals
  // don't ping.
  // Either way the usual per-listing test still decides (priceV2): a listing only becomes a bundle when it is over 4
  // times that price each and its price divided by the size is half to double it.
  function kinGroup(ps) {
    // the prices as one group (no gap of 2.5 times), up to 2 joke prices on top set aside; null when they are two groups
    for (var j = 1; j < ps.length; j++) if (ps[j] / ps[j - 1] >= 2.5) return ps.length - j <= 2 ? ps.slice(0, j) : null;
    return ps;
  }
  function kinSingles(ps, size) {
    var best = null;
    ps.forEach(function (e, i) {
      if (i && e === ps[i - 1]) return;
      var sg = ps.filter(function (p) { return p >= e / 1.6 && p <= e * 1.6; }), st = ps.filter(function (p) { return p >= size * e / 1.6 && p <= size * e * 1.6; });
      if (sg.length >= 3 && st.length >= 2 && (!best || sg.length + st.length > best.n)) best = { n: sg.length + st.length, each: median(sg) };
    });
    return best && best.n >= ps.length * 0.75 && best.each >= 10000 ? best.each : 0;
  }
  function kinBundles(ub, b1) {
    KIN_UNCLEAR = {};
    var prices = function (n) { return Object.keys(b1[n] || {}).map(function (k) { return b1[n][k]; }).sort(function (a, b) { return a - b; }); };
    var names = Object.keys(KIN_SIZE).filter(function (n) { return b1[n] || ub[n]; });
    var own = {}, grp = {}, ref = {};
    names.forEach(function (n) {
      if (ub[n]) { ref[n] = ub[n].each; return; }
      var ps = prices(n), g = kinGroup(ps);
      own[n] = kinSingles(ps, KIN_SIZE[n]);
      if (own[n]) ref[n] = own[n];
      else if (g && g.length && median(g) >= 10000) grp[n] = median(g);
    });
    // no learned or split price each at all: the cheapest one-group item stands for singles
    if (!Object.keys(ref).length) { var lo = ""; Object.keys(grp).forEach(function (n) { if (!lo || grp[n] < grp[lo]) lo = n; }); if (lo) ref[lo] = grp[lo]; }
    names.forEach(function (n) {
      if (ub[n] || !b1[n] || !canStack(n, "")) return;
      var size = KIN_SIZE[n], es = Object.keys(ref).filter(function (m) { return m !== n; }).map(function (m) { return ref[m]; });
      var low = es.length ? Math.min.apply(null, es) : 0; es = es.filter(function (e) { return e < low * 4; });
      var fam = es.length ? median(es) : 0;
      // its own price each, unless the siblings' says it took stacks for singles: then as case 2
      if (own[n] && (!fam || (own[n] <= fam * 4 && own[n] >= fam / 4))) { ub[n] = { n: size, each: own[n], kin: 1 }; return; }
      if (!fam) return;                                // nothing to compare with: left as it is
      var sg = [], st = [], odd = 0, far = 0;
      prices(n).forEach(function (p) { var r = p / fam; if (r < 0.4) odd++; else if (r <= 2.5) sg.push(p); else if (r >= 5.5 && r <= 22) st.push(p); else if (r > 22) far++; else odd++; });
      if (odd || far > 2) { KIN_UNCLEAR[n] = 1; return; }
      if (st.length) ub[n] = { n: size, each: sg.length ? median(sg) : median(st) / size, kin: 1 };
    });
  }
  // Last sold on the card: the newest sale whose count is known, with its own age. A sale whose count wasn't read (the main
  // feed sends none), or is only guessed from the item's usual stack (qg 1), may be one or several sold together, so it is
  // never shown there, and a card with no other sale has no Last sold. One at a time by nature, so always known: equipment,
  // chairs (ids 3,010,000 to 3,019,999) and throwing stars and knives, which sell as one set. Ornaments and the like go up to
  // 100 in a slot, and for furniture, chests and crafting stations the game data names no limit, so those aren't known.
  function countUnread(x) { return !!OFF_LADDER_WHO[x.who || ""] && (x.q || 1) === 1 && x.qg !== 2; }
  function saleStacks(i) { var id = idOf(i.item); return !i.equip && !(id >= 1000000 && id < 2000000) && !(id >= 3010000 && id < 3020000) && subKind(i.item) !== "Thrown"; }
  function countKnown(i, x) { return x.n > 1 || !saleStacks(i) || !(countUnread(x) || ((x.q || 1) > 1 && x.qg === 1)); }
  // only guessed from the item's usual stack: the price was read, how many it is for wasn't
  function countGuessed(i, x) { return !(x.n > 1) && x.q > 1 && x.qg === 1 && saleStacks(i); }
  // the middle of the newest three sales whose count is known, and nothing when there aren't three
  function lastThree(i, list) { var k = list.filter(function (x) { return countKnown(i, x); }).slice(0, 3); return k.length === 3 ? median(k.map(function (x) { return x.u; })) : 0; }
  // A price each can only be a deal beside a price each. i.nc: the item's typical isn't borne out by sales whose count was read
  // (3 or more, their middle within a quarter of it), so it may be a whole stack's. A listing with a read count is then no
  // deal, however far under it looks
  function eachUnsure(i) {
    if (!i.typ || !saleStacks(i)) return 0;
    var u = (i.sales || []).filter(function (x) { return !x.chat && !x.pricey && countKnown(i, x); }).map(function (x) { return x.u; });
    return u.length >= 3 && median(u) <= i.typ * 1.25 && median(u) >= i.typ / 1.25 ? 0 : 1;
  }
  function unitDoubt(i, l) { return !!(i.nc && l && (l.q || 1) > 1 && l.qg !== 1); }
  function cutNow(i, l) { var solid = i.basis === "24h" || i.basis === "3d"; return solid && l && i.typ && !unitDoubt(i, l) ? 1 - l.u / i.typ : -1; }
  function knownSale(i) { return (i.sales || []).reduce(function (m, x) { return countKnown(i, x) && (!m || x.t > m.t) ? x : m; }, null); }
  function priceV2(it, now, sellerLast, itemLast) {
    var H = 36e5, DAYms = 24 * H, back = {};
    it.asks.forEach(function (x) { if (x.chat) return; var k = String(x.s).toLowerCase() + "|" + x.u; if (!(back[k] >= x.t)) back[k] = x.t; });
    var counted = it.sales.filter(function (x) {
      if (now - x.t > 7 * DAYms || x.chat || x.pricey || !(x.u > 0)) return false;
      var k = String(x.s).toLowerCase() + "|" + x.u; return !(back[k] > x.t + 6e5);
    });
    var fresh = it.asks.filter(function (x) {
      if (now - x.t > 3 * H || x.chat || x.pricey || x.spot || !(x.u > 0)) return false;
      var sl = String(x.s).toLowerCase(), lastShop = sellerLast[sl] || 0, lastItem = itemLast[sl + "|" + x.i] || x.t;
      return !(lastShop - lastItem > 5 * 6e4);
    });
    function one(S, A) { return v2one(S, A, now); }
    var r = one(counted, fresh);
    // stack sizes at their own price: only when 2+ sizes each have 3+ counted sales
    var byq = {}; counted.forEach(function (x) { var q = x.q || 1; (byq[q] || (byq[q] = [])).push(x); });
    var qs = Object.keys(byq).map(Number).filter(function (q) { return byq[q].length >= 3; }).sort(function (a, b) { return a - b; });
    if (qs.length >= 2) r.stacks = qs.slice(0, 6).map(function (q) { var o = one(byq[q], fresh.filter(function (x) { return (x.q || 1) === q; })); return [q, o.sf || 0, o.la || 0, o.n]; });
    // whole mesos, except items under 10 each (arrows, some ores), where the board already shows cents of a meso
    var rnd = function (x) { return x >= 10 ? Math.round(x) : Math.round(x * 100) / 100; };
    ["sf", "la", "gb", "lo", "hi", "cheap"].forEach(function (k) { if (r[k] != null) r[k] = rnd(r[k]); });
    if (r.stacks) r.stacks = r.stacks.map(function (q) { return [q[0], rnd(q[1]), rnd(q[2]), q[3]]; });
    return r;
  }
  // Equips (Dec 2 2026, shadow): the same rules per grade. v2keys keeps what the two rules need from the build (which
  // "seller|price" came back after a sale, which are up in a shop seen in the last 3 hours); equipV2 prices each grade
  // of the item's ladder from its own sales and listings when the summary is made.
  function v2keys(it, now, sellerLast, itemLast) {
    var H = 36e5, back = {}, fresh = {};
    it.asks.forEach(function (x) {
      if (x.chat) return; var sl = String(x.s).toLowerCase(), k = sl + "|" + x.u; if (!(back[k] >= x.t)) back[k] = x.t;
      if (now - x.t > 3 * H || x.pricey || x.spot || !(x.u > 0)) return;
      var lastShop = sellerLast[sl] || 0, lastItem = itemLast[sl + "|" + x.i] || x.t;
      if (!(lastShop - lastItem > 5 * 6e4)) fresh[k] = 1;
    });
    return { back: back, fresh: fresh, now: now };
  }
  // One clean number in both places (the approved plan, Dec 1 2026; done Dec 2). An equip priced clean showed two
  // clean prices on one card: the headline, the middle of its last 10 plain sales, and Price by stat's Clean line,
  // the middle of every clean sale this week less the ones 4 times off. Stolen Fence read 17.5K against a 4K Clean
  // line with shops at 3,999; Work Gloves 3,000 against 1,999 with clean pairs at 1,500. Measured on Dec 2's data the
  // two are equally close to the last 5 clean sales (79% and 80% within 10%), so nothing is lost by showing one: the
  // headline is the Clean line's number whenever that line rests on sales. Worked out in the pump's build, so the
  // board, cards, pages and bots all get it. typHead keeps what the headline was.
  function equipHeadFix(i) {
    if (!cleanTyp(i) || i.typHead != null) return;
    var L = ladderOf(i); if (!L || L.wep) return;
    var g = null; Object.keys(L.views).some(function (k) { return L.views[k].some(function (x) { if (x.id === "C|") { g = x; return true; } return false; }); });
    if (!g || g.basis !== "sold" || !(g.mid > 0) || g.mid === i.typ) return;
    i.typHead = i.typ; i.typ = g.mid; i.lo = g.lo; i.hi = g.hi; i.typN = g.use.length; i._cb = undefined;
  }
  function equipV2(i, L) {
    var K = i.v2k; if (!K || !L) return null;
    var now = K.now, DAYms = 864e5, seen = [], rnd = function (x) { return x == null ? x : x >= 10 ? Math.round(x) : Math.round(x * 100) / 100; };
    Object.keys(L.views).forEach(function (k) { L.views[k].forEach(function (g) { if (seen.indexOf(g) < 0) seen.push(g); }); });
    var out = { rolls: {} }, clean = null, cleanN = -1;
    var baseV = null; try { baseV = L.wep ? fullBase(i.item).s[L.key] : null; } catch (e) { baseV = null; }
    seen.forEach(function (g) {
      var S = (g.uniq || []).filter(function (x) { if (now - x.t > 7 * DAYms || x.chat || x.pricey || !(x.u > 0)) return false; return !(K.back[String(x.s).toLowerCase() + "|" + x.u] > x.t + 6e5); });
      var A = (g.asks || []).filter(function (x) { return !x.chat && x.u > 0 && K.fresh[String(x.s).toLowerCase() + "|" + x.u]; });
      var o = v2one(S, A, now);
      ["sf", "la", "gb", "lo", "hi", "cheap"].forEach(function (k) { if (o[k] != null) o[k] = rnd(o[k]); });
      o.name = g.name; if (g.mid) o.old = rnd(g.mid);
      // the grade's own middle sale per day, for scoring the shadow week
      var by = {}; S.forEach(function (x) { var d = Math.floor(x.t / DAYms); (by[d] || (by[d] = [])).push(x.u); });
      o.days = Object.keys(by).map(function (d) { return [+d * DAYms, rnd(median(by[d])), by[d].length]; }).sort(function (a, b) { return a[0] - b[0]; }).slice(-9);
      if (!o.thin) out.rolls[g.id] = o;
      // the clean copy: plain Clean for armor and accessories, the busiest clean attack roll for weapons
      // the item's base attack roll when it has sales (the copy most players mean), else the busiest clean roll
      var isClean = L.wep ? /^WC\|/.test(g.id) : g.id === "C|", rank = o.n + (L.wep && baseV != null && (g.sv === baseV || (g.parts || []).some(function (p) { return p.sv === baseV; })) && !o.thin ? 1e6 : 0);
      if (isClean && rank > cleanN) { clean = o; cleanN = rank; }
    });
    if (clean) out.clean = clean;
    return clean || Object.keys(out.rolls).length ? out : null;
  }
  function v2one(S, A, now) {
    var H = 36e5, DAYms = 24 * H;
    var out = { n: S.length, scanners: 0 };
    if (S.length < 3) {
      var us = S.map(function (x) { return x.u; });
      if (us.length) { out.lo = Math.min.apply(null, us); out.hi = Math.max.apply(null, us); }
      out.thin = true; return out;
    }
    var m0 = median(S.map(function (x) { return x.u; }));
    S = S.filter(function (x) { return x.u >= m0 / 4 && x.u <= m0 * 4; });
    // how fast a sale's weight fades follows how fast the item sells (Dec 2 2026): half weight after 8 hours on a busy
    // item, but never faster than half the age of its 5th newest sale, so on a slow seller the last five sales speak
    // together and the newest one or two don't decide alone (Yellow Pierre Shoes read 39.8K off two sales, the rest 20K)
    var ts = S.map(function (x) { return x.t; }).sort(function (a, b) { return b - a; }), half = ts.length >= 5 && now - ts[4] <= DAYms ? 8 * H : Math.max(8 * H, (now - ts[Math.min(4, ts.length - 1)]) / 2);   // 5+ sales in the last day: busy, 8 hours
    var w = S.map(function (x) { return [x.u, Math.pow(0.5, (now - x.t) / half), String(x.s || "").toLowerCase()]; }).sort(function (a, b) { return a[0] - b[0]; });
    // one sale never sets the price (Dec 2 2026): with a few sales a day, the newest one alone outweighed all the others
    // (Blue Snail Shell read 149 from a single sale while 25 others sold near 50; a Return Scroll read 3,000 against 999).
    // No sale counts for more than 30% of the weight, so it takes agreement between sales to move the price.
    for (var cap = 0; cap < 4; cap++) { var tw = 0; w.forEach(function (p) { tw += p[1]; }); var mx = tw * 0.3, cut = false; w.forEach(function (p) { if (p[1] > mx) { p[1] = mx; cut = true; } }); if (!cut) break; }
    // PROTECTION 1 (Cycle 8, proposed; needs the owner's approval before release): no one seller counts for more than SELLER_CAP of the weight, however
    // many sales they report, so a price moves only when several different sellers agree. A seller over the cap has
    // all their sales scaled down together; nothing is thrown away. With few sellers this ends at equal shares.
    var SELLER_CAP = 0.2;
    for (var cap2 = 0; cap2 < 8; cap2++) {
      var tw2 = 0, bys = {}; w.forEach(function (p) { tw2 += p[1]; bys[p[2]] = (bys[p[2]] || 0) + p[1]; });
      var ns = Object.keys(bys).length, mx2 = tw2 * Math.max(SELLER_CAP, 1 / ns), cut2 = false;
      w.forEach(function (p) { if (bys[p[2]] > mx2 * 1.0001) { p[1] = p[1] * mx2 / bys[p[2]]; cut2 = true; } });
      if (!cut2) break;
    }
    out.sellers = Object.keys(w.reduce(function (o, p) { o[p[2]] = 1; return o; }, {})).length;
    var tot = 0, acc = 0, sf = w.length ? w[0][0] : m0; w.forEach(function (p) { tot += p[1]; });
    for (var j = 0; j < w.length; j++) { acc += w[j][1]; if (acc >= tot / 2) { sf = w[j][0]; break; } }
    // PROTECTION 2 (Cycle 8, proposed; needs the owner's approval before release): a fast move needs several sellers behind it. The steady price is the
    // middle of one vote per seller over 3 days. When the recent-weighted price sits more than 25% away from it, the
    // move is taken only if MIN_SUPPORT different sellers sold on that side in the last day; otherwise the steady price
    // is shown and the move is marked (out.moving) so the page can say "recent sales at X, not yet confirmed".
    var MIN_SUPPORT = 6, bySel = {};
    S.forEach(function (x) { if (now - x.t > 3 * DAYms) return; var k = String(x.s || "").toLowerCase(); (bySel[k] || (bySel[k] = [])).push(x.u); });
    var votes = Object.keys(bySel).map(function (k) { return median(bySel[k]); });
    if (votes.length >= 3) {
      var m3 = median(votes);
      if (Math.abs(sf - m3) > 0.25 * m3) {
        var up = sf > m3, sup = {};
        S.forEach(function (x) { if (now - x.t <= DAYms && (up ? x.u > m3 * 1.25 : x.u < m3 * 0.75)) sup[String(x.s || "").toLowerCase()] = 1; });
        var nsup = Object.keys(sup).length;
        if (nsup < MIN_SUPPORT) { out.moving = { to: sf, sellers: nsup }; sf = m3; }
      }
    }
    // the same weights give the range most recent sales fell in (a quarter of the weight under, a quarter over)
    var wq = function (f) { var a2 = 0; for (var j2 = 0; j2 < w.length; j2++) { a2 += w[j2][1]; if (a2 >= tot * f) return w[j2][0]; } return w.length ? w[w.length - 1][0] : m0; };
    out.q1 = wq(0.25); out.q3 = wq(0.75);
    var by = {}; A.forEach(function (x) { if (x.u < sf / 4 || x.u > sf * 4) return; var sl = String(x.s).toLowerCase(); if (!(sl in by) || x.u < by[sl]) by[sl] = x.u; });
    var v = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return a - b; });
    var recent = S.filter(function (x) { return now - x.t <= 6 * H; }).map(function (x) { return x.u; });
    out.capped = false; out.raised = false;
    if (v.length >= 3 && v[2] < sf * 0.9) { sf = Math.max(v[2], sf * 0.75); out.capped = true; }
    // (3 sales, not 2: Shield Accuracy 10% read 6,000 off one shop and two sales, one of them a 9,999 outlier, while it sold at 4,000; Dec 2 2026)
    else if (v.length && v[0] > sf * 1.05 && recent.length >= 3 && median(recent) > sf) { sf = Math.min(v[0], median(recent)); out.raised = true; }
    out.sf = sf;
    out.la = v.length ? Math.max(sf * 0.95, Math.min(sf, v[0] - (v[0] >= 1000 ? 1 : 0))) : sf;
    out.gb = sf * 0.75;
    out.cheap = v.length ? v[0] : null; out.shops = v.length;
    var day = S.filter(function (x) { return now - x.t <= DAYms; }).map(function (x) { return x.u; });
    var before = S.filter(function (x) { return now - x.t > DAYms && now - x.t <= 3 * DAYms; }).map(function (x) { return x.u; });
    out.dir = day.length >= 3 && before.length >= 3 ? (median(day) > median(before) * 1.05 ? "up" : median(day) < median(before) * 0.95 ? "down" : "steady") : null;
    var who = {}; S.forEach(function (x) { if (x.who) who[String(x.who).toLowerCase()] = 1; }); out.scanners = Object.keys(who).length;
    out.newest = S.length ? Math.max.apply(null, S.map(function (x) { return x.t; })) : null;
    out.d1 = S.filter(function (x) { return now - x.t <= DAYms; }).length; out.d3 = S.filter(function (x) { return now - x.t <= 3 * DAYms; }).length;
    return out;
  }
  function median(a) { if (!a.length) return 0; a = a.slice().sort(function (x, y) { return x - y; }); var m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
  // chat asks that agree with each other: with 3 or more, any 3x off their median goes; two that are 3x apart say nothing
  function chatAsks(a) {
    if (a.length < 2) return a;
    var m = median(a.map(function (x) { return x.u; }));
    if (a.length === 2) return Math.max(a[0].u, a[1].u) > 3 * Math.min(a[0].u, a[1].u) ? [] : a;
    return a.filter(function (x) { return x.u <= m * 3 && x.u >= m / 3; });
  }
  function quant(a, q) { if (!a.length) return 0; a = a.slice().sort(function (x, y) { return x - y; }); var i = (a.length - 1) * q, lo = Math.floor(i); return a[lo] + (a[Math.min(lo + 1, a.length - 1)] - a[lo]) * (i - lo); }
  // Older watcher versions saved half-read map names like "ee Market <1> p" for Free Market 1.
  var frCache = {};
  function fixRoom(r) { if (!r) return r; var c = frCache[r]; if (c === undefined) c = frCache[r] = fixRoom0(r); return c; }
  // maps outside the Free Market, as the game spells them: shops go up in hunting maps and towns too
  var MAPSET = {};
  function isMap(r) { return !!(r && MAPSET[r]); }
  function fixRoom0(r) {
    if (!r || /^FM(\d{1,2}| Entrance)?$/.test(r) || r === "chat" || isMap(r)) return r;
    // shops only open in Free Market rooms: a title read as something else ("Khe 2 tated") keeps its room number
    if (!/(fr)?e\s*e?\s*mark|m[ae]rk[ae]t|mar?k[ae]t/i.test(r)) { var lone = String(r).match(/(^|\D)(\d{1,2})(?!\d)/g) || []; return lone.length === 1 && +lone[0].replace(/\D/g, "") >= 1 && +lone[0].replace(/\D/g, "") <= 40 ? "FM" + (+lone[0].replace(/\D/g, "")) : "FM"; }
    if (/entr/i.test(r)) return "FM Entrance";
    var m = /<\s*(\d{1,2})/.exec(r) || /(\d{1,2})\D{0,3}$/.exec(r);
    return m && +m[1] >= 1 && +m[1] <= 30 ? "FM" + (+m[1]) : "FM";
  }
  // Misread scroll names ("Statt Magic Attack Scroll") snap to the real scroll from the item list.
  var SB = null, SBC = {};
  function snapScroll(n) {
    if (SBC[n] != null) return SBC[n];
    var m = /^(.*Scroll)(: (Lesser|Intermediate|Greater|Superior))?$/.exec(n);
    if (!m || dbRow(n) || !DBN) return n;
    if (!SB) { SB = {}; Object.keys(DB).forEach(function (k) { var t = /^(.*scroll): (lesser|intermediate|greater|superior)$/.exec(k); if (t) SB[t[1].replace(/[^a-z0-9]/g, "")] = DB[k][0].replace(/: \w+$/, ""); }); }
    var key = m[1].toLowerCase().replace(/[^a-z0-9]/g, ""), best = "", bd = 99, second = 99;
    if (SB[key]) best = SB[key], bd = 0;
    else Object.keys(SB).forEach(function (k) { var d = lev(key, k, 4); if (d < bd) { second = bd; bd = d; best = SB[k]; } else if (d < second) second = d; });
    var out = best && (bd === 0 || (bd <= 3 && second > bd)) ? best + (m[2] || "") : n;
    SBC[n] = out; return out;
  }
  function roomLabel(r) { if (!r) return ""; var m = /^FM(\d+)$/.exec(r); return m ? "Free Market " + m[1] : r === "chat" ? "trade chat" : r; }
  // from a "Price by ATT" row to the newest listing with that roll: switch to the list that holds it,
  // scroll it into view and flash it, so the shop it sits in is one look away
  function jumpToStat(i, v, newest, ks) {
    if (!newest) return;
    var inBuy = !newest.so && Date.now() - newest.t < DAY;
    state.list = inBuy ? "buy" : "sales"; renderItem();
    var ls = $("side").querySelector(inBuy ? ".lbuy" : ".lsales");
    var li = ls && Array.prototype.filter.call(ls.querySelectorAll(".li[data-sv]"), function (x) { return x.dataset.sv === String(v); })[0];
    if (li) { li.scrollIntoView({ block: "center", behavior: "smooth" }); li.classList.add("hit"); setTimeout(function () { li.classList.remove("hit"); }, 1800); }
    // and say where the newest one with this roll was, whether or not it is in the list
    var sec = $("side").querySelector(".pbs"); if (!sec) return;
    var note = sec.querySelector(".jumpnote") || sec.appendChild(el("p", "jumpnote"));
    note.textContent = ""; note.appendChild(el("b", null, (ks === "SUCCESS" ? v + "%" : ks + " " + v) + ": "));
    note.appendChild(document.createTextNode((newest.so ? "sold by " : "asked by ") + swho(newest, "someone") + (where(newest) ? " · " + where(newest) : "") + " · " + ago(pubT(newest)) + " · "));
    note.appendChild(money(newest.u));
    if (newest.stream) { note.appendChild(document.createTextNode(" · seen on ")); note.appendChild(streamLink(newest)); }
    if (!li) note.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  function jumpToGrade(i, g, newest, ks, base, lab) {
    if (!newest) return;
    var inBuy = !newest.so && !newest.chat && Date.now() - newest.t < DAY;
    state.list = inBuy ? "buy" : "sales"; renderItem();
    var ls = $("side").querySelector(inBuy ? ".lbuy" : ".lsales");
    var li = ls && Array.prototype.filter.call(ls.querySelectorAll(".li[data-g]"), function (x) { return x.dataset.g === String(g); })[0];
    if (li) { li.scrollIntoView({ block: "center", behavior: "smooth" }); li.classList.add("hit"); setTimeout(function () { li.classList.remove("hit"); }, 1800); }
    var sec = $("side").querySelector(".rollbox"); if (!sec) return;
    var note = sec.querySelector(".jumpnote") || sec.appendChild(el("p", "jumpnote"));
    var label = lab || (base != null ? ks + " " + (base + g) : (g === 0 ? "Average roll" : (g > 0 ? "+" : "") + g));
    note.textContent = ""; note.appendChild(el("b", null, label + ": "));
    note.appendChild(document.createTextNode((newest.chat ? "posted by " : newest.so ? "sold by " : "asked by ") + swho(newest, "someone") + (where(newest) ? " · " + where(newest) : "") + " · " + ago(pubT(newest)) + " · "));
    note.appendChild(money(newest.u));
    if (newest.stream) { note.appendChild(document.createTextNode(" · seen on ")); note.appendChild(streamLink(newest)); }
    if (!li) note.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  function where(l) { return [l.c ? "CH " + l.c + (l.ci ? " (likely)" : "") : "", roomLabel(l.r) + (l.r && l.ri ? " (likely)" : "")].filter(Boolean).join(", "); }
  // Where to buy: where to walk to, in plain words; says so when the room hasn't been seen yet
  function placed(l) { return !l.chat && !!l.c && !l.ci && /^FM\d+$/.test(l.r || ""); }
  // Where to buy order: full location first, then channel only, then nothing read; chat posts last
  function listRank(l) { return l.chat ? 3 : placed(l) ? 0 : l.c && !l.ci ? 1 : 2; }
  // a stream seller the reader couldn't confirm: never shown as a name (a misread name sends buyers to the wrong
  // player); the broadcast link lets them read it off the video themselves
  // The saved board writes "?" for such a name
  function sname(l) { return l.ns || l.nu || l.s === "?" ? "name not read" : l.s; }
  // the same inside a sentence, on screen or read aloud: other words stand in for the name
  function swho(l, other) { return sname(l) === l.s ? l.s : other; }
  // what tells two rows apart in the page itself: an unsure name isn't written there either
  function sid(l) { return sname(l) === l.s ? l.s : sumOf(l.s); }
  function sellerEl(l, tag, cls) {
    if (sname(l) !== l.s && !l.stream) { var u = el("span", "unk", "name not read"); u.title = l.nu ? "This shop was read under two different names. Check the name at the shop." : "The name wasn't read for certain. Check it " + (l.chat ? "in the chat." : "at the shop."); return u; }
    if (sname(l) === l.s) { var sb = el(tag || "b", cls || null, l.s); var st = shopTip(l); if (st) sb.title = st; return sb; }
    var w = el("span", "unk"); w.appendChild(document.createTextNode("name not read · ")); var a = streamLink(l); a.textContent = "see it on " + a.textContent; w.appendChild(a); return w;
  }
  // the shop's title and spot on the map, when the scanner sent them (partner feed: store_name, x, y)
  function shopTip(l) { return [l.sh ? "Shop: " + l.sh : "", typeof l.sx === "number" ? "at x " + l.sx + ", y " + l.sy : ""].filter(Boolean).join(" · "); }
  function megaWord(l) { return l.mg === "sm" ? "smega" : l.mg === "im" ? "item megaphone" : l.mg === "m" ? "megaphone" : "chat"; }
  function buyWhere(l) {
    if (l.chat) return (sname(l) === l.s ? "whisper them, posted " : "posted ") + (l.mg ? "by " + megaWord(l) + (l.c ? " from CH " + l.c : "") : "in chat") + (l.sn > 1 ? " · seen by " + l.sn + " readers" : "") + (sname(l) === l.s ? "" : " (the name is in the chat)");
    var room = /^FM\d+$/.test(l.r || "") || l.r === "FM Entrance" || isMap(l.r) ? roomLabel(l.r) + (l.ri ? " (likely)" : "") : "";
    var ch = l.c ? "CH " + l.c + (l.ci ? " (likely)" : "") : "";
    var warn = "";
    var shop = l.sh ? " · \u201c" + l.sh + "\u201d" : "";
    if (!ch && !room) return "location not read" + shop + warn;
    return [ch || "channel not read", room || "room not read"].join(", ") + shop + warn;
  }
  function hue(s) { var h = 0; for (var k = 0; k < s.length; k++) h = (h * 31 + s.charCodeAt(k)) % 360; return h; }
  function avatar(name, cls) { var a = el("span", "av" + (cls ? " " + cls : ""), (name || "?").replace(/[^A-Za-z0-9]/g, "").charAt(0).toUpperCase() || "?"); a.style.background = "hsl(" + hue(name || "") + " 55% 48%)"; a.setAttribute("aria-hidden", "true"); return a; }

  // ---------- the public item list: icons, classes, levels, and a dictionary for tidying names
  // Dec 9 2026 update (v3.0.0): name, level, kind, stats. Attack and defense from Nexon's notes (news 49578); slots,
  // speed and the snowboards from the v3.0.0 client. Same rows as tools/gamepatch.json "equipment".
  var PATCH_ITEMS = [["Manhole Cover", 30, "Equip:Shield", { WDEF: 56, SLOTS: 7 }], ["Kaiser", 45, "Equip:One-Handed Axe", { ATT: 65, SLOTS: 7, ASPD: 5 }],
    ["Iron Truncheon", 45, "Equip:One-Handed Blunt Weapon", { ATT: 64, SLOTS: 7, ASPD: 5 }], ["Bardiche", 45, "Equip:Two-Handed Axe", { ATT: 65, SLOTS: 7, ASPD: 5 }],
    ["Spiked Mace", 45, "Equip:Two-Handed Blunt", { ATT: 67, SLOTS: 7, ASPD: 6 }], ["Heavenpiercer", 45, "Equip:Spear", { ATT: 67, SLOTS: 7, ASPD: 7 }], ["Ascetic Path", 45, "Equip:Pole Arm", { ATT: 70, SLOTS: 7, ASPD: 8 }],
    ["Sky Snowboard", 0, "Equip:Pole Arm", { ATT: 18 }], ["Aqua Snowboard", 12, "Equip:Pole Arm", { ATT: 30 }], ["Silver Snowboard", 24, "Equip:Pole Arm", { ATT: 42 }]];
  var DB = {}, DBB = {}, DBK = [], DBN = 0, tieredCache = {};   // DBN: how many names the list holds, so hot paths never count the keys
  // what an NPC shop pays for the item (from the game data); a listing below this is money left on the table
  var VEND = {}, NPCID = {};
  // What an NPC shop pays for one of this item, by its game id. 0, and then nothing is shown, when the list holds none,
  // or only the 1 meso it writes for items the game's files give no price for, or when another item of the same name has
  // a different price: which of the two a shop is selling isn't certain (Blue Moon is a top and a pair of earrings).
  function npcPays(id, name) {
    var v = NPCID[id]; if (!(v > 1)) return 0;
    return (DBIDS[String(name).toLowerCase()] || []).some(function (o) { return NPCID[o] > 1 && NPCID[o] !== v; }) ? 0 : v;
  }
  // The lowest that is certain for a name when nobody can tell which of its items it is, 0 when one of them has no price.
  function vendorLow(name) {
    var ids = DBIDS[String(name).toLowerCase()] || [], low = ids.length ? Infinity : 0;
    ids.forEach(function (o) { low = Math.min(low, NPCID[o] > 1 ? NPCID[o] : 0); });
    return low;
  }
  // the 1 meso the list writes for items without a price is no price here either
  function vendor(name) { var v = VEND[String(name).toLowerCase()]; return v > 1 ? v : 0; }
  var NPC_FLOOR = 0.5;
  // Cash Shop prices in NX (data/nx_prices.json, from Nexon's shop update). With the typical meso sale of the same
  // items this gives the going rate: how many mesos a thousand NX fetches on the Free Market.
  var NX = {}, NXRATE = 0;
  function nxOf(name) { return NX[String(name).toLowerCase()] || 0; }
  fetch("data/nx_prices.json").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j && j.prices) { Object.keys(j.prices).forEach(function (k) { NX[k.toLowerCase()] = j.prices[k]; }); nxRate(); } }).catch(function () {});
  function nxRate() {
    if (!D || !D.list) return NXRATE;
    var pts = [];
    D.list.forEach(function (i) { var nx = nxOf(i.item); if (!nx || !i.typ || i.kind !== "sale" || (i.salesN || 0) < 3 || nx < 1000) return; pts.push([i.typ / nx, i.salesN]); });
    if (!pts.length) return NXRATE;
    pts.sort(function (a, b) { return a[0] - b[0]; }); var tot = pts.reduce(function (t, x) { return t + x[1]; }, 0), run = 0, med = pts[0][0];
    for (var k = 0; k < pts.length; k++) { run += pts[k][1]; if (run >= tot / 2) { med = pts[k][0]; break; } }
    NXRATE = med; var lab = $("nxlab"); if (lab) rich(lab, "1,000 NX sells for about " + M(Math.round(med * 1000)) + ", from " + pts.length + " Cash Shop items");
    return med;
  }
  function dbRow(name) { return DB[String(name).toLowerCase()] || null; }
  // Two equips with one name in the game data, told apart only by their stats. The one players actually trade decides
  // the name's base: Blue Moon is a top (WDEF 56, LUK 3, MP 20, 7 slots) in 62 of 71 hovered listings and the earrings
  // (MDEF 33, AVOID 3, 5 slots) in 9. With the earrings first in the data, every top's 7 slots read as impossible and
  // was set aside (Nov 29 2026). Copies that read like the other item are set aside as another item's popup.
  var SAMENAME = { "blue moon": "Equip:Top" }, SAMEALT = {};
  // a read that carries more of the other item's base stats than this one's is the other item
  function otherItem(name, x) {
    var k = String(name).toLowerCase(), alt = SAMEALT[k], me = DB[k]; if (!alt || !me || !x) return false;
    var fit = function (r) { var b = (r && r[7]) || {}, n = 0; Object.keys(b).forEach(function (s0) { if (s0 !== "SLOTS" && x[s0] != null) n++; }); return n; };
    var mine = fit(me); return alt.some(function (r) { return r !== me && fit(r) > mine; });
  }
  var DBIDS = {};   // every game id under a name: two items can share one, and only one of them may have an icon
  var T0 = { rows: 0, live: 0 };   // startup timing, readable as FM_T0 in the console
  // ---------- the finished board, built on the server: a first visit shows live listings without building anything
  // The pump runs this same page on the server, calls fmSnap(), and the Worker serves the result at /data/snap.
  var SNAP_DROP = { raw: 1, sk: 1, xt: 1, tl: 1, tx: 1, t0: 1 }, ENG_DROP = { raw: 1, sk: 1, xt: 1, xbad: 1, t0: 1 };   // only the build itself reads these
  // Listings are stored by column: text values point into a per-column word list, true/false become 1/0, and
  // times are seconds after the newest. Per-item listing lists keep the last 3 days plus anything with stats
  // (the counts and prices on each item were worked out from everything); the board-wide lists stay whole.
  // full: the club engine's copy (see fmengine.js) keeps every field, every listing and fresh deals; it is handed
  // over as an object, never as text, so nothing is parsed twice
  var HOLDN = {};
  function heldL(l, now) { return !!l && heldBy(D.byName[l.i], l, now); }
  // The public board is built without the listings still inside the members' 10-minute head start (Dec 15 2026).
  // Leaving them out of the lists was not enough: the cheapest-shop figure, List at, today's price and the counts on
  // each item were worked out from every listing, so a held deal's price sat in the public board file. The pump
  // calls this once, after it has saved the members' own summary. It rebuilds the board from the scans without
  // those rows, and everything the pump reads afterwards (the board file, card slices, cheapest equips, the public
  // prices, hover nudges, spellings) comes from a board that never saw them. Returns how many listings were left
  // out; 0 means nothing was held and nothing was rebuilt. Only the pump's own page can run it.
  window.fmGoPublic = function () {
    if (!PUMP_BUILD || !D || D.preview || D.snap) return -1;
    var total = 0;
    HOLDN = {};
    var day = Date.now() - DAY; D.L.forEach(function (l) { var a = String(l.raw || "").toLowerCase(), b = String(l.i).toLowerCase(); if (!l.so && l.t > day && a && a !== b) HOLDN[a] = b; });
    // a second pass catches a listing whose name the build tidied differently from its scan row; three is a hard stop
    for (var pass = 0; pass < 3; pass++) {
      var now = Date.now(), keys = {}, n = 0;
      D.L.forEach(function (l) { if (heldL(l, now)) { var sl = String(l.s).toLowerCase(); keys[sl + "|" + l.i + "|" + l.p] = 1; keys[sl + "|raw:" + l.raw + "|" + l.p] = 1; n++; } });
      if (!n) break;
      total += n; HNOTES = holdNotes(); HMADE = true;
      var young = now - MAX_S * 1000, gone = {}, kept = {};
      // every look at a held listing goes, however old: one that was up at this price before it became a deal, too. So does a
      // copy the same seller sold at that price, because it would name the one still held
      scans = scans.map(function (s) {
        if (!Array.isArray(s.rows)) return s;
        var st = Date.parse(s.at), chat = /chat/.test(s.src || "");
        var rows = s.rows.filter(function (r) {
          if (!r) return false;
          var sl = String(r.s).toLowerCase(), name = snapScroll(canon(r.i).n), t = r.t ? r.t * 1000 : st;
          if (chat && CHATFIX[sl + "|" + name + "|" + r.p]) name = CHATFIX[sl + "|" + name + "|" + r.p];
          if (r.k !== "b" && (keys[sl + "|" + name + "|" + r.p] || keys[sl + "|raw:" + r.i + "|" + r.p]) && (!r.so || t > young)) {
            if (t <= young && !r.so) HOLDOLD[r.s0 || r.s] = 1;
            gone[r.i] = 1; return false;
          }
          kept[r.i] = 1; return true;
        });
        return rows.length === s.rows.length ? s : Object.assign({}, s, { rows: rows });
      });
      // a spelling only a held row carried is not public yet either
      Object.keys(gone).forEach(function (k) { if (!kept[k]) { delete CN[k]; if (CNC.cl) delete CNC.cl[k]; if (CNC.out) delete CNC.out[k]; } });
      D = build(); SIDX = null; DIRTY = false;
    }
    return total;
  };
  // the summary the pump saves (saveSummary) as an object, for the public copy made after fmGoPublic
  window.fmSummaryNow = function () { return PUMP_BUILD && D && !D.preview && D.list.length ? summaryOf() : null; };
  function snapEncode(full, asObj) {
    if (!D || D.preview || D.snap) return null;
    // every equip's grades go out with the board, so browsers never have to work them out (see ladLater)
    D.list.forEach(function (i) { if (i.equip) { var L = ladderOf(i); i.ltop = L && L.top && L.top.basis === "sold" ? L.top : null; } });
    var isL = new Set(D.L), idx = new Map(), n = 0, cols = {}, words = {}, wix = {}, now = Date.now(), T = D.latest || now;
    function put(k, v) {
      if ((full ? ENG_DROP : SNAP_DROP)[k] || v === undefined || v === null || v === false || v === "") return;
      // the scroll-split memo (x._ss) is rebuilt on demand by scrollSplit; sending it made the board too big to upload
      if (k === "x" && !full && typeof v === "object" && v._ss) { v = Object.assign({}, v); delete v._ss; }
      var c = cols[k] || (cols[k] = []);
      if (typeof v === "string") { var w = words[k] || (words[k] = []), m = wix[k] || (wix[k] = {}); if (m[v] == null) { m[v] = w.length; w.push(v); } c[n] = m[v] + 1; }
      else if (v === true) c[n] = 1;
      else if (k === "t" && typeof v === "number") c[n] = Math.round((T - v) / 1000);
      else c[n] = v;
    }
    function lref(l) {
      if (idx.has(l)) return idx.get(l);
      Object.keys(l).forEach(function (k) { put(k, l[k]); });
      idx.set(l, n); return n++;
    }
    var keep = function (l) { return full || l.x || T - l.t <= 3 * DAY || (l.b && T - l.t <= OFFER_KEEP); };
    // a fresh deal stays out of the public copy for its first 10 minutes, the same hold the page applies
    var held = function (l) { return !full && heldL(l, now); };
    function enc(v, top) {
      if (v && typeof v === "object") {
        if (isL.has(v)) return held(v) ? null : { "@": lref(v) };
        if (Array.isArray(v)) {
          var a = v; if (a.length && isL.has(a[0])) a = a.filter(function (l) { return !held(l) && (top || keep(l)); });
          // a wrapper around a held listing ({l: listing, g: roll}) is left out whole, not sent with an empty listing
          return a.filter(function (x) { return !(x && typeof x === "object" && !Array.isArray(x) && x.l && isL.has(x.l) && held(x.l)); }).map(function (x) { return enc(x); });
        }
        var o = {}; Object.keys(v).forEach(function (k) { if (k === "v2k") return; o[k] = enc(v[k]); });   // v2k: the build's own notes for pricing equips, never sent
        if (Array.isArray(v.asks) && typeof v.item === "string") o.asksN = v.asks.length;   // the card's count is of every listing
        return o;
      }
      return v;
    }
    var out = {}; Object.keys(D).forEach(function (k) { if (k !== "L" && k !== "byName" && k !== "_scanT") out[k] = enc(D[k], true); });
    out.scanAt = scanLast();   // when a shop was last scanned: the rows go out without the mark of those whose own time is missing (livePill)
    Object.keys(cols).forEach(function (k) { var c = cols[k]; for (var i = 0; i < n; i++) if (c[i] === undefined) c[i] = 0; });
    // a column that is mostly empty is sent as the rows that have a value: gaps between them, then the values
    Object.keys(cols).forEach(function (k) {
      var c = cols[k], nz = 0, i; for (i = 0; i < n; i++) if (c[i] !== 0) nz++;
      if (nz > n * 0.3) return;
      var gi = [], gv = [], last = -1; for (i = 0; i < n; i++) if (c[i] !== 0) { gi.push(i - last); gv.push(c[i]); last = i; }
      cols[k] = { g: gi, v: gv };
    });
    var kinds = {}; Object.keys(cols).forEach(function (k) { kinds[k] = words[k] ? "w" : k === "t" ? "t" : "v"; });
    var o = { v: 3, at: now, T: T, n: n, cols: cols, words: words, kinds: kinds, D: out };
    return asObj ? o : JSON.stringify(o);
  }
  window.fmSnap = function () { return snapEncode(false); }; window.fmD = function () { return D; }; window.fmLink = function () { return LHL && { stage: LHL.stage, ready: LHL.ready, at: LHL.at }; }; window.fmSnapDec = function (j) { return snapDecode(j); };
  function snapStamp(i) { return (i.buy || []).length + "|" + i.sales.length + "|snap"; }
  // The parts of an item that came as text (snapWorkerMain): each is unpacked the first time something reads it, and is an
  // ordinary value from then on. Writing one before it was read simply replaces it. The three pairs are shared by every
  // item and read their text from the item itself.
  var LAZY = {};
  ["_lad", "rolls", "all"].forEach(function (k) {
    var put = function (o, v) { Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true }); };
    LAZY[k] = {
      enumerable: true, configurable: true,
      get: function () {
        var z = this._z, v = z.dec(JSON.parse(z[k])); z[k] = null;
        if (k === "rolls") v = v.filter(function (r) { return r && r.l; }); else if (k === "_lad") v.at = z.at;
        put(this, v); return v;
      },
      set: function (v) { this._z[k] = null; put(this, v); }
    };
  });
  function snapLazy(i, dec) {
    var z = i._z; z.dec = dec; z.at = Array.isArray(i.sales) ? snapStamp(i) : undefined;
    Object.defineProperty(i, "_z", { enumerable: false });
    for (var k in LAZY) if (z[k]) Object.defineProperty(i, k, LAZY[k]);
  }
  // the server's grades for this item are still packed and still fit it: its top grade (ltop) came with the board
  function ladPacked(i) { return !!(i._z && i._z._lad && i._z.at === snapStamp(i)); }
  // Decoding a board makes a hundred thousand listing objects. It runs in slices with a breath between them
  // (snapDecodeAsync), so the page keeps scrolling and clicking while a new board comes in; snapDecode runs it in one go.
  var BOOLK = /^(so|b|chat|stream|tl|scaled|pricey|unreadHi|spot|ci)$/;
  function* snapDecodeGen(j) {
    if (!j || (j.v !== 2 && j.v !== 3) || !j.cols || !j.D) return null;
    var n = j.n, T = j.T, L = new Array(n), i, STEP = 25000;
    for (i = 0; i < n; i++) { L[i] = {}; if (i % STEP === STEP - 1) yield; }
    var keys = Object.keys(j.cols);
    for (var ki = 0; ki < keys.length; ki++) {
      var k = keys[ki], c = j.cols[k], kind = j.kinds[k], w = j.words[k], v, bool = BOOLK.test(k);
      if (c && c.g) {   // sparse: only the rows with a value
        var gi = c.g, gv = c.v, at = -1;
        for (var q = 0; q < gi.length; q++) { at += gi[q]; v = gv[q]; L[at][k] = kind === "w" ? w[v - 1] : kind === "t" ? T - v * 1000 : bool && v === 1 ? true : v; }
        if (gi.length > 4000) yield;
        continue;
      }
      for (var a = 0; a < n; a += STEP) {
        var e = Math.min(n, a + STEP);
        if (kind === "w") { for (i = a; i < e; i++) { v = c[i]; if (v) L[i][k] = w[v - 1]; } }
        else if (kind === "t") { for (i = a; i < e; i++) L[i][k] = T - c[i] * 1000; }
        else if (bool) { for (i = a; i < e; i++) { v = c[i]; if (v !== 0) L[i][k] = v === 1 ? true : v; } }
        else { for (i = a; i < e; i++) { v = c[i]; if (v !== 0) L[i][k] = v; } }
        yield;
      }
    }
    for (i = 0; i < n; i++) {
      var l = L[i]; if (l.x === undefined) l.x = null; if (l.so === undefined) l.so = false; if (l.b === undefined) l.b = false; if (l.chat === undefined) l.chat = false; if (l.stream === undefined) l.stream = false;
      if (l.n === undefined) l.n = 0; if (l.c === undefined) l.c = 0; if (l.q === undefined) l.q = 1;
      if (i % STEP === STEP - 1) yield;
    }
    function dec(v) {
      if (v && typeof v === "object") {
        if (!Array.isArray(v) && v["@"] != null && Object.keys(v).length === 1) return L[v["@"]];
        if (v["@@"]) { var ns = v["@@"], ls = new Array(ns.length); for (var ri = 0; ri < ns.length; ri++) ls[ri] = L[ns[ri]]; return ls; }   // row numbers (snapWorkerMain)
        if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) v[i] = dec(v[i]); return v; }
        for (var kk in v) v[kk] = dec(v[kk]); return v;
      }
      return v;
    }
    var D0 = j.D, top = Object.keys(D0);
    for (var t = 0; t < top.length; t++) {
      var tk = top[t];
      if (tk === "list" && Array.isArray(D0.list)) { for (var li = 0; li < D0.list.length; li++) { D0.list[li] = dec(D0.list[li]); if (li % 150 === 149) yield; } }
      else { D0[tk] = dec(D0[tk]); yield; }
    }
    var d = D0; d.L = L; d.byName = {}; d.list.forEach(function (i) { d.byName[i.item] = i; if (i.bestL && !i.bestAt) i.bestAt = j.at;   /* a board built before Dec 15 2026 carries no pick clock: its own build time stands in */ if (!i.bestL && Array.isArray(i.buy) && i.buy.length) heldPick(i, j.at); if (i._z) { snapLazy(i, dec); return; } if (Array.isArray(i.rolls)) i.rolls = i.rolls.filter(function (r) { return r && r.l; }); if (i._lad && typeof i._lad === "object" && Array.isArray(i.sales)) i._lad.at = snapStamp(i); }); d.snap = true; d.snapAt = j.at;
    applyMarks(d);
    return d;
  }
  function snapDecode(j) { var g = snapDecodeGen(j), r; do { r = g.next(); } while (!r.done); return r.value; }
  function snapDecodeAsync(j) {
    return new Promise(function (ok) {
      var g; try { g = snapDecodeGen(j); } catch (e) { ok(null); return; }
      (function step() {
        var end = performance.now() + 12, r;
        try { do { r = g.next(); } while (!r.done && performance.now() < end); } catch (e) { ok(null); return; }
        if (r.done) setTimeout(function () { ok(r.value); }, 0); else setTimeout(step, 0);   // the drawing that follows gets a turn of its own
      })();
    });
  }
  // The server's board is about 24 MB of JSON. Parsing it on the page froze desktops for over half a second and phones
  // for seconds, so a small helper worker downloads and parses it, then hands it over in pieces: number columns as
  // typed arrays (moved, not copied) and the rest in small batches, each unpacked as its own short task.
  function snapWorkerMain() {
    self.onmessage = function (e) {
      var url = e.data;
      fetch(url, { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (!j || !j.cols || !j.D) { postMessage({ end: 1, none: 1 }); return; }
        var isNum = function (a) { if (!Array.isArray(a)) return false; for (var i = 0; i < a.length; i++) if (typeof a[i] !== "number") return false; return true; };
        var parts = function (tag, k, a, size, extra) {
          for (var o = 0; o < a.length; o += size) postMessage(Object.assign({ tag: tag, k: k, o: o, a: a.slice(o, o + size), len: a.length }, extra || {}));
          if (!a.length) postMessage(Object.assign({ tag: tag, k: k, o: 0, a: [], len: 0 }, extra || {}));
        };
        postMessage({ head: { v: j.v, at: j.at, T: j.T, n: j.n, words: j.words, kinds: j.kinds, cols: Object.keys(j.cols), D: Object.keys(j.D) } });
        Object.keys(j.cols).forEach(function (k) {
          var c = j.cols[k];
          if (c && c.g) {
            var g = isNum(c.g) ? new Float64Array(c.g) : null, v = isNum(c.v) ? new Float64Array(c.v) : null, tr = [];
            if (g) tr.push(g.buffer); if (v) tr.push(v.buffer);
            postMessage({ tag: "sp", k: k, g: g || c.g, v: v, len: c.v.length }, tr);
            if (!v) parts("spv", k, c.v, 2000);
          } else if (isNum(c)) { var t = new Float64Array(c); postMessage({ tag: "col", k: k, t: t }, [t.buffer]); }
          else parts("colp", k, c, 2000);
        });
        // a list of listings came as one small object per listing ({"@": row}); as plain row numbers it crosses, and is
        // looked up instead
        var isRef = function (x) { return x && typeof x["@"] === "number"; };
        var refs = function (v) {
          if (!v || typeof v !== "object") return v;
          if (Array.isArray(v)) {
            if (v.length && v.every(isRef)) return { "@@": v.map(function (x) { return x["@"]; }) };
            for (var i = 0; i < v.length; i++) v[i] = refs(v[i]); return v;
          }
          if (!isRef(v)) for (var k in v) v[k] = refs(v[k]);
          return v;
        };
        (j.D.list || []).forEach(refs); if (j.D.sales) j.D.sales = refs(j.D.sales); if (j.D.active) j.D.active = refs(j.D.active);
        // an item's grades, its rolls and its full listing history are two thirds of the board, and only an opened card
        // or a stat search reads them: they cross as text and are unpacked per item, at the first read (snapLazy)
        (j.D.list || []).forEach(function (i) {
          if (!i) return;
          var z = null;
          ["_lad", "rolls", "all"].forEach(function (k) { if (i[k] && typeof i[k] === "object") { (z || (z = {}))[k] = JSON.stringify(i[k]); delete i[k]; } });
          if (z) i._z = z;
        });
        Object.keys(j.D).forEach(function (k) {
          var v = j.D[k];
          if (Array.isArray(v) && v.length > 40) parts("D", k, v, k === "list" ? 30 : 3000);
          else postMessage({ tag: "Dv", k: k, v: v });
        });
        postMessage({ end: 1 });
      }).catch(function () { postMessage({ end: 1, none: 1 }); });
    };
  }
  function snapFetchPlain(url) { return fetch(url, { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
  var SNAPW_URL = null, SNAPW_BROKEN = false;
  function snapFetch(url) {
    // card mode: the page around the card started this download at the click (or while the pointer rested on the
    // item), so the card doesn't wait for its own start-up before asking. An item with no listings or sales yet still
    // gets its card (what it is, where it drops, which quests use it) from an empty board: the Worker answers 404
    // for an item the board has never seen.
    if (CARD) {
      var pre = null; try { pre = window.parent !== window && window.parent.FM_QC_GET ? window.parent.FM_QC_GET(url) : null; } catch (e) {}
      return (pre || Promise.resolve(null)).then(function (t) { try { return t ? JSON.parse(t) : null; } catch (e) { return null; } })
        .then(function (j) { return j || snapFetchPlain(url); })
        .then(function (j) { if (j && j.D) return j; var now = Date.now(); return { v: 3, at: now, T: now, n: 0, cols: {}, words: {}, kinds: {}, D: { list: [], sales: [], active: [], latest: now, who: [], whoAll: [] }, card: CARD }; });
    }
    if (SNAPW_BROKEN || !window.Worker || !window.Blob || !window.URL || !URL.createObjectURL) return snapFetchPlain(url);
    var w;
    try {
      if (!SNAPW_URL) SNAPW_URL = URL.createObjectURL(new Blob(["(" + snapWorkerMain.toString() + ")();"], { type: "text/javascript" }));
      w = new Worker(SNAPW_URL);
    } catch (e) { SNAPW_BROKEN = true; return snapFetchPlain(url); }
    return new Promise(function (ok) {
      var j = null, done = false;
      function fin(v, fallback) {
        if (done) return; done = true; try { w.terminate(); } catch (e) {}
        if (fallback) { SNAPW_BROKEN = true; snapFetchPlain(url).then(ok); } else ok(v);
      }
      function into(arr, m) { if (!arr.length && m.len) arr.length = m.len; for (var i = 0; i < m.a.length; i++) arr[m.o + i] = m.a[i]; }
      w.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); fin(null, true); };
      w.onmessage = function (e) {
        var m = e.data || {};
        try {
          if (m.head) { var h = m.head; j = { v: h.v, at: h.at, T: h.T, n: h.n, words: h.words, kinds: h.kinds, cols: {}, D: {} }; return; }
          if (m.end) { fin(m.none ? null : j); return; }
          if (m.tag === "col") j.cols[m.k] = m.t;
          else if (m.tag === "colp") into(j.cols[m.k] || (j.cols[m.k] = []), m);
          else if (m.tag === "sp") j.cols[m.k] = { g: m.g, v: m.v || new Array(m.len) };
          else if (m.tag === "spv") into(j.cols[m.k].v, m);
          else if (m.tag === "D") into(j.D[m.k] || (j.D[m.k] = []), m);
          else if (m.tag === "Dv") j.D[m.k] = m.v;
        } catch (err) { fin(null, true); }
      };
      w.postMessage(url);
    });
  }
  // each world has its own finished board on the server (Zenith's since Nov 28 2026); a world without one builds here
  function snapUrl(w) { if (CARD) return (window.FM_CARD_API || "https://api.maplefm.gg") + "/data/card?item=" + encodeURIComponent(CARD) + "&w=" + w.toLowerCase(); return "https://api.maplefm.gg/data/snap?w=" + w.toLowerCase(); }
  // First prices first (Dec 25 2026). The small public price file draws the list while the finished board is still
  // coming; the page's head asks for it before this file is even here (index.html). On a slow line the board, the
  // item guide and the spellings then wait for it, four seconds at most, instead of sharing the line with it. How
  // long this file itself took to come in says whether the line is slow; a fast line asks for everything at once.
  // The price job, which makes these files with this same page, never waits and never starts from another world's file.
  var SUM_P = null, FIRST_P = null;
  if (!ENGINE && !CARD && !(PUMP_BUILD && ALTW)) {
    SUM_P = window.__sumP || askSum();
    window.__sumP = null;
    if (!PUMP_BUILD && slowStart()) FIRST_P = Promise.race([SUM_P, new Promise(function (ok) { setTimeout(ok, 4000); })]);
  }
  function askSum() { return fetch(LIVE + "data/summary-" + (ALTW ? WORLD.toLowerCase() + "-" : "") + "public.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
  function slowStart() { try { var e = performance.getEntriesByName(MYSRC)[0]; return !!e && e.responseEnd - e.responseStart > 300; } catch (x) { return false; } }
  function afterFirst(f) { return FIRST_P ? FIRST_P.then(f) : f(); }
  var SNAP_P = null;
  if (ENGINE) SNAP_P = Promise.resolve(null);
  else try {
    // a dropped connection used to end it: one failed download left the visitor on the preview for the whole visit
    // whenever the raw listings failed too (Dec 8 2026), so it tries twice more, a second or two apart
    var askSnap = function ask(n) {
      return snapFetch(snapUrl(WORLD)).then(function (j) {
        return j || n >= 2 ? j : new Promise(function (ok) { setTimeout(ok, 800 * (n + 1)); }).then(function () { return ask(n + 1); });
      });
    };
    SNAP_P = afterFirst(function () { return askSnap(0); });
  } catch (e) { SNAP_P = Promise.resolve(null); }
  function mark(k) { if (!T0[k]) T0[k] = Math.round(performance.now()); }
  // items the game data names alike but the shop window tells apart by colour: name -> {item id: colour}
  var COLOURS = { "Buddy Overall Jeans": { 1057090: "Blue", 1057096: "Red" } };
  function loadDB() {
    // chat shortcuts (GFA, WG, PE): one failed fetch used to leave them off for the whole visit (Nov 29 2026 smoke test,
    // during a Pages deploy), so it tries again, and a search box already open redraws once they arrive
    (function getAbbr(n) {
      fetch("data/abbr.json?v=2" + (n ? "&r=" + n : "")).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }).then(function (j) {
        if (j) { ABBR = j; SIDX = null; try { document.dispatchEvent(new Event("fm-abbr")); } catch (e) {} }
        else if (n < 4) setTimeout(function () { getAbbr(n + 1); }, 1500 * (n + 1));
      });
    })(0);
    fetch("data/mapnames.json?v=1").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j && j.length) { j.forEach(function (n) { MAPSET[n] = 1; }); frCache = {}; DIRTY = true; if (D && !ENGINE) afterPress(ownRedraw); } }).catch(function () {});
    // items no source has an icon for (i/missing.json, tools/iconmirror.py): never asked for, so no failed requests
    var noIcon = fetch("/i/missing.json?d=" + new Date().toISOString().slice(0, 10)).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j) (Array.isArray(j) ? j : Object.keys(j)).forEach(function (i) { NOICON[i] = 1; }); }).catch(function () {});
    // the weekly refreshed list lives with the price data; the copy next to the page is the fallback
    return noIcon.then(function () { return fetch(LIVE + "data/itemdb.json"); }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
      .then(function (j) { return j && j.items ? j : fetch("data/itemdb.json?v=mcw4").then(function (r) { return r.ok ? r.json() : null; }); }).then(function (j) {
      if (!j || !j.items) return; mark("dbIn");
      DBK = j.kinds || [];
      j.items.forEach(function (r) {
        var k = r[0].toLowerCase(); if (r[6] > (VEND[k] || 0)) VEND[k] = r[6]; if (r[1]) NPCID[r[1]] = r[6]; (DBIDS[k] || (DBIDS[k] = [])).push(r[1]); if (!DB[k]) { DB[k] = r; var b = k.slice(0, 2); (DBB[b] || (DBB[b] = [])).push(k); }
        else if (SAMENAME[k]) { (SAMEALT[k] || (SAMEALT[k] = [DB[k]])).push(r); if (DBK[r[5]] === SAMENAME[k]) DB[k] = r; }
        // one name in the game data, two items in the shop window: each colour is its own item with its own price
        var cv = COLOURS[r[0]] && COLOURS[r[0]][r[1]];
        if (cv) { var vn = r[0] + " (" + cv + ")", vk = vn.toLowerCase(), vr = r.slice(); vr[0] = vn; if (!DB[vk]) { DB[vk] = vr; (DBB[vk.slice(0, 2)] || (DBB[vk.slice(0, 2)] = [])).push(vk); } }
      });
      // Equipment a game update added that the item list doesn't have yet, with the stats Nexon's patch notes give
      // (tools/gamepatch.json "equipment"). A row here only stands in while the list has no item of that name, so
      // Price by stat files each copy by its roll from the first listing instead of guessing the base from hovers.
      // No game id (0, never asked for as an icon), no slot count (learned from hovers, as for any unlisted item).
      NOICON[0] = 1;
      PATCH_ITEMS.forEach(function (p) {
        var k = p[0].toLowerCase(); if (DB[k] && DB[k][1]) return;   // the real item is in the list
        if (DB[k]) { DB[k] = DB[k].slice(0, 7).concat([Object.assign({}, DB[k][7] || {}, p[3])]); return; }   // the list's own stand-in row: same stats, whichever is newer
        var ki = DBK.indexOf(p[2]); if (ki < 0) { DBK.push(p[2]); ki = DBK.length - 1; }
        DB[k] = [p[0], 0, p[1], 0, 0, ki, 0, p[3]]; (DBB[k.slice(0, 2)] || (DBB[k.slice(0, 2)] = [])).push(k);
      });
      DBN = Object.keys(DB).length;
      ICONWAIT.splice(0).forEach(function (w) { loadIcon(w[0], w[1]); });
      CN = {}; SBC = {}; SB = null; SIDX = null; DIRTY = true; tieredCache = {}; mark("db"); seedNames(); if (D && scans.length) redraw();   // before any prices are in, the poll's render is the first real one
    }).catch(function () {});
  }

  // ---------- search: every item in the game, shortcuts people type in chat (GFA, WG, WLR), scroll percents, small typos
  var ABBR = {}, SIDX = null, SSTOP = { of: 1, the: 1, a: 1, "for": 1, scroll: 1 };
  var TIERPCT = { "100": "lesser", "60": "intermediate", "10": "greater" };
  function nrm(x) { return String(x).toLowerCase().replace(/[^a-z0-9]+/g, ""); }
  function searchIndex() {
    if (SIDX) return SIDX;
    var seen = {}, arr = [];
    function add(n) {
      var k = String(n).toLowerCase(); if (seen[k]) return; seen[k] = 1;
      var tm = /scroll: (\w+)$/.exec(k), base = tm ? k.replace(/: \w+$/, "") : k;
      var iw = base.split(/[^a-z0-9]+/).filter(function (w) { return w && !SSTOP[w]; });
      var r = DB[k];
      arr.push({ n: n, k: k, nk: nrm(k), base: base, nb: nrm(base), tier: tm ? tm[1] : "", w: k.split(/[^a-z0-9]+/).filter(Boolean), ini: iw.map(function (w) { return w[0]; }).join(""), cash: !!(r && r[4]) });
    }
    // misread scraps the price list hides stay out of search too
    if (D) D.list.forEach(function (i) { if (/\u2026$/.test(i.item) || /^Scroll: /.test(i.item)) return; if (!DB[i.item.toLowerCase()] && !(i.n >= MIN)) return; add(i.item); });
    Object.keys(DB).forEach(function (k) { add(DB[k][0]); });
    if (D) SIDX = arr;
    return arr;
  }
  function dlev(a, b, cap) {
    if (Math.abs(a.length - b.length) > cap) return cap + 1;
    var prev = [], cur, i, j; for (j = 0; j <= b.length; j++) prev[j] = j;
    var pp = null; for (i = 1; i <= a.length; i++) { cur = [i]; var lo = i; for (j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], pp[j - 2] + 1); if (cur[j] < lo) lo = cur[j]; } if (lo > cap) return cap + 1; pp = prev; prev = cur; }
    return prev[b.length];
  }
  var QROLL = null, PENDROLL = null, ROLLMISS = null;
  // returns [{n, score, why}] best first. strong matches score 450 and up; typo matches stay under 300.
  function searchItems(q, limit) {
    var ql = String(q || "").toLowerCase().trim(); if (!ql) return [];
    if (!searchItems.inner) QROLL = null;   // only the query typed last can ask for a roll
    // a roll typed with the item ("5 att wg", "work gloves +3 att") finds the item, then opens that roll's listings
    // the stat can be any word people use: att, attack, watk, matt, magic attack, str, dex, int, luk, wdef, acc...
    var RW = "(crit damage|crit dmg|cdmg|crit rate|crit|magic attack|magic att|weapon attack|attack|att|watk|atk|w\\.?att|matt|matk|m\\.?att|str|dex|int|luk|w\\.?def|wdef|m\\.?def|mdef|acc|accuracy|avoid|speed|jump|hp|mp)";
    var rm = new RegExp("(^|\\s)\\+?(\\d{1,3})\\s*" + RW + "(?![a-z])").exec(ql) || new RegExp("(^|\\s)" + RW + "\\s*\\+?(\\d{1,3})(?![0-9%])").exec(ql);
    var cm0 = /(^|\s)(clean|unscrolled|stock)(?=\s|$)/.exec(ql);
    if (cm0) { var rest0 = ql.replace(cm0[0], " ").replace(/\s+/g, " ").trim(); if (rest0) { QROLL = { k: "CLEAN", v: 0, at: Date.now() }; ql = rest0; } }
    if (rm) {
      var rword = isNaN(rm[2]) ? rm[2] : rm[3], rv = +(isNaN(rm[2]) ? rm[3] : rm[2]);
      var rk = /^(crit ?d|cdmg)/.test(rword) ? "CRITDMG" : /^crit/.test(rword) ? "CRIT" : /^(magic|matt|matk|m\.?att)/.test(rword) ? "MATT" : /^(att|attack|weapon|watk|atk|w\.?att)/.test(rword) ? "ATT" : /def/.test(rword) ? (/^m/.test(rword) ? "MDEF" : "WDEF") : rword === "accuracy" ? "ACC" : rword.toUpperCase();
      var rest = ql.replace(rm[0], " ").replace(/\s+/g, " ").trim();
      // "claw att 10" is the 10% Claw Attack Scroll, not a claw with 10 ATT: a 100, 60 or 10 after words that name a
      // scroll is its success rate
      var asScroll = (rv === 10 || rv === 60 || rv === 100) && /scroll$/i.test(ABBR[nrm(ql.replace(new RegExp("(^|\\s)\\+?" + rv + "(?![0-9])"), " "))] || "");
      if (rest && rv > 0 && !asScroll && rv <= (/^(HP|MP)$/.test(rk) ? 300 : 40)) { QROLL = { k: rk, v: rv, at: Date.now() }; ql = rest; }
    }
    var tier = "";
    ql = ql.replace(/(^|[^0-9])(100|60|10)\s*%/, function (m, a, n) { tier = TIERPCT[n]; return a + " "; });
    if (!tier) { var bm = /(^|\s)(100|60|10)(\s|$)/.exec(ql); if (bm && ql.replace(bm[0], " ").trim()) { tier = TIERPCT[bm[2]]; ql = ql.replace(bm[0], " "); } }
    // "chaos" is a scroll's kind, unless it is part of an item's own name (Blue Chaos Robe): a link or a search for the
    // four Chaos Robes opened Blue Sauna Robe (Dec 22 2026)
    var cw = ql.split(/[^a-z0-9]+/).filter(Boolean), cs = cw.indexOf("chaos") >= 0 && !(cw.length > 1 && searchIndex().some(function (e) { return !e.tier && e.w.indexOf("chaos") >= 0 && cw.every(function (t) { return e.w.some(function (w) { return w.indexOf(t) === 0; }); }); }));
    if (cs) { tier = "chaos"; ql = ql.replace(/\bchaos\b/, " "); }
    ql = ql.replace(/\s+/g, " ").trim();
    var nq = nrm(ql), toks = ql.split(/[^a-z0-9]+/).filter(Boolean);
    var to = nq && ABBR[nq] ? ABBR[nq].toLowerCase() : "";
    var out = [];
    searchIndex().forEach(function (e) {
      if (tier && e.tier !== tier) return;
      var sc = 0, why = "";
      if (!nq) sc = 500;
      else {
        if (to && (e.k === to || e.base === to)) { sc = 1000; why = ABBR[nq]; }
        else if (e.nk === nq || e.nb === nq) sc = 950;
        else if (e.k.indexOf(ql) === 0 || e.nk.indexOf(nq) === 0) sc = 800;
        else if (nq.length >= 2 && e.ini === nq) { sc = 700; why = "initials"; }
        else if (toks.every(function (t) { return e.w.some(function (w) { return w.indexOf(t) === 0; }); })) sc = 600;
        else if (nq.length >= 3 && e.nk.indexOf(nq) >= 0) sc = 500;
        else if (nq.length >= 5 && e.nk.replace(/and|of|the|for/g, "").indexOf(nq) >= 0) sc = 480;   // "inkwash"
        else if (toks.every(function (t) { return e.k.indexOf(t) >= 0; })) sc = 450;
        else if (toks.some(function (t) { return t.length >= 4; })) {
          var dist = 0, ok = toks.every(function (t) { if (t.length < 4) return e.w.some(function (w) { return w.indexOf(t) === 0; }); var cap = t.length >= 7 ? 2 : 1, best = cap + 1; e.w.forEach(function (w) { var d = dlev(t, w.slice(0, t.length + 1), cap); if (d < best) best = d; d = dlev(t, w, cap); if (d < best) best = d; }); dist += best; return best <= cap; });
          if (ok) { sc = 280 - dist * 30; why = "close match"; }
        }
      }
      if (!sc) return;
      var it = D && D.byName[e.n];
      // items with real prices are what people are looking for
      if (it) sc += 150 + Math.min(40, Math.log(1 + (it.salesN || 0) + it.n / 4) * 8);
      if (e.cash) sc -= 25;
      if (!it && sc < 1000) sc -= 40;
      out.push({ n: e.n, score: sc, why: why, it: it || null });
    });
    out.sort(function (a, b) { return b.score - a.score || a.n.length - b.n.length; });
    if (out.length && out[0].score >= 450) { var cut = Math.max(420, out[0].score - 420); out = out.filter(function (r) { return r.score >= cut; }); }
    else if (out.length) { var top = out[0].score; out = out.filter(function (r) { return r.score >= top - 110; }).slice(0, 8); }
    // nothing at all: a word that isn't in any item name ("brown work gloves" for Work Gloves) is dropped, one at a time
    if (!out.length && toks.length > 1 && !searchItems.inner) {
      searchItems.inner = true;
      try {
        for (var dk = 0; dk < toks.length && !out.length; dk++) {
          var q2 = toks.filter(function (_, x) { return x !== dk; }).join(" ");
          out = searchItems((tier ? q2 + " " + ({ lesser: "100%", intermediate: "60%", greater: "10%" }[tier] || "") : q2), limit).map(function (r) { return { n: r.n, score: Math.min(r.score, 440) - 60, why: r.why, it: r.it }; });   // keep the price: without it a sold item read "not seen yet"
        }
      } finally { searchItems.inner = false; }
    }
    return limit ? out.slice(0, limit) : out;
  }
  function idOf(name) { var r = dbRow(name); return r ? r[1] : 0; }

  // ---------- tidying names read off the screen
  // Shop text often turns a W into VW, Vv, YV or a yen sign, cuts long names short, and picks up stray letters.
  function cleanName(raw) {
    var n = String(raw || "").replace(/Â/g, "").replace(/â€\S?/g, "").replace(/[‘’]/g, "'").replace(/[“”—–]/g, "").replace(/¥/g, "V");
    var cut = /\(name cut off\)\s*$|\.{2,}[\s.,;]*$|…[\s.,;]*$/.test(n), tl = /\(tier cut off\)\s*$/.test(n);
    n = n.replace(/\((name|tier) cut off\)\s*$/, "").replace(/(\.{2,}|…)[\s.,;]*$/, "");
    // a real item's own name is no misreading: "White Seal Pillow" is not a Scroll, "Rusty Screw" not one either
    if (!cut && !tl && DB[n.replace(/\s+/g, " ").trim().toLowerCase()]) return { s: n.replace(/\s+/g, " ").trim(), cut: false, tl: false };
    n = n.replace(/(^|[\s-])(?:[VY][VvWwYy]+|v[VvWwYy]+|W[WwVv]+)(?=[a-z])/g, "$1W");
    n = n.replace(/\bS[ce][xcr]?[oa][l1|][l1|]?(?=[:\s]|$)/g, "Scroll");                 // "Sexoll", "Scoll"
    n = n.replace(/\s+(?:to|t0|TO|T0)\s+S\w{0,3}\s*$/, "");                               // "Garnet TO SELL" from chat
    n = n.replace(/\bBott\w*?ear\b/g, "Bottomwear").replace(/\b([A-Z])\1(?=[a-z]{2})/g, "$1");
    // letters the screen reader swaps in known names: Retum, Eartings, Paletie, Alfac, Cal's Eye
    n = n.replace(/\bRetum\b/g, "Return").replace(/\bEartings?\b/g, "Earrings").replace(/\bPalet[il1t]e\b/g, "Palette").replace(/\bAlfac/g, "Attac").replace(/\bA(?:lt|tl|l1|1t|tt|lf)ac(?=k|\b)/g, "Attac").replace(/\bCal's Eye\b/g, "Cat's Eye").replace(/\bAtlack\b/g, "Attack").replace(/\bAltack\b/g, "Attack");
    n = n.replace(/\s+/g, " ").trim();
    // a scroll cut off before "Scroll", with the cut word misread: "One-Handed Sword Altac", "Overall Armor LUK Ser",
    // "Two-handed Blunt" (Weapon Attack Scroll). The tier was cut too.
    if (/\s(?:Attac\w*|Atal|Atta?|Altac)$/.test(n) && tieredBase(n.replace(/\s\S+$/, "") + " Attack Scroll")) { n = n.replace(/\s\S+$/, " Attack Scroll"); tl = true; }
    else if (/\b(?:STR|DEX|INT|LUK|DEF|HP|MP|Accuracy|Speed|Jump|Evasion|Avoidability)\s(?:S|Se|Ser|Sc|Scr)$/.test(n) && tieredBase(n.replace(/\s\S+$/, "") + " Scroll")) { n = n.replace(/\s\S+$/, " Scroll"); tl = true; }
    else if (/^(?:One|Two)-handed Blunt$/i.test(n)) { n = n.replace(/Blunt$/i, "Blunt Weapon Attack Scroll"); tl = true; }
    // a tier word on a scroll that has none ("SP Reset Scroll: Greater")
    if (/ Scroll: (?:Lesser|Intermediate|Greater|Chaos|Superior)$/.test(n) && !tieredBase(n.replace(/: \w+$/, ""))) { n = n.replace(/: \w+$/, ""); tl = false; var notier = true; }
    if (/\sScr\w*(\s+\S{1,3})?$/.test(n) && !/Scroll:/.test(n)) { n = n.replace(/\sScr\w*(\s+\S{1,3})?$/, " Scroll"); tl = true; }
    if (/ Scroll$/.test(n) && !/^Return Scroll/i.test(n) && tieredBase(n) && !notier) tl = true;   // SP Reset Scroll has no tiers; its tier is never "cut off"
    n = n.replace(/\s+[^\w\s'&.:()-]+$/, "").trim();
    n = n.replace(/[.,;]+$/, "").trim();                 // "Mystery Palette Exchange." is the same name
    return { s: n, cut: cut, tl: tl };
  }
  function lev(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev = [], cur, i, j; for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i]; var best = i;
      for (j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (cur[j] < best) best = cur[j]; }
      if (best > max) return max + 1; prev = cur;
    }
    return prev[b.length];
  }
  function caps(s) { return (s.match(/\b[A-Z]{2,}\b/g) || []).sort().join(" "); }
  var JUNK = /^(\d+|[A-Za-z]{1,2}|[a-z]\w*|[^\w]+)$/;
  var CONNECT = { "for": 1, of: 1, the: 1, and: 1, on: 1, to: 1, with: 1, "in": 1 };
  var CN = {};
  // OCR look-alikes: l/1/| read for i, t for f, rn for m, ri for n, v or y for w, 0 for o, 5 for s. Two names with the same
  // key are the same name read differently ("lron Hog's Metal Hoot" is Iron Hog's Metal Hoof).
  function ocrKey(s) { return String(s).toLowerCase().replace(/ri/g, "n").replace(/rn/g, "m").replace(/vv/g, "w").replace(/[^a-z0-9|]/g, "").replace(/[l1|]/g, "i").replace(/t/g, "f").replace(/[vy]/g, "w").replace(/ww+/g, "w").replace(/0/g, "o").replace(/5/g, "s"); }
  var OCRIDX = null, OCRN = 0;
  function ocrIndex() {
    var n = DBN; if (OCRIDX && OCRN === n) return OCRIDX;
    OCRIDX = {}; OCRN = n;
    Object.keys(DB).forEach(function (k) { var o = ocrKey(k); (OCRIDX[o] || (OCRIDX[o] = [])).push(k); });
    OCRIDX.__keys = Object.keys(OCRIDX);
    return OCRIDX;
  }
  // the one real item an unknown name was misread from, or ""
  function ocrSnap(k, cut) {
    if (!DBN || k.length < 4) return "";
    var ix = ocrIndex(), o = ocrKey(k), hit = ix[o];
    if (!cut && hit && hit.length === 1) return hit[0];
    if (cut) {
      if (o.length < 8) return "";
      var c = []; ix.__keys.forEach(function (x) { if (x !== "__keys" && x.indexOf(o) === 0) c = c.concat(ix[x]); });
      return c.length === 1 ? c[0] : (c.length > 1 ? c : "");
    }
    if (o.length < 8) return "";
    // a scrap of junk on the end ("Wand Magic Attack 1@", "Adamantium 0", "Iron Hog's Met The"): drop it and look again
    var words = k.split(" ");
    for (var d = 1; d <= 2 && words.length - d >= 1; d++) {
      var tail = words[words.length - d];
      if (!(tail.length <= 4 || /[^a-z']/.test(tail))) break;
      var k2 = words.slice(0, words.length - d).join(" "), o2 = ocrKey(k2);
      if (o2.length < 6) break;
      if (ix[o2] && ix[o2].length === 1) return ix[o2][0];
      if (o2.length >= 10) { var pc = []; ix.__keys.forEach(function (x) { if (x !== "__keys" && x.indexOf(o2) === 0) pc = pc.concat(ix[x]); }); if (pc.length === 1) return pc[0]; }
    }
    // the start of exactly one real name ("lron Hog's Metal"), but not when only a letter or two of the last word is
    // left and several real items share the words before it: "Brown Hard Leather F" was a pair of Pants (P read
    // as F), and F only fits Top because t and f look alike (Dec 25 2026). Kept as cut off instead.
    var wl = k.split(" "), lw = wl[wl.length - 1];
    if (wl.length > 1 && lw.length <= 2) { var o4 = ocrKey(wl.slice(0, -1).join(" ")), sh = 0; if (o4.length >= 6) ix.__keys.forEach(function (x) { if (x !== "__keys" && x.indexOf(o4) === 0) sh += ix[x].length; }); if (sh > 1) return ""; }
    if (o.length >= 10) { var pc2 = []; ix.__keys.forEach(function (x) { if (x !== "__keys" && x.indexOf(o) === 0 && x !== o) pc2 = pc2.concat(ix[x]); }); if (pc2.length === 1) return pc2[0]; }
    // the same for a last word of three letters that is no real ending: "Brown Hard Leather Fan" (Pants, P read as F) is
    // two letters from "...Top" and three from "...Pants", so the nearest name would be the wrong one. Not guessed.
    if (wl.length > 1 && lw.length <= 3) { var o5 = ocrKey(wl.slice(0, -1).join(" ")), sh5 = 0; if (o5.length >= 6) ix.__keys.forEach(function (x) { if (x !== "__keys" && x.indexOf(o5) === 0) sh5 += ix[x].length; }); if (sh5 > 1) return ""; }
    var mx = o.length >= 14 ? 2 : 1, best = [], bd = mx + 1, cp = caps(k.toUpperCase() === k ? k : String(k));
    ix.__keys.forEach(function (x) {
      if (x === "__keys" || Math.abs(x.length - o.length) > mx) return;
      var d = lev(o, x, mx); if (d > mx) return;
      if (d < bd) { bd = d; best = ix[x].slice(); } else if (d === bd) best = best.concat(ix[x]);
    });
    return best.length === 1 ? best[0] : "";
  }
  // Tidying a name read off the screen is slow (it tries edit distances against the whole item list), so each raw
  // spelling is worked out once and kept. Everything is worked out again when the item list arrives and once an
  // hour, so a name's place can still change as more spellings of it come in.
  var CNC = { cl: {}, out: {}, db: -1, at: 0 }, NAMES_IN = null;
  // bump when cleanName or the name resolver changes, so a published names.json from older rules is not reused
  var CLEANV = 10;  // 10: nor a misread last word of three letters (Dec 25 2026)
                      // 9: a last word cut to a letter or two is never guessed when several items share the rest (Dec 25 2026)
                    // 8: real item names kept as they are; names worked out again when the item list grows (Dec 24 2026)
                    // 5: colour items (Buddy Overall Jeans) kept apart; 6: misspellings seen often snap to the real item;
                    // 7: names settled while the list held id 0 stand-ins for Zelya’s statues are worked out again (Dec 11 2026)
  window.fmClean = function () { return { cl: CNC.cl, out: CNC.out, v: CLEANV, db: CNC.db, made: CNC.at }; };
  // For the hourly sales file (tools/hourly.py): q = {item: [stats read, ...]}. Answers, for each equip priced from sales,
  // which of those copies its chart line counts ("1"), the line's basis and the lowest price that counts, by the same
  // rules as the headline.
  window.fmLineCopies = function (q) {
    var out = {};
    Object.keys(q).forEach(function (n) {
      var i = D && D.byName && D.byName[n]; if (!i || !i.equip || askPriced(i) || !i.lineBasis) return;
      var hasSl = !!(dbBase(n) || {}).SLOTS;
      out[n] = { c: i.lineBasis, min: vendorLow(n) * NPC_FLOOR, k: q[n].map(function (x) {
        if (!x) return i.lineBasis === "all" ? 1 : 0;
        var l = { x: x, item: n }, p = rollPick(n, l), g = p ? sane(p.g, p.k, n, l) : null, su = slotsUsed(n, l), sp = scrollSplit(n, l);
        var known = g != null && !(sp && !sp.ok), plain = known && !p.combo && p.k !== "TOTAL" && (!hasSl || su === 0), off = known && !plain && (!!p.combo || (su || 0) > 0);
        return (i.lineBasis === "clean" ? plain : i.lineBasis === "usual" ? !off : true) ? 1 : 0;
      }).join("") };
    });
    return out;
  };
  // the cheapest equip listed now, for build guides (owner's call, Dec 4 2026): exactly the card's Cheapest now
  // (shownBest: shop listings only, nothing seen gone or sold, no misread slices of typical, the clean copy on an equip
  // priced clean, fresh first), so the guide's pill and the card it opens always show the same number.
  // Each item: [price, last seen (ms), seller or "", where, 1 when a clean copy]. The server writes it to cheap-<world>.json.
  window.fmCheap = function () {
    var out = {}, now = Date.now();
    if (D) D.list.forEach(function (i) {
      if (!i.equip || !i.buy || !(i.typ > 0)) return;
      var x = shownBest(i);
      if (x) out[i.item] = [Math.round(x.u), Math.round(x.t), sname(x) === x.s ? String(x.s) : "", where(x), cleanTyp(i) ? 1 : 0];
    });
    return { at: now, world: WORLD, items: out };
  };
  window.fmQA = { search: function (q, k) { return searchItems(q, k); }, statsFit: function (n, x) { return statsFit(n, x); }, statsFix: function (n, x) { return statsFix(n, x); }, canonAll: function (r) { return canonAll(r); }, pick: function (n) { pick(n); }, items: function () { return D ? D.list.map(function (i) { return i.item; }) : []; }, item: function (n) { return D && D.byName[n]; }, all: function () { return D ? D.list : []; }, D: function () { return D; } };
  // the server runs this same page and publishes the tidied spelling of every raw name it saw; seeded here, the
  // first build only has to tidy names that are new since
  // only for the same item list: a name worked out before the list knew its item (a new patch's Snowman Cape) is worked
  // out again. The pump's build keeps the time the list was worked out, so its hourly redo happens although it seeds
  // every run; a visitor's page counts the hour from its own start, so no phone redoes the whole list on opening
  function seedNames() { if (NAMES_IN && NAMES_IN.v === CLEANV && DBN && NAMES_IN.db === DBN && !Object.keys(CNC.cl).length) { CNC = { cl: NAMES_IN.cl, out: NAMES_IN.out || {}, db: DBN, at: PUMP_BUILD ? +NAMES_IN.made || 0 : Date.now() }; NAMES_IN = null; } }
  afterFirst(function () { return fetch(LIVE + "data/names.json"); }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j && j.cl && Date.now() - (j.at || 0) < 2 * 864e5) { NAMES_IN = j; mark("namesIn"); seedNames(); } }).catch(function () {});
  function canonAll(raws) {
    var cl = {}, cnt = {}, spell = {}, known = {};
    var fresh = CNC.db !== DBN || Date.now() - CNC.at > 36e5;
    if (fresh) { CNC = { cl: {}, out: {}, db: DBN, at: Date.now() }; }
    KNOWN.forEach(function (k) { known[k.toLowerCase()] = k; });
    Object.keys(raws).forEach(function (r) {
      if (CNC.cl[r]) { var c0 = cl[r] = CNC.cl[r]; if (!c0.cut) { var k0 = c0.s.toLowerCase(); cnt[k0] = (cnt[k0] || 0) + raws[r]; var sp0 = spell[k0] || (spell[k0] = {}); sp0[c0.s] = (sp0[c0.s] || 0) + raws[r]; } return; }
      var c = cl[r] = CNC.cl[r] = cleanName(r);
      // a name the reader cut short without saying so ("Ink-and-Wash Painting N"): when it isn't an item itself but
      // starts exactly one real item's name, treat it as cut off so it joins that item instead of becoming its own
      if (!c.cut) {
        var lk = c.s.toLowerCase();
        if (lk.length >= 10 && !DB[lk] && !known[lk]) {
          var starts = function (pre) { return (DBB[pre.slice(0, 2)] || []).filter(function (t) { return t.indexOf(pre) === 0 && t !== lk; }); };
          // also with a short scrap of junk on the end dropped ("Horny Mushroom G")
          // or several, all tiers of one scroll ("One-Handed Axe Attack S"): cut off, tier unknown
          var oneBase = function (a) { return a.length > 1 && a.every(function (t) { return / scroll: /.test(t) && t.split(": ")[0] === a[0].split(": ")[0]; }); };
          if (starts(lk).length === 1 || (lk.split(" ").length >= 3 && oneBase(starts(lk))) || (lk.split(" ").length >= 3 && starts(lk).length > 1 && !/ scroll: /.test(starts(lk)[0])) || (/\s\S{1,2}$/.test(lk) && starts(lk.replace(/\s\S{1,2}$/, " ")).length === 1)) c.cut = true;
        }
      }
      if (c.cut) return;
      var k = c.s.toLowerCase(); cnt[k] = (cnt[k] || 0) + raws[r];
      var sp = spell[k] || (spell[k] = {}); sp[c.s] = (sp[c.s] || 0) + raws[r];
    });
    function display(k) {
      if (known[k]) return known[k];
      var sp = spell[k]; if (sp) return Object.keys(sp).sort(function (a, b) { return sp[b] - sp[a] || (/^[A-Z]/.test(b) ? 1 : 0) - (/^[A-Z]/.test(a) ? 1 : 0); })[0];
      return DB[k] ? DB[k][0] : k;
    }
    var solid = Object.keys(cnt).filter(function (k) { return cnt[k] >= 3 || known[k] || DB[k]; });
    Object.keys(known).forEach(function (k) { if (!cnt[k]) solid.push(k); });
    var solidSet = {}; solid.forEach(function (k) { solidSet[k] = 1; });
    function fuzzy(k) {
      if (k.length < 7) return "";
      var mx = k.length >= 12 ? 2 : 1, best = "", bd = 9, bc = 0, cp = caps(display(k));
      var pool = solid.concat(DBB[k.slice(0, 2)] || []).concat(Object.keys(known));
      for (var p = 0; p < pool.length; p++) {
        var t = pool[p]; if (t === k) continue;
        if ((cnt[t] || 0) < (cnt[k] || 0) * 2 && !known[t] && !DB[t]) continue;
        // a short scrap of junk on the end: "Bronze Ore a TO SELL", "Firewood Ty"
        if (k.indexOf(t + " ") === 0) {
          var rest = k.slice(t.length + 1).split(" ")[0], restRaw = display(k).slice(t.length + 1).split(" ")[0];
          if (!CONNECT[rest] && (JUNK.test(restRaw) && (restRaw.length <= 2 || /^[a-z]/.test(restRaw) || /^\d+$/.test(restRaw)))) { var d0 = 0.5; if (d0 < bd) { bd = d0; best = t; bc = cnt[t] || 0; } continue; }
        }
        if (Math.abs(t.length - k.length) > mx) continue;
        var d = lev(k, t, mx); if (d > mx) continue;
        if (caps(display(t)) !== cp) continue;   // never turn DEX into DEF or HP into MP
        // Classic sometimes spells a name a little differently from the old item list; keep ours then
        if (!cnt[t] && (k.replace(/[\s-]/g, "") === t.replace(/[\s-]/g, "") || k === t + "s" || t === k + "s")) continue;
        if (d < bd || (d === bd && (cnt[t] || 0) > bc)) { bd = d; best = t; bc = cnt[t] || 0; }
      }
      return best;
    }
    var out = CNC.out;
    Object.keys(raws).forEach(function (r) {
      if (out[r]) return;
      var c = cl[r], k = c.s.toLowerCase(), res = "";
      if (c.cut) {
        var cand = {}, pre = k;
        var findC = function (pre) {
          solid.forEach(function (t) { if (t.indexOf(pre) === 0 && t !== pre) cand[t] = 1; });
          if (!Object.keys(cand).length) (DBB[pre.slice(0, 2)] || []).forEach(function (t) { if (t.indexOf(pre) === 0) cand[t] = 1; });
        };
        findC(pre);
        // a garbled last scrap ("Painting MN", "Mushroom 0"): try again without it
        if (!Object.keys(cand).length && /\s\S{1,2}$/.test(pre) && pre.length > 10) findC(pre.replace(/\s\S{1,2}$/, " "));
        if (!Object.keys(cand).length) { var oc = ocrSnap(pre, true); if (typeof oc === "string" && oc) cand[oc] = 1; else if (oc && oc.length) oc.forEach(function (t) { cand[t] = 1; }); }
        var cs = Object.keys(cand);
        // several matches: real item names beat other scraps that were also cut short
        if (cs.length > 1) { var real = cs.filter(function (t) { return DB[t] || known[t]; }); if (real.length === 1) cs = real; }
        if (cs.length === 1) res = cs[0];
        else if (cs.length > 1) {
          var bases = {}; cs.forEach(function (t) { bases[t.split(": ")[0]] = 1; });
          var bk = Object.keys(bases);
          if (bk.length === 1 && /scroll$/.test(bk[0])) { out[r] = { n: displayBase(bk[0], cs), tl: true }; return; }
        }
        if (!res) {
          var tails = [" Magic Attack Scroll", " Weapon Attack Scroll", " Attack Scroll", " Coupon"];
          for (var ti = 0; ti < tails.length; ti++) for (var tk = tails[ti].length - 1; tk >= 3; tk--) {
            if (c.s.length > tk + 4 && c.s.slice(-tk) === tails[ti].slice(0, tk)) { out[r] = { n: c.s.slice(0, -tk) + tails[ti], tl: / Scroll$/.test(tails[ti]) }; return; }
          }
        }
        out[r] = res ? { n: display(res), tl: false } : { n: c.s + "\u2026", tl: false };
        return;
      }
      if (!DB[k] && !known[k]) { var sn = ocrSnap(k, false); if (sn && caps(DB[sn][0]) === caps(c.s)) res = sn; }
      // a misspelling seen often ("Cursed Dall") still loses to the real item one letter away
      if (!res) { if (solidSet[k] && (DB[k] || known[k])) res = k; else if (solidSet[k]) { var fz0 = fuzzy(k); res = fz0 && (DB[fz0] || known[fz0]) ? fz0 : k; } else res = fuzzy(k) || k; }
      // still nothing: screen scraps like "an | Blue Sauna Robe" or "ee) fom) Return Scroll" carry stray short
      // tokens before the real name. Peel them off one at a time; a scrap that never resolves is marked unknown.
      if (res === k && !DB[k] && !known[k]) {
        var parts = k.split(" "), got = "";
        while (parts.length > 1 && parts[0].length <= 3 && !got) { parts.shift(); var kk = parts.join(" "); if (DB[kk] || known[kk] || solidSet[kk]) got = kk; else { var fz = fuzzy(kk); if (fz) got = fz; } }
        if (got) res = got;
        else if (/[|*\\{}\[\]<>=]/.test(c.s) || (/\)/.test(c.s) && !/\(/.test(c.s)) || /^[^A-Za-z0-9]/.test(c.s)) { out[r] = { n: c.s + "\u2026", tl: false }; return; }
      }
      // a one-off scrap that matches nothing real ("Green Mushro a", "Selectve 5-slot Caaf us") stays out of
      // search and the item lists until it has been seen a few times
      if (!DB[res] && !known[res] && !solidSet[res]) { out[r] = { n: c.s + "\u2026", tl: false }; return; }
      var nm = display(res);
      out[r] = { n: nm, tl: c.tl && !/: (Lesser|Intermediate|Greater|Superior)$/i.test(nm) };
      if (out[r].tl) out[r].n = nm.replace(/: .*$/, "");
    });
    function displayBase(bk, cs) { var d = display(cs[0]); return d.replace(/: .*$/, ""); }
    return out;
  }
  function canon(raw) { return CN[raw] || { n: raw, tl: false }; }
  window.fmNames = function () { return CN; };
  var stCache = {};
  // Classic scrolls are named by tier but players know them by rate: Lesser is the 100%, Intermediate the 60%,
  // Greater the 10% (checked against every tiered scroll's own text). Chaos stays Chaos. Names stay canonical
  // underneath; this is how they read on screen.
  var TIERLBL = { Lesser: "100%", Intermediate: "60%", Greater: "10%", Chaos: "Chaos" };
  function tierLabel(t) { return TIERLBL[t] || t; }
  function showName(name) { var m = /^(.*Scroll): (Lesser|Intermediate|Greater|Chaos|Superior)$/.exec(String(name || "")); return m ? m[1] + " " + tierLabel(m[2]) : name; }
  // Only scrolls the game sells in tiers get a tier: the item list has "X Scroll: Lesser" and friends. AP Reset
  // Scroll, SP Reset Scroll, Return Scroll and other one-offs never do, whatever a row claims.
  function tieredBase(b) { var k = String(b || "").toLowerCase(); if (k in tieredCache) return tieredCache[k]; return tieredCache[k] = !!(DB[k + ": lesser"] || DB[k + ": intermediate"] || DB[k + ": greater"]); }
  function splitTier(name) { var c = stCache[name]; if (c) return c; var m = /^(.*Scroll): (Lesser|Intermediate|Greater|Superior)$/i.exec(name); return stCache[name] = m ? { b: m[1], t: m[2] } : { b: name, t: "" }; }

  // ---------- categories and scroll tags
  var CASH = /^(angel halo|angel wand|baby angel wings|beret|beetle long sleeve|black cat beanie|sky blue cat beanie|orange cat beanie|black enamel shoes|black sunglasses|heart sunglasses|blue bucket hat|blue cap|blue watch|bunny earmuffs|bunny ears|butterfly skirt|cat hat|cat suit|cherub's bow|dollish pink|gold kitty slippers|lined hip-hop pants|meshcap|orange baseball jacket|orange hooded shirt|orange mushroom balloon|orange toy hammer|patissier hat|patissier uniform|pink allstar|pink bunny sweater|purple dorothy dress|rainbow knit|red check rider|red sailor shirt|red sailor skirt|red trainer jacket|red trainer pants|reggae hat|ripped jeans|sailor hat|sailor outfit|sandblasted jeans|slime earrings|slime slippers|slime t-shirt|splash choco boy|splash choco girl|toga|tourist t|white hooded vest|white jeans|white ribboned sailor dress|yellow rainbow sneaks|yellow spatula|selective 5-slot coupon|mystery hair coupon|mystery face coupon|signature hair coupon|signature face coupon|founder's mystery fashion crate|starlight heart scepter|soft chocolate fondue scepter|.* (chat|label) ring|ink-and-.*)$/i;
  var CATNAME = { Cash: "NX" };   // what players call it (owner, Dec 27 2026); the kind itself stays "Cash" in data, links and saved views
  var catCache = {};
  function category(name) {
    if (catCache[name]) return catCache[name];
    var c = (function () {
      if (CASH.test(name)) return "Cash";
      var r0 = dbRow(name); if (r0 && r0[4]) return "Cash";                     // the item list marks Cash Shop items: SP Reset Scroll is NX, not a scroll
      // an Etc item with Scroll in its name (Ancient Scroll, Scroll Crafting Catalyst) is a drop, not a scroll (Nov 29 2026)
      var id0 = idOf(name);
      if (/scroll/i.test(name) && !/^return scroll/i.test(name) && !/reset scroll/i.test(name) && !(id0 && Math.floor(id0 / 1e6) === 4)) return "Scrolls";
      if (/throwing stars?$|^wooden top$/i.test(name)) return "Stars";
      var id = idOf(name), r = dbRow(name);
      if (id) {
        var t = Math.floor(id / 1e6), sub = Math.floor(id / 1e4);
        if (t === 1) return (r && r[4]) || sub >= 170 ? "Cash" : (sub >= 130 ? "Weapons" : "Equips");
        if (t === 2) return sub === 207 || sub === 233 ? "Stars" : "Use";
        if (t === 3) return "Other"; if (t === 4) return "Etc"; if (t === 5) return "Cash";
      }
      if (/return scroll|potion|water|elixir|pill|salad|cake|lemon|meat|pizza|juice/i.test(name)) return "Use";
      if (/ore$|ingot|plate|leather|feather|bubble|cap$|shell|leg$|head$|wing|ribbon|liquid|spore|tree$|branch|firewood|screw|thread|cloth|wood|gear|skin|fur bundle|^garnet$|^amethyst$|^aquamarine$|^emerald$|^opal$|^sapphire$|^topaz$|^diamond$|^black crystal$|fragment|parchment/i.test(name)) return "Etc";
      if (/coupon|omok|match cards|chair/i.test(name)) return "Other";
      return "Equips";
    })();
    if (DBN) catCache[name] = c;
    return c;
  }
  var SLOT = [["overall armor", "OVR"], ["topwear", "TOP"], ["bottomwear", "BTM"], ["one-handed sword", "1H SW"], ["two-handed sword", "2H SW"], ["one-handed axe", "1H AXE"], ["two-handed axe", "2H AXE"], ["one-handed bw", "1H BW"], ["two-handed bw", "2H BW"], ["one-handed blunt", "1H BW"], ["two-handed blunt", "2H BW"],
    ["pet equip", "PET"], ["earring", "EAR"], ["gloves", "GLV"], ["shoes", "SHOE"], ["shield", "SHLD"], ["cape", "CAPE"], ["hat", "HAT"], ["helmet", "HAT"], ["claw", "CLAW"], ["dagger", "DAG"], ["spear", "SPR"], ["polearm", "PA"], ["crossbow", "XBOW"], ["bow", "BOW"], ["wand", "WAND"], ["staff", "STAFF"], ["1h", "1H"], ["2h", "2H"]];
  var STAT = [["magic def", "MDEF"], ["magic att", "MATT"], ["magic attack", "MATT"], ["weapon def", "WDEF"], ["crit", "CRIT"], ["accuracy", "ACC"], ["evasion", "AVOID"], ["avoidability", "AVOID"], ["attack", "ATT"], ["def", "DEF"], ["speed", "SPD"], ["jump", "JUMP"], ["int", "INT"], ["str", "STR"], ["dex", "DEX"], ["luk", "LUK"], ["hp", "HP"], ["mp", "MP"]];
  function scrollTag(name) {
    if (category(name) !== "Scrolls") return "";
    var n = name.toLowerCase().replace(/scroll.*$/, ""), slot = "", stat = "";
    for (var i = 0; i < SLOT.length; i++) if (n.indexOf(SLOT[i][0]) > -1) { slot = SLOT[i][1]; break; }
    for (var j = 0; j < STAT.length; j++) if (new RegExp("\\b" + STAT[j][0]).test(n)) { stat = STAT[j][1]; break; }
    return (slot + " " + stat).trim();
  }
  // Which classes use an item: from the item list, or for scrolls, from the weapon they're for.
  var SCROLLCLASS = [[/claw|dagger/, 8], [/wand|staff/, 2], [/crossbow|bow/, 4], [/sword|axe|blunt|bw\b|spear|polearm|pole arm/, 1]];
  function classMask(name) {
    if (category(name) === "Scrolls") { var n = name.toLowerCase(); for (var k = 0; k < SCROLLCLASS.length; k++) if (SCROLLCLASS[k][0].test(n)) return SCROLLCLASS[k][1]; return 0; }
    var r = dbRow(name); return r ? r[3] : -1;
  }
  function reqLevel(name) { var b = BASE[name]; if (b && b.REQLV != null) return b.REQLV; var r = dbRow(name); return r ? r[2] : -1; }
  var JOBS = [[1, "Warrior"], [2, "Magician"], [4, "Bowman"], [8, "Thief"], [16, "Pirate"]];
  function className(m) { if (m <= 0) return ""; var n = JOBS.filter(function (j) { return m & j[0]; }).map(function (j) { return j[1]; }); return n.length > 2 ? "" : n.join(", "); }
  // Icons cut out of real Classic shop windows by the watchers and the stream reader. Classic reuses
  // some item ids for different items, so these beat the old v83 item list whenever we have one.
  // They live in small files by name (data/icons/abc.json) and load only when maplestory.io has no icon.
  var SHARDS = {}, SHARDLIST = null;
  // data/icons/index.json lists the files that exist, so a name with no crop asks for nothing (no 404s);
  // without the list every file is tried as before
  function shard(k) {
    var p = k.slice(0, 3);
    if (!SHARDLIST) SHARDLIST = fetch(LIVE + "data/icons/index.json").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (!Array.isArray(j)) return null; var o = {}; j.forEach(function (x) { o[x] = 1; }); return o; }).catch(function () { return null; });
    return SHARDLIST.then(function (have) {
      if (have && !have[p]) return {};
      if (!SHARDS[p]) SHARDS[p] = fetch(LIVE + "data/icons/" + p + ".json").then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; });
      return SHARDS[p];
    });
  }
  function capturedAsync(name) { var k = ocrKey(name); if (k.length < 3) return Promise.resolve(""); return shard(k).then(function (m) { return (m && m[k]) || ""; }); }
  // Classic World's own icons from maplestory.io first; then icons cut from real shop windows.
  var IO = "https://maplestory.io/api/MCW/1/item/", NOICON = {};
  // the site's own copy of the icon first (/i/<id>.png, same connection, long cached), then maplestory.io
  function iconSrcs(name) {
    var out = [], r = dbRow(name);
    var id = r && r[1], none = r && NOICON[id];
    if (none) { var alt = (DBIDS[String(name).toLowerCase()] || []).filter(function (x) { return !NOICON[x]; })[0]; if (alt) { id = alt; none = false; } }   // same name, another id with an icon
    if (r && !none) { out.push("/i/" + id + ".png"); out.push(IO + id + "/icon"); out.push(IO + id + "/iconRaw"); }
    // a scanner's crop of the shop window only stands in for items the game data doesn't have: a crop is filed under the
    // name that was read, and a misread name (a scroll cut short to "Two-Handed Sword") puts the wrong picture on an item
    var v = ICONS[name]; if ((!r || none) && DBN && typeof v === "string") out.push(v);
    return out;
  }
  function iconSrc(name) { return iconSrcs(name)[0] || ""; }
  // try each source in turn, then a shop window crop, until one loads
  var ICONWAIT = [];   // pictures asked for before the item list loaded: drawn once it has, so no crop stands in for a known item
  // A picture address that was refused, and until when it isn't asked again. Lists are drawn again and again while prices
  // arrive; without this every drawing asked every refused address once more, hundreds of times a minute (Dec 27 2026).
  // The first refusal is often a busy moment: one more try 2.5 seconds later, shared by every copy of the picture on the
  // page. Refused again: five minutes. Losing the connection says nothing about an address, so that is not remembered: with a weak
  // signal the browser still calls itself online, so our own host is asked one small question, and no answer means no line.
  var REFUSED = {}, ICONSOON = 2500, ICONLATER = 5 * 60e3;
  function iconHold(src) { var r = REFUSED[src]; return r ? Math.max(0, r.until - performance.now()) : 0; }
  function iconRefused(src) {
    if (navigator.onLine === false || iconHold(src)) return;   // another copy of the same picture has already said so
    var r = REFUSED[src]; REFUSED[src] = { n: r ? r.n + 1 : 1, until: performance.now() + (r ? ICONLATER : ICONSOON) };
    if (r) lineAsk();
  }
  var LINEASK = -1e3;   // when it was last asked: once for a whole list of pictures
  function lineAsk() {
    if (performance.now() - LINEASK < 1e3) return;
    LINEASK = performance.now(); fetch("/i/missing.json?line", { method: "HEAD", cache: "no-store" }).catch(function () { REFUSED = {}; });
  }
  window.addEventListener("online", function () { REFUSED = {}; });
  // shows the first address of the list that answers, going round once more after a busy moment; end() when none does
  function iconTry(im, list, end, crop) {
    var k = -1, src = "", again = false;
    function next() {
      while (++k < list.length) if (!iconHold(list[k])) {
        src = list[k]; var r = REFUSED[src];
        // a crop from a shop window is marked, so it can be drawn as a full tile. It is a screenshot of the game's item slot
        // (slot background, sometimes a sliver of the window's edge), not a clean sprite, and it looked clipped sitting
        // small inside the icon box (Dec 15 2026). Seven new patch items had only a crop.
        if (src === crop) im.classList.add("cap");
        im.src = src + (r && /^\/i\//.test(src) ? "?r=" + r.n : ""); return;
      }
      var wait = list.map(iconHold).filter(function (t) { return t <= ICONSOON; });
      if (again || !wait.length) return end();
      again = true; k = -1; setTimeout(next, (Math.max.apply(null, wait) || ICONSOON) + 20);   // a timer may ring a moment early
    }
    im.onerror = function () { iconRefused(src); next(); };
    im.addEventListener("load", function () { delete REFUSED[src]; });
    next();
  }
  function loadIcon(im, name) {
    if (!DBN) { ICONWAIT.push([im, name]); return true; }
    var list = iconSrcs(name), gone = function () { Promise.resolve().then(function () { im.remove(); }); };   // once the caller has put it in its place
    // a crop from a shop window is only for items with no icon anywhere: a known item whose icon is refused shows none
    if (list.length) iconTry(im, list, gone, ICONS[name]);
    else { im.onerror = gone; capturedAsync(name).then(function (src) { if (src) { im.classList.add("cap"); im.src = src; } else gone(); }); }
    return true;
  }
  // eager: board rows. Rows are added 600px before they scroll into view; lazy icons there each finished loading on
  // their own frame mid-scroll, and every one repainted the whole page (phones: 150+ repaints per long scroll, the main
  // cause of the choppy board). Loading a row's icon with the row puts them all in one burst before the reader gets there.
  function iconBox(name, cls, eager) {
    var b = el("span", "itc" + (cls ? " " + cls : ""));
    var im = new Image(); im.alt = ""; im.decoding = "async"; if (!eager) im.loading = "lazy"; im.addEventListener("load", function () { if (im.classList.contains("cap")) b.classList.add("capb"); });   // only a crop needs the box to cut it off
    loadIcon(im, name); b.appendChild(im);
    return b;
  }
  function iconImg(name) { var im = new Image(); im.alt = ""; return loadIcon(im, name) ? im : null; }

  // Equipment never comes in bundles; crates, coupons, scrolls, ores and potions can ("11 for 299,999").
  // Cash Shop items are both: NX clothes don't stack, crates and coupons do, so the item list decides.
  var UB = {}, SUMUB = null;
  function sumUB() {
    if (SUMUB) return SUMUB; SUMUB = {};
    try { var sm = loadLS("fm-summary", null); (sm && sm.rows || []).forEach(function (r) { if (r && r.ub) SUMUB[r.item] = { n: r.ub[0], each: r.ub[1] }; }); } catch (e) {}
    return SUMUB;
  }
  function canStack(name, cat) {
    var r = dbRow(name);
    if (r) return !/^Equip/.test(DBK[r[5]] || "");
    return !(cat === "Equips" || cat === "Weapons");
  }

  // ---------- data
  // The price changes over full days, one file per world: {item: [1, 3, 7, 30 days]}, null where there is no fair figure. The
  // pump hands its build the file; a browser that works the board out itself fetches it, and keeps the finished board's
  // changes until then. A file whose last day ended over a day and a half ago is not shown as today's change.
  var DAYS = {}, daysAt = {}, DAYWAS = {};
  function daysTake(w, j) { if (j && j.world === w && j.items && typeof j.items === "object" && /^\d{4}-\d\d-\d\d$/.test(j.day)) { DAYS[w] = j; return true; } }
  function daysFresh(j) { return Date.now() - Date.parse(j.day + "T05:00:00Z") < 2.5 * DAY; }   // its day began then, or an hour before
  function dayMove(n) {
    var j = DAYS[WORLD], none = [null, null, null], has = function (o) { return o && Object.prototype.hasOwnProperty.call(o, n) && o[n]; };
    if (!j) { var i = has(DAYWAS[WORLD]); return i && i.mv || none; }
    var v = daysFresh(j) && has(j.items);
    return Array.isArray(v) ? none.map(function (x, k) { return typeof v[k] === "number" ? v[k] : null; }) : none;
  }
  function daysLoad() {
    var w = WORLD; if (PUMP_BUILD || Date.now() - (daysAt[w] || 0) < H) return; daysAt[w] = Date.now();
    fetch(LIVE + "data/daychange-" + w.toLowerCase() + ".json?h=" + Math.floor(Date.now() / H)).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      daysSaid[w] = 1; if (daysTake(w, j) && w === WORLD && D) { if (!D.preview) DIRTY = true; afterPress(ownRedraw); } else if (w === WORLD && D && state.tab === "prices") afterPress(ownRedraw);
    }).catch(function () { daysSaid[w] = 1; if (w === WORLD && D && state.tab === "prices") afterPress(ownRedraw); });
  }
  // ---------- the change shown in the front page's list: over 1, 3 or 7 full days, as chosen there. It comes from that file and nowhere
  // else, so the figure, the two prices behind it and the small line can't disagree. Zenith has sales enough for 7 days only
  var GAPS = [1, 3, 7], GAP = 2, daysSaid = {}; try { GAP = GAPS.indexOf(+localStorage.getItem("fm-chg")); } catch (e) {} if (GAP < 0) GAP = 2;
  function gapNow() { return WORLD === "Zenith" ? 2 : GAP; }
  function daysOk() { var j = DAYS[WORLD]; return !!j && !!j.mids && daysFresh(j); }
  function orderNow() { return state.sortK === "chg" && !daysOk() ? ["vol", -1] : [state.sortK, state.sortDir]; }   // no changes, no order by them
  // {v: the change, g: days, a and b: the two middle prices, from and to: their days, line: the prices from one to the other}
  function dayChange(i) {
    if (!daysOk() || i.equip || cleanTyp(i)) return null; var j = DAYS[WORLD], k = gapNow(), g = GAPS[k], v = dayMove(i.item)[k], M = Object.prototype.hasOwnProperty.call(j.mids, i.item) && j.mids[i.item];
    if (!Array.isArray(M) || M.length !== 8) return null; var a = M[7 - g], b = M[7], t = Date.parse(j.day + "T12:00:00Z");
    if (!(a > 0 && b > 0)) return null; if (v == null) return { v: null };
    return { v: v, g: g, a: a, b: b, from: t - g * DAY, to: t, line: M.slice(7 - g).filter(function (x) { return x > 0; }) };
  }
  function build() {
    if (PUMP_BUILD) daysTake(WORLD, window.FM_DAYS); else { if (D && D.preview) DAYWAS[WORLD] = D.byName; daysLoad(); }
    var winDays = +$("win").value, now = Date.now();
    // a row read in another world (tagged "w") never prices Windia, whichever file brought it: the Worker's fast lane
    // carries every new upload before the pump splits them by world
    if (!ALTW) scans.forEach(function (s) { if (Array.isArray(s.rows) && s.rows.some(function (r) { return r && r.w; })) s.rows = s.rows.filter(function (r) { return !(r && r.w); }); });
    var ordered = scans.filter(function (s) { return Array.isArray(s.rows) && (s.world || "Windia") === WORLD && (!ALTW || s.world); }).sort(function (a, b) { return Date.parse(b.at) - Date.parse(a.at); });
    var raws = {};
    ordered.forEach(function (s) { s.rows.forEach(function (r) { raws[r.i] = (raws[r.i] || 0) + 1; }); });
    if (Object.keys(raws).some(function (r) { return !CN[r]; })) CN = canonAll(raws);
    var seen = {}, L = [], who = {}, sellerLast = {}, itemLast = {}, chatSrc = new Map();   // chatSrc: who read each chat post
    // A shop row read as "4 for 133,333" when the same seller's same item at the same price was also read
    // as "1 for 133,333" is a misread bundle size; equipment never comes in bundles.
    // The main feed never sends a count (every one of its rows says 1), so its 1 is no reading: it never marks a
    // player's "3 for 120,000" as a misread, and its row of that listing takes the count a player read (else the one
    // listing became two, "1 for 120,000" among them), when every player read the same count.
    var oneSeen = {}, bundleSeen = {}, countSeen = {}, noCount = function (s) { return !!OFF_LADDER_WHO[s.by || s.who || ""]; };
    ordered.forEach(function (s) { var nc = noCount(s); s.rows.forEach(function (r) { var k = String(r.s).toLowerCase() + "|" + canon(r.i).n + "|" + r.p, q = r.q || 1; if (q === 1) { if (!nc) oneSeen[k] = 1; } else if (q >= 50) bundleSeen[k] = Math.max(bundleSeen[k] || 0, q); else (countSeen[k] || (countSeen[k] = {}))[q] = ((countSeen[k] || {})[q] || 0) + 1; }); });
    var smallCount = function (k) { var c = countSeen[k], ks = c ? Object.keys(c) : []; return ks.length === 1 ? +ks[0] : 0; };   // players who disagree on the count set none
    // A count in doubt is held, never guessed: when players read the same listing (seller, item,
    // price) as different small counts, "3" and "4", or as a count and "1", nobody knows how many there are, so its
    // shop rows set no price, listing or sale. The raw scans keep them. Bundles of 50+ and things that never stack are not affected.
    // Only shop windows count here: a chat post never shows a count, so its 1 is no reading either.
    var oneShop = {}, countShop = {};
    ordered.forEach(function (s) { if (noCount(s) || /chat/.test(s.src || "")) return; s.rows.forEach(function (r) { var k = String(r.s).toLowerCase() + "|" + canon(r.i).n + "|" + r.p, q = r.q || 1; if (q === 1) oneShop[k] = 1; else if (q < 50) (countShop[k] || (countShop[k] = {}))[q] = 1; }); });
    var qtyDoubt = function (k) { var c = countShop[k]; return !!c && (!!oneShop[k] || Object.keys(c).length > 1); };
    QTY_HELD = 0;
    // An item's usual bundle (Nov 30 2026, Black Friday Mystery Fashion Crate): crates sell in stacks of 11, and the
    // reader sometimes takes "11" for "1", so a stack at 1.2M became one crate at 1.2M. When an item is seen in the same
    // small bundle size 8+ times (and in at least 1 of 10 of its listings), a "1 for" listing priced over 4 times that bundle's price each, and right for the
    // whole bundle (half to double its price each), is that bundle. Only for items worth 10K+ each: cheap Etc items
    // (screws, leather) have real singles priced all over the place.
    var bq = {}, bt = {};
    var b1 = {};   // the "1 for" listings of each item, one per seller and price (BUNDLE_KIN)
    ordered.forEach(function (s) { if (/chat/.test(s.src || "")) return; s.rows.forEach(function (r) { var q = r.q || 1; if (!(r.p > 0)) return; var n = snapScroll(canon(r.i).n); bt[n] = (bt[n] || 0) + 1; if (q === 1) (b1[n] || (b1[n] = {}))[String(r.s).toLowerCase() + "|" + r.p] = r.p; if (q < 2 || q >= 50) return; var b = bq[n] || (bq[n] = {}); (b[q] || (b[q] = [])).push(r.p / q); }); });
    // a phone or a first visit loads only the last day or so of scans, too few to see the usual bundle: the server's
    // board (summary "ub", worked out from two weeks of scans) fills in what this build can't see for itself
    var usualBundle = Object.assign({}, sumUB());
    Object.keys(bq).forEach(function (n) { var best = 0, bn = 0; Object.keys(bq[n]).forEach(function (q) { if (bq[n][q].length > bn) { bn = bq[n][q].length; best = +q; } }); if (bn >= 8 && bn >= bt[n] * 0.1 && median(bq[n][best]) >= 10000) usualBundle[n] = { n: best, each: median(bq[n][best]) }; });
    if (BUNDLE_KIN) kinBundles(usualBundle, b1);
    UB = usualBundle;
    var latest = ordered.length ? Date.parse(ordered[0].at) : now;
    // One player, one name: IGNs don't care about case, and the reader mixes up look-alike letters
    // (I l i, rn m, vv w, v w, t f). Every spelling of the same name goes under the one seen most.
    var sk = function (n) { return String(n).toLowerCase().replace(/rn/g, "m").replace(/vv/g, "w").replace(/[l|]/g, "i").replace(/t/g, "f").replace(/v/g, "w"); };
    var sc = {}, sbest = {};
    ordered.forEach(function (s) { s.rows.forEach(function (r) { if (r.s) sc[r.s] = (sc[r.s] || 0) + 1; }); });
    Object.keys(sc).forEach(function (n) { var k = sk(n), b = sbest[k]; if (!b || sc[n] > sc[b] || (sc[n] === sc[b] && /^[A-Z]/.test(n) && !/^[A-Z]/.test(b))) sbest[k] = n; });
    ordered.forEach(function (s) { s.rows.forEach(function (r) { if (r.s) { var b = sbest[sk(r.s)]; if (b && b !== r.s) { if (PUMP_BUILD) r.s0 = r.s0 || r.s; r.s = b; } } }); });
    // Shop listings are matched across every scanner: the same seller, item, price and bundle seen by anyone is one
    // listing. Each look at a shop is an observation of how many copies were open and how many showed sold, and
    // sold slots stay in a shop until it closes. So a listing one person saw open and the next person saw sold is a
    // sale, credited to whoever saw it sold first; the open count comes from the newest look; and when a shop that
    // had sold slots later shows fewer, it was reopened, so what sold before is kept and new sold slots add to it.
    var G = {}, GO = [];
    ordered.forEach(function (s, si) {
      var st = Date.parse(s.at), chat = /chat/.test(s.src || ""), by = s.by || s.who || "Maya", stream = !!s.by;
      s.rows.forEach(function (r) {
        var sl = String(r.s).toLowerCase();
        if (ownShop(sl)) return;
        var t = r.t ? r.t * 1000 : st;
        if (!chat) { sellerLast[sl] = Math.max(sellerLast[sl] || 0, t); }
        if (now - t > winDays * DAY && latest - t > winDays * DAY) return;
        var cn = canon(r.i), name = snapScroll(cn.n);
        if (chat && CHATFIX[sl + "|" + name + "|" + r.p]) name = CHATFIX[sl + "|" + name + "|" + r.p];
        if (!chat) itemLast[sl + "|" + name] = Math.max(itemLast[sl + "|" + name] || 0, t);
        var cat0 = category(name), qty = r.q || 1;
        if (!chat && qty < 50 && canStack(name, cat0) && qtyDoubt(sl + "|" + name + "|" + r.p)) { QTY_HELD++; return; }
        // The other way round for real bundles: arrows read once as 975 and once as 1 at the same price are the bundle.
        // A bundle of 50 or more is never a misread 1; only small counts ("4 for") fall back to 1.
        // qg: where the count came from when this row didn't carry it. 2 = read for the same listing by another look,
        // 1 = only guessed from the item's usual stack. A guess is never shown as a read count
        var qg = 0;
        if (qty === 1 && bundleSeen[sl + "|" + name + "|" + r.p] && canStack(name, cat0)) { qty = bundleSeen[sl + "|" + name + "|" + r.p]; qg = 2; }
        else if (qty === 1 && noCount(s) && !oneSeen[sl + "|" + name + "|" + r.p] && smallCount(sl + "|" + name + "|" + r.p) && canStack(name, cat0)) { qty = smallCount(sl + "|" + name + "|" + r.p); qg = 2; }
        else if (qty > 1 && qty < 50 && (oneSeen[sl + "|" + name + "|" + r.p] || !canStack(name, cat0))) qty = 1;
        else if (qty >= 50 && !canStack(name, cat0)) qty = 1;
        else if (qty === 1 && usualBundle[name] && canStack(name, cat0)) { var ub = usualBundle[name], pe = r.p / ub.n; if (r.p > ub.each * 4 && pe >= ub.each / 2 && pe <= ub.each * 2) { qty = ub.n; qg = 1; } }
        var key = r.s + "|" + name + "|" + r.p + "|" + qty + "|" + (r.k || "");
        if (!chat && r.k !== "b") {
          var g = G[key]; if (!g) { g = G[key] = { obs: {}, x: null }; GO.push(key); }
          var ok = si + "|" + t, o = g.obs[ok] || (g.obs[ok] = { t: t, S: 0, U: 0, s: s, by: by, stream: stream, cn: cn, name: name, qty: qty, cat: cat0, qg: qg });
          // one look at a shop can reach us under two spellings of the same item (a watcher kept "Mystery Paletle
          // Exchange" and "Mystery Palette Exchange Coupon" both): each spelling is the whole count, never added up
          var rk = (r.so ? "S|" : "U|") + r.i; o.n = o.n || {}; o.n[rk] = (o.n[rk] || 0) + 1;
          // every copy keeps its own row: two gloves from one seller at one price can differ in ATT, crit or slots
          // (finding O, Dec 21 2026: all copies used to take the first copy's stats)
          o.rows = o.rows || {}; (o.rows[rk] || (o.rows[rk] = [])).push(r);
          if (r.so) { if (o.n[rk] > o.S) { o.S = o.n[rk]; o.sk = rk; } o.rs = o.rs || r; } else { if (o.n[rk] > o.U) { o.U = o.n[rk]; o.uk = rk; } o.ru = o.ru || r; }
          if (r.x && !g.x) g.x = r;
          return;
        }
        var prev = seen[key];
        if (prev) {
          if (r.so && !prev.so) prev.so = true; if (r.x && !prev.x) { prev.x = r.x; prev.xt = r.xt || []; prev.xj = r.xj || ""; }
          // one megaphone, many readers: every scanner and every stream on the channel sees the same smega. It stays one
          // post; each reader adds to who saw it, a sure reading of the name wins, and the kind and channel are kept
          if (chat) { var sv = chatSrc.get(prev) || {}; if (!sv[by]) { sv[by] = 1; chatSrc.set(prev, sv); prev.sn = (prev.sn || 1) + 1; } if (prev.ns && !r.ns) prev.ns = false; if (!prev.mg && /^(sm|m|im)$/.test(r.mg || "")) prev.mg = r.mg; if (!prev.c && r.c) prev.c = r.c; }
          return;
        }
        L.push(seen[key] = mk(r, s, name, cn, qty, cat0, t, chat, by, stream, !!r.so)); if (qg) seen[key].qg = qg;
        if (chat) { var o0 = {}; o0[by] = 1; chatSrc.set(seen[key], o0); }
      });
    });
    GO.forEach(function (key) {
      var g = G[key], obs = Object.keys(g.obs).map(function (k) { return g.obs[k]; }).sort(function (a, b) { return a.t - b.t; });
      var cur = 0, hiT = 0, oc = 0, last = obs[obs.length - 1], paid = {};
      // a copy whose stats were not read borrows another look's stats only when there was never more than one copy:
      // with two or more, nobody knows which copy the read belonged to, so unread stays unread
      var one = obs.every(function (o) { return o.U + o.S <= 1; });
      var sig = function (r) { return JSON.stringify(r && r.x || null); };
      var pick = function (o, so, n) {
        var rows = (o.rows && o.rows[so ? o.sk : o.uk]) || [so ? o.rs : o.ru];
        if (!so) return rows.slice(0, n);
        // new sales: the sold copies this look shows that earlier looks have not already counted
        var left = Object.assign({}, paid), fresh = rows.filter(function (r) { var k = sig(r); if (left[k]) { left[k]--; return false; } return true; });
        for (var k = 0, out = []; k < n; k++) out.push(fresh[k] || rows[rows.length - 1 - (k % rows.length)]);
        return out;
      };
      var add = function (o, so, n, t0) { pick(o, so, n).forEach(function (r) { var l = mk(r, o.s, o.name, o.cn, o.qty, o.cat, o.t, false, o.by, o.stream, so); if (o.qg) l.qg = o.qg; l.oc = oc++; if (PUMP_BUILD && t0) l.t0 = t0; if (so) paid[sig(r)] = (paid[sig(r)] || 0) + 1; if (!l.x && one && g.x && g.x.x) { l.x = g.x.x; l.xt = g.x.xt || []; l.xj = g.x.xj || ""; } L.push(l); }); };
      obs.forEach(function (o) {
        if (o.S < cur && o.t - hiT > 30 * 6e4) { cur = 0; paid = {}; }   // the shop was reopened: earlier sales stay counted
        if (o.S > cur) { add(o, true, o.S - cur); cur = o.S; }   // new sold slots since the last look are new sales
        if (o.S >= cur) hiT = o.t;
      });
      var t0 = Infinity; obs.forEach(function (o) { if (o.U && o.t < t0) t0 = o.t; });
      add(last, false, last.U, t0);                              // still open, as of the newest look
    });
    function mk(r, s, name, cn, qty, cat0, t, chat, by, stream, so) {
        var room = fixRoom(r.r) || (chat ? "chat" : "");
        if (stream && room && !/^FM(\d{1,2}| Entrance)?$/.test(room) && !isMap(room)) room = "";   // streams: FM rooms and real map names
        // Stars, bullets and Wooden Tops show how many are in the set, but the price is for the whole set.
        var set = cat0 === "Stars";
        var sp0 = splitTier(name); if ((sp0.t || cn.tl) && !tieredBase(sp0.b)) { name = sp0.b; cn = { n: cn.n, tl: false }; }   // a tier pinned on a scroll that has none
        if (/^scroll$/i.test(name)) name = "Scroll\u2026";                                                                  // just "Scroll": the real name was cut off
        var l = { i: name, raw: r.i, tl: cn.tl, s: r.s, p: r.p, q: set ? 1 : qty, u: set ? r.p : r.p / qty, n: set ? r.q || 0 : 0, so: so, b: r.k === "b", r: room, c: r.c || 0, t: t, tx: !!r.t, chat: chat, ns: !!((chat && r.ns) || (stream && r.su)), who: by, stream: stream, sk: by + "|" + r.s + "|" + s.at, x: r.x || null, xt: r.xt || null, v: r.v || "", vt: r.vt || 0, xn: r.xn || "", xj: r.xj || "", mg: chat && /^(sm|m|im)$/.test(r.mg || "") ? r.mg : "", sn: chat ? 1 : 0 };
        // the partner's tool sends stat lines without crit, crit damage or base vs bonus, so a +1 crit pair reads as a
        // plain one: his stats show on the listing but never price a roll or an equip's headline (l.xp)
        if (l.x && (by === "Partner" || by === "VioletScanner")) l.xp = 1;
        if (r.sh && !chat) l.sh = String(r.sh).slice(0, 60);                                  // the shop's title (partner feed)
        if (typeof r.sx === "number" && typeof r.sy === "number" && !chat) { l.sx = r.sx; l.sy = r.sy; }   // where it stands (map x, y)
        return l;
    }
    // A shop seen without a channel (the scanner never opened Change Channel) inherits the channel another
    // scanner or stream saw the same seller's shop on, within three hours. A character is on one channel at a time.
    (function () {
      var sight = {};
      L.forEach(function (l) { if (l.c && !l.chat && l.s) (sight[String(l.s).toLowerCase()] || (sight[String(l.s).toLowerCase()] = [])).push(l); });
      var n = 0;
      L.forEach(function (l) {
        if (l.c || l.chat || !l.s) return;
        var ss = sight[String(l.s).toLowerCase()]; if (!ss) return;
        var best = null, bd = 3 * H + 1;
        ss.forEach(function (o) { var d = Math.abs(o.t - l.t); if (d < bd && (!l.r || !o.r || l.r === o.r)) { bd = d; best = o; } });
        if (best) { l.c = best.c; l.ci = true; if (!l.r && best.r) l.r = best.r; n++; }
      });
      if (n) mark("channels inferred " + n);
      // the same for the room: a shop doesn't move while it's open, so a sighting with no Free Market room takes the
      // room another scanner or stream saw the same seller's shop in, on the same channel, within three hours
      var rooms = {}, nr = 0;
      L.forEach(function (l) { if (l.c && !l.chat && l.s && l.r && l.r !== "chat" && !l.ri) (rooms[String(l.s).toLowerCase() + "|" + l.c] || (rooms[String(l.s).toLowerCase() + "|" + l.c] = [])).push(l); });
      L.forEach(function (l) {
        if (!l.c || l.chat || !l.s || l.r) return;
        var rs = rooms[String(l.s).toLowerCase() + "|" + l.c]; if (!rs) return;
        var best = null, bd = 3 * H + 1;
        rs.forEach(function (o) { var d = Math.abs(o.t - l.t); if (d < bd) { bd = d; best = o; } });
        if (best) { l.r = best.r; l.ri = true; nr++; }
      });
      if (nr) mark("rooms inferred " + nr);
    })();
    // A popup whose title, even cut short on the left, names another item was read off the wrong row (older watchers
    // attached it anyway): "curacy Scroll: Greater" on an Earring LUK Scroll, "roll: Greater" on Emerald Earrings.
    // Its stats are dropped so they never grade, tier or price the listing.
    (function () {
      var nk = function (x) { return String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, ""); };
      var norms = null, dropN = 0, memo = {};
      L.forEach(function (l) {
        if (!l.x || !l.xt || !l.xt.length) return;
        var a = nk(l.raw).replace("namecutoff", "").replace("tiercutoff", ""), b = nk(l.xt[0]);
        if (!a || b.indexOf(a.slice(0, 10)) === 0) return;
        var f = nk(String(l.xt[0]).replace(/\(\+\d+\)/g, "")); if (f.length < 10) return;
        var f2 = f.length >= 14 ? f.slice(0, -2) : f; if (a.indexOf(f2) >= 0) return;
        var mk0 = a + "|" + f2; if (memo[mk0] == null) {
          if (!norms) norms = Object.keys(DB).map(nk);
          var stem = a.replace(/(lesser|intermediate|greater|chaos|superior)$/, "");
          var owners = norms.filter(function (n) { return n.indexOf(f2) >= 0; });
          memo[mk0] = owners.length > 0 && !owners.some(function (n) { return n.indexOf(stem) === 0 || stem.indexOf(n) === 0 || n.slice(0, 12) === a.slice(0, 12); });
        }
        if (memo[mk0]) { l.x = null; l.xt = null; l.xj = ""; dropN++; }
      });
      if (dropN) mark("popups on the wrong row " + dropN);
    })();
    // A scroll whose tier was cut off joins the tier it's priced like, when one is close.
    var byN = {}; L.forEach(function (l) { if (!l.tl && !l.b) (byN[l.i] || (byN[l.i] = [])).push(l.u); });
    // The hover text gives the success rate, and the rate tells the tier: 100% Lesser, 60% Intermediate, 10% Greater.
    // Chaos scrolls succeed 10% of the time too, so a 10% says Greater or Chaos (Dec 25 2026: Chaos scrolls, 3-30x the
    // Greater's price, were filed as Greater): a row read as Chaos stays Chaos, the hover's own tier word ("...Scroll:
    // Chaos") decides a cut-off tier, and without it the tier whose price the listing sits on, when both are known.
    var RATE = { 100: "Lesser", 60: "Intermediate", 10: "Greater" };
    var rateTier = {};
    L.forEach(function (l) {
      var t = l.x && RATE[l.x.SUCCESS];
      if (!t) return;
      if (t === "Greater" && / Scroll: Chaos$/.test(l.i)) return;      // the row's own tier agrees with its 10%
      var hw = (l.xt || []).map(function (x) { var m = /Scroll: (Lesser|Intermediate|Greater|Chaos)\b/.exec(x); return m ? m[1] : ""; }).filter(Boolean)[0];
      var b = l.tl ? l.i : splitTier(l.i).b;
      if (!/Scroll$/.test(b)) {     // the row name was cut off, but the hover text has the full name
        var full = (l.xt || []).map(function (x) { var m = /([A-Za-z][A-Za-z.\- ]+Scroll)\b/.exec(x); return m ? m[1].trim() : ""; }).filter(Boolean)[0];
        if (full) b = snapScroll(full);
        // no full name in the hover either ("Two-handed Sword Attac", 10%): the one scroll whose name starts like this
        if (!full) {
          var pre = b.toLowerCase().replace(/\u2026$/, "").trim(), bases = {};
          if (pre.length >= 8) (DBB[pre.slice(0, 2)] || []).forEach(function (t) { if (t.indexOf(pre) === 0 && / scroll: /.test(t)) bases[t.split(": ")[0]] = 1; });
          var bk = Object.keys(bases);
          if (bk.length === 1) { var row = DB[bk[0] + ": " + t.toLowerCase()] || DB[Object.keys(DB).filter(function (k) { return k.indexOf(bk[0] + ": ") === 0; })[0]]; if (row) b = String(row[0]).split(": ")[0]; }
        }
      }
      // a cut-off tier whose hover names Chaos is Chaos, when the item list has that Chaos scroll (a row read as Greater keeps
      // Greater: its 10% agrees, and the hover may be the next row's)
      if (l.tl && hw === "Chaos" && t === "Greater" && /Scroll$/.test(b) && DB[b.toLowerCase() + ": chaos"]) t = "Chaos";
      // the row's own tier comes from its icon; a popup rate that disagrees wins only when the price agrees with it
      // (a 10% scroll at the 10% price, carrying a 60% popup from the next row, stays a 10%: no fake 80% deal)
      var nt = !l.tl && splitTier(l.i).t;
      if (nt && nt !== t && /Scroll$/.test(b)) {
        var an = byN[b + ": " + nt], ar = byN[b + ": " + t];
        if (an && ar && an.length >= 3 && ar.length >= 3 && Math.abs(Math.log(l.u / median(an))) < Math.abs(Math.log(l.u / median(ar)))) { delete l.x.SUCCESS; return; }
      }
      if (l.tl && t === "Greater" && !hw && /Scroll$/.test(b) && DB[b.toLowerCase() + ": chaos"]) {
        var ag = byN[b + ": Greater"], ac = byN[b + ": Chaos"];
        if (ag && ac && ag.length >= 3 && ac.length >= 3 && Math.abs(Math.log(l.u / median(ac))) < Math.abs(Math.log(l.u / median(ag)))) t = "Chaos";
      }
      if (/Scroll$/.test(b) && tieredBase(b)) { l.i = b + ": " + t; l.tl = false; rateTier[String(l.s).toLowerCase() + "|" + b + "|" + l.p] = t; }
    });
    L.forEach(function (l) { var t = l.tl && rateTier[String(l.s).toLowerCase() + "|" + l.i + "|" + l.p]; if (t) { l.i = l.i + ": " + t; l.tl = false; } });
    // a listing whose hover shows a success rate is a scroll: never price it as the weapon its cut name starts with
    // ...unless the name is a whole real item that isn't a scroll (Bronze Ore, Wolbi Throwing Stars): then the
    // success rate was a misread, and the listing stays the item it says it is
    L.forEach(function (l) {
      if (!(l.x && l.x.SUCCESS != null && !/scroll/i.test(l.i) && !/\u2026$/.test(l.i))) return;
      if (DB[String(l.i).toLowerCase()]) { delete l.x.SUCCESS; return; }
      l.i = l.i + " Scroll\u2026";
    });
    // A real item whose name starts a longer one (Two-Handed Sword / Two-handed Sword Attack Scroll, Black Knucklevest /
    // Black Knucklevest Pants): the shop list cuts the long name, and watchers before 2026.11.16.1 snapped it to the short
    // one. When the long item sells 3x or more above the short one's usual price, an unhovered listing of the short name
    // at half the long item's price or more could be either, so it's treated as cut off: never priced as the short item.
    // Below that it's the short item. A hovered copy with the short item's own stats always stays.
    (function () {
      var med = {}, buck = {}, held = 0;
      L.forEach(function (l) { if (!l.b && DB[String(l.i).toLowerCase()]) (med[l.i] || (med[l.i] = [])).push(l.u); });
      Object.keys(med).forEach(function (n) { var k = n.slice(0, 4).toLowerCase(); (buck[k] || (buck[k] = [])).push(n); });
      var cut = {};
      Object.keys(med).forEach(function (s) {
        var sl = s.toLowerCase() + " ", lim = 0;
        (buck[sl.slice(0, 4)] || []).forEach(function (n) {
          if (n.length <= sl.length || n.toLowerCase().indexOf(sl) !== 0 || med[n].length < 3) return;
          var lm = median(med[n]), low = med[s].filter(function (u) { return u < lm / 2; });
          if (low.length >= 3 && lm >= 3 * median(low) && (!lim || lm / 2 < lim)) lim = lm / 2;
        });
        if (lim) cut[s] = lim;
      });
      L.forEach(function (l) {
        var lim = cut[l.i]; if (!lim || l.u < lim) return;
        if (l.x && Object.keys(l.x).some(function (k) { return k !== "SUCCESS" && k.charAt(0) !== "_"; })) return;
        l.i = l.i + "…"; held++;
      });
      if (held) mark("short names held back as cut off " + held);
    })();
    // a colour item read without its colour (older watchers): the colour whose price it sits on, or left out
    var colBase = {}; Object.keys(COLOURS).forEach(function (b) { colBase[b] = Object.keys(COLOURS[b]).map(function (id) { return b + " (" + COLOURS[b][id] + ")"; }); });
    var colMed = {}; L.forEach(function (l) { Object.keys(colBase).forEach(function (b) { if (colBase[b].indexOf(l.i) >= 0 && !l.b) (colMed[l.i] || (colMed[l.i] = [])).push(l.u); }); });
    L.forEach(function (l) {
      var vs = colBase[l.i]; if (!vs) return;
      var near = vs.filter(function (v) { var a = colMed[v]; return a && a.length >= 3 && Math.abs(Math.log(l.u / median(a))) < Math.log(1.5); });
      l.i = near.length === 1 ? near[0] : l.i + "\u2026";
    });
    // A name that isn't a real item but is the start of several ("Green Mushroom", "Blue Chinese Undead...", or the same
    // with its last letter misread: "Blue Chinese Undeac") is the one whose price it sits on: Green Mushroom at 10 is the
    // Cap, at 30,000 the Hat. Only when that candidate is clearly closer than every other; else it stays cut off.
    var realMed = {}; L.forEach(function (l) { if (!l.b && DB[String(l.i).toLowerCase()]) (realMed[l.i] || (realMed[l.i] = [])).push(l.u); });
    var candCache = {}, fitN = 0;
    function candsOf(nm) {
      if (candCache[nm]) return candCache[nm];
      var base = String(nm).replace(/\u2026$/, "").toLowerCase().replace(/[^a-z0-9)]+$/, "").trim(), out = [];
      for (var cut = 0; cut <= 2 && !out.length; cut++) {
        var pre = cut ? base.slice(0, -cut) : base;
        if (pre.length < 8 || / scroll/.test(pre)) break;
        (DBB[pre.slice(0, 2)] || []).forEach(function (t) { if (t.indexOf(pre) === 0 && t !== base && !/ scroll/.test(t) && out.indexOf(DB[t][0]) < 0) out.push(DB[t][0]); });   // scrolls: stat and tier can't be told by price
      }
      return (candCache[nm] = out);
    }
    L.forEach(function (l) {
      if (l.b || l.tl || DB[String(l.i).toLowerCase()] || / Scroll/.test(l.i)) return;
      var cs = candsOf(l.i); if (!cs.length) return;
      // every candidate seen on the market is weighed; one never listed in the window is unlikely to be the one
      var fit = cs.map(function (c) { var a = realMed[c]; return { c: c, n: a ? a.length : 0, d: a ? Math.abs(Math.log(l.u / median(a))) : null }; }).filter(function (x) { return x.d != null; }).sort(function (a, b) { return a.d - b.d; });
      var pickC = "";
      if (cs.length === 1 && (!fit.length || fit[0].d < Math.log(4))) pickC = cs[0];
      else if (fit.length && fit[0].n >= 3 && fit[0].d < Math.log(2) && (fit.length === 1 || fit[1].d > Math.log(4))) pickC = fit[0].c;
      if (pickC) { l.i = pickC; l.nameFit = true; fitN++; }
      else if (!/\u2026$/.test(l.i) && cs.length > 1) l.i = l.i + "\u2026";
    });
    if (fitN) mark("names fitted by price " + fitN);
    L.forEach(function (l) {
      if (!l.tl) return;
      var best = "", bd = Math.log(2.5);
      ["Lesser", "Intermediate", "Greater", "Superior", "Chaos"].forEach(function (t) { var n = l.i + ": " + t, a = byN[n]; if (!a || a.length < 2) return; var d = Math.abs(Math.log(l.u / median(a))); if (d < bd) { bd = d; best = n; } });
      if (best) { l.i = best; l.tl = false; }
      else if (!/\u2026$/.test(l.i)) l.i = l.i + "\u2026";   // tier still unknown: a cut-off name, kept out of the table like other cut-offs
    });
    // A name that isn't a real item but is the start of one ("Overall Armor" is an Overall Armor scroll, "Return Scroll" is
    // one of twelve town scrolls, "lron Arrows for" with I read as l) is cut off too, and kept out of the table: the
    // board showed all four as items on Nov 29 2026, the scroll at up to 29,999 under Equips
    var cutN = 0;
    L.forEach(function (l) {
      var k = String(l.i).toLowerCase(); if (DB[k] || /\u2026$/.test(l.i)) return;
      var base = k.replace(/[^a-z0-9)]+$/, "").trim(); if (base.length < 6) return;
      var vs = [base, base.replace(/\bl(?=[bcdfghjkmnpqrstvwxz])/g, "i")];
      var hit = vs.some(function (v) { return (DBB[v.slice(0, 2)] || []).some(function (t) { return t.length > v.length && t.indexOf(v) === 0; }); });
      if (hit) { l.i = l.i + "\u2026"; cutN++; }
    });
    if (cutN) mark("start-of-name reads held back as cut off " + cutN);
    // Before 1:25 PM ET on Oct 17 the watchers guessed a cut-off tier from the text alone and often swapped
    // Greater and Intermediate (Greater is the 10% scroll and usually the cheaper one). Rows from before then are
    // checked against prices seen since, with the icon colour working: a row far off its own tier's price and
    // right on the other tier's is moved over. Only for scrolls where both tiers have 4+ recent prices 2x apart.
    var TIERCUT = Date.UTC(2026, 9, 17, 17, 25), tref = {};
    L.forEach(function (l) { if (l.t < TIERCUT || l.b || l.tl) return; var sp = splitTier(l.i); if (sp.t === "Greater" || sp.t === "Intermediate") (tref[sp.b + "|" + sp.t] || (tref[sp.b + "|" + sp.t] = [])).push(l.u); });
    L.forEach(function (l) {
      if (l.t >= TIERCUT || l.b || l.tl) return;
      var sp = splitTier(l.i); if (sp.t !== "Greater" && sp.t !== "Intermediate") return;
      var other = sp.t === "Greater" ? "Intermediate" : "Greater", a = tref[sp.b + "|" + sp.t], o = tref[sp.b + "|" + other];
      if (!a || !o || a.length < 4 || o.length < 4) return;
      var ma = median(a), mo = median(o); if (Math.max(ma, mo) < 2 * Math.min(ma, mo)) return;
      var da = Math.abs(Math.log(l.u / ma)), dob = Math.abs(Math.log(l.u / mo));
      if (da > Math.log(1.6) && dob < Math.log(1.3)) { l.i = sp.b + ": " + other; l.tierFixed = true; }
    });
    // Trade chat prices typed without the k: "Angel Halo 230" for an item that sells around 230,000 means 230k.
    // Only for chat (shop windows show the full number); the price is scaled by 1,000 or 1,000,000 when that lands
    // within 3x of what the item goes for in shops, and dropped when neither does.
    var shopMed = {}; L.forEach(function (l) { if (!l.chat && !l.b) (shopMed[l.i] || (shopMed[l.i] = [])).push(l.u); });
    Object.keys(shopMed).forEach(function (k) { shopMed[k] = shopMed[k].length >= 3 ? median(shopMed[k]) : 0; });
    L = L.filter(function (l) {
      var m = shopMed[l.i]; if (!l.chat || !m || l.u * 50 > m) return true;
      var fit = [1e3, 1e6].filter(function (f) { var v = l.u * f; return v >= m / 3 && v <= m * 3; })[0];
      if (!fit) return false;
      l.p *= fit; l.u *= fit; l.scaled = fit; return true;
    });
    // Far under what an NPC pays (Dec 2026: "Sells for 1" on a Blue-Ribboned Giftbox that an NPC buys for 75). Most
    // prices like that are a misread, a stack read as one, or a joke; a few are real sales, and those go too.
    // NPC_FLOOR 0.5 leaves sales and asks strictly under half the NPC price out of every price (exactly half
    // still counts); an item left with none has no price. It runs after trade chat's k/m scaling above, on the price of
    // one (a stack by its price each, stars and bullets by the set), and only on what the board shows: the scans
    // themselves are kept as they came in. When two items share a name (Maplemas Wreath: an ornament, and a Cash Shop hat
    // no NPC buys) nobody can tell which was sold, so the lowest price counts, and none if one of them has none.
    if (NPC_FLOOR) L = L.filter(function (l) { var v = vendorLow(l.i); return !(v && l.u < v * NPC_FLOOR); });
    // One shop, two spellings: the reader sometimes adds or drops a letter at the start or end of a name
    // ("sDububelly" for "Dububelly"). Two names that differ by one edge letter and were seen with the same
    // item at the same price within 6 hours are the same seller, so the rarer spelling joins the commoner one.
    var nameN = {}, byLst = {};
    L.forEach(function (l) { var n = String(l.s).toLowerCase(); nameN[n] = (nameN[n] || 0) + (l.chat ? 1 : 1000); /* a name read off a shop window counts far more than one from chat */ var k = l.i + "|" + l.u; (byLst[k] || (byLst[k] = [])).push(l); });
    var alias = {};
    Object.keys(byLst).forEach(function (k) {
      var g = byLst[k]; if (g.length < 2) return;
      for (var x = 0; x < g.length; x++) for (var y = x + 1; y < g.length; y++) {
        var a = String(g[x].s).toLowerCase(), b = String(g[y].s).toLowerCase(); if (a === b || Math.abs(g[x].t - g[y].t) > 6 * H) continue;
        var long = a.length > b.length ? a : b, short_ = long === a ? b : a;
        var edge = long.length === short_.length + 1 && short_.length >= 3 && (long.slice(1) === short_ || long.slice(0, -1) === short_);
        // trade chat: the same post read a few times can come out "wearsxx", "yearsxx", "yearskx". Same item, same price,
        // within half an hour and names at most 2 letters apart: one person.
        var chatTwin = (g[x].chat || g[y].chat) && Math.abs(g[x].t - g[y].t) <= 30 * 6e4 && short_.length >= 5 && lev(a, b, 2) <= 2;
        // shop windows misread one letter now and then ("Muckwuck" for "Muckywuck"): same item and price within half an hour
        var shopTwin = Math.abs(g[x].t - g[y].t) <= 30 * 6e4 && short_.length >= 5 && lev(a, b, 1) <= 1;
        if (!edge && !chatTwin && !shopTwin) continue;
        // a name read sure beats one that wasn't, then the spelling seen most
        var sa = !g[x].ns, sb = !g[y].ns;
        var keep = sa !== sb ? (sa ? a : b) : nameN[a] !== nameN[b] ? (nameN[a] > nameN[b] ? a : b) : (a.length <= b.length ? a : b), drop = keep === a ? b : a;
        if (!alias[keep]) alias[drop] = keep;
      }
    });
    if (Object.keys(alias).length) {
      var proper = {}; L.forEach(function (l) { var n = String(l.s).toLowerCase(); if (!alias[n] && !proper[n]) proper[n] = l.s; });
      var seenK = {}, keyOf = function (l) { return String(l.s).toLowerCase() + "|" + l.i + "|" + l.u + "|" + (l.b ? 1 : 0) + "|" + (l.so ? 1 : 0) + "|" + (l.oc || 0) + "|" + Math.floor(l.t / H); };
      L.forEach(function (l) { if (!alias[String(l.s).toLowerCase()]) seenK[keyOf(l)] = l; });
      L = L.filter(function (l) {
        var n = String(l.s).toLowerCase(), to = alias[n], hop = 0; while (to && alias[to] && hop++ < 5) to = alias[to];
        if (!to) return true;
        l.s = proper[to] || l.s; l.sk = l.who + "|" + l.s + "|" + (l.sk || "").split("|").slice(2).join("|");
        var k = keyOf(l), had = seenK[k];
        if (had) { if (l.so) had.so = true; if (l.x && !had.x) had.x = l.x; return false; }      // the same listing under the right name
        seenK[k] = l; return true;
      });
    }
    L.forEach(tipStats);
    sanitizeStats(L);
    learnBase(L);
    missingLines(L);
    // Spot holders: junk listed at a silly price just to keep a shop up (a Mushroom Spore for 50,000).
    // 1. more than 10x the item's median listing, when the item was seen 4 or more times;
    // 2. a Use or Etc item over 10,000 and over 500x what the NPC pays for it (catches items where most listings are spots),
    //    unless the players' own prices back it (sellersAgree below): furniture, boss sacks and coupons an NPC pays 1 to 500
    //    for sell at 20,000 and more, and every open one was hidden;
    // 3. listings that sold are trusted, unless they're over 30x the median (usually a spot swapped out, not a sale).
    var grp = {}; L.forEach(function (l) { if (!l.b) (grp[l.i] || (grp[l.i] = [])).push(l.u); });
    var gmed = {}; Object.keys(grp).forEach(function (k) { gmed[k] = grp[k].length >= 4 ? median(grp[k]) : 0; });
    // any item seen twice or more: the median of all its listings, for the placeholder check below
    // (the lower middle, so one placeholder among two listings doesn't pull it up)
    var gmed2 = {}; Object.keys(grp).forEach(function (k) { if (grp[k].length >= 2) { var sv = grp[k].slice().sort(function (a, b) { return a - b; }); gmed2[k] = sv[Math.floor((sv.length - 1) / 2)]; } });
    // what the item actually sells for: a Use or Etc item that keeps selling well above its NPC price
    // (Cash Shop coupons the NPC buys for 1 meso) is a real market, so its open listings aren't spots
    var sgrp = {}; L.forEach(function (l) { if (l.so && !l.b) (sgrp[l.i] || (sgrp[l.i] = [])).push(l.u); });
    var smed = {}; Object.keys(sgrp).forEach(function (k) { if (sgrp[k].length >= 3) smed[k] = median(sgrp[k]); });
    // A price the players themselves back: at least 3 different sellers ask or sold within 3x of it, it is at most 3x the
    // item's own median, and, when any sale is known, at most 3x the median sale. One or two shops agreeing isn't
    // enough: two placeholders at 9,999,999 agree as well. And at most 10x what the second cheapest seller asks, since
    // a crowd of placeholders makes the median itself (three real asks near 300, four at 66,666 and up).
    // Different sellers: a name that wasn't read for certain counts for nobody, and two names at most 2 letters
    // apart are one seller read twice (look-alike letters are joined further up).
    var bySel = {}; L.forEach(function (l) { if (!l.b) (bySel[l.i] || (bySel[l.i] = [])).push(l); });
    var sellersIn = function (ls) {
      var who = []; ls.forEach(function (l) {
        if (sname(l) !== l.s || !l.s) return; var n = String(l.s).toLowerCase();
        if (!who.some(function (w) { return w === n || Math.min(w.length, n.length) >= 5 && lev(w, n, 2) <= 2; })) who.push(n);
      });
      return who.length;
    };
    var sellersAgree = function (l) {
      if (!gmed2[l.i] || l.u > gmed2[l.i] * 3) return false;
      var so = sgrp[l.i]; if (so && l.u > median(so) * 3) return false;
      if (sellersIn(bySel[l.i].filter(function (x) { return x.u >= l.u / 3 && x.u <= l.u * 3; })) < 3) return false;
      var low = {}; bySel[l.i].forEach(function (x) { var k = String(x.s).toLowerCase(); if (!(low[k] <= x.u)) low[k] = x.u; });
      return l.u <= Object.keys(low).map(function (k) { return low[k]; }).sort(function (a, b) { return a - b; })[1] * 10;
    };
    var spotN = 0, showSpot = $("f-spot").checked;
    // An equip copy nobody read the stats of, priced above three quarters of the copies that were read, is likely a
    // scroll job or a misread price: tagged "stats not read, check before buying" and left out of every price
    // (Nov 30 2026). Needs 4 read copies of the item to judge.
    var fullRd = function (x) { return !!(x && x.SLOTS != null && Object.keys(x).some(function (k) { return /^[A-Z]+$/.test(k) && k !== "SLOTS" && k !== "UP" && typeof x[k] === "number"; })); };
    var rdP = {}; L.forEach(function (l) { if (!l.b && fullRd(l.x)) (rdP[l.i] || (rdP[l.i] = [])).push(l.u); });
    var p75 = {}; Object.keys(rdP).forEach(function (k) { var v = rdP[k]; if (v.length >= 4) { v.sort(function (a, b) { return a - b; }); p75[k] = v[Math.floor(0.75 * (v.length - 1))]; } });
    L.forEach(function (l) {
      if (l.b) return;
      var m = gmed[l.i], r = m ? l.u / m : 0, cat = category(l.i), row = dbRow(l.i), npc = row && row[6] ? row[6] : 0;
      // Equips are never thrown out as spot holders: one roll or a good scroll job can be worth 100x a plain one
      // (a +1 crit Work Gloves, 10 attack gloves). A pricey equip with unknown stats stays listed, tagged so you hover
      // it to see what it is, and is left out of typical and the roll bands until its stats are known.
      var eq = cat === "Weapons" || cat === "Equips";
      var tipUp = l.x && l.x._tip && Object.keys(l.x._tip).some(function (k) { return l.x._tip[k] > 0; });
      // a placeholder price (111,111,111,111 and the like) is over 1,000x what the item otherwise lists for: hidden as a
      // spot holder, equips too, since no roll or scroll job is worth a thousand plain copies (owner's call, Nov 28 2026:
      // every price is kept as sent and the nonsense filtered here, with no fixed meso ceiling)
      var m2 = gmed2[l.i];
      if (m2 && l.u > m2 * 1000) l.spot = true;
      else if (eq) {
        if (m && r > 10 && !tipUp) l.pricey = true;        // shown and counted as a sale, but kept out of typical
        else if (p75[l.i] && l.u > p75[l.i] && !fullRd(l.x) && !tipUp) { l.pricey = true; l.unreadHi = true; }
      }
      else if (m && r > 10 && (!l.so || r > 30)) l.spot = true;
      else if (!l.so && npc && (cat === "Use" || cat === "Etc" || cat === "Other") && l.u >= 10000 && l.u > npc * 500 && !nxOf(l.i) && !(smed[l.i] && l.u <= smed[l.i] * 3) && !sellersAgree(l)) l.spot = true;
      if (l.spot) spotN++;
    });
    // the arrow sales as read, before the line above drops the ones far over the median: where most sales are single
    // arrows, the bundles are exactly the sales it drops, and the self check (rule 7) has to see them to know of the mix
    ARROW_SALES = {}; L.forEach(function (l) { if (l.so && !l.b && ARROWS.test(l.i)) (ARROW_SALES[l.i] || (ARROW_SALES[l.i] = [])).push(l); });
    if (!showSpot) L = L.filter(function (l) { return !l.spot; });
    // An asking price of a billion mesos or more is a shop's "not for sale" sign (99,999,999,999 for an Undershirt,
    // 12,345,678,910 for a Razor): no sale has come near one (the biggest seen is 55M), so it never prices an
    // item, and the listing isn't shown. A sale is kept whatever its price. It comes after every step that reads the
    // item's other listings (chat scaling, spot holders), so taking it out changes nothing else: an earlier place
    // lowered their middle price and hid real listings as spot holders (Zenith Event Trophy at 1,111,111).
    var NOT_FOR_SALE = 1e9;
    L = L.filter(function (l) { return l.so || !(l.u >= NOT_FOR_SALE); });
    L.forEach(function (l) {
      var w = who[l.who] || (who[l.who] = { name: l.who, stream: l.stream, club: !l.stream && CREW.indexOf(l.who) > -1, sales: 0, rows: 0, shops: {}, days: {} });
      w.rows++; if (l.so && !l.b) w.sales++; if (!l.chat) w.shops[l.sk] = 1; w.days[new Date(l.t).toDateString()] = 1;
    });
    // A witness has to have earned it: a watcher that has caught 50+ sales, a stream, or the crew. Anyone can post
    // two rows under a fresh watcher id, so a fresh id neither sets a price nor vouches for a roll.
    var TRUST_SALES = 50;
    function trusted(name) { var w = name && who[name]; return !!(w && (w.stream || w.club || w.sales >= TRUST_SALES)); }
    MEDSTAT = {}; var stv = {};
    L.forEach(function (l) { if (!l.x || l.b) return; ["ATT", "MATT"].forEach(function (k) { if (l.x[k] != null) (stv[l.i + "|" + k] || (stv[l.i + "|" + k] = [])).push(l.x[k]); }); });
    Object.keys(stv).forEach(function (k) { if (stv[k].length >= 3) MEDSTAT[k] = median(stv[k]); });
    // Classic's item data has no base attack for weapons, so learn it: "att65 (+3)" in chat means an average roll is 62
    var bg = {};
    L.forEach(function (l) { if (!l.x || l.x.g == null) return; ["ATT", "MATT"].forEach(function (k) { if (l.x[k] != null) (bg[l.i + "|" + k] || (bg[l.i + "|" + k] = [])).push(l.x[k] - l.x.g); }); });
    Object.keys(bg).forEach(function (k) { MEDSTAT[k] = median(bg[k]); });
    var items = {};
    L.forEach(function (l) {
      var it = items[l.i] || (items[l.i] = { item: l.i, asks: [], sales: [], bids: [], all: [] });
      it.all.push(l);
      if (l.b) it.bids.push(l); else if (l.so) it.sales.push(l); else it.asks.push(l);
    });
    var ref = latest;
    var list = Object.keys(items).map(function (k) {
      var it = items[k];
      var tn = splitTier(k); it.baseName = tn.b; it.tier = tn.t;
      it.cat = category(k);
      it.n = it.sales.length + it.asks.length;
      it.salesN = it.sales.length;
      it.kind = it.sales.length >= 3 ? "sale" : "ask";
      it.sales.sort(function (a, b) { return b.t - a.t; });
      it.asks.sort(function (a, b) { return b.t - a.t; });
      // Typical leans hard on the present, because Classic prices move fast:
      // 1. the last 24 hours of sales when 5 or more sold in them;
      // 2. else the last 3 days of sales, when at least 3 sold;
      // 3. else the last 10 sales, but if today's asking prices sit well above them, the market has moved,
      //    so typical follows the low end of what sellers are asking today.
      var day = it.sales.filter(function (x) { return now - x.t <= DAY; });
      var d3 = it.sales.filter(function (x) { return now - x.t <= 3 * DAY; });
      var askNow = it.asks.filter(function (x) { return now - x.t <= DAY && !x.chat && !x.pricey; }).map(function (x) { return x.u; });
      var set, basis;
      if (it.cat === "Weapons" || it.cat === "Equips") { day = day.filter(function (x) { return !x.pricey; }); d3 = d3.filter(function (x) { return !x.pricey; }); }
      if (it.kind === "sale") {
        if (day.length >= 5) { set = day; basis = "24h"; }
        else if (d3.length >= 3) { set = d3.slice(0, 10); basis = "3d"; }
        else { set = it.sales.filter(function (x) { return !x.pricey; }).slice(0, 10); if (!set.length) set = it.sales.slice(0, 10); basis = "old"; }
      } else {
        // asking prices: shop listings when there are any. Trade chat and megaphone posts are asks from a named seller,
        // never sales, and only price an item nobody has seen in a shop; one typed or read wrong (3x off the rest) is left out
        var plain = it.asks.filter(function (x) { return !x.pricey; }), shopA = plain.filter(function (x) { return !x.chat; });
        basis = "ask";
        if (shopA.length) set = shopA.slice(0, 10);
        else if (plain.length) { set = chatAsks(plain.slice(0, 10)); basis = "chat"; }
        else set = it.asks.length ? it.asks.slice(0, 10) : it.sales.slice(0, 10);
      }
      var su = set.map(function (x) { return x.u; });
      it.typ = median(su); it.lo = quant(su, .25); it.hi = quant(su, .75); it.typN = su.length; it.typDay = basis === "24h";
      it.typSet = set; it.basis = basis; it.moved = false;
      // who supplied the sales behind the typical: a deal announced by the only person who set the price is no deal
      var tw = {}, strm = false; set.forEach(function (x) { if (x.who && trusted(x.who)) tw[String(x.who).toLowerCase()] = 1; if (x.stream) strm = true; }); it.typWho = Object.keys(tw).slice(0, 8);
      // How much to trust the typical: verified when fresh sales were caught by two trusted scanners or a stream
      // agrees; watched when one trusted scanner saw fresh sales; a lead when it rests on old sales or asking prices
      var fresh = basis === "24h" || basis === "3d";
      it.conf = fresh && (it.typWho.length >= 2 || (strm && it.typWho.length >= 1)) ? "verified" : fresh && it.typWho.length >= 1 ? "watched" : "lead";
      if (basis === "old" && askNow.length >= 3 && quant(askNow, .25) > it.typ * 1.15) {
        it.lo = quant(askNow, .1); it.typ = quant(askNow, .25); it.hi = median(askNow); it.moved = true; it.basis = "asknow";
      }
      // 4. a ceiling from what is buyable right now: when three or more different sellers are asking less than the
      //    sales say, the item is worth at most what the third-cheapest of them asks. A morning of sales at 205K
      //    cannot call a scroll a 205K item while a wall of shops is asking 100K for it, and a listing at 108K is
      //    not a deal. Equips are left alone here: their asks differ by roll and the bands below handle them.
      it.capped = false;
      if (it.kind === "sale" && it.cat !== "Weapons" && it.cat !== "Equips") {
        var askBy = {};
        it.asks.forEach(function (x) {
          if (now - x.t > DAY || x.chat || x.pricey || x.spot) return;
          if (it.typ >= 2000 && x.u < it.typ * 0.03) return;   // "1 for 1 mesos" misreads
          var sl = String(x.s).toLowerCase(), lastShop = sellerLast[sl] || 0, lastItem = itemLast[sl + "|" + x.i] || x.t;
          if (lastShop - lastItem > 5 * 6e4) return;           // the shop was seen since without it: sold or pulled
          if (!(sl in askBy) || x.u < askBy[sl]) askBy[sl] = x.u;
        });
        var askLow = Object.keys(askBy).map(function (k) { return askBy[k]; }).sort(function (a, b) { return a - b; });
        if (askLow.length >= 3 && askLow[2] < it.typ * 0.9) {
          it.typSales = it.typ; it.typ = askLow[2]; it.hi = Math.min(it.hi, askLow[2]); it.lo = Math.min(it.lo, askLow[2]);
          it.capped = true; it.cappedN = askLow.length; it.basis = "asks";
        }
      }
      // New pricing, shadow week (the owner OK'd Dec 1 2026; plan in project doc claude/typical-price-2026-12-01.md). Worked
      // out beside the old typical and kept in the private summary only ("v2"); nothing shows it until the switch.
      if (it.cat !== "Weapons" && it.cat !== "Equips") it.v2 = priceV2(it, now, sellerLast, itemLast);
      else if (PUMP_BUILD) it.v2k = v2keys(it, now, sellerLast, itemLast);   // equips: priced per grade when the summary is made (equipV2)
      // The switch (Dec 2 2026): an item with 3+ counted sales this week shows its new Sells for as its price, so the
      // board, cards, item pages, bots, Mega Deals and the price lookups all move together. The old typical lagged a
      // moving market by days: Armor Crafting Catalyst read 46K while it sold at 90K to 100K, Claw Attack 60% 667K
      // against 975K. Two guards, since a wrong price is worse than the old one:
      // 1. bundle goods read one at a time (arrows: "500" for a bundle of 1,000 logged as one arrow): when stacks of
      //    100+ sell at under a twentieth of the single price, the stack's price each is the price;
      // 2. any other new price 4x away from the old one is left alone and marked (v2.odd) until someone has looked at it.
      // Items under 3 counted sales keep the old number for now.
      if (V2_LIVE && it.v2 && !it.v2.thin && it.v2.sf > 0) {
        var sf2 = it.v2.sf, sk2 = it.v2.stacks || [], one2 = sk2.filter(function (q) { return q[0] === 1; })[0];
        var big2 = sk2.filter(function (q) { return q[0] >= 100 && q[1] > 0; }).sort(function (a, b) { return b[3] - a[3]; })[0];
        if (one2 && big2 && big2[1] < one2[1] / 20) { sf2 = big2[1]; it.v2.bundle = true; it.v2.sf = sf2; it.v2.la = big2[2] || sf2; it.v2.gb = Math.round(sf2 * 75) / 100; }
        if (!it.v2.bundle && !V2_LOOKED[it.item] && it.typ > 0 && (sf2 > it.typ * 4 || sf2 < it.typ / 4)) it.v2.odd = true;
        else {
          it.typOld = it.typ; if (it.v2.capped) { it.typSales = it.typSales || it.typ; it.cappedN = it.v2.shops; }
          it.typ = sf2; it.lo = it.v2.bundle ? sf2 : Math.min(it.v2.q1 || sf2, sf2); it.hi = it.v2.bundle ? sf2 : Math.max(it.v2.q3 || sf2, sf2);
          it.basis = it.v2.d1 >= 5 ? "24h" : it.v2.d3 >= 3 ? "3d" : "old"; it.typN = it.basis === "24h" ? it.v2.d1 : it.basis === "3d" ? it.v2.d3 : it.v2.n;
          it.capped = !!it.v2.capped; it.moved = false; it.v2.live = true;
          // an NPC pays as much as List at, or more: no advice to list it, the NPC is the better sale (what an NPC pays for
          // one; with two items of one name the lower, as in NPC_FLOOR)
          var npc = vendorLow(it.item); if (npc && (it.v2.la || sf2) <= npc) it.v2.npc = npc;
        }
      }
      // Equips: one name, very different items. Prices split into low, average and high rolls; known rolls
      // (hovered in game or written in chat) decide the bands when there are enough of them.
      var plainL = [], offL = [];   // filled below for equips: the chart line uses the same copies as the headline
      if (it.cat === "Weapons" || it.cat === "Equips") {
        it.equip = true;
        mergeReads(it.all);
        // lines no scroll mix or drop roll can explain, on stats buyers don't pay for, are misreads: dropped from the read
        it.all.forEach(function (l) {
          if (!l.x || l.b || l.x._dropped) return;
          var sp = scrollSplit(it.item, l); if (!sp || !sp.drop || !sp.drop.length) return;
          var nx = Object.assign({}, l.x); sp.drop.forEach(function (k) { delete nx[k]; delete nx[k + "_b"]; if (nx._tip) { nx._tip = Object.assign({}, nx._tip); delete nx._tip[k]; } if (nx._tipx) { nx._tipx = Object.assign({}, nx._tipx); delete nx._tipx[k]; } });
          delete nx._ss; nx._dropped = sp.drop.slice(); l.x = nx;
        });
        it.rolls = it.all.filter(function (x) { return !x.b && x.x && !pxp(x) && !x.pricey; }).map(function (x) { var p = rollPick(it.item, x); return { l: x, g: p ? sane(p.g, p.k, it.item, x) : null, k: p ? p.k : "", mv: p ? p.mv : {}, combo: p ? p.combo : "", su: slotsUsed(it.item, x) }; }).filter(function (r) { return r.g != null; }).sort(function (a, b) { return a.g - b.g || a.l.u - b.l.u; });
        // a copy whose stats no mix of real scrolls and a real drop roll can make was misread: it stays out of roll prices
        it.rollBad = 0;
        it.rolls = it.rolls.filter(function (r) { var sp = scrollSplit(it.item, r.l); if (sp && !sp.ok) { it.rollBad++; r.l.xodd = 1; return false; } return true; });
        // Roll prices: what each roll sold for in the last two weeks, two or more sales. A 10 ATT Work Gloves and a
        // clean one share a name and nothing else, so deals on equips are judged against the roll, never the name.
        // and by slots used: a pair with 4 of 5 slots left took a scroll (often a failed one), so it is priced only
        // against sales with the same slots left, never against clean ones. Listings without a slots read don't count.
        // Kept per slots used and per natural roll: "0|CRIT+1" is a clean pair with 1 more crit rate than base,
        // "2|ATT+6" took 2 scrolls for 6 attack. A clean +1 crit pair and a clean base pair never share a price.
        // Line prices (Nov 28 2026): a line is priced only from 3 or more of its own sales in 14 days, from 2 or more
        // sellers, with the same sale caught twice (same seller and price inside a day, any scanner) counted once.
        // A line with fewer has no price, and nothing borrows another line's.
        var byRoll = {}, rollWho = {}, rollMeta = {}, rollSel = {}, rollSeen = {};
        it.rolls.slice().sort(function (a, b) { return a.l.t - b.l.t; }).forEach(function (r) { if (!r.l.so || now - r.l.t > 14 * DAY || !trusted(r.l.who) || !rollKeyOk(it.item, r.l)) return; var su = slotsUsed(it.item, r.l); if (su == null) return; var rk = rollKey(it.item, r.l, su); if (!rk) return; var dk = rk + "|" + String(r.l.s).toLowerCase() + "|" + r.l.u; if (rollSeen[dk] && r.l.t - rollSeen[dk] < DAY) return; rollSeen[dk] = r.l.t; (byRoll[rk] || (byRoll[rk] = [])).push(r.l.u); rollMeta[rk] = { g: r.g, k: r.k }; (rollWho[rk] || (rollWho[rk] = {}))[String(r.l.who).toLowerCase()] = 1; (rollSel[rk] || (rollSel[rk] = {}))[String(r.l.s).toLowerCase()] = 1; });
        it.rollTyp = {}; Object.keys(byRoll).forEach(function (g) { var ns = Object.keys(rollSel[g]).length; if (byRoll[g].length >= DEALN && ns >= 2) it.rollTyp[g] = { typ: median(byRoll[g]), n: byRoll[g].length, ns: ns, g: rollMeta[g].g, k: rollMeta[g].k, who: Object.keys(rollWho[g] || {}).slice(0, 8) }; });
        // Identical copies only: the headline price of an equip is what a plain copy sells for (an average roll with no
        // scroll slots used). Copies known to be scrolled, failed or rolled high or low are priced in Price by roll and
        // never move the headline. With fewer than 3 plain copies sold, the usual sales are used minus the known odd ones.
        var hasSlH = !!(dbBase(it.item) || {}).SLOTS;
        it.rolls.forEach(function (r) { var su = slotsUsed(it.item, r.l); if (!r.combo && r.k !== "TOTAL" && (!hasSlH || su === 0)) plainL.push(r.l); else if (r.combo || (su || 0) > 0) offL.push(r.l); });
        var plainS = plainL.filter(function (x) { return x.so && !x.pricey && now - x.t <= 14 * DAY; }).sort(function (a, b) { return b.t - a.t; }).slice(0, 10);
        // The scanners named behind the price, and how sure it is, come from the copies the price rests on. Above they
        // were counted over every recent sale, read or not; a clean or hovered price uses read copies only, so a scanner
        // whose sales of the item were never hovered backs none of it. Dec 20 2026: Squishy Shoes showed Verified by
        // two scanners while one of them had only an unread sale. Verified can drop to Watched here, nothing lower,
        // and the price itself doesn't change.
        var readBacked = function (it) {
          var tw2 = {}, st2 = false;
          it.typSet.forEach(function (x) { if (x.who && trusted(x.who)) tw2[String(x.who).toLowerCase()] = 1; if (x.stream) st2 = true; });
          it.typWho = Object.keys(tw2).slice(0, 8);
          if (it.conf === "verified" && !(it.typWho.length >= 2 || (st2 && it.typWho.length >= 1))) it.conf = "watched";
        };
        it.typOff = 0; it.unreadTyp = false;
        // an equip that rolls stats is priced from copies whose stats were read (hovered in game): a sale nobody
        // hovered could be a 10 ATT pair or a clean one, and a handful of those skews the price either way
        var bb = dbBase(it.item) || {}, rollable = it.cat === "Weapons" || Object.keys(bb).some(function (k) { return k !== "SLOTS" && !/^REQ/.test(k) && bb[k]; }) ||
          it.all.some(function (x) { return x.x && Object.keys(x.x).some(function (k) { return /^(ATT|MATT|STR|DEX|INT|LUK|WDEF|MDEF|ACC|AVOID|HP|MP|SPEED|JUMP)$/.test(k) && x.x[k] > 0; }); });
        var hovS = it.sales.filter(function (x) { return x.x && !pxp(x) && !x.pricey && !x.b && now - x.t <= 14 * DAY && offL.indexOf(x) < 0; }).slice(0, 10);
        if (plainS.length >= 3) {
          var pu = plainS.map(function (x) { return x.u; });
          it.typ = median(pu); it.lo = quant(pu, .25); it.hi = quant(pu, .75); it.typN = pu.length; it.typSet = plainS; it.basis = "clean"; it.moved = false;
          readBacked(it);
        } else if (rollable && hovS.length >= 3) {
          var hu = hovS.map(function (x) { return x.u; });
          it.typ = median(hu); it.lo = quant(hu, .25); it.hi = quant(hu, .75); it.typN = hu.length; it.typSet = hovS; it.basis = "hovered"; it.moved = false;
          readBacked(it);
        } else if (rollable && it.typSet && it.typSet.some(function (x) { return !x.x || pxp(x); })) {
          it.unreadTyp = true; it.conf = "lead";      // rests on sales nobody hovered: shown as rough, never a deal
        } else if (it.kind === "sale" && offL.length && it.typSet) {
          var keep = it.typSet.filter(function (x) { return offL.indexOf(x) < 0; });
          if (keep.length >= 3 && keep.length < it.typSet.length) {
            var ku = keep.map(function (x) { return x.u; });
            it.typOff = it.typSet.length - keep.length;
            it.typ = median(ku); it.lo = quant(ku, .25); it.hi = quant(ku, .75); it.typN = ku.length; it.typSet = keep;
          }
        }
        var pts = it.all.filter(function (x) { return !x.b && !x.chat && !x.spot && !x.pricey && now - x.t <= 7 * DAY; }).map(function (x) { return x.u; }).sort(function (a, b) { return a - b; });
        if (pts.length >= 6) {
          var q1 = quant(pts, .25), q3 = quant(pts, .75);
          it.bands = { lo: median(pts.filter(function (v) { return v <= q1; })), mid: it.typ, hi: median(pts.filter(function (v) { return v >= q3; })), n: pts.length, from: "prices" };
          var hasSl0 = !!(dbBase(it.item) || {}).SLOTS, rk0 = it.rolls.filter(function (r) { return !hasSl0 || r.l.x.SLOTS != null; });   // complete reads only
          var kl = rk0.filter(function (r) { return r.g < 0; }).map(function (r) { return r.l.u; }), km = rk0.filter(function (r) { return r.g === 0; }).map(function (r) { return r.l.u; }), kh = rk0.filter(function (r) { return r.g > 0; }).map(function (r) { return r.l.u; });
          if (kl.length >= 2) it.bands.lo = median(kl);
          if (kh.length >= 2) it.bands.hi = median(kh);
          if (km.length >= 3) { it.bands.mid = median(km); it.bands.from = "rolls"; }   // the roll box shows it; the headline stays what the item sold for
          if (it.bands.lo > it.bands.mid) it.bands.lo = it.bands.mid;
          if (it.bands.hi < it.bands.mid) it.bands.hi = it.bands.mid;
        }
        // what each roll goes for: average, +1, +2... from every listing with a known roll
        it.gradeMed = {}; var gg = {}, hasSl = !!(dbBase(it.item) || {}).SLOTS;
        it.rolls.forEach(function (r) { if (now - r.l.t <= 14 * DAY && (!hasSl || r.l.x.SLOTS != null)) (gg[r.g] || (gg[r.g] = [])).push(r.l.u); });
        Object.keys(gg).forEach(function (g) { it.gradeMed[g] = { p: median(gg[g]), n: gg[g].length }; });
      }
      // the middle of the last 3 sales follows the typical: on equips the scrolled sales (pricey, or a roll above base) stay out, so a
      // 15M pair of 10 ATT Work Gloves never lands in the 2,000 average of the plain ones
      var l3 = it.sales.filter(function (x) { return !x.pricey && !(it.equip && x.x && !pxp(x) && rollOf(it.item, x) > 0) && !(it.equip && (!x.x || pxp(x)) && it.typ && x.u > it.typ * 3); });
      if (!l3.length) l3 = it.sales;
      it.last3 = !it.equip ? lastThree(it, l3) : l3.length ? median(l3.slice(0, 3).map(function (x) { return x.u; })) : 0;
      it.lastSale = it.sales[0] || null;
      it.vol = it.sales.reduce(function (a, x) { return a + x.p; }, 0);
      // every listing of the last day, cheapest first
      var live = it.asks.filter(function (x) { return (latest - x.t <= DAY || now - x.t <= DAY) && !(x.chat && it.typ && x.u < it.typ * 0.3) && !(it.typ >= 2000 && x.u < it.typ * 0.03); })   // "1 for 1 mesos" on a 20K item is a misread
        .sort(function (a, b) { return a.u - b.u || b.t - a.t; });
      // Cheapest now: the lowest listing seen in the last day whose shop nobody has seen since without it. The more
      // people scan, the sooner a sold or pulled listing is caught missing, so this stays fresh as scanners grow.
      live.forEach(function (x) {
        var sl = String(x.s).toLowerCase(), lastShop = sellerLast[sl] || 0, lastItem = itemLast[sl + "|" + x.i] || x.t;
        // gone only after a later visit with the item missing for over an hour: watchers re-send an unchanged listing
        // once an hour, so a visit sooner than that can't tell a listing that left from one that wasn't re-sent yet
        x.st = !x.chat && lastShop - lastItem > 65 * 6e4 ? "gone" : now - x.t < 2 * H ? "up" : "old";   // over 2 hours unseen: dimmed, may be gone
        markOne(x);
      });
      // Mega Deals first: a listing that could be a deal stays off the public board for its first 10 minutes, so Club and
      // Mega Deals holders see it first. Then it goes public.
      var fresh = live.filter(function (x) { if (!DEALS_ON && heldBy(it, x, now)) { HELD = Math.min(HELD, heldUntil(it, x)); return false; } return true; });
      // Where to buy, Cheapest now and deals use only shops you can walk to: an FM room on a channel a scanner actually
      // read. Trade chat, megaphones, FM Entrance boards and streams without a room still feed the prices in the
      // background. Club and Mega Deals also see chat posts there, since a seller's name is enough to whisper.
      // Where to buy lists every shop listing; ones without a room read sit below full locations (listRank). Cheapest
      // now is the cheapest shop listing seen in the last 24 hours that nobody has seen gone or sold since.
      // a megaphone post with a sure name fills For sale now for everyone when no shop listing is up (last 3 hours)
      var shopUp = fresh.some(function (x) { return !x.chat; });
      it.buy = fresh.filter(function (x) { return !x.chat || DEALS_ON || (!shopUp && x.mg && !x.ns && now - x.t <= 3 * H); });
      // one shop spot, one price, the same stats, two seller names inside two hours ("Unread", "UnReaden"): one of the
      // readings is wrong, so neither name is shown as fact (a wrong name sends buyers to the wrong player)
      var spotN = {};
      // the owner's partner reads names exactly (owner's call, Nov 28 2026): when his reading is in the group, his name
      // is the fact and only the other spellings are marked unsure; without him, every spelling in the group is
      function unsure(g) { var fact = g.filter(sure); g.forEach(function (x) { if (!sure(x) && (!fact.length || fact.every(function (f) { return String(f.s).toLowerCase() !== String(x.s).toLowerCase(); }))) x.nu = true; }); }
      // only equips with stats read: two sellers in one room can ask the same price for a scroll, but not for an equip with
      // the same stats and slots
      it.buy.forEach(function (x) { if (x.chat || !placed(x) || !x.x || x.x.SLOTS == null) return; var k = x.c + "|" + x.r + "|" + x.u + "|" + (x.x ? JSON.stringify(x.x) : "") + "|" + Math.floor(x.t / 72e5); (spotN[k] || (spotN[k] = [])).push(x); });
      Object.keys(spotN).forEach(function (k) { var g = spotN[k], names = {}; g.forEach(function (x) { names[String(x.s).toLowerCase()] = 1; }); if (Object.keys(names).length > 1) unsure(g); });
      // any item: one shop spot and price inside two hours under two look-alike names ("Asebi" and "Asobi", "Tamar" and
      // "Itamarr") is one shop read two ways. Two real sellers with look-alike names, same room, same item and price,
      // inside two hours almost never happens; a wrong name happens about once in 20 listings
      var spotL = {};
      it.buy.forEach(function (x) { if (x.chat || x.nu || !placed(x)) return; var k = x.c + "|" + x.r + "|" + x.u + "|" + Math.floor(x.t / 72e5); (spotL[k] || (spotL[k] = [])).push(x); });
      Object.keys(spotL).forEach(function (k) {
        var g = spotL[k]; if (g.length < 2) return;
        for (var a = 0; a < g.length; a++) for (var b = a + 1; b < g.length; b++) {
          var A = String(g[a].s || "").toLowerCase(), Bn = String(g[b].s || "").toLowerCase();
          if (A === Bn || Math.min(A.length, Bn.length) < 3) continue;
          if (lev(A, Bn, 3) <= 3 || ocrKey(A) === ocrKey(Bn)) unsure([g[a], g[b]]);
        }
      });
      // a listing priced at a small slice of the typical is almost always a misread (a quantity read as the price, a
      // stream frame caught mid-change): it stays in Where to buy, but never becomes Cheapest now
      // one rule, shared with the item card (Stage 5, Dec 15 2026). bestAt is the clock the pick was made on: the card
      // uses the same clock, so a listing crossing the 2 hour line between two refreshes cannot split the two.
      var still = nowEligible(it, now);
      it.bestAt = now; it.bestL = freshFirst(still, now);
      it.best = it.bestL ? it.bestL.u : 0;
      // A deal needs a typical that rests on sales: 3+ in the last 3 days. Asking prices and a lone old sale don't count.
      if (eachUnsure(it)) it.nc = 1;
      it.deal = cutNow(it, it.bestL);
      if (it.equip) {
        // Equips: only listings with their stats read, priced against their own roll's sales
        it.rd = [];
        var rdSeen = {};
        // the pump's own build lists held deals here too: this list is what the Mega Deals post reads, and members see a
        // deal at once. Nothing else on the item counts them, and fmGoPublic drops them before anything public is made.
        var pool = PUMP_BUILD ? nowEligible(Object.assign({}, it, { buy: live.filter(function (x) { return !x.chat; }) }), now) : still;
        pool.forEach(function (x) {
          if (!x.x || x.chat || pxp(x) || !rollKeyOk(it.item, x)) return;   // a partner read missing its crit line: unsure, never a deal
          if (!trusted(x.who)) return;                        // stats uploaded by a fresh watcher id prove nothing yet
          var g = rollOf(it.item, x); if (g == null) return;
          var su = slotsUsed(it.item, x); if (su == null) return;
          // judged only against the copy's own line (owner approved, Nov 28 2026): no grade, no neighbouring line
          var rt = dealLine(it, x); if (!rt) return;
          var off = 1 - x.u / rt.typ;
          if (off < 0.25 || off > 0.85 || rt.typ - x.u < 100) return;
          if (x.who && String(x.who).toLowerCase() === String(x.s).toLowerCase()) return;   // a seller's own watcher vouching for the seller's own roll
          // sold already: a sale by the same seller at the same price at or after this sighting
          if (it.sales.some(function (y) { return y.s === x.s && y.u === x.u && y.t >= x.t - 6e4; })) return;
          var dk = x.s + "|" + x.u + "|" + g; if (rdSeen[dk]) return; rdSeen[dk] = 1;
          var ks = keyStat(it.item, x.x, x.xj);
          var lk = rollKey(it.item, x, su);
          it.rd.push({ s: x.s, p: x.u, ask: x.p !== x.u ? x.p : undefined, q: x.q || 1, g: g, k: ks, v: ks && x.x[ks] != null ? x.x[ks] : null, slots: x.x.SLOTS != null ? x.x.SLOTS : null, used: su, up: x.x.UP, line: lk, typ: rt.typ, n: rt.n, ns: rt.ns, who: rt.who, grade: lineLabel(it.item, lk), by: x.who || "", t: x.t, r: x.r || "", c: x.c || 0, off: off, l: x });
        });
        it.rd.sort(function (a, b) { return b.off - a.off; });
        var rdOpen = it.rd.filter(function (d) { return DEALS_ON || !heldBy(it, d.l, now); });
        it.deal = rdOpen.length ? rdOpen[0].off : -1;
      }
      var days = {};
      // The chart line follows the headline (Dec 2026). An equip priced from clean copies
      // charts clean copies only; any other equip leaves out the copies known to be scrolled, failed or rolled high or
      // low. Like the headline, the line rests on sales only, not asks. Before, Work Gloves (Windia) headlined Clean 2K
      // while the line ended at 620K from scrolled copies.
      var onLine = it.equip && it.basis === "clean" ? new Set(plainL) : null, hovLine = it.equip && it.basis === "hovered" ? new Set(offL) : null;
      it.lineBasis = onLine ? "clean" : hovLine ? "usual" : it.equip ? "all" : "";
      // An equip priced from asking prices gets no line at all: a day's middle of asks for copies of every roll is no trend.
      var dotsOnly = askPriced(it);
      var lineCopy = function (x) { return onLine ? onLine.has(x) : !!x.x && !hovLine.has(x); }, lineSale = function (x) { return x.so && !x.pricey && !x.ol; };
      // ol marks a copy that is off the line. It sits on the listing itself, so the finished board visitors load has it too
      it.all.forEach(function (x) { x.ol = !!(onLine || hovLine) && !x.b && !lineCopy(x); });
      it.all.forEach(function (x) { if (x.b || dotsOnly) return; if (it.equip && !lineSale(x)) return; var d = new Date(x.t).toDateString(); (days[d] || (days[d] = [])).push(x.u); });
      var dk = Object.keys(days).sort(function (a, b) { return Date.parse(a) - Date.parse(b); });
      it.daily = dk.map(function (d) { return [Date.parse(d), median(days[d])]; });
      it.trend = it.daily.length >= 3 ? (it.daily[it.daily.length - 1][1] / it.daily[0][1] - 1) : -9;
      it.saleDays = it.sales.length ? Math.max(1, Math.ceil((it.sales[0].t - it.sales[it.sales.length - 1].t) / DAY)) : 0;
      // movement over 1, 3 and 7 full days, from sales only (tools/daychange.py)
      it.mv = it.equip ? [null, null, null] : dayMove(it.item);
      it.chg = it.mv[0] != null ? it.mv[0] : -9;
      var anyMv = it.mv.filter(function (v) { return v != null; });
      it.move = anyMv.length ? Math.abs(anyMv[0]) : -1;
      return it;
    });
    var byName = {}; list.forEach(function (i) { byName[i.item] = i; });
    selfCheck(list, byName, now);
    var sales = L.filter(function (l) { return l.so && !l.b; }), active = L.filter(function (l) { return !l.so && !l.b && (now - l.t <= DAY || latest - l.t <= DAY); });
    var whoAll = rankAll(), whoList = whoAll.slice(0, 10);     // the top 10 of everyone: club watchers, streams and the inbox
    return { list: list, byName: byName, L: L, sales: sales, active: active, latest: latest, who: whoList, whoAll: whoAll, spotN: spotN };
  }

  // ---------- self check: before anyone trusts a price, it has to hold up against the rest of the data.
  // Each failed check adds a flag to the item. A flagged item shows "Check" in the lists and its panel says why,
  // and its deals are shown greyed with no ping, so nobody acts on a number that might be a misread.
  var ARROWS = /\bArrows for (Bows|Crossbows)$/i, ARROW_SALES = {};
  // Windia's arrows sold both ways: no price, advice, range, change, last or cheapest price is shown on these five until the
  // size of each bundle can be told. By name, because a quiet week can look as if the sales agree. Other arrows, and Zenith's,
  // only get the doubt of rule 7 below while their sales don't agree
  var MIXED = { "Arrows for Bows": 1, "Arrows for Crossbows": 1, "Bronze Arrows for Bows": 1, "Iron Arrows for Bows": 1, "Iron Arrows for Crossbows": 1 };
  var MIXSAY = "No clear price", MIXWHY = "These arrows are sold one at a time and in bundles, and most scans can't tell which. A price could be for one arrow or for a whole bundle, so none is shown until we can tell.";
  // typHead keeps the worked out price for the members' head start and for the summary's own row; nothing shows it
  function noUnit(i) {
    i.mix = true; i.typHead = Math.max(i.typ || 0, i.typHead || 0); i.typ = i.lo = i.hi = i.best = i.last3 = 0; i.bestL = i.lastSale = null; i.deal = i.move = -1; i.chg = i.trend = -9;
    i.mv = [null, null, null]; i.daily = []; i.flags = [MIXWHY]; i.check = true; i.capped = i.moved = false; delete i.v2; delete i.typOld; delete i.typSales;
  }
  function selfCheck(list, byName, now) {
    list.forEach(function (i) {
      i.flags = [];
      if (!i.typ) return;
      var recent = i.all.filter(function (x) { return !x.b && now - x.t <= 3 * DAY; });
      // 1. a scroll tier whose prices are mixed up with the other tier (a misread tier)
      if (i.tier) {
        ["Lesser", "Intermediate", "Greater"].forEach(function (t) {
          if (t === i.tier) return; var o = byName[i.baseName + ": " + t];
          if (!o || !o.typ || o.n < 4 || Math.max(o.typ, i.typ) < 1.8 * Math.min(o.typ, i.typ)) return;
          var near = recent.filter(function (x) { return Math.abs(Math.log(x.u / o.typ)) < Math.log(1.3) && Math.abs(Math.log(x.u / i.typ)) > Math.log(1.6); }).length;
          if (recent.length >= 4 && near / recent.length >= 0.25) i.flags.push(Math.round(near / recent.length * 100) + "% of the last 3 days' prices match " + t + " (" + short(o.typ) + ") instead, so some rows may be the wrong tier");
          else if (Math.abs(Math.log(i.typ / o.typ)) < Math.log(1.15) && o.n >= 4 && i.n >= 4) i.flags.push("Typical matches the " + t + " tier almost exactly, which usually means tiers got mixed up");
        });
      }
      // An equip priced from clean copies is judged against clean copies, like with like. Streams
      // can't read stats, so for it check 2 would set a clean price against a mixed one: it is skipped. Check 3 compares
      // the clean price with last week's clean copies, not with every copy (Work Gloves: 1,899 clean against a mixed 500K).
      // Only when last week has 3 or more clean copies to compare with: with fewer, both checks stay as they were, so a
      // price with nothing like it to check against is still doubted the old way.
      var oldOf = function (clean) { return i.all.filter(function (x) { return !x.b && now - x.t > 4 * DAY && now - x.t <= 11 * DAY && (!clean || cleanCopy(i, x)); }).map(function (x) { return x.u; }); };
      var likeClean = cleanTyp(i), old = likeClean ? oldOf(true) : [];
      if (old.length < 3) { likeClean = false; old = oldOf(false); }
      // 2. our watchers and the streams disagree by more than 2x
      var mine = recent.filter(function (x) { return !x.stream; }).map(function (x) { return x.u; }), strm = recent.filter(function (x) { return x.stream; }).map(function (x) { return x.u; });
      if (!likeClean && mine.length >= 3 && strm.length >= 3) { var a = median(mine), b = median(strm); if (Math.max(a, b) > 2 * Math.min(a, b)) i.flags.push("Our watchers see about " + short(a) + " but streams see about " + short(b)); }
      // 3. typical jumped or crashed more than 2.5x in a week
      if (old.length >= 3 && i.typN >= 3) { var r = i.typ / median(old); if (r > 2.5 || r < 0.4) i.flags.push("Typical is " + (r > 1 ? r.toFixed(1) + "x" : Math.round((1 - r) * 100) + "% under") + " what it was last week (" + short(median(old)) + ")"); }
      // The members' deal strip and its pings keep the doubt as it was before clean prices were judged by clean copies:
      // checks 2 and 3 against every copy. i.checkDeals is set only where that differs from i.check, and only the strip reads it.
      var dealDoubt = false;
      if (likeClean) {
        if (mine.length >= 3 && strm.length >= 3 && Math.max(median(mine), median(strm)) > 2 * Math.min(median(mine), median(strm))) dealDoubt = true;
        var oldAll = oldOf(false); if (oldAll.length >= 3 && i.typN >= 3) { var r0 = i.typ / median(oldAll); if (r0 > 2.5 || r0 < 0.4) dealDoubt = true; }
      }
      // 4. everyone is listing well under typical: typical is stale, the "deals" are just today's price
      var ask = i.asks.filter(function (x) { return now - x.t <= DAY && !x.chat && !x.spot; }), sellers = {};
      ask.forEach(function (x) { sellers[String(x.s).toLowerCase()] = x.u; });
      var sv = Object.keys(sellers).map(function (k) { return sellers[k]; });
      if (sv.length >= 4 && median(sv) < i.typ * 0.65) i.flags.push(sv.length + " sellers today ask a median " + short(median(sv)) + ", well under typical " + short(i.typ) + ", so typical may be out of date");
      // 5. bundles that don't agree with singles (a misread quantity)
      var single = recent.filter(function (x) { return (x.q || 1) === 1; }).map(function (x) { return x.u; }), multi = recent.filter(function (x) { return (x.q || 1) > 1; });
      if (single.length >= 3 && multi.length) { var ms = median(single), bad = multi.filter(function (x) { return x.u > ms * 4 || x.u < ms / 4; }).length; if (bad >= 2) i.flags.push(bad + " bundle listings price out very differently from singles, so a quantity may be misread"); }
      // 7. an item sold in small stacks: the listings whose count was read (3 or more) cost well under the price each,
      // as far under as in check 4, so it rests on sales whose count was not read, or only guessed, and may be a stack's price
      if (!i.equip) {
        var counted = {}, stacked = false, uncounted = false;
        recent.forEach(function (x) {
          if (x.chat || x.stream) return;
          if (x.qg === 1 || (OFF_LADDER_WHO[x.who || ""] && (x.q || 1) === 1 && x.qg !== 2)) { uncounted = true; return; }
          counted[String(x.s).toLowerCase() + "|" + x.p] = x.u; if (x.q > 1 && x.q < 50) stacked = true;
        });
        var each = Object.keys(counted).map(function (k) { return counted[k]; });
        if (stacked && uncounted && each.length >= 3 && median(each) < i.typ * 0.65) i.flags.push("Listings whose count was read cost about " + short(median(each)) + " each, so " + short(i.typ) + " may be the price of a stack");
      }
      if (i.unreadTyp) i.flags.push("Rough price: the sales behind it weren't hovered, so their stats aren't known");
      // 6. an item sold in known stacks whose prices don't say which listings are stacks (BUNDLE_KIN)
      if (KIN_UNCLEAR[i.item]) i.flags.push("Sold in stacks of " + KIN_SIZE[i.item] + ", and these prices don't show which listings are one and which are a stack");
      // 7. arrows and crossbow bolts sell one at a time and in bundles, and a sale whose count wasn't read can be either. When
      // the last 7 days' sales as read (3 or more, also those the price leaves out as far off) don't agree, the dearest tenth 10 times the cheapest tenth or more, the price
      // could be per arrow or per bundle, so it isn't stated as a fact (no Sells for, deals or bot price). Arrows whose
      // sales agree keep their price.
      if (ARROWS.test(i.item)) {
        var w7 = (ARROW_SALES[i.item] || []).filter(function (x) { return now - x.t <= 7 * DAY; }).map(function (x) { return x.u; }).sort(function (a, b) { return a - b; });
        if (w7.length >= 3) { var lo7 = w7[Math.floor(w7.length * 0.1)], hi7 = w7[Math.min(w7.length - 1, Math.floor(w7.length * 0.9))]; if (hi7 >= 10 * lo7) i.flags.push("Sold one at a time and in bundles, and these sales (" + short(lo7) + " to " + short(hi7) + ") don't say which is which"); }
      }
      i.check = i.flags.filter(function (f) { return !/^Rough price/.test(f); }).length > 0;
      if (!ALTW && MIXED[i.item]) noUnit(i);
      if (dealDoubt && !i.check) i.checkDeals = true;
    });
  }

  // A price the site states as a fact: 3+ sales, nothing flagged, not rough, not a lead. Anything else shows a range
  // or nothing in the places that headline a number (mover, Popular, NPC badge, Big sales, deals, bots).
  // an equip whose price rests on asking prices: too few sales, or only old ones that today's asks sit well above
  function askPriced(i) { return !!i && !!i.equip && (i.kind === "ask" || i.basis === "asknow"); }
  function firm(i) { return !!i && i.kind === "sale" && !i.check && !i.unreadTyp && i.conf !== "lead" && (i.salesN || 0) >= 3; }
  // the same for the members' deal strip, with the doubt it had before clean prices were judged by clean copies
  function firmDeals(i) { return firm(i) && !i.checkDeals; }
  window.fmCheapNow = function (n, at) { var i = D && D.byName[n]; if (!i) return null; var c = cheapestNow(i, at || i.bestAt || Date.now()); return c ? { u: c.u, q: c.q || 1, t: c.t, s: c.s } : null; };
  window.fmFirm = function (n) { return D ? firm(D.byName[n]) : null; };

  // ---------- top cards
  var finderIdx = 0, finderTimer = null;
  function card(label, title, sub, icon, cls, onclick) {
    var d = el("div", "card" + (cls ? " " + cls : ""));
    if (icon && icon.classList && (icon.classList.contains("av") || icon.classList.contains("avb"))) d.appendChild(icon);
    else { var ic = el("span", "ic"); if (icon) ic.appendChild(icon); else ic.appendChild(el("span", "coin")); d.appendChild(ic); }
    var t = el("div"); var sm = el("small"); if (typeof label === "string") sm.textContent = label; else sm.appendChild(label); t.appendChild(sm);
    var st = el("strong"); if (typeof title === "string") st.textContent = title; else st.appendChild(title); t.appendChild(st);
    if (sub) { var sb = el("span", "sub"); if (typeof sub === "string") sb.textContent = sub; else sb.appendChild(sub); t.appendChild(sb); }
    d.appendChild(t);
    if (onclick) { d.tabIndex = 0; d.setAttribute("role", "button"); d.addEventListener("click", onclick); d.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onclick(); } }); }
    return d;
  }
  // ---------- lifetime ranks: the ledger the Scanner ranks job keeps, topped up with everything loaded right now
  var RANKS = null;
  // the Eastern day (daylight time included), as tools/ranks.py counts it; cached per hour, since clocks change on the hour
  var ETF = null, ETC = {};
  try { ETF = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }); } catch (e) {}
  function etDay(t) {
    var h = Math.floor(t / 36e5);
    if (ETC[h]) return ETC[h];
    var d = ""; try { d = ETF ? ETF.format(new Date(h * 36e5)) : ""; } catch (e) {}
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) d = new Date(t - 5 * 3600e3).toISOString().slice(0, 10);
    return (ETC[h] = d);
  }
  // the name the ledger counts a scanner's scans under, when it isn't their own (Dec 1 2026: the Partner's scans count for
  // Maya, never paid). ranks.json keys it by the name the scans are filed under (Dec 20 2026, P8: no install tag in a
  // public file); a ranks.json from before then was keyed by tag, so that still works until the next ranks run
  function rankAs(s) { var as = RANKS && RANKS.as, k = String(s && s.who || ""), t = String(s && s.inbox || "").replace("fast-", "").slice(0, 4), own = Object.prototype.hasOwnProperty; return !as || typeof as !== "object" ? "" : own.call(as, k) && typeof as[k] === "string" ? as[k] : /^[0-9a-f]{4}$/.test(t) && own.call(as, t) && typeof as[t] === "string" ? as[t] : ""; }
  function rankAll() {
    var live = {}, streamSet = {};
    ((RANKS && RANKS.stream) || []).forEach(function (n) { streamSet[n] = 1; });
    scans.forEach(function (s) {
      if (!Array.isArray(s.rows)) return;
      var asN = rankAs(s);
      if (!asN && offLadder(s)) return;
      var by = asN || String(s.by || s.who || "Maya").slice(0, 24), st = Date.parse(s.at), chat = /chat/.test(s.src || "");
      if (s.by) streamSet[by] = 1;
      var w = live[by] || (live[by] = {});
      s.rows.forEach(function (r) {
        var sl = String(r.s).toLowerCase(); if (ownShop(sl)) return;
        var day = etDay(r.t ? r.t * 1000 : st), c = w[day] || (w[day] = [0, {}, 0]);
        c[2]++; if (r.so && r.k !== "b") c[0]++; if (!chat) c[1][r.s + "|" + s.at] = 1;
      });
    });
    // the same person under two spellings (khrayer from a stream, Khrayer from a watcher) is one scanner, shown
    // under the spelling with a capital, else the one seen first
    var ALIAS = {};
    // one watcher install (same inbox id) that posted under two names, say a typed name and then the name read
    // off the screen, is one scanner shown under its newest name
    ALIAS.yinisera = "yint";   // same scanner, a fresh install that now reads its name off the screen
    var ALIASTO = { yinisera: "Yint" }, latest = {};
    // one player's second PC, folded by the ledger (tools/ranks.py fold): pebblo-5e5e is pebblo
    Object.keys((RANKS && RANKS.fold) || {}).forEach(function (n) { ALIAS[n.toLowerCase()] = String(RANKS.fold[n]).toLowerCase(); ALIASTO[n.toLowerCase()] = RANKS.fold[n]; });
    scans.forEach(function (s) { if (s.inbox && s.who) { var cur = latest[s.inbox]; if (!cur || Date.parse(s.at) > cur.t) latest[s.inbox] = { n: String(s.who).slice(0, 24), t: Date.parse(s.at) }; } });
    scans.forEach(function (s) { if (s.inbox && s.who && latest[s.inbox] && latest[s.inbox].n.toLowerCase() !== String(s.who).toLowerCase()) { ALIAS[String(s.who).toLowerCase()] = latest[s.inbox].n.toLowerCase(); ALIASTO[String(s.who).toLowerCase()] = latest[s.inbox].n; } });
    var fold = {}, canonN = function (n) { var k = ALIAS[n.toLowerCase()] || n.toLowerCase(); if (k !== n.toLowerCase()) n = ALIASTO[n.toLowerCase()] || n; if (!fold[k] || (/^[A-Z]/.test(n) && !/^[A-Z]/.test(fold[k]))) fold[k] = n; return k; };
    Object.keys(RANKS && RANKS.who || {}).forEach(function (n) { if (n !== "VioletScanner" && n !== "Partner") canonN(n); }); Object.keys(live).forEach(canonN);
    // the ledger's rows of one scanner hold the same scans twice (ranks.py joins them too): the bigger count of a day, never the sum
    var merge = function (src, same) { var o = {}; Object.keys(src).forEach(function (n) { var k = ALIAS[n.toLowerCase()] || n.toLowerCase(), d = o[k] || (o[k] = {}); Object.keys(src[n]).forEach(function (day) { var a = src[n][day], b = d[day]; if (!b) { d[day] = Array.isArray(a) ? a.slice() : a; return; } if (Array.isArray(a) && Array.isArray(b)) { if (same) { for (var q = 0; q < 3; q++) b[q] = Math.max(b[q], a[q]); return; } b[0] += a[0]; if (typeof a[1] === "object" && typeof b[1] === "object") Object.keys(a[1]).forEach(function (x) { b[1][x] = 1; }); else b[1] += a[1]; b[2] += a[2]; } }); }); return o; };
    var ledSrc = Object.assign({}, (RANKS && RANKS.who) || {}); ["VioletScanner", "Partner"].forEach(function (n) { delete ledSrc[n]; });
    var led = merge(ledSrc, true), names = {}, wk = etDay(Date.now() - 7 * 864e5); live = merge(live);
    Object.keys(led).forEach(function (n) { names[n] = 1; }); Object.keys(live).forEach(function (n) { names[n] = 1; });
    var streamSetL = {}; Object.keys(streamSet).forEach(function (n) { streamSetL[n.toLowerCase()] = 1; }); streamSet = streamSetL;
    var out = Object.keys(names).map(function (n) {
      var a = led[n] || {}, b = live[n] || {}, days = {}, w = { name: fold[n] || n, stream: !!streamSet[n], club: !streamSet[n] && CREW.indexOf(fold[n] || n) > -1, sales: 0, shopsN: 0, daysN: 0, week: 0, rows: 0 };
      Object.keys(a).forEach(function (d) { days[d] = 1; }); Object.keys(b).forEach(function (d) { days[d] = 1; });
      Object.keys(days).forEach(function (d) {
        var x = a[d] || [0, 0, 0], y = b[d] ? [b[d][0], Object.keys(b[d][1]).length, b[d][2]] : [0, 0, 0];
        var sl = Math.max(x[0], y[0]), sh = Math.max(x[1], y[1]), rw = Math.max(x[2], y[2]);
        w.sales += sl; w.shopsN += sh; w.rows += rw; if (rw) w.daysN++; if (d >= wk) w.week += sl;
      });
      return w;
    }).filter(function (w) { return w.rows > 0; });
    out.sort(function (a, b) { return b.sales - a.sales || b.rows - a.rows || a.name.localeCompare(b.name); });
    out.forEach(function (w, k) { w.rank = k + 1; });
    return out;
  }
  // ---------- badges: a rank badge for the top 10, and a tier everyone earns by the sales they've caught
  var TIERS = [[100000, "Mythic", "mythic"], [50000, "Titan", "titan"], [25000, "Immortal", "immortal"], [10000, "Legend", "tlegend"], [5000, "Monarch", "monarch"], [2500, "Royal", "royal"], [1000, "Tycoon", "tycoon"], [400, "Broker", "broker"], [150, "Trader", "trader"], [50, "Merchant", "merchant"], [10, "Apprentice", "apprentice"], [0, "Scout", "scout"]];
  function tierOf(n) { for (var k = 0; k < TIERS.length; k++) if (n >= TIERS[k][0]) return { name: TIERS[k][1], cls: TIERS[k][2], next: k ? TIERS[k - 1] : null, at: TIERS[k][0] }; }
  var CROWN_SVG = '<img src="assets/superstar@4x.png" alt="" style="width:100%;height:100%;object-fit:contain;image-rendering:pixelated">';
  var GEM = { mythic: "✦", titan: "⬢", immortal: "✧", tlegend: "★", monarch: "♛", royal: "♛", tycoon: "◆", broker: "◆", trader: "●", merchant: "●", apprentice: "●", scout: "○" };
  function rankBadge(r) {
    var b = el("span", "rbadge r" + Math.min(r, 4)); b.title = r === 1 ? "Number one scanner: wears the Crown" : r <= 3 ? "Top 3 scanner" : "Top 10 scanner";
    if (r === 1) b.innerHTML = CROWN_SVG; else b.textContent = r;
    return b;
  }
  function tierBadge(w) {
    var t = tierOf(w.sales), b = el("span", "tbadge " + t.cls); b.appendChild(el("i", null, GEM[t.cls])); b.appendChild(document.createTextNode(t.name));
    b.title = t.name + ": " + fmt(w.sales) + " sales caught" + (t.next ? ". " + t.next[1] + " at " + fmt(t.next[0]) : ". The top tier.");
    return b;
  }
  // scanner pictures: the character's sprite from classicrank.com's public API, looked up by name in batches of 20 and
  // remembered for a day. A name alone can belong to somebody else, and no picture beats a wrong one, so only a scanner
  // whose name is a character's is looked up (a stream's is a channel's name), in the world its scans come from
  // (ranks.json "world": none said = Windia, "both" = only when one character has that name). The letter stays otherwise.
  // NOPIC: names whose picture there is known to be wrong
  var PHOTOS = loadLS("fm-photos2", {}), PHOTO_Q = [], PHOTO_T = null, PHOTO_WAIT = {}, NOPIC = { maya: 1 }, PHOTO_DOWN = 0;
  // PHOTO_DOWN: classicrank.com gave no answer (it says 429 when asked too often): ask nothing more for 10 minutes, then ask for all of them again.
  // Not saved, so the next visit asks again; without it every redraw of the ranks asked again and kept it at 429.
  try { localStorage.removeItem("fm-photos"); } catch (e) {}
  function photoWorld(k) {
    var w = (RANKS && RANKS.world) || {}, n = Object.keys(w).filter(function (x) { return x.toLowerCase() === k; })[0];
    return (n && String(w[n])) || "windia";
  }
  function photoPick(list, k) {
    var w = photoWorld(k), same = list.filter(function (c) { return c && c.photo && String(c.name || "").toLowerCase() === k && (w === "both" || c.world === w); });
    return same.length === 1 ? same[0].photo : "";
  }
  function photoOk(k) {
    if (NOPIC[k] || !RANKS || !RANKS.who) return false;
    return !(RANKS.stream || []).some(function (n) { return String(n).toLowerCase() === k; }) && !scans.some(function (s) { return s.by && String(s.by).toLowerCase() === k; });
  }
  function photoFlush() {
    PHOTO_T = null; var names = PHOTO_Q.splice(0, 20); if (!names.length) return;
    fetch("https://classicrank.com/api/v1/characters?names=" + encodeURIComponent(names.join(",")) + "&fields=world,name,photo").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !Array.isArray(j.data)) throw new Error("no answer");      // asked again on the next visit, not remembered as "no picture"
      names.forEach(function (n) { var k = n.toLowerCase(); PHOTOS[k] = { u: photoPick(j.data, k), t: Date.now() }; (PHOTO_WAIT[k] || []).forEach(function (cb) { cb(PHOTOS[k].u); }); delete PHOTO_WAIT[k]; });
      saveLSRaw("fm-photos2", JSON.stringify(PHOTOS));
    }).catch(function () { PHOTO_DOWN = Date.now() + 6e5; PHOTO_Q.length = 0; if (PHOTO_T) { clearTimeout(PHOTO_T); PHOTO_T = null; } PHOTO_WAIT = {}; });
    if (PHOTO_Q.length) PHOTO_T = setTimeout(photoFlush, 2500);
  }
  function charPhoto(name, cb) {
    if (!/^[A-Za-z0-9]{3,13}$/.test(name)) return;
    var k = name.toLowerCase(), c = PHOTOS[k];
    if (!photoOk(k)) return;
    if (c && Date.now() - c.t < 864e5) { if (c.u) cb(c.u); return; }
    if (Date.now() < PHOTO_DOWN) return;
    if (!PHOTO_WAIT[k]) { PHOTO_WAIT[k] = []; PHOTO_Q.push(name); }
    PHOTO_WAIT[k].push(cb);
    if (!PHOTO_T) PHOTO_T = setTimeout(photoFlush, 400);
  }
  function avatarPhoto(name) {
    var a = avatar(name);
    charPhoto(name, function (u) { var im = new Image(); im.alt = ""; im.onload = function () { a.textContent = ""; a.style.background = "var(--panel2)"; a.classList.add("pic"); a.appendChild(im); }; im.src = u; });
    return a;
  }
  function avatarBadged(w, r) { var a = el("span", "avb"); a.appendChild(avatarPhoto(w.name)); a.appendChild(rankBadge(r)); return a; }
  function finderCard() {
    var w = D.who, n = w.length; if (!n) return card("Top scanner", "Nobody yet", "Start FM Watcher to add prices", null, "finder", openRanks);
    finderIdx = finderIdx % n; var f = w[finderIdx], r = finderIdx + 1;
    var lab = el("span"); lab.appendChild(el("span", "rank" + (r === 1 ? " gold" : ""), (r === 1 ? "THE CROWN · #1" : (f.stream ? "STREAMER #" : "TOP SCANNER #") + r)));
    var sub = el("span", "fsub"); sub.appendChild(tierBadge(f)); if (f.club) sub.appendChild(el("span", "clubtag", "Club")); sub.appendChild(document.createTextNode(fmt(f.sales) + " sales · " + fmt(f.shopsN) + " shops"));
    var d = card(lab, f.name, sub, avatarBadged(f, r), "finder" + (r === 1 ? " crowned" : ""), openRanks);
    d.id = "finder"; d.setAttribute("aria-label", "Top scanner number " + (finderIdx + 1) + ": " + f.name + ". Open the ranks.");
    d.appendChild(el("span", "of", (finderIdx + 1) + " / " + n));
    var bar = el("span", "bar2"), bi = el("i"); bar.appendChild(bi); d.appendChild(bar);
    if (n > 1) requestAnimationFrame(function () { bi.classList.add("go"); });
    return d;
  }
  function rotateFinder() {
    clearInterval(finderTimer);
    finderTimer = setInterval(function () { if (!D || D.who.length < 2 || document.hidden) return; finderIdx = (finderIdx + 1) % D.who.length; var old = $("finder"); if (old) old.replaceWith(finderCard()); }, 6000);
    // the board on the left is the live one; the rotating card only lives on if something still asks for it
  }
  // header: how many people are in the Discord and how many are on right now
  fetch("https://api.maplefm.gg/public/stats").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (!j || !j.members || j.members < 25 || !$("disccnt") || !$("discpill")) return; var c = $("disccnt");   // a tiny number reads as an empty room; show it once the server has some people in it c.textContent = " " + fmt(j.members) + (j.online ? " · " + fmt(j.online) + " on" : ""); c.hidden = false;
    $("discpill").title = fmt(j.members) + " in the Club FM Discord, " + fmt(j.online) + " online now. Price checks, scanner help, and the live feed.";
  }).catch(function () {});
  // One walk over every listing per board (redone after a minute, since "live" and "today" move with the clock),
  // shared by the cards, the streamer strip and the live pill, instead of one walk each on every redraw.
  function Lstat() {
    if (!D || !D.L) return null;
    // the server's board brings its own walk; it stands for a few minutes (the server rebuilds every 4 or so)
    var now = Date.now(), c = D._lst; if (c && c.at && now - c.at < (D.snap && D.snapAt && c.at <= D.snapAt + 1e3 ? 6 * 6e4 : 60e3)) return c;
    var live = {}, liveSt = {}, shops = {}, spots = {}, sc = {}, st = {}, by = {}, lastT = 0, L = D.L;
    for (var k = 0; k < L.length; k++) {
      var l = L[k], age = now - l.t; if (l.t > lastT) lastT = l.t;
      if (!l.chat && !l.stream && l.who && age < 15 * 6e4) live[String(l.who).toLowerCase()] = 1;
      // a stream reading shops right now counts as a scanner too (its rows reach the board a few minutes late)
      if (l.stream && l.who && age < 20 * 6e4) liveSt[String(l.who).toLowerCase()] = 1;
      if (!l.chat && age <= DAY) { if (l.s) shops[String(l.s).toLowerCase() + "|" + (l.c || 0)] = 1; if (l.r && l.c && /^FM\d+$/.test(l.r)) spots[l.r + "|" + l.c] = 1; if (l.who) (l.stream ? st : sc)[String(l.who).toLowerCase()] = 1; }
      if (l.stream && age <= 7 * DAY) { var w = by[l.who] || (by[l.who] = { name: l.who, rows: 0, sales: 0, last: 0, shops: {} }); w.rows++; if (l.so && !l.b) w.sales++; if (l.t > w.last) w.last = l.t; if (l.s) w.shops[l.s] = 1; }
    }
    var n = Object.keys(shops).length;
    return (D._lst = { at: now, lastT: lastT, live: Object.keys(live).length, liveSt: Object.keys(liveSt).length, streams: by, cov: n ? { shops: n, spots: Object.keys(spots).length, scanners: Object.keys(sc).length, streams: Object.keys(st).length } : null });
  }
  // Scanners uploading in the last 15 minutes, FM Watcher and the browser scanner alike, counted by the server
  // (/public/scanners, one per person); the board's own rows are the fallback when the server can't be reached.
  var LIVE_N = -1, LIVE_AT = 0;
  function loadLive() {
    if (Date.now() - LIVE_AT < 60e3) return; LIVE_AT = Date.now();
    fetch((window.FM_API || "https://api.maplefm.gg") + "/public/scanners").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || typeof j.live !== "number") return;
      var was = LIVE_N; LIVE_N = j.live; if (was !== LIVE_N && D) renderCards();
    }).catch(function () {});
  }
  setInterval(function () { if (!document.hidden) loadLive(); }, 90e3);
  // scanners now: players (the server's count, or the board's own) plus streams reading shops
  function liveScanners() { loadLive(); var s = Lstat(), b = s ? s.live : 0; return Math.max(LIVE_N, b) + (s ? s.liveSt : 0); }
  function coverage24() { var s = Lstat(); return s ? s.cov : null; }
  // Share: the link to this item on the board, or a price card image for Discord and chat
  function shareBox(i) {
    var box = el("div", "share");
    var link = el("button", "sh", "🔗"); link.type = "button"; link.title = "Copy a link to this item: it opens this card, and shows the picture and price when pasted in Discord";
    var img = el("button", "sh", "🖼️"); img.type = "button"; img.title = "Copy a price card image (or download it)"; img.setAttribute("aria-label", "Copy a price card image");
    function flash(b, t) { var o = b.textContent; b.textContent = t; b.classList.add("done"); setTimeout(function () { b.textContent = o; b.classList.remove("done"); }, 1400); }
    // the link names the world: without it a friend saw their own world's price, not the one that was shared. Zenith's goes
    // to the board, because the /c/ preview carries Windia's price
    link.addEventListener("click", function (e) { e.stopPropagation(); var w = "?w=" + WORLD.toLowerCase(), url = !ALTW && ITEMPAGES[i.item] ? "https://maplefm.gg/c/" + itemSlug(i.item) + "/" + w : "https://maplefm.gg/" + w + "#item=" + encodeURIComponent(i.item); (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { flash(link, "✓"); }, function () { prompt("Copy this link", url); }); });
    img.addEventListener("click", function (e) { e.stopPropagation(); priceCard(i).then(function (blob) {
      var ok = window.ClipboardItem && navigator.clipboard && navigator.clipboard.write;
      var p = ok ? navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]) : Promise.reject();
      p.then(function () { flash(img, "✓"); }, function () { var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = i.item.replace(/[^\w]+/g, "-") + "-clubfm.png"; a.click(); flash(img, "⬇"); });
    }); });
    // the watchlist star: the price list no longer carries one on every row, so an item is watched from its own card
    var st = el("button", "sh cstar"); st.type = "button"; function face() { var w = !!WATCH[i.item]; st.textContent = w ? "★" : "☆"; st.appendChild(el("span", "cw", w ? " Watching" : " Watch")); st.setAttribute("aria-pressed", w); st.setAttribute("aria-label", (w ? "Watching " : "Watch ") + showName(i.item)); st.title = w ? "On your watchlist. Tap to take it off" : "Add to your watchlist"; } face();
    st.addEventListener("click", function (e) { e.stopPropagation(); if (WATCH[i.item]) delete WATCH[i.item]; else WATCH[i.item] = { t: Date.now() }; saveLS("fm-watch", WATCH); face(); $("wcount").textContent = Object.keys(WATCH).length; if (state.wonly) renderView(); });
    st.dataset.fk = "star"; link.dataset.fk = "link"; img.dataset.fk = "pic";
    box.appendChild(st); box.appendChild(link); box.appendChild(img); return box;
  }
  function priceCard(i) {
    var W = 640, Hh = 336, c = document.createElement("canvas"); c.width = W * 2; c.height = Hh * 2; var g = c.getContext("2d"); g.scale(2, 2);
    var grad = g.createLinearGradient(0, 0, W, Hh); grad.addColorStop(0, "#5b3df5"); grad.addColorStop(1, "#2a1763"); g.fillStyle = grad; g.fillRect(0, 0, W, Hh);
    g.fillStyle = "rgba(255,255,255,.08)"; g.beginPath(); g.arc(W - 70, 60, 150, 0, 7); g.fill();
    function txt(t, x, y, size, weight, color) { g.font = weight + " " + size + "px Inter, Segoe UI, Arial"; g.fillStyle = color; g.fillText(t, x, y); }
    txt("CLUB FM", 62, 40, 15, "900", "#f5c542"); txt("maplefm.gg", 140, 40, 15, "800", "#fff"); txt("Priced by watched sales", 236, 40, 13, "700", "rgba(255,255,255,.7)");
    txt(showName(i.item), 28, 118, 34, "800", "#fff");
    var line = i.hi > i.lo && short(i.lo) !== short(i.hi) ? short(i.lo) + " – " + short(i.hi) : fmt(i.typ);
    if (i.mix) { txt(MIXSAY, 28, 176, 42, "900", "#ffd166"); txt("Sold one at a time and in bundles, and scans can't tell which", 28, 210, 16, "700", "rgba(255,255,255,.85)"); }
    else { txt(line, 28, 180, 52, "900", "#ffd166"); txt((askTyp(i) ? "typical asking price " : "typical ") + fmt(i.typ) + " mesos", 28, 210, 16, "700", "rgba(255,255,255,.85)"); }
    var conf = i.conf ? (CONFTXT[i.conf] || [""])[0] : ""; var sub = [conf, saidSales(i), i.typWho && i.typWho.length ? i.typWho.length + (i.typWho.length === 1 ? " scanner" : " scanners") : ""].filter(Boolean).join(" · ");
    txt(sub, 28, 244, 15, "700", "rgba(255,255,255,.8)");
    if (i.mv[0] != null) { var r = Math.round(i.mv[0] * 100); txt((r > 0 ? "▲ " : r < 0 ? "▼ " : "") + Math.abs(r) + "% in 1 day", 28, 272, 15, "800", r > 0 ? "#8fe3a8" : r < 0 ? "#ff9b8f" : "#ddd"); }
    txt(new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" }) + " · MapleStory Classic Free Market", 28, Hh - 22, 12, "700", "rgba(255,255,255,.6)");
    // our logo top left, so a shared picture always says where it came from
    var logo = new Image(); logo.src = "/clubfm-icon-512.png";
    var logoP = new Promise(function (ok) { logo.onload = function () { try { g.drawImage(logo, 26, 18, 28, 28); } catch (e) {} ok(); }; logo.onerror = ok; setTimeout(ok, 1500); });
    return logoP.then(function () { return new Promise(function (res) {
      var done = function () { c.toBlob(function (b) { res(b); }, "image/png"); };
      var srcs = iconSrcs(i.item), k = 0, fin = false, im = new Image(); im.crossOrigin = "anonymous";
      var end = function () { if (fin) return; fin = true; done(); };
      im.onload = function () { try { g.fillStyle = "rgba(255,255,255,.14)"; g.beginPath(); g.roundRect(W - 150, 70, 120, 120, 22); g.fill(); var sc = Math.min(96 / im.width, 96 / im.height, 3); var w = im.width * sc, h = im.height * sc; g.imageSmoothingEnabled = false; g.drawImage(im, W - 90 - w / 2, 130 - h / 2, w, h); } catch (e) {} end(); };
      // the icon host may refuse cross-origin drawing; then the icon a watcher captured in game (same origin) is used
      im.onerror = function () { k++; if (k < srcs.length) im.src = srcs[k]; else if (dbRow(i.item)) end(); else capturedAsync(i.item).then(function (src) { if (src && !fin) { im.onerror = end; im.src = src; } else end(); }, end); };
      if (srcs.length) im.src = srcs[0]; else im.onerror(); setTimeout(end, 3000);
    }); });
  }
  // ---------- front door: trust strip, quick picks and the deal next to the search
  var HOOK_T = null, HOOK_K = 0;
  // Crash watch. A phone browser that runs out of memory closes the page without any error the page could send, so
  // each visit leaves a start mark (localStorage) and takes it away once the board shows prices, or when it is left
  // on purpose. A visit that finds another visit's mark from the last 10 minutes asks whether that visit is still
  // running: it is when it answers on the "fm-boot" channel or its heartbeat (once a second while it loads) moves.
  // A mark nobody keeps alive ended without saying goodbye. Script errors go up as #jserr.
  // Dec 20 2026: the old single shared mark took a second board tab opened while the first was still loading for a
  // crash. Cycle 8 (finding N): a tab CLOSED while the page is busy for more than about half a second (startup on a
  // slow computer) never gets its pagehide in Chromium, so it leaves a mark exactly like a crash. Reload and links
  // still get pagehide; only closing loses it. What tells them apart is the tab: a crashed tab keeps its own tab
  // storage (sessionStorage, checked in Chromium 158 after a renderer crash and reload), a closed tab is gone. So:
  //   the same tab comes back to its own dead mark      -> #crash:<phone|desktop> (confirmed: the page died in front
  //                                                        of the visitor; the watchdog alerts on two in 15 minutes)
  //   another tab finds a dead mark                     -> #crash:<dev>-unconfirmed (a crash, or a close while busy)
  //   the mark was left by a tab sitting in the background, or the browser says it discarded this tab -> not a crash
  var BOOT_DONE = false, BOOT_KEY = null, BOOT_HB = null, BOOT_T = 0, BOOT_HID = false;
  function bootWrite() { try { if (BOOT_KEY) localStorage.setItem(BOOT_KEY, JSON.stringify({ t: BOOT_T, hb: Date.now(), hid: BOOT_HID ? 1 : 0 })); } catch (e) {} }
  function bootClear() {
    if (BOOT_HB) { clearInterval(BOOT_HB); BOOT_HB = null; }
    try { if (BOOT_KEY) localStorage.removeItem(BOOT_KEY); } catch (e) {}
    BOOT_KEY = null;
  }
  (function () {
    if (ENGINE) return;
    var dev = LITE ? "phone" : "desktop";
    try {
      var now = Date.now(), seen = {}, alive = {}, ks = [], bc = null, mine = null, discarded = false;
      try { mine = sessionStorage.getItem("fm-boot-tab"); } catch (e) {}          // this tab's previous visit, if any
      try { discarded = !!document.wasDiscarded; } catch (e) {}                    // the browser unloaded this tab itself
      localStorage.removeItem("fm-boot");                 // the old mark every tab shared (before Dec 20 2026)
      for (var i = 0; i < localStorage.length; i++) { var k0 = localStorage.key(i); if (k0 && k0.indexOf("fm-boot:") === 0) ks.push(k0); }
      ks.forEach(function (k) {
        var m = null; try { m = JSON.parse(localStorage.getItem(k)); } catch (e) {}
        if (!m || !(now - (m.t || 0) < 10 * 6e4)) { localStorage.removeItem(k); return; }   // too old to say anything
        seen[k] = { hb: m.hb || m.t, hid: !!m.hid, rep: !!m.rep };
      });
      BOOT_KEY = "fm-boot:" + now.toString(36) + Math.random().toString(36).slice(2, 8); BOOT_T = now;
      BOOT_HID = document.visibilityState === "hidden"; bootWrite();
      try { sessionStorage.setItem("fm-boot-tab", BOOT_KEY); } catch (e) {}
      BOOT_HB = setInterval(bootWrite, 1000);
      document.addEventListener("visibilitychange", function () { BOOT_HID = document.visibilityState === "hidden"; bootWrite(); });
      if (typeof BroadcastChannel === "function") {
        bc = new BroadcastChannel("fm-boot");
        bc.onmessage = function (e) { var d = (e && e.data) || {}; if (d.ping && BOOT_KEY) bc.postMessage({ alive: BOOT_KEY }); if (d.alive) alive[d.alive] = 1; };
      }
      if (Object.keys(seen).length) {
        if (bc) bc.postMessage({ ping: 1 });
        setTimeout(function () {
          var same = 0, other = 0;
          Object.keys(seen).forEach(function (k) {
            var m = null; try { m = JSON.parse(localStorage.getItem(k)); } catch (e) {}
            if (!m || alive[k] || (m.hb || m.t) > seen[k].hb) return;  // finished, left, or still loading in another tab
            if (k === mine) {
              try { localStorage.removeItem(k); } catch (e) {}             // this tab's own: decided here, once
              if (!discarded && !seen[k].hid) same++;
            } else if (!seen[k].rep && !seen[k].hid) {
              // kept, marked as reported: if its own tab comes back it is still confirmed there
              other++; try { m.rep = 1; localStorage.setItem(k, JSON.stringify(m)); } catch (e) {}
            }
          });
          if (same) ev("#crash:" + dev);
          if (other) ev("#crash:" + dev + "-unconfirmed");
        }, 2500);
      }
    } catch (e) {}
    setTimeout(function () { ev("#boot:" + dev); }, 3000);
    // the message plus where it happened (file:line:column), so one report is enough to find the line
    function jserr(m, at) { try { var w = String(at || "").match(/([\w.-]+\.(?:js|html)[^\s)]*?:\d+:\d+)/); ev("#jserr:" + dev + ":" + String(m || "").replace(/[^\w .:-]/g, "").slice(0, w ? 44 : 70) + (w ? " at " + w[1].replace(/\?[^:]*/, "") : "")); } catch (e) {} }
    // leaving the page on purpose is not a crash (a page the browser kills never gets this event)
    window.addEventListener("pagehide", function () { if (!BOOT_DONE) bootClear(); });
    // only errors from our own scripts: a browser extension's error on the page isn't ours to fix
    window.addEventListener("error", function (e) { if (e && e.message && (!e.filename || /maplefm\.gg|localhost/.test(e.filename))) jserr(e.message, e.filename ? e.filename + ":" + e.lineno + ":" + e.colno : ""); });
    window.addEventListener("unhandledrejection", function (e) {
      var r = e && e.reason, st = r && r.stack ? String(r.stack) : "";
      if (st && !/maplefm\.gg|localhost/.test(st)) return;      // a rejection raised in an extension's code
      // the browser's own fade between pages (nav.css @view-transition) gives up when a click or a window resize
      // interrupts it ("Transition was skipped/aborted"); the next page still opens, so it isn't an error of ours
      if (r && (r.name === "AbortError" || r.name === "InvalidStateError") && /^Transition was (skipped|aborted)/.test(String(r.message || ""))) return;
      jserr(r && (r.message || r), (st.match(/(?:maplefm\.gg|localhost[:\d]*)\/[^\s)]*:\d+:\d+/) || [""])[0]);
    });
  })();
  function bootDone() {
    if (BOOT_DONE || ENGINE) return; BOOT_DONE = true;
    bootClear();
  }
  function renderCards() {
    if (D && !D.preview) bootDone();
    var c = $("cards"); c.textContent = "";
    var k = D.preview && D.kpi;
    function st(icon, num, txt, tag, fn, tip) {
      var s = el(tag || "span", "st"); if (tag === "button") { s.type = "button"; s.addEventListener("click", fn); } if (tip) s.title = tip;
      s.appendChild(document.createTextNode(icon + " ")); s.appendChild(el("b", null, num)); s.appendChild(document.createTextNode(" " + txt)); return s;
    }
    renderStats();
    // Scan now: starts the browser scanner right here (assets/scannow.js); without it, the Earn page
    var liveN = liveScanners(), help;
    if (window.openScanNow) {
      help = el("button", "st scannow"); help.type = "button"; help.setAttribute("data-scannow", ""); help.title = "Scan shops from this tab while you browse the Free Market. No download.";
      var ss = el("img"); ss.src = "/assets/superstar@4x.png"; ss.alt = ""; help.appendChild(ss);
      help.appendChild(el("b", null, "Scan from this tab"));
      if (liveN > 2) { var lv = el("span", "scn live"); lv.appendChild(el("i")); lv.appendChild(document.createTextNode(liveN + " scanning now")); help.appendChild(lv); }
      else help.appendChild(el("span", "scn", "no download"));
    } else {
      help = el("a", "st"); help.href = "contribute.html"; help.title = "Run FM Watcher while you shop. What you catch sets the prices here";
      help.appendChild(el("span", "heart", "♥"));
      if (liveN >= 2) { help.appendChild(el("b", null, liveN + " scanning now")); help.appendChild(document.createTextNode(" · Earn by scanning")); }
      else help.appendChild(el("b", null, "Earn by scanning"));
    }
    c.appendChild(help);
    // Ko-fi: one quiet line at the end of the stats; assets/kofigoal.js fills in the goal bar and the amount
    var kf = el("a", "st kofiline"); kf.href = "https://ko-fi.com/maplefm"; kf.target = "_blank"; kf.rel = "noopener";
    kf.appendChild(el("span", "kl-cup", "☕")); kf.appendChild(el("span", "kl-t", "Donations keep Club FM free"));
    var kb = el("span", "kl-bar"); kb.setAttribute("role", "progressbar"); kb.setAttribute("aria-label", "Ko-fi donations toward $250, last 28 days");
    kb.setAttribute("aria-valuemin", "0"); kb.setAttribute("aria-valuemax", "250"); kb.appendChild(el("span", "kl-fill")); kf.appendChild(kb);
    kf.appendChild(el("span", "kl-have")); kf.appendChild(el("span", "kl-of")); kf.appendChild(el("b", "kl-go", "Support"));
    kf.addEventListener("click", function () { ev("#kofi:stats"); });
    c.appendChild(kf); if (window.fmKofiPaint) window.fmKofiPaint();
    renderPicks();
  }
  // board events for the popular list and the traffic report: no cookies, same counter as page visits
  var EV_SEEN = {};
  function ev(p) {
    try {
      // automated browsers (test tools, crawlers that run pages) say so; their clicks and searches are not demand
      if (navigator.webdriver || EV_SEEN[p]) return; EV_SEEN[p] = 1;
      var d = JSON.stringify({ p: String(p).slice(0, 120), r: "", q: "" }), u = "https://api.maplefm.gg/hit";
      if (navigator.sendBeacon) navigator.sendBeacon(u, new Blob([d], { type: "text/plain" })); else fetch(u, { method: "POST", body: d, keepalive: true, mode: "no-cors" });
    } catch (e) {}
  }
  // Sold buttons: anyone can report a listing in Where to buy as sold. It is a report, never a sale: it adds nothing to
  // sales, typical prices or the price history. Your own report takes the listing out of your Cheapest now at once; for
  // everyone else it takes several players (the Worker says how many). A scan that sees the listing again after the
  // report brings it back.
  var HOLD = 10 * 6e4, HELD = Infinity;   // when the next held-back deal goes public
  // The members' head start. The policy is one file, worker/src/hold.js, and this is a copy of its core: change it there and
  // run tools/bust.py. What is below the copy only hands it this page's listings.
/* HOLD CORE: copied into assets/board.js by tools/bust.py. Plain old JavaScript, no imports. */
var HOLD_S = 600;                // members have a posted deal to themselves this long
var WAIT_S = 900;                // not posted: public this long after the first scan
var WIN_S = 720;                 // no post later than this after the first scan
var HOLD_CUT = 0.8, DEAL_CUT = 0.75;      // could be a deal; is a deal
var MAX_S = WAIT_S + HOLD_S;     // nothing is held longer
// what a listing looked like: COULD be a deal, a REAL one on the item's price, a REAL one on its own line
var B_COULD = 1, B_ITEM = 4, B_LINE = 8;
// one player, one name: scanners mix up look-alike letters (I l i, rn m, vv w, v w, t f), as the board's own merge does
function holdSeller(s) { return String(s || "").toLowerCase().replace(/rn/g, "m").replace(/vv/g, "w").replace(/[l|]/g, "i").replace(/t/g, "f").replace(/v/g, "w"); }
function holdKey(s, i, p) { return holdSeller(s) + "|" + String(i || "").toLowerCase() + "|" + p; }
// e: what the listing's item is judged by { typ, hl: priced lines [price, slots left, scrolls passed, {stat: total}], top },
// none = unknown. u: price each. x: the stats read, if any
function holdBits(e, u, x) {
  if (!(u > 0)) return 0;
  if (!e) return B_COULD;
  var b = 0;
  function by(price, bit) { if (u < price * HOLD_CUT) b |= B_COULD; if (price > 0 && u <= price * DEAL_CUT + 1) b |= bit; }
  by(e.typ || 0, B_ITEM);
  if (x && typeof x === "object") {
    if (!e.hl) by(e.top || 0, B_LINE);
    else e.hl.forEach(function (l) {
      if ((x.SLOTS == null || x.SLOTS === l[1]) && (x.UP == null || x.UP === l[2]) && Object.keys(l[3] || {}).every(function (k) { return (x[k] || 0) === l[3][k]; })) by(l[0], B_LINE);
    });
  }
  return b;
}
// The members' own record of deals (data/discord_dealfeed*.json) as { posts, byPrice, asof, gaps }; null when it can't be
// read. A post is { sent, maybe, start }: sent is when Discord accepted it, maybe when it may have (no clear answer), start
// when the listing's protection began. ask: the price asked for the whole listing, when p is the price each. The entry without an item is the posting job's own report: asof, when it last ran
// and wrote down everything it posted; gaps, times it was restarted, when a post could have gone unrecorded.
function holdPosts(feed, nowS) {
  if (!Array.isArray(feed)) return null;
  var out = { posts: {}, byPrice: {}, asof: 0, gaps: [] };
  feed.forEach(function (d) {
    if (!d) return;
    if (!d.item) { if (d.asof) { out.asof = Math.max(out.asof, d.asof); out.gaps = out.gaps.concat(d.gaps || []); } return; }
    // queued for another world's channel and no receipt yet: it may have gone out at any moment until the Worker drops it
    var until = d.until || (d.t || 0) + WIN_S;
    var p = { sent: d.sent || 0, maybe: d.sent ? 0 : d.maybe || (d.oid && !(d.asked >= until) ? until : 0), start: d.start || 0 };
    if (!(p.sent || p.maybe) || nowS - (p.sent || p.maybe) >= 86400) return;
    [[out.posts, holdKey(d.s, d.item, d.ask || d.p)], [out.byPrice, holdKey(d.s, "", d.ask || d.p)]].forEach(function (m) {
      var was = m[0][m[1]];                                     // sent twice: the first one counts
      if (!was || (p.sent && (!was.sent || p.sent < was.sent)) || (!p.sent && !was.sent && p.maybe > was.maybe)) m[0][m[1]] = p;
    });
  });
  return out;
}
// when protection that began at start ends. rec: holdPosts(...)
function holdEnd(start, post, rec) {
  var open = start + WAIT_S, maybe = post ? post.maybe : 0;
  if (!rec) return start + MAX_S;
  if (post && post.sent) return post.sent <= open ? post.sent + HOLD_S : open;
  if (rec.asof < start + WIN_S) return start + MAX_S;
  rec.gaps.forEach(function (g) { if (g[0] < start + WIN_S && g[1] > start) maybe = Math.max(maybe, Math.min(g[1], start + WIN_S)); });
  return maybe && maybe <= open ? Math.max(open, maybe + HOLD_S) : open;
}
// when a listing's protection began, 0 for none. seen: its line in "held", [start, bits so far, copies open], or none.
// bits: what it looks like now. t: the scan that showed it
function holdStart(seen, post, bits, t, rec) {
  var s = seen ? seen[0] : 0;
  if (post) return post.start || s || Math.min(t, post.sent || post.maybe);
  if (!s) return bits ? t : 0;
  return (bits & (B_ITEM | B_LINE) & ~seen[1]) && t >= holdEnd(s, null, rec) ? t : s;
}
// the line to write down for a listing. A real deal that shows up after the posting window has closed is left out of the
// bits, so its own protection can begin once this one ends
function holdNote(seen, post, bits, t, open, rec) {
  var s = holdStart(seen, post, bits, t, rec); if (!s) return null;
  if (post) bits |= B_COULD | B_ITEM | B_LINE;
  else if (seen && s === seen[0] && t > s + WIN_S && t < holdEnd(s, null, rec)) bits &= B_COULD;
  return [s, (seen ? seen[1] : 0) | bits, open];
}
/* END HOLD CORE */
  function dealLine(it, l) {
    if (!it || !it.rollTyp || !l || !l.x) return null;
    var su = slotsUsed(it.item, l); if (su == null) return null;
    var r = it.rollTyp[rollKey(it.item, l, su)]; return r && r.n >= DEALN ? r : null;
  }
  // what a listing of this item is judged by: the item's price (typHead: the headline before the pump settled it on the
  // Clean line's number) and each line's
  var HLINES = new WeakMap();
  function holdItem(it) { return { typ: Math.max(it.typ || 0, it.typHead || 0), hl: it.rollTyp ? HLINES.get(it.rollTyp) || (HLINES.set(it.rollTyp, holdLines(it)), HLINES.get(it.rollTyp)) : [] }; }
  function dealBits(it, l) { return !it || !l || l.so || l.b ? 0 : holdBits(holdItem(it), l.u, l.x); }
  // The pump's build decides what goes into every public file, so it knows what the server knows (FM_HOLD, tools/snapshot.py):
  // the members' record of posted deals, the protections the last build wrote down ("held") and when that was ("built"). A
  // visitor's own page has none of it and only backs up the server's hold, 10 minutes from the scan.
  var PUMPH = { feed: null, held: {}, built: 0 }; if (PUMP_BUILD) { try { PUMPH = window.FM_HOLD || PUMPH; } catch (e) {} }
  var HPOSTS = PUMP_BUILD ? holdPosts(PUMPH.feed, Math.floor(Date.now() / 1000)) : null, HNOTES = PUMPH.held || {}, HOLDOLD = {};
  // a listing's keys in both records: the name shown and the name as scanned
  function holdKeys(l) { return [holdKey(l.s, l.i, l.p), holdKey(l.s, l.raw || l.i, l.p)]; }
  function holdPost(k) { return HPOSTS && (HPOSTS.posts[k[0]] || HPOSTS.posts[k[1]]) || null; }
  function secs(ms) { return Math.floor(ms / 1000); }
  function holdSeen(k) { return HNOTES[k[0]] || HNOTES[k[1]] || null; }
  // the scan a protection would count from: for a listing new since the last build, the first look at it, not the latest
  function holdScan(l, seen) { return Math.min(secs(Date.now()), !seen && l.t0 && l.t0 > (PUMPH.built || 0) ? secs(l.t0) : secs(l.t)); }
  // when it goes public, 0 for a listing that was never protected
  function heldUntil(it, l) {
    if (!PUMP_BUILD) return dealBits(it, l) ? l.t + HOLD : 0;
    var k = holdKeys(l), seen = holdSeen(k), post = holdPost(k), at = holdStart(seen, post, dealBits(it, l), holdScan(l, seen), HPOSTS);
    return at ? holdEnd(at, post, HPOSTS) * 1000 : 0;
  }
  // Every protection as this build sees it, one line a listing: [when it began, what it looked like, copies open]. A line is
  // kept for a day after it began and as long as the listing is seen, so nothing begins twice. HMADE: these are this
  // build's own lines already (fmGoPublic writes them down before it takes the held listings out)
  var HMADE = false;
  function holdNotes() {
    var out = {}, now = secs(Date.now());
    Object.keys(HNOTES).forEach(function (k) { if (HMADE || now - HNOTES[k][0] < 86400) out[k] = HMADE ? HNOTES[k] : [HNOTES[k][0], HNOTES[k][1], 0]; });
    D.L.forEach(function (l) {
      if (l.so || l.b || now - secs(l.t) > 86400) return;
      var k = holdKeys(l), seen = out[k[0]] || out[k[1]] || holdSeen(k), open = (seen && out[k[0]] ? seen[2] : 0) + (HMADE && seen ? 0 : 1);
      var note = holdNote(seen, holdPost(k), dealBits(D.byName[l.i], l), holdScan(l, holdSeen(k)), open, HPOSTS);
      if (note) out[k[0]] = out[k[1]] = note;
    });
    return out;
  }
  function heldBy(it, l, now) { return !!l && !l.so && !l.b && now < heldUntil(it, l); }
  // for the private summary, asked after fmGoPublic. heldNames: names as scanned that the board shows differently (hold.js
  // finds the item's prices by them). heldOld: sellers whose held listing older scans had seen too
  window.fmHoldNotes = function () {
    if (!PUMP_BUILD || !D || D.preview) return null;
    return { held: holdNotes(), heldNames: HOLDN, heldOld: Object.keys(HOLDOLD) };
  };
  // The time a listing is shown with. Club and Mega Deals members see deals 20%+ under typical as soon as they're seen;
  // everyone else gets them 10 minutes later, and for them the listing is new when it reaches them, so its clock starts
  // then. Sales, members and everything that wasn't held show the time it was seen.
  // Buy offers read in chat count for OFFER_KEEP, counted when they are shown: a board left open lets them go too.
  // offers() is what every place shows and counts; topOffer() is the highest one, the newest when two are the same.
  var OFFER_KEEP = DAY;
  function offers(i) { var now = Date.now(); return (i.bids || []).filter(function (x) { return x && x.u > 0 && now - x.t <= OFFER_KEEP; }); }
  function topOffer(a) { return a.reduce(function (m, x) { return !m || x.u > m.u || (x.u === m.u && x.t > m.t) ? x : m; }, null); }
  function pubT(l) {
    if (!l || DEALS_ON || l.so || !(l.u > 0) || !D || !D.byName) return l ? l.t : 0;
    var it = D.byName[l.i];
    return Date.now() - l.t < DAY && dealBits(it, l) ? l.t + HOLD : l.t;
  }
  var GONE = { need: 2, items: {} }, GONE_AT = 0, MYSOLD = {};
  try { MYSOLD = JSON.parse(localStorage.getItem("fm-sold") || "{}"); } catch (e) {}
  // whole mesos: the server takes no fractions, so a price per piece like 48,333.25 could never be reported (Dec 22 2026)
  function soldKey(x) { return (String(x.s) + "|" + x.i + "|" + Math.max(1, Math.round(x.u))).toLowerCase(); }
  // your own mark is per copy: a shop with three identical listings has three (l.oc counts them), and marking one sold
  // leaves the other two up. The first copy keeps the plain key, so marks saved before Dec 22 2026 still count.
  function myKey(x) { return soldKey(x) + (x.oc > 0 ? "|" + x.oc : ""); }
  function mySold(x) { return (MYSOLD[myKey(x)] || 0) > x.t; }
  // st is what the scans say (up, old, gone); a report on top of it makes it "sold". The scans' own word is kept in st0
  // meanwhile, so taking the report away, or a later scan of the same listing, puts it back.
  // how many players say this copy is sold, since it was last scanned. Newer servers (v2) list each report with how many
  // identical copies that player means, so three reports of one copy take one copy off, not every one like it
  function votesOn(x) {
    var g = GONE.items[soldKey(x)]; if (!g) return 0; if (!Array.isArray(g[2])) return g[1] > x.t ? g[0] : 0;
    return g[2].filter(function (v) { return v[0] > x.t && v[1] > (x._rk || 0); }).length;
  }
  // which of a shop's identical copies goes first: the one you reported, then the one not seen for longest
  function rankCopies(L) {
    var by = {}; L.forEach(function (x) { if (GONE.items[soldKey(x)]) (by[soldKey(x)] = by[soldKey(x)] || []).push(x); });
    Object.keys(by).forEach(function (k) { by[k].sort(function (a, b) { return mySold(b) - mySold(a) || a.t - b.t || (a.oc || 0) - (b.oc || 0); }).forEach(function (x, n, all) {
      // equipment at one price can be copies with different stats: nobody can tell which one a report means, so they only
      // go once the reports cover them all
      var sg = function (y) { return JSON.stringify(y.x || 0); }, mixed = all.some(function (y) { return sg(y) !== sg(all[0]); });
      Object.defineProperty(x, "_rk", { value: mixed ? all.length - 1 : n, configurable: true }); }); });
  }
  function markOne(x) {
    var scan = x.st !== "sold" ? x.st : x.st0 || (Date.now() - x.t < 2 * H ? "up" : "old");
    x.sold = votesOn(x);
    if (!x.chat && scan !== "gone" && (x.sold >= GONE.need || mySold(x))) { x.st = "sold"; x.st0 = scan; }
    else { x.st = scan; if (x.st0) x.st0 = undefined; }
  }
  // The server's board is never rebuilt in the page, so reports have to be put on its listings here: when the board
  // lands, when the list of reports changes, and when you make one. Only items a report names are touched. Before Dec 22
  // 2026 nothing did this: a listing you marked kept "Likely still up" and stayed Cheapest now.
  function applyMarks(d) {
    if (!d || !d.list || d.preview) return;
    if (!d._lc) { var lc = {}; d.list.forEach(function (i) { lc[String(i.item).toLowerCase()] = i; }); Object.defineProperty(d, "_lc", { value: lc }); }
    var hit = {}, add = function (k) { var i = d._lc[k.split("|")[1]]; if (i) hit[i.item] = i; };
    Object.keys(GONE.items).forEach(add); Object.keys(MYSOLD).forEach(add);
    Object.keys(d._mk || {}).forEach(function (n) { if (d.byName[n]) hit[n] = d.byName[n]; });
    Object.defineProperty(d, "_mk", { value: hit, configurable: true });
    Object.keys(hit).forEach(function (n) {
      var i = hit[n], was = "", is = ""; if (!Array.isArray(i.buy)) return;
      if (GONE.v >= 2) rankCopies(i.buy);
      i.buy.forEach(function (x) { was += x.st + ","; markOne(x); is += x.st + ","; });
      if (was === is) return; var b = i.bestL; repick(i, Date.now(), true);   // true: the last one up may be gone
      if (b && !i.bestL) i.soldL = b;   // Deals keeps it among the sold ones
    });
  }
  function loadGone(force) {
    if (!force && Date.now() - GONE_AT < 60e3) return; GONE_AT = Date.now();
    fetch(ACCT + "/public/gone").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.items) return; var sig = JSON.stringify(j); if (sig === JSON.stringify(GONE)) return;
      GONE = j; if (D) { applyMarks(D); DIRTY = true; afterPress(ownRedraw); }
    }).catch(function () {});
  }
  // your marks: seller|item|price[|copy] -> when you reported it, or minus the time you took the report back
  function saveSold() {
    var keep = {}; Object.keys(MYSOLD).forEach(function (q) { if (Date.now() - Math.abs(MYSOLD[q]) < 2 * DAY) keep[q] = MYSOLD[q]; }); MYSOLD = keep;
    try { localStorage.setItem("fm-sold", JSON.stringify(keep)); } catch (er) {}
  }
  // another tab of this browser reported or undid one
  window.addEventListener("storage", function (e) { if (e.key !== "fm-sold") return; try { MYSOLD = JSON.parse(e.newValue || "{}") || {}; } catch (er) { return; } if (D) { applyMarks(D); DIRTY = true; afterPress(ownRedraw); } });
  // a report on its way, or one that failed, by copy: the list is redrawn on every live update, so the button can't hold it
  var B1H = null, REPS = {}, SHOWMINE = false, DOCKT = 0;
  // how many identical copies in that shop you say are sold: the server keeps that one number per player
  function myCount(x) { var k = soldKey(x), i = D.byName[x.i]; return ((i && i.buy) || []).filter(function (y) { return soldKey(y) === k && mySold(y); }).length; }
  // -> "ok", "no" (refused), "wait" (too many), "lost" (no answer: it may or may not have arrived; sending again is safe)
  function sendGone(x, n, undo) {
    var stop = window.AbortController ? new AbortController() : null, to = setTimeout(function () { if (stop) stop.abort(); }, 12000);
    return fetch(ACCT + "/gone", { method: "POST", body: JSON.stringify(undo ? { k: soldKey(x), n: n, undo: true } : { k: soldKey(x), n: n }), keepalive: true, signal: stop ? stop.signal : undefined }).then(function (r) { return r.status === 429 ? "wait" : r.ok ? r.json().then(function (j) { return j && j.ok ? "ok" : "no"; }) : "no"; }).catch(function () { return "lost"; }).then(function (z) { clearTimeout(to); return z; });
  }
  // A press waits a few seconds before it is sent, so an Undo in that time really is one: nothing has left the page
  // (Dec 22 2026). It waits longer while someone is on the Undo button, and goes at once when the page is left or another
  // listing is reported. The listing stays on the list until the server has the report, as before
  var PRESSED = null, HOLDMS = window.FM_HOLD == null ? 5000 : +window.FM_HOLD;
  function reportSold(x) {
    var q = myKey(x); if (mySold(x) || REPS[q] === "busy" || REPS[q] === "hold") return;
    if (PRESSED) PRESSED.go();
    var retry = REPS[q] === "bad", t0 = Date.now(), me = { go: function () { if (PRESSED !== me) return; PRESSED = null; clearTimeout(me.t); sendSold(x); } };
    if (retry || !HOLDMS) return sendSold(x);   // a retry was meant
    PRESSED = me; REPS[q] = "hold"; redrawItem();
    dock(x.i, "Reporting it sold…", "Undo", function () { if (PRESSED !== me) return; PRESSED = null; clearTimeout(me.t); delete REPS[q]; redrawItem(); dock(x.i, "Not reported. Nothing was sent."); });
    var wait = function () { var d = $("sbar"); if (d && Date.now() - t0 < 20000 && (d.matches(":hover") || d.contains(document.activeElement))) me.t = setTimeout(wait, 1000); else me.go(); }; me.t = setTimeout(wait, HOLDMS);
  }
  window.addEventListener("pagehide", function () { if (PRESSED) PRESSED.go(); });
  document.addEventListener("visibilitychange", function () { if (document.hidden && PRESSED) PRESSED.go(); });
  function sendSold(x) {
    var q = myKey(x); REPS[q] = "busy"; redrawItem(); if (!PRESSED) dock();
    sendGone(x, myCount(x) + 1).then(function (z) { afterPress(function () {   // the next report may be under the finger when this answer comes
      var i = D.byName[x.i], was = i && i.best;
      if (z !== "ok") { REPS[q] = "bad"; redrawItem(); if (!PRESSED) dock(x.i, z === "wait" ? "Too many reports at once. Try again in a few minutes." : z === "lost" ? "No answer from the server. Still on your list." : "Not reported. The listing is unchanged.", z === "wait" ? "" : "Retry", function () { reportSold(x); }, true); return; }
      delete REPS[q]; MYSOLD[q] = Math.max(Date.now(), x.t + 1);   // a computer whose clock runs behind the scans still counts
      saveSold(); applyMarks(D); loadGone(true); DIRTY = true; redraw(); i = D.byName[x.i];
      var same = i ? (i.buy || []).filter(function (y) { return y !== x && soldKey(y) === soldKey(x) && y.st !== "sold" && y.st !== "gone"; }).length : 0;
      if (!PRESSED) dock(x.i, "Reported sold." + (same ? " This shop has " + same + " more at this price." : i && !cleanTyp(i) && i.best && i.best !== was ? " Cheapest is now " + M(i.best) + "." : ""), "Undo", function () { undoSold(x); });
    }); });
  }
  // back on your list at once; the server is told too, and only a server that can take a report back (v2) is said to have
  function undoSold(x) {
    var q = myKey(x); MYSOLD[q] = -Date.now(); saveSold(); applyMarks(D); DIRTY = true; redraw();
    if (!(GONE.v >= 2)) { dock(x.i, "Back on your list. The report already sent expires within 2 days."); return; }
    sendGone(x, myCount(x), true).then(function (z) { if (z === "ok") { loadGone(true); dock(x.i, "Back on your list."); } else dock(x.i, "Back on your list, but the report wasn't taken back.", "Retry", function () { undoSold(x); }, true); });
  }
  function redrawItem() { DIRTY = true; if (state.sel) renderItem(); }
  // the confirmation sits under the item card in its own space: the card gets shorter, so no listing is ever covered
  function dock(item, words, act, f, bad) {
    var o = $("sbar"), sd = $("side"); clearTimeout(DOCKT); if (o) o.remove(); document.body.classList.remove("sbon");
    if (!words || !sd || state.sel !== item || !sd.offsetHeight) return;
    var d = el("div", "sbar" + (bad ? " bad" : "")); d.id = "sbar"; d.setAttribute("role", bad ? "alert" : "status"); d.appendChild(el("span", null, words));
    if (act) { var b = el("button", null, act); b.type = "button"; b.addEventListener("click", function () { dock(); f(); }); d.appendChild(b); }
    var r = sd.getBoundingClientRect(); d.style.left = r.left + "px"; d.style.width = r.width + "px"; d.style.bottom = Math.max(0, window.innerHeight - r.bottom) + "px"; document.body.appendChild(d);
    document.documentElement.style.setProperty("--sbh", d.offsetHeight + (document.body.classList.contains("bigcard") ? 8 : 0) + "px"); document.body.classList.add("sbon");
    var end = function () { clearTimeout(DOCKT); DOCKT = setTimeout(function () { if (d.matches(":hover") || d.contains(document.activeElement)) end(); else dock(); }, act ? 10000 : 6000); }; end();
  }
  window.addEventListener("resize", function () { if ($("sbar")) dock(); });
  // what you reported on this item, and the way back
  function mineBox(i) {
    var L = (i.buy || []).filter(function (x) { return x.st === "sold" && mySold(x); }); if (!L.length) return null;
    var w = el("div", "minebox"), b = el("button", "mineb", "You reported " + L.length + " sold"); b.type = "button"; b.setAttribute("aria-expanded", SHOWMINE); b.addEventListener("click", function () { SHOWMINE = !SHOWMINE; redrawItem(); }); w.appendChild(b);
    if (SHOWMINE) L.forEach(function (x) { var d = el("div", "miner"); d.appendChild(money(x.u)); var n = el("span"); n.appendChild(el("b", null, sname(x))); n.appendChild(el("small", null, (x.c ? "Ch " + x.c + " · " : "") + (x.r ? String(x.r).replace(/^FM(\d)/, "FM $1") + " · " : "") + "reported " + ago(MYSOLD[myKey(x)]))); d.appendChild(n); var u = el("button", null, "Put back"); u.type = "button"; u.setAttribute("aria-label", "Put " + sname(x) + "'s listing back"); u.addEventListener("click", function () { undoSold(x); }); d.appendChild(u); w.appendChild(d); });
    return w;
  }
  function soldBtn(x) {
    var z = REPS[myKey(x)], b = el("button", "soldbtn" + (z === "bad" ? " bad" : ""), z === "busy" ? "Sending…" : z === "hold" ? "Reporting…" : z === "bad" ? "Retry" : "Report sold"); b.type = "button";
    b.title = "Went to buy it and it's gone? Report it sold. It leaves your list, and everyone's once " + GONE.need + " players say so."; b.disabled = z === "busy" || z === "hold"; if (b.disabled) b.setAttribute("aria-busy", "true");
    b.setAttribute("aria-label", (z === "bad" ? "Retry: report " + swho(x, "this shop") + "'s listing sold, the last try did not arrive" : z === "busy" || z === "hold" ? "Reporting " + swho(x, "this shop") + "'s listing" : "Report sold: " + swho(x, "this shop") + "'s listing"));
    b.addEventListener("click", function (e) { e.stopPropagation(); reportSold(x); });
    return b;
  }
  // a search or a popular pick always lands on the board, whatever tab was open (My positions, Best deals...)
  // but a search made in Deals stays there: the card opens over the deals, and closing it goes back to them (Dec 23 2026)
  function jumpToCard() {
    if (state.tab !== "prices" && !inDealTabs()) $("tab-prices").click();
  }
  // POP: null until the list came or failed, then [[item, visitors who opened it in the last two days]]
  var POP = null, POP_AT = 0, POP_MIN = 3;
  function loadPopular() {
    if (Date.now() - POP_AT < 10 * 60e3) return; POP_AT = Date.now();
    var done = function (L) { if (L || !POP) POP = L || []; if (D) renderPicks(); };
    var stop = window.AbortController ? new AbortController() : null; if (stop) setTimeout(function () { stop.abort(); }, 4000);   // no answer in 4 seconds counts as none: the row never stays empty
    fetch("https://api.maplefm.gg/public/popular", stop ? { signal: stop.signal } : {}).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { done(j && j.items); }).catch(function () { done(null); });
  }
  // short names under the quick-pick icons: every scroll shares one icon, so the label says which one
  function pickLabel(n) {
    var t = showName(n), m = /^(.*?)\s*Scroll\s*(\d+%)?$/.exec(t.replace(/ for /, " "));
    if (m && m[2]) t = m[1].replace(/Magic Attack/, "MATT").replace(/Attack/, "ATT").replace(/Defense/, "DEF").replace(/Accuracy/, "ACC").replace(/Avoidability/, "AVOID") + " " + m[2];
    return t.replace(/^Overall Armor /, "Overall ").replace(/ Exchange Coupon$/, "").replace(/Throwing[- ]Stars?/, "Stars");
  }
  function renderPicks() {
    var box = $("picks"); if (!box || !D) return; loadPopular();
    if (!POP) return;   // not another list first and this one a moment later: the row's place is kept meanwhile
    // Popular is what visitors open, in their order, and nothing else. Too few opened, or the list didn't
    // come: the items with the most sales instead, and the heading says that
    var names = [], put = function (i) { if (i && i.typ && firm(i) && names.indexOf(i.item) < 0) names.push(i.item); };   // each one shows its price, so only items with a sure price in this world
    POP.forEach(function (x) { put(D.byName[x[0]]); });
    var few = names.length < POP_MIN; if (few) { names = []; D.list.filter(function (i) { return i.n >= MIN && i.salesN && firm(i); }).sort(function (a, b) { return b.salesN - a.salesN; }).slice(0, 40).forEach(put); }
    var top = names.slice(0, 5), hd = document.querySelector(".hrow .plt"), hw = few ? "Most sold in " + WORLD : "Popular across worlds", why = $("pwhy");
    // one list for both worlds, said in the heading; the prices under it are this world's
    if (hd && hd.textContent !== hw) { hd.textContent = hw; box.setAttribute("aria-label", hw + (few ? ", last 7 days" : ", most opened in the last 48 hours")); if (why) { why.textContent = ""; if (!few) why.appendChild(el("i", null, "most opened, ")); why.appendChild(document.createTextNode(few ? "last 7 days" : "last 48 hours")); } }
    var sig = WORLD + ":" + top.join("|") + top.map(function (n) { var i = D.byName[n]; return i.typ + ":" + (i.mv[0] || 0); }).join(",");
    if (box.dataset.sig === sig) return; box.dataset.sig = sig; box.textContent = "";
    top.forEach(function (n) {
      var i = D.byName[n], b = el("button", "pk"); b.type = "button"; b.dataset.item = n;
      b.setAttribute("aria-label", pickLabel(n) + (cleanTyp(i) ? " clean " : " ") + short(i.typ) + " mesos" + (pickLabel(n) === showName(n) ? "" : ", " + showName(n))); b.tabIndex = box.children.length ? -1 : 0;   // one Tab stop for the row, as in the lists: arrow keys go through it (assets/front.js)
      var im = iconImg(n); if (im) b.appendChild(im); else b.appendChild(el("span", null, ""));
      var pt = el("span", "pt"), pp = el("span", "pp"); pt.appendChild(el("span", "pn", pickLabel(n))); if (cleanTyp(i)) { pp.appendChild(el("small", null, "clean")); pp.appendChild(document.createTextNode(" ")); } pp.appendChild(money(i.typ)); pt.appendChild(document.createTextNode(" ")); pt.appendChild(pp); b.appendChild(pt);
      var mv = i.mv[0]; if (mv != null && Math.abs(mv) >= 0.03) { var a = el("i", mv > 0 ? "up" : "dn", mv > 0 ? "▲" : "▼"); a.title = (mv > 0 ? "Up " : "Down ") + Math.round(Math.abs(mv) * 100) + "% in 1 day"; b.appendChild(a); }
      var tip = el("span", "tip"); tip.appendChild(document.createTextNode(showName(n))); tip.appendChild(money(i.typ)); b.appendChild(tip);
      b.addEventListener("click", function () { ev("#pick:" + n); pick(n); jumpToCard(); });
      box.appendChild(b);
    });
    fitPickNames(box); if (document.fonts && document.fonts.status !== "loaded") document.fonts.ready.then(function () { fitPickNames(box); });   // the letters may arrive after the items
  }
  // five in one row, each with its picture, name and price. A name with no room in its tile gets a wider
  // tile, never a shorter name. On a phone what doesn't fit the row then is a swipe or an arrow key away. On wider screens the
  // tiles then get a line more (tall), and only when that isn't enough the row slides there too (wide)
  var PICK_RT = 0;
  // between a phone and a wide screen the picture stands in the tile's corner: the words must not run over it
  function under(b) {
    var im = b.firstChild, g = document.createRange(); if (getComputedStyle(im).position !== "absolute") return false; var r = im.getBoundingClientRect();
    return [].some.call(b.querySelectorAll(".pn, .pp"), function (e) { g.selectNodeContents(e); return [].some.call(g.getClientRects(), function (t) { return t.right > r.left && t.bottom > r.top + 2; }); });
  }
  function fitPickNames(box) {
    var L = [].slice.call(box.children), H = box.parentNode.classList, full, cut = function () { full = L.map(function (b) { var t = b.querySelector(".pt"), up = getComputedStyle(b).flexDirection === "column"; return t.offsetHeight + (up ? b.firstChild.offsetHeight : 0) > b.clientHeight || t.scrollWidth > t.clientWidth || t.scrollWidth > b.clientWidth || under(b); }); return full.indexOf(true) >= 0; };
    var two = function () { L.forEach(function (b, k) { b.classList.toggle("two", !!full[k]); }); };
    H.remove("tall", "wide"); full = []; two(); if (!cut()) return;
    // a phone: every wider tile leaves the others less, so they are asked again until nothing is cut
    if (!matchMedia("(min-width: 701px)").matches) { for (var n = 0; n < L.length && cut(); n++) L.forEach(function (b, k) { if (full[k]) b.classList.add("two"); }); return; }
    two(); if (!cut()) return;
    H.add("tall"); full = []; two(); if (!cut()) return; two(); if (cut()) H.add("wide");
  }
  addEventListener("resize", function () { clearTimeout(PICK_RT); PICK_RT = setTimeout(function () { var bx = $("picks"); if (bx) bx.dataset.sig = ""; if (D) renderPicks(); }, 150); });
  function openSources() {
    var box = $("crew"); box.textContent = "";
    D.who.forEach(function (w, k) { var d = el("div", k === 0 ? "crowned" : ""); d.appendChild(avatarBadged(w, k + 1)); var t = el("span"); var nb = el("b", null, ""); if (w.stream) { var a = el("a", null, w.name); a.href = "https://www.twitch.tv/" + encodeURIComponent(w.name); a.target = "_blank"; a.rel = "noopener"; nb.appendChild(a); } else nb.appendChild(document.createTextNode(w.name)); t.appendChild(nb); var bl = el("span", "fsub"); bl.appendChild(tierBadge(w)); if (w.club) bl.appendChild(el("span", "clubtag", "Club")); t.appendChild(bl); t.appendChild(el("small", null, fmt(w.sales) + " sales · " + fmt(w.shopsN) + " shops · " + w.daysN + (w.daysN === 1 ? " day" : " days") + (w.stream ? " · stream" : ""))); d.appendChild(t); box.appendChild(d); });
    $("crew-note").textContent = D.who.length ? "Top 10 scanners and streams by sales caught, all time. Number one wears the Crown. Tiers: Scout, Apprentice 10, Merchant 50, Trader 150, Broker 400, Tycoon 1,000, Royal 2,500, Monarch 5,000, Legend 10,000, Immortal 25,000, Titan 50,000, Mythic 100,000. Titan unlocks Mega Deals." : "No scans in the current time range.";
    $("sources").showModal();
  }

  // ---------- ticker
  // Big sales strip at the top of the board: sales of 250K and up in the last 24 hours (the same bar as #big-sales),
  // newest first, from sales the board accepts. Seller, item, price, room and how long ago. Hovering pauses it, a
  // hidden tab stops it, and reduced motion gets a still line instead of a scroll.
  var TICK_MIN = 250000;
  function renderTicker() {
    var run = $("ticker"); if (!run || !D || D.preview) return;
    var now = Date.now(), seen = {};
    var ev = D.sales.filter(function (l) { var it = D.byName[l.i]; return l.p >= TICK_MIN && now - l.t <= DAY && firm(it) && !(it.typ && l.p > it.typ * 8 && !(it.equip && l.x && l.x._ok)) && !/\u2026$/.test(l.i); })
      .sort(function (a, b) { return pubT(b) - pubT(a); }).filter(function (l) { var k = l.s + "|" + l.i + "|" + l.p; if (seen[k]) return false; seen[k] = 1; return true; }).slice(0, 20);
    var sig = ev.map(function (l) { return l.s + l.i + l.p + l.t; }).join("|") + "|" + Math.floor(now / 6e4);
    if (run.dataset.sig === sig) return; run.dataset.sig = sig; run.textContent = "";
    // no sales at all means the sales didn't load (the Worker or the network is down), not a quiet market
    if (!ev.length) { run.appendChild(el("span", "tq", (D.sales || []).length ? "No sales over 250K in the last 24 hours" : ALTW ? "No " + WORLD + " sales caught yet" : "Recent sales didn't load. Try again in a minute.")); return; }
    ev.forEach(function (l) {
      var sp = el("span"); sp.dataset.item = l.i; sp.appendChild(document.createTextNode(swho(l, "Someone") + " sold ")); sp.appendChild(el("b", null, showName(l.i)));
      sp.appendChild(document.createTextNode(" for ")); sp.appendChild(el("b", "mz", short(l.p)));
      var rm = /^FM\d+$/.test(l.r || "") || isMap(l.r) ? roomLabel(l.r) : "";
      sp.appendChild(document.createTextNode((rm ? " · " + (l.c && !l.ci ? "CH " + l.c + ", " : "") + rm : "") + " · " + ago(pubT(l))));
      run.appendChild(sp);
    });
    // a second copy right after the first makes the loop seamless: the strip is full from the first frame
    Array.prototype.slice.call(run.children).forEach(function (n) { var c = n.cloneNode(true); c.setAttribute("aria-hidden", "true"); c.classList.add("dup"); run.appendChild(c); });
    run.style.setProperty("--dur", Math.max(30, ev.length * 8) + "s");
  }
  document.addEventListener("visibilitychange", function () { var b = $("tickbar"); if (b) b.classList.toggle("paused", document.hidden); });
  // The Big sales strip's endless slide and pulsing dot made the browser redo its paint bookkeeping for the whole page on every
  // frame of a scroll, even with the strip off screen: on a slowed phone that was 3 s of a 12 s scroll. It holds still
  // while off screen and while the page or the board box is scrolling, and slides again 250 ms after the scroll stops.
  (function () {
    // the Big sales strip left the header on Nov 28 2026; the scroll flag below must run without it (it went quiet
    // with the strip, so rows lit up under a wheel again)
    var b = $("tickbar");
    var off = false, still = 0;
    function set() { if (b) b.classList.toggle("still", off || !!still); }
    if (b && "IntersectionObserver" in window) new IntersectionObserver(function (es) { off = !es[es.length - 1].isIntersecting; set(); }).observe(b);
    // while scrolling, price rows don't light up or start a hover card under the pointer: a mouse wheel over the table
    // repainted every row it passed, more than doubling the repaints of a desktop scroll. Clicks work as always.
    var de = document.documentElement, sc = 0;
    document.addEventListener("scroll", function () {
      if (b) { if (!still) { still = 1; set(); } clearTimeout(still); still = setTimeout(function () { still = 0; set(); }, 250); }
      if (!sc) de.classList.add("fm-scrolling");
      clearTimeout(sc); sc = setTimeout(function () { sc = 0; de.classList.remove("fm-scrolling"); }, 150);
    }, { passive: true, capture: true });
  })();

  // ---------- category chips
  var CATS = [["All", 0], ["Scrolls", 2040000], ["Weapons", 1302000], ["Equips", 1082002], ["Use", 2000000], ["Etc", 4000019], ["Cash", 1007077]];
  // a kind kept inside another one: throwing stars are in the Use bag, and what fits nowhere else goes with Etc. Each is
  // still one press away, in the row of types under its kind
  function catIn(c, k) { return k === "All" || c === k || (k === "Other" && !CATTOP[c]) || (k === "Use" && c === "Stars") || (k === "Etc" && !CATTOP[c]); }
  var CATTOP = { Scrolls: 1, Weapons: 1, Equips: 1, Stars: 1, Use: 1, Etc: 1, Cash: 1 };
  function renderChips(basel) {
    var cnt = {}; CATS.forEach(function (c) { cnt[c[0]] = basel.filter(function (i) { return catIn(i.cat, c[0]); }).length; });
    var box = $("chips"), had = box.contains(document.activeElement) ? document.activeElement.dataset.k : ""; box.textContent = "";
    CATS.forEach(function (c) {
      var k = c[0]; if (k !== "All" && !cnt[k] && state.cat !== k) return; var on = state.cat === k || (k !== "All" && !CATS.some(function (x) { return x[0] === state.cat; }) && catIn(state.cat, k));
      var nm = CATNAME[k] || k;
      var b = el("button", "cchip" + (k === "All" ? " all" : "")); b.type = "button"; b.dataset.k = k; b.tabIndex = on ? 0 : -1; b.setAttribute("aria-pressed", on); b.title = on && k !== "All" ? "Show everything again" : nm + ": " + (cnt[k] || 0) + " items"; b.setAttribute("aria-label", on && k !== "All" ? nm + ", " + (cnt[k] || 0) + " items, chosen. Press to show everything" : k === "All" ? "All, " + (cnt[k] || 0) + " items" : nm + ", " + (cnt[k] || 0) + " items");
      if (k !== "All") { var im = new Image(); im.alt = ""; iconTry(im, [IO + c[1] + "/icon"], function () {}); b.appendChild(im); }
      b.appendChild(el("span", "kl", nm)); b.appendChild(el("em", null, cnt[k] || 0));
      if (on && k !== "All") { var kx = el("span", "kx", "\u00d7"); kx.setAttribute("aria-hidden", "true"); b.appendChild(kx); }
      b.addEventListener("click", function () { state.cat = on && k !== "All" ? "All" : k; state.sub = ""; renderView(); });   // the chosen kind pressed again: everything
      box.appendChild(b);
    });
    // on Prices the row has no All: nothing chosen is everything, and the first kind is then the keyboard's way in
    if (state.cat === "All" && box.children[1]) box.children[1].tabIndex = 0;
    // drawn again: a keyboard stays on the button it was on, also when that one was just let go
    var at = had && [].filter.call(box.children, function (b) { return b.dataset.k === had && b.offsetHeight; })[0]; if (at) { [].forEach.call(box.children, function (b) { b.tabIndex = b === at ? 0 : -1; }); at.focus({ preventScroll: true }); }
    renderSub(basel);
  }
  // Weapons and Equips: a row of types (Dagger, One-Handed Sword, Hat...) with counts, and the level range right
  // beside them, so "a level 30 dagger" is two taps. The level boxes are the same ones as in Filters.
  function inCat(i) { return catIn(i.cat, state.cat) && (!state.sub || subKind(i.item) === state.sub); }
  // the row is drawn again after every press: a keyboard stays on the button or box it was on, and a screen reader says it is chosen
  function renderSub(basel) {
    var box = $("subchips"); if (!box) return;
    var key = function (e) { return e.tagName + (e.getAttribute("aria-label") || e.firstChild && e.firstChild.data || ""); }, act = document.activeElement, had = act && act !== box && box.contains(act) ? key(act) : "";
    drawSub(box, basel);
    var to = had && !box.hidden && [].filter.call(box.querySelectorAll("button, input"), function (e) { return key(e) === had; })[0]; if (to) to.focus({ preventScroll: true });
  }
  function drawSub(box, basel) {
    // Use and Etc: their one smaller kind (throwing stars; chairs and the rest) beside everything in the bag
    var bag = state.cat === "Use" || state.cat === "Stars" ? ["Use", "All Use Items", "Stars", "Throwing Stars"] : state.cat === "Etc" || state.cat === "Other" ? ["Etc", "All Etc Items", "Other", "Chairs and More"] : null;
    var on = state.cat === "Weapons" || state.cat === "Equips" || !!bag, slid = box.dataset.cat === state.cat ? box.scrollLeft : 0; box.dataset.cat = state.cat; box.hidden = !on; box.textContent = "";
    if (bag) {
      [[bag[0], bag[1]], [bag[2], bag[3]]].forEach(function (x) {
        var b = el("button", "schip"); b.type = "button"; b.setAttribute("aria-pressed", state.cat === x[0]); b.appendChild(document.createTextNode(x[1]));
        b.appendChild(el("em", null, basel.filter(function (i) { return x[0] === "Other" ? !CATTOP[i.cat] : catIn(i.cat, x[0]); }).length));
        b.addEventListener("click", function () { state.cat = x[0]; state.sub = ""; renderView(); }); box.appendChild(b);
      }); return;
    }
    if (!on) { state.sub = ""; return; }
    var cnt = {}; basel.forEach(function (i) { if (i.cat !== state.cat) return; var k = subKind(i.item) || "Other"; cnt[k] = (cnt[k] || 0) + 1; });
    var keys = Object.keys(cnt).sort(function (a, b) { return a.localeCompare(b); });
    if (state.sub && !cnt[state.sub]) keys.push(state.sub);
    var mk = function (k, lab, n) {
      var b = el("button", "schip"); b.type = "button"; b.setAttribute("aria-pressed", state.sub === k);
      b.appendChild(document.createTextNode(lab)); b.appendChild(el("em", null, n || 0));
      b.addEventListener("click", function () { state.sub = state.sub === k ? "" : k; renderView(); }); return b;
    };
    var tot = 0; keys.forEach(function (k) { tot += cnt[k] || 0; });
    box.appendChild(mk("", state.cat === "Weapons" ? "All Weapons" : "All Equips", tot));
    keys.forEach(function (k) { if (k !== "Other") box.appendChild(mk(k, k, cnt[k])); });
    var lv = el("span", "slv"); lv.appendChild(el("b", null, "Level"));
    [["lv-min", "from"], ["lv-max", "to"]].forEach(function (p, n) {
      var inp = el("input"); inp.type = "number"; inp.inputMode = "numeric"; inp.min = 0; inp.max = 200; inp.placeholder = n ? "any" : "0"; inp.value = $(p[0]).value; inp.setAttribute("aria-label", "Level " + p[1]);
      inp.addEventListener("change", function () { $(p[0]).value = inp.value; setTimeout(function () { $(p[0]).dispatchEvent(new Event("input", { bubbles: true })); $(p[0]).dispatchEvent(new Event("change", { bubbles: true })); }, 0); });   // once Tab has reached the next box, or it would land on one that is just being drawn again
      if (n) lv.appendChild(el("span", null, "to")); lv.appendChild(inp);
    });
    box.appendChild(lv);
    var bs = el("button", "schip bystat", "Search by Stats"); bs.type = "button"; bs.addEventListener("click", function () { $("advbtn").click(); }); box.appendChild(bs);
    // on a phone this is one line that slides: it stays where it was, with the chosen kind whole
    if (slid) box.scrollLeft = slid; var pick = box.querySelector('[aria-pressed="true"]'); if (pick && box.scrollWidth > box.clientWidth) { var pr = pick.getBoundingClientRect(), br = box.getBoundingClientRect(); if (pr.left < br.left) box.scrollLeft += pr.left - br.left - 8; else if (pr.right > br.right - 28) box.scrollLeft += pr.right - br.right + 36; }
  }

  var QHIT = {};
  function inDealTabs() { return state.tab === "deals" || state.tab === "mega"; }
  function dealSearch() { return inDealTabs() && !cardOpen(); }   // with a card open the search looks up another item, as everywhere
  function lvRange() { var a = $("lv-min").value, b = $("lv-max").value; return [a === "" ? null : +a, b === "" ? null : +b]; }
  function visible() {
    var q = boardQ().trim().toLowerCase(), low = $("f-low").checked, onlySold = $("f-sold").checked, onlyBids = $("f-bids").checked, cash = $("f-cash").checked, cls = +$("cls").value || 0, lr = lvRange();
    // the server's list is made over 7 days without the spot holders: neither choice changes it, so the 7 days are said and neither is offered.
    // They come back when this page builds the list itself from the listings.
    var own = !(D.snap || D.preview) || !!D.engine || hasRaw(); $("win").hidden = $("fspot").hidden = !own; $("fwin7").hidden = own; if (!own) { $("win").value = "7"; $("f-spot").checked = false; }
    var fon = low || !cash || $("f-spot").checked || onlySold || onlyBids || lr[0] != null || lr[1] != null || $("win").value !== "7";
    $("fon").hidden = !fon;
    $("spotn").textContent = "Junk put up at silly prices to hold a shop spot" + (D.spotN ? " · " + fmt(D.spotN) + ($("f-spot").checked ? " shown" : " left out") : "");
    QHIT = {};
    if (q) searchItems(q).forEach(function (r) { QHIT[r.n] = r.score; });
    return D.list.filter(function (i) {
      if (!(i.n > 0) || !(low || i.n >= MIN) || (onlySold && !i.salesN) || (onlyBids && !offers(i).length) || (!cash && i.cat === "Cash")) return false;
      if (q && !(i.item in QHIT)) return false;
      if (/\u2026$/.test(i.item) || /^Scroll: /.test(i.item)) return false;   // too cut off to tell which item it is
      if (cls) { var m = classMask(i.item); if (m < 0) return false; if (m === 0 && !(i.cat === "Equips" || i.cat === "Scrolls")) return false; if (m > 0 && !(m & cls)) return false; }
      if (lr[0] != null || lr[1] != null) { var lv = reqLevel(i.item); if (lv < 0 || (lv === 0 && i.cat !== "Equips" && i.cat !== "Weapons")) return false; if (lr[0] != null && lv < lr[0]) return false; if (lr[1] != null && lv > lr[1]) return false; }
      return true;
    });
  }

  // the small line beside a change: each day's middle sale from the one date to the other, so its ends are the two prices of the
  // opened row. Two points say nothing the figure doesn't: only an arrow then
  function changeLine(c) {
    var ys = c.line, r = Math.round(c.v * 100); if (ys.length < 3) return r ? el("span", "cha " + (r > 0 ? "up" : "down"), r > 0 ? "▲" : "▼") : null;
    var w = 56, h = 22, lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys), sp = Math.max(hi - lo, .06 * hi), mid = (hi + lo) / 2, n = ys.length, s = "http://www.w3.org/2000/svg";
    var P = ys.map(function (y, k) { return [(k / (n - 1) * (w - 8) + 3).toFixed(1), (h / 2 - (y - mid) / sp * (h - 8)).toFixed(1)]; });
    var g = document.createElementNS(s, "svg"); g.setAttribute("viewBox", "0 0 " + w + " " + h); g.setAttribute("width", w); g.setAttribute("height", h); g.setAttribute("class", "chl"); g.setAttribute("aria-hidden", "true");
    var p = document.createElementNS(s, "polyline"); p.setAttribute("points", P.map(function (q) { return q.join(","); }).join(" ")); p.setAttribute("fill", "none"); p.setAttribute("stroke", "var(--chl, #a79cc0)"); p.setAttribute("stroke-width", 1.7); p.setAttribute("stroke-linejoin", "round"); p.setAttribute("stroke-linecap", "round"); g.appendChild(p);
    var c2 = document.createElementNS(s, "circle"); c2.setAttribute("cx", P[n - 1][0]); c2.setAttribute("cy", P[n - 1][1]); c2.setAttribute("r", 2.6); c2.setAttribute("fill", r > 0 ? "var(--up)" : r < 0 ? "var(--down)" : "var(--muted)"); g.appendChild(c2); return g;
  }
  // a figure that can be pressed for its two dates and prices (assets/front.js opens the row), or in words why there is none
  function changeCell(i) {
    var td = el("td", "c col-chg"); if (!daysOk()) return td;
    var c = dayChange(i); if (!c || c.v == null) { td.appendChild(el("span", "chn", i.equip || cleanTyp(i) ? "Depends on stats" : /\bArrows? for |Arrows?$/.test(i.item) ? "Not compared" : c ? "No clear change" : "Too few sales")); return td; }
    var b = el("button", "chb"); b.type = "button"; b.tabIndex = -1; b.setAttribute("aria-expanded", "false"); var ln = changeLine(c); if (ln) { ln.setAttribute("aria-hidden", "true"); b.appendChild(ln); }
    b.appendChild(pctPill(c.v)); b.appendChild(el("span", "sr", " in " + c.g + (c.g > 1 ? " days" : " day") + ", show both prices")); td.appendChild(b); return td;
  }
  function pctPill(v) {
    if (v == null || v === -9) return el("span", "pct none", "–");
    var r = Math.round(v * 100); return el("span", "pct " + (r > 0 ? "up" : r < 0 ? "down" : "flat"), (r > 0 ? "+" : r < 0 ? "−" : "") + Math.abs(r) + "%");
  }
  function moveTag(v, label) {
    var s = el("span", "mvt " + (v > 0.02 ? "up" : v < -0.02 ? "down" : "flat"));
    s.textContent = (v > 0.02 ? "▲ " : v < -0.02 ? "▼ " : "■ ") + (v > 0 ? "+" : "") + Math.round(v * 100) + "%" + (label ? " " + label : "");
    return s;
  }
  // the verified-price badge: what the typical rests on, in one glance
  var CONFTXT = { verified: ["Verified", "Fresh sales caught by two trusted scanners, or by a scanner and a stream"], watched: ["Watched", "Fresh sales caught by one trusted scanner. Treat it as a lead until a second scanner sees it"], lead: ["Lead", "Rests on older sales or asking prices, not fresh watched sales"] };
  function infoTip(text) {
    var b = el("button", "inf", "i"); b.type = "button"; b.title = text; b.setAttribute("aria-label", "What this means: " + text);
    b.addEventListener("click", function (e) {
      e.stopPropagation(); var host = b.closest(".subw, .rollbox, .guide, .tline, .gbox") || b.parentNode, ex = host.querySelector(":scope > .infx");
      if (ex) { ex.remove(); return; } var n = el("p", "infx", text); if (host.classList.contains("tline")) host.parentNode.insertBefore(n, host.nextSibling); else host.appendChild(n);
    });
    return b;
  }
  function confBadge(i, long) {
    if (!i.conf || i.kind !== "sale" || i.mix) return null;
    var b = el("span", "conf " + i.conf + (long ? "" : " mini")); var im = el("img"); im.alt = CONFTXT[i.conf][0]; im.src = "assets/emoji/" + (i.conf === "verified" ? "verified" : i.conf === "watched" ? "scanner" : "witness") + ".png"; b.appendChild(im);
    if (long) b.appendChild(document.createTextNode(CONFTXT[i.conf][0] + (i.typWho.length ? " · " + i.typWho.length + (i.typWho.length === 1 ? " scanner" : " scanners") : "")));
    b.title = CONFTXT[i.conf][0] + ": " + CONFTXT[i.conf][1]; return b;
  }
  function mixSay() { var m = el("span", "tfd", MIXSAY); m.title = MIXWHY; return m; }
  function nameCell(i, extraTag, bare) {
    var td = el("td"), w = el("div", "nm"); w.appendChild(iconBox(i.item, null, true));
    var t = el("div", "t"); var tw = !i.tier && /^(.*Scroll): (Chaos|Superior)$/.exec(i.baseName), b = el("b", null, tw ? tw[1] : i.baseName); b.title = i.item; t.appendChild(b); if (tw) t.appendChild(el("span", "tg tier", tw[2]));
    t.appendChild(el("small", null, CATNAME[i.cat] || i.cat));
    if (i.tier) { var tt = el("span", "tg tier", tierLabel(i.tier)); tt.title = i.tier + (TIERLBL[i.tier] && i.tier !== "Chaos" ? ": " + TIERLBL[i.tier] + " success" : ""); t.appendChild(tt); }
    if (bare) { w.appendChild(t); td.appendChild(w); return td; }   // the name alone, without what is said about its price
    if (i.n < MIN) t.appendChild(el("span", "tg low", "Low data")); else if (i.kind === "ask") t.appendChild(el("span", "tg ask", "asking price"));
    else if (i.mix) { var mx = el("span", "tg ask", "one or a bundle?"); mx.title = MIXWHY; t.appendChild(mx); }
    else if (i.conf === "lead" || i.unreadTyp) { var rg = el("span", "tg ask", "rough price"); rg.title = CONFTXT.lead[1]; t.appendChild(rg); }   // in words: it was a small picture with its meaning on hover only
    var cb0 = i.n >= MIN ? confBadge(i) : null; if (cb0) t.appendChild(cb0);
    if (i.moved) { var mv = el("span", "tg ask", "Rising"); mv.title = "Recent sales are thin and today's asking prices are well above them, so typical follows today's asks"; t.appendChild(mv); }
    var vpr = vendor(i.item); if (vpr && i.typ && i.typ < vpr * 1.1) { var np = el("span", "tg deal", "NPC"); np.title = "An NPC shop pays " + short(vpr) + " each, as much as the Free Market does. Sell it to an NPC."; t.appendChild(np); }
    if (i.capped) { var cp = el("span", "tg ask", "Asks lower"); cp.title = i.cappedN + " sellers are asking less than recent sales (" + short(i.typSales) + "), so typical follows the third-cheapest ask"; t.appendChild(cp); }
    if (extraTag) t.appendChild(extraTag);
    w.appendChild(t); td.appendChild(w); return td;
  }

  var priceIO = null, BESIDE = false, BESIDES = 0, BUILDING = 0, PRESSES = 0;   // BUILDING: the turn of buildBeside on its way (0: none), PRESSES: how many times anything was pressed
  ["pointerdown", "click"].forEach(function (t) { document.addEventListener(t, function () { PRESSES++; }, true); });
  function renderPrices() {
    daysLoad(); var basel = visible(); renderChips(basel);
    var shown = basel.filter(function (i) { return inCat(i) && (!state.wonly || WATCH[i.item]); }); MATCH = shown.length;
    // equips show (and sort by) the price of their busiest grade once it has 3+ sales; the rest keep the typical
    // Working out every equip's grades at once froze the page for most of a second after the board arrived, so a grade
    // not worked out yet for this board is done in short slices after this render (ladLater), then the list redraws.
    shown.forEach(function (i) {
      if (!i.equip || D.preview) { i.ltop = null; return; }
      if (ladPacked(i)) return;
      var L = i._lad && i._lad.at === ladStamp(i) ? i._lad : (ladLater(i), i._lad || null);
      i.ltop = L && L.top && L.top.basis === "sold" ? L.top : null;
    });
    $("wcount").textContent = Object.keys(WATCH).length;
    var ord = orderNow(), k = ord[0], dir = ord[1];
    if (k === "chg") shown.forEach(function (i) { var c = dayChange(i); i.chg = c && c.v != null ? c.v : -9; });
    var hasQ = boardQ().trim() !== "";
    shown.sort(function (a, b) {
      if (hasQ && QHIT[a.item] !== QHIT[b.item] && Math.max(QHIT[a.item], QHIT[b.item]) >= 900) return QHIT[b.item] - QHIT[a.item];
      if (k === "item") return dir * a.item.localeCompare(b.item);
      if (k !== "salesN" && k !== "n" && !a.mix !== !b.mix) return a.mix ? 1 : -1;   // no clear price: after everything that has one, either way
      var x = a[k] || 0, y = b[k] || 0; if (k === "best") { x = shownU(a) || (dir > 0 ? 1e15 : -1); y = shownU(b) || (dir > 0 ? 1e15 : -1); }
      if (k === "chg" || k === "trend") { var ax = x === -9, bx = y === -9; if (ax !== bx) return ax ? 1 : -1; }   // rows with no data sit last either way
      return dir * (x - y) || b.n - a.n || a.item.localeCompare(b.item);
    });
    // a redraw nobody asked for (BESIDE) builds its rows a few at a time and only then puts them in place of the old ones
    var tb = $("rows"), tbl = tb.parentNode, kept = keepRows, gen = 0, upto = Math.max(PAGE, keepRows, BACKAT ? BACKAT.n : 0), countLine = D.list.length ? "Showing " + fmt(shown.length) + " of " + fmt(D.list.length) + " items" : "";
    var beside = BESIDE && !BACKAT && shown.length > 0 && !document.hidden && !!tb.querySelector("tr[data-item]");
    function place(made) {
    if (D && D.list.length) { mark("rows"); if (!D.preview) mark("live"); }
    // a redraw (prices update every 20 seconds) puts the keyboard back on the row, star or button it was on
    var foc = document.activeElement, fr = foc && foc.closest ? foc.closest("#rows > tr, .rowg > tr") : null, fk = fr ? [fr.dataset.item || "", foc === fr ? "" : foc.classList.contains("star") ? ".star" : "button"] : null;
    tb.textContent = ""; tbl.querySelectorAll(".rowg").forEach(function (g) { g.remove(); });
    if (priceIO) priceIO.disconnect();
    gen = tb.__gen = (tb.__gen || 0) + 1; tb.__upto = upto;   // from here on this list's rows count, the one before gets no more
    addRows(0, upto, false, made); if (tb.firstChild && tb.firstChild.dataset.item) tb.firstChild.tabIndex = 0;
    if (fk) { var fn = [].filter.call(document.querySelectorAll("#rows > tr, .rowg > tr"), function (e) { return (e.dataset.item || "") === fk[0]; })[0]; if (fn && fk[1]) fn = fn.querySelector(fk[1]); if (fn) fn.focus({ preventScroll: true }); }
    }
    function row(i) {
      var tr = el("tr"); if (i.n < MIN) tr.className = "thin"; if (state.sel === i.item) tr.classList.add("sel");
      tr.tabIndex = -1; tr.dataset.item = i.item;   // one Tab stop for the whole list: arrow keys go through it (assets/front.js)
      var ncell = nameCell(i), st = el("button", "star", WATCH[i.item] ? "★" : "☆"); st.type = "button"; st.setAttribute("aria-pressed", !!WATCH[i.item]); st.setAttribute("aria-label", (WATCH[i.item] ? "Stop watching " : "Watch ") + i.item);
      st.addEventListener("click", function (e) { e.stopPropagation(); if (WATCH[i.item]) delete WATCH[i.item]; else WATCH[i.item] = { t: Date.now() }; saveLS("fm-watch", WATCH); st.textContent = WATCH[i.item] ? "★" : "☆"; st.setAttribute("aria-pressed", !!WATCH[i.item]); $("wcount").textContent = Object.keys(WATCH).length; });
      ncell.firstChild.insertBefore(st, ncell.firstChild.firstChild);
      tr.appendChild(ncell);
      var tc = el("td"), CL = cleanTyp(i);
      if (CL) { var gt = el("small", "lgt", "clean"); gt.title = "What a clean copy (no scroll used) sells for. Open the item for prices by stat."; tc.appendChild(gt); tc.appendChild(document.createTextNode(" ")); }
      tc.appendChild(i.mix ? mixSay() : money(i.typ)); tr.appendChild(tc);
      var bc = el("td", "c col-src clubonly");
      // an equip priced clean: the cheapest clean copy up, tagged Clean (owner's call, Nov 30 2026)
      var CB = CL ? cleanCheap(i) : null;
      if (CL && CB) { var csp = el("span", "srcp"); csp.appendChild(el("span", "mz", short(CB.u))); csp.title = "Cheapest clean copy · " + sname(CB) + (where(CB) ? ", " + where(CB) : "") + ", " + ago(pubT(CB)); bc.appendChild(csp); var ct = el("small", "lgt", "clean"); ct.title = "The cheapest clean copy up now. Scrolled and failed copies are in Where to buy."; bc.insertBefore(ct, csp); }
      else if (CL && i.buy) bc.appendChild(el("span", "srcp none", "None clean"));
      else if (CL && i._cb === undefined && i.bestL) { var psp = el("span", "srcp"); psp.appendChild(el("span", "mz", "…")); bc.appendChild(psp); }
      else if (i.bestL) { var sp = el("span", "srcp" + (i.deal >= 0.25 && !i.equip ? " deal" : "")); sp.appendChild(el("span", "mz", short(i.best))); if (i.deal >= 0.25 && !i.equip) sp.insertBefore(el("small", null, Math.round(i.deal * 100) + "% under"), sp.firstChild); sp.title = sname(i.bestL) + (where(i.bestL) ? ", " + where(i.bestL) : "") + ", " + ago(pubT(i.bestL)); bc.appendChild(sp); }
      else bc.appendChild(el("span", "srcp none", i.mix ? "–" : "None for sale"));
      tr.appendChild(bc);
      tr.appendChild(changeCell(i));
      var sc = el("td", "c col-sales"); sc.appendChild(el("span", "cnt" + (i.salesN ? "" : " zero"), fmt(i.salesN))); tr.appendChild(sc);
      var vc = el("td", "col-vol"); if (i.vol) vc.appendChild(money(i.vol)); tr.appendChild(vc);
      return tr;
    }
    // Rows that arrive while scrolling are built a few to a frame, off the page, then put on it together (Dec 22 2026).
    // Building and adding 80 at once held a slow phone for 230 ms (speed plan, Nov 28 2026); adding 16 a frame made the
    // browser lay out and paint the whole table five frames in a row. Someone already at the end gets them faster.
    function addRows(a, b, chunked, made) {
      if (tb.__gen !== gen) return; b = Math.min(b, shown.length);
      var frag = made || document.createDocumentFragment(), n = a + frag.childNodes.length, n0 = n, t0 = performance.now(), old = tbl.querySelector(".more-row"), ms = old && old.getBoundingClientRect().top < innerHeight ? 30 : 3;
      while (n < b && (!chunked || n < n0 + 1 || performance.now() - t0 < ms)) frag.appendChild(row(shown[n++]));
      if (n < b) { requestAnimationFrame(function () { addRows(a, b, true, frag); }); return; }
      var first = frag.firstChild; if (old) old.remove();
      // Each 80 rows are a group of their own (the first is #rows, the others tbody.rowg after it): scrolling redraws the
      // list every few hundred pixels, and a browser can skip a whole group that didn't change, but not single rows of one
      // long group (Dec 22 2026: 4 to 9% slow frames on a slowed phone, about 1% in groups)
      var last = tb; while (frag.firstChild) {
        if (a) { last = el("tbody", "rowg"); tbl.appendChild(last); }
        for (var z = 0; z < PAGE && frag.firstChild; z++) last.appendChild(frag.firstChild);
        a += PAGE;
      }
      // the next prices start where the button was: some browsers keep what is under the list in place instead, 80 rows on
      if (tb.__at != null && first) { var gap = first.getBoundingClientRect().top - tb.__at; if (Math.abs(gap) > 1) window.scrollBy(0, gap); } tb.__at = null;
      if (tb.__next) { tb.__next = false; if (first) first.focus({ preventScroll: true }); }   // the button is gone: a keyboard goes on from the first new row
      if (state.tab === "prices") $("count").textContent = countLine;
      if (b < shown.length) {
        var more = el("tr", "more-row"), td = el("td"), mb = el("button", "rowmore", "Show More"); mb.type = "button"; td.colSpan = 6; td.appendChild(mb); more.appendChild(td); last.appendChild(more);
        var on = false, go = function () {
          if (!more.isConnected || on) return; on = true; tb.__upto = b + PAGE; if (priceIO) priceIO.disconnect();
          if (more.getBoundingClientRect().top < innerHeight) { mb.disabled = true; mb.textContent = "Loading more…"; }   // only where it can be read: a new word in the table is a new layout of the table, and scrolling showed it
          addRows(b, b + PAGE, true);
        };
        mb.addEventListener("click", function (e) { tb.__quiet = e.timeStamp + 400; tb.__next = document.activeElement === mb; if (!ownScroll) tb.__at = more.getBoundingClientRect().top; go(); });
        // On a computer the list scrolls in its own box and goes on by itself. Where the page scrolls (phones, tablets) only
        // the button brings more: rows that came by themselves pushed the popular items, Scanner Ranks and the footer away
        // for as long as anyone scrolled, about 100 screens (Dec 22 2026)
        var tbx = tb.closest(".tbox"), ownScroll = !!listBox();
        if (!ownScroll && state.tab === "prices") $("count").textContent = "Showing " + fmt(b) + " of " + fmt(shown.length) + " items";   // what is on the page, since the rest waits for the button
        if (ownScroll && "IntersectionObserver" in window) {
          mb.tabIndex = -1;   // more rows come as the arrow keys near the end; a Tab stop here only moved away as it was reached
          priceIO = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) go(); }, { root: tbx, rootMargin: "0px 0px 2400px" });
          priceIO.observe(more);
        }
      }
    }
    // Building 80 rows at once held a phone each time new scans came in, and a tap in that moment waited (Dec 27 2026).
    // The old list stands and works until all new rows are ready: it also goes on growing. Any other
    // redraw takes this one's place; after a press (a star, an item opened) or when the old list has grown it starts over, so
    // a row never comes back as it was before the press and the list never gets shorter. Nothing is swapped under a finger.
    function buildBeside() {
      var frag = document.createDocumentFragment(), n = Math.min(upto, shown.length), d = D, was = shownRows(), at = PRESSES + "|" + state.sel, turn = BUILDING = ++BESIDES;
      (function step() {
        if (BUILDING !== turn) return;   // drawn anew meanwhile, or a newer redraw is on its way
        if (D !== d) { BUILDING = 0; return; }   // these rows are of a board that is gone
        if (document.documentElement.classList.contains("fm-scrolling")) { setTimeout(step, 250); return; }
        if (at !== PRESSES + "|" + state.sel || shownRows() !== was) { BUILDING = 0; quietRender(); return; }
        if (frag.childNodes.length < n) { for (var end = performance.now() + 20; frag.childNodes.length < n && performance.now() < end;) frag.appendChild(row(shown[frag.childNodes.length])); setTimeout(step, 0); return; }
        if (pressed() || tb.__at != null || tb.__next) { setTimeout(step, 40); return; }
        BUILDING = 0; place(frag); after(); tint();
      })();
    }
    if (beside) { buildBeside(); return; }
    var cut = BUILDING; BUILDING = 0; place(); after(); if (cut) tint();   // it took the place of one that was still being built
    function after() {
    $("empty").hidden = shown.length > 0;
    // one line over the table while equipment is in the list: its prices are for clean copies (owner's call, Nov 30 2026)
    var eqn = $("eqnote"); if (eqn && (shown.length || D && D.snap)) { if (boardQ()) window.__lq = false; if (!window.__lq) document.documentElement.classList.remove("noeq"); var eqOff = !!loadLS("fm-eqnote", 0) || !shown.slice(0, upto).some(function (i) { return cleanTyp(i); });
      // never put in above someone who is reading further down: it would push the row under their eyes away. The next redraw at the top brings it
      if (eqOff || !eqn.hidden || !kept || tb.getBoundingClientRect().top > 0) eqn.hidden = eqOff; }   // before the prices are in it keeps its place, or stays away (.noeq, set in the page's head) when it was closed, or until the search a link asks for is in the list
    if (!shown.length && hasQ) {
      var qh = searchItems(boardQ(), 3);
      if (qh.length && !qh[0].it) {
        $("empty").textContent = ""; $("empty").appendChild(el("strong", null, qh[0].n + " has no price yet"));
        var eb = el("button", "cta", "See item info"); eb.type = "button"; eb.addEventListener("click", function () { pick(qh[0].n); });
        $("empty").appendChild(document.createTextNode("Nobody has seen it in the Free Market in this time range. ")); $("empty").appendChild(eb);
        $("empty").hidden = false; $("count").textContent = "Showing 0 of " + fmt(D.list.length) + " items"; return;
      }
    }
    // no answer yet is not an empty market and not a failure: it says Loading until ten seconds are up (then front.js speaks)
    if (!shown.length && !D.list.length && !D.snap && performance.now() < 1e4) { $("empty").textContent = ""; $("empty").appendChild(el("strong", null, "Loading prices")); $("empty").appendChild(document.createTextNode("One moment.")); }
    else if (!shown.length) { $("empty").textContent = ""; $("empty").appendChild(el("strong", null, D.list.length ? "No items match" : "")); $("empty").appendChild(el("span", null, D.list.length ? "Clear the search, pick another category or class, or open Filters." : "")); if (!D.list.length) noneSay(); }
    if (!shown.length) $("count").textContent = countLine;
    fitBoard();
    document.querySelectorAll("#prices-view thead [data-k]").forEach(function (b) { var th = b.closest("th"); if (b.dataset.k === k) th.setAttribute("aria-sort", dir < 0 ? "descending" : "ascending"); else th.removeAttribute("aria-sort"); });
    }
  }

  // ---------- positions and watchlist
  function loadLS(k, d) { try { var v = JSON.parse(localStorage.getItem(k) || "null"); return v == null ? d : v; } catch (e) { return d; } }
  function getLS(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  // A browser with no room left (or none allowed) can't keep a change: it used to show as saved and be gone after a
  // refresh (Dec 22 2026). For the lists a player types in, the page now says so.
  // Before that, the quest page's spare copy of its guide makes way: it is the one large thing kept here that loads again.
  function setRoom(k, text) { try { localStorage.setItem(k, text); } catch (e) { if (getLS("fm-qguide") == null) throw e; localStorage.removeItem("fm-qguide"); localStorage.setItem(k, text); } }
  var NOROOM = {}, NOROOM_SAY = "This browser has no room to save this. It will be gone when you close the page.";
  function noRoom() { return Object.keys(NOROOM).length > 0; }
  function saveLS(k, v) {
    if (/^fm-(trades|sell|sell-hide|watch)$/.test(k) && !sameWho()) return;   // this browser's lists are someone else's by now: the page is loading again
    var was = noRoom();
    try { if (LISTKEY.test(k)) putList(k, v, JSON.stringify(v)); else setRoom(k, JSON.stringify(v)); delete NOROOM[k]; } catch (e) { if (/^fm-(trades|sell|sell-hide|watch)$/.test(k)) NOROOM[k] = 1; }
    if ((noRoom() || was) && window.syncRoom) window.syncRoom();
    if (window.syncTouch) syncTouch(k);
  }
  // What a player takes off a list is written down (fm-gone), so an entry that is merely missing is never read as removed:
  // a tab still open from before an update writes its own old list over the browser's copy (Dec 22 2026). Every list this
  // page writes gets a short sum (fm-lists-by). A list whose sum doesn't fit was written by such a tab: what it adds
  // counts, what it lacks or shows differently does not (followLists, and ODD in the merges).
  var LISTKEY = /^fm-(trades|sell|watch)$/, SNAP = {}, GONEDAYS = 90;
  function sumOf(v) { var a = 5381, b = 52711; v = String(v); for (var i = 0; i < v.length; i++) { var c = v.charCodeAt(i); a = (a * 33) ^ c; b = (b * 31) ^ c; } return v.length + "." + (a >>> 0).toString(36) + "." + (b >>> 0).toString(36); }
  function byName(k, l) { if (k === "fm-watch") return Object.assign({}, l); var o = {}, id = k === "fm-trades" ? "id" : "i"; (Array.isArray(l) ? l : []).forEach(function (x) { if (x) o[x[id]] = x; }); return o; }
  function goneOf(k) { return loadLS("fm-gone", {})[k] || {}; }
  function noteGone(k, off, on) {
    if (!off.length && !on.length) return; var all = loadLS("fm-gone", {}), g = all[k] || (all[k] = {}), day = Math.floor(Date.now() / 864e5), ch = off.length;
    off.forEach(function (n) { g[n] = day; }); on.forEach(function (n) { if (g[n] != null) { delete g[n]; ch = 1; } });
    if (!ch) return; Object.keys(g).forEach(function (n) { if (day - g[n] > GONEDAYS) delete g[n]; });
    try { localStorage.setItem("fm-gone", JSON.stringify(all)); } catch (e) {}
  }
  // fm-lists-by: per list the sums that count as written by this page
  function stamp(k, sums) { var by = loadLS("fm-lists-by", {}); by[k] = sums; try { localStorage.setItem("fm-lists-by", JSON.stringify(by)); } catch (e) {} }
  // The new sum goes in just before the list, beside the old one, so a tab that looks in between, or a list that turns
  // out not to fit in this browser, is not taken for an older tab's. Throws when there is no room for the list.
  function putList(k, v, text) {
    var now = byName(k, v), was = SNAP[k] || {}, to = sumOf(text), from = localStorage.getItem(k), had = from == null ? to : sumOf(from), odd = foreign(k);
    if (!odd) stamp(k, [to, had]);
    try { setRoom(k, text); } catch (e) { if (!odd) stamp(k, [had]); throw e; }
    noteGone(k, Object.keys(was).filter(function (n) { return !now[n]; }), Object.keys(now).filter(function (n) { return !was[n]; })); SNAP[k] = now; stamp(k, [to]);
  }
  function foreign(k) { var by = loadLS("fm-lists-by", {})[k], v = getLS(k); return !!by && v != null && by.indexOf(sumOf(v)) < 0; }
  // The page always writes a list, an empty one too. Trades that are gone or can't be read, with the notes about them still
  // here, were lost by the browser, not taken off by the player. The notes on them go, and the account's copy comes back whole.
  (function () {
    if (Array.isArray(loadLS("fm-trades", null)) || !(loadLS("fm-trades-base", null) || []).length) return;
    try {
      var by = loadLS("fm-lists-by", {}), sent = loadLS("fm-sync-try", {}), pos = getLS("fm-pos"); delete by["fm-trades"]; delete sent["fm-trades"];
      ["fm-trades", "fm-trades-base", "fm-trades-was", "fm-pos"].forEach(function (k) { localStorage.removeItem(k); });
      localStorage.setItem("fm-trades", "[]"); localStorage.setItem("fm-lists-by", JSON.stringify(by)); localStorage.setItem("fm-sync-try", JSON.stringify(sent));
      if (pos) localStorage.setItem("fm-pos-left", pos);
    } catch (e) {}
  })();
  var ODD = {}; ["fm-trades", "fm-sell", "fm-watch"].forEach(function (k) { if (foreign(k) || loadLS("fm-lists-odd", {})[k]) ODD[k] = 1; SNAP[k] = byName(k, loadLS(k, null)); });
  if (Object.keys(ODD).length) try { localStorage.setItem("fm-lists-odd", JSON.stringify(ODD)); } catch (e) {}   // until the account's copy has settled it
  // fm-watch-seen marks the watchlist moves already shown today ("item|day|up"). Only today's marks matter,
  // so marks older than 3 days are dropped: kept forever, they filled the account's saved settings past the
  // server's 60,000-character limit, and then nothing more was saved.
  function pruneSeen(o) { var cut = Date.now() - 3 * DAY, keep = {}; Object.keys(o || {}).forEach(function (k) { var p = k.split("|"), t = Date.parse(p[p.length - 2]); if (!(t < cut)) keep[k] = o[k]; }); return keep; }
  var POS = loadLS("fm-pos", []), WATCH = loadLS("fm-watch", {}), WSEEN = pruneSeen(loadLS("fm-watch-seen", {}));
  try { if (localStorage.getItem("fm-watch-seen") != null) localStorage.setItem("fm-watch-seen", JSON.stringify(WSEEN)); } catch (e) {}
  (function () { var x = document.querySelector("#eqnote .eqx"); if (x) x.addEventListener("click", function () { saveLS("fm-eqnote", 1); $("eqnote").hidden = true; }); })();
  // ---------- My positions: a trade journal. Every buy and sell is logged; each sale is matched to the oldest copies
  // still held (first in, first out), so a win or loss is counted once, and what's left is valued at today's price.
  var TRADES = loadLS("fm-trades", null), PSIDE = "buy";
  if (!Array.isArray(TRADES)) {   // the old list of positions becomes the first buys
    TRADES = (POS || []).map(function (p, k) { return { id: "m" + k + "-" + (p.t || 0), i: p.i, side: "buy", q: p.q || 1, p: p.paid, t: p.t || Date.now() }; });
    saveLS("fm-trades", TRADES);
  }
  // Each trade keeps the world it was made in (w): mesos and items of one world are never matched or added up with
  // another's. A trade saved before that has no world. It is left as it is and only meets others like it, and what it
  // comes to is in no total until the player says which world it was.
  function here(x) { return !x.w || x.w === WORLD; }
  function ledger() {
    var fee = Math.max(0, +loadLS("fm-fee", 0) || 0) / 100, lots = {}, closed = [];
    TRADES.slice().sort(function (a, b) { return a.t - b.t; }).forEach(function (tr) {
      var key = (tr.w || "") + "|" + tr.i, L = lots[key] || (lots[key] = []);
      if (tr.side === "buy") { L.push({ q: tr.q, p: tr.p, t: tr.t }); return; }
      var left = tr.q, cost = 0, held = 0, got = 0;
      while (left > 0 && L.length) { var lot = L[0], take = Math.min(left, lot.q); cost += take * lot.p; held += take * (tr.t - lot.t); got += take; lot.q -= take; left -= take; if (!lot.q) L.shift(); }
      var net = tr.p * (1 - fee);
      closed.push({ tr: tr, matched: got, cost: cost, pl: got ? net * got - cost : 0, held: got ? held / got : 0, unmatched: left });
    });
    var hold = Object.keys(lots).map(function (n) { var q = 0, c = 0, t0 = Infinity, at = n.indexOf("|"); lots[n].forEach(function (l) { q += l.q; c += l.q * l.p; t0 = Math.min(t0, l.t); }); return q ? { i: n.slice(at + 1), w: n.slice(0, at), q: q, paid: c / q, cost: c, t: t0 } : null; }).filter(Boolean);
    return { hold: hold, closed: closed, fee: fee };
  }
  // the board's own name for what was typed: exact, the shown scroll name ("Gloves Attack Scroll 60%"), or the best search hit
  // saved: a name already in the journal is that item or nothing. An item this world has no price for used to take the
  // name and price of the nearest search hit ("Flaming" showed as Flaming Feather, 230K).
  function posItem(n, saved) {
    if (!D || !n) return null; var lo = String(n).toLowerCase();
    if (D.byName[n]) return D.byName[n];
    var hit = D.list.filter(function (i) { return i.item.toLowerCase() === lo || String(showName(i.item)).toLowerCase() === lo; })[0];
    if (hit || saved) return hit || null;
    var keepQ = QROLL; try { var s = searchItems(n, 1)[0]; QROLL = keepQ; if (s && s.score >= 600 && D.byName[s.n]) return D.byName[s.n]; } catch (e) { QROLL = keepQ; }
    return null;
  }
  // POS is what is held, world by world. The saved list keeps the shape it always had, one line an item: only a tab still
  // open with an older page reads it
  function syncPOS() {
    var one = {}; POS = ledger().hold;
    POS.forEach(function (h) { var o = one[h.i] || (one[h.i] = { i: h.i, q: 0, c: 0, t: h.t }); o.q += h.q; o.c += h.cost; o.t = Math.min(o.t, h.t); });
    saveLS("fm-pos", Object.keys(one).map(function (n) { var o = one[n]; return { i: n, q: o.q, paid: Math.round(o.c / o.q), t: o.t }; }));
  }
  function saveTrades() { saveLS("fm-trades", TRADES); syncPOS(); }
  syncPOS();
  function watched() { var w = {}; Object.keys(WATCH).forEach(function (k) { w[k] = 1; }); POS.filter(here).forEach(function (p) { w[p.i] = 1; }); return Object.keys(w); }
  function plSpan(v) { return el("span", "num mz pl " + (v >= 0 ? "up" : "down"), (v >= 0 ? "+" : "−") + short(Math.abs(v))); }
  // trades without a world: the player says which it was, for all of them at once, and can take that back
  var MARKED = null;
  function posWorld() {
    var p = $("pos-world"), no = TRADES.filter(function (t) { return !t.w; }), other = {}, bits, row = el("span", "two"); p.textContent = "";
    var btn = function (txt, f) { var b = el("button", "pbtn", txt); b.type = "button"; b.addEventListener("click", function () { f(); saveTrades(); render(); var n = p.querySelector("button") || $("pos-item"); n.focus({ preventScroll: true }); }); row.appendChild(b); };
    if (no.length) {
      p.appendChild(el("span", null, no.length === 1 ? "1 trade has no world saved, so it isn't in these totals. Which world is it from?" : fmt(no.length) + " trades have no world saved, so they aren't in these totals. Which world are they from?"));
      ["Windia", "Zenith"].forEach(function (w) { btn(w, function () { MARKED = { w: w, id: {}, n: 0 }; TRADES = TRADES.map(function (t) { if (t.w) return t; MARKED.id[t.id] = 1; MARKED.n++; return Object.assign({}, t, { w: w }); }); }); });
    } else if (MARKED && (MARKED.n = TRADES.filter(function (t) { return MARKED.id[t.id] && t.w === MARKED.w; }).length)) {
      p.appendChild(el("span", null, fmt(MARKED.n) + (MARKED.n === 1 ? " trade" : " trades") + " marked as " + MARKED.w + "."));
      btn("Undo", function () { var m = MARKED; MARKED = null; TRADES = TRADES.map(function (t) { if (!m.id[t.id] || t.w !== m.w) return t; var o = Object.assign({}, t); delete o.w; return o; }); });
    }
    if (row.firstChild) p.appendChild(row);
    TRADES.forEach(function (t) { if (!here(t)) other[t.w] = (other[t.w] || 0) + 1; });
    bits = Object.keys(other).map(function (w) { return fmt(other[w]) + (other[w] === 1 ? " trade is" : " trades are") + " in " + w + "."; });
    if (bits.length) p.appendChild(el("span", null, bits.join(" ")));
    p.hidden = !p.textContent;
  }
  function noWorldBuy(t) { return TRADES.some(function (b) { return b.side === "buy" && !b.w && b.i === t.i; }); }
  // The watch list drawn again without taking away what is in use. It used to be thrown away and built anew at every drawing: the
  // prices arriving took the box from under the fingers, and the half of a price typed so far was saved as the alert. Now a row
  // stays where its item stays, and only the cells that differ are changed. A box with something typed and not saved yet is left alone.
  function stayRows(tb, rows) {
    var old = {}; Array.prototype.forEach.call(tb.children, function (r) { old[r.dataset.item] = r; });
    rows = rows.map(function (r) {
      var o = old[r.dataset.item]; if (!o) return r; delete old[r.dataset.item];
      Array.prototype.slice.call(r.children).forEach(function (c, k) {
        var d = o.children[k], n = c.querySelector("input"), m = d.querySelector("input");
        if (!n || !m) { if (!c.isEqualNode(d)) o.replaceChild(c, d); return; }
        if (m.value === m._was && m.value !== n.value) m.value = n.value;
        if (m.value === n.value) { m._was = n.value; m.className = n.className; m.title = n.title; if (n.hasAttribute("aria-invalid")) m.setAttribute("aria-invalid", "true"); else m.removeAttribute("aria-invalid"); }
        while (m.nextSibling) d.removeChild(m.nextSibling);
        while (n.nextSibling) d.appendChild(n.nextSibling);
      });
      return o;
    });
    Object.keys(old).forEach(function (n) { tb.removeChild(old[n]); });
    // the row in use never moves, the others move around it: moving it would close the box
    var k = rows.findIndex(function (r) { return r.contains(document.activeElement); });
    function place(l, at) { l.forEach(function (r) { if (r === at) at = at.nextSibling; else tb.insertBefore(r, at); }); }
    if (k > 0) place(rows.slice(0, k), tb.firstChild);
    place(rows.slice(k + 1), k < 0 ? tb.firstChild : rows[k].nextSibling);
  }
  // what takes one row out of a list (a trade, a watched item, an item to sell, a price move, a stat alert). The next row
  // moves up under the finger, so a double tap removed that one too, without a word and for good (Dec 26 2026). Within
  // 0.4 s of the list being drawn again, a second press on the same spot of the same list does nothing. Another row's
  // button, or another list, counts at once: holding those back lost a wanted press (Dec 27 2026). A slow phone hands a
  // tap on late, and browsers don't agree whether it then carries the time of the tap or of the handing on: counted from
  // the drawing, both are caught.
  // Each press keeps its own place: a slow answer for one alert must not wipe the place of the next one pressed.
  var REMOVED = [];
  function removedNow(list, e) { var now = performance.now(); REMOVED = REMOVED.filter(function (r) { return now - r.t < 1000; }).concat({ list: list, t: now, x: e.clientX, y: e.clientY }); }
  function onRemove(list, b, fn) {
    b.addEventListener("click", function (e) {
      e.stopPropagation();
      if (REMOVED.some(function (r) { return r.list === list && e.timeStamp - r.t < 400 && Math.abs(e.clientX - r.x) < 30 && Math.abs(e.clientY - r.y) < 30; })) return;
      fn(e); removedNow(list, e);
    });
  }
  function renderPos() {
    fillNames(); posWorld();
    var lg = ledger(), days = +($("pf-period").value || 0), since = days ? (days === 1 ? new Date(new Date().setHours(0, 0, 0, 0)).getTime() : Date.now() - days * DAY) : 0;
    var tb = $("pos-rows"); tb.textContent = ""; var unreal = 0, inv = 0, worth = 0, unpriced = 0, hold = lg.hold.filter(here), sure = hold.filter(function (h) { return h.w; });
    hold.sort(function (a, b) { return b.cost - a.cost; }).forEach(function (h) {
      var i = posItem(h.i, true), tr = el("tr"); tr.dataset.item = i ? i.item : h.i;
      var gear = !!(i && i.equip), now = h.w && i && i.typ && !gear ? i.typ : 0, pl = now ? (now * (1 - lg.fee) - h.paid) * h.q : 0;
      if (i) tr.appendChild(nameCell(i, null, gear)); else tr.appendChild(el("td", null, h.i));
      tr.appendChild(el("td", null, fmt(h.q)));
      var pc = el("td"); pc.appendChild(money(Math.round(h.paid))); tr.appendChild(pc);
      var nc = el("td"); if (now) nc.appendChild(money(now)); else nc.appendChild(el("span", "tfd", !h.w ? "World not saved" : gear ? GEARSAY : i && i.mix ? MIXSAY : "no price yet")); tr.appendChild(nc);
      var mc = el("td"); if (!h.w || gear) mc.textContent = ""; else if (i && i.mv[0] != null) mc.appendChild(moveTag(i.mv[0], "1d")); else if (i && i.mv[1] != null) mc.appendChild(moveTag(i.mv[1], "3d")); tr.appendChild(mc);
      var uc = el("td"); if (now) { uc.appendChild(plSpan(pl)); uc.appendChild(el("small", null, " " + (pl >= 0 ? "+" : "") + Math.round(pl / h.cost * 100) + "%")); } tr.appendChild(uc);
      if (gear && h.w) unpriced++;
      if (now) { unreal += pl; worth += now * h.q; } if (h.w) inv += h.cost;
      if (now && pl < 0) tr.classList.add("under");
      var ac = el("td", "pact"), sb = el("button", "pbtn", "Sell"); sb.type = "button";
      sb.addEventListener("click", function (e) { e.stopPropagation(); pform("sell", h.i, h.q, now); });
      ac.appendChild(sb); tr.appendChild(ac); tb.appendChild(tr);
    });
    $("pos-empty").hidden = hold.length > 0;
    // trades in the period, newest first, each sale with what it made
    var tb2 = $("trade-rows"); tb2.textContent = "";
    var byTr = {}; lg.closed.forEach(function (c) { byTr[c.tr.id] = c; });
    var inP = TRADES.filter(function (t) { return here(t) && t.t >= since; }).sort(function (a, b) { return b.t - a.t; });
    inP.forEach(function (t) {
      var tr = el("tr"), c = byTr[t.id];
      tr.appendChild(el("td", "pwhen", new Date(t.t).toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " " + new Date(t.t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })));
      var i = posItem(t.i, true); if (i) tr.appendChild(nameCell(i, null, i.equip)); else tr.appendChild(el("td", null, t.i));
      tr.appendChild(el("td", null, "")).appendChild(el("span", "pside-tag " + t.side, t.side === "buy" ? "Bought" : "Sold"));
      tr.appendChild(el("td", null, fmt(t.q)));
      var pc = el("td"); pc.appendChild(money(t.p)); tr.appendChild(pc);
      var plc = el("td"); if (c && !t.w) plc.appendChild(el("small", "tfd", "World not saved")); else if (c && c.matched) { plc.appendChild(plSpan(c.pl)); plc.appendChild(el("small", null, " " + (c.pl >= 0 ? "+" : "") + Math.round(c.pl / c.cost * 100) + "%")); if (c.unmatched) plc.title = c.unmatched + " sold that weren't logged as bought, so they don't count"; } else if (c) plc.appendChild(el("small", "tfd", noWorldBuy(t) ? "The buy has no world saved" : "no buy logged")); tr.appendChild(plc);
      var rc = el("td"), rm = el("button", "rm", "×"); rm.type = "button"; rm.setAttribute("aria-label", "Delete this trade");
      onRemove("trades", rm, function () { TRADES = TRADES.filter(function (x) { return x.id !== t.id; }); saveTrades(); render(); }); rc.appendChild(rm); tr.appendChild(rc);
      tb2.appendChild(tr);
    });
    $("trade-empty").hidden = inP.length > 0;
    // the scoreboard
    var sold = lg.closed.filter(function (c) { return c.matched && c.tr.w === WORLD && c.tr.t >= since; }), open = inP.some(function (t) { return !t.w && t.side === "sell"; }), real = 0, wins = 0, best = null, worst = null, held = 0;
    sold.forEach(function (c) { real += c.pl; if (c.pl > 0) wins++; if (!best || c.pl > best.pl) best = c; if (!worst || c.pl < worst.pl) worst = c; held += c.held; });
    var sm = $("psum"); sm.textContent = "";
    function card(lbl, val, sub, cls) { var d = el("div", "pcard" + (cls ? " " + cls : "")); d.appendChild(el("small", null, lbl)); var b = el("b"); if (typeof val === "number") b.appendChild(plSpan(val)); else rich(b, val); d.appendChild(b); if (sub) d.appendChild(el("span", null, sub)); sm.appendChild(d); }
    var pname = { 1: "today", 7: "7 days", 30: "30 days", 0: "all time" }[days];
    card("Profit, " + pname, real, sold.length ? sold.length + (sold.length === 1 ? " sale" : " sales") : open ? "none counted yet" : "no sales yet", real >= 0 ? "up" : "down");
    card("Win rate", sold.length ? Math.round(wins / sold.length * 100) + "%" : "–", sold.length ? wins + " of " + sold.length + " sales made money" : "");
    card("Holding", M(Math.round(inv)), sure.length ? sure.length + (sure.length === 1 ? " item" : " items") + (worth && !unpriced ? " · worth " + M(Math.round(worth)) : "") : hold.length ? "none counted yet" : "nothing right now");
    card("If you sold today", unpriced === sure.length && unpriced ? "–" : unreal, unpriced ? "gear not counted" : "on what you're holding", unpriced && unpriced === sure.length ? "" : unreal >= 0 ? "up" : "down");
    if (best && best.pl > 0) card("Best flip", best.pl, showName(best.tr.i));
    if (worst && worst.pl < 0) card("Worst", worst.pl, showName(worst.tr.i));
    if (sold.length) { var hh = held / sold.length / 36e5; card("Average hold", hh < 48 ? Math.round(hh) + " hours" : Math.round(hh / 24) + " days", "from buy to sale"); }
    var wb = $("watch-rows"), rows = [];
    watched().forEach(function (name) {
      var i = D.byName[name], tr = el("tr"), gear = !!(i && i.equip); tr.dataset.item = name;
      if (i) tr.appendChild(nameCell(i, null, gear)); else tr.appendChild(el("td", null, name));
      var tc = el("td"); if (gear) tc.appendChild(el("span", "tfd", GEARSAY)); else if (i) tc.appendChild(i.mix ? mixSay() : money(i.typ)); tr.appendChild(tc);
      [0, 1, 2].forEach(function (d) { var td = el("td"); if (i && !gear && i.mv[d] != null) td.appendChild(moveTag(i.mv[d])); else td.appendChild(el("span", "tfd", "n/a")); tr.appendChild(td); });
      var cc = el("td", "clubonly"); if (gear) cc.appendChild(el("span", "tfd", "n/a")); else if (i && i.bestL) cc.appendChild(money(i.best)); tr.appendChild(cc);
      var ac = el("td");
      if (WATCH[name] && i && i.mix) { var nou = el("span", "tfd", "–"); nou.title = "No alert by price: " + MIXWHY; ac.appendChild(nou); }
      else if (WATCH[name]) {
        var ai = el("input"); ai.type = "text"; ai.inputMode = "text"; ai.className = "under-in"; ai.placeholder = "price"; ai.title = "Notify me when it's listed at or under this many mesos (100k and 1.5m work)";
        // the box shows what was typed (Cycle 6: it used to rewrite "1,234,567" as "1.23M"); the exact amount is in its title
        ai.value = UNDERBAD[name] != null ? UNDERBAD[name] : WATCH[name].underT != null && parseMesos(WATCH[name].underT) === WATCH[name].under ? WATCH[name].underT : WATCH[name].under ? fmt(WATCH[name].under) : "";
        if (WATCH[name].under) ai.title = "Notify me at or under " + fmt(WATCH[name].under) + " mesos (100k, 1.5m and 1,500,000 work)";
        ai._was = ai.value;
        if (UNDERBAD[name] != null) { ai.classList.add("bad"); ai.setAttribute("aria-invalid", "true"); ai.title = "Couldn't read that as a price. Type it like 1500000, 1,500,000 or 1.5m. Your alert is unchanged."; }
        ai.addEventListener("click", function (e) { e.stopPropagation(); });
        ai.addEventListener("change", function () {
          if (!WATCH[name]) return;   // another tab stopped watching it, and its row is just being taken away
          ai._was = ai.value;   // from here on the box may show what was saved from it
          var raw = ai.value, v = raw.trim() ? parseMesos(raw) : 0;
          if (isNaN(v) || v < 0) { UNDERBAD[name] = raw; render(); return; }   // unreadable: keep the text and the old alert
          delete UNDERBAD[name];
          if (v > 0) { WATCH[name].under = v; WATCH[name].underT = raw.trim(); WATCH[name].uw = WORLD + ":" + v; } else { delete WATCH[name].under; delete WATCH[name].underT; delete WATCH[name].uw; }
          saveLS("fm-watch", WATCH); if (v > 0) askNotify(); render(); });
        ac.appendChild(ai);
        if (WATCH[name].under) ac.appendChild(el("small", "under-w", alertWorld(WATCH[name]) ? alertWorld(WATCH[name]) + " only" : "Both worlds"));
      }
      tr.appendChild(ac);
      var rc = el("td");
      if (WATCH[name]) { var rm = el("button", "rm", "×"); rm.type = "button"; rm.setAttribute("aria-label", "Stop watching " + name); onRemove("watch", rm, function () { delete WATCH[name]; saveLS("fm-watch", WATCH); render(); }); rc.appendChild(rm); }
      else rc.appendChild(el("small", null, "position"));
      tr.appendChild(rc); rows.push(tr);
    });
    stayRows(wb, rows);
    $("watch-empty").hidden = watched().length > 0;
    rich($("count"), inP.length || hold.length ? (sold.length ? (real >= 0 ? "Up " : "Down ") + M(Math.abs(Math.round(real))) + " on " + sold.length + (sold.length === 1 ? " sale" : " sales") + ", " + pname : "No sales " + (open ? "counted yet" : days ? "in this period" : "logged yet")) + (sure.length ? " · holding " + sure.length : "") : "");
  }
  // ---- price alerts: a starred item listed at or under the price you set. A browser notification (when allowed)
  // and the page's alert sound, once per listing.
  // a typed meso amount: "1500000", "1,500,000", "1.5m", "1.5mil", "500k", "2b". Anything a person could mean two ways
  // ("1,5m", "2.000.000", "1,50,000") is not read at all (NaN) rather than guessed: the box keeps what was typed and
  // says it couldn't read it (Cycle 6: "1,5m" was read as 15M and "2.000.000" as 2 mesos)
  function parseMesos(t) {
    var m = /^\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*(k|m|mil|mill|million|b|bil|billion)?\s*$/i.exec(String(t == null ? "" : t)); if (!m) return NaN;
    var v = parseFloat(m[1].replace(/,/g, "") + (m[2] || "")); if (!isFinite(v)) return NaN;
    return Math.round(v * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[3] || "").charAt(0).toLowerCase()] || 1));
  }

  function askNotify() { try { if (window.Notification && Notification.permission === "default") Notification.requestPermission(); } catch (e) {} }
  var USEEN = loadLS("fm-under-seen", {}), uArmed = false, UNDERBAD = {};
  // The world an alert was set in, kept with its price ("Windia:12000000"): a tab still open with the page from before
  // changes the price alone, and then the two no longer agree. Without a world it counts on the board on screen.
  function alertWorld(a) { var m = /^(Windia|Zenith):(\d+)$/.exec(a && a.uw || ""); return m && +m[2] === a.under ? m[1] : ""; }
  function checkUnder() {
    if (!D) return;
    var hits = [];
    Object.keys(WATCH).forEach(function (name) {
      var w = WATCH[name], i = D.byName[name]; if (!w || !w.under || !i || i.mix || (alertWorld(w) || WORLD) !== WORLD) return;
      (i.buy || []).forEach(function (x) {
        if (x.st === "gone" || x.st === "sold" || rowPrice(i, x) > w.under || Date.now() - x.t > 2 * H) return;
        var k = name + "|" + String(x.s).toLowerCase() + "|" + x.u + (ALTW ? "|" + WORLD : ""); if (USEEN[k]) return;
        USEEN[k] = Date.now(); hits.push({ name: name, x: x, u: rowPrice(i, x) });
      });
    });
    Object.keys(USEEN).forEach(function (k) { if (Date.now() - USEEN[k] > 2 * DAY) delete USEEN[k]; });
    saveLS("fm-under-seen", USEEN);
    if (!uArmed) { uArmed = true; return; }          // listings already up when the page opened don't ping
    hits.slice(0, 4).forEach(function (h) {
      var body = swho(h.x, "A shop") + " has it for " + fmt(h.u) + (where(h.x) ? " · " + where(h.x) : "");
      try { if (window.Notification && Notification.permission === "granted") { var n = new Notification(showName(h.name) + " under your price in " + WORLD, { body: body, icon: "og-icon.png?v=3", tag: h.name }); n.onclick = function () { window.focus(); pick(h.name); n.close(); }; } } catch (e) {}
    });
    if (hits.length) { if ($("sound").checked) beep(); clearInterval(titleTimer); var on = false, left = 20, n = hits.length, w = WORLD;
      titleTimer = setInterval(function () { on = !on; document.title = on ? "(" + n + ") Under your price in " + w : baseTitle; if (--left <= 0 && document.hasFocus()) { clearInterval(titleTimer); document.title = baseTitle; } }, 1000); }
  }

  // a starred item or a position moving past the threshold in a day pings, once per item, day and direction
  var wArmed = false, ALERTW = WORLD;
  var WHIDE = loadLS("fm-watch-hide", {});
  function pruneHide() { var keep = {}; Object.keys(WHIDE).forEach(function (k) { if (Date.now() - WHIDE[k] < 3 * DAY) keep[k] = WHIDE[k]; }); WHIDE = keep; return keep; }
  function renderWatchAlert() {
    // the other world's board was just put on the screen: what is already up there is no news, as when the page opens
    var came = ALERTW !== WORLD; if (came) { ALERTW = WORLD; uArmed = false; $("walert-new").hidden = true; }
    try { checkUnder(); } catch (e) {}
    $("watch-th").parentNode.hidden = ALTW; $("watch-no").hidden = !ALTW;   // no change over one day there: the setting would do nothing
    var th = Math.max(3, +$("watch-th").value || 15) / 100, day = new Date().toDateString();
    var mkey = function (i) { return (ALTW ? WORLD + "|" : "") + i.item + "|" + day + "|" + (i.mv[0] > 0 ? "up" : "down"); };
    var moved = watched().map(function (n) { return D.byName[n]; }).filter(function (i) { return i && !i.equip && i.mv[0] != null && Math.abs(i.mv[0]) >= th && !WHIDE[mkey(i)]; })
      .sort(function (a, b) { return Math.abs(b.mv[0]) - Math.abs(a.mv[0]); });
    $("walert").hidden = !moved.length;
    if (!moved.length) return;
    $("walert-count").textContent = moved.length + (moved.length === 1 ? " item you're watching" : " items you're watching") + " moved more than " + Math.round(th * 100) + "% in a day";
    var hx = $("walert-x"); if (!hx) { hx = el("span", "wx wall", "Clear all"); hx.id = "walert-x"; hx.setAttribute("role", "button"); hx.tabIndex = 0; $("walert").querySelector(".alert-head").appendChild(hx);
      var all = function (e) { e.stopPropagation(); e.preventDefault(); (hx._moved || []).forEach(function (i) { WHIDE[mkey(i)] = Date.now(); }); saveLS("fm-watch-hide", pruneHide()); renderWatchAlert(); };
      hx.addEventListener("click", all); hx.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") all(e); }); }
    hx._moved = moved;
    var ul = $("walert-list"); ul.textContent = "";
    moved.slice(0, 8).forEach(function (i) {
      var li = el("span", "alert-row"); li.appendChild(el("span", "n", POS.some(function (p) { return here(p) && p.i === i.item; }) ? "position" : "watching"));
      li.appendChild(el("span", "it", i.item)); li.appendChild(el("span", "pr mz", fmt(i.typ))); var m = moveTag(i.mv[0], "1d"); m.className += " pc"; li.appendChild(m);
      var p = POS.filter(function (x) { return x.w === WORLD && x.i === i.item; })[0];
      li.appendChild(el("span", "wh", p ? "you paid " + MF(p.paid) + ", " + (i.typ >= p.paid ? "up " : "down ") + M(Math.abs(i.typ - p.paid)) + " each" : ""));
      // clear this one: it stays hidden until it moves again on another day or turns the other way
      var x = el("span", "wx", "\u00d7"); x.setAttribute("role", "button"); x.tabIndex = 0; x.title = "Clear this alert"; x.setAttribute("aria-label", "Clear the alert for " + i.item);
      var clear = function () { WHIDE[mkey(i)] = Date.now(); saveLS("fm-watch-hide", pruneHide()); renderWatchAlert(); };
      onRemove("moves", x, clear); x.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); e.preventDefault(); clear(); } });
      li.firstChild.insertBefore(x, li.firstChild.firstChild);
      ul.appendChild(li);
    });
    var fresh = moved.filter(function (i) { var k = mkey(i); if (WSEEN[k]) return false; WSEEN[k] = 1; return true; });
    if (fresh.length) {
      WSEEN = pruneSeen(WSEEN); saveLS("fm-watch-seen", WSEEN);
      if (wArmed && !came) {
        $("walert-new").hidden = false;
        var a = $("walert"); a.classList.remove("fresh"); void a.offsetWidth; a.classList.add("fresh");
        clearInterval(titleTimer); var on = false, left = 20, n = fresh.length;
        titleTimer = setInterval(function () { on = !on; document.title = on ? "(" + n + ") Price move on your watchlist" : baseTitle; if (--left <= 0 && document.hasFocus()) { clearInterval(titleTimer); document.title = baseTitle; } }, 1000);
        if ($("sound").checked) beep();
      }
    }
  }

  // ---------- sell my items
  // Gear of one name sells for very different amounts by its stats, and My Items keeps names only: it shows no price for gear
  // and adds none to a total. What an NPC pays is the same for every copy, and what the player typed in is the player's own.
  var GEARSAY = "Price depends on its stats";
  var SELL = loadLS("fm-sell", []), FASTPCT = loadLS("fm-fast-pct", 5);
  function saveSell() { saveLS("fm-sell", SELL); }
  // a suggested price has the three digits prices are shown with everywhere, rounded to the nearest, and stands just under the round number
  function nice(x) { if (!x || x < 10) return Math.max(1, Math.floor(x || 0)); var step = Math.pow(10, Math.max(0, String(Math.floor(x)).length - 3)); var n = Math.round(x / step) * step; return step >= 10 ? n - 1 : n; }
  // Quick: just under the cheapest listing up now, but never under the low end of real sales.
  // Fair: what it usually sells for. Patient: the top of the normal sale range.
  // Advice needs three sales that compare with each other. Asking prices, sales whose stats nobody read, and older sales the
  // market has left behind don't count. Neither does a price the item card calls not sure (firm() is false), so the two always
  // agree. Such an item gets no Undercut, Fair or patient price, only what was seen, by its own name
  function threeSales(i) { return i.kind === "sale" && !i.moved && !i.unreadTyp && (i.typN || 0) >= 3; }
  // What there is to go by without them, said in words, with asking prices under their own name. The player's own Sell fast
  // starts from the middle of it, which is the price the page has for such an item. That can rest on a price more than the
  // ones this page still holds, and says so
  function seenOnly(i) {
    if (i.mix) return { from: "", say: "it's sold one at a time and in bundles, and most scans can't tell which" };
    var set = i.typSet || [], shops = set.filter(function (x) { return !x.so && !x.chat; }), posts = set.filter(function (x) { return !x.so && x.chat; }), n = i.salesN || 0, more = (i.typN || 0) - set.length;
    var range = function (a, one, many) { var v = a.map(function (x) { return x.u; }), who = {}, lo = M(Math.min.apply(null, v)), hi = M(Math.max.apply(null, v)); a.forEach(function (x) { who[String(x.s).toLowerCase()] = 1; }); return (Object.keys(who).length > 1 ? many : one) + " " + lo + (hi !== lo ? " to " + hi : ""); };
    var sold = n ? n + (n > 1 ? " sales" : " sale") + " seen" : "no sales seen", near = Math.abs(median(set.map(function (x) { return x.u; })) - i.typ) <= 1;
    var from = more > 0 && !near ? "the middle of " + (set.length > 1 ? "those" : "that") + " and " + more + (more > 1 ? " other prices" : " other price") : !near ? "the middle of what was seen" : set.length > 1 ? "the middle of those" : "that price";
    if (i.moved) { var up = i.asks.filter(function (x) { return Date.now() - x.t <= DAY && !x.chat && !x.pricey; }); return { from: "the low end of what shops ask", say: "older sales only" + (up.length ? ", and " + range(up, "one shop now asks", "shops now ask") : "") }; }
    if (i.kind === "sale" && i.unreadTyp) return { from: "the middle of those", say: n + " sales seen, but not the stats of what was sold" };
    if (threeSales(i)) return { from: i.capped ? "what shops ask now" : "the middle of those", say: (i.capped ? "it sold for about " + M(i.typSales || i.hi) + ", but " + (i.cappedN || "several") + " shops ask less now" : "it sold for " + (M(i.lo) !== M(i.hi) ? M(i.lo) + " to " : "") + M(i.hi)) + (i.check ? ", and the prices seen don't agree" : ", and too little of that lately to be sure") };
    if (shops.length) return { from: from, say: sold + ", " + range(shops, "one shop asked", "shops asked") };
    if (posts.length) return { from: from, say: sold + ", " + range(posts, "one player asked", "players asked") + " in chat" };
    if (set.length) return { from: from, say: sold + ", " + range(set, set.length < n ? "the last at" : "at", set.length < n ? "the last at" : "at") };
    return { from: "an earlier price", say: "no sales or shops to go by right now" };
  }
  function advice(i) {
    var vp = vendor(i.item), low = i.bestL ? i.bestL.u : 0, sellers = {}, mid = i.typ;
    (i.buy || []).forEach(function (x) { sellers[x.s] = 1; });
    var bid = topOffer(offers(i).filter(function (x) { return !mid || x.u <= mid * 2.5; }));
    var a = { quick: 0, fair: 0, patient: 0, base: mid, low: low, ups: Object.keys(sellers).length, bid: bid, vp: vp };
    if (!threeSales(i) || !firm(i)) { var u = seenOnly(i); a.unsure = true; a.from = ", " + u.from; a.say = "No sure price yet: " + u.say; return a; }
    // Fair is the typical price every other page shows, and the range beside it is the one that belongs to it. Worked out again
    // here from the sales this page still holds, it stood up to twice as high or low as the typical named in the same row
    var floor = Math.min(i.lo, mid), top = Math.max(i.hi, mid), under = low && low < floor;
    var quick = !low || under ? floor : Math.max(floor, low - Math.max(1, low * 0.01));
    // rounding must not lift Undercut over the cheapest, and nothing is suggested under what an NPC pays
    quick = low && !under ? Math.min(nice(quick), low) : nice(quick);
    a.quick = Math.max(quick, vp); a.fair = Math.max(nice(mid), vp); a.patient = Math.max(nice(top), vp); a.npc = vp > Math.min(quick, nice(mid)); a.from = "";
    // held down by what shops ask today: that range is theirs and isn't called sales
    a.say = i.capped ? (i.typSales ? "It sold for about " + M(i.typSales) + ", but " : "") + (i.cappedN || "Several") + " shops ask less now, so these prices follow the shops" : "Sales usually " + (M(floor) !== M(top) ? short(floor) + " to " : "") + M(top) + (i.basis === "clean" ? " for a clean copy" : "");
    if (under) a.opt = i.capped ? "Undercut doesn't follow the cheapest" : "The cheapest is below usual sales, so Undercut stays at their low end";
    else if (low && !i.capped && a.quick > a.patient) a.opt = "The cheapest asks more than it usually sells for";   // why Undercut stands above the patient price
    return a;
  }
  // removed game items remember when they were removed; hovering the item in game again brings it back
  var GAME = [], HOVER = false, HIDE = loadLS("fm-sell-hide", {});
  Object.keys(HIDE).forEach(function (k) { if (HIDE[k] === 1) HIDE[k] = Math.floor(Date.now() / 1000); });
  function gameKey(g) { return g.i + "|" + JSON.stringify(g.x || {}); }
  function loadGame() {
    var src = ""; try { src = localStorage.getItem("fm-sell-src") || ""; } catch (e) {}
    $("sell-src").value = src;
    // the hovered items come only with the raw listings: without them there is nothing to load, so it isn't offered
    HOVER = Array.prototype.some.call($("sell-src").options, function (o) { return o.value && ((BUNDLE && BUNDLE[o.value]) || ENG_SELL[o.value]); });
    $("sell-hover").hidden = $("sell-refresh").hidden = !HOVER;
    if (!src) { GAME = []; return Promise.resolve(); }
    var x = (BUNDLE && BUNDLE[src]) || ENG_SELL[src]; GAME = Array.isArray(x) ? x : []; return Promise.resolve();
  }
  // the item suggestions shared by Sell my items and My positions
  function fillNames() {
    var dl = $("itemnames"); if (dl.childElementCount !== D.list.length) { dl.textContent = ""; D.list.slice().sort(function (a, b) { return a.item.localeCompare(b.item); }).forEach(function (i) { var o = el("option"); o.value = i.item; dl.appendChild(o); }); }
  }
  function renderSell() {
    fillNames();
    var tb = $("sell-rows"); tb.textContent = ""; var total = 0, notSure = 0, notSureSum = 0, noPrice = 0;
    var rows = SELL.map(function (s, k) { return { i: s.i, q: s.q, k: k, at: s.t || 0 }; });
    // hovered items whose name didn't read cleanly (not a real item and never seen in the market) are left out
    var junk = 0;
    GAME.forEach(function (g) {
      if (HIDE[gameKey(g)] && g.t <= HIDE[gameKey(g)]) return;
      var n = canon(g.i).n; if (!D.byName[n] && !dbRow(n)) { junk++; return; }
      rows.push({ i: n, q: 1, g: g, at: (g.t || 0) * 1000 });
    });
    // newest first: the item you just added or hovered is always at the top
    rows.sort(function (a, b) { return b.at - a.at; });
    rows.forEach(function (s) {
      var i = D.byName[s.i], tr = el("tr"); tr.dataset.item = s.i; if (SELL_NEW && s.i === SELL_NEW && !s.g) tr.className = "justadded";
      var rmc = el("td", "c"), rm = el("button", "rm", "×"); rm.type = "button"; rm.setAttribute("aria-label", "Remove " + s.i); rm.title = "Remove";
      rmc.appendChild(rm); tr.appendChild(rmc);
      if (!i) { noPrice++; tr.appendChild(el("td", null, s.i)); tr.appendChild(el("td", null, s.q)); var td = el("td", "why", "Not seen in the market yet, so no price to suggest."); td.colSpan = 5; tr.appendChild(td); }
      // the saved copy of the board that shows while the prices load has no listings to advise from. It was asked anyway:
      // the script stopped, and whoever came back to this page with items saved never got past the loading screen.
      else if (D.preview) { tr.appendChild(nameCell(i)); tr.appendChild(el("td", null, fmt(s.q))); var lt = el("td", "why", "Loading the latest prices…"); lt.colSpan = 5; tr.appendChild(lt); }
      else if (i.equip) { noPrice++; var gv = vendor(i.item); tr.appendChild(nameCell(i, null, true)); tr.appendChild(el("td", null, fmt(s.q))); var gd = el("td", "why", GEARSAY + "." + (gv ? " An NPC pays " + M(gv) + "." : "")); gd.colSpan = 5; tr.appendChild(gd); }
      else {
        var a = advice(i), vp = vendor(i.item), fast = Math.max(a.base ? nice(a.base * (1 - FASTPCT / 100)) : 0, vp);
        var nc = nameCell(i);
        if (s.g) { var tag = el("span", "tg ask", "From game " + ago(s.g.t * 1000)); nc.querySelector(".t").appendChild(tag); var ch = statChip(i.item, s.g.x, s.g.xj); if (ch) nc.querySelector("b").appendChild(ch); }
        tr.appendChild(nc);
        tr.appendChild(el("td", null, fmt(s.q)));
        [[fast, a.unsure ? "" : "pick", ""], [a.quick, "", "col-opt"], [a.fair, "", "col-opt"]].forEach(function (v) { var td = el("td", v[2]); if (v[0]) td.appendChild(money(v[0], "rec " + v[1])); else td.textContent = a.unsure ? "Not sure" : "None"; tr.appendChild(td); });
        var up = el("td", "col-opt"); if (a.low) { up.appendChild(money(a.low)); up.appendChild(el("small", null, " " + a.ups + (a.ups === 1 ? " seller" : " sellers"))); } else up.textContent = i.mix ? "–" : "None"; tr.appendChild(up);
        var tot = el("td"); if (fast) tot.appendChild(money(fast * s.q)); else tot.textContent = "None"; tr.appendChild(tot); total += fast * s.q; if (a.unsure) { notSure++; notSureSum += fast * s.q; }
      }
      onRemove("sell", rm, function () { if (s.g) { HIDE[gameKey(s.g)] = Math.max(s.g.t || 0, Math.floor(Date.now() / 1000)); saveLS("fm-sell-hide", HIDE); } else { SELL.splice(s.k, 1); saveSell(); } render(); }); 
      tb.appendChild(tr);
      if (i && !D.preview && !i.equip) {
        // one short sentence for each thing: what is known, the player's own sum, then what stands beside it
        var ad = advice(i), cut = ad.base * (1 - FASTPCT / 100), sum = FASTPCT + "% under " + (ad.unsure ? "" : "typical ") + M(ad.base) + ad.from, why = [ad.say], held = ad.base && ad.vp > cut;
        if (ad.base && !held) why.push("Your Sell fast is " + sum);
        if (ad.patient) why.push("Patient price " + M(ad.patient));
        if (ad.low) why.push("Cheapest now: " + M(ad.low) + ", " + sname(i.bestL) + (ad.low < fast && short(ad.low) !== short(fast) ? ", less than your Sell fast" : ""));
        if (ad.opt) why.push([ad.opt]);
        if (ad.bid) why.push("A buyer offered " + M(ad.bid.u) + " in chat " + ago(ad.bid.t));
        if (ad.vp) why.push("An NPC pays " + M(ad.vp) + (held ? ", so your Sell fast is " + M(ad.vp) + " instead of " + sum : "") + (ad.npc ? (held ? ", and" : ", so") + " nothing here goes lower" : ""));
        var wr = el("tr", "whyrow"); var wd = el("td", "why"), wl = el("div", "wl"); wd.colSpan = 8; wd.appendChild(wl);
        // a part in brackets is about a column phones don't have
        why.forEach(function (t, k) { wl.appendChild(el("span", Array.isArray(t) ? "col-opt" : null, (k ? " " : "") + (Array.isArray(t) ? t[0] : t) + ".")); }); wr.appendChild(wd); tb.appendChild(wr);
      }
    });
    $("sell-empty").hidden = rows.length > 0;
    rich($("count"), rows.length && !D.preview ? rows.length + (rows.length === 1 ? " item" : " items") + (total ? ", about " + M(total) + " at your Sell fast prices" : "") + (notSure ? ". " + M(notSureSum) + " of it is for " + notSure + (notSure === 1 ? " item" : " items") + " with no sure price yet" : "") + (noPrice ? ". " + noPrice + (noPrice === 1 ? " item has" : " items have") + " no price and " + (noPrice === 1 ? "is" : "are") + " left out" : "") : "");
    $("sell-clear").disabled = !rows.length;
    if (SELL_NEW) { SELL_NEW = null; var ja = tb.querySelector("tr.justadded"); if (ja && ja.getBoundingClientRect().top < 0) ja.scrollIntoView({ block: "center", behavior: "smooth" }); }
    $("sell-help").textContent = noRoom() ? NOROOM_SAY : !HOVER ? "" : "From the game: pick your watcher, then hover each inventory item for a second. They show up within minutes." + (junk ? " " + junk + (junk === 1 ? " hovered item" : " hovered items") + " didn't read cleanly; hover again." : "");
  }
  var SELL_NEW = null;
  function addSell(name, q) {
    name = (name || "").trim(); if (!name) return;
    var hit = D.list.filter(function (i) { return i.item.toLowerCase() === name.toLowerCase(); })[0]; if (hit) name = hit.item;
    var ex = SELL.filter(function (s) { return s.i === name; })[0];
    if (ex) { ex.q += q || 1; ex.t = Date.now(); } else SELL.push({ i: name, q: q || 1, t: Date.now() });
    SELL_NEW = name;
    saveSell();
  }

  // ---------- Mega Deals tab (Dec 1 2026): the deals posted to #mega-deals in the last day, from the Worker
  // (/deals/mega, holders only), with whether each listing is still up on the board right now
  var MEGA = null, MEGA_AT = 0, MEGA_ERR = "", MEGA_AGAIN = false, MEGA_SHUT = false, MEGA_N = 0;
  // the deals are of one world: a switch empties the list, and an answer to an older question is dropped
  function megaClear() { MEGA = null; MEGA_AT = 0; MEGA_ERR = ""; MEGA_AGAIN = false; MEGA_SHUT = false; MEGA_N++; }
  function openMega() { state.tab = "mega"; try { history.replaceState(null, "", "#mega"); } catch (e) {} render(); }
  function loadMega(force) {
    if (!force && Date.now() - MEGA_AT < 3e4) return;
    MEGA_AT = Date.now(); var n = ++MEGA_N;
    fetch(ACCT + "/deals/mega?all=1" + (ALTW ? "&world=zenith" : ""), { credentials: "include" }).then(function (r) {
      return r.json().then(function (j) { return { st: r.status, j: j }; });
    }).then(function (x) {
      if (n !== MEGA_N) return;
      // a passing server fault keeps the list that is there; only a lost sign-in or role empties it
      MEGA = x.st === 200 ? (x.j.deals || []) : x.st === 401 || x.st === 403 ? null : MEGA;
      if (x.st < 500) MEGA_SHUT = x.st === 200 && x.j.dmClosed === true;      // Discord turned away the last message to them
      MEGA_AGAIN = x.st !== 200 && x.st !== 401 && x.st !== 403;
      MEGA_ERR = x.st === 401 ? "Sign in with Discord to see your Mega Deals here." : x.st === 403 ? "Mega Deals are for the Club and Mega Deals roles." : x.st === 200 ? "" : "Mega Deals couldn't load";
      afterPress(megaIn);
    }).catch(function () { if (n !== MEGA_N) return; MEGA_ERR = "Mega Deals couldn't load"; MEGA_AGAIN = true; afterPress(megaIn); });
  }
  // a name that reached the page by itself, in a link or a post: unsure when the board has it and never for certain
  function oddName(i, s) {
    var k = String(s || "").toLowerCase(), g = (i && i.all || []).concat(i && i.buy || [], i && i.sales || []).filter(function (x) { return String(x.s || "").toLowerCase() === k; });
    return s === "?" || (g.length > 0 && g.every(function (x) { return sname(x) !== x.s; }));
  }
  function megaListing(d) {
    var i = D && D.byName[d.item]; if (!i) return null; var s = String(d.s || "").toLowerCase();
    return (i.buy || []).filter(function (x) { return Math.abs((x.u || 0) - d.p) < 1 && String(x.s || "").toLowerCase() === s; }).sort(function (a, b) { return (b.t || 0) - (a.t || 0); })[0] || null;
  }
  // One deal as the deals list shows it (assets/deals.js). Status: "up" seen in the last 15 minutes, "recent" in the last
  // 2 hours, "maybe" longer ago; "reported" or "mine" a player's report, "gone" a scan that no longer found it, "sold" a
  // sale the scanners confirmed. Only the first two are offered as available.
  function ageSt(t) { var a = Date.now() - t; return a <= 15 * 6e4 ? "up" : a <= 2 * H ? "recent" : "maybe"; }
  function copySt(x) { return x.st === "gone" ? "gone" : x.st === "sold" ? (mySold(x) ? "mine" : "reported") : ageSt(x.t || 0); }
  function megaNow(d) {
    // the same listing on the board now: same seller, item and price each
    var i = D && D.byName[d.item], at = d.t * 1000; if (!i) return { st: ageSt(at), seen: at };
    var s = String(d.s || "").toLowerCase(), same = function (x) { return Math.abs((x.u || 0) - d.p) < 1 && String(x.s || "").toLowerCase() === s; };
    // a sale from before the deal was posted is another copy's
    var sale = (i.sales || []).filter(function (x) { return (x.t || 0) > at - 6e5 && same(x); }).sort(function (a, b) { return b.t - a.t; })[0];
    var hits = (i.buy || []).filter(same).sort(function (a, b) { return (b.t || 0) - (a.t || 0); }), open = hits.filter(function (x) { return x.st !== "gone" && x.st !== "sold"; })[0], x = open || hits[0];
    if (sale && !(open && open.t > sale.t)) return { st: "sold", seen: sale.t };
    if (!x) return { st: ageSt(at), seen: at };
    // still listed: its last sighting, and never before the post itself
    var last = Math.max(at, x.t || 0); return { st: open ? ageSt(last) : copySt(x), seen: last };
  }
  function megaRow(d) {
    var i = D && D.byName[d.item], l = megaListing(d), n = megaNow(d), sp = /^FM(\d+) ch(\d+)$/i.exec(String(d.where || "")), eq = !!(i && i.equip) || !!d.roll;
    // The profit is the one members were told when it was posted: it doesn't vanish with the shop's copy, which leaves the board
    // after a few hours. But never more than 5% under what the item usually sells for now, so a price that fell since shows. An
    // equip keeps its line's typical as posted. cut: how far under typical the resale is; none where typical fell and isn't sure
    var nt = i && !i.equip && firm(i) && i.typ ? i.typ : 0, typ = nt || d.typ, back = d.flip > 0 && d.typ > 0 ? d.flip / (d.q || 1) + d.p : 0, cut = back && typ && !(i && !eq && !nt && i.typ && i.typ < d.typ * 0.95) ? 1 - (nt ? Math.min(back, nt * 0.95) : back) / typ : null, x = l && l.x && !l.x.SUCCESS ? l.x : null;
    var px = l || { s: d.s, u: d.p, c: sp ? +sp[2] : 0, r: sp ? "FM" + sp[1] : "", i: d.item, nu: oddName(i, d.s) };
    return { id: "m" + d.t + "|" + sid(px) + "|" + d.item + "|" + d.p, item: d.item, name: showName(d.item), p: d.p, typ: typ, q: d.q || 1, cut: cut, t: d.t * 1000, seen: n.seen, st: n.st, eq: eq, x: eq ? x : null, sure: sure(l),
      roll: eq ? String(d.roll || "").replace(/\b(\d+) of (\d+) slots used\b/g, function (m, u, z) { return z - u + (z - u === 1 ? " slot left" : " slots left"); }) : "", s: sname(px), c: px.c, r: px.r, px: px, l: l };
  }
  // Why a deal gets no profit estimate, or "" when its resale price stands up (Dec 22 2026). The estimate itself is
  // unchanged, 5% under typical; what other sellers are doing right now has to back it. Without another shop open at or above
  // this price, or 3 other sellers' sales in the last day, nothing fresh does. And when the cheapest such shop, or the
  // price a quarter of those sellers took or less, is over 10% under the estimate, a resale would have to beat it. An equip is
  // compared only with copies on its own line.
  var RSALLOW = 0.1, RSMEMO = null, RSFEW = "Too few other shops and sales in the last day to estimate a resale.";
  function resaleNo(r) {
    if (r.ask) return "The price rests on asking prices, not sales, so there is no profit estimate.";
    var at = Math.floor(Date.now() / 6e4), k = r.id + "|" + r.typ + "|" + r.cut; if (!RSMEMO || RSMEMO.d !== D || RSMEMO.at !== at) RSMEMO = { d: D, at: at, v: {} };
    return RSMEMO.v[k] != null ? RSMEMO.v[k] : (RSMEMO.v[k] = resaleWhy(r));
  }
  function resaleWhy(r) {
    var few = RSFEW, i = D && D.byName[r.item], now = Date.now(), l = r.l; if (!i || D.preview) return few;
    var me = String((l || r.px || {}).s || "").toLowerCase(), eq = !!i.equip, line = eq && l && l.x ? rollKey(i.item, l, slotsUsed(i.item, l)) : "", by = {}, ask = Infinity; if (eq && !line) return few;
    var other = function (x) { return !x.chat && x.u > 0 && String(x.s || "").toLowerCase() !== me && (!eq || !!x.x && rollKey(i.item, x, slotsUsed(i.item, x)) === line); };
    (i.buy || []).forEach(function (x) { if (x.u >= r.p && x.u < ask && x.st !== "gone" && x.st !== "sold" && now - x.t <= 2 * H && other(x)) ask = x.u; });
    (i.sales || []).forEach(function (x) { if (now - x.t <= DAY && other(x)) { var w = String(x.s || "").toLowerCase(); (by[w] = by[w] || []).push(x.u); } });
    // one vote per seller, however many they sold
    var v = Object.keys(by).map(function (w) { return quant(by[w].sort(function (a, b) { return a - b; }), .5); }).sort(function (a, b) { return a - b; }), low = v.length >= 3 ? v[Math.round((v.length - 1) / 4)] : Infinity, back = r.typ * (1 - (r.cut == null ? 0.05 : Math.max(0, r.cut))) * (1 - RSALLOW);
    if (ask === Infinity && low === Infinity) return few;
    return ask * 0.99 < back ? "Another shop is asking " + M(ask).replace(/[\ue000\ue001]/g, "") + ", well under typical, so there is no profit estimate." : low < back ? "Recent sales are well under typical, so there is no profit estimate." : "";
  }
  // the deals list loads the first time a deals tab opens, like the stat search and the equipment card
  var DLV = "154ca075", DL_P = null, DL_ON = null;   // DL_ON only once init has run: the script can be there before its load event is
  function dlLoad() {
    if (DL_P) return DL_P;
    DL_P = Promise.all([new Promise(function (ok, no) { var lk = document.createElement("link"); lk.rel = "stylesheet"; lk.href = "/assets/deals.css?v=" + DLV; lk.onload = ok; lk.onerror = no; document.head.appendChild(lk); }),
      new Promise(function (ok, no) { var sc = document.createElement("script"); sc.src = "/assets/deals.js?v=" + DLV; sc.async = true; sc.onload = ok; sc.onerror = no; document.head.appendChild(sc); })]).then(function () {
      window.FMDEALS.init({ icon: iconImg, pin: function (r) { return pinBtn(r.px); }, tv: function (r) { return r.l && r.l.stream ? tvLink(r.l) : null; }, open: openCopy,
        // the game popup is for a mouse resting on a row; a tap opens the item, and the popup would land on top of it
        tip: function (tr, r) { if (r.l && r.l.s && !matchMedia("(hover: none)").matches) tipAttach(tr, r.l, r.item); },
        // what a resale is assumed to bring under typical: the Mega Deals posts' own 5% (tools/discord.py DEAL_FAST),
        // kept in one place because it is being tested against real sales
        // (the method says how sure it is and how long a sale takes: {cut, conf, speed, rank}). A price
        // that rests on asking prices alone is no reliable valuation, so those deals show no profit. A Mega Deal shows the one it
        // was posted with, unless other shops or sales now speak against it; a loss is always shown
        value: function (r) { var no = resaleNo(r); if (r.cut == null) return no ? { no: no } : { cut: 0.05 }; return no && no !== RSFEW && r.typ * (1 - r.cut) > r.p ? { no: no } : { cut: Math.max(0, r.cut) }; }, fee: function () { return Math.max(0, Math.min(50, +loadLS("fm-fee", 0) || 0)); }, setFee: function (v) { saveLS("fm-fee", v); var f = $("pf-fee"); if (f) f.value = v; },
        held: function () { if (cardOpen()) CARD_Y = window.scrollY; },   // the phone was folded with an item open over the list: closing the item goes back to the same deal
        roll: rollLoad, clearTools: function () { $("q").value = ""; state.cat = "All"; state.sub = ""; $("freset").click(); },
        count: function (kind, n) { if (state.tab === (kind === "mega" ? "mega" : "deals")) $("count").textContent = n == null ? "" : fmt(n) + (n === 1 ? " deal" : " deals") + " available"; } });
      return DL_ON = window.FMDEALS;
    }, function () { DL_P = null; return null; });
    return DL_P;
  }
  // A deal on a piece of equipment opens the item on that very copy's stats, so its shop is the first one listed
  // that shop is marked and comes first. CAME = the deal the open item was reached from
  var CAME = null, CAME_GONE = "This deal isn't up any more, or wasn't seen again.", CAME_REST = " Here are the others.";
  function came(i, x) { return !!CAME && CAME.item === i.item && x.u === CAME.p && (x.c || 0) === (CAME.c || 0) && (x.r || "") === (CAME.r || "") && sname(x) === CAME.s; }   // a place that wasn't read is still that shop
  // the whole of that shop is on the screen when the item opens, also on a short phone: move only as far as it takes, and
  // never again once the visitor has touched the page
  function showCame() {
    var c = $("side"), hand = false, stop = function () { hand = true; }, EV = ["wheel", "touchstart", "pointerdown", "keydown"], go = function () {
      var e = document.querySelector("#ip .came, #ip .b2-came, #ip .camegone"); if (!e || hand) return;
      // the list scrolls by itself inside the window, so each box is put right in turn: down to that shop, or back up to it
      // when what stands above got shorter while it was drawn
      var put = function (box, top) { var r = e.getBoundingClientRect(), b = box.getBoundingClientRect().top, low = Math.ceil(r.bottom + 12 - b - box.clientHeight), up = Math.floor(r.top - 12 - Math.max(b, top)); if (up < 0 && box.scrollTop > 0) box.scrollTop += up; else if (low > 0 && box.scrollHeight > box.clientHeight) box.scrollTop += Math.min(low, Math.max(0, up)); };
      var l = e.closest(".list"), h = c.querySelector(".wtitle"); if (l) put(l, -1e4); put(c, h ? h.getBoundingClientRect().bottom : -1e4);
    };
    EV.forEach(function (k) { window.addEventListener(k, stop, { capture: true, passive: true }); });
    requestAnimationFrame(go); [200, 450, 900].forEach(function (t) { setTimeout(go, t); });   // the window is still sliding in, and its heading can grow by a line
    setTimeout(function () { go(); EV.forEach(function (k) { window.removeEventListener(k, stop, { capture: true }); }); }, 1500);
  }
  function openCopy(r) {
    if (r.l) r = Object.assign({}, r, { c: r.l.c, r: r.l.r });   // the place as that shop's own line has it, read or not
    pick(r.item); CAME = r; if (!r.eq) { renderItem(); showCame(); return; } var n = 0, num = function (x) { return String(x).replace(/\D/g, ""); }, mine = function (c) { return c.u === r.p && num(c.ch || 0) === num(r.c || 0) && num(c.room || "") === num(r.r || ""); };
    // asked again at every redraw: a shop can sell out while the item is open
    var gone = function () { var i = D && D.byName[r.item]; var L = (i && i.buy || []).filter(function (x) { return x.st !== "gone" && x.st !== "sold"; }); return L.some(function (x) { return came(i, x); }) ? "" : CAME_GONE + (L.length ? CAME_REST : ""); };
    var t = setInterval(function () {
      if (n++ > 100 || CAME !== r || state.sel !== r.item) return clearInterval(t); var B = window.FMEQB, m = B && B.current(), R = m && m.name === r.item && B.rows(); if (!R || !document.querySelector("#ip [data-row]")) return;
      if (B.came) B.came({ item: r.item, is: mine, gone: gone }); if (gone()) { clearInterval(t); return renderItem(); }
      var w = R.filter(function (o) { return o.asks.some(mine); })[0];
      // the card opens on clean copies: a deal with used slots is on the list of every copy
      if (!w && B.state().cond !== "any") { var any = document.querySelector('#ip [data-cond="any"]'); if (any) return any.click(); }
      if (!w) return clearInterval(t);
      var find = function () { return [].filter.call(document.querySelectorAll("#ip [data-row]"), function (e) { return e.getAttribute("data-row") === w.k; })[0]; }, e = find();
      if (!e) { var all = document.querySelector('#ip [data-act="rows"]'); if (all) all.click(); e = find(); }
      if (e) { clearInterval(t); if (B.state().sel === w.k) e.click(); e = find(); if (e) e.click(); e = find(); if (e && matchMedia("(max-width: 999px)").matches) { e.scrollIntoView({ block: "center" }); showCame(); } }
    }, 60);
  }
  // what the front page's own script needs from the board (assets/front.js)
  window.FMFRONT = { item: function (n) { pick(n); }, after: afterPress, how: megaHow, found: function () { return MATCH; }, icon: function (n) { return iconBox(n, null, true); }, name: showName, money: money, rows: function () { return D && !D.preview && (D.snap || D.list.length) ? bestRows(D.list, true) : null; }, now: clock, longAgo: longAgo, deals: dlLoad, open: openCopy, clean: cleanTyp, cleanSold: cleanSold, askTyp: askTyp, few: fewSales, tags: dealTags, seller: sname, sure: sure, rowPrice: rowPrice, chart: function (i, w) { return bigChart(i, w); }, change: dayChange, gap: function (g) { if (g) { GAP = GAPS.indexOf(g); try { localStorage.setItem("fm-chg", g); } catch (e) {} renderView(); } return GAPS[gapNow()]; }, days: function () { daysLoad(); return daysOk() ? 1 : daysSaid[WORLD] ? 0 : -1; },
    sort: function (k, dir) { if (k) { state.sortK = k; state.sortDir = dir; renderView(); } return orderNow(); }, cat: function (k) { if (k) { state.cat = k; state.sub = ""; renderView(); } return state.cat; }, cats: function () { return CATS; }, world: function () { return WORLD; }, stats: function () { $("advbtn").click(); } };
  // the shared roll model and Game Data's roll file, for the stats on an equipment deal
  function rollLoad() { return b1Load().then(function (B) { return B ? fetch("/data/equip-rolls.public.json?v=" + B1V).then(function (r) { return r.json(); }) : null; }); }
  function dealsInto(host, kind, rows, opt) {
    var L = DL_ON; if (L) { L.render(kind, host, rows(), opt); return; }
    if (!host.firstChild) host.appendChild(el("p", "note dl-wait", "Loading deals…"));
    dlLoad().then(function (L2) { if (L2) L2.render(kind, host, rows(), opt); else { host.textContent = ""; host.appendChild(el("p", "note dl-wait", "The deals list couldn't load. Reload the page to try again.")); } });
  }
  // the quick first prices carry no shops and sales, so nothing can back an estimate yet: the lists wait for the full
  // board instead of showing "No estimate" on every row and reordering a moment later. 10 seconds at most.
  var DWAIT = 0;
  function dealsWait() {
    if (!D || DWAIT < 0 || !(D.preview || !D.list.length && !D.snap && performance.now() < 1e4)) return false;
    if (!DWAIT) DWAIT = setTimeout(function () { DWAIT = -1; afterPress(function () { if (state.tab === "deals" || state.tab === "mega") render(); }); }, 1e4); return true;
  }
  // the words in the search box, on Mega Deals: the same items they find on the other lists
  function megaFind(L) {
    var q = boardQ().trim(), hit = {}; if (!q) return L;
    searchItems.inner = true; try { searchItems(q).forEach(function (r) { hit[r.n] = 1; }); } finally { searchItems.inner = false; }
    return L.filter(function (d) { return hit[d.item] || String(d.item).toLowerCase().indexOf(q.toLowerCase()) >= 0; });
  }
  // from Deals to every price: the words stay in the box, only the list changes
  function lookWord() { var q = boardQ().trim(); return "See \u201c" + (q.length > 24 ? q.slice(0, 23) + "\u2026" : q) + "\u201d in all prices"; }
  function lookAll() { NBAT.prices = { t: "prices", y: 0 }; window.FMNAV("prices", function () {}); var v = $("prices-view"); v.tabIndex = -1; v.style.outline = "none"; v.focus({ preventScroll: true }); }
  function megaIn() { if (state.tab === "mega") renderMega(true); }
  function renderMega(fromLoad) {
    if (!fromLoad) loadMega();
    $("count").textContent = ""; $("mega-shut").hidden = !MEGA_SHUT; if (MEGA_SHUT) shutSay($("mega-shut"), "watchlist messages");
    var wait = dealsWait(), find = !wait && MEGA && MEGA.length && boardQ().trim(); RSMEMO = null;
    dealsInto($("mega-list"), "mega", function () { return wait ? [] : megaFind(MEGA || []).map(megaRow); }, { look: find ? [lookWord(), lookAll, boardQ().trim()] : null, msg: MEGA_ERR ? [MEGA_ERR, "", MEGA_AGAIN ? function () { MEGA_ERR = ""; loadMega(true); renderMega(true); } : null] : MEGA && !wait ? ["No Mega Deals in the last 24 hours", "New ones show here the moment they post."] : ["Loading Mega Deals\u2026", ""] });
  }
  // Gear isn't listed (Jan 1 2027): its usual price rests on a few sales of one exact roll, too few to call a copy a deal.
  // Mega Deals has its own rule
  function bestRows(basel, all) {
    // a gap of a few mesos (arrows at 0.3 each) isn't a deal anyone would cross the market for
    var out = [], top = all ? null : state.dealTop, row = function (i, l, u, typ, d, pin) { var x = l || {}, ds = !l && d && d.s ? { s: d.s, nu: oddName(i, d.s) } : null; return { id: "b" + i.item + "|" + (x.s ? sid(x) : "") + "|" + u, item: i.item, name: showName(i.item), p: u, typ: typ, q: x.q > 1 ? x.q : 1, t: pubT(x.t ? x : d || x), seen: x.t || (d && d.t) || 0, st: l ? copySt(l) : ageSt(d ? d.t : 0),
      eq: !!i.equip, x: i.equip && x.x ? x.x : null, sure: sure(l), roll: "", k: d && d.g != null ? d.k : "", s: l ? sname(l) : ds ? sname(ds) : "", c: x.c || (d && d.c) || 0, r: x.r || (d && d.r) || "", px: l || Object.assign({ i: i.item, u: u }, d), l: l, pin: !!pin, ask: i.kind === "ask", ev: d && d.n ? fmt(d.n) + " sales of this exact roll in 14 days" : i.kind === "ask" ? "asking prices" : i.salesN ? fmt(i.salesN) + " sales" : "" }; };
    basel.forEach(function (i) {
      // an item whose last listing was reported sold has no deal left, only that one to show as sold
      var gone = !i.equip && !i.bestL && i.soldL && i.soldL.st === "sold" && i.buy.indexOf(i.soldL) >= 0 && (i.basis === "24h" || i.basis === "3d") && i.typ ? i.soldL : null;
      if ((!all && !inCat(i)) || i.n < MIN || (gone ? cutNow(i, gone) : i.deal) < 0.15 || (all && (i.kind === "ask" || /\u2026$|^Scroll: /.test(i.item)))) return;
      if (!i.equip && i.bestL && i.typ - i.best >= 100) out.push(row(i, i.bestL, i.best, i.typ, null));
      else if (gone && i.typ - gone.u >= 100) out.push(row(i, gone, gone.u, i.typ, null));
    });
    // the deal picked from the alert goes first, even if filters or the deal rules would leave it out
    if (top && D.byName[top.item] && !D.byName[top.item].equip) { var ti = D.byName[top.item]; out = out.filter(function (r) { return r.item !== top.item; }); out.unshift(row(ti, top.l || null, top.u, ti.typ || top.u, top, true)); }
    return out;
  }
  var DTOOLS = null, NBK = { prices: "prices", deals: "deals", mega: "deals", sell: "items", pos: "items" }, NBAT = {};
  // the board's kind, class and watchlist controls sit inside Filter while Best deals is open, and go home after
  function dealTools(on) {
    var t = document.querySelector("#board .tools, .tools"); if (!DTOOLS && t) DTOOLS = { el: t, at: document.createComment("tools") }; if (!DTOOLS) return null;
    if (on) { if (!DTOOLS.at.parentNode) DTOOLS.el.parentNode.insertBefore(DTOOLS.at, DTOOLS.el); return DTOOLS.el; }
    if (DTOOLS.at.parentNode) { DTOOLS.at.parentNode.insertBefore(DTOOLS.el, DTOOLS.at); DTOOLS.at.remove(); } return null;
  }
  // those controls sit in the closed Filter here, and Prices shares them: each one that leaves deals out shows as a tag
  // beside the count, so a kind picked on Prices never shortens this list unsaid (Dec 22 2026)
  function dealTags() {
    var a = [], lr = lvRange(), c = $("cls"), add = function (t, f) { a.push([t, function () { f(); syncPresets(); render(); }]); };
    if (state.cat !== "All") add((CATNAME[state.cat] || state.cat) + (state.sub ? ": " + state.sub : ""), function () { state.cat = "All"; state.sub = ""; });
    if (c.value) add(c.options[c.selectedIndex].text, function () { c.value = ""; });
    if (lr[0] != null || lr[1] != null) add("Level " + (lr[0] == null ? "up to " + lr[1] : lr[1] == null ? lr[0] + " or more" : lr[0] + " to " + lr[1]), function () { $("lv-min").value = ""; $("lv-max").value = ""; });
    if (!$("f-cash").checked) add("No NX items", function () { $("f-cash").checked = true; });
    if ($("f-sold").checked) add("Only items with sales", function () { $("f-sold").checked = false; });
    if ($("f-bids").checked) add("Only items people are buying", function () { $("f-bids").checked = false; });
    return a;
  }
  // without any prices there is nothing to say about deals: never that none are under typical (Dec 25 2026)
  function noDeals() { return neverHad() ? ["No " + WORLD + " deals yet", "Deals show here as players scan its Free Market."] : ["Deals aren't loading right now", "This page tries again every minute.", function () { location.reload(); }]; }
  function renderDeals() {
    var basel = visible(); renderChips(basel); $("count").textContent = "";
    var wait = dealsWait(); RSMEMO = null; dealsInto($("deal-list"), "best", function () { return wait ? [] : bestRows(visible()); }, { tools: dealTools(true), tags: dealTags(), why: !wait && basel.some(inCat) && !basel.some(function (i) { return inCat(i) && !i.equip; }) ? ["Gear isn't listed in Best Deals", GEARSAY + "."] : null, look: !wait && boardQ().trim() ? [lookWord(), lookAll, boardQ().trim()] : null, msg: wait ? ["Loading deals\u2026", ""] : !D.list.length ? noDeals() : ["No deals in view", "Nothing for sale under typical in the last day."] });
    // searching on this tab: say which matching items exist but aren't under typical right now, so none seem missing
    var also = $("deal-also"); also.textContent = ""; also.hidden = true;
    if (boardQ().trim()) {
      var inDeals = {}; bestRows(basel).forEach(function (r) { inDeals[r.item] = 1; });
      var rest = basel.filter(function (i) { return !inDeals[i.item] && !i.equip && inCat(i); }).slice(0, 6);
      if (rest.length) {
        also.appendChild(el("span", "dah", "Also matches, not under typical right now:"));
        rest.forEach(function (i) {
          var b = el("button", "dai"); b.type = "button"; b.appendChild(iconBox(i.item)); b.appendChild(el("span", null, i.item));
          var t = el("small"); if (i.mix) t.textContent = MIXSAY; else { t.appendChild(document.createTextNode("typical ")); t.appendChild(money(i.typ)); } b.appendChild(t);
          b.addEventListener("click", function () { pick(i.item); }); also.appendChild(b);
        });
        also.hidden = false;
      }
    }
  }

  // ---------- base stats from the public item database, so a roll can be shown as plus or minus
  var BASE = {}, BASEMAP = { incPAD: "ATT", incMAD: "MATT", incPDD: "WDEF", incMDD: "MDEF", incSTR: "STR", incDEX: "DEX", incINT: "INT", incLUK: "LUK", incMHP: "HP", incMMP: "MP", incACC: "ACC", incEVA: "AVOID", incSpeed: "SPEED", incJump: "JUMP", tuc: "SLOTS", reqLevel: "REQLV", reqSTR: "RSTR", reqDEX: "RDEX", reqINT: "RINT", reqLUK: "RLUK", price: "NPC", success: "SUCCESS" };
  function loadBase(name) {
    var id = idOf(name);
    if (!id || BASE[name] !== undefined) return;
    BASE[name] = null;
    fetch(IO + id).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.metaInfo) { BASE[name] = {}; return; } var b = {};
      Object.keys(BASEMAP).forEach(function (k) { if (j.metaInfo[k] != null) b[BASEMAP[k]] = j.metaInfo[k]; });
      b.cash = !!j.metaInfo.cash; b.job = j.metaInfo.reqJob || 0; b.sub = j.typeInfo ? j.typeInfo.subCategory : "";
      BASE[name] = b;
      if ((b.ATT || b.MATT) && D && D.byName[name] && D.byName[name].equip) { DIRTY = true; afterPress(ownRedraw); }      // rolls can be worked out now; the list keeps the rows already scrolled in
      else if (state.sel === name) afterPress(function () { if (state.sel === name) renderItem(); });
      if (hovName === name) showHov(name);
      var gi = GTIP_ON && TIPL && TIPL.get(GTIP_ON); if (gi && gi.n === name) { var t = $("gtip"); t.textContent = ""; t.appendChild(gameTip(gi.l, gi.n)); }
    }).catch(function () { if (!BASE[name]) BASE[name] = {}; });
  }
  // The stat that matters most for an item. Weapons: attack, or magic attack for wands and staffs.
  // Other equips: the main stat of the class that wears it, so STR warrior, INT mage, DEX bowman, LUK thief.
  var JOBSTAT = [[1, "STR"], [2, "INT"], [4, "DEX"], [8, "LUK"]];
  var JOBNAME = { WARRIOR: "STR", MAGICIAN: "INT", BOWMAN: "DEX", THIEF: "LUK", PIRATE: "STR" };
  // What buyers pay for, by slot, in the order a roll is keyed. MAIN is the main stat of the class that wears it
  // (STR warrior, INT mage, DEX bowman, LUK thief). Defense is never a pricing stat, except on shields, and there only
  // after attack and main stats. Weapons go by weapon attack, or magic attack for wands and staffs.
  var MAINS = ["STR", "DEX", "INT", "LUK"];
  var VALUE = { Glove: ["ATT", "MATT", "CRIT"], Earrings: ["MAIN", "MATT", "CRITDMG"], Hat: ["MAIN", "HP", "ACC"], Top: ["MAIN", "HP"], Bottom: ["MAIN", "HP"],
    Overall: ["MAIN", "HP"], Cape: ["MAIN", "HP", "ACC"], Shoes: ["SPEED", "JUMP", "DEX"], Shield: ["ATT", "MATT", "MAIN", "WDEF"], "Pet Equipment": ["SPEED", "JUMP"] };
  var VALUE_ANY = ["ATT", "MATT", "MAIN", "CRIT", "CRITDMG", "HP", "MP", "ACC", "AVOID", "SPEED", "JUMP"];
  // per-item answers that only change with the item list or the learned bases, kept until then (speed plan, Nov 28 2026):
  // a card open asked subKind, valueOrder, valSet and keyStat's base thousands of times over
  var MEMO = { lb: null, dbn: -1, sk: {}, vo: {}, vs: {}, kb: {} };
  function memo() { if (MEMO.lb !== LB || MEMO.dbn !== DBN) { MEMO = { lb: LB, dbn: DBN, sk: {}, vo: {}, vs: {}, kb: {} }; } return MEMO; }
  function subKind(name) { var M = memo(), c = M.sk[name]; if (c !== undefined) return c; var r = dbRow(name), k = r && DBK[r[5]] || ""; return (M.sk[name] = k.split(":")[1] || ""); }
  // the item list's own type decides (a shield files under Weapons on the board but prices like armour)
  function isWeapon(name) { var sb = subKind(name); return sb ? sb === "Wand" || sb === "Staff" || WEAPONS.test(sb) : category(name) === "Weapons"; }
  // weapons: attack first, then any crit line (a claw with +1 crit rate on a clean roll is worth knowing about)
  function valueOrder(name) {
    var M = memo(), c = M.vo[name]; if (c && c.api === BASE[name]) return c.v.slice();
    var o = valueOrder0(name); M.vo[name] = { api: BASE[name], v: o.slice() }; return o;
  }
  function valueOrder0(name) {
    var o = isWeapon(name) ? (/^(Wand|Staff)$/.test(subKind(name)) ? ["MATT", "CRIT", "CRITDMG"] : ["ATT", "MATT", "CRIT", "CRITDMG"]) : (VALUE[subKind(name)] || VALUE_ANY).slice();
    var b = fullBase(name).s; ["CRIT", "CRITDMG"].forEach(function (k) { if (b[k] && o.indexOf(k) < 0) o.push(k); });
    return o;
  }
  // every stat that counts toward a roll on this item, MAIN spelled out
  // A drop's own small wobble on HP, MP, avoid or defense (22 HP rolling 24) isn't what anyone pays for; a scroll's +10
  // is. Not so for a shield's weapon defense or for accuracy (owner, Dec 7 2026: a clean Pan Lid is base 44 and sells
  // from 80K at 41 to 300K at 48; clean copies one accuracy over base sold a third higher): those count at any size.
  function wobble(name, k, bv, dv) {
    if (!/^(HP|MP|ACC|AVOID|WDEF|MDEF)$/.test(k) || !(bv > 0)) return false;
    if (k === "ACC" || (k === "WDEF" && subKind(name) === "Shield")) return false;
    return Math.abs(dv) <= Math.max(1, Math.ceil(bv * 0.12));
  }
  function valSet(name) { var M = memo(), c = M.vs[name]; if (c && c.api === BASE[name]) return c.v; var v = valSet0(name); M.vs[name] = { api: BASE[name], v: v }; return v; }
  function valSet0(name) { var o = {}; valueOrder(name).forEach(function (k) { if (k === "MAIN") MAINS.forEach(function (m) { o[m] = 1; }); else o[k] = 1; }); return o; }
  function mainStat(b, x, xj) {
    var jobs = JOBSTAT.filter(function (j) { return (b.job || 0) & j[0]; }).map(function (j) { return j[1]; });
    if (xj && JOBNAME[xj]) jobs = [JOBNAME[xj]];
    if (jobs.length === 1) return { k: jobs[0], one: true, all: jobs };
    var pk = "", best = -1;
    MAINS.forEach(function (k) { var v = Math.max(b[k] || 0, x && x[k] != null ? x[k] : -1); if ((!jobs.length || jobs.indexOf(k) > -1) && v > best) { best = v; pk = k; } });
    return { k: best > 0 ? pk : "", one: false, all: jobs.length ? jobs : MAINS };
  }
  function keyStat(name, x, xj) {
    if (x && x.SUCCESS != null) return "SUCCESS";
    var M = memo(), c = M.kb[name], b;
    if (c && c.api === BASE[name]) b = c.v;
    else { b = Object.assign({}, BASE[name] || {}, fullBase(name).s); if (b.job == null) { var dr = dbRow(name); if (dr) b.job = dr[3] || 0; } M.kb[name] = { api: BASE[name], v: b }; }
    if (isWeapon(name)) {
      if (/^(Wand|Staff)$/.test(subKind(name)) || (b.MATT || 0) > (b.ATT || 0) || (!b.ATT && x && x.MATT != null && x.ATT == null)) return "MATT";
      return "ATT";
    }
    var order = valueOrder(name), ms = mainStat(b, x, xj);
    var has = function (k) { return (b[k] || 0) > 0 || (x && x[k] != null); };
    // a copy with a valuable stat off its base is keyed on that stat: +10 LUK earrings go by LUK, not crit damage
    if (x) for (var i = 0; i < order.length; i++) {
      var ks = order[i] === "MAIN" ? ms.all : [order[i]];
      for (var j = 0; j < ks.length; j++) {
        var k = ks[j], bv = x[k + "_b"] != null ? x[k + "_b"] : b[k] || 0;
        if (x[k] == null || x[k] === bv || wobble(name, k, bv, x[k] - bv)) continue;
        return k;
      }
    }
    // gloves are shopped by attack: a pair with nothing moved is a 0 ATT pair, even though most carry 1 crit rate
    if (subKind(name) === "Glove") return x && x.MATT != null && x.ATT == null ? "MATT" : "ATT";
    for (var i2 = 0; i2 < order.length; i2++) {
      if (order[i2] === "MAIN") { if (ms.k && (ms.one || has(ms.k))) return ms.k; continue; }
      if (has(order[i2])) return order[i2];
    }
    return order[0] === "MAIN" ? ms.k : order[0];
  }
  // one line for the item page: which stat Price by roll is keyed on, and why
  var KEYWHY = { Glove: "gloves sell by the attack scrolled onto them, then a crit rate roll (a 2 crit pair of Work Gloves sells for many times a 1 crit one)", Earrings: "earrings sell by main stats, then magic attack, then crit damage",
    Hat: "hats sell by main stats, then HP and accuracy", Top: "tops sell by main stats, then HP", Bottom: "bottoms sell by main stats, then HP",
    Overall: "overalls sell by main stats, then HP", Cape: "capes sell by main stats, then HP and accuracy", Shoes: "shoes sell by speed, jump and DEX",
    Shield: "shields sell by attack, then main stats, then defense", "Pet Equipment": "pet equips sell by speed and jump" };
  function keyWhy(name) {
    var k = keyStat(name, null, ""); if (!k || k === "SUCCESS") return "";
    var why = isWeapon(name) ? (k === "MATT" ? "wands and staffs sell by magic attack" : "weapons sell by weapon attack") : KEYWHY[subKind(name)] || "it's the stat this item is bought for";
    var b = fullBase(name).s, one = MAINS.indexOf(k) > -1 && (classMask(name) & 15) && [1, 2, 4, 8].filter(function (m) { return classMask(name) & m; }).length === 1;
    return "Rolls keyed on " + (STATABBR[k] || k) + (b[k] ? " (base " + b[k] + ")" : "") + ": " + why + (one ? ", and this is " + MAINCLS[k] + " gear" : "") + ". A copy that moved another of those stats is keyed on that one. Defense never counts" + (subKind(name) === "Shield" ? " except last on shields" : "") + ".";
  }
  // An equip's base stats. The item list carries them from the game data (Classic's own data leaves weapon attack
  // out, so the closed beta data fills it in). Hovers in the game check them: a stat at its base shows as a plain
  // number ("Weapon Attack: +55"), one that rolled differently shows the base in brackets ("+57 (55 +2)"), and one
  // that rolled down to nothing has no line at all. When two or more hovers agree on a base the data doesn't
  // have, or most hovers outvote the data, the hovers win.
  var LB = {}, BSTATS = ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "HP", "MP", "WDEF", "MDEF", "ACC", "AVOID", "SPEED", "JUMP", "CRIT", "CRITDMG"];
  function dbBase(name) {
    var r = dbRow(name); if (!r) return null;
    if (r[7] && typeof r[7] === "object") return r[7];
    if (r.length > 8) { var o = {}; if (r[7]) o.ATT = r[7]; if (r[8]) o.MATT = r[8]; return o; }    // older list: attack only
    return null;
  }
  // A tooltip read off the screen can belong to the item next to it. Before any stat counts toward a roll, it has to
  // be one this item can carry: one of its base stats, or one a scroll for its slot adds (no attack on earrings).
  // Every scroll in the game, from its own description: per slot, each scroll line's four grades as
  // [success rate, what one pass adds]. Lesser 100%, Intermediate 60%, Greater 10%, Chaos 10% (half the fails destroy
  // the item). A failed scroll uses the slot and adds nothing. DEF scrolls above Lesser add magic defense too.
  var SCROLLS = {"Bottom":[["DEF",[[100,{"WDEF":2}],[60,{"WDEF":4,"MDEF":2}],[10,{"WDEF":6,"MDEF":4}],[10,{"WDEF":8,"MDEF":6}]]],["HP",[[100,{"HP":10}],[60,{"HP":15}],[10,{"HP":20}],[10,{"HP":25}]]],["MP",[[100,{"MP":10}],[60,{"MP":15}],[10,{"MP":20}],[10,{"MP":25}]]]],"Bow":[["Attack",[[100,{"ATT":1}],[60,{"ATT":2}],[10,{"ATT":4}],[10,{"ATT":5}]]]],"Cape":[["Accuracy",[[100,{"ACC":1}],[60,{"ACC":2}],[10,{"ACC":3}],[10,{"ACC":4}]]],["DEX",[[100,{"DEX":1}],[60,{"DEX":2}],[10,{"DEX":3}],[10,{"DEX":4}]]],["INT",[[100,{"INT":1}],[60,{"INT":2}],[10,{"INT":3}],[10,{"INT":4}]]],["LUK",[[100,{"LUK":1}],[60,{"LUK":2}],[10,{"LUK":3}],[10,{"LUK":4}]]],["Magic Def",[[100,{"MDEF":2}],[60,{"WDEF":2,"MDEF":4}],[10,{"WDEF":4,"MDEF":6}],[10,{"WDEF":6,"MDEF":8}]]],["STR",[[100,{"STR":1}],[60,{"STR":2}],[10,{"STR":3}],[10,{"STR":4}]]],["Weapon Def",[[100,{"WDEF":2}],[60,{"WDEF":4,"MDEF":2}],[10,{"WDEF":6,"MDEF":4}],[10,{"WDEF":8,"MDEF":6}]]]],"Claw":[["Attack",[[100,{"ATT":1}],[60,{"ATT":2}],[10,{"ATT":4}],[10,{"ATT":5}]]]],"Crossbow":[["Attack",[[100,{"ATT":1}],[60,{"ATT":2}],[10,{"ATT":4}],[10,{"ATT":5}]]]],"Dagger":[["Attack",[[100,{"ATT":1}],[60,{"ATT":2}],[10,{"ATT":4}],[10,{"ATT":5}]]]],"Earrings":[["Avoidability",[[100,{"AVOID":1}],[60,{"AVOID":2}],[10,{"AVOID":3}],[10,{"AVOID":4}]]],["Crit",[[100,{"CRITDMG":1}],[60,{"CRITDMG":2}],[10,{"CRITDMG":3}],[10,{"CRITDMG":4}]]],["DEX",[[100,{"DEX":1}],[60,{"DEX":2}],[10,{"DEX":3}],[10,{"DEX":4}]]],["INT",[[100,{"INT":1}],[60,{"INT":2}],[10,{"INT":3}],[10,{"INT":4}]]],["LUK",[[100,{"LUK":1}],[60,{"LUK":2}],[10,{"LUK":3}],[10,{"LUK":4}]]],["STR",[[100,{"STR":1}],[60,{"STR":2}],[10,{"STR":3}],[10,{"STR":4}]]]],"Glove":[["Accuracy",[[100,{"ACC":1}],[60,{"ACC":2}],[10,{"ACC":3}],[10,{"ACC":4}]]],["Attack",[[100,{"ATT":1}],[60,{"ATT":2}],[10,{"ATT":3}],[10,{"ATT":4}]]],["Crit",[[100,{"CRIT":1}],[60,{"CRIT":2}],[10,{"CRIT":3}],[10,{"CRIT":4}]]],["Magic Attack",[[100,{"MATT":2}],[60,{"MATT":4}],[10,{"MATT":6}],[10,{"MATT":8}]]]],"Hat":[["Accuracy",[[100,{"ACC":1}],[60,{"ACC":2}],[10,{"ACC":3}],[10,{"ACC":4}]]],["HP",[[100,{"HP":10}],[60,{"HP":15}],[10,{"HP":20}],[10,{"HP":25}]]],["MP",[[100,{"MP":10}],[60,{"MP":15}],[10,{"MP":20}],[10,{"MP":25}]]]],"One-Handed Axe":[["Attack",[[100,{"ATT":1}],[60,{"ATT":2}],[10,{"ATT":4}],[10,{"ATT":5}]]]],"One-Handed Blunt Weapon":[["Attack",[[100,{"ATT":1}],[60,{"ATT":2}],[10,{"ATT":4}],[10,{"ATT":5}]]]],"One-Handed Sword":[["Attack",[[100,{"ATT":1}],[60,{"ATT":2}],[10,{"ATT":4}],[10,{"ATT":5}]]]],"Overall":[["DEF",[[100,{"WDEF":2}],[60,{"WDEF":4,"MDEF":2}],[10,{"WDEF":6,"MDEF":4}],[10,{"WDEF":8,"MDEF":6}]]],["DEX",[[100,{"DEX":1}],[60,{"DEX":2}],[10,{"DEX":3}],[10,{"DEX":4}]]],["INT",[[100,{"INT":1}],[60,{"INT":2}],[10,{"INT":3}],[10,{"INT":4}]]],["LUK",[[100,{"LUK":1}],[60,{"LUK":2}],[10,{"LUK":3}],[10,{"LUK":4}]]],["STR",[[100,{"STR":1}],[60,{"STR":2}],[10,{"STR":3}],[10,{"STR":4}]]]],"Pet Equipment":[["Jump",[[100,{"JUMP":1}],[60,{"JUMP":2}],[10,{"JUMP":3}],[10,{"JUMP":4}]]],["Speed",[[100,{"SPEED":1}],[60,{"SPEED":2}],[10,{"SPEED":3}],[10,{"SPEED":4}]]]],"Pole Arm":[["Attack",[[100,{"ATT":1}],[60,{"ATT":2}],[10,{"ATT":4}],[10,{"ATT":5}]]]],"Shield":[["Accuracy",[[100,{"ACC":1}],[60,{"ACC":2}],[10,{"ACC":3}],[10,{"ACC":4}]]],["DEF",[[100,{"WDEF":2}],[60,{"WDEF":4,"MDEF":2}],[10,{"WDEF":6,"MDEF":4}],[10,{"WDEF":8,"MDEF":6}]]]],"Shoes":[["Avoidability",[[100,{"AVOID":1}],[60,{"AVOID":2}],[10,{"AVOID":3}],[10,{"AVOID":4}]]],["Jump",[[100,{"JUMP":1}],[60,{"JUMP":2}],[10,{"JUMP":3}],[10,{"JUMP":4}]]],["Speed",[[100,{"SPEED":1}],[60,{"SPEED":2}],[10,{"SPEED":3}],[10,{"SPEED":4}]]]],"Spear":[["Attack",[[100,{"ATT":1}],[60,{"ATT":2}],[10,{"ATT":4}],[10,{"ATT":5}]]]],"Staff":[["Magic Attack",[[100,{"MATT":2}],[60,{"MATT":4}],[10,{"MATT":8}],[10,{"MATT":10}]]]],"Top":[["DEF",[[100,{"WDEF":2}],[60,{"WDEF":4,"MDEF":2}],[10,{"WDEF":6,"MDEF":4}],[10,{"WDEF":8,"MDEF":6}]]],["HP",[[100,{"HP":10}],[60,{"HP":15}],[10,{"HP":20}],[10,{"HP":25}]]],["MP",[[100,{"MP":10}],[60,{"MP":15}],[10,{"MP":20}],[10,{"MP":25}]]]],"Two-Handed Axe":[["Attack",[[100,{"ATT":1}],[60,{"ATT":2}],[10,{"ATT":4}],[10,{"ATT":5}]]]],"Two-Handed Blunt":[["Attack",[[100,{"ATT":1}],[60,{"ATT":2}],[10,{"ATT":4}],[10,{"ATT":5}]]]],"Two-Handed Sword":[["Attack",[[100,{"ATT":1}],[60,{"ATT":2}],[10,{"ATT":4}],[10,{"ATT":5}]]]],"Wand":[["Magic Attack",[[100,{"MATT":2}],[60,{"MATT":4}],[10,{"MATT":8}],[10,{"MATT":10}]]]]};
  // the stats a scroll can add on each slot, straight from that table
  var SCROLLABLE = {}; Object.keys(SCROLLS).forEach(function (sub) { var o = {}; SCROLLS[sub].forEach(function (ln) { ln[1].forEach(function (g) { Object.keys(g[1]).forEach(function (k) { o[k] = 1; }); }); }); SCROLLABLE[sub] = Object.keys(o).join(" "); });
  var WEAPONS = /Sword|Axe|Blunt|Dagger|Spear|Pole Arm|Bow|Crossbow|Claw|Knuckle|Gun/;
  // returns the stats this item can really have: attack where the slot can't have attack means the whole tooltip was
  // another item's (null); a stray stat line (a requirement read as a bonus, "LUK 70" on a claw) is dropped on its own
  // Our item list doesn't know every item's base stats (Red Cross Earrings carry +5 HP, Bronze Helmet +4 STR). A stat
  // the list doesn't have still counts when it's small and two or more hovers show the same base for it; a big one
  // ("LUK 70" on a claw) is a requirement read as a bonus, and attack where the slot can't have attack means the
  // tooltip was another item's.
  var CONS = {}, SMALL = { STR: 15, DEX: 15, INT: 15, LUK: 15, ACC: 15, AVOID: 15, SPEED: 15, JUMP: 15, HP: 60, MP: 60, WDEF: 40, MDEF: 40, CRIT: 15, CRITDMG: 15 };
  function statsFix(name, x) {
    if (!x || typeof x !== "object") return x;
    // The watcher sometimes reads an item's MP line twice, the second time as HP with the same number in brackets
    // (Blue Jester "HP +30 (30)" next to its real MP +30; 22 copies, nearly all blue-named, Nov 29 2026). HP the item
    // doesn't have, equal to the MP it does have, is that misread, even on an exact read.
    var b0 = dbBase(name);
    if (b0 && x.HP && x.HP === x.MP && x.HP_b != null && b0.MP != null && b0.HP == null) {
      x = Object.assign({}, x); delete x.HP; delete x.HP_b; if (x._tip) { x._tip = Object.assign({}, x._tip); delete x._tip.HP; }
    }
    if (x._ok) return x;                        // read exactly by FM Watcher and checked against the item: never "fixed"
    var r = dbRow(name); if (!r) return x;
    var kind = DBK[r[5]] || "", sub = kind.split(":")[1] || "", base = dbBase(name) || {};
    if (!/^Equip/.test(kind)) return x;        // a scroll's tooltip lists what it adds; that's not a roll
    var allow = {}; Object.keys(base).forEach(function (k) { allow[k] = 1; });
    if (!r[4]) (SCROLLABLE[sub] || (WEAPONS.test(sub) ? "ATT" : "")).split(" ").forEach(function (k) { if (k) allow[k] = 1; });
    var out = x, foreign = false;
    BSTATS.forEach(function (k) {
      if (!x[k]) return;
      if (x[k + "_b"] == null && base[k] && x[k] !== base[k] && slipFix(name, x, x[k], base[k])) { if (out === x) out = Object.assign({}, x); out[k] = base[k]; return; }
      // a stat only scrolls give this item, showing a big plain number ("LUK 30" on an overall): a requirement line
      if (allow[k] && base[k] == null && SMALL[k] && x[k] > SMALL[k] && !(x[k + "_b"] != null && x[k + "_b"] < x[k])) {
        if (out === x) out = Object.assign({}, x);
        delete out[k]; delete out[k + "_b"]; return;
      }
      if (allow[k]) return;
      if (k === "ATT" || k === "MATT") { foreign = true; return; }
      var bv = x[k + "_b"] != null ? x[k + "_b"] : x[k];
      if (x[k] <= (SMALL[k] || 0) && (CONS[name + "|" + k + "|" + bv] || 0) >= 2) return;   // a base stat our list is missing
      if (out === x) out = Object.assign({}, x);
      delete out[k]; delete out[k + "_b"]; if (out._tip) { out._tip = Object.assign({}, out._tip); delete out._tip[k]; }
    });
    return foreign ? null : out;
  }
  function statsFit(name, x) { return statsFix(name, x) === x; }
  // the text reader's usual digit slips: a 1 read as 4 or 7, and back
  // A value with no brackets that only a scroll could reach, on a copy that took no passed scroll (all slots left, or a
  // white name), can't be real: when it's one digit off the base (1 read as 4), it's the base.
  function slipFix(name, x, v, base) {
    if (base > 5 || Math.abs(v - base) <= 2 || !digitSlip(v, base)) return false;   // small bases only: a drop moves them 1 or 2 at most
    var bs = (dbBase(name) || {}).SLOTS;
    return x.UP === 0 || (bs != null && x.SLOTS != null && x.SLOTS === bs);
  }
  function digitSlip(a, b) {
    a = String(a); b = String(b); if (a.length !== b.length) return false;
    var diff = []; for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(a[i] + b[i]);
    return diff.length === 1 && /^(14|41|17|71)$/.test(diff[0]);
  }
  function sanitizeStats(L) {
    CONS = {}; CRITI = {};
    L.forEach(function (l) { var x = l.x, b = dbBase(l.i) || {}; if ((x && (x.CRIT || x.CRITDMG)) || b.CRIT || b.CRITDMG) CRITI[l.i] = 1; });
    L.forEach(function (l) { var x = l.x; if (!x) return; BSTATS.forEach(function (k) { if (x[k]) { var bv = x[k + "_b"] != null ? x[k + "_b"] : x[k], key = l.i + "|" + k + "|" + bv; CONS[key] = (CONS[key] || 0) + 1; } }); });
    L.forEach(function (l) { if (!l.x) return; var f = statsFix(l.i, l.x); if (f !== l.x) { l.xbad = l.x; l.x = f; } });
    // Upgrades left that can't be right: more than the item comes with. That read is set aside (the daily stat report
    // counts these) and the listing is priced as if it wasn't hovered.
    // Cycle 6: armour with more scrolled attack than 3 (but at most 4) a used slot is NOT set aside any more. Glove scrolls can give
    // 4 a pass (Chaos), so 16-20 ATT Work Gloves are real and were losing their stats here. Such reads are kept and
    // marked (l.xchk); the equipment view asks thread 04's registry whether the stats fit the known scrolls and says
    // "check it in game" only when they don't. Each exact value is priced from its own copies, so one odd read
    // can't move another value's price.
    L.forEach(function (l) { if (l.x && otherItem(l.i, l.x)) { l.xbad = Object.assign({ _why: "other item" }, l.x); l.x = null; } });
    L.forEach(function (l) {
      var x = l.x; if (!x || x.SLOTS == null) return;
      var b = dbBase(l.i) || {}; if (!b.SLOTS) return;
      // magic attack goes up 4 a success on gloves (Blue Arten: 4, 8, 12, 16, 20 for 1 to 5 passed, read by many
      // scanners), so it gets 5 a slot of room; attack keeps 3 (Nov 29 2026)
      var gain = category(l.i) !== "Weapons" && !b.ATT && !b.MATT ? (x.ATT || 0) + (x.MATT || 0) * 3 / 5 : 0;
      // set aside: more slots left than the item has, or more scrolled attack than the best glove pass gives on every
      // used slot (thread 04's verified table: ATT +4 a pass with Chaos, MATT +8): a 30 ATT Work Glove can't exist.
      // Each line is checked on its own, so a real 40 MATT glove (5 used) is kept.
      var used = b.SLOTS - x.SLOTS, arm = category(l.i) !== "Weapons" && !b.ATT && !b.MATT;
      if (x.SLOTS > b.SLOTS || (arm && ((x.ATT || 0) > used * 4 || (x.MATT || 0) > used * 8))) { l.xbad = Object.assign({ _why: "slots" }, x); l.x = null; }
      else if ((b.SLOTS - x.SLOTS) * 3 < gain) l.xchk = "slots";
    });
  }
  // The same copy is often hovered by two scanners, or twice by one, and only one read reaches the upgrades line.
  // When the reads agree on every stat they share, the complete one fills in what the other missed.
  function mergeReads(all) {
    var by = {};
    // the same copy: same seller, same item, same price and bundle (the item was missing from this once, so two
    // different items one seller priced alike could share stats)
    all.forEach(function (l) { if (!l.x || pxp(l) || l.b || l.chat || l.x._ok) return; var k = String(l.s).toLowerCase() + "|" + String(l.i).toLowerCase() + "|" + l.u + "|" + (l.q || 1); (by[k] || (by[k] = [])).push(l); });
    Object.keys(by).forEach(function (k) {
      var g = by[k]; if (g.length < 2) return;
      var full = g.filter(function (l) { return l.x.SLOTS != null; }).sort(function (a, b) { return b.t - a.t; });
      if (!full.length) return;
      g.forEach(function (l) {
        if (l.x.SLOTS != null || l.x._merged) return;
        var m = full.filter(function (f) { return Math.abs(f.t - l.t) < 3 * DAY && BSTATS.every(function (s) { return l.x[s] == null || f.x[s] == null || l.x[s] === f.x[s]; }); })[0];
        if (!m) return;
        // only the upgrades line comes across; the other read's stats never do (that added stats a copy didn't have)
        var x = Object.assign({}, l.x); x.SLOTS = m.x.SLOTS; if (m.x.UP != null && x.UP == null) x.UP = m.x.UP; x._merged = 1; delete x._ok; l.x = x;
      });
    });
  }
  window.fmQA && (window.fmQA.cons = function (L) { sanitizeStats(L); return CONS; });
  function learnBase(L) {
    LB = {};
    L.forEach(function (l) {
      var x = l.x; if (!x || (!x._tip && !x._tipx)) return;
      BSTATS.forEach(function (k) {
        var b = x[k + "_b"]; if (b == null || ((x._tip || {})[k] == null && (x._tipx || {})[k] == null)) return;
        var m = LB[l.i] || (LB[l.i] = {}), mk = m[k] || (m[k] = {}); mk[b] = (mk[b] || 0) + 1;
      });
      if (x.SLOTS != null) { var m2 = LB[l.i] || (LB[l.i] = {}); m2._slots = Math.max(m2._slots || 0, x.SLOTS); }
    });
  }
  function hoverVote(c) {
    var best = null, bn = 0, tot = 0;
    Object.keys(c).forEach(function (v) { var n = c[v]; tot += n; if (n > bn) { bn = n; best = +v; } });
    return { v: best, n: bn, of: tot };
  }
  // The game data decides every stat it has: it matched the hovers everywhere they were read cleanly, while the
  // screen reader now and then turns a 1 into a 4 or takes a "REQ LUK" line for a stat. Hovers only fill in
  // attack on weapons the data leaves without it: two or more hovers agreeing, or a single one marked unconfirmed.
  // Worked out once per item until the item list, the learned bases or the game data for it change: opening one card
  // asked for the same item's base hundreds of times (460 ms of a card open on a slow phone; speed plan, Nov 28 2026).
  // Callers only read the result.
  var FBC = {}, FBC_LB = null, FBC_DBN = -1;
  function fullBase(name) {
    if (FBC_LB !== LB || FBC_DBN !== DBN) { FBC = {}; FBC_LB = LB; FBC_DBN = DBN; }
    var hit = FBC[name]; if (hit && hit.api === BASE[name]) return hit.v;
    var v = fullBase0(name); FBC[name] = { api: BASE[name], v: v }; return v;
  }
  function fullBase0(name) {
    var db = dbBase(name) || {}, api = BASE[name] || {}, c = LB[name] || {}, out = {}, src = {}, weak = {};
    BSTATS.forEach(function (k) {
      var dv = db[k] != null ? db[k] : api[k] || null;
      if (dv) { out[k] = dv; src[k] = "data"; return; }
      if ((k === "ATT" || k === "MATT") && c[k]) {
        var hv = hoverVote(c[k]);
        if (hv.v > 0 && hv.n * 2 > hv.of) { out[k] = hv.v; src[k] = "hovers"; if (hv.n < 2) weak[k] = 1; }
      }
    });
    var sl = db.SLOTS || api.SLOTS || c._slots; if (sl) out.SLOTS = sl;
    if (db.KB) out.KB = db.KB; if (db.ASPD) out.ASPD = db.ASPD;       // shown in the popup, never priced
    return { s: out, src: src, weak: weak, known: !!(Object.keys(db).length || api.SLOTS != null) };
  }
  // A stat that rolled down to nothing has no line in the hover, so a complete hover (one that reached the
  // Remaining Enhancements line at the bottom) with no line for a stat the item has means that stat rolled -base.
  function missingLines(L) {
    // A line the reader missed looks exactly like a stat that rolled to nothing, and a drop moves a small stat by 1 at
    // most (a 3 LUK cape can't roll to 0), so a missing line no longer counts as a roll. Old marks are undone.
    L.forEach(function (l) { var x = l.x; if (!x || !x._mk) return; x._mk.forEach(function (k) { if (x._tip) delete x._tip[k]; delete x[k]; delete x[k + "_b"]; }); x._mk = []; if (x._tip && !Object.keys(x._tip).length) delete x._tip; });
    return;
    var ROLLK = TIPSTAT.map(function (t) { return t[1]; }), fbc = {};
    L.forEach(function (l) {
      var x = l.x; if (!x) return;
      // worked out again on every build (the item list loads after the first one); undo the last pass first
      (x._mk || []).forEach(function (k) { if (x._tip) delete x._tip[k]; delete x[k]; delete x[k + "_b"]; });
      if (x._tip && !Object.keys(x._tip).length) delete x._tip;
      x._mk = [];
      if (!l.xt || !l.xt.length || !l.xt.some(function (t) { return /enhance|upgrade/i.test(t); })) return;
      var fb = fbc[l.i] || (fbc[l.i] = fullBase(l.i).s);
      var critLine = l.xt.some(function (t) { return /cri?t/i.test(t); });
      ROLLK.forEach(function (k) {
        if ((k === "CRIT" || k === "CRITDMG") && (critLine || fb[k] > 1)) return;   // crit 2 rolls 1 to 3, never to nothing: no line is a missed read
        // only small stats can roll away to nothing; a big one with no line is a line the reader missed
        if (!fb[k] || fb[k] > 5 || x[k] != null || (x._tip && x._tip[k] != null)) return;
        (x._tip || (x._tip = {}))[k] = -fb[k]; x[k] = 0; x[k + "_b"] = fb[k]; x._mk.push(k);
      });
    });
  }
  var BLABEL = { ATT: "ATT", MATT: "MATT", WDEF: "W.DEF", MDEF: "M.DEF", ACC: "ACC", AVOID: "AVOID", SPEED: "Speed", JUMP: "Jump", HP: "HP", MP: "MP", STR: "STR", DEX: "DEX", INT: "INT", LUK: "LUK", CRIT: "Crit Rate", CRITDMG: "Crit Damage" };
  // defense is said only where it matters (owner, Dec 27 2026): magic defense never, weapon defense on shields and on what
  // has no other stat. Both are still read, kept and searched; the equipment card follows the same rule (EquipRoll.shown)
  function defShown(name, k, s) { return k !== "MDEF" && (k !== "WDEF" || subKind(name) === "Shield" || !BSTATS.some(function (q) { return q !== "WDEF" && q !== "MDEF" && s && s[q]; })); }
  function baseText(name) {
    var b = fullBase(name), s = b.s;
    var parts = BSTATS.filter(function (k) { return s[k] && defShown(name, k, s); }).map(function (k) { return BLABEL[k] + " " + s[k] + (b.weak[k] ? "?" : ""); });
    if (category(name) === "Weapons" && !s.ATT && !s.MATT) parts.unshift("attack not known yet");
    if (s.SLOTS) parts.push(s.SLOTS + " slots");
    var hov = Object.keys(b.src).filter(function (k) { return b.src[k] !== "data"; }).length;
    return parts.length ? { t: parts.join(" · "), from: hov ? "hovers" : "data" } : (b.known ? { t: "no stats, " + (s.SLOTS || 0) + " slots", from: "data" } : null);
  }
  function itemBase(name) { return fullBase(name); }
  function baseOf(name, x, k) {
    if (x && x[k + "_b"] != null) return x[k + "_b"];
    var b = fullBase(name); if (b.s[k] != null) return b.s[k];
    if (k === "STR" || k === "DEX" || k === "INT" || k === "LUK") return b.known ? 0 : null;
    if ((k === "ATT" || k === "MATT") && b.known && category(name) !== "Weapons") return 0;   // attack on gloves or a cape is scrolled on
    if (b.known && /^(HP|MP|ACC|AVOID|SPEED|JUMP|CRIT|CRITDMG)$/.test(k)) return 0;               // our item data now has every line: none is none
    return null;
  }
  function statChip(name, x, xj, skip) {
    if (!x) return null;
    if (x._tip && x.SUCCESS == null) {
      var gg = rollShown(name, { x: x }), cs = totalsChip(name, x, gg, skip);
      cs.title = "From the tooltip: " + Object.keys(x._tip).filter(function (k) { return defShown(name, k, x); }).map(function (k) { var bk = baseRef(name, k), d = bk != null && x[k] != null ? x[k] - bk : 0; return k + " " + x[k] + (d ? " (" + (d > 0 ? "+" : "\u2212") + Math.abs(d) + ")" : ""); }).join(", ");
      slotTag(cs, name, x); return cs.textContent ? cs : null;
    }
    var k = keyStat(name, x, xj), g = rollShown(name, { x: x, xj: xj }), s = el("span", "xs");
    // owner rule (Dec 22 2026): the stat and its difference from the item's base, never a roll grade ("avg") or the
    // drop's own roll apart from its scrolls
    var sk = k && x[k] != null ? k : x.ATT != null ? "ATT" : x.MATT != null ? "MATT" : null;
    if (sk && sk === skip) { slotTag(s, name, x); return s.textContent ? s : null; }
    if (k && x[k] != null) s.textContent = (k === "SUCCESS" ? x[k] + "%" : (GAMENAME[k] && k !== "WDEF" && k !== "MDEF" ? GAMENAME[k] : k) + " " + x[k]);
    else if (sk) s.textContent = sk + " " + x[sk];
    else if (x.clean) s.textContent = "Clean";
    else if (g == null) return null;
    if (sk && sk !== "SUCCESS") { var tn = diffTone(name, sk, x[sk], slotsUsed(name, { x: x })); if (tn) s.appendChild(diffEm(tn)); }
    slotTag(s, name, x);
    return s.textContent ? s : null;
  }
  // a read copy's totals in plain text, so a glance is enough: weapons their attack, gloves attack then crit, other
  // equips each main stat they have, then what buyers pay for on that slot. The gap from the item's base is coloured.
  var TOTLAB = { ATT: "ATT", MATT: "MATT", STR: "STR", DEX: "DEX", INT: "INT", LUK: "LUK", CRIT: "Crit Rate", CRITDMG: "Crit Damage", ACC: "ACC", AVOID: "AVOID", SPEED: "Speed", JUMP: "Jump", HP: "HP", MP: "MP", WDEF: "WDEF", MDEF: "MDEF" };
  // a stat's base for the difference shown beside it (owner rule, Dec 22 2026: value and difference from base, nothing
  // else): the shared equipment reference when it has loaded, where a stat missing from a verified base is a real 0;
  // the board's own item data until then; null when neither knows it
  var BREF_ASKED = false;
  function baseRef(name, k) {
    // the previous card (shared links, ?equip=cur) doesn't load the new one: fetch the reference once, then draw again
    if (!window.FMEQB && !BREF_ASKED) {
      BREF_ASKED = true;
      b1Load().then(function (B) { return B && B.ref ? B.ref() : null; }).then(function () { afterPress(function () { try { if (state.sel) renderItem(); } catch (er) {} }); }, function () {});
    }
    var e = null; try { e = window.FMEQB && window.FMEQB.baseNow ? window.FMEQB.baseNow(name) : null; } catch (er) {}
    if (e && e.known) return e.base[k] != null ? e.base[k] : 0;
    var b = fullBase(name).s; return b[k] != null ? b[k] : null;
  }
  // the difference's colour, as on the new card: red under base; green over base only on a clean copy (its own roll);
  // blue on a scrolled copy only when scrolls must have added it (above the item's natural spread, or a stat the item
  // has none of); plain when a scrolled copy's gain could be either
  function diffTone(name, k, v, su) {
    var bk = baseRef(name, k); if (bk == null || v == null) return null;
    var d = v - bk; if (!d) return null;
    if (d < 0) return { d: d, c: "down" };
    if (su === 0) return { d: d, c: "up" };
    var e = null; try { e = window.FMEQB && window.FMEQB.baseNow ? window.FMEQB.baseNow(name) : null; } catch (er) {}
    var band = e && e.known ? (e.rolls && e.rolls[k] ? e.rolls[k].band || 0 : e.base[k] == null ? 0 : null) : null;
    return { d: d, c: su != null && band != null && v > bk + band ? "scr" : "" };
  }
  function diffEm(t) { return el("em", t.c, " (" + (t.d > 0 ? "+" : "\u2212") + Math.abs(t.d) + ")"); }
  function totalKeys(name, x) {
    var wep = isWeapon(name), mag = /^(Wand|Staff)$/.test(subKind(name)), vs = valSet(name), ks = [];
    var add = function (k) { if (ks.indexOf(k) < 0 && x[k] != null && (x[k] !== 0 || k === "ATT" || k === "MATT")) ks.push(k); };
    if (subKind(name) === "Glove") { ks.push("ATT"); }      // gloves always lead with attack: a popup with no attack line is 0
    if (wep) add(mag ? "MATT" : "ATT");
    else if (x.ATT || vs.ATT) add("ATT");
    if (!wep && (x.MATT || vs.MATT)) add("MATT");
    MAINS.forEach(function (k) { if (x[k]) add(k); });
    valueOrder(name).forEach(function (k) { if (k !== "MAIN" && k !== "WDEF" && k !== "MDEF" && (!wep || (k !== "ATT" && k !== "MATT"))) add(k); });
    if (subKind(name) === "Shield") { add("WDEF"); }
    return ks;
  }
  function totalsChip(name, x, gg, skip) {
    var cs = el("span", "xs tot"), ks = totalKeys(name, x).filter(function (k) { return k !== skip; });   // coloured by each stat's difference, not by the drop's roll
    if (!ks.length) return cs;   // no grade words ("average roll"): the slots that are left still show
    ks.forEach(function (k, n) {
      if (n) cs.appendChild(document.createTextNode(" · "));
      var v = x[k] != null ? x[k] : 0;
      cs.appendChild(document.createTextNode(v + " " + TOTLAB[k]));
      var tn = diffTone(name, k, v, slotsUsed(name, { x: x })); if (tn) cs.appendChild(diffEm(tn));
    });
    return cs;
  }
  // "3/7 used" or "clean" from the hover's Remaining Enhancements against the item's base slots: scrolls taken,
  // passes and fails both, worked out only from what the player's own screen showed.
  function slotTag(s, name, x) {
    var su = slotsUsed(name, { x: x }), b = fullBase(name).s.SLOTS;
    if (su == null || !b) return s;
    var up = scrollsPassed(name, { x: x });
    // owner rule (Dec 22 2026): slots left in words, never "1/5 used" or how many scrolls passed
    var left = b - su, words = (left === 1 ? "1 slot" : left > 0 ? left + " slots" : "no slots") + " left";
    var t = el("em", "slot" + (su === 0 ? " clean" : ""), su === 0 ? "clean, " + words : words);
    t.title = left + " of " + b + " upgrade slots left";
    s.appendChild(t); return s;
  }
  // The game's tooltip shows a stat that rolled off its base as "Critical Rate: +2 (1 +1)": base 1, one above.
  // A stat with no brackets rolled exactly its base. So every hovered equip tells us its own roll, per stat.
  var TIPSTAT = [[/weapon\s*att(?:ack)?/i, "ATT"], [/magic\s*att(?:ack)?/i, "MATT"], [/crit(?:ical)?\s*rate/i, "CRIT"], [/cri\w*\.?\s*da[mrn]\w*/i, "CRITDMG"], [/\bstr\b/i, "STR"], [/\bdex\b/i, "DEX"], [/\bint\b/i, "INT"], [/\bluk\b/i, "LUK"]];
  // the rest of a tooltip: read for the item's base stats only, never counted in a roll
  var TIPEXTRA = [[/weapon\s*def(?:ense)?\.?/i, "WDEF"], [/magic\s*def(?:ense)?\.?/i, "MDEF"], [/accuracy/i, "ACC"], [/avoidability|evasion/i, "AVOID"],
    [/\bspeed\b/i, "SPEED"], [/\bjump\b/i, "JUMP"], [/max\s*hp|\bhp\b/i, "HP"], [/max\s*mp|\bmp\b/i, "MP"]];
  function tipStats(l) {
    if (!l.xt || !l.xt.length || !l.x || l.x._tipd) return;
    l.x._tipd = true;                                                 // parsed once; the same x object comes back every build
    var bon = {}, ext = {}, any = false, vs = valSet(l.i), shield = subKind(l.i) === "Shield";
    l.xt.forEach(function (line) {
      if (/\breq|re\s*[qgo0@®©]+\s*(lev|lv|str|dex|int|luk)/i.test(line)) return;   // "REQ STR: 35" (or misread "RE@LUK") is a requirement, not a stat
      TIPSTAT.concat(TIPEXTRA).forEach(function (t) {
        var extra = TIPEXTRA.indexOf(t) >= 0;
        if (extra && vs[t[1]] && (shield || (t[1] !== "WDEF" && t[1] !== "MDEF"))) extra = false;
        var hpmp = t[1] === "HP" || t[1] === "MP";
        var m = new RegExp("(?:" + t[0].source + ")\\s*[:.;]?\\s*\\+?\\s*(\\d{1,3})(?:\\s*[\\(\\[{]\\s*(\\d{1,3})(?:\\s*([+-])?\\s*(\\d{1,3}))?\\s*[\\)\\]}]?)?", "i").exec(line);
        if (!m || bon[t[1]] != null || ext[t[1]] != null) return;
        var v = +m[1], d = 0;
        // "Critical Rate: +4" on 1 crit gloves with no scroll passed is a 1 read as 4: a drop rolls a 1 to 0 or 2 at most
        if (m[2] == null) { var dbv = (dbBase(l.i) || {})[t[1]]; if (dbv && v !== dbv && slipFix(l.i, l.x, v, dbv)) { v = dbv; l.x[t[1]] = dbv; l.x[t[1] + "_b"] = dbv; } }
        if (m[2] != null) {
          // "+52 (55 -3)" is base 55, roll -3. The screen often loses the sign or the whole second number ("+52 (55)"):
          // the base is still there, so the roll is the difference
          d = v - +m[2];
          if (m[4] != null && Math.abs(+m[4]) !== Math.abs(d)) return;   // the brackets must add up, or it's a misread
        }
        if (v >= 200 && !extra && t[1] !== "HP" && t[1] !== "MP" && t[1] !== "WDEF" && t[1] !== "MDEF") return;   // no Classic roll reads 200+ on a main stat or attack
        if (hpmp ? d < -40 || d > 300 : d < -6 || d > 15) return;      // a roll more than 6 under or 15 over base is a misread (HP and MP move more)
        if (extra) ext[t[1]] = d; else { bon[t[1]] = d; any = true; }
        if (l.x[t[1]] == null) l.x[t[1]] = v;
        if (l.x[t[1] + "_b"] == null) l.x[t[1] + "_b"] = v - d;
      });
    });
    if (any) { l.x._tip = bon; }
    if (Object.keys(ext).length) l.x._tipx = ext;
  }
  function bonusLabel(x) {
    var b = x && x._tip; if (!b) return null;
    var parts = Object.keys(b).filter(function (k) { return b[k]; }).map(function (k) { return k + " " + (b[k] > 0 ? "+" : "") + b[k]; });
    return parts.length ? parts.join(" · ") : "average roll";
  }
  // How far a listing's roll is above or below an average one: from "(+3)" in chat, from the item's base stats,
  // or, when the base hasn't loaded, from the middle of every roll we've seen of that item.
  var MEDSTAT = {};
  // Roll pricing only trusts the stats buyers pay for on that slot (see VALUE). Defense counts only on shields. A hover whose name reads as another item is ignored.
  function rollKeyOk(name, l) {
    var x = l && l.x; if (!x) return false;
    if (l.xn) { var hn = String(l.xn).replace(/\s*\(tier cut off\)/, "").toLowerCase(), nn = String(name).toLowerCase(); if (hn && hn !== nn && !nn.startsWith(hn.slice(0, 6)) && !hn.startsWith(nn.slice(0, 6))) return false; }
    var k = keyStat(name, x, l.xj);
    return !!k && k !== "SUCCESS" && (isWeapon(name) || !!valSet(name)[k]);
  }
  // a roll runs from about 5 under base (a bad drop) to 15 over (a full scroll job). Past that, a reading is kept only
  // when the copy's slots and the item's real scrolls and drop roll can make it (scrollSplit): Work Gloves 16-20 ATT
  // from Chaos passes are real and are priced like any other copy; a reading nothing can explain stays out of prices
  // and deals, as before. No fixed ceiling (owner, Dec 21 2026: never cap legitimate equipment values).
  function sane(g, k, name, l) {
    if (g == null || !isFinite(g)) return null;
    if (k === "HP" || k === "MP" ? g >= -40 && g <= 300 : g >= -6 && g <= 15) return g;
    if (!name || !l) return null;
    var sp = scrollSplit(name, l); return sp && sp.ok && !(sp.drop && sp.drop.indexOf(k) >= 0) ? g : null;
  }
  // rollOf: for prices, deals and averages. rollShown: the stat chip on a listing keeps its old reading until the new
  // equipment card is approved (owner's visual approval rule): it never shows more than before
  function rollOf(name, l) { var p = rollPick(name, l); return p ? sane(p.g, p.k, name, l) : null; }
  function rollShown(name, l) { var p = rollPick(name, l); return p ? sane(p.g, p.k) : null; }
  // A copy's line: slots used, scrolls passed and every paid-for stat that moved ("1|0|": one slot used, that scroll
  // failed, stats at base; "0|0|CRIT+1": clean with a +1 crit rate roll). Every price, deal and bot reads lines through
  // this one key (owner approved, Nov 28 2026). Passed not read, or not adding up: no line, so never priced or a deal.
  function rollKey(name, l, su) { var p = rollPick(name, l), up = scrollsPassed(name, l); if (!p || up == null || su == null) return ""; var c = lineCombo(name, l, p); return c == null ? "" : su + "|" + up + "|" + c; }
  // The line splits on every stat a copy's roll or scrolls can move that a buyer might pay for, not only the ones the
  // price ladder ranks by: a LUK 4 claw and a LUK 3 one are two lines. The game shows no line for a stat at 0, so a
  // missing line is 0 where the stat can roll to 0, and a missed read (no line at all) where it can't, or where the
  // read was dropped as a misread. HP, MP, accuracy, avoid and defense keep the ladder's rule (a drop's wobble is free).
  var LINESTATS = ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "CRIT", "CRITDMG", "SPEED", "JUMP"];
  function lineCombo(name, l, p) {
    var x = l.x, t = x._tip, mv = Object.assign({}, p.mv), ok = true, vs = valSet(name);
    if (x.g != null) return p.combo;                    // a roll written in chat, no stats to split on
    LINESTATS.forEach(function (k) {
      if (!ok || mv[k] != null || vs[k] || k === p.k) return;   // the ladder's own stats: rollPick already read them
      if (x._dropped && x._dropped.indexOf(k) >= 0) { ok = false; return; }
      var m = null;
      if (t && t[k] != null) m = t[k] === 0 && x[k] != null && x[k + "_b"] != null ? x[k] - x[k + "_b"] : t[k];
      else {
        var b = baseOf(name, x, k);
        if (x[k] != null) { if (b == null) { ok = false; return; } m = x[k] - b; }
        else if (b != null && b > 0) { if (b - natRange(b) > 0) { ok = false; return; } m = -b; }
        else m = 0;
      }
      if (m) mv[k] = m;
    });
    return ok ? comboOf(name, mv) : null;
  }
  // the line as words: "clean, +1 crit rate", "1 of 5 slots used, 0 passed, base stats"
  function lineLabel(name, key) {
    var a = String(key || "").split("|"); if (a.length < 3) return "";
    var su = +a[0], up = +a[1], b = fullBase(name).s.SLOTS || 0, mv = a.slice(2).join("|");
    var st = mv ? comboLabel(mv) : su > 0 ? "no gain" : "base stats";
    return (su === 0 ? "clean" : su + " of " + b + " slots used, " + up + " passed") + ", " + st;
  }
  // scrolls that passed, from the popup's title: an orange name with "(+N)" (FM Watcher reads it), a white name is 0.
  // Null when it wasn't read or doesn't add up (more passed than slots used). Slots used minus passed is failed.
  function scrollsPassed(name, l) {
    var x = l && l.x; if (!x || x.UP == null) return null;
    var su = slotsUsed(name, l); if (su == null || x.UP > su || x.UP < 0) return null;
    return x.UP;
  }
  // A drop rolls each stat it comes with up to min(base / 10 + 1, 5) either way (a 1 crit pair rolls 0 to 2, a 31 MATT
  // staff 27 to 35); a stat the item doesn't come with can't roll at all, it only comes from scrolls.
  function natRange(b) { return b > 0 ? Math.min(Math.floor(b / 10) + 1, 5) : 0; }
  // How a copy's stats split into its own drop roll and what its scrolls added, worked out from the scroll table.
  // For every stat read: change from base = natural roll + the gains of the passed scrolls. With the passed count read
  // off the title it's exactly that many passes; without it, anything from 0 to the slots used. Every mix of scrolls
  // that fits is tried, so a stat is "certain" only when every fit agrees. No fit at all means a misread.
  // Returns { ok, nat: {stat: [lo, hi]}, gain: {stat: [lo, hi]}, passed: [lo, hi], su } or null without a slots read.
  function scrollSplit(name, l) {
    var x = l && l.x; if (!x || x.g != null) return null;
    var su = slotsUsed(name, l); if (su == null) return null;
    var up = scrollsPassed(name, l), memo = su + "|" + (up == null ? "" : up);
    if (x._ss && x._ss.k === memo) return x._ss.v;
    var lines = SCROLLS[subKind(name)] || [], b = fullBase(name).s, tot = {}, stats = [];
    BSTATS.forEach(function (k) { if (x[k] == null) return; tot[k] = x[k] - (b[k] || 0); stats.push(k); });
    var res = null, drop = [], badStats = [], vsI = valSet(name);
    // one stat at a time first: a stat no number of passes can explain is a misread line (or our item data is missing
    // it). Lines buyers don't pay for are dropped from the read; a paid-for one keeps the whole read out of roll prices.
    var pHi0 = up != null ? up : su;
    stats = stats.filter(function (k) {
      var gs = {}; lines.forEach(function (ln) { ln[1].forEach(function (g) { gs[g[1][k] || 0] = 1; }); });
      var steps = Object.keys(gs).map(Number); if (!steps.length) steps = [0];
      var reach = { 0: 1 }, fits = false, r = natRange(b[k] || 0);
      for (var p = 0; p <= pHi0 && !fits; p++) {
        if (p >= (up != null ? up : 0)) Object.keys(reach).forEach(function (gv) { if (Math.abs(tot[k] - gv) <= r) fits = true; });
        var nx = {}; Object.keys(reach).forEach(function (gv) { steps.forEach(function (st) { var w = +gv + st; if (w <= tot[k] + r) nx[w] = 1; }); }); reach = nx;
      }
      if (!fits) (vsI[k] ? badStats : drop).push(k);
      return fits;
    });
    if (stats.length) {
      var pLo = up != null ? up : 0, pHi = up != null ? up : su, opts = {}, nGrades = 0;
      lines.forEach(function (ln) { ln[1].forEach(function (g) { nGrades++; var v = stats.map(function (k) { return g[1][k] || 0; }); if (v.some(Boolean)) opts[v.join(",")] = v; }); });
      var cap = stats.map(function (k) { return tot[k] + natRange(b[k] || 0); }), n = stats.length;
      var ov = Object.keys(opts).map(function (k) { return opts[k]; }), zero = ov.length < nGrades || !lines.length;
      ov = ov.filter(function (o) { return o.every(function (a, i) { return a <= cap[i]; }); });   // one pass already too much: never part of a fit
      // Every sum of gains is met once per number of passes. It is told apart by one number instead of a line of text:
      // text took a quarter of a second for one overall with a few hundred copies (Dec 25 2026). Past what a number
      // can hold exactly, text again.
      var mul = [], span = 1; cap.forEach(function (c) { mul.push(span); span *= Math.floor(c) + 1; });
      var big = !(span < 9e15), code = function (v) { if (big) return v.join(","); var c = 0; for (var i = 0; i < n; i++) c += v[i] * mul[i]; return c; };
      var nat = {}, gain = {}, any = false, pass = [99, -1], cur = [stats.map(function () { return 0; })];
      for (var p = 0; p <= pHi; p++) {
        if (p >= pLo) cur.forEach(function (v) {
          for (var i = 0; i < n; i++) if (Math.abs(tot[stats[i]] - v[i]) > natRange(b[stats[i]] || 0)) return;
          any = true; pass[0] = Math.min(pass[0], p); pass[1] = Math.max(pass[1], p);
          stats.forEach(function (k, i) { var d = tot[k] - v[i]; nat[k] = nat[k] ? [Math.min(nat[k][0], d), Math.max(nat[k][1], d)] : [d, d]; gain[k] = gain[k] ? [Math.min(gain[k][0], v[i]), Math.max(gain[k][1], v[i])] : [v[i], v[i]]; });
        });
        if (p === pHi) break;
        var nx = [], met = new Set(), add = function (w) { var c = code(w); if (!met.has(c)) { met.add(c); nx.push(w); } };
        cur.forEach(function (v) {
          if (zero) add(v);           // a pass on a stat this copy's popup didn't show leaves the stats read as they were
          ov.forEach(function (o) { for (var i = 0; i < n; i++) if (v[i] + o[i] > cap[i]) return; add(v.map(function (a, j) { return a + o[j]; })); });
        });
        cur = nx; if (!cur.length) break;
      }
      res = { ok: any && !badStats.length, nat: nat, gain: gain, passed: any ? pass : null, su: su, drop: drop, badStats: badStats };
    } else if (drop.length || badStats.length) res = { ok: !badStats.length, nat: {}, gain: {}, passed: null, su: su, drop: drop, badStats: badStats };
    x._ss = { k: memo, v: res };
    return res;
  }
  // "natural +1 crit rate" when every fit agrees on a stat that moved; "natural 0 to +1 crit rate" when it could be either
  function naturalWords(name, sp, only) {
    if (!sp || !sp.ok) return "";
    var vs = valSet(name), out = [];
    Object.keys(sp.nat).forEach(function (k) {
      if (only && !vs[k]) return;
      var r = sp.nat[k]; if (!r[0] && !r[1]) return;
      var f = function (n) { return (n > 0 ? "+" : "") + n; };
      out.push((r[0] === r[1] ? f(r[0]) : f(r[0]) + " to " + f(r[1])) + " " + (STATWORD[k] || k));
    });
    return out.length ? "natural " + out.join(", ") : "";
  }
  // slots taken from the item's base count: 0 is clean. Null when the hover didn't reach Remaining Enhancements.
  // ---------------------------------------------------------------- the equip price ladder
  // An equip's price split into named grades a buyer or seller can click, instead of one number blending clean and
  // scrolled copies: Clean (no slot used), Clean with a good natural roll on a stat buyers pay for, Slots used with
  // no gain, then +1, +2... on the item's key stat (the stat its scrolled copies most often gained), at most 5 grades.
  // Only hovers that pass the roll checks count (rollKeyOk, slots read). A grade with 3+ sales in the board's window
  // shows the middle of its sales; otherwise its asking prices, labeled as asking.
  var LADMIN = 2, DEALN = 3, LADSEL = {}, LADSTAT = {}, LADHEAD = {};   // LADHEAD: the grade a search or a picked copy opened the card on
  var CRITK = { CRIT: 1, CRITDMG: 1 };
  // stat names as the game writes them; the six main ones stay short
  var GAMENAME = { CRIT: "Crit Rate", CRITDMG: "Crit Damage", WDEF: "Weapon Defense", MDEF: "Magic Defense", ACC: "Accuracy", AVOID: "Avoidability", SPEED: "Speed", JUMP: "Jump" };
  function ladName(k) { return k === "TOTAL" ? "stats" : GAMENAME[k] || STATABBR[k] || k; }
  // the server's board carries each equip's grades worked out from every listing; they stand until the item changes
  function ladStamp(i) { var b = (i.buy || []).length + "|" + i.sales.length; return i._lad && i._lad.at === b + "|snap" ? b + "|snap" : b + "|" + (D && D.L ? D.L.length : 0); }
  // A redraw that nobody asked for (fresh scans every 15 to 20 seconds, the server board every 90, ladders worked out)
  // waits for the scroll to stop and for a quiet moment: it rebuilds every row on screen, a hitch mid-scroll, and the
  // further down the page the bigger (speed plan, Nov 28 2026)
  // Right after a world switch it waits a second more, and a switch made while one is waiting takes its place (Dec 24 2026):
  // the switch has just drawn the whole board, and a tap straight back to the other world stood behind the extra redraws.
  var QR_T = 0, QR_N = 0, QR_HOLD = 0;
  // A redraw between pressing a button and letting go swaps the button, and the browser then reports no click at all: what
  // redraws by itself waits until the press is over (its click came, or it became a scroll), three seconds at the most
  var PRESS_TILL = 0;
  [["pointerdown", 3000], ["pointerup", 120], ["pointercancel", 0], ["click", 0]].forEach(function (e) {
    document.addEventListener(e[0], function () { PRESS_TILL = e[1] ? Date.now() + e[1] : 0; }, { capture: true, passive: true });
  });
  // the Space key presses a button the same way: it counts when the key comes up
  [["keydown", 3000], ["keyup", 120]].forEach(function (e) {
    document.addEventListener(e[0], function (k) { if (k.key === " " && !k.repeat && k.target.closest && k.target.closest("button, [role=button]")) PRESS_TILL = Date.now() + e[1]; }, { capture: true, passive: true });
  });
  function pressed() { return Date.now() < PRESS_TILL; }
  function afterPress(f) { if (pressed()) setTimeout(function () { afterPress(f); }, 40); else f(); }
  function quietRender() {
    if (QR_T) return;
    var n = QR_N, go = function () {
      if (n !== QR_N) return;
      var wait = document.documentElement.classList.contains("fm-scrolling") ? 300 : pressed() ? 40 : QR_HOLD - Date.now();
      if (wait > 0) { QR_T = setTimeout(go, wait); return; }
      QR_T = 0; if (!D) return; ownRedraw(); if (!BUILDING) tint();
    };
    QR_T = setTimeout(function () { if (window.requestIdleCallback) requestIdleCallback(go, { timeout: 1000 }); else go(); }, 0);
  }
  function quietDrawn() { clearTimeout(QR_T); QR_T = 0; QR_N++; LADQ_MOVED = false; QR_HOLD = Date.now() + 1000; }   // a switch drew it all
  var LADQ = [], LADQS = new Set(), LADQ_T = null;
  function ladLater(i) {
    if (LADQS.has(i)) return; LADQS.add(i); LADQ.push(i);
    if (!LADQ_T) LADQ_T = setTimeout(ladRun, 0);
  }
  var LADI = null, LADN = 0;   // the item being read, and how far: a copy is looked at once, so it always comes to an end
  function ladRead(i, end) {
    if (LADI !== i) { LADI = i; LADN = 0; }
    for (var both = (i.buy || []).concat(i.sales || []); LADN < both.length; LADN++) {
      var l = both[LADN]; if (!l || !l.x || l.chat || l.x._ss) continue;
      if (performance.now() >= end) return false;
      scrollSplit(i.item, l);
    }
    LADI = null; return true;
  }
  function ladRun() {
    // never while the page is being scrolled: one item's ladder can take 150 ms on a slow phone, and the redraw at the
    // end rebuilds the whole table (speed plan, Nov 28 2026)
    if (document.documentElement.classList.contains("fm-scrolling")) { LADQ_T = setTimeout(ladRun, 250); return; }
    if (BUILDING) { LADQ_T = setTimeout(ladRun, 20); return; }   // the rows on their way go first
    var end = performance.now() + 12, moved = false;
    while (LADQ.length && performance.now() < end) {
      var i = LADQ[0], here = D && D.byName && D.byName[i.item] === i;
      // an item with hundreds of copies has them read a few at a time, across turns (each copy keeps its answer)
      if (here && !ladRead(i, end)) break;
      LADQ.shift(); LADQS.delete(i);
      if (!here) continue;   // a newer board replaced this item
      var was = i.ltop, L = ladderOf(i), top = L && L.top && L.top.basis === "sold" ? L.top : null;
      i.ltop = top; if ((was && was.mid) !== (top && top.mid) || !was !== !top) moved = true;
    }
    if (LADQ.length) { LADQ_T = setTimeout(ladRun, 0); if (moved) LADQ_MOVED = true; return; }
    LADQ_T = null;
    if ((moved || LADQ_MOVED) && D && !ENGINE) { LADQ_MOVED = false; quietRender(); }
    LADQ_MOVED = false;
  }
  var LADQ_MOVED = false;
  var CLEANK = ["STR", "DEX", "INT", "LUK", "ACC"];
  var ONETIER = { ATT: 1, MATT: 1, STR: 2, DEX: 2, INT: 2, LUK: 2, ACC: 3, AVOID: 3, SPEED: 3, JUMP: 3, HP: 4, MP: 4, WDEF: 4, MDEF: 4, CRIT: 5, CRITDMG: 5 };
  var ONEORD = ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "ACC", "AVOID", "SPEED", "JUMP", "HP", "MP", "WDEF", "MDEF", "CRIT", "CRITDMG"];
  function ladderOf(i) {
    if (!i || !i.equip) return null;
    var stamp = ladStamp(i);
    if (i._lad && i._lad.at === stamp) return i._lad;
    var n = i.item, wep = isWeapon(n), wk = wep ? keyStat(n, null) : null, base = fullBase(n).s;
    // a copy counts only when its popup was read well: the roll checks pass, its slots were read, and its stats fit
    // what the game allows (a drop moves a stat at most 5 off base; scrolls add only what their slots could)
    // An item whose base has no stat buyers pay for (defense earrings, plain hats) has no roll to key on: a copy with its
    // slots read and its stats fitting the game still counts, as Clean or as slots used with no gain.
    var ok = function (l) { return copyOk(n, l, wep, wk, base); };
    var pickOf = function (l) { return (rollKeyOk(n, l) && rollPick(n, l)) || { g: 0, k: "", mv: {}, combo: "" }; };
    var seenA = {}, asks = (i.buy || []).filter(function (x) { if (x.st === "gone" || x.st === "sold" || !ok(x)) return false; var k = x.s + "|" + x.u + "|" + x.x.SLOTS + "|" + (pickOf(x).combo || "") + "|" + (wep ? x.x[wk] : ""); if (seenA[k]) return false; seenA[k] = 1; return true; });
    var sold = i.sales.filter(ok), all = sold.map(function (l) { return [l, 1]; }).concat(asks.map(function (l) { return [l, 0]; }));
    var scrollable = null; (SCROLLS[subKind(n)] || []).forEach(function (ln) { ln[1].forEach(function (g) { Object.keys(g[1] || {}).forEach(function (k) { if (g[1][k] > 0) (scrollable || (scrollable = {}))[k] = 1; }); }); });
    var G = {}, order = [];
    function put(id, a, name, sortv) { var g = G[id]; if (!g) { g = G[id] = { id: id, name: name, sv: sortv, sold: [], asks: [] }; order.push(g); } g[a[1] ? "sold" : "asks"].push(a[0]); }
    var statN = {};
    all.forEach(function (a) {
      var l = a[0], su = slotsUsed(n, l), p = pickOf(l), mv = p.mv || {};
      if (wep) {
        // weapons go by their attack number, the way players quote them: clean ones by their own roll, then scrolled
        var v = l.x[wk];
        if (su === 0) put("WC|" + v, a, "Clean " + v + " " + ladName(wk), v); else put("WS|" + v, a, "Scrolled " + v + " " + ladName(wk), 1000 + v);
        return;
      }
      // every stat the scrolls raised counts, not only the ones buyers usually pay for: a Pan Lid with 7 passed
      // accuracy scrolls is +7 ACC, never "no gain". The popup's own base ("Accuracy +7 (0 +7)") is exact when read;
      // without it, a stat the item has none of and a scroll for this slot can add is all scroll gain.
      if (su > 0) {
        mv = Object.assign({}, mv);
        Object.keys(l.x).forEach(function (k) {
          if (/^_|_b$/.test(k) || k === "SLOTS" || k === "UP" || k === "SUCCESS" || typeof l.x[k] !== "number" || mv[k] > 0) return;
          var b0 = l.x[k + "_b"], gain = typeof b0 === "number" ? l.x[k] - b0 : (!(base[k] > 0) && scrollable && scrollable[k] ? l.x[k] : 0);
          if (gain > 0) mv[k] = gain;
        });
      }
      // defense is never a grade of its own (owner, Nov 30 2026: a slot spent on it is a wasted slot), except weapon
      // defense on a shield. A copy whose only gain is defense counts as slots used with no gain, and gets no stat tab
      var up = Object.keys(mv).filter(function (k) { return mv[k] > 0 && k !== "MDEF" && (k !== "WDEF" || subKind(n) === "Shield"); });
      if (su === 0) {
        // clean: at base, or a natural roll off base on a stat buyers pay for (crit on gloves and earrings first).
        // Below base is its own grade too (owner, Dec 7 2026): a 41 defense Pan Lid or a hat one LUK short is clean
        // but sells for less, and never sits in the base grade, where it pulled the clean price down.
        // STR, DEX, INT, LUK and accuracy the item comes with count on every slot, also where the slot's own list of
        // paid-for stats leaves them out (a glove's DEX, a shoe's STR): clean copies one over sold at 1.5 to 3 times
        // base, one under at 0.6 to 0.85. Read the way a listing's line reads them (lineCombo).
        mv = Object.assign({}, mv);
        CLEANK.forEach(function (k) {
          if (mv[k] != null || !(base[k] > 0) || (l.x._dropped && l.x._dropped.indexOf(k) >= 0)) return;
          var t = l.x._tip, m = 0;
          if (t && t[k] != null) m = t[k] === 0 && l.x[k] != null && l.x[k + "_b"] != null ? l.x[k] - l.x[k + "_b"] : t[k];
          else if (l.x[k] != null) { var b1 = baseOf(n, l.x, k); if (b1 != null) m = l.x[k] - b1; }
          else if (k !== "ACC" && base[k] - natRange(base[k]) <= 0) m = -base[k];   // no line: it rolled to 0
          if (m) mv[k] = m;
        });
        up = up.concat(Object.keys(mv).filter(function (k) { return mv[k] > 0 && CLEANK.indexOf(k) >= 0 && up.indexOf(k) < 0; }));
        var off = Object.keys(mv).filter(function (k) { return mv[k] && k !== "MDEF" && (k !== "WDEF" || subKind(n) === "Shield"); }).sort();
        if (!off.length) put("C|", a, "Clean", 0);
        else { var sg = function (k) { return (mv[k] > 0 ? "+" : "-") + Math.abs(mv[k]); }; put("C|" + off.map(function (k) { return k + sg(k); }).join("."), a, "Clean, " + off.map(function (k) { return sg(k) + " " + ladName(k); }).join(" "), !up.length ? 0.9 : up.some(function (k) { return CRITK[k]; }) ? 0.5 : 0.7); }
        return;
      }
      if (!up.length) { put("S|0", a, "Slots used, no gain", 1); return; }
      // scrolled: one grade per stat it gained, so a hat with +3 INT shows under INT and one with +3 DEX under DEX
      // only stats a scroll for this slot can add get a ladder (the game's scroll table); a glove's natural +1 crit
      // isn't a scroll job, so it stays with the copy's attack grade
      var sk = up.filter(function (k) { return !scrollable || scrollable[k]; }); if (!sk.length) sk = up;
      // one copy, one line (owner, Dec 2 2026): a copy with +1 crit damage and 8 LUK is an 8 LUK copy and shows only
      // there, never also under crit, where its price would sit beside copies that have the crit alone (Emerald
      // Earrings' +1 Crit Damage line ran 100K to 990K). Crit gives way to any other stat the scrolls added. Between
      // other stats: attack first, then STR, DEX, INT and LUK, then accuracy, avoid, speed and jump, then HP, MP and
      // defense; inside one of those sets the bigger gain wins (gains in different sets don't compare: +30 HP, +3 STR).
      if (sk.length > 1) {
        var nc = sk.filter(function (k) { return !CRITK[k]; }); if (nc.length) sk = nc;
        sk = [sk.slice().sort(function (x, y) { return (ONETIER[x] || 9) - (ONETIER[y] || 9) || mv[y] - mv[x] || ONEORD.indexOf(x) - ONEORD.indexOf(y); })[0]];
      }
      // stats are offered in order of how much money trades on them (gloves: attack before crit)
      sk.forEach(function (k) { statN[k] = (statN[k] || 0) + l.u * (a[1] ? 1 : 0.3); put("S|" + k + "|" + mv[k], a, "+" + mv[k] + " " + ladName(k), 10 + mv[k]); });
    });
    var q = function (v, f) { v = v.slice().sort(function (a, b) { return a - b; }); var x = (v.length - 1) * f, lo = Math.floor(x), hi = Math.min(lo + 1, v.length - 1); return v[lo] + (v[hi] - v[lo]) * (x - lo); };
    function finish(g) {
      g.sold.sort(function (a, b) { return b.t - a.t; }); g.asks.sort(function (a, b) { return a.u - b.u; });
      // one sale per seller, price and grade every 10 minutes (a shop selling a stack, or two scanners seeing one sale)
      var once = {}; g.uniq = g.sold.filter(function (l) { var k = l.s + "|" + l.u + "|" + Math.floor(l.t / 6e5); if (once[k]) return false; once[k] = 1; return true; });
      // a sale 4 times above or below the grade's middle is set aside (a misread line or a one-off), listed on request
      var m0 = g.uniq.length >= 3 ? q(g.uniq.map(function (l) { return l.u; }), 0.5) : null;
      g.odd = m0 ? g.uniq.filter(function (l) { return l.u > m0 * 4 || l.u < m0 / 4; }) : [];
      g.use = g.uniq.filter(function (l) { return g.odd.indexOf(l) < 0; });
      var su = g.use.map(function (l) { return l.u; }), au = g.asks.map(function (l) { return l.u; });
      if (su.length >= LADMIN) { g.basis = "sold"; g.lo = q(su, 0.25); g.hi = q(su, 0.75); g.mid = q(su, 0.5); }
      else if (au.length >= LADMIN) { g.basis = "asking"; g.lo = q(au, 0.25); g.hi = q(au, 0.75); g.mid = q(au, 0.5); }
      // a single copy still shows its price, marked as one sale or one listing; it never sets the board's price
      else if (su.length || au.length) { g.basis = "few"; g.one = su.length ? "sold" : "asking"; var ov = su.length ? su : au; g.lo = Math.min.apply(null, ov); g.hi = Math.max.apply(null, ov); g.mid = null; }
      else { g.basis = "none"; g.mid = null; }
      // listings 4 times off a grade priced from sales are set aside the same way (a misread price or roll, a troll ask)
      g.oddA = g.basis === "sold" ? g.asks.filter(function (l) { return l.u > g.mid * 4 || l.u < g.mid / 4; }) : [];
      g.okAsks = g.asks.filter(function (l) { return g.oddA.indexOf(l) < 0; });
      return g;
    }
    // merge the thin ends of a run of numbered grades ("27 ATT or less", "+4 LUK or more") so a row stays short
    function squeeze(list, max, lowEnd) {
      // each merged grade keeps its parts: a deal is judged only against the sales of rolls no better than its own
      list = list.slice().sort(function (a, b) { return a.sv - b.sv; }).map(function (g) { return { id: g.id, sv: g.sv, base: g.name, sold: g.sold.slice(), asks: g.asks.slice(), lo: false, hi: false, parts: [{ sv: g.sv, name: g.name, sold: g.sold.slice(), asks: g.asks.slice() }] }; });
      var busy = function (g) { return g.sold.length * 3 + g.asks.length; };
      while (list.length > max) {
        if (lowEnd && busy(list[0]) <= busy(list[list.length - 1])) { var t = list.shift(), f = list[0]; f.sold = f.sold.concat(t.sold); f.asks = f.asks.concat(t.asks); f.parts = t.parts.concat(f.parts); f.lo = true; }
        else { var t2 = list.pop(), l2 = list[list.length - 1]; l2.sold = l2.sold.concat(t2.sold); l2.asks = l2.asks.concat(t2.asks); l2.parts = l2.parts.concat(t2.parts); l2.hi = true; }
      }
      list.forEach(function (g) { g.name = g.base + (g.lo ? " or less" : g.hi ? " or more" : ""); if (g.lo) g.id += "-"; if (g.hi) g.id += "+"; if (g.parts.length < 2) delete g.parts; });
      return list;
    }
    var clean = order.filter(function (g) { return /^C\|/.test(g.id); }), nogain = G["S|0"] || null, views = {}, stats = [];
    var cleanShow = [];
    if (G["C|"]) cleanShow.push(G["C|"]);
    // natural rolls off base: every one, crit first, then other rolls over base, then rolls under it; gloves with +1
    // crit rate and earrings with crit damage are their own markets. Every one is kept (it was the 3 busiest with 2+
    // copies) so each clean copy has a grade of its own: Price by stat, deals and the copy's tag all read these.
    clean.filter(function (g) { return g.id !== "C|"; }).sort(function (a, b) { return a.sv - b.sv || (b.sold.length * 3 + b.asks.length) - (a.sold.length * 3 + a.asks.length); }).forEach(function (g) { cleanShow.push(g); });
    if (wep) {
      var wc = squeeze(order.filter(function (g) { return /^WC\|/.test(g.id); }), 4, true), ws = squeeze(order.filter(function (g) { return /^WS\|/.test(g.id); }), 3, false);
      views[wk] = wc.concat(ws); stats = [wk];
    } else {
      stats = Object.keys(statN).sort(function (a, b) { return statN[b] - statN[a]; });
      if (!stats.length) stats = [keyStat(n, null) || "ATT"];
      stats.forEach(function (k) {
        var lv = squeeze(order.filter(function (g) { return g.id.indexOf("S|" + k + "|") === 0; }), 3, false);
        views[k] = cleanShow.concat(nogain ? [nogain] : []).concat(lv);
      });
    }
    var seen = [];
    Object.keys(views).forEach(function (k) { views[k].forEach(function (g) { if (seen.indexOf(g) < 0) { finish(g); seen.push(g); } }); });
    // the item's own price is its busiest grade, never a clean copy that rolled off base (a Battle Shield has more
    // 3-over-base copies than base ones): the base grade stands for those whenever it has a price
    var offBase = function (g) { return /^C\|[A-Z]/.test(g.id) && G["C|"] && (G["C|"].basis === "sold" || G["C|"].basis === "asking"); }, mine = seen.filter(function (g) { return !offBase(g); });
    var top = mine.filter(function (g) { return g.basis === "sold"; }).sort(function (a, b) { return b.use.length - a.use.length; })[0] ||
      mine.filter(function (g) { return g.basis !== "none" && g.basis !== "few"; }).sort(function (a, b) { return b.asks.length - a.asks.length; })[0] || null;
    var pick = stats[0];
    if (top) stats.some(function (k) { if (views[k].indexOf(top) >= 0) { pick = k; return true; } return false; });
    return (i._lad = { at: stamp, wep: wep, key: wk || stats[0], stats: stats, views: views, pick: pick, top: top, grades: views[pick] || [] });
  }
  // ---- Price by stat (owner's direction, Nov 30 2026). One line per group, every TOTAL the copies show, left to right,
  // never "or more": "10 LUK" means the item reads 10 LUK. Clean first (base stats, then the item's own stat at each
  // total), a line per stat it was scrolled for, Scrolls failed last; weapons a Clean and a Scrolled line by attack.
  // Built from the price ladder's own sorting (which copies count, which sales are 4x off), so deals, Mega Deals and
  // /price, which price by the ladder's grades, never disagree with it. A box shows the cheapest listing up now (Listed
  // now) or the middle sale (Sold). Collapsed until opened; open or closed and Listed now or Sold remembered here.
  // Price by stat shows only once its button is tapped on this card (or a stat search lands here); the boxes follow the
  // card's tab: Where to buy shows what's listed now, Recent sales what sold (Nov 30 2026, the owner)
  var STATSEL = {}, PBSHOW = "";
  function pbMode() { return state.list === "sales" ? "sold" : "list"; }
  // the picked box survives fresh prices (owner, Dec 4 2026: a refresh must never reset your view): when the data
  // changes, the pick is found again by its id in the new numbers, and only dropped if that box is gone
  function statSel(i) {
    var s0 = STATSEL[i.item]; if (!s0) return null;
    var st = ladStamp(i); if (s0.at === st) return s0;
    var hit = null;
    try {
      if (/^q\|/.test(s0.id)) (stackModel(i) || []).some(function (g) { if (g.id === s0.id) { hit = { id: g.id, label: g.label, set: new Set(g.all) }; return true; } return false; });
      else { var L = i.equip && ladderOf(i); if (L) statModel(i, L).groups.some(function (gr) { return gr.steps.some(function (s1) { if (s1.id === s0.id) { hit = { id: s1.id, label: s1.label, tag: s1.tag, low: new Set(s1.low || []), set: new Set(s1.sold.concat(s1.asks, s1.low || [])) }; return true; } return false; }); }); }
    } catch (e) { hit = null; }
    if (!hit) { STATSEL[i.item] = null; return null; }
    hit.at = st; STATSEL[i.item] = hit; return hit;
  }
  function statModel(i, L) {
    if (L._pbs) return L._pbs;
    var n = i.item, base = fullBase(n).s, groups = [];
    // each stat's view repeats the clean grades, so a grade is taken once by its id (a sale counted once per line)
    var all = [], gid = {}; L.stats.forEach(function (k) { (L.views[k] || []).forEach(function (g) { if (!gid[g.id]) { gid[g.id] = 1; all.push(g); } }); });
    // the grade's own sales: one per seller, price and 10 minutes (one sale seen by several scanners counts once), less
    // the ones 4 times off
    var okSold = function (g) { return g.use || g.sold.filter(function (l) { return !g.odd || g.odd.indexOf(l) < 0; }); };
    var okAsks = function (g) { return g.okAsks || g.asks; };
    // the stat that prices the item must be read: crit on gloves and earrings, attack on weapons, the line's own stat
    var priceK = L.wep ? L.key : base.CRITDMG > 0 ? "CRITDMG" : base.CRIT > 0 ? "CRIT" : null;
    var has = function (l, k) { return l.x && typeof l.x[k] === "number"; };
    var keep = function (l) { return !priceK || has(l, priceK); };
    var dropped = 0;
    function byTotal(gs, k, key) {
      var at = {};
      gs.forEach(function (g) {
        // a clean copy filed under a stat with no line for it rolled that stat to 0 (the game shows no line at 0)
        var tv = function (l) { return has(l, k) ? l.x[k] : key === "c" && l.x ? 0 : null; };
        okSold(g).forEach(function (l) { var v = keep(l) ? tv(l) : null; if (v == null) { dropped++; return; } (at[v] || (at[v] = { sold: [], asks: [] })).sold.push(l); });
        okAsks(g).forEach(function (l) { var v = keep(l) ? tv(l) : null; if (v == null) return; (at[v] || (at[v] = { sold: [], asks: [] })).asks.push(l); });
      });
      return Object.keys(at).map(Number).sort(function (a, b) { return a - b; }).map(function (v) { return { id: key + "|" + k + "|" + v, label: v + " " + ladName(k), k: k, v: v, below: key === "c" && v < (base[k] || 0), roll: (key === "c" || key === "wc") && base[k] > 0 ? (v === base[k] ? "base" : (v > base[k] ? "+" : "-") + Math.abs(v - base[k])) : null, sold: at[v].sold, asks: at[v].asks }; });
    }
    function uniq(a) { var seen = new Set(); return a.filter(function (l) { if (seen.has(l)) return false; seen.add(l); return true; }); }
    function one(g, id, label) { var so = okSold(g).filter(function (l) { if (keep(l)) return true; dropped++; return false; }); return { id: id, label: label, sold: so, asks: okAsks(g).filter(keep) }; }
    // the floor no asking price may go under in a box without sales: a clean copy's typical, else the lowest clean
    // sale, else what an NPC pays (a scrolled copy listed under a clean one is a misread or a troll ask)
    var cleanG = all.filter(function (g) { return g.id === "C|" || /^WC\|/.test(g.id); });
    var cleanSold = [].concat.apply([], cleanG.map(okSold)).map(function (l) { return l.u; }).sort(function (a, b) { return a - b; });
    var floor = cleanSold.length >= 3 ? cleanSold[Math.floor((cleanSold.length - 1) / 2)] : cleanSold.length ? cleanSold[0] : vendor(n) || 0;
    if (L.wep) {
      var wc = all.filter(function (g) { return /^WC\|/.test(g.id); }), ws = all.filter(function (g) { return /^WS\|/.test(g.id); });
      if (wc.length) groups.push({ key: "wc", title: "Clean", note: "no scrolls used", steps: byTotal(wc, L.key, "wc") });
      if (ws.length) groups.push({ key: "ws", title: "Scrolled", note: "slots used", steps: byTotal(ws, L.key, "ws") });
    } else {
      // Clean: the base box, then one box per natural roll off base, by the number the item shows. A copy off base on
      // two stats goes by the one it rolled under, so a short roll never sits beside copies that only rolled over.
      var steps = [], plain = all.filter(function (g) { return g.id === "C|"; })[0];
      if (plain) steps.push(one(plain, "c|base", "Base stats"));
      var ck = {}; all.forEach(function (g) { if (!/^C\|[A-Z]/.test(g.id)) return; var ps = g.id.slice(2).split("."), dn = ps.filter(function (q0) { return q0.indexOf("-") > 0; }), k0 = /^[A-Z]+/.exec(dn[0] || ps[0])[0]; (ck[k0] || (ck[k0] = [])).push(g); });
      Object.keys(ck).forEach(function (k) { steps = steps.concat(byTotal(ck[k], k, "c")); });
      if (steps.length) groups.push({ key: "c", title: "Clean", note: "no scrolls used", steps: steps });
      L.stats.filter(function (k) { return k !== "MDEF" && (k !== "WDEF" || subKind(n) === "Shield"); }).forEach(function (k) { var gs = all.filter(function (g) { return g.id.indexOf("S|" + k + "|") === 0; }); var st = byTotal(gs, k, "s"); if (st.length) groups.push({ key: "s" + k, title: ladName(k), note: "scrolled", steps: st }); });
      var ng = all.filter(function (g) { return g.id === "S|0"; })[0];
      if (ng) groups.push({ key: "f", title: "Scrolls failed", note: "slots used, nothing added", steps: [one(ng, "f|0", "Nothing added")] });
    }
    groups.forEach(function (gr) { gr.steps.forEach(function (st) { st.sold = uniq(st.sold); st.asks = uniq(st.asks); }); });
    // the floor: never a box's asking price under it (the Base stats and clean weapon boxes are the floor's own copies).
    // A copy that gained a stat from scrolls and asks under twice a clean copy's price is a misread or a troll ask (the
    // 12 MATT Work Gloves at 1,999): it stays in the lists, marked, and never prices its box.
    // Weapons are priced by attack, and a scrolled copy can fairly sit under a clean one: their floor is the lowest clean
    // sale. A copy whose scrolls all failed is worth less than a clean one, so its only floor is what an NPC pays.
    var lowClean = cleanSold.length ? cleanSold[0] : 0, npc = vendor(n) || 0;
    groups.forEach(function (gr) { gr.steps.forEach(function (st) {
      if (st.id === "c|base" || gr.key === "wc") return;
      // a clean copy that rolled under base fairly asks under a base one: its only floor is what an NPC pays
      // One that rolled over base on attack or crit sells for far more than a base one, so it never asks under the
      // base copy's typical; on any other stat (one more DEX or accuracy, a shield's defense) the step up is small and
      // half the base copies sell under their own typical, so its floor is the lowest base sale.
      var big = gr.key === "c" && /^(ATT|MATT|CRIT|CRITDMG)$/.test(st.k || "");
      var f0 = gr.key === "f" || st.below ? npc : L.wep ? lowClean || npc : gr.key === "c" ? (big ? floor : lowClean || npc) : floor * 2, n0 = st.asks.length;
      if (!f0) return;
      st.low = st.asks.filter(function (l) { return l.u < f0; }); st.asks = st.asks.filter(function (l) { return l.u >= f0; }); st.odd = n0 - st.asks.length;
    }); });
    // each copy's box, for the tag beside it in the lists
    var of = new Map(); groups.forEach(function (gr) { gr.steps.forEach(function (st) { var t = st.tag = gr.key === "f" ? "Scrolls failed" : st.id === "c|base" ? "Clean" : gr.key === "c" ? "Clean · " + st.label : L.wep ? gr.title + " " + st.label : st.label; st.sold.concat(st.asks).forEach(function (l) { if (!of.has(l)) of.set(l, t); }); (st.low || []).forEach(function (l) { if (!of.has(l)) of.set(l, t + " · price looks wrong"); }); }); });
    // copies a floor dropped still get their box named, with the check flag
    return (L._pbs = { groups: groups, floor: floor, dropped: dropped, of: of });
  }
  if (/[?&]pbsdebug=1/.test(location.search)) window.__base = function (n) { return { base: fullBase(n), weapon: isWeapon(n), kind: subKind(n), icon: iconSrcs(n) }; };
  if (/[?&]pbsdebug=1/.test(location.search)) window.__pbsNames = function () { return D.list.filter(function (i) { return i.equip; }).map(function (i) { return i.item; }); };
  if (/[?&]pbsdebug=1/.test(location.search)) window.__pbs = function (n) { var i = D.byName[n]; if (/[?&]pbsfresh=1/.test(location.search)) i._lad = null; var L = ladderOf(i); return { base: fullBase(n), m: statModel(i, L), raw: [].concat(i.sales, i.buy).filter(function (l) { return l.x; }).map(function (l) { return { u: l.u, x: l.x, s: l.s, sold: i.sales.indexOf(l) >= 0 }; }) }; };
  function missKey(i, L, xx) { var b = fullBase(i.item).s, k = L.wep ? L.key : b.CRITDMG > 0 ? "CRITDMG" : b.CRIT > 0 ? "CRIT" : null; return !!(k && typeof xx[k] !== "number"); }
  function med(a) { a = a.slice().sort(function (x, y) { return x - y; }); return a.length ? a[Math.floor((a.length - 1) / 2)] : 0; }
  // Price by stack (owner, Nov 30 2026): crates, coupons and megaphones sell one at a time and in stacks (a crate's
  // stack is 11), at different prices each. One box per size, the way Price by stat has one per stat: the cheapest
  // each listed now and how many, or the middle sale when none are up. A tap shows only that size in Where to buy
  // and Recent sales.
  // Where to buy: only what can still be bought, one listing per shop; Recent sales: one sale once (the same seller and
  // price within 10 minutes, however many scanners saw it). Price by stack counts with these, so its numbers match.
  function buyList(i, S) {
    var seenS = {};
    // one listing per shop, and it is that shop's cheapest: sorted here so that holds whatever order the list is in
    return (i.buy || []).slice().sort(function (a, b) { return rowPrice(i, a) - rowPrice(i, b) || b.t - a.t; }).filter(function (x) { if (S && !S.set.has(x)) return false; if (x.st === "gone" || x.st === "sold") return false; if (seenS[x.s] && !(linkOn(i, false) && linkHit(x))) return false; seenS[x.s] = 1; return true; });
  }
  function saleList(i, S) {
    var sOnce = {};
    return (i.sales || []).filter(function (x) { if (S && !S.set.has(x)) return false; var k = x.s + "|" + x.u + "|" + Math.floor(x.t / 6e5); if (sOnce[k]) return false; sOnce[k] = 1; return true; });
  }
  // Only copies whose count was read, and only sizes with three of them: a guessed size has no price of its own.
  function stackModel(i) {
    if (i.equip) return null;
    var by = {};
    (i.buy || []).concat(i.sales || []).forEach(function (l) { var q = l.q || 1; if (l.n > 1 || l.b || !countKnown(i, l)) return; (by[q] || (by[q] = { q: q, all: [] })).all.push(l); });
    var sizes = Object.keys(by).map(Number).sort(function (a, b) { return a - b; }).map(function (q) {
      var g = by[q], set = { set: new Set(g.all) };
      g.asks = buyList(i, set).filter(function (l) { return !l.chat && l.st !== "sold"; }); g.sold = saleList(i, set); return g;
    }).filter(function (g) { return g.asks.length + g.sold.length >= 3; });
    if (sizes.length < 2 || !sizes.some(function (g) { return g.q > 1; })) return null;
    sizes.forEach(function (g) { g.id = "q|" + g.q; g.label = g.q === 1 ? "One at a time" : "Stack of " + fmt(g.q); });
    return sizes;
  }
  // the same sizes for the item pages (Dec 2 2026): [size, middle sale price each, sales], so a crate's page says it
  // sells one at a time and in stacks of 11 the way its card does. Sales only: asking prices stay with members.
  function stackSummary(i) {
    var S; try { S = stackModel(i); } catch (e) { S = null; } if (!S) return null;
    var out = S.map(function (g) { var su = g.sold.map(function (l) { return l.u; }); return su.length ? [g.q, med(su), su.length] : null; }).filter(Boolean);
    out.forEach(function (x) { x[1] = x[1] >= 10 ? Math.round(x[1]) : Math.round(x[1] * 100) / 100; });
    // only when a size really has its own price (10%+ apart): potions sell at the same price each in any pile
    var lo = Math.min.apply(null, out.map(function (x) { return x[1]; })), hi = Math.max.apply(null, out.map(function (x) { return x[1]; }));
    return out.length >= 2 && out.some(function (x) { return x[0] > 1; }) && lo > 0 && hi >= lo * 1.1 && hi < lo * 20 ? out : null;   // 20x apart is a bundle logged as one (arrows), not a price
  }
  function stackBox(i) {
    var S = stackModel(i); if (!S) return null;
    var sel = statSel(i), box = el("section", "cfold pbstack open"), hd = el("div", "pbh"), t = el("div", "pbt");
    t.appendChild(el("b", null, "Price by stack")); t.appendChild(el("small", null, " A stack sells whole"));
    hd.appendChild(t); box.appendChild(hd);
    var body = el("div", "pbbody"), row = el("div", "pbline"), st = el("div", "pbsteps");
    S.forEach(function (g) {
      var on = !!(sel && sel.id === g.id), b = el("button", "pbx" + (on ? " on" : "")); b.type = "button"; b.setAttribute("aria-pressed", on);
      b.appendChild(el("span", "pbn", g.label));
      var au = g.asks.map(function (l) { return l.u; }), su = g.sold.map(function (l) { return l.u; });
      // a stack sells whole (owner, Nov 30): its price is the stack's, with the price each underneath
      if (au.length) { var lo = Math.min.apply(null, au); b.appendChild(money(lo * g.q, "pbp")); b.appendChild(el("small", null, (g.q > 1 ? M(lo) + " each · " : "") + au.length + " listed")); }
      else if (su.length) { var md = med(su); b.appendChild(money(md * g.q, "pbp")); b.appendChild(el("small", su.length < 3 ? "thin" : null, (g.q > 1 ? M(md) + " each · " : "") + (su.length < 3 ? "only " : "") + su.length + " sold, none listed")); }
      b.addEventListener("click", function () {
        STATSEL[i.item] = on ? null : { id: g.id, label: g.label, set: new Set(g.all), at: ladStamp(i) };
        renderItem();
      });
      st.appendChild(b);
    });
    row.appendChild(st); body.appendChild(row);
    S.forEach(function (g) { if (sel && sel.id === g.id) { var rl = rollList(i, g.asks.concat(g.sold), g.label); rl.classList.add("pbopen"); body.appendChild(rl); } });
    if (sel && /^q\|/.test(sel.id)) { var nt = el("p", "pbfor"); nt.appendChild(document.createTextNode("Showing " + (sel.id === "q|1" ? "copies sold one at a time" : sel.label.replace(/^Stack/, "stacks")) + " in Where to buy and Recent sales. ")); var a = el("button", "plink", "Show every size"); a.type = "button"; a.addEventListener("click", function () { STATSEL[i.item] = null; renderItem(); }); nt.appendChild(a); body.appendChild(nt); }
    box.appendChild(body);
    return box;
  }
  function statBox(i, L) {
    var M0 = statModel(i, L), box = el("section", "cfold pbstat open"), sel = statSel(i), PBSMODE = pbMode();
    // a stat search or a stat alert opens it on its box
    var LR = window.__ladroll;
    if (LR && LR.n === i.item && Date.now() - LR.at < 60000) {
      var want = null, pv = +LR.v, pk = LR.k, steps0 = [].concat.apply([], M0.groups.map(function (gr) { return gr.steps; }));
      window.__ladroll = null;
      // "1 crit" means whichever crit line the item has
      if (/^CRIT/.test(pk) && !steps0.some(function (st) { return st.k === pk; })) pk = pk === "CRIT" ? "CRITDMG" : "CRIT";
      if (LR.gid) {   // a copy picked in the stat search: the box holding most of its grade's copies
        var g0 = null; L.stats.some(function (s0) { return (L.views[s0] || []).some(function (g) { if (g.id === LR.gid) { g0 = g; return true; } return false; }); });
        var gs0 = g0 ? new Set(g0.sold.concat(g0.asks)) : new Set(), best0 = 0;
        steps0.forEach(function (st) { var n0 = st.sold.concat(st.asks).filter(function (l) { return gs0.has(l); }).length; if (n0 > best0) { best0 = n0; want = st; } });
      } else if (pk === "CLEAN") want = steps0.filter(function (st) { return st.id === "c|base"; })[0] || null;
      else if (pk) want = steps0.filter(function (st) { return st.k === pk && st.v === pv; })[0] || null;
      if (want) STATSEL[i.item] = sel = { id: want.id, label: want.label, tag: want.tag, low: new Set(want.low || []), set: new Set(want.sold.concat(want.asks, want.low || [])), at: ladStamp(i) };
    }
    var open = box.classList.contains("open");
    var hd = el("div", "pbh"), tb = el("button", "cfb pbt"); tb.type = "button"; tb.setAttribute("aria-expanded", open);
    tb.appendChild(el("b", null, "Price by stat"));
    var base0 = M0.groups[0] && (M0.groups[0].steps.filter(function (st) { return st.id === "c|base"; })[0] || M0.groups[0].steps[0]), sm = [];
    if (base0 && base0.sold.length) sm.push((M0.groups[0].title === "Clean" && base0.id === "c|base" ? "Clean " : base0.label + " ") + M(med(base0.sold.map(function (l) { return l.u; }))));
    var nl = M0.groups.filter(function (g) { return g.key !== "c" && g.key !== "f" && g.key !== "wc"; }).length; if (nl) sm.push(nl + (nl === 1 ? " stat line" : " stat lines"));
    if (sm.length) tb.appendChild(el("small", null, sm.join(" · ")));
    tb.addEventListener("click", function () { PBSHOW = ""; STATSEL[i.item] = null; renderItem(); });
    hd.appendChild(tb);
    hd.appendChild(el("span", "pbmode", PBSMODE === "sold" ? "Sold prices" : "Listed now"));
    var hx = el("button", "plink pbhide", "Hide"); hx.type = "button"; hx.addEventListener("click", function () { PBSHOW = ""; STATSEL[i.item] = null; renderItem(); }); hd.appendChild(hx);
    box.appendChild(hd);
    if (!open) return box;
    var body = el("div", "pbbody");
    if (!M0.groups.length) body.appendChild(el("p", "note", "No copies with their stats read yet, so no prices by stat."));
    M0.groups.forEach(function (gr) {
      var row = el("div", "pbline"), lt = el("div", "pbl"); lt.appendChild(el("b", null, gr.title)); lt.appendChild(el("small", null, gr.note)); row.appendChild(lt);
      var st = el("div", "pbsteps");
      gr.steps.forEach(function (s0) {
        var b = el("button", "pbx" + (sel && sel.id === s0.id ? " on" : "")); b.type = "button"; b.setAttribute("aria-pressed", !!(sel && sel.id === s0.id));
        var nm = el("span", "pbt"); nm.appendChild(el("span", "pbn", s0.label)); b.appendChild(nm);
        // a clean box says how far its roll is from the item's base (owner, Dec 8 2026): 30 ATT -4, 34 ATT base, 35 ATT +1
        if (s0.roll) { nm.appendChild(el("em", "pbr " + (s0.roll === "base" ? "eq" : s0.roll.charAt(0) === "+" ? "up" : "dn"), s0.roll)); b.setAttribute("aria-label", s0.label + ", " + (s0.roll === "base" ? "the base roll" : s0.roll.slice(1) + (s0.roll.charAt(0) === "+" ? " over base" : " under base"))); }
        var su = s0.sold.map(function (l) { return l.u; }), au = s0.asks.map(function (l) { return l.u; });
        if (PBSMODE === "list") { b.appendChild(au.length ? money(Math.min.apply(null, au), "pbp") : el("span", "pbp none", "–")); b.appendChild(el("small", s0.odd && !au.length ? "thin" : null, au.length ? au.length + " listed" + (s0.low && s0.low.length ? ", " + s0.low.length + " to check" : "") : s0.odd ? s0.odd + " listed, check it" : "none listed")); }
        else { b.appendChild(su.length ? money(med(su), "pbp") : el("span", "pbp none", "–")); b.appendChild(el("small", su.length && su.length < 3 ? "thin" : null, su.length >= 3 ? su.length + " sold" : su.length ? "only " + su.length + " sold" : "no sales yet")); }
        b.addEventListener("click", function () {
          STATSEL[i.item] = sel && sel.id === s0.id ? null : { id: s0.id, label: s0.label, tag: s0.tag, low: new Set(s0.low || []), set: new Set(s0.sold.concat(s0.asks, s0.low || [])), at: ladStamp(i) };
          renderItem();
        });
        st.appendChild(b);
      });
      row.appendChild(st); body.appendChild(row);
      // a picked box opens right here, under its own line, with its copies for sale now and sold (owner, Dec 4 2026)
      gr.steps.forEach(function (s0) { if (sel && sel.id === s0.id) { var rl = rollList(i, s0.asks.concat(s0.sold, s0.low || []), s0.label); rl.classList.add("pbopen"); body.appendChild(rl); } });
    });
    if (sel) { var nt = el("p", "pbfor"); nt.appendChild(document.createTextNode("Showing " + sel.label + " copies in Where to buy and Recent sales. ")); var a = el("button", "plink", "Show every copy"); a.type = "button"; a.addEventListener("click", function () { STATSEL[i.item] = null; renderItem(); }); nt.appendChild(a); body.appendChild(nt); }
    box.appendChild(body);
    return box;
  }
  // the small colored tag naming a copy's grade; the color follows the grade's place on the ladder
  function gradeTag(L, g) { var k = -1; L.stats.some(function (s0) { k = L.views[s0].indexOf(g); return k >= 0; }); var t = el("span", "lgt g" + Math.min(4, Math.max(0, k)), g.name); t.title = "Grade on the price ladder"; return t; }
  // which grade a listing or sale falls in, for the small tag next to it (null when its stats weren't read well)
  function gradeOf(i, l) {
    var L = ladderOf(i); if (!L || !l || !l.x) return null;
    var vk = LADSTAT[i.item] && L.views[LADSTAT[i.item]] ? LADSTAT[i.item] : L.pick, order = [vk].concat(L.stats.filter(function (k) { return k !== vk; }));
    for (var j = 0; j < order.length; j++) { var gs = L.views[order[j]]; for (var k = 0; k < gs.length; k++) { var g = gs[k]; if (g.sold.indexOf(l) >= 0 || g.asks.indexOf(l) >= 0) return g; } }
    return null;
  }

  // Clean copy (owner's call, Nov 30 2026): an equip read in game with no scroll slot used and no odd roll, the same
  // copies the headline Typical is priced from. Board and card show the cheapest of these as Cheapest now, tagged Clean,
  // whenever Typical rests on clean sales; a scrolled or failed copy stays in Where to buy with its own tag.
  function cleanCopy(i, x) {
    if (!x || x.chat || !x.x || pxp(x) || x.pricey || x.xodd || x.b) return false;
    var p = rollPick(i.item, x); if (!p || p.combo || p.k === "TOTAL" || sane(p.g, p.k, i.item, x) == null) return false;
    var sp = scrollSplit(i.item, x); if (sp && !sp.ok) return false;
    return !(dbBase(i.item) || {}).SLOTS || slotsUsed(i.item, x) === 0;
  }
  // How many sales of clean copies an item of equipment has: what Price by grade calls Clean (a weapon's clean copies go by
  // their attack number, all of them count). A scrolled or unread copy, or one seen twice, isn't one
  function cleanSold(i) {
    if (i.cleanN != null) return i.cleanN;
    var L = ladderOf(i), n = 0;
    if (L) (L.views[L.stats[0]] || []).forEach(function (g) { if (L.wep ? /^WC\|/.test(g.id) : /^C\|-?$/.test(g.id)) n += g.use ? g.use.length : 0; });
    return n;
  }
  // Is an equip's clean price close to what its clean copies really sell for? Clean copies differ too, as each has its own
  // stats. Steady: at least 5 clean sales whose stats were read in the last 14 days, whatever they rolled and
  // whatever they cost (one far off says the price isn't steady), and at least half of them within 25% of the price. Pages that name one price for a piece whose stats aren't known yet (Crafting) show it only then.
  var STEADY = { days: 14, min: 5, near: 0.25, share: 0.5 };
  function steadyClean(i, now) {
    if (!cleanTyp(i) || i.check || i.kind !== "sale") return false;
    var slots = !!fullBase(i.item).s.SLOTS, all = 0, near = 0;
    (i.sales || []).forEach(function (x) {
      if (!x.x || pxp(x) || now - x.t > STEADY.days * DAY || (slots && slotsUsed(i.item, x) !== 0)) return;
      all++; if (Math.abs(x.u / i.typ - 1) <= STEADY.near) near++;
    });
    return all >= STEADY.min && near >= all * STEADY.share;
  }
  // the sales an item names beside its price. Equipment counts its clean copies only: the others say nothing about that price
  function saidSales(i) { if (!i.equip) return fmt(i.salesN) + " sales"; var n = cleanSold(i); return fmt(n) + " clean sale" + (n === 1 ? "" : "s"); }
  // a typical made of asking prices, for an item with under 3 known sales: always called that, never just "Typical"
  function askTyp(i) { return !!i && !i.mix && (i.kind === "ask" ? (i.n || 0) > (i.salesN || 0) : LABELFIX && i.basis === "asknow" && !(i.v2 && i.v2.live)); }
  // and one made of the 1 or 2 sales seen, with no listing up: 0 for every other price
  function fewSales(i) { return i && i.kind === "ask" && !i.mix && !askTyp(i) ? i.salesN || 0 : 0; }
  function cleanTyp(i) { return !!(i && i.equip && i.basis === "clean" && i.typ > 0); }
  // Cheapest now never rests on a bargain nobody has seen lately (Dec 2 2026): a listing under 90% of what the item
  // sells for goes fast, so one last seen over 3 hours ago is almost surely sold. Armor Crafting Catalyst showed
  // "Cheapest now 38.9K" from a stream read 11 hours old while it sold at 90K to 100K. The listing stays in Where to
  // buy with its age; it just isn't called the cheapest, or a deal. Only for prices that rest on fresh sales.
  function staleCheap(i, x, now) {
    if (!i || !(i.typ > 0) || x.chat) return false;
    if (!(i.basis === "24h" || i.basis === "3d" || i.basis === "clean")) return false;
    return x.u < i.typ * 0.9 && (now || Date.now()) - x.t > 3 * 36e5;
  }
  function cleanCheap(i) {
    if (!cleanTyp(i)) return null;
    if (i._cb !== undefined) return i._cb;
    if (!i.buy) return null;
    var floorU = i.typ * 0.08;
    var nowC = Date.now();
    return (i._cb = freshFirst(i.buy.filter(function (x) { return x.st !== "gone" && x.st !== "sold" && !x.chat && x.u >= floorU && !staleCheap(i, x, nowC) && cleanCopy(i, x); }), nowC));
  }
  // Cheapest now, fresh first (owner's call, Dec 4 2026): the cheapest listing seen in the last 2 hours; only when
  // nothing was seen that recently, the cheapest of the day, shown with its age. A copy last seen hours ago is
  // usually gone, so a fresh one wins over an older, cheaper one. The list comes in cheapest first.
  // ONE rule for which listings can be "Cheapest now", used by the board and by the item card (Stage 5, Dec 15 2026).
  // Before this there were three versions. The card built its own list with no floor, so a misread could be its
  // headline while the board showed the real cheapest. A live update took the plain cheapest, so an older, cheaper
  // listing could go back on the board's row while the card kept the fresh one. The build had the rule below.
  // tests/cheapest-now-shared.cjs holds one case of each.
  //   not counted: gone or sold; a chat listing; one whose count is only guessed, as its price each would be a guess too; a price under a small slice of the typical (8% for equips, 15% for the
  //   rest: almost always a quantity read as the price); a stale bargain (staleCheap above).
  // S is the visitor's own pick of a stat or stack box on the card; the board passes none.
  function floorOf(i) { return i && i.typ > 0 ? i.typ * (i.equip ? 0.08 : 0.15) : 0; }
  // The list is kept cheapest first by the build and by live updates, so it is only sorted here when it is found out
  // of order. Sorting it every time cost the first world switch about a fifth more on a slow machine: a switch makes
  // the page read the whole live lane again, and that touched several hundred items at once.
  function nowEligible(i, now, S) {
    if (i.mix) return [];   // one arrow or a bundle: the lowest number isn't the cheapest
    var floorU = floorOf(i), b = i.buy || [], out = [], inOrder = true, prev = -Infinity;
    for (var k = 0; k < b.length; k++) {
      var x = b[k];
      if ((S && !S.set.has(x)) || x.st === "gone" || x.st === "sold" || x.chat || countGuessed(i, x) || (floorU && x.u < floorU) || staleCheap(i, x, now)) continue;
      if (x.u < prev) inOrder = false; prev = x.u; out.push(x);
    }
    return inOrder ? out : out.sort(function (a, b) { return a.u - b.u || b.t - a.t; });
  }
  // The public board leaves a fresh deal out for its first 10 minutes (the members' head start). When that deal was the
  // item's pick, the item arrived with no pick at all, so the board's row showed no Cheapest now while the card showed
  // the next listing (Stage 5: 4 of 792 Zenith items when measured). The same rule now picks from the listings this
  // visitor does have. No deal tag is worked out for an equip here: the next board does that, as after a live update.
  function heldPick(i, at) {
    var p = cheapestNow(i, at); if (!p) return;
    i.bestAt = at; i.bestL = p; i.best = p.u;
    i.deal = i.equip ? -1 : cutNow(i, p);
  }
  function cheapestNow(i, now, S) { now = now || Date.now(); return freshFirst(nowEligible(i, now, S), now); }
  // why a listing that is up and priced under the pick is not the pick, in counts: for the note under the card's headline
  function notCounted(i, now, S, pick) {
    var floorU = floorOf(i), out = { floor: 0, stale: 0, older: 0 };
    (i.buy || []).forEach(function (x) {
      if ((S && !S.set.has(x)) || x.st === "gone" || x.st === "sold" || x.chat || countGuessed(i, x) || x === pick || !pick || !(x.u < pick.u)) return;
      if (floorU && x.u < floorU) out.floor++; else if (staleCheap(i, x, now)) out.stale++; else out.older++;
    });
    return out;
  }
  function freshFirst(list, now) {
    now = now || Date.now();
    for (var k = 0; k < list.length; k++) if (now - list[k].t <= 2 * 36e5) return list[k];
    return list[0] || null;
  }
  // what Cheapest now shows for an item: the cheapest clean copy on an equip priced clean, else the cheapest listing
  function shownBest(i) { return cleanTyp(i) ? cleanCheap(i) : i.bestL || null; }
  function shownU(i) { var c = cleanTyp(i) ? cleanCheap(i) : null; return cleanTyp(i) ? (c ? c.u : 0) : i.best || 0; }
  function slotsUsed(name, l) {
    var x = l && l.x; if (!x || x.SLOTS == null) return null;
    var b = fullBase(name).s.SLOTS; if (!b || x.SLOTS > b) return null;
    return b - x.SLOTS;
  }
  // a copy whose popup was read well enough to price on: the roll checks pass, its slots were read, and its stats fit
  // what the game allows. The price ladder and the stat search both trust only these.
  function copyOk(n, l, wep, wk, base) {
    if (!l || !l.x || l.chat || slotsUsed(n, l) == null) return false;
    if (wep == null) { wep = isWeapon(n); wk = wep ? keyStat(n, null) : null; base = fullBase(n).s; }
    var sp = scrollSplit(n, l); if (sp && sp.ok === false) return false;
    if (wep) return l.x[wk] != null && base[wk] > 0 && rollKeyOk(n, l) && !!rollPick(n, l);
    return (rollKeyOk(n, l) && !!rollPick(n, l)) || !!sp;
  }

  // ---------------------------------------------------------------- stat search
  // "work gloves 8 att", "8 att wg", "wg 2 crit", "clean wg", "bathrobe 3 str", "wg 8+ att 2 crit": every number is the
  // total the item shows, never a gain over a clean copy. "crit" is whichever crit line the item has (crit rate on
  // gloves, crit damage on earrings). "8+ att" or "at least 8 att" means 8 or more. Returns the rest of the words for
  // the item search, or null when the query asks for no stat.
  var SQ_WORD = "(crit damage|crit dmg|cdmg|crit rate|crit|magic attack|magic att|weapon attack|attack|attk|att|watk|atk|w\\.?att|matt|matk|m\\.?att|str|dex|int|luk|w\\.?def|wdef|m\\.?def|mdef|acc|accuracy|avoid|avoidability|speed|jump|hp|mp)";
  function sqKey(w) {
    w = String(w).toLowerCase();
    return /^(crit ?d|cdmg)/.test(w) ? "CRITDMG" : /^crit/.test(w) ? "CRIT" : /^(magic|matt|matk|m\.?att)/.test(w) ? "MATT" : /^(att|attk|attack|weapon|watk|atk|w\.?att)/.test(w) ? "ATT" :
      /def/.test(w) ? (/^m/.test(w) ? "MDEF" : "WDEF") : /^acc/.test(w) ? "ACC" : /^avoid/.test(w) ? "AVOID" : w.toUpperCase();
  }
  function statQuery(q) {
    var ql = " " + String(q || "").toLowerCase().replace(/\s+/g, " ") + " ", f = { stats: [], clean: false, slots: null };
    if (/scroll|%/.test(ql)) return null;   // "glove att 60%" is a scroll, not a roll
    var re1 = new RegExp("\\s(?:at least |min )?\\+?(\\d{1,3})(\\+|\\s?or more)?\\s*" + SQ_WORD + "(?=\\s)"), re2 = new RegExp("\\s" + SQ_WORD + "\\s*\\+?(\\d{1,3})(\\+|\\s?or more)?(?=\\s)"), m, guard = 0;
    while (guard++ < 6) {
      if ((m = re1.exec(ql))) { f.stats.push({ k: sqKey(m[3]), v: +m[1], ge: !!m[2] || /at least|min /.test(m[0]) }); ql = ql.replace(m[0], " "); continue; }
      if ((m = re2.exec(ql))) { f.stats.push({ k: sqKey(m[1]), v: +m[2], ge: !!m[3] }); ql = ql.replace(m[0], " "); continue; }
      break;
    }
    m = /\s(clean|unscrolled|stock)(?=\s)/.exec(ql); if (m) { f.clean = true; ql = ql.replace(m[0], " "); }
    m = /\s(\d)\s*(?:slots?|\/\s*\d+)(?:\s*left)?(?=\s)/.exec(ql); if (m) { f.slots = +m[1]; ql = ql.replace(m[0], " "); }
    f.rest = ql.replace(/\s+/g, " ").trim();
    // a bare slot word ("luk 5 earring", "gloves 10 att") is a scroll search, the same as !price reads it
    if (/^(the |a |an )?(earrings?|ear|hat|helm|helmet|cap|gloves?|glove|cape|capes|shoes?|boots?|top|tops|topwear|bottom|bottoms|pants|overall|ova|ovr|shield|weapon|wep|claw|bow|crossbow|xbow|cbow|dagger|spear|polearm|pole|wand|staff|sword|axe|blunt|bw|ohs|ths|1h|2h|1hs|2hs|1ha|2ha|1hbw|2hbw|knuckle|gun|face|eye|accessory|ring|pendant|belt)$/.test(f.rest) && !/\+\d/.test(q)) return null;
    // a number with no item left ("8 att") is not a stat search; an absurd number is a typo, not a roll
    // weapon attack and overall defense run past 60 (Doombringer 93 ATT, Red Calaf 68 W.DEF)
    f.stats = f.stats.filter(function (s0) { return s0.v >= 0 && s0.v <= (/^(HP|MP)$/.test(s0.k) ? 400 : /^(ATT|MATT|WDEF|MDEF)$/.test(s0.k) ? 250 : 60); });
    if (!f.rest || (!f.stats.length && !f.clean && f.slots == null)) return null;
    return f;
  }
  // the crit line an item actually has: "crit" on earrings is crit damage, on gloves crit rate
  function critLine(n, k) {
    if (k !== "CRIT" && k !== "CRITDMG") return k;
    var b = fullBase(n).s; if (b[k]) return k; var o = k === "CRIT" ? "CRITDMG" : "CRIT"; return b[o] ? o : k;
  }
  // the total a copy shows for a stat: the number read off its popup; a stat the item has no line for and the copy
  // shows none of is 0; a stat the item normally has but the read missed is unknown (null), never guessed
  function statTotal(n, l, k) {
    var x = l && l.x; if (!x) return null;
    if (typeof x[k] === "number") return x[k];
    // Cycle 6 finding D: a line the popup did not show is 0 only on a complete read (the slots line, the popup's last
    // line, was read) and only when the item's natural roll can take that stat to 0; otherwise it is unknown
    if (typeof x.SLOTS !== "number") return null;
    var b = fullBase(n).s[k] || 0; return b - (b > 0 ? Math.min(Math.floor(b / 10) + 1, 5) : 0) <= 0 ? 0 : null;
  }
  // which copies of an item fit a stat search. f: { stats: [{k, v, ge}], clean, slots, older, lo, hi }.
  // Only copies read well enough to price (copyOk) take part; prices 4 times off their grade's middle (a troll ask or a
  // misread price) are set aside, the same way the price ladder sets them aside.
  var SQ_DAY = 864e5;
  function statMatch(i, f) {
    var n = i.item, now = Date.now(), wep = isWeapon(n), wk = wep ? keyStat(n, null) : null, base = fullBase(n).s;
    var want = (f.stats || []).map(function (s0) { return { k: critLine(n, s0.k), v: s0.v, ge: s0.ge, lo: s0.lo, hi: s0.hi }; });
    var L = ladderOf(i), out = { item: i, want: want, exact: [], near: [], odd: 0, unsure: 0, sold: null, est: null, meta: new Map() };
    // one copy is often sent many times (several scanners, an hourly re-send): one row per shop, price and stats
    var keyOf = function (l) { var x = l.x || {}; return String(l.s).toLowerCase() + "|" + l.u + "|" + x.SLOTS + "|" + BSTATS.map(function (k) { return typeof x[k] === "number" ? x[k] : ""; }).join(","); };
    // the grade each copy sits in on the price ladder, found by the copy's shop, price and stats (the ladder keeps one of
    // each repeat, not always the same object)
    var gmap = {};
    if (L) L.stats.forEach(function (s0) { L.views[s0].forEach(function (g) { g.asks.concat(g.sold).forEach(function (l) { var k0 = keyOf(l); if (!gmap[k0]) gmap[k0] = g; }); }); });
    function grade(l) { return gmap[keyOf(l)] || null; }
    function usual(l) { var g = grade(l); return g && (g.basis === "sold" || g.basis === "asking") && g.mid ? g : null; }
    function fits(l, loose) {
      if (f.clean && slotsUsed(n, l) !== 0) return false;
      if (f.slots != null && !(l.x.SLOTS >= f.slots)) return false;
      if (f.passed != null || f.failed != null) {
        var su0 = slotsUsed(n, l), up0 = scrollsPassed(n, l); if (su0 == null || up0 == null) return false;
        if (f.passed != null && (f.passed.lo != null && up0 < f.passed.lo || f.passed.hi != null && up0 > f.passed.hi)) return false;
        if (f.failed === 0 && su0 - up0 !== 0) return false;
        if (f.failed === 1 && su0 - up0 < 1) return false;
      }
      if (f.nat) { var nt = natTotal(n, l); if (nt == null || (f.nat === "up" ? nt <= 0 : f.nat === "down" ? nt >= 0 : nt !== 0)) return false; }
      if (!loose) for (var j = 0; j < want.length; j++) { var t = statTotal(n, l, want[j].k), w = want[j]; if (t == null) return false;
        if (w.lo != null || w.hi != null) { if ((w.lo != null && t < w.lo) || (w.hi != null && t > w.hi)) return false; }
        else if (w.ge ? t < w.v : t !== w.v) return false; }
      return true;
    }
    // a filter on scrolls or the natural roll needs those read: a copy without them is unsure, never a match
    var needRead = f.passed != null || f.failed != null || !!f.nat;
    // "Older listings too": Where to buy holds only the last day, so the item's other asks from the last 7 days join
    // in (the server board keeps every ask with stats). A shop seen since without the item stays out.
    var pool = i.buy || [];
    if (f.older && i.asks) { var inBuy = new Set(pool); pool = pool.concat(i.asks.filter(function (l) { return !inBuy.has(l) && l.x && !l.chat && now - l.t <= 7 * DAY && l.st !== "gone" && l.st !== "sold"; })); }
    var pin = function (l) { return (!f.lo || l.u >= f.lo) && (!f.hi || l.u <= f.hi); };
    var live = f.mode === "sold" ? [] : pool.filter(function (l) { return l.st !== "gone" && l.st !== "sold" && !l.chat && (f.older || now - l.t <= SQ_DAY) && pin(l); });
    // Sales too ("Sold" or "Both"): the item's sales with stats read in the last 14 days
    if (f.mode === "sold" || f.mode === "both") live = live.concat((i.sales || []).filter(function (l) { return l.x && !l.chat && !l.b && now - l.t <= 14 * DAY && pin(l); }));
    out.unsureL = [];
    var good = [], seen = {}, spot = {};
    live.slice().sort(function (a, b) { return b.t - a.t; }).forEach(function (l) {
      var k0 = keyOf(l); if (seen[k0]) { seen[k0].n++; return; }
      // the same copy at the same shop spot read under two names ("Unread", "UnReaden"): one row, and the name isn't
      // trusted, since one of the readings is wrong
      var sk = placed(l) ? l.c + "|" + l.r + "|" + k0.slice(k0.indexOf("|") + 1) : "";
      if (sk && spot[sk]) { spot[sk].n++; spot[sk].nameOdd = true; return; }
      var m0 = { n: 1, g: grade(l) }; seen[k0] = m0; if (sk) spot[sk] = m0;
      if (!copyOk(n, l, wep, wk, base) || pxp(l) || (needRead && (scrollsPassed(n, l) == null || (f.nat && natTotal(n, l) == null)))) { out.unsure++; out.unsureL.push(l); return; }
      out.meta.set(l, m0); good.push(l);
    });
    // Cycle 6 (K1/K2): a price is set aside as a troll ask or misread only against the middle of 3+ copies with the same
    // value on the item's key stat and the same slots left; a merged "+4 or more" grade no longer decides whether a
    // 10 ATT glove's price is believed (Cycle 5 root cause: 9-11 ATT gloves vanished from stat search)
    var kst = wep ? wk : keyStat(n, null), byV = {};
    good.forEach(function (l) { var v = statTotal(n, l, kst); if (v == null) return; var kk = v + "|" + l.x.SLOTS; (byV[kk] = byV[kk] || []).push(l.u); });
    good = good.filter(function (l) {
      var v = statTotal(n, l, kst), a = v == null ? null : byV[v + "|" + l.x.SLOTS]; if (!a || a.length < 3) return true;
      var s0 = a.slice().sort(function (x, y) { return x - y; }), mid = s0[s0.length >> 1];
      if (l.u > mid * 4 || l.u < mid / 4) { out.odd++; out.meta.delete(l); return false; }
      return true;
    });
    out.exact = good.filter(function (l) { return fits(l, false); }).sort(function (a, b) { return a.u - b.u || b.t - a.t; });
    // unsure copies, shown only on request and marked: the stats asked for must still read, loosely (no scroll filter)
    out.unsureL = out.unsureL.filter(function (l) { if (f.clean && slotsUsed(n, l) !== 0) return false; return want.every(function (w) { var t = statTotal(n, l, w.k); return t == null || (w.lo != null || w.hi != null ? (w.lo == null || t >= w.lo) && (w.hi == null || t <= w.hi) : w.ge ? t >= w.v : t === w.v); }); });
    // the last sale of that exact roll, from the sales the board holds
    out.sold = (i.sales || []).filter(function (l) { return copyOk(n, l, wep, wk, base) && fits(l, false); }).sort(function (a, b) { return b.t - a.t; })[0] || null;
    if (!out.exact.length && want.length) {
      // closest: the nearest total below and above on the first stat asked for, cheapest at each, the other asks kept
      var k0 = want[0].k, v0 = want[0].v, others = want.slice(1);
      var pool = good.filter(function (l) { if (!fits(l, true)) return false; var t = statTotal(n, l, k0); if (t == null) return false;
        return others.every(function (w) { var t2 = statTotal(n, l, w.k); return t2 != null && (w.ge ? t2 >= w.v : t2 === w.v); }); });
      var below = null, above = null;
      pool.forEach(function (l) { var t = statTotal(n, l, k0);
        if (t < v0 && (!below || t > below.t || (t === below.t && l.u < below.l.u))) below = { t: t, l: l };
        if (t > v0 && (!above || t < above.t || (t === above.t && l.u < above.l.u))) above = { t: t, l: l }; });
      out.near = [below, above].filter(Boolean).map(function (x) { return { k: k0, t: x.t, l: x.l }; });
    }
    // the price ladder's grade for the roll asked for, when it has a price: shown only as an estimate
    if (L && want.length === 1) {
      var w0 = want[0], gid = null, bv = base[w0.k] || 0;
      if (wep && w0.k === wk) gid = (f.clean ? "WC|" : "WS|") + w0.v;
      else if (w0.v === bv) gid = f.clean ? "C|" : null;
      else if (w0.v > bv) gid = f.clean ? "C|" + w0.k + "+" + (w0.v - bv) : "S|" + w0.k + "|" + (w0.v - bv);
      else if (f.clean) gid = "C|" + w0.k + "-" + (bv - w0.v);
      if (gid) L.stats.some(function (s0) { return L.views[s0].some(function (g) { if (g.id === gid && (g.basis === "sold" || g.basis === "asking")) { out.est = g; return true; } return false; }); });
    } else if (L && !want.length && f.clean) {
      L.stats.some(function (s0) { return L.views[s0].some(function (g) { if (g.id === "C|" && (g.basis === "sold" || g.basis === "asking")) { out.est = g; return true; } return false; }); });
    }
    return out;
  }
  // the natural roll: what the drop itself rolled on the stats a buyer pays for, from the scroll split; null when the
  // split can't pin it to one number
  function natTotal(n, l) {
    var sp = scrollSplit(n, l); if (!sp || !sp.ok || !sp.nat) return null;
    var t = 0, ok = true; Object.keys(sp.nat).forEach(function (k) { if (LINESTATS.indexOf(k) < 0) return; var r = sp.nat[k]; if (!r || r[0] !== r[1]) ok = false; else t += r[0]; });
    return ok ? t : null;
  }
  // a copy's line and what it sells for: { key, label, typ, n } (typ 0 when the line has no price yet), null with no line
  function lineInfo(i, l) {
    var su = slotsUsed(i.item, l); if (su == null || pxp(l)) return null;
    var k = rollKey(i.item, l, su); if (!k) return null;
    var r = i.rollTyp && i.rollTyp[k];
    return { key: k, label: lineLabel(i.item, k), typ: r ? r.typ : 0, n: r ? r.n : 0 };
  }
  // "+12%" against the usual price for that copy's own grade (its roll), or the item's typical when it has no grade
  function vsUsual(i, l, g) {
    if (g === undefined) g = ladderOf(i) ? gradeOf(i, l) : null;
    var ref = g && (g.basis === "sold" || g.basis === "asking") && g.mid ? g.mid : !i.equip && i.typ ? i.typ : 0;
    return ref ? Math.round((l.u / ref - 1) * 100) : null;
  }
  // a copy's stats as short words: totals only, in the order buyers read them
  function statWords(n, l, keys) {
    var x = l.x || {}, b = fullBase(n).s, ks = (keys || []).slice();
    ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "CRIT", "CRITDMG", "ACC", "AVOID", "SPEED", "JUMP", "HP", "MP"].forEach(function (k) { if (ks.indexOf(k) < 0 && typeof x[k] === "number" && (x[k] !== 0 || b[k])) ks.push(k); });
    return ks.filter(function (k) { return typeof x[k] === "number" || !(b[k] > 0); }).slice(0, 4).map(function (k) { var t = statTotal(n, l, k); return { k: k, t: t, d: t - (b[k] || 0) }; });
  }
  // which stat a roll's +/- number is about, for the label on Price by roll: one stat when only one moved off base,
  // "Total stats" when several did and the number is their sum, "" when only a chat grade like (-3) is known
  var STATABBR = { ATT: "ATT", MATT: "MATT", STR: "STR", DEX: "DEX", INT: "INT", LUK: "LUK", HP: "HP", MP: "MP", WDEF: "W.DEF", MDEF: "M.DEF", ACC: "ACC", AVOID: "AVOID", SPEED: "SPEED", JUMP: "JUMP", CRIT: "Crit Rate", CRITDMG: "Crit Damage" };
  function rollBasis(name, l) {
    var x = l && l.x; if (!x || x.g != null) return "";
    var p = rollPick(name, l); return p ? p.k || "" : "";
  }
  function gradeLabel(i, g, fallback) {
    var c = {}, best = "", n = 0;
    i.rolls.forEach(function (r) { if (r.g !== g) return; var b = rollBasis(i.item, r.l); if (b) { c[b] = (c[b] || 0) + 1; if (c[b] > n) { n = c[b]; best = b; } } });
    best = best || fallback || "";
    return best === "TOTAL" ? "Total stats" : STATABBR[best] || best;
  }
  // A copy's roll and the stat it's about. A hovered copy shows its own roll per stat ("+57 (55 +2)"). The roll goes by
  // what buyers pay for on that slot (VALUE): scrolled attack on armour first, then the main stats (several moved: their
  // total), then the slot's other paid-for stats in order. Nothing paid-for moved: 0 on the item's key stat.
  function rollPick(name, l) {
    var x = l && l.x; if (!x) return null;
    if (x.g != null) return { g: x.g, k: "", mv: {}, combo: "" };
    var t = x._tip, wep = isWeapon(name), kk = keyStat(name, x, l.xj);
    // each paid-for stat's move off its base: from the popup's brackets, else the value read against the item's base
    var vs = valSet(name), mv = {}, nread = 0;
    Object.keys(vs).forEach(function (k) {
      // the brackets lost but the watcher kept the base: the value against it
      if (t && t[k] != null) { mv[k] = t[k] === 0 && x[k] != null && x[k + "_b"] != null ? x[k] - x[k + "_b"] : t[k]; nread++; }
      else if (x[k] != null) { var b0 = baseOf(name, x, k); if (b0 != null) { mv[k] = x[k] - b0; nread++; } }
      // a stat can't read below nothing: that's a misread line, left out
      if (mv[k] != null) { var fbk = fullBase(name).s[k], cb = fbk != null ? fbk : baseOf(name, x, k) || 0; if (cb + mv[k] < 0) { delete mv[k]; nread--; } }
      if (mv[k] && wobble(name, k, baseOf(name, x, k) || 0, mv[k])) mv[k] = 0;
    });
    var p = null, att = wep ? [kk, kk === "MATT" ? "ATT" : "MATT"] : ["ATT", "MATT"];
    // attack first (scrolled attack on armour, or a weapon's own attack roll), then the main stats (several moved: their
    // total), then the slot's other paid-for stats in order
    for (var a = 0; a < att.length && !p; a++) if (vs[att[a]] && mv[att[a]]) p = { g: mv[att[a]], k: att[a] };
    if (!p && !wep) {
      var ms = MAINS.filter(function (k) { return mv[k]; });
      if (ms.length === 1) p = { g: mv[ms[0]], k: ms[0] };
      else if (ms.length > 1) p = { g: ms.reduce(function (s0, k) { return s0 + mv[k]; }, 0), k: "TOTAL" };
    }
    var order = valueOrder(name);
    for (var i = 0; i < order.length && !p; i++) if (order[i] !== "MAIN" && mv[order[i]]) p = { g: mv[order[i]], k: order[i] };
    if (!p && (nread || t) && (!wep || mv[kk] != null)) p = { g: 0, k: keyStat(name, null, l.xj) || kk };   // nothing paid-for moved: one clean group per item
    if (!p) {
      var k = kk;
      if (!k || k === "SUCCESS" || x[k] == null) {
        // a complete hover (it reached Remaining Enhancements) with no line for a stat the item doesn't come with: none scrolled on
        if (k && k !== "SUCCESS" && x.SLOTS != null && baseOf(name, x, k) === 0 && x.ATT == null && x.MATT == null) p = { g: 0, k: k };
        else { k = x.ATT != null ? "ATT" : x.MATT != null ? "MATT" : null; if (!k || (wep && !vs[k])) return null; }   // weapon attack on a staff is a misread
      }
      if (!p) {
        var bq = baseOf(name, x, k);
        if (bq != null) p = { g: x[k] - bq, k: k };
        else { var m = MEDSTAT[name + "|" + k]; if (m == null) return null; p = { g: Math.round(x[k] - m), k: k }; }
        if (p.g) mv[k] = p.g;
      }
    }
    p.mv = {}; Object.keys(mv).forEach(function (k) { if (mv[k]) p.mv[k] = mv[k]; });
    p.combo = comboOf(name, p.mv);
    return p;
  }
  // every paid-for stat that moved, in the slot's own order: "ATT+1.CRIT+1"; "" is a copy at base on all of them
  function comboOf(name, mv) {
    var out = [];
    valueOrder(name).forEach(function (k) { (k === "MAIN" ? MAINS : [k]).forEach(function (s0) { if (mv[s0]) out.push(s0 + (mv[s0] > 0 ? "+" : "") + mv[s0]); }); });
    Object.keys(mv).forEach(function (s0) { if (mv[s0] && !out.some(function (o) { return o.indexOf(s0 + "+") === 0 || o.indexOf(s0 + "-") === 0; })) out.push(s0 + (mv[s0] > 0 ? "+" : "") + mv[s0]); });
    return out.join(".");
  }
  var STATWORD = { ATT: "ATT", MATT: "MATT", STR: "STR", DEX: "DEX", INT: "INT", LUK: "LUK", HP: "HP", MP: "MP", ACC: "Accuracy", AVOID: "Avoidability", SPEED: "Speed", JUMP: "Jump", CRIT: "Crit Rate", CRITDMG: "Crit Damage", WDEF: "Weapon Defense", MDEF: "Magic Defense" };
  // "ATT+1.CRIT+1" read out: "+1 ATT, +1 crit rate"
  function comboLabel(combo) {
    if (!combo) return "base";
    return combo.split(".").map(function (c) { var m = /^([A-Z]+)([+-]\d+)$/.exec(c); return m ? m[2] + " " + (STATWORD[m[1]] || m[1]) : c; }).join(", ");
  }
  function comboMap(combo) { var o = {}; (combo || "").split(".").forEach(function (c) { var m = /^([A-Z]+)([+-]\d+)$/.exec(c); if (m) o[m[1]] = +m[2]; }); return o; }
  function rollOf0(name, l) { var p = rollPick(name, l); return p ? p.g : null; }
  // The item's tooltip, rebuilt the way the game shows it from the stats that were read and checked,
  // never the raw screen text (that carries stray marks and symbols from around the popup).
  var TIPROWS = [["REQLV", "REQ LEV"], ["STR", "STR"], ["DEX", "DEX"], ["INT", "INT"], ["LUK", "LUK"], ["HP", "MaxHP"], ["MP", "MaxMP"], ["ATT", "Weapon Attack"], ["MATT", "Magic Attack"],
    ["WDEF", "Weapon Def."], ["MDEF", "Magic Def."], ["ACC", "Accuracy"], ["AVOID", "Evasion"], ["SPEED", "Speed"], ["JUMP", "Jump"],
    ["CRIT", "Critical Rate"], ["CRITDMG", "Critical Damage"], ["SUCCESS", "Success rate"], ["SLOTS", "Remaining Enhancements"]];
  // where a stream price came from: the past broadcast at the exact moment when we have it, else the channel
  function streamLink(l) {
    var a = el("a", "slink", l.who + (l.v ? "'s broadcast" : "'s stream")); a.target = "_blank"; a.rel = "noopener";
    if (l.v) { var t = Math.max(0, (l.vt || 0) - 5), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), sec = t % 60; a.href = "https://www.twitch.tv/videos/" + encodeURIComponent(String(l.v)) + "?t=" + h + "h" + m + "m" + sec + "s"; a.title = "Open the broadcast at the moment this shop was on screen"; }
    else { a.href = "https://www.twitch.tv/" + encodeURIComponent(l.who); a.title = "Open " + l.who + "'s Twitch channel"; }
    a.addEventListener("click", function (e) { e.stopPropagation(); });
    return a;
  }
  // the same link as a small TV, where there is no room for the streamer's name
  function tvLink(l) { var tv = streamLink(l); tv.textContent = "📺"; tv.classList.add("tv"); tv.title = "Seen on " + l.who + "'s stream. " + tv.title; tv.setAttribute("aria-label", tv.title); return tv; }
  function tipBox(l) {
    var box = el("div", "tipbox"), x = l.x || {};
    box.appendChild(el("b", null, String(l.xn || l.i).replace(/\s*\(tier cut off\)/, "")));
    var r = dbRow(l.i), kind = r && DBK[r[5]] ? DBK[r[5]].split(":")[1] : "";
    var lv = x.REQLV != null ? x.REQLV : r && r[2] ? r[2] : null;
    if (lv) box.appendChild(el("div", "tl", "REQ LEV: " + lv));
    if (kind && kind !== "Unknown") box.appendChild(el("div", "tl", "Type: " + kind));
    TIPROWS.forEach(function (t) {
      var k = t[0]; if (k === "REQLV" || x[k] == null || (/^[WM]DEF$/.test(k) && !defShown(l.i, k, dbBase(l.i) || x))) return;
      var v = x[k], line = el("div", "tl");
      if (k === "SLOTS") line.textContent = t[1] + ": " + v;
      else if (k === "SUCCESS") line.textContent = t[1] + ": " + v + "%";
      else {
        line.textContent = t[1] + ": +" + v;
        var bv = x[k + "_b"];
        if (bv != null && bv !== v) { var d = v - bv, sp = el("span", d > 0 ? "up" : "down", " (" + bv + (d > 0 ? " +" : " -") + Math.abs(d) + ")"); line.appendChild(sp); }
      }
      box.appendChild(line);
    });
    if (box.childElementCount === 1) box.appendChild(el("div", "tl", "Stats not read cleanly yet. Hover it again in game."));
    return box;
  }
  // stats read from a tooltip of any listing of this item, used when the item list has nothing
  function seenStats(i) { var x = i.all.filter(function (l) { return l.x; })[0]; return x || null; }
  function levelLine(i) {
    var b = BASE[i.item] || {}, lv = b.REQLV != null ? b.REQLV : reqLevel(i.item), m = classMask(i.item), parts = [];
    if (lv > 0) parts.push("Lv " + lv);
    var cn = className(m > 0 ? m : 0); if (cn) parts.push(cn);
    return parts.join(" · ");
  }

  // ---------- hover card on a row
  var hovName = null, hovTimer = null, hovRow = null;
  function showHov(name) {
    var i = D && D.byName[name], h = $("hov"); if (!i || !hovRow) { h.hidden = true; return; }
    loadBase(name);
    var b = BASE[name] || {}; h.textContent = "";
    var hh = el("div", "hh"); hh.appendChild(iconBox(name)); var ht = el("div"); ht.appendChild(el("b", null, name));
    var r = dbRow(name); var sub = r && DBK[r[5]] ? DBK[r[5]].split(":")[1] : (b.sub || "");
    ht.appendChild(el("span", null, (CATNAME[i.cat] || i.cat) + (sub && sub !== i.cat ? " · " + sub : "")));
    var cz = el("div", "chipz"), lv = b.REQLV != null ? b.REQLV : reqLevel(name);
    if (lv > 0) cz.appendChild(el("i", "lv", "Lv " + lv));
    var cn = className(classMask(name)); if (cn) cz.appendChild(el("i", null, cn));
    if (b.SLOTS) cz.appendChild(el("i", null, b.SLOTS + " slots"));
    if (b.cash || (r && r[4])) cz.appendChild(el("i", null, "NX"));
    if (i.tier) cz.appendChild(el("i", null, i.tier));
    if (cz.childNodes.length) ht.appendChild(cz);
    hh.appendChild(ht); h.appendChild(hh);
    var stats = ["ATT", "MATT", "WDEF", "MDEF", "STR", "DEX", "INT", "LUK", "HP", "MP", "ACC", "AVOID", "SPEED", "JUMP"].filter(function (k) { return b[k] && defShown(name, k, b); });
    var sx = seenStats(i);
    if (stats.length || b.RSTR || b.RDEX || b.RINT || b.RLUK || (sx && sx.x)) {
      var s1 = el("div", "sec"), kv = el("div", "kv");
      stats.slice(0, 8).forEach(function (k) { kv.appendChild(el("span", null, k)); kv.appendChild(el("b", null, "+" + b[k])); });
      if (stats.length) s1.appendChild(kv);
      var req = [["RSTR", "STR"], ["RDEX", "DEX"], ["RINT", "INT"], ["RLUK", "LUK"]].filter(function (q) { return b[q[0]]; }).map(function (q) { return q[1] + " " + b[q[0]]; });
      if (req.length) s1.appendChild(el("div", "cred", "Requires " + req.join(", ")));
      if (!stats.length && sx && sx.x) { var cl = tipBox(sx); [].slice.call(cl.querySelectorAll(".tl")).slice(0, 7).forEach(function (d) { if (/success/i.test(d.textContent)) d.className += " succ"; s1.appendChild(d); }); }
      h.appendChild(s1);
    }
    var s2 = el("div", "sec"); s2.appendChild(el("h5", null, "Free Market"));
    if (i.mix) s2.appendChild(el("div", "cred", MIXSAY + ". " + MIXWHY));
    else { var bp = el("div", "bigp"); bp.appendChild(el("span", "mz", fmt(i.typ))); bp.appendChild(el("small", null, i.kind === "sale" ? "typical" : "typical asking")); s2.appendChild(bp); var vph = vendor(i.item); if (vph) s2.appendChild(el("div", "cred", "Vendor price " + MF(vph) + " each"));
    var all = i.sales.concat(i.asks).map(function (x) { return x.u; }), mn = quant(all, .03), mxv = quant(all, .97);
    if (mxv > mn) {
      var P = function (v) { return Math.max(0, Math.min(100, (v - mn) / (mxv - mn) * 100)); };
      var rg = el("div", "rng"), band = el("i"); band.style.left = P(i.lo) + "%"; band.style.width = Math.max(2, P(i.hi) - P(i.lo)) + "%"; rg.appendChild(band);
      var tk = el("em"); tk.style.left = P(i.typ) + "%"; rg.appendChild(tk); s2.appendChild(rg);
      var rl = el("div", "rl"); rl.appendChild(el("span", "mz", short(mn))); rl.appendChild(el("span", "mz", short(mxv))); s2.appendChild(rl);
    } }
    var kv2 = el("div", "kv");
    // the middle of the last three sales; equipment leaves it out, where three copies with different stats say nothing
    [i.equip ? ["Clean sales seen", fmt(cleanSold(i))] : ["Sales seen", fmt(i.salesN)], i.equip || !i.last3 ? null : ["Last 3, middle price", M(i.last3)], knownSale(i) ? ["Last sold", ago(knownSale(i).t)] : null, ["Asking now", i.bestL ? M(i.best) : "–"]].slice(0, i.mix ? 1 : 4).filter(Boolean).forEach(function (p) { kv2.appendChild(el("span", null, p[0])); kv2.appendChild(el("b", null, p[1])); });
    s2.appendChild(kv2);
    var ups = {}; (i.buy || []).forEach(function (x) { if (x.st !== "gone") ups[x.s] = 1; }); var nu = Object.keys(ups).length;
    var lst = el("div", "stl"); lst.appendChild(el("span", null, "Listed")); lst.appendChild(el("span", "ok", nu ? nu + (nu === 1 ? " shop listing" : " shops listing") : "none up now")); s2.appendChild(lst);
    h.appendChild(s2);
    if (b.NPC != null) { var s3 = el("div", "sec"); s3.appendChild(el("h5", null, "NPC")); var k3 = el("div", "kv"); k3.appendChild(el("span", null, "Sell-back")); k3.appendChild(el("b", "mz", fmt(b.NPC))); k3.appendChild(el("span")); k3.appendChild(el("b")); s3.appendChild(k3); h.appendChild(s3); }
    h.appendChild(el("div", "sec cred", idOf(name) ? "Item data: maplestory.io · prices: Club FM scans" : "Prices: Club FM scans"));
    h.hidden = false;
    var rc = hovRow.getBoundingClientRect(), hw = 272, hhgt = h.offsetHeight;
    var x = Math.min(window.innerWidth - hw - 8, rc.left + 200), y = rc.bottom + 4;
    if (y + hhgt > window.innerHeight - 8) y = Math.max(8, rc.top - hhgt - 4);
    h.style.left = x + "px"; h.style.top = y + "px";
  }
  function hideHov() { clearTimeout(hovTimer); hovName = null; hovRow = null; var h = $("hov"); if (h && !h.hidden) h.hidden = true; }   // runs on every scroll: no write when already hidden
  document.addEventListener("mouseover", function (e) {
    var tr = e.target.closest && e.target.closest("#rows tr[data-item], .rowg tr[data-item], #deal-rows tr[data-item]:not(.gtipable)");
    if (!tr) { if (hovName) hideHov(); return; }
    if (tr === hovRow) return;
    if (document.documentElement.classList.contains("fm-scrolling")) { if (hovName) hideHov(); return; }   // rows passing under a wheel
    hideHov(); hovRow = tr; hovName = tr.dataset.item;
    hovTimer = setTimeout(function () { showHov(hovName); }, 260);
  });
  window.addEventListener("scroll", hideHov, { passive: true });

  // ---------- item panel
  var PICK_COPY = false;
  var DOTSLATER = false;   // true only while a tap draws the item: the price chart's dots then come right after the card
  function pick(name, nav) {
    if (CARD && name !== CARD) { cardSay({ open: name }); return; }
    $("asked").hidden = true; $("asked").textContent = "";
    CAME = null; if (window.FMEQB && FMEQB.came) FMEQB.came(null); if (LHL && LHL.n !== name) LHL = null;          // another item: the Discord link's highlight is done
    earnNudge(1);
    var was = cardOpen(), h = "#item=" + encodeURIComponent(name) + (state.tab === "deals" ? "&deals" : "");
    // the roll typed with the item ("wg 4 att") can be cleared by a board refresh between typing and opening: read it
    // again from the search box when that search still names this item
    // (a roll always has a number or one of the words for a clean copy: without them the whole item list isn't searched
    // a second time inside the tap)
    var fromCopy = PICK_COPY; PICK_COPY = false;   // a copy picked in the stat search sets its own grade
    delete LADHEAD[name];
    if (fromCopy) QROLL = null;
    else if (!QROLL && $("q") && /\d|clean|unscrolled|stock/i.test($("q").value)) { searchItems.inner = true; try { var rq0 = searchItems($("q").value, 1); if (!rq0.length || rq0[0].n !== name) QROLL = null; } finally { searchItems.inner = false; } }
    PENDROLL = QROLL && Date.now() - QROLL.at < 60000 ? { n: name, k: QROLL.k, v: QROLL.v } : null; QROLL = null;   // a slow phone can take a while between typing and the card
    if (PENDROLL) window.__ladroll = { n: PENDROLL.n, k: PENDROLL.k, v: PENDROLL.v, at: Date.now() };   // the price ladder's own copy, kept until its card shows
    if (PENDROLL) STATOPEN = name;
    state.sel = name; state.list = "buy"; BUYSORT = "price"; PBSHOW = ""; hideHov();
    // opening from the board adds a history step, so the browser's back button (or a phone's back gesture) closes
    // the card; a link straight to #item= gets a board step put under it for the same reason
    try {
      if (nav === "load" && !was) { var base = location.pathname + location.search + (state.tab === "deals" ? "#deals" : state.tab === "mega" ? "#mega" : ""); history.replaceState(null, "", base); history.pushState({ fmcard: 1 }, "", h); }
      else if (!was && !nav) { navStamp(); history.pushState({ fmcard: 1 }, "", h); }
      else history.replaceState(history.state, "", h);
    } catch (e) {}
    document.querySelectorAll("tbody tr.sel").forEach(function (r) { r.classList.remove("sel"); });
    document.querySelectorAll('tbody tr[data-item="' + (window.CSS && CSS.escape ? CSS.escape(name) : name) + '"]').forEach(function (r) { r.classList.add("sel"); });
    // Opening the card, in an order that lays the page out once: read what the page has to be put back to, draw the item,
    // turn the page into the card, and only then ask for sizes. Asking for the scroll place between the drawing and the
    // turning laid the whole item out twice, first under the board, where nobody sees it (a third of the wait on a phone).
    // The window's width counts as asking for a size too, so it is read first and handed on.
    var w = window.innerWidth;
    if (!was) keepBoard();
    DOTSLATER = !nav; try { renderItem(w); } finally { DOTSLATER = false; }
    ev("#open:" + name);
    showCard(w);
  }
  // where the board stood and what was typed there, for when the card closes; the spacer keeps the page behind from
  // moving while the search is at the top
  function keepBoard() {
    var hs = $("hsearch"), ph = $("hsph");
    CARD_Y = window.scrollY; CARD_Q = $("q").value; if (hs && ph) ph.style.height = hs.offsetHeight + "px";
  }
  // The item card opens over the board: a big framed card on a wide screen, the full screen on a phone. The board
  // behind it is never touched, so closing the card leaves it exactly where it was.
  // the board keeps the search it had when the card opened: looking up other items from the card's search box
  // doesn't filter the board behind it, and closing the card puts the old search back
  var CARD_Y = 0, CARD_Q = "";
  function boardQ() { return cardOpen() ? CARD_Q : $("q").value; }
  window.addEventListener("pagehide", function () { try { sessionStorage.setItem("fm-board-q", boardQ() || ""); } catch (e) {} });
  // Back to the prices from another page: the kind of item and the order picked, as many prices as were on the page, and
  // the same price at the same height. A browser that kept the page does it all by itself; this is for one that let it go.
  // The search comes back on its own (fm-board-q). The reader's own scrolling always wins.
  function listRows() { return [].slice.call(document.querySelectorAll("#rows > tr[data-item], .rowg > tr[data-item]")); }
  // the box the list scrolls in by itself, on a computer. A phone never does, and a small overflow is a hidden label
  function listBox() { var x = $("rows").closest(".tbox"); return x && (getComputedStyle(x).maxHeight !== "none" || !matchMedia("(max-width: 999px), (orientation: landscape) and (max-height: 640px) and (max-width: 1100px)").matches && x.scrollHeight > x.clientHeight + 99) ? x : null; }
  function keepPlace() {
    if (ENGINE || BACKAT || state.tab !== "prices" || $("prices-view").hidden) return;
    var L = listRows(), x = listBox(), r = L.filter(function (e) { return e.getBoundingClientRect().top >= (x ? x.getBoundingClientRect().top : 0) + 60; })[0], t = r ? r.getBoundingClientRect().top : 0;
    try { sessionStorage.setItem("fm-board-at", JSON.stringify({ n: L.length, y: Math.round(scrollY), b: x ? Math.round(x.scrollTop) : 0, i: r && t < innerHeight ? r.dataset.item : "", t: Math.round(t), h: location.hash, w: WORLD, c: state.cat, u: state.sub, k: state.sortK, d: state.sortDir })); } catch (e) {}
  }
  window.addEventListener("pagehide", keepPlace);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") keepPlace(); });
  (function () {
    if (!BACKAT) return; var A = BACKAT, t0 = Date.now(), still = 0;
    var stop = function () { BACKAT = null; ["wheel", "touchstart", "keydown", "mousedown"].forEach(function (k) { removeEventListener(k, stop, true); }); };
    ["wheel", "touchstart", "keydown", "mousedown"].forEach(function (k) { addEventListener(k, stop, { passive: true, capture: true }); });
    try { history.scrollRestoration = "manual"; } catch (e) {}
    (function go() {
      if (BACKAT !== A) return; if (Date.now() - t0 > 12000) return stop();
      var L = listRows(), ready = D && D.list && D.list.length && L.length >= Math.min(A.n, PAGE);
      if (ready) {
        var x = listBox(), r = A.i ? L.filter(function (e) { return e.dataset.item === A.i; })[0] : null, y0 = scrollY, b0 = x ? x.scrollTop : 0;
        if (x) { if (Math.abs(scrollY - A.y) > 1) scrollTo({ top: A.y, behavior: "instant" }); if (r) x.scrollTop += Math.round(r.getBoundingClientRect().top - A.t); else x.scrollTop = A.b; }
        else scrollTo({ top: r ? scrollY + r.getBoundingClientRect().top - A.t : A.y, behavior: "instant" });
        if (cardOpen()) CARD_Y = scrollY;
        still = !D.preview && Math.abs(scrollY - y0) < 2 && (!x || Math.abs(x.scrollTop - b0) < 2) ? still + 1 : 0; if (still > 12) return stop();   // 1.5 seconds without a move
      }
      setTimeout(go, 120);
    })();
  })();
  function cardOpen() { var b = document.body.classList; return b.contains("bigcard") || b.contains("sheet"); }
  function showCard(w) {   // w: the window's width, when the caller has just read it
    var b = document.body, vw = w || window.innerWidth, wide = vw > (CARD ? 860 : 1180);
    b.classList.toggle("bigcard", wide); b.classList.toggle("sheet", !wide);
    // The keyboard goes away, an item opened from the board or from another item starts at its top, and the card takes its
    // place under the search. All three make the page work out its sizes, so after a tap (w is given) they wait for the
    // moment just before the picture is drawn, when that work is done anyway: once, not twice.
    var settle = function () {
      if (!cardOpen()) return;
      if (!wide && document.activeElement === $("q") && vw <= 700) $("q").blur();
      if (w) $("side").scrollTop = 0;
      placeCard();
    };
    if (w && !document.hidden) requestAnimationFrame(settle); else settle();
  }
  function placeCard() {
    // the two offsets are set on the two boxes that use them (.hsearch, .side), not on the page root: a custom property
    // on the root is inherited by every element, so the first open restyled the whole page (about 3,000 elements, 100 ms
    // on a slowed phone; Dec 22 2026)
    var hs = $("hsearch"), sd = $("side"); if (!hs || !cardOpen()) return;
    var put = function (k, v) { [hs, sd].forEach(function (e) { if (e && e.style.getPropertyValue(k) !== v) e.style.setProperty(k, v); }); };
    if (window.innerWidth > (CARD ? 860 : 1180)) {
      var tp = document.querySelector(".top"), tb = tp ? Math.max(0, tp.getBoundingClientRect().bottom) : 0;
      put("--srchtop", Math.round(tb + 4) + "px");
      put("--cardtop", Math.round(tb + 4 + hs.offsetHeight + 12) + "px");
    } else put("--cardtop", Math.round(hs.getBoundingClientRect().bottom) + "px");
  }
  var KFROM = null;   // the row or search box a keyboard opened the card from: closing goes back to it
  function cardFocus(from, name) {
    if (!cardOpen()) return;
    var sd = $("side"); if (!KFROM) KFROM = from;
    sd.tabIndex = -1; sd.setAttribute("aria-label", showName(name) + ", prices and shops"); sd.focus({ preventScroll: true });
  }
  function closeCard(nav) {
    if (CARD) { if (!nav) cardSay({ close: 1 }); return; }
    if (!cardOpen()) return;
    document.body.classList.remove("bigcard", "sheet"); dock();
    if ($("q").value !== CARD_Q) { $("q").value = CARD_Q; render(); }
    var keepY = function () { if (!cardOpen() && Math.abs(window.scrollY - CARD_Y) > 1) window.scrollTo(0, CARD_Y); };
    keepY(); requestAnimationFrame(keepY); setTimeout(keepY, 250);   // the board redraws its rows a moment later
    if (KFROM) { var kf = KFROM.isConnected ? KFROM : [].filter.call(document.querySelectorAll("tbody tr[data-item]"), function (t) { return KFROM.dataset.id ? t.dataset.id === KFROM.dataset.id : t.dataset.item === KFROM.dataset.item && t.offsetHeight; })[0]; if (KFROM === $("q") && matchMedia("(pointer: coarse)").matches) { kf = $("q").parentNode; kf.tabIndex = -1; kf.style.outline = "none"; } (kf || $("q")).focus({ preventScroll: true });   // on a touch screen the search box itself would bring the keyboard up: the place around it keeps a real keyboard one Tab away
      KFROM = null; $("side").setAttribute("aria-label", "Item"); }
    state.sel = null; hideHov(); closePin();
    document.querySelectorAll("tbody tr.sel").forEach(function (r) { r.classList.remove("sel"); });
    if (nav) return;
    if (history.state && history.state.fmcard) { try { history.back(); return; } catch (e) {} }
    try { history.replaceState(null, "", location.pathname + location.search + (state.tab === "deals" ? "#deals" : state.tab === "mega" ? "#mega" : "")); } catch (e) {}
  }
  // A roll's listings, for the list that opens under Price by roll: what's for sale now (cheapest first, with where to
  // find it), then what sold (newest first). The same copy read twice in one visit counts once.
  function forSale(l) { return !l.so && !l.b && l.st !== "gone" && l.st !== "sold" && Date.now() - l.t < 3 * DAY; }
  function rollRows(ls) {
    var seen = {}, up = [], sold = [], old = [];
    ls.slice().sort(function (a, b) { return b.t - a.t; }).forEach(function (l) {
      var k = String(l.s).toLowerCase() + "|" + l.u + "|" + JSON.stringify(l.x || {}) + "|" + (l.so ? 1 : 0) + "|" + (l.oc == null ? "" : l.oc); if (seen[k]) return; seen[k] = 1;   // identical copies in one shop are still separate copies (finding O)
      (l.so ? sold : forSale(l) ? up : old).push(l);
    });
    up.sort(function (a, b) { return a.u - b.u || b.t - a.t; });
    return { up: up, sold: sold, old: old };
  }
  function rollList(i, ls, title) {
    var g = rollRows(ls), box = el("div", "rlist");
    var hd = el("div", "rlh"); hd.appendChild(el("b", null, title)); hd.appendChild(el("span", null, (g.up.length ? g.up.length + " for sale now" : "none for sale now") + " · " + g.sold.length + " sold")); box.appendChild(hd);
    function row(l, kind) {
      var r = el("div", "rl " + kind); r.tabIndex = 0;
      var t = el("div", "rlt"); t.appendChild(sellerEl(l)); var c = statChip(i.item, l.x, l.xj); if (c) { var cw = el("span", "rlc"); cw.appendChild(c); t.appendChild(cw); }
      t.appendChild(el("small", null, (kind === "up" ? buyWhere(l) : where(l) || (l.chat ? (l.mg ? megaWord(l) : "trade chat") : "")) + " · " + ago(pubT(l))));
      r.appendChild(t);
      var p = el("div", "rlp"); p.appendChild(money(l.u)); p.appendChild(el("small", null, kind === "up" ? (l.st === "up" ? "likely still up" : "may be gone") : kind === "sold" ? "sold" : "seen, gone now")); r.appendChild(p);
      tipAttach(r, l, i.item);
      return r;
    }
    if (g.up.length) { box.appendChild(el("div", "rlsub", "For sale now, cheapest first")); g.up.slice(0, 12).forEach(function (l) { box.appendChild(row(l, "up")); }); }
    if (g.sold.length) { box.appendChild(el("div", "rlsub", "Sold, newest first")); g.sold.slice(0, 8).forEach(function (l) { box.appendChild(row(l, "sold")); }); }
    if (!g.up.length && g.old.length) { box.appendChild(el("div", "rlsub", "Seen earlier, likely gone")); g.old.slice(0, 6).forEach(function (l) { box.appendChild(row(l, "old")); }); }
    // a roll nobody has bought yet (often a one-of-a-kind copy): the closest rolls that did sell, same scroll state.
    // Closest means the fewest stat points apart across every paid-for stat, so +1 ATT +1 crit is compared with
    // +1 ATT and with +1 crit before anything further away.
    if (!g.sold.length && ls.length && i.rolls) {
      var mineR = i.rolls.filter(function (r) { return r.l === ls[0]; })[0];
      if (mineR) mineR = Object.assign({}, mineR, { su: slotsUsed(i.item, mineR.l) });
      if (mineR) {
        var mm = comboMap(mineR.combo), cut = Date.now() - 30 * DAY, by = {};
        i.rolls.forEach(function (r) {
          if (!r.l.so || r.l.t < cut || r.l.pricey || r.combo === mineR.combo) return;
          var rsu = slotsUsed(i.item, r.l); if ((mineR.su === 0) !== (rsu === 0) || (mineR.su > 0 && rsu !== mineR.su)) return;
          var key = r.combo; (by[key] || (by[key] = { combo: key, su: rsu, v: [] })).v.push(r.l.u);
        });
        var dist = function (c) { var o = comboMap(c), d = 0, ks = {}; Object.keys(o).concat(Object.keys(mm)).forEach(function (k) { if (ks[k]) return; ks[k] = 1; d += Math.abs((o[k] || 0) - (mm[k] || 0)); }); return d; };
        var near = Object.keys(by).sort(function (a, b) { return dist(a) - dist(b) || by[b].v.length - by[a].v.length; }).slice(0, 3);
        if (near.length) {
          box.appendChild(el("div", "rlsub", "No sales of this exact roll yet. Closest rolls that sold" + (mineR.su === 0 ? ", clean copies only:" : ", same slots used:")));
          near.forEach(function (k) { var o = by[k], d = el("div", "rl near"); d.appendChild(el("b", null, (mineR.su === 0 ? "Clean, " : "") + comboLabel(k))); var pp = el("div", "rlp"); pp.appendChild(money(median(o.v))); pp.appendChild(el("small", null, o.v.length + (o.v.length === 1 ? " sale" : " sales") + ", 30 days")); d.appendChild(pp); box.appendChild(d); });
        }
      }
    }
    box.appendChild(el("p", "rlnote", (window.matchMedia && matchMedia("(hover: none)").matches ? "Tap" : "Hover") + " a listing to see the item as the game shows it."));
    return box;
  }
  // Price by roll: one section per stat that moves, each a row of rolls from worst to best. Every roll seen shows,
  // one-offs included (an 8 attack glove is seen once and is the one people ask about). A cell's price is what that roll
  // sold for, or what it's asking when none sold yet, and it says which. Click a roll for every copy: for sale now and sold.
  // Expensive copies nobody hovered get their own cell, so they're never invisible: hover them in game to price their roll.
  var MAINCLS = { STR: "Warrior", DEX: "Bowman", INT: "Magician", LUK: "Thief" }, CLSSTAT = { 1: "STR", 2: "INT", 4: "DEX", 8: "LUK" }, CLSNAME = { WARRIOR: "STR", MAGICIAN: "INT", BOWMAN: "DEX", THIEF: "LUK" };
  var ROLLOPEN = {};
  function myStat() {
    var c = $("cls") && +$("cls").value; if (CLSSTAT[c]) return CLSSTAT[c];
    try { var m = JSON.parse(localStorage.getItem("fm-map-me") || "{}"); if (m && m.cls && CLSNAME[String(m.cls).toUpperCase()]) return CLSNAME[String(m.cls).toUpperCase()]; } catch (e) {}
    return "";
  }
  function rollBox(i) {
    var box = el("div", "rollbox"), hd = sub4(); hd.appendChild(document.createTextNode("Price by stat")); box.appendChild(hd);
    var kw = keyWhy(i.item); if (kw) hd.appendChild(infoTip(kw + " Clean means no scrolls used; a clean copy can still have rolled above or below the item's base, and that roll is priced on its own."));
    if (i.bands) {
      var bg = el("div", "rollbands");
      [["Low", Math.min(i.bands.lo, i.bands.mid), "down"], ["Average", i.bands.mid, "mid"], ["High", Math.max(i.bands.hi, i.bands.mid), "up"]].forEach(function (b) { var d = el("div", "rb " + b[2]); d.appendChild(el("small", null, b[0])); d.appendChild(money(b[1])); bg.appendChild(d); });
      box.appendChild(bg);
    }
    var now = Date.now(), gks = keyStat(i.item, null, ""), gkb = gks && gks !== "SUCCESS" ? (itemBase(i.item).s[gks] != null ? itemBase(i.item).s[gks] : baseOf(i.item, null, gks)) : null;
    var m = classMask(i.item), jobs = [1, 2, 4, 8].filter(function (b) { return m > 0 && (m & b); }).length;
    var gradeKey = gks && (MAINS.indexOf(gks) < 0 || jobs === 1) ? gks : "GRADE";
    // Clean copies (no scrolls used) go by their natural roll: base, or whatever the drop rolled above or below it.
    // Scrolled copies go by what they gained and how many slots that took. Each cell is one exact combination.
    var cleanG = {}, secs = {}, clean = null, hasSl = !!(dbBase(i.item) || {}).SLOTS, noSl = {}, bSlots = (dbBase(i.item) || {}).SLOTS || fullBase(i.item).s.SLOTS || 0;
    i.rolls.forEach(function (r) {
      if (now - r.l.t > 14 * DAY) return;
      var bs = r.k || gradeKey, su = slotsUsed(i.item, r.l);   // read now: the item list may have landed after the rolls were built
      // copies whose upgrades left weren't read sit apart: a used one is worth far less than a clean one
      if (hasSl && su == null) { var nk = (r.combo || "BASE") + "|" + bs; (noSl[nk] || (noSl[nk] = { k: bs, g: r.g, combo: r.combo, ls: [] })).ls.push(r.l); return; }
      if (r.l.x.g != null) { var gk = "GRADE|" + r.g; (secs.GRADE || (secs.GRADE = { k: "GRADE", c: {}, n: 0 })).n++; (secs.GRADE.c[gk] || (secs.GRADE.c[gk] = { g: r.g, combo: "", su: null, ls: [] })).ls.push(r.l); return; }
      if (!hasSl || su === 0) {
        var ck = r.combo; (cleanG[ck] || (cleanG[ck] = { g: r.g, k: bs, combo: ck, su: 0, ls: [] })).ls.push(r.l);
        if (!ck) (clean || (clean = { ls: [] })).ls.push(r.l);
        return;
      }
      var sc = secs[bs] || (secs[bs] = { k: bs, c: {}, n: 0 }); sc.n++;
      var up = scrollsPassed(i.item, r.l);
      var key = su + "|" + (up == null ? "?" : up) + "|" + r.combo; (sc.c[key] || (sc.c[key] = { g: r.g, combo: r.combo, su: su, up: up, ls: [] })).ls.push(r.l);
    });
    var mine = myStat(), keys = Object.keys(secs);
    var rank = function (k) { return k === "TOTAL" ? 3 : k === "GRADE" ? 2 : k === mine ? -2 : (k === "ATT" || k === "MATT") ? -1 : 0; };
    keys.sort(function (a, b) { return rank(a) - rank(b) || secs[b].n - secs[a].n || (a < b ? -1 : 1); });
    var cleanPrice = clean ? priceOf(clean.ls) : null;
    function priceOf(ls) {
      var g = rollRows(ls), sold = g.sold.map(function (l) { return l.u; }), ask = g.up.concat(g.old).map(function (l) { return l.u; });
      return sold.length ? { p: median(sold), how: "sold", up: g.up.length, sold: sold.length } : { p: median(ask.length ? ask : ls.map(function (l) { return l.u; })), how: "asking", up: g.up.length, sold: 0 };
    }
    function total(combo) { var m = comboMap(combo), t = 0; Object.keys(m).forEach(function (k) { t += m[k]; }); return t; }
    // one cell: its top line says the roll, the small line what it sold for or asks
    function cell(key, g, ls, top, sub, full, cls) {
      var pr = priceOf(ls), id = i.item + "|" + key, open = ROLLOPEN[id];
      var d = el("button", "rc " + (cls || (g === 0 ? "ref" : g === "?" ? "unk" : g > 0 ? "up" : "down")) + (open ? " on" : "")); d.type = "button";
      d.appendChild(el("b", null, top)); if (sub) d.appendChild(el("i", "rsu", sub)); d.appendChild(money(pr.p));
      d.appendChild(el("small", null, pr.how === "sold" ? pr.sold + " sold" + (pr.up ? " · " + pr.up + " up" : "") : (pr.up ? pr.up + " for sale" : ls.length + " seen") + " · asking"));
      d.title = full + ": click for every copy, for sale now and sold";
      d.setAttribute("aria-expanded", open ? "true" : "false"); d.dataset.k = key; d.dataset.g = String(g);
      d.addEventListener("click", function () { var was = ROLLOPEN[id]; ROLLOPEN = {}; if (!was) ROLLOPEN[id] = 1; box.replaceWith(rollBox(i)); });
      return { el: d, open: open ? rollList(i, ls, full) : null };
    }
    var shown = 0;
    var cks = Object.keys(cleanG);
    if (cks.length) {
      var cs = el("div", "rsec clean"), ch = el("div", "rsh"); ch.appendChild(el("b", null, "Clean"));
      ch.appendChild(el("span", null, hasSl ? "no scrolls used, by natural roll" : "by natural roll"));
      ch.appendChild(el("small", null, cks.reduce(function (a, k) { return a + cleanG[k].ls.length; }, 0) + " seen")); cs.appendChild(ch);
      var cr = el("div", "rrow"), copen = null;
      cks.sort(function (a, b) { return (a ? 1 : 0) - (b ? 1 : 0) || total(a) - total(b) || (a < b ? -1 : 1); }).forEach(function (k) {
        var o = cleanG[k], lab = k ? comboLabel(k) : "Base", c = cell("C|" + k, k ? total(k) : 0, o.ls, lab, "", "Clean, " + comboLabel(k), k ? null : "ref");
        cr.appendChild(c.el); if (c.open) copen = c.open;
      });
      cs.appendChild(cr); if (copen) cs.appendChild(copen); box.appendChild(cs); shown++;
    }
    keys.forEach(function (k) {
      var sc = secs[k], cells = Object.keys(sc.c).map(function (key) { return [key, sc.c[key]]; });
      var sec = el("div", "rsec" + (k === mine ? " mine" : "") + (k === "TOTAL" || k === "GRADE" ? " misc" : ""));
      var h = el("div", "rsh"); h.appendChild(el("b", null, k === "TOTAL" ? "Total stats" : k === "GRADE" ? "Chat grade" : STATABBR[k] || k));
      var sub = k === "GRADE" ? "stat not named" : "scrolled" + (MAINCLS[k] && jobs !== 1 ? " · " + MAINCLS[k] : "");
      h.appendChild(el("span", null, sub));
      if (k === mine) h.appendChild(el("i", "you", "your class"));
      h.appendChild(el("small", null, sc.n + " seen" + (cleanPrice ? " · clean " + M(cleanPrice.p) : "")));
      sec.appendChild(h);
      var row = el("div", "rrow"), opened = null;
      cells.sort(function (a, b) { return a[1].g - b[1].g || (a[1].su || 0) - (b[1].su || 0) || (a[1].up == null ? 99 : a[1].up) - (b[1].up == null ? 99 : b[1].up); }).forEach(function (e) {
        var o = e[1], top, su0, full;
        if (k === "GRADE") { top = (o.g > 0 ? "+" : o.g < 0 ? "−" : "") + Math.abs(o.g); su0 = ""; full = "Chat grade " + top; }
        else {
          top = o.combo ? comboLabel(o.combo) : "No gain";
          su0 = o.su + (bSlots ? " of " + bSlots : "") + " used" + (o.up == null ? "" : o.up === 0 ? ", none passed" : ", " + o.up + " passed");
          // no scroll passed: every stat that moved is the drop's own roll
          if (o.up === 0 && o.combo) top = "Natural " + top;
          var nw = o.up === 0 ? "" : naturalWords(i.item, scrollSplit(i.item, o.ls[0]), true);   // by the scroll table: what of it the drop rolled
          if (nw) su0 += ", " + nw;
          full = (o.combo ? (o.up === 0 ? "Natural roll " : "") + comboLabel(o.combo) : "No gain (failed scrolls)") + ", " + o.su + (bSlots ? " of " + bSlots : "") + " slots used" + (o.up == null ? ", passed count not read" : o.up === 0 ? ", none passed" : ", " + o.up + " passed, " + (o.su - o.up) + " failed") + (nw ? ", " + nw : "");
        }
        var c = cell(e[0] + "|" + k, o.g, o.ls, top, su0, full);
        row.appendChild(c.el); if (c.open) opened = c.open;
      });
      sec.appendChild(row); if (opened) sec.appendChild(opened);
      box.appendChild(sec); shown++;
    });
    var nks = Object.keys(noSl);
    if (nks.length) {
      var ns = el("div", "rsec unread"), nh = el("div", "rsh"); nh.appendChild(el("b", null, "Upgrades not read")); nh.appendChild(el("span", null, "kept out of the prices above"));
      nh.appendChild(el("small", null, nks.reduce(function (a, k) { return a + noSl[k].ls.length; }, 0) + " seen")); ns.appendChild(nh);
      var nr = el("div", "rrow"), nopen = null;
      nks.sort(function (a, b) { return noSl[a].g - noSl[b].g; }).forEach(function (k) {
        var o = noSl[k], lab = o.combo ? comboLabel(o.combo) : "Base?";
        var c = cell("NOSL:" + k, o.g, o.ls, lab, "", (o.combo ? comboLabel(o.combo) : "At base") + ", upgrades not read", o.combo ? null : "ref"); nr.appendChild(c.el); if (c.open) nopen = c.open;
      });
      ns.appendChild(nr); if (nopen) ns.appendChild(nopen);
      ns.firstChild.appendChild(infoTip("The hover didn't reach the upgrades line, so these could be scrolled. Hover them again in game to price them with the rolls above."));
      box.appendChild(ns);
    }
    // copies far above the clean price that nobody hovered: almost always scrolled or a top roll
    var floor = Math.max(cleanPrice ? cleanPrice.p * 4 : 0, i.typ * 4, ((i.bands && i.bands.hi) || 0) * 2);
    var unread = (i.all || []).filter(function (l) { return !l.x && !l.b && !l.chat && l.u >= floor && floor > 0 && now - l.t < 7 * DAY && l.u < 2e9; });
    var ug = rollRows(unread);
    if (unread.length) {
      var us = el("div", "rsec unread"), uh = el("div", "rsh"); uh.appendChild(el("b", null, "Not hovered yet")); uh.appendChild(el("span", null, "likely scrolled or a top roll"));
      uh.appendChild(el("small", null, (ug.up.length + ug.sold.length + ug.old.length) + " seen")); us.appendChild(uh);
      var ps = unread.map(function (l) { return l.u; }), ur = el("div", "rrow"), uc = cell("?", "?", unread, "Stats unread", "", "Not hovered yet", "unk");
      uc.el.querySelector(".num").replaceWith(el("span", "num rng2", short(Math.min.apply(null, ps)) + "–" + M(Math.max.apply(null, ps))));
      ur.appendChild(uc.el); us.appendChild(ur); if (uc.open) us.appendChild(uc.open);
      us.firstChild.appendChild(infoTip("Rest the mouse on these in game and FM Watcher reads their stats, so they get priced by roll here."));
      box.appendChild(us);
    }
    var ft = el("div", "rfoot"), known = i.rolls.length;
    ft.appendChild(el("span", null, (i.bands ? i.bands.n + " prices this week · " : "") + (known ? known + " with a known roll" : "No rolls known yet") + " · click a roll to see each one"));
    box.appendChild(ft);
    return box;
  }
  // ---------- the in-game look
  // Hover any listing to see the item the way the game shows it: name, icon, requirements, category, every stat
  // (what it rolled against the item's base in green or red), and upgrades left. Rebuilt from what FM Watcher read off
  // that copy's own popup. A copy nobody hovered shows the item's base stats, and says so.
  var TIPL = typeof WeakMap === "function" ? new WeakMap() : null, GTIP_ON = null;
  function tipAttach(node, l, name, full) { if (!TIPL) return; TIPL.set(node, { l: l, n: name || (l && l.i), full: full }); node.classList.add("gtipable"); }
  // the game's own order and wording (read off thousands of hovers): main stats, MaxHP/MaxMP, attack, defense, the rest, crit
  var GTLINES = [["STR", "STR"], ["DEX", "DEX"], ["INT", "INT"], ["LUK", "LUK"], ["HP", "MaxHP"], ["MP", "MaxMP"], ["ATT", "Weapon Attack"], ["MATT", "Magic Attack"],
    ["WDEF", "Weapon Def."], ["MDEF", "Magic Def."], ["ACC", "Accuracy"], ["AVOID", "Evasion"], ["SPEED", "Speed"], ["JUMP", "Jump"], ["CRIT", "Critical Rate"], ["CRITDMG", "Critical Damage"]];
  var GTTYPE = { Glove: "Gloves", Overall: "Outfit", "Pole Arm": "Polearm", "One-Handed Sword": "One-handed Sword", "One-Handed Axe": "One-handed Axe", "One-Handed Blunt Weapon": "One-handed Blunt Weapon",
    "Two-Handed Sword": "Two-handed Sword", "Two-Handed Axe": "Two-handed Axe", "Two-Handed Blunt": "Two-handed Blunt Weapon" };
  function aspdName(v) { return v <= 3 ? "Very Fast" : v <= 5 ? "Fast" : v === 6 ? "Average" : "Slow"; }
  // the real popup when FM Watcher sent one (equips at 500K and up), with the listing under it; the rebuilt one if
  // the picture is missing or still on its way
  function gameTip(l, name, full) {
    var xi = l && l.x && typeof l.x === "object" && /^[0-9a-f]{16}$/.test(l.x._img || "") ? l.x._img : "";
    if (!xi || gameTip.noimg[xi]) return gameTip0(l, name, full);
    var wrap = el("div", "gt gt-pic"), im = new Image(); im.alt = showName(name) + " as seen in game"; im.className = "gt-real";
    im.onerror = function () { gameTip.noimg[xi] = 1; var t = $("gtip"); if (t && t.contains(wrap)) { if (full === "pic") return gtipHide(); t.textContent = ""; t.appendChild(gameTip0(l, name, full)); } };
    im.onload = function () { var gi = GTIP_ON && TIPL.get(GTIP_ON); if (gi) gtipMove(gtipMove.x || 0, gtipMove.y || 0); };
    im.src = "https://api.maplefm.gg/tipimg/" + xi + ".png"; wrap.appendChild(im);
    var f = el("div", "gt-foot");
    var pl = el("div"); pl.appendChild(sellerEl(l)); pl.appendChild(document.createTextNode(" · ")); pl.appendChild(money(l.u)); pl.appendChild(document.createTextNode(l.q > 1 ? " each" : "")); f.appendChild(pl);
    var w = l.chat ? (l.mg ? megaWord(l) + (l.c ? " from CH " + l.c : "") : "trade chat") : where(l); f.appendChild(el("div", null, (w ? w + " · " : "") + (l.so ? "sold " : "seen ") + ago(pubT(l))));
    f.appendChild(el("div", "gt-dim", "The popup exactly as FM Watcher saw it in game"));
    wrap.appendChild(f);
    return wrap;
  }
  gameTip.noimg = {};
  function gameTip0(l, name, full) {   // full: a copy read in full, so a stat without a line has none, and no base number takes its place
    var x = l && l.x && typeof l.x === "object" ? l.x : null, read = !!(x && Object.keys(x).some(function (k) { return /^[A-Z]+$/.test(k); }));
    loadBase(name);   // requirements come from the item's full record; the popup fills them in when it lands
    var fb = fullBase(name), b = fb.s || {}, r = dbRow(name), api = BASE[name] || {}, box = el("div", "gt");
    // the game's "(+N)" is scrolls that passed, not slots used: shown only when this copy's title was read
    var passed = l ? scrollsPassed(name, l) : null;
    box.appendChild(el("div", "gt-name" + (passed > 0 ? " gt-up" : ""), showName(name) + (passed > 0 ? " (+" + passed + ")" : "")));
    var top = el("div", "gt-top"), ic = el("div", "gt-ic"), im = iconImg(name); if (im) ic.appendChild(im); top.appendChild(ic);
    var req = el("div", "gt-req"), lv = x && x.REQLV != null ? x.REQLV : api.REQLV != null ? api.REQLV : r && r[2] ? r[2] : 0;
    var known = BASE[name] != null || !idOf(name);
    [["REQ LEV", lv], ["REQ STR", api.RSTR], ["REQ DEX", api.RDEX], ["REQ INT", api.RINT], ["REQ LUK", api.RLUK]].forEach(function (q, qi) { var d = el("div"); d.appendChild(el("span", null, q[0])); d.appendChild(el("b", null, ": " + (qi && !known ? "…" : q[1] || 0))); req.appendChild(d); });
    top.appendChild(req); box.appendChild(top);
    var cn = className(classMask(name)); if (cn) box.appendChild(el("div", "gt-jobs", cn));
    var kind = r && DBK[r[5]] ? DBK[r[5]].split(":").pop() : ""; if (kind && kind !== "Unknown") box.appendChild(el("div", "gt-l", "Type: " + (GTTYPE[kind] || kind)));
    if (b.ASPD) box.appendChild(el("div", "gt-l", "Attack Speed: " + aspdName(b.ASPD)));
    var any = false;
    GTLINES.forEach(function (t) {
      var k = t[0], v = read && x[k] != null ? x[k] : b[k]; if (/^[WM]DEF$/.test(k) && !defShown(name, k, b)) return; if (v == null || (!(read && x[k] != null) && (!v || full))) return;
      var line = el("div", "gt-l"); line.appendChild(document.createTextNode(t[1] + ": +" + v)); any = true;
      if (read && x[k] == null) { line.className += " gt-dim"; line.appendChild(el("span", "gt-dim", " (base, not read)")); }
      var bv = read && x[k] != null ? (x[k + "_b"] != null ? x[k + "_b"] : baseRef(name, k)) : null;
      // owner rule (Dec 22 2026): a stat reads as its value and its difference from the base, "+132 (+2)"
      var t2 = bv != null && bv !== v ? diffTone(name, k, v, slotsUsed(name, l)) : null;
      var tn = bv != null && bv !== v ? { d: v - bv, c: t2 && (t2.d > 0) === (v > bv) ? t2.c : v < bv ? "down" : "" } : null;
      if (tn) line.appendChild(el("span", { up: "gt-up", down: "gt-dn", scr: "gt-scr" }[tn.c] || "", " (" + (tn.d > 0 ? "+" : "\u2212") + Math.abs(tn.d) + ")"));
      box.appendChild(line);
    });
    if (b.KB) { box.appendChild(el("div", "gt-l", "Knockback Chance: " + b.KB + "%")); any = true; }
    if (x && x.SUCCESS != null) { box.appendChild(el("div", "gt-l", "Success rate: " + x.SUCCESS + "%")); any = true; }
    // upgrades left only when this copy's popup showed them: a scrolled copy has fewer than the base, and the base
    // number in its place would make a used item look clean
    // armour gains attack only from scrolls, 3 at most per success: +6 ATT gloves have used at least 2 slots
    // Cycle 6 (thread 04): the old rule "armour gains at most 3 attack per scroll" called legitimate copies impossible
    // (glove Chaos +4 ATT, glove MATT +4/+6/+8). The scroll check now comes from the equipment registry when the
    // equipment view has loaded it; without it only a slot count above the item's own is flagged.
    var minUsed = 0, regOdd = read && window.FMEQ && window.FMEQ.odd ? window.FMEQ.odd(name, l) : "";
    if (read && x.SLOTS != null) {
      var sl = el("div", "gt-l", "Remaining Enhancements: " + x.SLOTS);
      if (b.SLOTS && (x.SLOTS > b.SLOTS || regOdd)) { sl.appendChild(el("span", "gt-dn", " (doesn't add up, check it in game)")); }
      box.appendChild(sl);
    }
    else if (read && b.SLOTS) box.appendChild(el("div", "gt-l gt-dim", "Remaining Enhancements: not read. " + (minUsed ? "" : b.SLOTS + " when clean.")));
    else if (b.SLOTS != null) box.appendChild(el("div", "gt-l", "Remaining Enhancements: " + b.SLOTS));
    var slots = read ? x.SLOTS : b.SLOTS;
    if (!any && slots == null) box.appendChild(el("div", "gt-l gt-dim", "No stats"));
    if (l && l.s) {
      var f = el("div", "gt-foot");
      var pl = el("div"); pl.appendChild(sellerEl(l)); pl.appendChild(document.createTextNode(" · ")); pl.appendChild(money(l.u)); pl.appendChild(document.createTextNode(l.q > 1 ? " each" : "")); f.appendChild(pl);
      var w = l.chat ? (l.mg ? megaWord(l) + (l.c ? " from CH " + l.c : "") : "trade chat") : where(l); f.appendChild(el("div", null, (w ? w + " · " : "") + (l.so ? "sold " : "seen ") + ago(pubT(l)) + (l.stream ? " · on " + l.who + "'s stream" : "")));
      var spl = read ? scrollSplit(name, l) : null;
      // passed is null when no read stat could be explained at all (Blue Moon, Dec 20 2026: a script error on hover)
      // owner rule (Dec 22 2026): no natural roll / scroll breakdown anywhere visitors see it, so the popup no longer
      // says how many scrolls passed or which part of a stat is the drop's own roll; the split still prices copies
      if (spl && !spl.ok) f.appendChild(el("div", "gt-dn", "These stats don't add up for any mix of scrolls, so the read is kept out of roll prices."));
      f.appendChild(el("div", "gt-dim", read ? "Stats read from this copy's popup in game" : "Not hovered in game yet: these are the item's base stats"));
      box.appendChild(f);
    }
    return box;
  }
  function gtipEl() { var t = $("gtip"); if (!t) { t = el("div", "gtip"); t.id = "gtip"; t.setAttribute("role", "tooltip"); t.hidden = true; document.body.appendChild(t); } return t; }
  function gtipShow(node, cx, cy) {
    var info = TIPL && TIPL.get(node); if (!info) return;
    if (info.full === "pic" && gameTip.noimg[info.l.x._img]) { if (GTIP_ON) gtipHide(); return; }   // only its picture is sure, and that didn't come
    var t = gtipEl(); if (GTIP_ON !== node) { t.textContent = ""; t.appendChild(gameTip(info.l, info.n, info.full)); GTIP_ON = node; }
    t.hidden = false; gtipMove(cx, cy);
  }
  function gtipMove(cx, cy) {
    gtipMove.x = cx; gtipMove.y = cy;
    var t = $("gtip"); if (!t || t.hidden) return;
    var w = t.offsetWidth, h = t.offsetHeight, x = cx + 18, y = cy + 14;
    if (x + w > window.innerWidth - 6) x = Math.max(6, cx - w - 14);
    if (y + h > window.innerHeight - 6) y = Math.max(6, window.innerHeight - h - 6);
    t.style.transform = "translate(" + Math.round(x) + "px," + Math.round(y) + "px)";
  }
  function gtipHide() { var t = $("gtip"); if (t) t.hidden = true; GTIP_ON = null; }
  function tipNode(n) { for (var k = 0; n && k < 6; k++, n = n.parentNode) { if (n.classList && (n.classList.contains("pin") || n.classList.contains("pinpop") || n.classList.contains("lact") || n.classList.contains("b2-rep"))) return null; if (n.classList && n.classList.contains("gtipable")) return n; } return null; }   // the map pin has its own popup
  (function () {
    if (!TIPL) return;
    var raf = 0, lx = 0, ly = 0, touch = false;
    document.addEventListener("pointerover", function (e) { if (e.pointerType !== "mouse") return; var n = tipNode(e.target); if (n) gtipShow(n, e.clientX, e.clientY); else if (GTIP_ON) gtipHide(); });
    document.addEventListener("pointermove", function (e) { if (e.pointerType !== "mouse" || !GTIP_ON) return; lx = e.clientX; ly = e.clientY; if (!raf) raf = requestAnimationFrame(function () { raf = 0; gtipMove(lx, ly); }); }, { passive: true });
    document.addEventListener("pointerdown", function (e) { touch = e.pointerType !== "mouse"; });
    // phones: a tap on a listing shows its popup under the finger; a tap anywhere else puts it away
    document.addEventListener("click", function (e) {
      if (!touch) return; var n = tipNode(e.target);
      if (n && n !== GTIP_ON && !e.target.closest("button, a")) { var rc = n.getBoundingClientRect(); gtipShow(n, Math.min(rc.left + 20, window.innerWidth - 270), rc.bottom - 8); }
      else if (GTIP_ON) gtipHide();
    });
    window.addEventListener("scroll", function () { if (GTIP_ON && touch) gtipHide(); }, { passive: true, capture: true });
  })();
  function svgEl(t, a) { var e = document.createElementNS("http://www.w3.org/2000/svg", t); for (var k in a) e.setAttribute(k, a[k]); return e; }
  function txt(x, y, s, a) { var t = svgEl("text", Object.assign({ x: x, y: y, "font-size": "9.5", "font-weight": "800", fill: "var(--muted)", "font-family": "Inter, sans-serif" }, a || {})); t.textContent = s; return t; }
  function chartSpread(i) {
    var W = 300, Hh = 170, pad = 12, vals = i.sales.map(function (x) { return x.u; }).concat(i.asks.map(function (x) { return x.u; }));
    var lo = quant(vals, 0.03), hi = quant(vals, 0.97); if (hi <= lo) { lo = lo * 0.8; hi = hi * 1.2 + 1; }
    var X = function (v) { return pad + (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo) * (W - 2 * pad); };
    var svg = svgEl("svg", { viewBox: "0 0 " + W + " " + Hh, role: "img", "aria-label": "Spread of sale and asking prices" });
    if (i.hi > i.lo) svg.appendChild(svgEl("rect", { x: X(i.lo), y: 16, width: Math.max(2, X(i.hi) - X(i.lo)), height: 94, fill: "rgba(124,77,230,.16)", rx: 4 }));
    var bins = 36, h = new Array(bins).fill(0);
    vals.forEach(function (v) { var b = Math.min(bins - 1, Math.max(0, Math.floor((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo) * bins))); h[b]++; });
    var sm = h.map(function (_, k) { var s = 0, n = 0; for (var j = -2; j <= 2; j++) { if (h[k + j] != null) { s += h[k + j] * (3 - Math.abs(j)); n += 3 - Math.abs(j); } } return s / n; });
    var mx = Math.max.apply(null, sm) || 1;
    var d = "M" + pad + ",110 " + sm.map(function (v, k) { return "L" + (pad + (k + .5) / bins * (W - 2 * pad)).toFixed(1) + "," + (110 - v / mx * 86).toFixed(1); }).join(" ") + " L" + (W - pad) + ",110 Z";
    svg.appendChild(svgEl("path", { d: d, fill: "var(--orange)", "fill-opacity": ".16", stroke: "var(--orange-lo)", "stroke-width": "2", "stroke-linejoin": "round" }));
    svg.appendChild(svgEl("line", { x1: X(i.typ), x2: X(i.typ), y1: 12, y2: 112, stroke: "var(--ink)", "stroke-dasharray": "4 3", "stroke-width": "1.4" }));
    svg.appendChild(txt(Math.min(W - 64, Math.max(4, X(i.typ) - 30)), 10, "typical " + short(i.typ), { fill: "var(--ink)" }));
    var jit = function (k) { return ((k * 37) % 7) - 3; };
    i.sales.forEach(function (x, k) { svg.appendChild(svgEl("circle", { cx: X(x.u), cy: 126 + jit(k), r: 3.3, fill: "var(--orange)", "fill-opacity": ".75" })); });
    i.asks.forEach(function (x, k) { svg.appendChild(svgEl("circle", { cx: X(x.u), cy: 144 + jit(k), r: 3.3, fill: "none", stroke: "var(--wood)", "stroke-width": "1.4" })); });
    svg.appendChild(txt(0, 129, "sales", { "font-size": "8.5" })); svg.appendChild(txt(0, 147, "asks", { "font-size": "8.5" }));
    [lo, (lo + hi) / 2, hi].forEach(function (v, k) { svg.appendChild(txt(k === 0 ? pad : k === 1 ? W / 2 : W - pad, 166, short(v), { "text-anchor": k === 0 ? "start" : k === 1 ? "middle" : "end" })); });
    return svg;
  }
  function chartTime(i) {
    var W = 300, Hh = 180, pl = 34, pr = 50, pt = 10, pb = 22;
    var pts = i.sales.map(function (x) { return [x.t, x.u, 1]; }).concat(i.asks.map(function (x) { return [x.t, x.u, 0]; }));
    var ys = pts.map(function (p) { return p[1]; }), lo = quant(ys, .03), hi = quant(ys, .97); if (hi <= lo) { lo *= .8; hi = hi * 1.2 + 1; }
    var span = hi - lo; lo = Math.max(0, lo - span * .04); hi = hi + span * .04;
    var t0 = Math.min.apply(null, pts.map(function (p) { return p[0]; })), t1 = Math.max.apply(null, pts.map(function (p) { return p[0]; })); if (t1 - t0 < H) { t0 -= H / 2; t1 += H / 2; }
    var X = function (t) { return pl + (t - t0) / (t1 - t0) * (W - pl - pr); }, Y = function (v) { return pt + (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (Hh - pt - pb); };
    var svg = svgEl("svg", { viewBox: "0 0 " + W + " " + Hh, role: "img", "aria-label": "Prices over time" });
    [0, 1, 2, 3].forEach(function (k) { var v = lo + (hi - lo) * k / 3; svg.appendChild(svgEl("line", { x1: pl, x2: W - pr + 6, y1: Y(v), y2: Y(v), stroke: "var(--line)" })); svg.appendChild(txt(pl - 4, Y(v) + 3, short(v), { "text-anchor": "end" })); });
    if (i.hi > i.lo) { svg.appendChild(svgEl("rect", { x: pl, y: Y(i.hi), width: W - pl - pr + 6, height: Math.max(2, Y(i.lo) - Y(i.hi)), fill: "rgba(124,77,230,.15)" })); svg.appendChild(txt(W - pr + 9, (Y(i.hi) + Y(i.lo)) / 2 - 1, "typical", { fill: "var(--orange-lo)" })); svg.appendChild(txt(W - pr + 9, (Y(i.hi) + Y(i.lo)) / 2 + 9, "range", { fill: "var(--orange-lo)" })); }
    var above = 0, below = 0;
    pts.forEach(function (p) {
      if (p[1] > hi) above++; if (p[1] < lo) below++;
      svg.appendChild(p[2] ? svgEl("circle", { cx: X(p[0]), cy: Y(p[1]), r: 3, fill: "var(--orange)", "fill-opacity": ".55" }) : svgEl("circle", { cx: X(p[0]), cy: Y(p[1]), r: 3, fill: "none", stroke: "var(--wood)", "stroke-width": "1.3", "stroke-opacity": ".8" }));
    });
    if (i.daily.length >= 2) svg.appendChild(svgEl("polyline", { points: i.daily.map(function (d) { return X(Math.min(t1, Math.max(t0, d[0] + DAY / 2))).toFixed(1) + "," + Y(d[1]).toFixed(1); }).join(" "), fill: "none", stroke: "var(--orange-lo)", "stroke-width": "2.6", "stroke-linejoin": "round", "stroke-linecap": "round" }));
    if (above) svg.appendChild(txt(W - pr + 9, pt + 6, "+" + above + " above"));
    if (below) svg.appendChild(txt(W - pr + 9, Hh - pb, "+" + below + " below"));
    var multi = t1 - t0 > 1.5 * DAY;
    [t0, (t0 + t1) / 2, t1].forEach(function (t, k) { svg.appendChild(txt(k === 0 ? pl : k === 1 ? (pl + W - pr) / 2 : W - pr, Hh - 6, new Date(t).toLocaleString("en-US", multi ? { month: "short", day: "numeric" } : { hour: "numeric", minute: "2-digit" }), { "text-anchor": k === 0 ? "start" : k === 1 ? "middle" : "end" })); });
    return svg;
  }
  // Scrolls: what one success costs at each tier. A 10% scroll at 30K is about 300K per success; a 60% at 120K
  // about 200K. The cheapest way to land one is marked. Only tiers with a typical price count.
  function scrollMath(name) {
    var sp = splitTier(name); if (!sp.t || !D) return null;
    var RATE = { Lesser: 100, Intermediate: 60, Greater: 10 }, rows = [];
    ["Lesser", "Intermediate", "Greater"].forEach(function (t) { var it = D.byName[sp.b + ": " + t]; if (it && it.typ) rows.push({ t: t, p: it.typ, r: RATE[t], per: it.typ * 100 / RATE[t], it: it }); });
    if (rows.length < 2) return null;   // one tier priced: nothing to compare
    // one line: which tier lands a success for the least mesos, the others muted and clickable
    rows.sort(function (a, b) { return a.per - b.per; });
    var box = el("div", "smath"), best = rows[0];
    box.appendChild(el("span", "sml", "Cheapest per success"));
    var bw = el("b", best.t === sp.t ? "me" : "jump", best.r + "% "); bw.appendChild(money(Math.round(best.per))); if (best.t !== sp.t) { bw.title = "Open the " + best.r + "% scroll"; bw.addEventListener("click", function () { pick(best.it.item); }); } box.appendChild(bw);
    rows.slice(1).forEach(function (r) {
      var o = el("span", "smo" + (r.t === sp.t ? " me" : " jump"), r.r + "% "); o.appendChild(money(Math.round(r.per)));
      if (r.t !== sp.t) { o.title = "Open the " + r.r + "% scroll"; o.addEventListener("click", function () { pick(r.it.item); }); } box.appendChild(o);
    });
    box.appendChild(infoTip("Price divided by success rate: what one successful scroll costs on average, counting the ones that fail. A " + (rows.filter(function (r) { return r.t === sp.t; })[0] || best).r + "% takes about " + Math.round(100 / (rows.filter(function (r) { return r.t === sp.t; })[0] || best).r) + " tries per success, and every failed one still uses a slot."));
    return box;
  }


  // ---- item guide: what quests ask for this item, where it drops, how it's crafted, who sells it (data/itemguide.json)
  var GUIDE = null, guideAsked = false;
  function loadGuide() {
    if (guideAsked) return; guideAsked = true;
    afterFirst(function () { return fetch(LIVE + "data/itemguide.json?h=" + Math.floor(Date.now() / 36e5)); }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
      .then(function (j) { if (j && j.items) { GUIDE = j; GUIDE.low = {}; Object.keys(j.items).forEach(function (k) { GUIDE.low[k.toLowerCase()] = j.items[k]; }); afterPress(function () { if (state.sel) renderItem(); }); } });
  }
  function guideFor(name) {
    if (!GUIDE || !name) return null;
    return GUIDE.items[name] || GUIDE.low[String(name).toLowerCase()] || null;
  }
  function guideLink(name, n) {
    var known = (D && D.byName[name]) || dbRow(name);
    var a = el("span", known ? "gl" : null, name + (n != null ? " ×" + fmt(n) : ""));
    if (known) { a.tabIndex = 0; a.title = "Open " + name; a.addEventListener("click", function () { pick(D && D.byName[name] ? name : dbRow(name)[0]); }); }
    return a;
  }
  // quests by id, with the address of each one's guide page (same rule as tools/worldpages.py)
  var QBY = null;
  function questById(id) {
    if (!GUIDE || !GUIDE.quests) return null;
    if (!QBY) {
      QBY = {}; var seen = {}, sl = function (n) { return String(n).toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "x"; };
      GUIDE.quests.forEach(function (q) { seen[sl(q.n)] = (seen[sl(q.n)] || 0) + 1; });
      GUIDE.quests.forEach(function (q) { var x = sl(q.n); QBY[q.id] = { q: q, slug: seen[x] === 1 ? x : x + "-" + q.id }; });
    }
    return QBY[id] || null;
  }
  function npcPic(id, name) {
    var pic = el("span", "qnpc"), ini = String(name || "?").charAt(0);
    if (id != null) { var im = new Image(); im.alt = ""; im.loading = "lazy"; im.src = "https://maplestory.io/api/MCW/1/npc/" + id + "/icon"; im.onerror = function () { im.remove(); pic.textContent = ini; }; pic.appendChild(im); }
    else pic.textContent = ini;
    return pic;
  }
  // one quest as a card: the NPC who gives it, the quest name, level and town, and what it means for this item
  function questCard(id, name, tag, cls) {
    var r = questById(id), q = r && r.q, a = el("a", "qcard");
    a.href = r ? "/quest/" + r.slug + "/" : "quests.html?q=" + encodeURIComponent(name);
    a.appendChild(npcPic(q && q.gid, (q && q.g) || name));
    var t = el("span", "qtx"); t.appendChild(el("b", null, name));
    var sub = [q && q.g, q && q.lv ? "Lv " + q.lv + "+" : "", q && (q.town || q.a), q && q.rep ? "repeatable" : ""].filter(Boolean).join(" · ");
    if (sub) t.appendChild(el("small", null, sub)); a.appendChild(t);
    a.appendChild(el("span", "qtag " + cls, tag));
    return a;
  }
  // a long list shows its first few cards and a button for the rest, so prices and listings stay near the top
  function capCards(box, n, what) {
    var k = box.children; if (k.length <= n + 1) return box;
    for (var j = n; j < k.length; j++) k[j].hidden = true;
    var w = el("div", "qwrap"), b = el("button", "qall", "Show all " + k.length + " " + what); b.type = "button";
    b.addEventListener("click", function () { [].forEach.call(box.children, function (c) { c.hidden = false; }); b.remove(); });
    w.appendChild(box); w.appendChild(b); return w;
  }
  function guideBox(name) {
    var g = guideFor(name); if (!g) return null;
    var box = el("div", "guide gbox");
    var where = el("div", "gwhere"), any = false, wh = sub4("Where to get it"); where.appendChild(wh);
    var cards = el("div", "qcards"), shops = el("div", "qcards");
    if (g.g) g.g.forEach(function (x) { any = true; cards.appendChild(questCard(x[1], x[0], x[2] === "given" ? "Given" : "Reward", "rew")); });
    if (g.s) g.s.forEach(function (x) {
      any = true; var c = el("div", "qcard shop"); c.appendChild(npcPic(x[4], x[0]));
      var t = el("span", "qtx"); t.appendChild(el("b", null, x[0])); t.appendChild(el("small", null, ["NPC shop", x[1]].filter(Boolean).join(" · "))); c.appendChild(t);
      var pr = el("span", "qtag shp"); if (x[3]) pr.textContent = fmt(x[2]) + " " + x[3]; else pr.appendChild(money(x[2])); c.appendChild(pr);
      shops.appendChild(c);
    });
    if (cards.firstChild) where.appendChild(capCards(cards, 4, "quests"));
    if (shops.firstChild) where.appendChild(capCards(shops, 2, "shops"));
    // monsters: the pictures come in from dropsBox; this keeps their place so the card doesn't jump
    if (g.d && g.d.length) { any = true; var gd = el("div", "gdrops"); gd.style.minHeight = (g.d.length > 4 ? 124 : 62) + "px"; where.appendChild(gd); }
    if (g.c) {
      any = true;
      g.c.forEach(function (c) {
        var rc = el("div", "gcraft"), hd = el("div", "gct"); hd.appendChild(el("span", "gtag", "Crafted")); hd.appendChild(el("b", null, c[0] + " Lv " + c[1]));
        hd.appendChild(document.createTextNode(" makes " + fmt(c[4] || 1) + " per craft")); if (c[3]) { hd.appendChild(document.createTextNode(" · fee ")); hd.appendChild(money(c[3])); }
        rc.appendChild(hd);
        var parts = c[2].map(function (x) { return [x[0], x[1], ""]; }); if (c[5]) parts.push([c[5][0], c[5][1], "catalyst"]);
        parts.forEach(function (x) {
          var row = el("div", "gci"), id = GUIDE.ids && GUIDE.ids[x[0]];
          if (id && !NOICON[id]) { var im = new Image(); im.src = "/i/" + id + ".png"; im.alt = ""; im.loading = "lazy"; im.onerror = function () { if (/^\/i\//.test(new URL(im.src).pathname)) im.src = "https://maplestory.io/api/MCW/1/item/" + id + "/icon"; else im.remove(); }; row.appendChild(im); }
          row.appendChild(guideLink(x[0])); if (x[2]) row.appendChild(el("small", null, " " + x[2])); row.appendChild(el("em", null, "×" + fmt(x[1]))); rc.appendChild(row);
        });
        where.appendChild(rc);
      });
    }
    if (g.r) { any = true; g.r.forEach(function (x) { where.appendChild(el("div", "rc", "From " + x[0] + (x[1] != null ? " (" + x[1] + "%)" : "") + (x[2] ? " · during " + x[2] : ""))); }); }
    if (!any && g.t) { any = true; where.appendChild(el("div", "rc", "Found during the quest. In game: \u201c" + g.t + "\u201d")); }
    if (any) box.appendChild(where);
    if (g.q) {
      var tot = g.q.reduce(function (a, q) { return a + q[2]; }, 0);
      var used = el("div", "gused"), h = sub4(); h.appendChild(document.createTextNode("Used in quests")); if (g.q.length > 1) h.appendChild(el("small", null, fmt(tot) + " in all")); used.appendChild(h);
      var uc = el("div", "qcards"); g.q.forEach(function (q) { uc.appendChild(questCard(q[7], q[0], "Needs ×" + fmt(q[2]), "need")); }); used.appendChild(capCards(uc, 4, "quests"));
      box.appendChild(used);
    }
    if (g.u) box.appendChild(el("p", "gnote", "Used in " + g.u + " crafting recipe" + (g.u === 1 ? "" : "s") + "."));
    if (!box.firstChild) return null;
    var src = el("p", "src"); src.appendChild(document.createTextNode("Sources: game data and the "));
    var wl = el("a", null, "MapleStory Classic Wiki"); wl.href = "https://mapleclassic.wiki/wiki/" + encodeURIComponent(String(name).replace(/ /g, "_")); wl.target = "_blank"; wl.rel = "noopener"; src.appendChild(wl);
    src.appendChild(document.createTextNode(" (CC BY-NC-SA 4.0)"));
    box.appendChild(src);
    return box;
  }
  // the window width, read once before a card render writes anything: each read after a write made the browser lay out
  // the half-built card on the spot (three times per open on a phone)
  var RIW = 0;
  function cardW() { return RIW || window.innerWidth; }
  // A redraw (a fresh scan coming in, a box picked) keeps the card, Where to buy and Recent sales scrolled where the
  // visitor had them, so the list doesn't jump while they read it (Nov 30 2026)
  var TURNS = 0; window.addEventListener("resize", function () { TURNS++; });   // how often the window changed its size
  function renderItem(w) {
    RIW = w || window.innerWidth;
    var ip = $("ip"), keep = [];
    if (ip && state.sel && (cardOpen() || CARD)) {   // closed, there is no place to keep, and looking for one lays the whole page out
      for (var e = ip; e && e !== document.body; e = e.parentElement) if (e.scrollTop > 0) keep.push([e, e.scrollTop]);
      [":scope > .lbuy", ".salesw .list"].forEach(function (q) { var x = ip.querySelector(q); if (x && x.scrollTop > 0) keep.push([q, x.scrollTop]); });
    }
    var was = ip && ip.dataset.item;
    // the window is drawn again on a press and on every live update: a keyboard stays on the button it was on
    var fo = document.activeElement, fk = fo && fo.dataset && fo.dataset.fk && $("side").contains(fo) ? fo.dataset.fk : "";
    // a button without a key of its own is known by its words; an open map keeps the shop it belongs to
    var side = $("side"), twin = function (o) { var w = o.getAttribute("aria-label") || o.textContent, k = o.classList[0]; return Array.prototype.find.call(side.getElementsByTagName(o.tagName), function (x) { return (!k || x.classList.contains(k)) && (x.getAttribute("aria-label") || x.textContent) === w; }); };
    var fw = !fk && fo && fo !== document.body && side.contains(fo) && /^(BUTTON|A|SUMMARY)$/.test(fo.tagName), pb = PINPOP && PINPOP._b && side.contains(PINPOP._b) ? PINPOP._b : null;
    var bar = side.querySelector(".wtitle"), named = !!bar && bar.classList.contains("named");
    // new prices draw the card again: a wrong-price report being written stays open, with its words and the cursor
    var rep = ip && was && was === state.sel && ip.querySelector(".wrongf"), at = rep && rep.contains(fo) ? fo : null, cut = at && at.selectionStart;
    // so does a Max price being typed: taking its box off the page would count as having finished typing
    var mx = fo && fo.id === "b2-max" && side.contains(fo) ? fo : null, mr = mx && mx.closest(".eqb1"), mc = mr && mr.onchange, ms = mx && [mx.selectionStart, mx.selectionEnd];
    if (mr) { mr.onchange = null; mx.blur(); }
    REFOC = true; try { renderItem1(); } finally { RIW = 0; REFOC = false; }
    if (mr) { mr.onchange = mc; if (mx.isConnected) { REFOC = true; mx.focus({ preventScroll: true }); REFOC = false; mx.setSelectionRange(ms[0], ms[1]); } }
    if (rep) { var rb = ip.querySelector(".wrongl"), rf = rb && rb.closest(".ifoot"); if (rf) { rf.parentNode.insertBefore(rep, rf); if (at) { REFOC = true; at.focus({ preventScroll: true }); REFOC = false; if (cut != null) at.setSelectionRange(cut, cut); } } }
    if (was === state.sel) {
      if (named && bar.querySelector(".nbar")) bar.classList.add("named");   // scrolled down, the bar keeps the item's name instead of changing twice
      if (pb && PINPOP && !document.contains(pb)) { var pn = twin(pb); if (pn) { PINPOP._b = pn; pn.setAttribute("aria-expanded", "true"); } else closePin(); }
      if ((fk || fw) && !document.contains(fo)) { var fn = fk ? side.querySelector('[data-fk="' + fk + '"]') : twin(fo); if (fn) { REFOC = true; fn.focus({ preventScroll: true }); REFOC = false; } }
    }
    if (ip && was && was === state.sel) keep.forEach(function (k) { var x = typeof k[0] === "string" ? ip.querySelector(k[0]) : k[0]; if (x) x.scrollTop = k[1]; });
    if (ip) ip.dataset.item = state.sel || "";
  }
  function renderItem1() {
    var r = $("ipr"); if (r) { r.textContent = ""; r.hidden = true; }
    $("ip").classList.remove("lclosed"); if ($("ipr")) $("ipr").classList.remove("lclosed");
    renderItem0();
    loadGuide();
    var gb = state.sel && guideBox(state.sel); if (gb) $("ip").appendChild(gb);
    // the B1 equipment card lays itself out (its shops sit beside the table on wide screens): the price chart and the
    // guide go underneath it, and the old card's ordering, folds and two-column split are not applied
    if ($("ip").querySelector(":scope > .eqb1")) { var bch = state.sel && D && D.byName && D.byName[state.sel] && !D.preview && bigChart(D.byName[state.sel]); if (bch) $("ip").insertBefore(bch, $("ip").querySelector(":scope > .eqb1").nextSibling); credit(); return; }
    if (cardW() <= 1180 && !$("ip").querySelector(":scope > .wtb")) { var pch = state.sel && D && D.byName && D.byName[state.sel] && !D.preview && bigChart(D.byName[state.sel]); if (pch) $("ip").appendChild(pch); }
    if ($("ip").querySelector(":scope > .wtb")) cardV2($("ip"));
    else { orderCard($("ip")); foldLists($("ip")); foldStats($("ip")); splitCard(); }
    credit();
  }
  // phones and tablets: Price by stat starts folded so Where to buy is a short scroll away; one tap opens it, and it
  // stays open for that item. A search for a roll ("wg 3 att") opens it on its own.
  var STATOPEN = "";
  // equips with a price ladder: Price by stat and the listings start folded at every width, and stay open once opened
  // (remembered in this browser for every item)
  var OPENS = loadLS("fm-open", {}) || {};
  function ladItem() { var i = state.sel && D && D.byName && D.byName[state.sel]; return !!(i && i.equip && ladderOf(i)); }
  function foldStats(ip) {
    var lad = ladItem();
    if (!ip || (cardW() > 1180 && !lad)) return;
    ip.querySelectorAll(":scope > .rollbox, :scope > .pbs").forEach(function (box) {
      var h = box.querySelector(":scope > h4"); if (!h) return;
      var open = STATOPEN === state.sel || (lad && !!OPENS.stats);
      box.classList.add("fold"); box.classList.toggle("open", open);
      h.setAttribute("role", "button"); h.tabIndex = 0; h.setAttribute("aria-expanded", open);
      if (!h.querySelector(".fhint")) { var hint = el("span", "fhint", open ? "Hide" : lad && cardW() > 1180 ? "Open" : "Tap to open"); h.insertBefore(hint, h.querySelector(".inf")); h.appendChild(el("span", "fchev")); }
      var go = function (e) {
        if (e.target.closest(".inf")) return; if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return; e.preventDefault();
        var now = !box.classList.contains("open"); STATOPEN = now ? state.sel : ""; if (lad) { OPENS.stats = now ? 1 : 0; saveLS("fm-open", OPENS); }
        document.querySelectorAll("#ip > .fold, #ipr > .fold").forEach(function (b) { b.classList.toggle("open", now); var hh = b.querySelector(":scope > h4"); hh.setAttribute("aria-expanded", now); var fh = hh.querySelector(".fhint"); if (fh) fh.textContent = now ? "Hide" : lad && window.innerWidth > 1180 ? "Open" : "Tap to open"; });
      };
      h.addEventListener("click", go); h.addEventListener("keydown", go);
    });
  }
  // Where to buy and the full sales list behind one bar, open by default; closing it is remembered in this browser.
  // The list scrolls inside its own box, so the card never runs on past it
  function foldLists(ip) {
    var i = D && D.byName && D.byName[state.sel]; if (!i || !ip.querySelector(":scope > .ltabs") || ip.querySelector(":scope > .lfold")) return;
    var open = OPENS.lists !== 0, n = ip.querySelector(":scope > .ltabs em"), b = el("button", "lfold"); b.type = "button";   // open unless this browser closed it
    b.appendChild(el("span", null, "Where to buy and all sales")); b.appendChild(el("span", "fhint", open ? "Hide" : "Open")); b.appendChild(el("span", "fchev"));
    b.setAttribute("aria-expanded", open);
    ip.classList.toggle("lclosed", !open);
    b.addEventListener("click", function () { OPENS.lists = open ? 0 : 1; saveLS("fm-open", OPENS); renderItem(); });
    var lt = ip.querySelector(":scope > .ltabs"); ip.insertBefore(b, lt || null);
  }
  // the card's reading order. Buying comes first: Where to buy and all sales, how to get it, the buttons. Then what it's
  // worth: the header, the chart, price by grade and the rest. On wide screens buying is the left column and the
  // worth side the right (splitCard); on phones it is one column, header, lists, chart and grades, then the rest.
  // Anything without a place stays right after the part it was added next to.
  var CARDORDER = [["ih", 0], ["eqv", 0.04], ["big", 0.05], ["tline", 0.06], ["lfold", 0.2], ["ltabs", 0.3], ["bsort", 0.4], ["list", 0.5], ["bchartw", 0.6], ["rollmiss", 2], ["gladder", 2.5], ["mvs", 5], ["stats", 6], ["smath", 7], ["panelbtns", 8], ["guide", 9], ["drops", 9.5], ["rollbox", 10], ["pbs", 11], ["bids", 12], ["ifoot", 20]];
  var BUYSIDE = ["ih", "eqv", "big", "tline", "lfold", "ltabs", "bsort", "list", "guide", "drops", "panelbtns", "mkt"];
  function orderCard(ip) {
    if (!ip || !state.sel) return;
    var last = -1, kids = [].slice.call(ip.children).map(function (k, ix) {
      var r = null; for (var j = 0; j < CARDORDER.length && r == null; j++) if (k.classList.contains(CARDORDER[j][0])) r = CARDORDER[j][1];
      if (r == null) r = last + 0.01; last = r; return [r, ix, k];
    });
    kids.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; }).forEach(function (x) { ip.appendChild(x[2]); });
  }
  // wide screens: buying on the left (Where to buy and all sales, Where to get it, the buttons); the header, chart,
  // price by grade and everything else on the right, in the card's reading order
  function isBuy(k) { return BUYSIDE.some(function (c) { return k.classList.contains(c); }); }
  function splitCard() {
    var r = $("ipr"), ip = $("ip"); if (!r || !ip || cardW() <= 1180 || !state.sel) return;
    var i = D && D.byName && D.byName[state.sel];
    var kids = [].slice.call(ip.children); if (!kids.some(isBuy)) return;
    var ch = i && !D.preview && bigChart(i), at = 0;
    kids.forEach(function (k) { if (isBuy(k)) return; r.appendChild(k); });
    if (ch) r.insertBefore(ch, r.firstChild);
    // left, top to bottom: the item and its price (people read left to right, top down), then where to buy it
    var order = ["ih", "big", "tline", "lfold", "ltabs", "bsort", "list", "mkt", "guide", "drops", "panelbtns"];
    [].slice.call(ip.children).map(function (k, ix) { var o = order.findIndex(function (c) { return k.classList.contains(c); }); return [o < 0 ? 99 : o, ix, k]; })
      .sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; }).forEach(function (x) { ip.appendChild(x[2]); });
    r.hidden = false;
  }
  // the card, listings first (owner's pick, Nov 28 2026, option A): the item and a few numbers, Where to buy, then
  // Recent sales, Price history and More stats as folds underneath. Everything else the card makes (grades, rolls,
  // scroll math, buyers in chat, the buttons, other ways to get it) goes in More stats, in its usual order.
  var V2TOP = ["ih", "mixwhy", "eqv", "pbstat", "pbstack", "wtb", "lhead", "lbuy", "minebox", "salesw", "mkt", "panelbtns"], V2HIST = ["big", "tline", "mvs"];
  function cardV2(ip) {
    var i = D && D.byName && D.byName[state.sel];
    var kids = [].slice.call(ip.children), has = function (k, list) { return list.some(function (c) { return k.classList.contains(c); }); };
    var top = V2TOP.map(function (c) { return kids.filter(function (k) { return k.classList.contains(c); }); }).reduce(function (a, b) { return a.concat(b); }, []);
    var hist = kids.filter(function (k) { return has(k, V2HIST); });
    var hs0 = kids.filter(function (k) { return k.classList.contains("hstat"); })[0];
    var rest = kids.filter(function (k) { return top.indexOf(k) < 0 && hist.indexOf(k) < 0 && k !== hs0; });
    ip.textContent = ""; top.forEach(function (k) { ip.appendChild(k); });
    // the few numbers sit in the header, right of the item's name (they wrap under it on a phone)
    var ih0 = ip.querySelector(":scope > .ih");
    if (ih0 && hs0) { ih0.classList.add("ihv2"); ih0.appendChild(hs0); }
    var ph = foldBox("histw", "Price history", i && i.mv[1] != null ? "3 days " + (i.mv[1] > 0 ? "▲ " : i.mv[1] < 0 ? "▼ " : "") + Math.abs(Math.round(i.mv[1] * 100)) + "%" : "", "hist");
    if (ph.open) { var ch = i && !D.preview && bigChart(i); if (ch) ph.body.appendChild(ch); hist.forEach(function (k) { ph.body.appendChild(k); }); if (!ch && !hist.length) ph.body.appendChild(el("p", "note", i && i.mix ? "No chart: a price could be for one arrow or for a whole bundle." : "Not enough sales yet for a chart.")); }
    if (i && ITEMPAGES[i.item] && idOf(i.item)) { var fl = el("a", "fullh", i.mix ? "Quests, drops and crafting →" : "Full price history, quests and drops →"); fl.href = "/item/" + itemSlug(i.item) + "/"; ph.box.querySelector(".cfb").after(fl); }
    ip.appendChild(ph.box);
    if (rest.length) {
      var ms = foldBox("morew", "More stats", "grades, drops, buyers in chat", "more");
      if (ms.open) rest.forEach(function (k) { ms.body.appendChild(k); });
      ip.appendChild(ms.box);
    }
  }
  // the maplestory.io credit sits at the very bottom of the card, out of the way; the card's top carries our name
  function credit() {
    var c = $("icred"); if (!c) return; c.textContent = "";
    var n = state.sel, id = n && idOf(n) || (n && dbRow(n) && dbRow(n)[1]);
    if (!n) return;
    c.appendChild(document.createTextNode("Prices: Club FM scans"));
    if (id) { c.appendChild(document.createTextNode(" · Item data from ")); var a = el("a", null, "maplestory.io"); a.href = IO + id; a.target = "_blank"; a.rel = "noopener"; c.appendChild(a); }
  }
  // runs f once the next picture is on the screen; at once when nobody is looking
  function onceShown(f) { if (document.hidden) f(); else requestAnimationFrame(function () { setTimeout(f, 0); }); }
  // How wide the item's box is, as the browser last reported it. Asking the page itself while the item is being drawn
  // makes it lay out the half-drawn item first (Dec 27 2026); a chart drawn for another width draws itself again.
  var IPW = -1;
  if (window.ResizeObserver && $("ip")) new ResizeObserver(function () { IPW = $("ip").clientWidth; }).observe($("ip"));
  function ipWide() { return IPW < 0 ? $("ip") && $("ip").clientWidth : IPW; }
  // Hourly sales of the last 7 days for equips (data/hourly-<world>.json, tools/hourly.py): the middle sale of each hour
  // and a line that is the middle of the 24 hours around it, from the copies the headline rests on. Fetched when the first
  // equip card opens, never with the page; without it the chart is drawn from the board's own sales, as before.
  var HOURS = {}, hoursAt = {};   // one file per world: the page changes world without loading again
  function hoursLoad(i) {
    var w = WORLD;
    if (!i.equip || Date.now() - (hoursAt[w] || 0) < H) return;
    hoursAt[w] = Date.now();
    fetch(LIVE + "data/hourly-" + w.toLowerCase() + ".json?h=" + Math.floor(hoursAt[w] / H)).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || j.world !== w || !j.items || typeof j.from !== "number" || typeof j.to !== "number" || !(j.to > j.from) || j.to - j.from > 8 * DAY) return;
      HOURS[w] = j; if (w !== WORLD) return;
      var n = state.sel && D && D.byName && D.byName[state.sel]; if (n && hoursOf(n)) redrawChart(n);
    }).catch(function () {});
  }
  // an item's hours as [time, middle sale, line, starts a new stretch]; none when the file is over 6 hours old, the entry
  // is damaged, or the item is priced from asks or from other copies than the file was made for
  function hoursOf(i) {
    var f = HOURS[WORLD], h = f && i.equip && !askPriced(i) && Date.now() - f.to < 6 * H && Object.prototype.hasOwnProperty.call(f.items, i.item) && f.items[i.item];
    if (!h || h.c !== i.lineBasis) return null;
    var list = function (v, least) { return Array.isArray(v) && v.every(function (x) { return typeof x === "number" && x >= least; }); };
    if (!list(h.h, 0) || !list(h.m, 1) || !list(h.l, 0) || !list(h.b, 0) || !h.h.length || h.m.length !== h.h.length || h.l.length !== h.h.length) return null;
    if (h.h.reduce(function (a, b) { return a + b; }, 0) * H >= f.to - f.from) return null;   // every hour lies inside the week
    var t = f.from;
    return h.h.map(function (g, k) { t += g * H; return [t + H / 2, h.m[k], h.l[k], h.b.indexOf(k) >= 0]; });
  }
  // the card's price chart: every sale and asking price we saw, with the daily typical price as a line
  function bigChart(i, wide) {
    if (i.mix) return null;
    hoursLoad(i);
    var hrs = hoursOf(i);
    // An equip's line is on the headline's copies (clean ones when the headline is Clean).
    // Copies off that line stay on the chart as faint dots, and the scale follows the line's own copies, so a few
    // scrolled copies at 300x the clean price no longer flatten the line at the bottom.
    var offOf = function (x) { return !!x.ol; };
    var pts = (i.sales || []).map(function (x) { return [x.t, x.u, 1, offOf(x)]; }).concat((i.asks || []).map(function (x) { return [x.t, x.u, 0, offOf(x)]; }));
    var dl = (i.daily || []).filter(function (d) { return d && d[1] > 0; });
    if (hrs) { pts = hrs.map(function (p) { return [p[0], p[1], 1, false]; }); dl = []; }
    if (pts.length < 3 && dl.length < 2) return null;
    if (pts.length < 3) pts = [];
    // drawn at the width it gets on a phone: a 560 wide picture made smaller left its price numbers 5 px high (Dec 23 2026)
    // 46: what the item's box and the chart's own frame leave free at their sides. From 552 on it stays 560, as the check
    // below would leave it
    var room = Math.round(wide || (ipWide() || 606) - 46), W = room < (wide ? 560 : 552) ? Math.max(220, room) : 560, small = W < 560 ? { "font-size": "11.5" } : {}, Hh = 210, pl = W < 560 ? 52 : 46, pr = 14, pt = 12, pb = 24;
    var onPts = pts.filter(function (p) { return !p[3]; }), offN = pts.length - onPts.length;
    var onSold = onPts.filter(function (p) { return p[2]; });
    var ys = (offN && onSold.length >= 3 ? onSold : onPts.length >= 3 ? onPts : pts).map(function (p) { return p[1]; }).concat(dl.map(function (d) { return d[1]; }));
    var lo = quant(ys, .03), hi = quant(ys, .97); if (hi <= lo) { lo *= .8; hi = hi * 1.2 + 1; }
    var span = hi - lo; lo = Math.max(0, lo - span * .06); hi = hi + span * .06;
    var ts = pts.map(function (p) { return p[0]; }).concat(dl.map(function (d) { return d[0] + DAY / 2; }));
    var t0 = Math.min.apply(null, ts), t1 = Math.max.apply(null, ts); if (t1 - t0 < H) { t0 -= H / 2; t1 += H / 2; }
    if (hrs) { t0 = HOURS[WORLD].from; t1 = HOURS[WORLD].to; }
    var X = function (t) { return pl + (t - t0) / (t1 - t0) * (W - pl - pr); }, Y = function (v) { return pt + (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (Hh - pt - pb); };
    var svg = svgEl("svg", { viewBox: "0 0 " + W + " " + Hh, role: "img", "aria-label": "Prices over time", "class": "bchart" });
    [0, 1, 2, 3].forEach(function (k) { var v = lo + (hi - lo) * k / 3; svg.appendChild(svgEl("line", { x1: pl, x2: W - pr, y1: Y(v), y2: Y(v), stroke: "var(--line)" })); svg.appendChild(txt(pl - 5, Y(v) + 4, short(v), Object.assign({ "text-anchor": "end" }, small))); });
    if (i.hi > i.lo) svg.appendChild(svgEl("rect", { x: pl, y: Y(i.hi), width: W - pl - pr, height: Math.max(2, Y(i.lo) - Y(i.hi)), fill: "rgba(124,77,230,.13)" }));
    var offAbove = 0, offBelow = 0, faint = [];
    // one dot for each listing and sale, often hundreds, far down the card. A tap doesn't wait for them: they are filled in
    // right after the card is on the screen, in their own layer under the lines. A card that is already open gets them at
    // once, or they would blink. The chart's size doesn't depend on them.
    var dots = svgEl("g", { "class": "bdots" }); svg.appendChild(dots);
    pts.forEach(function (p) { if (!p[3]) return; if (p[1] > hi) { offAbove++; return; } if (p[1] < lo) { offBelow++; return; } faint.push(p); });
    pts = onPts.length >= 3 || offN === 0 ? onPts : pts.filter(function (p) { return !p[3]; });
    var dot = function (x, y, sold) { return sold ? svgEl("circle", { cx: x, cy: y, r: 3.2, fill: "var(--orange)", "fill-opacity": ".6" }) : svgEl("circle", { cx: x, cy: y, r: 3.2, fill: "none", stroke: i.equip ? "var(--ask)" : "var(--wood)", "stroke-width": "1.3", "stroke-opacity": ".8" }); };
    // an ask far over the scale is counted, not pinned to the top edge where it would look like a price
    if (hrs) pts = pts.filter(function (p) { if (p[1] > hi) offAbove++; if (p[1] < lo) offBelow++; return p[1] <= hi && p[1] >= lo; });
    else if (i.equip) pts = pts.filter(function (p) { if (p[2] || p[1] <= hi) return true; offAbove++; return false; }).sort(function (a, b) { return a[2] - b[2]; });   // sales drawn over asks
    var fill = function () {
      faint.forEach(function (p) { dots.appendChild(svgEl("circle", { cx: X(p[0]), cy: Y(p[1]), r: 2.8, fill: p[2] ? "var(--muted)" : "none", stroke: "var(--muted)", "stroke-width": "1.2", "fill-opacity": ".45", "stroke-opacity": ".6" })); });
      pts.forEach(function (p) { dots.appendChild(dot(X(p[0]), Y(p[1]), p[2])); });
    };
    if (DOTSLATER) onceShown(function () { if (document.hidden || svg.isConnected) fill(); }); else fill();
    if (hrs) {
      var seg = [], stroke = function () { if (seg.length > 1) svg.appendChild(svgEl("polyline", { points: seg.join(" "), fill: "none", stroke: "var(--orange-lo)", "stroke-width": "2.4", "stroke-linejoin": "round", "stroke-linecap": "round" })); seg = []; };
      hrs.forEach(function (p) { if (p[3] || !p[2]) stroke(); if (p[2]) seg.push(X(p[0]).toFixed(1) + "," + Y(p[2]).toFixed(1)); }); stroke();
    }
    if (dl.length >= 2) svg.appendChild(svgEl("polyline", { points: dl.map(function (d) { return X(Math.min(t1, Math.max(t0, d[0] + DAY / 2))).toFixed(1) + "," + Y(d[1]).toFixed(1); }).join(" "), fill: "none", stroke: "var(--orange-lo)", "stroke-width": "2.4", "stroke-linejoin": "round", "stroke-linecap": "round" }));
    // equips with a ladder: the Clean grade's daily middle (green) and the grade picked on the card (blue), so the
    // chart reads the same way as the buttons
    var LC = i.equip ? ladderOf(i) : null, glines = [];
    if (LC && LC.top && !askPriced(i)) {   // two sales of one grade are no trend either
      var gv = LC.views[LADSTAT[i.item] && LC.views[LADSTAT[i.item]] ? LADSTAT[i.item] : LC.pick] || [], gsel = LADSEL[i.item + "|" + (LADSTAT[i.item] || LC.pick)];
      var gc = gv.filter(function (g) { return /^Clean( \d+ (M?ATT))?$/.test(g.name) && g.basis === "sold"; }).sort(function (a, b) { return b.use.length - a.use.length; })[0] || LC.top;
      var gs = gv.filter(function (g) { return g.id === gsel; })[0];
      [[i.lineBasis === "clean" || hrs ? null : gc, "#1f9d55"], [gs && gs !== gc ? gs : null, "#2f6fe0"]].forEach(function (pair) {
        var g = pair[0]; if (!g || !g.use || g.use.length < 2) return;
        var by = {}; g.use.forEach(function (l) { var d = new Date(l.t).toDateString(); (by[d] || (by[d] = [])).push(l.u); });
        var line = Object.keys(by).map(function (d) { return [Date.parse(d), median(by[d])]; }).sort(function (a, b) { return a[0] - b[0]; });
        if (line.length >= 2) { svg.appendChild(svgEl("polyline", { points: line.map(function (d) { return X(Math.min(t1, Math.max(t0, d[0] + DAY / 2))).toFixed(1) + "," + Y(d[1]).toFixed(1); }).join(" "), fill: "none", stroke: pair[1], "stroke-width": "2.4", "stroke-linejoin": "round", "stroke-linecap": "round" })); glines.push([g.name, pair[1]]); }
        else if (line.length === 1) { svg.appendChild(svgEl("circle", { cx: X(line[0][0] + DAY / 2), cy: Y(line[0][1]), r: 5, fill: pair[1] })); glines.push([g.name, pair[1]]); }
      });
    }
    var multi = t1 - t0 > 1.5 * DAY;
    if (hrs) for (var d0 = new Date(t0); ;) {   // a rule at each midnight and the date under the middle of its day, on a phone under every other day
      d0.setHours(24, 0, 0, 0); if (+d0 >= t1) break;
      var d1 = new Date(+d0); d1.setHours(24, 0, 0, 0); d1 = Math.min(t1, +d1);
      svg.appendChild(svgEl("line", { x1: X(+d0), x2: X(+d0), y1: pt, y2: Hh - pb, stroke: "var(--line)", "stroke-dasharray": "2 4" }));
      if (d1 - d0 > DAY / 2 && (W >= 560 || Math.floor((t1 - d0) / DAY) % 2 === 0)) svg.appendChild(txt((X(+d0) + X(d1)) / 2, Hh - 6, d0.toLocaleString("en-US", { month: "short", day: "numeric" }), Object.assign({ "text-anchor": "middle" }, small)));
    }
    else [t0, (t0 + t1) / 2, t1].forEach(function (t, k) { svg.appendChild(txt(k === 0 ? pl : k === 1 ? (pl + W - pr) / 2 : W - pr, Hh - 6, new Date(t).toLocaleString("en-US", multi ? { month: "short", day: "numeric" } : { hour: "numeric", minute: "2-digit" }), Object.assign({ "text-anchor": k === 0 ? "start" : k === 1 ? "middle" : "end" }, small))); });
    var box = el("div", "subw bchartw"), hd = sub4(); hd.appendChild(document.createTextNode("Price over time"));
    var sm0 = el("small", null, hrs ? "Dots: middle " + (i.lineBasis === "clean" ? "clean " : "") + "sale each hour · line: middle of 24 hours" : i.lineBasis === "clean" ? "Line: clean copies sold" + (offN ? " · faint: other copies" : "") :
      i.lineBasis === "usual" ? "Line: sales, scrolled and rolled copies left out" + (offN ? " (faint)" : "") :
      askPriced(i) ? "Too few recent sales for a line" : i.equip && dl.length >= 2 ? "Line: middle sale by day" :
      askTyp(i) ? (pts.length ? "dots: sales and asks · line: middle of both by day" : "middle of sales and asks by day") :
      pts.length ? "dots: sales and asks · line: typical by day" : "typical price by day");
    if (offAbove) sm0.appendChild(document.createTextNode(" · " + offAbove + " more above"));
    if (hrs && offBelow) sm0.appendChild(document.createTextNode(" · " + offBelow + " more below"));
    if (i.equip && pts.length && !hrs) {   // which dots are sales and which are asks, drawn as on the chart
      var ck = el("span", "ckey"), mark = function (sold) { var m = svgEl("svg", { viewBox: "0 0 10 10", "aria-hidden": "true" }); m.appendChild(dot(5, 5, sold)); return m; };
      ck.appendChild(mark(1)); ck.appendChild(document.createTextNode("sold")); ck.appendChild(mark(0)); ck.appendChild(document.createTextNode("asking")); sm0.appendChild(ck);
    }
    glines.forEach(function (gl) { var k0 = el("span", "glk " + (gl[1] === "#1f9d55" ? "gg" : "gb")); k0.style.color = gl[1]; k0.textContent = " · " + gl[0]; sm0.appendChild(k0); });
    hd.appendChild(sm0); box.appendChild(hd); box.appendChild(svg);
    // turned, or opened in a narrower place than guessed: drawn again at the width it has
    if (window.ResizeObserver) { var ro = new ResizeObserver(function () { if (!box.isConnected) { ro.disconnect(); return; } var w = Math.round(svg.getBoundingClientRect().width); if (!w || Math.abs(Math.min(560, w) - W) < 9) return; ro.disconnect(); requestAnimationFrame(function () { var now = box.isConnected && Math.round(svg.getBoundingClientRect().width), nc = now && bigChart(i, Math.min(560, now)); if (nc) box.replaceWith(nc); }); }); ro.observe(svg); }
    return box;
  }

  // the item's name bar: once the header scrolls away, the card's title bar names the item, its price and the site, so any screenshot says what it is
  var nbIO = null;
  function nameBar(i) {
    var w = $("side") && $("side").querySelector(".wtitle"); if (!w) return;
    if (nbIO) { nbIO.disconnect(); nbIO = null; }
    var old = w.querySelector(".nbar"); if (old) old.remove();
    var hd = i && ($("side").querySelector(".ih h3") || $("side").querySelector(".ih"));   // the moment the item's name scrolls away
    if (!hd || !window.IntersectionObserver) { w.classList.remove("named"); return; }
    var nb = el("div", "nbar"); nb.setAttribute("aria-hidden", "true");
    nb.appendChild(iconBox(i.item)); var t = el("div", "nbt"); t.appendChild(el("b", null, showName(i.item)));
    var NL = i.equip && ladderOf(i), NT = NL && NL.top && NL.top.basis === "sold" ? NL.top : null;
    t.appendChild(el("small", null, (cleanTyp(i) ? "Typical · Clean " + M(i.typ) : i.mix ? MIXSAY : typSay(i, M)) + (i.salesN ? " · " + saidSales(i) : ""))); nb.appendChild(t);
    var nbr = el("span", "nbrand"); var nbi = el("img"); nbi.src = "/clubfm-icon-512.png"; nbi.alt = ""; nbr.appendChild(nbi); nbr.appendChild(document.createTextNode("maplefm.gg")); nb.appendChild(nbr);
    w.insertBefore(nb, w.querySelector(".meta"));
    nbIO = new IntersectionObserver(function (es) { var e = es[es.length - 1]; w.classList.toggle("named", !e.isIntersecting && e.boundingClientRect.top < e.rootBounds.top + 80); }, { root: $("side"), rootMargin: "-56px 0px 0px 0px" });
    nbIO.observe(hd);
  }

  // The ladder on an equip's card: for items scrolled for more than one stat, a stat picker first (any class finds its
  // stat at once); then one button per grade with its price range and how many sold, the busiest picked first; under
  // it the picked grade's recent sales and its cheapest listings. The search's roll ("wg 1 crit", "hat 3 int") picks
  // that stat and grade.
  var LADODD = {};
  function redrawChart(i) { var old = document.querySelector("#ipr .bchartw, #ip .bchartw"); if (!old) return; var nc = bigChart(i); if (nc) old.replaceWith(nc); }
  function ladderBox(i, L) {
    var box = el("div", "gladder"), h = sub4();
    h.appendChild(document.createTextNode("Price by grade"));
    h.appendChild(infoTip("Every hovered copy is sorted into a grade: Clean has no scroll used, and a Clean grade with a stat is a better natural roll (crit on gloves and earrings sells for far more). Slots used, no gain had its scrolls fail. +1, +2 and up are the total over the item's base on that stat" + (L.wep ? "; weapons go by their attack number" : "") + ". Prices are the middle half of the last 7 days of sales, one per seller and price every 10 minutes, leaving out sales 4 times above or below the rest; with under " + LADMIN + " sales, the asking prices of copies up now. Copies nobody hovered, or whose popup didn't read right, aren't counted."));
    box.appendChild(h);
    var vk = LADSTAT[i.item] && L.views[LADSTAT[i.item]] ? LADSTAT[i.item] : L.pick;
    var LR = window.__ladroll;   // set by pick(), which sits in another part of this file
    if (LR && LR.n === i.item && Date.now() - LR.at < 60000) {
      var pk = LR.k, pv = +LR.v, want = null; window.__ladroll = null;
      // a grade picked from the stat search's results (the grade that copy sits in) is taken as it is
      if (LR.gid) { L.stats.some(function (s0) { return L.views[s0].some(function (g) { if (g.id === LR.gid) { want = g; vk = s0; return true; } return false; }); }); pk = null; }
      // "1 crit" means whichever crit line the item has (crit rate on gloves, crit damage on earrings)
      if (/^CRIT/.test(pk)) { var hasK = function (k0) { return L.stats.some(function (s0) { return L.views[s0].some(function (g) { return g.id.indexOf(k0 + "+") > 0 || g.id.indexOf("S|" + k0 + "|") === 0; }); }); }; if (!hasK(pk) && hasK(pk === "CRIT" ? "CRITDMG" : "CRIT")) pk = pk === "CRIT" ? "CRITDMG" : "CRIT"; }
      // the number typed is the total the item shows ("2 crit wg" is a 1 crit rate pair with +1), never the gain
      if (pk && pk !== "CLEAN" && !L.wep) { var bk = fullBase(i.item).s[pk] || 0; if (bk && pv >= bk) { pv -= bk; if (pv === 0) pk = "CLEAN"; } }
      if (pk === "CLEAN") { var cg = (L.views[vk] || []).filter(function (g) { return g.id === "C|" || /^WC\|/.test(g.id); }).sort(function (a, b) { return (b.use ? b.use.length : 0) - (a.use ? a.use.length : 0); })[0]; if (cg) { LADSEL[i.item + "|" + vk] = cg.id; } pk = null; }
      if (L.views[pk] && !L.wep) vk = pk;
      if (pk) L.stats.some(function (s0) { return L.views[s0].some(function (g) {
        var m = L.wep ? /^W[CS]\|(\d+)/.exec(g.id) : g.id.indexOf("S|" + pk + "|") === 0 ? [0, g.id.split("|")[2]] : g.id.indexOf("C|") === 0 && g.id.indexOf(pk + "+") > 0 ? [0, (new RegExp(pk + "\\+(\\d+)").exec(g.id) || [])[1]] : null;
        if (!m || m[1] == null) return false; var v = parseInt(m[1], 10);
        if (v === pv || (/\+$/.test(g.id) && pv >= v) || (/-$/.test(g.id) && pv <= v)) { want = g; vk = s0; return true; } return false; }); });
      if (want) { LADSEL[i.item + "|" + vk] = want.id; LADSTAT[i.item] = vk; LADHEAD[i.item] = want.id; } else delete LADHEAD[i.item];
    }
    if (L.stats.length > 1) {
      var sp = el("div", "lstats"); sp.appendChild(el("span", "lsl", "Stat"));
      L.stats.forEach(function (k) { var b = el("button", null, ladName(k)); b.type = "button"; b.setAttribute("aria-pressed", k === vk); b.addEventListener("click", function () { LADSTAT[i.item] = k; box.replaceWith(ladderBox(i, L)); redrawChart(i); }); sp.appendChild(b); });
      box.appendChild(sp);
    }
    var grades = L.views[vk] || [], sel = LADSEL[i.item + "|" + vk];
    // no grade has 2 copies yet: say so, and give the price of every sale (stats unread) so the card still prices it
    if (!L.top) {
      var nt = el("p", "lgnone");
      nt.appendChild(el("b", null, grades.length ? "Too few read copies to price every grade yet. " : "No copies read yet, so no grades. "));
      if (i.typ) { nt.appendChild(document.createTextNode("All sales, stats unread: ")); if (i.hi > i.lo && short(i.lo) !== short(i.hi)) { nt.appendChild(el("span", "num", short(i.lo))); nt.appendChild(document.createTextNode(" to ")); nt.appendChild(money(i.hi)); } else nt.appendChild(money(i.typ)); nt.appendChild(document.createTextNode(" · " + fmt(i.salesN) + " sales.")); }
      box.appendChild(nt);
      if (!grades.length) return box;
    }
    if (!grades.some(function (g) { return g.id === sel; })) sel = (L.top && grades.indexOf(L.top) >= 0 ? L.top : grades.filter(function (g) { return g.basis === "sold"; })[0] || grades.filter(function (g) { return g.basis === "asking"; })[0] || grades[0] || {}).id;
    var row = el("div", "lgrades"); row.setAttribute("role", "radiogroup"); row.setAttribute("aria-label", "Grades");
    grades.forEach(function (g) {
      var b = el("button", "lg" + (g.id === sel ? " on" : "") + (g.basis === "none" ? " empty" : g.basis === "few" ? " lone" : "")); b.type = "button"; b.setAttribute("role", "radio"); b.setAttribute("aria-checked", g.id === sel);
      b.appendChild(el("span", "lgn", g.name));
      var pr = el("span", "lgp");
      if (g.basis === "sold" || g.basis === "asking" || (g.basis === "few" && g.lo)) { if (short(g.lo) !== short(g.hi)) { pr.appendChild(el("span", "num", short(g.lo))); pr.appendChild(el("span", "dash", "–")); pr.appendChild(money(g.hi)); } else pr.appendChild(money(g.lo)); }
      else pr.appendChild(el("span", "tfd", "not enough yet"));
      b.appendChild(pr);
      var ns = g.use ? g.use.length : 0;
      b.appendChild(el("span", "lgc", g.basis === "sold" ? ns + " sold" : g.basis === "asking" ? "asking · " + g.asks.length + " listed" : g.basis === "few" ? (g.one === "sold" ? "only 1 sold" : "asking · only 1 listed") : (g.sold.length + g.asks.length) + " seen"));
      b.addEventListener("click", function () { LADSEL[i.item + "|" + vk] = g.id; LADSTAT[i.item] = vk; var nb = ladderBox(i, L); box.replaceWith(nb); var o = nb.querySelector(".lg.on"); if (o) o.focus(); redrawChart(i); });
      row.appendChild(b);
    });
    box.appendChild(row);
    var g = grades.filter(function (x) { return x.id === sel; })[0];
    if (!g) return box;
    var det = el("div", "lgsel");   // no sentence over the lists: the grade's button already says its price and count
    function line(l, sold) {
      var li = el("div", "lgl" + ((g.odd && g.odd.indexOf(l) >= 0) || (g.oddA && g.oddA.indexOf(l) >= 0) ? " odd" : "")); li.appendChild(money(l.u));
      li.appendChild(sellerEl(l, "span", "lgw"));
      var chip = statChip(i.item, l.x, l.xj); if (chip) li.appendChild(chip);
      var lsm = el("small"); if (!sold) { lsm.appendChild(el("b", "wh", buyWhere(l))); lsm.appendChild(document.createTextNode(" · ")); } lsm.appendChild(document.createTextNode(ago(pubT(l)))); li.appendChild(lsm);
      tipAttach(li, l, i.item);
      return li;
    }
    var showOdd = LADODD[i.item + "|" + g.id], list = (g.uniq || g.sold).filter(function (l) { return showOdd || !g.odd || g.odd.indexOf(l) < 0; });
    if (list.length) { det.appendChild(el("h5", null, "Recent sales")); list.slice(0, 6).forEach(function (l) { det.appendChild(line(l, true)); }); }
    var nOdd = (g.odd ? g.odd.length : 0) + (g.oddA ? g.oddA.length : 0);
    if (nOdd) {
      var ob = el("button", "lodd", showOdd ? "Hide " + nOdd + " unusual " + (nOdd === 1 ? "price" : "prices") : nOdd + " unusual " + (nOdd === 1 ? "price" : "prices") + " left out · show"); ob.type = "button";
      ob.title = "Sales and listings 4 times above or below the rest of this grade: often a stat line or price the reader missed, or a one-off. They don't count toward the price.";
      ob.addEventListener("click", function () { LADODD[i.item + "|" + g.id] = !showOdd; box.replaceWith(ladderBox(i, L)); }); det.appendChild(ob);
    }
    var alist = showOdd ? g.asks : (g.okAsks || g.asks);
    if (alist.length) { det.appendChild(el("h5", null, "Cheapest listed now")); alist.slice(0, 5).forEach(function (l) { det.appendChild(line(l, false)); }); }
    box.appendChild(det);
    return box;
  }
  // signed out (the saved summary has no listings): the grades and their prices only
  function ladderStatic(lad) {
    var box = el("div", "gladder"); box.appendChild(sub4("Price by grade"));
    lad.forEach(function (sv) {
      if (lad.length > 1) box.appendChild(el("h5", "lsh", sv[0]));
      var row = el("div", "lgrades");
      sv[1].forEach(function (g) {
        var b = el("div", "lg" + (g[7] ? " on" : "") + (g[1] === "none" || (g[1] === "few" && !(g[2] > 0)) ? " empty" : g[1] === "few" ? " lone" : "")); b.appendChild(el("span", "lgn", g[0]));
        var pr = el("span", "lgp"); if (g[1] === "sold" || g[1] === "asking" || (g[1] === "few" && g[2] > 0)) { if (short(g[2]) !== short(g[3])) { pr.appendChild(el("span", "num", short(g[2]))); pr.appendChild(el("span", "dash", "–")); pr.appendChild(money(g[3])); } else pr.appendChild(money(g[2])); } else pr.appendChild(el("span", "tfd", "not enough yet"));
        b.appendChild(pr); b.appendChild(el("span", "lgc", g[1] === "sold" ? g[5] + " sold" : g[1] === "asking" ? "asking · " + g[6] + " listed" : g[1] === "few" && g[2] > 0 ? (g[5] ? "only 1 sold" : "asking · only 1 listed") : (g[5] + g[6]) + " seen"));
        row.appendChild(b);
      });
      box.appendChild(row);
    });
    return box;
  }
  // ---------- the card's listing table (owner's pick, Nov 28 2026: option A, listings first)
  // Sorted by clicking a column heading, like a spreadsheet: again to flip it. Price starts cheapest first, Seen newest
  // first, Stock most first. Every card opens on Price; Recent sales keep their own sort, newest first.
  var SALESORT = "seen";
  var SORTS = { price: ["Price", 1], stock: ["Stock", -1], shop: ["Shop", 1], where: ["Where", 1], seen: ["Seen", -1] };
  function roomNo(l) { var m = /^FM(\d+)$/.exec(l.r || ""); return m ? +m[1] : l.r === "FM Entrance" ? 0 : 99; }
  function rowPrice(i, x) { return countGuessed(i, x) ? x.p : x.u; }   // the price a row is listed by: never one worked out from a guessed count
  function sortRows(i, rows, key, buy) {
    var desc = key.charAt(0) === "-", k = desc ? key.slice(1) : key, dir = (SORTS[k] ? SORTS[k][1] : 1) * (desc ? -1 : 1);
    var val = function (x) { return k === "price" ? rowPrice(i, x) : k === "stock" ? (x.n > 1 ? x.n : x.q || 1) : k === "shop" ? String(sname(x)).toLowerCase() : k === "where" ? (x.c ? x.c * 100 + roomNo(x) : 1e9) : buy ? pubT(x) : x.t; };
    return rows.map(function (x, ix) { return [x, ix]; }).sort(function (a, b) {
      // Price, cheapest first: shops whose channel and room were read come first, as before (listRank)
      if (buy && k === "price" && !desc) { var r = listRank(a[0]) - listRank(b[0]); if (r) return r; }
      // Stock: a row whose count isn't known shows none, so it comes after the others, whichever way the list runs
      if (k === "stock") { var ka = countKnown(i, a[0]), kb = countKnown(i, b[0]); if (ka !== kb) return ka ? -1 : 1; if (!ka) return b[0].t - a[0].t || a[1] - b[1]; }
      var va = val(a[0]), vb = val(b[0]);
      if (va < vb) return -dir; if (va > vb) return dir;
      return rowPrice(i, a[0]) - rowPrice(i, b[0]) || a[1] - b[1];
    }).map(function (z) { return z[0]; });
  }
  // the same sorts as the column headings, as a menu people can see: "Sort by  Last seen"
  var SORTMENU = [["seen", "Last seen"], ["price", "Lowest price"], ["-price", "Highest price"], ["stock", "Most in stock"], ["where", "Channel and room"], ["shop", "Shop name"]];
  var SALEMENU = [["seen", "Last sold"], ["-seen", "Oldest sale"], ["price", "Lowest price"], ["-price", "Highest price"], ["stock", "Most in stock"], ["where", "Channel and room"], ["shop", "Seller name"]];   // phones: the five headings don't fit there
  // Stock says something only when a row shows more than 1 there: shops of one each, and sets (a set shows 1, its size stands
  // under the price), get no column of 1s to sort by
  function stocked(i, rows) { return rows.some(function (x) { return !(x.n > 1) && x.q > 1 && countKnown(i, x); }); }
  function sortKey(key, stk, home) { return !stk && key.replace(/^-/, "") === "stock" ? home : key; }
  function sortMenu(stk, sales) {
    var menu = sales ? SALEMENU : SORTMENU, now = sales ? SALESORT : BUYSORT, lab = el("label", "lsortm" + (sales ? " lsortsold" : "")); lab.appendChild(el("span", null, "Sort by"));
    var sel = el("select"); sel.setAttribute("aria-label", sales ? "Sort Recent sales" : "Sort Where to buy"); sel.dataset.fk = sales ? "sortsales" : "sortbuy";
    menu.forEach(function (o) { if (o[0] === "stock" && !stk) return; var op = el("option", null, o[1]); op.value = o[0]; if (now === o[0]) op.selected = true; sel.appendChild(op); });
    if (!menu.some(function (o) { return o[0] === now; })) { var cur = el("option", null, "Custom (" + (SORTS[now.replace(/^-/, "")] || ["column"])[0].toLowerCase() + ")"); cur.value = now; cur.selected = true; sel.appendChild(cur); }
    sel.addEventListener("change", function () { if (sales) SALESORT = sel.value; else BUYSORT = sel.value; renderItem(); });
    lab.appendChild(sel); return lab;
  }
  function listHead(mode, stk, plain) {   // plain: the names of the columns, nothing to sort by
    var cur = mode === "buy" ? BUYSORT : SALESORT, h = el("div", "lhead " + (mode === "buy" ? "lhbuy" : "lhsales") + (stk ? "" : " nostk"));
    ["price", "stock", "shop", "where", "seen"].forEach(function (k) {
      if (k === "stock" && !stk) return;
      if (plain) { h.appendChild(el("span", "lsort", mode === "sales" && k === "seen" ? "Sold" : mode === "sales" && k === "shop" ? "Seller" : SORTS[k][0])); return; }
      var on = cur.replace(/^-/, "") === k, desc = cur.charAt(0) === "-", nat = SORTS[k][1];
      var b = el("button", "lsort" + (on ? " on" : ""), mode === "sales" && k === "seen" ? "Sold" : mode === "sales" && k === "shop" ? "Seller" : SORTS[k][0]); b.type = "button";
      if (on) { var up = (nat > 0) !== desc; b.appendChild(el("span", "lsarr", up ? "▲" : "▼")); b.setAttribute("aria-pressed", "true"); }
      else b.appendChild(el("span", "lsarr off", "⇅"));
      b.title = "Sort by " + b.firstChild.nodeValue.toLowerCase() + (on ? ", click again to flip it" : "");
      b.addEventListener("click", function () { var nk = on ? (desc ? k : "-" + k) : k; if (mode === "buy") BUYSORT = nk; else SALESORT = nk; renderItem(); });
      h.appendChild(b);
    });
    if (mode === "buy") h.appendChild(el("span", "lsp"));
    return h;
  }
  // one row: Price, Stock, Shop (seller, shop title, roll tags), Where (the map pin), Seen, and Report sold on listings
  function listRow(i, x, mode, LD) {
    var buy = mode === "buy";
    // a listing only you reported keeps the look the scans give it: how it should look is the owner's design choice (Dec 22 2026)
    var st = x.st === "sold" && x.sold < GONE.need ? x.st0 : x.st;
    var li = el("div", "li" + (buy && (st === "gone" || st === "sold") ? " gone" : buy && st === "old" ? " stale" : ""));
    // a small stack (crates in 11s) sells whole: its price leads, with the price each under it (owner, Nov 30 2026)
    var whole = !(x.n > 1) && x.q > 1 && x.q < 50, mixed = !!i.mix;
    // a count that wasn't read, or is only guessed from the item's usual stack (qg 1), is left out: the row shows the
    // price that was read, and no count, no size and no price each
    var guessed = countGuessed(i, x);
    var blank = mixed && !(x.n > 1) && (!(x.q > 1) || guessed);
    var p = el("div", "p"); if (blank) { p.appendChild(el("small", "unk", "one or a bundle?")); p.title = MIXWHY; } else if (mixed && !(x.n > 1)) { p.appendChild(money(x.p)); p.appendChild(el("small", null, "for " + fmt(x.q))); } else p.appendChild(money(whole || guessed ? x.p : x.u)); if (!mixed && !guessed && (x.n > 1 || x.q > 1)) p.appendChild(el("small", null, x.n > 1 ? "set of " + fmt(x.n) : whole ? "stack of " + x.q + " · " + short(x.u) + " each" : x.q + " for " + M(x.p))); li.appendChild(p);
    var unread = blank || !countKnown(i, x);
    var lq = el("span", "lq" + (unread ? " lqn" : "") + (buy ? "" : " lqs"), unread ? null : whole ? "1 stack" : fmt(x.n > 1 ? 1 : x.q || 1)); li.appendChild(lq);
    var shop = el("div", "lshop"), nb = sellerEl(x); shop.appendChild(nb);
    if (buy && came(i, x)) { li.className += " came"; shop.appendChild(el("small", "camet", "This deal")); }
    if (x.sh) shop.appendChild(el("small", "lsh", "“" + x.sh + "”"));
    li.appendChild(shop);
    var wh = el("div", "lwhere");
    if (x.chat) wh.appendChild(el("small", "unk", buyWhere(x)));
    else if (x.c || /^FM\d+$/.test(x.r || "")) wh.appendChild(pinBtn(x));
    else wh.appendChild(el("small", "unk", "not read"));
    li.appendChild(wh);
    var sn = el("small", "lseen", ago(buy ? pubT(x) : x.t));
    // seen on a stream: a small TV that opens the broadcast at that moment; the streamer's name is on hover
    if (x.stream) { var tv = tvLink(x); sn.appendChild(document.createTextNode(" ")); sn.appendChild(tv); }
    li.appendChild(sn);
    if (buy) {
      var act = el("div", "lact");
      if (x.st !== "gone" && !x.chat) act.appendChild(soldBtn(x));
      li.appendChild(act);
      var sttx = st === "sold" ? "Marked sold by " + x.sold + (x.sold === 1 ? " player" : " players") : st === "gone" ? "Not seen on the shop's later visit" : (st === "up" ? "Likely still up" : "") + (x.sold ? (st === "up" ? " · " : "") + x.sold + " said sold" : "");
      if (sttx) shop.appendChild(el("span", "stt " + (st === "sold" ? "gone" : st), sttx));
    }
    if (x.spot) shop.appendChild(el("span", "stt gone", "Spot holder"));
    tipAttach(li, x, i.item);   // hover (or tap) for the item as the game shows it
    // Cycle 6 (A+B view): the copy's own exact key stat ("11 ATT"), never a merged grade's box; "ATT not read" when
    // the read is incomplete (finding D: never 0)
    if (EQNEW && i.equip) { var eks = keyStat(i.item, x.x, x.xj) || keyStat(i.item, null, ""); if (eks && eks !== "SUCCESS") { var ev = statTotal(i.item, x, eks), en = STATABBR[eks] || eks, et = ev != null ? ev + " " + en : x.x ? en + " not read" : ""; if (et) { var eb = el("span", "lgt pbtag", et); if (ev != null) { var etn = diffTone(i.item, eks, ev, x.x ? slotsUsed(i.item, { x: x.x }) : null); if (etn) eb.appendChild(diffEm(etn)); } eb.title = ev != null ? "This copy's own " + (GAMENAME[eks] || en) + ". Its row in the equipment table is priced from copies with the same value only." : "This copy's " + (GAMENAME[eks] || en) + " line wasn't read. Hover it in game to check."; nb.appendChild(eb); } } }
    else if (LD) { var bx = statModel(i, LD).of.get(x), psel = statSel(i); if (psel && psel.tag && psel.set.has(x)) bx = psel.tag + (psel.low && psel.low.has(x) ? " · price looks wrong" : ""); if (bx) { var bt = el("span", "lgt pbtag", bx); bt.title = "Its box in Price by stat"; nb.appendChild(bt); } }
    // each stat once (Dec 22 2026): the copy's own value tag ("3 ATT (+3)") says the key stat, so the chip beside it
    // leaves it out and keeps the rest (other stats, slots left)
    if (x.x) { var chip = statChip(i.item, x.x, x.xj, eb && ev != null ? eks : null); if (chip) nb.appendChild(chip); li.classList.add("hasx"); var ksx = keyStat(i.item, x.x, x.xj); if (ksx && x.x[ksx] != null) li.dataset.sv = String(x.x[ksx]); }
    var rr = i.rolls && i.rolls.filter(function (r) { return r.l === x; })[0]; if (rr) li.dataset.g = String(rr.g);
    else if (i.equip && !(x.x && x.x._tip) && !x.pricey && !(x.x && statChip(i.item, x.x, x.xj))) nb.appendChild(el("span", "tg unread", "stats not read"));
    else if (x.unreadHi) { var uh = el("span", "tg unread", "stats not read, check before buying"); uh.title = "Priced above most copies whose stats were read, and nobody read this one's. It could be a good scroll job or a wrong price. It's left out of the price until it's read."; nb.appendChild(uh); }
    // read, but not the stat that prices it (crit on gloves and earrings, attack on weapons): left out of Price by stat
    else if (LD && x.x && missKey(i, LD, x.x)) nb.appendChild(el("span", "tg unread", "stats not read"));
    else if (x.pricey && !chip) { var pt = el("span", "tg roll", "scrolled? hover it"); pt.title = "Far above the usual price for this item. Could be a good roll or a scroll job, or a spot holder. Hover it in game to read its stats."; nb.appendChild(pt); }
    return li;
  }
  // a fold under the listings: a full-width button with a short summary; open or closed is remembered in this browser
  function foldBox(cls, title, sum, key) {
    var open = key === "sales" ? (state.list === "sales" || OPENS[key] === 1) : OPENS[key] === 1;
    var box = el("section", "cfold " + cls + (open ? " open" : "")), b = el("button", "cfb"); b.type = "button"; b.setAttribute("aria-expanded", open);
    b.appendChild(el("b", null, title)); if (sum) b.appendChild(el("small", null, sum)); b.appendChild(el("span", "fchev"));
    b.addEventListener("click", function () { OPENS[key] = open ? 0 : 1; if (key === "sales" && open) state.list = "buy"; saveLS("fm-open", OPENS); renderItem(); });
    box.appendChild(b); var body = el("div", "cfbody"); body.hidden = !open; box.appendChild(body);
    return { box: box, body: body, open: open };
  }
  // the map pin: where the shop is, and on hover (or a tap) the room drawn from the game's map with the shop's spot
  // flashing yellow when the scanner sent it (data/fmrooms.json, tools/fmrooms.py)
  var FMR = null, FMR_P = null;
  function fmRooms() { if (!FMR_P) FMR_P = fetch("data/fmrooms.json").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { FMR = j && j.rooms || {}; Object.keys(FMR).forEach(function (k) { FMR[k].k = k; }); return FMR; }).catch(function () { FMR = {}; return FMR; }); return FMR_P; }
  function pinBtn(x) {
    var b = el("button", "pin"); b.type = "button";
    var ch = x.c ? "Ch " + x.c + (x.ci ? "?" : "") : "Ch ?", rm = /^FM\d+$/.test(x.r || "") ? "FM " + x.r.slice(2) + (x.ri ? "?" : "") : x.r === "FM Entrance" ? "Entrance" : x.r ? roomLabel(x.r) : "room ?";
    b.appendChild(el("span", "pinic")); b.appendChild(document.createTextNode(ch + " · " + rm));
    b.setAttribute("aria-label", ch + " · " + rm + ", " + (sname(x) === "name not read" ? "shop whose name wasn't read" : sname(x) + "'s shop") + ": " + buyWhere(x) + ". Show it on the map");   // starts with the words on it, so voice control finds it
    b.setAttribute("aria-expanded", "false");
    var shownAt = 0, show = function () { shownAt = Date.now(); openPin(b, x); }, hide = function () { closePin(b); };
    // on a phone only a tap's click (or a keyboard) opens it: a pointer left lying there opened the map over the list, and a
    // map that opens before the click is done takes the click
    ["mouseenter", "focus"].forEach(function (t) { b.addEventListener(t, function () { if (REFOC) return; if (!matchMedia("(hover: none)").matches || (t === "focus" && b.matches(":focus-visible"))) show(); }); });
    b.addEventListener("mouseleave", function () { if (!matchMedia("(hover: none)").matches) hide(); });
    b.addEventListener("blur", function () { if (!REFOC && !matchMedia("(hover: none)").matches) hide(); });
    // a click right after it opened (a mouse coming in, a pen) keeps it open
    b.addEventListener("click", function (e) { e.stopPropagation(); if (b.getAttribute("aria-expanded") === "true" && Date.now() - shownAt > 400) hide(); else if (b.getAttribute("aria-expanded") !== "true") show(); });
    return b;
  }
  var PINPOP = null, REFOC = false;   // REFOC: the window is being drawn again, or the keyboard put back on its button after it: nobody moved it
  function closePin(b) { if (PINPOP && (!b || PINPOP._b === b)) { PINPOP.remove(); if (PINPOP._b) PINPOP._b.setAttribute("aria-expanded", "false"); PINPOP = null; } }
  function openPin(b, x) {
    closePin(); var pop = el("div", "pinpop"); pop._b = b; PINPOP = pop; b.setAttribute("aria-expanded", "true");
    var head = el("div", "pph"); head.appendChild(el("b", null, sname(x))); head.appendChild(el("span", null, (x.c ? "Ch " + x.c : "") + (/^FM\d+$/.test(x.r || "") ? (x.c ? " · " : "") + "FM " + x.r.slice(2) : "") || "location not read")); head.appendChild(money(x.u));
    var cx = el("button", "ppx", "×"); cx.type = "button"; cx.setAttribute("aria-label", "Close the map"); cx.addEventListener("click", function (e) { e.stopPropagation(); closePin(); }); head.appendChild(cx);
    pop.appendChild(head);
    var mapw = el("div", "ppmap"); pop.appendChild(mapw);
    if (x.sh) pop.appendChild(el("small", "ppf", x.sh));
    // on the page itself, never in the item card: the card slides away when it is shut, so a map put into it was outside the
    // screen (a tap on a place in a deals list showed nothing), and with the card open the search stood over it (Dec 23 2026)
    document.body.appendChild(pop);
    placePin(pop, b);
    fmRooms().then(function (R) {
      if (PINPOP !== pop) return;
      var m = /^FM(\d+)$/.exec(x.r || ""), room = m && roomFit(m[1], R);
      var spot = typeof x.sx === "number" ? [x.sx, x.sy] : null;
      // the room's own minimap from the game, as it looks in game, with the shop as a big yellow dot. A room shows only
      // once the spots scanners sent for it match its layout: a wrong map is worse than none (Classic's rooms don't all
      // match the game files' numbering)
      if (!room) { mapw.remove(); placePin(pop, b); return; }
      mapw.appendChild(roomMini(room, m[1], spot));
      placePin(pop, b);
      // the picture gives the map its height only once it is here: place it again, or its lower half ends below the screen
      mapw.querySelector("img").addEventListener("load", function () { if (PINPOP === pop) placePin(pop, b); });
    });
  }
  // which of the game's room layouts a Free Market room really is, from the spots scanners sent for it on this board:
  // the layout most of them stand on (8 or more spots, 85% on a floor), else none
  var FITC = {};
  function onFloor(room, x, y) { return room.f.some(function (f) { var lo = Math.min(f[0], f[2]) - 8, hi = Math.max(f[0], f[2]) + 8; if (x < lo || x > hi) return false; var t = f[2] === f[0] ? 0 : (x - f[0]) / (f[2] - f[0]); return Math.abs(f[1] + (f[3] - f[1]) * Math.max(0, Math.min(1, t)) - y) <= 14; }); }
  function roomFit(n, R) {
    var pts = [], seen = {};
    (D && D.L || []).forEach(function (l) { if (l.r === "FM" + n && typeof l.sx === "number") { var k = l.sx + "," + l.sy; if (!seen[k]) { seen[k] = 1; pts.push([l.sx, l.sy]); } } });
    var c = FITC[n]; if (c && c.n === pts.length) return c.room;
    var best = null, bs = 0, layouts = {};
    Object.keys(R || {}).forEach(function (k) { var sig = JSON.stringify(R[k].f); if (!layouts[sig]) layouts[sig] = R[k]; });
    if (pts.length >= 8) Object.keys(layouts).forEach(function (sig) { var L0 = layouts[sig], on = pts.filter(function (p) { return onFloor(L0, p[0], p[1]); }).length / pts.length; if (on > bs) { bs = on; best = L0; } });
    var room = bs >= 0.85 ? best : null;
    FITC[n] = { n: pts.length, room: room };
    return room;
  }
  function placePin(pop, b) { pop._y = b.getBoundingClientRect().top;
    var r = b.getBoundingClientRect(), w = pop.offsetWidth || 300, h = pop.offsetHeight || 200, vw = window.innerWidth, vh = window.innerHeight;
    if (vw <= 640) { pop.classList.add("sheet"); return; }
    var left = Math.min(Math.max(8, r.left), vw - w - 8), top = r.bottom + 6; if (top + h > vh - 8) top = r.top - h - 6;
    // no room under or over it (a phone on its side): beside it, whole
    if (top < 8) { top = Math.max(8, Math.min(r.top, vh - h - 8)); left = r.left - w - 6 >= 8 ? r.left - w - 6 : Math.min(r.right + 6, vw - w - 8); }
    pop.style.left = left + "px"; pop.style.top = top + "px";
  }
  // the in-game minimap (data/fmmini/<room>.png, from the game files): the room this one matches, its own picture when
  // it has the same layout, scaled up with crisp pixels; the spot placed by the minimap's own scale
  function roomMini(room, n, spot) {
    var R = FMR || {}, same = R[n] && JSON.stringify(R[n].f) === JSON.stringify(room.f) ? R[n] : room;
    var w = el("div", "rmini"), im = new Image(); im.alt = "Free Market " + n + " minimap"; im.src = "data/fmmini/" + same.k + ".png"; w.appendChild(im);
    if (spot) {
      var b0 = same.b, d = el("span", "rmdot2"); d.setAttribute("aria-hidden", "true");
      d.style.left = Math.max(0, Math.min(100, (spot[0] - b0[0]) / b0[2] * 100)) + "%";
      d.style.top = Math.max(0, Math.min(100, (spot[1] - 30 - b0[1]) / b0[3] * 100)) + "%";
      w.appendChild(d);
    }
    return w;
  }
  function roomSvg(room, spot) {
    var xs = [], ys = []; room.f.forEach(function (f) { xs.push(f[0], f[2]); ys.push(f[1], f[3]); });
    var x0 = Math.min.apply(null, xs) - 30, x1 = Math.max.apply(null, xs) + 30, y0 = Math.min.apply(null, ys) - 90, y1 = Math.max.apply(null, ys) + 24;
    var svg = svgEl("svg", { viewBox: x0 + " " + y0 + " " + (x1 - x0) + " " + (y1 - y0), role: "img", "aria-label": spot ? "Room map with the shop's spot" : "Room map", "class": "roommap", preserveAspectRatio: "xMidYMid meet" });
    svg.appendChild(svgEl("rect", { x: x0, y: y0, width: x1 - x0, height: y1 - y0, "class": "rmsky" }));
    room.l.forEach(function (l) { svg.appendChild(svgEl("line", { x1: l[0], x2: l[0], y1: l[1], y2: l[2], "class": "rmlad" })); });
    room.f.forEach(function (f) { svg.appendChild(svgEl("line", { x1: f[0], y1: f[1], x2: f[2], y2: f[3], "class": "rmfl" })); });
    (room.p || []).forEach(function (p) { svg.appendChild(svgEl("ellipse", { cx: p[0], cy: p[1] - 30, rx: 14, ry: 26, "class": "rmpo" })); });
    if (spot) { var g = svgEl("g", { "class": "rmspot" }); g.appendChild(svgEl("circle", { cx: spot[0], cy: spot[1] - 18, r: 26, "class": "rmping" })); g.appendChild(svgEl("circle", { cx: spot[0], cy: spot[1] - 18, r: 14, "class": "rmdot" })); svg.appendChild(g); }
    return svg;
  }
  document.addEventListener("click", function (e) { if (PINPOP && !e.target.closest(".pinpop, .pin")) closePin(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && PINPOP) closePin(); });
  // it goes when its shop moves away under it; a redraw that puts the list back where it was moves nothing
  window.addEventListener("scroll", function () { if (PINPOP && !PINPOP.classList.contains("sheet") && !(PINPOP._b && Math.abs(PINPOP._b.getBoundingClientRect().top - PINPOP._y) < 3)) closePin(); }, true);
  function renderItem0() {
    nameBar(null);
    if (state.sel) loadBase(state.sel);
    var ip = $("ip"); ip.textContent = ""; $("wiki").textContent = "";
    if (D && D.preview) {
      var pi = state.sel && D.byName[state.sel];
      if (!pi) { ip.appendChild(el("p", "note", MEMBER === false ? "Pick an item to see its price." : "Loading the latest prices…")); return; }
      var ph = el("div", "ih"); ph.appendChild(iconBox(pi.item)); var pt = el("div"); pt.appendChild(name3(showName(pi.item)));
      // a full card's worth of room while the prices load, so the drops and quests underneath don't jump down after
      if (MEMBER !== false) { pt.appendChild(el("p", null, "Loading the latest prices…")); ph.appendChild(pt); ip.appendChild(ph); ip.appendChild(el("div", "ipwait")); return; }
      pt.appendChild(el("p", null, (CATNAME[pi.cat] || pi.cat || "") + (pi.salesN ? " · " + (pi.equip && pi.cleanN == null ? pi.salesN + " sales" : saidSales(pi)) : ""))); ph.appendChild(pt); ip.appendChild(ph);
      // signed out: the price, the range and the move are open to everyone; listings and deals are for members
      if (pi.lad && pi.lad.length) ip.appendChild(ladderStatic(pi.lad));
      else ip.appendChild(el("p", "pvbig", pi.mix ? MIXSAY : M(pi.typ)));
      if (pi.mix) ip.appendChild(el("p", "note", MIXWHY));
      if (pi.hi > pi.lo && short(pi.lo) !== short(pi.hi)) ip.appendChild(el("p", "note", "Typical price. Recent sales ran " + short(pi.lo) + " to " + M(pi.hi) + "."));
      var mv = pi.mv && pi.mv[0]; if (typeof mv === "number" && Math.abs(mv) >= 0.01) ip.appendChild(el("p", "note", (mv > 0 ? "Up " : "Down ") + Math.round(Math.abs(mv) * 100) + "% in 1 day"));
      var gate = el("a", "gate"); gate.href = ACCT + "/login?back=home"; gate.appendChild(el("b", null, "Live listings for this item")); gate.appendChild(el("span", null, "Sellers, prices, rolls and recent sales. A Mega Deals perk.")); gate.appendChild(el("i", null, "Sign in with Discord")); ip.appendChild(gate);
      return;
    }
    var i = state.sel && D.byName[state.sel];
    if (i && !(i.typ > 0) && !i.asks.length && !i.sales.length) i = null;   // nothing priced yet: the "no price yet" card, not a 0
    if (!i && state.sel && dbRow(state.sel)) {
      var nr = dbRow(state.sel), nh = el("div", "ih"); nh.appendChild(iconBox(nr[0])); var nt = el("div"); nt.appendChild(name3(nr[0]));
      nt.appendChild(el("p", null, nr[4] ? "Cash item" : (nr[2] ? "Level " + nr[2] : "")));
      if (/^Equip/.test(DBK[nr[5]] || "") && !nr[4]) { var nbt = baseText(nr[0]); if (nbt) { var nbl = el("p", "baseln"); nbl.appendChild(el("b", null, "Base ")); nbl.appendChild(document.createTextNode(nbt.t)); nt.appendChild(nbl); } }
      var nv = vendor(nr[0]); if (nv) { var nvl = el("p", "vend"); nvl.appendChild(document.createTextNode("Vendor price ")); nvl.appendChild(money(nv)); nvl.appendChild(document.createTextNode(" each")); nt.appendChild(nvl); }
      nh.appendChild(nt); ip.appendChild(nh);
      ip.appendChild(el("p", "note nosale", "No sales seen yet. To scan a listing, open the shop with FM Watcher running."));
      return;
    }
    if (!i) { ip.appendChild(el("p", "note", "Pick an item to see its price, recent sales and where to buy it.")); return; }
    $("wiki").appendChild(shareBox(i));
    // Sell list, Stat alert (a Mega Deals benefit) and Log a trade, under every item card. The B1 equipment card returned
    // before them from Dec 22 2026, so they were missing on equipment. Watch is at the top of the
    // window, in reach before any scrolling, and only there: twice was one too many (Dec 23 2026)
    function itemBtns(i) {
      var btns = el("div", "panelbtns"), add = function (fk, t, tip, go) { var b = el("button", "pbtn", t); b.type = "button"; b.dataset.fk = fk; if (tip) b.title = tip; b.addEventListener("click", go); btns.appendChild(b); return b; };
      var listed = SELL.some(function (s) { return s.i === i.item; });
      // pressed again it opens the list: it used to add a second one without a word
      add("sell", listed ? "In sell list · Open" : "+ Sell list", listed ? "On your sell list. Opens the list" : "Add one to your sell list", function () {
        if (SELL.some(function (s) { return s.i === i.item; })) { fromCard("sell"); return; }
        addSell(i.item, 1); redraw(); sayIt(showName(i.item) + " is on your sell list");
      });
      if (i.equip) add("alert", "🔔 Stat alert", "Get a Discord DM when this item is read with the stats you want (Mega Deals)", function () { alertDlg(i.item); });
      add("trade", "+ Log a trade", "Log that you bought or sold this, to track your profit in My positions", function () { fromCard("pos", function () { showForm("buy", i.item, 1, 0); }); });
      return btns;
    }
    // equipment: the B1 card (owner approved Dec 22 2026). If it can't load or draw, the card before it is shown instead
    // a shared listing link (Discord, a deal or sale link) is landed by the card before B1, which puts the linked listing
    // first and highlights it; B1 has no such view yet (Dec 22 2026)
    if (i.equip && EQB1 && !(LHL && LHL.n === i.item)) {
      // the same item drawn again (a live update, a report) keeps what is on screen until the new drawing is ready, so
      // the page never jumps under your finger
      var b1h = B1H && B1H.item === i.item && B1H.el.firstChild ? B1H.el : null, mb0 = mineBox(i);
      if (!b1h) { b1h = el("div", "eqb1"); b1h.appendChild(el("p", "note", "Loading the equipment view…")); }
      // the width is taken from the drawing under way: asking the page for it here would lay everything out once more
      var b1w = cardW(), b1t = TURNS;
      B1H = { item: i.item, el: b1h }; ip.appendChild(b1h); ip.appendChild(itemBtns(i)); if (mb0) ip.appendChild(mb0);
      b1Load().then(function (B) {
        if (!b1h.isConnected) return;
        if (!B) { EQB1 = false; renderItem0(); return; }
        if (b1t !== TURNS) b1w = window.innerWidth;   // the phone was turned while the view was loading
        var b1k = parseFloat(document.documentElement.style.getPropertyValue("--tk")) || 1;
        B.render(i.item, { host: b1h, view: b1w / b1k >= 900 && (b1h.clientWidth || b1w) / b1k >= 900 ? "desktop" : "phone", sold: soldBtn, icon: b1Icon, npc: npcPays, pin: pinBtn, tv: function (l) { return l.stream ? tvLink(l) : null; }, tip: function (li, l, full) { tipAttach(li, l, i.item, full); }, sales: saleList(i) }).catch(function () { EQB1 = false; renderItem0(); });
      });
      return;
    }
    var hd = el("div", "ih"); hd.appendChild(iconBox(i.item)); var ht = el("div"); ht.appendChild(name3(showName(i.item)));
    // the popup card over another page has no world switch in sight: it names its world (Dec 5 2026)
    ht.appendChild(el("p", null, (CARD ? WORLD + " · " : "") + fmt(i.asksN != null ? i.asksN : i.asks.length) + " listings · " + saidSales(i)));
    var ll = levelLine(i); if (ll) ht.appendChild(el("p", null, ll));
    if (i.equip) { var bt = baseText(i.item); if (bt) { var bl = el("p", "baseln"); bl.appendChild(el("b", null, "Base ")); bl.appendChild(document.createTextNode(bt.t)); bl.title = "The stats this item comes with, before any roll. From the item database" + (bt.from === "hovers" ? "; attack from hovers in the game where the data leaves it out (a ? means only one hover so far)" : "") + "."; ht.appendChild(bl); } }
    var vp = vendor(i.item), nxp = nxOf(i.item);
    if (nxp) { var nl = el("p", "vend"); nl.title = "What this costs in the Cash Shop, and what a thousand NX comes to in mesos at this item's typical sale."; nl.appendChild(document.createTextNode("Cash Shop " + fmt(nxp) + " NX")); if (i.typ) { var per = i.typ / nxp, rate = nxRate(); nl.appendChild(el("span", null, " · " + M(Math.round(per * 1000)) + " per 1,000 NX")); if (rate && Math.abs(per / rate - 1) >= 0.15) nl.appendChild(el("span", "tg " + (per > rate ? "ok" : "ask"), (per > rate ? "above" : "below") + " the board rate of " + M(Math.round(rate * 1000)))); } ht.appendChild(nl); }
    if (vp) { var vl = el("p", "vend"); vl.title = "What an NPC shop pays you for one. Don't list it for less than this."; vl.appendChild(document.createTextNode("Vendor price ")); vl.appendChild(money(vp)); vl.appendChild(document.createTextNode(" each")); if (i.typ && firm(i) && i.typ < vp * 1.1) vl.appendChild(el("span", "tg deal", "Sell to NPC")); else if (i.typ && vp >= 100 && firm(i)) { var mult = i.typ / vp; vl.appendChild(el("span", "tg ok", mult >= 2 ? "FM pays " + (mult >= 10 ? Math.round(mult) : Math.round(mult * 10) / 10) + "× more" : "FM pays " + Math.round((mult - 1) * 100) + "% more")); vl.title += " The Free Market typical is " + fmt(i.typ) + ", so listing it beats the NPC."; } ht.appendChild(vl); }
    hd.appendChild(ht); ip.appendChild(hd);
    // equips: the price ladder replaces the one blended price, its 24h move and its sale boxes
    // every equip gets the price ladder, even before any grade has 2 copies (then it says so and gives the overall price)
    var LD = i.equip ? ladderOf(i) : null;
    var LRa = window.__ladroll; if (LRa && LRa.n === i.item && Date.now() - LRa.at < 60000) PBSHOW = i.item;
    // Cycle 6 release candidate (K4/K5): the equipment view (exact-value prices, every copy with its stats in view,
    // compare) leads an equipment card. ?equip=old keeps the previous card for side-by-side checks.
    if (i.equip && EQNEW) { var eqh = el("div", "eqv"); eqh.appendChild(el("p", "note", "Loading the equipment view…")); ip.appendChild(eqh); eqLoad().then(function (E) { if (E && eqh.isConnected) E.render(i, eqh, EQV); else if (!E) eqh.remove(); }); }
    else document.body.classList.remove("eqon");
    if (LD && i.equip && PBSHOW === i.item && !EQNEW) ip.appendChild(statBox(i, LD));
    if (!i.equip && !i.mix) { var skb = stackBox(i); if (skb) ip.appendChild(skb); }
    if (i.mix) ip.appendChild(el("p", "note mixwhy", MIXWHY));
    if (LD) nameBar(i);
    var big = el("div", "big");
    if (i.hi > i.lo) { big.appendChild(el("span", "num", short(i.lo))); big.appendChild(el("span", "dash", "–")); var hiS = money(i.hi); big.appendChild(hiS); }
    else big.appendChild(money(i.typ));
    if (i.mv[0] != null) { var r = Math.round(i.mv[0] * 100); big.appendChild(el("span", "chg " + (r > 0 ? "up" : r < 0 ? "down" : "flat"), (r > 0 ? "↗ " : r < 0 ? "↘ " : "") + Math.abs(r) + "% in 1 day")); }
    if (i.mix) nameBar(i);
    else if (!LD) { ip.appendChild(big); nameBar(i); }
    else if (cleanTyp(i) && !LADHEAD[i.item]) {
      // equips priced clean (owner's call, Nov 30 2026): the clean price up top, tagged Clean; prices by stat sit in Price by stat
      var ceb = el("div", "big"); ceb.appendChild(money(i.typ)); ip.appendChild(ceb);
      ceb.appendChild(el("span", "tg roll etg", "Clean"));
    }
    else if (LD.top) {
      // equips: the busiest grade's price up top beside the item, the same as the grade buttons show; a card opened from
      // a stat search or a picked copy shows the grade that was asked for instead, so the top price matches the copy
      var HG = LD.top, hid = LADHEAD[i.item];
      if (hid) LD.stats.some(function (s0) { return LD.views[s0].some(function (g) { if (g.id === hid && (g.basis === "sold" || g.basis === "asking") && g.lo) { HG = g; return true; } return false; }); });
      var eb = el("div", "big"); if (short(HG.lo) !== short(HG.hi)) { eb.appendChild(el("span", "num", short(HG.lo))); eb.appendChild(el("span", "dash", "–")); eb.appendChild(money(HG.hi)); } else eb.appendChild(money(HG.lo));
      ip.appendChild(eb);
      eb.appendChild(el("span", "tg roll etg", HG.name.toLowerCase()));      // which grade this price is for
    }
    var why = { "24h": "sales in the last 24 hours", "3d": "the last " + i.typN + " sales in 3 days", "old": "the last " + i.typN + " sales, some older than 3 days", "asknow": "today's asking prices, since they sit well above older sales", "ask": "asking prices, not enough sales yet", "chat": "megaphone and trade chat asking prices: no shop listings or sales seen yet", "rolls": "listings with an average roll (within 1 of average)", "asks": "the third-cheapest ask up now, since the cheapest asks sit under the recent sales", "clean": "the last " + i.typN + " sales of plain copies: average roll, no scrolls used", "hovered": "the last " + i.typN + " sales whose stats were read in game, scrolled and odd rolls left out" }[i.basis] || "recent sales";
    var SHORTWHY = { "24h": "24h sales", "3d": "3 days of sales", "old": "older sales", "asknow": "today's asks", "ask": "asking prices", "chat": "chat asks", "rolls": "average rolls", "asks": "asking prices" };
    var few = fewSales(i), TW = askTyp(i) ? "Typical asking price " : "Typical "; if (few) why = (few === 1 ? "the only sale" : "the only " + few + " sales") + " seen, too few to be sure";
    var full = TW + fmt(i.typ) + " from " + why + (i.typOff ? ", " + i.typOff + " scrolled or rolled " + (i.typOff === 1 ? "copy" : "copies") + " left out" : "") + "." + (i.equip ? " Equips are priced by roll, each against its own sales." : "");
    // the typical price once: when the big number already is the typical, this line only says where it comes from
    var tnote = el("p", "tline"), oneNum = !(i.hi > i.lo);
    if (!oneNum) { tnote.appendChild(el("span", null, TW)); tnote.appendChild(el("b", "mz", short(i.typ))); }
    tnote.appendChild(el("span", "tsep", (oneNum ? "from " : " · ") + (few ? few + (few === 1 ? " sale" : " sales") : !oneNum && askTyp(i) ? "too few sales yet" : SHORTWHY[i.basis] || "recent sales")));
    var cb1 = confBadge(i, false); if (cb1) tnote.appendChild(cb1);
    tnote.appendChild(infoTip(full));
    if (!LD && !i.mix) ip.appendChild(tnote);
    var st = el("div", "stats");
    [(i.lastSale && short(i.lastSale.u) !== short(i.typ)) ? [i.lastSale.u, "Last sale"] : null, (!i.equip && i.last3 && i.lastSale && short(i.last3) !== short(i.lastSale.u)) ? [i.last3, "Last 3, middle price"] : null].filter(Boolean).forEach(function (x) { var d = el("div", "stat"); if (x[0] == null) d.appendChild(el("span", "num", fmt(x[2]))); else if (x[0]) d.appendChild(money(x[0])); else d.appendChild(el("span", "num", "None")); d.appendChild(el("small", null, x[1])); st.appendChild(d); });
    if (!LD && st.childNodes.length) ip.appendChild(st);
    if (i.equip && !LD && (i.bands || i.rolls.length)) ip.appendChild(rollBox(i));   // equips with grades: Price by grade covers it
    var smx = scrollMath(i.item); if (smx) ip.appendChild(smx);
    // Where to buy shows only what can still be bought: gone and sold listings drop off (one you marked sold yourself
    // stays, struck through, until enough players agree)
    var SSEL = statSel(i);
    var buyRows = buyList(i, SSEL);
    // Stage 5: the card asks the same function the board does, on the clock the board's pick was made on, so the two
    // cannot drift apart
    var nowH = i.bestAt || Date.now(), cheap = cheapestNow(i, nowH, SSEL);
    // the card leads with Where to buy (owner's pick, Nov 28 2026: option A). Sorting is by its column headings, the
    // way a spreadsheet sorts: Price first, cheapest first, with shops whose room was read ahead of the rest
    // Two tabs, one list at a time (owner, Nov 30 2026): Where to buy, every time a card opens, and Recent sales. A
    // Discord sale link opens on Recent sales.
    // Recent sales shows one sale once: the same seller, item and price within 10 minutes is one sale, however many
    // scanners saw it (the Partner's Steel Slain at 320K came in four times on Nov 21)
    var sales = saleList(i, SSEL);
    var soldView = state.list === "sales";
    var wt = el("div", "wtb"), tabs = el("div", "ltabs"); tabs.setAttribute("role", "tablist");
    var upN = buyRows.filter(function (x) { return x.st !== "sold"; }).length;   // the count is of listings you can still buy
    [["buy", "Where to buy", upN], ["sales", "Recent sales", sales.length]].forEach(function (t) {
      var on = (t[0] === "sales") === soldView, b = el("button", "ltab" + (on ? " on" : "")); b.type = "button"; b.setAttribute("role", "tab"); b.setAttribute("aria-selected", on);
      b.appendChild(el("b", null, t[1])); b.appendChild(el("small", null, t[2] ? fmt(t[2]) : "none"));
      b.addEventListener("click", function () { if (on) return; state.list = t[0]; renderItem(); });
      tabs.appendChild(b);
    });
    wt.appendChild(tabs);
    var stk = stocked(i, buyRows), stkS = stocked(i, sales); BUYSORT = sortKey(BUYSORT, stk, "seen"); SALESORT = sortKey(SALESORT, stkS, "seen");
    if (i.mix) buyRows = sortRows(i, buyRows, "seen", true);   // newest first, never by price
    else if (!soldView && buyRows.length > 1) wt.appendChild(sortMenu(stk)); if (!i.mix && soldView && sales.length > 1) wt.appendChild(sortMenu(stkS, true));
    ip.appendChild(wt);
    buyRows = linkFirst(i, i.mix ? buyRows : sortRows(i, buyRows, BUYSORT, true), false);
    // the shop of the deal that was pressed comes first, until the visitor picks another order
    if (CAME && BUYSORT === "price") buyRows = buyRows.filter(function (x) { return came(i, x); }).concat(buyRows.filter(function (x) { return !came(i, x); }));
    ip.appendChild(listHead("buy", stk, i.mix));
    var ls = el("div", "list lbuy" + (stk ? "" : " nostk"));
    if (soldView) { ip.lastChild.hidden = true; ls.hidden = true; }
    var cheapest = buyRows.filter(function (x) { return !x.chat && x.st !== "sold" && !countGuessed(i, x); }).reduce(function (m, x) { return !m || x.u < m.u ? x : m; }, null);
    // the highlighted row is the one the headline shows, when it is in the list (Stage 5); an equip priced clean keeps its own
    if (!cleanTyp(i) && cheap && buyRows.indexOf(cheap) >= 0) cheapest = cheap;
    buyRows.slice(0, 40).forEach(function (x) { var r0 = listRow(i, x, "buy", LD); if (x === cheapest && !i.mix) r0.classList.add("cheap"); linkMark(i, x, r0, false); ls.appendChild(r0); });
    linkNote(i, ls, buyRows, false);
    // sold or gone since the list was drawn: said, never another shop passed off as the deal. It names no shop and no price
    if (CAME && CAME.item === i.item && !buyRows.some(function (x) { return came(i, x); })) { var cg = el("div", "li dealgone camegone"); cg.appendChild(el("small", null, CAME_GONE + (buyRows.length ? CAME_REST : ""))); ls.insertBefore(cg, ls.firstChild); }
    if (!buyRows.length) { var e0 = el("div", "li"); e0.appendChild(el("small", null, "None up right now. Its price still counts trade chat and streams.")); ls.appendChild(e0); }
    else if (buyRows.length > 40) ls.appendChild(el("div", "li lmore", "Showing the first 40 of " + fmt(buyRows.length) + ". Sort by another column to see others."));
    // Stage 5: a fresh listing far under what the item sells for is in this list but is never Cheapest now; say so, or
    // the list and the headline look like they disagree. Older listings need no note: their rows are dimmed and dated.
    if (!soldView && !cleanTyp(i) && cheap) {
      var ncw = notCounted(i, nowH, SSEL, cheap);
      if (ncw.floor) ls.insertBefore(el("div", "li ncnote", ncw.floor + (ncw.floor > 1 ? " listings here are" : " listing here is") + " priced far under what this usually sells for, so " + (ncw.floor > 1 ? "they are" : "it is") + " not counted as Cheapest now. " + (ncw.floor > 1 ? "They" : "It") + " may be real or a misread: check the price in the shop."), ls.firstChild);
    }
    ip.appendChild(ls); if (!soldView) { var mb = mineBox(i); if (mb) ip.appendChild(mb); }
    // Recent sales: closed below the listings, its newest sale on the button
    // Recent sales, in the same place as Where to buy when its tab is picked
    var sw = { box: el("section", "salesw ltab-sales"), open: soldView }; sw.body = sw.box; if (!soldView) sw.box.hidden = true;
    if (sw.open) {
      if (sales.length) { var stk2 = stocked(i, sales); SALESORT = sortKey(SALESORT, stk2, "seen"); sw.body.appendChild(listHead("sales", stk2, i.mix)); var sl = el("div", "list lsales" + (stk2 ? "" : " nostk")); var srt = linkFirst(i, sortRows(i, sales, i.mix ? "seen" : SALESORT, false), true); srt.slice(0, 40).forEach(function (x) { var r1 = listRow(i, x, "sales", LD); linkMark(i, x, r1, true); sl.appendChild(r1); }); linkNote(i, sl, srt, true); sw.body.appendChild(sl); }
      else sw.body.appendChild(el("p", "note", "No sales seen yet."));
    }
    ip.appendChild(sw.box);
    // the header's few numbers: cheapest up now, typical (for an equip, its busiest grade), last sale, 24h move
    var hs = el("dl", "hstat"), doubt = "";
    var hstat = function (lbl, val, cls, tip) { var d = el("div", "hsv" + (cls ? " " + cls : "")); d.appendChild(el("dt", null, lbl)); var dd = el("dd"); if (typeof val === "number") dd.appendChild(money(val)); else dd.appendChild(val); d.appendChild(dd); if (tip) d.title = tip; hs.appendChild(d); };
    // Dec 15 2026: the same pick as the board and the guides (freshFirst): the lowest price seen in the last 2 hours, and
    // only when nothing is that fresh, the lowest of the day. A plain minimum showed a 3 hour old listing here while the
    // board showed a fresher, slightly dearer one for the same item.
    // an equip priced clean (owner's call, Nov 30 2026): Cheapest now and Typical are both for a clean copy, and say so;
    // scrolled and failed copies are priced in Price by stat and listed in Where to buy with their tags
    if (cleanTyp(i)) {
      var ccb = cleanCheap(i);
      if (ccb) hstat("Cheapest now · Clean · " + ago(ccb.t), ccb.u, "good", sname(ccb) + (where(ccb) ? ", " + where(ccb) : ""));
      else hstat("Cheapest now · Clean", el("span", "hnone", "None up"), null, "No clean copy is up right now. Scrolled and failed copies are in Where to buy.");
      hstat("Typical · Clean", i.typ, null, "What a clean copy sells for: read in game, no scroll used. " + full);
    } else {
      // a stack sells whole: when the cheapest is a stack, Cheapest now is what that stack costs, and says so
      if (cheap) { var cw = !(cheap.n > 1) && cheap.q > 1 && cheap.q < 50; var cv = cheap.u; if (cw) { cv = el("span"); cv.appendChild(money(cheap.p)); cv.appendChild(el("small", "each", " " + M(cheap.u) + " each")); }
        hstat((cw ? "Cheapest now · stack of " + cheap.q : "Cheapest now") + " · " + ago(cheap.t), cv, "good", "Last seen " + ago(cheap.t) + ". " + (cw ? short(cheap.u) + " each. " : "") + sname(cheap) + (where(cheap) ? ", " + where(cheap) : "")); }
      // the three numbers (the owner OK'd the look Dec 1 2026): what it sells for, what to list at to sell soon, and the
      // price under which it is a good buy. Items still on the old typical keep that one number.
      // A price the rest of the site calls not sure (a lead on older sales, or doubted: firm() is false) gets no Sells for,
      // List at or Good buy under here either, only the range it sold at, in the item pages' words. Rule: a
      // doubtful price never drives a recommendation (e.g. Zenith Yellow Shades read Sells for 500K and
      // List at 500K from 4 sales between 150K and 1M, the newest 3 days old). Last sold and the sales count stay.
      if (i.v2 && i.v2.live && i.typ && !firm(i)) {
        var nsr = el("span"); if (i.hi > i.lo && short(i.lo) !== short(i.hi)) { nsr.appendChild(el("span", "num", short(i.lo))); nsr.appendChild(document.createTextNode(" to ")); nsr.appendChild(money(i.hi)); } else nsr.appendChild(money(i.typ));
        hstat("No sure typical yet", nsr, null, "The range is what was seen. " + full);
      } else if (i.v2 && i.v2.live && i.typ) {
        // thin or old evidence says so on the label itself: a phone shows no tooltip, and a price from 3 sales two days old
        // read like a busy market's. "seen sold": our scanners saw the listing go as sold, which is not a confirmed trade
        var thinS = i.basis === "old" || (i.typN || 0) <= 3, newestS = i.sales.reduce(function (m, x) { return Math.max(m, x.t); }, 0);
        hstat(thinS && LABELFIX ? "Sells for · seen sold " + ((i.typN || 0) === 1 ? "once" : (i.typN || 0) + " times") + (newestS ? ", newest " + ago(newestS) : "") : "Sells for", i.typ, null, "Recent sales, the newest counting most. Sales are listings our scanners saw go as sold. " + full);
        if (i.v2.npc) hstat("Sell to an NPC", i.v2.npc, null, "An NPC pays this for one, as much as List at would be or more, so don't list it for less.");
        else if (i.v2.la) hstat("List at", i.v2.la, null, i.v2.cheap ? "Just under the cheapest shop up now (" + short(i.v2.cheap) + "), never under 95% of Sells for. Listings at the going price sell 2 to 3 times as often as ones 5 to 20% above it." : "No other shop is up right now, so list at what it sells for.");
        if (i.v2.gb) hstat("Good buy under", i.v2.gb, null, "25% under Sells for. Listings under this go to Mega Deals if reselling should still make a profit.");
      } else if (i.typ) {
        hstat(askTyp(i) ? "Typical asking price" : "Typical", i.typ, null, full);
        // the board's own doubt about this price, in one plain line under the numbers. Never on "No sure typical yet": that
        // already says the price isn't sure, and it states no price that could be out of date
        doubt = LABELFIX && !i.equip && (i.flags || []).filter(function (f) { return /under what it was last week|x what it was last week|may be out of date/.test(f); })[0];
      }
    }
    var lastS = knownSale(i);
    if (i.mix) hstat("Price", el("span", "hnone", MIXSAY), null, MIXWHY);
    else if (lastS) {
      var lv = lastS.u, ls1 = (lastS.q || 1) > 1 && lastS.q < 50 && !(lastS.n > 1);      // a small stack sells whole: its price leads, as on Cheapest now
      if (ls1) { lv = el("span"); lv.appendChild(money(lastS.p)); lv.appendChild(el("small", "each", " " + M(lastS.u) + " each")); }
      hstat("Last sold" + (ls1 ? " · stack of " + lastS.q : "") + " · " + ago(lastS.t), lv, null, sname(lastS) + (where(lastS) ? ", " + where(lastS) : ""));
    }
    if (LD && i.equip && !EQNEW) {
      var shown = PBSHOW === i.item, pj = el("button", "pbjump" + (shown ? " on" : ""), shown ? "Hide price by stat" : "Price by stat"); pj.type = "button"; pj.setAttribute("aria-expanded", shown);
      pj.addEventListener("click", function () { PBSHOW = shown ? "" : i.item; if (shown) STATSEL[i.item] = null; renderItem(); if (!shown) setTimeout(function () { var t = document.querySelector("#ip .pbstat"); if (t) t.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, 30); });
      var pjd = el("div", "hsv hsjump"); pjd.appendChild(pj); hs.appendChild(pjd);
    }
    if (i.mv[0] != null) { var r24 = Math.round(i.mv[0] * 100); hstat("1 day", el("span", "num chg " + (r24 > 0 ? "up" : r24 < 0 ? "down" : "flat"), (r24 > 0 ? "▲ " : r24 < 0 ? "▼ " : "") + Math.abs(r24) + "%")); }
    // inside the numbers' box, so it moves with them into the card's header
    if (doubt) {
      var dm1 = /ask a median (\S+), well under/.exec(doubt), dm2 = /(\d+)% under what it was last week \((\S+)\)/.exec(doubt), dm3 = /([\d.]+)x what it was last week \((\S+)\)/.exec(doubt);
      hs.appendChild(el("div", "hdoubt", "⚠ May be out of date: " + (dm1 ? "shops today ask about " + dm1[1] + "." : dm2 ? Math.min(99, +dm2[1]) + "% under last week's " + dm2[2] + "." : dm3 ? dm3[1].replace(/\.0$/, "") + " times last week's " + dm3[2] + "." : doubt + ".")));
    }
    ip.appendChild(hs);
    // our extras: watch, sell, positions, moves, offers, base stats, price by roll
    ip.appendChild(itemBtns(i));
    var mvs = el("div", "mvs"); [["3 days", 1], ["7 days", 2]].forEach(function (x) { if (i.mv[x[1]] == null) return; var s = el("span"); s.appendChild(el("span", "lbl", x[0] + " ")); s.appendChild(moveTag(i.mv[x[1]])); mvs.appendChild(s); });
    if (!LD && mvs.childNodes.length) ip.appendChild(mvs);
    var of = offers(i), top = topOffer(of);
    if (top && !i.mix) { var bd = el("div", "bids"); bd.appendChild(document.createTextNode("Buyers in chat: " + (of.length === 1 ? "1 offer, " : of.length + " offers, top "))); bd.appendChild(money(top.u)); bd.appendChild(document.createTextNode(" · " + ago(top.t))); ip.appendChild(bd); }
    // listings with stats actually read (a trade chat "clean" tag alone has none)
    var withX = i.all.filter(function (x) { return x.x && !x.b && Object.keys(x.x).some(function (k) { return /^[A-Z]+$/.test(k) && k !== "SLOTS"; }); });
    if (withX.length && !(i.equip && (i.bands || i.rolls.length))) {   // equips have Price by roll above, which covers this
      var ksN = {}; withX.forEach(function (x) { var k = keyStat(i.item, x.x, x.xj); if (k) ksN[k] = (ksN[k] || 0) + 1; });
      var ks = Object.keys(ksN).sort(function (a, b) { return ksN[b] - ksN[a]; })[0] || keyStat(i.item, withX[0].x, withX[0].xj);
      // the first hover can be a clean pair: gloves and other armour that gain attack from scrolls are grouped by
      // attack as soon as any listing shows some, and the clean ones count as attack 0
      var attX = withX.filter(function (x) { return x.x.ATT != null || x.x.MATT != null; })[0];
      if (attX && ks !== "ATT" && ks !== "MATT" && ks !== "SUCCESS") ks = attX.x.MATT != null && attX.x.ATT == null ? "MATT" : "ATT";
      var noBaseAtt = (ks === "ATT" || ks === "MATT") && category(i.item) !== "Weapons" && !(fullBase(i.item).s || {})[ks];
      var groups = {};
      withX.forEach(function (x) { var v = x.x[ks]; if (v == null && noBaseAtt && x.x.SLOTS != null) v = 0; if (v == null) return; var bv = baseOf(i.item, x.x, ks); if (ks !== "SUCCESS" && (v < 0 || (bv != null ? v > bv * 2 + 40 : v > 250))) return; (groups[v] || (groups[v] = [])).push(x); });   // a roll twice the base is a misread, not a scroll job
      var vals = Object.keys(groups).map(Number).sort(function (a, b) { return b - a; });
      if (vals.length) {
        var sec = el("div", "subw pbs"); var h5 = sub4(); h5.appendChild(document.createTextNode("Price by " + (ks === "SUCCESS" ? "success rate" : ks))); h5.appendChild(infoTip("Read from hovered tooltips. Weapons group by attack, other equips by the stat buyers pay for on that slot. Defense only counts on shields. Click a row to jump to the newest one.")); sec.appendChild(h5);
        var tb = el("table"); var hr = el("tr"); ["Roll", "Seen", "Sold at", "Asking", "Cheapest"].forEach(function (h) { hr.appendChild(el("th", null, h)); }); tb.appendChild(hr);
        vals.forEach(function (v) {
          var g = groups[v], sold = g.filter(function (x) { return x.so; }).map(function (x) { return x.u; }), ask = g.filter(function (x) { return !x.so; }).map(function (x) { return x.u; });
          var tr = el("tr"); var c0 = el("td"); c0.appendChild(el("b", null, ks === "SUCCESS" ? v + "%" : ks + " " + v));
          var bv0 = baseOf(i.item, g[0].x, ks);
          if (bv0 != null && ks !== "SUCCESS") { var d = v - bv0; c0.appendChild(el("em", d > 0 ? "up" : d < 0 ? "down" : "", d === 0 ? " base" : " " + (d > 0 ? "+" : "") + d)); }
          tr.appendChild(c0); tr.appendChild(el("td", null, g.length));
          [sold.length ? median(sold) : 0, ask.length ? median(ask) : 0, ask.length ? Math.min.apply(null, ask) : 0].forEach(function (n) { var td = el("td"); if (n) td.appendChild(money(n)); tr.appendChild(td); });
          var newest = g.slice().sort(function (a, b) { return b.t - a.t; })[0];
          tr.className = "jump"; tr.title = "Click: jump to the newest one seen with this roll" + (newest && where(newest) ? " (" + where(newest) + ")" : "");
          tr.addEventListener("click", function () { jumpToStat(i, v, newest, ks); });
          tb.appendChild(tr);
        });
        sec.appendChild(tb); ip.appendChild(sec);
      }
    }
  }

  // ---------- activity panel
  // small tips that tell people what the site can do, as they use it: one card at a time, at most one new tip per
  // visit, each tip shown until it is closed or used and then never again. Never a pop-up over the board.
  var NUDGE = { s: 0, v: 0, off: 0, o: 0, done: {} };
  try { NUDGE = Object.assign(NUDGE, JSON.parse(localStorage.getItem("fm-nudge") || "{}")); NUDGE.done = NUDGE.done || {}; if (NUDGE.off) NUDGE.done.earn = 1;
    if (!sessionStorage.getItem("fm-visit")) { sessionStorage.setItem("fm-visit", "1"); NUDGE.v++; localStorage.setItem("fm-nudge", JSON.stringify(NUDGE)); } } catch (e) {}
  var TIP_REF = (function () { try { return document.referrer || ""; } catch (e) { return ""; } })();
  function tipSave() { try { localStorage.setItem("fm-nudge", JSON.stringify(NUDGE)); } catch (e) {} }
  function tipHit(id, what) { try { if (navigator.webdriver) return; navigator.sendBeacon("https://api.maplefm.gg/hit", new Blob([JSON.stringify({ p: "#tip:" + id + ":" + what, r: "", q: "" })], { type: "text/plain" })); } catch (e) {} }
  function tipWatchN() { var n = 0; for (var k in WATCH) n++; return n; }
  var TIPS = [
    { id: "stream", when: function () { return /twitch\.tv|streamlabs|kick\.com|youtube\.com/i.test(TIP_REF) || NUDGE.v >= 4; },
      b: "Stream MapleStory?", t: "Add !price to your chat. Viewers type an item and get its FM price in seconds.", go: "Set up !price", href: "/streamers.html" },
    { id: "watch", when: function () { return NUDGE.o >= 3 && !tipWatchN() && state.sel; },
      b: "Keep an eye on a price", t: "Watch an item and the board marks it when the price moves.",
      arg: function () { return state.sel; }, go: function (n) { return "Watch " + n; }, act: function (n) { if (!n) return; WATCH[n] = { t: Date.now() }; saveLS("fm-watch", WATCH); try { renderView(); } catch (e) {} } },
    { id: "dm", when: function () { return tipWatchN() > 0 && !loadLS("fm-digest", false) && NUDGE.v >= 2; },
      b: "Your watchlist, in Discord", t: "A free DM once a day with your watched items' prices.", go: function () { return ME_ACCT ? "Turn on Daily DM" : "Sign in with Discord"; },
      act: function () { if (!ME_ACCT) { toLogin(); return; } saveLS("fm-digest", true); try { digestBtn(); } catch (e) {} tipHit("dm", "on"); } },
    { id: "earn", when: function () { return (NUDGE.s >= 3 || NUDGE.v >= 2) && !(ME_ACCT && ME_ACCT.watchers && ME_ACCT.watchers.length); },
      b: "Put the shops you browse on Club FM", t: "Every sale you catch counts toward your Scanner Rank. Free, never touches your game.", go: "Earn by scanning", href: "contribute.html" },
    { id: "discord", when: function () { return NUDGE.v >= 3 && !ME_ACCT; },
      b: "Club FM on Discord", t: "Price of the day, the market close and big sales as they happen.", go: "Join the Discord", href: "https://discord.gg/cXnVBTUUPk" }
  ];
  function earnNudge(searched) {
    if (searched) { NUDGE.s++; NUDGE.o++; tipSave(); setTimeout(function () { earnNudge(0); }, 1500); return; }
    if ($("nudge")) return;
    var cur = null; try { cur = sessionStorage.getItem("fm-tip"); } catch (e) {}
    var tip = null;
    for (var k = 0; k < TIPS.length; k++) {
      var T = TIPS[k]; if (NUDGE.done[T.id]) continue;
      if (cur && cur !== T.id) continue;          // one tip per visit: keep showing the one already picked
      try { if (T.when()) { tip = T; break; } } catch (e) {}
    }
    if (!tip) return;
    if (!cur) { try { sessionStorage.setItem("fm-tip", tip.id); } catch (e) {} tipHit(tip.id, "show"); }
    var done = function (what) { NUDGE.done[tip.id] = 1; if (tip.id === "earn") NUDGE.off = 1; tipSave(); tipHit(tip.id, what); c.remove(); };
    var c = el("div", "nudge"); c.id = "nudge"; c.setAttribute("role", "note");
    var x = el("button", "nx", "×"); x.type = "button"; x.setAttribute("aria-label", "Close");
    x.addEventListener("click", function () { done("close"); });
    var t = el("div"); t.appendChild(el("b", null, tip.b)); t.appendChild(el("span", null, tip.t));
    var arg = tip.arg ? tip.arg() : null, label = typeof tip.go === "function" ? tip.go(arg) : tip.go;
    var a = el(tip.href ? "a" : "button", "ngo", label);
    if (tip.href) { a.href = tip.href; if (/^https?:/.test(tip.href)) { a.target = "_blank"; a.rel = "noopener"; } a.addEventListener("click", function () { done("go"); }); }
    else { a.type = "button"; a.addEventListener("click", function () { done("go"); tip.act(arg); }); }
    c.appendChild(t); c.appendChild(a); c.appendChild(x); if (window.FMTIP) window.FMTIP(c); else document.body.appendChild(c);   // the front page has its own place for it, over nothing
  }
  setTimeout(function () { earnNudge(0); }, 8000);
  // under the card: the item's full page (price history, quests, drops) and, quietly, where the price came from
  var ITEMPAGES = {};
  function itemSlug(n) { return String(showName(n)).toLowerCase().replace(/%/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); }
  // the player market: one small list for the whole board, fetched when an item is first opened
  var MKT = { at: 0, L: null, p: null };
  var MKTPOS = {};
  function mktLoad() {
    if (MKT.L && Date.now() - MKT.at < 60000) return Promise.resolve(MKT.L);
    if (MKT.p) return MKT.p;
    MKT.p = fetch("https://api.maplefm.gg/market?world=" + WORLD).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { MKT.p = null; MKT.at = Date.now(); MKT.L = j && j.listings || []; return MKT.L; })
      .catch(function () { MKT.p = null; return MKT.L || []; });
    return MKT.p;
  }
  var MOBS = null, MOBS_P = null;
  function mobsLoad() { if (MOBS) return Promise.resolve(MOBS); if (!MOBS_P) MOBS_P = fetch("/data/mobs.json?d=" + new Date().toISOString().slice(0, 10)).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }).then(function (j) { MOBS = j || {}; return MOBS; }); return MOBS_P; }
  function dropsBox(n, ip) {
    var g = guideFor(n); if (!g || !g.d || !g.d.length) return;
    mobsLoad().then(function (M) {
      if (state.sel !== n || !ip.isConnected || ip.querySelector(".drops")) return;
      // the regular drops first (best rate first), quest-only drops after
      var list = g.d.slice().sort(function (a, b) { return (a[5] || 0) - (b[5] || 0) || (b[2] || 0) - (a[2] || 0) || (a[1] || 0) - (b[1] || 0); });
      var box = el("div", "drops"), h = el("div", "dh"); h.appendChild(el("b", null, "Dropped by")); h.appendChild(el("span", null, list.length === 1 ? "where to farm it" : list.length + " monsters · where to farm it")); box.appendChild(h);
      var row = el("div", "dmobs");
      list.slice(0, 8).forEach(function (d) {
        var m = M[d[0]], a = el(m ? "a" : "div", "dmob");
        if (m) { a.href = "/monster/" + m[2] + "/"; a.title = d[0] + " · see its drops, stats and maps"; }
        var pic = el("span", "dpic");
        if (m && m[0]) { var im = new Image(); im.alt = ""; im.loading = "lazy"; im.src = LIVE + "data/sprite/" + m[0] + ".gif"; im.onerror = function () { im.remove(); }; pic.appendChild(im); }
        a.appendChild(pic);
        var t = el("span", "dtx"); t.appendChild(el("b", null, d[0]));
        var lv = d[1] || (m && m[1]) || 0, where = (m && m[3]) || d[4] || "";
        t.appendChild(el("small", null, [lv ? "Lv " + lv : "", d[2] != null ? d[2] + "%" : "", d[5] ? "on the quest" : "", where].filter(Boolean).join(" · ")));
        a.appendChild(t); row.appendChild(a);
      });
      box.appendChild(row);
      if (list.length > 8) { var more = el("a", "dmore", "+" + (list.length - 8) + " more monsters"); more.href = ITEMPAGES[n] && idOf(n) ? "/item/" + itemSlug(n) + "/" : "/monsters/"; box.appendChild(more); }
      var gd = ip.querySelector(".gdrops");
      if (gd) { gd.style.minHeight = ""; gd.appendChild(box); return; }
      // listings-first card: drops live in More stats, and only while it's open
      if (ip.querySelector(":scope > .wtb")) { var mb = ip.querySelector(".morew.open > .cfbody"); if (mb) mb.appendChild(box); return; }
      var mk = ip.querySelector(".mkt"); ip.insertBefore(box, mk ? mk.nextSibling : (ip.children[1] || null));
    });
  }
  // Report a wrong price: the item, what the card showed and an optional note go to our review inbox. No sign-in;
  // 10 a day from one browser (the Worker holds the same limit per visitor).
  function wrongLink(n, ip) {
    var a = el("button", "wrongl", "Report a wrong price"); a.type = "button";
    a.addEventListener("click", function () {
      if (ip.querySelector(".wrongf")) return;
      var i = D ? D.list.filter(function (x) { return x.item === n; })[0] : null;
      var day = new Date().toISOString().slice(0, 10), used = loadLS("fm-wrong", {});
      var box = el("div", "wrongf"); box.setAttribute("role", "group"); box.setAttribute("aria-label", "Report a wrong price");
      box.appendChild(el("b", null, "What looks wrong?"));
      var ta = document.createElement("textarea"); ta.maxLength = 300; ta.rows = 2; ta.placeholder = "Optional: what you think it sells for, or what's off"; box.appendChild(ta);
      var row = el("div", "wrongb"), go = el("button", "pbtn", "Send"), no = el("button", "pbtn", "Cancel"); go.type = no.type = "button";
      var msg = el("small", "wrongm"); row.appendChild(go); row.appendChild(no); row.appendChild(msg); box.appendChild(row);
      no.addEventListener("click", function () { box.remove(); });
      go.addEventListener("click", function () {
        if ((used[day] || 0) >= 10) { msg.textContent = "That's 10 reports today from this browser. Thanks, try again tomorrow."; return; }
        go.disabled = true; msg.textContent = "Sending…";
        var body = { i: n, typ: i ? Math.round(i.typ || 0) : 0, best: i ? Math.round(i.best || 0) : 0, last3: i ? Math.round(i.last3 || 0) : 0, ls: i && i.lastSale ? Math.round(i.lastSale.u || 0) : 0, note: ta.value.slice(0, 300) };
        answer("https://api.maplefm.gg/wrongprice", { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(ALTW ? Object.assign({ w: WORLD }, body) : body) }).then(function (r) {
          if (r.status === 429) { msg.textContent = "That's 10 reports today. Thanks, try again tomorrow."; return; }
          if (!r.ok) throw 0;
          used = {}; used[day] = (loadLS("fm-wrong", {})[day] || 0) + 1; saveLSRaw("fm-wrong", JSON.stringify(used));
          box.textContent = ""; box.appendChild(el("b", null, "Thanks, sent. We check every report."));
        }).catch(function () { go.disabled = false; msg.textContent = "Couldn't send. Try again in a minute."; });
      });
      // the button can sit inside the More stats fold: the box opens right above the row the button is in
      var foot = a.closest(".ifoot"); if (foot && foot.parentNode) foot.parentNode.insertBefore(box, foot); else ip.appendChild(box);
      ta.focus();
    });
    return a;
  }
  var renderItemBody = renderItem0;
  renderItem0 = function () {
    renderItemBody();
    var n = state.sel, ip = $("ip"); if (!n || !ip || !ip.firstChild) return;
    var f = el("div", "ifoot");
    var fb = el("div", "ifbtns");
    var fbtn = function (href, ico, big, small, cls) { var x = el("a", "ifb" + (cls ? " " + cls : "")); x.href = href; x.appendChild(el("span", "ifi", ico)); var tx = el("span", "ift"); tx.appendChild(el("b", null, big)); tx.appendChild(el("small", null, small)); x.appendChild(tx); x.appendChild(el("span", "ifa", "→")); return x; };
    if (ITEMPAGES[n] && idOf(n)) fb.appendChild(fbtn("/item/" + itemSlug(n) + "/", "📈", D.byName[n] && D.byName[n].mix ? "Full page" : "Full price history", D.byName[n] && D.byName[n].mix ? "Quests, drops and crafting" : "Charts, quests and drops"));
    fb.appendChild(fbtn("/market.html#new=" + encodeURIComponent(n), "🏷️", "Sell yours", "List it on maplefm.gg", "isell"));
    f.appendChild(fb);
    var e = el("p", "iearn");
    e.appendChild(wrongLink(n, ip)); f.appendChild(e);
    ip.appendChild(f);
    // members' own listings for this item: shown apart from the shop listings and never counted in the price
    // listings that arrive after this card is on screen go at its foot, so nothing the reader is looking at jumps
    // down, and they stay there when the card redraws; once the listings are loaded, new cards show them at the top
    if (!(n in MKTPOS)) MKTPOS[n] = MKT.L ? "top" : "foot";
    var addMkt = function (L) {
      if (state.sel !== n || !ip.isConnected || ip.querySelector(".mkt")) return;
      var late = MKTPOS[n] === "foot";
      var mine = (L || []).filter(function (l) { return l.item === n; }).sort(function (a, b) { return (a.status === "pending") - (b.status === "pending") || a.price - b.price; });
      if (!mine.length) return;
      var box = el("div", "mkt"), h = el("div", "mkh"); h.appendChild(el("b", null, "Listed on maplefm.gg")); h.appendChild(el("span", null, mine.length + (mine.length === 1 ? " member listing" : " member listings") + " · not counted in the price"));
      box.appendChild(h);
      mine.slice(0, 5).forEach(function (l) {
        var r = el("a", "mkr"); r.href = "/market.html#l=" + l.id;
        r.appendChild(el("b", null, M(l.price) + (l.qty > 1 ? " ea" : "")));
        r.appendChild(el("span", "mkw", [l.stats, l.qty > 1 ? "x" + l.qty : "", l.ign || l.seller.name, l.status === "pending" ? "buyer on it" : ""].filter(Boolean).join(" · ")));
        r.appendChild(el("span", "mkv", "View listing →")); box.appendChild(r);
      });
      if (mine.length > 5) { var m = el("a", "mkr mkmore", "All " + mine.length + " listings →"); m.href = "/market.html#q=" + encodeURIComponent(showName(n)); box.appendChild(m); }
      if (ip.querySelector(":scope > .salesw")) { ip.insertBefore(box, ip.querySelector(":scope > .salesw")); return; }   // listings-first card: right under Where to buy
      if (late) ip.insertBefore(box, ip.querySelector(":scope > .ifoot")); else ip.insertBefore(box, ip.children[1] || null);   // the card may have redrawn since: its own foot
    };
    // already loaded: drawn with the card in the same frame; still on its way: added at the card's foot when it lands
    if (MKT.L) { addMkt(MKT.L); if (Date.now() - MKT.at > 60000) mktLoad(); } else mktLoad().then(addMkt);
    // where to farm it: the monsters that drop it, with their picture, up near the price
    dropsBox(n, ip);
    // a roll asked for in the search: jump to its row in "Price by ATT", or say none has been seen
    if (PENDROLL && PENDROLL.n === n && (PENDROLL.k === "CLEAN" || ladItem())) PENDROLL = null;   // the price ladder picked the grade already
    if (PENDROLL && PENDROLL.n === n) {
      var want = PENDROLL.k + " " + PENDROLL.v, row = ip.querySelector('.rollbox .rc[data-k="' + PENDROLL.k + '"][data-abs="' + PENDROLL.v + '"]') || [].filter.call(ip.querySelectorAll(".pbs tr.jump"), function (tr) { return tr.firstChild && new RegExp("^" + want + "(\\D|$)").test(tr.firstChild.textContent); })[0];
      PENDROLL = null;
      if (row && row.classList.contains("rc")) { ROLLOPEN = {}; ROLLOPEN[n + "|" + row.dataset.k + "|" + row.dataset.g] = 1; var rb0 = ip.querySelector(".rollbox"); var nb0 = rollBox(D.byName[n]); rb0.replaceWith(nb0); setTimeout(function () { var o = nb0.querySelector(".rc.on"); if (o) o.scrollIntoView({ block: "center" }); }, 50); }
      else if (row) setTimeout(function () { row.scrollIntoView({ block: "center" }); row.click(); }, 50);
      else ROLLMISS = { n: n, want: want };
    }
    if (ROLLMISS && ROLLMISS.n === n) { var nn = el("p", "rollmiss", "No " + showName(n) + " with " + ROLLMISS.want + " seen yet. The rolls that have been seen are below."); ip.insertBefore(nn, ip.children[1] || null); }
    else ROLLMISS = null;
  };
  function renderActivity() {
    var box = $("act"); if ($("activity").hidden) return; box.textContent = "";
    // 30D only when the page holds 30 days of sales. The finished board holds 7, and 30D showed those same numbers (Dec 26 2026)
    var seg = $("aseg"), more = D.sales.some(function (l) { return Date.now() - l.t > 28 * DAY; }); seg.textContent = more ? "" : "Last 7 days"; seg.className = more ? "seg" : ""; if (!more) state.actDays = 7;
    if (more) [[7, "7D"], [30, "30D"]].forEach(function (x) { var b = el("button", null, x[1]); b.type = "button"; b.setAttribute("aria-pressed", state.actDays === x[0]); b.addEventListener("click", function () { state.actDays = x[0]; renderActivity(); }); seg.appendChild(b); });
    var now = Date.now(), S = D.sales.filter(function (l) { return now - l.t <= state.actDays * DAY; });
    if (!S.length) S = D.sales.slice();
    var mes = 0, units = 0, byH = {}, byD = {}, byI = {}, grid = {};
    S.forEach(function (l) { mes += l.p; units += l.q; var d = new Date(l.t), h = d.getHours(), wd = d.getDay(); byH[h] = (byH[h] || 0) + l.p; byD[wd] = (byD[wd] || 0) + l.p; byI[l.i] = (byI[l.i] || 0) + l.p; grid[wd + "|" + h] = (grid[wd + "|" + h] || 0) + l.p; });
    var spanD = S.length ? Math.max(1, (Math.max.apply(null, S.map(function (l) { return l.t; })) - Math.min.apply(null, S.map(function (l) { return l.t; }))) / DAY) : 1;
    var top = function (o) { return Object.keys(o).sort(function (a, b) { return o[b] - o[a]; })[0]; };
    var WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], ph = top(byH), bd = top(byD), ti = top(byI);
    var hr = function (h) { h = +h; return (h % 12 || 12) + (h < 12 ? "a" : "p"); };
    var kp = el("div", "kpis");
    [[M(mes), "Mesos traded"], [fmt(units), "Units sold"], [M(mes / spanD), "Mesos / day"], [ph != null ? hr(ph) : "–", "Peak hour"], [bd != null ? WD[bd] : "–", "Busiest day"], [ti || "–", "Top item"]].forEach(function (x) { var d = el("div", "stat"); var b = el("b", null, x[0]); b.title = plain(x[0]); d.appendChild(b); d.appendChild(el("small", null, x[1])); kp.appendChild(d); });
    box.appendChild(kp);
    function bars(title, note, keys, vals, lab, peak) {
      var w = el("div", "bars"); var h = sub4(); h.appendChild(document.createTextNode(title)); w.appendChild(h);
      var mx = Math.max.apply(null, keys.map(function (k) { return vals[k] || 0; }).concat([1]));
      var g = el("div", "bg");
      keys.forEach(function (k) {
        var v = vals[k] || 0, c = el("div", "bc" + (String(k) === String(peak) ? " peak" : "")); var b = el("i"); b.style.height = Math.max(v ? 4 : 1, Math.round(100 * v / mx)) + "%"; c.appendChild(b);
        c.appendChild(el("span", null, lab(k))); c.title = lab(k, true) + ": " + fmt(v) + " mesos traded"; g.appendChild(c);
      });
      w.appendChild(g); w.appendChild(el("p", "note", note)); return w;
    }
    var hours = []; for (var h = 0; h < 24; h++) hours.push(h);
    var charts = el("div", "charts");
    charts.appendChild(bars("When the market trades, by hour", "Mesos traded per hour, your local time. Gold is the busiest.", hours, byH, function (k, full) { return full || k % 3 === 0 ? hr(k) : ""; }, ph));
    charts.appendChild(bars("By day of the week", "Mesos traded per day. Gold is the busiest.", [0, 1, 2, 3, 4, 5, 6], byD, function (k) { return WD[k]; }, bd));
    box.appendChild(charts);
    var rh = el("div", "acthead"); rh.appendChild(el("b", null, "Recent sales")); rh.appendChild(el("small", null, "item · who sold it · when")); rh.appendChild(el("small", "r", "price each")); box.appendChild(rh);
    var rows = el("div", "actrows");
    S.slice().sort(function (a, b) { return b.t - a.t; }).slice(0, 60).forEach(function (l) { var d = el("div"); var t = el("span"); t.appendChild(el("b", null, l.i)); t.appendChild(el("small", null, " " + sname(l) + " · " + ago(pubT(l)))); d.appendChild(t); d.appendChild(money(l.p)); d.dataset.item = l.i; d.style.cursor = "pointer"; d.addEventListener("click", function () { pick(l.i); }); rows.appendChild(d); });
    box.appendChild(rows);
  }

  // ---------- alert
  var DSEEN = loadLS("fm-deal-seen", {}), seenDeals = null, armed = false, baseTitle = document.title, titleTimer = null;
  // Deal alerts are for club members only. Opening the site once with #vip=CODE turns them on for that
  // browser; the page only holds a hash of the code. It keeps them off other visitors' screens, it is not a lock.
  var MINPROF = loadLS("fm-min-profit", 50000), ALERTHOT = [];
  // ---------- anonymous feedback, sent to a Google Form that only the site owner can read. Nothing that identifies the sender is sent.
  // form: the form's /formResponse address; text, topic, ctx: the entry ids of its three questions.
  var FEEDBACK = { form: "https://docs.google.com/forms/d/e/1FAIpQLSfflhlu7sS4uYQPETjJictXyr9p4TXvA2pTwh2bcBNnHWX_pA/formResponse",
    text: "entry.1055486770", topic: "entry.378867292", ctx: "entry.1773285608" };
  // (the one parseMesos is above, by the watch list: one reading of a typed price everywhere)
  // ---------- settings that follow your Discord sign-in
  // Signed in, the board's own settings (watchlist, positions, filters, theme, club key...) are kept with the
  // account, so a cleared browser or another PC gets them back. Nothing is sent when you are not signed in.
  var ACCT = "https://api.maplefm.gg", ME_ACCT = null, syncTimer = null;
  // On the other pages the header (head.js) keeps "nobody is signed in" for ten minutes. It ends with the press on any way to sign in
  function signsIn() { if (getLS("fm-in") !== "2") saveLSRaw("fm-in", "1"); }
  function toLogin() { signsIn(); location.href = ACCT + "/login?back=home"; }
  ["click", "auxclick"].forEach(function (k) { document.addEventListener(k, function (e) { var l = e.target.closest && e.target.closest('a[href*="/login"]'); if (l && l.href.indexOf(ACCT + "/login") === 0) signsIn(); }, true); });
  // fm-tiers-seen (every scanner's tier, to celebrate a move) is not kept with the account: it is a copy of public data,
  // grew with every scanner to a quarter of a large account's settings, and was saved again on every board refresh.
  var SYNC_KEYS = ["fm-watch", "fm-watch-th", "fm-watch-seen", "fm-pos", "fm-trades", "fm-fee", "fm-pf-period", "fm-sell", "fm-sell-hide", "fm-sold", "fm-min-profit", "fm-night", "fm-activity", "fm-fast-pct", "fm-sound", "fm-me", "fm-sell-src", "fm-buy-sort", "fm-club", "fm-fb-tuck", "fm-ranks-open", "fm-gatherer", "fm-upd-hide", "fm-digest"];
  function syncBlob() {
    var o = {};
    SYNC_KEYS.forEach(function (k) { try { var v = localStorage.getItem(k); if (v != null && k === "fm-watch-seen") try { var w = JSON.stringify(pruneSeen(JSON.parse(v))); if (w !== v) { v = w; localStorage.setItem(k, w); } } catch (e) {} if (v != null) o[k] = v; } catch (e) {} });
    return o;
  }
  // The trade journal is merged, never replaced (Dec 22 2026). The account used to keep whichever device saved last, so
  // a trade logged on a phone was gone for good once a PC left open saved its own older list. fm-trades-base holds the
  // trade ids both sides had at the last save: a trade in it that one side no longer has was deleted there, a trade not
  // in it is new. Without it, see firstMeet.
  var DIRTY_KEYS = {}, SYNC_FULL = false, SYNC_OFF = false;
  function tradesOf(v) { try { var a = JSON.parse(v || "null"); return Array.isArray(a) ? a : null; } catch (e) { return null; } }
  function mergeTrades(theirs, mine, was, odd) {
    if (!theirs) return mine; var first = !was; was = was || {};
    var gone = goneOf("fm-trades"), has = {}, there = {}, no = [], J = JSON.stringify; theirs.forEach(function (t) { there[t.id] = t; }); mine.forEach(function (t) { has[t.id] = 1; });
    // was: per trade a sum of what both sides had, or 1 when only its id is known
    var same = function (t) { return was[t.id] === sumOf(J(t)); }, known = function (t) { return typeof was[t.id] === "string"; };
    // nothing but the world is new in it: the answer is given for all trades at once, and doesn't bring back one deleted elsewhere
    var world = function (t) { var o = Object.assign({}, t); delete o.w; return same(t) || known(t) && [o, Object.assign({}, t, { w: "Windia" }), Object.assign({}, t, { w: "Zenith" })].some(function (x) { return was[t.id] === sumOf(J(x)); }); };
    var l = mine.map(function (t) {
      var a = there[t.id];
      if (!a) {   // deleted there, or new here
        if (gone[t.id] != null) return null; if (!was[t.id]) return t;
        if (!known(t) || world(t)) return null; no.push({ k: "fm-trades", mine: t }); return odd ? null : t;
      }
      if (J(a) === J(t) || same(t)) return a; if (same(a) && !odd) return t;
      no.push({ k: "fm-trades", mine: t, theirs: a }); return a;   // changed on both: the account's stays, this one is set aside
    }).concat(theirs.filter(function (a) {
      // taken off here. Not when both sides had already gone without it: then it was put back on another device
      if (has[a.id] || gone[a.id] == null || !first && !was[a.id]) return !has[a.id]; if (!known(a) || world(a)) return false;
      no.push({ k: "fm-trades", mine: null, theirs: a }); return true;   // deleted here and changed there: it stays
    })).filter(Boolean);
    if (setAside(no)) return l; SYNC_FULL = true; return mine;
  }
  // a list brought in or merged: written like one changed here, so what it no longer has counts as removed from now on
  function keepList(k, text) {
    if (!LISTKEY.test(k)) { saveLSRaw(k, text); return; }
    try { putList(k, readJ(text), text); } catch (e) { SYNC_FULL = true; }
  }
  function setTrades(list) {
    if (JSON.stringify(list) === JSON.stringify(TRADES)) return false;
    TRADES = list; keepList("fm-trades", JSON.stringify(TRADES)); syncPOS(); if (state.tab === "pos" && D) render(); return true;
  }
  // The other settings merge the same way, against the copy both sides last had (fm-sync-base): what changed only there
  // is taken, what changed only here is kept. The watch list, the sell list and its hidden rows merge entry by entry, so
  // an entry changed on one device and removed on the other stays: nothing a player entered is lost to a tie.
  function readJ(v) { try { return JSON.parse(v || "null"); } catch (e) { return null; } }
  function mergeMap(th, me, was, k, odd, no) {
    var o = {}, J = JSON.stringify, gone = k ? goneOf(k) : {}, name = function (n, x) { return x ? Object.assign({ i: n }, x) : null; };
    Object.keys(Object.assign({}, th, me)).forEach(function (n) {
      var a = th[n], b = me[n], w = was[n], here = J(b) !== J(w), there = J(a) !== J(w), v = !here ? a : !there || a == null ? b : b == null ? a : b;
      // missing here, but nobody took it off: an older tab wrote a list without it
      if (k && b == null && a != null && gone[n] == null) v = a;
      // the same tab's values don't count against the account's, only what is new in it
      else if (odd && b != null) { v = a != null ? a : w != null || gone[n] != null ? null : b; if (here && J(v) !== J(b)) no.push({ k: k, mine: name(n, b), theirs: name(n, a) }); }
      // taken off on one side and changed on the other: it stays, and is set aside to look at
      else if (k && w != null && here && there && (a == null || b == null)) { if (v != null) no.push({ k: k, mine: name(n, b), theirs: name(n, a) }); }
      else if (k === "fm-watch" && a != null && b != null && here && there && J(a) !== J(b)) { v = a; no.push({ k: k, mine: name(n, b), theirs: name(n, a) }); }
      if (v != null) o[n] = v;
    }); return o;
  }
  // what a merge leaves out is kept in this browser, for this account: fm-sync-left, a list of { k, mine, theirs, at }.
  // It is only ever added to. False when there is no room: then nothing is left out and nothing is saved (SYNC_FULL).
  function setAside(l) {
    var was = readJ(localStorage.getItem("fm-sync-left")) || [], at = Date.now(), J = JSON.stringify, had = {}; was.forEach(function (x) { had[J([x.k, x.mine, x.theirs])] = 1; });
    l = l.map(function (x) { return { k: x.k, mine: x.mine || null, theirs: x.theirs || null, at: at }; }).filter(function (x) { var n = J([x.k, x.mine, x.theirs]); return !had[n] && (had[n] = 1); });
    if (!l.length) return true;
    try { setRoom("fm-sync-left", J(was.concat(l))); return true; } catch (e) { return false; }
  }
  function mergeSell(th, me, was, odd) {
    var by = function (l) { return byName("fm-sell", l); }, a = by(th), b = by(me), w = by(was), no = [], m = mergeMap(a, b, w, "fm-sell", odd, no);
    // copies added or taken off on two devices add up. Not when both hold the same number (one change made twice, or two:
    // it can't be told), and not when it would leave none or neither had it before: then the account's number stays, or
    // the later one, and the other is set aside
    var L = Object.keys(m).map(function (n) {
      var x = a[n], y = b[n], z = w[n], o = Object.assign({}, m[n]); if (!x || !y || odd) return o;
      if (x.q === y.q) { if (z && z.q !== x.q) no.push({ k: "fm-sell", mine: Object.assign({}, y, { was: z.q }), theirs: x }); return o; }
      var sum = z ? x.q + y.q - z.q : 0, mine = !z && (y.t || 0) > (x.t || 0); if (sum > 0) { o.q = sum; return o; }
      no.push({ k: "fm-sell", mine: y, theirs: x }); return Object.assign({}, mine ? y : x);
    });
    // no room to set anything aside: the account stays as it is, and this browser keeps its own list, unsaved
    if (!setAside(no)) { SYNC_FULL = true; return me; }
    return L.sort(function (x, y) { return (x.t || 0) - (y.t || 0); });
  }
  // A save can arrive and its answer be lost. What was last sent is remembered (as a short sum of each setting), so when
  // the account turns out to hold exactly that, it counts as seen, and nothing is added a second time.
  function sending(o) { var t = {}; Object.keys(o).forEach(function (k) { t[k] = sumOf(o[k]); }); saveLSRaw("fm-sync-try", JSON.stringify(t)); }
  // Every save carries a mark of its own and those of the copies it was built on (fm-seen). The server before Dec 22 2026
  // let a device that had read an older copy replace a save it never saw, and what this browser had saved then looked
  // deleted. The marks tell the two apart: a copy built on one our save was built on, but not on our save, passed it over.
  // Then our changes count as not saved yet and go on top again. fm-sync-undo holds what the last saves changed.
  function listSum(o) { return sumOf(JSON.stringify(["fm-trades", "fm-sell", "fm-watch"].map(function (k) { return o[k] == null ? null : o[k]; }))); }
  // null when the copy was written by a page that leaves no marks
  function seenOf(o) { var x = readJ(o["fm-seen"]); return x && x.id && Array.isArray(x.on) && x.sum === listSum(o) ? [x.id].concat(x.on) : null; }
  function chain() { var c = loadLS("fm-sync-chain", null); return Array.isArray(c) && c.length ? c : ["0"]; }
  function markSave(o, acc) {
    if (Object.keys(o).every(function (k) { return o[k] === acc[k]; })) { if (acc["fm-seen"] != null) o["fm-seen"] = acc["fm-seen"]; return ""; }   // nothing new to save
    var id = Math.random().toString(36).slice(2, 12); o["fm-seen"] = JSON.stringify({ id: id, on: chain().slice(0, 60), sum: listSum(o) }); return id;
  }
  // what the account held of everything this save changed, noted once the save is confirmed and before it becomes the base
  function noteUndo(id, o) {
    var b = readJ(localStorage.getItem("fm-sync-base")) || {}, ids = readJ(localStorage.getItem("fm-trades-base")) || [], w = String(localStorage.getItem("fm-trades-was") || "").split("|"), sums = w[0] === sumOf(localStorage.getItem("fm-trades-base")) ? (w[1] || "").split(",") : [], had = {}, u = { id: id, on: chain().slice(0, 20), at: Date.now(), t: {}, k: {} };
    ids.forEach(function (n, i) { had[n] = sums[i] || 1; });
    var now = byName("fm-trades", tradesOf(o["fm-trades"])); Object.keys(Object.assign({}, had, now)).forEach(function (n) { if (!now[n] || had[n] !== sumOf(JSON.stringify(now[n]))) u.t[n] = had[n] || 0; });
    Object.keys(o).forEach(function (k) { if (k !== "fm-trades" && k !== "fm-pos" && k !== "fm-seen" && o[k] !== b[k]) u.k[k] = b[k] == null ? null : b[k]; });
    // all of the last ten minutes and at least the last ten, for a day
    var l = loadLS("fm-sync-undo", []).filter(function (x, i, a) { var age = Date.now() - x.at; return age < 6e5 || age < DAY && i >= a.length - 10; }).concat(u).slice(-200), v = JSON.stringify(l);
    while (v.length > 1e6 && l.length > 1) { l.shift(); v = JSON.stringify(l); }
    saveLSRaw("fm-sync-undo", v);
  }
  // was, sums: what both sides had. Put back to before each save the account's copy passed over
  function passedOver(acc, was, sums) {
    var c = seenOf(acc), all = loadLS("fm-sync-undo", []), over = {}, no = [], th = byName("fm-trades", tradesOf(acc["fm-trades"]));
    var out = c ? all.filter(function (u) { return c.indexOf(u.id) < 0 && u.on.some(function (x) { return over[x] || c.indexOf(x) >= 0; }) && (over[u.id] = 1); }) : [];
    out.slice().reverse().forEach(function (u) {
      Object.keys(u.t).forEach(function (n) { if (u.t[n]) sums[n] = u.t[n]; else delete sums[n]; });
      if (was) Object.keys(u.k).forEach(function (k) { if (u.k[k] == null) delete was[k]; else was[k] = u.k[k]; });
    });
    if (out.length) saveLSRaw("fm-sync-undo", JSON.stringify(all.filter(function (u) { return out.indexOf(u) < 0; })));
    // no marks, or none we know: whether what we saved was deleted or passed over can't be told. It goes, but is set aside
    all.forEach(function (u) {
      if (over[u.id] || c && (c.indexOf(u.id) >= 0 || c.indexOf(chain()[0]) >= 0)) return; var mine = byName("fm-trades", TRADES);
      Object.keys(u.t).forEach(function (n) { if (!u.t[n] && mine[n] && !th[n]) no.push({ k: "fm-trades", mine: mine[n] }); });
      ["fm-sell", "fm-watch"].forEach(function (k) { if (!(k in u.k)) return; var had = byName(k, readJ(u.k[k])), me = byName(k, readJ(localStorage.getItem(k))), a = byName(k, readJ(acc[k])); Object.keys(me).forEach(function (n) { if (!had[n] && !a[n]) no.push({ k: k, mine: k === "fm-watch" ? Object.assign({ i: n }, me[n]) : me[n] }); }); });
    });
    if (!setAside(no)) SYNC_FULL = true;
  }
  // listings marked sold: per listing the later mark or undo wins (an undo is a negative time), two days are kept
  function mergeSold(th, me) {
    var o = {}, now = Date.now(), at = function (v) { v = Math.abs(Number(v) || 0); return v < 1e11 ? v * 1000 : v; };
    Object.keys(Object.assign({}, th, me)).forEach(function (n) { var v = at(me[n]) >= at(th[n]) ? me[n] : th[n]; if (now - at(v) < 1728e5) o[n] = v; }); return o;
  }
  // the lists this page holds open follow what is saved, or its next save would bring the old ones back: after the
  // account's copy comes in, when another tab saves, and when a page left in the background is shown again
  function followLists(k) {
    if (NOROOM[k]) return;   // what is on the page is newer than what this browser could keep
    var v = localStorage.getItem(k), L = readJ(v), old;
    // an older tab wrote its own old list: what it added comes in, the rest stays as this page has it
    if (LISTKEY.test(k) && L && foreign(k)) {
      var here = k === "fm-trades" ? TRADES : k === "fm-sell" ? SELL : WATCH, me = byName(k, here), it = byName(k, L), gone = goneOf(k), no = [], add = [];
      Object.keys(it).forEach(function (n) { if (me[n]) { if (JSON.stringify(me[n]) !== JSON.stringify(it[n])) no.push({ k: k, mine: k === "fm-watch" ? Object.assign({ i: n }, it[n]) : it[n], theirs: k === "fm-watch" ? Object.assign({ i: n }, me[n]) : me[n] }); } else if (gone[n] == null) add.push(n); });
      if (!setAside(no)) { NOROOM[k] = 1; syncRoom(); return; }
      if (k === "fm-watch") { L = Object.assign({}, here); add.forEach(function (n) { L[n] = it[n]; }); } else L = here.concat(add.map(function (n) { return it[n]; }));
      v = JSON.stringify(L); keepList(k, v); DIRTY_KEYS[k] = 1; if (add.length && window.syncTouch) syncTouch(k);
    } else if (LISTKEY.test(k)) SNAP[k] = byName(k, L);
    if (k === "fm-trades") { if (!Array.isArray(L) || v === JSON.stringify(TRADES)) return; TRADES = L; POS = ledger().hold; }
    else if (k === "fm-sell") { if (!Array.isArray(L) || v === JSON.stringify(SELL)) return; SELL.length = 0; L.forEach(function (x) { SELL.push(x); }); }
    else if (k === "fm-watch" || k === "fm-sell-hide") { old = k === "fm-watch" ? WATCH : HIDE; if (!L || v === JSON.stringify(old)) return; Object.keys(old).forEach(function (n) { delete old[n]; }); Object.assign(old, L); }
    else return;
    if (D && state.tab === (k === "fm-trades" || k === "fm-watch" ? "pos" : "sell")) render();
  }
  // someone else signed in, in another tab: what this page holds is not theirs, and its next save would put it in their lists
  var PAGE_WHO = getLS("fm-sync-who");
  function sameWho() { var w = getLS("fm-sync-who"); if (!PAGE_WHO || !w || w === PAGE_WHO) return true; SYNC_OFF = true; location.reload(); return false; }
  function followAll() { if (sameWho()) ["fm-trades", "fm-sell", "fm-watch", "fm-sell-hide"].forEach(followLists); }
  window.addEventListener("storage", function (e) { if (e.key === "fm-sync-who") sameWho(); else if (e.key) followLists(e.key); });
  window.addEventListener("pageshow", function (e) { if (e.persisted) followAll(); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden) followAll(); });
  // Someone else signed in on this browser: the lists here belong to the last account. They are cleared for the new one
  // and never saved to it; what that account hadn't received yet is set aside here until it signs in again.
  function otherAccount(id) {
    var was = localStorage.getItem("fm-sync-who"), M = ["fm-sync-at", "fm-sync-base", "fm-trades-base", "fm-sync-try", "fm-sync-left", "fm-trades-was", "fm-gone", "fm-lists-by", "fm-lists-odd", "fm-sync-left-done", "fm-worth", "fm-sync-chain", "fm-sync-undo", "fm-unsent-at"];
    if (was === id && PAGE_WHO && PAGE_WHO !== id) return true;   // another tab has already changed over, but this page was opened with the last person's lists
    if (!was || was === id) { saveLSRaw("fm-sync-who", id); PAGE_WHO = id; return false; }
    var mine = syncBlob(), base = readJ(localStorage.getItem("fm-sync-base")) || {}, L = tradesOf(mine["fm-trades"]) || [], ids = JSON.stringify(L.map(function (t) { return t.id; }));
    if (L.length && tradeSums(ids, L) !== localStorage.getItem("fm-trades-was") || ids !== (localStorage.getItem("fm-trades-base") || "[]") || Object.keys(mine).some(function (k) { return k !== "fm-trades" && k !== "fm-pos" && mine[k] !== base[k]; }) || localStorage.getItem("fm-sync-left") || localStorage.getItem("fm-worth")) {
      M.forEach(function (k) { var v = localStorage.getItem(k); if (v != null) mine[k] = v; });
      try { localStorage.setItem("fm-aside-" + was, JSON.stringify(mine)); } catch (e) { return null; }   // no room to set it aside: nothing is cleared, and nothing is sent
    }
    SYNC_KEYS.concat(M).forEach(function (k) { localStorage.removeItem(k); });
    if (!putBack("fm-aside-" + id)) return null;
    saveLSRaw("fm-sync-who", id); return true;
  }
  // An account's own copy comes back whole or not at all: notes about a list without the list itself would read as a list
  // the player had emptied. With no room for both, the copy makes way first (it always takes more room than what is in it).
  function putBack(name) {
    var raw = localStorage.getItem(name) || sessionStorage.getItem(name), back = readJ(raw); if (!back) return true;
    var all = function () {
      try { Object.keys(back).forEach(function (k) { localStorage.setItem(k, back[k]); }); return true; }
      catch (e) { Object.keys(back).forEach(function (k) { localStorage.removeItem(k); }); return false; }
    };
    if (!all()) { localStorage.removeItem(name); if (!all()) { try { setRoom(name, raw); } catch (e) { sessionStorage.setItem(name, raw); } return false; } }
    localStorage.removeItem(name); sessionStorage.removeItem(name); return true;
  }
  // A browser that last saved with an older page has no record of what both sides held, only when that was (fm-sync-at,
  // set after a save or load that worked). What it lists from before then was in the account at that time. If the account
  // has dropped it since, it stays dropped, and where both list an item the later change counts, never the larger number.
  // The account may also have lost it to the old last-one-wins saves, so what is left out here is not thrown away: it
  // stays in this browser as fm-sync-left. With no room for that nothing is left out, and the account stays as it is.
  function firstMeet(acc, at) {
    var out = {}, no = [], old = function (x) { return at && (x.t || 0) <= at; }, th = tradesOf(acc["fm-trades"]), there = {};
    if (th) { th.forEach(function (t) { there[t.id] = 1; }); out.gone = TRADES.filter(function (t) { return !there[t.id] && old(t); }); out.gone.forEach(function (t) { no.push({ k: "fm-trades", mine: t }); }); }
    ["fm-sell", "fm-watch"].forEach(function (k) {
      var a = readJ(acc[k]), b = readJ(localStorage.getItem(k)), arr = k === "fm-sell", o = {}; if (!a || !b) return;
      var by = function (l) { if (!arr) return l; var m = {}; l.forEach(function (x) { m[x.i] = x; }); return m; }, bare = function (x) { return JSON.stringify(Object.assign({}, x, { t: 0 })); }; a = by(a); b = by(b);
      var name = function (n, x) { return x && !arr ? Object.assign({ i: n }, x) : x; };
      Object.keys(Object.assign({}, a, b)).forEach(function (n) {
        var x = a[n], y = b[n], mine = y && (x ? (y.t || 0) > (x.t || 0) : !old(y));
        // taken off here after site data was cleared. Not when it was put on the list again on a later day
        if (x && !y && goneOf(k)[n] != null && Math.floor((x.t || 0) / 864e5) <= goneOf(k)[n]) return;
        if (mine || x) o[n] = mine ? y : x;
        if (y && (x ? bare(x) !== bare(y) : !mine)) no.push({ k: k, mine: name(n, y), theirs: name(n, x) });
      });
      out[k] = JSON.stringify(arr ? Object.keys(o).map(function (n) { return o[n]; }).sort(function (x, y) { return (x.t || 0) - (y.t || 0); }) : o);
    });
    if (setAside(no)) return out; SYNC_FULL = true; return {};
  }
  // brings in what the account holds that this browser has not seen; true when something here changed. An answer older
  // than the last save is a late copy and is left alone.
  function takeNewer(s) {
    if (!s.settings || !Object.keys(s.settings).length || Number(s.updated || 0) < Number(localStorage.getItem("fm-sync-at") || 0)) return false;
    var ch = false, was = readJ(localStorage.getItem("fm-sync-base")), th = tradesOf(s.settings["fm-trades"]), base = tradesOf(localStorage.getItem("fm-trades-base")), sent = readJ(localStorage.getItem("fm-sync-try")) || {};
    var arrived = function (k) { return sent[k] && sent[k] === sumOf(s.settings[k]); };
    // (the account's time is in whole seconds, an entry's in thousandths. A trade logged in the seconds before that save
    // may be another device's, so it isn't taken for one deleted here)
    var at = Number(localStorage.getItem("fm-sync-at") || 0), ms = at && at < 1e11 ? at * 1000 + 999 : at, first = {}, sums = {};
    if (ms && s.now) ms += Date.now() - s.now * 1000;   // in this device's time, which may be wrong
    if (!was && at && Number(s.updated) === at) { was = Object.assign({}, s.settings); base = th && th.filter(function (t) { return (t.t || 0) < ms - 5000; }); }   // the account is as this browser left it
    else if (!was) { first = firstMeet(s.settings, ms); if (first.gone) base = first.gone.concat(th.filter(function (t) { return goneOf("fm-trades")[t.id] != null; })); }
    if (th && arrived("fm-trades")) base = th;
    var kept = String(localStorage.getItem("fm-trades-was") || "").split("|"), each = kept[0] === sumOf(localStorage.getItem("fm-trades-base")) ? (kept[1] || "").split(",") : [];
    (base || []).forEach(function (t, i) { if (t && t.id) sums[t.id] = sumOf(JSON.stringify(t)); else sums[t] = each[i] || 1; });
    if (base && was) passedOver(s.settings, was, sums);
    // a browser that has never written down a removal: what is missing here and was in both had been taken off here
    if (base && localStorage.getItem("fm-trades-was") == null && !Object.keys(ODD).length) { var mine = byName("fm-trades", TRADES); noteGone("fm-trades", Object.keys(sums).filter(function (n) { return !mine[n]; }), []); ["fm-sell", "fm-watch"].forEach(function (k) { var b = byName(k, readJ((was || {})[k])), m = byName(k, readJ(localStorage.getItem(k))); noteGone(k, Object.keys(b).filter(function (n) { return !m[n]; }), []); }); }
    if (th && setTrades(mergeTrades(th, TRADES, base ? sums : null, ODD["fm-trades"]))) ch = true;
    Object.keys(s.settings).forEach(function (k) {
      if (k === "fm-trades" || k === "fm-pos" || SYNC_KEYS.indexOf(k) < 0) return;
      var here = localStorage.getItem(k), v = s.settings[k], old = arrived(k) ? v : was ? was[k] : null, list = /^fm-(watch|sell|sell-hide|sold)$/.test(k), touched = was || arrived(k) ? here != null && here !== old : list && here != null || DIRTY_KEYS[k];
      if (first[k]) v = first[k];
      if (here === v) return;
      if (touched && !first[k]) {
        var a = readJ(v), b = readJ(here), c = readJ(old);
        if (k === "fm-sell" && Array.isArray(a) && Array.isArray(b)) v = JSON.stringify(mergeSell(a, b, c, ODD[k]));
        else if (k === "fm-sold" && a && b) v = JSON.stringify(mergeSold(a, b));
        else if (list && a && b) { var no = []; v = JSON.stringify(c ? mergeMap(a, b, c, LISTKEY.test(k) ? k : "", ODD[k], no) : Object.assign({}, b, a)); if (!setAside(no)) { SYNC_FULL = true; v = here; } }
        else return;
        if (v === here) return;
      }
      keepList(k, v); ch = true;
      followLists(k);
    });
    if (!SYNC_FULL) syncedBase(s.settings, s.updated);
    return ch;
  }
  // fm-trades-was: a sum per trade, in the order of fm-trades-base, after a sum of that list so the two can't be mixed up
  function tradeSums(ids, l) { return sumOf(ids) + "|" + l.map(function (t) { return sumOf(JSON.stringify(t)); }).join(); }
  // what both sides are known to hold: after a save, and after the account's copy was brought in
  function syncedBase(o, at) {
    var b = {}, l = tradesOf(o["fm-trades"]) || [], ids = JSON.stringify(l.map(function (t) { return t.id; })); Object.keys(o).forEach(function (k) { if (k !== "fm-trades" && k !== "fm-pos" && k !== "fm-seen") b[k] = o[k]; });
    if (ME_ACCT) saveLSRaw("fm-sync-who", String(ME_ACCT.id));   // whose notes these are: gone too if site data was cleared under this page
    saveLSRaw("fm-sync-chain", JSON.stringify(seenOf(o) || ["r" + at])); saveLSRaw("fm-sync-at", String(at)); saveLSRaw("fm-sync-base", JSON.stringify(b)); saveLSRaw("fm-trades-base", ids);
    saveLSRaw("fm-trades-was", tradeSums(ids, l));
    ODD = {}; try { localStorage.removeItem("fm-lists-odd"); } catch (e) {}
    ["fm-trades", "fm-sell", "fm-watch"].forEach(function (k) { var v = localStorage.getItem(k); if (v != null && !loadLS("fm-lists-by", {})[k]) stamp(k, [sumOf(v)]); });
  }
  // Saving says which copy it started from (base). If another device saved in between, the server sends that newer copy
  // back instead of losing it, and the changes here go on top of it. Until a save is confirmed the account menu says so.
  var SYNC_BAD = "", SYNC_KIND = "", syncWait = 0, syncBusy = false, syncAgain = false, syncDone = [], syncLast = 0;
  function syncState(bad, kind) { SYNC_BAD = bad; SYNC_KIND = bad ? kind || "late" : ""; acctMenu(); }
  // Which of a player's lists hold a change the account hasn't confirmed? Only what a player enters counts: the warning is
  // about their changes, not about what the page keeps for itself.
  function unsentLists() {
    var base = readJ(localStorage.getItem("fm-sync-base")) || {}, L = tradesOf(localStorage.getItem("fm-trades")) || [], ids = JSON.stringify(L.map(function (t) { return t.id; })), l = [];
    var wait = function (k) { var v = localStorage.getItem(k); return v != null && v !== base[k] && !(base[k] == null && /^(\{\}|\[\])$/.test(v)); };
    if (ids !== (localStorage.getItem("fm-trades-base") || "[]") || L.length && tradeSums(ids, L) !== localStorage.getItem("fm-trades-was")) l.push("trades");
    if (wait("fm-sell") || wait("fm-sell-hide")) l.push("sell list");
    if (wait("fm-watch") || wait("fm-watch-th")) l.push("watchlist");
    if (wait("fm-me")) l.push("ranking name"); if (wait("fm-club")) l.push("club code");
    if (["fm-fee", "fm-min-profit", "fm-fast-pct", "fm-sell-src", "fm-pf-period", "fm-digest", "fm-night", "fm-sound", "fm-activity"].some(wait)) l.push("settings");
    return l;
  }
  function unsent() { return unsentLists().length > 0; }
  // A connection that hangs answers neither yes nor no, and used to leave the page silent. After a minute it counts as failed.
  var askNow = null;
  function ask(path, o) {
    var c = askNow = window.AbortController ? new AbortController() : null, t = c && setTimeout(function () { c.abort(); }, 60000), end = function () { clearTimeout(t); };
    o = o || {}; o.credentials = "include"; if (c) o.signal = c.signal;
    return fetch(ACCT + path, o).then(function (r) { return r.text().then(function (x) { end(); return { ok: r.ok, status: r.status, json: function () { return Promise.resolve().then(function () { return JSON.parse(x); }); } }; }); }).catch(function (e) { end(); throw e; });
  }
  // ---------- the warning when a save fails (Dec 22 2026)
  // Until now only the closed account menu said so, which nobody on a phone could see. The bar stays while a change isn't
  // in the account, says where that change is, and offers what helps. It says "saved" only after the server confirmed it.
  // Closing it leaves the mark beside the name; the next change that isn't saved brings it back.
  var SAVE_SAY = {
    late: ["Not saved to your account yet", "Changes to your {lists} are kept in this browser. We keep trying.", "again"],
    off: ["You're offline", "Changes to your {lists} are kept in this browser and go to your account when you're back.", "again"],
    out: ["You're signed out", "Changes to your {lists} are only in this browser.", "login"],
    big: ["Your account has no room for this", "Changes to your {lists} are only in this browser.", "copy", "again"],
    full: ["This browser is out of space", "Changes to your {lists} can't go to your account. They are only in this browser.", "copy", "again"],
    gone: ["This browser is out of space", "Your last change to your {lists} is lost if you close this page.", "copy", "again"],
    ok: ["Saved to your account", ""], kept: ["Saved in this browser", ""]
  }, SAVE_DO = { again: "Try again", login: "Sign in", copy: "Download a copy" };
  var saveSeen = "", saveShut = false, saveTry = false, saveOk = 0, saveFrom = 0, saveSaid = 0;
  // the second line: which lists, and from ten minutes on since when (it is remembered, so a page opened again knows it too)
  function saveLine(k) {
    var l = k === "gone" ? ["trades", "sell list", "watchlist"].filter(function (x, n) { return n === 0 ? NOROOM["fm-trades"] : n === 1 ? NOROOM["fm-sell"] || NOROOM["fm-sell-hide"] : NOROOM["fm-watch"]; }) : unsentLists();
    var t = SAVE_SAY[k][1].replace("{lists}", l.length > 1 ? l.slice(0, -1).join(", ") + " and " + l[l.length - 1] : l[0] || "lists"), d = new Date(saveFrom);
    if (k === "gone" || k === "ok" || k === "kept" || !saveFrom || Date.now() - saveFrom < 6e5) return t;
    return t + " Waiting since " + d.toLocaleString([], d.toDateString() === new Date().toDateString() ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" }) + ".";
  }
  function saveKind() {
    if (noRoom()) return "gone";
    if (SYNC_OFF) return SYNC_KIND === "full" ? "full" : "";
    if (!SYNC_KIND || !unsent()) return "";
    return SYNC_KIND === "late" && navigator.onLine === false ? "off" : SYNC_KIND;
  }
  function saveBar() {
    var b = $("savebar"); if (!b) return;
    var k = saveKind(), was = saveSeen, sp = $("signpill"); if (sp) sp.classList.toggle("unsaved", !!k);
    if (k) { saveFrom = saveFrom || Number(getLS("fm-unsent-at")) || Date.now(); if (saveFrom > Date.now()) saveFrom = Date.now(); if (!getLS("fm-unsent-at")) saveLSRaw("fm-unsent-at", String(saveFrom)); }
    else if (saveFrom || getLS("fm-unsent-at")) { if (!unsent()) { saveFrom = 0; try { localStorage.removeItem("fm-unsent-at"); } catch (e) {} } }
    if (saveTry && k) return;   // while the button says "Trying" its own answer comes next (saveAgain)
    if (k === was && (!k || !b.hidden)) { var line = k && b.querySelector("span"), now = k && saveLine(k); if (line && line.textContent !== now) { line.textContent = now; saveTall(); } return; }
    if (k !== was) saveShut = false;
    saveSeen = k; clearTimeout(saveOk);
    if (k || b.hidden) return saveDraw(saveShut ? "" : k);
    // gone from "not saved" to nothing left to say: "saved" only when that is what happened
    var ok = was === "gone" ? "kept" : ME_ACCT && !unsent() ? "ok" : "";
    saveDraw(ok); if (ok) saveOk = setTimeout(function () { saveDraw(""); }, 4000);
  }
  function saveDraw(k, still) {
    var b = $("savebar"), sig = k + (still ? "+" : ""), at = b.contains(document.activeElement); if (b.dataset.k === sig) return; b.dataset.k = sig;
    b.hidden = !k; var fine = k === "ok" || k === "kept"; b.className = "savebar" + (fine ? " ok" : ""); b.textContent = "";
    if (k) {
      var S = SAVE_SAY[k], t = el("p"); t.appendChild(el("b", null, still ? "Still not saved" : S[0])); if (S[1]) t.appendChild(el("span", null, saveLine(k))); b.appendChild(t);
      S.slice(2).forEach(function (d, n) { var x = el(d === "login" ? "a" : "button", n ? "sbtn two" : "sbtn", SAVE_DO[d]); if (d === "login") x.href = ACCT + "/login?back=home"; else { x.type = "button"; x.addEventListener("click", function () { if (d === "copy") listsCopy(); else saveAgain(x); }); } b.appendChild(x); });
      if (!fine) { var c = el("button", "sbx", "×"); c.type = "button"; c.setAttribute("aria-label", "Hide this warning"); c.addEventListener("click", function () { saveShut = true; saveDraw(""); $("signpill").focus({ preventScroll: true }); }); b.appendChild(c); }
    }
    if (at) (b.querySelector(".sbtn") || $("signpill")).focus({ preventScroll: true });
    document.documentElement.classList.toggle("savebaron", !!k); saveTall();
    // a screen reader hears it from a line of its own that is always on the page: one that appears together with its words is often skipped
    var say = $("savesay"), words = k ? (still ? "Still not saved" : S[0]) + ". " + (S[1] ? saveLine(k) : "") : ""; clearTimeout(saveSaid); say.textContent = ""; if (words) saveSaid = setTimeout(function () { say.textContent = words; }, 80);
  }
  function saveTall() { var b = $("savebar"); document.documentElement.style.setProperty("--savebar", b.hidden ? "0px" : b.offsetHeight + "px"); }
  if (window.ResizeObserver && $("savebar")) new ResizeObserver(saveTall).observe($("savebar"));   // a turned or unfolded phone: its words take more or fewer lines
  // the player's own try: the lists in this browser first, then the account
  function saveAgain(x) {
    if (SYNC_OFF) { location.reload(); return; }
    if (saveTry) return; saveTry = true; x.setAttribute("aria-disabled", "true"); x.textContent = "Trying…"; syncWait = 0;
    var keep = { "fm-trades": TRADES, "fm-sell": SELL, "fm-watch": WATCH, "fm-sell-hide": HIDE }; Object.keys(NOROOM).forEach(function (k) { if (keep[k]) saveLS(k, keep[k]); });
    var since = Date.now(), done = function () { setTimeout(function () { saveTry = false; var k = saveKind(); if (k) { $("savebar").dataset.k = ""; saveSeen = k; saveDraw(k, k !== "out"); } else saveBar(); }, Math.max(0, 500 - (Date.now() - since))); };
    if (noRoom()) done(); else if (ME_ACCT) { syncPush(done); if (askNow && Date.now() - syncLast > 9000) askNow.abort(); /* the one that hangs makes way */ } else if (getLS("fm-sync-who")) acctLoad(done); else done();
  }
  // everything a player typed in, as a file: for when this browser or the account can't take it
  function listsCopy() {
    var day = function (t) { return t ? new Date(t).toISOString() : ""; };
    csvFile("club-fm-lists.csv", [["list", "date", "item", "side", "qty", "price each", "world"]].concat(TRADES.map(function (t) { return ["trades", day(t.t), t.i, t.side, t.q, t.p, t.w || "not saved"]; }), SELL.map(function (x) { return ["to sell", day(x.t), x.i, "", x.q || 1, "", ""]; }), Object.keys(WATCH).map(function (n) { return ["watchlist", day(WATCH[n].t), n, "", "", WATCH[n].under || "", alertWorld(WATCH[n])]; })));
  }
  window.addEventListener("beforeunload", function (e) { if (noRoom() && !SYNC_OFF) { e.preventDefault(); e.returnValue = ""; } });
  window.addEventListener("offline", function () { if (ME_ACCT && !SYNC_BAD && unsent()) syncState("last change not saved to your account yet"); else saveBar(); });
  // another tab got it saved. It notes that in several places, one after the other, and the last to arrive here settles it
  window.addEventListener("storage", function (e) { if (/^fm-(sync-at|sync-base|trades-base|trades-was)$/.test(e.key || "") && SYNC_KIND === "late" && !unsent()) syncState(""); });
  function syncPush(done) {
    if (typeof done === "function") syncDone.push(done);
    if (!ME_ACCT || SYNC_OFF) return; if (syncBusy) { syncAgain = true; return; }
    syncBusy = true; clearTimeout(syncTimer); syncLast = Date.now();
    // no answer after ten seconds: said now, while this try goes on. If it still arrives, "saved" follows by itself
    var slow = setTimeout(function () { syncState("last change not saved to your account yet"); syncDone.splice(0).forEach(function (f) { f(); }); }, 10000);
    // a save goes to whoever is signed in by now, and that can have changed in another tab. The server before Dec 22 2026
    // can't refuse it, so the page asks first
    var isMe = function () {
      return ask("/me").then(function (r) { if (!r.ok) throw new Error("not read"); return r.json(); }).then(function (m) {
        if (!m.signedIn) throw new Error("signed out"); if (String(m.account.id) === String(ME_ACCT && ME_ACCT.id) && sameWho()) return;
        if (!SYNC_OFF) { SYNC_OFF = true; location.reload(); } throw new Error("other account");
      });
    };
    var post = function (s, left) { return isMe().then(function () { return send(s, left); }); };
    var send = function (s, left) {
      // the browser has signed in to another account since this page opened: nothing here belongs in it
      if (s.id && ME_ACCT && String(s.id) !== String(ME_ACCT.id)) { SYNC_OFF = true; throw new Error("other account"); }
      SYNC_FULL = false; takeNewer(s); if (SYNC_FULL) throw new Error("no room");
      // site data cleared under this open page: its trades are missing from the browser, not removed by the player
      if (localStorage.getItem("fm-trades") == null && TRADES.length) keepList("fm-trades", JSON.stringify(TRADES));
      var sent = DIRTY_KEYS, blob = syncBlob(), id = markSave(blob, s.settings || {}); DIRTY_KEYS = {}; sending(blob);
      var back = function () { Object.keys(sent).forEach(function (k) { DIRTY_KEYS[k] = 1; }); };
      return ask("/me/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settings: blob, base: Number(s.updated || 0), who: ME_ACCT ? String(ME_ACCT.id) : undefined, again: left < 4 ? 1 : undefined }) })
        .then(function (r) { return r.json().then(function (j) {
          if (r.ok && j.updated) {
            // cleared while the answer was on its way: noting what was sent would make the missing lists look removed
            if (sameWho() && Object.keys(blob).every(function (k) { return k === "fm-seen" || localStorage.getItem(k) != null; })) { if (id) noteUndo(id, blob); syncedBase(blob, j.updated); }
            return;
          }
          back(); sent = {};
          if (r.status === 409 && left) return post(j, left - 1);
          var e = new Error(j.error || "not saved"); e.big = r.status === 413; throw e;
        }); }).catch(function (e) { back(); throw e; });
    };
    ask("/me/settings").then(function (r) { if (!r.ok) throw new Error("not read"); return r.json(); })
      .then(function (s) { if (!s.signedIn) throw new Error("signed out"); return post(s, 4); })
      .then(function () { syncWait = 0; syncState(""); }, function (e) {
        if (SYNC_OFF) { syncState("signed in as someone else, reload the page", "other"); return; }
        if (e.message === "no room") syncState("not saving, this browser is full", "full");
        else if (e.big) syncState("too much to save, new changes are only in this browser", "big");
        else if (e.message === "signed out") syncState("signed out, new changes are only in this browser", "out");
        else syncState("last change not saved to your account yet");
        if (!e.big) { syncWait = Math.min(600, (syncWait || 10) * 2); syncTimer = setTimeout(syncPush, syncWait * 1000); }
      }).then(function () { clearTimeout(slow); syncBusy = false; if (syncAgain) { syncAgain = false; syncPush(); return; } syncDone.splice(0).forEach(function (f) { f(); }); });
  }
  // back on the page after a while, or connected again: tried now, not at the end of the longest wait
  function syncNow() { if (!SYNC_BAD || SYNC_OFF) return; syncLast = Date.now(); if (ME_ACCT) syncPush(); else acctLoad(); }
  window.addEventListener("online", syncNow);
  document.addEventListener("visibilitychange", function () { if (!document.hidden && Date.now() - syncLast > 15000) syncNow(); });
  window.addEventListener("pageshow", function (e) { if (e.persisted) syncNow(); });
  function saveLSRaw(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  window.syncTouch = function (k) { if (SYNC_KEYS.indexOf(k) < 0) return; DIRTY_KEYS[k] = 1; if (saveShut && saveSeen && saveSeen !== "out") { saveShut = false; saveBar(); } if (!ME_ACCT) { saveBar(); return; } clearTimeout(syncTimer); syncTimer = setTimeout(syncPush, 2500); };
  window.syncRoom = function () { acctMenu(); };
  function acctMenu() {
    saveBar();
    var b = $("m-acct"); if (!b) return;
    var bad = noRoom() ? "last change not saved, this browser has no room" : SYNC_BAD;
    b.textContent = ME_ACCT ? "Sign out · " + ME_ACCT.name + (ME_ACCT.club ? " · club member" : "") + " · " + (bad || "settings saved") : "Sign in with Discord to keep your settings";
    var sp = $("signpill"); if (!sp) return;
    // the owner's Admin button: only when the server's /me says admin (it never does for anyone else), and the admin
    // page it opens loads its list from an owner-only route, so the button alone gives nothing away
    var ap = $("adminpill");
    if (ME_ACCT && ME_ACCT.admin === true) { if (!ap) { ap = el("a", "pill adminpill", "Admin"); ap.id = "adminpill"; ap.href = "/admin/"; ap.title = "Every admin page, report and dashboard in one place"; sp.parentNode.insertBefore(ap, sp); } }
    else if (ap) ap.parentNode.removeChild(ap);
    if (ME_ACCT) {
      sp.classList.add("in"); sp.href = "contribute.html#earn"; sp.title = "Signed in as " + ME_ACCT.name + ". " + (bad ? bad.charAt(0).toUpperCase() + bad.slice(1) : "Your settings are saved to this account") + ". Opens your account page.";
      sp.textContent = ""; if (ME_ACCT.avatar) { var im = new Image(); im.src = ME_ACCT.avatar; im.alt = ""; sp.appendChild(im); }
      var tx = el("span", null, ME_ACCT.name); tx.id = "signtxt"; sp.appendChild(tx);
      // the Club role from the Discord shows next to the name, the same tag the ranks use
      if (ME_ACCT.club) { var ct = el("span", "clubtag", "Club"); ct.title = "Club role in the Club FM Discord"; sp.appendChild(ct); sp.title = "Signed in as " + ME_ACCT.name + " · Club member. " + (bad ? bad.charAt(0).toUpperCase() + bad.slice(1) + ". " : "") + "Opens your account page."; }
    } else { sp.classList.remove("in"); }
  }
  // a link to Mega Deals opened by someone without them lands on Best deals and says why, instead of on the price list
  // without a word. Never how many there are, or anything else about them (Dec 22 2026)
  function megaNo() {
    if (!DEALS_ON) oneTab(true);
    if (!state.wantMega || DEALS_ON) return;
    state.wantMega = false; if (state.tab !== "prices") return;
    var n = $("mega-ask"); n.textContent = "";
    n.appendChild(el("span", null, "Mega Deals are for members. These are the Best deals, open to everyone."));
    var add = function (t, h) { var a = el("a", null, t); a.href = h; n.appendChild(a); };
    if (!ME_ACCT) add("Sign in with Discord", ACCT + "/login?back=home");
    var how = el("button", "howb", "How to Get Mega Deals"); how.type = "button"; how.addEventListener("click", megaHow); n.appendChild(how);
    n.hidden = false; $("tab-deals").click();
  }
  var meWait = 0, meTimer = 0, meAsked = false;
  function acctLoad(done) {
    var first = !meAsked, late = function () { if (!ME_ACCT && getLS("fm-sync-who") && !getLS("fm-signed-out")) syncState("can't reach your account"); if (typeof done === "function") { var f = done; done = null; f(); } }, slow = setTimeout(late, 10000);
    meAsked = true; clearTimeout(meTimer); tokGone(); OUTS = OUTS || 0; var outs = OUTS, told = getLS("fm-out-at");   // the page asks before its script has come to OUTS
    ask("/me").then(function (r) { if (!r.ok) throw new Error("not read"); return r.json(); }).then(function (m) {
      meWait = 0;
      // signed out, here or in another tab, while this answer was on its way: it is asked again
      if (m.signedIn && (tokGone() || outs !== OUTS || told !== getLS("fm-out-at"))) { var d = done; done = null; acctLoad(d); return; }
      // signed out without asking to be (it ran out, or the browser dropped it): what changes from here stays here
      if (!m.signedIn) { if (ME_ACCT) memberOut(); else if (!DEALS_ON && getLS("fm-deal-seen")) memberNotes(); ME_ACCT = null; if (getLS("fm-sync-who") && !getLS("fm-signed-out")) syncState("signed out, new changes are only in this browser", "out"); else syncState(""); megaNo(); return; }
      try { localStorage.removeItem("fm-signed-out"); } catch (e) {}
      var sw = otherAccount(String(m.account.id)); if (sw) { location.reload(); return; }
      if (DEALS_ON && ME_ACCT && ME_ACCT.club && (!m.account.club || m.account.locked)) memberOut();   // the Club role was taken away
      ME_ACCT = m.account; if (sw === null) { SYNC_OFF = true; SYNC_BAD = "not saving, this browser is full"; SYNC_KIND = "full"; } acctMenu(); try { digestBtn(); } catch (e) {}
      if (ME_ACCT.club && !ME_ACCT.locked && !DEALS_ON) setClub(true);   // the Club role in the Discord unlocks club features, no key needed
      megaNo();
      if ((ME_ACCT.watchers || []).length) { try { localStorage.setItem("fm-gatherer", "1"); } catch (e) {} }   // a linked watcher makes you a gatherer on every PC
      if (SYNC_OFF) return;
      return ask("/me/settings").then(function (r) { if (!r.ok) throw new Error("not read"); return r.json(); }).then(function (s) {
        if (s.id && String(s.id) !== String(ME_ACCT.id)) return;
        var mine = Number(localStorage.getItem("fm-sync-at") || 0), theirs = Number(s.updated || 0);
        if (theirs > mine && s.settings && Object.keys(s.settings).length) {
          var changed = takeNewer(s), now = syncBlob(), extra = Object.keys(now).some(function (k) { return k !== "fm-pos" && now[k] !== s.settings[k]; });
          if (extra) syncPush(); else syncState("");
          if (changed && first && !sessionStorage.getItem("fm-synced")) { sessionStorage.setItem("fm-synced", "1"); if (!$("mega-ask").hidden && location.hash === "#deals") history.replaceState(null, "", "#mega"); location.reload(); }   // the reload answers a link to Mega Deals again
        } else if (Object.keys(syncBlob()).length) syncPush(); else syncState("");
      });
    }).catch(function () {
      // signed in, but the lists couldn't be read: what waits here is sent, and otherwise it is read again later
      if (ME_ACCT) { if (unsent()) syncPush(); else { meWait = Math.min(600, (meWait || 10) * 2); meTimer = setTimeout(acctLoad, meWait * 1000); } return; }
      // The server didn't answer who this is. Someone who was signed in here is told if a change is waiting, and it is asked again.
      if (!getLS("fm-sync-who") || getLS("fm-signed-out")) return;
      syncState("can't reach your account"); meWait = Math.min(600, (meWait || 10) * 2); meTimer = setTimeout(acctLoad, meWait * 1000);
    }).then(function () { clearTimeout(slow); if (typeof done !== "function") return; if (syncBusy) syncDone.push(done); else done(); });
  }
  $("m-acct").addEventListener("click", function () {
    closeMenus();
    if (ME_ACCT) { fetch(ACCT + "/logout", { method: "POST", credentials: "include" }).then(function () { ME_ACCT = null; outTell(); if (unsent()) syncState("signed out, new changes are only in this browser", "out"); else { saveLSRaw("fm-signed-out", "1"); syncState(""); } }); }
    else toLogin();
  });
  if (/^#signed-in/.test(location.hash)) history.replaceState(null, "", location.pathname);
  acctLoad();

  // Club lock: deal alerts, the Best deals tab, Cheapest now and Where to buy are for club members.
  // A member unlocks once per browser with the club key: in the menu, or with a link ending #vip=KEY.
  var CLUB_HASH = "8cdec555c8dfc859afffa69776ae1736808738491fbd31cf1bce24f511d0c89b", DEALS_ON = false;
  function clubHash(k) { return crypto.subtle.digest("SHA-256", new TextEncoder().encode("maplefm-club:" + k)).then(function (b) { return Array.prototype.map.call(new Uint8Array(b), function (x) { return ("0" + x.toString(16)).slice(-2); }).join(""); }); }
  // Deals has one view for most people, and a lone tab is no choice: phones leave the row out. This browser remembers a
  // member, so the page's head knows before the account answers and the row never pops in or out
  function oneTab(one) { try { document.documentElement.classList.toggle("onetab", one); if (one) localStorage.removeItem("fm-mem"); else localStorage.setItem("fm-mem", "1"); } catch (e) {} }
  function setClub(on) {
    DEALS_ON = on; document.body.classList.toggle("club", on);
    $("tab-mega").hidden = !on; oneTab(!on); if (!on && state.tab === "mega") state.tab = "prices";
    // the club engine (a full board built from 55 MB of raw listings in a worker) is off: members stay on the server's
    // board with the live lane, which is lighter on phones and batteries and doesn't depend on /data/live?after=
    if (!ENGINE && !on) engineStop();
    if (on && $("ubar").hidden) updateBar();
    if (on && state.wantDeals) { state.tab = "deals"; state.wantDeals = false; }
    if (on && state.wantMega) { state.tab = "mega"; state.wantMega = false; }
    if (!on && state.list === "buy") state.list = "sales";
    $("m-club").textContent = on ? "Club member · sign out" : "Club member sign in";
    if (D) { DIRTY = true; redraw(); }
  }
  function tryClub(k, quiet) {
    if (!k || !window.crypto || !crypto.subtle) return Promise.resolve(false);
    return clubHash(k).then(function (hex) {
      var ok = hex === CLUB_HASH;
      if (ok) { try { localStorage.setItem("fm-club", k); syncTouch("fm-club"); } catch (e) {} setClub(true); }
      return ok;
    });
  }
  (function () {
    var m = /[#&]vip=([A-Za-z0-9_-]+)/.exec(location.hash), k = m ? m[1] : "";
    if (m) try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    if (!k) try { k = localStorage.getItem("fm-club") || ""; } catch (e) {}
    // Prices and listings are open to everyone. Deals (Best deals, deal alerts, deals in the ticker) are for the Club and
    // Mega Deals roles only, unlocked by Discord sign-in or the club key.
    if (k) tryClub(k, true);
  })();
  function renderAlert() {
    if (!DEALS_ON) { $("alert").hidden = true; return; }
    if ($("alert-fee")) $("alert-fee").hidden = true;   // shown again below only beside a profit
    // A deal is a listing from the last 10 minutes you can flip for real money:
    // 1. profit = (typical less 5%, so the relist sells) minus their price, times how many are in the row; at least MINPROF;
    // 2. and at least 25% under typical, the Mega Deals line, so normal price swings on pricey items don't set it off;
    // 3. the item sold at least 3 times in the last 7 days, so it turns around fast;
    // 4. anything under its NPC price always counts (profit from selling to the store), from 1K up;
    // 5. more than 85% under typical is usually a misread or a spot holder: listed with a "check" tag, never pinged.
    var now = Date.now(), WIN = 10 * 6e4, WEEK = 7 * DAY;
    var hot = [], one = {};
    D.L.forEach(function (l) {
      if (l.so || l.b || l.spot || now - l.t > WIN || !l.tx) return;
      // a shop with several copies open is one listing in the alert, not one line per copy
      var ok1 = String(l.s).toLowerCase() + "|" + l.i + "|" + l.u + "|" + (l.q || 1); if (one[ok1]) return; one[ok1] = 1;
      var i = D.byName[l.i]; if (!i || countGuessed(i, l)) return;   // no deal on a guessed count
      var q = l.q || 1, vp = vendor(l.i), npcGain = vp > l.u ? (vp - l.u) * q : 0;
      var sold7 = i.sales.filter(function (x) { return now - x.t <= WEEK; }).length;
      var ref = i.typ, g = i.equip ? rollOf(l.i, l) : null;
      if (i.equip && !l.x) return;          // an equip nobody hovered could be any roll: never a deal
      if (i.equip && g != null) {
        // a hovered equip is judged only against sales of the same roll with the same slots used, the same rule as
        // Mega Deals: a +1 crit Work Gloves with 4 of 5 slots left took a failed scroll and is worth far less than a
        // clean one. Slots not read, or no sales of that exact roll and slots yet: no deal.
        var rt = dealLine(i, l); if (!rt) return;
        ref = rt.typ;
      }
      var flip = ref && i.kind === "sale" ? (ref * (1 - FASTPCT / 100) - l.u) * q : 0;
      var off = ref ? 1 - l.u / ref : 0;
      var r = { l: l, typ: ref, off: off, profit: 0, why: "", check: false, roll: g };
      if (npcGain >= 1000 && npcGain >= flip) { r.profit = npcGain; r.why = "NPC buys at " + M(vp); }
      else if (i.typ && i.kind === "sale" && sold7 >= 3 && off >= 0.25 && flip >= MINPROF && (g != null || firmDeals(i) && !unitDoubt(i, l))) {   // a flagged, rough or thin price is never a deal
        if (i.equip && g == null) r.lowFlip = i.bands ? (i.bands.lo * (1 - FASTPCT / 100) - l.u) * q : null;
        r.profit = flip; r.why = Math.round(off * 100) + "% under " + M(ref) + (i.equip ? (g == null ? " if average roll" : g === 0 ? " for an average roll" : " for a " + (g > 0 ? "+" : "") + g + " roll") : ""); r.check = off > 0.85 || (l.chat && off > 0.7) || i.check || i.checkDeals || (i.equip && g == null && i.unreadTyp);
        // the going rate, not a deal: 3 or more other sellers in the last day ask within 25% of this price
        var near = {}; i.asks.forEach(function (x) { if (x !== l && now - x.t <= DAY && !x.chat && Math.abs(Math.log(x.u / l.u)) < Math.log(1.25)) near[String(x.s).toLowerCase()] = 1; });
        delete near[String(l.s).toLowerCase()];
        if (Object.keys(near).length >= 3) { r.check = true; r.note = "others ask the same"; }
      } else return;
      hot.push(r);
    });
    hot.sort(function (a, b) { return (a.check - b.check) || (b.profit - a.profit) || (b.l.t - a.l.t); });
    // A deal pings once: the same seller, item and price seen again later (a rescan, another watcher, a stream)
    // is the same listing, not a new deal. Remembered for a day in this browser, so a reload doesn't ping again either.
    var nowMs = Date.now(), keys = {};
    hot.forEach(function (r) { if (!r.check) keys[String(r.l.s).toLowerCase() + "|" + r.l.i + "|" + Math.round(r.l.u)] = 1; });
    Object.keys(DSEEN).forEach(function (k) { if (nowMs - DSEEN[k] > DAY) delete DSEEN[k]; });
    var fresh = Object.keys(keys).filter(function (k) { return !DSEEN[k]; });
    fresh.forEach(function (k) { DSEEN[k] = nowMs; }); if (fresh.length) saveLS("fm-deal-seen", DSEEN);
    if (!armed || !seenDeals) fresh = [];
    seenDeals = keys;
    // The box never changes size (owner, Dec 7 2026: a new listing filling a line shook the whole page under it). It
    // stays up for members with room for ALERTN deals and the "more" line, and says so when there are none.
    $("alert").hidden = false; $("alert").classList.toggle("none", !hot.length);
    $("alert").classList.toggle("none", !hot.length);
    if (!hot.length) { ALERTHOT = []; $("alert-new").hidden = true; $("alert-count").textContent = "No flips right now"; $("alert-count").title = ""; var u0 = $("alert-list"); u0.textContent = ""; u0.appendChild(el("span", "alert-row more", "New ones show here the moment they're listed.")); return; }
    var good = hot.filter(function (r) { return !r.check; }).length; ALERTHOT = hot;
    // the title says what's actually in the list (Nov 29 2026): it used to promise "50K+ profit" while an NPC flip of
    // 2,160 sat under it, since NPC flips count from 1K whatever the minimum. Now the count, what kind, and the best one.
    var goods = hot.filter(function (r) { return !r.check; }), npcOnly = goods.length && goods.every(function (r) { return /^NPC/.test(r.why); }), best = goods.reduce(function (m0, r) { return Math.max(m0, r.profit); }, 0);
    rich($("alert-count"), good ? "💰 " + good + (npcOnly ? (good === 1 ? " NPC flip" : " NPC flips") : (good === 1 ? " flip" : " flips")) + " ready" : "👀 Too good to be true? Double check these");
    // the best profit is a piece of its own, so it is never cut off. On a phone it stands alone and says "est. profit before
    // fees"; on a computer the box is under the deals' heading, which says that already, so there it stays "profit"
    var afee = $("alert-fee"), prof = (good === 1 ? "+" : "best +") + M(best);
    if (afee) { afee.textContent = ""; afee.hidden = !good; if (good) { afee.appendChild(el("span", "sep", "· ")); var ap = el("span"); rich(ap, prof); afee.appendChild(ap); if (LABELFIX) { afee.appendChild(el("span", "afs", " est. profit before fees")); afee.appendChild(el("span", "afw", " profit")); } else afee.appendChild(el("span", null, " profit")); } }
    $("alert-count").title = "Listed in the last 10 minutes, biggest profit first. Profit assumes you relist " + FASTPCT + "% under typical." + (LABELFIX ? " Selling fees are not taken off." : "");
    var ul = $("alert-list"); ul.textContent = "";
    var ALERTN = window.matchMedia && matchMedia("(max-width: 640px)").matches ? 2 : 3;
    hot.slice(0, ALERTN).forEach(function (r) {
      var l = r.l, li = el("span", "alert-row" + (r.check ? " chk" : "")); li.dataset.k = hot.indexOf(r);
      var pc = el("span", "pc"); pc.appendChild(el("b", "mz", "+" + short(r.profit))); pc.appendChild(el("span", null, " " + r.why));
      if (r.check) pc.appendChild(el("em", "chkt", r.note || "check: may be a misread"));
      else if (r.roll === null && r.lowFlip != null) {
        pc.appendChild(el("em", "chkt roll", r.lowFlip > 0 ? "roll unknown · +" + M(r.lowFlip) + " even if low" : "roll unknown · hover it before buying"));
      }
      var itx = el("span", "it", showName(l.i) + ((l.q || 1) > 1 ? " ×" + fmt(l.q) : "")); var sc = l.x ? statChip(l.i, l.x, l.xj) : null; if (sc) itx.appendChild(sc);
      li.appendChild(el("span", "n", ago(pubT(l)))); li.appendChild(itx); li.appendChild(el("span", "pr", MF(l.u) + ((l.q || 1) > 1 ? " ea" : "")));
      li.appendChild(pc);
      var whs = el("span", "wh", [sname(l), where(l)].filter(Boolean).join(", "));
      if (l.stream) { whs.appendChild(document.createTextNode(" · ")); whs.appendChild(streamLink(l)); }
      li.appendChild(whs);
      ul.appendChild(li);
    });
    var more = hot.slice(ALERTN).filter(function (r) { return !D.byName[r.l.i].equip; }).length; if (more) ul.appendChild(el("span", "alert-row more", "+" + more + " more on the Best deals tab"));
    if (fresh.length) ping(fresh.length);
  }
  function ping(n) {
    $("alert-new").hidden = false;
    var a = $("alert"); a.classList.remove("fresh"); void a.offsetWidth; a.classList.add("fresh");
    clearInterval(titleTimer); var on = false, left = 20;
    titleTimer = setInterval(function () { on = !on; document.title = on ? "(" + n + ") New FM deal" : baseTitle; if (--left <= 0 && document.hasFocus()) { clearInterval(titleTimer); document.title = baseTitle; } }, 1000);
    if ($("sound").checked) beep();
  }

  // On a tall screen the item card grows down to the bottom of the window: the listings (or recent sales) list takes
  // the spare room instead of stopping at a fixed 330px with blank page below. Phones and narrow windows keep the sheet.
  (function () {
    var side = document.getElementById("side"); if (!side || !window.MutationObserver) return;
    var busy = false;
    function fit() {
      busy = false;
      var lists = side.querySelectorAll(".list, .actrows");
      if (window.innerWidth <= 1180) { lists.forEach(function (l) { l.style.maxHeight = ""; }); return; }
      lists.forEach(function (l) {
        if (!l.offsetParent) return;
        l.style.maxHeight = "";
        // the card sticks 72px from the top and may be up to the window height minus 84px: fill that
        var base = l.clientHeight, spare = window.innerHeight - 84 - side.scrollHeight;
        var grow = Math.max(0, Math.min(spare, l.scrollHeight - base));
        if (grow > 8) l.style.maxHeight = (base + grow) + "px";
      });
    }
    function soon() { if (!busy) { busy = true; requestAnimationFrame(fit); } }
    new MutationObserver(soon).observe(side, { childList: true, subtree: true });
    window.addEventListener("resize", soon);
    soon();
  })();
  function beep() {
    try {
      var C = window.AudioContext || window.webkitAudioContext, ctx = beep.ctx || (beep.ctx = new C());
      [0, .18].forEach(function (t) { var o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
        g.gain.setValueAtTime(.0001, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(.2, ctx.currentTime + t + .02); g.gain.exponentialRampToValueAtTime(.0001, ctx.currentTime + t + .15); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + .16); });
    } catch (e) {}
  }

  // ---------- render
  var DIRTY = true, lastBuild = 0, PAGE = 80, keepRows = 0, MATCH = null;   // MATCH = how many items the kinds and filters leave, on the page or not
  // The table from the last visit is kept in this browser, so it shows the moment the page opens; the live
  // prices take over as soon as they arrive, and rows move to their new places.
  var SUMK = ["item", "baseName", "cat", "tier", "n", "kind", "check", "flags", "typ", "lo", "hi", "mv", "best", "deal", "daily", "salesN", "vol", "equip", "move", "basis", "typWho", "conf", "last3", "v2", "typOld", "typHead", "nc"];
  // Equips (every price) whose open listings mostly have no hover yet: the watcher tells scanners to rest the mouse on
  // these first. Item names only, never sellers or spots.
  function hoverWanted() {
    var by = {}, t = Date.now() - 7 * DAY;
    (D.active || []).forEach(function (l) {
      if (!l || !l.i || (l.t && l.t < t)) return;
      // every equip, cheap ones too: each graded price needs its copies hovered (the price ladder counts no others)
      var it = D.byName && D.byName[l.i]; if (!it || !it.equip || !(it.typ > 0)) return;
      var b = by[l.i] || (by[l.i] = { i: l.i, typ: it.typ, n: 0, x: 0 }); b.n++;
      // a read counts once it has the upgrades line, for any equip that comes with slots
      if (l.x && (l.x.SLOTS != null || (l.x._tip && !(dbBase(l.i) || {}).SLOTS))) b.x++;
    });
    return Object.keys(by).map(function (k) { return by[k]; }).filter(function (b) { return b.n >= 1 && b.x / b.n < 0.5; })
      .sort(function (a, b) { return b.typ * (b.n - b.x) - a.typ * (a.n - a.x); }).slice(0, 600)
      .map(function (b) { return { i: b.i, typ: b.typ, miss: b.n - b.x }; });
  }
  // the stat an item's roll prices are about, for the bots and item pages: "+1 Crit damage", "+6 LUK"
  function rollKeyName(i) {
    var c = {}, best = "", n = 0;
    (i.rolls || []).forEach(function (r) { var k = r.k; if (!k || k === "TOTAL") return; c[k] = (c[k] || 0) + 1; if (r.g && c[k] > n) { n = c[k]; best = k; } });
    best = best || keyStat(i.item, null, "");
    return best && best !== "SUCCESS" ? best : "";
  }
  // What the Worker needs to ask heldBy's question of a raw row: each priced line as [price, slots left, scrolls
  // passed, {stat: total}, what a deal on it says]. The last part is for the pump's quick deal check (tools/discord.py
  // quick_rolls), which judges a new listing by these lines without waiting for the next board: the line's key, its
  // sales, sellers and scanners, and its name in words. Private summary only (tools/vault.py KEEP leaves it out).
  function holdLines(i) {
    var b = fullBase(i.item).s || {}, out = [];
    Object.keys(i.rollTyp || {}).forEach(function (g) {
      var a = g.split("|"), r = i.rollTyp[g], mv = comboMap(a.slice(2).join("|")), tot = {}; if (!(r.n >= DEALN) || !b.SLOTS) return;
      Object.keys(mv).forEach(function (k) { tot[k] = (b[k] || 0) + mv[k]; });
      out.push([Math.round(r.typ), b.SLOTS - a[0], +a[1], tot, { k: g, n: r.n, ns: r.ns, who: r.who, g: r.g, grade: lineLabel(i.item, g) }]);
    });
    return out;
  }
  // every stat that can tell this item's lines apart, with its base: a copy is on a line only when all of them fit it
  function lineBase(i) {
    var b = fullBase(i.item).s || {}, o = {};
    LINESTATS.concat(Object.keys(valSet(i.item))).forEach(function (k) { o[k] = b[k] || 0; });
    return o;
  }
  function summaryOf() {
    // fm-summary is Windia's quick start; another world's goes under its own key, which only the server's
    // snapshot (tools/snapshot.py, ZENITH mode) reads, so a page never shows one world's prices as another's
    var rows = D.list.map(function (i) { var o = {}; if (PUMP_BUILD) { try { equipHeadFix(i); } catch (e) {} } SUMK.forEach(function (k) { if (i[k] !== undefined) o[k] = i[k]; }); if (i.mix) { o.mix = 1; o.typ = i.typHead; delete o.typHead; } var SKs = PUMP_BUILD && !i.mix ? stackSummary(i) : null; if (SKs) o.stk = SKs; if (PUMP_BUILD && i.equip && i.v2k) { var EV; try { EV = equipV2(i, ladderOf(i)); } catch (e) { EV = null; } if (EV) o.v2e = EV; } if (UB[i.item] && !i.mix) o.ub = [UB[i.item].n, Math.round(UB[i.item].each)]; if (i.bestL) { o.bestS = swho(i.bestL, "?"); o.bestT = i.bestL.t; var bw = where(i.bestL); if (bw) o.bestW = bw; } if (cleanTyp(i) && i.buy) { var cb0 = cleanCheap(i); if (cb0) { o.cbU = cb0.u; o.cbS = swho(cb0, "?"); } else o.cbN = 1; } if (i.equip) { o.cleanN = cleanSold(i); if (steadyClean(i, Date.now())) o.steady = true; var rkk = rollKeyName(i); if (rkk) o.rk = rkk; var LDs = ladderOf(i); if (LDs && LDs.top && LDs.top.basis === "sold" && LDs.top.use && LDs.top.use.length >= 2) { var cby = {}; LDs.top.use.forEach(function (l) { var dd = new Date(l.t).toDateString(); (cby[dd] || (cby[dd] = [])).push(l.u); }); o.dailyC = Object.keys(cby).map(function (dd) { return [Date.parse(dd), Math.round(median(cby[dd])), cby[dd].length]; }).sort(function (a, b) { return a[0] - b[0]; }).slice(-14); } if (LDs && LDs.top) o.lad = [LDs.pick].concat(LDs.stats.filter(function (k) { return k !== LDs.pick; })).map(function (k) { return [ladName(k), LDs.views[k].map(function (g) { return [g.name, g.basis, Math.round(g.lo || 0), Math.round(g.hi || 0), Math.round(g.mid || 0), g.use ? g.use.length : 0, g.asks.length, g === LDs.top ? 1 : 0]; })]; }); } if (i.rollTyp) { var rt = {}, rn = 0; Object.keys(i.rollTyp).forEach(function (g) { var rv = i.rollTyp[g], ga = g.split("|"); if (rn++ < 60) rt[rv.g + "|" + ga[0] + "|" + (rv.k || "") + "|" + ga.slice(2).join("|") + "|" + ga[1]] = [Math.round(rv.typ), rv.n]; }); if (rn) o.rt = rt; if (PUMP_BUILD) { o.hl = holdLines(i); if (o.hl.length) o.hb = lineBase(i); } }
      // rt: sold typical per "roll|slots used|stat|every stat that moved|scrolls passed" ("1|0|CRIT|CRIT+1|0": a clean pair with +1 crit rate), lines only (3 sales, 2 sellers);
      // the cheapest open listing for each roll, from the last 2 days, per "roll|stat|moves|slots used": what the chat bot quotes for "7 att wg"
      if (i.rolls && i.rolls.length) { var ra = {}, cut = Date.now() - 2 * DAY; i.rolls.forEach(function (r) { var l = r.l; if (!l || l.so || !(l.u > 0) || (l.t && l.t < cut) || heldL(l, Date.now())) return;   /* a deal inside the members' head start is not quoted by /price either */ var ak = r.g + "|" + (r.k || "") + "|" + (r.combo || "") + "|" + (function (su) { return su == null ? "" : su; })(slotsUsed(i.item, l)); if (ra[ak] == null || l.u < ra[ak]) ra[ak] = l.u; }); if (Object.keys(ra).length) o.ra = ra; }
      if (i.rd && i.rd.length) o.rd = i.rd.slice(0, 5).map(function (d) { var c = {}; Object.keys(d).forEach(function (k) { if (k !== "l") c[k] = d[k]; }); return c; }); return o; });
    var who = (D.whoAll || []).map(function (w) { return { name: w.name, rank: w.rank, sales: w.sales, week: w.week, rows: w.rows, shopsN: w.shopsN, daysN: w.daysN, stream: w.stream, club: w.club }; });
    // the world pages' "Biggest sale": the last 24 hours only, and only an item whose price the board is sure of, the
    // market report's rule (tools/report.py firm() and its 5x junk filter). One near-perfect robe seen sold at 55M is not "today's biggest
    // sale" a day later, nor a price anyone can go by (Dec 24 2026). bigH says which rule made it: pages built from an
    // older summary leave the line out rather than call a week's sale today's
    // Like the report, a sale over 5x (or under a fifth of) the item's middle price over everything seen of it is left out
    var dayAgo = Date.now() - DAY, midAll = {}, mid = function (it) { if (!(it.item in midAll)) midAll[it.item] = median((it.all || []).map(function (x) { return x.u; }).filter(function (u) { return u > 0; })) || 0; return midAll[it.item]; };
    // firm() already leaves out a rough price (unread stats) and an item without a typical
    var sureSale = function (l) { var it = D.byName[l.i]; if (!(l.t >= dayAgo) || /\u2026$/.test(l.i) || !firm(it)) return false; var m = mid(it); return m > 0 && l.u <= m * 5 && l.u >= m / 5; };
    var big = D.sales.filter(sureSale).sort(function (a, b) { return b.p - a.p; })[0];
    return { at: Date.now(), world: WORLD, rows: rows, who: who, kpi: { big: big ? { i: big.i, p: big.p } : null, bigH: 24, sales: D.sales.length, active: D.active.length, last: (Lstat() || {}).lastT || 0, scan: scanLast(), qtyHeld: QTY_HELD }, hw: hoverWanted() };
  }
  function saveSummary() {
    if (!D || D.preview || !D.list.length) return;
    var SUMKEY = ALTW ? "fm-summary-" + WORLD.toLowerCase() : "fm-summary";
    saveLS(SUMKEY, summaryOf());
  }
  // a saved board, from this browser's last visit or from the copy the server rebuilds every few minutes,
  // becomes the page at once; the raw scans then load behind it and take over
  function previewFrom(sm) {
    if (!sm || !sm.rows || !(Date.now() - sm.at <= 3 * 864e5)) return null;   // too old, or nobody knows how old
    var byName = {};
    sm.rows.forEach(function (i) { if (i.mix) noUnit(i); i.mv = i.mv || [null, null, null]; i.daily = i.daily || []; i.flags = i.flags || []; if (i.bestS) i.bestL = { s: i.bestS, t: sm.at }; if (i.cbU) i._cb = { u: i.cbU, s: i.cbS, t: sm.at }; else if (i.cbN) i._cb = null; i.asks = []; i.sales = []; i.bids = []; i.all = []; i.rolls = []; byName[i.item] = i; });
    var who = (sm.who || []).map(function (w) { w.sales = w.sales || 0; w.week = w.week || 0; return w; });
    return { list: sm.rows, byName: byName, L: [], sales: [], active: [], latest: sm.at, who: who.slice(0, 10), whoAll: who, spotN: 0, preview: true, at: sm.at, kpi: sm.kpi || null };
  }
  function loadPreview() { return ALTW ? null : previewFrom(loadLS("fm-summary", null)); }   // the saved copy is Windia's
  var PREV_ASKED = false;   // the same file says which items have a page of their own ("Full price history" in the item window)
  function remotePreview(again) {
    if (!ALTW) PREV_ASKED = true;
    var asked = SUM_P || (again || CARD && !ALTW ? askSum() : Promise.resolve(null)), w0 = WORLD; SUM_P = null;
    var local = ALTW ? null : loadLS("fm-summary", null), lat = local && local.at || 0;   // only Windia's is kept in the browser
    return asked.then(function (sm) {
      if (sm && (sm.world || "Windia") !== w0 || WORLD !== w0) return;   // one world's prices are never shown as another's
      if (!ALTW && sm && sm.rows) sm.rows.forEach(function (r) { if (r && r.item && (r.typ || r.mix) && (r.n || 0) >= 5) ITEMPAGES[r.item] = 1; });
      mark("sumIn"); if (!sm || !sm.rows || !(sm.at > lat)) return;   // also a file that doesn't say when it was made
      if (!ALTW) { saveLS("fm-summary", sm); SUMUB = null; }
      if (scans.length || (D && D.snap)) return;   // the real build (or the server's) already landed
      var pv = previewFrom(sm); if (!pv) return;
      D = pv; lastBuild = Date.now(); DIRTY = false; SIDX = null; ownRedraw(); mark("pv");
    }).catch(function () {});
  }
  // how many item rows the price table shows now (not the "Loading more" row), so a refresh keeps the reader's place
  // without growing the table by the extra rows each time.
  // Rows still on their way count as shown: a redraw in between would drop them
  function shownRows() { var r = $("rows"), n = r ? r.parentNode.querySelectorAll("tr[data-item]").length : 0; return n && Math.max(n, r.__upto || 0); }
  // drawn again because something changed, not because the reader asked for another list: the rows they loaded stay.
  // Every redraw that comes by itself (newer prices, a listing marked sold, ranks) goes through here
  function redraw() { keepRows = shownRows(); render(); keepRows = 0; }
  // the same when no reader asked for it: the page is never held for it (buildBeside)
  function ownRedraw() { BESIDE = true; try { redraw(); } finally { BESIDE = false; keepRows = 0; } }
  function hasRaw() { return scans.length > base.length; }
  function render(rebuild) {
    if (ENGINE) return;   // the engine only builds; the page draws
    if (rebuild === true || DIRTY || !D || Date.now() - lastBuild > 5 * 6e4) {
      if (!scans.length && !D) { var pv = loadPreview(); if (pv) { D = pv; lastBuild = Date.now(); DIRTY = false; } }
      if (D && D.snap && !hasRaw()) { DIRTY = false; lastBuild = Date.now(); }
      else if (!D || scans.length || !D.preview) { mark("buildA"); D = build(); mark("buildB"); SIDX = null; DIRTY = false; lastBuild = Date.now(); if (D.list.length) setTimeout(saveSummary, 1500); }
    }
    nxRate(); renderCards(); renderAlert(); renderWatchAlert();

    ["prices", "deals", "mega", "sell", "pos"].forEach(function (t) { $(t + "-view").hidden = state.tab !== t; $("tab-" + t).setAttribute("aria-selected", state.tab === t); });
    $("chips").parentNode.hidden = state.tab === "sell" || state.tab === "pos" || state.tab === "mega";
    if (state.tab !== "deals") dealTools(false);
    document.body.dataset.tab = state.tab; var nbk = NBK[state.tab];
    $("ptitle").textContent = nbk === "deals" ? "Deals" : nbk === "items" ? "My Items" : "Prices";
    document.querySelectorAll(".nb a, .sn-links a[data-nb]").forEach(function (b) { if (b.dataset.nb === nbk) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
    if (state.tab === "prices") renderPrices(); else if (state.tab === "deals") renderDeals(); else if (state.tab === "mega") renderMega(); else if (state.tab === "sell") renderSell(); else renderPos();
    if (state.sel && !D.byName[state.sel]) { var c = canon(state.sel).n; if (D.byName[c]) state.sel = c; }
    renderItem(); livePill(); try { renderMaint(); } catch (e) {}
    // the parts below the fold or off to the side draw a moment later, when the page is idle, so the table and
    // the item card come up first and a click never waits on the rankings
    afterPaint();
  }
  var AFTER_P = 0;
  function afterPaint() {
    if (AFTER_P) return;
    var run = function () { AFTER_P = 0; if (!D) return; renderBoard(); renderTicker(); if (RANKS && armed) seenTiers(); renderActivity(); renderDrawer(); };
    AFTER_P = window.requestIdleCallback ? requestIdleCallback(run, { timeout: 700 }) : setTimeout(run, 60);
  }
  // What time it is by the price server, never by this device alone: a computer whose clock runs behind would call an hour
  // old scan new (owner, Dec 23 2026). Every answer that carries the server's time sets it. An answer kept for some seconds
  // on the way can only be behind, so the furthest one counts. 0 = no answer yet
  var CLK = null;
  function clockSet(at) {
    var d = Date.now(), p = performance.now(); if (!(at > 1.7e12)) return;
    var up = Math.max(CLK ? CLK.up : -Infinity, at - p), first = !CLK; CLK = { up: up, off: up + p - d };
    if (first) { Object.keys(WBOARD).forEach(function (w) { if (WBOARD[w]) WBOARD[w]._scanT = null; }); if (D) D._scanT = null; livePill(); }
  }
  // counted on by both clocks, and the later one is right: one of them stands still while a computer sleeps, the other jumps
  // when somebody sets the time
  function clock() { return ENGINE ? Date.now() : CLK ? Math.round(Math.max(CLK.up + performance.now(), CLK.off + Date.now())) : 0; }
  // The newest time a shop was scanned, for the world on screen. Trade chat, stream rows and the hourly test scan are not
  // shop scans, a time in the future is a misread, and when a board was built says nothing about when anyone scanned
  // (owner, Dec 23 2026). 0 = not known. The full board is walked once; new scans move it on (freshApply).
  function shopRow(l) { return !l.chat && !l.stream && l.tx !== false && (l.raw || l.i) !== "Club FM test item"; }
  function scanLast() {
    if (!D) return 0; if (D._scanT != null) return Math.max(D._scanT, D._scanF || 0);
    var t = 0, top = (clock() || Date.now()) + 12e4, L = D.L;
    // the quick first board carries it as "scan". Its older "last" counts trade chat too, so a copy without "scan" is not known
    if (D.preview || !L) { t = D.kpi && +D.kpi.scan || 0; return t <= top ? t : 0; }
    if (D.scanAt > 0 && D.scanAt <= top) t = D.scanAt;   // worked out by the price job, which still knows the rows without a time of their own
    else for (var k = 0; k < L.length; k++) if (L[k].t > t && L[k].t <= top && shopRow(L[k])) t = L[k].t;
    D._scanT = t; return Math.max(t, D._scanF || 0);
  }
  // prices read from a stream in the last half hour, while no shop was scanned
  function streamNew(now) { var L = D && !D.preview && D.L || []; for (var k = L.length - 1; k >= 0; k--) if (L[k].stream && !L[k].chat && now - L[k].t < 30 * 6e4 && L[k].t <= now + 12e4) return true; return false; }
  function longAgo(ms) {
    var m = Math.floor(ms / 6e4), say = function (n, w) { return n + " " + w + (n === 1 ? "" : "s") + " ago"; };
    return m < 1 ? "less than a minute ago" : m < 60 ? say(m, "minute") : m < 48 * 60 ? say(Math.floor(m / 60), "hour") : say(Math.floor(m / 1440), "day");
  }
  var WWAIT = false;   // another world was picked and its board is still on the way: what is known about this one says nothing about it
  var PILLT = 0, AWAY = false, CHECKT = 0;   // CHECKT: the page or a world came back just now, and the server is being asked for newer scans
  // Live: the newest shop scan is under 30 minutes old. Delayed: it is older, and that is what the server says now. Loading:
  // not known yet, or known only from an older answer, or the time itself isn't known. No prices: the server answered and
  // has none, never a failed download (owner, Dec 23 2026). The age is said on hover, and by a tap or Enter (pillTip): only
  // what was seen, never that anyone is scanning now
  // No prices at all for the world on screen (owner, Dec 24 2026). A server that can't reach its own store answers with an
  // empty list too, so that alone never means the world has none yet: only when the server also says that no finished board
  // was ever made for it. Otherwise they are missing right now, and the last board that did arrive says when that was
  var LASTUP = {};   // world -> { at: when its last finished board was made, none: the server knows of none }
  function lastUp(w, at) { var u = LASTUP[w] || (LASTUP[w] = { at: 0, none: false }); if (at > 1.7e12) u.at = Math.max(u.at, at); else if (at === 0) u.none = true; livePill(); }
  function neverHad() { var u = LASTUP[WORLD]; return !!u && u.none && !u.at && !(LIFE && LIFE.items > 0); }
  function lastUpSay() { var u = LASTUP[WORLD], now = clock(); return u && u.at && now ? " Last successful update: " + longAgo(Math.max(0, now - u.at)) + "." : ""; }
  function noneSay() {
    var e = $("empty"), b = e.firstChild, x = e.lastChild; if (!D || D.list.length || D.preview || !b || b === x || b.tagName !== "STRONG" || x.tagName !== "SPAN") return;
    var h = neverHad() ? "No " + WORLD + " prices yet" : "No " + WORLD + " prices right now", t = neverHad() ? "Prices show here as players scan its Free Market." : "This page tries again every minute." + lastUpSay();
    if (b.textContent !== h) b.textContent = h; if (x.textContent !== t) x.textContent = t;
  }
  function livePill() {
    var real = clock(), dev = Date.now(), got = !!D && D.list.length > 0 && !WWAIT, t = got ? scanLast() : 0;
    // without the server's time, only the board's own is certain: it is at least that late
    var now = real || (got ? Math.max(D.preview ? D.at || 0 : 0, D.snapAt || 0) : 0), old = !!t && now - t >= 30 * 6e4, live = !!t && !!real && !old;
    var since = !got ? 0 : D._heard ? dev - D._heard : (real || dev) - (D.preview ? D.at : D.snapAt || 0);   // since the server last said how things are
    var heard = !got ? 0 : D.preview ? since < 15 * 6e4 : !D.snap ? !!(D.engine || bundleOk) : since < 12e4 || dev - CHECKT > 8e3;
    var from = got && D.preview ? Math.min(D.at, t || D.at) : 0, stuck = !!from && !!real && performance.now() > 1e4 && real - from >= 30 * 6e4;   // only the quick first prices came, and they are old
    var cut = got && !!D.snap && !hasRaw() && since >= 12e4;   // the connection went: the page can't say that nobody scanned
    var none = !!D && !D.preview && !D.list.length && !WWAIT && !!(D.snap || D.engine || bundleOk), late = !WWAIT && performance.now() > 1e4;
    var say = live ? "Live" : old && heard || stuck ? "Delayed" : none ? "No prices" : "Loading", age = t && (real || old) ? "Newest shop scan in " + WORLD + ": " + (real ? "" : "at least ") + longAgo(now - t) + "." : "";
    var why = live ? age : stuck ? "The newest prices didn't load. " + (age || "These are from " + longAgo(real - from) + ".") : say === "Delayed" ? (cut ? "This page can't reach the newest scans right now. " : "No new shop scans in the last 30 minutes. ") + age + (!cut && streamNew(now) ? " Prices read from streams are newer. This sign counts shop scans only." : "")
      : none ? (neverHad() ? "There are no prices for " + WORLD + " yet." : "No prices for " + WORLD + " right now. The page tries again every minute." + lastUpSay())
      : age ? "Looking for newer scans. " + age : got && late ? (t ? "This page can't check the time with the price server, so it can't say how old the newest scan is." : "The time of the newest scan isn't known yet.") : late ? "Prices didn't load. The page tries again every minute." + lastUpSay() : "Prices are loading.";
    var b = $("livepill"), x = $("livetxt"), tip = $("livetip"); b.classList.toggle("stale", !live); noneSay();
    if (x.textContent !== say) x.textContent = say; if (b.title !== why) b.title = why; if (!tip.hidden && tip.textContent !== why) tip.textContent = why;
    b.dataset.say = say; b.dataset.cut = cut ? 1 : ""; b.dataset.last = say === "Delayed" && !stuck ? t : 0;
    b.dataset.age = age && age + (!live && !cut && streamNew(now) ? " Prices read from streams are newer." : "");   // the front page says it in words instead (front.js)
    clearTimeout(PILLT); if (live) PILLT = setTimeout(livePill, Math.max(50, t + 30 * 6e4 - now + 20));   // it turns on the minute, not at the next look
  }
  // the server's time, asked for once when the page opens and again until it is known; after that each look for new scans brings it
  function clockAsk() { if (CLK || CARD || document.hidden) return; fetch(ACCT + "/data/sig", { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j) clockSet(+j.at); }).catch(function () {}); }
  // after Back the browser says twice that the page is here again (visible, then pageshow): both are one return, or the answer to the
  // question sent in between would count as an old one
  function pillCheck() { if (AWAY || !CHECKT) CHECKT = Date.now(); AWAY = false; livePill(); setTimeout(livePill, 8100); }
  // asked: when the question went out. One from before the page came back (a phone breaks it off, or answers it late) says nothing about now
  function pillHeard(ok, asked) { if (asked < CHECKT) return; CHECKT = 0; if (ok && D) D._heard = Date.now(); livePill(); }
  function pillTip(on) { var b = $("livepill"), tip = $("livetip"); if (on === !tip.hidden) return; tip.hidden = !on; b.setAttribute("aria-expanded", on); if (on) { livePill(); tip.textContent = b.title; } }
  if (!ENGINE) {
    $("livepill").addEventListener("click", function () { pillTip($("livetip").hidden); });
    $("livepill").addEventListener("blur", function () { pillTip(false); });
    document.addEventListener("click", function (e) { if (!e.target.closest || !e.target.closest("#livepill, #livetip")) pillTip(false); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") pillTip(false); });
    // a page left open says so too when the scans stop or the connection goes: this needs no new prices to arrive
    setInterval(function () { livePill(); clockAsk(); }, 3e4); setTimeout(livePill, 10100); livePill(); clockAsk();
    document.addEventListener("visibilitychange", function () { if (document.hidden) AWAY = true; else { pillCheck(); clockAsk(); } }); window.addEventListener("pagehide", function () { AWAY = true; }); window.addEventListener("pageshow", function (e) { if (e.persisted) pillCheck(); });
  }

  // ---------- events
  function closeMenus(e) {
    var m = $("menu"), f = $("fbox");
    if (!m.hidden && !(e && (m.contains(e.target) || $("menubtn").contains(e.target)))) { m.hidden = true; $("menubtn").setAttribute("aria-expanded", "false"); }
    if (!f.hidden && !(e && (f.contains(e.target) || $("fbtn").contains(e.target)))) { f.hidden = true; $("fbtn").setAttribute("aria-expanded", "false"); }
  }
  document.addEventListener("click", function (e) {
    var tr = e.target.closest && e.target.closest("tbody tr[data-item]"); if (tr && e.timeStamp < $("rows").__quiet) tr = null;   // the second tap of a double tap on "Show more prices": a price lies under the finger by then
    if (tr && !e.target.closest("button, .dls")) pick(tr.dataset.item);   // .dls: a deal opens itself, on its own shop
    closeMenus(e);
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { closeMenus(); hideHov(); }
    if (e.key === "/" && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $("q").focus(); return; }
    var tr = e.target.closest && e.target.closest("tbody tr[data-item]");
    // Enter on a row opens its item and moves there; on a control inside the row it does only what that control does
    if (tr && e.key === "Enter" && !(e.timeStamp < $("rows").__quiet) && (e.target === tr || !e.target.closest("button, a, input, select, .pin"))) { KFROM = tr; if (tr.closest(".dls")) tr.click(); else pick(tr.dataset.item); cardFocus(tr, tr.dataset.item); }
  });
  $("menubtn").addEventListener("click", function () { var m = $("menu"); m.hidden = !m.hidden; this.setAttribute("aria-expanded", String(!m.hidden)); });
  var PHONE = "(max-width: 999px), (orientation: landscape) and (max-height: 640px) and (max-width: 1100px)";
  $("fbtn").addEventListener("click", function () {
    var f = $("fbox"); f.hidden = !f.hidden; this.setAttribute("aria-expanded", String(!f.hidden));
    if (!f.hidden && !matchMedia(PHONE).matches) {      // fit on screen, above the recent sales bar, scrolling the page up a little when needed
      f.style.maxHeight = ""; var want = document.documentElement.classList.contains("fr") ? f.scrollHeight + f.offsetHeight - f.clientHeight : Math.min(f.scrollHeight, 560), top = f.getBoundingClientRect().top, need = Math.min(want, 300) + top + 24 - window.innerHeight;
      if (need > 0) { window.scrollBy(0, Math.min(need, Math.max(0, top - 80))); top = f.getBoundingClientRect().top; }
      f.style.maxHeight = Math.max(200, Math.min(want, window.innerHeight - top - 24)) + "px";
    }
  });
  var qTimer = null;
  ["q", "win", "f-low", "f-sold", "f-bids", "f-cash", "f-spot", "cls", "lv-min", "lv-max"].forEach(function (id) {
    var go = function () { if (id === "win" || id === "f-spot") { if (engineLive()) enginePoke(true); DIRTY = true; render(); } else renderView(); };
    $(id).addEventListener("input", id === "q" ? function () { clearTimeout(qTimer); qTimer = setTimeout(go, 110); } : go);
    if (id !== "q") $(id).addEventListener("change", go);
  });
  $("wonly").addEventListener("click", function () { state.wonly = !state.wonly; this.setAttribute("aria-pressed", state.wonly); digestBtn(); renderView(); });
  // ---------- stat alerts (Mega Deals): set on an equip's card or from the watchlist, a Discord DM when a listing
  // with those stats is read. The Worker checks access on every save and every DM; this only draws the form.
  var ALERTS = null, ALERTS_OK = null, ALERT_MAX = 25, STATN2 = { ATT: "Attack", MATT: "Magic Attack", STR: "STR", DEX: "DEX", INT: "INT", LUK: "LUK", HP: "HP", MP: "MP", WDEF: "Weapon Defense", MDEF: "Magic Defense", ACC: "Accuracy", AVOID: "Avoid", SPEED: "Speed", JUMP: "Jump", CRIT: "Crit Rate", CRITDMG: "Crit Damage" };
  // Discord turned away our last message to them: said where they turn messages on, by the server's own word only
  var DM_SHUT = false, DM_ASKED = 0;
  function shutSay(n, what) {
    if (n.firstChild) return; n.appendChild(el("b", null, "Your " + what + " can't reach you."));
    n.appendChild(document.createTextNode(" In Discord, open Club FM, choose the server's name, then Privacy Settings, and allow direct messages. This note goes away when the next message arrives."));
  }
  // asked once, as soon as the page knows the member, so the note is there when the watchlist opens and never pushes it down
  function watchShut() {
    var n = $("watch-shut"), dm = !!(ME_ACCT && loadLS("fm-digest", false)); if (!n) return;
    n.hidden = !(dm && state.wonly && DM_SHUT); if (!n.hidden) shutSay(n, "watchlist messages");
    if (!dm || DM_ASKED) return; dmAsk();      // its own question: the alerts themselves are read when their window opens
  }
  function dmAsk() {
    DM_ASKED = Date.now(); var out = OUTS;
    answer(ACCT + "/me/alerts", { credentials: "include" }).then(function (r) { if (!r.ok) throw new Error("not read"); return r.json(); }).then(function (j) {
      if (out !== OUTS) return;   // signed out since it was asked
      DM_SHUT = j.dmClosed === true; if (!DM_SHUT) { var w = document.querySelector("#alertdlg .megashut"); if (w) w.remove(); } watchShut();
    }).catch(function () {});
  }
  // signed out: it said something about the member, so no word of it stays on the page (the stat alert window goes whole, memberOut)
  function shutOut() {
    DM_SHUT = false; DM_ASKED = 0; ["watch-shut", "mega-shut"].forEach(function (id) { var n = $(id); if (n) { n.hidden = true; n.textContent = ""; } });
  }
  // back from Discord with the note still up: asked again, so it goes once a message got through
  document.addEventListener("visibilitychange", function () { if (document.hidden || !ME_ACCT) return; if (DM_SHUT && Date.now() - DM_ASKED > 30000) dmAsk(); if (MEGA_SHUT && state.tab === "mega") loadMega(); });
  // out: an answer to what one player asked is dropped once that player signed out
  function alertsLoad(ms) {
    if (ALERTS) return Promise.resolve(ALERTS); var out = OUTS;
    return answer(ACCT + "/me/alerts", { credentials: "include" }, ms).then(function (r) { if (!r.ok) throw new Error("not read"); return r.json(); }).then(function (j) { if (out !== OUTS) return []; ALERTS_OK = !!j.allowed; ALERT_MAX = j.max || 25; ALERTS = j.alerts || []; DM_SHUT = j.dmClosed === true; DM_ASKED = Date.now(); return ALERTS; }).catch(function () { if (out === OUTS) ALERTS_OK = null; return []; });
  }
  // a request that always ends: no answer in 30 seconds is a failure like any other
  function answer(url, o, ms) {
    var c = window.AbortController ? new AbortController() : null, t = setTimeout(function () { if (c) c.abort(); }, ms || 30000), end = function () { clearTimeout(t); }; if (c) o.signal = c.signal;
    return fetch(url, o).then(function (r) { end(); return r; }, function (e) { end(); throw e; });
  }
  // was = the list this page had, so the server can tell an alert removed here from one added on another device
  function alertsSave(list) {
    // no answer, or an error page: it may be saved all the same, so the list there is read before anything is said. With
    // the device offline from the start nothing was sent
    var out = OUTS, never = function () { return new Promise(function () {}); }, off = navigator.onLine === false, was = ALERTS || [], by = function (l) { var o = {}; l.forEach(function (a) { o[a.id] = a.on === false ? "off" : "on"; }); return o; }, no = function () {
      if (out !== OUTS) return never();
      if (off) throw new Error("Couldn't reach Club FM, so that didn't save. Try again.");
      ALERTS = null; return alertsLoad(10000).then(function (now) {
        if (out !== OUTS) return never();
        var a = by(was), b = by(list), c = by(now), ids = Object.keys(Object.assign({}, a, b));
        if (!ALERTS) { ALERTS = was; ALERTS_OK = true; throw new Error("Club FM didn't answer. Reload to see if it went through before you try again."); }
        if (ids.every(function (k) { return a[k] === b[k] || c[k] === b[k]; })) return now; throw new Error("Couldn't reach Club FM, so that didn't save. Try again.");
      });
    };
    return answer(ACCT + "/me/alerts", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ alerts: list, was: ALERTS || [] }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (out !== OUTS) return never(); if (r.status >= 500) return no(); if (!r.ok || !j.alerts) throw new Error(r.status === 401 ? "You're signed out, so that didn't save. Sign in again." : j.error || "That didn't save. Try again in a minute."); ALERTS = j.alerts; return ALERTS; }); }, no);
  }
  function alertText(a) {
    var p = a.stats.map(function (s) { return (s.rel ? "+" + s.min + " " : s.min + "+ ") + (STATN2[s.k] || s.k); });
    if (a.clean) p.push("clean"); else if (a.used != null) p.push("at most " + a.used + (a.used === 1 ? " slot" : " slots") + " used");
    return p.join(", ") + (a.max ? " · under " + M(a.max) : "");
  }
  // "that didn't save" stands above the list and pushes it down, so another alert's button can lie where the finger just
  // was, and trying again there paused or deleted that one (Dec 26 2026). For 10 seconds each such spot takes no press
  // for another alert. Anywhere else, and on the alert that didn't save, a press counts as always
  var UNSAVED = [];
  function otherAlert(e, id) { return !!e.detail && UNSAVED.some(function (u) { return u.id !== id && e.timeStamp - u.t < 1e4 && Math.abs(e.clientX - u.x) < 30 && Math.abs(e.clientY - u.y) < 30; }); }
  // the one small window for stat alerts and for how to get Mega Deals
  function smallDlg(title) {
    var d = $("alertdlg"); if (!d) { d = document.createElement("dialog"); d.id = "alertdlg"; d.className = "alertdlg"; d.setAttribute("aria-labelledby", "adhead"); d.addEventListener("click", function (e) { if (e.target === d) d.close(); }); document.body.appendChild(d); }
    d.textContent = ""; d.removeAttribute("data-own");
    var hd = el("div", "adh"), h = el("b", null, title); h.id = "adhead"; hd.appendChild(h);
    var x = el("button", "nx", "×"); x.type = "button"; x.setAttribute("aria-label", "Close"); x.addEventListener("click", function () { d.close(); }); hd.appendChild(x); d.appendChild(hd);
    var body = el("div", "adb"); d.appendChild(body);
    if (!d.open) d.showModal();
    return body;
  }
  function megaWays() {
    var ul = el("ul", "aunl");
    [["Ko-fi Tiger tier or higher, while it runs", "https://ko-fi.com/maplefm/tiers"], ["$100 of Ko-fi support in total, kept for good", "https://ko-fi.com/maplefm"], ["Catch 50,000 sales scanning", "/contribute.html"]].forEach(function (u) { var li = el("li"); var a = el("a", null, u[0]); a.href = u[1]; if (/^https/.test(u[1])) { a.target = "_blank"; a.rel = "noopener"; } li.appendChild(a); ul.appendChild(li); });
    return ul;
  }
  // How to get Mega Deals: what they are and the ways in, wherever the page offers it. It says nothing about the deals
  // themselves, never how many there are. The page it used to point at doesn't mention them.
  function megaHow() {
    var b = smallDlg("How to get Mega Deals");
    b.appendChild(el("p", null, "When a scanner finds an item far below its usual price, members can see it early. It usually opens to everyone 10 to 25 minutes later. Not every deal reaches every member first."));
    b.appendChild(el("h4", null, "Any one of these gets you in")); b.appendChild(megaWays());
    b.appendChild(el("p", "note", "For Ko-fi, connect your Discord there. Nothing after a day? Message Maya in the Club FM Discord."));
    if (!ME_ACCT) { var p = el("p", null, "Already a member? "), a = el("a", null, "Sign in with Discord"); a.href = ACCT + "/login?back=home"; p.appendChild(a); b.appendChild(p); }
  }
  function alertDlg(item) {
    var body = smallDlg(item ? "Stat alert: " + showName(item) : "Your stat alerts"), d = $("alertdlg");
    if (!ME_ACCT) {
      body.appendChild(el("p", null, "Get a Discord DM when an equip with the stats you want is read in a shop."));
      var si = el("a", "pbtn", "Sign in with Discord"); si.href = ACCT + "/login?back=home"; body.appendChild(si); return;
    }
    d.dataset.own = "1"; body.appendChild(el("p", "note", "Loading…"));
    alertsLoad().then(function (list) {
      body.textContent = "";
      if (ALERTS_OK === null) { body.appendChild(el("p", null, "Couldn't load your alerts. Try again in a minute.")); return; }
      if (!ALERTS_OK) {
        body.appendChild(el("p", null, "Stat alerts come with Mega Deals. Unlock them any of three ways:"));
        body.appendChild(megaWays()); return;
      }
      if (DM_SHUT) { var sh = el("p", "note megashut"); sh.setAttribute("role", "status"); shutSay(sh, "stat alerts"); body.appendChild(sh); }
      if (item) body.appendChild(alertForm(item, list, function () { alertDlg(item); }));
      var mine = item ? list.filter(function (a) { return a.item === item; }) : list;
      body.appendChild(el("h4", null, item ? "On this item" : list.length + " of " + ALERT_MAX + " alerts"));
      if (!mine.length) body.appendChild(el("p", "note", item ? "None yet." : "None yet. Open an equip's card and tap 🔔 Stat alert."));
      mine.forEach(function (a) {
        var r = el("div", "arow" + (a.on ? "" : " off"));
        var t = el("span"); if (!item) { var lk = el("a", null, showName(a.item)); lk.href = "#item=" + encodeURIComponent(a.item); lk.addEventListener("click", function () { d.close(); }); t.appendChild(lk); t.appendChild(document.createTextNode(" · ")); }
        t.appendChild(el("span", null, alertText(a))); r.appendChild(t);
        var tg = el("button", "pbtn", a.on ? "Pause" : "Resume"); tg.type = "button";
        var del = el("button", "pbtn", "Delete"); del.type = "button";
        var redo = function (e, fn) { if (otherAlert(e, a.id)) return; var nl = ALERTS.map(function (z) { return Object.assign({}, z); }); fn(nl); alertsSave(nl).then(function () { alertDlg(item); removedNow("alerts", e); }, function (err) { alert0(body, err.message); removedNow("alerts", e); var now = performance.now(); UNSAVED = UNSAVED.filter(function (u) { return now - u.t < 1e4; }).concat({ id: a.id, x: e.clientX, y: e.clientY, t: now }); }); };
        tg.addEventListener("click", function (e) { redo(e, function (nl) { nl.forEach(function (z) { if (z.id === a.id) z.on = !z.on; }); }); });
        onRemove("alerts", del, function (e) { redo(e, function (nl) { for (var k = nl.length - 1; k >= 0; k--) if (nl[k].id === a.id) nl.splice(k, 1); }); });
        r.appendChild(tg); r.appendChild(del); body.appendChild(r);
      });
      body.appendChild(el("p", "note", "One DM per listing, up to 20 a day. Only stats read with full confidence count. A listing may be gone by the time you get there."));
    });
  }
  function alert0(box, msg) { var m = box.querySelector(".aerr"); if (!m) { m = box.insertBefore(el("p", "aerr"), box.firstChild); m.setAttribute("role", "alert"); } m.textContent = msg; if (m.scrollIntoView) m.scrollIntoView({ block: "nearest" }); }
  function alertForm(item, list, done) {
    var f = el("div", "aform"), base = fullBase(item).s;
    var keys = BSTATS.filter(function (k) { return base[k]; }); ["ATT", "MATT"].forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    var rows = el("div", "astats"); f.appendChild(rows);
    function statRow() {
      var r = el("div", "astat"), sel = document.createElement("select"); sel.setAttribute("aria-label", "Stat");
      keys.forEach(function (k) { var o = document.createElement("option"); o.value = k; o.textContent = STATN2[k] || k; sel.appendChild(o); });
      var mode = document.createElement("select"); mode.setAttribute("aria-label", "How to count it");
      [["abs", "at least"], ["rel", "above clean, at least +"]].forEach(function (m) { var o = document.createElement("option"); o.value = m[0]; o.textContent = m[1]; mode.appendChild(o); });
      var n = document.createElement("input"); n.type = "number"; n.min = "-20"; n.max = "500"; n.value = "1"; n.setAttribute("aria-label", "Value"); n.inputMode = "numeric";
      var hint = el("small", "ahint");
      var upd = function () { var b = base[sel.value]; hint.textContent = b ? "clean " + b : ""; };
      sel.addEventListener("change", upd); upd();
      r.appendChild(sel); r.appendChild(mode); r.appendChild(n); r.appendChild(hint); rows.appendChild(r);
    }
    statRow();
    var more = el("button", "linkb", "+ another stat"); more.type = "button"; more.addEventListener("click", function () { if (rows.children.length < 3) statRow(); if (rows.children.length >= 3) more.hidden = true; }); f.appendChild(more);
    var cond = document.createElement("select"); cond.setAttribute("aria-label", "Scrolls used");
    [["", "Any scroll state"], ["clean", "Clean only"], ["1", "At most 1 slot used"], ["2", "At most 2 slots used"], ["3", "At most 3 slots used"]].forEach(function (c) { var o = document.createElement("option"); o.value = c[0]; o.textContent = c[1]; cond.appendChild(o); });
    var mx = document.createElement("input"); mx.type = "text"; mx.placeholder = "Max price, like 2m"; mx.setAttribute("aria-label", "Max price");
    var r2 = el("div", "arow2"); r2.appendChild(cond); r2.appendChild(mx); f.appendChild(r2);
    var sv = el("button", "pbtn go", "Save alert"); sv.type = "button"; f.appendChild(sv);
    // not saved yet: kept for a day in this tab, for this player only, so a reload doesn't lose it. The alert keeps its id,
    // so pressed again after a lost answer, or after a reload, it's still this one alert
    var DK = "fm-draft:" + (ME_ACCT && ME_ACCT.id || "") + ":alert:" + item, dr = null, forget = function () { try { sessionStorage.removeItem(DK); } catch (e) {} };
    try { dr = JSON.parse(sessionStorage.getItem(DK) || "null"); } catch (e) {}
    if (dr && (Date.now() - dr.at > 864e5 || list.some(function (z) { return z.id === dr.id; }))) { forget(); dr = null; }
    var aid = dr ? dr.id : Math.random().toString(36).slice(2, 10).padEnd(8, "0");
    if (dr) {
      (dr.rows || []).forEach(function (v, i) { if (i && i < 3) statRow(); var r = rows.children[i], q = r && r.querySelectorAll("select"); if (!r) return; q[0].value = v[0]; q[0].dispatchEvent(new Event("change")); q[1].value = v[1]; r.querySelector("input").value = v[2]; });
      more.hidden = rows.children.length >= 3; cond.value = dr.cond; mx.value = dr.max;
    }
    var keep = function () { try { sessionStorage.setItem(DK, JSON.stringify({ at: Date.now(), id: aid, cond: cond.value, max: mx.value, rows: Array.prototype.map.call(rows.children, function (r) { var q = r.querySelectorAll("select"); return [q[0].value, q[1].value, r.querySelector("input").value]; }) })); } catch (e) {} };
    f.addEventListener("input", keep); f.addEventListener("change", keep);
    sv.addEventListener("click", function () {
      if (list.length >= ALERT_MAX) { alert0(f, "That's " + ALERT_MAX + " alerts. Delete one first."); return; }
      var stats = Array.prototype.map.call(rows.children, function (r) { var s = r.querySelectorAll("select"), v = r.querySelector("input"); return { k: s[0].value, rel: s[1].value === "rel", min: Math.round(+v.value || 0) }; });
      var mp = mx.value.trim() ? parseMesos(mx.value) : 0; if (isNaN(mp)) { alert0(f, "Max price: a number like 500k or 2m."); return; }
      var a = { id: aid, item: item, stats: stats, clean: cond.value === "clean", used: cond.value && cond.value !== "clean" ? +cond.value : null, max: mp, on: true };
      sv.disabled = true; keep();
      alertsSave(list.concat([a])).then(function (l) { forget(); done(l); }, function (e) { sv.disabled = false; alert0(f, e.message); });
    });
    return f;
  }
  // Daily DM: a free once-a-day Discord DM of the watchlist (the Worker's watchDigest reads fm-digest from synced
  // settings). Shown while the watchlist is open; signing in comes first.
  function digestBtn() {
    var b = $("wdm"); if (!b) return;
    var ab = $("walerts"); if (ab) ab.hidden = !state.wonly;
    // off → daily → weekly (Mondays) → off; fm-digest is true for daily, "week" for weekly
    b.hidden = !state.wonly; var v = ME_ACCT ? loadLS("fm-digest", false) : false, on = !!v;
    b.setAttribute("aria-pressed", on); b.textContent = v === "week" ? "📬 Weekly DM on" : on ? "📬 Daily DM on" : "📬 Daily DM";
    b.title = !ME_ACCT ? "Sign in with Discord to get your watchlist by DM" : v === "week" ? "On: your watchlist and its week's moves arrive by Discord DM Mondays at 10 AM Eastern. Click to turn off." : on ? "On: your watchlist arrives by Discord DM daily at 10 AM Eastern. Click for weekly instead." : "A Discord DM with your watched items' prices and how they moved: daily, or click again for weekly"; watchShut();
  }
  if ($("walerts")) $("walerts").addEventListener("click", function () { alertDlg(null); });
  $("wdm").addEventListener("click", function () {
    if (!ME_ACCT) { toLogin(); return; }
    var cur = loadLS("fm-digest", false), next = cur === "week" ? false : cur ? "week" : true; saveLS("fm-digest", next); digestBtn();
    try { navigator.sendBeacon("https://api.maplefm.gg/hit", new Blob([JSON.stringify({ p: next === "week" ? "#digest:week" : next ? "#digest:on" : "#digest:off", r: "", q: "" })], { type: "text/plain" })); } catch (e) {}
  });
  function renderView() { if (!D) return render(); if (state.tab === "prices") renderPrices(); else if (state.tab === "deals") renderDeals(); else render(); }
  var PRESETS = [[0, 10], [10, 20], [20, 30], [30, 40], [40, 50], [50, 70]];
  PRESETS.forEach(function (p) { var b = el("button", null, p[0] + "–" + p[1]); b.type = "button"; b.addEventListener("click", function () { var on = $("lv-min").value === String(p[0]) && $("lv-max").value === String(p[1]); $("lv-min").value = on ? "" : p[0]; $("lv-max").value = on ? "" : p[1]; syncPresets(); render(); }); $("presets").appendChild(b); });
  function syncPresets() { [].forEach.call($("presets").children, function (b, k) { b.setAttribute("aria-pressed", $("lv-min").value === String(PRESETS[k][0]) && $("lv-max").value === String(PRESETS[k][1])); }); }
  ["lv-min", "lv-max"].forEach(function (id) { $(id).addEventListener("input", syncPresets); });
  syncPresets();
  $("freset").addEventListener("click", function () { $("f-low").checked = false; $("f-sold").checked = false; $("f-bids").checked = false; $("f-cash").checked = true; $("f-spot").checked = false; $("win").value = "7"; $("lv-min").value = ""; $("lv-max").value = ""; $("cls").value = ""; syncPresets(); render(); });
  document.querySelectorAll("thead button[data-k]").forEach(function (b) { b.addEventListener("click", function () { if (state.sortK === b.dataset.k) state.sortDir = -state.sortDir; else { state.sortK = b.dataset.k; state.sortDir = b.dataset.k === "item" || b.dataset.k === "best" ? 1 : -1; } renderView(); }); });
  // the phone bar and the computer row (assets/navback.js): Prices, Deals and My Items. Each keeps its place on the page
  // and the view last open. Each change is one step in the browser's history, so Back returns to the view before it
  // instead of leaving the site (Dec 22 2026). A step carries its view (fmv) and its place (y)
  var NAVHASH = { "#deals": "deals", "#mega": "mega", "#sell": "sell", "#positions": "pos" };
  function navStamp() { try { history.replaceState({ fmv: state.tab, y: Math.round(window.scrollY) }, "", location.href); } catch (e) {} }
  function navShow(t, y) {
    if (t === "mega" && $("tab-mega").hidden) t = "deals";
    // to the top before the page changes length: Safari's engine, scrolled below the end of a shorter page, stays off by
    // that much on every later scroll, and the last rows can't be reached
    window.scrollTo(0, 0); $("tab-" + t).click(); window.scrollTo(0, y); CARD_Y = y; navStamp();
    // a list can finish growing, and Safari can put its own remembered place back, a moment later: this place again,
    // unless the player moved meanwhile
    var on = true, off = function () { on = false; }, ev = ["wheel", "touchstart", "keydown", "pointerdown"];
    ev.forEach(function (e) { window.addEventListener(e, off, { once: true, passive: true, capture: true }); });
    var keep = function () { if (on && state.tab === t && !cardOpen() && Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y); };
    requestAnimationFrame(keep); setTimeout(function () { keep(); ev.forEach(function (e) { window.removeEventListener(e, off, true); }); }, 250);
  }
  window.FMNAV = function (k, up) {
    var from = NBK[state.tab], card = cardOpen();
    if (from === k) { if (card) closeCard(); up(); return; }
    // an open card already added its own step over this view: the new view takes that step
    if (card) closeCard(true); else navStamp();
    NBAT[from] = { y: window.scrollY, t: state.tab };
    if (!card) try { history.pushState(null, "", location.href); } catch (e) {}
    var was = NBAT[k]; navShow(was ? was.t : k === "prices" ? "prices" : k === "items" ? "sell" : "mega", was ? was.y : 0);
  };
  // from an open item to My Items: the window closes, so the form or list isn't behind it. The item keeps its own step in
  // the history, so Back opens it again, where it was, over the view it was opened from (Dec 23 2026)
  var KBACK = null;   // the row a keyboard had opened that item from: closing the item after Back goes back to it too
  function fromCard(t, then) {
    var it = state.sel, y = CARD_Y, from = state.tab;
    // the popup on other pages holds no list and no form: the price board opens with it, and Back returns to that page
    if (CARD) { cardSay({ go: location.origin + "/?w=" + WORLD.toLowerCase() + (t === "pos" ? "#positions&plog=b,0,1," + encodeURIComponent(it) : "#" + t) }); return; }
    if (!cardOpen()) { state.tab = t; render(); if (then) then(); return; }
    try { history.replaceState({ fmcard: (history.state || {}).fmcard, fmv: from, y: Math.round(y), sy: $("side").scrollTop }, "", "#item=" + encodeURIComponent(it)); history.pushState(null, "", location.href); } catch (e) {}
    if (NBK[from]) NBAT[NBK[from]] = { y: y, t: from };
    KBACK = KFROM; KFROM = null; closeCard(true); window.scrollTo(0, 0); CARD_Y = 0; $("tab-" + t).click();
    if (then) then(); else { var h = $("tab-" + t); h.focus({ preventScroll: true }); }
    CARD_Y = window.scrollY; navStamp();
  }
  function showForm(side, name, q, price) { pform(side, name, q, price); $("pos-paid").scrollIntoView({ block: "center" }); CARD_Y = window.scrollY; }
  // Back or Forward to an item left that way: its own view first, then the item, at the place it was read
  function backToCard(n) {
    var s = history.state || {}, t = s.fmv; if (!t || t === state.tab || cardOpen()) return false;
    window.scrollTo(0, 0); $("tab-" + (t === "mega" && $("tab-mega").hidden ? "deals" : t)).click(); window.scrollTo(0, s.y || 0);
    try { history.replaceState(s, "", "#item=" + encodeURIComponent(n)); } catch (e) {}
    KFROM = KBACK; pick(n, true); cardFocus(null, n);
    if (s.sy) [0, 300, 900].forEach(function (d) { setTimeout(function () { if (state.sel === n && cardOpen() && $("side").scrollTop < 2) $("side").scrollTop = s.sy; }, d); });
    return true;
  }
  // a word for a screen reader about something that changed without the focus moving
  function sayIt(t) { var b = $("sayit"); if (!b) { b = el("div", "sr"); b.id = "sayit"; b.setAttribute("role", "status"); document.body.appendChild(b); } b.textContent = ""; setTimeout(function () { b.textContent = t; }, 60); }
  // Back or Forward to a step of another view: that view again, at the place it was left
  function navBack() {
    var s = history.state, t = s && s.fmv || NAVHASH[location.hash]; if (!t || t === state.tab || !NBK[t]) return;
    NBAT[NBK[state.tab]] = { y: window.scrollY, t: state.tab };
    var was = NBAT[NBK[t]]; navShow(t, was && was.t === t ? was.y : s && s.y || 0);
  }
  $("tab-prices").addEventListener("click", function () { state.tab = "prices"; try { history.replaceState(null, "", state.sel ? "#item=" + encodeURIComponent(state.sel) : "#"); } catch (e) {} redraw(); });
  $("tab-deals").addEventListener("click", function () { state.tab = "deals"; state.dealTop = null; try { history.replaceState(null, "", "#deals"); } catch (e) {} render(); });
  $("tab-mega").addEventListener("click", openMega);
  $("tab-sell").addEventListener("click", function () { state.tab = "sell"; try { history.replaceState(null, "", "#sell"); } catch (e) {} render(); });
  $("tab-pos").addEventListener("click", function () { state.tab = "pos"; try { history.replaceState(null, "", "#positions"); } catch (e) {} render(); });
  function pform(side, item, q, price) {
    PSIDE = side; $("pf-buy").setAttribute("aria-pressed", side === "buy"); $("pf-sell").setAttribute("aria-pressed", side === "sell");
    $("pos-add").textContent = side === "buy" ? "Log buy" : "Log sale";
    if (item != null) { $("pos-item").value = item; $("pos-qty").value = q || 1; $("pos-paid").value = price ? short(price) : ""; }
    pfHint(); $("pos-paid").focus();
  }
  function pfHint() {
    var n = $("pos-item").value.trim(), i = n && posItem(n), h = $("pf-hint"), bits = [];
    if (i && i.equip) bits.push(GEARSAY); else if (i && i.mix) bits.push(MIXSAY + ": one arrow or a bundle"); else if (i && i.typ) bits.push(typSay(i, MF) + (i.lo && i.hi && i.hi > i.lo ? " (most " + (askTyp(i) ? "asks " : "sales ") + short(i.lo) + " to " + M(i.hi) + ")" : ""));
    if (PSIDE === "sell" && i) { var held = ledger().hold.filter(function (x) { return x.i === i.item && x.w === WORLD; })[0]; bits.push(held ? "You hold " + held.q + " at " + M(Math.round(held.paid)) + " each" : noWorldBuy({ i: i.item }) ? "The buy has no world saved, so this sale won't count toward profit yet" : "Not logged as bought in " + WORLD + ", so this sale won't count toward profit"); }
    if (noRoom()) bits = [NOROOM_SAY];
    rich(h, bits.join(" · "));
  }
  $("pf-buy").addEventListener("click", function () { pform("buy"); });
  $("pf-sell").addEventListener("click", function () { pform("sell"); });
  $("pos-item").addEventListener("input", pfHint);
  $("pos-add").addEventListener("click", function () {
    var n = $("pos-item").value.trim(), q = Math.max(1, Math.round(+$("pos-qty").value || 1)), p = parseMesos($("pos-paid").value);
    if (!n) { $("pos-item").focus(); return; }
    if (!(p > 0)) { $("pos-paid").focus(); return; }
    var hit = posItem(n); if (hit) n = hit.item;
    TRADES.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), i: n, side: PSIDE, q: q, p: p, t: Date.now(), w: WORLD }); saveTrades();
    $("pos-item").value = ""; $("pos-qty").value = 1; $("pos-paid").value = ""; pfHint(); render();
  });
  $("pos-paid").addEventListener("keydown", function (e) { if (e.key === "Enter") $("pos-add").click(); });
  $("pf-period").value = String(loadLS("fm-pf-period", 0));
  $("pf-period").addEventListener("change", function () { saveLS("fm-pf-period", +this.value); render(); });
  $("pf-fee").value = loadLS("fm-fee", 0);
  $("pf-fee").addEventListener("change", function () { saveLS("fm-fee", Math.max(0, Math.min(50, +this.value || 0))); syncPOS(); render(); });
  $("pf-csv").addEventListener("click", function () {
    var lg = ledger(), byTr = {}; lg.closed.forEach(function (c) { byTr[c.tr.id] = c; });
    var rows = [["date", "item", "side", "qty", "price each", "profit", "world"]].concat(TRADES.slice().sort(function (a, b) { return a.t - b.t; }).map(function (t) { var c = byTr[t.id]; return [new Date(t.t).toISOString(), t.i, t.side, t.q, t.p, c && c.matched && t.w ? Math.round(c.pl) : "", t.w || "not saved"]; }));
    csvFile("club-fm-trades.csv", rows);
  });
  function csvFile(name, rows) {
    var csv = rows.map(function (r) { return r.map(function (v) { v = String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(","); }).join("\n");
    var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  $("watch-th").value = loadLS("fm-watch-th", 15);
  $("watch-th").addEventListener("change", function () { saveLS("fm-watch-th", +this.value || 15); render(); });
  $("walert").addEventListener("click", function () {
    $("walert-new").hidden = true; clearInterval(titleTimer); document.title = baseTitle;
    var see = function () { if (state.tab === "pos" && !cardOpen()) $("pos-view").scrollIntoView({ behavior: "smooth", block: "start" }); };
    if (NBK[state.tab] === "items") { $("tab-pos").click(); see(); return; }
    // a step of its own, like the My Items button: without it Back left the site (Dec 25 2026). navShow holds its place for 250 ms
    NBAT.items = { t: "pos", y: 0 }; window.FMNAV("items", function () {}); setTimeout(see, 300);
  });
  $("sell-add").addEventListener("click", function () { addSell($("sell-item").value, Math.max(1, +$("sell-qty").value || 1)); $("sell-item").value = ""; $("sell-qty").value = 1; render(); });
  $("sell-item").addEventListener("keydown", function (e) { if (e.key === "Enter") $("sell-add").click(); });
  $("fast-pct").value = FASTPCT;
  $("fast-pct").addEventListener("input", function () { var v = Math.max(0, Math.min(50, +this.value || 0)); FASTPCT = v; saveLS("fm-fast-pct", v); renderSell(); });
  $("sell-refresh").addEventListener("click", function () { var b = this; b.disabled = true; b.textContent = "Loading…"; loadGame().then(function () { b.disabled = false; b.textContent = "↻ Load hovered items"; renderSell(); }); });
  $("sell-clear").addEventListener("click", function () {
    // clears typed items and hides every hovered item shown now; hovering one again in game brings it back
    var now = Math.floor(Date.now() / 1000);
    GAME.forEach(function (g) { HIDE[gameKey(g)] = Math.max(g.t || 0, now); }); saveLS("fm-sell-hide", HIDE);
    SELL.length = 0; saveSell(); renderSell();
  });
  $("sell-src").addEventListener("change", function () { try { localStorage.setItem("fm-sell-src", this.value); syncTouch("fm-sell-src"); } catch (e) {} loadGame().then(render); });
  $("alert").addEventListener("click", function (e) {
    $("alert-new").hidden = true; clearInterval(titleTimer); document.title = baseTitle;
    // the row clicked, or the best deal when the headline was clicked
    var row = e.target.closest && e.target.closest(".alert-row[data-k]");
    // the headline opens the Mega Deals tab (owner, Dec 1 2026); a row still opens that listing in Best deals
    if (!row) { openMega(); var mv = $("mega-view"); if (mv && mv.scrollIntoView) mv.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    var r = ALERTHOT[+row.dataset.k];
    state.tab = "deals";
    if (r) { state.dealTop = { item: r.l.i, u: r.l.u, s: r.l.s, t: r.l.t, l: r.l }; state.sel = r.l.i; }
    render(); if (r) pick(r.l.i);
    dlLoad().then(function () { var tr = document.querySelector("#deal-rows tr.pinned") || $("deals-view"); tr.scrollIntoView({ behavior: "smooth", block: "center" }); });
  });
  // search suggestions: every item in the game, best match first, the shortcut it understood on top
  (function () {
    var q = $("q"), box = $("sugg"), hits = [], at = -1, t = null;
    function close() { box.hidden = true; q.setAttribute("aria-expanded", "false"); q.removeAttribute("aria-activedescendant"); at = -1; }
    function choose(k, key) { var r = hits[k]; if (!r) return; close(); ev("#find:" + q.value.trim().toLowerCase().slice(0, 40)); if (r.kind) return useKind(r.kind); pick(r.n); jumpToCard(); if (key) cardFocus(q, r.n); }
    // "dagger 30", "lvl 35 claw", "1h sword", "hats": a type of weapon or equip, with a level if one is given, opens
    // the board on that type and level range, the same as tapping its type chip and filling the level boxes
    var KINDS = null;
    function kn(x) { return String(x).toLowerCase().replace(/[-_]/g, " ").replace(/\bone handed\b/g, "1h").replace(/\btwo handed\b/g, "2h").replace(/\bpole ?arm\b/g, "polearm").replace(/\s+/g, " ").trim().replace(/(es|s)$/, ""); }
    function kindQuery(v) {
      if (!KINDS) { KINDS = {}; (D.list || []).forEach(function (i) { if (i.cat !== "Weapons" && i.cat !== "Equips") return; var k = subKind(i.item); if (k && !KINDS[kn(k)]) KINDS[kn(k)] = { k: k, cat: i.cat }; }); }
      // a level is a number on its own ("dagger 30", "lv35 claw"), never the 1 in "1h sword"
      var w = " " + String(v).toLowerCase().replace(/\b(lv|lvl|level|lev)\.?\s*(?=\d)/g, " ").replace(/\b(lv|lvl|level|lev)\b\.?/g, " ") + " ", NUM = /\s(\d{1,3})\+?(?=\s)/, m = NUM.exec(w), L = m ? +m[1] : null;
      var words = kn(w.replace(NUM, " ").replace(/\b(one handed|1 handed|one hand|1 hand)\b/g, "1h").replace(/\b(two handed|2 handed|two hand|2 hand)\b/g, "2h"));
      if (!words || (L != null && (L < 1 || L > 200))) return null;
      var hit = KINDS[words]; if (!hit) return null;
      return { k: hit.k, cat: hit.cat, lo: L == null ? null : Math.max(0, L - 5), hi: L };
    }
    function useKind(kq) {
      q.value = ""; state.cat = kq.cat; state.sub = kq.k;
      $("lv-min").value = kq.lo == null ? "" : kq.lo; $("lv-max").value = kq.hi == null ? "" : kq.hi;
      ["lv-min", "lv-max"].forEach(function (id) { $(id).dispatchEvent(new Event("input", { bubbles: true })); });
      if (state.tab !== "prices") $("tab-prices").click();
      renderView(); var pv = $("prices-view"); if (pv) pv.scrollIntoView({ block: "start", behavior: "smooth" });
    }
    function kindLabel(kq) { var pl = /s$/i.test(kq.k) ? kq.k : kq.k + "s"; return kq.hi == null ? "All " + pl.toLowerCase() : pl + ", level " + kq.lo + " to " + kq.hi; }
    function mark() { if (at >= 0) q.setAttribute("aria-activedescendant", "so" + at); box.querySelectorAll(".so").forEach(function (o, k) { o.setAttribute("aria-selected", k === at ? "true" : "false"); if (k === at) { var t0 = o.offsetTop, t1 = t0 + o.offsetHeight; if (t0 < box.scrollTop) box.scrollTop = t0; else if (t1 > box.scrollTop + box.clientHeight) box.scrollTop = t1 - box.clientHeight; } }); }
    function show() {
      var v = q.value.trim(); advTyped(v); if (!v || !D || dealSearch()) { close(); return; }
      hits = searchItems(v, 5); box.textContent = ""; at = -1; q.removeAttribute("aria-activedescendant");
      var kq = kindQuery(v); if (kq) { hits = hits.filter(function (r) { return r.score >= 450; }).slice(0, 4); hits.unshift({ kind: kq, n: "" }); }
      if (!hits.length) { box.appendChild(el("div", "sh", "No item matches \u201c" + v + "\u201d")); }
      else {
        var top = hits[0];
        var h = el("div", "sh");
        if (top.why && top.why !== "initials" && top.why !== "close match") { h.appendChild(document.createTextNode(v.toUpperCase().replace(/\s*(100|60|10)\s*%?\s*/, " ").trim() + " means ")); h.appendChild(el("b", null, top.why)); }
        else if (top.why === "close match") h.textContent = "Closest matches";
        else h.textContent = hits.length === 1 ? "1 item" : "Matches";
        box.appendChild(h);
        hits.forEach(function (r, k) {
          var o = el("div", "so"); o.setAttribute("role", "option"); o.id = "so" + k;
          if (r.kind) { o.classList.add("kind"); o.appendChild(el("span", "sn", kindLabel(r.kind))); o.appendChild(el("span", "sp", "Show them →")); o.addEventListener("mousedown", function (e) { e.preventDefault(); }); o.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); choose(k); }); box.appendChild(o); return; }
          o.appendChild(iconBox(r.n));
          var nm = el("span", "sn", showName(r.n)); if (!r.it) { nm.appendChild(document.createTextNode(" ")); nm.appendChild(el("small", null, "not seen yet")); } o.appendChild(nm);
          if (r.it && r.it.typ) { var sp = el("span", "sp"); sp.appendChild(money(r.it.typ)); o.appendChild(sp); } else o.appendChild(el("span", "sp none", r.it && r.it.mix ? MIXSAY : "no price yet"));
          o.addEventListener("mousedown", function (e) { e.preventDefault(); });
          o.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); choose(k); });
          box.appendChild(o);
        });
      }
      box.hidden = false; q.setAttribute("aria-expanded", "true");
    }
    q.addEventListener("input", function () { clearTimeout(t); t = setTimeout(show, 90); if (dealSearch() && window.scrollY > 0) window.scrollTo(0, 0); });   // typed far down the deals: what the words find starts at the top, never above the screen
    q.addEventListener("focus", function () { if (q.value.trim() && KFROM !== q) show(); });   // not when a closing card hands the focus back
    document.addEventListener("fm-abbr", function () { if (!box.hidden && q.value.trim()) show(); });
    q.addEventListener("blur", function () { setTimeout(close, 120); });
    // phones: the box sits under the sticky search bar, so scrolling the page with it open covered the results it had
    // already filtered. Touching or scrolling anywhere else closes it and puts the keyboard away.
    document.addEventListener("touchstart", function (e) { if (!box.hidden && !box.contains(e.target) && e.target !== q && e.target !== $("qclr")) { close(); q.blur(); } }, { passive: true });
    // the keyboard leaves a strip of a sideways phone: the box and its Clear go to the top of it
    window.addEventListener("resize", function () { if (document.activeElement === q && innerHeight <= 330) $("hsearch").scrollIntoView({ block: "start" }); });
    window.addEventListener("scroll", function () { if (!box.hidden && document.activeElement !== q) close(); }, { passive: true });
    var go = $("sgo");
    if (go) {
      go.addEventListener("mousedown", function (e) { e.preventDefault(); });   // keep the box focused and its list open
      go.addEventListener("click", function (e) { if (!q.value.trim()) { q.focus(); return; } if (box.hidden) show(); if (hits.length) choose(at < 0 ? 0 : at, !e.detail); else q.focus(); });
    }
    // in Deals the words shorten the deals themselves, so no list of items covers them and Enter only puts the keyboard away
    $("qclr").addEventListener("mousedown", function (e) { e.preventDefault(); });   // the box keeps the focus, and a phone its keyboard
    $("qclr").addEventListener("click", function (e) { e.preventDefault(); clearTimeout(t); q.value = ""; close(); q.dispatchEvent(new Event("input", { bubbles: true })); q.focus(); });
    q.addEventListener("keydown", function (e) {
      if (dealSearch()) { if (e.key === "Enter") { e.preventDefault(); if (matchMedia("(pointer: coarse)").matches) q.blur(); } return; }
      if (box.hidden && e.key === "ArrowDown") { show(); return; }
      if (e.key === "ArrowDown") { e.preventDefault(); at = Math.min(hits.length - 1, at + 1); mark(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); at = Math.max(0, at - 1); mark(); }
      else if (e.key === "Enter") { if (hits.length && !box.hidden) { e.preventDefault(); choose(at < 0 ? 0 : at, true); } }
      else if (e.key === "Escape") { close(); }
    });
  })();
  // ---------- ranks window, your own progress, and promotions
  var RK_ME = ""; try { RK_ME = localStorage.getItem("fm-me") || ""; } catch (e) {}
  function tierIdx(n) { for (var k = 0; k < TIERS.length; k++) if (n >= TIERS[k][0]) return TIERS.length - 1 - k; return 0; }
  // The coverage map: every room and channel, colored by when a scanner last read it. The Free Market is
  // ROOMS rooms by CHANS channels; rooms past the ones anyone has walked are drawn too, since those are the cold ones.
  var ROOMS = 20, CHANS = 40;
  function coverageMap() {
    var now = Date.now(), last = {};
    if (D && D.L) D.L.forEach(function (l) { if (l.chat || !l.r || !l.c) return; var m = /^FM(\d+)$/.exec(l.r); if (!m) return; var k = +m[1] + "|" + l.c; if (!last[k] || l.t > last[k]) last[k] = l.t; });
    var g = $("covgrid"); g.textContent = ""; g.style.gridTemplateColumns = "40px repeat(" + ROOMS + ", minmax(14px, 1fr))";
    // room numbers across (FM in the corner), a little extra space after every fifth room so they're easy to count
    g.appendChild(el("div", "h fm", "FM")); for (var r = 1; r <= ROOMS; r++) g.appendChild(el("div", "h" + (r % 5 === 0 && r < ROOMS ? " g5" : ""), String(r)));
    var cold = [], warm = 0;
    for (var ch = 1; ch <= CHANS; ch++) {
      g.appendChild(el("div", "r", "ch " + ch));
      for (var rm = 1; rm <= ROOMS; rm++) {
        var t = last[rm + "|" + ch] || 0, age = t ? now - t : Infinity, cls = age < H ? "c3" : age < 6 * H ? "c2" : age < DAY ? "c1" : "c0";
        var cell = el("div", "c " + cls + (rm % 5 === 0 && rm < ROOMS ? " g5" : "")); cell.title = "Free Market " + rm + ", channel " + ch + (t ? ": read " + ago(t) : ": not read in the last day"); g.appendChild(cell);
        if (cls === "c0") cold.push([rm, ch, t]); else warm++;
      }
    }
    $("cov-sub").textContent = warm + " of " + (ROOMS * CHANS) + " spots read in the last day. Rooms across, channels down.";
    var cl = $("covcold"); cl.textContent = "";
    // the coldest first: never read, then longest ago; whole rooms nobody walks get one chip
    var byRoom = {}; cold.forEach(function (x) { (byRoom[x[0]] || (byRoom[x[0]] = [])).push(x); });
    var chips = [];
    Object.keys(byRoom).forEach(function (rm) { var xs = byRoom[rm]; if (xs.length === CHANS) chips.push({ t: "FM" + rm + " · every channel", hot: true, k: 0 }); else xs.slice(0, 6).forEach(function (x) { chips.push({ t: "FM" + x[0] + " ch " + x[1] + (x[2] ? " · " + ago(x[2]) : ""), hot: !x[2], k: x[2] || 0 }); }); });
    chips.sort(function (a, b) { return a.k - b.k; }).slice(0, 40).forEach(function (c) { cl.appendChild(el("span", c.hot ? "hot" : "", c.t)); });
    if (!cold.length) cl.appendChild(el("span", "", "Everything has been read in the last day. Nice."));
  }
  // The last 7 days by hour (data/covhours.json, written by the pump's pulse step): the busiest spots nobody usually
  // reads at this hour, and how much of the market goes unread at each hour of the day. Spots and counts only.
  var COVH = null, COVHAT = 0;
  function etHourNow() { try { return +new Intl.DateTimeFormat("en-US", { timeZone: "America/Detroit", hour: "numeric", hour12: false }).format(new Date()) % 24; } catch (e) { return new Date().getHours(); } }
  function coverageHours() {
    var draw = function (j) {
      var box = $("covhr"), bars = $("covhrs"); if (!box || !bars) return;
      box.textContent = ""; bars.textContent = "";
      if (!j || !j.spots) { box.appendChild(el("span", "", "Builds after a day of scans.")); return; }
      var h = etHourNow(), n = (j.days || []).length || 7, ks = Object.keys(j.spots);
      var gaps = ks.map(function (k) { var sp = j.spots[k]; return { k: k, m: sp.m[h], e: sp.e[h] }; }).filter(function (g) { return g.m >= Math.max(3, n - 2) && g.e >= 1; })
        .sort(function (a, b) { return b.m * b.e - a.m * a.e; }).slice(0, 12);
      gaps.forEach(function (g) { var p = g.k.split("|"); box.appendChild(el("span", g.m === n ? "hot" : "", "FM" + p[0] + " ch " + p[1] + " · ~" + Math.round(g.e) + " shops")); });
      if (!gaps.length) box.appendChild(el("span", "", "Every busy spot is usually read at this hour. Nice."));
      for (var x = 0; x < 24; x++) {
        var tot = 0, miss = 0; ks.forEach(function (k) { var sp = j.spots[k]; tot += sp.e[x] * n; miss += sp.e[x] * sp.m[x]; });
        var pct = tot ? miss / tot : 0, b = el("i", x === h ? "now" : ""); b.style.height = Math.max(3, Math.round(pct * 100)) + "%";
        b.title = (x % 12 || 12) + (x < 12 ? " AM" : " PM") + ": " + Math.round(pct * 100) + "% of busy spots unread"; bars.appendChild(b);
      }
      var lab = $("covhrl"); if (!lab) { lab = el("div", "covhrl"); lab.id = "covhrl"; ["12a", "6a", "12p", "6p", "11p"].forEach(function (t) { lab.appendChild(el("span", "", t)); }); bars.parentNode.insertBefore(lab, bars.nextSibling); }
    };
    if (COVH && Date.now() - COVHAT < 30 * 60e3) { draw(COVH); return; }
    getJSON("data/covhours.json").then(function (j) { COVH = j; COVHAT = Date.now(); draw(j); }, function () { draw(null); });
  }
  function openCoverage() { coverageMap(); coverageHours(); if (!$("covdlg").open) $("covdlg").showModal(); }
  // the ranks have a page of their own (/ranks/)
  function openRanks() { location.href = "/ranks/"; }
  // ---------- one line under the list: who caught the most sales in the last 7 days, by the ledger the ranks page reads.
  // Players only: no streams, and no guest whose scans have no character name yet
  function renderBoard() {
    var box = $("top3"); if (!box || !D || !RANKS) return;
    var top = (D.whoAll || []).filter(function (w) { return !w.stream && w.week > 0 && !/^guest(-[0-9a-f]{4})?$/i.test(w.name); }).sort(function (a, b) { return b.week - a.week || a.rank - b.rank; }).slice(0, 3).map(function (w) { return w.name; });
    if (box.dataset.sig === top.join("|")) return; box.dataset.sig = top.join("|"); box.textContent = "";
    top.forEach(function (n) { box.appendChild(el("li", null, n)); });
  }
  function esc(x) { return String(x).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  // remember everyone's tier and the top 10 order; when it moves, celebrate
  function seenTiers(reset) {
    var cur = {}; (D.whoAll || []).forEach(function (w) { cur[w.name] = [tierIdx(w.sales), w.rank]; });
    var old = null; try { old = JSON.parse(localStorage.getItem("fm-tiers-seen") || "null"); } catch (e) {}
    try { localStorage.setItem("fm-tiers-seen", JSON.stringify(cur)); } catch (e) {}
    if (reset || !old) return;
    var ups = [];
    (D.whoAll || []).forEach(function (w) { var o = old[w.name]; if (!o) return; if (cur[w.name][0] > o[0]) ups.push({ w: w, kind: "tier" }); else if (w.rank <= 3 && w.rank < o[1]) ups.push({ w: w, kind: "rank" }); });
    var mine = ups.filter(function (u) { return u.w.name === RK_ME && u.kind === "tier"; })[0];
    if (mine) levelUp(mine.w);
    ups.filter(function (u) { return u !== mine && (u.w.rank <= 10 || u.w.name === RK_ME); }).slice(0, 3).forEach(function (u, k) { setTimeout(function () { rkToast(u); }, (mine ? 6000 : 400) + k * 6500); });
  }
  function rkToast(u) {
    var t = el("div", "rktoast"); t.appendChild(tierBadge(u.w));
    t.appendChild(document.createTextNode(u.kind === "tier" ? u.w.name + " just reached " + tierOf(u.w.sales).name + "!" : u.w.name + (u.w.rank === 1 ? " took the Crown!" : " climbed to #" + u.w.rank + "!")));
    t.addEventListener("click", function () { t.remove(); openRanks(); });
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 6200);
    if (u.kind === "rank" && u.w.rank === 1) confetti(60);
  }
  function confetti(n) {
    if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var cols = ["#ffe27a", "#d9a520", "#b07cff", "#6d3fd1", "#ffffff", "#ff7ab8", "#6fe3c1"];
    for (var k = 0; k < n; k++) {
      var c = el("i", "confetti"); c.style.left = Math.random() * 100 + "vw"; c.style.background = cols[k % cols.length];
      c.style.setProperty("--dx", (Math.random() * 240 - 120) + "px"); c.style.setProperty("--rot", (Math.random() * 1440 - 720) + "deg");
      c.style.animationDuration = (2.4 + Math.random() * 2.2) + "s"; c.style.animationDelay = (Math.random() * .6) + "s";
      document.body.appendChild(c); (function (c) { setTimeout(function () { c.remove(); }, 5600); })(c);
    }
  }
  function levelUp(w) {
    var t = tierOf(w.sales), o = el("div", "lvlup"); o.setAttribute("role", "dialog"); o.setAttribute("aria-label", "Promoted to " + t.name);
    o.appendChild(el("div", "rays")); var c = el("div", "card2"); c.appendChild(el("div", "kick", "Rank up"));
    var big = el("div", "big"); big.appendChild(tierBadge(w)); c.appendChild(big);
    c.appendChild(el("h2", null, "Promoted to " + t.name + "!")); c.appendChild(el("p", null, w.name + " · " + fmt(w.sales) + " sales caught · #" + w.rank + " overall"));
    if (t.next) c.appendChild(el("p", null, "Next up: " + t.next[1] + " at " + fmt(t.next[0]) + " sales"));
    c.appendChild(el("p", "tap", "Click anywhere to keep scanning")); o.appendChild(c);
    o.addEventListener("click", function () { o.remove(); });
    document.body.appendChild(o); confetti(140); if ($("sound").checked) { beep(); setTimeout(beep, 380); }
    setTimeout(function () { if (o.parentNode) o.remove(); }, 9000);
  }
  $("m-club").addEventListener("click", function () {
    closeMenus();
    return;
    $("club-msg").textContent = ""; $("club-key").value = ""; $("clubdlg").showModal(); setTimeout(function () { $("club-key").focus(); }, 50);
  });
  function clubGo() { tryClub($("club-key").value.trim()).then(function (ok) { if (ok) $("clubdlg").close(); else $("club-msg").textContent = "That key didn't work."; }); }
  $("club-go").addEventListener("click", clubGo);
  $("club-key").addEventListener("keydown", function (e) { if (e.key === "Enter") clubGo(); });
  $("m-minprof").value = fmt(MINPROF);
  // an unreadable amount keeps the old setting and says so (it used to drop silently to 50,000)
  $("m-minprof").addEventListener("change", function () { var v = this.value.trim() ? parseMesos(this.value) : 0; if (!(v >= 0)) { this.classList.add("bad"); this.setAttribute("aria-invalid", "true"); this.title = "Couldn't read that as a price. The setting is still " + fmt(MINPROF) + "."; return; } this.classList.remove("bad"); this.removeAttribute("aria-invalid"); this.title = ""; MINPROF = v; saveLS("fm-min-profit", v); this.value = fmt(v); seenDeals = null; renderAlert(); });
  $("sound").addEventListener("change", function () { if (this.checked) beep(); try { localStorage.setItem("fm-sound", this.checked ? "1" : ""); syncTouch("fm-sound"); } catch (e) {} });
  try { $("sound").checked = localStorage.getItem("fm-sound") === "1"; } catch (e) {}
  $("scrim").addEventListener("click", function () { closeCard(); });
  // searching again from an open item: start fresh instead of editing the last search
  // once more after the click has put its caret, unless a key or Enter got there first: selecting again then typed over it
  function freshQ() { if (cardOpen()) { var q = $("q"), v = q.value; q.select(); setTimeout(function () { if (document.activeElement === q && q.value === v) q.select(); }, 0); } }
  $("q").addEventListener("focus", freshQ); $("q").addEventListener("click", freshQ);
  // close the item panel: on a phone it slides the sheet away; on a wide screen it hides the panel and the price
  // list takes the full width until you pick another item
  $("sheetx").addEventListener("click", function () { closeCard(); });
  $("sheetback").addEventListener("click", function () { closeCard(); });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && PINPOP) { closePin(); return; }   // an open shop map goes first, the window behind it stays
    if (e.key !== "Escape" || !cardOpen()) return;   // runs first (capture), while the menu or suggestions still show
    if (!$("sugg").hidden || document.querySelector("dialog[open]") || ($("menu") && !$("menu").hidden)) return;   // Esc closes those first
    closeCard();
  }, true);
  // back and forward: a step without #item= closes the card, a step with one opens that item
  window.addEventListener("popstate", function () {
    var m = /item=([^&]+)/.exec(location.hash); if (!m) { closeCard(true); navBack(); return; }
    var n = ""; try { n = decodeURIComponent(m[1]); } catch (e) { return; }
    if (D && D.byName && D.byName[n] && (n !== state.sel || !cardOpen()) && !backToCard(n)) pick(n, true);
  });
  // The board shows only the columns that fit its box, dropping the least needed first, so no column is ever cut in half
  // at the edge of a phone or tablet: Volume, then Trend, Cheapest now, Sales, and last 24h. Item and Typical always stay.
  // Redone in full only when the box changed width or the table now overflows: the full redo reads the layout up to six
  // times and ran on every redraw, card opens included (speed plan, Nov 28 2026)
  var FIT_W = 0;
  function fitBoard(force) {
    var tb = $("rows"), t = tb && tb.closest("table"), w = t && t.parentNode; if (!w || !w.clientWidth) return;
    var cw = w.clientWidth; if (!force && cw === FIT_W && w.scrollWidth <= cw + 1) return; FIT_W = cw;
    for (var k = 1; k <= 5; k++) t.classList.remove("fit" + k);
    for (k = 1; k <= 5 && w.scrollWidth > w.clientWidth + 1; k++) t.classList.add("fit" + k);
  }
  var fbT = 0; window.addEventListener("resize", function () { if (!fbT) fbT = requestAnimationFrame(function () { fbT = 0; fitBoard(true); }); });
  // the search hint is the longest version that fits the box, so a phone never shows it cut off mid-word
  var PH = ["Try GFA 60, work gloves, white label ring...", "Try GFA 60, work gloves...", "Try GFA 60...", "Search items"];
  function fitPh() {
    var q = $("q"); if (!q || !q.clientWidth) return; var cs = getComputedStyle(q), cx = document.createElement("canvas").getContext("2d"); cx.font = cs.font;
    var room = q.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 24;   // search boxes keep room for their clear button
    q.placeholder = PH.filter(function (t) { return cx.measureText(t).width <= room; })[0] || PH[PH.length - 1];
  }
  fitPh(); window.addEventListener("resize", fitPh); if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitPh);
  // turning a tablet or resizing across the wide-screen line: the card switches between its two shapes
  var cardWide = window.innerWidth > (CARD ? 860 : 1180);
  window.addEventListener("resize", function () {
    var w = window.innerWidth > (CARD ? 860 : 1180); if (!cardOpen()) { cardWide = w; return; }
    if (w !== cardWide) { cardWide = w; showCard(); renderItem(); } else placeCard();
  });
  // Recent sales drawer: open it from its bar; close it from the bar, its Close tag, a tap anywhere outside it, Escape,
  // or by starting a search. Open, it sits above the sticky search so its bar is always tappable (Nov 22: on a phone the
  // search covered the bar and the drawer couldn't be closed).
  function drawerSet(o) { var d = $("drawer"); d.classList.toggle("open", o); $("drawerbtn").setAttribute("aria-expanded", o); }
  $("drawerbtn").addEventListener("click", function () { drawerSet(!$("drawer").classList.contains("open")); });
  // computers: the newest sale, the price marks and Feedback sit in the Price Board's title, where they cover no listing
  // (nothing may lie over the entries). They open the same drawer, legend and form as ever
  $("m-sales").addEventListener("click", function () { closeMenus(); setTimeout(function () { drawerSet(true); }, 0); });
  $("m-marks").addEventListener("click", function () { closeMenus(); setTimeout(function () { $("pt-marks").click(); }, 0); });
  [["pt-sales", function () { drawerSet(true); }], ["pt-marks", function () { var l = $("legendbox"); l.classList.add("nbo"); l.classList.remove("closed"); }], ["pt-fb", function () { $("fbk").click(); }]].forEach(function (z) { $(z[0]).addEventListener("click", function () { setTimeout(z[1], 0); }); });
  document.addEventListener("pointerdown", function (e) { var d = $("drawer"); if (d.classList.contains("open") && !d.contains(e.target)) drawerSet(false); }, true);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && $("drawer").classList.contains("open")) drawerSet(false); });
  $("q").addEventListener("focus", function () { drawerSet(false); });
  // the 40 newest sales, found again only when the sales change: sorting all 47,000 sales on every redraw cost
  // 90 to 200 ms on a slow phone each time a card opened (speed plan, Nov 28 2026)
  var DRW = { d: null, n: -1, s: [] };
  function newestSales() {
    if (DRW.d === D && DRW.n === D.sales.length) return DRW.s;
    var top = [];
    for (var k = 0; k < D.sales.length; k++) { var l = D.sales[k]; if (top.length < 40) { top.push(l); if (top.length === 40) top.sort(function (a, b) { return b.t - a.t; }); } else if (l.t > top[39].t) { var j = 39; while (j > 0 && top[j - 1].t < l.t) j--; top.splice(j, 0, l); top.length = 40; } }
    if (top.length < 40) top.sort(function (a, b) { return b.t - a.t; });
    DRW = { d: D, n: D.sales.length, s: top }; return top;
  }
  function renderDrawer() {
    var s = newestSales(), d = $("drawer");
    d.hidden = !s.length; if (!s.length) return;
    var f = s[0], dl = $("dlast"); dl.textContent = "";
    dl.appendChild(el("b", null, swho(f, "Someone"))); dl.appendChild(document.createTextNode(" sold " + showName(f.i) + " for ")); dl.appendChild(money(f.p)); dl.appendChild(document.createTextNode(" · " + ago(pubT(f))));
    $("pt-last").textContent = ""; [].forEach.call(dl.childNodes, function (n) { $("pt-last").appendChild(n.cloneNode(true)); }); $("pt-sales").hidden = false;
    var box = $("dlist"), sig = s.map(function (l) { return l.s + l.i + l.p + ago(l.t) + (l.x ? 1 : 0); }).join("|");
    if (box.dataset.sig === sig) return; box.dataset.sig = sig; box.textContent = "";
    s.forEach(function (l) {
      var b = el("button"); b.type = "button"; b.appendChild(iconBox(l.i)); var bn = el("b", null, l.i); b.appendChild(bn);
      var di = l.x && D.byName[l.i], dg = di && di.equip && gradeOf(di, l); if (dg) bn.appendChild(gradeTag(ladderOf(di), dg));
      b.appendChild(el("small", null, sname(l) + (where(l) ? " · " + where(l) : "") + " · " + ago(pubT(l)))); b.appendChild(money(l.p));
      tipAttach(b, l, l.i);
      b.addEventListener("click", function () { $("drawer").classList.remove("open"); pick(l.i); }); box.appendChild(b);
    });
  }
  function setTheme(night) { document.documentElement.setAttribute("data-theme", night ? "dark" : "light"); $("m-night").checked = night; }
  setTheme(loadLS("fm-night", null) == null ? !!(window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches) : loadLS("fm-night", false));
  $("m-night").addEventListener("change", function () { saveLS("fm-night", this.checked); setTheme(this.checked); });
  $("m-activity").checked = loadLS("fm-activity", false); $("activity").hidden = !$("m-activity").checked;
  $("m-activity").addEventListener("change", function () { saveLS("fm-activity", this.checked); $("activity").hidden = !this.checked; if (this.checked) { renderActivity(); $("activity").scrollIntoView({ behavior: "smooth", block: "start" }); } });
  $("actx").addEventListener("click", function () { $("m-activity").checked = false; saveLS("fm-activity", false); $("activity").hidden = true; });
  $("m-about").addEventListener("click", function () { closeMenus(); $("help").showModal(); });
  $("m-sources").addEventListener("click", function () { closeMenus(); openSources(); });
  (function () {
    if (!FEEDBACK.form) return;                                    // hidden until the form is set up
    var topic = "Idea", tp = $("fb-topic");
    ["Wrong price", "Bug", "Idea", "Other"].forEach(function (t) { var b = el("button", null, t); b.type = "button"; b.setAttribute("aria-pressed", t === topic); b.addEventListener("click", function () { topic = t; [].forEach.call(tp.children, function (c) { c.setAttribute("aria-pressed", c === b); }); }); tp.appendChild(b); });
    var ctx = function () { return (state.tab === "deals" ? "Best deals" : state.tab === "sell" ? "Sell my items" : state.tab === "pos" ? "My positions" : "Prices") + (state.sel ? " · " + state.sel : ""); };
    $("fbwrap").hidden = false;
    var fbT = false; try { fbT = localStorage.getItem("fm-fb-tuck") === "1"; } catch (e) {}
    function fbTuck(on) { fbT = on; $("fbwrap").classList.toggle("tucked", on); $("fbtuck").textContent = on ? "💬" : "›"; $("fbtuck").title = on ? "Show the feedback button" : "Tuck away"; $("fbtuck").setAttribute("aria-label", on ? "Show the feedback button" : "Tuck the feedback button away"); try { localStorage.setItem("fm-fb-tuck", on ? "1" : ""); } catch (e) {} }
    fbTuck(fbT);
    $("fbtuck").addEventListener("click", function () { fbTuck(!fbT); });
    // phones: the round button steps aside while the stats and Ko-fi line are on screen; the menu always has it
    $("m-feedback").hidden = false; $("m-feedback").addEventListener("click", function () { closeMenus(); $("fbk").click(); });
    if (window.IntersectionObserver && $("cards")) new IntersectionObserver(function (es) { $("fbwrap").classList.toggle("fbaway", es[0].isIntersecting && innerWidth <= 760); }).observe($("cards"));
    $("fbk").addEventListener("click", function () { $("fb-ctxv").textContent = ctx(); $("fb-msg").textContent = ""; $("feedback").showModal(); setTimeout(function () { $("fb-text").focus(); }, 50); });
    $("feedback").addEventListener("keydown", function (e) { if (e.key === "Escape") this.close(); });
    $("fb-send").addEventListener("click", function () {
      var t = $("fb-text").value.trim(), last = +loadLS("fm-fb-last", 0);
      if (t.length < 3) { $("fb-msg").textContent = "Write a few words first."; return; }
      if (Date.now() - last < 30000) { $("fb-msg").textContent = "Thanks! Give it a few seconds before sending another."; return; }
      var f = new FormData(); f.append(FEEDBACK.text, t); f.append(FEEDBACK.topic, topic); if ($("fb-ctx").checked) f.append(FEEDBACK.ctx, ctx());
      var b = this; b.disabled = true; $("fb-msg").textContent = "Sending…";
      fetch(FEEDBACK.form, { method: "POST", mode: "no-cors", body: f }).then(function () {
        saveLS("fm-fb-last", Date.now()); $("fb-text").value = ""; $("fb-msg").textContent = "Sent. Thank you!"; setTimeout(function () { $("feedback").close(); }, 1200);
      }).catch(function () { $("fb-msg").textContent = "Couldn't send. Check your connection and try again."; }).then(function () { b.disabled = false; });
    });
  })();
  $("m-items").addEventListener("click", function () { closeMenus(); location.href = "/items/"; });
  $("m-contrib").addEventListener("click", function () { closeMenus(); location.href = "contribute.html"; });
  $("m-short").addEventListener("click", function () { closeMenus(); location.href = "shortcuts.html"; });
  $("m-bot").addEventListener("click", function () { closeMenus(); location.href = "bot/"; });
  document.addEventListener("DOMContentLoaded", function () { var lb = $("legendbox"), x = $("legendx"); if (!lb) return; try { if (localStorage.getItem("fm-legend") !== "open") lb.classList.add("closed"); } catch (e) { lb.classList.add("closed"); }
    x.textContent = lb.classList.contains("closed") ? "+" : "–";
    lb.querySelector("b").addEventListener("click", function () { lb.classList.toggle("closed"); var c = lb.classList.contains("closed"); x.textContent = c ? "+" : "–"; try { localStorage.setItem("fm-legend", c ? "closed" : "open"); } catch (e) {} }); });
  document.querySelectorAll("dialog").forEach(function (d) {
    d.addEventListener("click", function (e) { if (e.target === d || e.target.closest("[data-close]")) d.close(); });
  });
  window.addEventListener("focus", function () { clearInterval(titleTimer); document.title = baseTitle; });
  // The item a link names (Dec 22 2026). Until the game's item list has arrived, the board leaves rarely seen names out of
  // its search, and a link to one of them opened the nearest other name: Red Candle opened Red Potion on a slow phone.
  // So: that very item when it is known, "wait" while the item list is still on its way (15 seconds at most), else "".
  function linkItem(name, tries) {
    var x = String(name).trim(), k = x.toLowerCase(), i;
    if (D.byName && D.byName[x]) return { n: x };
    for (i = 0; i < D.list.length; i++) if (D.list[i].item.toLowerCase() === k) return { n: D.list[i].item };
    if (DB[k]) return { n: DB[k][0] };
    return !DBN && tries < 60 ? "wait" : "";
  }
  // the menu's search on every other page lands here as /?q=...: fill the search and open the best match
  (function qParam() {
    var q = "", sel = "", pr = 0, sold = false;
    var adv = "";
    var lw = "", lt = 0, lcode = "";
    // the link's partner tag, kept for the visit counter (assets/hit.js): the address is tidied below before the visit counts
    try { window.FM_REF = (location.search.match(/[?&]ref=([\w-]{1,24})/) || [])[1] || ""; } catch (e) {}
    try { var sp = new URLSearchParams(location.search); q = sp.get("q") || ""; sel = sp.get("s") || ""; pr = +sp.get("p") || 0; sold = sp.get("k") === "sold"; adv = sp.get("a") || ""; lw = sp.get("w") || ""; lt = +sp.get("t") || 0; lcode = sp.get("L") || ""; } catch (e) {}
    q = q.trim().slice(0, 80);
    // a search link is never a page of its own for search engines
    if (q || adv) { try { var rb = document.createElement("meta"); rb.name = "robots"; rb.content = "noindex,follow"; document.head.appendChild(rb); } catch (e) {} }
    // a stat search ("work gloves 8 att") or an Advanced search link opens its results, not one item's card
    if (adv || (q && statQuery(q))) {
      var box0 = document.getElementById("q"); if (box0) box0.value = q;
      var tries0 = 0, t0 = setInterval(function () { if (++tries0 > 120) return clearInterval(t0); if (!D || !D.list || !D.list.length) return; clearInterval(t0); advLoad().then(function (A) { if (A) A.fromUrl(q, adv); }); }, 250);
      return;
    }
    if (!q) {
      // Back from an item page or anywhere else: the search you had typed comes back with the board
      var nv = null; try { nv = performance.getEntriesByType("navigation")[0]; } catch (e) {}
      var was = ""; try { was = sessionStorage.getItem("fm-board-q") || ""; } catch (e) {}
      if (was && nv && nv.type === "back_forward") {
        var tb = 0, tB = setInterval(function () {
          if (++tb > 120) return clearInterval(tB);
          if (!D || !D.list || !D.list.length) return;
          clearInterval(tB);
          if (cardOpen()) CARD_Q = was; else { var bx = $("q"); if (bx && !bx.value) { bx.value = was; render(); } }
        }, 250);
      }
      return;
    }
    // the world a link opened stays in the address (a reload shows the same world); everything else is dropped
    try { history.replaceState(null, "", location.pathname + (WORLD !== "Windia" || WORLD !== savedWorld() ? "?w=" + WORLD.toLowerCase() : "") + location.hash); } catch (e) {}
    var tries = 0, t = setInterval(function () {
      if (++tries > 120) return clearInterval(t);
      if (!D || !D.list || !D.list.length) return;
      var box = document.getElementById("q"), named = linkItem(q, tries);
      if (named === "wait") { if (cardOpen() || (box && box.value && document.activeElement === box)) clearInterval(t); return; }   // the visitor went on by themselves
      clearInterval(t);
      if (box) box.value = q;
      var hits = named ? [{ n: named.n, score: 1000, it: D.byName[named.n] || null }] : searchItems(q, 8);
      // a link to one listing never opens a different item: with no such name here, the search shows what is close. Only a
      // name our bot had to cut (it cuts at 64 letters) may be the start of a longer one
      if (!named && (sel || lcode)) { var lq = nrm(q); hits = hits.filter(function (h) { var hn = nrm(h.n); return hn === lq || q.length >= 64 && hn.indexOf(lq) === 0; }); }
      if (hits.length) {
        if (hits.length === 1 || hits[0].score - (hits[1] ? hits[1].score : 0) >= 100 || hits[0].it) {
          // a link straight to one item (a Discord deal or sale): open its card, leave the search closed, and show
          // the listing the post was about
          pick(hits[0].n); jumpToCard(); if (box) { box.value = showName(hits[0].n); box.blur(); }
          var dd = $("sugg"); if (dd) dd.hidden = true;
          if (sel) showListing(hits[0].n, sel, pr, sold, { w: lw, t: lt });
          else if (lcode) linkByCode(hits[0].n, lcode, lw, lt);
          return;
        }
        if (box) { box.dispatchEvent(new Event("input", { bubbles: true })); }
      } else if (box) { box.focus(); box.dispatchEvent(new Event("input", { bubbles: true })); }
    }, 250);
  })();
  // The listing a Discord post was about, by seller and price: Where to buy (or Recent sales for a sale), scrolled to and
  // lit up so it's clear which one it was. Said plainly when it's already gone.
  // A Discord link to one listing or sale (Nov 29 2026): ?q=item&s=seller&p=price, with &w=world, &k=sold for a sale
  // and &t=when the bot posted it. The listing (every copy that matches seller and price per item) goes to the top of
  // its list with a highlight that fades over a few seconds; the board's live redraws keep it first and keep the fade
  // where it was. A listing the 10-minute hold still keeps from this visitor says so (sign in for Mega Deals); only one
  // truly gone says it's gone. An old link with no world looks in the other world before saying either.
  var LHL = null, LHL_MS = 6500;
  function linkOn(i, sold) { return LHL && LHL.n === i.item && !!LHL.sold === !!sold; }
  // a post's price can be rounded, so a price very near it counts too, but never beside a listing at exactly that price
  function linkExact(x) { return x.u === LHL.p || Math.round(x.u) === LHL.p || x.p === LHL.p || x.q > 1 && Math.round(x.p / x.q) === LHL.p; }
  function linkHit(x) {
    if (!LHL || !LHL.s || String(x.s || "").toLowerCase() !== LHL.s) return false;
    if (!LHL.p) return true;
    if (LHL.exact) return linkExact(x);
    var tol = function (v) { return v > 0 && Math.abs(v - LHL.p) <= Math.max(1, LHL.p * 0.002); };
    return tol(x.u) || tol(x.p) || tol(x.q > 1 ? x.p / x.q : 0);
  }
  function linkFirst(i, rows, sold) {
    if (!linkOn(i, sold)) return rows;
    if (LHL.p && !LHL.exact) LHL.exact = rows.some(function (x) { return linkHit(x) && linkExact(x); });
    var hit = rows.filter(linkHit);
    LHL.found = LHL.found || hit.length > 0; LHL.many = hit.length;
    return hit.length ? hit.concat(rows.filter(function (x) { return hit.indexOf(x) < 0; })) : rows;
  }
  function linkMark(i, x, li, sold) {
    if (!linkOn(i, sold) || !linkHit(x)) return;
    // Dec 5 2026: the highlight stays on the linked listing or sale for as long as its card is open (it used to fade after
    // 6.5 s, often before a phone had finished opening the link). It pulses twice, then holds, labelled "From Discord"
    var age = Date.now() - LHL.at;
    LHL.marked = true;
    li.classList.add("linkhit"); if (LHL.many > 1) li.classList.add("linkmaybe"); li.style.animationDelay = (-Math.min(age, 4000) / 1000).toFixed(2) + "s";
    if (!LHL.scrolled) { LHL.scrolled = true; LINKMOVED = Date.now(); setTimeout(function () { try { li.scrollIntoView({ block: "center", behavior: REDUCED ? "auto" : "smooth" }); } catch (e) {} }, 60); }
    linkHold();
    if (!LHL.ro && window.ResizeObserver) { LHL.ro = true; var ro = new ResizeObserver(function () { var on = linkHolds(); LINKMOVED = Date.now(); if (on) linkHold(); else ro.disconnect(); }); ro.observe($("ip")); }   // the card grew or shrank
  }
  // The equipment view is drawn above the list a moment later, and a redraw stops a scroll that is still moving: either
  // could leave the linked listing far below the screen. So once the card has
  // settled, a linked row that is off the screen is brought back, until the visitor touches anything, the page has been
  // still for 20 seconds, or a minute has passed (a slow phone can take 20 seconds to draw the equipment view).
  var LINKT = 0, LINKMOVED = 0;   // LINKMOVED: when this page last moved or grew by itself
  function linkHolds() { var t = Date.now(); return !!(LHL && LHL.marked && !LHL.moved && t - LHL.at < 60000 && t - Math.max(LHL.at, LINKMOVED) < 20000); }
  function linkHold() {
    if (!linkHolds()) return;
    clearTimeout(LINKT); LINKT = setTimeout(function () {
      var r = LHL && !LHL.moved && document.querySelector("#side .li.linkhit"); if (!r) return;
      var b = r.getBoundingClientRect(), m = r.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
      LHL.settled = true;
      if (!m) { LINKMOVED = Date.now(); try { r.scrollIntoView({ block: "center" }); } catch (e) {} }
    }, 700);
  }
  ["wheel", "touchstart", "pointerdown", "keydown"].forEach(function (ev) { window.addEventListener(ev, function () { if (LHL) LHL.moved = true; }, { passive: true, capture: true }); });
  // a screen reader, or a search in the page, scrolls without any of those: a scroll this page didn't cause is the visitor's
  window.addEventListener("scroll", function () { if (LHL && LHL.settled && Date.now() - LINKMOVED > 1200) LHL.moved = true; }, { passive: true, capture: true });
  function linkNote(i, ls, rows, sold) {
    if (linkOn(i, sold) && LHL.found && LHL.many > 1) {
      // one seller, one price, more than one copy: the link can't tell them apart, so the page doesn't pretend to
      var mn = el("div", "li dealgone linkmany"); mn.appendChild(el("small", null, LHL.many + (sold ? " sales" : " listings") + " fit this link: same seller" + (LHL.p ? ", same price" : "") + "." + (i.equip ? " Compare the stats with the Discord post." : "")));
      ls.insertBefore(mn, ls.firstChild); return;
    }
    if (!linkOn(i, sold) || !LHL.ready || LHL.found) return;
    var held = !sold && !DEALS_ON && (LHL.coded === "held" || (LHL.t && Date.now() / 1000 - LHL.t < 11 * 60));
    var note = el("div", "li dealgone"), sm = el("small"), who = oddName(i, LHL.seller) ? "That seller" : LHL.seller;
    if (LHL.coded === "unknown" || LHL.coded === "unreachable") {
      // a coded link the server doesn't know (or couldn't be asked about): never a guess at which listing it was
      sm.appendChild(document.createTextNode(LHL.coded === "unknown" ? "We couldn't find the listing this link was for. Here are the others." : "We couldn't look up the listing this link was for just now. Here are the others."));
    } else if (held) {
      // the owner, Dec 22 2026: a held listing's seller and price are never shown to a visitor before the hold ends, even
      // when the link itself carries them, so the note names neither
      sm.appendChild(document.createTextNode("This listing is new. New deals usually reach everyone 10 to 25 minutes after a scanner first sees them. Mega Deals members can see them sooner. "));
      var a = el(ME_ACCT ? "button" : "a", ME_ACCT ? "howb" : null, ME_ACCT ? "See how to get Mega Deals" : "Sign in with Mega Deals to see this one now"); if (ME_ACCT) { a.type = "button"; a.addEventListener("click", megaHow); } else a.href = ACCT + "/login?back=home"; sm.appendChild(a);
    } else if (sold && LHL.t && Date.now() / 1000 - LHL.t < 30 * 60) {
      // a sale posted minutes ago reaches the board with its next rebuild, a few minutes after the Discord post
      // (Dec 5 2026: "isn't in the recent sales here any more" for a sale that simply hadn't arrived yet)
      sm.appendChild(el("span", null, who + "'s sale" + (LHL.p ? " at " + M(LHL.p) : "") + " was caught a few minutes ago and shows here with the next update, usually within 10 minutes. Here are the others."));
    } else sm.appendChild(el("span", null, who + (sold ? "'s sale" : "'s listing") + (LHL.p ? " at " + M(LHL.p) : "") + (sold ? " isn't in the recent sales here any more. Here are the others." : " isn't up any more, or wasn't seen again. Here's everyone else selling it.")));
    note.appendChild(sm); ls.insertBefore(note, ls.firstChild);
  }
  var REDUCED = (function () { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } })();
  // A protected link (owner directive Dec 22 2026, section 14): ?q=item&w=world&L=<code>&t=…, no seller and no price.
  // The server says what the code was for: the seller and price once the members' hold has ended (or to a member),
  // only "held" before that. They stay in memory, never in the address. The pump's codes reach the server a minute or
  // two after the post, and a server that can't be reached is asked again, for up to 3 minutes; then the note says so.
  // A held answer is asked again just after the hold ends, so the listing still lights up for a visitor who waits.
  function linkByCode(name, code, w, t) {
    if (!/^[A-Za-z0-9_-]{16}$/.test(code)) return;
    var tries = 0, asks = 0;
    (function ask() {
      fetch(ACCT + "/link/" + code, { credentials: "include", cache: "no-store" })
        .then(function (r) { return r.status === 404 ? { gone: 1 } : r.ok ? r.json() : null; }, function () { return null; })
        .then(function (j) {
          if (state.sel !== name) return;   // the visitor has moved on
          if (j && j.s) return showListing(name, j.s, +j.p || 0, !!j.sold, { w: w, t: +j.t || t });
          if (j && j.held) {
            if (!asks) showListing(name, "", 0, false, { w: w, t: +j.t || t, coded: "held" });
            var wait = ((+j.until || (+j.t || t) + 600) + 5) * 1000 - Date.now();      // until: when the server says it goes public
            if (asks++ < 6 && wait < 30 * 60000) setTimeout(ask, Math.max(wait, asks > 1 ? 30000 : 5000));   // a late post moves the time, or a clock is a little off: asked again, a few times
            return;
          }
          if (++tries < 12) return setTimeout(ask, window.__fmLinkWait || 15000);
          showListing(name, "", 0, false, { w: w, t: 0, coded: j && j.gone ? "unknown" : "unreachable" });
        });
    })();
  }
  function showListing(name, seller, price, sold, opts) {
    opts = opts || {};
    LHL = { n: name, s: String(seller).toLowerCase(), seller: seller, p: price, sold: !!sold, at: Date.now(), t: opts.t || 0, found: false, ready: false, coded: opts.coded || "" };
    var L = LHL; L.stage = "waiting";
    var n = 0, t = setInterval(function () {
      if (++n > 240) { L.stage = "gave up: " + (state.sel !== name ? "another item" : !document.querySelector("#side .list") ? "no card" : "no listings"); return clearInterval(t); }   // up to a minute: the listings arrive with the full board, after the quick preview
      // the B1 equipment card drawn before the link was read: draw the item again, which lands the link on the card before
      // B1 (the one that puts the linked listing first), Dec 22 2026
      if (state.sel === name && !document.querySelector("#side .list") && document.querySelector("#ip > .eqb1")) { renderItem(); return; }
      if (state.sel !== name || !document.querySelector("#side .list")) return;
      var it = D && D.byName && D.byName[name];
      if (!it || (!sold && !(it.buy || []).length && n < 40)) return;   // the full listings, not the preview, when they're coming
      clearInterval(t);
      var mine = it && (sold ? it.sales : it.buy) || [];
      var here = mine.some(linkHit);
      // an old link with no world, and the listing isn't in this one: look in the other world, and show it there for this visit
      if (!here && !opts.w && !ENGINE) {
        var other = WORLD === "Windia" ? "Zenith" : "Windia";
        L.stage = "lookup";
        // the other world's board that couldn't be read (a stalled or failed download) is asked for once more before
        // the listing is called gone
        worldBoard(other).then(function (d) { return d || (L.stage = "lookup again", worldBoard(other)); }).then(function (d) {
          var o = d && d.byName && d.byName[name], there = o && (sold ? o.sales : o.buy) || [];
          if (there.some(linkHit)) { L.stage = "switch"; if (!LHL.marked) LHL.at = Date.now(); switchWorld(other, "q=" + encodeURIComponent(name) + "&s=" + encodeURIComponent(seller) + (price ? "&p=" + price : "") + (sold ? "&k=sold" : "")); }
          else { L.stage = d ? "not there" : "no board"; LHL.ready = true; renderItem(); }
        }, function () { L.stage = "no board"; LHL.ready = true; renderItem(); });
        return;
      }
      // the fade starts when the listing first shows: the full listings arriving later never restart it
      LHL.ready = true; if (!LHL.marked) LHL.at = Date.now();
      if (sold && state.list !== "sales") state.list = "sales";
      renderItem();
    }, 250);
  }
  // "Log this sale in My positions" from a market listing: #positions&plog=s,price,qty,item opens the form filled in
  (function plogHash() {
    var m = /[#&]plog=([bs]),(\d+),(\d+),([^&]+)/.exec(location.hash); if (!m) return;
    var item = ""; try { item = decodeURIComponent(m[4]); } catch (e) { return; }
    try { history.replaceState(null, "", location.pathname + location.search + "#positions"); } catch (e) {}
    var n = 0, t = setInterval(function () { if (!(D && D.list && D.list.length) && ++n < 80) return; clearInterval(t); try { showForm(m[1] === "s" ? "sell" : "buy", item, +m[3], +m[2]); if (+m[2]) $("pos-paid").value = (+m[2]).toLocaleString("en-US"); } catch (e) {} }, 250);
  })();
  (function fromHash() { var h = location.hash; if (/deals/.test(h)) state.tab = "deals"; if (/^#mega/.test(h)) state.wantMega = true; if (/sell/.test(h)) state.tab = "sell"; if (/positions/.test(h)) state.tab = "pos"; var m = /item=([^&]+)/.exec(h); if (m) { try { state.sel = decodeURIComponent(m[1]); } catch (e) { /* a damaged link opens the board without an item */ } } })();
  // "See X on the price board" links (#item=Name): once prices load, open that item's card and scroll to it
  var first = true;
  var HASHT = 0;
  function itemHash() {
    var m = /item=([^&]+)/.exec(location.hash); if (!m) { first = false; return; }
    var name = ""; try { name = decodeURIComponent(m[1]); } catch (e) { return; }
    // only the newest address opens: an item left within a quarter second used to come back over the one opened after
    // it, and could put its own address back, so the newer item never opened (Dec 22 2026)
    clearInterval(HASHT);
    var tries = 0, t = HASHT = setInterval(function () {
      if (++tries > 120) return clearInterval(t);
      var now = /item=([^&]+)/.exec(location.hash), nn = ""; try { nn = now ? decodeURIComponent(now[1]) : ""; } catch (e) {}
      if (nn !== name) { first = false; return clearInterval(t); }
      if (!D || !D.list || !D.list.length) return;
      // a known item nobody is selling opened the nearest listed name instead (Glowing Mushroom gave Glowing Mushroom Spore
      // and its prices). linkItem opens the item itself; only a name no list knows goes to the nearest match.
      var named = linkItem(name, tries); if (named === "wait") return;
      clearInterval(t);
      var hit = named ? named.n : null;
      // Dec 22 2026: a name nobody knows opened the nearest item as if that had been asked for, or nothing at all.
      // The card now says it is the closest name; with nothing close, the name goes into the search, which says nothing matches.
      var near = false; if (!hit) { var h = searchItems(name, 1); if (h.length) { hit = h[0].n; near = true; } }
      if (!hit) { state.sel = null; try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {} if (!CARD) { $("q").value = name.slice(0, 60); render(); } }
      if (hit && (hit !== state.sel || !cardOpen())) { try { pick(hit, first ? "load" : true); jumpToCard(); } catch (e) {} }
      else if (hit) { try { jumpToCard(); } catch (e) {} }
      if (near) { $("asked").textContent = "No item is called \u201c" + name.slice(0, 60) + "\u201d. This is the closest name."; $("asked").hidden = false; }
      first = false;
    }, 250);
  }
  itemHash();
  window.addEventListener("hashchange", itemHash);

  // ---------- data loading
  // The GitHub API answers with the newest copy right away, and a "not changed" answer costs nothing
  // against its hourly limit. The raw file host is the fallback; it can lag by up to 5 minutes.
  var API = "https://api.github.com/repos/maplefm/maplefm.github.io/contents/";
  // Each viewer gets 60 API answers an hour. Files that do not exist yet are checked again only every
  // 15 minutes, and when the allowance runs low the page switches to the raw host until it resets.
  var missing = {}, rawUntil = 0;
  // Lifetime totals under the search bar: every scanner's scans since launch (tools/lifetime.py, counting rules there).
  // Loaded with the ranks and again every 5 minutes; a missing file leaves the strip hidden, never shows zeros.
  var LIFE_AT = 0;
  function lifeLoad() {
    if (Date.now() - LIFE_AT < 5 * 6e4) return; LIFE_AT = Date.now();
    // the first load was started in the page head (index.html), seconds before this script arrives on a slow phone;
    // the stats line was the phone's largest paint, waiting on it (LCP 5.1 s at 1.6 Mbps, Nov 29 2026)
    var early = window.__lifeP; window.__lifeP = null;
    (early || getRaw("data/lifetime-public.json")).then(function (j) {
      // each world has its own totals (Zenith's count from Nov 28 2026); no totals for a world means no lifetime line
      if (j) { LIFE_ALL = j; j = lifeOf(); }
      if (j) { LIFE = j; LIVE_ADD.life = 0; LIVE_ADD.lifeBase = j.listings; renderStats(); }
    });
  }
  function lifeOf() { var j = LIFE_ALL; if (j && ALTW) j = WORLD === "Zenith" ? j.zenith : null; return j && j.listings > 0 ? j : null; }
  // Another world: its own totals from the file already here, and its own running counters. A counter never goes below
  // the number it already showed, so with one set for both worlds Zenith kept Windia's numbers (Dec 25 2026)
  var WCOUNT = {};
  function lifeWorld(left) {
    WCOUNT[left] = [LIVE_ADD, STATSHOWN, STATBASE]; var c = WCOUNT[WORLD] || [{ life: 0, lifeBase: 0, active: 0, board: null }, {}, {}];
    LIVE_ADD = c[0]; STATSHOWN = c[1]; STATBASE = c[2]; STATPILL = {}; LIFE = lifeOf();
  }
  // Live counters (owner, Nov 30 2026): listings scanned and for sale now roll up as fresh scans land, between the
  // 5-minute reloads of the real totals. A new listing from the fast lane adds one to each; the next real totals
  // replace the running count, never jumping below a number already shown.
  var LIVE_ADD = { life: 0, lifeBase: 0, active: 0, board: null }, STATSHOWN = {}, STATBASE = {}, STATPILL = {};
  if (/[?&]pbsdebug=1/.test(location.search)) window.__fmLive = function () { return { add: LIVE_ADD.life + "/" + LIVE_ADD.active, shown: STATSHOWN, act: D && D.active && D.active.length, preview: D && D.preview }; };
  function rollTo(b, from, to, key) {
    var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    var fmt0 = function (v) { return Math.round(v).toLocaleString("en-US"); };
    // counting up is a new layout of the page on every frame: only where it can be seen, and never while the page scrolls
    var bx = b.getBoundingClientRect(), seen = bx.bottom > 0 && bx.top < innerHeight && !document.documentElement.classList.contains("fm-scrolling");
    if (reduce || !seen || !(to > from) || to - from > 5000) { b.textContent = fmt0(to); return; }
    var t0 = performance.now(), dur = Math.min(1800, 500 + (to - from) * 40);
    var step = function (now) { var f = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - f, 3); b.textContent = fmt0(from + (to - from) * e); if (f < 1 && b.isConnected) requestAnimationFrame(step); };
    requestAnimationFrame(step);
    var old = STATPILL[key]; STATPILL[key] = { n: (old && old.until > Date.now() ? old.n : 0) + (to - from), until: Date.now() + 3000 };
  }
  var LIFE = null, LIFE_ALL = null;   // LIFE_ALL: the file, with every world's totals
  function lifeMd(d) { var t = Date.parse(d + "T12:00:00Z"); return isNaN(t) ? "" : new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }); }
  // the stats line under Popular now: the two numbers people look for first (listings scanned, for sale now) larger,
  // everything else in one quiet line (lifetime totals from tools/lifetime.py, the board's own counts)
  function renderStats() {
    // the lifetime totals draw as soon as they arrive, before the board: on a slow phone they were the largest paint
    // and waited seconds for it; the board's own counts join them when it lands
    var box = $("life"); if (!box || (!D && !LIFE)) return;
    var k = D && D.preview && D.kpi, n = function (v) { return Number(v || 0).toLocaleString("en-US"); };
    var main = el("div", "hsm"), sub = el("div", "hss");
    if (D && LIVE_ADD.board !== D) { LIVE_ADD.board = D; LIVE_ADD.active = 0; }      // a new board counts its own listings
    // a counter counts up from what's on screen: when the real total reloads, it becomes the new base (never lower than
    // the number already shown), and each fresh listing adds one on top
    function big(real, add, t, tip) {
      var b0 = STATBASE[t];
      if (!b0 || b0.real !== real) b0 = STATBASE[t] = { real: real, base: Math.max(real, STATSHOWN[t] || 0), add: add };
      var v = b0.base + Math.max(0, add - b0.add);
      var sp = el("span", "hb"), bb = el("b", null, n(v)); sp.appendChild(bb); sp.appendChild(document.createTextNode(" " + t)); if (tip) sp.title = tip; main.appendChild(sp);
      var was = STATSHOWN[t]; STATSHOWN[t] = Math.max(v, was || 0);
      if (was != null && v > was) { bb.textContent = n(was); rollTo(bb, was, v, t); } else bb.textContent = n(Math.max(v, was || 0));
      // the "+N" beside a number that just went up stays through redraws for 3 seconds
      var pl = STATPILL[t]; if (pl && pl.until > Date.now()) { var ps = el("span", "hbup", "+" + n(pl.n)); ps.style.animationDuration = Math.max(0.3, (pl.until - Date.now()) / 1000) + "s"; sp.appendChild(ps); }
    }
    // the one number at the top, with its world and since when; the others stay in the line at the foot
    if (LIFE) { var fl = $("flife"), ft = "Since " + lifeMd(LIFE.since) + ". A listing counts once a day per scanner. Rolls up live as scans land."; big(LIFE.listings, LIVE_ADD.life, "listings scanned", ft); if (fl) { fl.textContent = ""; fl.appendChild(main.removeChild(main.lastChild)); fl.appendChild(document.createTextNode(" in " + WORLD + " since " + lifeMd(LIFE.since).replace(" ", "\u00a0"))); } }
    else if ($("flife")) $("flife").textContent = "";   // no totals for this world (yet): not the other world's
    var none = D && !k && !D.list.length;   // no prices came: a 0 here would say that nothing is for sale (Dec 25 2026)
    if (D && !none) big(k ? k.active : D.active.length, LIVE_ADD.active, "for sale now", "Shop listings seen in the last day that nobody has seen sold or gone. Rolls up live as scans land.");
    var parts = [];
    if (LIFE) { parts.push(n(LIFE.shops) + " shops", n(LIFE.sales) + " sales"); if (LIFE.items > 0) parts.push(n(LIFE.items) + " items priced"); parts.push(n(LIFE.hours) + " h scanned"); }
    if (parts.length) { var a = el("span"); a.appendChild(el("b", null, "Since " + lifeMd(LIFE.since))); a.appendChild(document.createTextNode(" " + parts.join(" · "))); a.title = LIFE.items_since ? "Items priced count from " + lifeMd(LIFE.items_since) + ", hours scanned from " + lifeMd(LIFE.hours_since) + ", when those records start." : WORLD + " scans since " + lifeMd(LIFE.since) + ". No " + WORLD + " prices yet, so no items priced."; sub.appendChild(a); }
    var b = el("span"); if (D && !none) { b.appendChild(el("b", null, "On the board")); b.appendChild(document.createTextNode(" " + n(k ? k.sales : D.sales.length) + " sales caught")); }
    var cov = D && coverage24();
    if (cov) { b.appendChild(document.createTextNode(" · ")); var cb = el("button", "hcov", n(cov.shops) + " shops read today"); cb.type = "button"; cb.addEventListener("click", openCoverage); cb.title = n(cov.spots) + " of " + (40 * 20) + " room and channel spots visited in the last day"; b.appendChild(cb); }
    sub.appendChild(b);
    box.textContent = ""; box.appendChild(main); box.appendChild(sub); box.hidden = !box.textContent;
  }
  function getRaw(path) { return fetch(LIVE + path, { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }); }
  function getJSON(path) {
    var now = Date.now();
    if (missing[path] && now - missing[path] < 9e5) return Promise.resolve(null);
    // everyone reads the compressed, cached copy (about 8 times smaller, no hourly limit). Only maintenance notices and
    // ranks come this way, never deals, so the GitHub API (60 calls an hour, then errors) isn't worth it.
    if (now < rawUntil || !DEALS_ON || true) return getRaw(path);
    return fetch(API + path + "?ref=live", { cache: "no-cache", headers: { Accept: "application/vnd.github.raw+json" } })
      .then(function (r) {
        var left = +r.headers.get("x-ratelimit-remaining"), reset = +r.headers.get("x-ratelimit-reset");
        if (r.headers.get("x-ratelimit-remaining") !== null && left < 8) rawUntil = reset ? reset * 1000 : now + 36e5;
        if (r.status === 404) { missing[path] = now; return null; }
        if (!r.ok) throw r.status;
        delete missing[path]; return r.json();
      })
      .catch(function () { return getRaw(path); });
  }
  // ---------- maintenance: Nexon's Classic World notices, checked every half hour by a GitHub job
  // the last notice this browser saw draws straight away, so the page doesn't jump when the fresh copy lands
  var MAINT = null; try { MAINT = JSON.parse(localStorage.getItem("fm-maint") || "null"); } catch (e) {}
  function whenTxt(d) { return d.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); }
  function timeTxt(d) { return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); }
  function renderMaint() {
    var bar = $("mbar"); if (!MAINT || !MAINT.notices) { bar.hidden = true; return; }
    var now = Date.now(), pick = null, kind = "";
    // the newest shop scan: scans landing after the maintenance started mean the game is back up, even when Nexon's
    // notice still says scheduled (they rarely update it)
    var lastScan = scanLast() || (D && D.kpi && D.kpi.last) || 0;
    MAINT.notices.forEach(function (n) {
      var a = n.start ? Date.parse(n.start) : 0, b = n.end ? Date.parse(n.end) : 0;
      var back = a && lastScan > a + 20 * 6e4 && (!b || lastScan > b - H);
      var done = n.status === "completed" || back || (b && now - b > 6 * H);
      var k = "";
      if (!done && a && a <= now) k = "down";
      else if (!done && a > now && a - now < 7 * DAY) k = "soon";
      else if (done && b && now - b < 3 * H && now >= a) k = "done";
      var rank = { down: 3, soon: 2, done: 1 }[k] || 0;
      if (rank > ({ down: 3, soon: 2, done: 1 }[kind] || 0)) { pick = n; kind = k; }
    });
    if (!pick) { bar.hidden = true; return; }
    var a = pick.start ? new Date(pick.start) : null, b = pick.end ? new Date(pick.end) : null, t = "";
    if (kind === "down") t = b && now > b.getTime() ? "Classic World maintenance is running past " + timeTxt(b) + ". Nexon hasn't called it done yet." : "Classic World is down for maintenance" + (b ? " until about " + timeTxt(b) + " your time." : ".") + " Prices pause until the servers are back.";
    else if (kind === "soon") t = "Maintenance coming: " + whenTxt(a) + (b ? " to " + timeTxt(b) : "") + " your time. " + (pick.down || "Classic World servers go down.");
    else t = "Maintenance finished" + (b ? " at " + timeTxt(b) : "") + ". Classic World is back up.";
    // a short pill next to "Browse all items": it never pushes the board down when it arrives; the full text is on hover and on Nexon's page
    var tt = function (d) { return timeTxt(d).replace(":00", ""); };
    var sh = kind === "down" ? (b && now > b.getTime() ? "Maint. running late" : "Down" + (b ? " until " + tt(b) : " now")) : kind === "soon" ? "Maint. " + (a.toDateString() === new Date().toDateString() ? "today" : a.toLocaleDateString("en-US", { weekday: "short" })) + " " + tt(a) : "Servers back up";
    bar.className = "mbar " + kind; bar.href = pick.url; bar.hidden = false; bar.title = t + " Tap for Nexon's notice.";
    bar.setAttribute("aria-label", t + " Opens Nexon's notice.");
    $("mtext").textContent = bar.closest(".hrow") ? sh : t;   // on the front page it has a line of its own, so it says it in full
  }
  var lastSig = "";
  // Live listings come from the Club FM Worker, open to everyone (rate limited and marked per copy).
  // A tiny public stamp says when the data last changed, so the bundle is asked for only when there is something new.
  var BUNDLE = null, bundleAt = -1, MEMBER = null;
  // signed out: sign in; signed in without Club or Mega Deals: how to earn it
  function gateText(signedIn) {
    var g = $("gate"); if (!g) return;
    g.querySelector("b").textContent = signedIn ? "Live listings and deals are a Mega Deals perk" : "See every live listing, seller, roll and deal";
    g.querySelector("span").textContent = signedIn ? "Prices are free for everyone. Mega Deals comes with Ko-fi Tiger and up, $100 of Ko-fi support, or 50,000 sales caught." : "Prices are free for everyone. Listings and deals need Mega Deals.";
    g.querySelector("i").textContent = signedIn ? "How to earn it" : "Sign in with Discord";
    g.href = signedIn ? "contribute.html#earn" : ACCT + "/login?back=home";
  }
  // one request at a time: the early start below and the first poll share it
  var BUNDLE_P = null;
  function getBundle() {
    if (CARD) return Promise.resolve(null);   // a card never downloads the raw listings
    if (BUNDLE_P) return BUNDLE_P;
    BUNDLE_P = Promise.all([getBundle0(), streamWorlds()]).then(function (r) { BUNDLE_P = null; return r[0]; }, function () { BUNDLE_P = null; return BUNDLE; });
    return BUNDLE_P;
  }
  function getBundle0() {
    // wait briefly for the server's finished board; when it landed, the raw listings wait until the page is idle
    return Promise.race([SNAP_P, new Promise(function (ok) { setTimeout(ok, 2500); })]).then(function () {
      if (SNAP_OK && !DEALS_ON) return BUNDLE;   // the server's board keeps refreshing on its own (snapRefresh)
      if (!ENGINE && DEALS_ON && (engineLive() || engineStart())) return BUNDLE;   // the club engine reads the listings
      return getBundle1();
    });
  }
  function getBundle1() {
    var cacheP = BUNDLE ? Promise.resolve() : bundleCached();   // the browser's saved copy is read while the stamp is fetched
    // the server's stamp of the newest upload: changes within seconds of a watcher publishing
    return fetch(ACCT + "/data/sig", { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }).then(function (sig) {
      if (sig) clockSet(+sig.at);   // the server's time comes with it (livePill)
      if (sig && sig.v) return sig.v;
      return fetch(LIVE + "data/live.sig?t=" + Math.floor(Date.now() / 6e4), { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }).then(function (s2) { return s2 && s2.at || 0; });
    }).then(function (at) {
      return BUNDLE ? at : cacheP.then(function () { return at; });
    }).then(function (at) {
      if (BUNDLE && at === bundleAt) return BUNDLE;
      // after the first full load, ask only for uploads newer than what we hold (a few KB, not megabytes);
      // the bundle is kept in this browser, so a return visit loads only what's new; a full reload every 6 hours
      // picks up anything trimmed or rewritten on the server
      var delta = BUNDLE && bundleFull && Date.now() - bundleFull < 6 * 36e5, since = delta ? bundleNewest() - 15 * 6e4 : 0;
      // a first visit starts with the last 30 hours (what's for sale now, a fraction of the size), shows it, then the
      // full history follows a few seconds later and fills in the weekly numbers
      var first = !BUNDLE && !bundleFull;
      if (first) { delta = true; since = Date.now() - 30 * 36e5; }
      // phones and small-memory devices never take the full history (tens of megabytes once unpacked: iPhone Safari
      // closed the page). They keep the last 30 hours and top it up; the weekly numbers come from the board snapshot.
      else if (LITE && BUNDLE) { delta = true; since = Math.max(bundleNewest() - 15 * 6e4, Date.now() - 30 * 36e5); }
      mark("liveReq");
      return fetch(ACCT + "/data/live" + (delta ? "?after=" + since : "") + (ALTW ? (delta ? "&" : "?") + "world=" + WORLD.toLowerCase() : ""), { credentials: "include", cache: "no-cache" }).then(function (r) {
        if (r.status === 401 || r.status === 403) { MEMBER = false; gateText(r.status === 403); $("gate").hidden = false; return null; }
        return r.ok ? r.json() : null;
      }).then(function (b) {
        mark("liveJson");
        // an empty answer isn't kept: it can come from a server that can't reach its own store, and the next minute's look asks afresh
        if (b && first && !Object.keys(b).some(function (k) { return (b[k] || []).length; })) { bundleOk = true; MEMBER = true; $("gate").hidden = true; return b; }
        if (b && first) {
          BUNDLE = b; bundleFull = 0; bundleAt = at; bundleOk = true; MEMBER = true; $("gate").hidden = true;
          setTimeout(function () { bundleAt = -1; poll(); }, 2500);
          return BUNDLE;
        }
        if (b) {
          // the Worker swapped scanners' install tags for stand-in keys (Dec 21 2026): a bundle kept with the other kind of
          // key (either way, so a Worker rollback is safe too) would keep old copies next to new ones; load afresh once
          if (delta && tagKeyed(b) !== tagKeyed(BUNDLE) && Object.keys(b).some(function (k) { return (b[k] || []).some(function (d) { return d && d.inbox; }); })) {
            BUNDLE = null; bundleFull = 0; bundleAt = -1; setTimeout(poll, 0); return null;
          }
          if (delta) {
            var nb = {};
            Object.keys(BUNDLE).forEach(function (k) { nb[k] = BUNDLE[k]; });
            Object.keys(b).forEach(function (k) {
              var cur = (nb[k] || []).slice(), at0 = {};
              // an inbox day copy keeps its scanner, kind and day while its "at" moves, so the new copy replaces the old
              var dk = function (d) { return d.inbox && d.day ? "ib|" + d.inbox + "|" + d.src + "|" + d.day : (d.at || "") + "|" + (d.src || ""); };
              cur.forEach(function (d, i) { at0[dk(d)] = i; });
              (b[k] || []).forEach(function (d) { var key = dk(d); if (at0[key] != null) cur[at0[key]] = d; else cur.push(d); });
              nb[k] = cur;
            });
            BUNDLE = nb;
          } else { BUNDLE = b; bundleFull = Date.now(); }
          bundleAt = at; bundleOk = true; MEMBER = true; $("gate").hidden = true; bundleSave();
        }
        return BUNDLE;
      }).catch(function () { return BUNDLE; });
    });
  }
  // a scanner's key as the Worker sent it before Dec 21 2026: its install tag, "fast-" + tag, "c" for chat
  function tagKeyed(bn) { return !!bn && Object.keys(bn).some(function (k) { return Array.isArray(bn[k]) && bn[k].some(function (d) { return d && /^(fast-)?[0-9a-f]{4}c?$/.test(String(d.inbox || "")); }); }); }
  var bundleFull = 0, bundleTried = false, saveT = null, bundleOk = false;   // bundleOk: the server itself answered, not only this browser's saved copy
  function idb(mode, fn) {
    return new Promise(function (ok) {
      try {
        var rq = indexedDB.open("clubfm", 1);
        rq.onupgradeneeded = function () { rq.result.createObjectStore("kv"); };
        rq.onsuccess = function () { try { var tx = rq.result.transaction("kv", mode); var r = fn(tx.objectStore("kv")); tx.oncomplete = function () { ok(r && r.result); }; tx.onerror = tx.onabort = function () { ok(null); }; } catch (e) { ok(null); } };
        rq.onerror = function () { ok(null); };
      } catch (e) { ok(null); }
    });
  }
  function bundleCached() {
    if (bundleTried) return Promise.resolve(); bundleTried = true;
    if (ALTW) return Promise.resolve();                   // the saved copy is Windia's
    // phones never reuse a saved history: a full one saved before this fix is tens of megabytes, and only reading it
    // was enough for iPhone Safari to close the page. Deleted unread.
    if (LITE) { idb("readwrite", function (st) { return st.delete("bundle"); }); return Promise.resolve(); }
    return Promise.race([idb("readonly", function (st) { return st.get("bundle"); }), new Promise(function (ok) { setTimeout(ok, 1500); })]).then(function (c) {
      if (c && c.b && c.full && Date.now() - c.full < 6 * 36e5 && !BUNDLE) { BUNDLE = c.b; bundleFull = c.full; }
    });
  }
  function bundleSave() {
    clearTimeout(saveT);
    if (LITE || ALTW) return;             // phones keep the last 30 hours in memory only; the saved copy is Windia's
    saveT = setTimeout(function () { var b = BUNDLE, f = bundleFull; if (b) idb("readwrite", function (st) { return st.put({ b: b, full: f, at: Date.now() }, "bundle"); }); }, 3000);
  }
  function bundleNewest() {
    var m = 0; Object.keys(BUNDLE || {}).forEach(function (k) { (BUNDLE[k] || []).forEach(function (d) { var t = Date.parse(d && d.at); if (t > m) m = t; }); });
    return m || Date.now() - 36e5;
  }
  // Club and Mega Deals: new listings every 15 seconds, so a deal shows up while it's still there to buy
  setInterval(function () { if (DEALS_ON && D && !D.snap && !document.hidden && !engineLive()) livePoll(); }, 15000);
  function livePoll() {
    getBundle().then(function (b) {
      FILES.forEach(function (f) { var x = b && b[f[0]]; if (Array.isArray(x)) { x.forEach(function (s) { s.who = f[1] || String(s.who || "Guest").slice(0, 16); if (f[2]) s.world = f[2]; streamWorld(s, f); }); live[f[0]] = x; } });
      var all = base.slice(); FILES.forEach(function (f) { if (live[f[0]]) all = all.concat(live[f[0]]); });
      var sig = FILES.map(function (f) { var x = live[f[0]]; return x ? x.length + ":" + (x[x.length - 1] || {}).at : "-"; }).join("|");
      if (sig === lastSig) return;
      lastSig = sig; scans = all; DIRTY = true; redraw();
    });
  }
  function poll() {
    loadGone();
    if (Date.now() >= HELD && D) { HELD = Infinity; DIRTY = true; afterPress(ownRedraw); }
    getJSON("data/maintenance.json").then(function (m) { if (m && m.notices) { MAINT = m; renderMaint(); try { localStorage.setItem("fm-maint", JSON.stringify(m)); } catch (e) {} } });
    lifeLoad();
    getJSON("data/ranks.json").then(function (r) { if (r && r.who) { var ch = !RANKS || RANKS.updated !== r.updated; RANKS = r; if (ch && D) { DIRTY = true; afterPress(ownRedraw); } } });
    // Visitors on the server's finished board (the snap) never download the raw listings: they are 6 MB and
    // building the board from them froze phones for 10 seconds. The snap refreshes itself; club members, a
    // missing or stale snap, and anyone already on raw listings keep the old path.
    rawWanted().then(function (want) { return want ? getBundle() : "skip"; }).then(function (b) {
      if (b === "skip") return "skip";
      FILES.forEach(function (f) { var x = b && b[f[0]]; if (Array.isArray(x)) { x.forEach(function (s) { s.who = f[1] || String(s.who || "Guest").slice(0, 16); if (f[2]) s.world = f[2]; streamWorld(s, f); }); live[f[0]] = x; } });
    }).then(function (sk) {
      if (sk === "skip") { livePill(); armed = true; wArmed = true; return; }
      var all = base.slice(); FILES.forEach(function (f) { if (live[f[0]]) all = all.concat(live[f[0]]); });
      var sig = FILES.map(function (f) { var x = live[f[0]]; return x ? x.length + ":" + (x[x.length - 1] || {}).at : "-"; }).join("|");
      var changed = sig !== lastSig; lastSig = sig; scans = all;
      loadGame().then(function () {
        if (changed) { DIRTY = true; afterPress(ownRedraw); } else livePill();
        armed = true; wArmed = true;
      });
    });
  }
  // ---------- the club engine
  // Club members get every new listing within 15 seconds, and working thousands of raw listings out into the board
  // is a second or more of solid number crunching. A background worker (fmengine.js) runs this same file, builds the
  // board there and hands over the finished board, so the page itself never freezes. If the worker can't start or
  // goes quiet, the page falls back to building the board itself, the old way.
  var ENG = { T: null, sellSig: "", seq: 0 }, ENGW = null, ENG_ON = false, ENG_BROKEN = false, ENG_SELL = {}, ENG_WAIT = null;
  function engineMain() {
    self.onmessage = function (e) {
      var m = e.data || {};
      if (m.type === "ui") { Object.keys(m.ids || {}).forEach(function (k) { self.FM_ENGINE.ids[k] = m.ids[k]; }); engineTick(true); }
      else if (m.type === "poll") engineTick(false);
    };
    setClub(true);
    dbReady.then(function () { engineTick(true); });
  }
  function engineTick(force) {
    clearTimeout(ENG.T);
    // the scanner ranks feed the ladder that the build works out (names, streams), as the page's poll does
    var rk = Date.now() - (ENG.rk || 0) > 6e4 ? getJSON("data/ranks.json").then(function (r) { ENG.rk = Date.now(); if (r && r.who) { if (!RANKS || RANKS.updated !== r.updated) force = true; RANKS = r; } }) : Promise.resolve();
    rk.then(function () { return getBundle(); }).then(function (b) {
      if (MEMBER === false) { self.postMessage({ type: "denied" }); return; }
      FILES.forEach(function (f) { var x = b && b[f[0]]; if (Array.isArray(x)) { x.forEach(function (s) { s.who = f[1] || String(s.who || "Guest").slice(0, 16); if (f[2]) s.world = f[2]; streamWorld(s, f); }); live[f[0]] = x; } });
      var all = base.slice(); FILES.forEach(function (f) { if (live[f[0]]) all = all.concat(live[f[0]]); });
      var sig = FILES.map(function (f) { var x = live[f[0]]; return x ? x.length + ":" + (x[x.length - 1] || {}).at : "-"; }).join("|");
      var changed = force || sig !== lastSig; lastSig = sig; scans = all;
      var sell = {}, ss = ""; Object.keys(b || {}).forEach(function (k) { if (/-sell\.json$/.test(k) && Array.isArray(b[k])) { sell[k] = b[k]; ss += k + ":" + b[k].length + ":" + ((b[k][b[k].length - 1] || {}).at || "") + "|"; } });
      if (ss !== ENG.sellSig) { ENG.sellSig = ss; self.postMessage({ type: "sell", sell: sell }); }
      if (!changed || !hasRaw()) return;
      var t0 = Date.now(); D = build(); var t1 = Date.now();
      // handed over as number arrays moved across without copying (prices, times, sellers...), plus the rest as one
      // text: far quicker for the page to take in than a copy of the whole object
      var o = snapEncode(true, true); if (!o) return;
      var typed = {}, move = [], rest = {};
      Object.keys(o.cols).forEach(function (k) {
        var c = o.cols[k], num = function (a) { for (var q = 0; q < a.length; q++) if (typeof a[q] !== "number") return false; return true; };
        if (Array.isArray(c) && num(c)) { var f = new Float64Array(c); typed[k] = f; move.push(f.buffer); }
        else if (c && c.g && num(c.v)) { var g = new Int32Array(c.g), v = new Float64Array(c.v); typed[k] = { g: g, v: v }; move.push(g.buffer, v.buffer); }
        else rest[k] = c;
      });
      o.cols = rest;
      self.postMessage({ type: "board", text: JSON.stringify(o), typed: typed, ms: [t1 - t0, Date.now() - t1] }, move);
    }).catch(function (e) { self.postMessage({ type: "error", msg: String(e && e.stack || e).slice(0, 400) }); })
      .then(function () { ENG.T = setTimeout(function () { engineTick(false); }, 15000); });
  }
  function engineUI() { return { win: { value: $("win").value }, "f-spot": { checked: $("f-spot").checked } }; }
  function engineStart() {
    if (ENGINE || CARD || ALTW || ENGW || ENG_BROKEN || !window.Worker || !MYSRC) return false;
    try { ENGW = new Worker("/fmengine.js?v=2"); } catch (e) { ENG_BROKEN = true; return false; }
    var ls = {}; try { for (var k = 0; k < localStorage.length; k++) { var key = localStorage.key(k); if (/^fm-/.test(key) && key !== "fm-summary") ls[key] = localStorage.getItem(key); } } catch (e) {}
    var ids = engineUI(); ["scan-data", "icon-ids"].forEach(function (id) { var n = $(id); if (n) ids[id] = { textContent: n.textContent }; });
    ENGW.onmessage = function (e) {
      var m = e.data || {};
      if (m.type === "board") {
        mark("engIn"); var seq = ++ENG.seq, j0 = null; try { j0 = JSON.parse(m.text); Object.keys(m.typed || {}).forEach(function (k) { j0.cols[k] = m.typed[k]; }); } catch (err) { j0 = null; }
        T0.engMs = m.ms; T0.engLen = m.text.length; if (window.FM_KEEPTEXT) window.FM_ENGTEXT = m.text;
        snapDecodeAsync(j0).then(function (d) {
          mark("engDec");
          if (!d || !DEALS_ON || seq !== ENG.seq) return;   // a newer board came in while this one was unpacked
          d.engine = true; clearTimeout(ENG_WAIT); ENG_ON = true; mark("engine");
          D = d; MEMBER = true; $("gate").hidden = true; lastBuild = Date.now(); DIRTY = false; SIDX = null;
          ownRedraw();
        });
      } else if (m.type === "sell") { ENG_SELL = m.sell || {}; if (state.tab === "sell") loadGame().then(function () { render(); }); }
      else if (m.type === "denied") { engineStop(true); MEMBER = false; gateText(!!ME_ACCT); $("gate").hidden = false; }
      else if (m.type === "error") { if (!ENG_ON) engineFail(m.msg); else if (window.console) console.warn("board engine:", m.msg); }
    };
    ENGW.onerror = function (e) { engineFail(e && e.message); };
    ENGW.postMessage({ type: "init", src: MYSRC, ids: ids, ls: ls });
    // nothing back in 40 seconds: build here instead
    ENG_WAIT = setTimeout(function () { if (!ENG_ON) engineFail("timeout"); }, 40000);
    return true;
  }
  function engineStop(keepBroken) { clearTimeout(ENG_WAIT); if (ENGW) { try { ENGW.terminate(); } catch (e) {} } ENGW = null; ENG_ON = false; if (keepBroken) ENG_BROKEN = true; }
  function engineFail(msg) {
    if (window.console) console.warn("board engine off, building here:", msg);
    engineStop(true);
    if (DEALS_ON && !(D && D.snap)) livePoll();
  }
  function enginePoke(ui) { if (ENGW) ENGW.postMessage(ui ? { type: "ui", ids: engineUI() } : { type: "poll" }); }
  function engineLive() { return !!ENGW && !ENG_BROKEN; }
  function updateBar() {
    fetch("download/version.json?t=" + Math.floor(Date.now() / 6e5), { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (v) {
      if (!v || !v.version || !v.date) return;
      var age = Date.now() - Date.parse(v.date), key = "fm-upd-hide";
      var hid = ""; try { hid = localStorage.getItem(key) || ""; } catch (e) {}
      var gath = false; try { gath = !!localStorage.getItem("fm-gatherer"); } catch (e) {}
      if (!gath) return;   // only people who downloaded or linked the watcher; everyone else never sees it
      if (!(age >= 0 && age < 7 * 864e5) || hid === v.version) return;
      $("utext").textContent = "For our fellow intel gatherers: update " + v.version + " is ready." + (v.notes ? " " + v.notes : "") + " Close your watcher and open start.bat to update.";
      $("ubar").hidden = false;
      $("ubarx").onclick = function () { $("ubar").hidden = true; try { localStorage.setItem(key, v.version); } catch (e) {} };
    }).catch(function () {});
  }
  updateBar();
  // The item list makes every name tidy, so the first real build waits for it (it is small and quick); the page
  // shell shows at once and the data lands in one pass instead of three.
  // ---------- stat search results and the Advanced filters: assets/advsearch.js, fetched the first time a search asks for
  // a stat or Advanced is opened, so the board's first load never carries it
  var ADVV = "aa12e17e", ADV_P = null;
  // the equipment view: assets/equip-view.js with its evidence rules and registry, fetched the first time an equip opens
  var EQV = "7338177e", EQ_P = null, EQNEW = !/[?&]equip=old/.test(location.search);
  // Equipment card B1 (Cycle 8): the owner-approved design, OFF until the owner's final visual yes. ?equip=b1 turns it
  // on for checks; it loads the shared roll model, Game Data's visitor-safe roll file and the card itself on demand.
  var B1V = "f39a6b23", B1_P = null, EQB1 = !/[?&]equip=(cur|old)\b/.test(location.search);   // ?equip=cur: the card before B1; ?equip=old: the one before that
  // the B1 header's picture through the board's loader: icon sources in turn, a shop-window crop, else none
  function b1Icon(im, name) { im.addEventListener("load", function () { im.classList.add("b2-ic"); }); loadIcon(im, name); }
  function b1Load() {
    if (window.FMEQB) return Promise.resolve(window.FMEQB);
    if (B1_P) return B1_P;
    window.__B1V = B1V;
    var add = function (src) { return new Promise(function (ok, no) { var sc = document.createElement("script"); sc.src = src + "?v=" + B1V; sc.async = false; sc.onload = ok; sc.onerror = no; document.head.appendChild(sc); }); };
    if (!document.getElementById("eqb1css")) { var lk = document.createElement("link"); lk.id = "eqb1css"; lk.rel = "stylesheet"; lk.href = "/assets/equip-b1.css?v=" + B1V; document.head.appendChild(lk); }
    B1_P = add("/assets/equip-roll.js").then(function () { return add("/assets/equip-b1.js"); }).then(function () { return window.FMEQB || null; }, function () { B1_P = null; return null; });
    return B1_P;
  }
  // the first equipment card must open as fast as any other (speed plan: 300 ms desktop, 400 ms slowed phone): once the
  // page is idle, fetch the B1 card and its reference data (about 100 KB compressed) so the first open has nothing to wait for
  // A visitor who lands on an item or shared link starts the fetch at once, in parallel with the board's data; anyone
  // else starts it at their first tap or key press (they may be about to open an item), or once the page is idle
  if (EQB1) (function () {
    var done = false, go = function () { if (done) return; done = true; b1Load().then(function (B) { if (B && B.warm) B.warm().catch(function () {}); }); };
    if (/[#&?](item|q)=/.test(location.hash + location.search)) { go(); return; }
    ["pointerdown", "keydown", "touchstart"].forEach(function (ev) { window.addEventListener(ev, go, { once: true, passive: true, capture: true }); });
    window.addEventListener("load", function () { if (window.requestIdleCallback) requestIdleCallback(go, { timeout: 2000 }); else setTimeout(go, 1000); });
  })();
  function eqLoad() {
    if (window.FMEQ) return Promise.resolve(window.FMEQ);
    if (EQ_P) return EQ_P;
    EQ_P = new Promise(function (ok) {
      var sc = document.createElement("script"); sc.src = "/assets/equip-view.js?v=" + EQV; sc.async = true;
      sc.onload = function () { ok(window.FMEQ ? (window.FMEQ.init(FMS), window.FMEQ) : null); };
      sc.onerror = function () { EQ_P = null; ok(null); };
      document.head.appendChild(sc);
    });
    return EQ_P;
  }
  function advLoad() {
    if (window.FMADV) return Promise.resolve(window.FMADV);
    if (ADV_P) return ADV_P;
    ADV_P = new Promise(function (ok) {
      var sc = document.createElement("script"); sc.src = "/assets/advsearch.js?v=" + ADVV; sc.async = true;
      sc.onload = function () { ok(window.FMADV ? (window.FMADV.init(FMS), window.FMADV) : null); };
      sc.onerror = function () { ADV_P = null; ok(null); };
      document.head.appendChild(sc);
    });
    return ADV_P;
  }
  // By stats with an item card open: the card closes first, so the stat search opens on the board instead of over the
  // card (Nov 30 2026: the search bar sat on top of the open card)
  (function () { var b = $("advbtn"); if (b) b.addEventListener("click", function () { if (cardOpen()) closeCard(); b.disabled = true; advLoad().then(function (A) { b.disabled = false; if (A) A.toggle(); }); }); })();
  function advTyped(v) {
    if (window.FMADV) { window.FMADV.typed(v); return; }
    if (v && statQuery(v)) advLoad().then(function (A) { if (A) A.typed($("q").value.trim()); });
  }
  // what the results panel needs from the board, read live (the board object is replaced every refresh)
  var FMS = {
    D: function () { return D; }, statQuery: statQuery, searchItems: searchItems, statMatch: statMatch, statTotal: statTotal, statWords: statWords,
    vsUsual: vsUsual, critLine: critLine, fullBase: fullBase, subKind: subKind, isWeapon: isWeapon, slotsUsed: slotsUsed, dbRow: dbRow,
    kindOf: function (n) { var r = dbRow(n); return r && DBK[r[5]] || ""; }, allKinds: function () { return DBK.slice(); },
    scrollable: function (sub) { var o = {}; (SCROLLS[sub] || []).forEach(function (ln) { ln[1].forEach(function (g) { Object.keys(g[1] || {}).forEach(function (k) { if (g[1][k] > 0) o[k] = 1; }); }); }); return o; },
    keyStat: keyStat, valueOrder: valueOrder, BSTATS: BSTATS, world: function () { return WORLD; },
    statName: function (k) { return STATABBR[k] || k; }, iconBox: iconBox, money: money, short: short, ago: ago, el: el, showName: showName,
    where: buyWhere, sellerEl: sellerEl, ev: ev, ladderOf: ladderOf, gradeOf: gradeOf, lineInfo: lineInfo, natTotal: natTotal, scrollsPassed: scrollsPassed, pinBtn: pinBtn, placed: placed,
    openCopy: function (name, l, g) {
      var i = D && D.byName[name]; if (g === undefined) g = i && l ? gradeOf(i, l) : null;
      QROLL = null; window.__ladroll = g ? { n: name, k: "", v: 0, gid: g.id, at: Date.now() } : null;
      PICK_COPY = true; pick(name); jumpToCard();
    },
    openItem: function (name) { QROLL = null; window.__ladroll = null; PICK_COPY = true; pick(name); jumpToCard(); }
  };
  var dbReady = Promise.race([loadDB(), new Promise(function (ok) { setTimeout(ok, 2500); })]);
  // the lifetime totals don't need the item list: draw them now rather than after it (up to 2.5 s on a slow phone)
  try { lifeLoad(); } catch (e) {}
  if (ENGINE) { engineMain(); return; }
  // the Server switch at the top: both servers side by side with their game emblems, the one shown filled in. A tap on
  // the other goes to its board (the page reloads, so nothing carries over)
  // Switching worlds swaps boards in the page, no reload: each world's finished board is fetched in a helper worker
  // and kept, the other one quietly after the first is up, so a tap is a redraw (speed plan, Nov 28 2026). A page on the
  // raw listings, or a world whose board can't be fetched, reloads the old way.
  var WBOARD = {}, WSWITCH = 0, WNEWS = 0, PICKED = "", NOTESHUT = "";   // the world picked, and the note closed, also where the browser keeps nothing
  if (/&picked=1(&|$)/.test(location.search)) { PICKED = WORLD; try { history.replaceState(history.state, "", location.pathname + location.search.replace(/&picked=1(?=&|$)/, "") + location.hash); } catch (e) {} }
  function worldUi() {
    var sw = $("worldsw");
    if (sw) [].forEach.call(sw.querySelectorAll("button[data-world]"), function (b) {
      var w = b.getAttribute("data-world"), on = w === WORLD;
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.setAttribute("aria-label", on ? w + " prices, showing now" : "Show " + w + " prices");
    });
    document.body.classList.toggle("altworld", ALTW);
    // a link (or a ?w= address) shows its world for this visit only: the saved world stays, and the note offers one tap
    // back. A world the player picked needs no note, the Server switch shows it (owner, Dec 22 2026). × closes the note
    // for this visit
    var wn = $("worldnote"), sv = PICKED || savedWorld(), shut = ""; try { shut = sessionStorage.getItem("fm-note-shut") || ""; } catch (e) {}
    if (wn) {
      wn.querySelector("b").textContent = "Showing " + WORLD;
      wn.querySelector("span").textContent = "From the link you opened. Your board stays on " + sv + ".";
      var bk = $("worldback"); bk.textContent = "Back to " + sv; bk.setAttribute("data-to", sv);
      wn.hidden = WORLD === sv || shut === WORLD || NOTESHUT === WORLD;
    }
  }
  function savedWorld() { try { var w = localStorage.getItem("fm-world"); w = w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : "Windia"; return WORLDS.indexOf(w) >= 0 ? w : "Windia"; } catch (e) { return "Windia"; } }
  // Where the browser can't keep the pick, the address carries it over the reload; the page takes "picked" out at once,
  // so a copied address is a plain link
  var GOING = false;   // the page is on its way to another world
  window.addEventListener("pageshow", function (e) { if (e.persisted) GOING = false; });
  function worldGo(w) {
    GOING = true; try { localStorage.setItem("fm-world", w); } catch (e) {}
    location.href = "/" + (savedWorld() !== w ? "?w=" + w.toLowerCase() + "&picked=1" : w === "Windia" ? "" : "?w=" + w.toLowerCase());
  }
  function worldBoard(w) {
    if (WBOARD[w]) return Promise.resolve(WBOARD[w]);
    if (WBOARD["p" + w]) return WBOARD["p" + w];
    // Dec 6 2026: a download that stalls (no answer, no error) gives up after 30 s and frees its slot, so the next ask
    // starts a fresh one; before, the idle prefetch's stalled request held every later old-link lookup and world switch
    var pr = new Promise(function (res) {
      var done = false, fin = function (d) { if (done) return; done = true; clearTimeout(to); if (WBOARD["p" + w] === pr) delete WBOARD["p" + w]; if (d) WBOARD[w] = d; res(d || null); };
      var to = setTimeout(function () { fin(null); }, 30000);
      // Stage 5: note which of the server's boards this is. Without it the first switch to the other world asked the
      // server "anything newer?", had no record of what it already held, and downloaded the same board a second time
      // (about 1 MB sent, 6 MB to unpack for Zenith) right behind the switch, where it held up the next tap. The status
      // is the same 1 KB check snapRefresh makes. It only counts when it describes the board just downloaded: stamped
      // no earlier than the board and at most a minute after it (the server stamps it when the upload lands). Anything
      // else leaves things as they were, and the first refresh downloads again.
      var stp = CARD ? Promise.resolve(null) : fetch("https://api.maplefm.gg/data/snap-status?w=" + w.toLowerCase(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
      snapFetch(snapUrl(w)).then(function (j) { return j && (clock() || Date.now()) - j.at < 90 * 6e4 ? snapDecodeAsync(j) : null; }).then(function (d) {
        // Stage 6: the time rule is a guess. It is wrong if two boards for one world are built within a minute (a pump
        // restart) and the status read here is the second one's: the page would then hold the older board and believe it
        // had the newest. So: when the server says which board its status is for (st.board, the board's own stamp),
        // only an exact match counts. When it does not say, the guess is used and checked once by a real download two
        // minutes later (snapRefresh), far behind the switch, so a newer board is never passed over for long.
        if (d && d.snapAt) stp.then(function (st) {
          if (!st || !st.at || SNAP_SEEN[w]) return;
          if (st.board) { if (st.board === d.snapAt) SNAP_SEEN[w] = st.at; }
          else if (st.at >= d.snapAt && st.at - d.snapAt <= 60e3) { SNAP_SEEN[w] = st.at; SNAP_GUESS[w] = Date.now(); }
        });
        fin(d);
      }, function () { fin(null); });
    });
    WBOARD["p" + w] = pr; return pr;
  }
  function thinLine() { var c = navigator.connection; return !!(c && (c.saveData || /^(slow-2g|2g|3g)$/.test(c.effectiveType || ""))); }   // only some browsers say
  function switchWorld(w, visit) {
    // the world the page is in, pressed while another one is still on its way: the last press counts (Dec 27 2026)
    if (w === WORLD) { if (GOING) worldGo(w); else if (WWAIT) { WSWITCH++; WWAIT = false; livePill(); } return; }
    if (!SNAP_OK || hasRaw() || !D || !D.snap || ENGINE) { if (visit) { GOING = true; location.href = "/?" + (typeof visit === "string" ? visit + "&" : "") + "w=" + w.toLowerCase() + location.hash; return; } worldGo(w); return; }
    var seq = ++WSWITCH; WBOARD[WORLD] = D;
    var apply = function (d) {
      if (seq !== WSWITCH) return; WWAIT = false;
      if (!d) { if (visit) { GOING = true; location.href = "/?" + (typeof visit === "string" ? visit + "&" : "") + "w=" + w.toLowerCase() + location.hash; } else worldGo(w); return; }
      var left = WORLD; WORLD = w; ALTW = w !== "Windia"; D = d; WBOARD[w] = d; CHECKT = Date.now(); setTimeout(livePill, 8100); MKT.L = null; MKT.at = 0; megaClear(); lifeWorld(left);   // the player market is per world too
      if (!visit) PICKED = w;
      try { if (!visit) localStorage.setItem("fm-world", w); history.replaceState(history.state, "", "/" + (visit || w !== "Windia" ? "?w=" + w.toLowerCase() : "") + location.hash); } catch (e) {}
      FRESH_KEYS = {}; FRESH_T = 0; DIRTY = false; SIDX = null; lastBuild = Date.now(); worldUi(); render(); quietDrawn(); ev("#world:" + w);
      if (cardOpen() && state.sel) renderItem();
      // Newer listings and a newer board are asked for a second later (Dec 24 2026): unpacking a board that arrived at once
      // held up a tap straight back to the other world. Switching again before that starts the second over.
      FRESH_T = Date.now(); clearTimeout(WNEWS); WNEWS = setTimeout(function () {
        snapRefresh(); FRESH_T = 0; freshPoll();
        // opened in another world, now in Windia: the item window gets its "Full price history" button here too
        if (!ALTW && !PREV_ASKED) remotePreview(true).then(function () { if (cardOpen() && state.sel && !ALTW) renderItem(); });
      }, 1000);
    };
    if (WBOARD[w]) { apply(WBOARD[w]); return; }
    WWAIT = true; livePill();
    worldBoard(w).then(apply);
  }
  (function () {
    var sw = $("worldsw");
    if (sw) [].forEach.call(sw.querySelectorAll("button[data-world]"), function (b) {
      var w = b.getAttribute("data-world");
      b.addEventListener("click", function () { switchWorld(w); });
    });
    worldUi();
    if ($("worldback")) $("worldback").addEventListener("click", function () { switchWorld(this.getAttribute("data-to") || "Windia"); });
    if ($("worldnotex")) $("worldnotex").addEventListener("click", function () { NOTESHUT = WORLD; try { sessionStorage.setItem("fm-note-shut", WORLD); } catch (e) {} worldUi(); var on = document.querySelector('#worldsw [aria-pressed="true"]'); if (on) on.focus({ preventScroll: true }); });
  })();
  mark("start"); render(); try { if (MAINT) renderMaint(); } catch (e) {} mark("render0"); rotateFinder(); remotePreview(); window.FM_T0 = T0;
  // the server's finished board first; the raw listings follow when the page is idle (straight away for deal holders)
  var SNAP_OK = false, SNAP_SEEN = {}, SNAP_GUESS = {}, SNAP_DONE = null;   // SNAP_GUESS: when a world's status was taken on the time rule alone
  // Club and Mega Deals members stay on the server's board too (Nov 28 2026): the raw listings are 55 MB now and the
  // 15-second delta the club engine read (/data/live?after=) ran out of CPU on the server, so members got no updates
  // at all. They get new listings from the live lane like everyone else, without the 10-minute deal hold.
  function rawWanted() { if (CARD) return Promise.resolve(false); return (SNAP_DONE || Promise.resolve()).then(function () { return !SNAP_OK || hasRaw() || !D || !D.snap; }, function () { return true; }); }
  // a newer copy of the server's board replaces this one, unless this browser has moved on to the raw listings
  function snapRefresh() {
    if (!SNAP_OK || hasRaw() || document.hidden) return;
    var w = WORLD;
    // a 1 KB check first: the board itself (about 3 MB sent, 24 MB unpacked) only downloads when the server has a newer one
    fetch("https://api.maplefm.gg/data/snap-status?w=" + w.toLowerCase(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (st) {
      // a status adopted on the time rule alone is checked by one real download once it is two minutes old
      var check = SNAP_GUESS[w] && Date.now() - SNAP_GUESS[w] > 120e3 && !(st && st.board);
      if (st && st.board && D && D.snap && st.board === D.snapAt && w === WORLD) { SNAP_SEEN[w] = st.at; SNAP_GUESS[w] = 0; return null; }   // exact: this is the board on screen
      var differs = st && st.board && D && D.snap && w === WORLD && st.board !== D.snapAt;   // exact: the server's board is not the one on screen
      if (st && st.at && st.at === SNAP_SEEN[w] && !check && !differs) return null;
      if (check || (st && st.board)) SNAP_GUESS[w] = 0;
      if (st && st.at) SNAP_SEEN[w] = st.at;
      return snapFetch(snapUrl(w));
    }).then(function (j) {
      if (!j || !D || !D.snap || w !== WORLD || j.at <= D.snapAt || hasRaw()) return;
      return snapDecodeAsync(j).then(function (d) {
      if (!d || !D || !D.snap || D.engine || hasRaw() || w !== WORLD) return;
      D = d; WBOARD[w] = d; lastBuild = Date.now(); DIRTY = false; SIDX = null; quietRender();
      FRESH_KEYS = {}; FRESH_T = 0; freshPoll();
      });
    }).catch(function () {});
  }
  // ---------- live listings on the server's board
  // The server's board is rebuilt after each pump pass (every 4 to 6 minutes). New shop listings reach the Worker's fast
  // lane within seconds, so every 20 seconds the page asks for them (/data/fast, a few KB) and puts each one into its
  // item: Where to buy, Cheapest now, the listing count. Typical prices and sales wait for the next board, which has
  // them for sure. Deals 20%+ under typical stay back for their first 10 minutes for non-members (the server holds them
  // too). An item the board doesn't have yet, buy posts, chat and other worlds wait for the next board.
  var FRESH_KEYS = {}, FRESH_N = 0;
  function freshKey(s, i, u, q) { return String(s).toLowerCase() + "|" + i + "|" + u + "|" + q; }
  function repick(i, now, less) {
    // Cheapest now, by the build's own rule: the cheapest shop listing still up, never a price at a small slice of typical
    // the same rule and the same fresh-first pick as the build (Stage 5): this used to take the plain cheapest, so a
    // new listing arriving could put an older, cheaper one back as Cheapest now until the next full refresh
    var pickF = cheapestNow(i, now) || null; i.bestAt = now;
    if ((pickF || less) && pickF !== i.bestL) {
      i.bestL = pickF; i.best = pickF ? pickF.u : 0;
      // equips: deals are judged per roll, which the next board works out; everything else against typical, as the build does
      if (!i.equip) i.deal = cutNow(i, pickF);
    }
    i._cb = undefined;   // the cheapest clean copy is worked out again from the new list
    i._lad = null;   // equips: the roll ladder and its Where to buy work themselves out again from the new list
  }
  function freshApply(docs) {
    if (!D || !D.snap || D.engine || hasRaw() || !Array.isArray(docs)) return 0;
    var now = Date.now(), touched = [], added = 0;
    // an item's listings by price, sorted out once: every scanned row used to look through all listings of its item and
    // write a key for each (Dec 27 2026)
    var BYU = new Map();
    function at(i, u) { var ls = i.buy || i.asks, e = BYU.get(i); if (!e || e.ls !== ls) { e = { ls: ls, u: new Map() }; ls.forEach(function (x) { var a = e.u.get(x.u); if (a) a.push(x); else e.u.set(x.u, [x]); }); BYU.set(i, e); } return e.u.get(u) || []; }
    // each world's board takes only its own fast rows: Windia's have no world label, Zenith's say Zenith (Nov 29 2026)
    docs.forEach(function (d) {
      if (!d || d.src !== "watcher-shop" || !Array.isArray(d.rows)) return;
      var by = String(d.who || "Guest").slice(0, 16);
      d.rows.forEach(function (r) {
        if (!r || r.so || r.k === "b" || (ALTW ? r.w !== WORLD : r.w) || !r.s || !r.i || !(r.p > 0)) return;
        var sl = String(r.s).toLowerCase(); if (ownShop(sl)) return;
        var cn = canon(r.i), name = snapScroll(cn.n), i = D.byName[name];
        if (!i || !Array.isArray(i.asks)) return;
        var set = i.cat === "Stars", qty = r.q || 1, guess = 0, t = (r.t || 0) * 1000 || now;
        // a stack read as one, the same check the full build makes (crates come in 11s)
        var ub0 = UB[name] || sumUB()[name]; if (!set && qty === 1 && ub0 && r.p > ub0.each * 4 && r.p / ub0.n >= ub0.each / 2 && r.p / ub0.n <= ub0.each * 2) { qty = ub0.n; guess = 1; }
        var u = set ? r.p : r.p / qty;
        if (now - t > DAY || t > (clock() || now) + 120e3) return;
        if (+r.t > 0 && t > scanLast()) D._scanF = t;   // only a time of its own counts
        if (i.typ >= 2000 && u < i.typ * 0.03) return;                                  // "1 for 1 mesos": a misread
        if (i.typ > 0 && u > i.typ * 1000) return;                                      // a placeholder price (111,111,111,111): the build hides these too
        var k = freshKey(r.s, name, u, set ? 1 : qty);
        // already on the board: the same seller, item, price and bundle seen in the last day is the same listing, now seen again
        var same = null; at(i, u).some(function (x) { if (!x.chat && freshKey(x.s, x.i, x.u, x.q) === k && Math.abs(x.t - t) < DAY) { same = x; return true; } return false; });
        if (same) { if (!guess && qty > 1 && same.qg === 1) { same.qg = 2; touched.push(i); } if (t > same.t) { same.t = t; same.st = "up"; markOne(same); touched.push(i); } return; }   // seen in the shop again: still up, also after a report older than this scan
        if (!DEALS_ON && heldBy(i, { i: name, u: u, t: t, x: r.x || null, xt: r.xt || null, xj: r.xj || "", xn: r.xn || "" }, now)) return;           // the members' head start (a listing already here was public before)
        if (FRESH_KEYS[k]) return;
        var room = fixRoom(r.r) || "";
        var l = { i: name, raw: r.i, tl: cn.tl, s: r.s, p: r.p, q: set ? 1 : qty, u: u, n: set ? qty : 0, so: false, b: false, r: room, c: r.c || 0, t: t, tx: !!r.t, chat: false, ns: false,
          who: by, stream: false, sk: by + "|" + r.s + "|" + d.at, x: r.x || null, xt: r.xt || null, v: "", vt: 0, xn: r.xn || "", xj: r.xj || "", mg: "", sn: 0, st: "up", sold: 0, live: true };
        if (guess) l.qg = 1;   // worked out, not read: the same mark the full build sets
        if (r.sh) l.sh = String(r.sh).slice(0, 60);
        if (typeof r.sx === "number" && typeof r.sy === "number") { l.sx = r.sx; l.sy = r.sy; }
        FRESH_KEYS[k] = 1; added++;
        i.asks.unshift(l); if (i.all) i.all.push(l); if (D.L) D.L.push(l);
        if (i.asksN != null) i.asksN++;
        i.buy = (i.buy || []).concat([l]).sort(function (a, b) { return a.u - b.u || b.t - a.t; });
        touched.push(i);
      });
    });
    touched.forEach(function (i) {
      repick(i, now);
    });
    if (added || touched.length) {
      FRESH_N += added; LIVE_ADD.life += added; LIVE_ADD.active += added;
      if (added) try { renderStats(); } catch (e) {}
      D.latest = Math.max(D.latest || 0, now);
      // a soft tint on the rows that just got a new listing, so an update is noticed without anything jumping
      touched.forEach(function (i) { TINT[i.item] = 1; }); quietRender();
    }
    return added;
  }
  // The tint comes with that redraw, so after a scroll has stopped, and goes only on rows on the screen. It fades on every
  // frame for 2.4 seconds, and each of those frames draws the whole list again: with 20 rows tinted anywhere in the list, a
  // phone scrolling through a price update dropped about a quarter of its frames (Dec 22 2026; the third pass of
  // tests/speed-budget.cjs showed it)
  var TINT = {};
  function tint() {
    var names = TINT; TINT = {}; if (!Object.keys(names).length) return;
    [].filter.call(document.querySelectorAll("#rows > tr[data-item], .rowg > tr[data-item]"), function (tr) {
      if (!names[tr.getAttribute("data-item")]) return false;
      var b = tr.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight;
    }).forEach(function (tr) { tr.classList.add("justin"); });
  }
  var FRESH_T = 0, CLUBQ_T = 0, OUTS = OUTS || 0;   // OUTS counts sign-outs
  function freshPoll() {
    if (!D || !D.snap || hasRaw() || document.hidden || Date.now() - FRESH_T < (DEALS_ON ? 12e3 : 18e3)) return;
    var asked = FRESH_T = Date.now(), w0 = WORLD, out = OUTS, club = DEALS_ON && !!ME_ACCT;
    var fw = ALTW ? "world=" + WORLD.toLowerCase() : "";
    // members ask with their sign-in and get the lane without the deal hold; everyone else gets the shared, cached copy
    fetch("https://api.maplefm.gg/data/fast" + (DEALS_ON ? "?club=1" + (fw ? "&" + fw : "") : fw ? "?" + fw : ""), DEALS_ON ? { cache: "no-store", credentials: "include" } : { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (out !== OUTS) return;   // signed out since it was asked
      // the members' answer says so itself. Without that word the sign-in has ended or the role is gone: the account is asked
      if (club && j && !j.club && Date.now() - CLUBQ_T > 6e4) { CLUBQ_T = Date.now(); acctLoad(); }
      if (w0 !== WORLD) return; var ok = !!(j && Array.isArray(j.docs)); if (ok) clockSet(+j.at);
      if (ok) window.FM_FRESH = { at: Date.now(), n: freshApply(j.docs), total: FRESH_N };
      pillHeard(ok, asked);
    }).catch(function () { if (out === OUTS) pillHeard(false, asked); });
  }
  // Signed out: what only a member was sent leaves the page and this browser at once, also in the site's other open tabs.
  // The listings of the live lane go, from both worlds' boards; the ones everyone may see come back with the next answer
  function outOf(i, now) {
    var pub = function (l) { return !l.live; }, n = (i.buy || []).length + (i.asks || []).length;
    ["buy", "asks", "all"].forEach(function (k) { if (Array.isArray(i[k])) i[k] = i[k].filter(pub); });
    var gone = n - (i.buy || []).length - (i.asks || []).length; if (!gone) return;
    if (i.asksN != null) i.asksN = Math.max(i.asks.length, i.asksN - gone);
    if (i.soldL && i.soldL.live) i.soldL = null;
    repick(i, now, true);
  }
  // the browser's own notes of what was pinged: seller, item and price of each
  function memberNotes() {
    ["fm-deal-seen", "fm-under-seen"].forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} });
    DSEEN = {}; USEEN = {}; uArmed = false; seenDeals = null;
    // a board this page built itself, without the server's, was saved for a quick start with what the member saw
    var own = function (b) { return b && !b.snap && !b.preview; };
    ["fm-summary-zenith"].concat(own(D) || own(WBOARD.Windia) ? ["fm-summary"] : []).forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} });
  }
  function memberOut() {
    memberNotes(); armed = false; ALERTHOT = []; OUTS++; shutOut();
    // the stat alerts are this player's own: the list goes, and so does the window that shows it
    ALERTS = ALERTS_OK = null; UNSAVED = []; var ad = $("alertdlg"); if (ad && ad.dataset.own) { ad.textContent = ""; ad.removeAttribute("data-own"); if (ad.open) ad.close(); }
    if (titleTimer) { clearInterval(titleTimer); document.title = baseTitle; }
    var held = DEALS_ON || MEGA; megaClear(); RSMEMO = null; if (!held) return;
    if (CAME) { CAME = null; if (window.FMEQB && FMEQB.came) FMEQB.came(null); }
    var now = Date.now(); [D].concat(Object.keys(WBOARD).map(function (k) { return WBOARD[k]; })).forEach(function (b, n, all) {
      if (!b || !b.list || all.indexOf(b) !== n) return;
      b.list.forEach(function (i) { outOf(i, now); }); if (b.L) b.L = b.L.filter(function (l) { return !l.live; }); b._lst = null;
    });
    FRESH_KEYS = {}; FRESH_T = 0;
    if (D && D.engine) { D = null; ENG.seq++; }   // that board was built from the members' listings
    var was = state.tab; setClub(false);
    ["alert-list", "alert-count"].forEach(function (id) { $(id).textContent = ""; }); $("alert").hidden = true;
    hideHov(); if ($("hov")) $("hov").textContent = "";
    // the tabs behind this one keep what they last showed until they are opened again: all are drawn anew
    if (D) [["prices", renderPrices], ["deals", renderDeals], ["mega", function () { renderMega(true); }], ["sell", renderSell], ["pos", renderPos]].forEach(function (t) { if (state.tab !== t[0]) { var c = $("count").textContent; t[1](); $("count").textContent = c; } });
    if (FMFRONT.out) FMFRONT.out();   // the deals beside the prices, and one item's facts in their place
    if (was !== state.tab) try { history.replaceState(history.state, "", location.pathname + location.search); } catch (e) {}
    if (!D) getBundle(); else freshPoll();
  }
  // the other open tabs, and a page the browser kept for Back, hear of it through this note: only a time. The
  // notes go first, which leaves room for it in a browser whose storage is full
  var OUTAT = getLS("fm-out-at");
  function tokGone() { return !!(window.fmTokGone && window.fmTokGone()); }
  function outTell() {
    memberNotes(); var t = String(Date.now());
    // no room even now: the quick start goes, the next visit fetches it again
    try { localStorage.setItem("fm-out-at", t); } catch (e) { try { localStorage.removeItem("fm-summary"); localStorage.setItem("fm-out-at", t); } catch (e2) {} }
    OUTAT = getLS("fm-out-at"); memberOut();
  }
  function outHeard() {
    var t = getLS("fm-out-at"), gone = tokGone(); if (t === OUTAT && !gone) return;
    OUTAT = t; memberOut(); acctLoad();
  }
  // where the note found no room, the sign-in that left the browser says the same
  window.addEventListener("storage", function (e) { if (e.key === "fm-out-at") outHeard(); else if (e.key === "fm-tok" && !e.newValue) setTimeout(outHeard, 1500); });
  window.addEventListener("pageshow", function (e) { if (e.persisted) outHeard(); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden) outHeard(); });
  setInterval(freshPoll, 5000);   // a cheap check; freshPoll itself waits 15 seconds (members) or 20 (everyone) between asks
  document.addEventListener("visibilitychange", function () { if (!document.hidden) freshPoll(); });
  (function (w) { fetch("https://api.maplefm.gg/data/snap-status?w=" + w.toLowerCase(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (st) { if (st) lastUp(w, st.error ? -1 : st.at || 0); if (st && st.at && !SNAP_SEEN[w]) SNAP_SEEN[w] = st.at; }).catch(function () {}); })(WORLD);
  SNAP_DONE = SNAP_P.then(function (j) { return snapDecodeAsync(j); }).then(function (d) {
    SNAP_P = Promise.resolve(null);   // let go of the download: it kept the first board for the whole visit, beside each newer one
    if (D && D.engine) return;   // the club engine's board already landed
    if (CARD && !d) { cardSay({ failed: 1 }); return; }   // a card never builds the whole board itself
    if (!d || hasRaw() || (D && !D.preview && !D.snap && D.list.length)) { getBundle(); return; }
    if (!CARD && (clock() || Date.now()) - d.snapAt > 90 * 6e4) { lastUp(WORLD, d.snapAt); getBundle(); return; }   // stale copy: build it here instead
    D = d; WBOARD[WORLD] = d; CHECKT = Date.now(); setTimeout(livePill, 8100); SNAP_OK = true; lastBuild = Date.now(); DIRTY = false; SIDX = null; mark("snap"); if (CARD) redraw(); else afterPress(ownRedraw); if (!BUILDING) mark("live");
    setInterval(snapRefresh, 90000);
    freshPoll();
    // the other world's board, fetched once this one is up and the page is quiet, so the switch is instant. A phone
    // on Zenith skips fetching Windia's (24 MB unpacked) until asked.
    var other = WORLD === "Windia" ? "Zenith" : "Windia";
    if (CARD) {
      // the popup's own way out to the item's full page and to the price board, beside the close button
      var meta = document.querySelector("#side .wtitle .meta");
      if (meta && !meta.querySelector(".cgo")) {
        var mk = function (t, href) { var a = el("a", "cgo", t); a.href = href; a.setAttribute("data-go", ""); return a; };
        var pg = /[?&]page=([a-z0-9-]+)/.exec(location.search);   // the page around the card knows when the item has its own page
        if (pg || ITEMPAGES[CARD]) meta.insertBefore(mk("Full page", "/item/" + (pg ? pg[1] : itemSlug(CARD)) + "/" + (WORLD !== "Windia" ? "?w=" + WORLD.toLowerCase() : "")), meta.firstChild);   // in the card's world
        meta.insertBefore(mk("Price board", "/" + (WORLD !== "Windia" ? "?w=" + WORLD.toLowerCase() : "") + "#item=" + encodeURIComponent(CARD)), meta.firstChild);
      }
      cardSay({ ready: 1, at: d.snapAt || 0 }); return;
    }
    // Nor does anyone on data saver or a 2G or 3G line: they may never look at it, and it comes ahead of the pictures they do
    if (!(LITE && other === "Windia") && !thinLine()) setTimeout(function () { var go = function () { if (!hasRaw()) worldBoard(other); }; if (window.requestIdleCallback) requestIdleCallback(go, { timeout: 4000 }); else go(); }, 3000);
  });
  dbReady.then(function () { poll(); setInterval(poll, 60000); }); setInterval(renderMaint, 60000);
})();
