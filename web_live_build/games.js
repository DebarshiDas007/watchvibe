// WatchVibe Game Night: Draw the Movie, Movie Fibber and Who's the Impostor?
// Rooms live in Supabase Realtime (broadcast + presence): nothing is stored, friends join with a link.
//
// Trust model (no server needed):
// - Every player makes a private signing key on their own device. Their player id is derived from the public key,
//   their presence entry is signed, and every message they send is signed. Nobody can speak for someone else.
// - One player is the host. The host runs the game, and only the host's signed state is accepted by the others.
//   The host is the first player in the room's join order who is in the room with their screen on; if the host
//   leaves or their screen is off for a few seconds, the next player takes over.
// - Secret things (the film to draw, the impostor and the films, who wrote which fake plot) stay on the host's
//   device. A player who must know a secret gets it encrypted just for them.
// Uses globals from index.html: mediaDatabase, esc, showToast, currentUserSession, dcIsIndian, dcSimilar, ps, Track, getActiveTmdbKey, TMDB_BASE_URL.

const GN = {
  code: null, ch: null, me: null, keys: null, st: null, sec: null, mine: {}, members: [], feed: [], strokes: [], strokesKey: '', out: [],
  tick: 0, flushT: 0, beatT: 0, tool: { c: '#111111', w: 7, erase: false }, cur: null, rcur: null, canvas: null, ctx: null, wrap: null,
  joinCode: '', pub: {}, aes: {}, valid: {}, vq: {}, lastN: {}, seq: 0, goneSince: {}, awaySince: {}, syncTok: 0, sendQ: Promise.resolve(),
  myFib: null, lastChat: 0, askT: [], stageKey: '', lost: {}, pend: {}, dq: { next: 1 }, dqOut: 0, dheld: [], snapHeld: null, heard: {}, dks: {}, nameOv: {}
};
const GN_ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const GN_COLORS = ['#111111', '#ffffff', '#9ca3af', '#ef4444', '#f97316', '#facc15', '#22c55e', '#06b6d4', '#3b82f6', '#a855f7', '#ec4899', '#92400e'];
const GN_SIZES = [3, 7, 14, 26];
const GN_MAX = 10;
const GN_GRACE_GONE = 5000;     // a player who drops out for less than this (a reload, a network blip) keeps their turn
const GN_GRACE_AWAY = 6000;     // a host whose screen is off for longer than this hands the game to the next player
const GN_ID_RE = /^[a-z2-7]{10}$/;
const GN_GAMES = {
  draw: { name: 'Draw the Movie', min: 2, icon: 'fa-paintbrush', desc: 'One player draws a film. Everyone else races to type its name. Faster guesses score more.' },
  fib: { name: 'Movie Fibber', min: 3, icon: 'fa-masks-theater', desc: 'Everyone writes a fake plot for a real film. Spot the real plot and fool your friends with yours.' },
  imp: { name: "Who's the Impostor?", min: 3, icon: 'fa-user-secret', desc: 'Everyone gets the same film except one secret impostor, who gets a similar one. Write a clue, talk it over, then vote. Vote out the impostor to win, like Among Us.' },
  song: { name: 'Guess the Song', min: 1, icon: 'fa-record-vinyl', isNew: true, desc: 'Hear a few seconds of a song and pick its name from four options. The sooner you get it, the more points. Take turns with friends, or play solo.' }
};

// ---------- small helpers
const gnNorm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
const gnRand = n => Math.floor(Math.random() * n);
const gnRandSecure = n => { try { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; } catch (e) { return gnRand(n); } };
function gnShuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = gnRand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const b64 = buf => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(String(s || '')), c => c.charCodeAt(0));
const gnEnc = s => new TextEncoder().encode(s);
const gnCleanName = s => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
function gnColorOf(id) { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return `hsl(${h % 360} 70% 60%)`; }
function gnSavedName() {
  let n = ''; try { n = localStorage.getItem('gn_name') || ''; } catch (e) {}
  if (!n && typeof currentUserSession !== 'undefined' && currentUserSession && currentUserSession.name) n = String(currentUserSession.name).split(/\s+/)[0];
  return gnCleanName(n);
}
function gnLink() { return `${location.origin}/?game=${GN.code}`; }
function gnMember(u) { return GN.members.find(m => m.id === u) || null; }
function gnMeId() { return GN.me ? GN.me.id : ''; }
// two friends with the same name get a number, in join order
function gnName(u) {
  const m = gnMember(u); const base = m ? m.name : (GN.st && GN.st.names && GN.st.names[u] ? GN.st.names[u] : 'Player');
  const order = (GN.st && GN.st.joined) || GN.members.map(x => x.id);
  const same = order.filter(id => { const x = gnMember(id); const n = x ? x.name : (GN.st && GN.st.names && GN.st.names[id]); return n === base; });
  const k = same.indexOf(u); return k > 0 ? `${base} ${k + 1}` : base;
}
const gnColor = u => gnColorOf(u);
function gnDeadline(st, sec) { st.deadline = Date.now() + sec * 1000; st.dur = sec * 1000; }
function gnLeft(st) { return Math.max(0, Math.ceil(((st || GN.st || {}).deadline - Date.now()) / 1000)) || 0; }
function gnCompact(m) { return { id: m.id, title: m.title, year: m.year, poster: m.poster, genres: (m.genres || []).filter(g => !/^(Trending|Cinema|Series|Movie)$/i.test(g)).slice(0, 3) }; }

// ---------- presence: who is here, who can host
// "who is here" comes from presence, but presence can arrive late or not at all while the game messages themselves flow fine.
// So a player we have just heard from (a signed message in the last 10 s) counts as here too, until presence says they left.
const gnHeardWithin = (u, ms) => { if (u && u === gnMeId()) return true; const h = GN.heard[u]; return !!(h && Date.now() - h < ms); };   // we are always "heard" by ourselves: this code is running
function gnHere(u) { if (gnMember(u)) return true; const g = GN.goneSince[u]; if (g) return Date.now() - g < GN_GRACE_GONE; return gnHeardWithin(u, 10000); }
function gnHereIds() { const ids = new Set(GN.members.map(m => m.id)); Object.keys(GN.goneSince).concat(Object.keys(GN.heard)).forEach(u => { if (gnHere(u)) ids.add(u); }); return [...ids].filter(u => !GN.st || !GN.st.joined || GN.st.joined.includes(u)); }
// a host whose screen is off but who is still sending (a desktop tab in the background) stays host; only a host that goes silent hands over
function gnCanHost(u) { if (!gnHere(u)) return false; if (GN.lost[u] && Date.now() - GN.lost[u] < 30000 && !(u === gnMeId() && GN.st)) return false; const a = GN.awaySince[u]; return !(a && Date.now() - a > GN_GRACE_AWAY && !gnHeardWithin(u, 5000)); }
function gnHostId() {
  const st = GN.st; if (!st) return null;
  if (st.host && gnCanHost(st.host)) return st.host;
  const next = (st.joined || []).find(u => gnCanHost(u)); if (next) return next;
  if (st.host && gnHere(st.host)) return st.host;               // everyone's screen is off: keep the host we have
  return (st.joined || []).find(u => gnHere(u)) || null;
}
function gnIsHost() { return !!(GN.st && GN.me && gnHostId() === GN.me.id); }

// ---------- keys and identity
async function gnIdOf(sk) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', gnEnc(sk.x + '.' + sk.y)));
  const a = 'abcdefghijklmnopqrstuvwxyz234567'; let s = ''; for (let i = 0; i < 10; i++) s += a[h[i] & 31]; return s;
}
async function gnInitKeys() {
  if (GN.me) return GN.me;
  if (!(window.crypto && crypto.subtle)) throw new Error('nocrypto');
  let saved = null; try { saved = JSON.parse(sessionStorage.getItem('gn_keys2') || 'null'); } catch (e) {}
  let sigPriv, sq, dhPriv, dq;
  if (saved && saved.sp && saved.dp) {
    sigPriv = await crypto.subtle.importKey('jwk', saved.sp, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    dhPriv = await crypto.subtle.importKey('jwk', saved.dp, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
    sq = saved.sq; dq = saved.dq;
  } else {
    const s = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const d = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
    const sp = await crypto.subtle.exportKey('jwk', s.privateKey), dp = await crypto.subtle.exportKey('jwk', d.privateKey);
    sq = await crypto.subtle.exportKey('jwk', s.publicKey); dq = await crypto.subtle.exportKey('jwk', d.publicKey);
    sigPriv = s.privateKey; dhPriv = d.privateKey;
    try { sessionStorage.setItem('gn_keys2', JSON.stringify({ sp, sq, dp, dq })); } catch (e) {}
  }
  const sk = { x: sq.x, y: sq.y }, dk = { x: dq.x, y: dq.y };
  GN.keys = { sigPriv, dhPriv };
  GN.me = { id: await gnIdOf(sk), name: gnSavedName(), sk, dk, ts: 0 };
  let n = 0; try { n = Number(sessionStorage.getItem('gn_seq') || 0); } catch (e) {}
  GN.seq = Math.max(n, Date.now());
  return GN.me;
}
const gnSigAlg = { name: 'ECDSA', hash: 'SHA-256' };
const gnPresBase = m => [m.id, m.name, m.dk.x, m.dk.y, m.ts].join('|');
async function gnValidMeta(key, m) {
  if (!m || m.id !== key || !GN_ID_RE.test(key) || !m.sk || !m.dk || typeof m.sk.x !== 'string' || typeof m.sk.y !== 'string' || typeof m.dk.x !== 'string' || typeof m.dk.y !== 'string' || typeof m.ps !== 'string') return false;
  const ck = key + '|' + m.ps; if (GN.valid[ck] !== undefined) return GN.valid[ck];
  let ok = false;
  try {
    if ((await gnIdOf(m.sk)) === key) {
      const k = GN.pub[key] || await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: m.sk.x, y: m.sk.y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      ok = await crypto.subtle.verify(gnSigAlg, k, unb64(m.ps), gnEnc(gnPresBase(m)));
      if (ok) GN.pub[key] = k;
    }
  } catch (e) { ok = false; }
  GN.valid[ck] = ok; return ok;
}
async function gnTrack() {
  const me = GN.me; if (!GN.ch || !me) return;
  const sig = await crypto.subtle.sign(gnSigAlg, GN.keys.sigPriv, gnEnc(gnPresBase(me)));
  GN.trackedAway = !!document.hidden; GN.trackedName = me.name; GN.trackedAt = Date.now();
  await GN.ch.track({ id: me.id, name: me.name, sk: me.sk, dk: me.dk, ts: me.ts, away: !!document.hidden, ps: b64(sig) });
}
async function gnAesWith(u) {
  if (GN.aes[u]) return GN.aes[u];
  const m = gnMember(u), dk = GN.dks[u] || (m && m.dk); if (!dk) return null;
  const pk = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: dk.x, y: dk.y, ext: true }, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const k = await crypto.subtle.deriveKey({ name: 'ECDH', public: pk }, GN.keys.dhPriv, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  GN.aes[u] = k; return k;
}

// ---------- sending and receiving (every message is signed; the sender also handles its own message right away)
function gnSend(obj) {
  if (!GN.ch || !GN.me) return;
  obj.n = ++GN.seq; try { sessionStorage.setItem('gn_seq', String(GN.seq)); } catch (e) {}
  const d = JSON.stringify(obj), ch = GN.ch, from = GN.me.id;
  GN.sendQ = GN.sendQ.then(async () => {
    const sig = await crypto.subtle.sign(gnSigAlg, GN.keys.sigPriv, gnEnc(d));
    // the sender's public keys ride along: the id is a hash of the signing key, so a receiver can check "this key belongs to this id" and then the signature,
    // without waiting for the sender's presence to arrive (it can be seconds late, and until then every message of that player used to be ignored)
    ch.send({ type: 'broadcast', event: 'g', payload: { f: from, d, s: b64(sig), k: { sk: GN.me.sk, dk: GN.me.dk } } });
  }).catch(() => {});
  gnHandle(obj, from);
}
const gnKeyOk = k => k && typeof k.x === 'string' && typeof k.y === 'string' && k.x.length < 100 && k.y.length < 100;
async function gnLearnKey(f, kk) {
  if (!kk || !gnKeyOk(kk.sk)) return null;
  try {
    if ((await gnIdOf(kk.sk)) !== f) return null;
    const k = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: kk.sk.x, y: kk.sk.y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    GN.pub[f] = k; if (gnKeyOk(kk.dk) && !GN.dks[f]) GN.dks[f] = { x: kk.dk.x, y: kk.dk.y };
    return k;
  } catch (e) { return null; }
}
function gnRecv(m) {
  const pl = m && m.payload; if (!pl || typeof pl.d !== 'string' || typeof pl.s !== 'string' || !GN_ID_RE.test(pl.f || '') || pl.d.length > 200000) return;
  const f = pl.f;
  GN.vq[f] = (GN.vq[f] || Promise.resolve()).then(async () => {
    const k = GN.pub[f] || await gnLearnKey(f, pl.k); if (!k) { gnHold(f, m); return; }      // key unknown and not proven by the message itself: keep it a few seconds
    if (!(await crypto.subtle.verify(gnSigAlg, k, unb64(pl.s), gnEnc(pl.d)))) return;
    GN.heard[f] = Date.now();
    let obj; try { obj = JSON.parse(pl.d); } catch (e) { return; }
    if (!obj || typeof obj.n !== 'number' || obj.n <= (GN.lastN[f] || 0)) return;   // replayed or out of order
    GN.lastN[f] = obj.n;
    gnHandle(obj, f);
  }).catch(() => {});
}
// A message can arrive before the sender's presence does (a player who just joined, the host's reply to a newcomer).
// It used to be dropped and only repaired by a retry seconds later, which is what made big lobbies feel slow and out of step.
// Now it is held briefly and checked and used the moment the sender is known. Nothing is trusted before its signature is verified.
function gnHold(f, m) {
  const keys = Object.keys(GN.pend); if (!GN.pend[f] && keys.length >= 30) return;
  const list = GN.pend[f] = (GN.pend[f] || []).filter(x => Date.now() - x.t < 15000); list.push({ m, t: Date.now() }); if (list.length > 30) list.shift();
}
function gnReplayHeld() {
  const now = Date.now();
  Object.keys(GN.pend).forEach(f => {
    const list = GN.pend[f].filter(x => now - x.t < 15000);
    if (GN.pub[f]) { delete GN.pend[f]; list.forEach(x => gnRecv(x.m)); } else if (list.length) GN.pend[f] = list; else delete GN.pend[f];
  });
}
async function gnSendSecret(u, data) {
  if (!GN.me) return;
  if (u === GN.me.id) { gnApplySecret(data); return; }
  try {
    const k = await gnAesWith(u); if (!k) return;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, gnEnc(JSON.stringify(data)));
    gnSend({ t: 'sec', to: u, iv: b64(iv), c: b64(c) });
  } catch (e) {}
}
async function gnOpenSecret(p, from) {
  try {
    const k = await gnAesWith(from); if (!k) return;
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(p.iv) }, k, unb64(p.c));
    gnApplySecret(JSON.parse(new TextDecoder().decode(plain)));
  } catch (e) {}
}
function gnApplySecret(data) { if (!data || typeof data.k !== 'string') return; GN.mine[data.k.split(':')[0]] = data; gnRenderStage(true); gnRenderPlayers(); }
function gnMine(kind, key) { const m = GN.mine[kind]; return m && m.k === key ? m : null; }

function gnHandle(p, from) {
  if (!p || typeof p.t !== 'string') return;
  const me = gnMeId(), host = gnHostId(), fromHost = from === host;
  switch (p.t) {
    case 'req':
      if (from === me) break;
      // the host itself asking for the game means its page reloaded and lost it: the next player takes over and sends it back
      if (GN.st && from === host) { GN.lost[from] = Date.now(); if (gnIsHost()) gnTakeOver(); }
      if (gnIsHost()) {
        // a newcomer is let in as soon as the host hears from them, not only when their presence shows up
        const st = GN.st, joined = st && st.joined;
        if (joined && !joined.includes(from) && joined.length < GN_MAX && !GN.members.some(m => m.id === from)) gnUpdate(s => { s.joined.push(from); s.names = s.names || {}; s.names[from] = gnCleanName(p.nm) || 'Player'; });
        gnWelcome(from);
      }
      break;
    case 'st': {
      if (from === me || !p.st || typeof p.st !== 'object') break;
      if (p.to && p.to !== me) break;
      const cur = GN.st;
      // accept the game only from its host: the one we expect, or a player taking over from a host who is gone
      const claims = p.st.host === from;
      const ok = cur ? (fromHost || (claims && !gnCanHost(cur.host) && (cur.joined || []).includes(from))) : claims;
      if (!ok) break;
      if (cur && !p.to && (p.st.v || 0) < (cur.v || 0)) break;
      if (cur && !p.to && (p.st.v || 0) === (cur.v || 0) && !p.hb) break;
      // the host's regular "still here" copy of a game we already have: only re-sync the clock, do not rebuild the screen (that made menus close and the page flicker every few seconds)
      if (cur && !p.to && p.hb && (p.st.v || 0) === (cur.v || 0) && cur.host === p.st.host) { cur.deadline = p.st.leftMs != null ? Date.now() + Math.min(600000, Math.max(0, Number(p.st.leftMs) || 0)) : null; break; }
      const st = p.st; if (!gnCleanState(st)) break;
      st.deadline = st.leftMs != null ? Date.now() + Math.min(600000, Math.max(0, Number(st.leftMs) || 0)) : null; delete st.leftMs;
      GN.st = st; gnAfterState(); break;
    }
    case 'strokes': {   // a copy of the whole picture so far, from the host or the drawer (to a player who just arrived, or to anyone who fell behind)
      const d = GN.st && GN.st.phase === 'play' && GN.st.game === 'draw' ? GN.st.d : null;
      if (from === me || !Array.isArray(p.s) || typeof p.key !== 'string' || (p.to && p.to !== me)) break;
      if (!(fromHost || (d && d.drawer === from))) break;
      if (p.key !== GN.strokesKey) { if (p.to === me) GN.snapHeld = { p, t: Date.now() }; break; }
      gnAdoptStrokes(p); break;
    }
    case 'sreq': {      // "I missed part of the drawing": the drawer answers the host, the host answers everyone else
      const st = GN.st, d = st && st.phase === 'play' && st.game === 'draw' ? st.d : null;
      if (from === me || !d || typeof p.key !== 'string' || p.key !== GN.strokesKey) break;
      if ((from === host ? d.drawer : host) !== me) break;
      if (Date.now() - (GN.snapAt || 0) < 1200) break; GN.snapAt = Date.now();
      const drawing = d.drawer === me; if (drawing) gnFlush(true);
      gnSend({ t: 'strokes', key: GN.strokesKey, qn: drawing ? GN.dqOut + 1 : GN.dq.next, s: GN.strokes.map(s => ({ c: s.c, w: s.w, p: s.p, done: !!s.done })) });
      break;
    }
    case 'draw': {
      if (from === me || !Array.isArray(p.ops) || typeof p.key !== 'string' || p.key.length > 24) break;
      gnDrawIn({ from, key: p.key, q: Math.max(0, Number(p.q) || 0), ops: p.ops, hb: !!p.hb, t: Date.now() });
      break;
    }
    case 'chat': {
      const text = String(p.text || '').slice(0, 80); if (!text) break;
      if (p.g) { if (!fromHost) break; const d = GN.st && GN.st.d; const ok = d && (d.drawer === me || (d.guessed && d.guessed[me] != null)); if (!ok) break; gnFeedAdd({ k: 'gchat', u: p.u, text }); break; }
      if (p.relay) { if (!fromHost) break; gnFeedAdd({ k: 'chat', u: p.u, text }); break; }
      if (GN.st && GN.st.phase === 'play' && GN.st.game === 'draw') break;   // during drawing, chat goes through the host
      if (gnImpMuted(from)) break;
      gnFeedAdd({ k: 'chat', u: from, text }); break;
    }
    case 'nm': {
      const n = gnCleanName(p.name); if (!n || from === me) break;
      GN.nameOv[from] = n; const m = gnMember(from); if (m && m.name !== n) { m.name = n; gnMembersChanged(); }
      break;
    }
    case 'sys': if (fromHost) gnFeedAdd({ k: p.ok ? 'ok' : 'sys', text: String(p.text || '').slice(0, 140) }); break;
    case 'note': if (fromHost && p.to === me) gnFeedAdd({ k: 'close', text: String(p.text || '').slice(0, 140) }); break;
    case 'sec': if (fromHost && p.to === me) { if (from === me) break; gnOpenSecret(p, from); } break;
    case 'guess': if (gnIsHost()) gdGuess(from, p.text); break;
    case 'act': if (gnIsHost()) gnAct(from, p); break;
  }
}

