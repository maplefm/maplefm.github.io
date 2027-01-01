// The test data privacy standard, tested (Dec 15 2026). No browser, no network. Every person and contact detail in this
// file is invented for the test: names like "Ada Example", the address example.test, and ids that are plainly not real.
// Run: node tests/privacy-selftest.cjs
const fs = require("fs"), path = require("path"), zlib = require("zlib"), os = require("os");
const P = require("./privacy.cjs"), fx = require("./fixture.cjs");
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (c || !note ? "" : " | " + String(note).slice(0, 260)));
const J = (o) => Buffer.from(JSON.stringify(o));
const FAKE_ID = "9".repeat(18), FAKE_MAIL = "ada" + "@" + "example.test", FAKE_TAG = "ada.example#0001", FAKE_LINK = "https://chat.example.test/u/ada";
const game = { url: "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/itemdb.json", status: 200, type: "application/json", buf: J({ source: "test", kinds: ["Shield", "Glove"], items: [["Pan Lid", "Shield"], ["Work Gloves", "Glove"], ["Elixir", "Use"]] }) };
const me = { url: "https://api.maplefm.gg/me", status: 200, type: "application/json", buf: J({ signedIn: false }) };
const listing = (extra) => Object.assign({ id: "abc123", item: "Pan Lid", qty: 1, price: 67, stats: "", note: "msg me, " + FAKE_TAG, ign: "AdaExample", seller: { id: FAKE_ID, name: "ada.example", avatar: FAKE_LINK + "/a.png", trades: 3 },
  seen: { at: 5, price: 60 }, created: 1, updated: 2, expires: 3, status: "open", source: "site", thread: FAKE_LINK, url: "https://maplefm.gg/market.html#l=abc123", detail: "meet at " + FAKE_MAIL, shot: "x.png", world: "Windia" }, extra || {});
const market = (url, l) => ({ url, status: 200, type: "application/json", buf: J({ at: 5, listings: l || [listing()] }) });
const run = (entries) => P.sanitize([game, me].concat(entries));
const text = (res, kind) => res.entries.filter((e) => e.kind === kind).map((e) => e.buf.toString()).join("\n");
const fails = (entries, reason) => { try { run(entries); return false; } catch (e) { return e instanceof P.PrivacyError && (!reason || e.reason === reason); } };   // true only for a refusal, and for the reason named
const LEAKS = /ada|example\.test|9{18}|AdaExample|msg me|meet at|abc123|x\.png|#0001/i;

