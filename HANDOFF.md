# Ã°Å¸Å½Â¬ WatchVibe Ã¢â‚¬â€ Project Handoff

> Read this file (and `memory/HANDOFF.md` for product/stack background) at the start of every session.

## 1. Overview

| | |
| :-- | :-- |
| Product | Movie/TV discovery PWA with "vibe" ratings |
| Live | https://watchvibe-b92.pages.dev/ (Cloudflare Pages Ã¢â‚¬â€ the only hosting target) |
| Repo | https://github.com/DebarshiDas007/watchvibe (`main`) |
| Root | `D:\watchvibe` |
| Shipped app | `web_live_build/index.html` (single-file SPA/PWA) |
| Flutter port | `lib/` Ã¢â‚¬â€ **experimental, not buildable yet** (platform folders are stubs, no tests, `dart:io` blocks web). Treat as a prototype. |

## 2. Architecture

- Frontend: vanilla JS + Tailwind (CDN) in one HTML file; TMDB for metadata; Supabase for auth + cloud sync.
- **Auth is real Supabase Auth only** (magic link, password, Google/Discord OAuth). The session lives in Supabase's own storage; `currentUserSession` is derived from it in `setLoggedInUser()`. The old email-only "profile" login was removed (it let anyone sign in as anyone, including the admin).
- **Authorization is enforced by Supabase RLS** (`supabase/schema.sql`), not by the page. `isSuperAdmin()` in the page is only a UI gate.
- Cloud data: `user_watchlists` (one row per `auth.uid()`), `profiles` (auto-created by trigger), `battle_votes`, `vibe_ratings`.
- Security headers + CSP: `web_live_build/_headers` (Cloudflare Pages). Inline scripts/handlers still require `'unsafe-inline'`.
- **No runtime CDNs.** Tailwind is compiled (`npm run build:css` -> `web_live_build/tailwind.css`; `python deploy.py` rebuilds it automatically; run `npm install` once). Font Awesome and supabase-js are vendored in `web_live_build/vendor/`. CSP therefore allows only self + TMDB/Supabase/geo/avatar hosts. If you add new Tailwind classes, rebuild before deploying; do not build class names dynamically (`bg-${x}`), the scanner cannot see them.`n- Service worker (`sw.js`) never caches TMDB/Supabase/geo API calls.

## 3. Operations

```powershell
python D:\watchvibe\deploy.py            # deploy to Cloudflare Pages (needs CLOUDFLARE_API_TOKEN, wrangler)
cd D:\watchvibe\web_live_build; python -m http.server 8080   # local preview
```

Secrets live only in `D:\watchvibe\.env` (git-ignored). Never put credentials, tokens or test passwords in tracked files.

## 4. Manual steps

Done (Nov 2026): `supabase/schema.sql` applied (legacy tables kept as `*_legacy`, permissive policies dropped); Site URL + redirect URLs set; leaked `vibe_tester@watchvibe.app` deleted.

Also done: leftover test users deleted (only real users remain); custom SMTP via Brevo is live (Supabase -> Authentication -> Emails -> SMTP Settings; host smtp-relay.brevo.com:587, key named `supabase-auth`, free plan 300 emails/day, account `dasdebarshi1234@gmail.com`). The SMTP key lives only in Supabase; never commit it. Brevo rewrites the sender to `...@12828432.brevosend.com`; to send from your own domain later, authenticate a domain in Brevo and update the Supabase sender address.

Still open:
1. Optional: delete the unused original Google OAuth client secret (ending hG03) in GCP project `ambient-catcher-514921-m1`.
2. Optional hardening: move the TMDB key behind a Cloudflare Worker and rotate it (it is public in `index.html`).
3. Back Movie Night rooms and battle voting with Supabase (currently mostly local/hardcoded).
## 5. Phase 2 (done): Mood Picker + honest matching

- AI Vibe Matcher has multi-select moods (cry / mind-blown / laugh / cozy / adrenaline / hidden gems), a runtime filter and genre-aware scoring. Match % is relative to the best candidate; placeholder vote splits (e.g. 100/100/100) are normalised and confidence-weighted.
- Sidebar user card and Profile page show the real signed-in user and real watched/watchlist stats (the hardcoded fake persona is gone).
- Login page: green success state, 30s resend cooldown, optional display name, expired-link error handling. Google/Discord show SOON until you flip `OAUTH_ENABLED` in `index.html` after enabling the provider in Supabase.

## 5b. Recent work (Nov 2026) and where it stands

- **Sign-in window:** redesigned (two-column on desktop, 800px; 920px once signed in; single column on phones). Smooth open/close, staggered reveal, drawer animations (CSS `av-*` keyframes, respects reduced motion). Signing in no longer closes and re-opens it: `setLoggedInUser` keeps it open and shows the icon picker in place.
- **Profile icons:** 8 original illustrated avatars (`AVATARS` array in `index.html`; Dark Lord, Clown Prince, Iron Hero, Grey Wizard, Pirate Captain, Web Slinger, Mafia Don, Friendly Alien). Saved in Supabase user metadata (`character`) plus localStorage; shown in header, sidebar, Profile page and sign-in window. First sign-in without a choice opens the picker once.
- **Actor profiles:** restyled to match the app; each profile loads at least 10 best-known titles from TMDB credits (`enrichActor`); broken filmography posters are repaired via TMDB (`fixFilmPoster`); searched people open their own profile (was opening Robert Downey Jr.).
- **Search tab:** header search button is hidden there so only one search box shows.
- **PENDING (waiting for your pick):** more icon options were shown in chat but are NOT in the app: 12 Hollywood/genre looks (Night knight, Space ranger, Friendly robot, Samurai, Cowboy, Vampire count, Spy agent, Popcorn buddy, Ghost, Dino, Warrior queen, Shield captain) and 8 Indian-cinema looks (Retro hero, Classic villain, Angry young man, Romantic hero, Mass hero, Retro diva, Outlaw, Maharaja). Suggested final picker size: 12 to 16. Their drawings are not saved in the repo; ask Claude to redraw the ones you choose.
- **Admin dashboard (`/admin`, file `web_live_build/admin.html`):** replaces the old pop-up Command Studio and its fake numbers. Tabs: Overview (visitors, visits, funnel, countries, devices, referrers, top titles, searches, zero-result searches, mood requests), Users (real accounts from Supabase auth, filter, sort, CSV export), Content health (broken posters, failed trailers, titles not watchable per country, most opened and saved, vibe votes), Streaming (clicks by service and country), System (event counts, DB size, app version, recent errors, purge old events). Sign in on the site with the admin account first; the data functions refuse anyone else.
- **How analytics work:** `Track` in `index.html` queues anonymous events and POSTs them in batches to the Supabase `events` table (insert-only for visitors). No emails, names or IPs; random visitor id `wv_vid` in localStorage; skipped for Do Not Track / Global Privacy Control and for the admin's own browsing; max 250 events per page load. Event types are whitelisted by a CHECK constraint. Reports are SECURITY DEFINER functions (`admin_overview`, `admin_users`, `admin_content`, `admin_streaming`, `admin_system`, `admin_purge_events`) that raise "not authorized" unless `is_admin()` (verified email listed in table `admins`). All SQL is in `supabase/admin_analytics.sql` (already applied, safe to re-run). To add an admin, insert their email into `public.admins`.
- Not built yet: delete or block a user (needs a server function with the service key), email broadcasts, announcements, feedback inbox, admin action log.
 - **Direct watch links:** the buttons in Where to watch open the title's own page on each service (Prime Video detail page, Netflix /title/ID, JioHotstar movie page, Apple TV movie page and so on), not a search page. Source: JustWatch's public GraphQL endpoint via our Cloudflare Pages Function unctions/api/links.js (GET /api/links?tmdb=&type=&cc=&title=; cached 6 h at the edge; only /api/* hits the function via web_live_build/_routes.json). The client (upgradeDirectLinks in index.html) first renders the old search links, then swaps in the direct ones when the lookup returns; if the lookup fails or a service has no direct page (YouTube, Google Play), the search link stays. Sample coverage: India 88%, US 77%, UK 92% of buttons. JustWatch's endpoint is unofficial, so it could change; the fallback keeps links working. deploy.py now runs wrangler from the repo root so the functions folder is bundled.
 - **More like this:** rewritten (getSimilarBundle in index.html). Shows a franchise row (all other parts of the TMDB collection in release order, labelled Part N) plus a ranked list. Candidates = TMDB recommendations + TMDB similar + our catalogue. Score = weighted genre overlap (specific genres like Sci-Fi/Horror count more than Drama/Adventure) with mismatch penalties (Animation, Documentary, Horror), same director, shared cast, plot-description similarity (TF-IDF), language match (strong for Indian languages), era, rating/votes quality, small TMDB-list bonus, and the viewer's own genre taste from watched/saved. An instant catalogue-only list shows first and is replaced when TMDB answers. Measured on 58 titles: defining-genre match 34% (old) to 79% (new). The window shows 8 titles, 4 per page with side arrows (simPage/simArrows; 2 per page on phones); franchise row shows up to 12.
 - **Verdicts and reviews (replaced the old vibe bars):** in the details window, people pick one of 6 verdict tiers (1 Absolute Cinema, 2 Standing Ovation, 3 Paisa Vasool, 4 Worth a Watch, 5 Timepass, 6 Left at Interval) plus ONE feeling (Moved to Tears, Laughed Out Loud, Mind Blown, Hidden Gem, Good Timepass; picking another replaces it, tapping it again clears it; one-time migration in supabase/feelings_v2.sql, already applied). Votes are real and shared: table title_votes (one per user per title; nobody can read other people's rows), totals via RPC title_vote_summary. Title key = tmdb id (movie:ID / tv:ID). The community bars show only from 3 votes; otherwise 'Be the first'. Reviews: table title_reviews (headline 2-140 chars, optional body up to 500 words, spoiler flag, one per user per title; no links; 10 per hour), read through RPC title_reviews_list (no user ids exposed), 'Felt this too' = review_reactions (not on your own review), Report = review_reports (3 different reporters auto-hide a review; admin can Hide, Restore, Delete in /admin Reviews tab via admin_reviews/admin_review_status/admin_review_delete). Client code: the Verdicts block above detailBodyHtml in index.html (vs* functions, fillVibes). SQL: supabase/reviews.sql (applied, safe to re-run). Signed-in only; verdicts also feed the viewer's watched history and taste persona. The old seeded vibe bars and the old castUserVibe code have been removed. Not built yet: viewers-like-you, watched-with tags, diary.
 - **Watchlist as a diary (step 1 done):** saved titles keep their own details (userWatchlistMeta, synced in watchlist_data.watchlist_meta) so titles outside the catalogue show; unresolved TMDB ids are looked up once (esolveWatchlistMeta). Watched cards show your verdict badge, feeling chip and review line (data from your own title_votes and title_reviews via libLoad/LIB, refreshed by libInvalidate), with Edit or Add verdict. 'Mark as seen' (details window and Want to watch cards) now opens the 'How was it?' sheet (markSeen, openRateSheet, ateSheetSave): pick a rung, optionally a feeling and a review, then it saves the verdict, marks the title watched and removes it from Want to watch; 'Skip for now' marks it watched without a verdict; signed-out visitors just mark it watched. Step 2 done: Watched has a 'Your taste' card (verdict mix bar, usual verdict, favourite genres from titles you rated highly, top feeling, counts; guests see the older vibe bar), filters (verdict, feeling, type), sorting (recently watched, your rating, newest release, A to Z), grid or list view (state WL, saved in localStorage watchvibe_wl_ui), and a My reviews tab (all your reviews with Edit and a two-click Delete). Step 3 done: Want to watch cards show where each title streams in your region (wantAvail, from TMDB/JustWatch; 'On JioHotstar +2', 'Rent or buy only', 'Not streaming in India'), the community verdict once a title has 3+ verdicts (batch RPC title_verdicts, SQL in supabase/verdicts_batch.sql, applied), a Streaming now / Rent or buy / Not available filter, sorting (recently added, highest rated, newest release, A to Z), and a 'Pick one for tonight' sheet (openTonight: weighted random pick that leans towards what is streaming and well loved, never repeats within a round, direct watch link). Sync now uses newest-copy-wins (modified_at in watchlist_data plus localStorage _lastmod) so removals carry across devices; the first sync on a device still combines both copies once.
 - **Poster/card alignment (in progress, paused 17 Nov 2026):** cards are buttons, which centre their content vertically, so a card with a 1-line title sat lower than a neighbour with a 2-line title. Fixed for poster cards and actor film cards by adding self-start (commit 98f2e8b, live). The new audit tool tests/card-alignment.js (paste in the console at 375, 768 and desktop widths, then wait runCardAudit()) found 0 image misalignments across 29 screens at 375 and 768 px. Not yet checked: desktop width and 320 px with the full audit. Open idea, not built: the lines under each poster still differ in height (title 1 vs 2 lines, badge lines), so card bottoms and the rating line are ragged. Proposed fix: reserve two title lines (min-height about 2.25rem, no clipping so long titles still grow), and in the watchlist cards make the card a flex column with the action buttons pinned to the bottom so they line up across a row.
- Service worker cache is at v41; bump it on every deploy.

## 6. Testing

 - **Where to watch** is live per-region data from TMDB (JustWatch), fetched when a title opens. The old embedded per-title streaming/ottPlatform fields were fabricated and have been removed. Region = user choice > Cloudflare /cdn-cgi/trace (real IP country) > ipapi.co > country.is > time zone. tests/ott-audit.js (await runOttAudit()) checks every title x 15 regions (no phantom or dropped services, valid links). Providers are normalised in tidyProvider(); per-service links are built in buildProviderLink() (unknown services fall back to the TMDB/JustWatch page for the region).
- **Last full smoke test (17 Nov 2026, live site, signed in as admin):** all passed. Server: pages, assets, headers, /api/links, database access rules as a visitor. App: home, tabs, filters, mood picker, search, actor pages, details for movie/Indian/series/stand-up/franchise, region switching with direct links, sign-in window and icons, Vibe Deck, Movie Night, verdict and review flow (incl. guards and admin moderation, throwaway data deleted), watchlist tabs, tonight picker, admin tabs. Scripts: content sweep (2,059 titles, 874 views, 0 errors), scroll-to-top 20/20, text clipping 0 at 967px and 375px, OTT audit (30,915 combos clean, 7,500 links valid). Housekeeping from that run is done: the unused public media_database.json (4 MB, old fake streaming data) was deleted, dead castUserVibe() removed, and the empty src on the hidden #swipePoster image fixed.
- Paste 	ests/content-sweep.js into the browser console on the site: renders every title (details window + card) and ~1,000 home/filter views and reports errors, bad text and missing fields. Last run (Nov 2026): 2,059 titles, 1,032 views, 0 errors; 4,118/4,118 poster+backdrop images load; 1,920/2,059 titles have a TMDB trailer (the other 139 show the backdrop only).

## 7. Known gaps / roadmap

- Admin Studio analytics are local-only (localStorage); only the user list comes from Supabase (`profiles`, admin-only via RLS).
- Watchlist cloud merge is union-only (removals on one device don't propagate).
- `index.html` is ~5k lines of inline JS/CSS; split into modules with a build step when practical. Many `innerHTML` templates still interpolate TMDB strings Ã¢â‚¬â€ use `esc()` for any new/changed template.
- Flutter port: finish or delete.
- Add real PWA icons (manifest currently points to Unsplash photos).

- (SW v43) Fixed the cached-catalogue corruption (runtime __sv data no longer saved/loaded) and reserved two title lines under posters; library cards pin their buttons to the bottom. Card audit at 375px: 0 image issues, 47 uneven rows left, all genuine 3-line titles. Not re-audited at 768/desktop/320.

- (SW v45) Title window shows official logo art + age certification (TMDB). Ratings are IMDb only: /api/imdb (functions/api/imdb.js) asks TMDB for the IMDb id then OMDb (key a2434d40 fallback in the function; set OMDB_KEY env to override), edge cached 7 days; the client fills rtHtml() spans only for titles on screen (IntersectionObserver) and caches in localStorage watchvibe_imdb_v1. Free key = 1,000 OMDb calls/day, non-commercial licence. Sorting still uses TMDB scores internally.

- (SW v48) Rating sorts use IMDb: imdbSortVal() for home rankings (cached values), imdbEnsure() loads IMDb ratings first for actor 'Highest rating' and watchlist 'Highest rated'. Hand-written entries (no TMDB id) are resolved by exact title+year via TMDB search (TMAP, localStorage watchvibe_tmap_v1). Accuracy test on 50 random titles vs imdb.com pages: 44 exact, 5 off by 0.1, 1 off by 0.2 (OMDb lags IMDb slightly); old TMDB scores matched 4 of 50.

- (SW v49) SEO: new title/description, canonical, Open Graph/Twitter, JSON-LD, robots.txt, sitemap.xml, own icons + og-image.png (generated by canvas), fixed manifest. All URLs use https://watchvibe-b92.pages.dev; when a custom domain is bought, replace it in index.html (canonical, og:url, og:image, twitter:image, JSON-LD), robots.txt and sitemap.xml. Domain check (DNS, 2026-11): free-looking watchvibe.app/.co.in/.xyz/.club/.top, getwatchvibe.com; watchvibe.com/.in/.co/.net taken.

- (SW v50) Title window: logo/extras cache persisted (localStorage watchvibe_extras_v1, 500 newest, 30 d), hover/touch prefetch (warmTitle), title hidden until the look is decided (<=0.7 s) so the plain font never flashes; titles with no official artwork (~8%, 167 of 2063; 136 have none in any language) get a genre-based fallback look (fallbackTitleLook). Test: tests/title-flash.js (0 flashes; logo median 128 ms cold, ~20 ms warm/repeat). Home hero banner still uses the plain title.

- (SW v51) Featured carousel on Home: 5 titles (HERO_COUNT), 15 s per title (CSS heroFill animation + animationend advances), segmented bar, arrows, swipe, trailer in the active slide (muted until the user turns sound on; silent analytics), official logo + age badge. Pauses: hover (real hover only), keyboard focus, hidden tab, scrolled away, title window open. prefers-reduced-motion: no auto advance. Preview module now takes {ids, muted, silent} so hero and title window share one player. Not auto-advance tested in a visible pane (pane was hidden): bar timing checked via computed animation and a simulated animationend.

- (SW v52) Left sidebar removed: primary nav is now in the top bar (Home, Movies, Series, Stand-Up | Vibe Deck, Movie Night, Taste Match, Watchlist, Profile). Labels on secondary items from xl (1280px) up, icons only below; Vibe Deck and Movie Night icons hidden below lg (1024px) because of space (Vibe Deck still on key S). Search is an icon until 2xl. syncTopNav() now lights the right item for every tab. Content max width 1680px; hero taller on large screens. The account card (name, persona, watched counts) of the old sidebar is gone; updateSidebarUserCard() is a no-op without it.

- (SW v53) Featured banner: synopsis removed, text lowered, banner uses a 16:8 / 16:7 ratio (max 640 px tall) instead of a fixed min-height; page content capped at 1440 px.

- (SW v54) Home is full width like Prime: main padding 16/24/36 px, home viewport max 2400 px (other tabs stay 1440), banner full-bleed (-mx), 21:8 ratio on lg (max 760 px), bigger logo/buttons, home-row posters 150/180/210/235/270 px by breakpoint, grids up to 7 columns at 2xl and 9 at 2200 px.

- (SW v55) Trailer iframe is sized in pixels to always cover its frame (fixes black bars above/below the trailer in the tall phone banner).

- (SW v57) Featured bar rewritten: a JS clock (heroTick every 50 ms, HERO.elapsed) drives the fill and the 15 s change instead of a CSS animation + animationend (it stalled when the browser stopped painting). Hover/focus no longer pause it; added a pause/play button; it counts as visible at 20% on screen. Full loop 1>2>3>4>5>1 tested (~15 s each).

- (SW v58) Daily featured picks: functions/api/featured.js ranks titles per country from TMDB trending (day/week), TMDB popularity, JustWatch POPULAR for the country, recent releases on the big OTT services (TMDB discover + watch providers), Wikipedia most-read articles (exact title match), plus freshness/quality/streaming/regional-language boosts; edge cached until midnight IST. The page (featChoose in index.html) picks 5 from the top 14: no repeat of the last 2 days (localStorage watchvibe_featured_hist_v1), max 1 coming-soon, max 3 per type, >=2 streamable if available; the day's picks are stored (watchvibe_featured_v1) so they stay all day. Falls back to the old rating-based list if the API fails. No scraping of platform pages (their terms forbid it): only public APIs. Reddit/Google Trends not used (no free official API). Free-plan Workers allow 50 subrequests: this uses about 37.

- (SW v59) PROTOTYPE: Watch together (replaces the old local Movie Night). Supabase Realtime broadcast + presence only, no tables: room code (6 chars), invite link /?room=CODE, WhatsApp share (no numbers collected), longest-present = host, late joiner gets state from host. Phases: choose (vote, host adds titles) > lobby (host countdown 10s/1/3/5 min, 'where to watch' + availability in viewer's region) > live (press play, reactions, chat, elapsed timer, tab title flashes) > ended (reaction summary, verdict sheet). Chat 200 chars, 0.7 s rate limit, 12 people cap. Tested with two sessions on live. NOT built yet: admit-guests, per-person service ticks, own-time mode. Easy to remove if it does not fit: it is one block in index.html (// ===== WATCH TOGETHER) plus the modal markup.

- (SW v61) Watch together: 'Which streaming apps do you have?' step (localStorage wt_services / wt_services_set, shared through presence only), who-can-watch markers per title (wtCanWatch/wtWhoHtml: free/ads counts for everyone, subscription needs a ticked app matching the provider name, member's own country), 'Find films everyone can watch' (host, scans top 40 rated films, adds up to 4), 'My apps' button, main view re-renders on presence changes.

## Progress snapshot (service worker v61, last commit a9324b8)
Live at https://watchvibe-b92.pages.dev/ . Everything below is deployed and pushed.

Done this stretch: IMDb ratings (OMDb via /api/imdb, edge cached; sorts use IMDb), title logos + age certification, no font flash, SEO (title, social cards, robots, sitemap, icons), top navigation bar (sidebar removed), full-width home with full-bleed featured banner, featured carousel (15 s clock-driven bar, arrows, pause button, trailers, logos), daily featured picks (/api/featured, refreshed daily at midnight IST, no repeats, stable all day), Watch together prototype (live rooms, invite link, voting, countdown, reactions, chat, apps step, who-can-watch, find films everyone can watch).

Open / next, in the order we discussed:
1. Watch together: admit-before-entering for guests; "watch at your own time" mode (needs a small saved table); test with real phones and several people. It is easy to remove if it does not fit (one block, see its HANDOFF entry).
2. Daily Challenge (Guess the Film): 5 clues, streak, WhatsApp share text, leaderboard (new Supabase table + RPC).
3. Taste Duel (two friends, 10 swipes, compatibility score), then finish Taste Match.
4. Retention ideas not started: watchlist "now streaming" alerts (web push/email), weekly OTT digest, per-title SEO pages with share cards, "Tonight" shortcut.
5. Custom domain: watchvibe.app (about $9/yr) or watchvibe.co.in looked free by DNS check; nothing bought. When chosen, replace the pages.dev address in index.html (canonical, og, JSON-LD), robots.txt, sitemap.xml.
6. Known: OMDb free key allows 1,000 lookups a day (non-commercial); Movie Night rooms are now live, not device-local; TMDB key is public.

- (SW v62) New favicon/app icon: neon gradient 'W' on a dark tile (favicon.svg + PNGs 32/48/192/512, maskable, apple-touch). Design options and speed findings are in the chat of that day: JS is fast (renderDiscover 3 ms, details open 55 ms, no long tasks); suspected lag = backdrop-blur over the playing trailer, always-on trailer iframe, oversized posters (w500 shown at 180 px), full innerHTML rebuild on tab switch.

- (SW v63) SPEED: posters requested at w342 (ps() helper; w185 thumbs), all backdrop-blur removed (was 15 elements), banner fade .3 s, touch-action:manipulation + press feedback, banner trailer only on desktop/fast/not data-saver and started 2.5 s (first) / 1.2 s (later) after the slide shows (heroTrailerAllowed), home page DOM reused for 5 min when returning from another tab (HOME cache in switchTab/refreshViews, only the plain unfiltered home). Measured live: oversized images 36 -> 0, blur elements 15 -> 0, return to home 15 ms -> 2 ms. Frame rate itself was not measurable (pane in background).

- (SW v64) UI pass: compact two-column mood card, 'From your watchlist' row on home, search page with trending titles + browse by vibe, helpful empty watchlist (3 steps + popular titles), Taste Match page rebuilt (Watch together + Taste duel coming soon), two-column Profile, restyled Vibe Deck modal, feed sort select (featured/top rated/newest/most voted, window.feedSort), 'Movie Night' renamed 'Watch together' everywhere, tablet 'More' menu (Vibe Deck / Watch together) between 768 and 1024 px. Tested on a local copy at 1440/800/375; live check after deploy.

- (SW v65) DAILY CHALLENGE (Guess the film): renderDaily/dc* in index.html. One film per IST day chosen by smallest hash(day|id) among ~340 catalogue titles with cast+director+synopsis and >=5000 votes; 5 tries, each wrong guess unlocks a clue and sharpens the backdrop; localStorage wv_daily_play_v1 / wv_daily_stats_v1 (streak, best, distribution) / wv_daily_pick_v1; share text with squares + /?daily=1; home card; nav item 'Daily' (lg+, in the More menu on tablets). Nav labels now show from 1500 px, the search pill widens from 1800 px. LEADERBOARD NEEDS SQL: run supabase/daily_challenge.sql in the Supabase SQL editor (creates daily_scores + daily_submit + daily_board). Until then the board says it is unavailable; everything else works.

- Daily Challenge leaderboard SQL APPLIED in Supabase (daily_scores, daily_submit, daily_board; table closed to direct access). Verified: guests can read the board; a submit via the function stores the first result only (second submit ignored); test rows were deleted (0 rows left). daily_submit takes the display name from profiles.full_name, then auth metadata, else 'Player' (shown as first name + initial). Not yet verified end to end from the site while signed in.

- (SW v66) Daily Challenge made easier: 4 multiple-choice options (the film + 3 look-alikes of the same kind/language/era, same for everyone, dcOptions), 3 tries (DC_MAX), clues unlock per wrong pick (what it is > cast > director + masked story), backdrop blur 6/2/0 px, play state key now wv_daily_play_v2, share text x/3, leaderboard shows x/3 (daily_scores.tries stays 1-5 in the table).

- (SW v67) Daily Challenge is now a ROUND OF 20 films per IST day: 10 Hollywood (en, >=5000 votes) + 10 Indian (>=250 votes; only ~60 such titles in the catalogue, so Indian films repeat across days), alternating, chosen by hash (dcRoundIds, stored wv_daily_round_v1). Each film: 4 options of the same kind, 3 tries, 3/2/1 points, clues + clearer picture; after a pick the answer shows for 2.2 s (3.4 s if missed) then auto-advances; Next film button skips the wait. Final screen: score /60, grade, 4x5 emoji grid, share, list of the 20 films, leaderboard. Play state wv_daily_play_v3, stats wv_daily_stats_v2 (day streak, best score, days played, recent 7 days). Leaderboard SQL v2 APPLIED (daily_scores now has score 0-60 and solved 0-20; daily_submit(p_day,p_score,p_solved); daily_board ordered by score). Verified via simulated signed-in submit: first submit kept, second ignored, name from auth metadata ('Debarshi D.'), test row removed. Scores are trusted from the browser (no anti-cheat).

- (SW v68) Daily Challenge v3 (harder, more varied): fixed template of 20 questions (dcRoundSpecs/DC_TEMPLATE, stored wv_daily_round_v2): easy x6 > medium x8 > hard x6 with famous > less famous films by votes; question types scene (blurred backdrop), zoom (crop), cast, plot (title masked), director, lead (who played the lead), year (which came first). Look-alike options scored by same director/shared cast/franchise/language/genre/era (dcSimilar) with spread easy 14 / medium 8 / hard 4; cast questions exclude look-alikes that share 2 of the 3 names shown. Clock per question 25/20/15 s (saved startedAt, so reload gives no extra time; timeout = miss). Points: 3/2/1 by try (3 for one-try types) + speed bonus 0-2 on a first-try answer (answered in first 33% / 66% of the time) + streak bonus (+1 from 3 correct in a row, +2 from 6). Max 140. Scores stored wv_daily_play_v4, stats wv_daily_stats_v3. Leaderboard score check raised to 0-200 in Supabase (applied). Not built: lifelines, hard/typing mode, themes, friends leagues.

## v69 - Daily Challenge: three levels
- Daily Challenge now has Easy / Medium / Hard, each with its own 20 questions per day (Hollywood and Indian alternating; films split by popularity, Easy = most famous). Player picks a level and may play all three.
- Per-level state/stats in localStorage (wv_daily_play_v5, wv_daily_round_v3, wv_daily_stats_v4, wv_daily_sub_v4).
- Supabase: daily_scores has a level column, pk (day,user_id,level); daily_submit(date,text,int,int), daily_board(date,text). SQL in supabase/daily_challenge.sql, applied.
- Known: only ~62 usable Indian films so they repeat across levels/days; scores are client-trusted.


## v73-74 - Catalogue expansion
- Added web_live_build/catalog_extra.json (5,054 films; built by scripts/build_catalog.mjs from TMDB discover + credits; same fields as built-in films, ids slug-tmdbId). Now ~3,390 Hollywood (English) and ~2,496 Indian films (Hindi/Tamil/Malayalam/Telugu/Bengali plus the built-in Kannada/Marathi/Punjabi).
- Loaded after first screen by loadExtraCatalog() (3 retries); catMerge() dedupes by TMDB id (movie/tv kept apart) and by normalised title+year; extras carry __x so they are not saved into localStorage. Bump CAT.v when the file is rebuilt.
- Daily Challenge waits for the catalogue (dcReady) so every player draws the same films; pool thresholds lowered (hw 2500 votes, ind 150); round key now wv_daily_round_v4.
- Ratings of extras with few votes are weighted toward the average (100 votes at 6.3). Regional languages (Telugu, Kannada, Marathi, Punjabi) are thin because TMDB has few rated films.


## v75 - Daily Challenge phone layout
- Phone: compact header, picture + all four options (2x2) visible together, one answer card with identical height before/after answering (clock row becomes the Next button), correct answer bright green (bg-green-500), no smooth scroll between questions (soft .22s fade via .dc-in), story clue capped at ~250 chars (dcPlot), picture height min(229px,31svh), stats box full width on phones.


## v77 - Featured list trailer speed + phone home
- Featured carousel: trailer starts 350 ms after mount (150 ms for later slides; was 2.5 s / 1.2 s), trailer lookups for all 5 slides are done at mount and memoised (TRAILER_MEMO), preconnect to youtube-nocookie/ytimg, fixed start at 16 s (no wait for duration/seek), fade 500 ms. Volume button is visible from the start and remembers the choice before the video plays (heroSoundUi). Phones now get muted inline trailers too (still off for data saver, 2g/3g, <=2 GB memory, reduced motion).
- Phone home: compact Daily card, shorter mood placeholder.
- Could not test real video playback in the hidden browser pane; logic tested with simulated player messages.


## v78 - Game night (multiplayer)
- web_live_build/games.js (loaded deferred; Tailwind scans it): rooms over Supabase Realtime channel 'gn:CODE' (broadcast event 'g' + presence), join by ?game=CODE link or code, guests with a name, up to 10 players. Host = earliest present player; host runs the state machine and broadcasts full state (gnUpdate/gnPack, time left sent as a duration); next player takes over if the host leaves.
- Games: Draw the Movie (skribbl-style: drawer picks 1 of 3 films, 60-120 s, strokes sent every 80 ms, host checks guesses, private 'very close' hint, letter hints at 50%/75%, faster = more points, drawer +60 per guesser), Movie Fibber (write fake plot, vote real one: +200 for real, +100 per player fooled), Who's the Impostor? (one player gets a similar film via dcSimilar, clue laps, vote, caught impostor guesses the film for +150, escaped impostor +300).
- Entry: top-bar Games button (lg), More menu, home card 'Game night with friends'. Realtime eventsPerSecond raised to 20.
- Limits: game state (incl. secret words) is broadcast to all clients, so a technical player could peek in dev tools; no voice; scores not saved.


## v79 - Game night security and robustness rebuild (games.js?v=2)
- Each player makes ECDSA (signing) + ECDH (encryption) P-256 keys in sessionStorage ('gn_keys2'); player id = base32(SHA-256(public signing key))[0:10]; presence entries are signed; every broadcast is {f, d, s} signed, with a per-sender increasing n (replays dropped). Unknown/unsigned senders are ignored.
- Only the host's state is accepted (st.host + st.joined join order; host = first joined player present with screen on; screen off > 6 s or gone > 5 s hands over; returning host does not reclaim). Incoming state is sanitised (gnCleanState). Host heartbeat every 5 s.
- Secrets stay on the host (GN.sec): draw choices/word, fib authors, impostor + films. Players get theirs AES-GCM encrypted (ECDH). A new host restarts the turn/round in progress.
- No player-controlled value is placed in onclick: buttons use data-act/data-v with a delegated handler.
- Drawing: flush every 150 ms, min point distance 0.005, channel self:false. Presence updates debounced (Supabase closes a connection on 'Client presence rate limit exceeded'). Auto-reconnect on CLOSED/ERROR.
- Also: impostor leaving ends the round, fewer than the minimum players ends the game, 5 s grace for drop-outs, Fibber decoy plots (min 4 options), alternative titles + number/roman/'the' matching for guesses, no title words in impostor clues, tie message + 50 pts for spotting the impostor, duplicate names numbered, impostor film from popular pool.
- Known limit: a cheater can still send a fake state to someone who joins after them (before the real host answers).

## v80 - Drawing board upgrade (games.js?v=3)
- Board sizes itself to the space (gnFitBoard: word + clock + tools always visible); chat sits beside the stage from md up, and shrinks to 18vh for the drawer on phones.
- Big round clock (gnClockHtml) with red last 10 s and ticks; WebAudio tones for tick/correct/turn/end with a mute button (localStorage gn_mute).
- Smooth quadratic strokes (new 'e' stroke-end op), brush preview cursor, custom colour picker + size slider (2-40) and S/M/L presets (hidden on phones); colour/size can change mid-stroke (the line continues in the new style); last tool remembered (gn_tool). Shortcuts: Ctrl+Z, B, E, [ ].
- Fix: a host whose page reloads (and asks for the game) is treated as lost; the next player takes over and sends it back.


## v81 - Full product sweep fixes
- Watch together: everything from other devices is validated (wtSafeItem/wtSafeState/wtSafeColor); film ids could previously inject code via onclick.
- Vibe filter used 'has any votes' (matched every title); now the main vibe decides (+ rating >= 8 for Must watch). Vibes with no titles (Skip it, Time pass) hidden from the menu and from Browse by vibe.
- Search chips now open the matching list (they typed 'Robert Downey', 'Movie', 'mind blown' into search).
- syncTopNav kept overwriting responsive classes: Daily showed on tablets and pushed More off the bar; divider hidden below lg.
- Data: scripts/fix_runtimes.mjs replaced 1,724 made-up '2h 10m' runtimes and 35 placeholder directors in the built-in catalogue; DB_VERSION bumped to flush saved copies.
- Daily trending sync no longer replaces complete catalogue entries with thin ones, and new trending titles get real genres and no fake runtime/director.


## v82 - Catalogue depth, original titles, saved sweep
- scripts/add_regional.mjs: +1,034 films in Telugu/Kannada/Marathi/Punjabi/Bengali/Malayalam (vote bar 4) into catalog_extra.json (now 6,088; CAT.v=2). Indian total ~3,534; Telugu 757, Bengali 291, Kannada 145.
- scripts/add_alt_titles.mjs: 'alt' = other names in Latin letters for 3,084 Indian films (1,825 have some, e.g. Laapataa Ladies, DDLJ). Search matches alt; Draw the Movie accepts alt as a correct guess. Note alt includes some foreign-language translations (harmless).
- Placeholder directors blanked (32); unknown runtimes/directors are blank, never invented (filmography fallback fixed).
- tests/product-sweep.js: paste/load in the site and run  await runProductSweep()  at 375/768/1440 widths (needs the file served from the site because the CSP blocks eval). Returns {problems:[],passed:[...]}. DB_VERSION=v9_alt_titles.


## v83 (deployed live 2026-11-20, c73f246): direction C "Marquee" redesign
- New look: black/paper-white, brick orange #D6502F, Anton headings + wordmark, Barlow Condensed 700 poster names (19px, white), no outline on posters. Implemented as an override layer: `theme.css?v=3` after tailwind.css (tablet nav tightened so the top menu fits at 768).
- Netflix-style hover card (desktop mouse only): `hover-card.js?v=2` + `hover-card.css?v=1`, fixed 340x326, Play / add to watchlist / more info, meta line and 3 tags.
- Phone: 44px tap targets, 12px minimum text, first poster row on the first screen (Streaming now moved under the banner).
- Fonts self-hosted: anton, barlow-condensed-600/700 (fraunces removed). New icons/favicon, manifest and theme colour #090909.
- sw.js CACHE_NAME v83, precache updated. Product sweep: problems [] at 375, 768 and 1440.
- Deployed after the user said "ship". Sweep problems [] at 375/768/1440, local and live.

## v84 (deployed live 2026-11-20): tapping the chosen verdict again clears it; deployed
- index.html: vsSetTier calls vsRemoveVote when the already-chosen verdict is tapped again (eeca140).
- sw.js CACHE_NAME v84. games.js?v=4, CAT.v=2, DB_VERSION=v9_alt_titles unchanged (those files did not change).
- Deployed after the user said "ship". Sweep problems [] at 375/768/1440, local and live; live sw cache is v84 only (v83 removed).
- Not tested live: clearing a verdict (needs a signed-in user).
- Open (pre-existing, not from v84): analytics types game_room/game_start/game_conn/daily_done are not in the events.type check in supabase/admin_analytics.sql, so those inserts return 400 and the batch they are in is lost.

## Resume notes (saved 2026-11-20, end of day)
- Live site: v84 (verdict fix) deployed. Live = origin/main at eeca140 plus the deploy; the release commit 12aaabd and the analytics commit c62fe82 are local only.
- BLOCKED: `git push origin main` returns 403 (Permission denied to DebarshiDas007). Fix the GitHub login (Windows Credential Manager), then push 12aaabd and c62fe82.
- Next: apply supabase/admin_analytics_event_types.sql to the live Supabase project (lbtuikgpgcgrizijfiyl) after the user says yes. Then confirm game_room / daily_done events are accepted (no 400).
- Open: the verdict clear animation is instant (no green-to-normal fade); the user may want a fade.
- Open: tester and reviewer reports were not run for v83/v84 changes.
- Not verified live: clearing a verdict (signed-in user), real phones, multi-player game rooms.

## v85 (deployed live 2026-11-20, 7f27f63): header and admin logo match the sign-in wordmark
- index.html header wordmark now uses the sign-in wordmark: WATCH + orange VIBE (#D6502F), Anton, 15px (was 19-22px). theme.css?v=5 drops the old header wordmark override (24px, orange bar). admin.html logo is the same 15px Anton WATCH + orange VIBE (was purple VIBE, 20px).
- tailwind.css rebuilt (the unused old header sizes dropped). sw.js CACHE_NAME v85 (precache theme.css?v=5). games.js?v=4, CAT.v=2, DB_VERSION=v9_alt_titles unchanged (those files did not change).
- Deployed after the user said "ship". Syntax checks passed (both inline scripts, sw.js, games.js, hover-card.js). Sweep problems [] at 375/768/1440, local and live; no sideways scroll. Live header wordmark computed 15px Anton, VIBE rgb(214,80,47), identical to the sign-in wordmark; live admin logo the same. Live sw cache is v85 only (v84 removed). Detail page, a Daily Challenge question and a game room (create, leave) checked live.
- Small difference: admin.html does not load theme.css, so WATCH there is pure white (#FFFFFF) instead of paper white (#FAFAF7).
- Seen during the live check (not from v85): leaving a game room returned to the Daily Challenge view and the next question started its timer without a tap.
- Push: see the commit after this entry (GitHub push was returning 403).

## Resume notes (saved after v85)
- Live site is v85 (already deployed earlier today): verdict fix (v84), sign-in-style logo in header and admin (v85).
- BLOCKED: `git push origin main` returns 403. Local-only commits: 12aaabd, c62fe82, e5e1b53, 7f27f63, 9493732 and this note. Fix the GitHub login, then push.
- Next: apply supabase/admin_analytics_event_types.sql to live Supabase (lbtuikgpgcgrizijfiyl) once the user says yes.
- Open: Daily Challenge timer starts after leaving a game room without a tap.
- Open: verdict clear is instant (no fade).
- Not verified live: clearing a verdict (signed-in user), real phones, multi-player rooms.

## v86 (phone layout): hero and posters scale with the screen; landscape hero is a strip
- theme.css?v=6 (index.html and sw.js precache). sw.js CACHE_NAME watchvibe-cache-v86.
- Phone (max-width 639px): hero min-height clamp(220px, 36svh, 320px); row posters clamp(118px, 38vw, 160px).
- Landscape with max-height 500px: #heroCarousel is 58svh (200 to 300px) instead of the 16:8 tablet ratio.
- Measured before: 320x640 first poster row at y=708; 844x390 landscape hero 418px and first row at y=705.
- After: 375x812 first row y=628 (was 656); 844x390 first row y=513 (still below the fold; the filter bar takes the space).
- Still open: 320x640 first row at y=680 (below the fold); filter bar height is the cause.
- Product sweep: problems [] at 375 and 768 locally (17 passed each).
- Deployed after the user said "ship".

## v87: first poster row visible on short phones and landscape
- theme.css?v=9 (index.html and sw.js precache). sw.js CACHE_NAME watchvibe-cache-v87.
- Short portrait phones (max-height 720px, max-width 639px): hero padding and title art tightened, "Featured" line hidden.
- Very narrow phones (max-width 359px): language and vibe selects share one row.
- Landscape phones (max-height 500px): the hero is hidden so the poster rows come first.
- Measured (first poster top, bottom bar top):
  - 375x667: 538 (was 554 in the first v86 try, 628 at 812 tall before) vs bar 602. Row heading and ~64px of posters visible.
  - 320x640: 538 vs bar 575 (v86: 590). Row heading and about 37px of posters visible.
  - 844x390 landscape: 267 (was 513 in v86, 705 before). Poster row visible.
- Product sweep (local): problems [] at 320, 375 and 768 (17 passed each).
- Deployed after the user said "ship".

## v88: credits are links (cast and director open that person's filmography)
- index.html: `PERSON_SKIP`, `personNorm`, `personNames`, `personLink`, `openPerson(name, role)` and one delegated click handler on `[data-person]` (names go in data attributes via esc(), never in onclick).
- Title page: Director and Cast names are buttons. Clicking closes the title page and opens the actor modal for that person.
- Person page: curated ACTORS profile if the name matches; else a dynamic profile `person-<normalised name>` built from the local catalogue (cast or director match) and filled by `enrichActor` (TMDB person search: photo, bio, birth details, up to 40 titles). Empty About and vibe sections are hidden; empty list says "No titles found for this person yet." Placeholder names (Director, Showrunner, "... Starrer") are never links.
- theme.css?v=11: link style has no underline, text #FAFAF7, orange on hover and focus; 44px tall on phones.
- tests/product-sweep.js: new check "credits open person pages safely" (links exist, a click opens the person page, a hostile name injects nothing).
- sw.js CACHE_NAME watchvibe-cache-v88. tailwind.css rebuilt.
- Not covered: very rare names with no TMDB match show only catalogue films; real-device touch not tested.
- Deployed after the user said "deploy it".

## Database: analytics event types (applied to live Supabase 2026-11-20)
- Applied supabase/admin_analytics_event_types.sql to project lbtuikgpgcgrizijfiyl as migration `events_allow_game_and_daily_types`.
- `events_type_check` on public.events now allows game_room, game_start, game_conn and daily_done (21 types in all).
- Verified: the constraint definition lists all 21 types; a test insert of the four new types succeeded inside a block that rolled itself back; no test rows were left.
- Closes the open item: those events were previously rejected with a 400. Events sent from now on are stored.

## v89: watchlist bug fixed (films came back after remove and refresh)
- Cause: one film could be saved under two ids (catalogue id and TMDB id from search). Removing one card removed only that id, so the other copy stayed in Want to watch and came back on refresh.
- index.html: `wlKey` (the film, by TMDB id or catalogue tmdbId), `wlHas`, `wlRemoveFilm`, `wlDedupe`. toggleWatchlist, toggleWatched and libMirrorWatched remove every copy; saveWatchlistStore dedupes.
- Startup: setLoggedOutUser always reloads the guest copy (`loadUserWatchlistStore(hadSession)`), so the saved list is not wiped at page start.
- sw.js CACHE_NAME watchvibe-cache-v89.
- Tested locally: duplicate pair merged and removed together; add survives reload; remove survives reload; sweep problems [] at 375, 798 and desktop (18 checks each).
- Not tested: the signed-in cloud sync path (needs a signed-in user).
- Deployed after the user said "yes".

## v90: watchlist removal after sign-out (cloud copy kept the removed film)
- Cause: the cloud save waited 600 ms. A removal followed quickly by sign-out never reached the cloud. The next sign-in then showed the old cloud copy's films again.
- index.html: `flushUserDataToSupabaseCloud()` writes now. The 600 ms timer calls it. `userSignOut()` calls it before Supabase sign-out. A `visibilitychange` (page hidden) listener also calls it.
- sw.js CACHE_NAME watchvibe-cache-v90.
- Tested locally with a stand-in cloud table: remove then sign out at once -> cloud updated -> sign in shows the right list. Sweep problems [] at 375, 798 and desktop (18 checks each).
- Not tested against the real Supabase table; the signed-in flow still needs a check on the live site.
- Deployed after the user asked to deploy autonomously.

## v91: search bar typing lag fixed
- Cause: every keystroke ran the full search and redrew all matching titles at once. A one-letter query matched thousands of films and took up to 460 ms on desktop, far longer on phones, so the typed letters appeared seconds late.
- index.html: `queueUniversalSearch` runs the search 120 ms after the last keystroke (the box still updates at once). The title grid shows the first 48 results and the People list the first 24; the true title count stays in the heading, with a note when results are cut.
- Measured locally: one-letter search 14-24 ms (was 462 ms for "b"). No long tasks while typing.
- Sweep problems [] at 375, 768 and 1440 (18 checks each).
- sw.js CACHE_NAME watchvibe-cache-v91.
- Deployed after the user asked for autonomous deployment.

## v93: title-window animation and design pass
- Title window opens like Netflix's more-info panel (theme.css `dmBackdrop` and `dmGrow`, `playDetailsEnter` in index.html): the backdrop fades in and the window grows out of the tapped poster. Closing is unchanged. Respects reduced motion.
- Design pass (from the taste review):
  - Home: the hero comes first; the language and vibe filters sit below it.
  - Daily Challenge "Play now" and Game night "Start a room" buttons are outlined; orange stays on each screen's main action.
  - admin.html loads theme.css?v=13 (black ground, orange accent).
  - Header wordmark 19px from 1100px wide; 15px below.
  - `#previewSlot iframe { pointer-events: none }` so YouTube's own controls do not show over the trailer.
