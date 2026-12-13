import { asString, type AdapterResult, type SourceRecord } from '../draft.js';
import { canonicalGenre } from '../../shared/taxonomy.js';
import type { Gameplay, GamePlatform, PlatformId } from '../../shared/types.js';
import { matchKey } from '../merge.js';

/**
 * Steam store adapter. These are Steam's UNDOCUMENTED store endpoints (no key), widely used but with no
 * published terms or guaranteed stability, so: throttle hard, cache, degrade gracefully, and review
 * Steam's terms before production use. Response shapes below are from the public endpoints' known
 * format and have NOT been verified against live responses from this build environment.
 *
 * What it gives us that the other sources can't: OFFICIAL store URLs, official header art,
 * screenshots, system requirements and source-stated multiplayer/controller data.
 */
export const STEAM_FEATURED_URL = 'https://store.steampowered.com/api/featuredcategories?cc=us&l=english';
export const steamSearchUrl = (t: string) => `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(t)}&l=english&cc=us`;
export const steamDetailsUrl = (id: string | number) => `https://store.steampowered.com/api/appdetails?appids=${id}&cc=us&l=english`;
export const steamStoreUrl = (id: string | number) => `https://store.steampowered.com/app/${id}/`;

const OS: [string, PlatformId][] = [['windows', 'windows'], ['mac', 'macos'], ['linux', 'linux']];
const osPlatforms = (flags: Record<string, unknown> | undefined, suffix = ''): PlatformId[] =>
  OS.filter(([k]) => flags?.[`${k}${suffix}`] === true).map(([, p]) => p);

