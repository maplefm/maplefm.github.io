// A lost answer in the Player Market: the request never arrived, or it did and only the answer got lost. The real page and
// the real Worker code together, made-up accounts, in-memory storage. Whatever happens the page says what the server
// holds, what was typed survives a reload, and nothing is ever there twice.
//
//   NODE_PATH=$(npm root -g) node --experimental-sqlite tests/market-lost.mjs     ENGINE=firefox|webkit  PHONE=1
//   PAGE_ROOT, SERVER_ROOT = another checkout's page or Worker, to see the checks catch a fault
import { DatabaseSync } from "node:sqlite"; import { createRequire } from "module"; import { fileURLToPath, pathToFileURL } from "url"; import path from "path"; import fs from "fs";
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), PAGE = process.env.PAGE_ROOT || HERE, pw = createRequire(import.meta.url)("playwright"), engine = process.env.ENGINE || "chromium", phone = process.env.PHONE === "1";
const { marketRoute } = await import(pathToFileURL(path.join(process.env.SERVER_ROOT || HERE, "worker/src/market.js")).href);
let bad = 0; const ok = (t, c, x) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + t + (c ? "" : " | " + JSON.stringify(x))); }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sq = new DatabaseSync(":memory:"), all = (q, ...a) => sq.prepare(q).all(...a);
const prep = (sql) => { let a = []; const st = { bind: (...b) => { a = b.map((v) => (v === undefined ? null : v)); return st; }, now: () => sq.prepare(sql).run(...a), first: async () => sq.prepare(sql).get(...a) || null, all: async () => ({ results: sq.prepare(sql).all(...a) }), run: async () => ({ meta: { changes: Number(sq.prepare(sql).run(...a).changes) } }) }; return st; };
const env = { INBOX_DB: { prepare: prep, batch: async (l) => l.map((s) => ({ meta: { changes: Number(s.now().changes) } })) }, ACCOUNTS: { get: async () => null, put: async () => {}, delete: async () => {}, getWithMetadata: async () => ({ value: null }) }, SITE: "https://maplefm.gg", MARKET_RATE: "9999" };
const P = { seller: { id: "801", name: "Synthetic A", ign: "SynthA", discordCreated: 1 }, buyer: { id: "802", name: "Synthetic B", ign: "SynthB", discordCreated: 1 }, other: { id: "803", name: "Synthetic C", ign: "SynthC", discordCreated: 1 } };
const real = globalThis.fetch; let dms = 0; globalThis.fetch = async (u) => { if (/discord\.com|maplefm\.gg/.test(String(u))) { if (/channels\/\w+\/messages$/.test(String(u))) dms++; return new Response("{}"); } return real(u); };
const ctxOf = (who) => ({ whoami: async () => P[who] || null, isAdmin: () => false, overLimit: () => false, dmAdmins: async () => {}, rows: [{ item: "Cromi", typ: 1e6 }], waitUntil: () => {} });
const ask = async (who, p, method, body) => { const u = new URL("https://api.maplefm.gg" + p), r = await marketRoute(new Request(u, { method, body: method === "POST" ? body || "{}" : undefined }), env, u, u.pathname, ctxOf(who)); return { s: r.status, t: await r.text() }; };
const mk = async (who, p, b) => { const r = await ask(who, "/market" + p, "POST", JSON.stringify(b || {})); return { s: r.s, j: JSON.parse(r.t) }; }, row = (i) => sq.prepare("SELECT * FROM market_listings WHERE id = ?").get(i);
let N = 0; const list = async (qty = 1) => { const r = await mk("seller", "", { item: "Cromi", price: 1234567 + N++ * 100000, qty, world: "Windia", note: "first note" }); if (!r.j.listing) throw new Error(JSON.stringify(r)); return r.j.listing.id; };
const b = await pw[engine].launch(), errs = [];

