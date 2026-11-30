// GET /api/title?id=m:123  (or t:456)  [&lang=hi]
// Everything the title window needs from TMDB in ONE request from the visitor: where it streams in every country, the official logo,
// the age certifications and the IMDb id. The browser used to ask TMDB directly (two calls), which is slow or blocked on some mobile
// networks; now the lookup runs here and is cached at the edge for 6 hours, shared by every visitor.
// Answer: { prov: { CC: { link, flatrate:[[id,name,logo]], ads, free, rent, buy } }, ex: { logo, certs: { CC: '16+' }, imdb } }

import { allow, tooMany } from '../_lib/limit.js';

const TMDB_KEY = '3fd2be6f0c70a2a598f084ddfb75487c';   // the same public key the site already ships to browsers

function json(body, ttl) {
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=' + ttl, 'X-Content-Type-Options': 'nosniff' }
  });
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const id = url.searchParams.get('id') || '';
  if (!/^[mt]:\d{1,9}$/.test(id)) return json({ error: 'bad request' }, 60);
  const lang = /^[a-z]{2,3}$/.test(url.searchParams.get('lang') || '') ? url.searchParams.get('lang') : '';
  const isTv = id[0] === 't', n = id.slice(2);

  const cacheKey = new Request(url.origin + '/api/title?id=' + id + '&lang=' + lang);
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) { const hit = await cache.match(cacheKey); if (hit) return hit; }
  if (!(await allow(context, 'title', 60))) return tooMany();   // 60 uncached lookups a minute per visitor

  const langs = ['en', 'null'].concat(lang ? [lang] : []).join(',');
  const api = 'https://api.themoviedb.org/3/' + (isTv ? 'tv' : 'movie') + '/' + n + '?api_key=' + TMDB_KEY
    + '&append_to_response=watch/providers,images,' + (isTv ? 'content_ratings' : 'release_dates') + ',external_ids&include_image_language=' + encodeURIComponent(langs);
  let d;
  try {
    const r = await fetch(api, { cf: { cacheTtl: 21600, cacheEverything: true } });
    if (!r.ok) return json({ error: 'upstream ' + r.status }, 60);
    d = await r.json();
  } catch (e) { return json({ error: 'upstream failed' }, 30); }

  const pick = a => (a || []).map(x => [x.provider_id, x.provider_name, x.logo_path || null]);
  const prov = {};
  for (const [cc, v] of Object.entries((d['watch/providers'] && d['watch/providers'].results) || {})) prov[cc] = { link: v.link || null, flatrate: pick(v.flatrate), ads: pick(v.ads), free: pick(v.free), rent: pick(v.rent), buy: pick(v.buy) };

  const logos = ((d.images && d.images.logos) || []).filter(l => l.file_path && !/\.svg$/i.test(l.file_path));
  const rank = l => (l.iso_639_1 === 'en' ? 0 : !l.iso_639_1 ? 1 : 2);
  logos.sort((a, b) => rank(a) - rank(b) || (b.vote_average || 0) - (a.vote_average || 0) || (b.width || 0) - (a.width || 0));
  const certs = {};
  if (isTv) ((d.content_ratings && d.content_ratings.results) || []).forEach(r => { if (r.rating && r.rating.trim()) certs[r.iso_3166_1] = r.rating.trim(); });
  else ((d.release_dates && d.release_dates.results) || []).forEach(r => {
    const rel = (r.release_dates || []).filter(x => x.certification && x.certification.trim());
    if (!rel.length) return;
    const p = rel.find(x => x.type === 3) || rel.find(x => x.type === 2) || rel[0];   // theatrical first
    certs[r.iso_3166_1] = p.certification.trim();
  });
  const out = { prov, ex: { logo: logos.length ? logos[0].file_path : null, certs, imdb: (d.external_ids && d.external_ids.imdb_id) || null } };

  const res = json(out, 3600);
  if (cache && context.waitUntil) context.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