- theme.css?v=13. sw.js CACHE_NAME watchvibe-cache-v93 (v92 was never set).
- Sweep problems [] at 375, 768 and 1440 (18 checks each). Phone first poster row at 375x667 still y=538.
- Not verified: the YouTube pause icon on the live site; signed-in admin screens.
- Not done from the review: larger poster meta text; single typeface idea.
- Deployed after the user said "Deploy".

## v94: phone fixes (from a real phone screenshot)
- Logo: 24px on phones (theme.css, max-width 767px). Desktop 19px from 1100px, 15px between.
- Games: a gamepad button in the header on phones (`#headerGamesBtn`, md:hidden) and a "Games" chip in the tab row (`mobileTabs`). Tab chips are tighter (px-2.5, 13px) so all five fit at 390px.
- Featured banner: the mute and pause buttons are 32px round buttons at the top right on phones (they were 44px squares at the bottom right, on top of the title). Desktop unchanged.
- Trailer: a "Trailer" button next to View details on touch screens (`data-hero-trailer`, shown by `(hover: none) and (pointer: coarse)`), `heroPlayTrailer()`. It plays the trailer on tap even when data saver or reduced motion is on (`startTrailerPreview` takes `force`), holds the carousel and shows the volume button; "No trailer found for this title." if none. Cause of the silent non-start: the automatic start is blocked by data saver, reduced motion, 2g/3g or low memory, with no message.
- Filters on phones: language and vibe side by side, sort below, reset under (`.wv-filters`, `.wv-toolbar`, `.wv-sort`). After a language or vibe change the page scrolls so the filters stay in view (`wvToFilters`; the banner disappears and the page used to jump).
- Title window on phones: "Where to watch" (max 300px) and "How did it feel?" (max 250px) fold with a "Show ..." button (`dmCollapsePhones`, `.dm-collapsible`, `.dm-more`). Interstellar at 390x844: 3.3 screens down to 2.3.
- theme.css?v=14 (index.html, admin.html, sw.js precache). sw.js CACHE_NAME watchvibe-cache-v94.
- Sweep problems [] at 390, 768 and 1440 (18 checks each).
- Not verified: the trailer playing on a real phone (the test pane counts as a hidden page; only the button path was run); signed-in flows.
- Deployed after the user reported the issues with a screenshot.

