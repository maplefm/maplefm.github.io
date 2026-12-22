// Builds the owner's page: ONE file that works offline from a double click and sends nothing anywhere (the page forbids
// every network request). It is private: it holds a real, encrypted backup as the test. Never commit it or put it on the site.
//   npm i --no-save esbuild   then   node tools/keycopy/page.mjs OUT.html SAMPLE.enc "December 11, 2026" [SEALED.json]
// Without SEALED.json it only checks a key somebody found. With it, it also opens the sealed spare copy.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { b64 } from "../../worker-backup/src/seal.js";
const [out, sampleFile, label, sealedFile] = process.argv.slice(2);
const esbuild = createRequire(join(process.env.NODE_PATH || process.cwd(), "x.js"))("esbuild"), here = fileURLToPath(new URL("./", import.meta.url));
const data = { sample: { name: basename(sampleFile), label, b64: b64(readFileSync(sampleFile)) }, sealed: sealedFile ? JSON.parse(readFileSync(sealedFile, "utf8")) : null };
const plugin = { name: "data", setup(b) { b.onResolve({ filter: /^keycopy-data$/ }, () => ({ path: "d", namespace: "d" })); b.onLoad({ filter: /.*/, namespace: "d" }, () => ({ contents: JSON.stringify(data), loader: "json" })); } };
const js = (await esbuild.build({ entryPoints: [here + "page.src.js"], bundle: true, format: "iife", minify: false, write: false, charset: "utf8", plugins: [plugin] })).outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const css = `:root{color-scheme:light dark}*{box-sizing:border-box}body{font:17px/1.5 system-ui,sans-serif;max-width:680px;margin:0 auto;padding:24px 16px 60px;background:Canvas;color:CanvasText}h1{font-size:24px;margin:0 0 6px}h2{font-size:19px;margin:0 0 8px}section{border:1px solid GrayText;border-radius:12px;padding:18px;margin:18px 0}button{font:inherit;padding:10px 16px;border-radius:8px;border:1px solid GrayText;cursor:pointer;margin:10px 0 0}button.main{background:#1a5fb4;color:#fff;border-color:#1a5fb4}input{width:100%;font:inherit;padding:10px;border-radius:8px;border:1px solid GrayText;background:Field;color:FieldText}.out{padding:10px 12px;border-radius:8px;margin-top:12px;border:2px solid GrayText;overflow-wrap:anywhere}.good{border-color:#2a8a4a}.bad{border-color:#c0392b}label{display:block;font-weight:600;margin:14px 0 4px}[hidden]{display:none}`;
const sha = (x) => createHash("sha256").update(x).digest("base64");
const spare = `<section><h2>Test your spare copy</h2>
<p>The spare copy of the backup key is inside this page, locked. Only your recovery key (it starts with CFMKEY1) opens it.</p>
<label for="rkey">Your recovery key</label><input type="password" id="rkey" autocomplete="off" spellcheck="false">
<button class="main" id="open">Test my spare copy</button><div id="opened" class="out" role="status" hidden></div>
</section>`;
const find = `<section><h2>${sealedFile ? "Or check a key you found" : "Pick the files you found"}</h2>
<p>Choose one or more files. The page looks inside for the key and never shows it.</p>
<label for="files">Files to check</label><input type="file" id="files" multiple><div id="found" class="out" role="status" hidden></div></section>
<section><h2>Or paste a key</h2><label for="paste">Key to check</label><input type="password" id="paste" autocomplete="off" spellcheck="false">
<button${sealedFile ? "" : ' class="main"'} id="check">Is this the key?</button><div id="pasted" class="out" role="status" hidden></div></section>`;
const title = sealedFile ? "Club FM backup key" : "Is this the backup key?";
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${sha(css)}'; script-src 'sha256-${sha(js)}'">
<title>${title}</title><style>${css}</style></head><body><h1>${title}</h1>
<p>This page works on this computer only. It can't send anything anywhere, and it never shows a key.</p>
${sealedFile ? spare : ""}${find}<section id="last" hidden><details><summary>Only if GitHub has lost the key</summary><p>This puts exactly the backup key on your clipboard, so you can enter it again as INBOX_KEY in GitHub. Never paste it into a chat.</p><button id="copy">Copy the backup key</button></details></section><script>${js}</script></body></html>`;
writeFileSync(out, html); console.log("written, " + html.length + " characters");