// st.mode, for what the page sends: "" works, "req" the request is lost on its way, "ans" the server does it and its answer is
// lost, "err" the server does it and an error page comes back, "blind" as "ans" and nothing can be read afterwards either
async function open(who, hash) {
  const st = { who, mode: "", sent: 0 }, c = await b.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 }, hasTouch: phone });
  await c.route(/^https?:\/\//, async (r) => {
    const q = r.request(), u = new URL(q.url()), f = path.join(PAGE, decodeURIComponent(u.pathname)), h = { "content-type": "application/json", "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type" }, post = q.method() === "POST";
    if (u.host === "api.maplefm.gg") {
      if (q.method() === "OPTIONS") return r.fulfill({ status: 204, headers: h }); if (!/^\/market/.test(u.pathname)) return r.fulfill({ status: 200, headers: h, body: "{}" });
      if (post) { st.sent++; if (st.meanwhile) { const f = st.meanwhile; st.meanwhile = null; await f(); } if (st.mode === "req") return r.abort(); } else if (st.dark) return r.abort();
      const x = await ask(st.who, u.pathname + u.search, q.method(), q.postData());
      if (post && st.mode) { if (st.mode === "blind") st.dark = true; return st.mode === "err" ? r.fulfill({ status: 500, headers: h, body: "error code: 1101" }) : r.abort(); }
      return r.fulfill({ status: x.s, headers: h, body: x.t });
    }
    if (/summary-(public|zenith-public)\.json/.test(u.pathname)) return r.fulfill({ status: 200, headers: h, body: JSON.stringify({ world: /zenith/.test(u.pathname) ? "Zenith" : "Windia", rows: [{ item: "Cromi", typ: 1e6 }] }) });
    if (u.host === "maplefm.gg" && fs.existsSync(f) && fs.statSync(f).isFile()) return r.fulfill({ path: f }); return r.fulfill({ status: 404, body: "" });
  });
  const p = await c.newPage(); p.setDefaultTimeout(8000); p.on("pageerror", (e) => errs.push(e.message)); await p.goto("https://maplefm.gg/market.html" + hash); return { p, st, c, again: async () => { st.mode = ""; st.dark = false; await p.reload(); } };
}
const LOOK = /Club FM didn't answer\. Reload to see if it went through before you try again\./, NOT = /That didn't go through\. Try again in a minute\./, ANY = new RegExp(LOOK.source + "|" + NOT.source);
const err = (p) => p.evaluate(() => [...document.querySelectorAll("#view .msg.err")].map((x) => x.textContent).join(" ")), until = async (f, ms = 6000) => { const t = Date.now(); let v; do { v = await f(); if (v) return v; await wait(50); } while (Date.now() - t < ms); return v; };
const btn = (p, t) => p.locator("#view button", { hasText: t }).first(), text = (p) => p.innerText("#view");
const open1 = (id) => all("SELECT * FROM market_offers WHERE listing_id = ? AND status = 'open'", id);

