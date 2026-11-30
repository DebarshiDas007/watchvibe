// GET /api/peek?cc=IN&ids=m:123,t:456:hi,...   (up to 40 titles; an id may end in :lang, the title's original language)
// What the title window needs, for a whole screenful of titles at once, so it can open with everything already known (no "checking" step):
// where each title streams in ONE country, its official logo, its age certificates and its IMDb id. The browser asks this quietly in the
// background for the titles on screen. The TMDB lookups run here (one call per title, cached at the edge for 6 hours, the same call /api/title makes).
// Answer: { "m:123": { p: { link, flatrate:[[id,name,logo]], ads, free, rent, buy } | {}, ex: { logo, certs: { CC: '16+' }, imdb } }, ... }

import { allow, tooMany } from '../_lib/limit.js';

const TMDB_KEY = '3fd2be6f0c70a2a598f084ddfb75487c';   // the same public key the site already ships to browsers

function json(body, ttl) {
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=' + ttl, 'X-Content-Type-Options': 'nosniff' }
  });
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const cc = (url.searchParams.get('cc') || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return json({ error: 'bad request' }, 60);
  const ids = [...new Set((url.searchParams.get('ids') || '').split(',').filter(x => /^[mt]:\d{1,9}(:[a-z]{2,3})?$/.test(x)))].slice(0, 40).sort();
  if (!ids.length) return json({}, 60);

  const cacheKey = new Request(url.origin + '/api/peek?cc=' + cc + '&ids=' + ids.join(','));
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) { const hit = await cache.match(cacheKey); if (hit) return hit; }
  if (!(await allow(context, 'peek', 40))) return tooMany();   // 40 uncached batches a minute per visitor

  const pick = a => (a || []).map(x => [x.provider_id, x.provider_name, x.logo_path || null]);
  const out = {}; let failed = 0, i = 0;
  const worker = async () => {
    while (i < ids.length) {
      const k = ids[i++], [kind, n, lang] = k.split(':'), isTv = kind === 't';
      try {
        const langs = ['en', 'null'].concat(lang ? [lang] : []).join(',');
        const api = 'https://api.themoviedb.org/3/' + (isTv ? 'tv' : 'movie') + '/' + n + '?api_key=' + TMDB_KEY
          + '&append_to_response=watch/providers,images,' + (isTv ? 'content_ratings' : 'release_dates') + ',external_ids&include_image_language=' + encodeURIComponent(langs);
        const r = await fetch(api, { cf: { cacheTtl: 21600, cacheEverything: true } });
        if (!r.ok) { failed++; continue; }
        const d = await r.json();
        const v = ((d['watch/providers'] && d['watch/providers'].results) || {})[cc];
        const p = v ? { link: v.link || null, flatrate: pick(v.flatrate), ads: pick(v.ads), free: pick(v.free), rent: pick(v.rent), buy: pick(v.buy) } : {};
        const logos = ((d.images && d.images.logos) || []).filter(l => l.file_path && !/\.svg$/i.test(l.file_path));
        const rank = l => (l.iso_639_1 === 'en' ? 0 : !l.iso_639_1 ? 1 : 2);
        logos.sort((a, b) => rank(a) - rank(b) || (b.vote_average || 0) - (a.vote_average || 0) || (b.width || 0) - (a.width || 0));
        const certs = {};
        if (isTv) ((d.content_ratings && d.content_ratings.results) || []).forEach(x => { if (x.rating && x.rating.trim()) certs[x.iso_3166_1] = x.rating.trim(); });
        else ((d.release_dates && d.release_dates.results) || []).forEach(x => {
          const rel = (x.release_dates || []).filter(y => y.certification && y.certification.trim());
          if (!rel.length) return;
          const q = rel.find(y => y.type === 3) || rel.find(y => y.type === 2) || rel[0];   // theatrical first
          certs[x.iso_3166_1] = q.certification.trim();
        });
        out[k] = { p, ex: { logo: logos.length ? logos[0].file_path : null, certs, imdb: (d.external_ids && d.external_ids.imdb_id) || null } };
      } catch (e) { failed++; }
    }
  };
  await Promise.all(Array.from({ length: 10 }, worker));

  const res = json(out, failed ? 60 : 3600);
  if (cache && !failed && context.waitUntil) context.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
