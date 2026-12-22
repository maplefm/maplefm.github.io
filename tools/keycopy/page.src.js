import { findKey, openSealed, sampleOpens, checkSealed } from "./keycopy.mjs";
import { unb64 } from "../../worker-backup/src/seal.js";
import data from "keycopy-data";
const $ = (id) => document.getElementById(id), sample = { name: data.sample.name, blob: unb64(data.sample.b64) };
const say = (el, state, ...lines) => { el.hidden = false; el.className = "out " + state; el.replaceChildren(...lines.map((t, i) => { const p = document.createElement(i ? "div" : "strong"); p.textContent = t; return p; })); };
const busy = async (b, el, fn) => { b.disabled = true; say(el, "", "Checking..."); try { await fn(); } catch (e) { say(el, "bad", "This could not be checked.", "Nothing was changed. Tell Claude you saw this message."); } finally { b.disabled = false; } };
// the exact key for the clipboard, never on the page
const offer = (key) => { $("last").hidden = false; $("copy").textContent = "Copy the backup key"; $("copy").onclick = () => navigator.clipboard.writeText(key).then(() => { $("copy").textContent = "Copied"; }, () => { $("copy").textContent = "Copying isn't allowed here"; }); };
const RIGHT = "Yes. This is the right key.", PROOF = "It just opened a real backup from " + data.sample.label + ".";

$("files").onchange = () => busy($("files"), $("found"), async () => {
  const hits = [], skipped = [];
  for (const f of $("files").files) { if (f.size > 1e6) { skipped.push(f.name); continue; } if (await findKey(await f.text(), sample)) hits.push(f.name); }
  const skip = skipped.length ? ["Too large to be a key file, skipped: " + skipped.join(", ")] : [];
  if (hits.length) say($("found"), "good", "Yes. The right key is in: " + hits.join(", "), PROOF, "Next: keep that file where it is, and tell Claude its name. Don't send the file.", ...skip);
  else say($("found"), "bad", "No. The key isn't in " + ($("files").files.length === 1 ? "this file." : "these files."), "A key saved inside a Word, PDF or password file can't be read here. Copy it out and paste it below instead.", ...skip);
});
$("check").onclick = () => busy($("check"), $("pasted"), async () => {
  $("last").hidden = true; const v = $("paste").value; if (!v.trim()) return say($("pasted"), "bad", "Paste a key first.");
  const key = await findKey(v, sample);
  if (key) {
    // a key inside a longer text is not the text: saying "this is the key" could put the whole text into GitHub
    const all = key === v; $("paste").value = ""; offer(key);
    say($("pasted"), "good", all ? RIGHT : "The right key is inside what you pasted, with something else around it.", PROOF, "Next: tell Claude where you found it. Don't send the key.");
  }
  else say($("pasted"), "bad", "No. This isn't the key.", "Check that you copied all of it, or try another one.");
});
if ($("open")) $("open").onclick = () => busy($("open"), $("opened"), async () => {
  let key; const v = $("rkey").value; if (!v.trim()) return say($("opened"), "bad", "Paste your recovery key first.");
  try { key = await openSealed(checkSealed(data.sealed), v); } catch (e) {
    return say($("opened"), "bad", e.message === "bad_recovery_key" ? "That isn't a complete recovery key." : e.message === "other_recovery_key" ? "This recovery key doesn't open the spare copy." : "The spare copy could not be opened.", "Check it against the other place you saved it.");
  }
  if (!(await sampleOpens(key, sample))) return say($("opened"), "bad", "The spare copy opened, but its key doesn't open a real backup.", "Tell Claude. Nothing was changed.");
  $("rkey").value = ""; say($("opened"), "good", "It works. You can recover the backup key yourself.", PROOF, "Next: tell Claude \"the spare copy works\". Then save this page's file in two places, such as this computer and a USB stick.");
  offer(key);
});
