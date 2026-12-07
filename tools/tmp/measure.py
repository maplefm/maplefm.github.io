import sys,os,json,time,collections,subprocess,gzip,shutil,statistics as S
T=os.path.join(os.path.dirname(os.path.abspath(__file__)),".."); sys.path.insert(0,T)
import inbox,statefile,copy
A="/tmp/arch/data/"
t=time.time(); rows=inbox.fetch_rows(); print("pull s",round(time.time()-t),inbox.PULL,flush=True)
block=set(json.load(open(A+"inbox_block.json"))); now=time.time()
links=json.loads(subprocess.run(["curl","-sS","https://api.maplefm.gg/public/links"],capture_output=True,text=True).stdout or "{}")
for k,v in links.items():
    if isinstance(v,str) and v and not k.startswith("stream:"): inbox.LINKS[k[:4]]=v
cap=inbox.MAX_ROWS_DOC
st=statefile.load(A+"inbox_state.json"); t=time.time()
# baseline time: the old rule
O=inbox.OLD_ROWS_DOC; inbox.OLD_ROWS_DOC=10**7; b=inbox.merge(copy.deepcopy(st),rows,block); print("old merge s",round(time.time()-t),flush=True)
inbox.HARD_ROWS_DOC=600000; inbox.MAX_ROWS_DOC=10**7; t=time.time(); f0=copy.deepcopy(st); [m.pop("trim",None) for m in f0["ids"].values()]; full=inbox.merge(f0,rows,block); print("full merge s",round(time.time()-t),flush=True)
P=[h for h in full["ids"] if h[:4]=="7dae"][0]
truth={"":collections.defaultdict(dict),"Zenith":collections.defaultdict(dict)}; openN=collections.Counter()
for k,d in full["ids"][P]["docs"].items():
    for r in d["rows"].values():
        tt=r.get("ss") or r.get("t") or 0
        if r.get("so") and now-tt<86400 and now-(r.get("t") or 0)<86400: truth[r.get("w") or ""][r["i"]][(r["s"],r["p"],r.get("q",1),r.get("_o",0))]=r["p"]/max(1,r.get("q",1))
inbox.MAX_ROWS_DOC=cap
import discord
PL={"":collections.defaultdict(list),"Zenith":collections.defaultdict(list)}; sk=set()
for k,d in full["ids"][P]["docs"].items():
    for r in d["rows"].values():
        tt=r.get("ss") or r.get("t") or 0; key=(r["s"],r["i"],r["p"],r.get("_o",0),r.get("w"))
        if r.get("so") and now-tt<3*86400 and now-(r.get("t") or 0)<3*86400 and key not in sk and discord.copy_kind(r,{"equip":1})[0]=="plain": sk.add(key); PL[r.get("w") or ""][r["i"]].append(r["p"])
def build(name,state):
    d="/tmp/v_"+name; shutil.rmtree(d,ignore_errors=True); shutil.copytree("/tmp/arch/data",d+"/data",ignore=shutil.ignore_patterns("inbox_state","miss","shots"))
    if state is not None:
        for w,f in ((None,"inbox.json"),("Zenith","inbox-zenith.json")): json.dump(inbox.publish(state,w),open(d+"/data/"+f,"w"),separators=(",",":"),ensure_ascii=False)
    out={}
    for w in ("","zenith"):
        e=dict(os.environ,SNAP_WORLD=w,SNAP_OUT=d+"/snap"+w); e.pop("INBOX_PULL_KEY",None); t=time.time()
        r=subprocess.run([sys.executable,T+"/snapshot.py",os.path.abspath(T+"/.."),d,d+"/data/summary"+("-zenith" if w else "")+".json"],env=e,capture_output=True,text=True)
        j=json.load(open(d+"/data/summary"+("-zenith" if w else "")+".json")); sn=open(d+"/snap"+w,"rb").read()
        out[w]={r["item"]:r for r in j["rows"]}
        tr=truth["Zenith" if w else ""]; err=[]; off=0
        for i,x in out[w].items():
            v=list(tr.get(i,{}).values())
            if x.get("equip") or len(v)<8 or not x.get("typ"): continue
            e1=abs(x["typ"]/S.median(v)-1); err.append(e1)
        print(name,w or "windia","rc",r.returncode,"build s",round(time.time()-t),"inbox MB",round(os.path.getsize(d+"/data/inbox"+("-zenith" if w else "")+".json")/1e6,1),"snap MB",round(len(sn)/1e6,1),"gz",round(len(gzip.compress(sn,6))/1e6,2),"items",len(out[w]),"priced",sum(bool(x.get("typ")) for x in out[w].values()),"firm(3+ sales)",sum((x.get("salesN") or 0)>=3 for x in out[w].values()),"| vs real 24h sales: items",len(err),"median miss %",round(100*S.median(err),1) if err else None,"off 25%+",sum(e>.25 for e in err),"off 50%+",sum(e>.5 for e in err),flush=True)
        q=[(abs(x["typ"]/S.median(PL["Zenith" if w else ""][i])-1),i,x["typ"],S.median(PL["Zenith" if w else ""][i]),len(PL["Zenith" if w else ""][i])) for i,x in out[w].items() if x.get("equip") and x.get("typ") and len(PL["Zenith" if w else ""].get(i,[]))>=5]
        print("EQUIP",name,w or "windia","vs real clean sales 3 days: items",len(q),"median miss %",round(100*S.median([e[0] for e in q]),1),"off 25%+",sum(e[0]>.25 for e in q),"off 50%+",sum(e[0]>.5 for e in q),"worst",[(e[1],e[2],e[3],e[4]) for e in sorted(q,reverse=True)[:8]],flush=True)
        print("OTHER worst",name,w or "windia",sorted([(round(abs(x["typ"]/S.median(tr[i].values())-1),2),i,x["typ"],S.median(tr[i].values()),len(tr[i])) for i,x in out[w].items() if not x.get("equip") and x.get("typ") and len(tr.get(i,{}))>=8],reverse=True)[:9],flush=True)
        if r.returncode: print(r.stdout[-300:],r.stderr[-300:])
    ages=[]
    for f in ("inbox.json",):
        R=[r for q in json.load(open(d+"/data/"+f)) if q["inbox"]=="7dae" for r in q["rows"]]
        o=[r for r in R if not r.get("so")]
        print(name,"partner rows",len(R),"open first found in last 3h",sum(now-(r.get("fs") or 0)<10800 for r in o),"open seen in last 2h",sum(now-(r.get("t") or 0)<7200 for r in o),"open seen 24h",sum(now-(r.get("t") or 0)<86400 for r in o),"sold seen 24h",sum(bool(r.get("so")) and now-(r.get("t") or 0)<86400 for r in R),"items open in 2h",len({r["i"] for r in o if now-r.get("t",0)<7200}),flush=True)
    return out
base=build("live",b)

inbox.OLD_ROWS_DOC=O
build("lighter",inbox.merge(copy.deepcopy(st),rows,block))
