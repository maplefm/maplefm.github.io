"""An in-memory stand-in for the Worker's /store and /inbox/pull, for the scan vault tests. No network.

Behaves like worker/src/index.js storeOne/storeList: a PUT whose bytes don't match X-Sha1 is removed again (422), a
missing key is 404, a listing gives each object's sha1 (as sent with it) and size. Made-up data only."""
import base64, datetime, hashlib, io, json, os, sys, urllib.error, urllib.parse, zlib

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(HERE, "tools"))
os.environ["INBOX_KEY"] = "test-only-key"          # made up; never a real secret


class Worker:
    def __init__(self):
        self.data, self.meta, self.posts, self.calls = {}, {}, [], []
        self.on_put = None      # f(key, body) -> None, or bytes to store instead, or raises (an interrupted upload)
        self.on_get = None      # f(key, body) -> bytes to answer instead

    def err(self, code):
        return urllib.error.HTTPError("fake", code, "fake", {}, io.BytesIO(b"{}"))

    def call(self, method, path, data=None, headers=None):
        self.calls.append((method, path.split("?")[0]))
        if path.startswith("/inbox/pull"): return json.dumps({"rows": self.posts, "last": 0}).encode()
        if path.startswith("/store?"):
            pre = urllib.parse.parse_qs(path.split("?", 1)[1]).get("prefix", ["archive/"])[0]
            files = {k: {"sha1": self.meta.get(k, ""), "size": len(v), "at": "x"} for k, v in self.data.items() if k.startswith(pre)}
            return json.dumps({"n": len(files), "files": files}).encode()
        if path.startswith("/store/"):
            key = urllib.parse.unquote(path[7:])
            if method == "GET":
                if key not in self.data: raise self.err(404)
                body = self.data[key]
                return self.on_get(key, body) if self.on_get else body
            body = bytes(data)
            sha = (headers or {}).get("X-Sha1", "")
            if self.on_put:
                got = self.on_put(key, body)
                if got is not None: body = got
            self.data[key], self.meta[key] = body, sha
            if hashlib.sha1(body).hexdigest() != sha:
                del self.data[key]; del self.meta[key]; raise self.err(422)
            return b'{"ok":true}'
        raise self.err(404)

    # plain helpers for tests that drive the functions directly
    def get(self, key):
        try: return self.call("GET", "/store/" + urllib.parse.quote(key))
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            raise

    def put(self, key, body):
        self.call("PUT", "/store/" + urllib.parse.quote(key), body, {"X-Sha1": hashlib.sha1(body).hexdigest()})

    def ls(self, prefix):
        return json.loads(self.call("GET", "/store?prefix=" + urllib.parse.quote(prefix)))["files"]


def yesterday_noon():
    d = datetime.datetime.now(datetime.timezone.utc).date() - datetime.timedelta(days=1)
    return datetime.datetime(d.year, d.month, d.day, 12, tzinfo=datetime.timezone.utc)


def post(sid, seq, rows, at, src="watcher-shop", ver="2026.12.1"):
    z = base64.b64encode(zlib.compress(json.dumps([{"src": src, "at": at.isoformat(), "rows": rows}]).encode())).decode()
    return [at.isoformat(), json.dumps({"v": 2, "id": sid, "seq": seq, "k": 0, "n": 1, "z": z, "nm": "MadeUpScanner", "ver": ver})]
