// A partner upload of an item a game update added: the item list holds it by name with id 0 until the game files carry
// it, and the partner sends the game's real id. The row is kept by name; any other unknown or mismatched id is still
// refused (Dec 13 2026)
import { simpleIdWhy } from "../worker/src/index.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const items = [["Work Gloves", 1082002], ["Christmas wreath", 3992026], ["Manhole Cover", 0], ["Kaiser", 0]];
const ids = new Map(), byName = new Map(); items.forEach((x) => { ids.set(x[1], x[0]); byName.set(x[0].toLowerCase(), x[1]); }); ids.byName = byName;
ok("a known id with its own name is fine", simpleIdWhy(1082002, "Work Gloves", ids) === "");
ok("a known id, name in another case", simpleIdWhy(1082002, "work gloves", ids) === "");
ok("a new item held by name with id 0 is kept", simpleIdWhy(1092023, "Manhole Cover", ids) === "", simpleIdWhy(1092023, "Manhole Cover", ids));
ok("in any case", simpleIdWhy(1312013, "kaiser", ids) === "");
ok("an unknown id with an unknown name is refused", /not in the game's item list/.test(simpleIdWhy(1999999, "Made Up Sword", ids)));
ok("an unknown id with a known, real item's name is refused", /not in the game's item list/.test(simpleIdWhy(1999999, "Work Gloves", ids)));
ok("an unknown id with no name is refused", /not in the game's item list/.test(simpleIdWhy(1092023, "", ids)));
ok("a known id under another name is refused", /is Christmas wreath, not Maplemas Wreath/.test(simpleIdWhy(3992026, "Maplemas Wreath", ids)));
ok("a real id sent with a stand-in's name is refused", /is Work Gloves, not Kaiser/.test(simpleIdWhy(1082002, "Kaiser", ids)));
process.exit(fails ? 1 : 0);
