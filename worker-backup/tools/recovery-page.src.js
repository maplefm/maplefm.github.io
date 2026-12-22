import { makeRecoveryKey } from "../src/seal.js";
import { testKey, openCopy } from "../src/open.js";
import { leftOutOf, whole } from "../src/copy.js";
const $ = (id) => document.getElementById(id); let pair = null;
const say = (el, good, lines) => { el.hidden = false; el.className = "out " + (good ? "good" : "bad"); el.replaceChildren(...lines.map((t) => { const p = document.createElement("div"); p.textContent = t; return p; })); };
const copy = (el, b) => { el.select(); const done = () => { b.textContent = "Copied"; setTimeout(() => (b.textContent = b.dataset.t), 1500); }; b.dataset.t = b.dataset.t || b.textContent; (navigator.clipboard ? navigator.clipboard.writeText(el.value) : Promise.reject()).then(done, () => { if (document.execCommand("copy")) done(); }); };
$("make").onclick = async () => {
  if (pair && !confirmAgain()) return;
  pair = await makeRecoveryKey(); $("key").value = pair.key; $("pub").value = pair.pub; $("again").value = ""; $("match").hidden = $("pubbox").hidden = true; $("made").hidden = false; $("make").textContent = "Make a different one";
};
// a second click asks once more in the button itself: the first key may already be saved somewhere
let armed = false; function confirmAgain() { if (armed) { armed = false; return true; } armed = true; $("make").textContent = "Press again to replace the key below"; setTimeout(() => { armed = false; if (pair) $("make").textContent = "Make a different one"; }, 4000); return false; }
$("copykey").onclick = () => copy($("key"), $("copykey")); $("copypub").onclick = () => copy($("pub"), $("copypub")); $("print").onclick = () => window.print();
$("again").oninput = () => { const v = $("again").value.replace(/\s+/g, ""); if (!v) return; const same = v === pair.key; say($("match"), same, [same ? "It matches. Now copy the public key below and send that one." : "That isn't the same key yet. Check that all of it was saved."]); $("pubbox").hidden = !same; };
const WORDS = { other_recovery_key: "This recovery key doesn't open this backup. Check it for a typo, or it is the key of another backup.", bad_recovery_key: "That isn't a complete recovery key.", part_missing: "A part of this backup is missing. Choose every file in its folder.", part_damaged: "A part of this backup is damaged or incomplete.", manifest_damaged: "manifest.json is damaged.", not_a_backup: "manifest.json isn't from a Club FM backup.", other_version: "This backup was made by another version of the tool.", count_differs: "The backup opens, but its totals don't add up.", record_damaged: "The backup opens, but a record in it is damaged." };
$("test").onclick = async () => {
  const R = $("result"), key = $("tkey").value, fs = [...$("files").files], mf = fs.find((f) => /manifest.*\.json$/i.test(f.name)); $("test").disabled = true;
  try {
    if (!mf) return say(R, false, ["Choose manifest.json too."]);
    const m = JSON.parse(await mf.text()); if (!(await testKey(m, key))) throw new Error("other_recovery_key");
    const made = "Made " + new Date(m.finished * 1000).toLocaleString();
    if (fs.length === 1) return say(R, true, ["The recovery key opens this backup.", made, "Only the key was tested. Add the part files to test the contents."]);
    // Cloudflare's download can put the folder in front of the name or a number behind it
    const get = async (n) => { const f = fs.find((x) => new RegExp("(^|[^0-9a-z])" + n + "([^0-9]|$)").test(x.name)); return f ? new Uint8Array(await f.arrayBuffer()) : null; };
    const recs = await openCopy(m, get, key), lacks = leftOutOf(m), c = (p) => recs.filter((r) => r.k && r.k.startsWith(p)).length, t = (n) => recs.filter((r) => r.t === n && r.row).length;
    say(R, whole(m), [whole(m) ? "This backup opens and is complete." : lacks.records || lacks.tables ? "This backup opens, but it is INCOMPLETE. Left out when it was made: " + lacks.records + " records, " + lacks.tables + " whole tables. An earlier backup may have them." : "This backup opens, but it holds much less than the one before it. Find out why before you use it.", made, "Accounts: " + c("acct:"), "Saved boards: " + Math.max(c("settings:"), t("settings")), "Quest logs: " + c("quests:"), "Training builds: " + c("build:"), "Pay claims: " + t("claims"), "Records in all: " + recs.length]);
  } catch (e) { say(R, false, [WORDS[e.message] || "This backup could not be opened."]); }
  finally { $("test").disabled = false; }
};
