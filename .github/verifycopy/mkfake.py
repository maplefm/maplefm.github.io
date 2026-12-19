# synthetic copy in the documented format, test key only; made-up scanners
import os,sys,json,gzip,hashlib,hmac,base64,zlib
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
out=sys.argv[1]; K=b"test-only-key"
key=hmac.new(K,b"clubfm-raw-posts-preserve-v1",hashlib.sha256).digest()
os.makedirs(out+"/raw-posts",exist_ok=True)
pid=1000; man={"posts":0,"days":[],"totals":{}}
def upload(sid,seq,rows,n=1):
    z=base64.b64encode(zlib.compress(json.dumps([{"src":"watcher-shop","rows":rows}]).encode())).decode()
    L=len(z)//n+1
    return [json.dumps({"v":2,"id":sid,"seq":seq,"k":k,"n":n,"z":z[k*L:(k+1)*L],"ver":"simple.2"}) for k in range(n)]
days=["2026-12-01","2026-12-02"]; allids=[]
carry=[]
for di,day in enumerate(days):
    lines=[]
    msgs=carry+upload("aaaaaaaaaaaaaaaa",di*10+1,[{"i":"Synth Gloves","p":100,"s":"SynSeller","so":True,"x":{"ATT":9}},{"i":"Synth Pot","p":5,"q":3,"s":"SynB","w":"Zenith"}])
    if di==1: msgs+=upload("aaaaaaaaaaaaaaaa",di*10+1,[{"i":"Synth Other","p":300,"s":"SynE","so":True}])   # same key, new content
    msgs+=upload("bbbbbbbbbbbbbbbb",di*10+2,[{"i":"Synth Hat","p":7,"s":"SynC","so":True,"x":{"SLOTS":0,"UP":0}}],n=2)
    if di==0: carry=upload("cccccccccccccccc",99,[{"i":"Synth X","p":1,"s":"SynD","so":True}],n=2); msgs+=carry[:1]; carry=carry[1:]
    else: carry=[]
    for j,m in enumerate(msgs):
        pid+=1
        if os.environ.get("GAP") and di==1 and j==1: pid+=1
        if os.environ.get("DUP") and di==1 and j==1: pid-=1
        lines.append(json.dumps([day+"T01:00:00.000Z",m,pid],separators=(",",":"))); allids.append(pid)
    raw=("\n".join(lines)+"\n").encode(); gz=gzip.compress(raw,9,mtime=0)
    cut=[gz] if di==0 else [gz[:len(gz)//2],gz[len(gz)//2:]]      # day 2 is stored in two parts
    parts=[]
    for k,part in enumerate(cut):
        nonce=os.urandom(12); ct=b"CFMP1"+nonce+AESGCM(key).encrypt(nonce,part,(day+":"+str(k)).encode())
        f="raw-posts/%s.part%02d.jsonl.gz.enc"%(day,k); open(out+"/"+f,"wb").write(ct)
        parts.append({"file":f,"bytes":len(ct),"sha256_cipher":hashlib.sha256(ct).hexdigest(),"sha256_gz_part":hashlib.sha256(part).hexdigest()})
    ids=[json.loads(l)[2] for l in lines]
    man["days"].append({"day":day,"posts":len(lines),"first_id":min(ids),"last_id":max(ids),"sha256_plain":hashlib.sha256(raw).hexdigest(),"bytes_plain":len(raw),"bytes_gz":len(gz),
      "parts":parts,"counts":{"posts":len(lines)}})
man["posts"]=len(allids); man["first_id"]=min(allids); man["last_id"]=max(allids)
json.dump(man,open(out+"/raw-posts/MANIFEST.json","w"))