// a state from another device is checked before use: known game and phase, ids that look like ids, numbers that are numbers
function gnCleanState(st) {
  if (!GN_GAMES[st.game] || !['lobby', 'play', 'end'].includes(st.phase) || !GN_ID_RE.test(st.host || '')) return false;
  st.v = Number(st.v) || 0;
  st.joined = (Array.isArray(st.joined) ? st.joined : []).filter(u => GN_ID_RE.test(u)).slice(0, GN_MAX);
  const num = (o, keys) => keys.forEach(k => { if (o && k in o) o[k] = Number(o[k]) || 0; });
  const numMap = o => { const out = {}; Object.entries(o || {}).forEach(([u, v]) => { if (GN_ID_RE.test(u)) out[u] = Number(v) || 0; }); return out; };
  st.settings = st.settings || {}; num(st.settings, ['rounds', 'drawSec', 'fibRounds', 'impRounds', 'impLaps', 'impClueSec', 'impTalkSec', 'songRounds']);
  if (!['mix', 'hw', 'in'].includes(st.settings.pool)) st.settings.pool = 'mix';
  if (!['bw', 'hw'].includes(st.settings.songCat)) st.settings.songCat = 'bw';
  st.settings.songRounds = Math.min(10, Math.max(1, st.settings.songRounds | 0 || 2));
  if (st.s) {
    const s = st.s, idOk = u => typeof u === 'string' && GN_ID_RE.test(u);
    num(s, ['turn', 'total', 'round', 'off', 'gain', 'answer', 'stage', 'token']);
    if (!['load', 'prep', 'listen', 'reveal'].includes(s.phase)) s.phase = 'load';
    s.order = (Array.isArray(s.order) ? s.order : []).filter(idOk).slice(0, GN_MAX);
    s.guesser = idOk(s.guesser) ? s.guesser : '';
    s.cat = s.cat === 'hw' ? 'hw' : 'bw';
    s.url = GS_AUDIO_RE.test(String(s.url || '')) ? String(s.url) : '';
    s.off = Math.min(20, Math.max(0, s.off));
    s.opts = (Array.isArray(s.opts) ? s.opts : []).slice(0, 4).map(x => String(x == null ? '' : x).slice(0, 60));
    const c = s.correct;
    s.correct = c && typeof c === 'object' ? { i: Math.min(3, Math.max(0, Number(c.i) | 0)), title: String(c.title || '').slice(0, 60), artist: String(c.artist || '').slice(0, 80), art: GS_ART_RE.test(String(c.art || '')) ? String(c.art) : '' } : null;
  }
  st.scores = numMap(st.scores); st.total = numMap(st.total);
  const names = {}; Object.entries(st.names || {}).forEach(([u, n]) => { if (GN_ID_RE.test(u)) names[u] = gnCleanName(n); }); st.names = names;
  if (st.d) { num(st.d, ['round', 'turn']); st.d.gain = numMap(st.d.gain); st.d.guessed = numMap(st.d.guessed); st.d.order = (st.d.order || []).filter(u => GN_ID_RE.test(u)); }
  if (st.f) { num(st.f, ['round']); st.f.gain = numMap(st.f.gain); const v = {}; Object.entries(st.f.votes || {}).forEach(([u, k]) => { if (GN_ID_RE.test(u)) v[u] = Number(k) | 0; }); st.f.votes = v; }
  if (st.i) {
    const i = st.i, ids = a => (Array.isArray(a) ? a : []).filter(u => typeof u === 'string' && GN_ID_RE.test(u)).slice(0, GN_MAX);
    const flags = o => { const f = {}; Object.keys(o && typeof o === 'object' ? o : {}).forEach(u => { if (GN_ID_RE.test(u)) f[u] = 1; }); return f; };
    num(i, ['round', 'cycle', 'tries', 'skips']); i.gain = numMap(i.gain); i.tally = numMap(i.tally);
    i.alive = ids(i.alive); i.out = ids(i.out); i.voters = ids(i.voters); i.players = ids(i.players);
    i.submitted = flags(i.submitted); i.ready = flags(i.ready);
    const v = {}; Object.entries(i.votes && typeof i.votes === 'object' ? i.votes : {}).forEach(([u, t]) => { if (GN_ID_RE.test(u) && (t === 'skip' || (typeof t === 'string' && GN_ID_RE.test(t)))) v[u] = t; }); i.votes = v;
    i.clues = (Array.isArray(i.clues) ? i.clues : []).filter(c => c && typeof c.u === 'string' && GN_ID_RE.test(c.u)).slice(0, 120).map(c => ({ u: c.u, text: String(c.text || '').slice(0, 40), c: Number(c.c) || 1, miss: !!c.miss }));
    i.ejected = i.ejected && typeof i.ejected.u === 'string' && GN_ID_RE.test(i.ejected.u) ? { u: i.ejected.u, imp: !!i.ejected.imp } : null;
    if (typeof i.imp !== 'string' || !GN_ID_RE.test(i.imp)) i.imp = null;
    if (!['clue', 'discuss', 'vote', 'result', 'guess', 'reveal'].includes(i.phase)) i.phase = 'clue';
  }
  return true;
}

// ---------- host: state
function gnPack(st) { const o = JSON.parse(JSON.stringify(st)); o.leftMs = st.deadline ? Math.max(0, st.deadline - Date.now()) : null; delete o.deadline; return o; }
function gnUpdate(fn) { const st = GN.st; if (!st) return; fn(st); st.v = (st.v || 0) + 1; gnSend({ t: 'st', st: gnPack(st) }); gnAfterState(); }
function gnBeat() { if (gnIsHost() && GN.st) gnSend({ t: 'st', st: gnPack(GN.st), hb: 1 }); }
function gnLobbyState() { return { v: 1, phase: 'lobby', game: 'draw', host: gnMeId(), joined: [gnMeId()], names: {}, settings: { rounds: 3, drawSec: 80, pool: 'mix', fibRounds: 4, impRounds: 2, impClueSec: 45, impTalkSec: 60, songRounds: 2, songCat: 'bw' }, scores: {}, total: {} }; }
function gnWelcome(u) {
  gnSend({ t: 'st', st: gnPack(GN.st), to: u });
  if (GN.strokes.length) { const drawing = GN.st && GN.st.d && GN.st.d.drawer === gnMeId(); if (drawing) gnFlush(true); gnSend({ t: 'strokes', to: u, key: GN.strokesKey, qn: drawing ? GN.dqOut + 1 : GN.dq.next, s: GN.strokes.map(s => ({ c: s.c, w: s.w, p: s.p, done: !!s.done })) }); }
  gnResendSecrets(u);
}
// what a player needs to know privately right now (sent again when they come back after a reload)
function gnResendSecrets(u) {
  const st = GN.st, s = GN.sec; if (!st || !s || st.phase !== 'play') return;
  if (st.game === 'draw' && st.d && s.draw && s.draw.k === gdKey(st)) {
    if (st.d.drawer === u) gnSendSecret(u, st.d.phase === 'choose' ? { k: s.draw.k, choices: s.draw.choices } : { k: s.draw.k, word: s.draw.word });
    else if (st.d.guessed && st.d.guessed[u] != null) gnSendSecret(u, { k: s.draw.k, word: s.draw.word });
  }
  if (st.game === 'imp' && st.i && s.imp && s.imp.k === giKey(st)) gnSendSecret(u, { k: s.imp.k, film: u === s.imp.imp ? s.imp.B : s.imp.A });
}

// ---------- room
function openGames(code) {
  let r = document.getElementById('gnRoot');
  if (!r) {
    r = document.createElement('div'); r.id = 'gnRoot'; r.className = 'fixed inset-0 z-[85] flex flex-col bg-[#0B0B0F] text-white';
    r.addEventListener('click', gnClick); r.addEventListener('input', gsInput); r.addEventListener('pointerdown', e => { if (e.target.closest && e.target.closest('[data-svol]')) GS.drag = true; });
    document.body.appendChild(r);
    try { localStorage.setItem('wv_song_seen', '1'); document.querySelectorAll('.nav-new').forEach(x => x.remove()); } catch (e) {}
    // opened from a page that was scrolled down: with scrolling locked the top bar would stay scrolled away and the page underneath would show above Game night.
    // So go to the top while it is open and come back to the same spot when it closes.
    GN.scrollY = window.scrollY; window.scrollTo(0, 0);
  }
  document.documentElement.style.overflow = 'hidden';
  if (code) GN.joinCode = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  gnRender(true);
  try { syncTopNav(); } catch (e) {}   // the top bar lights Games while Game night is open
  if (GN.joinCode && !GN.code && gnSavedName()) gnJoin(GN.joinCode, false);
}
function closeGames() {
  gnLeave(true);
  const r = document.getElementById('gnRoot'); if (r) r.remove();
  try { syncTopNav(); } catch (e) {}
  document.documentElement.style.overflow = '';
  GN.wrap = null; GN.canvas = null; GN.ctx = null;
  if (GN.scrollY != null) { const y = GN.scrollY; GN.scrollY = null; window.scrollTo(0, y); }   // back to where the page was
  if (new URLSearchParams(location.search).get('game')) history.replaceState(null, '', location.pathname);
}
// "Leave" inside a room goes back to the Game night page (name, Create a room / Join, the games), not out to the home page; the X there still closes everything
function gnLeaveRoom() {
  gnLeave(true);
  GN.joinCode = ''; GN.wrap = null; GN.canvas = null; GN.ctx = null;
  if (new URLSearchParams(location.search).get('game')) history.replaceState(null, '', location.pathname);
  gnRender(true);
  const r = document.getElementById('gnRoot'); if (r) { const s = r.querySelector('.overflow-y-auto'); if (s) s.scrollTop = 0; }
}
function gnCreate() { if (!gnTakeName()) return; let c = ''; for (let i = 0; i < 5; i++) c += GN_ALPHA[gnRand(GN_ALPHA.length)]; gnJoin(c, true); }
function gnJoinTyped() {
  if (!gnTakeName()) return;
  const v = ((document.getElementById('gnCodeInput') || {}).value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (v.length < 4) { showToast('Type the room code your friend sent you'); return; }
  gnJoin(v, false);
}
function gnTakeName() {
  const el = document.getElementById('gnNameInput'); const v = gnCleanName((el && el.value) || gnSavedName());
  if (!v) { showToast('Type your name first'); if (el) el.focus(); return false; }
  try { localStorage.setItem('gn_name', v); } catch (e) {}
  if (GN.me) GN.me.name = v;
  return true;
}
function gnRename() {
  const el = document.getElementById('gnRenameInput'); const v = gnCleanName(el && el.value); if (!v || !GN.me) return;
  GN.me.name = v; try { localStorage.setItem('gn_name', v); } catch (e) {}
  // the new name goes out as a signed message at once; the presence copy follows within a few seconds (it is rate-limited) and is then the same
  GN.nameOv[GN.me.id] = v; const mine = gnMember(GN.me.id); if (mine) { mine.name = v; gnMembersChanged(); }
  if (GN.ch) gnSend({ t: 'nm', name: v });
  gnTrackSoon(); showToast('Name changed');
}
async function gnJoin(code, create) {
  const sb = window.supabaseClient;
  if (!sb || !sb.channel) { showToast('Live rooms are not available right now. Try again in a moment.'); return; }
  try { await gnInitKeys(); } catch (e) { showToast("This browser can't join game rooms. Try an up-to-date Chrome or Safari."); return; }
  if (GN.ch) gnLeave(true);
  const me = GN.me; me.name = gnSavedName(); me.ts = 0;
  Object.assign(GN, { code, members: [], feed: [], strokes: [], strokesKey: '', out: [], sec: null, mine: {}, myFib: null, lastN: {}, vq: {}, goneSince: {}, awaySince: {}, lost: {}, pend: {}, dq: { next: 1 }, dqOut: 0, dheld: [], snapHeld: null, heard: {}, dks: {}, nameOv: {}, stageKey: '' });
  GN.st = create ? gnLobbyState() : null;
  history.replaceState(null, '', '?game=' + code);
  gnConnect(code, create);
  clearInterval(GN.tick); GN.tick = setInterval(gnTick, 250);
  clearInterval(GN.flushT); GN.flushT = setInterval(gnFlush, 50);
  clearInterval(GN.beatT); GN.beatT = setInterval(gnBeat, 3000);
  gnRender(true);
}
// the live connection: if it drops (a network blip, a sleeping phone), connect again and carry on from where we were
function gnConnect(code, create) {
  const sb = window.supabaseClient, me = GN.me;
  const ch = sb.channel('gn:' + code, { config: { broadcast: { self: false }, presence: { key: me.id } } });
  GN.ch = ch;
  ch.on('broadcast', { event: 'g' }, gnRecv)
    .on('system', {}, p => { if (p && p.status === 'error') { GN.lastErr = String(p.message || '').slice(0, 120); try { Track.event('game_conn', { m: GN.lastErr }); } catch (e) {} } })
    .on('presence', { event: 'sync' }, () => { if (GN.ch === ch) gnSyncMembers(); })
    .subscribe(async status => {
      if (GN.ch !== ch) return;
      if (status === 'SUBSCRIBED') {
        const again = !!me.ts;
        me.ts = me.ts || Date.now();
        await gnTrack();
        if (!create || again) gnAskState();
        if (!again) { gnSys(create ? 'Room created. Send the link to your friends.' : 'Joining the room…'); try { Track.event('game_room', { c: create ? 1 : 0 }); } catch (e) {} }
        else gnSys('Reconnected.');
      } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        if (GN.code !== code) return;
        GN.closes = (GN.closes || []).concat([status + (GN.lastErr ? ': ' + GN.lastErr : '')]).slice(-5);
        GN.ch = null;
        try { sb.removeChannel(ch); } catch (e) {}
        gnSys('Connection lost. Reconnecting…');
        setTimeout(() => { if (GN.code === code && !GN.ch) gnConnect(code, false); }, 1500);
      }
    });
}
// ask the host for the game a few times (the host may not have seen us arrive yet); an empty room becomes ours
function gnAskState() {
  GN.askT.forEach(clearTimeout);
  GN.askT = [0, 1000, 2500, 5000, 8000].map(ms => setTimeout(() => { if (!GN.st && GN.ch) gnSend({ t: 'req', nm: GN.me.name }); }, ms));
  GN.askT.push(setTimeout(() => {
    if (GN.st || !GN.ch) return;
    if (GN.members.every(m => m.id === gnMeId())) { GN.st = gnLobbyState(); gnSys('Nobody else is here yet, so you are the host.'); gnRender(true); }
  }, 6000));
}
function gnLeave(silent) {
  try { gsHalt(); GS.mode = ''; GS.src = ''; } catch (e) {}
  [GN.tick, GN.flushT, GN.beatT].forEach(clearInterval); GN.tick = GN.flushT = GN.beatT = 0; GN.askT.forEach(clearTimeout); GN.askT = [];
  const ch = GN.ch;
  Object.assign(GN, { ch: null, code: null, st: null, sec: null, mine: {}, members: [], feed: [], strokes: [] });
  if (ch && window.supabaseClient) { try { window.supabaseClient.removeChannel(ch); } catch (e) {} }
  if (!silent) gnRender(true);
}
// a name announced by a signed message wins over an older presence copy, until presence catches up
function gnNameFromPresence(key, raw) {
  const p = gnCleanName(raw) || 'Player', ov = GN.nameOv[key];
  if (!ov) return p;
  if (ov === p) { delete GN.nameOv[key]; return p; }
  return ov;
}
async function gnSyncMembers() {
  if (!GN.ch) return;
  const tok = ++GN.syncTok, state = GN.ch.presenceState(), out = [];
  for (const [key, metas] of Object.entries(state)) {
    for (const m of metas || []) { if (await gnValidMeta(key, m)) { out.push({ id: key, name: gnNameFromPresence(key, m.name), ts: Number(m.ts) || 0, away: !!m.away, dk: m.dk, color: gnColorOf(key) }); break; } }
  }
  if (tok !== GN.syncTok) return;
  const now = Date.now(), before = new Set(GN.members.map(m => m.id)), after = new Set(out.map(m => m.id));
  before.forEach(u => { if (!after.has(u)) { GN.goneSince[u] = now; delete GN.heard[u]; } });
  out.forEach(m => { delete GN.goneSince[m.id]; if (m.away) GN.awaySince[m.id] = GN.awaySince[m.id] || now; else delete GN.awaySince[m.id]; });
  GN.members = out.sort((x, y) => (x.ts - y.ts) || x.id.localeCompare(y.id));
  gnReplayHeld();
  gnMembersChanged();
}
function gnMembersChanged() {
  const st = GN.st;
  if (st && gnIsHost()) {
    const joined = st.joined || [], names = st.names || {}; let changed = false;
    GN.members.forEach(m => {
      if (!joined.includes(m.id) && joined.length < GN_MAX) { joined.push(m.id); changed = true; }
      if (joined.includes(m.id) && names[m.id] !== m.name) { names[m.id] = m.name; changed = true; }
    });
    if (changed) gnUpdate(s => { s.joined = joined; s.names = names; });
  }
  if (st && st.joined && GN.members.length >= GN_MAX && !st.joined.includes(gnMeId()) && GN.members.some(m => m.id === gnMeId())) { showToast(`This room is full (${GN_MAX} players).`); closeGames(); return; }
  gnRenderPlayers(); gnRenderTop();
  // the lobby screen only shows the player count and who the host is: rebuild it only when one of those changed (every join, leave and "away" flip used to rebuild it)
  if (st && st.phase === 'lobby') { const sig = gnHereIds().length + ':' + gnHostId() + ':' + st.game; if (sig !== GN.lobbySig) { GN.lobbySig = sig; gnRenderStage(); } }
}
// tell the room when this screen goes off or on, but only when it really changed and never more than once every 3 s
// (Supabase closes a connection that updates its presence too often)
function gnTrackSoon() {
  clearTimeout(GN.trackT);
  GN.trackT = setTimeout(() => {
    if (!GN.ch || !GN.me || !GN.me.ts) return;
    const away = !!document.hidden; if (away === GN.trackedAway && GN.trackedName === GN.me.name) return;
    const wait = 3000 - (Date.now() - (GN.trackedAt || 0)); if (wait > 0) { gnTrackSoon(); return; }
    gnTrack();
  }, 1200);
}
document.addEventListener('visibilitychange', gnTrackSoon);
// coming back to the tab: if the connection dropped while it was in the background, reconnect at once instead of waiting
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !GN.code) return;
  if (!GN.ch) { gnConnect(GN.code, false); return; }
  if (GN.ch.state && GN.ch.state !== 'joined' && GN.ch.state !== 'joining') {
    const ch = GN.ch, code = GN.code; GN.ch = null;
    try { window.supabaseClient.removeChannel(ch); } catch (e) {}
    gnConnect(code, false);
  }
});

function gnAfterState() {
  const st = GN.st; if (!st) return;
  const mark = st.phase + ':' + st.game + ':' + (st.d ? gdKey(st) + st.d.phase : '') + (st.f ? st.f.round + st.f.phase : '') + (st.i ? st.i.round + ':' + (st.i.cycle || 1) + st.i.phase : '') + (st.s ? st.s.turn + st.s.phase : '');
  if (GN.lastMark && mark !== GN.lastMark) { if (st.phase === 'end') gnSound('end'); else if (st.phase === 'play' && ((st.d && st.d.phase === 'choose') || (st.f && st.f.phase === 'write') || (st.i && (st.i.phase === 'clue' || st.i.phase === 'vote')))) gnSound('turn'); }
  GN.lastMark = mark;
  const key = st.phase === 'play' && st.game === 'draw' && st.d ? gdKey(st) : '';
  if (key !== GN.strokesKey) { GN.strokes = []; GN.rcur = null; GN.cur = null; GN.strokesKey = key; GN.dq = { next: 1 }; GN.dqOut = 0; GN.out = []; gnRedraw(); gnDrainHeld(); }
  // each part on its own: if one of them throws, the others still update and the stage is rebuilt shortly after (an error used to be swallowed and leave the old screen up)
  [gsSync, gnRenderPlayers, gnRenderTop, gnRenderStage, gnRenderChatInput].forEach(f => { try { f(); } catch (e) { GN.stageKey = ''; try { console.warn('game screen', e); } catch (x) {} setTimeout(() => { try { gnRenderStage(true); } catch (y) {} }, 400); } });
}
function gnSys(text, ok) { gnFeedAdd({ k: ok ? 'ok' : 'sys', text }); }
function gnBroadcastSys(text, ok) { gnSend({ t: 'sys', text, ok: !!ok }); }

