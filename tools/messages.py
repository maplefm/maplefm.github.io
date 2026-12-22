"""Which of the new Discord messages are switched on: data/messages.json on main, all off until the owner approves each.
Anything but a plain true is off, and so is a file that is missing or broken, so a mistake here keeps today's messages."""
import json, os

FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "messages.json")


def on(name, path=None):
    try:
        return json.load(open(path or os.environ.get("MESSAGES_FILE") or FILE, encoding="utf-8")).get(name) is True
    except Exception:
        return False


def once(key):
    """True the first time a key is asked for on this machine. The pump starts every pass from what it last managed to
    save, so if that save failed the state file forgets a post; this doesn't."""
    p = os.path.join(os.environ.get("RUNNER_TEMP") or "/tmp", "clubfm-sent-" + "".join(c if c.isalnum() else "-" for c in key))
    try:
        os.close(os.open(p, os.O_CREAT | os.O_EXCL)); return True
    except FileExistsError:
        return False


def undo(key):
    """the post was refused, so it may be tried again"""
    try: os.remove(os.path.join(os.environ.get("RUNNER_TEMP") or "/tmp", "clubfm-sent-" + "".join(c if c.isalnum() else "-" for c in key)))
    except OSError: pass


def count(kind, world, status, path=None, now=None):
    """One post, added to the day's totals (DISCORD_COUNTS, kept in the private archive): how many of each kind Discord
    took, refused or gave no clear answer to. No item, seller or person. A total that can't be kept never stops a post."""
    p = path or os.environ.get("DISCORD_COUNTS")
    if not p or not status: return
    try:
        import datetime, fcntl
        from zoneinfo import ZoneInfo
        day = datetime.datetime.fromtimestamp(now or datetime.datetime.now().timestamp(), ZoneInfo("America/New_York")).date()
        with open(os.path.join(os.environ.get("RUNNER_TEMP") or "/tmp", "clubfm-counts.lock"), "w") as lock:      # deals are also checked while a pass runs
            fcntl.flock(lock, fcntl.LOCK_EX)
            try: d = json.load(open(p, encoding="utf-8"))
            except Exception: d = {}
            old = (day - datetime.timedelta(days=60)).isoformat()
            d = {k: v for k, v in d.items() if k >= old} if isinstance(d, dict) else {}
            k = f"{kind}|{world}|{status}"; row = d.setdefault(day.isoformat(), {}); row[k] = row.get(k, 0) + 1
            with open(p + ".tmp", "w", encoding="utf-8") as f: json.dump(d, f, separators=(",", ":"), sort_keys=True)
            os.replace(p + ".tmp", p)
    except Exception as e: print("message count:", type(e).__name__)
