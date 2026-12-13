# FreePlayIndex - Every way to play free

Free-game discovery + giveaway tracker. One codebase: a fast static website that is also an installable PWA.
"FreePlayIndex" is a **working title** (domain/trademark checks pending). Branding lives in `src/brand.ts`.

## Run it

```
npm run dev            # sync fixtures -> build -> serve on :4173
npm run sync:live      # real data (needs network access to gamerpower.com / freetogame.com)
npm run build && npm run serve
npm test               # unit tests (24)
npm run e2e            # real-Chrome tests: desktop, mobile, PWA, offline, time travel (65 checks)
npm run typecheck
```
Tooling (typescript, tsx, esbuild, playwright, sharp) is expected in `node_modules`. No runtime dependencies.

## Architecture (and why)

- **Static-first.** `sync` -> one normalized `catalogue.json` -> `build` prerenders SEO pages (home, game pages, etc.) and bundles a ~29 kB client. No server to run, host anywhere, cheap to scale. A scheduled job (cron/GitHub Action) runs `sync:live` + `build`.
- **Sync is server-side only.** Both APIs lack browser CORS and require attribution, so the browser never calls them (also keeps any future secrets off the frontend).
- **Shared renderers** (`src/shared/render.ts`) are used by both the build and the browser, so time-dependent content (countdowns, active/expired) is *recomputed on the device* and a stale page can never show an expired offer as active.
- **Data model** (`src/shared/types.ts`): Game (once) -> GamePlatform (per platform+store) -> FreeOffer (temporary promotions) + Source. Permanent access (`free-to-play`, `browser`, `open-source`, `demo`) lives on the game; temporary types (`free-to-keep`, `free-weekend`, `beta`, `dlc`, `in-game-item`) live only on offers. Add-ons (DLC/loot/beta) are separate `kind: "addon"` entries and never appear in game discovery.
- **Provenance:** every field records its source (`fieldSources`); platforms and offers carry `lastChecked` / `lastVerified`.
- **Trust rules in code:** offer status is computed from the clock; no end date => "not provided by source", never a countdown; offers not re-verified for 48h show *Unverified*; vanished offers become *Recently expired*; if a source fails, previous data is kept and ages to unverified.
- **PWA:** manifest, 192/512/maskable icons, service worker (precached shell, network-first pages and catalogue, saved-copy fallback flagged so the UI says "live availability can't be refreshed"), offline page, install button + iOS instructions.

## Data sources

| Source | Status | Notes |
|---|---|---|
| GamerPower API | adapter written | attribution link required, max 10 req/s, no CORS |
| FreeToGame API | adapter written | attribution link required, max 10 req/s, no CORS |
| Curated list (`data/curated`) | 3 open-source games | unverified until a last-checked date is recorded |
| SteamDB, itch.io, official storefronts | **not integrated** | see `data/sources.json` |

## Known limitations (read these)

1. **Live adapters have never run against real responses.** The sandbox could not reach the APIs, and their docs don't publish field names. Field names come from the known public shape and are validated defensively; run `npm run sync:live` and review the `[sync] rejected` log first. GamerPower dates are *assumed* UTC.
2. **Links are source redirects**, not official store URLs; the UI labels them as such. Resolving them to official URLs is the next data task.
3. **No artwork in fixtures.** Source thumbnails are hotlinked with credit (never copied); placeholders are shown when missing.
4. "PC" from a source stays `pc` (OS unknown); the Windows filter includes it and says so.
5. Gameplay tags (multiplayer etc.) are sparse; MMO/MOBA/Battle Royale genres derive multiplayer and are labelled "derived".
6. Not built yet: Hidden gems, popularity, low-spec finder, natural-language search, accounts, community, notifications (all need data or signals that don't exist yet; none are faked).
7. Fixture mode shows a visible banner and `noindex`/`Disallow` so dev data can't leak to search engines.


## Real data and thumbnails (live mode)

The dev fixtures contain no real artwork. To see real covers and listings, run on a machine with internet access:

    npm run live        # sync:live -> build -> serve

- **GamerPower / FreeToGame**: giveaways and F2P lists with their own thumbnails (hotlinked, with credit in the footer).
- **Steam** (`src/sync/adapters/steam.ts`): 100%-off specials become free-to-keep offers with *official* store URLs; known games are enriched with header art, screenshots, system requirements and multiplayer/controller flags via exact-title matching only. Throttled (1.3 s), budgeted (`STEAM_MAX_REQUESTS`, default 60/run), cached 7 days in `data/generated/steam-cache.json`. `STEAM_ENRICH=0` disables it.
- Steam's store endpoints are **undocumented**; the parsers are tested against hand-written sample payloads only. Check the first live run's `[sync]` log for rejected items and review Steam's terms before production.
- `.github/workflows/refresh.yml` refreshes hourly; add your deploy step.