// ---------- host: player actions (the sender is the verified signer, never a name in the message)
function gnAct(u, p) {
  const st = GN.st; if (!st || st.phase !== 'play' || !st.joined.includes(u)) return;
  if (st.game === 'draw' && p.a === 'pick') gdPick(u, p.i);
  if (st.game === 'fib') { if (p.a === 'fib') gfFib(u, p.text); if (p.a === 'vote') gfVote(u, p.k); }
  if (st.game === 'imp') { if (p.a === 'clue') giClue(u, p.text); if (p.a === 'ready') giReady(u); if (p.a === 'vote') giVote(u, p.target); if (p.a === 'guess') giGuess(u, p.id); }
  if (st.game === 'song' && st.s && Number(p.turn) === st.s.turn) { if (p.a === 'sready') gsReady(u); if (p.a === 'sans') gsAnswer(u, Number(p.i), p.el); }
}
function gnDo(a, extra) { gnSend(Object.assign({ t: 'act', a }, extra || {})); }
// buttons carry their value in data attributes: nothing a player typed or chose ever becomes code
function gnClick(e) {
  gsUnlock();   // a tap is what lets the browser play sound later
  const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
  const a = b.dataset.act, v = b.dataset.v || '';
  if (a === 'sans') gsPick(Number(v) | 0);
  else if (a === 'sgtap') gsTap();
  else if (a === 'svolmute') gsMute();
  else if (a === 'pick') gnDo('pick', { i: Number(v) | 0 });
  else if (a === 'fvote') gnDo('vote', { k: Number(v) | 0 });
  else if (a === 'ivote') { if (GN_ID_RE.test(v) || v === 'skip') gnDo('vote', { target: v }); }
  else if (a === 'iready') gnDo('ready');
  else if (a === 'iguess') gnDo('guess', { id: v.slice(0, 120) });
  else if (a === 'game') { if (GN_GAMES[v]) gnSetGame(v); }
}

function gnSetGame(g) { if (gnIsHost() && GN.st && GN.st.phase !== 'play') gnUpdate(st => { st.game = g; st.phase = 'lobby'; }); }
function gnSetting(k, v) { if (gnIsHost() && GN.st && k in GN.st.settings) gnUpdate(st => { st.settings[k] = isNaN(Number(v)) ? String(v).slice(0, 8) : Number(v); }); }
function gnStart(g) {
  if (!gnIsHost() || !GN.st) return;
  const game = g || GN.st.game, need = GN_GAMES[game].min, n = gnHereIds().length;
  if (n < need) { showToast(`${GN_GAMES[game].name} needs at least ${need} players. Invite ${need - n} more.`); return; }
  GN.sec = {};
  gnUpdate(st => {
    st.game = game; st.phase = 'play'; st.scores = {}; gnHereIds().forEach(u => { st.scores[u] = 0; });
    delete st.d; delete st.f; delete st.i; delete st.s;
    if (game === 'draw') gdInit(st); else if (game === 'fib') gfInit(st); else if (game === 'song') gsInit(st); else giInit(st);
  });
  gnBroadcastSys(`${GN_GAMES[game].name} has started. Good luck!`);
  try { Track.event('game_start', { g: game, n }); } catch (e) {}
}
function gnEnd(st) {
  st.phase = 'end'; st.deadline = null; GN.sec = {};
  Object.entries(st.scores || {}).forEach(([u, v]) => { st.total[u] = (st.total[u] || 0) + v; });
}
function gnToLobby() { if (gnIsHost()) gnUpdate(st => { st.phase = 'lobby'; delete st.d; delete st.f; delete st.i; delete st.s; }); }
function gnAddScore(st, u, pts) { st.scores[u] = (st.scores[u] || 0) + pts; }

// a new host has no secrets from the old one: the turn or round in progress starts over
function gnTakeOver() {
  const prev = GN.st.host;
  gnUpdate(st => {
    st.host = gnMeId();
    if (st.phase !== 'play') return;
    if (st.game === 'draw' && st.d && (st.d.phase === 'choose' || st.d.phase === 'draw')) { st.d.turn++; gdBeginTurn(st); }
    if (st.game === 'fib' && st.f && st.f.phase !== 'reveal') gfNew(st);
    if (st.game === 'imp' && st.i && st.i.phase !== 'reveal') giNew(st);
    if (st.game === 'song' && st.s) gsRestart(st);   // the new host has no song list: it loads one and carries on from the turn in progress
  });
  gnBroadcastSys(`${gnName(gnMeId())} is hosting the game now.`);
}

// ---------- the clock (only the host moves the game on)
function gnTick() {
  const t = document.getElementById('gnTimer'); const st = GN.st;
  try { gsFrame(); } catch (e) {}
  if (t) { const l = st && st.deadline ? gnLeft(st) : null; t.textContent = l == null ? '' : l + 's'; t.classList.toggle('text-rose-300', l != null && l <= 10); }
  const bar = document.getElementById('gnTimeBar');
  if (bar && st && st.deadline && st.dur) bar.style.width = Math.max(0, Math.min(100, (st.deadline - Date.now()) / st.dur * 100)) + '%';
  const ring = document.getElementById('gnClockRing'), ct = document.getElementById('gnClockText');
  if (ring && st && st.deadline && st.dur) {
    const f = Math.max(0, Math.min(1, (st.deadline - Date.now()) / st.dur)), l = gnLeft(st);
    ring.setAttribute('stroke-dashoffset', String(97.4 * (1 - f))); ring.setAttribute('stroke', l <= 10 ? '#f87171' : '#a78bfa');
    if (ct) { ct.textContent = l; ct.classList.toggle('text-rose-300', l <= 10); }
    const drawing = st.phase === 'play' && st.game === 'draw' && st.d && st.d.phase === 'draw';
    if (drawing && l <= 10 && l > 0 && l !== GN.lastTick) { GN.lastTick = l; gnSound('tick'); }
  }
  // a player who has heard nothing from the host for 9 s asks for the game again (repairs a screen that fell behind, instead of waiting for the next change)
  if (st && !gnIsHost() && GN.ch && Date.now() - (GN.askAt || 0) > 8000 && !gnHeardWithin(st.host, 9000)) { GN.askAt = Date.now(); gnSend({ t: 'req', nm: GN.me.name }); }
  if (!st || !gnIsHost()) return;
  if (st.host !== gnMeId()) { gnTakeOver(); return; }
  if (st.phase !== 'play') return;
  if (gnHereIds().length < GN_GAMES[st.game].min) { gnUpdate(s => gnEnd(s)); gnBroadcastSys('Not enough players left, so the game has ended.'); return; }
  if (st.game === 'draw') gdTick(st); else if (st.game === 'fib') gfTick(st); else if (st.game === 'song') gsTick(st); else giTick(st);
}

