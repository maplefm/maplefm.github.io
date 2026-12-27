// Every Price by stat box, picked, in Where to buy and in Recent sales (Nov 30 2026): never empty when the box counts
// copies, never more rows than it counts, and every row tagged with the picked box. Run with LOCAL=1 to test this
// branch's board on the live data. Args: [offset] [count] (items by listings, most first), or ITEMS="A,B".
// Run: LOCAL=1 NODE_PATH=$(npm root -g) node tests/pbs-box-sweep.cjs 0 25
const pw=require("playwright"),fs=require("fs");const OFF=+process.argv[2]||0,N=+process.argv[3]||9999;
(async()=>{const b=await pw.chromium.launch();const ctx=await b.newContext({viewport:{width:1440,height:900}});await ctx.route(/api\.maplefm\.gg\/hit/,r=>r.fulfill({status:204,body:""}));
if(process.env.LOCAL){const R=require("path").join(__dirname,"..")+"/";await ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css)/,(r)=>{const u=new URL(r.request().url());const f=u.pathname==="/"?"index.html":u.pathname.slice(1);r.fulfill({status:200,contentType:f.endsWith(".html")?"text/html":f.endsWith(".css")?"text/css":"application/javascript",body:fs.readFileSync(R+f)});});}
const p=await ctx.newPage();const errs=[];p.on("pageerror",e=>errs.push(e.message));
await p.goto("https://maplefm.gg/?equip=old",{waitUntil:"domcontentloaded",timeout:90000});await p.waitForFunction(()=>window.fmD&&fmD().list&&fmD().list.length&&!fmD().preview,null,{timeout:180000});await p.waitForTimeout(3000);
await p.evaluate(()=>document.body.classList.add("club"));
const items=(await p.evaluate(()=>fmD().list.filter(i=>i.equip&&i.n>0).sort((a,b)=>b.n-a.n).map(i=>i.item))).slice(OFF,OFF+N);if(process.env.ITEMS)items.splice(0,items.length,...process.env.ITEMS.split(","));
const bad=[];let boxes=0,done=0,nopbs=0;
for(const it of items){
 try{
 await p.evaluate(n=>{location.hash="item="+encodeURIComponent(n)},it);
 await p.waitForFunction(n=>((document.querySelector("#ip .ih")||{}).textContent||"").includes(n),it,{timeout:15000}).catch(async()=>{await p.evaluate(()=>{location.hash="";});await p.waitForTimeout(500);await p.evaluate(n=>{location.hash="item="+encodeURIComponent(n)},it);await p.waitForFunction(n=>((document.querySelector("#ip .ih")||{}).textContent||"").includes(n),it,{timeout:20000});});
 const has=await p.evaluate(()=>{const j=document.querySelector(".pbjump");if(!j)return false;if(!document.querySelector("#ip .pbstat"))j.click();return true;});
 if(!has){nopbs++;continue;}
 await p.waitForFunction(()=>document.querySelector("#ip .pbstat .pbx"),null,{timeout:8000}).catch(()=>{});
 const r=await p.evaluate(()=>{const out=[];const tab=t=>{const x=[...document.querySelectorAll(".ltab")].find(e=>e.textContent.includes(t));x&&x.click();};
  const run=(mode)=>{const n=document.querySelectorAll(".pbx").length;for(let k=0;k<n;k++){const x=document.querySelectorAll(".pbx")[k];const lab=x.querySelector(".pbn").textContent;const sm=x.querySelector("small").textContent;const m=sm.match(/(\d+)/);const ck=sm.match(/(\d+) to check/);const want=(m?+m[1]:0)+(ck?+ck[1]:0);
    x.click();const sel=document.querySelector(".pbx.on");
    let rows,tags;if(mode==="list"){rows=document.querySelectorAll("#ip .lbuy .li:not(.lmore) .pbtag").length;tags=[...document.querySelectorAll("#ip .lbuy .pbtag")].map(e=>e.textContent);}
    else{rows=document.querySelectorAll("#ip .salesw .li:not(.lmore)").length;tags=[...document.querySelectorAll("#ip .salesw .pbtag")].map(e=>e.textContent);}
    const t0=tags[0]||"";const wrong=tags.filter(t=>t.replace(/ · price looks wrong$/,"")!==t0.replace(/ · price looks wrong$/,"")||!(t0.includes(lab)||(lab==="Base stats"&&/^Clean/.test(t0))||(lab==="Nothing added"&&/^Scrolls failed/.test(t0))));
    out.push({mode,lab,sm,want,rows,wrong:wrong.slice(0,2),on:!!sel});
    const a=document.querySelector(".pbfor .plink");a&&a.click();}};
  run("list");tab("Recent sales");run("sold");tab("Where to buy");return out;});
 for(const o of r){boxes++;if(o.want>0&&o.rows===0)bad.push([it,o.mode,o.lab,o.sm,"EMPTY"]);else if(o.rows>o.want&&o.mode==="list")bad.push([it,o.mode,o.lab,o.sm,"MORE rows "+o.rows]);if(o.wrong.length)bad.push([it,o.mode,o.lab,o.sm,"WRONG TAG "+o.wrong.join(";")]);}
 done++;
 }catch(e){bad.push([it,"ERR",String(e.message).slice(0,80)]);}
}
console.log(JSON.stringify({items:items.length,done,nopbs,boxes,bad,errs:errs.slice(0,3)}));await b.close();if(process.env.STRICT)process.exit(bad.length||errs.length||!boxes?1:0);})();