// ---- A. the player market is built from approved fields only
let r = run([market("https://api.maplefm.gg/market?world=Windia")]), m = text(r, "market");
ok("A1 a listing keeps item, price, count and times, and loses every detail of the seller", /"item":"Pan Lid"/.test(m) && /"price":67/.test(m) && /"trades":3/.test(m) && !LEAKS.test(m), m);
ok("A2 the seller becomes Member 1, with no picture, note, thread or shot", /"name":"Member 1"/.test(m) && /"avatar":""/.test(m) && /"note":""/.test(m) && /"thread":""/.test(m) && /"shot":""/.test(m) && /"detail":""/.test(m));
// the reviewer's first finding: an unexpected new field holding contact details was kept
r = run([market("https://api.maplefm.gg/market?world=Windia", [listing({ contact: "reach " + FAKE_MAIL, social: { handle: "@ada_example", id: FAKE_ID } })])]); m = text(r, "market");
ok("A3 REVIEWER 1: a field the standard has never seen is dropped, whatever it holds", !/contact|social|handle/.test(m) && !LEAKS.test(m), m);
ok("A4 and the drop is counted in the report, by position only", Object.keys(r.report.notes).some((k) => /dropped_field market\.listings/.test(k)) && !LEAKS.test(JSON.stringify(r.report)), JSON.stringify(r.report));
// the reviewer's second finding: the same address with a trailing slash went through untouched
for (const [name, u] of [["a trailing slash", "https://api.maplefm.gg/market/?world=Windia"], ["two trailing slashes", "https://api.maplefm.gg/market//"], ["capital letters in the path", "https://api.maplefm.gg/Market?world=Zenith"], ["the short world parameter", "https://api.maplefm.gg/market?w=zenith"], ["no parameter at all", "https://api.maplefm.gg/market"]]) {
  m = text(run([market(u)]), "market");
  ok("A5 REVIEWER 2: the market address with " + name + " is still rebuilt", /"name":"Member 1"/.test(m) && !LEAKS.test(m), m);
}
m = text(run([market("https://api.maplefm.gg/market?world=Windia", [listing({ item: "Ada Example's stuff" }), listing({ item: "Work Gloves", stats: "call ada" }), listing({ seller: null, seen: null }), "not a listing", null])]), "market");
ok("A6 a listing whose item is not a game item is dropped; unknown words in stats are emptied; a missing seller or a non-listing does not break it", JSON.parse(m).listings.length === 2 && !LEAKS.test(m) && /"stats":""/.test(m), m);
m = text(run([market("https://api.maplefm.gg/market", [listing({ item: "Pan Lid", nested: { deep: [{ who: "ada", mail: FAKE_MAIL }] }, sellerName: "Ada Example", discord_id: FAKE_ID, owner: { name: "Ada" } })])]), "market");
ok("A7 nested personal details and alternative field names are dropped with the field", !LEAKS.test(m) && !/nested|sellerName|discord_id|owner/.test(m), m);
m = text(run([{ url: "https://api.maplefm.gg/public/supporters", status: 200, type: "application/json", buf: J([{ ign: "AdaIgn", name: "Ada Example", tier: "Elixir", lifetime: true, email: FAKE_MAIL }]) }]), "supporters");
ok("A8 a supporter keeps the tier and loses the name and anything else", m === '[{"ign":"Supporter1","name":"Supporter 1","tier":"Elixir","lifetime":true}]', m);
m = text(run([{ url: "https://api.maplefm.gg/public/gone", status: 200, type: "application/json", buf: J({ need: 2, items: { "adaexample|pan lid|500": [1, 2], "x|not an item zz|5": [1, 2], "bad": 1 } }) }]), "gone");
ok("A9 removed listings keep item and price under a made-up seller; an entry that does not fit is dropped", /^\{"need":2,"items":\{"seller00001\|pan lid\|500":\[1,2\]\}\}$/.test(m), m);
m = text(run([{ url: "https://api.maplefm.gg/public/kofi-income", status: 200, type: "application/json", buf: J({ days: 28, total: 999, payments: 7, weeks: [1, 2, 3, 4], payer: "Ada" }) }]), "kofi");
ok("A10 the owner's own income figures are never recorded", m === '{"days":28,"total":0,"payments":0,"weeks":[0,0,0,0]}', m);
m = text(run([{ url: "https://maplefm.gg/download/version.json", status: 200, type: "application/json", buf: J({ version: "1.2.3", date: "2026-12-01", notes: "thanks Ada Example", sha256: "a".repeat(64), size: 5, pip: ["x"], sig: "A".repeat(60), history: [{ version: "1.2.2", date: "2026-11-01", notes: "fix for Ada" }] }) }]), "version");
ok("A11 release notes are free text, so they are emptied", !/ada/i.test(m) && /"version":"1\.2\.3"/.test(m) && /"notes":""/.test(m), m);

// the finished board says which world it is (Jan 1 2027)
const snap = (world) => ({ url: "https://api.maplefm.gg/data/snap?w=windia", status: 200, type: "application/json", buf: J({ ...(world === undefined ? {} : { world }), v: 3, at: 5, T: 5, n: 0, cols: {}, words: {}, kinds: {}, D: {} }) });
m = run([snap("Windia")]).entries.map((e) => e.buf.toString()).find((x) => x.includes('"cols"')); ok("A12 the finished board keeps the name of its world", JSON.parse(m).world === "Windia", m);
m = run([snap()]).entries.map((e) => e.buf.toString()).find((x) => x.includes('"cols"')); ok("A13 and a board that names none gets none", !("world" in JSON.parse(m)), m);
ok("A14 anything else in its place is refused", fails([snap("Ada Example")], "unknown_text") && fails([snap({ who: "ada" })], "unknown_text") && fails([snap(null)], "unknown_text"));

