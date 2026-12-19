// Prints what the search box understands for the owner's example searches, both worlds. Run from proto/equip: node tests/examples.cjs
const M=require(process.cwd()+"/equip-model.js"), RC=require(process.cwd()+"/model/equip-registry.js");
const raw=JSON.parse(require("fs").readFileSync("data/equip-sample.json")), reg=JSON.parse(require("fs").readFileSync("data/equip-registry.slim.json"));
const D=M.decode(raw); M.attachRegistry(D,reg,RC.classify?RC:(RC.EquipRegistry||RC));
const Q=["9 ATT Work Gloves","Work Gloves 10+","Work Gloves 12 ATT","Cheapest 10 ATT gloves","15 ATT gloves","Clean Work Gloves","Work Gloves with remaining slots","work gloves 2 slots","wg 9-12 att","work gloves att 10+ under 50m"];
for (const w of ["Windia","Zenith"]) for (const q of Q){ const W=D.worlds[w]; const f=M.parse(q,W); const r=M.select(W,f); const rows=r.rows||r; const a=M.answerFor(W,f);
 const first=rows[0]; console.log(w.padEnd(7),q.padEnd(34),"| item:",f.item||("kind "+f.kind),"| stats:",JSON.stringify(f.stats),f.clean?"clean":"",f.leftMin!=null?"left>="+f.leftMin:"",f.sort||"","| unused:",JSON.stringify(f.unused||[]),"| rows",rows.length,"unsure",r.unsure,"| first:",first?(first.it&&first.it.name||"")+" "+M.fmt(first.c?first.c.u:first.u):"-","|",a?(a.text||JSON.stringify(a).slice(0,90)):"");}
{const W=D.worlds.Windia,f=M.parse("Cheapest 10 ATT gloves",W),r=M.select(W,f);console.log(Object.keys(r.rows[0]));r.rows.forEach(x=>console.log(x.item&&x.item.name||x.name||x.n, M.fmt(x.u||(x.c&&x.c.u))));}
