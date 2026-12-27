// Reading a backup and putting it back (Dec 22 2026). For a person at a computer; nothing automatic calls it.
//   node worker-backup/tools/recover.mjs check                    does the newest copy open, and what is in it (counts)
//   node worker-backup/tools/recover.mjs one ACCOUNT_ID           one player's saved lists, quests, builds and alerts
//                    against the live store. Pay, claims and shop listings are only counted and stay as they are.
//                    --everything puts those back too: a paid claim would read unpaid again. The owner decides
//                    Refuses when the player wrote down or changed trades or sell-list entries since the copy, because
//                    they would go. --over-newer replaces them all the same (kept first, like everything)
//   node worker-backup/tools/recover.mjs all                      everything against the live store
//   node worker-backup/tools/recover.mjs all --apply --over-live  the same into stores that already hold accounts: every
//                    player goes back to the copy, newer saves too. The owner decides. Without it "all --apply" refuses
// "one" and "all" only COUNT what they would write, until --apply is added. Before anything is
// written over, what was there is sealed with the same key, stored in the bucket under accounts-backup/before/ and opened
// again. To undo a restore, run the line it printed.
//   --key FILE       the recovery key in a text file (needed). It is read, never shown
//   --config FILE    wrangler settings naming the stores (needed). Copies are read from its DATA, records go to its
//                    ACCOUNTS and INBOX_DB. Start from recover.example.toml (its "remote = true" lines matter: without
//                    them wrangler opens empty stores on this computer). To rehearse, name scratch stores there
//   --copy ID        this copy instead of the newest
// Reaches Cloudflare through wrangler's own sign-in: npm i --no-save wrangler, npx wrangler login.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { leftOut, newer, openCopy, oneAccount, putBack, savedLists, sealKept, testKey } from "../src/open.js";
import { pubOf } from "../src/seal.js";
import { V1, BEFORE, leftOutOf, listAll, idTime } from "../src/copy.js";
const a = process.argv.slice(2), opt = (n) => { const i = a.indexOf("--" + n); return i < 0 ? null : a[i + 1]; }, what = a[0], apply = a.includes("--apply");
const stop = (m) => { console.error(m); process.exit(2); };
if (!["check", "one", "all"].includes(what) || !opt("key") || !opt("config")) stop("usage: recover.mjs check|one ACCOUNT_ID|all --key FILE --config FILE [--copy ID] [--apply] [--everything] [--over-newer] [--over-live]");
if (what === "one" && !/^\d{5,25}$/.test(a[1] || "")) stop("give the account's id after 'one'");
const { getPlatformProxy } = createRequire(join(process.env.NODE_PATH || process.cwd(), "x.js"))("wrangler");
const p = await getPlatformProxy({ configPath: resolve(opt("config")), ...(process.env.RECOVER_PERSIST ? { persist: { path: process.env.RECOVER_PERSIST } } : {}) }), e = p.env; let code = 0;
try {
  const key = readFileSync(opt("key"), "utf8").trim(), ids = (await listAll(e.DATA, V1)).filter((f) => f.key.endsWith("/manifest.json")).map((f) => f.key.slice(V1.length, -14)).filter(idTime).sort(), id = opt("copy") || ids.pop();
  if (!id) throw new Error("no_copy_found");
  let from = V1, o = await e.DATA.get(V1 + id + "/manifest.json"); if (!o && opt("copy")) { from = BEFORE; o = await e.DATA.get(BEFORE + id + "/manifest.json"); }
  if (!o) throw new Error("no_copy_found"); const m = await o.json();
  await testKey(m, key); const part = (at) => async (n) => { const x = await e.DATA.get(at + n); return x && new Uint8Array(await x.arrayBuffer()); }, recs = await openCopy(m, part(from + id + "/"), key);
  console.log("copy " + id + " (" + m.state + ") opens: " + recs.length + " records, all parts whole");
  const lacks = leftOutOf(m); if (lacks.records || lacks.tables) console.log("INCOMPLETE copy: " + lacks.records + " records and " + lacks.tables + " whole tables were left out when it was made");
  const left = await leftOut(m, key), mine = what === "one" ? left.filter((n) => n.split(":").includes(a[1])) : left;
  if (mine.length) console.log("NOT in this copy, they could not be read when it was made: " + mine.length + " records" + (what === "one" ? " of this player (" + mine.map((n) => n.split(":")[0]).join(", ") + ")" : "") + ". An earlier copy may have them: --copy");
  if (what === "check") for (const [k, v] of Object.entries(m.kinds).sort()) console.log("  " + k.padEnd(20) + v.n);
  else {
    const one = what === "one" ? oneAccount(recs, a[1]) : null, now = Math.floor(Date.now() / 1000), split = one && savedLists(one.mine);
    // also for what an earlier restore replaced: undoing it can't turn back pay either, unless it is asked for again
    const whole = one && a.includes("--everything");
    // one player's lists go back as the newest save, or their own devices would put the damaged ones over them again
    if (!one && apply && !a.includes("--over-live")) {
      const used = async (prefix) => (await e.ACCOUNTS.list({ prefix, limit: 1 })).keys.length, rows = await e.INBOX_DB.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").first() && await e.INBOX_DB.prepare("SELECT 1 FROM settings LIMIT 1").first();
      if (await used("acct:") || await used("settings:") || rows) throw new Error("these_stores_already_hold_accounts");
    }
    let kept = null; const keep = async (old) => {
      const k = await sealKept(old, await pubOf(key), now), at = BEFORE + k.id + "/"; for (const [n, b] of k.files) await e.DATA.put(at + n, b);
      const back = await e.DATA.get(at + "manifest.json"); if (!back || JSON.stringify(await openCopy(await back.json(), part(at), key)) !== JSON.stringify(old)) throw new Error("nothing_kept"); kept = k.id;
      console.log("kept first, as it was: " + old.length + " records. To undo: the same command with --copy " + kept + (one ? " --over-newer" : ""));
    };
    const show = async (old) => { const c = newer(one.mine, old); if (!c) return; console.log("written down or changed by the player since this copy, and not in it: " + c + " trades or sell-list entries. They would go"); if (apply && !a.includes("--over-newer")) throw new Error("the_player_has_newer_entries"); };
    const r = await putBack(!one ? recs : whole ? one.mine : split.lists, e, { apply, now, fresh: one ? now : 0, keep, show: one && show });
    console.log((apply ? "written: " + r.wrote : "would write: " + r.would + " (nothing written; add --apply)") + ", already the same: " + r.same + ", lapsed since: " + r.lapsed + (apply ? ", changed again meanwhile and left alone: " + r.moved + ", refused by the store: " + r.failed : ", would replace: " + r.over + " (kept first)"));
    if (r.failed) { console.error("Not everything is back: run the same command again."); code = 1; }
    if (one && !whole) { const other = []; for (const [k, l] of split.rest) { const n = (await putBack(l, e, { now })).would; if (n) other.push(k.replace(":", "") + " " + n); } if (other.length) console.log("left as it is now, although the copy differs: " + other.join(", ")); }
    if (one) console.log("linked records on other keys, left alone: " + one.linked.length);
  }
} catch (x) { console.error("stopped: " + (/^[a-z_]+$/.test(x.message) ? x.message.replace(/_/g, " ") : "the stores could not be reached (" + x.name + ")")); code = 1;
  if (x.message === "the_player_has_newer_entries") console.error("Nothing was written. Ask the player first. Choose a later copy, or add --over-newer to replace them (what is there now is kept first).");
  if (x.message === "these_stores_already_hold_accounts") console.error("Nothing was written. Putting a whole copy over them would undo every save made since it. Use new, empty stores. If a recovery into new stores stopped halfway, or the owner decided to turn everyone back, add --over-live."); }
await p.dispose(); process.exit(code);
