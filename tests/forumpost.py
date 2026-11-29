"""#mega-deals is a forum: a webhook post there needs a thread name (one post per deal); the same post to a text
channel, which refuses a thread name, is sent again without one so no deal is lost while the channel changes."""
import json, os, sys, threading
from http.server import BaseHTTPRequestHandler, HTTPServer
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import discord as dc
fails = []
def ok(name, cond, extra=""):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(extra)))
    if not cond: fails.append(name)
got = []
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        b = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        got.append((self.path, b))
        forum = self.path.startswith("/forum")
        if forum and "thread_name" not in b: self.send_response(400); self.end_headers(); self.wfile.write(b'{"message":"Webhooks posted to forum channels must have a thread_name or thread_id"}'); return
        if not forum and "thread_name" in b: self.send_response(400); self.end_headers(); self.wfile.write(b'{"message":"Webhooks can only create threads in forum channels"}'); return
        self.send_response(200); self.end_headers(); self.wfile.write(b"{}")
srv = HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
base = "http://127.0.0.1:%d" % srv.server_port
os.environ["DISCORD_HOOKS"] = json.dumps({"mega_deals": base + "/forum/x", "big_sales": base + "/text/y"})
ok("a deal posts to the forum as its own post", dc.post("mega_deals", embeds=[{"title": "Mega deal"}], thread="Work Gloves · 99,999") and got[-1][1].get("thread_name") == "Work Gloves · 99,999", got[-1:])
os.environ["DISCORD_HOOKS"] = json.dumps({"mega_deals": base + "/text/x"})
n = len(got)
ok("the same post to a text channel goes through without a thread name", dc.post("mega_deals", embeds=[{"title": "Mega deal"}], thread="Work Gloves · 99,999") and "thread_name" not in got[-1][1] and len(got) == n + 2, got[n:])
ok("a post with no thread name is unchanged", dc.post("mega_deals", embeds=[{"title": "x"}]) and "thread_name" not in got[-1][1])
srv.shutdown()
sys.exit(1 if fails else 0)
