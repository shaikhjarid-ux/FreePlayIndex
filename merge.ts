import { slugify } from '../shared/taxonomy.js';
import type {
  Artwork, Catalogue, FreeOffer, Game, GamePlatform, Gameplay, PermanentAccess, SourceId,
} from '../shared/types.js';
import type { SourceRecord } from './draft.js';

/** Fields are filled from the highest-priority source that has them. */
const PRIORITY: SourceId[] = ['curated', 'steam', 'freetogame', 'gamerpower'];
const rank = (s: SourceId) => {
  const i = PRIORITY.indexOf(s);
  return i === -1 ? PRIORITY.length : i;
};

/** Stable key for "same game": strips punctuation, store tags and giveaway wording. Different kinds never merge. */
export function matchKey(title: string, kind: 'game' | 'addon'): string {
  const t = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\((?:steam|epic[^)]*|gog|itch\.io|ubisoft|ea app|origin|xbox[^)]*|ps\d|pc|android|ios)\)/g, ' ')
    .replace(/\bgiveaway\b/g, ' ')
    .replace(/[™®©]/g, '')
    .replace(/&/g, ' and ')
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, '');
  return `${kind}:${t}`;
}

export interface MergeInput {
  now: string;
  records: SourceRecord[];
  /** Sources that returned usable data this run. */
  okSources: Set<SourceId>;
  prev: Catalogue | null;
  mode: 'live' | 'fixture';
  expiredRetentionMs?: number;
}

const maxIso = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : (a ?? b));