## v95 and v96: watchlist removals that stick, banner, trailer
- ROOT CAUSE of "removed films come back after sign out and sign in": syncing combined the two lists (this copy plus the cloud) when this device had no change time, and a copy that still held a removed film put it back and then saved it into the cloud. Nothing recorded that a film was removed. The earlier v90 fix (flush before sign-out) did not touch this.
- Fix: each film's last add and last removal are stored with their time (`userWatchlistAdded/Removed`, `userWatchedAdded/Removed`; keys are `wlKey(id)` for the watchlist, the film id for watched). `stampMerge` and `stampKeeps` merge them: a film stays removed unless it was added again after the removal. Stored locally (`_wl_added`, `_wl_removed`, `_wh_added`, `_wh_removed`) and in the cloud payload (`watchlist_added`, `watchlist_removed`, `watched_added`, `watched_removed`). Removal stamps older than 365 days are dropped; at most 600 per map. `persistWatchlistLocal(touch)` saves without bumping the change time when a merge only read the cloud. Cloud save failures are now logged and retried (3 times).
- Tested with a stand-in cloud: device A adds four films and removes two; a second device with an old copy of all four signs in: the two stay removed and the cloud keeps its list. Re-adding after a removal works and survives sign-out and sign-in. An old cloud copy with no removal records cannot bring back a film removed on this device.
- Existing films already back in a list have no removal record yet: removing them once more records it.
- Banner (phones, below 768px): no View details or Trailer buttons; tap the picture to open the film (`.hero-slide` has the click). Tablet and desktop keep View details (`hidden md:flex`).
- Trailer reveal: some phones ignore the 16 s start. The picture used to stay hidden until the video reached 16 s, longer than the banner stays on one film. It now seeks once to the highlight and shows after 2.5 s of playing. Player load wait: 14 s (muted), 40 handshake tries.
- YouTube header bar over the trailer on phones: the player is zoomed 1.6x (desktop 1.25x) and at least 17% of its height is cut at the top.
- theme.css?v=15; sw.js CACHE_NAME watchvibe-cache-v96.
- Sweep problems [] at 390, 768 and 1440.
- Not verified: the trailer on a real phone; sign-in against the real database (needs a signed-in user).