// ---- B. what fails the recording outright
ok("B1 an address the standard does not know", fails([{ url: "https://api.maplefm.gg/admin/accounts", status: 200, type: "application/json", buf: J({}) }], "address_unknown"));
ok("B2 an unknown host", fails([{ url: "https://chat.example.test/market", status: 200, type: "application/json", buf: J({}) }], "address_unknown_host"));
ok("B3 an unknown query parameter", fails([market("https://api.maplefm.gg/market?world=Windia&user=ada")], "address_unknown_query"));
ok("B4 a credential in the address", fails([market("https://api.maplefm.gg/market?token=abc")], "address_holds_credentials") === true && fails([market("https://ada:pw@api.maplefm.gg/market")], "address_holds_credentials") === true);
ok("B5 a long opaque value in the address is treated as a credential", fails([market("https://api.maplefm.gg/market?world=" + "k".repeat(30))], "address_holds_credentials"));
ok("B6 a redirected answer", fails([Object.assign(market("https://api.maplefm.gg/market"), { status: 302 })], "redirected_answer"));
ok("B7 an answer that is not OK", fails([Object.assign(market("https://api.maplefm.gg/market"), { status: 500 })], "answer_not_ok"));
ok("B8 an empty answer", fails([Object.assign(market("https://api.maplefm.gg/market"), { buf: Buffer.alloc(0) })], "empty_answer"));
ok("B9 a body that is not JSON", fails([Object.assign(market("https://api.maplefm.gg/market"), { buf: Buffer.from("<html>Ada Example</html>") })], "not_json"));
ok("B10 an unexpected content type", fails([Object.assign(market("https://api.maplefm.gg/market"), { type: "text/html" })], "unexpected_content_type"));
ok("B11 a recording made while signed in", fails([{ url: "https://api.maplefm.gg/me", status: 200, type: "application/json", buf: J({ signedIn: true, name: "Ada" }) }], "signed_in_recording"));
ok("B12 a changed shape (the market's listings are no longer a list)", fails([{ url: "https://api.maplefm.gg/market", status: 200, type: "application/json", buf: J({ at: 1, listings: { a: 1 } }) }], "shape"));
ok("B13 plain http", fails([market("http://api.maplefm.gg/market")], "address_not_https"));
ok("B14 a picture that is not a small GIF or PNG", fails([{ url: "https://maplefm.gg/data/sprite/3.gif", status: 200, type: "image/gif", buf: Buffer.from("<svg>ada</svg>") }], "not_a_sprite"));
ok("B15 game data that holds a contact detail", fails([Object.assign({}, game, { url: "https://maplefm.gg/data/mobs.json", buf: J({ Snail: [1], note: "mail " + FAKE_MAIL }) })], "denied_email"));
const errText = (() => { try { run([market("https://api.maplefm.gg/market?user=" + FAKE_MAIL)]); } catch (e) { return e.message; } })();
ok("B16 a failure names the reason and the position, never the value", errText && !LEAKS.test(errText), errText);

// ---- C. board data: names are made up, numbers stay, unknown text fails
const fast = (rows, who, extra) => ({ url: "https://api.maplefm.gg/data/fast", status: 200, type: "application/json", buf: J({ at: 9, docs: [Object.assign({ at: "2026-12-14T01:02:03.000Z", src: "shop", who: who || "AdaScans", inbox: "fast-9f9f", day: "2026-12-14", fast: 1, rows }, extra || {})] }) });
const row = (x) => Object.assign({ s: "AdaExample", i: "Pan Lid", p: 500, q: 1, t: 1797309668, r: "Pan", c: 3, sh: "Ada's bargain bin", sx: 1, sy: 2, x: { WDEF: 44, SLOTS: 7 } }, x || {});
r = run([fast([row(), row({ s: "adaexample", p: 600 }), row({ s: "OtherOne", sh: "" })])]); m = text(r, "fast");
const fj = JSON.parse(m).docs[0];
ok("C1 seller, shop sign, scanner and install tag become made-up names; item, price and stats stay", fj.rows[0].s === "Seller00001" && fj.rows[0].sh === "Shop 00001" && fj.who === "Scanner001" && fj.inbox === "fast-tag001" && fj.rows[0].i === "Pan Lid" && fj.rows[0].p === 500 && fj.rows[0].x.WDEF === 44 && !LEAKS.test(m), m);
ok("C2 one person gets one made-up name, whatever the capitals", fj.rows[1].s === "seller00001" && fj.rows[2].s === "Seller00002" && fj.rows[2].sh === "");
ok("C3 text outside a name position that is not made of game or site words fails the recording", fails([fast([row({ memo: "ask ada tonight" })])], "unknown_text") === true && fails([fast([row({ i: "Ada Example's lid" })])], "unknown_text") === true);
ok("C4 a field name that is not made of known words fails the recording", fails([fast([row()], null, { adaexample: 1 })], "unknown_key"));
ok("C5 a contact detail made of ordinary characters still fails, by pattern", fails([fast([row({ r: FAKE_MAIL })])]) === true && fails([fast([row({ r: FAKE_ID })])]) === true && fails([fast([row({ r: "https://chat.example.test/x" })])]) === true);
ok("C6 a number too large to be a count, a price or a time fails", fails([fast([row({ p: 123456789012345680 })])], "number_too_large"));
ok("C7 a name position holding something that is not text fails", fails([fast([row({ s: { name: "Ada" } })])]) === true);
const ranks = { url: "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/ranks.json", status: 200, type: "application/json", buf: J({ as: { "9f9f": "AdaScans" }, fold: { "AdaScans-9f9f": "AdaScans" }, stream: ["AdaLive"], tz: "America/New_York", updated: "2026-12-14T00:00:00Z", who: { AdaScans: { "2026-12-14": [1, 2, 3] }, adascans: { "2026-12-13": [1, 2, 3] } } }) };
r = run([ranks, fast([row()])]); m = text(r, "ranks");
ok("C8 the ranks keep their numbers under made-up scanners, and agree with the fast lane's name for the same scanner", /"Scanner001":\{"2026-12-14":\[1,2,3\]\}/.test(m) && /"scanner001":/.test(m) && /"tag001":"Scanner001"/.test(m) && JSON.parse(text(r, "fast")).docs[0].who === "Scanner001" && !LEAKS.test(m), m);
ok("C9 the report holds counts only", !LEAKS.test(JSON.stringify(r.report)) && r.report.made_up_names.scanner === 2, JSON.stringify(r.report));