export function mergeRecords(inp: MergeInput): { games: Game[]; offers: FreeOffer[] } {
  const { now, records, okSources, prev, mode } = inp;
  const isFixture = mode === 'fixture';
  const prevGames = new Map((prev?.games ?? []).map((g) => [g.id, g]));
  const prevOffers = new Map((prev?.offers ?? []).map((o) => [o.id, o]));

  // 1. group records by game identity
  const groups = new Map<string, SourceRecord[]>();
  for (const r of records) {
    const k = matchKey(r.title, r.kind);
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }

  const games: Game[] = [];
  const offers: FreeOffer[] = [];
  const usedSlugs = new Set<string>();
  const uniqueSlug = (base: string, kind: 'game' | 'addon') => {
    let s = base || 'game';
    if (kind === 'addon') s = `${s}-extras`;
    let n = 2;
    const root = s;
    while (usedSlugs.has(s)) s = `${root}-${n++}`;
    usedSlugs.add(s);
    return s;
  };

  for (const [, recs] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    recs.sort((a, b) => rank(a.sourceId) - rank(b.sourceId));
    const first = recs[0]!;
    const slug = uniqueSlug(slugify(first.title), first.kind);
    const id = `g_${slug}`;
    const old = prevGames.get(id);

    const fieldSources: Record<string, string> = {};
    const pick = <T,>(field: string, get: (r: SourceRecord) => T | null | undefined): T | null => {
      for (const r of recs) {
        const v = get(r);
        if (v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0) && v !== '') {
          fieldSources[field] = r.sourceId;
          return v;
        }
      }
      return null;
    };

    const genres = pick<string[]>('genres', (r) => r.genres) ?? [];
    const gameplaySrc = recs.find((r) => r.gameplay.length);
    const gameplay: Gameplay[] = [...new Set(recs.flatMap((r) => r.gameplay))];
    if (gameplaySrc) fieldSources.gameplay = gameplaySrc.gameplayBasis === 'derived:genre' ? 'derived:genre' : gameplaySrc.sourceId;

    const artUrl = pick<string>('artwork', (r) => r.artworkUrl);
    const artSource = (fieldSources.artwork ?? first.sourceId) as SourceId;
    const artwork: Artwork | null = artUrl ? { url: artUrl, sourceId: artSource } : null;

    // platforms: unique by platform+store, prefer entries carrying a URL
    const platMap = new Map<string, GamePlatform>();
    for (const r of recs) {
      for (const p of r.platforms) {
        const key = `${p.platform}|${p.store}`;
        const lastChecked = p.lastChecked !== undefined ? p.lastChecked : now;
        const cur = platMap.get(key);
        const entry: GamePlatform = { ...p, lastChecked };
        if (!cur) platMap.set(key, entry);
        else platMap.set(key, { ...(cur.storeUrl ? cur : entry), lastChecked: maxIso(cur.lastChecked, lastChecked), availability: cur.availability === 'available' || entry.availability === 'available' ? 'available' : 'unverified' });
      }
    }

    const access = [...new Set(recs.flatMap((r) => r.access))] as PermanentAccess[];

    const game: Game = {
      id,
      slug,
      title: first.title,
      kind: first.kind,
      description: pick('description', (r) => r.description),
      artwork,
      screenshots: pick<string[]>('screenshots', (r) => r.screenshots) ?? [],
      genres,
      tags: [...new Set(recs.flatMap((r) => r.tags))],
      gameplay,
      developer: pick('developer', (r) => r.developer),
      publisher: pick('publisher', (r) => r.publisher),
      releaseDate: pick('releaseDate', (r) => r.releaseDate),
      license: pick('license', (r) => r.license),
      officialUrl: pick('officialUrl', (r) => r.officialUrl),
      systemRequirements: pick('systemRequirements', (r) => r.requirements ?? null),
      externalIds: Object.assign({}, ...recs.map((r) => r.externalIds ?? {})),
      access,
      platforms: [...platMap.values()],
      fieldSources,
      addedAt: old?.addedAt ?? now,
      updatedAt: now,
      ...(isFixture ? { isFixture: true } : {}),
    };
    games.push(game);

    for (const r of recs) {
      for (const d of r.offers) {
        const oid = `o_${r.sourceId}_${d.sourceOfferId}`;
        const o: FreeOffer = {
          id: oid,
          gameId: id,
          sourceId: r.sourceId,
          ...d,
          firstSeen: prevOffers.get(oid)?.firstSeen ?? now,
          lastVerified: now,
          expiredDetectedAt: d.sourceStatus === 'expired' ? (prevOffers.get(oid)?.expiredDetectedAt ?? now) : null,
          ...(isFixture ? { isFixture: true } : {}),
        };
        offers.push(o);
      }
    }
  }

  // 2. carry over previous data that this run cannot speak for
  const keep = inp.expiredRetentionMs ?? 30 * 86_400_000;
  const nowMs = Date.parse(now);
  const have = new Set(offers.map((o) => o.id));
  const carriedGameIds = new Set<string>();

  for (const [oid, o] of prevOffers) {
    if (have.has(oid)) continue;
    if (!okSources.has(o.sourceId)) {
      // Source failed: keep as-is. lastVerified stays old, so it will degrade to "unverified" by itself.
      offers.push(o);
      carriedGameIds.add(o.gameId);
      continue;
    }
    // Source OK but offer is gone from its feed => it ended (or was withdrawn).
    const detected = o.expiredDetectedAt ?? now;
    const expired: FreeOffer = { ...o, sourceStatus: 'expired', expiredDetectedAt: detected };
    if (nowMs - Date.parse(detected) <= keep) {
      offers.push(expired);
      carriedGameIds.add(o.gameId);
    }
  }

  const gameIds = new Set(games.map((g) => g.id));
  for (const [gid, g] of prevGames) {
    if (gameIds.has(gid)) continue;
    const sources = new Set<string>([...Object.values(g.fieldSources), ...g.platforms.map((p) => p.sourceId)]);
    const sourceDown = [...sources].some((s) => !okSources.has(s) && s !== 'derived:genre');
    if (carriedGameIds.has(gid) || sourceDown) {
      games.push(g);
      gameIds.add(gid);
    }
  }
  // drop offers whose game vanished
  const finalOffers = offers.filter((o) => gameIds.has(o.gameId));

  games.sort((a, b) => a.title.localeCompare(b.title));
  finalOffers.sort((a, b) => a.id.localeCompare(b.id));
  return { games, offers: finalOffers };
}
