"""tools/r2copy.py against a stand-in Worker: uploads only what R2 lacks or holds differently, skips data/miss
pictures, never deletes, writes the comparison, and does nothing without the key."""
import hashlib, json, os, subprocess, sys, tempfile, threading, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
store, puts = {}, []
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _ok(self): return self.headers.get("Authorization") == "Bearer " + "k" * 40
    def do_GET(self):
        if not self._ok(): self.send_response(403); self.end_headers(); return
        body = json.dumps({"files": {k: {"sha1": v} for k, v in store.items()}}).encode()
        self.send_response(200); self.end_headers(); self.wfile.write(body)
    def do_PUT(self):
        if not self._ok(): self.send_response(403); self.end_headers(); return
        b = self.rfile.read(int(self.headers["Content-Length"])); k = urllib.parse.unquote(self.path[len("/store/"):])
        if hashlib.sha1(b).hexdigest() != self.headers["X-Sha1"]: self.send_response(422); self.end_headers(); return
        store[k] = self.headers["X-Sha1"]; puts.append(k); self.send_response(200); self.end_headers(); self.wfile.write(b"{}")
srv = ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
api = "http://127.0.0.1:%d" % srv.server_port
d = tempfile.mkdtemp()
for rel, txt in [("data/inbox.json", "[1]"), ("data/inbox_state/ids/a.json", "{}"), ("data/credits.json", "{}"), ("data/miss/2026-12-01/x.png", "png")]:
    os.makedirs(os.path.dirname(os.path.join(d, rel)), exist_ok=True); open(os.path.join(d, rel), "w").write(txt)
store["archive/data/credits.json"] = hashlib.sha1(b"{}").hexdigest()      # already there and the same
store["archive/data/old.json"] = "0" * 40                               # in R2 only: must stay
env = dict(os.environ, R2COPY_API=api, INBOX_PULL_KEY="k" * 40)
run = lambda e: subprocess.run([sys.executable, os.path.join(R, "tools/r2copy.py"), d, os.path.join(d, "st.json")], env=e, capture_output=True, text=True)
bad = []
out = run(env).stdout
st = json.load(open(os.path.join(d, "st.json")))
if sorted(puts) != ["archive/data/inbox.json", "archive/data/inbox_state/ids/a.json"]: bad.append("uploaded %s" % puts)
if st["files"] != 3 or st["same"] != 1 or st["uploaded"] != 2 or st["still_different"] != 0: bad.append("status %s" % st)
if "archive/data/old.json" not in store: bad.append("deleted something")
puts.clear(); os.remove(os.path.join(d, "st.json"))
run(env)
if puts: bad.append("second pass uploaded again: %s" % puts)
open(os.path.join(d, "data/inbox.json"), "w").write("[1,2]"); run(env)
if puts != ["archive/data/inbox.json"]: bad.append("changed file not re-sent: %s" % puts)
puts.clear(); r = run(dict(env, INBOX_PULL_KEY=""))
if puts or r.returncode != 0 or "no key" not in r.stdout: bad.append("ran without a key")
r = run(dict(env, R2COPY_API="http://127.0.0.1:9"))
if r.returncode != 0: bad.append("a dead Worker failed the pass")
# sales ledger: only finished days go to R2; pass segments, checkpoints and indexes stay in the archive
puts.clear()
for rel in ("data/ledger/Windia/2026-12/2026-12-18.jsonl.gz", "data/ledger/Windia/2026-12/2026-12-19/1800000000-abc.jsonl",
            "data/ledger/checkpoint.json", "data/ledger/uploads/2026-12-19.tsv", "data/ledger/Windia/index.json"):
    os.makedirs(os.path.dirname(os.path.join(d, rel)), exist_ok=True); open(os.path.join(d, rel), "w").write(rel)
run(env)
if puts != ["archive/data/ledger/Windia/2026-12/2026-12-18.jsonl.gz"]: bad.append("ledger files sent: %s" % puts)
print(out.strip())
if bad: print("\n".join(bad)); sys.exit(1)
print("ok")