// ---- D. the committed pack, read as committed: gzip and all
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "privacy-"));
const write = (entries) => { const d = path.join(tmp, "p" + Math.random().toString(36).slice(2)); const res = run(entries); fs.mkdirSync(d); const ents = {};
  res.entries.forEach((e, i) => { const f = ("0".repeat(16) + i.toString(16)).slice(-16) + ".gz"; fs.writeFileSync(path.join(d, f), zlib.gzipSync(e.buf)); ents[e.url] = { status: 200, type: e.type, file: f, bytes: e.buf.length }; });
  fs.writeFileSync(path.join(d, "vocab.txt.gz"), zlib.gzipSync(Buffer.from(res.vocab.join("\n")))); fs.writeFileSync(path.join(d, "index.json"), JSON.stringify({ at: 1, standard: 2, entries: ents })); return d; };
const base = [market("https://api.maplefm.gg/market?world=Windia"), fast([row()]), ranks, { url: "https://api.maplefm.gg/public/supporters", status: 200, type: "application/json", buf: J([{ ign: "a", name: "b", tier: "Elixir", lifetime: false }]) }];
const good = write(base);
ok("D1 a pack built under the standard verifies clean", P.verify(good).length === 0, P.verify(good).join("; "));
ok("D2 the committed pack market-a verifies clean", P.verify(path.join(fx.ROOT, "market-a")).length === 0, P.verify(path.join(fx.ROOT, "market-a")).slice(0, 3).join("; "));
// planted violations: each one is written straight into the compressed file, as a careless commit would
const plant = (kindRe, change) => { const d = write(base), ix = JSON.parse(fs.readFileSync(path.join(d, "index.json"))); const [u, e] = Object.entries(ix.entries).find(([u]) => kindRe.test(u)); const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(d, e.file))).toString()); const out = change(j, d, ix); fs.writeFileSync(path.join(d, e.file), zlib.gzipSync(Buffer.from(typeof out === "string" ? out : JSON.stringify(out === undefined ? j : out)))); return P.verify(d); };
const caught = (name, kindRe, change, want) => { const bad = plant(kindRe, change); ok("D planted: " + name, bad.length > 0 && (!want || bad.some((b) => b.includes(want))) && !LEAKS.test(bad.join(" ")), bad.join("; ") || "not caught"); };
caught("a real-looking seller name in the fast lane", /data\/fast/, (j) => { j.docs[0].rows[0].s = "AdaExample"; }, "real_name_in_name_position");
caught("a real-looking shop sign", /data\/fast/, (j) => { j.docs[0].rows[0].sh = "Ada's bargain bin"; }, "real_name_in_name_position");
caught("a real-looking scanner on a document", /data\/fast/, (j) => { j.docs[0].who = "AdaScans"; }, "real_name_in_name_position");
caught("a real install tag", /data\/fast/, (j) => { j.docs[0].inbox = "fast-9f9f"; }, "real_tag");
caught("free text in a new field", /data\/fast/, (j) => { j.docs[0].rows[0].memo = "ask ada tonight"; }, "unknown_text");
caught("an e-mail address in a field of ordinary words", /data\/fast/, (j) => { j.docs[0].rows[0].r = FAKE_MAIL; }, "denied_email");
caught("a Discord-length id", /data\/fast/, (j) => { j.docs[0].rows[0].r = FAKE_ID; }, "denied_discord_id");
caught("a link to another site", /data\/fast/, (j) => { j.docs[0].rows[0].r = FAKE_LINK; }, "denied_link_host");
caught("a market seller put back", /market/, (j) => { j.listings[0].seller.name = "ada.example"; j.listings[0].seller.id = FAKE_ID; }, "built_answer_differs");
caught("a market note put back", /market/, (j) => { j.listings[0].note = "msg me"; }, "built_answer_differs");
caught("an extra field added to a market listing", /market/, (j) => { j.listings[0].contact = FAKE_MAIL; }, "field_outside_the_approved_list");
caught("a supporter's name put back", /supporters/, (j) => { j[0].name = "Ada Example"; }, "built_answer_differs");
caught("a real scanner name in the ranks", /ranks/, (j) => { j.who.AdaScans = { "2026-12-14": [1, 1, 1] }; }, "real_name_in_name_position");
caught("a file that is not valid JSON", /market/, () => "<html>ada</html>", "not_json");
ok("D planted: a file in the pack that the index does not list", (() => { const d = write(base); fs.writeFileSync(path.join(d, "ffffffffffffffff.gz"), zlib.gzipSync(J({ name: "Ada" }))); return P.verify(d).some((b) => b.includes("file_not_in_index")); })());
ok("D planted: an address in the index the standard does not know", (() => { const d = write(base), f = path.join(d, "index.json"), ix = JSON.parse(fs.readFileSync(f)); ix.entries["https://api.maplefm.gg/admin/accounts"] = Object.values(ix.entries)[0]; fs.writeFileSync(f, JSON.stringify(ix)); return P.verify(d).some((b) => b.includes("address_unknown")); })());
ok("D planted: a pack with no vocabulary file, or made before the standard", (() => { const d = write(base); fs.rmSync(path.join(d, "vocab.txt.gz")); const d2 = write(base), f = path.join(d2, "index.json"), ix = JSON.parse(fs.readFileSync(f)); delete ix.standard; fs.writeFileSync(f, JSON.stringify(ix)); return P.verify(d).includes("vocabulary_missing") && P.verify(d2).some((b) => b.includes("pack_not_made_under_this_standard")); })());
ok("D planted: a name smuggled into the vocabulary so the word check would pass it", (() => { const d = write(base); fs.writeFileSync(path.join(d, "vocab.txt.gz"), zlib.gzipSync(Buffer.from("ada\nexample_1\nAda Example"))); return P.verify(d).some((b) => b.includes("vocabulary_entry_not_a_word")); })());

