// Builds web_live_build/catalog_x.json, the small copy of catalog_extra.json that the app downloads.
// Nothing is lost: every field that can be rebuilt exactly (id, region, vibeReality, vibeVotes, the TMDB image address prefixes) is left out
// only when the rebuilt value is identical to the stored one; anything that differs is kept as it is. index.html (catExpand) puts it back.
// catalog_extra.json stays the source of truth that all data scripts read and write. deploy.py runs this before every deploy.
// Run: node scripts/compact_extra.mjs [--check]     (--check also expands the file again and compares every film with the source)
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const SRC = path.join(ROOT, 'web_live_build', 'catalog_extra.json');
const OUT = path.join(ROOT, 'web_live_build', 'catalog_x.json');
const P5 = 'https://image.tmdb.org/t/p/w500', B12 = 'https://image.tmdb.org/t/p/w1280', B7 = 'https://image.tmdb.org/t/p/w780';
const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const SECOND = { must_watch: 'mind_blown', mind_blown: 'must_watch', fun_time: 'must_watch', emotional_damage: 'must_watch', hidden_gem: 'must_watch' };
const THIRD = { must_watch: 'fun_time', mind_blown: 'fun_time', fun_time: 'mind_blown', emotional_damage: 'mind_blown', hidden_gem: 'mind_blown' };
const reality = m => { const r = m.rating, q = r >= 8 ? 'an exceptional' : r >= 7 ? 'a well-loved' : r >= 6 ? 'an enjoyable' : 'a divisive'; return `Audiences describe ${m.title} as ${q} ${(m.genres || [])[0]} experience${r >= 7 ? ' with verified cinematic quality' : ''}.`; };
const votes = m => { const v = m.totalVotes || 0, d = m.dominantVibe; return { [d]: Math.round(v * 0.55), [SECOND[d]]: Math.round(v * 0.30), [THIRD[d]]: Math.round(v * 0.15) }; };

const src = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const reg = {}; src.forEach(m => { if (m.language && m.region) { if (reg[m.language] && reg[m.language] !== m.region) reg[m.language + '|' + m.region] = m.region; else reg[m.language] = m.region; } });
const langReg = {}; Object.keys(reg).filter(k => !k.includes('|')).forEach(k => langReg[k] = reg[k]);

function compact(m) {
  const o = { ...m };
  if (o.id === slug(o.title) + '-' + o.tmdbId) delete o.id;
  if (langReg[o.language] === o.region) delete o.region;
  if (o.vibeReality === reality(o)) delete o.vibeReality;
  if (JSON.stringify(o.vibeVotes) === JSON.stringify(votes(o))) delete o.vibeVotes;
  if (typeof o.poster === 'string' && o.poster.startsWith(P5 + '/')) { o.po = o.poster.slice(P5.length); delete o.poster; }
  if (typeof o.backdrop === 'string') {
    if (o.backdrop.startsWith(B12 + '/')) { o.bd = o.backdrop.slice(B12.length); delete o.backdrop; }
    else if (o.po && o.backdrop === B7 + o.po) { o.bd = 0; delete o.backdrop; }   // no backdrop on TMDB: the poster stands in
  }
  return o;
}
// the same steps as catExpand in index.html
function expand(o, reg) {
  const m = { ...o };
  if (m.id === undefined) m.id = slug(m.title) + '-' + m.tmdbId;
  if (m.region === undefined) m.region = reg[m.language];
  if (m.po !== undefined) { m.poster = P5 + m.po; delete m.po; }
  if (m.bd !== undefined) { m.backdrop = m.bd === 0 ? B7 + (m.poster || '').slice(P5.length) : B12 + m.bd; delete m.bd; }
  if (m.vibeReality === undefined) m.vibeReality = reality(m);
  if (m.vibeVotes === undefined) m.vibeVotes = votes(m);
  return m;
}

const out = { v: 2, reg: langReg, d: src.map(compact) };
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`catalog_x.json ${(fs.statSync(OUT).size / 1048576).toFixed(2)} MB (source ${(fs.statSync(SRC).size / 1048576).toFixed(2)} MB), ${src.length} films`);
if (process.argv.includes('--check')) {
  const back = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  let bad = 0;
  back.d.forEach((o, i) => {
    const e = expand(o, back.reg), s = src[i];
    const keys = new Set([...Object.keys(e), ...Object.keys(s)]);
    for (const k of keys) if (JSON.stringify(e[k]) !== JSON.stringify(s[k])) { if (bad++ < 5) console.log('DIFF', s.title, k, JSON.stringify(e[k]), JSON.stringify(s[k])); break; }
  });
  console.log(bad ? `${bad} films differ` : 'all films identical after expanding');
  if (bad) process.exit(1);
}
