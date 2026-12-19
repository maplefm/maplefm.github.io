"""Job logs on this public repository are public. A crash in a tool that handles pay or scanner data must not print the
exception's message (a KeyError on a scanner name, a ValueError with an amount): only its type and where it happened.
Set PAY_DEBUG=1 on your own computer for the full traceback.
  import quietlog; quietlog.install()"""
import os, sys, traceback


def _hook(kind, value, tb):
    where = [f"{os.path.basename(f.filename)}:{f.lineno} in {f.name}" for f in traceback.extract_tb(tb)][-4:]
    sys.stderr.write("error: %s (message withheld: public log) at %s\n" % (kind.__name__, " <- ".join(reversed(where)) or "?"))


def install():
    if os.environ.get("PAY_DEBUG") == "1": return
    sys.excepthook = _hook
