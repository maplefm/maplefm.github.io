// A partner upload of an item a game update added: the item list holds it by name with id 0 until the game files carry
// it, and the partner sends the game's real id. The row is kept by name; any other unknown or mismatched id is still
// refused (Dec 13 2026)
import { simpleIdWhy, heldClasses } from "../worker/src/index.js";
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

// Dec 14 2026: the item list as it stood that afternoon for the Dec 9 update's gear (five with the game's id, two
// still held by name), and what the partner's tool sends for each kind of row
const real = [["Manhole Cover", 1092023], ["Kaiser", 1312013], ["Iron Truncheon", 1322027], ["Spiked Mace", 1422010], ["Ascetic Path", 1442013], ["Bardiche", 0], ["Heavenpiercer", 0],
  ["Christmas wreath", 3992026], ["Maplemas Wreath", 1007530], ["Red Potion", 2000000], ["Steely Throwing-Knives", 2070005], ["Pan Lid", 1092003]];
const L = new Map(), LN = new Map(); real.forEach((x) => { L.set(x[1], x[0]); LN.set(x[0].toLowerCase(), x[1]); }); L.byName = LN;
const cases = [
  ["equip with the game's id, in the list", 1092023, "Manhole Cover", true], ["equip, id in the list, name in capitals", 1312013, "KAISER", true],
  ["new equip still held by name: Bardiche with the id the game shows", 1412010, "Bardiche", true], ["new equip still held by name: Heavenpiercer", 1432010, "Heavenpiercer", true],
  ["a potion", 2000000, "Red Potion", true], ["throwing stars", 2070005, "Steely Throwing-Knives", true], ["an old shield", 1092003, "Pan Lid", true],
  ["a stand-in's name with another listed item's id", 2000000, "Bardiche", false], ["a listed item's name with an id that is not its own and not listed", 1412010, "Kaiser", false],
  ["an id the list gives to another name (renamed in the update)", 3992026, "Maplemas Wreath", false], ["an unlisted id with a name the list has never seen", 1412010, "Bardiche +7", false],
  ["an unlisted id with a blank name", 1412010, "", false], ["an unlisted id, a stand-in's name with trailing text", 1412010, "Bardiche (clean)", false]];
for (const [what, id, name, keep] of cases) ok("listing kinds: " + what + (keep ? " is kept" : " is refused"), (simpleIdWhy(id, name, L) === "") === keep, simpleIdWhy(id, name, L));
ok("production before the change would have refused exactly the two rows held by name", cases.filter((c) => c[3] && !L.has(c[1])).map((c) => c[2]).join() === "Bardiche,Heavenpiercer");
ok("nothing that was refused for a wrong or mismatched id is let through", cases.filter((c) => !c[3]).every((c) => simpleIdWhy(c[1], c[2], L) !== ""));

const held = [{ index: 0, name: "Bardiche", why: ["item_id 1412010 is not in the game's item list"] }, { index: 1, name: "x", why: ["item_id 3992026 is Christmas wreath, not Maplemas Wreath"] },
  { index: 2, why: ["price: a whole number of mesos, 1 or more (got null)", "quantity: 1 to 32,767"] }, { index: 3, why: ["not an object"] }, { index: 4, name: "y", why: ["item_id can't be checked right now, try again"] },
  { index: 5, name: "Bardiche", why: ["item_id 1412010 is not in the game's item list"] }];
const hc = heldClasses(held);
ok("refused rows are counted by reason class", hc["id not in the item list"] === 2 && hc["id belongs to another item"] === 1 && hc["bad price"] === 1 && hc.other === 1 && hc["item list unavailable"] === 1, hc);
ok("the classes carry no item, seller or price", !/Bardiche|wreath|1412010|\d{4}/i.test(JSON.stringify(Object.keys(hc))));
ok("nothing held, nothing counted", JSON.stringify(heldClasses([])) === "{}" && JSON.stringify(heldClasses(null)) === "{}");
process.exit(fails ? 1 : 0);