## v97: phone layout, one Games option
- Featured banner on phones is taller: `.hero-slide` min-height clamp(260px, 44svh, 400px) (was 220 to 320); 371px at 390x844 (was 304). Short phones (max-height 720px): clamp(190px, 31svh, 240px), 207px at 375x667; first poster row still clear of the bottom bar (y=524, bar 602).
- Filters (language and vibe) sit lower: 28px under the banner and 30px above "Streaming now" (the gap below them was about 100px): `div.space-y-5 > #wvFilterBar { margin-top: 28px; margin-bottom: -26px }` on phones only.
- One Games option on phones: the gamepad button in the header (`#headerGamesBtn`). The "Games" chip is removed from the tab row (`mobileTabs`), whose chips are back to px-4 / text-sm; four chips fit. Desktop is unchanged (its own Games nav item; header button is md:hidden).
- theme.css?v=17; sw.js CACHE_NAME watchvibe-cache-v97. Sweep problems [] at 390, 768 and 1440. Desktop hero 546px, unchanged.
- Deployed after the user asked for these changes with a phone screenshot.

## v98: "Marquee, refined" redesign (desktop and phone)
- Built from the Design canvas "WatchVibe Redesign: Marquee, refined". theme.css v18 appends a new layer (soft 8/12px radii, pill chips, Barlow Condensed sentence-case headings, tokens bg #0A0A0B / surface #141418 / line #26262C).
- Header: text nav, search pill with "/" hint from 1100px, avatar-only profile button, 68px bar. Watchlist and Games labels show from lg.
- Hero: rating chip, certificate, synopsis (768px+), Play trailer (`heroPlayTrailer`), Watchlist toggle (`heroWl`), More info (desktop only). Segment bar and arrows along the bottom on desktop; on phones a rounded card with the progress bar on top and Play trailer plus "+" only. Tapping the picture still opens the film.
- Mood chips under the banner (`.wv-moodrow`, phone copy `.wv-moodphone` scrolls above it); matches render under the chips (`#aiVibeResultsSection` moved into `.wv-top`). Language and vibe selects sit beside the chips on desktop.
- Posters (`posterCard`): rating chip on the picture, one-line title, coloured mood tag plus year and genre.
- Phone Games: still one option, the header gamepad.
- sw.js CACHE_NAME watchvibe-cache-v98. Sweep problems [] at 390, 768, 1440.
- Not done: "Under 2h" chip; phone bottom bar keeps orange icons.

## v99: bigger WatchVibe wordmark (today's progress)
- Header wordmark top left is larger: 28px on phones (was 22), 30px on tablets (was 22), 36px from 1100px (was 24). theme.css?v=19, sw.js CACHE_NAME watchvibe-cache-v99. Checked live at 1024px: no overflow in the nav or page.
- Today in short: v98 "Marquee, refined" redesign (desktop and phone) shipped and pushed (commit 43a53b4); v99 wordmark size.
- Open: the phone hero keeps Play trailer and "+" buttons from the design (earlier request was to remove them; user can ask to drop them); no "Under 2h" chip; phone bottom bar icons are still orange; revoke the exposed GitHub tokens; the four stale watchlist films (Interstellar, Breaking Bad, Parasite, Stranger Things) need removing once more.

## v101: hover card and poster ratings match (urgent fix)
- Bug: the hover card showed the TMDB/local score (e.g. The Godfather 8.7) while the poster showed the IMDb rating (9.2). Hover card now uses the same IMDb number (window.wvImdbRating in index.html) and loads it when opened; blank until IMDb has loaded, never a TMDB number.
- Posters that were waiting for a TMDB match (data-rtl) now fill in as soon as their IMDb rating arrives, so a poster no longer stays blank while the hover card shows a number.
- Files: index.html (imdbApply, wvImdbRating, wvImdbEnsure; hover-card.js?v=3), hover-card.js, sw.js CACHE_NAME watchvibe-cache-v101.
- Checked live: syntax OK; product sweep problems [] at 375, 768 and 1440; hover card and poster ratings matched on every title sampled (the rest were blank on both sides until IMDb loaded).
- Not done: a poster whose IMDb rating has not loaded yet stays blank until it does, by design.

## v102: one profile control (account menu)
- Desktop had two profile icons (the "Profile" nav item and the avatar button). The nav item (`#desk-tab-profile`) is removed; the avatar button (`#cloudAuthBtn`) now opens an account menu (`toggleAccountMenu`, `closeAccountMenu`, styles `.wv-acct*` in theme.css).
- Menu: avatar, name, email (Guest: "Sign in to sync across devices"), vibe persona chip once something is watched, Watchlist and Watched counts, rows for Your profile, Watchlist, Taste Match, Daily Challenge, and Sign out or Sign in or create account. Closes on outside click and Escape; focus moves into the menu.
- Phones: the header avatar is hidden (the bottom bar already has Profile, which holds the sign-in button), so there is one profile control at every width.
- theme.css?v=20, sw.js CACHE_NAME watchvibe-cache-v102 (v101 was the hover-card rating fix from another session). Sweep problems [] at 390 and 1440; syntax check passes. Checked live: menu opens, no Profile nav item.
- Not verified: the menu with a real signed-in account (tested with a stand-in session); the taste-skill design tools were not run, the menu follows the v98 design tokens.

## v103: one vibe picker, better matcher, real Trending stars
- ONE vibe picker: the mood chips under the banner (+ "Under 2h" chip) and a describe field (`#aiVibeInput`, `.wv-describe`) replace three places (chips, the "What are you in the mood for?" card, and the Vibe select in the filter bar). Matches open straight under the chips. The Vibe select is gone (language select stays); `setTopVibe` and `browseVibe` still exist for links.
- New matcher (`runAiVibeMatcher`, `aiMoodFit`, `AI_MOODS` profiles, `AI_MOOD_HINTS`): each mood has genres that fit and spoil it (a first-listed genre counts more), plot words, a rating floor and the title's own vibe tag. Several moods must all fit (geometric mean). Typed text adds title/cast/director/genre matches and TF-IDF plot similarity (`synVec`/`synCos`), and words like "cry" or "funny" switch on a mood. Quality = vote-weighted rating. Watched films are left out, `userTaste()` nudges the order, and the final eight are varied (one per franchise, at most four of one lead genre). It no longer uses the placeholder vote splits. Runtime-only ("Under 2h") works too. Checked by listing results for each mood, mood pairs, and typed requests (cozy rainy night, nolan).
- Trending stars (`starsInner`, `hydrateStars`): real, from TMDB trending and popular people, only actors who have films in our catalogue, cached per day (`watchvibe_stars_v2`); falls back to the lead actors of recent, well-voted catalogue films. Cards open the real profile (`data-person`, `openPerson`). The old hard-coded ACTORS stats (box office, "hype") are no longer shown on the home page.
- theme.css?v=21, sw.js CACHE_NAME watchvibe-cache-v103. Sweep problems [] at 390, 768, 1440; syntax check passes.
- Not done: the phone hero buttons question, orange bottom-bar icons, token revoke, four stale watchlist films. Not verified: matcher quality on real users' taste (tested without watch history).

## v104: mood pages (a full page of films per mood, from TMDB)
- Clicking a mood chip (or typing in "Or describe it", or "Under 2h") opens a MOOD PAGE: nothing else on it (no banner, rows, stars or cards), just the chips, the describe field, the language select, a heading and a grid of 60 films, with "Show more films" adding 60 more. Code: `openMoodPage`, `mpLoad`, `mpFetchState`, `mpUrl`, `moodPageHtml`, `MOOD_SRC`, `MP` state. "All moods", Home and the category tabs return to the home page.
- The films come from TMDB's own catalogue (discover by genre and story keywords, best audience rating first with a vote floor), NOT from WatchVibe votes. Each mood in `MOOD_SRC` has an ordered list of sources, strict first (e.g. cry: Drama tagged tearjerker, grief, terminal illness, death of a loved one, heartbreak, loss of loved one, leaving out action, crime, comedy, sci-fi, horror), then broader ones, so the page keeps going. Keyword ids are looked up once with TMDB's keyword search and cached (`watchvibe_kw_v1`). Several moods are interleaved. The language select and "Under 2h" (`with_runtime.lte=120`) apply.
- Typed text: words like cry or funny switch on moods (`AI_MOOD_HINTS`); other text searches by keyword and TMDB title search.
- Films not in the catalogue are built from the TMDB row and registered in `DYNAMIC_MEDIA` (id `tmdb-m-<id>`, same as the featured picks); the poster shows the IMDb rating when it loads.
- If TMDB cannot be reached, the page falls back to the local matcher (`runLocalVibeMatcher`, up to 60) and says so.
- Header wordmark is larger (28px phone, 30px tablet, 36px at 1100px+) was v99.
- theme.css?v=22, sw.js CACHE_NAME watchvibe-cache-v104. Sweep problems [] at 390, 768, 1440; mood page has no sideways scroll at 390.
- Not verified: the page for the Indian-film mood mix (results are global unless a language is chosen); TMDB rate limits under heavy use.

## v105: mood filter redesign (one mood at a time)
- Audit finding: several moods at once did not combine, they interleaved unrelated films (all six gave 328 mixed titles; cry + laugh alternated sad and funny). The describe box found 1 film for "something with dinosaurs" and duplicated the header search. Both are gone.
- ONE mood at a time: `toggleAiMood` selects a mood, tapping the chosen one clears it (the chip shows an x). No "All moods" chip. "Under 2h" is a modifier (it also works alone: "Films under 2 hours").
- Mood page toolbar (sticky under the header): mood chips; second row Movies | Series toggle, Under 2h (movies only), language select, sort (Top rated, Newest, Most popular). Each mood has a one-line description, a film count, and films load as you scroll (IntersectionObserver on `#mpSentinel`, plus a "Show more" button).
- Series: `MOOD_TV` holds TMDB's TV genre sources (TV has no Romance/Thriller/Horror genres); items get ids `tmdb-tv-<id>`, type Series.
- Address: `#mood=cry&type=series&sort=new&lang=hi&rt=1` (`mpHash`, `mpPush`, `mpFromHash`; popstate and load). Back, refresh and shared links work; clearing the mood returns to the home page and the hash goes away. Auth error hashes are untouched (they use `#error=`).
- Remembered per visit: `MP_CACHE` (24 pages) makes reopening a mood instant (35 ms measured). Keyword ids stay cached in `watchvibe_kw_v1`.
- The home page keeps one chip row (moods + Under 2h) and the language select. The phone mood pills scroll sideways.
- theme.css?v=23, sw.js CACHE_NAME watchvibe-cache-v105. Sweep problems [] at 390, 768, 1440; mood page has no sideways scroll at 390, 768, 1440.
- Not verified: series quality for every mood (TV discover returns fewer strict matches); the Newest sort on series with a high vote floor starts at 2024.

## v106: Daily Challenge showed the wrong film after a missed "which came out first?" question
- Bug: in the "Which of these films came out first?" question (kind `year`) the correct option is the earliest of four films, but the result picture, poster and title always showed the film the round was built from, which is one of the other (incorrect) options. In all 6 such questions across the three levels the two differed (e.g. asked Forrest Gump, correct answer Romancing the Stone).
- Fix in `renderDaily`: for kind `year`, once the question is done the result shows the correct option's film (`ans`, looked up by the option's new `id` from `dcBuild`). Other kinds were checked: scene, zoom, cast, plot (the shown film is the answer), director and lead (the shown film is the subject, and the correct name is printed as "answer: ...").
- Checked the other games in games.js: Draw the Movie reveals the drawer's word, Movie Fibber always shows the real film, Who's the Impostor shows both films with labels. No change needed.
- Verified by building all year questions (6 of 6 differ) and rendering a missed one: the page now has the correct film's backdrop and title and not the asked film's. Sweep problems [] at 798 px wide pane.
- sw.js CACHE_NAME watchvibe-cache-v106 (theme.css stays v23).

## v107: home shelves (Netflix-style rows, a much longer home page)
- Problem: the home page had only three category rows (Indian cinema, Series, Stand-up) of 14 to 16 titles, then the stars row and the end.
- Now 20+ shelves built from the whole catalogue by rules (`HOME_DEFS`, `buildHomeRows`, ~50 ms): Top 10 films right now (numbered), Streaming now, Picked for you (only after 3+ saved or watched titles, uses `userTaste`), New releases, Bollywood blockbusters, South Indian cinema, Browse by genre (tiles), Critically acclaimed, Mind-bending thrillers, Laugh-out-loud comedies, Tearjerkers, Edge-of-your-seat action, Sci-fi and fantasy, Crime and mystery, Family and animation, Romance, Hidden gems, Korean cinema, Anime, Series worth bingeing, Horror, True stories and history, Regional (if enough), Quick watches, Timeless classics, World cinema, Stand-up. Each shelf holds up to 40 titles (was 14 to 16) and "See all" opens up to 400 in the grid view (`HOME_ROWS.byKey`; genre tiles open `genre:<Name>` lists). A title appears in at most two shelves. Page height about 13,900 px at 1440 (was about 3,000).
- Design (taste skill principles: one system, three card shapes, quiet motion): poster shelves, wide backdrop shelves (New releases, South Indian, Tearjerkers, Crime, Hidden gems, True stories), and a numbered Top 10 with outlined numerals. Row header with a quiet "See all >" link, Netflix-style side arrows that appear on hover only when there is more to scroll (`shelfArrows`, desktop pointers only), a fade at the right edge, snap scrolling, genre tiles that use a real backdrop of each genre's best film. The Daily Challenge and Game night cards sit between shelves so the page is not one long wall of posters. Reduced motion respected.
- Efficiency: the first four shelves render at once, the rest as they near the viewport (`initLazyShelves`, IntersectionObserver, rootMargin 1400px; placeholders `.wv-lazy`; the cached home page re-arms it). Posters and backdrops are lazy and use smaller sizes (w342 posters, w780 backdrops).
- Shelf rules are in `HOME_DEFS` (filter `f`, score `sc`, `fmt`). To add a shelf, add an entry and put its key in the order list in `homeShelvesHtml`.
- theme.css?v=24, sw.js CACHE_NAME watchvibe-cache-v107. Sweep problems [] at 390, 768, 1440.
- Not verified: the Picked-for-you shelf with a real history (tested without one); hover arrows on a real touch-and-mouse laptop.

## v108: phone audit (Galaxy S25, 360 x 780) and fixes
- Method: every page (home, mood page movies and series, Explore, Watchlist, Profile, Taste Match, Daily intro and question, title window top and bottom, sign-in, Vibe Deck, Game night) checked at 360x780 with a script (sideways overflow, tap targets under 40 px, text under 12 px, broken images, vertical gaps) plus a screenshot of each. Then product sweep at 320, 360, 390, 412, 768, 1440: problems [].
- FIXED
  - Featured banner picture was almost hidden on phones: a side gradient and a heavy bottom gradient covered a narrow card. The side gradient is off on phones and the bottom one is lighter (text shadow keeps the title readable).
  - Trending stars were squashed (photos not round, names overlapping) on phones: the credit-link rule `button[data-person]` (inline-flex, 44 px) also hit the star cards. Star cards have class `wv-star` and keep their block layout.
  - Home: the language select sat alone in half a row; now full width.
  - Touch targets: chips and the All/Movies/Series tabs 40 px, Movies/Series switch 40, hero mute and pause 40, progress bars have a 36 px hit area, "See all" 40, footer links padded.
  - Text: nothing under 12 px any more (card tags and year lines were 11 px, about 260 elements per page). Poster titles may use two lines so long names read in full.
  - Mood page: only the mood chips stay under the header while scrolling (the three-row bar took a quarter of the screen); the filters scroll away.
  - Title window: cast and director names have a 40 px touch area without tall gaps, shown as a wrapping row without stray commas (`.wv-credits`, `.wv-sep`).
  - Explore: "Browse by vibe" (five tiles, one alone on the last row) is now "Browse by mood" with the six moods, opening the mood pages; the vibe-tag chips (Mind-blowing, Must watch, Emotional) are removed from the pills; its Trending stars now use the real list (`starsInner`) instead of the old fixed actors; the search box text is shorter ("Search films, series, people") so it is not cut off.
- NOT FIXED (decide next)
  - Taste Match, Watch together and Daily have no link in the phone bottom bar (reachable from the home cards and the desktop menu only).
  - The Vibe Deck buttons use their own red, green, orange and teal tints and "Want to watch" wraps to two lines.
  - The sign-in sheet's Discord button is blue-purple (brand colour of Discord).
  - The title window sheet leaves the page header faintly visible above it.
  - Top 10 numerals are partly covered by the poster on a 360 px screen.
- theme.css?v=25, sw.js CACHE_NAME watchvibe-cache-v108.

