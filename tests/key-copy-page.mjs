// The owner's offline key page (tools/keycopy/page.mjs) in a real browser, with made-up keys. Needs esbuild and Playwright on
// NODE_PATH, as in smoke.yml's backup-rehearsal.  Run: node tests/key-copy-page.mjs [SCREENSHOT_DIR]
import { createRequire } from "node:module";
import { createHmac, createCipheriv, randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { makeRecoveryKey } from "../worker-backup/src/seal.js";
import { sealKey } from "../tools/keycopy/keycopy.mjs";
const { chromium } = createRequire(join((process.env.NODE_PATH || process.cwd()).split(":")[0], "x.js"))("playwright"), root = fileURLToPath(new URL("../", import.meta.url)), shots = process.argv[2];
let bad = 0; const ok = (w, x, s) => { console.log((x ? "  ok " : "FAIL ") + w + (x ? "" : "  saw: " + s)); if (!x) bad++; };
const d = mkdtempSync(join(tmpdir(), "kc-")), KEY = "made-up-owner-key-42", owner = await makeRecoveryKey(), stranger = await makeRecoveryKey(), F = (n, x) => { writeFileSync(join(d, n), x); return join(d, n); };
const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", createHmac("sha256", KEY).update("clubfm-raw-posts-preserve-v1").digest(), iv); c.setAAD(Buffer.from("2026-12-11:0"));
const sample = F("2026-12-11.part00.jsonl.gz.enc", Buffer.concat([Buffer.from("CFMP1"), iv, c.update(gzipSync("a\n")), c.final(), c.getAuthTag()])), notes = F("notes.txt", "INBOX_KEY = " + KEY + "\nx = y\n"), other = F("other.txt", "SOMETHING=else-entirely\n");
const sealed = F("sealed.json", JSON.stringify(await sealKey(KEY, [owner.pub], { made: "x" }))), wrong = F("wrong.json", JSON.stringify(await sealKey("some-other-made-up-key", [owner.pub], { made: "x" })));
const build = (n, ...a) => { execFileSync("node", [root + "tools/keycopy/page.mjs", join(d, n), sample, "December 11, 2026", ...a]); return "file://" + join(d, n); };
const b = await chromium.launch(), seen = [];
const open = async (url) => { const p = await (await b.newContext({ viewport: { width: 900, height: 1000 }, deviceScaleFactor: 2 })).newPage(); p.on("request", (r) => { if (!r.url().startsWith("file:")) seen.push(r.url()); }); p.on("pageerror", (e) => seen.push(e.message)); await p.goto(url); return p; };
const said = async (p, id) => { await p.waitForFunction((i) => { const e = document.getElementById(i); return !e.hidden && !e.textContent.includes("Checking"); }, id); return p.locator("#" + id).innerText(); };
try {
  let p = await open(build("find.html")), t;
  await p.setInputFiles("#files", [other, notes]); t = await said(p, "found"); ok("names the file that holds the key, and only that one", /The right key is in: notes\.txt/.test(t) && !/other\.txt/.test(t), t); if (shots) await p.screenshot({ path: join(shots, "find.png"), fullPage: true });
  await p.setInputFiles("#files", [other]); t = await said(p, "found"); ok("a file without it: no", /^No\./.test(t), t);
  const paste = async (v) => { await p.fill("#paste", v); await p.click("#check"); return said(p, "pasted"); };
  ok("a pasted right key: yes, and the box is emptied", /^Yes/.test(await paste(KEY)) && (await p.inputValue("#paste")) === "");
  t = await paste("INBOX_KEY=" + KEY); ok("a key with its name in front is not called the key itself", /^The right key is inside/.test(t) && !/This is the right key/.test(t), t);
  await p.click("#last summary"); await p.evaluate(() => { window.got = []; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (x) => { window.got.push(x); } } }); }); await p.click("#copy"); ok("and the copy button gives exactly the key", (await p.evaluate(() => window.got.join("|"))) === KEY);
  ok("a pasted wrong key: no", /^No\./.test(await paste("made-up-owner-key-43"))); ok("and no copy button is left from before", !(await p.locator("#last").isVisible())); ok("nothing pasted: asks for one", /Paste a key first/.test(await paste("")));
  ok("no spare-copy part without a spare copy", (await p.locator("#open").count()) === 0);
  p = await open(build("spare.html", sealed)); const test = async (v) => { await p.fill("#rkey", v); await p.click("#open"); return said(p, "opened"); };
  ok("another recovery key: no", /doesn't open the spare copy/.test(await test(stranger.key))); ok("half a recovery key: said", /isn't a complete/.test(await test(owner.key.slice(0, 40))));
  t = await test(owner.key); ok("the recovery key opens it, and it opens the backup", /^It works/.test(t), t); ok("neither key is on the page", !(await p.content()).includes(KEY) && (await p.inputValue("#rkey")) === ""); if (shots) await p.screenshot({ path: join(shots, "spare.png"), fullPage: true });
  p = await open(build("wrong.html", wrong)); await p.fill("#rkey", owner.key); await p.click("#open"); t = await said(p, "opened"); ok("a spare copy of the wrong key is not called working", /doesn't open a real backup/.test(t) && !(await p.locator("#last").isVisible()), t);
  ok("no request and no script error", !seen.length, seen); ok("the page can't reach the network", await p.evaluate(() => fetch("https://example.com").then(() => false, () => true)));
} finally { await b.close(); rmSync(d, { recursive: true, force: true }); }
process.exit(bad ? 1 : 0);
