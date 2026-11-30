// Builds web_live_build/title_meta.json: for every title in the catalogue, where it streams in India today (provider ids per kind), its official
// logo, its age certificates (India, US, UK) and its IMDb id. The app loads this one file after the first screen, so the title window opens with
// everything already known: no "checking where to watch", no title that pops in late, no matter how fast someone scrolls.
// Provider lists are refreshed every run (they change daily); logo / certificates / IMDb id change rarely, so each run refreshes only the
// titles that have none yet, plus one thirtieth of the rest. Never invents data: a title TMDB does not answer for keeps yesterday's entry.
// Run: node scripts/build_title_meta.mjs     (refresh_daily.mjs runs it; about 10 minutes the first time, 5 after)
import fs from 'node:fs';
import path from 'node:path';
import { readCore } from './_core.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HTML = path.join(ROOT, 'web_live_build', 'index.html');
const OUT = path.join(ROOT, 'web_live_build', 'title_meta.json');
const KEY = (fs.readFileSync(HTML, 'utf8').match(/DEFAULT_TMDB_KEY = '([0-9a-f]+)'/) || [])[1];
const API = 'https://api.themoviedb.org/3';
const CC = 'IN', CERT_CC = ['IN', 'US', 'GB'], FAIL_LIMIT = 0.25;
if (!KEY) throw new Error('no TMDB key found');

async function get(url, tries = 5) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.status === 429) { await new Promise(r => setTimeout(r, 1200 * (i + 1))); continue; }
      if (r.status === 404) return { __missing: true };
      if (!r.ok) { await new Promise(r => setTimeout(r, 600 * (i + 1))); continue; }
      return await r.json();
    } catch (e) { await new Promise(r => setTimeout(r, 600 * (i + 1))); }
  }
  return null;
}
async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } }));
}

// the catalogue: built-in + extra + the daily new releases (the app finds them by the same key)
const extra = JSON.parse(fs.readFileSync(path.join(ROOT, 'web_live_build', 'catalog_extra.json'), 'utf8'));
let news = []; try { news = JSON.parse(fs.readFileSync(path.join(ROOT, 'web_live_build', 'catalog_fresh.json'), 'utf8')).news || []; } catch (e) {}
const all = readCore(ROOT).concat(extra, news);
const refOf = m => {
  const t = /^tmdb-(m|tv)-(\d+)$/.exec(String(m.id));
  if (t) return { k: (t[1] === 'tv' ? 't' : 'm') + t[2], ep: t[1] === 'tv' ? 'tv' : 'movie', n: t[2] };
  if (!m.tmdbId || !/^\d+$/.test(String(m.tmdbId))) return null;
  const tv = m.type === 'Series';
  return { k: (tv ? 't' : 'm') + m.tmdbId, ep: tv ? 'tv' : 'movie', n: String(m.tmdbId) };
};
const titles = new Map();
for (const m of all) { const r = refOf(m); if (r && !titles.has(r.k)) titles.set(r.k, { ...r, lang: /^[a-z]{2,3}$/.test(m.language || '') ? m.language : '' }); }
const list = [...titles.values()];
console.log('titles:', list.length);

let prev = { p: {}, e: {}, pv: {} };
try { prev = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) {}
const dayNo = Math.floor(Date.now() / 864e5), hash = s => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

const pv = {}, p = {}, e = {};
let failedP = 0, failedE = 0, doneN = 0, exFetched = 0;
const failedKeys = new Set();
await pool(list, 8, async t => {
  // 1. where it streams in India (every run)
  const d = await get(`${API}/${t.ep}/${t.n}/watch/providers?api_key=${KEY}`);
  if (!d) { failedP++; failedKeys.add(t.k); }
  else if (!d.__missing) {
    const v = (d.results || {})[CC];
    if (v) {
      const kinds = ['flatrate', 'ads', 'free', 'rent', 'buy'].map(k => (v[k] || []).map(x => { pv[x.provider_id] = [x.provider_name, x.logo_path || null]; return x.provider_id; }));
      if (kinds.some(a => a.length)) p[t.k] = kinds;
    }
  } else if (prev.p[t.k]) p[t.k] = prev.p[t.k];
  // 2. logo / certificates / IMDb id (only when missing, plus a rolling thirtieth)
  const have = prev.e[t.k];
  if (have && hash(t.k) % 30 !== dayNo % 30) { e[t.k] = have; }
  else {
    const langs = ['en', 'null'].concat(t.lang ? [t.lang] : []).join(',');
    const x = await get(`${API}/${t.ep}/${t.n}?api_key=${KEY}&append_to_response=images,${t.ep === 'tv' ? 'content_ratings' : 'release_dates'},external_ids&include_image_language=${encodeURIComponent(langs)}`);
    if (!x) { failedE++; if (have) e[t.k] = have; }
    else if (!x.__missing) {
      const logos = ((x.images && x.images.logos) || []).filter(l => l.file_path && !/\.svg$/i.test(l.file_path));
      const rank = l => (l.iso_639_1 === 'en' ? 0 : !l.iso_639_1 ? 1 : 2);
      logos.sort((a, b) => rank(a) - rank(b) || (b.vote_average || 0) - (a.vote_average || 0) || (b.width || 0) - (a.width || 0));
      const certs = {};
      if (t.ep === 'tv') ((x.content_ratings && x.content_ratings.results) || []).forEach(r => { if (CERT_CC.includes(r.iso_3166_1) && r.rating && r.rating.trim()) certs[r.iso_3166_1] = r.rating.trim(); });
      else ((x.release_dates && x.release_dates.results) || []).forEach(r => {
        if (!CERT_CC.includes(r.iso_3166_1)) return;
        const rel = (r.release_dates || []).filter(y => y.certification && y.certification.trim());
        if (!rel.length) return;
        const q = rel.find(y => y.type === 3) || rel.find(y => y.type === 2) || rel[0];   // theatrical first
        certs[r.iso_3166_1] = q.certification.trim();
      });
      e[t.k] = [logos.length ? logos[0].file_path : '', certs, (x.external_ids && x.external_ids.imdb_id) || ''];
      exFetched++;
    } else if (have) e[t.k] = have;
  }
  if (++doneN % 1000 === 0) process.stdout.write(`\r${doneN}/${list.length}   `);
});
console.log();

if (failedP / list.length > FAIL_LIMIT) {
  console.log(`WARNING: ${failedP} of ${list.length} provider lookups failed, keeping the previous title_meta.json`);
  process.exit(prev.day ? 0 : 1);
}
// a provider that failed to answer keeps its previous list (never an empty one from a failed call)
for (const k of failedKeys) { if (!prev.p[k]) continue; p[k] = prev.p[k]; prev.p[k].flat().forEach(id => { if (prev.pv[id]) pv[id] = prev.pv[id]; }); }
const today = new Date().toISOString().slice(0, 10);
fs.writeFileSync(OUT, JSON.stringify({ v: 1, day: today, cc: CC, pv, p, e }));
console.log(`title_meta.json: ${Object.keys(p).length} titles with streaming in ${CC}, ${Object.keys(e).length} with logo/certificates (${exFetched} fetched today), failed: providers ${failedP}, extras ${failedE}`);
console.log('title_meta.json is', (fs.statSync(OUT).size / 1024).toFixed(0), 'KB');
