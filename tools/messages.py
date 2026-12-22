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
