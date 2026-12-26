import { openSealed, sampleOpens, checkSealed } from "./keycopy.mjs";
import { whichKeys } from "./owner-keys.mjs";
import { unb64 } from "../../worker-backup/src/seal.js";
import data from "keycopy-data";
const $ = (id) => document.getElementById(id), sample = { name: data.sample.name, blob: unb64(data.sample.b64) };
const say = (el, state, ...lines) => { el.hidden = false; el.className = "out " + state; el.replaceChildren(...lines.map((t, i) => { const p = document.createElement(i ? "div" : "strong"); p.textContent = t; return p; })); };
const busy = async (b, el, fn) => { b.disabled = true; say(el, "", "Checking..."); try { await fn(); } catch (e) { say(el, "bad", "This could not be checked.", "Nothing was changed. Tell Claude you saw this message."); } finally { b.disabled = false; } };
// the exact key for the clipboard, never on the page
const offer = (key) => { $("last").hidden = false; $("copy").textContent = "Copy the backup key"; $("copy").onclick = () => navigator.clipboard.writeText(key).then(() => { $("copy").textContent = "Copied"; }, () => { $("copy").textContent = "Copying isn't allowed here"; }); };
const PROOF = "It just opened a real backup from " + data.sample.label + ".";

// what was found so far, by key: the places it was right in. Names of files only, never anything from inside them
const NAMES = { recovery: "Account recovery key", signing: "Scanner signing key", backup: "Backup key" }, where = { recovery: new Set(), signing: new Set(), backup: new Set() };
const NOT = { other: (n) => `has ${n} in it, but not the right one. It may be mistyped or an older one.`, part: (n) => `has only part of ${n} in it.`, locked: (n) => `has ${n} in it, locked with its own password, so it can't be tried here.` }, A = (n) => (n[0] === "A" ? "an " : "a ") + n.toLowerCase();
const list = () => { for (const k in NAMES) { const w = [...where[k]], el = $("s-" + k); el.textContent = !w.length ? "Not found yet" : "Right key, in " + (w.length > 1 ? w.length + " places: " : "") + w.join(", "); el.className = w.length ? "yes" : ""; }
  $("summary").value = Object.keys(NAMES).map((k) => NAMES[k] + ": " + (where[k].size ? "found, " + where[k].size + (where[k].size > 1 ? " places" : " place") : "not found")).join("\n"); $("sum").hidden = false; };
async function look(text, place) {
  const r = await whichKeys(text, { sample, pub: data.pub, n: data.n }), good = [], odd = [];
  for (const k in NAMES) if (r[k] === "right") { where[k].add(place); good.push(NAMES[k]); } else if (r[k]) odd.push(place + " " + NOT[r[k]](A(NAMES[k])));
  if (r.key !== null) offer(r.key);
  return { good, odd };
}
$("files").onchange = () => busy($("files"), $("found"), async () => {
  const good = [], odd = [], big = [], none = [];
  for (const f of $("files").files) { if (f.size > 1e6) { big.push(f.name); continue; } const r = await look(await f.text(), f.name); for (const g of r.good) good.push(g + ": yes, in " + f.name); odd.push(...r.odd); if (!r.good.length && !r.odd.length) none.push(f.name); }
  list();
  const rest = [...odd, ...(none.length ? ["No key in: " + none.join(", ")] : []), ...(big.length ? ["Too large to be a key file, skipped: " + big.join(", ")] : [])];
  if (good.length) say($("found"), "good", ...good, ...rest); else say($("found"), "bad", "None of your keys is in " + ($("files").files.length === 1 ? "this file." : "these files."), ...rest, "A key inside a Word, PDF or password-manager file can't be read here. Copy it out and paste it below.");
});
let pastes = 0;
$("check").onclick = () => busy($("check"), $("pasted"), async () => {
  $("last").hidden = true; const v = $("paste").value; if (!v.trim()) return say($("pasted"), "bad", "Paste a key first.");
  const r = await look(v, "pasted text " + ++pastes); list();
  if (r.good.length) { $("paste").value = ""; say($("pasted"), "good", ...r.good.map((g) => "Yes. This is the right " + g[0].toLowerCase() + g.slice(1) + "."), ...r.odd); }
  else say($("pasted"), "bad", "No. This isn't one of your keys.", ...r.odd, "Check that you copied all of it, or try another one.");
});
$("copysum").onclick = () => { $("summary").select(); navigator.clipboard.writeText($("summary").value).then(() => { $("copysum").textContent = "Copied"; }, () => {}); };
if ($("open")) $("open").onclick = () => busy($("open"), $("opened"), async () => {
  let key; const v = $("rkey").value; if (!v.trim()) return say($("opened"), "bad", "Paste your recovery key first.");
  try { key = await openSealed(checkSealed(data.sealed), v); } catch (e) {
    return say($("opened"), "bad", e.message === "bad_recovery_key" ? "That isn't a complete recovery key." : e.message === "other_recovery_key" ? "This recovery key doesn't open the spare copy." : "The spare copy could not be opened.", "Check it against the other place you saved it.");
  }
  if (!(await sampleOpens(key, sample))) return say($("opened"), "bad", "The spare copy opened, but its key doesn't open a real backup.", "Tell Claude. Nothing was changed.");
  $("rkey").value = ""; say($("opened"), "good", "It works. You can recover the backup key yourself.", PROOF, "Next: tell Claude \"the spare copy works\". Then save this page's file in two places, such as this computer and a USB stick, but not next to the recovery key.");
  offer(key);
});
