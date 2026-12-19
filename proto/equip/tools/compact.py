# Packs extract.cjs output into data/equip-sample.json:  python3 proto/equip/tools/compact.py <extract.json> proto/equip/data/equip-sample.json
import json,sys
d=json.load(open(sys.argv[1]))
STAT=["ATT","MATT","STR","DEX","INT","LUK","HP","MP","WDEF","MDEF","ACC","AVOID","SPEED","JUMP","CRIT","CRITDMG"]
K={"now":0,"older":1,"sold":2}; ST={None:0,"up":1,"old":2,"gone":3,"sold":4}
out={"note":"Equipment prototype data. Built from the recorded market pack tests/fixtures/market-a (Dec 15 2026, signed out; seller names are the pack's synthetic ones). Not live data.","stats":STAT,"worlds":{}}
tot=0
for w,W in d['worlds'].items():
    sellers=[]; sidx={}; items={}
    for n,it in W['items'].items():
        seen=set(); rows=[]
        for c in it['copies']:
            x=c['x']; xs=None if x is None else ",".join(f"{STAT.index(k)}:{v}" for k,v in sorted(x.items(), key=lambda kv: STAT.index(kv[0])))
            key=(c['k']=="sold", c['s'], c['u'], xs, c.get('left'), (c['ago']//10) if c['k']=="sold" else 0)
            if key in seen: continue
            seen.add(key)
            s=c['s'] or ""
            if s not in sidx: sidx[s]=len(sellers); sellers.append(s)
            rows.append([K[c['k']], c['u'], c['q'], c['ago'], ST.get(c['st'],0), sidx[s], c['c'] or 0, c['r'] or "", xs, c.get('left',-1) if c.get('left') is not None else -1, c.get('used',-1) if c.get('used') is not None else -1, c.get('passed',-1) if c.get('passed') is not None else -1, 1 if c.get('ok') else 0])
        if sum(1 for r in rows if r[8] is not None)<3: continue
        items[n]={"kind":it['kind'],"wep":it['weapon'],"base":it['base'],"vals":it['values'],"key":it['key'],"c":rows}
        tot+=len(rows)
    out['worlds'][w]={"at":W['at'],"sellers":sellers,"items":items}
s=json.dumps(out,separators=(",",":"))
open(sys.argv[2],'w').write(s)
print(len(s)/1e6,"MB", tot, "rows", {w:len(v['items']) for w,v in out['worlds'].items()})