## v109: "Wall and Index" redesign, light/dark
- New `swiss.css?v=2` (after theme.css): Switzer + IBM Plex Mono, square hairline look, blue accent, tokens for dark and light (`html[data-theme]`, stored as `wv_theme`, header sun/moon button, default dark).
- Home top: Tonight's poster wall (numbered snap posters, arrows, progress bar) with a Now showing panel (Play trailer opens the title window, which starts the trailer; Open film; Watchlist). Mood chips re-sort the wall live; "All ... films" opens that mood's full page. Under 2h filters the wall. Featured daily picks still lead the wall. Old hero carousel code kept but not mounted.
- Everything else unchanged: shelves, Top 10, mood pages (#mood=), language filter, watchlist, daily, games, stars, account menu. theme.css hard-coded dark colours now follow variables.
- Checked: product sweep problems [] at 375/768/1440 (dark) and 375 (light). sw.js cache v109, swiss.css precached.

## v110: wall look "Clean" is now the home look
- Poster wall: Clean look (small label, title + Play trailer + Watchlist, much bigger posters, moods under the wall, language select beside the chips on wide screens). Tighter gaps between shelves. `?wall=now|glow|stage|clean` shows the other looks with a demo switch (not linked anywhere).
- Top menu keeps icons only between 1500 and 1799 px (mono caps were too wide). swiss.css?v=10, cache v110.
- Checked: product sweep problems [] at 1900/1600/1440/768/375 (dark) and 375 (light).

## v111: wall demo switch removed, posters sized to the screen
- Removed the ?wall= demo switch and the Glow, Stage and old looks (JS and CSS). `<html data-wall="clean">` is fixed. swiss.css?v=12, cache v111.
- Poster width = min(17vw, (100vh - 250px) / 1.5), 200-380 px: whole poster, title and chips fit on the first screen at any desktop size.

## v112: Cabinet Grotesk headlines + motion
- Fonts: Cabinet Grotesk 700/800 (Fontshare, free licence) for headlines, poster names, wordmark; Switzer stays for body, Plex Mono for labels.
- Motion (all off for prefers-reduced-motion): title and facts rise into place when the film in front changes; posters arrive one by one; mouse-only poster tilt with a light; chip colour sweep on hover; shelves fade up on scroll (scroll-driven, no JS). swiss.css?v=13, cache v112.
- Checked: product sweep problems [] at 1864 and 375.

## v113: Daily and Game night redesign, Top 10 in poster size, bigger wall heading
- Daily challenge: full-width Swiss layout (huge headline, count-up stats, numbered level cards with progress line, boards below); in-round and result pages get the same header/stat style and wider column.
- Game night lobby: two columns (headline + name/room form, three numbered game cards). games.js?v=5.
- Posters now come in two formats: portrait 2:3 and wide 16:9. Top 10 uses the portrait size with the rank on the picture (top10Card kept but unused).
- "Tonight's poster wall." heading is a large Cabinet Grotesk headline. swiss.css?v=16, cache v113.
- Checked: product sweep problems [] at 1864, 1500, 768, 375.

## v114: Vibe Deck removed, Watchlist redesign, bolder Home/Movies/Series/Stand-Up
- Removed the Vibe Deck (swipe cards) completely: header button, phone bottom-bar Swipe button, "More" menu item, modal, functions, the S shortcut. (Taste Match keeps its own swipe flow.)
- Watchlist page (Want to watch, Watched, My reviews): new header with a huge title and the three sections as big counter tabs, hairline controls, posters in an auto-fill grid with 01, 02... numbers, bigger titles, square buttons, Swiss rows for list view and reviews, new taste panel and empty states.
- Home / Movies / Series / Stand-Up: 14px bold in the top bar (from 1100 px), 46px high bold segmented control on phones.
- Light mode: body text colour fix (unclassed text stayed light), level tag colours. swiss.css?v=18, cache v114.
- Checked: product sweep problems [] at 1864, 1500, 768, 375; a full Daily round played to the result page.

## v115: Watchlist tabs fix
- Bug: with an empty watchlist the "Start with these" row stretched the page grid, pushing the Want to watch / Watched tabs off screen to the right on wide screens. Fixed with minmax(0,1fr) tracks (watchlist and Daily).
- "My reviews" tab is now always visible; signed-out it shows a Sign in message. swiss.css?v=19, cache v115.

## v116: top-bar navigation fixes + film window redesign
- Movies / Series / Stand-Up now switch to the home page first (they only redrew the current page, so on Watchlist, Daily, Explore... nothing changed).
- Game night opens below the top bar (#gnRoot top 68px / 56px on phones) so the top tabs stay reachable. Using the top bar while it is open leaves the lobby; inside a live room it asks "Leave this game room?" first (gnGuard in goHome, setTopCategory, switchTab).
- Film window (title details): wide two-column layout (actions, where to watch, synopsis, verdict and reviews | poster and facts), big Cabinet Grotesk title over the trailer, square buttons, "More like this" below. Same ids, so trailer, availability, verdicts and reviews code is unchanged. swiss.css?v=20, cache v116.
- Checked: product sweep problems [] at 1864, 1500, 768, 375; navigation clicks from Watchlist, Daily and Game night.

## v119: film window shows the whole trailer
- The title no longer sits on top of the trailer: the trailer is a full 16:9 picture (width capped so it fits the window height), the title, logo and facts sit in a dark band below it. The player is only zoomed 7 percent (data-fit) instead of 25 percent plus a 17 percent top crop, so nothing important is cut. Applies to every title. swiss.css?v=23, cache v119.

## v120: security hardening
- Database (Supabase, applied as migrations security_admin_check_server_side and security_events_limit_grants_search_path): is_admin() now checks the signed-in user's confirmed email in auth.users against public.admins (no longer trusts user_metadata); profiles admin policy uses is_admin(); events table: per-session limit of 120 inserts a minute and 2,000 a minute overall (trigger events_rate_limit); trigger helper functions and admin tools no longer callable by anonymous visitors; daily_submit signed-in only; search_path pinned. Tested: admin true, ordinary user false even with forged user_metadata, forged token false, limiter stops at 120, review link guard still runs.
- OMDb key moved out of the code into the Cloudflare Pages secret OMDB_KEY (functions/api/imdb.js has no fallback). The old key is still in Git history, so replace it with a new key: `wrangler pages secret put OMDB_KEY --project-name watchvibe`.
- _headers: HSTS 2 years with subdomains, COOP same-origin-allow-popups, more Permissions-Policy items, X-Permitted-Cross-Domain-Policies.
- DEPLOY_GUIDE.md moved from the public folder to docs/. Debug console.log calls removed (index.html, sw.js). Cache v120.

## v121: API rate limits (replaces the first, leaky cache-based counter)
- Each /api function now asks api_rate_hit() in Supabase (atomic, shared) before it spends upstream quota: imdb 120 lookups a minute per visitor, links 40, featured 12; cache hits are free. Over the limit gives 429 with Retry-After. The visitor's IP is only stored as a salted hash (salt = Pages secret RATE_SECRET; same value in table app_secrets, which nobody can read through the API). If the counter is down the request is allowed.
- functions/_middleware.js now only refuses non-GET methods (405).
- Tables api_hits and app_secrets have row-level security with no policies; old rows are cleaned up by the function itself.
## OMDb key replaced
- The OMDb key in the OMDB_KEY secret is a new one (requested from a new mailbox and activated). The old key is no longer used by the site; it is still in Git history and OMDb cannot revoke keys, so it stays usable by anyone who finds it.

## v122: filters that combine (genre, era, language, mood, type, runtime, sort)
- Filter page: new Genre and Era selects next to Language and Sort; every filter narrows the same TMDB list, with or without a mood (genre-only, language-only, era-only pages work). Era options: decades, before 1950, 1950s and 1960s, 1970s and 1980s, before 1980. Older films and non-English films get a lower vote minimum so the list is not empty. Address keeps all of it (#genre=drama&era=c5060&lang=bn). Clear all button; friendlier empty message.
- Home filter bar also has Genre and Era (they open the filter page). Series list only genres TMDB has for TV.
- Tested: Drama + Bengali + 1950s and 1960s (Satyajit Ray classics), Action + top rated, Cry + Romance + under 2h, adding a mood on top, series switch, hash restore. swiss.css?v=26, cache v121.

## v123: filters fix (wrong-language results, vanishing mood chips)
- Bug: when a mood was too strict for the other filters (e.g. Cozy + Comedy + 2020s + Hindi) the page found nothing and silently switched to WatchVibe's own catalogue, which ignored language, genre and era (English films under a Hindi filter). Now: a mood that is too strict is widened with its own exclusions plus the other filters; "nothing matches" is shown as such; the local catalogue is used only when TMDB cannot be reached and then it is narrowed by every filter.
- Bug: picking a language from the home page opened the old plain grid, so the mood chips vanished. A language alone now opens the filter page (chips, genre, era, language, sort all stay). The Movies/Series/Stand-Up list also shows the mood chips; a mood picked from Series stays on series.
- Tested a matrix (Cozy+Comedy+2020s+Hindi: 53 Hindi films from 2020 on; Cry+Hindi; Laugh+Bengali+1990s; Hype+Action+Korean; Drama+Bengali+50s/60s; Tamil only; an impossible mix shows no-results). swiss.css?v=27, cache v122.

## v124: leaner, smarter filters
- Era is now five short choices (2020s, 2010s, 2000s, 80s and 90s, Before 1980); old addresses with the long list still open the nearest choice. Sort is two choices (Top rated, Most popular): Newest is what the era filter is for.
- Filters that lead nowhere are not offered: on the filter page every genre, era, language and mood is checked against TMDB with a quick count under the other filters in use, and the ones that would give no films are hidden (the chosen one always stays). If TMDB cannot be reached every option stays. Counts are remembered for the visit.
- Tested: Bengali only, Korean before 1980, Telugu + Western, Hype + Romance + before 1980 (hidden options match the empty combinations); sweeps clean at 1864/1500/768/375. swiss.css?v=28, cache v123.

## v125: faster film window, pages match the Swiss look
- Film window opens faster: backdrop 0.12 s, card 0.22 s, staggered head/actions (Animation Dictionary style); the poster, backdrop, providers and extras are warmed when the mouse rests on a card (90 ms) or on touch-down (`warmTitle`).
- Taste Match, Profile and Explore rebuilt in the Swiss style (dcl header, hairline cards, square buttons, mood tiles); square buttons, toast and dialogs everywhere (`swiss.css` page-sync block).
- Filter bar overlap onto the mood chips now only at 1800 px and wider.
- Known: at ~1300 px the top menu scrolls inside its own bar (labels collapse to icons); not fixed.
- swiss.css v30, sw cache v125.

## v126: trailer fills the film window
- No black edges: the player is scaled 1.34x to cover the frame, cropped evenly; frame is full width (max height viewport-170px). swiss.css v31, cache v126.


## v128: film window layout F, smoother opening, faster loading, more films
- Film window (layout F): trailer capped at 58% of the screen height, then title + Watchlist/Watched, then one big tile per streaming service (first one in the accent colour; opens the service). The full "Where to watch" list with the region picker stays below. Layout E (trailer shrinks to a corner after 8 s) is still in the code, switched off with `DM_LAYOUT` in index.html. Phones use a stronger zoom (1.55) to hide YouTube's own strips.
- Opening animation: only fade + slide (no scale, no clip-path, no backdrop blur); the trailer player loads after the animation ends; poster stagger capped at 260 ms; scroll-driven shelf animation removed.
- Loading: unused Anton/Barlow font preloads replaced by Switzer 500 and Cabinet Grotesk 800; "Streaming now" lookups start 700 ms after the first screen with 4 at a time; `_headers` gives vendor files, swiss.css, theme.css, games.js, hover-card.css and catalog_extra.json a one-year immutable cache (they are versioned with ?v=, so BUMP THE VERSION whenever they change).
- Films: `scripts/add_more_films.mjs` adds Hindi, Bengali and English films without duplicates (TMDB id and title+year, against index.html and catalog_extra.json); `CAT.v` bumped.
- swiss.css v33, sw cache v128.
- Films added: Hindi 1,270 to 2,170; Bengali 291 to 367 (TMDB has few more with full data); English 3,400 to 4,600. 0 duplicate ids or title+year. CAT.v 3, sw cache v129.


## v130: rating sheet flicker
- Cause 1: the whole sheet was rebuilt (card opening animation replayed) when the saved answers arrived from the server; now filled in place. Cause 2: every pick redrew all options and replayed the tick animation on the selected ones, with a big outline pop; now only the picked option animates (0.18 s, tiny). Cause 3 (mine, v125): the dialog style boxed every inner block of the sheet; removed. swiss.css v34, cache v130.


## v131 - launch-readiness pass (24 Nov 2026)
- Delete my account: Supabase function `delete_my_account()` (authenticated only; every user table cascades from auth.users) + "Delete my account" button on Profile (`userDeleteAccount`, confirm dialog).
- New /terms page; /privacy rewritten in the Swiss look and updated (abuse-protection hash, OMDb/JustWatch/YouTube, in-app deletion). Shared `legal.css`. Footer links Privacy + Terms; sitemap lists terms.
- IMDb ratings now refresh daily: edge cache 7 days -> 1 day (`functions/api/imdb.js`), browser cache 14 days -> 1 day.
- Audit notes: DB functions were already guarded (`api_rate_hit` needs a server secret, list functions clamp their inputs); OMDb key already lives only in the Cloudflare secret (old key remains in git history); TMDB limits per IP, so no proxy built.
- Still manual: catalogue (ratings/votes/new films) is rebuilt by scripts, no scheduler. Domain switch needs canonical/og/sitemap/robots/ld+json URLs changed.
- Not verified: real signed-in delete (sign-in is the owner's); leaked-password protection is a Supabase dashboard toggle.

## v132 - daily catalogue refresh (24 Nov 2026)
- `scripts/refresh_daily.mjs` writes `web_live_build/catalog_fresh.json`: today's TMDB rating for every catalogue film/series (only where it differs from the built-in value) plus films released in the last 60 days (hi/bn/en) that are not in the catalogue yet (capped at 300, `rel` = release date). Takes ~10 min, never invents data (incomplete films are skipped and retried next day). Aborts the ratings part if >25% of lookups fail.
- App: `loadFreshCatalog()` runs inside `loadExtraCatalog()`; updates only `rating` (NOT totalVotes) and flags new films `__fr`; `dcBase` skips `__fr` so the Daily Challenge stays identical for every player.
- sw.js: `/catalog_fresh.json` is network-first (cache v132); `_headers`: no-cache for it.
- `.github/workflows/daily-refresh.yml`: runs at 03:00 IST, refreshes, commits and deploys. NEEDS the repo secrets CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (owner adds them; same values as the local .env). Without them it still commits the data but skips the deploy.
- Left as it was: catalog_extra.json and the built-in list only change when scripts are run by hand (they are cached for a year, keyed by CAT.v).
- The workflow file is kept at `scripts/daily-refresh.workflow.yml` because the stored GitHub token has no `workflow` scope and GitHub refused the push. To activate it: copy it to `.github/workflows/daily-refresh.yml` (via the GitHub web editor, or after giving the token the `workflow` scope) and add the two Cloudflare secrets.
- **Scheduling (done, v132):** Windows scheduled task "WatchVibe daily refresh" (user-level, no password) runs `scripts/daily_refresh.ps1` every day at 09:00 and at every sign-in, with catch-up when the PC was off. It refreshes `catalog_fresh.json`, deploys with the local Cloudflare login (deploy.py), commits and pushes the data. Runs at most once a day, skips if the project has other uncommitted changes (never ships half-done work), retries at the next trigger on failure. Log: `logs/daily_refresh.log` (git-ignored). Tested end to end: refresh 3 min, deploy ok, pushed. Needs the PC on at some point each day. The GitHub workflow in `scripts/daily-refresh.workflow.yml` is an optional alternative (needs a token with `workflow` scope and the two Cloudflare secrets).
- Stop it with: `Unregister-ScheduledTask -TaskName 'WatchVibe daily refresh' -Confirm:$false`

## v133 - calm start (no flicker on first open) (24 Nov 2026)
- Cause (measured with a probe that logged every `#mainViewport` rebuild on a first visit): the home page was wiped and rebuilt FOUR times in the first ~1.2 s locally (slower, spread over 3-5 s on real connections): the first draw, `loadExtraCatalog` finishing, the silent daily TMDB sync (`triggerLiveRefresh(true)` -> `refreshViews()` in `finally`), and `/api/featured` arriving. While picks were loading the poster wall also filled itself with OTHER films and then swapped them for today's picks. Every rebuild re-created the wall and replayed its entrance animations.
- Fix: background arrivals now call `refreshViewsBg()` (index.html, next to `loadExtraCatalog`): waits up to ~4.5 s for catalogue + featured, merges everything into ONE redraw, never redraws while typing / scrolled away / on a "see all" list; `setRegion(..., 'ip')` and the silent sync use it too. While today's picks load, the wall shows `wallSkeleton()` (same size as the real wall within 0.3 px at 375/768/1440; numbers 01-06 outlined). A redraw over an already-finished page adds `.wv-calm` (swiss.css v35) for 1.6 s so no entrance animation replays.
- Result (probe): first visit 4 redraws -> 2 (skeleton -> today's picks, never a wrong film); returning visit 2 redraws, wall never changes, 0 running animations after the swap.
- Cache v133, swiss.css?v=35. Not measured: real-network timing on a phone (pane throttling), the live site after deploy is checked separately.

## v134 - stale stylesheet, game-room Leave, rating-sheet toggle (25 Nov 2026)
- Broken account window for one user (single-column window, logo and title side by side, icon grid one per row): cause found by reproducing it. tailwind.css was the only stylesheet with no version in its address; the service worker returned its saved copy first (stale-while-revalidate), so a visitor who came back after a gap got the NEW page with a tailwind.css saved before 17 Nov 15:23, which lacks `grid-cols-4`, `md:flex-col`, `md:grid-cols-[0.9fr_1.1fr]` (swapping that old file into the current page reproduces the screenshot exactly: window 828 px tall instead of 577).
- Fix: `scripts/stamp_css.py` (run by deploy.py after the CSS build) puts the content hash into every address (`/tailwind.css?v=<hash>` in index.html, admin.html, sw.js precache), so an old copy can never be paired with a new page. sw.js now serves ALL same-origin .css/.js (and catalog_fresh.json) network-first (versioned ones come straight from the browser cache), saved copy only offline. Cache v134.
- Game room "Leave" (games.js `gnLeaveRoom`, games.js?v=6): goes back to the Game night page (name, Create a room / Join, the three games) instead of closing everything to Home. The X on that page still closes it.
- Rating sheet (`rateSheetTier`): tapping the selected "How was it?" option again clears it (feelings already did); hint "Tap again to clear." added.
- Not verified: the real stale-cache path on the user's own device (reproduced with the old file instead); real 2+ player room.

## v135 - one "Where to watch" (25 Nov 2026)
- The film window listed the same services twice (provider tiles under the trailer AND a long "Where to watch" list lower down). Now ONE place: `renderProviderTiles` shows a logo tile for every service you can stream (subscription / free, de-duplicated by normalised name so "Sony Liv" = "Sonyliv") and a compact row of logo chips for rent or buy. The long list is removed; `#wtwSection` stays as one thin line (region picker, source of the region, JustWatch credit, "See all options") and still carries `data-item` for the direct-link upgrade and click tracking. Not available / failed lookups keep their messages. Phones: 2 tiles per row. swiss.css v36, cache v135.
- Tested: sweep clean at 375/768/1440, film window has no sideways scroll at any width, empty and rent-only states render.

## v136 - Trending stars + game banners restyled, edit profile (name + picture) (25 Nov 2026)
- Trending stars: portrait cards in the poster-wall style (`.wvs-*`): 3:4 picture, big outlined rank number, name in Cabinet Grotesk, "known for" in Plex Mono, accent outline + lift on hover, scroll-snap row. Markup in `starsCards` / `starsInner`.
- Daily Challenge and Game night home banners (`dailyCardHtml` / `gamesCardHtml`, `.wvb-*`): outlined big number (day number / 03), headline, three square level cells with progress bars (Daily) or the three game names (Game night), solid "Play now" / "Start a room" button. Phones hide the big number and stack.
- Edit profile: Profile page has an "Edit profile" button and a camera badge on a now ROUND picture; the account window has "Edit name and picture". Window (`profOpenEditor`, `pe*` functions, `.pe-*` CSS): custom name (2-24 chars, no links/e-mails/markup, `profCleanName`) and picture upload with move/zoom inside a circle (drag, pinch, wheel, slider, arrow keys) saved as a 256 x 256 JPEG (~7-40 KB).
- Data: new `profiles.display_name` and `profiles.photo` (migration `profile_display_name_and_photo`; CHECK constraints: name 2-24 chars, photo must be a `data:image/jpeg;base64,` string of at most 100,000 chars). Only the owner can read/update their row (existing RLS); the picture is NEVER published (not on reviews, which still show first name + icon). Cached on the device per user (`watchvibe_prof:<id>`) and removed on sign-out. Picking a preset icon removes an uploaded picture. Custom name wins over the provider name (`nameCustom` skips `sanitizeRealUserName`).
- swiss.css v37, cache v136. Tested: clean-page sweep at 375/768/1440, no overflow of stars/banners/editor/profile at any width, editor flow with a stubbed database (crop output 256 x 256, save payload, constraints present). NOT tested: a real signed-in save to the database (sign-in is the owner's), HEIC files, a real phone's touch pinch.

## v137 - retention moments + nice touches (25 Nov 2026)
- Tonight's pick: "Pick for me tonight" button first in the poster-wall chip row (`data-wall="pick"`). Overlay `#pickOv` (`tonightPick`, `pickRank`, `pickRender`, `.pk-*`): a poster reel spins (WAAPI translate, 2.3 s, decelerating) and lands centred on one film chosen from the catalogue by rating, your taste (vibe distribution of what you watched), your watchlist (boost) and a seeded day hash, so it is the SAME pick all day for the same mood/user ("Another one" walks down the ranked 30). Respects the wall mood and "Under 2h". Watched films are excluded. Reason line is built from real facts (mood / from your watchlist / fits your taste / well rated). Separate from the older watchlist-page "Pick one for tonight" (`TN`, `openTonight`).
- Streak: Daily banner shows a flame badge (`.wvb-streak`, levels at 3/7/14/30/50/100 days), count-up from the last number seen this session, "Play today to keep your N-day streak" nudge with a pulsing dot + "Keep my streak" button when today is not played, goal line ("N more days to a 7-day streak"). `dcFinish` shows a banner (`streakCelebrate`) when the first level of a new day finishes; milestones get the big version.
- Taste reveal (Profile): persona headline rises, bar segments wipe in left to right, percentages count up, once per visit for the same numbers (`window.__tasteSeen`); "Share my taste" makes a 1080x1350 PNG (`tasteShare`; Web Share with file where supported, else download).
- Mood colours: picking a wall mood sets `--mood` on `#wvWall` (`wallTint`): soft glow + accent on active chip/outline/number/progress.
- Scroll rhythm: below-the-fold shelves, banners and the stars row rise in once (`revealInit`, `.rv`); outlined rank numbers count up (`revealNumbers`). Only elements below the first screen are hidden, safety net after 9 s.
- Watchlist "Now on <service>" tag with pulsing dot + a dot on the Watchlist nav (`wlnCheck`, `wlnBackground`, `.wl-new`, `data-new`): availability is remembered per film and country (localStorage `wv_wl_avail_v1`), an announcement needs a seen change not-streaming -> streaming (first look only records), lasts 7 days or until the film is opened. Note: we do not know which services a user subscribes to, so it is "now streaming", not "on a service you use".
- Rating burst: choosing the top verdict ("Absolute Cinema") sends 9 stars from the button (`rateBurst`).
- All motion is transform/opacity only and skipped for prefers-reduced-motion (`wvCalm()`). swiss.css v38, cache v137.
- Tested: sweep clean at 375/768/1440, overlays/banners fit at all widths, reduce-motion path, count-up and milestone logic, taste numbers, share PNG (106 KB), watchlist detection with a stubbed availability. Not tested: real phone touch, a real 7-day streak over days, Web Share on a phone.

## v138 - SEO foundation: crawlable film pages, lists, sitemaps (25 Nov 2026)
- The app is a single-page app, so search engines saw almost nothing per film. Now `scripts/build_seo.mjs` (run by deploy.py before every deploy, followed by `scripts/check_seo.mjs`; a failed check stops the deploy) generates, from the catalogue data:
  - `/film/<id>` one plain-HTML page per film/series with at least 100 votes or in the built-in list (6,553 pages): unique title + description, canonical, Open Graph/Twitter, `Movie`/`TVSeries` + `BreadcrumbList` JSON-LD, lead sentence built only from real fields (a missing fact is left out), synopsis, facts, "More like this" (8 real matches: shared genres, same director, shared cast, language, year; a mild cap on how often one film is linked), a button into the app (`/#film=<id>`). No scripts, no rating markup in JSON-LD (our rating is a blend of TMDB votes, so it is shown as text only).
  - `/best/<hub>` + `/best` lists: Best movies / series / stand-up, by genre (>= 40 films) and by language (>= 40 films); top 60 by audience rating with rank numbers; ItemList JSON-LD.
  - `sitemap.xml` (index) + `sitemap-main.xml` + `sitemap-films-N.xml` (5,000 URLs each), `robots.txt`.
  - styling `web_live_build/seo.css` (hashed in the link, immutable cache).
- Generated files are git-ignored (`film/`, `best/`, `sitemap*.xml`); the daily refresh task deploys through deploy.py so the pages follow the catalogue and today's ratings.
- App: `#film=<id>` opens that film's window (`openFilmFromHash`, also for extra-catalogue films after they load; invalid ids are ignored); footer + `<noscript>` link to the lists so crawlers find them.
- THE SITE ADDRESS lives in `scripts/seo.config.json` (`siteUrl`). When a domain is bought: change it there, change the same address in index.html head (canonical, og:url, og:image, twitter:image, JSON-LD), privacy.html/terms.html if they mention it, add the redirect from pages.dev, deploy. Submit `https://<domain>/sitemap.xml` in Search Console (owner signs in).
- Cloudflare Pages limit: 20,000 files per deploy; now about 6,700.
- Tested: 6,595 pages pass check_seo (titles/descriptions unique and within length, canonical = own address, one h1, valid JSON-LD, no leftovers, every internal link and sitemap URL has a file), list + film pages at 375/1440 (no sideways scroll), deep link, sweep clean at 375/768/1440. Not verified yet: Google actually indexing (needs the domain + Search Console), Pages "clean URL" behaviour of /film/<id> is checked live after deploy.
- v139: Cloudflare redirects `/best` to `/best/`, so the lists index now uses `/best/` everywhere (canonical, sitemap, breadcrumbs, internal links, footer); `check_seo` fails any link or sitemap entry that uses `/best`. Cache v139.
- v140: rating burst fix found while preparing the demo: the stars faded out in ~200 ms because the transform easing also drove opacity. Opacity now has its own animation (visible while flying, fades at the end). Cache v140.

## v141 (25 Nov)
Fix: Edit profile could not save for an account with no row in profiles (1 of 10 accounts). Backfilled the missing row, added ensure_my_profile() (SECURITY DEFINER, authenticated only); peSave calls it when the update changes 0 rows, then retries.

## v142 (25 Nov)
- Featured (banner + poster wall) now only shows RELEASED titles streaming on a subscription service in the viewer's country: /api/featured skips unreleased titles and titles with no platform (cache key v=2, client key watchvibe_featured_v2, client double-check).
- New Upcoming tab (nav button from 1024 px, 'More' menu on tablets, chip on phones): /api/upcoming (TMDB, region release dates, next 270 days, cached to India midnight) shows not-yet-released films and series, soonest first, with date and countdown; All/Movies/Series switch.
- Filter row under the wall no longer pulled up over the mood chips on wide screens; header profile button is round; swiss.css v39.

## v143 (25 Nov)
- First-open jitter: the poster-wall placeholder was built by JavaScript inside the 2.6 MB inline script, so a first visit (nothing cached) showed only the header and an empty page until the whole file had downloaded and parsed, then everything popped in at once (measured on the live site: first paint 4.2 s, layout shift 0.78). The same placeholder is now plain HTML in #mainViewport (id bootSkel), painted before the script arrives and replaced in place by the app; skipped when the address has a #hash. Warm loads and the app's own redraw are unchanged (layout shift 0 at 390 and 1440).

## v144 (25 Nov): pre-domain check, first fixes
- Full check run (tabs, film window, search, watchlist, rate sheet, Daily Challenge, games lobby at 375/768/1440; live APIs, headers, sitemap, robots, console and failed requests on the live site; Supabase advisors; admin RPC guards): no sideways scroll, no console errors, no failed requests, all 9 admin_* functions check is_admin().
- Fix: unknown addresses (/nope, /film/not-a-page) returned the whole app with status 200 (soft 404 for Google). Added web_live_build/404.html (noindex, links home and to the best-of lists); Cloudflare Pages now answers 404.
- Fix: the Ctrl+Shift+A toast no longer prints the owner's email address.
- Detail window of an unreleased title now says "Not out yet / Releases <date>" instead of "Not available in <country> right now".
- Open (not fixed): 17 RLS policies call auth.uid() per row (wrap in (select auth.uid()) before real traffic), 3 foreign keys unindexed, leaked-password protection is off (Supabase dashboard toggle, user), Upcoming/Featured depend on TMDB being reachable.

## Database (25 Nov, no deploy)
- Migration rls_initplan_and_fk_indexes: 17 RLS policies now use (select auth.uid()) (same rules, evaluated once per query, not per row); added indexes daily_scores(user_id), review_reactions(review_id), review_reports(reporter). Advisor: the 17 initplan warnings and 3 unindexed-key notes are gone. Checked as a stranger account: sees 0 profiles, 0 watchlist rows, 0 votes. Still listed: 3 "multiple permissive policies" warnings (battle_votes, profiles, vibe_ratings; merging them would change who can read what, left alone on purpose) and 3 "unused index" notes for the new indexes (normal until traffic arrives).

## v145 (25 Nov)
- Verdict screens aligned to the Swiss look: the rate sheet (Your verdict / How was it?) and, in the film window, How did it feel? (verdict tiles, community bars, review form), What people felt (review cards, sort, Write a review). Square corners, hairline borders, mono uppercase labels, bold Cabinet Grotesk headings, square buttons and inputs, same as Daily and Profile. Hooks: .vs-* classes + #vsForm/#rateSheet scoping in swiss.css (v40). Behaviour and markup logic unchanged.

## v146 (25 Nov): Admin Studio rebuilt
- admin.html rewritten in the Swiss design (own CSS, no Tailwind; dark/light follows the site's wv_theme). 8 tabs (keys 1-8): Home (live visitors, "needs attention" inbox, this period vs the previous one, activity feed, hour/weekday rhythm), Audience (daily/weekly/monthly visitors, stickiness, came-back rate, new vs returning, journey funnel, countries/devices/sources), Content (top opened/saved, searches with no result, broken posters/trailers, availability gaps, moods), Community (verdicts, reviews, moderation queue with search), Users (search, sort, verified filter, CSV, click a row for a detail drawer), Features (usage ranking, games, Daily Challenge, leaderboard), Streaming, System (live health checks, storage, purge, admins, errors, audit log). Home refreshes itself every 60 s; R refreshes, Esc closes the drawer.
- Access: the page asks the database (is_admin) before showing anything; signed-out or non-admin accounts see only a message. Text from visitors is escaped everywhere; actions use data-* attributes and one delegated handler.
- Database (supabase/admin_studio_v2.sql, applied as migration admin_studio_v2): new admin_home, admin_growth, admin_features, admin_user_detail, admin_audit_log, table admin_audit (admin-only read). admin_review_delete, admin_review_status and admin_purge_events now write to the audit log. All new functions check is_admin() and are not callable by anon.
- Not verified: the page with a real signed-in admin session (tested with sample data at 375/768/1440; real calls tested in SQL as the admin). Moderation buttons not clicked against the real database.
## v147 (26 Nov): Search Console verification
- Added web_live_build/google0b053ecff67d9b4d.html (Google Search Console ownership file for https://watchvibe-b92.pages.dev/). Do not delete it or the property loses verification. Cache v147. Re-do on the new domain when it is chosen.

## v148 (26 Nov): faster first screen, less pop-in
- Head: preconnect to image.tmdb.org (every poster comes from there); preload of the five fonts the first screen uses (Switzer 400/600, Cabinet Grotesk 700, Plex Mono 500, Font Awesome solid) so text no longer swaps font after first paint.
- Poster wall: the first six posters are loading=eager (the first two fetchpriority=high). They were all lazy: the post-render pass that sets loading=lazy on every img without the attribute was overriding the intent, so the posters you see first waited for the lazy-load logic. Hero carousel first slide is explicit eager too.
- Images that load late (lazy ones) now fade in (class wv-ld, set by a load/error listener in the head, plus a safety sweep) instead of popping in. Only when JS is on; reduced-motion users see them plain.
- /api/featured: TMDB and Wikipedia answers cached at the edge for an hour (cf cacheTtl), the two Wikipedia days fetched in parallel, the JustWatch detail lookups started as soon as trending and JustWatch are in (not after the slow per-country search), and a Server-Timing header (limit, tday, tweek, wiki, jw, ott, details, providers) to show where a cold build spends its time. Measured live: a cold country (first visitor of the day per country per data centre) still takes about 2-3 s because TMDB itself answers uncached calls in about 1 s and there are three steps in a row; the home shows the placeholder meanwhile. Client abort 6 s -> 4 s. Next step if this matters: keep the day's pool per country in a shared Supabase table so only the first visitor worldwide pays.
- Not changed: the 2.7 MB index.html (catalogue inline) and the single home redraw after catalog_extra.json arrives (the calm-start redraw). Cache v149 (v148 was the client change, v149 the function change).

## v150 (26 Nov): two-tone headings
- Every heading (h1-h3) in the app is now two-tone like the logo: the first half of the words keeps the text colour, the second half takes the accent colour (class .tt2, colour var(--accent), so it follows dark/light). Single words split at a sensible point (Watch|list., Up|coming, via a small override map plus a consonant-boundary rule). Done by a small inline script in the head of index.html (a MutationObserver, so new headings are split before the next paint, no flash). It only edits text nodes. Left alone: headings that already have child elements (e.g. the existing em in 'Tonight's poster wall.'), film titles and people's names (classes wvw-title, pk-title, gnl-name, pg-name-big, break-words, sr-only and ids ending in Title). To exclude a heading, give it one of those classes. Not applied: admin.html, /best and /film pages, privacy/terms. Cache v150.


## v151 (26 Nov): quick wins from the UX audit
- Search: one cached lowercase text per film (single includes per keystroke, filter about 13 ms cold / 2 ms warm); first render of live results shows 24 posters, final shows 48.
- Mood chips: scored list per mood memoised (WALL._mc), pressed state shown at once (click about 12 ms, was 170 ms).
- Phones: chips, See all, trailer/watchlist/arrow buttons at least 44 px under (pointer: coarse) in swiss.css (v41).
- Home heading is now an h1 (same look).
- Cache v151. Not done yet: film-window IMDb skeleton, hover prefetch, server-side provider checks, external catalogue file.


## v152 (26 Nov): film window feels faster
- Hover (mouse, after 90 ms) or touch on a poster starts that film's IMDb rating lookup early (imdbRush, front of the queue, once per film); openDetails also rushes it before drawing the window.
- The rating slot in the film window shows a quiet shimmer (swiss.css v42) instead of an empty gap, and gives up after 9 s if IMDb has no number (data-done is set when a rating arrives).
- Cache v152. Still open: trailer on press only, server-side watch-provider checks (52 TMDB calls on home), external catalogue file, shared daily picks cache.


## v153 (26 Nov): streaming checks moved to the server
- New unctions/api/providers.js: GET /api/providers?cc=IN&ids=m:1,t:2,... (max 40) returns where each title streams in that one country; TMDB lookups run at the edge (cached 6 h, shared by all visitors), response cached 1 h, rate limit 'prov' 30/min.
- hydrateFreshRow (home 'Streaming now' row) now makes ONE call instead of up to 40 browser calls to TMDB; falls back to the old direct calls if the endpoint fails. One-country answers are stored in OTT.cache with a hidden _p marker; getWatchProviders refetches the full list when needed and cachedWatchProviders ignores a one-country answer for another country.
- Cache v153.


## v154 (26 Nov): pick randomizer + credit line
- 'Pick for me tonight' was the same draw for the whole day (fixed seed). Every press now uses a fresh random salt (PICK.salt), randomness weight 0.5, and films shown recently (PICK.recent, last 40) go to the back. 'Another one' still steps through the 30 ranked picks without repeats.
- Removed 'Availability by JustWatch via TMDB.' from the film window (the 'See all options' link stays); the JustWatch credit now sits in the footer line next to the TMDB credit (TMDB terms ask for it) and in /terms.
- Cache v154.


## v155 (26 Nov): full TMDB search coverage
- New scripts/build_index.mjs builds web_live_build/catalog_index.json: compact index of every TMDB film (25+ votes) and series (10+ votes) with a poster, 78,457 titles, about 5.7 MB raw / 2.7 MB brotli, most-voted first. Rebuild: 
ode scripts/build_index.mjs (about 6 min, needs internet; data owner only).
- Loaded ONLY when the search box gets focus (cidxLoad), never at page load. cidxSearch finds matches (3 ms) and they join the search results; opening one fetches full details live from TMDB (existing flow). Not in the service worker cache; _headers caches it 24 h.
- Decision: the full-detail catalogue (catalog_extra.json, 6,100 films) was NOT enlarged: at about 1.3 KB per title, 30k titles would be about 39 MB and undo the speed work.
- Known, not from this release: top menu is 31 px too wide at 1024 px.
- Cache v155.

## v156 - one film, one record
- Duplicate check: catalogue (10,395 incl. catalog_extra) has no duplicate TMDB ids and no duplicate title+year; search index has none. 7,692 index titles overlap the catalogue.
- New catByTmdb(): a TMDB id (search index, live search, mood and actor pages) for a film the catalogue holds now opens the catalogue record (same library entry, verdicts, where-to-watch, More like this). Used in openDetails, findItemById, cidxSearch.
- Search dedupe now also by TMDB id, and by title+year+type instead of title only (remakes like The Batman 2004 series no longer hidden).
- Titles opened from the index/live path now carry tmdbId and language like catalogue titles, and no longer get invented director ("Director"/"Showrunner"), runtime (120 min), year (2024) or genres; unknown stays blank.
- Where to watch, More like this, certification, IMDb rating verified working on an index-only title.
- Cache v156.

## v157 - more Bengali
- scripts/add_regional.mjs takes optional args: node scripts/add_regional.mjs bn 700 0 (language, how many, min votes). Ran it twice for bn: +238 full-detail Bengali films (catalog_extra.json 8,264 -> 8,502; Bengali 327 -> 565). TMDB has no more Bengali films that pass the completeness rules (poster, backdrop, overview, director, 3+ cast, runtime).
- New scripts/add_index_lang.mjs bn: adds every poster-bearing Bengali film and series regardless of votes to catalog_index.json (+4,540; index 78,457 -> 82,997, Bengali 46 -> about 4,600). Reusable for hi, ta, te, ml, kn, mr, pa, gu, ur.
- CAT.v 3 -> 4 (catalog_extra.json reload). Checked: no duplicate tmdb ids or title+year, no incomplete records.
- Cache v157.
## v158 - motion polish (from the animation audit, plans/001-008)
- Poster-wall hover no longer replays the featured-film text entrance (class is-swap set in wallRefresh when not a full refresh); first load and mood change still rise in.
- Chip, Pick-for-me and where-to-watch chip hover fills only on real mice (hover: hover and pointer: fine); no more stuck hover on phones.
- Press feedback: scale .97 on :active for .wv-btn, .wv-chip, .pk-btn, .dmx-chip (160 ms). Not on poster cards (their entrance fill-mode would override it).
- Streak banner exit: 250 ms ease-out instead of 350 ms ease-in. Star-card photo zoom 500 ms -> 250 ms.
- Poster tilt: pointer position applied once per frame (requestAnimationFrame). will-change removed from the film window scroll area.
- Easing curves are now tokens in swiss.css (--ease-ui, --ease-pop, --ease-spring, --ease-out); values unchanged.
- swiss.css?v=43, cache v158. Sweep clean at 375, 768 and 1440 px.
## v159 - phone home screen "Cinematic"
- On phones (max-width 640px) the home poster wall is now Cinematic: the film's backdrop (TMDB w780) fills the first screen with title, facts, two-line synopsis and Play trailer / Watchlist over it; a strip of 74 px posters under it picks the film; mood chips below. Chosen from three prototypes (Compact, Cinematic, Deck).
- JS: wallPhone() (matchMedia 640px); wallNowHtml adds .wvw-bd (backdrop) only on phones; on phones the first tap on a poster picks the film and a tap on the picked one opens it; scrolling the strip does not change the film; touch pointerover no longer selects. Re-renders when the window crosses 640 px.
- CSS: v159 block at the end of swiss.css (all rules under @media max-width 640px, prefixed html #wvWall; align-items stretch !important to beat the clean-wall rule). Tablet and desktop unchanged.
- swiss.css?v=46, cache v159. Sweep clean at 375, 768 and 1440 px. The top tab "STAND-UP" still wraps to two lines on phones (not part of this change).
## v160 - phone tab row on one line
- The phone tab row (All, Movies, Series, Stand-Up, Upcoming) wrapped "STAND-UP" onto two lines because theme.css gave the pills flex: 1 1 0%. swiss.css now sets flex: 0 0 auto, white-space: nowrap, padding 0 16px !important and min-width 64px on `.wv-top > div.no-scrollbar.md:hidden > button`; the row scrolls sideways (Upcoming sits past the edge). Hidden from md up, so desktop unchanged.
- swiss.css?v=49, cache v160. Sweep clean at 375, 768 and 1440 px.
## v161 - small motion details (Emil review, 9 items)
1. Hover lift/slide on Daily Challenge cards and button arrows, Watchlist rows, game cards, tile arrows, stars row, Daily banner arrow, camera button and Upcoming posters now only for real mice (hover: hover and pointer: fine); keyboard focus on Upcoming still lifts.
2. Press feedback (scale .97, 160 ms) on .dcl-btn, .wvb-cta, .vs-btn, .wll-act buttons and .pg-cam.
3. Exit animations: film window (150 ms fade and 8 px drop, class dm-leave, timer window.__dmLeaveT, cancelled if a film is opened meanwhile) and Pick-for-me overlay (is-out, 160 ms). Instant with reduced motion.
4. Phone hero backdrop: fades in on load, the old backdrop stays underneath until the new one is in (is-old), next two backdrops are preloaded.
5. games.js review: its transitions are Tailwind colour fades plus a functional time bar and a 2% press shrink, so no change in games.js; instead a global reduced-motion rule drops the press shrink ([class*="active:scale-"] and the new :active rules).
6. Scroll reveal shortened: .rv-in opacity .35 s, transform .45 s (was .55 / .65 s).
7. Saved-to-watchlist: the check mark / bookmark pops once (wv-pop, .22 s) on the title just saved (window.__wlPop for 600 ms), on the home hero button and in the film window.
8. Phone poster strip: 4 px invisible tap margin around each thumbnail.
9. First-paint placeholder: already had the hero height (wvw-skel min-height from v159), no change needed.
- swiss.css?v=50, cache v161. Sweep clean at 375, 768 and 1440 px.
## v162 - first-open jitter fixed (the home page is now built once)
Measured with a frame-by-frame recorder (rects of the wall, title, poster row, chips, first shelf, node identity) on a cold and a warm first open:
- Cold first visit: static placeholder -> a SECOND placeholder drawn by JS (new element, pulse restarts, real shelves visible under it) -> real page ~400 ms after the data had already arrived (BG debounce 250 ms + polling) -> shelves visible for ~40 ms before revealInit hid them. Skeleton vs real "now showing" box differed by 4 px / 10 px.
- Returning visitor: real page at ~180 ms with the 2k built-in films, then a SECOND full rebuild at ~670 ms when catalog_extra.json + catalog_fresh.json landed (new wall node, posters re-created, shelves flash visible then hidden again).
Fixes:
1. homeBootHold(): while the placeholder written in the page (#bootSkel) is showing, refreshViews draws nothing until today's picks, the big catalogue and the daily refresh file are in (at most ~0.9 s; fallback timer), so the page is built ONCE. Later fallback paths still work (featured failed/slow: renders the fallback wall).
2. refreshViewsBg flushes after 20 ms while on the placeholder (was 250 ms); bgFlush no longer waits 4.5 s for the catalogue while on the placeholder.
3. wallSig() (tmdb ids + mood + under-2h + phone) is stored on the wall as data-sig; a later redraw that would show the same wall keeps the wall node already on screen (WALL.i restored): no new posters, no replayed entrance, no flicker. Works when the catalogue changes a film's id from tmdb-m-N to its catalogue slug (sig uses the TMDB id).
4. revealInit() also runs synchronously right after the page is drawn (shelves below the screen are hidden before the first paint).
5. Desktop (min-width 901px): .wvw-now has min-height 270px and centres its content, for skeleton and real wall alike, so nothing shifts when the real wall replaces the placeholder or when titles of different length are shown.
- Result (recorded): cold desktop: placeholder 69 ms -> real wall 340 ms, once, same box (282/270), no shelf flash; warm: placeholder -> real at ~360 ms, once; phone and tablet: same geometry, single swap. Sweep clean at 375, 768 and 1440 px.
- swiss.css?v=51, cache v162.
## Daily refresh time
- The Windows scheduled task "WatchVibe daily refresh" now runs daily at 13:00 (was 09:00), plus at every sign-in as before. Changed with Set-ScheduledTask; next run 28 Nov 13:00.

## v163 - admin check on the server, design leftovers
- Admin: the page no longer contains the admin email. isSuperAdmin() now follows the server's is_admin() answer (adminCheck() calls rpc('is_admin') after sign-in; ADMIN {id, ok}; a remembered hint wv_admin_hint = user id only decides whether the shortcut shows straight away next visit; /admin itself still checks is_admin on the server). The admins table in Supabase is the one list (add or remove admins there). The legal pages still show the contact email (intended).
- Rank numerals (Top 10): thicker white outline plus a dark halo (drop-shadow), readable on bright posters.
- Repeated posters: shelves now show a film in ONE row first (second pass allows one repeat for thin rows); "Streaming now" no longer repeats the Top 10 (freshCands); once "Streaming now" has its verified list, off-screen shelves drop those films (homeDedupe, only when at least 12 remain; homeTrim for lazily drawn shelves).
- Film window title: one heading style (Cabinet Grotesk 800, mixed case) for titles without a logo; the genre glow stays. Filters under the wall: 32 px high like the chips (desktop and tablet). Not changed: filters stay right-aligned under the poster row (the layout grid puts them in the right column).
- swiss.css?v=54, cache v163. Sweep clean at 375, 768 and 1440 px.
## v164 - better mood picking; the built-in catalogue is its own cached file
- Duplicates check (profile icons, vibe pickers): already single. One profile entry per screen (header avatar on desktop, bottom bar on phone); the home wall has one set of mood chips (the Movies/Series pages have their own mood row, Search has Browse by mood tiles; nothing doubled on one page). The "What are you in the mood for?" card and the Vibe select are gone.
- Mood algorithm (aiMoodFit, new aiMoodScore / aiDiversify / aiAudience / aiPrefLangs): Hidden gems now need a Bayesian rating >= 6.8, at least 1.2 years since release, at least 250 votes, and fade above 6,000 votes (before: brand-new 2026 films with inflated ratings, tentpoles); very new titles with < 2,000 votes are damped; titles in languages the viewer is unlikely to follow come lower (English, the Indian languages in India, and any language they watched or saved twice; global hits with 30k+ votes only lightly damped; skipped when a language filter is set); Need-a-cry now avoids Crime/Thriller/Sci-Fi (Breaking Bad no longer first), Blow-my-mind avoids Romance/War/Music, Adrenaline avoids Animation; the wall list is varied (one title per franchise, at most five of the same lead genre); a small day-seeded nudge makes lists turn over each day. Tested on the six moods, the typed matcher and Pick for me.
- Catalogue: the ~2,060 built-in films moved from index.html into web_live_build/catalog_core.js (window.__CORE_CATALOG=[...]), loaded by <script src="catalog_core.js?v=N"> right before the main script, Cache-Control immutable for a year (_headers). index.html 2.76 MB -> 0.67 MB, so a returning visitor re-downloads only the page (network-first) and the catalogue comes from cache. scripts/_core.mjs (readCore / writeCore; writeCore raises N in index.html) is now the only way the 7 data scripts (build_catalog, add_regional, add_more_films, add_alt_titles, fix_runtimes, refresh_daily, build_seo) read or write the catalogue. The daily refresh still only writes catalog_fresh.json. CLAUDE.md updated.
- cache v164. Sweep clean at 375, 768 and 1440 px.
## v165 - top bar lights Games while Game night is open
- Cause: Game night is an overlay (#gnRoot) drawn over whatever page was open, and syncTopNav() had no entry for the Games button (top-games), so the blue underline stayed on the page underneath (Daily, Home...). Fix: syncTopNav() lights only top-games while #gnRoot exists and un-lights every other tab; openGames() and closeGames() (games.js) call syncTopNav(). Tested: Games from Home, Daily and Watchlist, closing Games, clicking Movies while Games is open (Games closes, Movies lights), logo to Home.
- games.js?v=7, cache v165. Sweep clean at 1440 px.
## v166 - Game night opened from a scrolled page
- Cause: openGames() locks page scrolling (html overflow hidden). When the page underneath was scrolled down (for example Home after browsing), the sticky top bar stayed scrolled away (measured: header top -600 px at scrollY 600), and the 68 px gap above Game night (#gnRoot top: 68px, below the top bar) showed the page underneath ("Tonight's poster wall").
- Fix (games.js): openGames() remembers window.scrollY in GN.scrollY and scrolls to the top before locking; closeGames() scrolls back to that spot. Tested at 1440 and 375 px: top bar stays at 0, overlay starts below it (68 px desktop, 56 px phone), scroll restored (900 -> 900, 700 -> 700); Games from Daily; clicking Movies while Games is open lands at the top of Movies.
- games.js?v=8, cache v166.

## v167 - domain watchvibe.app
- Bought watchvibe.app (Cloudflare Registrar, 2026-11-28, auto-renew on, expires 2027-11-27, renews 14.20 USD). Site address switched in seo.config.json, index.html (canonical, og, twitter, JSON-LD), robots.txt, README, deploy.py; SEO pages and sitemaps rebuilt (6,595 pages, check_seo clean); canonical added to /privacy and /terms. Old address watchvibe-b92.pages.dev still serves the site.
- Still to do: attach watchvibe.app to the Pages project (Cloudflare), then Supabase Site URL/Redirect URLs, Google OAuth origins, Search Console property + sitemap; only after sign-in works on the new address add the old-to-new redirect. Cache v167.

## v168 - watchvibe.app is the main address
- watchvibe.app attached to the Pages project (Cloudflare, 2026-11-28). Done by the lead in the user's signed-in Chrome: Supabase Site URL = https://watchvibe.app, Redirect URLs + watchvibe.app and watchvibe.app/**; Google consent screen links + authorised domain watchvibe.app; Search Console domain property watchvibe.app (DNS TXT google-site-verification in Cloudflare DNS - keep it), sitemap submitted, home page indexing requested. User tested Google sign-in on the new address.
- functions/_middleware.js: requests to watchvibe-b92.pages.dev (not /api, not preview hosts) get a 301 to the same path on https://watchvibe.app; _routes.json now also runs the function for page routes (/, /film/*, /best/*, /privacy, /terms, /admin). Cache v168.

## v169 - www redirect
- www.watchvibe.app attached to the Pages project (CNAME www created by Cloudflare); functions/_middleware.js sends it to https://watchvibe.app (301, same path). Checked live. Cache v169.

## v170 - top menu fits at 900-1400 px
- The wide search field (288 px) now appears from 1400 px (was 1100 px); between 769 and 1400 px the search is the round icon and the menu pills are slimmer (swiss.css v55, max-width 1280 rule). Measured: the whole menu fits with no inner scroll at 820, 1024, 1200, 1366 and 1440 px (before, Games slid 7 px under search at 1024 and Watchlist/Games were cut off at 1100-1300). Sweep clean at 375/768/1440. Cache v170.

## v171 - incomplete films filled, Gujarati and Urdu, Indian cinema stars
- Incomplete films: of the 133 flagged, 77 are stand-up specials (cast is just the comedian, correct as is). New scripts/fill_incomplete.mjs filled blanks only (never overwrites) from TMDB for series (cast from aggregate credits, director = most episodes, else creator), films and synopsis: 40 entries filled; 16 stay blank because TMDB has no more (small documentaries, TV soaps). catalog_core.js v2.
- Gujarati and Urdu: were 0. add_regional.mjs now knows gu (Indian (Gujarati)) and ur (Pakistani (Urdu)); added 37 Gujarati + 87 Urdu films (2+ votes; a pass with 0 votes was dropped because it would show a prior rating nobody gave). Search index +367 Gujarati and +1,258 Urdu titles (84,622 total). Language filter and Daily Challenge language names list both; Gujarati counts as Indian in the Daily Challenge. CAT.v 5, catalog_extra.json 8,626 films, catalogue total 10,751.
- Trending stars row: new switch Trending / Indian cinema (setStarsMode). Indian list = actors who lead the most Indian films in the catalogue, photos from TMDB people search, cached per day (watchvibe_stars_in_v1). swiss.css v56. SEO pages rebuilt (6,554 films). Sweep clean at 375/768/1440. Cache v171.

## v172 - saved catalogue flushed
- Returning visitors keep a saved copy of the catalogue (localStorage watchvibe_cached_media_v3) that hides edits to catalog_core.js. DB_VERSION is now 'v10_filled', so every browser reloads the catalogue once. RULE: after any scripts/ run that changes catalog_core.js entries, bump DB_VERSION in index.html. Cache v172.

## v173 - hoichoi as a source
- Where-to-watch already showed Hoichoi (TMDB provider 315, 'Hoichoi Amazon Channel' 2176 is merged into it by tidyProvider) for every title TMDB knows. New: (1) scripts/add_hoichoi.mjs added the films and series TMDB lists on Hoichoi in India that we lacked: 4 films + 40 series (rules: poster, backdrop, synopsis, 2+ votes, 2+ cast; 158 titles skipped for under 2 votes and 101 for no backdrop, so the shelf holds only what TMDB describes well); catalog_extra.json 8,670, CAT.v 6. (2) refresh_daily.mjs now also writes hoi {m:[ids], t:[ids]} (378 films, 147 series) inside catalog_fresh.json; the app reads it into HOI (isHoi) after the daily file loads. (3) New home shelf 'Streaming on hoichoi' (after South Indian cinema; India only; 225 of the catalogue's titles, 40 shown, see-all 208). (4) 'hoichoi' added to Watch together subscription picker (WT_SERVICES). Not done: a direct hoichoi.tv link (its search page ignores the query, so the JustWatch/TMDB link stays). Cache v173.

## v174 - hoichoi shelf puts Bengali first
- The 'Streaming on hoichoi' shelf scores Bengali titles +3 so English titles on Hoichoi no longer lead it. Cache v174.

## v175 - Hoichoi: 203 more titles
- add_hoichoi.mjs now takes titles with 0-1 votes (rating stored as 0; the site shows only IMDb ratings) and uses the poster as backdrop when TMDB has none. 129 films + 74 series added (192 Bengali); catalog_extra.json 8,873 titles, CAT.v 7, sw cache v175.
- The Streaming on hoichoi shelf no longer needs 2 votes.

## v176 - More regional films
- add_regional.mjs now also takes hi and ta. Added 802 films (Tamil 450, Malayalam 250, Kannada 47, Punjabi 31, Marathi 23, Hindi 1; Hindi is saturated at 8+ votes). Search index extended for ta, ml, kn, mr, pa (98,172 titles). catalog_extra.json 9,675 titles, CAT.v 8, sw cache v176.

## v177 - Telugu films and Bengali series
- Telugu: 131 films added (te 888; TMDB has few more with a director and 3 cast), 3,446 titles added to the search index (101,618). New scripts/add_series_lang.mjs (any Indian/Urdu language, series only): 220 Bengali series added (317 in all). catalog_extra.json 10,026 titles, CAT.v 9, sw cache v177.

## v178 - Start-up speed
- supabase.js is now deferred (no longer blocks the first draw; initSupabase runs on DOMContentLoaded). The 9 MB extra catalogue now starts only after the first draw (window.__painted). CSP allows Cloudflare Web Analytics (script-src static.cloudflareinsights.com, connect-src cloudflareinsights.com) so real-user load times show in the Cloudflare dashboard (Web Analytics). sw cache v178.

## v179 - Smaller catalogue download
- New scripts/compact_extra.mjs builds web_live_build/catalog_x.json (gitignored, built by deploy.py with a --check that every film expands back identical): drops id, region, vibeReality, vibeVotes and the TMDB URL prefixes when they can be rebuilt exactly. 9.10 MB -> 6.46 MB raw. index.html loads catalog_x.json and rebuilds with catExpand (keep in step with the script). catalog_extra.json stays the source all data scripts read and write. admin check now HEADs catalog_x.json. sw cache v179.

## v180 - Game rooms stay connected in a background tab
Switching to another browser tab dropped people from the room: browsers slow timers on hidden tabs, so the connection's heartbeat was late and the server closed it. The heartbeat now runs in a small worker (hb-worker.js, realtime worker:true), and games.js reconnects at once when the tab is shown again. games.js?v=9, cache v180.

## v181 - Big game lobbies stay in step
With many players, messages from a player whose presence had not reached us yet were dropped and only repaired by a retry seconds later, so screens ran at different speeds. games.js now holds such messages for up to 15 s and uses them (after the signature check) as soon as the sender is known; the host's 3-second repeat copy of an unchanged game only re-syncs the clock instead of rebuilding every screen; the lobby is rebuilt only when the player count, host or game changes. games.js?v=10, cache v181.

## v182 - Draw the Movie: every player sees the same drawing
Drawing now travels as numbered batches per turn (key + q). A batch that arrives before the player's screen has switched to that turn is held and used (it used to be dropped, so lines went missing). A player who sees a gap asks for a full copy of the picture (sreq -> strokes, answered by the host, or by the drawer when the host asks); the drawer repeats its latest number every 2.5 s so a lost last batch is noticed. Leftover strokes of the previous turn are cleared. Batches go out every 100/170/260 ms for up to 4 / 8 / more players. games.js?v=11, cache v182.

## v183-v184 - Every player on the same screen (game rooms)
A player's messages were ignored until their presence (the who-is-here list) arrived, which can be seconds late on phones: that is how a friend sat on an old screen for 15-30 s. Now each signed message carries the sender's public keys (the id is a hash of the signing key, so it is checked without presence) and a newcomer is let in as soon as the host hears their request. A player we have heard from in the last 10 s counts as here; a host whose screen is off but who is still sending stays host (only a silent host hands over). A player who hears nothing from the host for 9 s asks for the game again; screen updates are wrapped so one error cannot leave an old screen up. Tested with 3 tabs, one with presence switched off, and a host hidden for 16 s. games.js?v=13, cache v184.

## v185 - Who's the Impostor? rebuilt Among Us style
One secret impostor gets a similar film. Cycle: everyone writes a clue at the same time (clues stay with the host until the talking starts) -> all clues shown, chat open, 'I am ready to vote' -> vote (a player or Skip, final once cast; everyone sees who has voted, and who voted for whom once you have voted) -> result (most votes is out; tie or skips = nobody). Impostor out = crew wins (the impostor gets one guess at the real film, +150). Crew member out = removed (watches, cannot talk or vote), next cycle with new clues. Impostor wins with 2 players left or after 4 cycles (+300). Crew +100, correct voters +50. Lobby settings: games 1-4, clue time, talk time. gnCleanState validates the new fields; chat is closed while clues are written and for players voted out. games.js?v=14, cache v185. Tested live with 5 tabs: wrong vote, then right vote, guess, game over, scores.

## v186 - Impostor is random every time
The impostor is picked with the browser's secure random generator, and nobody is picked again until everyone present has had a turn (GN.impHist, host side). games.js?v=16, cache v187 (the same person is never picked twice in a row, even when the turns start over).


## v188 - Instant rename in game rooms
Full live test with 7 dummy players found one slow thing: a name change took 1-3 s because it only travelled through presence (rate-limited). It now also goes out as a signed 'nm' message (receivers show it at once; the presence copy catches up later). games.js?v=17, cache v188. Test results: lobby/game switch/settings/chat 40-55 ms; Fibber vote phase 107 ms after last plot, reveal 85 ms after last vote; Draw phase 45-70 ms, strokes identical incl. undo/clear and a mid-turn joiner; guess reveal ~165 ms; Impostor phases consistent on every screen (skip, tie, wrong ejection, impostor wins after 4 cycles, new impostor in game 2, crew win with wrong last guess).

## v189 - Where to watch loads fast on phones
Phones were stuck on 'Checking where to watch...': the page asked TMDB directly (providers, then logo/certificates), which is slow or blocked on some mobile networks. New Pages Function /api/title?id=m:123 returns providers for every country + logo + certificates + IMDb id in ONE request, cached at the edge for 6 h; index.html (titleBundle) uses it first, TMDB direct is only the fallback, and every request now has an 8-9 s limit so the window shows 'Could not check' with a retry instead of waiting forever. cache v189.

## v190 - Title window opens with everything already known
After v189 the window still said 'Checking where to watch...' for a moment and the title popped in late. Now the page quietly looks up the titles on screen (and just off screen, rows to the right, a screen below) in the background: new /api/peek?cc=IN&ids=m:1,t:2:hi (30 titles per request; one TMDB call per title, edge-cached; returns the country's providers + logo + certificates + IMDb id). index.html pfScan/pfPump fill OTT.cache and EXTRAS.cache (and preload the 10 nearest logos), so renderMovieDetailsModal finds everything cached and draws it in the same frame. Triggers: page load (+2.5 s), scrolling, new cards in the page, region change. Skipped when Data Saver is on. The waiting line is rebuilt on every scan (nearest title first), two requests at a time, looking 2400 px ahead. cache v191 (v190 was the first version).


## v192 - Title window instant for every catalogue title (title_meta.json)
Fast scrolling into rows nobody had opened still showed 'Checking...' (the quiet lookups were slower than the scrolling). New scripts/build_title_meta.mjs writes web_live_build/title_meta.json: for all 12,158 catalogue titles (+ new releases) where they stream in India (provider ids per kind + a provider table), logo, IN/US/GB age certificates, IMDb id. refresh_daily.mjs runs it every day after catalog_fresh.json (a failure keeps yesterday's file); daily_refresh.ps1 commits it. index.html loads it 0.8 s after first paint (loadTitleMeta) and tmHydrate(item) fills OTT.cache / EXTRAS.cache from it at every read; titles it does not cover (search results, other countries) still use /api/title and the quiet /api/peek lookups. _headers: no-cache; sw.js: network-first. cache v192.

## v193 - Top-bar icons work from every page (Game night too)
Game night (z-85) covered the sign-in window (z-50), the account menu (z-70), the More menu (z-55) and the Watch together window (z-50), so from the Games page the profile icon seemed dead. Raised all four to z-100 (index.html, theme.css?v=26). Sign-in window: close button moved to the corner (right-3 top-3) and the right column starts lower on wide screens so the X never touches 'Continue with Google'. Tested 12 start pages (home, movies, series, stand-up, upcoming, taste match, watchlist, daily, profile, search, games, watch together) x account menu, sign in, Your profile, search, Watch together, Daily, Taste, Watchlist, Games: all pass; control on the old live build failed for Games. Tab changes from inside a joined room still ask 'Leave this game room?' (by design). cache v193.

## v194 - Faster reload, minified code, tabs pick up new versions
Faster front page: "/" and "/index.html" no longer run through the Pages Function (_routes.json), so the page comes straight from the edge; the www and old pages.dev addresses are now redirected by a tiny inline script at the top of index.html (same result, tested). Smaller and unreadable code: deploy.py now runs scripts/build_dist.mjs (esbuild, devDependency) which copies web_live_build/ to dist/ with the inline scripts of index.html, games.js, hover-card.js and hb-worker.js minified (scripts 750 KB -> 530 KB; index.html 667 -> 483 KB, about 145 KB over the wire); wrangler deploys dist/ (git-ignored). Source stays in web_live_build/. NOTE: edit web_live_build/, never dist/; local tests of the minified build: serve dist/. Stale tabs: the page now looks for a new service worker when the tab is shown and every 10 min, and reloads itself while the tab is hidden (never in a game room, Watch together or sign-in window). Reason: a tab opened before v193 kept the old build, which is why the profile window still looked hidden behind Game night and the X touched Google. Developer tools can never be fully closed (the browser must receive the code); minifying makes it hard to read, secrets must never be in front-end code. cache v194.

## v195 - 2026-12-01
- Person window: biographies were cut at 520 characters mid-sentence with an ellipsis. Now up to about 1100 characters, always ending on a full sentence (bioTidy in index.html); paragraphs kept. Cache v195.


## v196 - 2026-12-02
- PROTOTYPE: Guess the Song (web_live_build/song-guess.html, not linked from the app, noindex). Bollywood or Hollywood/English, 10 songs, 4 options, listen 5/10/15 s for 100/60/30 pts. Clips = 30 s iTunes Search previews fetched in the browser. _headers: added itunes.apple.com (connect-src), audio-ssl.itunes.apple.com (media-src), *.mzstatic.com (img-src). Not yet in Game night or the nav. Cache v196.


## v197 - 2026-12-02
- Guess the Song prototype: no listen buttons any more. The clip starts by itself; a correct answer is worth 100 pts in the first 5 s, 60 up to 10 s, 30 up to 15 s, then the clip stops (replay button, still 30 pts). Cache v197.


## v198 - 2026-12-02
- Guess the Song harder: clips 3/6/10 s (100/60/30 pts), start at a random spot 5-14 s into the 30 s preview (not the opening hook), muffled low-pass filter that opens per stage (Bollywood 450/1100 Hz, Hollywood 1100/2800 Hz). Needs crossOrigin audio (Apple sends CORS *). Cache v198.


## v199 - 2026-12-02
- Guess the Song: wrong options for Bollywood now come from the same singer / same film or album / same years (Hollywood milder); turntable at the top (spinning vinyl with grooves and sheen, tonearm swings onto the record while playing, album art becomes the label after the answer); volume bar (range slider + mute button, Web Audio gain so it also works on iPhone, remembered in localStorage). Cache v199.


## v199-v202 - 2026-12-02 (Guess the Song in Game night)
- NEW GAME in games.js: Guess the Song (key 'song', gs* functions). Turn-based: only the guesser can pick; others hear and watch; chat is locked while a clip plays. Host fetches iTunes previews (pool + 4 options, correct index only in GN.sec.song until reveal), phases load -> prep (everyone preloads, guesser says ready) -> listen (clip, points 100/60/30 by stage) -> reveal (8 s, full clip plays) -> next turn. Solo = room of one (gnSolo, 'Play solo' buttons on the Game night page). Settings songCat (bw/hw) and songRounds. State validated in gnCleanState (url must be audio-ssl.itunes.apple.com, art *.mzstatic.com).
- Bollywood harder: clips 3/5/8 s, strong low-pass muffle (350/900 Hz), wrong options from the same singer/film/years. Hollywood 3/6/10 s, milder.
- Styling: .sg-* in swiss.css (square borders, mono labels, site variables). Turntable with tonearm, volume bar (Web Audio gain, saved in localStorage wv_song_vol).
- Home: new-game banner (.wvb-song) moved to 5th shelf; Games button has a New tag (.nav-new) until Game night is opened once (localStorage wv_song_seen). /song-guess now redirects to /?songs=1. Remove the New tags when it is no longer new.
- Fix: visibilitychange handler no longer throws if the cloud-sync function is not defined yet. swiss.css v58, games.js v19, cache v202. NOT run: tests/product-sweep.js.


## v203 - 2026-12-02
- Guess the Song timing: the guesser's tap now carries 'el' (the time its own screen showed); the host uses max(min(el, host clock), host clock - 2 s) (gsAnswerTime, GS_LAG), so a slow link is not punished and nobody can claim more than 2 s of lag. Without a report (old page) it falls back to host clock - 0.5 s.
- Tested with two tabs: host leaves mid-clip -> the other player becomes host in about 5-7 s, game carries on (the departed player's turns are skipped), the new host answered a turn for 100 pts, and a game with a lone survivor ran to the end screen. Product sweep (tests/product-sweep.js, served from a local copy of dist/ with the real CSP): problems [] at 375, 768 and 1440; Game night landing and the song screen have no sideways scroll at all three widths. games.js v20, cache v203.


## v205 - 2026-12-07
- Home banner: the pause button now pauses the trailer video itself as well as the slide timer (it only stopped the slides before); pressing again resumes both. While paused, new slides do not auto-start a trailer. "Play trailer" holds the slides under a separate reason so the pause button still pauses the video.
- Person window (cast/director link on a title page): closing it with the X (or Esc) reopens the title page it came from (window.__personBack), not the home page. Opened from elsewhere (search, stars), it just closes. The title-window trailer (where the home "Play trailer" plays) now has a visible Pause/Play button in its control pill and pauses/resumes when the picture is tapped (toggleTrailerPause). Cache v205.

## v206 - 2026-12-07
- Person window: the profile photo is square (was a circle), to match the site. Cache v206.

## v207 - 2026-12-07
- Back button: the film window, the person window and every page change now have a history entry (OV helpers next to closeActorProfile; switchTab(tab, fromHistory)). Phone/browser Back closes the window or returns to the previous page instead of leaving the site; person window <-> title page swap one entry; closing by X drops the entry so Back does not reopen it. Game night rooms are deliberately not included (Back there would drop a player out of a live room).
- Full UI check: product sweep problems [] at 375/768/1440 (local dist with real CSP); overlap scan of Home, Search, Taste Match, Watchlist, Profile, Daily, Upcoming, title window, person window, Game night found no overlapping text or pictures and no sideways scroll; navigation tests (tab clicks, open/close, Back after each) pass. Cache v207.