// ================= DRAW THE MOVIE =================
const gdKey = st => 'd:' + st.d.round + ':' + st.d.turn;
const GN_NUM = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', ii: '2', iii: '3', iv: '4' };
function gdGuessNorm(s) {
  const words = String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').split(/[^a-z0-9]+/).filter(Boolean).map(w => GN_NUM[w] || w);
  if (words[0] === 'the' || words[0] === 'a') words.shift();
  return words.join('');
}
function gnPools() {
  const v = m => m.totalVotes || 0, ok = m => m.type === 'Movie' && m.title && m.poster && m.title.length <= 24 && !/[:;]/.test(m.title);
  return { hw: mediaDatabase.filter(m => ok(m) && m.language === 'en' && !dcIsIndian(m) && v(m) >= 4000), ind: mediaDatabase.filter(m => ok(m) && dcIsIndian(m) && v(m) >= 300) };
}
function gdChoices(st) {
  const P = gnPools(), used = new Set(st.d.used), pick = (arr, n) => gnShuffle(arr.filter(m => !used.has(m.id))).slice(0, n);
  const mode = st.settings.pool;
  const out = mode === 'hw' ? pick(P.hw, 3) : mode === 'in' ? pick(P.ind, 3) : gnShuffle(pick(P.hw, 2).concat(pick(P.ind, 1)));
  return out.map(gnCompact);
}
function gdInit(st) { st.d = { round: 1, turn: 0, order: gnHereIds(), used: [], phase: 'choose', drawer: null, mask: '', counts: '', reveal: [], guessed: {}, gain: {}, word: null }; gdBeginTurn(st); }
function gdBeginTurn(st) {
  const d = st.d;
  gnHereIds().forEach(u => { if (!d.order.includes(u)) { d.order.push(u); st.scores[u] = st.scores[u] || 0; } });
  for (let guard = 0; ; guard++) {
    if (d.turn >= d.order.length) { d.round++; d.turn = 0; }
    if (d.round > st.settings.rounds || guard > 50) { gnEnd(st); return; }
    if (gnHere(d.order[d.turn])) break;
    d.turn++;
  }
  d.drawer = d.order[d.turn]; d.phase = 'choose'; d.word = null; d.mask = ''; d.counts = ''; d.reveal = []; d.guessed = {}; d.gain = {};
  const choices = gdChoices(st);
  GN.sec = GN.sec || {}; GN.sec.draw = { k: gdKey(st), choices, word: null, names: [] };
  gnDeadline(st, 15);
  setTimeout(() => gnSendSecret(d.drawer, { k: GN.sec.draw.k, choices }), 0);
}
function gdPick(u, i) { const st = GN.st, d = st && st.d; if (!d || d.phase !== 'choose' || u !== d.drawer) return; gnUpdate(st => gdStartDraw(st, i)); }
function gdStartDraw(st, i) {
  const d = st.d, s = GN.sec && GN.sec.draw; if (!s || s.k !== gdKey(st)) { d.turn++; gdBeginTurn(st); return; }
  const w = s.choices[Math.max(0, Math.min(s.choices.length - 1, i | 0))]; if (!w) { d.turn++; gdBeginTurn(st); return; }
  s.word = w; s.names = [gdGuessNorm(w.title)]; d.used.push(w.id);
  { const full = mediaDatabase.find(x => x.id === w.id); (full && full.alt || []).forEach(t => { const g = gdGuessNorm(t); if (g.length >= 3 && !s.names.includes(g)) s.names.push(g); }); } d.phase = 'draw'; d.reveal = []; d.guessed = {}; d.gain = {};
  gdMask(st); gnDeadline(st, st.settings.drawSec);
  setTimeout(() => gnSendSecret(d.drawer, { k: s.k, word: w }), 0);
  gdAltTitles(s);
}
// other names the film is known by (Indian films often have an English title on TMDB and a Hindi one people actually say)
async function gdAltTitles(s) {
  try {
    const m = mediaDatabase.find(x => x.id === s.word.id); const n = m && (m.tmdbId || (/(\d+)$/.exec(String(m.id)) || [])[1]); if (!n) return;
    const r = await fetch(`${TMDB_BASE_URL}/movie/${n}?api_key=${getActiveTmdbKey()}&append_to_response=alternative_titles`); if (!r.ok) return;
    const j = await r.json(), names = [j.original_title, j.title].concat(((j.alternative_titles && j.alternative_titles.titles) || []).filter(t => ['IN', 'US', 'GB'].includes(t.iso_3166_1)).map(t => t.title));
    names.filter(t => t && /[a-z]/i.test(t) && t.length <= 40).forEach(t => { const g = gdGuessNorm(t); if (g.length >= 3 && !s.names.includes(g)) s.names.push(g); });
  } catch (e) {}
}
function gdLetterIdx(title) { const idx = []; String(title).split('').forEach((c, i) => { if (/[A-Za-z0-9À-ɏ]/.test(c)) idx.push(i); }); return idx; }
function gdMask(st) {
  const d = st.d, w = GN.sec.draw.word; if (!w) return;
  const rev = new Set(d.reveal);
  d.mask = String(w.title).split('').map((c, i) => /[A-Za-z0-9À-ɏ]/.test(c) ? (rev.has(i) ? c.toUpperCase() : '_') : c).join('');
  d.counts = String(w.title).split(' ').map(x => gdLetterIdx(x).length).filter(Boolean).join(', ');
}
function gdTick(st) {
  const d = st.d; if (!d) return;
  const now = Date.now(), s = GN.sec && GN.sec.draw;
  if (d.phase === 'choose') {
    if (!gnHere(d.drawer)) { gnUpdate(st => { st.d.turn++; gdBeginTurn(st); }); return; }
    if (now > st.deadline) gnUpdate(st => gdStartDraw(st, gnRand(3)));
    return;
  }
  if (d.phase === 'draw') {
    if (!s || !s.word) { gnUpdate(st => { st.d.turn++; gdBeginTurn(st); }); return; }
    const guessers = gnHereIds().filter(u => u !== d.drawer);
    const allIn = guessers.length > 0 && guessers.every(u => d.guessed[u] != null);
    if (now > st.deadline || allIn || !gnHere(d.drawer)) { gnUpdate(st => gdReveal(st)); return; }
    const frac = 1 - (st.deadline - now) / st.dur, L = gdLetterIdx(s.word.title), want = frac >= 0.75 ? Math.ceil(L.length * 0.35) : frac >= 0.5 ? Math.ceil(L.length * 0.18) : 0;
    const target = Math.min(want, Math.max(0, L.length - 2));
    if (d.reveal.length < target) gnUpdate(st => { const free = L.filter(i => !st.d.reveal.includes(i)); while (st.d.reveal.length < target && free.length) st.d.reveal.push(free.splice(gnRand(free.length), 1)[0]); gdMask(st); });
    return;
  }
  if (d.phase === 'reveal' && now > st.deadline) gnUpdate(st => { st.d.turn++; gdBeginTurn(st); });
}
function gdReveal(st) {
  const d = st.d, n = Object.keys(d.guessed).length, s = GN.sec && GN.sec.draw;
  if (n) { const pts = Math.min(400, 60 * n); d.gain[d.drawer] = pts; gnAddScore(st, d.drawer, pts); }
  d.word = s && s.word ? s.word : null;      // the answer becomes public only now
  d.phase = 'reveal'; gnDeadline(st, 6);
}
function gdGuess(u, text) {
  const st = GN.st; if (!st || !(st.joined || []).includes(u)) return;
  const d = st.phase === 'play' && st.game === 'draw' ? st.d : null, s = GN.sec && GN.sec.draw;
  const t = String(text || '').trim().slice(0, 80); if (!t) return;
  if (!d || d.phase !== 'draw' || !s || !s.word) { gnSend({ t: 'chat', u, text: t, relay: 1 }); return; }
  if (u === d.drawer || d.guessed[u] != null) { gnSend({ t: 'chat', u, text: t, g: 1 }); return; }
  const g = gdGuessNorm(t);
  if (g && s.names.includes(g)) {
    gnUpdate(st => {
      const d = st.d, left = Math.max(0, st.deadline - Date.now()) / st.dur, first = Object.keys(d.guessed).length === 0;
      const pts = Math.round(100 + 300 * left) + (first ? 50 : 0);
      d.guessed[u] = pts; d.gain[u] = pts; gnAddScore(st, u, pts);
    });
    gnSendSecret(u, { k: s.k, word: s.word });
    gnBroadcastSys(`${gnName(u)} guessed the movie!`, true);
    return;
  }
  if (s.names.some(nm => gnLev(g, nm) <= (nm.length >= 8 ? 2 : 1))) gnSend({ t: 'note', to: u, text: `"${t}" is very close!` });
  gnSend({ t: 'chat', u, text: t, relay: 1 });
}
function gnLev(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 9;
  const m = a.length, n = b.length, dp = Array.from({ length: m + 1 }, (_, i) => [i]);
  for (let j = 1; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[m][n];
}
function gdMaskHtml(st) {
  const d = st.d, me = gnMeId(), mine = gnMine('d', gdKey(st));
  const word = d.word || (mine && mine.word);
  if (word && (d.drawer === me || d.guessed[me] != null || d.phase === 'reveal')) return `<span class="font-semibold tracking-wide ${d.drawer === me ? 'text-white' : 'text-green-400'}">${esc(word.title)}</span>`;
  if (!d.mask) return '';
  const html = String(d.mask).split(' ').map(w => `<span class="whitespace-nowrap">${w.split('').map(c => `<span class="inline-block ${/[_A-Z0-9À-ɏ]/i.test(c) ? 'w-[0.9em] text-center' : ''}">${esc(c)}</span>`).join('')}</span>`).join('<span class="inline-block w-3"></span>');
  return `<span class="font-mono text-lg tracking-[0.12em] text-white sm:text-xl">${html}</span><span class="ml-2 text-xs text-white/45">(${esc(d.counts)})</span>`;
}

// ---- the canvas
const GN_MIN_W = 2, GN_MAX_W = 40;
function gnCanvasWrap() {
  if (GN.wrap) return GN.wrap;
  const w = document.createElement('div');
  w.id = 'gnCanvasWrap'; w.className = 'relative w-full select-none overflow-hidden rounded-xl bg-white'; w.style.aspectRatio = '4 / 3'; w.style.touchAction = 'none';
  const c = document.createElement('canvas'); c.className = 'absolute inset-0 h-full w-full'; c.style.touchAction = 'none';
  const cur = document.createElement('div'); cur.className = 'pointer-events-none absolute left-0 top-0 hidden rounded-full'; cur.style.transform = 'translate(-50%,-50%)';
  w.appendChild(c); w.appendChild(cur); GN.wrap = w; GN.canvas = c; GN.ctx = c.getContext('2d'); GN.brushEl = cur;
  if ('ResizeObserver' in window) new ResizeObserver(gnResize).observe(w);
  c.addEventListener('pointerdown', gnPDown); c.addEventListener('pointermove', gnPMove);
  c.addEventListener('pointerup', gnPUp); c.addEventListener('pointercancel', gnPUp); c.addEventListener('lostpointercapture', gnPUp);
  c.addEventListener('pointerleave', () => { if (!GN.cur) cur.classList.add('hidden'); });
  return w;
}
function gnResize() {
  const c = GN.canvas; if (!c || !GN.wrap) return; const r = GN.wrap.getBoundingClientRect(); if (!r.width) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; gnRedraw(); }
}
// the board takes the space it has: as wide as possible while the word, the clock and the tools stay on screen
function gnFitBoard() {
  const stage = document.getElementById('gnStage'), wrap = GN.wrap, box = document.getElementById('gnDrawBox'), holder = document.getElementById('gnBoardBox');
  if (!stage || !wrap || !box || !holder || !box.contains(wrap)) return;
  const cs = getComputedStyle(stage);
  const availW = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const others = box.getBoundingClientRect().height - holder.getBoundingClientRect().height;
  const availH = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - others - 2;
  const w = Math.floor(Math.max(220, Math.min(availW, 880, availH * 4 / 3)));
  if (Math.abs((parseFloat(holder.style.width) || 0) - w) > 1) { holder.style.width = w + 'px'; }
}
function gnRedraw() { const ctx = GN.ctx, c = GN.canvas; if (!ctx) return; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height); GN.strokes.forEach(s => gnStrokeDraw(s, 0)); }
const gnSafeColor = c => /^#[0-9a-f]{6}$/i.test(String(c)) ? String(c).toLowerCase() : '#111111';
const gnMid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
// smooth lines: each piece is a curve through the midpoints, so the drawing looks hand-made instead of jagged
function gnStrokeDraw(s, from, tailOnly) {
  const c = GN.canvas, ctx = GN.ctx; if (!ctx || !s || !Array.isArray(s.p) || !s.p.length) return;
  const W = c.width, H = c.height, p = s.p;
  ctx.strokeStyle = gnSafeColor(s.c); ctx.fillStyle = gnSafeColor(s.c); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1, Math.min(GN_MAX_W / 800, Number(s.w) || 0.008) * W);
  if (p.length === 1) { ctx.beginPath(); ctx.arc(p[0][0] * W, p[0][1] * H, ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fill(); return; }
  ctx.beginPath();
  if (!tailOnly) for (let i = Math.max(1, from); i < p.length; i++) {
    const a = i === 1 ? p[0] : gnMid(p[i - 2], p[i - 1]), q = p[i - 1], e = gnMid(p[i - 1], p[i]);
    ctx.moveTo(a[0] * W, a[1] * H); ctx.quadraticCurveTo(q[0] * W, q[1] * H, e[0] * W, e[1] * H);
  }
  if (s.done || tailOnly) { const a = gnMid(p[p.length - 2], p[p.length - 1]), e = p[p.length - 1]; ctx.moveTo(a[0] * W, a[1] * H); ctx.lineTo(e[0] * W, e[1] * H); }
  ctx.stroke();
}
function gnEndStroke(s) { if (s && !s.done) { s.done = true; if (s.p.length > 1) gnStrokeDraw(s, 0, true); } }
function gnCanDraw() { const st = GN.st, d = st && st.d; return !!(st && st.phase === 'play' && st.game === 'draw' && d && d.phase === 'draw' && d.drawer === gnMeId()); }
function gnPt(e) { const r = GN.canvas.getBoundingClientRect(); const f = v => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000; return [f((e.clientX - r.left) / r.width), f((e.clientY - r.top) / r.height)]; }
function gnStartStroke(pt) {
  const s = { c: GN.tool.erase ? '#ffffff' : GN.tool.c, w: GN.tool.w / 800, p: [pt] };
  GN.strokes.push(s); GN.cur = s; gnStrokeDraw(s, 0); GN.out.push({ k: 'b', c: s.c, w: s.w, p: pt });
}
function gnPDown(e) {
  if (!gnCanDraw()) return; e.preventDefault();
  try { GN.canvas.setPointerCapture(e.pointerId); } catch (x) {}
  gnStartStroke(gnPt(e)); gnBrushAt(e);
}
function gnPMove(e) {
  gnBrushAt(e);
  if (!GN.cur) return; e.preventDefault();
  const pt = gnPt(e), l = GN.cur.p[GN.cur.p.length - 1]; if (Math.abs(pt[0] - l[0]) + Math.abs(pt[1] - l[1]) < 0.005) return;   // skip tiny moves: fewer points, same look
  GN.cur.p.push(pt); gnStrokeDraw(GN.cur, GN.cur.p.length - 1);
  const last = GN.out[GN.out.length - 1]; if (last && last.k === 'm') last.p.push(pt); else GN.out.push({ k: 'm', p: [pt] });
}
function gnPUp() { if (GN.cur) { gnEndStroke(GN.cur); GN.out.push({ k: 'e' }); } GN.cur = null; }
// a circle under the pointer shows the brush: its size and colour, or an outline for the eraser
function gnBrushAt(e) {
  const el = GN.brushEl; if (!el) return;
  if (!gnCanDraw() || e.pointerType === 'touch') { el.classList.add('hidden'); return; }
  const r = GN.wrap.getBoundingClientRect(), d = Math.max(4, GN.tool.w / 800 * r.width);
  el.style.width = el.style.height = d + 'px'; el.style.left = (e.clientX - r.left) + 'px'; el.style.top = (e.clientY - r.top) + 'px';
  el.style.background = GN.tool.erase ? 'transparent' : GN.tool.c; el.style.boxShadow = GN.tool.erase ? '0 0 0 1.5px #111' : '0 0 0 1.5px rgba(0,0,0,.35)';
  el.classList.remove('hidden');
}
// Drawing travels as numbered batches (q = 1, 2, 3 ... for this turn). A player who sees a gap, or whose screen was not on this turn yet, asks for a full copy
// of the picture instead of silently missing lines. The drawer also repeats its latest number every 2.5 s so a lost last batch is noticed too.
// With more players the batches go out a little less often (every player has to receive and check each one).
function gnFlush(force) {
  if (!GN.ch) return;
  if (!gnCanDraw()) { GN.out = []; return; }
  const now = Date.now(), n = GN.members.length, gap = n <= 4 ? 100 : n <= 8 ? 170 : 260;
  if (GN.out.length) {
    if (!force && now - (GN.lastDrawSend || 0) < gap) return;
    const ops = GN.out; GN.out = []; GN.lastDrawSend = now;
    gnSend({ t: 'draw', key: GN.strokesKey, q: ++GN.dqOut, ops });
  } else if (GN.dqOut && now - (GN.lastDrawSend || 0) > 2500) { GN.lastDrawSend = now; gnSend({ t: 'draw', key: GN.strokesKey, q: GN.dqOut, ops: [], hb: 1 }); }
}
function gnDrawIn(b) {
  const st = GN.st, d = st && st.phase === 'play' && st.game === 'draw' ? st.d : null, now = Date.now();
  if (!d || b.key !== GN.strokesKey) {      // the screen for this turn has not reached us yet: keep the batch and use it the moment it does
    GN.dheld = GN.dheld.filter(x => now - x.t < 20000).slice(-80); GN.dheld.push(b);
    if (!GN.heldT) GN.heldT = setTimeout(() => { GN.heldT = 0; if (GN.ch && !gnIsHost() && GN.dheld.some(x => Date.now() - x.t < 20000 && x.key !== GN.strokesKey)) gnSend({ t: 'req', nm: GN.me.name }); }, 1500);   // still behind after 1.5 s: ask the host for the game again
    return;
  }
  if (d.drawer !== b.from) return;
  const dq = GN.dq;
  if (b.hb) { if (b.q >= dq.next) gnAskStrokes(); return; }
  if (b.q < dq.next) return;                // already have it
  if (b.q > dq.next) { gnAskStrokes(); return; }   // an earlier batch got lost
  dq.next++; gnApplyOps(b.ops);
}
function gnAskStrokes() { const now = Date.now(); if (now - (GN.askS || 0) < 1500) return; GN.askS = now; gnSend({ t: 'sreq', key: GN.strokesKey }); }
function gnCleanStrokes(arr) {
  const okPt = p => Array.isArray(p) && p.length === 2 && p.every(v => typeof v === 'number' && v >= 0 && v <= 1);
  return arr.slice(-400).map(s => s && Array.isArray(s.p) ? { c: gnSafeColor(s.c), w: Math.min(GN_MAX_W / 800, Number(s.w) || 0.008), p: s.p.slice(0, 6000).filter(okPt), done: !!s.done } : null).filter(s => s && s.p.length);
}
function gnAdoptStrokes(p) {
  const d = GN.st && GN.st.d; if (d && d.drawer === gnMeId()) return;      // the drawer's own picture is the original
  const next = GN.dq.next, qn = Math.max(1, Number(p.qn) || 1), asked = Date.now() - (GN.askS || 0) < 4000;
  if (!p.to && !(qn > next || (asked && qn >= next))) return;                 // a copy meant for everyone: only those who are behind use it
  GN.strokes = gnCleanStrokes(p.s); const last = GN.strokes[GN.strokes.length - 1]; GN.rcur = last && !last.done ? last : null; GN.dq.next = qn; gnRedraw();
}
function gnDrainHeld() {
  const now = Date.now(), fresh = GN.dheld.filter(x => now - x.t < 20000);
  GN.dheld = fresh.filter(x => x.key !== GN.strokesKey);
  if (GN.snapHeld && now - GN.snapHeld.t < 20000 && GN.snapHeld.p.key === GN.strokesKey) { const p = GN.snapHeld.p; GN.snapHeld = null; gnAdoptStrokes(p); }
  fresh.filter(x => x.key === GN.strokesKey).sort((a, b) => a.q - b.q).forEach(gnDrawIn);
}
function gnApplyOps(ops) {
  ops.slice(0, 400).forEach(o => {
    if (!o) return;
    const okPt = p => Array.isArray(p) && p.length === 2 && p.every(v => typeof v === 'number' && v >= 0 && v <= 1);
    if (o.k === 'b' && okPt(o.p)) { gnEndStroke(GN.rcur); const s = { c: gnSafeColor(o.c), w: Math.min(GN_MAX_W / 800, Number(o.w) || 0.008), p: [o.p] }; GN.strokes.push(s); GN.rcur = s; gnStrokeDraw(s, 0); }
    else if (o.k === 'm' && GN.rcur && Array.isArray(o.p)) { const pts = o.p.filter(okPt); const n = GN.rcur.p.length; GN.rcur.p.push(...pts); gnStrokeDraw(GN.rcur, n); }
    else if (o.k === 'e') { gnEndStroke(GN.rcur); GN.rcur = null; }
    else if (o.k === 'u') { GN.strokes.pop(); GN.rcur = null; gnRedraw(); }
    else if (o.k === 'x') { GN.strokes = []; GN.rcur = null; gnRedraw(); }
  });
}
// colour and size can change at any moment, even in the middle of a line: the line simply carries on in the new style
function gnTool(k, v) {
  const before = { c: GN.tool.c, w: GN.tool.w, erase: GN.tool.erase };
  if (k === 'c') { GN.tool.c = gnSafeColor(v); GN.tool.erase = false; }
  if (k === 'w') GN.tool.w = Math.max(GN_MIN_W, Math.min(GN_MAX_W, Math.round(Number(v) || 7)));
  if (k === 'erase') GN.tool.erase = !GN.tool.erase;
  if (k === 'brush') GN.tool.erase = false;
  if (k === 'undo' && gnCanDraw() && GN.strokes.length) { if (GN.cur) gnPUp(); GN.strokes.pop(); gnRedraw(); GN.out.push({ k: 'u' }); }
  if (k === 'clear' && gnCanDraw()) { GN.cur = null; GN.strokes = []; gnRedraw(); GN.out.push({ k: 'x' }); }
  const changed = before.c !== GN.tool.c || before.w !== GN.tool.w || before.erase !== GN.tool.erase;
  if (changed && GN.cur && gnCanDraw()) { const last = GN.cur.p[GN.cur.p.length - 1]; gnPUp(); gnStartStroke(last); }
  try { localStorage.setItem('gn_tool', JSON.stringify({ c: GN.tool.c, w: GN.tool.w })); } catch (e) {}
  gnToolsSync();
}
// update the toolbar in place (re-building it would interrupt a slider or colour picker that is being dragged)
function gnToolsSync() {
  const tb = document.getElementById('gnTools'); if (!tb) return;
  const t = GN.tool, inPalette = GN_COLORS.includes(t.c);
  tb.querySelectorAll('[data-color]').forEach(b => { const on = !t.erase && b.dataset.color === t.c; b.classList.toggle('ring-white', on); b.classList.toggle('scale-110', on); b.classList.toggle('ring-white/15', !on); });
  const cust = document.getElementById('gnCustom'); if (cust) { const on = !t.erase && !inPalette; cust.classList.toggle('ring-white', on); cust.classList.toggle('scale-110', on); cust.classList.toggle('ring-white/15', !on); const inp = cust.querySelector('input'); if (inp && document.activeElement !== inp) inp.value = t.c; }
  const dot = document.getElementById('gnBrushDot'); if (dot) { const d = Math.max(3, Math.min(28, t.w)); dot.style.width = dot.style.height = d + 'px'; dot.style.background = t.erase ? 'transparent' : t.c; dot.style.boxShadow = t.erase ? 'inset 0 0 0 1.5px #111' : (t.c === '#ffffff' ? 'inset 0 0 0 1px #9ca3af' : 'none'); }
  const val = document.getElementById('gnSizeVal'); if (val) val.textContent = t.w;
  const sl = document.getElementById('gnSize'); if (sl && document.activeElement !== sl) sl.value = t.w;
  tb.querySelectorAll('[data-size]').forEach(b => b.classList.toggle('bg-white/20', Number(b.dataset.size) === t.w));
  const er = document.getElementById('gnEraser'); if (er) { er.classList.toggle('bg-white', t.erase); er.classList.toggle('text-black', t.erase); er.classList.toggle('bg-white/[0.06]', !t.erase); }
}
function gdToolsHtml() {
  const t = GN.tool;
  const colors = GN_COLORS.map(c => `<button type="button" data-color="${c}" onclick="gnTool('c','${c}')" aria-label="Colour ${c}" class="h-[22px] w-[22px] shrink-0 rounded-full ring-2 ring-white/15 transition sm:h-7 sm:w-7" style="background:${c}"></button>`).join('');
  const custom = `<label id="gnCustom" title="Pick any colour" class="relative h-[22px] w-[22px] shrink-0 cursor-pointer overflow-hidden rounded-full ring-2 ring-white/15 transition sm:h-7 sm:w-7" style="background:conic-gradient(#ef4444,#facc15,#22c55e,#06b6d4,#3b82f6,#a855f7,#ec4899,#ef4444)"><input type="color" value="${gnSafeColor(t.c)}" oninput="gnTool('c', this.value)" aria-label="Pick any colour" class="absolute inset-0 h-full w-full cursor-pointer opacity-0"></label>`;
  const presets = [[4, 'S'], [10, 'M'], [22, 'L']].map(([w, l]) => `<button type="button" data-size="${w}" onclick="gnTool('w',${w})" aria-label="Brush size ${l}" class="hidden h-8 w-8 shrink-0 rounded-lg bg-white/[0.06] text-xs font-semibold text-white/80 sm:block">${l}</button>`).join('');
  const btn = (k, icon, label, id) => `<button type="button" ${id ? `id="${id}"` : ''} onclick="gnTool('${k}')" aria-label="${label}" title="${label}" class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-white"><i class="fa-solid ${icon} text-sm"></i></button>`;
  return `<div id="gnTools" class="flex flex-col items-center gap-2 py-0.5">
    <div class="flex flex-wrap items-center justify-center gap-[5px] sm:gap-1.5">${colors}${custom}</div>
    <div class="flex items-center justify-center gap-1.5">
      <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white" title="Current brush"><span id="gnBrushDot" class="rounded-full"></span></span>
      <input id="gnSize" type="range" min="${GN_MIN_W}" max="${GN_MAX_W}" step="1" value="${t.w}" oninput="gnTool('w', this.value)" aria-label="Brush size" class="h-8 w-[88px] accent-purple-400 sm:w-32">
      <span id="gnSizeVal" class="w-5 text-xs tabular-nums text-white/55">${t.w}</span>
      ${presets}
      <span class="mx-1 h-6 w-px shrink-0 bg-white/15"></span>
      ${btn('erase', 'fa-eraser', 'Eraser (E)', 'gnEraser')}${btn('undo', 'fa-rotate-left', 'Undo (Ctrl+Z)')}${btn('clear', 'fa-trash', 'Clear the drawing')}
    </div>
  </div>`;
}
// keyboard: Ctrl+Z undo, B brush, E eraser, [ and ] brush size
document.addEventListener('keydown', e => {
  if (!document.getElementById('gnRoot') || !gnCanDraw()) return;
  const tag = (e.target && e.target.tagName) || ''; if (tag === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'color' || tag === 'TEXTAREA') return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); gnTool('undo'); }
  else if (e.key === 'e' || e.key === 'E') gnTool('erase');
  else if (e.key === 'b' || e.key === 'B') gnTool('brush');
  else if (e.key === '[') gnTool('w', GN.tool.w - 2);
  else if (e.key === ']') gnTool('w', GN.tool.w + 2);
});
(function () { try { const s = JSON.parse(localStorage.getItem('gn_tool') || 'null'); if (s) { GN.tool.c = gnSafeColor(s.c); GN.tool.w = Math.max(GN_MIN_W, Math.min(GN_MAX_W, Number(s.w) || 7)); } } catch (e) {} })();

// ---- sounds (short tones made on the device; nothing is downloaded). A button in the top bar mutes them.
const GNS = { ctx: null };
function gnMuted() { try { return localStorage.getItem('gn_mute') === '1'; } catch (e) { return false; } }
function gnToggleMute() { try { localStorage.setItem('gn_mute', gnMuted() ? '0' : '1'); } catch (e) {} const b = document.getElementById('gnMuteBtn'); if (b) b.innerHTML = `<i class="fa-solid ${gnMuted() ? 'fa-volume-xmark' : 'fa-volume-high'} text-[12px]"></i>`; if (!gnMuted()) gnSound('turn'); }
function gnBeep(freq, dur, type, vol, when) {
  if (gnMuted()) return;
  try {
    if (!GNS.ctx) GNS.ctx = new (window.AudioContext || window.webkitAudioContext)();
    const a = GNS.ctx; if (a.state === 'suspended') a.resume();
    const o = a.createOscillator(), g = a.createGain(), t0 = a.currentTime + (when || 0);
    o.type = type || 'sine'; o.frequency.value = freq; g.gain.setValueAtTime(vol || 0.06, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(a.destination); o.start(t0); o.stop(t0 + dur + 0.02);
  } catch (e) {}
}
function gnSound(k) {
  if (k === 'tick') gnBeep(1000, 0.05, 'square', 0.025);
  else if (k === 'correct') { gnBeep(660, 0.12, 'sine', 0.08); gnBeep(990, 0.2, 'sine', 0.08, 0.1); }
  else if (k === 'turn') gnBeep(520, 0.16, 'triangle', 0.06);
  else if (k === 'end') [523, 659, 784, 1046].forEach((f, i) => gnBeep(f, 0.22, 'triangle', 0.07, i * 0.12));
}
// the big round clock next to the word
function gnClockHtml() {
  return `<div class="relative h-12 w-12 shrink-0" aria-label="Time left"><svg viewBox="0 0 36 36" class="h-12 w-12 -rotate-90"><circle cx="18" cy="18" r="15.5" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="3"></circle><circle id="gnClockRing" cx="18" cy="18" r="15.5" fill="none" stroke="#a78bfa" stroke-width="3" stroke-linecap="round" stroke-dasharray="97.4" stroke-dashoffset="0" style="transition:stroke-dashoffset .25s linear, stroke .3s"></circle></svg><span id="gnClockText" class="absolute inset-0 flex items-center justify-center text-[15px] font-bold tabular-nums"></span></div>`;
}

// ================= MOVIE FIBBER =================
const gfKey = st => 'f:' + st.f.round;
function gfFilmPool() {
  const v = m => m.totalVotes || 0;
  return mediaDatabase.filter(m => m.type === 'Movie' && m.poster && m.synopsis && m.synopsis.length > 60 && (m.language === 'en' || dcIsIndian(m)) && v(m) >= 300 && v(m) <= 25000 && gfReal(m));
}
function gfReal(m) {
  const s = String(m.synopsis || '').replace(/\s+/g, ' ').trim();
  const first = (s.match(/^.+?[.!?](?=\s|$)/) || [s])[0];
  if (first.length >= 40 && first.length <= 170) return first;
  if (first.length > 170) { const cut = first.slice(0, 165); const c = cut.lastIndexOf(', '); const out = (c > 60 ? cut.slice(0, c) : cut.replace(/\s+\S*$/, '')).replace(/[,;:\s]+$/, ''); return out + '.'; }
  return null;
}
function gfInit(st) { st.f = { round: 1, used: [] }; gfNew(st); }
function gfNew(st) {
  const f = st.f, pool = gfFilmPool().filter(m => !f.used.includes(m.id));
  const m = pool[gnRand(pool.length)]; if (!m) { gnEnd(st); return; }
  f.used.push(m.id); f.film = gnCompact(m); f.submitted = {}; f.options = null; f.votes = {}; f.gain = {}; f.result = null; f.phase = 'write';
  GN.sec = GN.sec || {}; GN.sec.fib = { k: gfKey(st), real: gfReal(m), fibs: {}, order: [] };
  gnDeadline(st, 75);
}
function gfFib(u, text) {
  const st = GN.st, f = st && st.f, s = GN.sec && GN.sec.fib; if (!f || f.phase !== 'write' || !s || s.k !== gfKey(st)) return;
  const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 150); if (t.length < 3) return;
  s.fibs[u] = t;
  gnUpdate(st => { st.f.submitted[u] = true; if (gnHereIds().every(x => st.f.submitted[x])) gfToVote(st); });
}
// at least four choices: plots from other films fill in when few fakes came in, so nobody gets a free win
function gfToVote(st) {
  const f = st.f, s = GN.sec && GN.sec.fib; if (!s) { gfNew(st); return; }
  const list = [{ who: 'real', text: s.real }].concat(Object.entries(s.fibs).map(([u, text]) => ({ who: u, text })));
  const decoys = gnShuffle(gfFilmPool().filter(m => m.id !== f.film.id)).slice(0, 8).map(gfReal).filter(t => t && t !== s.real);
  while (list.length < 4 && decoys.length) list.push({ who: 'house', text: decoys.shift() });
  const mixed = gnShuffle(list);
  s.order = mixed.map(x => x.who); s.texts = mixed.map(x => x.text);
  f.options = mixed.map(x => x.text); f.phase = 'vote'; gnDeadline(st, 40);
}
function gfVote(u, k) {
  const st = GN.st, f = st && st.f, s = GN.sec && GN.sec.fib; if (!f || f.phase !== 'vote' || !s || !s.order[k] || s.order[k] === u) return;
  gnUpdate(st => { st.f.votes[u] = k; if (gnHereIds().every(x => st.f.votes[x] != null)) gfReveal(st); });
}
function gfReveal(st) {
  const f = st.f, s = GN.sec && GN.sec.fib; f.gain = {};
  if (!s || !s.order.length) { f.result = []; f.phase = 'reveal'; gnDeadline(st, 8); return; }
  Object.entries(f.votes).forEach(([u, k]) => {
    const who = s.order[k];
    if (who === 'real') { f.gain[u] = (f.gain[u] || 0) + 200; gnAddScore(st, u, 200); }
    else if (who && who !== 'house' && who !== u) { f.gain[who] = (f.gain[who] || 0) + 100; gnAddScore(st, who, 100); }
  });
  f.result = s.order.map((who, k) => ({ who, text: s.texts[k], voters: Object.keys(f.votes).filter(u => f.votes[u] === k) }));
  f.phase = 'reveal'; gnDeadline(st, 14);
}
function gfTick(st) {
  const f = st.f; if (!f) return;
  if (f.phase !== 'reveal' && (!GN.sec || !GN.sec.fib || GN.sec.fib.k !== gfKey(st))) { gnUpdate(st => gfNew(st)); return; }
  if (Date.now() <= st.deadline) return;
  if (f.phase === 'write') gnUpdate(st => gfToVote(st));
  else if (f.phase === 'vote') gnUpdate(st => gfReveal(st));
  else if (f.phase === 'reveal') gnUpdate(st => { if (st.f.round >= st.settings.fibRounds) gnEnd(st); else { st.f.round++; gfNew(st); } });
}

