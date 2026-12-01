// Builds dist/ = a copy of web_live_build/ with the big scripts minified (inline scripts of index.html, games.js, hover-card.js).
// Smaller and faster to download and parse, and the code that reaches the browser is no longer readable (names inside functions are shortened, comments
// and spacing are gone). deploy.py deploys dist/. The source in web_live_build/ is untouched; nothing secret may ever be in front-end code anyway.
// Run: node scripts/build_dist.mjs        (deploy.py runs it)
import fs from 'node:fs';
import path from 'node:path';
import { transform } from 'esbuild';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const SRC = path.join(ROOT, 'web_live_build'), OUT = path.join(ROOT, 'dist');

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(SRC, OUT, { recursive: true });

const min = async (code, what) => {
  const r = await transform(code, { loader: 'js', minify: true, target: 'es2019', legalComments: 'none' });   // script mode: top-level names stay (inline onclick="..." needs them)
  return r.code.replace(/\n$/, '');
};

let before = 0, after = 0;
// 1. inline scripts of index.html (not JSON-LD, not external)
const htmlPath = path.join(OUT, 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');
const parts = []; let last = 0, m; const re = /<script>([\s\S]*?)<\/script>/g;
while ((m = re.exec(html))) {
  parts.push(html.slice(last, m.index));
  const js = m[1]; before += js.length;
  let out;
  try { out = await min(js, 'inline#' + parts.length); } catch (e) { console.log('inline script left as is:', String(e.message).split('\n')[0]); out = js; }
  after += out.length; parts.push('<script>' + out + '</script>'); last = m.index + m[0].length;
}
parts.push(html.slice(last));
fs.writeFileSync(htmlPath, parts.join(''));
// 2. separate scripts
for (const f of ['games.js', 'hover-card.js', 'hb-worker.js']) {
  const p = path.join(OUT, f); if (!fs.existsSync(p)) continue;
  const js = fs.readFileSync(p, 'utf8'); before += js.length;
  let out; try { out = await min(js, f); } catch (e) { console.log(f, 'left as is:', String(e.message).split('\n')[0]); out = js; }
  after += out.length; fs.writeFileSync(p, out);
}
console.log(`dist/ built: scripts ${(before / 1024).toFixed(0)} KB -> ${(after / 1024).toFixed(0)} KB; index.html ${(fs.statSync(htmlPath).size / 1024).toFixed(0)} KB`);
