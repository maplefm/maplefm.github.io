// Builds the owner's recovery page: ONE file that works offline from a double click. It makes the recovery key and tests a
// copy with it. Nothing on it is sent anywhere (the page forbids every network request), and it is never put on the site:
//   npm i --no-save esbuild   then   node worker-backup/tools/recovery-page.mjs OUT.html
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
const esbuild = createRequire(join(process.env.NODE_PATH || process.cwd(), "x.js"))("esbuild"), here = fileURLToPath(new URL("./", import.meta.url));
const js = (await esbuild.build({ entryPoints: [here + "recovery-page.src.js"], bundle: true, format: "iife", minify: false, write: false, charset: "utf8" })).outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const css = `:root{color-scheme:light dark}*{box-sizing:border-box}body{font:16px/1.5 system-ui,sans-serif;max-width:720px;margin:0 auto;padding:24px 16px 60px;background:Canvas;color:CanvasText}h1{font-size:24px}h2{font-size:19px;margin:0 0 8px}section{border:1px solid GrayText;border-radius:12px;padding:18px;margin:18px 0}button{font:inherit;padding:10px 16px;border-radius:8px;border:1px solid GrayText;cursor:pointer;margin:4px 8px 4px 0}button.main{background:#1a5fb4;color:#fff;border-color:#1a5fb4}textarea,input[type=text]{width:100%;font:14px/1.4 ui-monospace,monospace;padding:10px;border-radius:8px;border:1px solid GrayText;background:Field;color:FieldText}.out{padding:10px 12px;border-radius:8px;margin-top:12px;border:1px solid}.good{border-color:#2a8a4a}.bad{border-color:#c0392b}label{display:block;font-weight:600;margin:14px 0 4px}[hidden]{display:none}table{border-collapse:collapse}td{padding:2px 14px 2px 0}`;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'sha256-${createHash("sha256").update(css).digest("base64")}'; script-src 'sha256-${createHash("sha256").update(js).digest("base64")}'">
<title>Club FM recovery key</title><style>${css}</style></head><body>
<h1>Club FM recovery key</h1>
<p>This page works on this computer only. It can't send anything anywhere.</p>
<section><h2>1. Make the recovery key</h2>
<p>The recovery key is the only thing that can open the account backups. Nobody else has it, and it can't be made again. Keep it in two places, such as your password manager and a printed page.</p>
<p>Copying puts the key on the clipboard. If this computer keeps a clipboard history or shares it with other devices, turn that off first (Windows: Settings, System, Clipboard), or print the key instead.</p>
<button class="main" id="make">Make my recovery key</button>
<div id="made" hidden>
<label for="key">Recovery key (secret, never send it to anyone, Claude included)</label><textarea id="key" rows="4" readonly spellcheck="false"></textarea>
<button id="copykey">Copy the recovery key</button><button id="print">Print it</button>
<label for="again">Saved it? Paste it back from where you saved it</label><textarea id="again" rows="4" spellcheck="false" autocomplete="off"></textarea>
<div id="match" class="out" hidden></div>
<div id="pubbox" hidden><label for="pub">Public key (safe to send, it can only lock backups)</label><textarea id="pub" rows="4" readonly spellcheck="false"></textarea>
<button class="main" id="copypub">Copy the public key</button></div></div></section>
<section><h2>2. Test a backup</h2>
<p>Choose the files of one backup: manifest.json and every part. With manifest.json alone, only the key is tested. You see totals, never anyone's details.</p>
<label for="files">Backup files</label><input type="file" id="files" multiple>
<label for="tkey">Recovery key</label><textarea id="tkey" rows="4" spellcheck="false" autocomplete="off"></textarea>
<button class="main" id="test">Test this backup</button><div id="result" class="out" hidden></div></section>
<script>${js}</script></body></html>`;
writeFileSync(process.argv[2], html); console.log("written, " + html.length + " characters");