// ================= WHO'S THE IMPOSTOR? (Among Us style) =================
// One game: everyone gets the same film except one secret impostor, who gets a similar one. Then, in cycles:
//   clue (everyone writes a clue at the same time) -> discuss (all clues shown, talk in the chat) -> vote -> result.
// Voting out the impostor wins the game for the crew. Voting out a crew member removes them and a new cycle starts with new clues.
// The impostor wins when only two players are left, or when nobody was caught in time. Only the host's device runs this (like the other games).
const GI_MAX_CYCLES = 4;
const giKey = st => 'i:' + st.i.round + ':' + (st.i.tries || 0);
function giPopular(m) { const v = m.totalVotes || 0; return m.type === 'Movie' && m.poster && ((m.language === 'en' && v >= 6000) || (dcIsIndian(m) && v >= 400)); }
const giClueSec = st => Number(st.settings.impClueSec) || 45;
const giTalkSec = st => Number(st.settings.impTalkSec) || 60;
// the players still in the game and here: the list fixed at the start of the game, minus those voted out or gone (someone who joins later watches)
function giAlive(st) { const i = st.i, out = i.out || []; return (i.alive || []).filter(u => !out.includes(u) && gnHere(u)); }
function giInit(st) { st.i = { round: 1, used: [], tries: 0 }; giNew(st); }
function giNew(st) {
  const i = st.i, pool = mediaDatabase.filter(m => giPopular(m) && !i.used.includes(m.id));
  let A = null, B = null;
  for (let tries = 0; tries < 40 && !B; tries++) {
    A = pool[gnRand(pool.length)]; if (!A) break;
    let sims = []; try { sims = dcSimilar(A, 6, 10); } catch (e) {}
    B = sims.find(x => giPopular(x) && gnNorm(x.title) !== gnNorm(A.title)) || null;      // the impostor's film is well known too
  }
  if (!A || !B) { gnEnd(st); return; }
  // the impostor is picked at random, and nobody is picked twice until everyone here has had a turn (so it is never the same person game after game)
  const here = gnHereIds(); GN.impHist = (GN.impHist || []).filter(u => here.includes(u));
  let eligible = here.filter(u => !GN.impHist.includes(u)); if (!eligible.length) { const last = GN.impHist[GN.impHist.length - 1]; GN.impHist = []; eligible = here.filter(u => u !== last); if (!eligible.length) eligible = here.slice(); }
  const imp = eligible[gnRandSecure(eligible.length)];
  i.tries = (i.tries || 0) + 1; i.used.push(A.id);
  Object.assign(i, { cycle: 1, players: here.slice(), alive: here.slice(), out: [], clues: [], votes: {}, voters: [], submitted: {}, ready: {}, tally: null, skips: 0, ejected: null, guessOpts: null, imp: null, result: null, gain: {}, phase: 'clue' });
  GN.sec = GN.sec || {}; GN.sec.imp = { k: giKey(st), A: gnCompact(A), B: gnCompact(B), imp, guess: null, pend: {} };
  gnDeadline(st, giClueSec(st));
  const sec = GN.sec.imp;
  setTimeout(() => here.forEach(u => gnSendSecret(u, { k: sec.k, film: u === imp ? sec.B : sec.A })), 0);
}
function giTitleWords(f) { return String(f.title).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !['the', 'and', 'for', 'with', 'from'].includes(w)); }

// ---- clue: everyone at once; the clues stay with the host until the talking starts, so nobody can copy another player's
function giClue(u, text) {
  const st = GN.st, i = st && st.i, s = GN.sec && GN.sec.imp;
  if (!i || i.phase !== 'clue' || !s || !(i.alive || []).includes(u) || (i.out || []).includes(u)) return;
  const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 30); if (!t) return;
  const words = new Set(t.toLowerCase().split(/[^a-z0-9]+/));
  if (giTitleWords(s.A).concat(giTitleWords(s.B)).some(w => words.has(w))) { gnSend({ t: 'note', to: u, text: 'That clue uses a word from the film\'s title. Try another one.' }); return; }
  s.pend[u] = t;
  if (i.submitted[u]) { gnSend({ t: 'note', to: u, text: 'Clue changed.' }); return; }
  gnUpdate(st => { st.i.submitted[u] = true; if (giAlive(st).every(x => st.i.submitted[x])) giToDiscuss(st); });
}
function giToDiscuss(st) {
  const i = st.i, s = GN.sec && GN.sec.imp, pend = (s && s.pend) || {};
  i.alive = giAlive(st);
  i.alive.forEach(u => i.clues.push(pend[u] ? { u, text: pend[u], c: i.cycle } : { u, text: '(no clue)', c: i.cycle, miss: true }));
  if (s) s.pend = {};
  i.ready = {}; i.phase = 'discuss'; gnDeadline(st, giTalkSec(st));
}
// ---- discuss: the timer, or everyone pressing "Ready to vote"
function giReady(u) {
  const st = GN.st, i = st && st.i; if (!i || i.phase !== 'discuss' || !(i.alive || []).includes(u) || i.ready[u]) return;
  gnUpdate(st => { st.i.ready[u] = true; if (giAlive(st).every(x => st.i.ready[x])) giToVote(st); });
}
function giToVote(st) { const i = st.i; i.alive = giAlive(st); i.votes = {}; i.phase = 'vote'; gnDeadline(st, 40); }
// ---- vote: one vote each (a player or "skip"), final once cast. Everyone sees who has voted; who voted for whom shows once you have voted yourself.
function giVote(u, target) {
  const st = GN.st, i = st && st.i; if (!i || i.phase !== 'vote' || !(i.alive || []).includes(u) || i.votes[u] != null) return;
  if (target !== 'skip' && (target === u || !i.alive.includes(target))) return;
  gnUpdate(st => { st.i.votes[u] = target; if (giAlive(st).every(x => st.i.votes[x] != null)) giTally(st); });
}
// the most votes is voted out; a tie, or as many skips (and players who did not vote) as votes, means nobody
function giTally(st) {
  const i = st.i, s = GN.sec.imp, n = {}; i.voters = i.alive.slice();
  i.voters.forEach(u => { const t = i.votes[u]; if (t && t !== 'skip') n[t] = (n[t] || 0) + 1; });
  const skips = i.voters.filter(u => !i.votes[u] || i.votes[u] === 'skip').length;
  const max = Math.max(0, ...Object.values(n)), top = Object.keys(n).filter(k => n[k] === max);
  const ej = max > 0 && top.length === 1 && max > skips ? top[0] : null;
  i.tally = n; i.skips = skips; i.ejected = ej ? { u: ej, imp: ej === s.imp } : null;
  if (ej) { i.out.push(ej); i.alive = i.alive.filter(u => u !== ej); }
  i.phase = 'result'; gnDeadline(st, 10);
}
function giAfterResult(st) {
  const i = st.i, s = GN.sec.imp;
  if (i.ejected && i.ejected.imp) {            // the crew found them: the impostor gets one last guess at the real film for bonus points
    let others = []; try { others = dcSimilar(mediaDatabase.find(m => m.id === s.A.id), 6, 10); } catch (e) {}
    i.guessOpts = gnShuffle([s.A].concat(others.filter(x => x.id !== s.B.id && x.id !== s.A.id).slice(0, 3).map(gnCompact)));
    i.imp = s.imp; i.phase = 'guess'; gnDeadline(st, 25); return;
  }
  if (giAlive(st).length <= 2) { giReveal(st, { won: 'imp', why: 'Only two players were left, so nobody could stop the impostor.' }); return; }
  if (i.cycle >= GI_MAX_CYCLES) { giReveal(st, { won: 'imp', why: 'Nobody was caught in time.' }); return; }
  i.cycle++; i.submitted = {}; i.ready = {}; i.votes = {}; i.voters = []; i.tally = null; i.skips = 0; i.ejected = null;
  i.alive = giAlive(st); i.phase = 'clue'; gnDeadline(st, giClueSec(st));
}
function giGuess(u, id) {
  const st = GN.st, i = st && st.i, s = GN.sec && GN.sec.imp; if (!i || i.phase !== 'guess' || !s || u !== s.imp) return;
  s.guess = String(id).slice(0, 120); gnUpdate(st => giReveal(st, { won: 'crew' }));
}
function giReveal(st, o) {
  const i = st.i, s = GN.sec && GN.sec.imp; i.gain = {};
  if (!s) { i.phase = 'reveal'; i.result = null; gnDeadline(st, 6); return; }
  const add = (u, p) => { i.gain[u] = (i.gain[u] || 0) + p; gnAddScore(st, u, p); };
  const here = u => gnHere(u);
  if (o.left) { /* the impostor left: nobody scores this game */ }
  else if (o.won === 'crew') {
    (i.players || []).filter(u => u !== s.imp && here(u)).forEach(u => add(u, 100));
    (i.voters || []).filter(u => i.votes[u] === s.imp && here(u)).forEach(u => add(u, 50));      // a bonus for those who voted for the impostor
    if (s.guess === s.A.id) add(s.imp, 150);
  } else add(s.imp, 300);
  i.imp = s.imp; GN.impHist = (GN.impHist || []).concat(s.imp);
  i.result = { A: s.A, B: s.B, imp: s.imp, won: o.left ? 'left' : o.won, why: String(o.why || '').slice(0, 120), guessed: o.won === 'crew' ? s.guess === s.A.id : null, guessMade: !!s.guess };
  i.phase = 'reveal'; gnDeadline(st, 14);
}
function giTick(st) {
  const i = st.i; if (!i) return;
  const s = GN.sec && GN.sec.imp;
  if (i.phase !== 'reveal' && (!s || s.k !== giKey(st))) { gnUpdate(st => giNew(st)); return; }
  if (i.phase !== 'reveal' && s && !gnHere(s.imp)) { gnUpdate(st => giReveal(st, { left: true })); gnBroadcastSys(`${gnName(s.imp)} was the impostor and left the room, so this game is over.`); return; }
  const alive = giAlive(st), late = Date.now() > st.deadline;
  if (['clue', 'discuss', 'vote'].includes(i.phase) && alive.length < 3 && (i.out || []).length) { gnUpdate(st => giReveal(st, { won: 'imp', why: 'Only two players were left, so nobody could stop the impostor.' })); return; }
  if (i.phase === 'clue' && (late || alive.every(u => i.submitted[u]))) { gnUpdate(st => giToDiscuss(st)); return; }
  if (i.phase === 'discuss' && (late || alive.every(u => i.ready[u]))) { gnUpdate(st => giToVote(st)); return; }
  if (i.phase === 'vote' && (late || alive.every(u => i.votes[u] != null))) { gnUpdate(st => giTally(st)); return; }
  if (!late) return;
  if (i.phase === 'result') gnUpdate(st => giAfterResult(st));
  else if (i.phase === 'guess') gnUpdate(st => giReveal(st, { won: 'crew' }));
  else if (i.phase === 'reveal') gnUpdate(st => { if (st.i.round >= st.settings.impRounds) gnEnd(st); else { st.i.round++; st.i.tries = 0; giNew(st); } });
}

