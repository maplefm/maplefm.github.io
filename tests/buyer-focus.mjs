// GET /buyer/focus (Nov 30 2026): the item names the owner picks, exactly as the site shows them, [] when empty, no key.
// Setting the list (admin) takes only real item names.
import { buyerFocus, buyerFocusSet } from "../worker/src/index.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const kv = {}; const env = { ACCOUNTS: { get: async (k, t) => kv[k] == null ? null : t === "json" ? JSON.parse(kv[k]) : kv[k], put: async (k, v) => { kv[k] = v; } } };
globalThis.fetch = async (url) => /itemdb/.test(url) ? new Response(JSON.stringify({ items: [["Work Gloves"], ["Ilbi Throwing Stars"], ["Gloves Attack Scroll: Intermediate"]] })) : new Response("{}");
let r = await buyerFocus(env);
ok("empty list is []", JSON.stringify(await r.json()) === "[]");
ok("no key needed, open to the site", r.status === 200 && r.headers.get("Access-Control-Allow-Origin") === "*");
const set = await (await buyerFocusSet(new Request("https://x/admin/buyer-focus", { method: "POST", body: JSON.stringify({ names: ["work gloves", "Ilbi Throwing-Stars", "Gloves Attack Scroll 60%", "Made Up Hat", "Work Gloves"] }) }), env)).json();
ok("real names saved once each, unknown ones refused", set.set.length === 3 && set.unknown.length === 1 && set.unknown[0] === "Made Up Hat", set);
const got = await (await buyerFocus(env)).json();
ok("names exactly as the site shows them", JSON.stringify(got) === JSON.stringify([{ name: "Work Gloves" }, { name: "Ilbi Throwing Stars" }, { name: "Gloves Attack Scroll 60%" }]), got);
process.exit(fails ? 1 : 0);