export function stripHtml(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/li>/gi, '\n').replace(/<li>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

const GAMEPLAY: Record<string, Gameplay> = {
  'single-player': 'single-player',
  'multi-player': 'multiplayer',
  'mmo': 'multiplayer',
  'pvp': 'pvp',
  'online pvp': 'pvp',
  'lan pvp': 'pvp',
  'online co-op': 'online-coop',
  'shared/split screen co-op': 'local-coop',
  'full controller support': 'controller',
  'partial controller support': 'controller',
};
export function gameplayFromCategories(cats: unknown): Gameplay[] {
  if (!Array.isArray(cats)) return [];
  const out = new Set<Gameplay>();
  for (const c of cats) {
    const g = GAMEPLAY[String((c as { description?: unknown })?.description ?? '').toLowerCase()];
    if (g) out.add(g);
  }
  return [...out];
}

/** Specials that are 100% off = temporary free-to-keep promotions with a real end time and the OFFICIAL store link. */
export function parseSteamSpecials(raw: unknown): AdapterResult {
  const items = (raw as { specials?: { items?: unknown } })?.specials?.items;
  if (!Array.isArray(items)) throw new Error('Steam: expected specials.items array');
  const records: SourceRecord[] = [];
  const rejected: AdapterResult['rejected'] = [];
  for (const it of items) {
    const r = (it ?? {}) as Record<string, unknown>;
    const id = r.id != null ? String(r.id) : '';
    const name = asString(r.name);
    if (!id || !name) { rejected.push({ id: id || '?', reason: 'missing id or name' }); continue; }
    const free = r.discount_percent === 100 || (r.discounted === true && r.final_price === 0);
    if (!free) continue; // an ordinary sale: not our business
    const platforms = osPlatforms(r, '_available');
    if (!platforms.length) { rejected.push({ id, reason: 'no platform flags; refusing to guess' }); continue; }
    const exp = typeof r.discount_expiration === 'number' && r.discount_expiration > 0 ? new Date(r.discount_expiration * 1000).toISOString() : null;
    records.push({
      sourceId: 'steam', title: name, kind: 'game', description: null,
      artworkUrl: asString(r.header_image) ?? asString(r.large_capsule_image),
      genres: [], tags: [], gameplay: [], gameplayBasis: null, developer: null, publisher: null, releaseDate: null, license: null,
      officialUrl: steamStoreUrl(id), access: [], platforms: [],
      externalIds: { steam: id },
      offers: platforms.map((platform) => ({
        sourceOfferId: `${id}:${platform}`, type: 'free-to-keep', platform, store: 'steam', listingTitle: name,
        startDate: null, endDate: exp, claimUrl: steamStoreUrl(id), claimUrlKind: 'official', sourcePageUrl: steamStoreUrl(id),
        claimInstructions: null, keepAfterClaim: null, regionRestrictions: null, worthUsd: null, sourceStatus: 'active',
      })),
    });
  }
  return { sourceId: 'steam', records, rejected };
}

/** storesearch result -> app id, ONLY on an exact (normalized) title match. Anything fuzzier is refused. */
export function resolveSteamId(raw: unknown, title: string): string | null {
  const items = (raw as { items?: unknown })?.items;
  if (!Array.isArray(items)) return null;
  const want = matchKey(title, 'game');
  const hits = items.filter((i) => {
    const o = i as { type?: unknown; id?: unknown; name?: unknown };
    return (o.type === undefined || o.type === 'app') && o.id != null && typeof o.name === 'string' && matchKey(o.name, 'game') === want;
  });
  return hits.length === 1 ? String((hits[0] as { id: unknown }).id) : null; // ambiguous => no match
}

function parseReleaseDate(v: unknown): string | null {
  const s = asString((v as { date?: unknown })?.date);
  if (!s || (v as { coming_soon?: unknown }).coming_soon === true) return null;
  const ms = Date.parse(`${s} UTC`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString().slice(0, 10);
}

/** appdetails (one app) -> metadata record. Only `is_free` games get permanent free access and a Steam link. */
export function parseSteamDetails(raw: unknown, appid: string): AdapterResult {
  const entry = (raw as Record<string, { success?: boolean; data?: Record<string, unknown> }> | null)?.[appid];
  if (!entry?.success || !entry.data) return { sourceId: 'steam', records: [], rejected: [{ id: appid, reason: 'appdetails unavailable (removed or region-locked)' }] };
  const d = entry.data;
  if (d.type !== 'game') return { sourceId: 'steam', records: [], rejected: [{ id: appid, reason: `type is "${String(d.type)}", not a game` }] };
  const title = asString(d.name);
  if (!title) return { sourceId: 'steam', records: [], rejected: [{ id: appid, reason: 'missing name' }] };

  const isFree = d.is_free === true;
  const os = osPlatforms(d.platforms as Record<string, unknown> | undefined);
  const url = steamStoreUrl(appid);
  const platforms: SourceRecord['platforms'] = isFree
    ? os.map((platform): Omit<GamePlatform, 'lastChecked'> => ({ platform, store: 'steam', storeUrl: url, urlKind: 'official', access: 'free-to-play', availability: 'available', sourceId: 'steam' }))
    : [];
  const genres = (Array.isArray(d.genres) ? d.genres : [])
    .map((g) => asString((g as { description?: unknown }).description))
    .filter((g): g is string => !!g && g !== 'Free to Play' && g !== 'Early Access')
    .map(canonicalGenre);
  const shots = (Array.isArray(d.screenshots) ? d.screenshots : [])
    .map((s) => asString((s as { path_thumbnail?: unknown }).path_thumbnail)).filter((u): u is string => !!u).slice(0, 8);
  const req = d.pc_requirements as { minimum?: unknown; recommended?: unknown } | unknown[] | undefined;
  const reqObj = req && !Array.isArray(req) ? req : null;
  const min = typeof reqObj?.minimum === 'string' ? stripHtml(reqObj.minimum) : null;
  const rec = typeof reqObj?.recommended === 'string' ? stripHtml(reqObj.recommended) : null;
  const gameplay = gameplayFromCategories(d.categories);
  const devs = Array.isArray(d.developers) ? (d.developers as unknown[]).filter((x) => typeof x === 'string') as string[] : [];
  const pubs = Array.isArray(d.publishers) ? (d.publishers as unknown[]).filter((x) => typeof x === 'string') as string[] : [];

  return {
    sourceId: 'steam',
    rejected: [],
    records: [{
      sourceId: 'steam', title, kind: 'game',
      description: asString(d.short_description), artworkUrl: asString(d.header_image),
      screenshots: shots, genres, tags: [], gameplay, gameplayBasis: gameplay.length ? 'source' : null,
      developer: devs.join(', ') || null, publisher: pubs.join(', ') || null, releaseDate: parseReleaseDate(d.release_date),
      license: null, officialUrl: url, access: isFree ? ['free-to-play'] : [], platforms, offers: [],
      requirements: min || rec ? { minimum: min, recommended: rec } : null,
      externalIds: { steam: appid },
    }],
  };
}

/** Keep only the fields we read, so the on-disk cache stays small. */
export function trimDetails(raw: unknown, appid: string): unknown {
  const e = (raw as Record<string, { success?: boolean; data?: Record<string, unknown> }> | null)?.[appid];
  if (!e?.success || !e.data) return { [appid]: { success: false } };
  const keep = ['type', 'name', 'is_free', 'short_description', 'header_image', 'developers', 'publishers', 'genres', 'categories', 'platforms', 'release_date', 'pc_requirements'];
  const data = Object.fromEntries(keep.filter((k) => k in e.data!).map((k) => [k, e.data![k]]));
  data.screenshots = (Array.isArray(e.data.screenshots) ? e.data.screenshots : []).slice(0, 8).map((s) => ({ path_thumbnail: (s as { path_thumbnail?: unknown }).path_thumbnail }));
  return { [appid]: { success: true, data } };
}