// ---- E. writing a pack: nothing reaches the disk unless the whole pack passed
const before = fs.readdirSync(fx.ROOT).sort().join();
let threw = false; try { fx.writePack("privacy-selftest-should-not-exist", 1, [game, me, fast([row({ memo: "ask ada tonight" })])]); } catch (e) { threw = e instanceof P.PrivacyError; }
ok("E1 a recording with one unclassifiable answer writes no pack at all, not even the good answers", threw && fs.readdirSync(fx.ROOT).sort().join() === before);

// ---- F. the general scan, for fixtures and review packages
const sd = fs.mkdtempSync(path.join(os.tmpdir(), "scan-")); fs.writeFileSync(path.join(sd, "ok.md"), "Seller00001 sold a Pan Lid for 500 on 2026-12-14.\n");
ok("F1 a clean folder scans clean", P.scanTree(sd).length === 0);
fs.writeFileSync(path.join(sd, "a.json"), JSON.stringify({ id: FAKE_ID })); fs.writeFileSync(path.join(sd, "b.txt"), "write to " + FAKE_MAIL + "\n"); fs.writeFileSync(path.join(sd, "c.gz"), zlib.gzipSync(Buffer.from("see " + "https://cdn.discord" + "app.com/avatars/1/a.png")));
const hits = P.scanTree(sd).map((h) => h[0] + ":" + h[1]);
ok("F2 a Discord-length id, an e-mail address and a Discord address are each found, including inside a gzip file", hits.includes("discord_id:a.json") && hits.includes("email:b.txt") && hits.includes("discord_address:c.gz"), hits.join());

fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(sd, { recursive: true, force: true });
console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
console.log("\n" + (log.length - bad) + " passed, " + bad + " failed"); process.exit(bad ? 1 : 0);