const CASES = {
  async list() {
    const F = async (p, price) => { await p.fill("[name=item]", "Cromi"); await p.fill("[name=price]", price); await p.fill("[name=qty]", "3"); await p.fill("[name=note]", "evenings only"); await p.locator(".wsw label", { hasText: "Windia" }).click(); }, mine = () => all("SELECT * FROM market_listings WHERE seller_id = '803' AND status = 'active'"), clear = () => sq.exec("DELETE FROM market_listings WHERE seller_id = '803'");
    for (const mode of ["ans", "err"]) {
      clear(); const { p, st, c } = await open("other", "#new"); await p.waitForSelector("[name=item]"); await F(p, "5m"); st.mode = mode; await btn(p, /^List (Item|on )/).click();
      ok(mode + ": the listing went up and its answer got lost: the page finds it and opens it, no false alarm", await until(() => p.evaluate(() => /^#l=/.test(location.hash) && !!document.querySelector(".dt .price"))) && mine().length === 1 && !(await err(p)), [await err(p), mine().length]);
      st.mode = ""; await p.evaluate(() => { location.hash = "#new"; }); await p.waitForSelector("[name=item]"); ok(mode + ": and the next form is empty", (await p.inputValue("[name=price]")) === "" && (await p.inputValue("[name=note]")) === "", 0); await c.close();
    }
    { clear(); const { p, st, c, again } = await open("other", "#new"); await p.waitForSelector("[name=item]"); await F(p, "6m"); st.mode = "req"; await btn(p, /^List (Item|on )/).click(); const s = await until(() => err(p));
      ok("the request never arrived: it says it didn't go through", NOT.test(s) && !mine().length, s); await again(); await p.waitForSelector("[name=item]");
      ok("reloaded: everything typed is still there", (await p.inputValue("[name=item]")) === "Cromi" && (await p.inputValue("[name=price]")) === "6m" && (await p.inputValue("[name=qty]")) === "3" && (await p.inputValue("[name=note]")) === "evenings only", 0);
      await btn(p, /^List (Item|on )/).click(); await until(() => mine().length); await wait(300); ok("posted again: up once, as typed", mine().length === 1 && mine()[0].price === 6e6 && mine()[0].qty === 3, mine()); await c.close(); }
    { clear(); const { p, st, c, again } = await open("other", "#new"); await p.waitForSelector("[name=item]"); await F(p, "7m"); st.mode = "blind"; await btn(p, /^List (Item|on )/).click(); const s = await until(() => err(p));
      ok("it went up, and the page can't look: it says to reload and see", LOOK.test(s) && mine().length === 1, s); const n = st.sent; await p.fill("[name=price]", "8m"); st.mode = ""; await btn(p, /^List (Item|on )/).click(); await until(async () => btn(p, /^List (Item|on )/).isEnabled());
      ok("pressed again while it still can't look, at another price: nothing more is sent", st.sent === n && LOOK.test(await err(p)) && mine().length === 1, [st.sent - n, mine().length]);
      st.dark = false; await btn(p, /^List (Item|on )/).click(); await until(() => p.evaluate(() => /^#l=/.test(location.hash))); ok("pressed again when it can: the one that is up is opened, never a second one", mine().length === 1 && mine()[0].price === 7e6 && /^#l=/.test(await p.evaluate(() => location.hash)), mine().map((x) => x.price)); await c.close(); }
    { clear(); const { p, st, c, again } = await open("other", "#new"); await p.waitForSelector("[name=item]"); await F(p, "9m"); st.mode = "blind"; await btn(p, /^List (Item|on )/).click(); await until(() => err(p)); await again();
      ok("reloaded, as it says: the listing that went up is shown, not a form to send it twice", await until(() => p.evaluate(() => /^#l=/.test(location.hash) && !!document.querySelector(".dt .price"))) && mine().length === 1, await p.evaluate(() => location.hash)); await c.close(); }
    // the same item goes up from another device after this form was opened, and this one's request is lost: that one isn't this one
    { clear(); const { p, st, c, again } = await open("other", "#new"); await p.waitForSelector("[name=item]"); await mk("other", "", { item: "Cromi", price: 4e6, qty: 3, world: "Windia", note: "from my phone" }); await F(p, "5m"); st.mode = "req"; await btn(p, /^List (Item|on )/).click(); const s = await until(() => err(p));
      ok("a twin from another device isn't taken for this one: it says this didn't go through", NOT.test(s) && mine().length === 1 && /^#new/.test(await p.evaluate(() => location.hash)), [s, mine().length]); await again(); await p.waitForSelector("[name=item]"); ok("and what was typed is still there after a reload", (await p.inputValue("[name=price]")) === "5m" && (await p.inputValue("[name=note]")) === "evenings only", 0);
      await btn(p, /^List (Item|on )/).click(); await until(() => mine().length === 2); ok("posted again: both are up, once each", mine().map((x) => x.price).sort().join() === "4000000,5000000", mine().map((x) => x.price)); await c.close(); }
    // the words the server changes: long numbers and signs taken out, the price typed another way. Still found, never a second one
    { clear(); const { p, st, c } = await open("other", "#new"); await p.waitForSelector("[name=item]"); await F(p, "1,234,567"); await p.fill("[name=note]", "me <3  12345678901234567890 or @night"); st.mode = "ans"; await btn(p, /^List (Item|on )/).click(); ok("an odd note and an exact price: found all the same", await until(() => p.evaluate(() => /^#l=/.test(location.hash))) && mine().length === 1 && mine()[0].price === 1234567, [await err(p), mine()]); await c.close(); }
  },
  async buy() {
    // both taps read the listing again and the second one buys: what goes wrong here, goes wrong while the purchase is on its way
    const BUY = /Buy (it now|all)/, go = async (p, st, mode, meanwhile) => { st.mode = ""; await btn(p, BUY).click(); await btn(p, /Tap again/).waitFor(); await until(async () => !(await btn(p, /Tap again/).getAttribute("aria-disabled"))); st.meanwhile = meanwhile; st.mode = mode; await btn(p, /Tap again/).click(); };
    for (const mode of ["ans", "err"]) { const L = await list(2), { p, st, c } = await open("buyer", "#l=" + L); await btn(p, BUY).waitFor(); await go(p, st, mode); await until(async () => /buyer on this one/.test(await text(p)));
      ok(mode + ": the purchase arrived and its answer got lost: the page says you're the buyer", /You're the buyer on this one/.test(await text(p)) && !ANY.test(await text(p)) && row(L).buyer_id === "802" && st.sent === 1, (await text(p)).slice(0, 300)); await c.close(); }
    { const L = await list(2), { p, st, c } = await open("buyer", "#l=" + L); await btn(p, BUY).waitFor(); await go(p, st, "req"); const s = await until(() => err(p)); ok("the purchase never arrived: it says so, nothing is held", NOT.test(s) && row(L).status === "active" && await btn(p, BUY).isEnabled(), s); await go(p, st, ""); await until(() => row(L).status === "pending"); ok("tapped again it is held, once", row(L).buyer_id === "802", row(L).status); await c.close(); }
    { const L = await list(2), { p, st, c } = await open("buyer", "#l=" + L); await btn(p, BUY).waitFor(); await go(p, st, "req", () => mk("other", "/" + L + "/buy", { ign: "SynthC" })); const s = await until(() => err(p));
      ok("the purchase never arrived and somebody else bought it meanwhile: it says so, and not to try again", /^Someone else is buying this right now/.test(s) && !ANY.test(s) && row(L).buyer_id === "803" && await btn(p, /Someone's buying this/).isDisabled(), s); await c.close(); }
    { const L = await list(2), { p, st, c } = await open("buyer", "#l=" + L); await btn(p, BUY).waitFor(); await go(p, st, "req", () => mk("seller", "/" + L + "/cancel")); const s = await until(() => err(p)); ok("or it was taken down meanwhile: it isn't for sale anymore", /isn't for sale anymore/.test(s) && !ANY.test(s) && await btn(p, BUY).isDisabled(), s); await c.close(); }
    { const L = await list(2), { p, st, c, again } = await open("buyer", "#l=" + L); await btn(p, BUY).waitFor(); await go(p, st, "blind"); const s = await until(() => err(p)); ok("the page can't look: it says to reload and see", LOOK.test(s), s); await again(); await until(async () => /buyer on this one/.test(await text(p).catch(() => ""))); ok("reloaded: it shows you're the buyer, and the button can't buy it twice", /You're the buyer/.test(await text(p)) && await btn(p, /buying this/).isDisabled(), (await text(p)).slice(0, 200)); await c.close(); }
  },
  async offer() {
    const box = "#view form input[inputmode]", num = "#view form input[type=number]", F = async (p) => { await p.fill(box, "900k"); await p.fill(num, "2"); };
    for (const mode of ["ans", "err"]) { const L = await list(3), { p, st, c } = await open("buyer", "#l=" + L); await p.waitForSelector(box); await F(p); dms = 0; st.mode = mode; await btn(p, "Send offer").click(); await until(async () => /Your offer\s*\n/.test(await text(p)) && (await btn(p, "Withdraw").count()));
      ok(mode + ": the offer arrived and its answer got lost: it is shown under Your offer", (await btn(p, "Withdraw").count()) === 1 && !ANY.test(await text(p)) && open1(L).length === 1 && open1(L)[0].qty === 2, open1(L).length); ok(mode + ": sent once, and the box is empty", st.sent === 1 && (await p.inputValue(box)) === "", [st.sent, await p.inputValue(box)]); await c.close(); }
    { const L = await list(3), { p, st, c, again } = await open("buyer", "#l=" + L); await p.waitForSelector(box); await F(p); st.mode = "req"; await btn(p, "Send offer").click(); const s = await until(() => err(p)); ok("the offer never arrived: it says so", NOT.test(s) && !open1(L).length, s);
      await again(); await p.waitForSelector(box); ok("reloaded: the price and the number are still there", (await p.inputValue(box)) === "900k" && (await p.inputValue(num)) === "2", await p.inputValue(box)); await btn(p, "Send offer").click(); await until(() => open1(L).length); ok("sent again: one offer", open1(L).length === 1, open1(L)); await c.close(); }
    { const L = await list(3), { p, st, c, again } = await open("buyer", "#l=" + L); await p.waitForSelector(box); await F(p); st.mode = "blind"; await btn(p, "Send offer").click(); const s = await until(() => err(p)); ok("the page can't look: it says to reload and see", LOOK.test(s) && open1(L).length === 1, s); await again(); await btn(p, "Withdraw").waitFor(); ok("reloaded: the offer is shown, and the box is empty so it isn't sent twice", (await p.inputValue(box)) === "" && open1(L).length === 1, await p.inputValue(box)); await c.close(); }
    { const L = await list(3), { p, st, c, again } = await open("buyer", "#l=" + L); await p.waitForSelector(box); await F(p); st.who = "other"; await again(); await p.waitForSelector(box); ok("someone else signs in on this browser: they don't see what was typed", (await p.inputValue(box)) === "", await p.inputValue(box));
      st.who = "buyer"; await again(); await p.waitForSelector(box); ok("the first player signs in again: it is still there", (await p.inputValue(box)) === "900k", await p.inputValue(box)); await c.close(); }
    { const L = await list(3), { p, st, c } = await open("buyer", "#l=" + L); await p.waitForSelector(box); await F(p); st.mode = "req"; await mk("seller", "/" + L + "/cancel"); await btn(p, "Send offer").click(); const s = await until(() => err(p)); ok("an offer that never arrived, on a listing taken down meanwhile: it isn't for sale anymore", /isn't for sale anymore/.test(s) && !ANY.test(s), s); await c.close(); }
    { const L = await list(3); await mk("buyer", "/" + L + "/offer", { price: 800000, qty: 1 }); const { p, st, c } = await open("buyer", "#l=" + L); await btn(p, "Withdraw").waitFor(); st.mode = "ans"; await btn(p, "Withdraw").click(); await until(async () => !(await btn(p, "Withdraw").count())); ok("withdrawn and the answer lost: it is gone from the page too", !(await btn(p, "Withdraw").count()) && !open1(L).length && !ANY.test(await text(p)), await err(p)); await c.close(); }
  },
  async owner() {
    const act = async (name, label, sure, path, done, prep2) => {
      for (const mode of ["ans", "req", "blind"]) {
        const L = await list(2); if (prep2) await prep2(L); const { p, st, c } = await open("seller", "#l=" + L); await btn(p, label).waitFor(); st.mode = mode; await btn(p, label).click(); if (sure) await btn(p, sure).click();
        if (mode === "ans") { await until(async () => done(row(L), L)); await wait(700); ok(name + ": done and the answer lost: no false alarm", done(row(L), L) && !ANY.test(await text(p)) && st.sent === 1, [row(L).status, await err(p)]); }
        else { const s = await until(() => err(p)); ok(name + (mode === "req" ? ": the request never arrived: it says it didn't go through" : ": the page can't look: it says to reload and see"), (mode === "req" ? NOT : LOOK).test(s) && done(row(L), L) === (mode === "blind"), [s, row(L).status]); }
        await c.close();
      }
    };
    const bought = (L) => mk("buyer", "/" + L + "/buy", { ign: "SynthB" }), offered = (L) => mk("buyer", "/" + L + "/offer", { price: 700000, qty: 1 }), short = async (L) => sq.exec("UPDATE market_listings SET expires = expires - 90000 WHERE id = '" + L + "'");
    await act("sold", "Mark sold", "Tap again: sold", "/sold", (r) => r.status === "sold"); await act("take it down", "Take it down", "Tap again to take it down", "/cancel", (r) => r.status === "cancelled");
    await act("delete", /^Delete$/, "Tap again to delete", "/delete", (r) => r.status === "deleted"); await act("back up for sale", "Buyer backed out", null, "/release", (r) => r.status === "active", bought);
    const exp = {}; await act("renew", "Renew for a week", null, "/renew", (r, L) => r.expires > exp[L], async (L) => { await short(L); exp[L] = row(L).expires; });
    await act("accept an offer", "Accept", null, "", (r) => r.status === "pending" && r.buyer_id === "802", offered); await act("decline an offer", "Decline", null, "", (r, L) => !open1(L).length, offered);
  },
  async edit() {
    const note = "#view form textarea";
    { const L = await list(2), was = row(L).price, { p, st, c } = await open("seller", "#l=" + L); await p.waitForSelector(note); await p.fill(note, "new note"); st.mode = "ans"; await btn(p, "Save changes").click(); await until(async () => /Saved\./.test(await text(p))); ok("saved and the answer lost: it says Saved", /Saved\./.test(await text(p)) && row(L).note === "new note" && !ANY.test(await text(p)), await err(p)); ok("changing the note leaves the exact price alone", row(L).price === was, [was, row(L).price]); await c.close(); }
    { const L = await list(2), { p, st, c, again } = await open("seller", "#l=" + L); await p.waitForSelector(note); await p.fill(note, "typed and not saved"); st.mode = "req"; await btn(p, "Save changes").click(); const s = await until(() => err(p)); ok("the change never arrived: it says so", NOT.test(s), s); await mk("seller", "/" + L + "/edit", { price: 3000000 }); await again(); await p.waitForSelector(note);
      ok("reloaded: the typed note is there, with the newer price saved on another device", (await p.inputValue(note)) === "typed and not saved" && (await p.locator("#view form input").first().inputValue()) === "3M", await p.locator("#view form input").first().inputValue()); await btn(p, "Save changes").click(); await until(() => row(L).note === "typed and not saved"); ok("saved now: the note, and the newer price stays", row(L).note === "typed and not saved" && row(L).price === 3000000, row(L).price); await c.close(); }
    { const L = await list(1), { p, st, c } = await open("seller", "#l=" + L); await p.waitForSelector(note); await p.locator("#view form input[inputmode]").first().fill(String(row(L).price)); await p.fill(note, "same price"); st.mode = "ans"; await btn(p, "Save changes").click(); await until(async () => /Saved\.|didn't|answer/.test(await text(p)));
      ok("the same price typed in full with a new note, the answer lost: it says saved, because it is", !ANY.test(await text(p)) && row(L).note === "same price", [await err(p), row(L).note]); await c.close(); }
  },
  async rest() {
    { const L = await list(1); await mk("buyer", "/" + L + "/buy", { ign: "SynthB" }); await mk("seller", "/" + L + "/sold"); const { p, st, c } = await open("buyer", "#l=" + L); await btn(p, "Yes, I got it").waitFor(); st.mode = "ans"; await btn(p, "Yes, I got it").click(); await until(async () => /You confirmed this trade/.test(await text(p))); ok("a confirmed trade whose answer got lost is shown as confirmed", /You confirmed this trade/.test(await text(p)) && row(L).confirmed === 1, await err(p)); await c.close(); }
    { const L = await list(1), { p, st, c, again } = await open("buyer", "#l=" + L); await p.locator("summary").click(); await p.fill("details textarea", "wrong item"); st.mode = "req"; await btn(p, "Send report").click(); await until(() => err(p)); await again(); await p.waitForSelector("details textarea"); ok("a report that didn't arrive keeps its text through a reload", (await p.inputValue("details textarea")) === "wrong item", 0);
      st.mode = "ans"; await btn(p, "Send report").click(); await until(async () => /Reported\./.test(await text(p))); ok("sent with its answer lost: shown as reported, and there is one", /Reported\./.test(await text(p)) && all("SELECT * FROM market_reports WHERE listing_id = ?", L).length === 1, await err(p)); await c.close(); }
  },
};
await ask("seller", "/market?mine=1", "GET");
const want = process.argv.slice(2); for (const k of want.length ? want : Object.keys(CASES)) try { await CASES[k](); } catch (e) { ok(k + " ran to the end", false, String(e).slice(0, 700)); }
ok("no script errors", !errs.length, errs); await b.close(); console.log(bad ? bad + " FAILED" : "all pass"); process.exit(bad ? 1 : 0);