// ================= SCREEN =================
function gnRender(full) {
  const r = document.getElementById('gnRoot'); if (!r) return;
  if (!GN.code) { r.innerHTML = gnLandingHtml(); return; }
  if (full || !document.getElementById('gnStage')) {
    r.innerHTML = gnShellHtml(); gnFeedRender(); GN.stageKey = '';
    if ('ResizeObserver' in window) new ResizeObserver(() => gnFitBoard()).observe(document.getElementById('gnStage'));
  }
  gnRenderTop(); gnRenderPlayers(); gnRenderStage(); gnRenderChatInput();
}
function gnLandingHtml() {
  const code = GN.joinCode || '';
  const card = (g, n) => `<article class="gnl-card"><span class="gnl-no" aria-hidden="true">0${n + 1}</span><span class="gnl-ic"><i class="fa-solid ${GN_GAMES[g].icon}" aria-hidden="true"></i></span><h2 class="gnl-name">${GN_GAMES[g].name}${GN_GAMES[g].isNew ? ' <span class="gnl-new">New</span>' : ''}</h2><p class="gnl-desc">${GN_GAMES[g].desc}</p>${g === 'song' ? '<div class="gnl-solo"><button type="button" onclick="gnSolo(\'bw\')" class="gnl-joinbtn">Play solo: Bollywood</button><button type="button" onclick="gnSolo(\'hw\')" class="gnl-joinbtn">Play solo: Hollywood</button></div>' : ''}</article>`;
  return `
    <div class="flex h-14 shrink-0 items-center justify-between border-b border-white/10 px-4"><div class="font-display text-xl">Game night</div><button type="button" onclick="closeGames()" class="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.06] text-white/80 hover:bg-white/10" aria-label="Close"><i class="fa-solid fa-xmark"></i></button></div>
    <div class="min-h-0 flex-1 overflow-y-auto">
      <div class="gnl">
        <div class="gnl-left">
          <div class="gnl-eyebrow">Game night · live with friends</div>
          <h1 class="gnl-h">Movie games<br>for friends.</h1>
          <p class="gnl-p">Start a room, send the link, and play together live on phones or computers. No sign-in needed. Use a call or WhatsApp to talk while you play.</p>
          <div class="gnl-form">
            <label class="gnl-label" for="gnNameInput">Your name</label>
            <input id="gnNameInput" maxlength="16" value="${esc(gnSavedName())}" placeholder="e.g. Rahul" autocomplete="nickname" class="gnl-input">
            <button type="button" onclick="gnCreate()" class="gnl-create"><i class="fa-solid fa-plus" aria-hidden="true"></i> Create a room</button>
            <div class="gnl-join"><input id="gnCodeInput" maxlength="8" value="${esc(code)}" placeholder="Room code" autocapitalize="characters" aria-label="Room code" class="gnl-input gnl-code" onkeydown="if(event.key==='Enter')gnJoinTyped()"><button type="button" onclick="gnJoinTyped()" class="gnl-joinbtn">Join</button></div>
          </div>
        </div>
        <div class="gnl-games">${Object.keys(GN_GAMES).map(card).join('')}</div>
      </div>
    </div>`;
}
function gnShellHtml() {
  return `
    <div class="flex h-14 shrink-0 items-center gap-2 border-b border-white/10 px-3 sm:px-4">
      <div class="hidden whitespace-nowrap font-display text-xl sm:block">Game night</div>
      <span class="rounded-full bg-white/[0.06] px-2.5 py-1 font-mono text-xs tracking-widest text-white/80 ring-1 ring-white/10">${esc(GN.code)}</span>
      <button type="button" onclick="gnCopy()" class="flex h-8 items-center gap-1.5 rounded-full bg-white/[0.06] px-3 text-xs text-white/80 hover:bg-white/10" aria-label="Copy invite link"><i class="fa-solid fa-link text-[11px]"></i><span class="hidden sm:inline">Copy link</span></button>
      <button type="button" onclick="gnWhatsApp()" class="flex h-8 items-center gap-1.5 rounded-full bg-white/[0.06] px-3 text-xs text-white/80 hover:bg-white/10" aria-label="Invite on WhatsApp"><i class="fa-brands fa-whatsapp text-[13px]"></i><span class="hidden sm:inline">Invite</span></button>
      <div id="gnTop" class="ml-auto flex min-w-0 items-center gap-2 whitespace-nowrap text-sm"></div>
      <button type="button" id="gnMuteBtn" onclick="gnToggleMute()" class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-white/80 hover:bg-white/10" aria-label="Sound on or off"><i class="fa-solid ${gnMuted() ? 'fa-volume-xmark' : 'fa-volume-high'} text-[12px]"></i></button>
      <button type="button" onclick="gnLeaveRoom()" class="flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-white/[0.06] px-3 text-xs text-white/80 hover:bg-rose-500/20" aria-label="Leave the room"><i class="fa-solid fa-right-from-bracket text-[11px]"></i><span class="hidden sm:inline">Leave</span></button>
    </div>
    <div class="flex min-h-0 flex-1 flex-col lg:flex-row">
      <aside id="gnPlayers" class="no-scrollbar flex shrink-0 gap-2 overflow-x-auto border-b border-white/10 px-3 py-2 lg:w-60 lg:flex-col lg:overflow-y-auto lg:border-b-0 lg:border-r lg:p-3"></aside>
      <div class="flex min-h-0 flex-1 flex-col md:flex-row">
      <main id="gnStage" class="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4"></main>
      <section id="gnChatBox" class="flex h-[30vh] shrink-0 flex-col border-t border-white/10 md:h-auto md:w-72 md:border-l md:border-t-0 lg:w-80">
        <div id="gnFeed" class="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-2 text-sm"></div>
        <form onsubmit="gnSubmitChat(event)" class="flex gap-2 border-t border-white/10 p-2">
          <input id="gnChatInput" maxlength="80" autocomplete="off" enterkeyhint="send" class="min-w-0 flex-1 rounded-full bg-white/[0.06] px-4 py-2.5 text-[15px] text-white ring-1 ring-white/10 placeholder:text-white/35 focus:outline-none focus:ring-white/30">
          <button type="submit" class="rounded-full bg-white px-4 text-sm font-semibold text-black" aria-label="Send"><i class="fa-solid fa-paper-plane"></i></button>
        </form>
      </section>
      </div>
    </div>`;
}
function gnRenderTop() {
  const el = document.getElementById('gnTop'); if (!el) return;
  const st = GN.st; let txt;
  if (st && st.phase === 'play') {
    const r = st.game === 'draw' && st.d ? `Round ${Math.min(st.d.round, st.settings.rounds)}/${st.settings.rounds}` : st.game === 'fib' && st.f ? `Round ${st.f.round}/${st.settings.fibRounds}` : st.game === 'song' ? (st.s && st.s.turn >= 0 ? `Song ${Math.min(st.s.turn + 1, st.s.total)}/${st.s.total}` : '') : st.i ? `Round ${st.i.round}/${st.settings.impRounds}` : '';
    txt = `<span class="hidden text-white/55 sm:inline">${esc(GN_GAMES[st.game].name)} ·</span><span class="text-white/70">${r}</span><span id="gnTimer" class="w-9 text-right font-semibold tabular-nums"></span>`;
  } else txt = `<span class="text-white/55">${GN.members.length} player${GN.members.length === 1 ? '' : 's'}</span>`;
  el.innerHTML = txt; gnTick();
}
function gnRenderPlayers() {
  const el = document.getElementById('gnPlayers'); if (!el) return;
  const st = GN.st, me = gnMeId(), inGame = st && (st.phase === 'play' || st.phase === 'end'), host = gnHostId();
  const score = u => inGame ? (st.scores[u] || 0) : ((st && st.total[u]) || 0);
  const list = GN.members.slice().sort((a, b) => score(b.id) - score(a.id));
  const d = st && st.phase === 'play' && st.game === 'draw' ? st.d : null;
  el.innerHTML = list.map((m, k) => {
    const ghost = !!(st && st.phase === 'play' && st.game === 'imp' && st.i && (st.i.out || []).includes(m.id));
    const sg = st && st.phase === 'play' && st.game === 'song' && st.s && st.s.guesser === m.id;
    const badge = sg ? '<i class="fa-solid fa-headphones text-[11px] text-amber-300" title="Guessing"></i>' : ghost ? '<i class="fa-solid fa-ghost text-[11px] text-white/60" title="Voted out"></i>' : d && d.drawer === m.id ? '<i class="fa-solid fa-pencil text-[11px] text-amber-300" title="Drawing"></i>' : d && d.guessed && d.guessed[m.id] != null ? '<i class="fa-solid fa-check text-[11px] text-green-400" title="Guessed"></i>' : gnDone(m.id) ? '<i class="fa-solid fa-check text-[11px] text-green-400" title="Done"></i>' : '';
    const gain = gnGain(m.id);
    return `<div class="flex shrink-0 items-center gap-2 rounded-xl px-2.5 py-1.5 ${m.id === me ? 'bg-white/[0.09]' : 'bg-white/[0.03]'} ${m.away || ghost ? 'opacity-60' : ''} ring-1 ring-white/[0.06] lg:w-full">
      <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-black" style="background:${gnColorOf(m.id)}">${esc(gnName(m.id).slice(0, 1).toUpperCase())}</span>
      <span class="min-w-0"><span class="flex items-center gap-1.5 text-[13px] font-medium leading-tight"><span class="max-w-[90px] truncate lg:max-w-[120px]">${esc(gnName(m.id))}</span>${m.id === me ? '<span class="text-white/40">(you)</span>' : ''}${host === m.id ? '<i class="fa-solid fa-crown text-[10px] text-amber-300" title="Host"></i>' : ''}${badge}</span><span class="block text-[11px] tabular-nums text-white/50">${score(m.id)} pts${gain ? ` <span class="text-green-400">+${gain}</span>` : ''}${m.away ? ' · away' : ''}</span></span>
      ${inGame ? `<span class="ml-auto hidden text-xs text-white/35 lg:inline">#${k + 1}</span>` : ''}
    </div>`;
  }).join('');
}
function gnGain(u) {
  const st = GN.st; if (!st || st.phase !== 'play') return 0;
  if (st.game === 'draw' && st.d && st.d.phase !== 'choose') return st.d.gain[u] || 0;
  if (st.game === 'fib' && st.f && st.f.phase === 'reveal') return st.f.gain[u] || 0;
  if (st.game === 'imp' && st.i && st.i.phase === 'reveal') return st.i.gain[u] || 0;
  if (st.game === 'song' && st.s && st.s.phase === 'reveal') return st.s.guesser === u ? (st.s.gain || 0) : 0;
  return 0;
}
function gnDone(u) {
  const st = GN.st; if (!st || st.phase !== 'play') return false;
  if (st.game === 'fib' && st.f) return (st.f.phase === 'write' && !!st.f.submitted[u]) || (st.f.phase === 'vote' && st.f.votes[u] != null);
  if (st.game === 'imp' && st.i) return (st.i.phase === 'clue' && !!st.i.submitted[u]) || (st.i.phase === 'discuss' && !!st.i.ready[u]) || (st.i.phase === 'vote' && st.i.votes[u] != null);
  return false;
}
function gnTimeBar() { return '<div class="h-1 overflow-hidden rounded-full bg-white/10"><div id="gnTimeBar" class="h-full rounded-full bg-gradient-to-r from-purple-400 to-blue-400 transition-[width] duration-200 ease-linear" style="width:100%"></div></div>'; }
function gnPoster(f, cls) { return f && /^https:\/\/image\.tmdb\.org\//.test(String(f.poster || '')) ? `<img src="${esc(typeof ps === 'function' ? ps(f.poster) : f.poster)}" alt="" class="${cls || 'h-24 w-16'} shrink-0 rounded-lg object-cover ring-1 ring-white/15">` : ''; }

function gnRenderStage(force) {
  const el = document.getElementById('gnStage'); if (!el) return;
  const st = GN.st;
  // while a drawing is on screen, refresh only the word line: re-building would interrupt the pen mid-stroke
  const key = st && st.phase === 'play' && st.game === 'draw' && st.d ? gdKey(st) + ':' + st.d.phase : '';
  if (!force && key && key === GN.stageKey && st.d.phase === 'draw' && document.getElementById('gnCanvasWrap')) {
    const w = document.getElementById('gnWordTop'); if (w) w.innerHTML = gdTopHtml(st);
    const h = document.getElementById('gnHint'); if (h) h.classList.toggle('hidden', !(st.d.drawer !== gnMeId() && st.d.guessed[gnMeId()] == null));
    return;
  }
  if (force && key && key === GN.stageKey && st.d.phase === 'draw' && document.getElementById('gnCanvasWrap')) { const w = document.getElementById('gnWordTop'); if (w) w.innerHTML = gdTopHtml(st); return; }
  if (!force && GS.drag) return;   // the volume bar is being dragged: do not rebuild it under the finger
  GN.stageKey = key;
  const keep = {}; el.querySelectorAll('[data-keep]').forEach(x => { keep[x.id] = { v: x.value, f: document.activeElement === x, s: x.selectionStart }; });
  let html;
  if (!st) html = '<div class="py-20 text-center text-white/55">Connecting to the room…</div>';
  else if (st.phase === 'lobby') html = gnLobbyHtml(st);
  else if (st.phase === 'end') html = gnEndHtml(st);
  else if (st.game === 'draw') html = gdStageHtml(st);
  else if (st.game === 'fib') html = gfStageHtml(st);
  else if (st.game === 'song') html = gsStageHtml(st);
  else html = giStageHtml(st);
  el.innerHTML = html;
  Object.entries(keep).forEach(([id, k]) => { const x = document.getElementById(id); if (x) { x.value = k.v; if (k.f) { x.focus(); try { x.setSelectionRange(k.s, k.s); } catch (e) {} } } });
  const slot = document.getElementById('gnCanvasSlot');
  if (slot) { slot.appendChild(gnCanvasWrap()); requestAnimationFrame(() => { gnFitBoard(); gnResize(); }); }
  gnToolsSync();
  gnTick();
}
function gnLobbyHtml(st) {
  const host = gnIsHost(), g = st.game, s = st.settings;
  const cards = Object.keys(GN_GAMES).map(k => `<button type="button" ${host ? `data-act="game" data-v="${k}"` : 'disabled'} class="flex items-start gap-3 rounded-2xl p-4 text-left ring-1 transition ${g === k ? 'bg-purple-500/15 ring-purple-400/50' : 'bg-white/[0.03] ring-white/[0.08] ' + (host ? 'hover:bg-white/[0.06]' : '')}"><span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${g === k ? 'bg-purple-400 text-black' : 'bg-white/10 text-white/80'}"><i class="fa-solid ${GN_GAMES[k].icon}"></i></span><span><span class="block font-medium text-white">${GN_GAMES[k].name}${GN_GAMES[k].isNew ? ' <span class="gnl-new">New</span>' : ''}</span><span class="mt-0.5 block text-[13px] leading-snug text-white/55">${GN_GAMES[k].desc}</span><span class="mt-1 block text-xs text-white/35">${GN_GAMES[k].min > 1 ? GN_GAMES[k].min + '+ players' : '1 or more players'}</span></span></button>`).join('');
  const sel = (k, opts) => host ? `<select onchange="gnSetting('${k}', this.value)" class="rounded-full bg-white/[0.06] px-3 py-2 text-sm text-white ring-1 ring-white/10">${opts.map(([v, l]) => `<option value="${v}" class="bg-[#14141A]" ${String(s[k]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>` : `<span class="rounded-full bg-white/[0.04] px-3 py-2 text-sm text-white/70">${(opts.find(([v]) => String(v) === String(s[k])) || [0, ''])[1]}</span>`;
  const settings = g === 'draw' ? `${sel('rounds', [[2, '2 rounds'], [3, '3 rounds'], [4, '4 rounds'], [5, '5 rounds']])}${sel('drawSec', [[60, '60 s to draw'], [80, '80 s to draw'], [100, '100 s to draw'], [120, '120 s to draw']])}${sel('pool', [['mix', 'Hollywood + Indian'], ['hw', 'Hollywood only'], ['in', 'Indian only']])}`
    : g === 'fib' ? sel('fibRounds', [[3, '3 rounds'], [4, '4 rounds'], [5, '5 rounds'], [6, '6 rounds']])
    : g === 'song' ? `${sel('songCat', [['bw', 'Bollywood (harder)'], ['hw', 'Hollywood / English']])}${sel('songRounds', [[1, '1 song each'], [2, '2 songs each'], [3, '3 songs each'], [5, '5 songs each'], [10, '10 songs each']])}`
    : `${sel('impRounds', [[1, '1 game'], [2, '2 games'], [3, '3 games'], [4, '4 games']])}${sel('impClueSec', [[30, '30 s for clues'], [45, '45 s for clues'], [60, '60 s for clues']])}${sel('impTalkSec', [[45, '45 s to talk'], [60, '60 s to talk'], [90, '90 s to talk'], [120, '120 s to talk']])}`;
  const n = gnHereIds().length, need = GN_GAMES[g].min;
  const start = host ? `<button type="button" onclick="gnStart()" class="w-full rounded-full bg-white py-3 text-sm font-semibold text-black transition active:scale-[.98] disabled:opacity-40 sm:w-auto sm:px-10 sm:hover:bg-white/90" ${n < need ? 'disabled' : ''}>Start ${esc(GN_GAMES[g].name)}</button>${n < need ? `<div class="mt-2 text-sm text-white/50">Waiting for ${need - n} more player${need - n === 1 ? '' : 's'}. Send the link to your friends.</div>` : ''}` : '<div class="rounded-xl bg-white/[0.04] px-4 py-3 text-sm text-white/60"><i class="fa-solid fa-hourglass-half mr-2 text-xs"></i>Waiting for the host to pick a game and start.</div>';
  return `
    <div class="mx-auto max-w-3xl space-y-5">
      <div class="rounded-2xl bg-gradient-to-br from-purple-500/15 to-blue-500/10 p-4 ring-1 ring-white/10 sm:p-5">
        <div class="text-xs uppercase tracking-[0.16em] text-white/50">Invite friends</div>
        <div class="mt-1 flex flex-wrap items-center gap-3"><span class="font-mono text-3xl tracking-[0.2em] text-white">${esc(GN.code)}</span><button type="button" onclick="gnCopy()" class="rounded-full bg-white px-4 py-2 text-sm font-semibold text-black"><i class="fa-solid fa-link mr-1.5 text-xs"></i>Copy link</button><button type="button" onclick="gnWhatsApp()" class="rounded-full px-4 py-2 text-sm text-white ring-1 ring-white/20"><i class="fa-brands fa-whatsapp mr-1.5"></i>WhatsApp</button></div>
      </div>
      <div><h2 class="mb-2 font-display text-xl">${host ? 'Pick a game' : 'Game'}</h2><div class="grid gap-3">${cards}</div></div>
      <div class="flex flex-wrap items-center gap-2">${settings}</div>
      <div>${start}</div>
      <div class="flex items-center gap-2 border-t border-white/10 pt-4 text-sm"><span class="text-white/50">Your name</span><input id="gnRenameInput" data-keep maxlength="16" value="${esc(GN.me ? GN.me.name : '')}" class="w-36 rounded-full bg-white/[0.06] px-3 py-1.5 text-white ring-1 ring-white/10 focus:outline-none focus:ring-white/30"><button type="button" onclick="gnRename()" class="rounded-full px-3 py-1.5 text-white/80 ring-1 ring-white/15 hover:bg-white/10">Save</button></div>
    </div>`;
}
function gnEndHtml(st) {
  const ranked = Object.entries(st.scores || {}).sort((a, b) => b[1] - a[1]);
  const medal = ['🥇', '🥈', '🥉'];
  const rows = ranked.map(([u, v], k) => `<div class="flex items-center gap-3 rounded-xl px-4 py-3 ${k === 0 ? 'bg-amber-400/15 ring-1 ring-amber-300/30' : 'bg-white/[0.04]'}"><span class="w-7 text-center text-xl">${medal[k] || '#' + (k + 1)}</span><span class="flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold text-black" style="background:${gnColorOf(u)}">${esc(gnName(u).slice(0, 1).toUpperCase())}</span><span class="min-w-0 flex-1 truncate font-medium">${esc(gnName(u))}</span><span class="font-semibold tabular-nums">${Number(v) || 0}</span></div>`).join('');
  const host = gnIsHost();
  return `
    <div class="mx-auto max-w-xl space-y-5 text-center">
      <div><div class="text-xs uppercase tracking-[0.16em] text-purple-300/80">${esc(GN_GAMES[st.game].name)} · game over</div><h2 class="mt-1 font-display text-3xl">${ranked.length ? esc(gnName(ranked[0][0])) + ' wins!' : 'Game over'}</h2></div>
      <div class="space-y-2 text-left">${rows}</div>
      ${host ? `<div class="flex flex-col gap-2 sm:flex-row sm:justify-center"><button type="button" onclick="gnStart(GN.st.game)" class="rounded-full bg-white px-8 py-3 text-sm font-semibold text-black">Play again</button><button type="button" onclick="gnToLobby()" class="rounded-full px-8 py-3 text-sm text-white ring-1 ring-white/20">Choose another game</button></div>` : '<div class="text-sm text-white/55">Waiting for the host to start the next game.</div>'}
    </div>`;
}
function gdTopHtml(st) { const d = st.d, me = gnMeId(); return d.drawer === me ? `<span class="text-xs uppercase tracking-wider text-white/50">Draw</span> ${gdMaskHtml(st)}` : gdMaskHtml(st); }
function gdStageHtml(st) {
  const d = st.d, me = gnMeId(); if (!d) return '';
  const drawer = gnName(d.drawer), amDrawer = d.drawer === me, mine = gnMine('d', gdKey(st));
  let top, body;
  if (d.phase === 'choose') {
    top = amDrawer ? '<span class="font-semibold text-white">Your turn! Pick a film to draw</span>' : `<span class="text-white/75"><b class="text-white">${esc(drawer)}</b> is choosing a film…</span>`;
    const choices = mine && mine.choices;
    body = amDrawer ? (choices ? `<div class="grid grid-cols-3 gap-2 sm:gap-4">${choices.map((c, i) => `<button type="button" data-act="pick" data-v="${i}" class="group overflow-hidden rounded-xl bg-white/[0.05] text-left ring-1 ring-white/10 transition active:scale-[.98] sm:hover:ring-white/40">${gnPoster(c, 'aspect-[2/3] w-full')}<span class="block p-2 text-[13px] font-semibold leading-tight sm:text-sm">${esc(c.title)}</span><span class="block px-2 pb-2 text-[11px] text-white/45">${esc(c.year)}</span></button>`).join('')}</div>` : '<div class="py-16 text-center text-white/50">Getting your films…</div>')
      : '<div class="flex aspect-[4/3] items-center justify-center rounded-xl bg-white/[0.04] text-white/50"><i class="fa-solid fa-paintbrush mr-2"></i>Get ready to guess</div>';
  } else {
    top = gdTopHtml(st);
    const n = Object.keys(d.guessed).length;
    const reveal = d.phase === 'reveal' ? `<div class="absolute inset-0 z-10 flex items-center justify-center bg-black/75 p-4"><div class="flex items-center gap-4 text-left">${gnPoster(d.word, 'h-32 w-[86px] sm:h-40 sm:w-[106px]')}<div><div class="text-xs uppercase tracking-[0.16em] text-white/55">The film was</div><div class="font-display text-2xl sm:text-3xl">${esc(d.word ? d.word.title : '')}</div><div class="text-sm text-white/60">${esc(d.word ? d.word.year : '')}</div><div class="mt-2 text-sm ${n ? 'text-green-400' : 'text-rose-300'}">${n ? n + ' guessed it' : 'Nobody guessed it'}</div></div></div></div>` : '';
    body = `<div id="gnBoardBox" class="relative mx-auto w-full max-w-full">${reveal}<div id="gnCanvasSlot"></div></div>${amDrawer && d.phase === 'draw' ? gdToolsHtml() : ''}`;
  }
  return `<div id="gnDrawBox" class="mx-auto flex max-w-[880px] flex-col gap-2">
    <div class="flex items-center justify-center gap-3"><div id="gnWordTop" class="flex min-h-[40px] min-w-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center">${top}</div>${d.phase === 'reveal' ? '' : gnClockHtml()}</div>
    ${body}
    <div id="gnHint" class="text-center text-xs text-white/40 ${!amDrawer && d.phase === 'draw' && d.guessed[me] == null ? '' : 'hidden'}">Type your guess in the chat. Faster guesses score more.</div>
  </div>`;
}
function gfStageHtml(st) {
  const f = st.f, me = gnMeId(); if (!f) return '';
  const film = `<div class="flex items-center gap-4 rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/[0.08] sm:p-4">${gnPoster(f.film, 'h-24 w-16 sm:h-28 sm:w-[76px]')}<div class="min-w-0"><div class="text-xs uppercase tracking-[0.16em] text-white/50">The film</div><div class="font-display text-2xl leading-tight">${esc(f.film.title)}</div><div class="text-sm text-white/55">${esc(f.film.year)}${f.film.genres.length ? ' · ' + esc(f.film.genres.join(' · ')) : ''}</div></div></div>`;
  let body = '';
  const myFib = GN.myFib && GN.myFib.k === gfKey(st) ? GN.myFib.text : null;
  if (f.phase === 'write') {
    body = f.submitted[me] ? `<div class="rounded-2xl bg-green-500/10 p-4 text-sm ring-1 ring-green-400/25"><div class="text-green-300">Your fake plot is in.</div>${myFib ? `<div class="mt-1 text-white/80">“${esc(myFib)}”</div>` : ''}<div class="mt-2 text-white/50">Waiting for the others (${Object.keys(f.submitted).length}/${gnHereIds().length})…</div></div>`
      : `<div class="space-y-2"><div class="text-sm text-white/70">Write a <b class="text-white">fake plot</b> for this film, one sentence that sounds real. Others will try to spot the real one.</div><textarea id="gnFibText" data-keep maxlength="150" rows="3" placeholder="e.g. A retired chef must win one last cooking contest to save his village." class="w-full rounded-2xl bg-white/[0.06] p-4 text-[15px] text-white ring-1 ring-white/10 placeholder:text-white/30 focus:outline-none focus:ring-white/30"></textarea><button type="button" onclick="gfSubmit()" class="w-full rounded-full bg-white py-3 text-sm font-semibold text-black sm:w-auto sm:px-8">Submit my fake plot</button></div>`;
  } else if (f.phase === 'vote') {
    const mineVote = f.votes[me];
    body = `<div class="text-sm text-white/70">Which one is the <b class="text-white">real plot</b>? ${mineVote != null ? '<span class="text-green-300">Vote in. You can still change it.</span>' : ''}</div><div class="grid gap-2">${(f.options || []).map((text, k) => text === myFib ? '' : `<button type="button" data-act="fvote" data-v="${k}" class="rounded-2xl px-4 py-3 text-left text-[15px] leading-snug ring-1 transition ${mineVote === k ? 'bg-purple-500/25 ring-purple-300/60' : 'bg-white/[0.05] ring-white/10 active:scale-[.99] sm:hover:bg-white/[0.09]'}">${esc(text)}</button>`).join('')}</div>`;
  } else {
    body = `<div class="grid gap-2">${(f.result || []).map(o => { const real = o.who === 'real'; const label = real ? 'THE REAL PLOT' : o.who === 'house' ? 'A plot from another film' : 'Fake by ' + esc(gnName(o.who)); return `<div class="rounded-2xl p-4 ring-1 ${real ? 'bg-green-500/15 ring-green-400/40' : 'bg-white/[0.04] ring-white/10'}"><div class="text-[15px] leading-snug">${esc(o.text)}</div><div class="mt-2 flex flex-wrap items-center gap-2 text-xs"><span class="${real ? 'font-semibold text-green-300' : 'text-white/55'}">${label}</span>${o.voters.length ? '<span class="text-white/40">· picked by</span>' + o.voters.map(u => `<span class="rounded-full bg-white/10 px-2 py-0.5">${esc(gnName(u))}</span>`).join('') : '<span class="text-white/35">· nobody picked it</span>'}</div></div>`; }).join('')}</div>`;
  }
  return `<div class="mx-auto max-w-2xl space-y-3">${gnTimeBar()}${film}${body}</div>`;
}
function gfSubmit() {
  const el = document.getElementById('gnFibText'); const t = el ? el.value.replace(/\s+/g, ' ').trim().slice(0, 150) : '';
  if (t.length < 3) { showToast('Write a short fake plot first'); return; }
  GN.myFib = { k: gfKey(GN.st), text: t }; gnDo('fib', { text: t });
}
function giStageHtml(st) {
  const i = st.i, me = gnMeId(); if (!i) return '';
  const alive = i.alive || [], out = i.out || [], iAmIn = alive.includes(me), phase = i.phase;
  const mine = gnMine('i', giKey(st)), myFilm = mine && mine.film;
  const nm = u => esc(gnName(u));
  const dot = u => `<span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-black" style="background:${gnColorOf(u)}">${esc(gnName(u).slice(0, 1).toUpperCase())}</span>`;
  const chip = (u, ok) => `<span class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ring-1 ${ok ? 'bg-green-500/15 text-green-200 ring-green-400/30' : 'bg-white/[0.04] text-white/55 ring-white/10'}"><i class="fa-solid ${ok ? 'fa-check' : 'fa-ellipsis'} text-[10px]"></i>${nm(u)}</span>`;
  const card = (f, label, cls) => f ? `<div class="flex items-center gap-3 rounded-2xl p-3 ring-1 ${cls || 'bg-white/[0.04] ring-white/[0.08]'}">${gnPoster(f, 'h-20 w-14')}<div class="min-w-0"><div class="text-xs uppercase tracking-[0.14em] text-white/50">${label}</div><div class="font-display text-xl leading-tight">${esc(f.title)}</div><div class="text-xs text-white/50">${esc(f.year)}</div></div></div>` : `<div class="rounded-2xl bg-white/[0.04] p-4 text-sm text-white/50">${label}: getting your film…</div>`;
  const panel = inner => `<div class="rounded-2xl bg-white/[0.03] p-4 ring-1 ring-white/[0.06]">${inner}</div>`;
  // every clue so far, grouped by cycle; players who were voted out are struck through
  const board = () => {
    if (!(i.clues || []).length) return '';
    const cycles = [...new Set(i.clues.map(c => c.c))];
    return panel(`<div class="mb-1 text-xs uppercase tracking-[0.14em] text-white/50">Clues</div>${cycles.map(cy => `${cycles.length > 1 ? `<div class="mt-3 text-xs text-white/40">Cycle ${cy}</div>` : ''}<div class="mt-1 space-y-1.5">${i.clues.filter(c => c.c === cy).map(c => `<div class="flex items-center gap-2 text-sm">${dot(c.u)}<span class="w-24 shrink-0 truncate text-white/60 ${out.includes(c.u) ? 'line-through' : ''}">${nm(c.u)}</span><span class="${c.miss ? 'text-white/35' : 'font-medium text-white'}">${esc(c.text)}</span></div>`).join('')}</div>`).join('')}`);
  };
  const spectate = !iAmIn && phase !== 'reveal' ? `<div class="rounded-xl bg-white/[0.05] px-4 py-3 text-center text-sm text-white/65"><i class="fa-solid fa-ghost mr-2"></i>${out.includes(me) ? 'You were voted out. Keep watching: you cannot talk or vote.' : 'This game has already started. You will play the next one.'}</div>` : '';
  let body = '';
  if (phase === 'clue') {
    const done = !!i.submitted[me];
    body = panel(`<div class="mb-2 text-sm text-white/70"><b class="text-white">Get your clue ready.</b> One word or a short hint about your film, without words from its title. Everyone writes at the same time, and all clues show together. Don't make it too obvious!</div>${iAmIn ? `<div class="flex gap-2"><input id="gnClueInput" data-keep maxlength="30" placeholder="One word or a short hint" class="min-w-0 flex-1 rounded-full bg-white/[0.06] px-4 py-3 text-[15px] text-white ring-1 ring-white/10 placeholder:text-white/30 focus:outline-none focus:ring-white/30" onkeydown="if(event.key==='Enter')giSubmitClue()"><button type="button" onclick="giSubmitClue()" class="rounded-full bg-white px-5 text-sm font-semibold text-black">${done ? 'Change' : 'Lock in'}</button></div>${done ? '<div class="mt-2 text-sm text-green-300"><i class="fa-solid fa-check mr-1"></i>Clue locked in. You can still change it until the time is up.</div>' : ''}` : ''}<div class="mt-3 flex flex-wrap gap-2">${alive.map(u => chip(u, !!i.submitted[u])).join('')}</div>`) + (i.cycle > 1 ? board() : '');
  } else if (phase === 'discuss') {
    const n = alive.filter(u => i.ready[u]).length, mineReady = !!i.ready[me];
    body = board() + panel(`<div class="text-sm text-white/70"><b class="text-white">Who is the impostor?</b> Talk it over in the chat. Whose clue does not fit your film?</div>${iAmIn ? `<button type="button" data-act="iready" ${mineReady ? 'disabled' : ''} class="mt-3 w-full rounded-full bg-white py-2.5 text-sm font-semibold text-black transition active:scale-[.98] disabled:opacity-50 sm:w-auto sm:px-8">${mineReady ? 'Waiting for the others…' : 'I am ready to vote'}</button>` : ''}<div class="mt-2 text-xs text-white/45">${n} of ${alive.length} ready. Voting starts when everyone is ready or the time is up.</div>`);
  } else if (phase === 'vote') {
    const mineVote = i.votes[me], voted = mineVote != null, canVote = iAmIn && !voted;
    const btn = u => `<button type="button" data-act="ivote" data-v="${u}" ${canVote ? '' : 'disabled'} class="flex items-center gap-2 rounded-2xl px-3 py-3 text-left ring-1 transition ${mineVote === u ? 'bg-rose-500/25 ring-rose-300/60' : 'bg-white/[0.05] ring-white/10'} ${canVote ? 'active:scale-[.98]' : ''}">${dot(u)}<span class="min-w-0 flex-1 truncate text-sm font-medium">${nm(u)}</span>${i.votes[u] != null ? '<i class="fa-solid fa-check text-xs text-green-400" title="Has voted"></i>' : ''}</button>`;
    const seeVotes = voted || !iAmIn;    // you see who voted for whom once you have voted yourself (spectators watch live)
    const list = seeVotes ? alive.filter(u => i.votes[u] != null).map(u => `<div class="flex items-center gap-2 text-sm">${dot(u)}<span class="truncate">${nm(u)}</span><i class="fa-solid fa-arrow-right text-[10px] text-white/40"></i><span class="truncate font-medium ${i.votes[u] === 'skip' ? 'text-white/55' : 'text-rose-200'}">${i.votes[u] === 'skip' ? 'Skip' : nm(i.votes[u])}</span></div>`).join('') : '';
    body = board() + `<div class="text-sm text-white/70">Vote for the <b class="text-white">impostor</b>. ${voted ? '<span class="text-green-300">Your vote is in.</span>' : 'You cannot change your vote.'}</div><div class="grid grid-cols-2 gap-2 sm:grid-cols-3">${alive.filter(u => u !== me).map(btn).join('')}<button type="button" data-act="ivote" data-v="skip" ${canVote ? '' : 'disabled'} class="flex items-center justify-center gap-2 rounded-2xl px-3 py-3 text-sm ring-1 transition ${mineVote === 'skip' ? 'bg-white/20 ring-white/50' : 'bg-white/[0.03] ring-white/10 text-white/70'}"><i class="fa-solid fa-forward text-xs"></i>Skip vote</button></div>`
      + panel(`<div class="mb-2 text-xs uppercase tracking-[0.14em] text-white/50">Votes · ${alive.filter(u => i.votes[u] != null).length} of ${alive.length} in</div><div class="mb-2 flex flex-wrap gap-2">${alive.map(u => chip(u, i.votes[u] != null)).join('')}</div>${seeVotes ? (list ? `<div class="space-y-1.5 border-t border-white/10 pt-3">${list}</div>` : '') : '<div class="text-xs text-white/45">Cast your vote to see who voted for whom.</div>'}`);
  } else if (phase === 'result') {
    const e = i.ejected, voters = i.voters || [], tally = i.tally || {};
    const head = e ? (e.imp ? `<div class="rounded-2xl bg-green-500/15 p-5 text-center ring-1 ring-green-400/30"><div class="font-display text-2xl">${nm(e.u)} was the Impostor!</div><div class="mt-1 text-sm text-white/65">The crew found them.</div></div>`
        : `<div class="rounded-2xl bg-rose-500/15 p-5 text-center ring-1 ring-rose-400/30"><div class="font-display text-2xl">${nm(e.u)} was not the Impostor.</div><div class="mt-1 text-sm text-white/65">${alive.length} players are left. The impostor is still among you.</div></div>`)
      : `<div class="rounded-2xl bg-white/[0.05] p-5 text-center ring-1 ring-white/10"><div class="font-display text-2xl">No one was ejected.</div><div class="mt-1 text-sm text-white/65">The vote was tied or skipped.</div></div>`;
    const rows = voters.map(u => `<div class="flex items-center gap-2 text-sm">${dot(u)}<span class="truncate">${nm(u)}</span><i class="fa-solid fa-arrow-right text-[10px] text-white/40"></i><span class="truncate font-medium ${!i.votes[u] || i.votes[u] === 'skip' ? 'text-white/55' : 'text-rose-200'}">${!i.votes[u] ? 'Did not vote' : i.votes[u] === 'skip' ? 'Skip' : nm(i.votes[u])}</span></div>`).join('');
    const counts = Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([u, c]) => `${nm(u)}: ${c}`).join(' · ');
    body = head + panel(`<div class="mb-2 text-xs uppercase tracking-[0.14em] text-white/50">The votes</div><div class="space-y-1.5">${rows}</div><div class="mt-3 border-t border-white/10 pt-2 text-xs text-white/55">${counts || 'No votes for anyone'}${i.skips ? ` · Skipped: ${i.skips}` : ''}</div>`);
  } else if (phase === 'guess') {
    body = me === i.imp ? `<div class="rounded-2xl bg-rose-500/15 p-4 ring-1 ring-rose-400/30"><div class="font-semibold text-rose-200">You were caught: you are the impostor!</div><div class="mt-1 text-sm text-white/70">Last chance: which film did everyone else have? Guess right for 150 points.</div></div><div class="grid grid-cols-2 gap-2 sm:grid-cols-4">${(i.guessOpts || []).map(o => `<button type="button" data-act="iguess" data-v="${esc(o.id)}" class="overflow-hidden rounded-xl bg-white/[0.05] text-left ring-1 ring-white/10 active:scale-[.98]">${gnPoster(o, 'aspect-[2/3] w-full')}<span class="block p-2 text-[13px] font-semibold leading-tight">${esc(o.title)}</span></button>`).join('')}</div>`
      : `<div class="rounded-2xl bg-white/[0.04] p-5 text-center"><div class="font-display text-2xl">${nm(i.imp)} was the impostor!</div><div class="mt-1 text-sm text-white/60">They get one guess at your film for bonus points…</div></div>`;
  } else {
    const r = i.result;
    if (!r) body = '<div class="rounded-2xl bg-white/[0.04] p-5 text-center text-white/60">Game over.</div>';
    else {
      const crew = r.won === 'crew', left = r.won === 'left';
      const head = left ? 'The impostor left' : crew ? 'The crew wins!' : 'The impostor wins!';
      const sub = left ? 'Nobody scores this game.' : crew ? (r.guessed ? 'They were caught, but still guessed the film! +150' : r.guessMade ? 'They were caught and guessed the wrong film.' : 'They were caught.') : `${esc(r.why)} +300 for the impostor.`;
      body = `<div class="rounded-2xl p-4 text-center ring-1 ${crew ? 'bg-green-500/15 ring-green-400/30' : 'bg-rose-500/15 ring-rose-400/30'}"><div class="text-xs uppercase tracking-[0.16em] text-white/55">${head}</div><div class="mt-1 font-display text-2xl">${nm(r.imp)} was the impostor</div><div class="mt-1 text-sm text-white/65">${sub}</div></div>
        <div class="grid gap-2 sm:grid-cols-2">${card(r.A, 'Everyone else had')}${card(r.B, 'The impostor had', 'bg-rose-500/10 ring-rose-400/25')}</div>${board()}`;
    }
  }
  const showCard = phase !== 'reveal' && (phase !== 'guess' || me !== i.imp);
  const label = { clue: 'Write your clue', discuss: 'Discuss', vote: 'Vote', result: 'Result', guess: 'Last guess', reveal: 'Game over' }[phase] || '';
  return `<div class="mx-auto max-w-2xl space-y-3">${gnTimeBar()}<div class="text-center text-xs uppercase tracking-[0.16em] text-white/45">${phase === 'reveal' ? 'Game over' : `Cycle ${i.cycle || 1}/${GI_MAX_CYCLES} · ${label}`}</div>${spectate}${showCard && iAmIn ? card(myFilm, 'Your film', 'bg-gradient-to-br from-purple-500/15 to-blue-500/10 ring-white/10') : ''}${phase === 'clue' && iAmIn ? '<div class="text-center text-xs text-white/40">One of you has a different film, and nobody knows who. Maybe it is you!</div>' : ''}${body}</div>`;
}
function giSubmitClue() { const el = document.getElementById('gnClueInput'); const t = el ? el.value.trim() : ''; if (!t) return; gnDo('clue', { text: t }); }

// ---------- chat
// Who's the Impostor?: nobody talks while the clues are written, and players who were voted out (or joined late) can watch but not talk
function gnImpMuted(u) {
  const st = GN.st;
  if (st && st.phase === 'play' && st.game === 'song' && st.s && st.s.phase === 'listen') return true;   // Guess the Song: the chat is quiet while a clip is playing, nobody can call out the answer
  if (!st || st.phase !== 'play' || st.game !== 'imp' || !st.i || st.i.phase === 'reveal') return false;
  return st.i.phase === 'clue' || !(st.i.alive || []).includes(u);
}
function gnRenderChatInput() {
  const el = document.getElementById('gnChatInput'); if (!el) return;
  const st = GN.st, d = st && st.phase === 'play' && st.game === 'draw' ? st.d : null, me = gnMeId();
  const drawing = d && d.phase === 'draw' && d.drawer === me;
  const muted = gnImpMuted(me);
  el.disabled = !!drawing || muted;
  // Guess the Song needs the room for the record and the four options: on a phone the chat shrinks to a thin strip
  const songOn = !!(st && st.phase === 'play' && st.game === 'song');
  const box0 = document.getElementById('gnChatBox'); if (box0) box0.classList.toggle('gn-chat-song', songOn);
  if (muted && st.game === 'song') { el.placeholder = 'Chat opens when the song is revealed'; return; }
  if (muted) { el.placeholder = st.i.phase === 'clue' && (st.i.alive || []).includes(me) ? 'Chat opens when the talking starts' : 'You can watch, but not talk, for now'; return; }
  const box = document.getElementById('gnChatBox'); if (box) { box.classList.toggle('h-[30vh]', !drawing); box.classList.toggle('h-[18vh]', !!drawing); }
  el.placeholder = drawing ? 'You are drawing: no typing the answer!' : d && d.phase === 'draw' && d.guessed[me] == null ? 'Type your guess here…' : 'Chat with the room';
}
function gnSubmitChat(e) {
  e.preventDefault();
  const el = document.getElementById('gnChatInput'); const t = el.value.trim().slice(0, 80); if (!t || !GN.ch) return;
  const now = Date.now(); if (GN.lastChat && now - GN.lastChat < 400) return; GN.lastChat = now;
  el.value = '';
  const st = GN.st;
  if (gnImpMuted(gnMeId())) { el.value = t; return; }
  if (st && st.phase === 'play' && st.game === 'draw') gnSend({ t: 'guess', text: t });   // the host checks guesses and shows the wrong ones
  else gnSend({ t: 'chat', text: t });
}
function gnFeedAdd(m) { if (m.k === 'ok') gnSound('correct'); GN.feed.push(m); if (GN.feed.length > 150) GN.feed.shift(); const el = document.getElementById('gnFeed'); if (!el) return; el.insertAdjacentHTML('beforeend', gnFeedLine(m)); el.scrollTop = el.scrollHeight; }
function gnFeedRender() { const el = document.getElementById('gnFeed'); if (!el) return; el.innerHTML = GN.feed.map(gnFeedLine).join(''); el.scrollTop = el.scrollHeight; }
function gnFeedLine(m) {
  if (m.k === 'sys') return `<div class="text-[13px] italic text-white/45">${esc(m.text)}</div>`;
  if (m.k === 'ok') return `<div class="rounded-md bg-green-500/15 px-2 py-1 text-[13px] font-medium text-green-300">${esc(m.text)}</div>`;
  if (m.k === 'close') return `<div class="rounded-md bg-amber-400/15 px-2 py-1 text-[13px] text-amber-200">${esc(m.text)}</div>`;
  return `<div class="${m.k === 'gchat' ? 'text-green-200/80' : ''}"><b style="color:${gnColorOf(m.u)}">${esc(gnName(m.u))}:</b> <span class="text-white/85">${esc(m.text)}</span></div>`;
}
function gnCopy() { try { navigator.clipboard.writeText(gnLink()); showToast('Invite link copied'); } catch (e) { prompt('Copy this link', gnLink()); } }
function gnWhatsApp() { window.open('https://wa.me/?text=' + encodeURIComponent(`Join my WatchVibe game night! Room ${GN.code}: ${gnLink()}`), '_blank', 'noopener'); }

// ================= GUESS THE SONG =================
// A player hears a clip and picks the song name from four options. Points drop the longer they take (100, 60, 30).
// Players take turns: only the player whose turn it is can answer, everybody else hears the clip and watches (and the chat is quiet until the reveal).
// Solo is the same game in a room of one. The right answer stays on the host's device until the reveal.
// Clips are Apple (iTunes) 30-second previews, loaded by the host; every device plays the same clip at the same moment.
// Bollywood is harder: shorter clips, a more muffled sound at first, and wrong options from the same singer, film or years.
const GS_PTS = [100, 60, 30], GS_ANS_SEC = 12, GS_REVEAL_SEC = 8, GS_PREP_SEC = 7, GS_GRACE = 0.5, GS_LAG = 2;
const GS_AUDIO_RE = /^https:\/\/audio-ssl\.itunes\.apple\.com\/[A-Za-z0-9_\-\/.%]+$/;
const GS_ART_RE = /^https:\/\/[a-z0-9-]+\.mzstatic\.com\/[A-Za-z0-9_\-\/.%]+$/i;
const GS_BAD = /remix|karaoke|instrumental|\blive\b|cover|version|mashup|lofi|lo-fi|slowed|reverb|tribute|acoustic|sped up|8d|edit\b|reprise|unplugged/i;
const GS_CFG = {
  bw: { name: 'Bollywood', country: 'IN', genre: /bollywood|soundtrack|hindi|indian|filmi/i, levels: [3, 5, 8], muffle: [350, 900, 22000],
    terms: ['arijit singh', 'shreya ghoshal', 'a r rahman', 'kk', 'sonu nigam', 'atif aslam', 'neha kakkar', 'badshah', 'pritam', 'jubin nautiyal', 'lata mangeshkar', 'kishore kumar', 'sunidhi chauhan', 'armaan malik', 'vishal mishra', 'mohit chauhan', 'honey singh', 'diljit dosanjh', 'darshan raval', 'udit narayan', 'alka yagnik', 'mohammed rafi', 'asha bhosle', 'sachet tandon'] },
  hw: { name: 'Hollywood / English', country: 'US', genre: /./, levels: [3, 6, 10], muffle: [1100, 2800, 22000],
    terms: ['taylor swift', 'ed sheeran', 'the weeknd', 'coldplay', 'queen', 'michael jackson', 'adele', 'billie eilish', 'dua lipa', 'eminem', 'the beatles', 'bruno mars', 'imagine dragons', 'rihanna', 'justin bieber', 'maroon 5', 'harry styles', 'lady gaga', 'post malone', 'linkin park'] }
};
const GS = { a: null, ac: null, filt: null, gain: null, src: '', mode: '', stage: -1, pick: null, blocked: false, ended: false, vol: 0.8, preMute: 0.8, drag: false };
try { const sv = parseFloat(localStorage.getItem('wv_song_vol')); if (sv >= 0 && sv <= 1) GS.vol = sv; } catch (e) {}
try { if (localStorage.getItem('wv_song_seen')) document.querySelectorAll('.nav-new').forEach(x => x.remove()); } catch (e) {}   // the "New" tag on the Games button goes once Game night has been opened
document.addEventListener('pointerup', () => { GS.drag = false; });
document.addEventListener('pointercancel', () => { GS.drag = false; });

// ---- sound on this device
function gsUnlock() {
  try {
    if (!GS.a) { const a = new Audio(); a.crossOrigin = 'anonymous'; a.preload = 'auto'; GS.a = a; }
    if (!GS.ac && !GS.acFail) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        const ac = new AC(), f = ac.createBiquadFilter(), g = ac.createGain();
        f.type = 'lowpass'; f.Q.value = 0.7; f.frequency.value = 22000; g.gain.value = GS.vol;
        ac.createMediaElementSource(GS.a).connect(f); f.connect(g); g.connect(ac.destination);
        GS.ac = ac; GS.filt = f; GS.gain = g;
      } else GS.acFail = true;
    }
    if (GS.ac && GS.ac.state === 'suspended') GS.ac.resume();
  } catch (e) { GS.acFail = true; GS.ac = null; GS.filt = null; GS.gain = null; }
}
function gsApplyVol() {
  try { if (GS.gain) GS.gain.gain.value = GS.vol; else if (GS.a) GS.a.volume = GS.vol; } catch (e) {}
  try { localStorage.setItem('wv_song_vol', String(GS.vol)); } catch (e) {}
  const r = document.querySelector('[data-svol]'); if (r && Number(r.value) !== Math.round(GS.vol * 100)) r.value = String(Math.round(GS.vol * 100));
  const t = document.getElementById('sgVolTxt'); if (t) t.textContent = Math.round(GS.vol * 100) + '%';
  const b = document.getElementById('sgVolBtn'); if (b) b.innerHTML = gsVolIcon();
}
const gsVolIcon = () => `<i class="fa-solid ${GS.vol === 0 ? 'fa-volume-xmark' : GS.vol < 0.4 ? 'fa-volume-low' : 'fa-volume-high'}" aria-hidden="true"></i>`;
function gsInput(e) { const t = e.target; if (t && t.dataset && t.dataset.svol != null) { GS.vol = Math.min(1, Math.max(0, Number(t.value) / 100)); if (GS.vol > 0) GS.preMute = GS.vol; gsApplyVol(); } }
function gsMute() { if (GS.vol > 0) { GS.preMute = GS.vol; GS.vol = 0; } else GS.vol = GS.preMute || 0.8; gsApplyVol(); }
function gsMuffle(stage) {
  const st = GN.st, s = st && st.s; if (!GS.filt || !GS.ac || !s) return;
  const f = (GS_CFG[s.cat] || GS_CFG.bw).muffle[stage];
  try { GS.filt.frequency.cancelScheduledValues(GS.ac.currentTime); if (stage > 0) GS.filt.frequency.setTargetAtTime(f, GS.ac.currentTime, 0.25); else GS.filt.frequency.value = f; } catch (e) {}
}
function gsHalt() { try { if (GS.a) GS.a.pause(); } catch (e) {} }
const gsElapsed = st => Math.max(0, ((st.dur || 0) - (st.deadline ? st.deadline - Date.now() : 0)) / 1000);
const gsStageOf = (s, el) => { const L = (GS_CFG[s.cat] || GS_CFG.bw).levels; return el < L[0] ? 0 : el < L[1] ? 1 : 2; };

// every device loads the clip while the host waits for the player whose turn it is to say "ready"
function gsLoadClip(s) {
  const a = GS.a; if (!a || !s.url) return;
  const mode = GS.mode = 'prep:' + s.token + ':' + s.turn, turn = s.turn;
  gsHalt(); GS.src = s.url; a.src = s.url; a.load();
  const ready = () => { const st = GN.st; if (GS.mode === mode && st && st.s && st.s.turn === turn && st.s.guesser === gnMeId() && st.s.phase === 'prep') gnDo('sready', { turn }); };
  if (a.readyState >= 1) ready(); else a.addEventListener('loadedmetadata', ready, { once: true });
}
function gsPlay(s, open) {
  const a = GS.a; if (!a || !s.url) return;
  const st = GN.st, mode = GS.mode;
  gsHalt(); GS.blocked = false; GS.ended = false; GS.stage = -1;
  const go = () => {
    if (GS.mode !== mode) return;
    const el = open ? 0 : gsElapsed(st);
    try { a.currentTime = Math.max(0, Math.min(s.off + el, (a.duration || 30) - 1)); } catch (e) {}
    gsMuffle(open ? 2 : gsStageOf(s, el));
    const p = a.play(); if (p && p.catch) p.catch(() => { GS.blocked = true; gsFrame(); });
  };
  if (GS.src !== s.url) { GS.src = s.url; a.src = s.url; a.load(); a.addEventListener('loadedmetadata', go, { once: true }); }
  else if (a.readyState >= 1) go(); else a.addEventListener('loadedmetadata', go, { once: true });
}
function gsTap() { const st = GN.st; gsUnlock(); if (st && st.s && (st.s.phase === 'listen' || st.s.phase === 'reveal')) gsPlay(st.s, st.s.phase === 'reveal'); }
// keeps this device's sound in step with the host's state (called whenever the game state changes)
function gsSync() {
  const st = GN.st, s = st && st.phase === 'play' && st.game === 'song' ? st.s : null;
  if (!s) { if (GS.mode) { gsHalt(); GS.mode = ''; GS.src = ''; } return; }
  gsUnlock(); gsApplyVol();
  const id = s.token + ':' + s.turn;
  if (s.phase === 'prep') { if (GS.mode !== 'prep:' + id) gsLoadClip(s); }
  else if (s.phase === 'listen') { if (GS.mode !== 'listen:' + id) { GS.mode = 'listen:' + id; gsPlay(s, false); } }
  else if (s.phase === 'reveal') { if (GS.mode !== 'reveal:' + id) { GS.mode = 'reveal:' + id; gsPlay(s, true); } }
  else if (GS.mode) { gsHalt(); GS.mode = ''; }
}
// runs four times a second: the record, the meter and the points on screen follow the clock
function gsFrame() {
  const st = GN.st, s = st && st.phase === 'play' && st.game === 'song' ? st.s : null; if (!s || !document.getElementById('sgDeck')) return;
  const cfg = GS_CFG[s.cat] || GS_CFG.bw, a = GS.a, me = gnMeId();
  let el = 0, stage = 0, playing = false;
  if (s.phase === 'listen') {
    el = gsElapsed(st); stage = gsStageOf(s, el); playing = el < cfg.levels[2] && !GS.blocked && !!a && !a.paused;
    if (a && el >= cfg.levels[2] && !GS.ended) { GS.ended = true; try { a.pause(); } catch (e) {} playing = false; }
    else if (playing && stage !== GS.stage) { GS.stage = stage; gsMuffle(stage); }
  } else if (s.phase === 'reveal') {
    if (a && !a.paused && a.currentTime >= s.off + 8) { try { a.pause(); } catch (e) {} }
    playing = !!a && !a.paused && !GS.blocked;
  }
  const disc = document.getElementById('sgDisc'); if (disc) disc.classList.toggle('spin', playing);
  const m = document.getElementById('sgMeter'); if (m) m.style.width = (s.phase === 'listen' ? Math.min(100, el / cfg.levels[2] * 100) : s.phase === 'reveal' ? 100 : 0) + '%';
  document.querySelectorAll('.sg-st').forEach((c, k) => c.classList.toggle('on', s.phase === 'listen' && k === stage));
  const w = document.getElementById('sgWorth');
  if (w && s.phase === 'listen') { const t = (s.guesser === me ? 'Right now a correct answer is worth ' : 'A correct answer is worth ') + GS_PTS[stage] + ' pts'; if (w.textContent !== t) w.textContent = t; }
  const tap = document.getElementById('sgTap'); if (tap) tap.classList.toggle('hidden', !GS.blocked);
}
function gsPick(i) {
  const st = GN.st, s = st && st.s; if (!s || s.phase !== 'listen' || s.guesser !== gnMeId() || s.answer >= 0) return;
  const id = s.token + ':' + s.turn; if (GS.pick && GS.pick.id === id) return;
  // "el" is the time this player's own screen showed when they tapped (what they see is what they get); the host checks it against its own clock
  GS.pick = { id, i }; gnDo('sans', { i, turn: s.turn, el: Math.round(gsElapsed(st) * 1000) }); gnRenderStage(true);
}

// ---- host: the game
async function gsFetchTerm(cat, term) {
  const c = GS_CFG[cat], ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch('https://itunes.apple.com/search?media=music&entity=song&limit=40&country=' + c.country + '&term=' + encodeURIComponent(term), { signal: ctl.signal });
    const j = await r.json(); return j.results || [];
  } catch (e) { return []; } finally { clearTimeout(to); }
}
async function gsFetchPool(cat) {
  const c = GS_CFG[cat], lists = await Promise.all(gnShuffle(c.terms).slice(0, 10).map(t => gsFetchTerm(cat, t)));
  const seen = {}, out = [], clean = s => String(s).replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').replace(/\s+-\s+.*$/, '').replace(/\s+/g, ' ').trim();
  lists.forEach(l => l.forEach(r => {
    if (!r || !GS_AUDIO_RE.test(String(r.previewUrl || '')) || !r.trackName) return;
    if (GS_BAD.test(r.trackName) || GS_BAD.test(r.collectionName || '')) return;
    if (!c.genre.test(r.primaryGenreName || '')) return;
    if (cat === 'hw' && /bollywood|hindi|indian|soundtrack/i.test(r.primaryGenreName || '')) return;
    const title = clean(r.trackName); if (title.length < 2 || title.length > 40) return;
    const k = gnNorm(title); if (!k || seen[k]) return; seen[k] = 1;
    const art = String(r.artworkUrl100 || '').replace('100x100', '300x300');
    out.push({ title, artist: String(r.artistName || '').slice(0, 80), akey: gnNorm(String(r.artistName || '').split(/,|&| feat| ft\.?/i)[0]), album: gnNorm(r.collectionName || ''), year: Number(String(r.releaseDate || '').slice(0, 4)) || 0, art: GS_ART_RE.test(art) ? art : '', url: r.previewUrl });
  }));
  return out;
}
// wrong options that sound close: the same singer, the same film or album, the same years (stronger for Bollywood)
function gsSimilar(s, x, hard) {
  let sc = 0;
  if (s.akey && s.akey === x.akey) sc += hard ? 4 : 2;
  if (s.album && s.album === x.album) sc += hard ? 3 : 1;
  if (s.year && x.year && Math.abs(s.year - x.year) <= 2) sc += hard ? 2 : 1;
  return sc + Math.random() * (hard ? 2 : 4);
}
function gsBuildTurns(pool, cat, count) {
  const hard = cat === 'bw', songs = gnShuffle(pool), turns = [];
  for (let i = 0; i < count && i < songs.length; i++) {
    const s = songs[i];
    const others = pool.filter(x => x !== s && gnNorm(x.title) !== gnNorm(s.title)).map(x => ({ x, sc: gsSimilar(s, x, hard) })).sort((a, b) => b.sc - a.sc).slice(0, 3).map(o => o.x);
    if (others.length < 3) break;
    const opts = gnShuffle([s].concat(others));
    turns.push({ song: s, opts, correct: opts.indexOf(s), off: 4 + Math.random() * 10 });
  }
  return turns;
}
const gsToken = () => 1 + gnRandSecure(1e9);
function gsInit(st) {
  const order = gnHereIds().slice(0, GN_MAX), token = gsToken();
  st.s = { phase: 'load', order, turn: -1, total: order.length * st.settings.songRounds, round: 1, guesser: '', cat: st.settings.songCat, opts: [], url: '', off: 0, answer: -1, gain: 0, stage: 0, correct: null, token };
  gnDeadline(st, 25); gsLoad(token, st.s.cat, st.s.total, 0);
}
function gsRestart(st) {
  const s = st.s; if (!s) return;
  const base = Math.max(0, s.turn), token = gsToken();
  s.turn = base - 1; s.phase = 'load'; s.token = token; s.correct = null; s.answer = -1; gnDeadline(st, 25);
  gsLoad(token, s.cat, Math.max(1, s.total - base), base);
}
async function gsLoad(token, cat, count, base) {
  let turns = [];
  try { turns = gsBuildTurns(await gsFetchPool(cat), cat, count); } catch (e) {}
  const st = GN.st; if (!gnIsHost() || !st || st.game !== 'song' || !st.s || st.s.token !== token) return;
  if (turns.length < Math.min(2, count)) { gnBroadcastSys('Could not load songs right now. Check the connection and try again.'); gnUpdate(x => { x.phase = 'lobby'; delete x.s; x.deadline = null; }); return; }
  const all = new Array(base).concat(turns);
  GN.sec = GN.sec || {}; GN.sec.song = { token, turns: all, cur: null, t0: 0 };
  gnUpdate(x => { x.s.total = Math.min(x.s.total, all.length); gsNext(x); });
}
function gsNext(st) {
  const s = st.s, sec = GN.sec && GN.sec.song; if (!s || !sec) return;
  for (let tries = 0; tries <= s.order.length; tries++) {
    s.turn++;
    if (s.turn >= s.total) { gnEnd(st); return; }
    const g = s.order[s.turn % s.order.length];
    if (s.order.length === 1 || gnHere(g)) { s.guesser = g; break; }
  }
  const cur = sec.turns[s.turn]; if (!cur) { gnEnd(st); return; }
  sec.cur = cur; s.round = Math.floor(s.turn / s.order.length) + 1;
  s.phase = 'prep'; s.url = cur.song.url; s.off = Math.round(cur.off * 10) / 10; s.opts = cur.opts.map(o => o.title); s.answer = -1; s.gain = 0; s.stage = 0; s.correct = null;
  gnDeadline(st, GS_PREP_SEC);
}
function gsListen(st) {
  const s = st.s, sec = GN.sec && GN.sec.song; if (!s || !sec || s.phase !== 'prep') return;
  s.phase = 'listen'; sec.t0 = Date.now();
  gnDeadline(st, (GS_CFG[s.cat] || GS_CFG.bw).levels[2] + GS_ANS_SEC);
}
function gsReady(u) { const st = GN.st, s = st && st.s; if (s && s.phase === 'prep' && u === s.guesser) gnUpdate(x => gsListen(x)); }
// Time for the points: the guesser's own clock (what their screen showed) is trusted, but never less than the host's clock minus GS_LAG
// seconds, so a slow connection is not punished, and nobody can claim to have answered earlier than the network could explain.
function gsAnswerTime(hostEl, rep) {
  if (!isFinite(rep) || rep < 0) return Math.max(0, hostEl - GS_GRACE);   // no report (an old page): the host's clock minus a little
  return Math.max(0, Math.max(Math.min(rep, hostEl), hostEl - GS_LAG));
}
function gsAnswer(u, i, repMs) {
  const st = GN.st, s = st && st.s, sec = GN.sec && GN.sec.song;
  if (!s || !sec || !sec.cur || s.phase !== 'listen' || u !== s.guesser || !(i >= 0 && i <= 3) || s.answer >= 0) return;
  const hostEl = (Date.now() - sec.t0) / 1000, el = gsAnswerTime(hostEl, repMs == null ? NaN : Number(repMs) / 1000), stage = gsStageOf(s, el), ok = i === sec.cur.correct;
  gnUpdate(x => gsReveal(x, i, ok ? GS_PTS[stage] : 0, stage));
}
function gsReveal(st, i, gain, stage) {
  const s = st.s, sec = GN.sec && GN.sec.song, cur = sec && sec.cur; if (!s || !cur) return;
  s.phase = 'reveal'; s.answer = i; s.gain = gain; s.stage = stage;
  s.correct = { i: cur.correct, title: cur.song.title, artist: cur.song.artist, art: cur.song.art };
  if (gain && s.guesser) gnAddScore(st, s.guesser, gain);
  gnDeadline(st, GS_REVEAL_SEC);
}
function gsTick(st) {
  const s = st.s; if (!s) return;
  if (s.phase === 'load') { if (Date.now() > st.deadline) { gnBroadcastSys('Could not load songs. Check the connection and try again.'); gnUpdate(x => { x.phase = 'lobby'; delete x.s; x.deadline = null; }); } return; }
  const sec = GN.sec && GN.sec.song;
  if (!sec || sec.token !== s.token) { gnUpdate(x => gsRestart(x)); return; }
  if (s.phase !== 'reveal' && s.order.length > 1 && !gnHere(s.guesser)) { gnUpdate(x => gsReveal(x, -1, 0, 0)); return; }
  if (Date.now() <= st.deadline) return;
  if (s.phase === 'prep') gnUpdate(x => gsListen(x));
  else if (s.phase === 'listen') gnUpdate(x => gsReveal(x, -1, 0, 0));
  else if (s.phase === 'reveal') gnUpdate(x => gsNext(x));
}

