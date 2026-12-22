"""Club FM runs without any AI service (owner rule, Dec 22 2026): no AI host, SDK, key, model binding or AI workflow step
may enter the code that runs the site, the server, the scanners or the scheduled jobs. Reads the tracked files, no network.

  python3 tests/no-ai-dependency.py              check this checkout
  python3 tests/no-ai-dependency.py --selftest   plant one of each kind in a throwaway copy and prove each is caught

An exception needs the owner's explicit yes first; then name the file and the reason in ALLOWED.
tests/ is left out: nothing there runs in production, and this file has to spell the names it looks for."""
import os, re, subprocess, sys, tempfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
CODE = (".py", ".js", ".mjs", ".cjs", ".ts", ".html", ".yml", ".yaml", ".toml", ".sh", ".bat", ".ps1", ".txt")
ALLOWED = {}    # "path": "why, and when the owner approved it"
RULES = [
    ("an AI service's address", re.compile(
        r"api\.anthropic\.com|api\.openai\.com|\.openai\.azure\.com|generativelanguage\.googleapis\.com|aiplatform\.googleapis\.com"
        r"|openrouter\.ai|api\.mistral\.ai|api\.cohere\.(?:ai|com)|api\.groq\.com|api\.deepseek\.com|api\.perplexity\.ai|api\.x\.ai"
        r"|api\.together\.(?:ai|xyz)|api\.replicate\.com|api-inference\.huggingface\.co|router\.huggingface\.co|bedrock-runtime|gateway\.ai\.cloudflare\.com", re.I)),
    ("an AI SDK", re.compile(
        r"^\s*(?:import|from)\s+(?:anthropic|openai|cohere|mistralai|groq|litellm|langchain\w*|ollama|google\.(?:generativeai|genai))\b"
        r"|(?:from|import|require\()\s*[\"'](?:@anthropic-ai/|openai[\"'/]|@google/(?:generative-ai|genai)|@ai-sdk/|cohere-ai|langchain|@langchain/)"
        r"|(?:pip3?|npm|npx|yarn|pnpm)\b[^\n#]*\s(?:anthropic|openai|litellm|langchain|@anthropic-ai/\S+|@google/genai|@openai/\S+)(?=[\s=@\"']|$)", re.I | re.M)),
    ("an AI key", re.compile(r"\b(?:ANTHROPIC|OPENAI|CLAUDE_CODE|CLAUDE|GEMINI|GROQ|MISTRAL|COHERE|OPENROUTER|DEEPSEEK|PERPLEXITY|REPLICATE)_(?:API_|OAUTH_|AUTH_)?(?:KEY|TOKEN)\b")),
    ("a Cloudflare AI binding", re.compile(r"\benv\.AI\b|^\s*\[+ai\]+|[\"'`]@cf/", re.M)),
    ("an AI workflow step", re.compile(r"uses:\s*(?:anthropics/|openai/|google-github-actions/run-gemini)|actions/ai-inference|^\s*(?:-\s+)?(?:run:\s*)?(?:claude|codex|gemini)\s+-", re.I | re.M)),
]


def tracked(root):
    out = subprocess.run(["git", "-C", root, "ls-files", "-z"], capture_output=True, text=True, check=True).stdout.split("\0")
    # item pages and other generated pages hold data, not code: only pages outside those folders are read
    return [f for f in out if f.endswith(CODE) and not f.startswith(("tests/", "item/", "items/", "map/", "monster/", "quest/", "npc/"))]


def scan(root, files):
    found, read = [], 0
    for f in files:
        try: text = open(os.path.join(root, f), encoding="utf-8", errors="replace").read()
        except FileNotFoundError: continue
        read += 1
        if f in ALLOWED: continue
        for what, rx in RULES:
            m = rx.search(text)
            if m: found.append((f, text.count("\n", 0, m.start(0) + len(m.group(0)) - len(m.group(0).lstrip())) + 1, what))
    return found, read


def selftest():
    good = {"tools/ok.py": "import json  # Claude used to read this file; see claude.ai notes\n", "worker/src/ok.js": 'const AI = 1; // "ask Claude"\n'}
    bad = [("tools/a.py", 'U = "https://api.anthropic.com/v1/messages"\n', "an AI service's address"),
           ("worker/src/b.js", 'await fetch("https://api.openai.com/v1/responses")\n', "an AI service's address"),
           ("tools/c.py", "import json\nfrom openai import OpenAI\n", "an AI SDK"),
           ("assets/d.js", 'import x from "@anthropic-ai/sdk"\n', "an AI SDK"),
           (".github/workflows/e.yml", "    - run: pip install pillow anthropic==1.0\n", "an AI SDK"),
           (".github/workflows/f.yml", "      env: { K: \"${{ secrets.ANTHROPIC_API_KEY }}\" }\n", "an AI key"),
           ("worker/src/g.js", 'const r = await env.AI.run("x", {});\n', "a Cloudflare AI binding"),
           ("worker/wrangler.toml", 'name = "x"\n[ai]\nbinding = "AI"\n', "a Cloudflare AI binding"),
           (".github/workflows/h.yml", "      - uses: anthropics/claude-code-action@v1\n", "an AI workflow step"),
           (".github/workflows/i.yml", "      - run: claude -p 'fix it'\n", "an AI workflow step")]
    fails = 0
    with tempfile.TemporaryDirectory() as d:
        def put(f, s):
            os.makedirs(os.path.dirname(os.path.join(d, f)), exist_ok=True); open(os.path.join(d, f), "w", encoding="utf-8").write(s)
        for f, s in good.items(): put(f, s)
        hits, n = scan(d, list(good))
        ok = not hits and n == len(good); fails += not ok
        print("ok  " if ok else "FAIL", "words about AI in a comment are not a dependency", hits or "")
        for f, s, want in bad:
            put(f, s); got = [w for _, _, w in scan(d, [f])[0]]
            ok = want in got; fails += not ok
            print("ok  " if ok else "FAIL", "planted in %s: %s" % (f, want), "" if ok else got)
    return fails


if __name__ == "__main__":
    if "--selftest" in sys.argv: sys.exit(1 if selftest() else 0)
    hits, n = scan(ROOT, tracked(ROOT))
    if n < 100: print("FAIL only %d files read, the check saw too little" % n); sys.exit(1)
    for f, line, what in hits: print("FAIL %s:%d has %s. Production must run without AI; an exception needs the owner's yes first." % (f, line, what))
    if not hits: print("ok   %d production files read, no AI service, SDK, key, binding or workflow step" % n)
    sys.exit(1 if hits else 0)
