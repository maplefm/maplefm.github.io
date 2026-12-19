#!/bin/bash
# planted faults on the synthetic copy: each must give exit 1 with a FAIL line (exit 2 or a crash never counts)
V=$(dirname $0)/verify_copy.py; M=$(dirname $0)/mkfake.py; n=0; c=0
run(){ name=$1; shift; rm -rf /tmp/fq; python3 $M /tmp/fq || { echo "MISSED $name (fixture failed)"; n=$((n+1)); return; }; "$@"; out=$(INBOX_KEY=${KEY:-test-only-key} OUT=/tmp/fq.json python3 $V /tmp/fq 2>&1); rc=$?; n=$((n+1))
  if [ $rc = 1 ] && echo "$out" | grep -q "^FAIL" && ! echo "$out" | grep -q Traceback; then c=$((c+1)); echo "CAUGHT $name: $(echo "$out" | grep -m1 ^FAIL)"; else echo "MISSED $name rc=$rc"; echo "$out" | tail -3; fi; }
F=/tmp/fq/raw-posts/2026-12-01.part00.jsonl.gz.enc
run flipped-byte python3 -c "p='$F';b=bytearray(open(p,'rb').read());b[40]^=1;open(p,'wb').write(b)"
run file-missing rm -f /tmp/fq/raw-posts/2026-12-02.part00.jsonl.gz.enc
run extra-file cp $F /tmp/fq/raw-posts/2026-12-03.part00.jsonl.gz.enc
run day-swapped python3 -c "
import json;m=json.load(open('/tmp/fq/raw-posts/MANIFEST.json'));import os
a,b='/tmp/fq/raw-posts/2026-12-01.part00.jsonl.gz.enc','/tmp/fq/raw-posts/2026-12-02.part00.jsonl.gz.enc'
x,y=open(a,'rb').read(),open(b,'rb').read();open(a,'wb').write(y);open(b,'wb').write(x)
for d in m['days']:
  for p in d['parts']: p['bytes']=os.path.getsize('/tmp/fq/'+p['file']); import hashlib; p['sha256_cipher']=hashlib.sha256(open('/tmp/fq/'+p['file'],'rb').read()).hexdigest()
json.dump(m,open('/tmp/fq/raw-posts/MANIFEST.json','w'))"
run count-overstated python3 -c "
import json;m=json.load(open('/tmp/fq/raw-posts/MANIFEST.json'));m['posts']+=1;json.dump(m,open('/tmp/fq/raw-posts/MANIFEST.json','w'))"
run sold-count-wrong python3 -c "
import json;m=json.load(open('/tmp/fq/raw-posts/MANIFEST.json'));m['days'][0]['counts']={'sold_rows':99};json.dump(m,open('/tmp/fq/raw-posts/MANIFEST.json','w'))"
KEY=wrong-key run wrong-key true
run parts-swapped python3 -c "
import json,hashlib,os;m=json.load(open('/tmp/fq/raw-posts/MANIFEST.json'))
a,b='/tmp/fq/raw-posts/2026-12-02.part00.jsonl.gz.enc','/tmp/fq/raw-posts/2026-12-02.part01.jsonl.gz.enc'
x,y=open(a,'rb').read(),open(b,'rb').read();open(a,'wb').write(y);open(b,'wb').write(x)
for d in m['days']:
  for p in d['parts']: p['bytes']=os.path.getsize('/tmp/fq/'+p['file']); p['sha256_cipher']=hashlib.sha256(open('/tmp/fq/'+p['file'],'rb').read()).hexdigest()
json.dump(m,open('/tmp/fq/raw-posts/MANIFEST.json','w'))"
GAP=1 run id-gap true
DUP=1 run duplicate-id true
run empty-manifest python3 -c "
import json;json.dump({'posts':0,'days':[]},open('/tmp/fq/raw-posts/MANIFEST.json','w'))"
echo "$c of $n planted faults caught (a crash or an exit 2 never counts)"
# the unchanged made-up copy must pass, or the faults above prove nothing
rm -rf /tmp/fq; python3 $M /tmp/fq; INBOX_KEY=test-only-key OUT=/tmp/fq.json python3 $V /tmp/fq >/dev/null 2>&1; base=$?
echo "unchanged made-up copy: exit $base (must be 0)"
[ "$c" = "$n" ] && [ "$base" = 0 ] || exit 1