// ---- the screen
function gsStageHtml(st) {
  const s = st.s, me = gnMeId(); if (!s) return '';
  if (s.phase === 'load') return '<div class="sg"><div class="sg-load"><span class="sg-spin" aria-hidden="true"></span><div class="sg-eyebrow">Getting ready</div><div class="sg-name">Finding songs…</div></div></div>';
  const cfg = GS_CFG[s.cat] || GS_CFG.bw, mine = s.guesser === me, gname = gnName(s.guesser), live = s.phase === 'listen', rev = s.phase === 'reveal', c = s.correct;
  const id = s.token + ':' + s.turn, picked = GS.pick && GS.pick.id === id ? GS.pick.i : -1;
  const can = mine && live && s.answer < 0 && picked < 0;
  const opts = (s.opts || []).map((t, i) => {
    let cls = 'sg-opt';
    if (rev && c && c.i === i) cls += ' ok'; else if (rev && s.answer === i) cls += ' no'; else if (!rev && picked === i) cls += ' pick';
    return `<button type="button" ${can ? `data-act="sans" data-v="${i}"` : 'disabled'} class="${cls}"><span class="sg-k">${i + 1}</span><span class="sg-t">${esc(t)}</span></button>`;
  }).join('');
  const who = mine ? 'Your turn to guess' : `${esc(gname)} is guessing`;
  const note = rev ? '' : mine ? (live ? 'Listen, then pick the song name. The sooner, the more points.' : 'Get ready…') : `Only ${esc(gname)} can answer this one. You can listen and watch.`;
  const stages = cfg.levels.map((L, k) => `<div class="sg-st"><b>${L}s</b><span>${GS_PTS[k]} pts</span></div>`).join('');
  const reveal = rev && c ? `<div class="sg-rev">${c.art ? `<img src="${esc(c.art)}" alt="" width="72" height="72">` : ''}<div class="sg-revt"><div class="sg-eyebrow">${s.answer < 0 ? 'Time is up' : s.answer === c.i ? 'Correct' : 'Not this time'}</div><div class="sg-name">${esc(c.title)}</div><div class="sg-sub">${esc(c.artist)}</div></div><div class="sg-gain ${s.gain ? 'p' : ''}">${s.gain ? '+' + s.gain : '0'}</div></div>` : '';
  return `<div class="sg">
    <div class="sg-head"><div class="sg-eyebrow">${esc(cfg.name)} · Round ${Math.min(s.round, st.settings.songRounds)} of ${st.settings.songRounds}</div><div class="sg-name">${who}</div>${note ? `<div class="sg-sub">${note}</div>` : ''}</div>
    <div class="sg-deck" id="sgDeck"><div class="sg-disc" id="sgDisc">${rev && c && c.art ? `<img src="${esc(c.art)}" alt="">` : ''}</div><div class="sg-arm"></div></div>
    <div class="sg-meter"><i id="sgMeter"></i></div>
    <div class="sg-stages">${stages}</div>
    <div class="sg-worth" id="sgWorth">${rev ? '' : mine ? 'Get ready to listen…' : 'Get ready to listen…'}</div>
    <button type="button" id="sgTap" data-act="sgtap" class="gnl-create sg-tap hidden"><i class="fa-solid fa-play" aria-hidden="true"></i> Tap to hear the clip</button>
    <div class="sg-opts">${opts}</div>
    ${reveal}
    <div class="sg-vol"><button type="button" id="sgVolBtn" data-act="svolmute" aria-label="Mute or unmute the song">${gsVolIcon()}</button><input type="range" min="0" max="100" step="1" value="${Math.round(GS.vol * 100)}" data-svol="1" aria-label="Song volume"><span id="sgVolTxt">${Math.round(GS.vol * 100)}%</span></div>
  </div>`;
}
// solo: a room of one, started straight away
function gnSolo(cat) {
  if (!gnTakeName()) return;
  let c = ''; for (let i = 0; i < 5; i++) c += GN_ALPHA[gnRand(GN_ALPHA.length)];
  gnJoin(c, true);
  let n = 0; const iv = setInterval(() => {
    if (++n > 80) { clearInterval(iv); return; }
    if (GN.code === c && GN.ch && GN.st && gnIsHost() && GN.st.phase === 'lobby' && gnHereIds().length >= 1) {
      clearInterval(iv);
      gnUpdate(st => { st.game = 'song'; st.settings.songCat = cat === 'hw' ? 'hw' : 'bw'; st.settings.songRounds = 10; });
      gnStart('song');
    }
  }, 250);
}

// a ?game=CODE link opens the room
// ?songs=1 (the "new game" links) opens Game night on the page with Guess the Song
(function () {
  if (new URLSearchParams(location.search).get('songs') !== '1') return;
  let tries = 0; const iv = setInterval(() => { if (typeof mediaDatabase !== 'undefined' && mediaDatabase.length && typeof openGames === 'function') { clearInterval(iv); openGames(); } else if (++tries > 40) clearInterval(iv); }, 300);
})();
(function () {
  const code = new URLSearchParams(location.search).get('game'); if (!code) return;
  let tries = 0; const iv = setInterval(() => { if (window.supabaseClient && typeof mediaDatabase !== 'undefined' && mediaDatabase.length) { clearInterval(iv); openGames(code); } else if (++tries > 40) clearInterval(iv); }, 300);
})();
