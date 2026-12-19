"""Bounded, cached HTTP fetching for game-data adapters. Standard library only.

Every adapter goes through Fetcher, which enforces:
- a minimum interval between requests to one host (min_interval seconds; per-source values live in the adapters);
- a request budget per run (max_requests). When it runs out, the run stops with a clear error; nothing is guessed;
- a content cache: one file per URL plus a .meta.json with sha256, ETag, Last-Modified, status and fetch time.
  A cached URL is not requested again unless refresh=True, and then only conditionally (If-None-Match /
  If-Modified-Since), so an unchanged file costs one small 304 reply;
- retries with backoff on 429/5xx and network errors, honouring Retry-After; 4xx other than 429 is not retried;
- a 404 is remembered (meta only), so a file the provider does not have is not requested again until refresh=True;
- a generic User-Agent (no personal details), and no cookies or credentials of any kind.

Writes only inside cache_dir. Never deletes anything.
"""
import hashlib, json, os, time, urllib.error, urllib.parse, urllib.request

UA = "maplefm-gamedb/0.2 (+https://maplefm.gg; bounded research fetcher)"


class BudgetExhausted(RuntimeError):
    pass


class FetchError(RuntimeError):
    pass


class Fetcher:
    def __init__(self, cache_dir, min_interval=0.25, max_requests=2000, retries=3, timeout=40, refresh=False, opener=None, sleep=time.sleep,
                 clock=time.monotonic):
        self.cache_dir = os.path.abspath(cache_dir)
        os.makedirs(self.cache_dir, exist_ok=True)
        self.min_interval, self.max_requests, self.retries, self.timeout, self.refresh = min_interval, max_requests, retries, timeout, refresh
        self.opener = opener or urllib.request.build_opener()
        self.sleep, self.clock = sleep, clock
        self.last = {}                 # host -> monotonic time of the last request
        self.stats = {"requests": 0, "cache_hits": 0, "not_modified": 0, "downloaded": 0, "bytes": 0, "retries": 0, "errors": 0}
        self.log = []                  # (host, monotonic start) for every request actually sent

    def _paths(self, url):
        u = urllib.parse.urlsplit(url)
        rel = (u.netloc + u.path).replace("..", "_")
        if u.query: rel += "__q_" + hashlib.sha256(u.query.encode()).hexdigest()[:16]
        p = os.path.abspath(os.path.join(self.cache_dir, rel))
        if not p.startswith(self.cache_dir + os.sep): raise FetchError(f"refusing a cache path outside the cache: {url}")
        return p, p + ".meta.json"

    def _wait(self, host):
        t = self.last.get(host)
        if t is not None:
            gap = self.min_interval - (self.clock() - t)
            if gap > 0: self.sleep(gap)
        self.last[host] = self.clock()

    def get(self, url):
        """bytes of url, from the cache when present (and not refreshing); raises FetchError on a final failure"""
        path, metap = self._paths(url)
        meta = json.load(open(metap)) if os.path.exists(metap) else None
        if meta and meta.get("status") == 404 and not self.refresh:
            self.stats["cache_hits"] += 1                    # a known-missing file is not asked for again each run
            raise FetchError(f"HTTP 404 for {url} (cached {meta.get('fetched_at')})")
        if meta and os.path.exists(path) and not self.refresh:
            self.stats["cache_hits"] += 1
            return open(path, "rb").read()
        host = urllib.parse.urlsplit(url).netloc
        headers = {"User-Agent": UA, "Accept": "application/json, text/plain, */*"}
        if meta and os.path.exists(path):
            if meta.get("etag"): headers["If-None-Match"] = meta["etag"]
            if meta.get("last_modified"): headers["If-Modified-Since"] = meta["last_modified"]
        attempt = 0
        while True:
            if self.stats["requests"] >= self.max_requests:
                raise BudgetExhausted(f"request budget of {self.max_requests} used up before {url}")
            self._wait(host)
            self.stats["requests"] += 1
            self.log.append((host, self.last[host]))
            try:
                with self.opener.open(urllib.request.Request(url, headers=headers), timeout=self.timeout) as r:
                    body = r.read()
                    h = r.headers
                    status = getattr(r, "status", 200)
                break
            except urllib.error.HTTPError as e:
                if e.code == 304 and meta and os.path.exists(path):
                    self.stats["not_modified"] += 1
                    meta["checked_at"] = _now(); json.dump(meta, open(metap, "w"), indent=1)
                    return open(path, "rb").read()
                retryable = e.code == 429 or e.code >= 500
                if e.code == 404:
                    os.makedirs(os.path.dirname(metap), exist_ok=True)
                    json.dump({"url": url, "status": 404, "fetched_at": _now()}, open(metap, "w"), indent=1)
                if not retryable or attempt >= self.retries:
                    self.stats["errors"] += 1
                    raise FetchError(f"HTTP {e.code} for {url}")
                ra = e.headers.get("Retry-After") if e.headers else None
                self.sleep(float(ra) if ra and ra.isdigit() else 2 ** attempt)
            except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
                if attempt >= self.retries:
                    self.stats["errors"] += 1
                    raise FetchError(f"{type(e).__name__} for {url}: {e}")
                self.sleep(2 ** attempt)
            attempt += 1
            self.stats["retries"] += 1
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = path + ".part"
        open(tmp, "wb").write(body); os.replace(tmp, path)
        json.dump({"url": url, "status": status, "sha256": hashlib.sha256(body).hexdigest(), "bytes": len(body),
                   "etag": h.get("ETag"), "last_modified": h.get("Last-Modified"), "fetched_at": _now()}, open(metap, "w"), indent=1)
        self.stats["downloaded"] += 1; self.stats["bytes"] += len(body)
        return body

    def get_json(self, url):
        return json.loads(self.get(url).decode("utf-8"))

    def meta(self, url):
        _, metap = self._paths(url)
        return json.load(open(metap)) if os.path.exists(metap) else None


def _now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
