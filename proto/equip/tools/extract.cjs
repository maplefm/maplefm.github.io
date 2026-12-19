// Builds the equipment prototype's data from the recorded market pack (synthetic seller and shop names), both worlds.
// Run: NODE_PATH=$(npm root -g) node proto/equip/tools/extract.cjs <out.json>, then tools/compact.py.
const S = require("../../../tests/qa/site.cjs"), fs=require("fs");
const OUT=process.argv[2];
(async()=>{
 const { browser, open } = await S.start(); const res={ made:"from tests/fixtures/market-a (recorded Dec 15 2026, signed out, synthetic names)", worlds:{} };
 for (const world of ["Windia","Zenith"]) {
  const p = await open("/", "desktop");
  await p.waitForFunction(() => document.querySelectorAll('#rows tr[data-item]').length > 10, null, {timeout:30000});
  if (world==="Zenith") { await p.click('#worldsw button[data-world="Zenith"]'); await p.waitForTimeout(3500); }
  res.worlds[world] = await p.evaluate(()=>{
    const Q=window.__qa, D=window.fmD(), now=Date.now(), BS=Q.BSTATS(), DAY=864e5;
    const KINDS=/^(Glove|Earrings|Overall|Shoes|Claw|Cape|Hat|Top|Bottom|Shield|Dagger|Wand|Staff|Bow|Crossbow|One-Handed Sword|Spear|Pendant|Face Accessory|Eye Accessory)$/;
    const items={};
    D.list.forEach(i=>{ if(!i.equip) return; const sk=Q.subKind(i.item); if(!KINDS.test(sk)) return;
      const n=i.item, base=Q.fullBase(n).s, copy=(l,kind)=>{ const x=l.x; const o={k:kind,u:l.u,q:l.q||1,ago:Math.round((now-l.t)/6e4),st:l.st||null,s:l.s?String(l.s):null,c:l.c||null,r:l.r||null,shop:l.sn||l.shop||null};
        if(x){ const t={}; BS.forEach(k=>{ if(typeof x[k]==="number") t[k]=x[k]; }); o.x=t; if(typeof x.SLOTS==="number") o.left=x.SLOTS; const su=Q.slotsUsed(n,l); if(su!=null) o.used=su; const up=Q.scrollsPassed(n,l); if(up!=null) o.passed=up; o.ok=Q.copyOk(n,l); } else o.x=null;
        return o; };
      const seen=new Set(), L=[];
      (i.buy||[]).forEach(l=>{ if(l.chat) return; seen.add(l); L.push(copy(l,"now")); });
      (i.asks||[]).forEach(l=>{ if(seen.has(l)||l.chat||now-l.t>7*DAY||l.st==="gone"||l.st==="sold") return; seen.add(l); L.push(copy(l,"older")); });
      (i.sales||[]).forEach(l=>{ if(l.chat||l.b||now-l.t>14*DAY) return; L.push(copy(l,"sold")); });
      if (L.filter(c=>c.x).length < 3) return;
      items[n]={ kind:sk, weapon:Q.isWeapon(n), base, values:Q.valueOrder(n), key:Q.keyStat(n,null), copies:L };
    });
    return { at: new Date(now).toISOString(), items };
  });
  await p.close();
 }
 fs.writeFileSync(OUT, JSON.stringify(res));
 for (const w in res.worlds) { const it=res.worlds[w].items; const ks={}; Object.values(it).forEach(v=>ks[v.kind]=(ks[v.kind]||0)+1); console.log(w, Object.keys(it).length, "items", Object.values(it).reduce((a,v)=>a+v.copies.length,0), "copies", JSON.stringify(ks)); }
 console.log((fs.statSync(OUT).size/1e6).toFixed(2)+" MB");
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
