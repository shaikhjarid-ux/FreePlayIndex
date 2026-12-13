import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offerStatus, endsSoon, recentlyExpired, timeLeftText, catalogueFreshness, HOUR, DAY } from '../src/shared/offers.js';
import { buildIndex, search, editDistance, filterGames, emptyFilters, paramsToFilters, filtersToParams } from '../src/shared/search.js';
import { parseGamerPower, parsePlatforms, parseGpDate, cleanTitle } from '../src/sync/adapters/gamerpower.js';
import { parseFreeToGame } from '../src/sync/adapters/freetogame.js';
import { mergeRecords, matchKey } from '../src/sync/merge.js';
import type { FreeOffer, Game } from '../src/shared/types.js';

const NOW = Date.parse('2026-06-01T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

const offer = (o: Partial<FreeOffer> = {}): FreeOffer => ({
  id: 'o1', gameId: 'g1', type: 'free-to-keep', platform: 'pc', store: 'epic', sourceId: 'gamerpower', sourceOfferId: '1', listingTitle: 'X',
  startDate: iso(NOW - DAY), endDate: iso(NOW + DAY), claimUrl: null, claimUrlKind: null, sourcePageUrl: null, claimInstructions: null,
  keepAfterClaim: null, regionRestrictions: null, worthUsd: null, sourceStatus: 'active', firstSeen: iso(NOW - DAY), lastVerified: iso(NOW - HOUR), ...o,
});
const game = (g: Partial<Game> = {}): Game => ({
  id: 'g1', slug: 'g1', title: 'Game', kind: 'game', description: null, artwork: null, screenshots: [], genres: [], tags: [], gameplay: [],
  developer: null, publisher: null, releaseDate: null, license: null, officialUrl: null, systemRequirements: null, access: ['free-to-play'],
  platforms: [], fieldSources: {}, addedAt: iso(NOW), updatedAt: iso(NOW), ...g,
});

/* ---------- offer status ---------- */
test('active offer with future end date is active', () => assert.equal(offerStatus(offer(), NOW), 'active'));
test('offer past its end date is expired even if source said active', () => assert.equal(offerStatus(offer({ endDate: iso(NOW - 1) }), NOW), 'expired'));
test('source-expired offers stay expired', () => assert.equal(offerStatus(offer({ sourceStatus: 'expired', endDate: null }), NOW), 'expired'));
test('unknown end date is active, not invented', () => {
  const o = offer({ endDate: null });
  assert.equal(offerStatus(o, NOW), 'active');
  assert.equal(timeLeftText(o.endDate, NOW), null);
  assert.equal(endsSoon(o, NOW), false);
});
test('offer not re-verified for >48h is unverified, not active', () => assert.equal(offerStatus(offer({ lastVerified: iso(NOW - 49 * HOUR) }), NOW), 'unverified'));
test('future start date is upcoming', () => assert.equal(offerStatus(offer({ startDate: iso(NOW + HOUR) }), NOW), 'upcoming'));
test('ending soon window is 48h', () => {
  assert.equal(endsSoon(offer({ endDate: iso(NOW + 47 * HOUR) }), NOW), true);
  assert.equal(endsSoon(offer({ endDate: iso(NOW + 49 * HOUR) }), NOW), false);
});
test('recently expired window is 14 days', () => {
  assert.equal(recentlyExpired(offer({ endDate: iso(NOW - 3 * DAY) }), NOW), true);
  assert.equal(recentlyExpired(offer({ endDate: iso(NOW - 20 * DAY) }), NOW), false);
});
test('time left text', () => {
  assert.equal(timeLeftText(iso(NOW + 90 * 60_000), NOW), '1h left');
  assert.equal(timeLeftText(iso(NOW + 3 * DAY), NOW), '3d left');
  assert.equal(timeLeftText(iso(NOW - 1), NOW), 'Ended');
});
test('catalogue freshness', () => {
  assert.equal(catalogueFreshness({ generatedAt: iso(NOW - HOUR) }, NOW), 'fresh');
  assert.equal(catalogueFreshness({ generatedAt: iso(NOW - 24 * HOUR) }, NOW), 'aging');
  assert.equal(catalogueFreshness({ generatedAt: iso(NOW - 72 * HOUR) }, NOW), 'stale');
});

/* ---------- search ---------- */
test('edit distance', () => {
  assert.equal(editDistance('terraria', 'terrarai', 2), 1); // transposition
  assert.equal(editDistance('abc', 'xyz', 1) > 1, true);
});
test('search is forgiving of typos and matches fields', () => {
  const games = [
    game({ id: 'a', title: 'Warframe', genres: ['Shooter'], developer: 'Digital Extremes' }),
    game({ id: 'b', title: 'Dota 2', genres: ['MOBA'], gameplay: ['multiplayer'] }),
    game({ id: 'c', title: 'SuperTuxKart', genres: ['Racing'] }),
  ];
  const idx = buildIndex(games);
  assert.deepEqual(search(idx, 'warfrmae').map((g) => g.id), ['a']); // one transposition
  assert.deepEqual(search(idx, 'wxxfxxme').map((g) => g.id), []); // too far
  assert.deepEqual(search(idx, 'warfrme').map((g) => g.id), ['a']); // one deletion
  assert.deepEqual(search(idx, 'racing').map((g) => g.id), ['c']);
  assert.deepEqual(search(idx, 'digital').map((g) => g.id), ['a']);
  assert.deepEqual(search(idx, 'multiplayer').map((g) => g.id), ['b']);
  assert.deepEqual(search(idx, 'dota').map((g) => g.id), ['b']);
  assert.equal(search(idx, 'zzzzzz').length, 0);
});
test('filters: Windows includes PC-unspecified; only currently-free games; addons excluded', () => {
  const g1 = game({ id: 'a', platforms: [{ platform: 'windows', store: 'other', storeUrl: null, urlKind: null, access: 'free-to-play', availability: 'available', lastChecked: null, sourceId: 'x' }] });
  const g2 = game({ id: 'b', access: [], platforms: [] }); // only an expired offer -> not discoverable
  const g3 = game({ id: 'c', kind: 'addon' });
  const g4 = game({ id: 'd', access: [] });
  const offers = new Map<string, FreeOffer[]>([
    ['b', [offer({ gameId: 'b', endDate: iso(NOW - 1) })]],
    ['d', [offer({ gameId: 'd', platform: 'pc' })]],
  ]);
  const f = { ...emptyFilters(), platforms: ['windows' as const] };
  assert.deepEqual(filterGames([g1, g2, g3, g4], offers, f, NOW).map((g) => g.id), ['a', 'd']);
  assert.deepEqual(filterGames([g1, g2, g3, g4], offers, emptyFilters(), NOW).map((g) => g.id), ['a', 'd']);
});
test('filter URL round-trip ignores junk', () => {
  const f = paramsToFilters(new URLSearchParams('q=x&platform=windows,bogus&access=free-to-keep&genre=rpg&play=pvp&sort=title'));
  assert.deepEqual(f.platforms, ['windows']);
  assert.equal(filtersToParams(f).get('sort'), 'title');
});

/* ---------- adapters ---------- */
test('platform parsing never guesses an OS', () => {
  assert.deepEqual(parsePlatforms('PC, Steam'), [{ platform: 'pc', store: 'steam' }]);
  assert.deepEqual(parsePlatforms('PC'), [{ platform: 'pc', store: 'other' }]);
  assert.deepEqual(parsePlatforms('VR'), []);
  assert.equal(parsePlatforms('PS5, Xbox Series X|S').length, 2);
});
test('date parsing', () => {
  assert.equal(parseGpDate('2026-06-02 10:30:00'), '2026-06-02T10:30:00.000Z');
  assert.equal(parseGpDate('N/A'), null);
  assert.equal(parseGpDate('garbage'), null);
});
test('title cleaning', () => {
  assert.equal(cleanTitle('Hades (Epic Games) Giveaway'), 'Hades');
  assert.equal(cleanTitle('Some Game - Free Weekend'), 'Some Game');
});
test('gamerpower: classification, rejection, non-array failure', () => {
  const raw = [
    { id: 1, title: 'A (Steam) Giveaway', type: 'Game', platforms: 'PC, Steam', end_date: 'N/A', description: 'Claim and keep forever', status: 'Active' },
    { id: 2, title: 'B - Free Weekend', type: 'Game', platforms: 'PC, Steam', end_date: '2026-06-02 00:00:00', description: 'x' },
    { id: 3, title: 'C Pack', type: 'Loot', platforms: 'Android', end_date: 'N/A' },
    { id: 4, title: 'D', type: 'Game', platforms: 'Toaster' },
    { id: 5, type: 'Game', platforms: 'PC' },
    { id: 6, title: 'E', type: 'Mystery', platforms: 'PC, Steam' },
  ];
  const r = parseGamerPower(raw);
  assert.equal(r.records.length, 3);
  assert.equal(r.rejected.length, 3);
  const [a, b, c] = r.records;
  assert.equal(a!.offers[0]!.type, 'free-to-keep');
  assert.equal(a!.offers[0]!.keepAfterClaim, true);
  assert.equal(a!.offers[0]!.endDate, null);
  assert.equal(b!.offers[0]!.type, 'free-weekend');
  assert.equal(b!.offers[0]!.keepAfterClaim, false);
  assert.equal(c!.kind, 'addon');
  assert.equal(c!.offers[0]!.type, 'in-game-item');
  assert.equal(a!.offers[0]!.claimUrlKind, null); // no URL in the raw item -> not claimed to be official
  assert.throws(() => parseGamerPower({ error: 1 }));
});
test('freetogame: platform handling, missing fields stay null', () => {
  const r = parseFreeToGame([
    { id: 1, title: 'X', genre: 'MMORPG', platform: 'PC (Windows), Web Browser', game_url: 'https://e.invalid/o/x' },
    { id: 2, title: 'Y', platform: 'Web Browser', short_description: '' },
    { id: 3, title: 'Z', platform: 'Console?' },
  ]);
  assert.equal(r.records.length, 2);
  assert.equal(r.rejected.length, 1);
  const x = r.records[0]!;
  assert.deepEqual(x.platforms.map((p) => p.platform), ['windows', 'browser']);
  assert.ok(x.platforms.every((p) => p.urlKind === 'source-redirect'));
  assert.deepEqual(x.gameplay, ['multiplayer']);
  assert.equal(x.gameplayBasis, 'derived:genre');
  const y = r.records[1]!;
  assert.equal(y.description, null);
  assert.equal(y.developer, null);
  assert.deepEqual(y.access, ['browser']);
});

/* ---------- merge / dedupe ---------- */
test('matchKey merges store variants but never games with addons', () => {
  assert.equal(matchKey('Hades (Epic Games) Giveaway', 'game'), matchKey('Hades', 'game'));
  assert.equal(matchKey('The Witness', 'game'), matchKey('Witness', 'game'));
  assert.notEqual(matchKey('Hades', 'game'), matchKey('Hades', 'addon'));
  assert.notEqual(matchKey('Portal', 'game'), matchKey('Portal 2', 'game'));
});

const ftg = parseFreeToGame([{ id: 1, title: 'Sample Quest', genre: 'RPG', platform: 'PC (Windows)', developer: 'Dev', short_description: 'FTG desc' }]);
const gp = (id: number, plat: string, end: string) => parseGamerPower([{ id, title: 'Sample Quest (Steam) Giveaway', type: 'Game', platforms: plat, end_date: end, description: 'GP desc' }]);

test('merge: one game across sources, field provenance recorded, no duplicates', () => {
  const now = iso(NOW);
  const { games, offers } = mergeRecords({
    now, mode: 'live', prev: null, okSources: new Set(['gamerpower', 'freetogame']),
    records: [...gp(1, 'PC, Steam', '2026-06-05 00:00:00').records, ...gp(2, 'PC, Epic Games Store', '2026-06-06 00:00:00').records, ...ftg.records],
  });
  assert.equal(games.length, 1);
  const g = games[0]!;
  assert.equal(g.description, 'FTG desc'); // higher-priority source wins
  assert.equal(g.fieldSources.description, 'freetogame');
  assert.equal(offers.length, 2);
  assert.ok(offers.every((o) => o.gameId === g.id));
  assert.equal(g.platforms[0]!.lastChecked, now);
});
test('merge: vanished offer becomes expired (kept), then dropped after retention', () => {
  const t0 = iso(NOW);
  const first = mergeRecords({ now: t0, mode: 'live', prev: null, okSources: new Set(['gamerpower']), records: gp(1, 'PC, Steam', '2026-06-05 00:00:00').records });
  const prev = { schemaVersion: 1 as const, generatedAt: t0, mode: 'live' as const, sources: [], ...first };
  const t1 = iso(NOW + 2 * DAY);
  const second = mergeRecords({ now: t1, mode: 'live', prev, okSources: new Set(['gamerpower']), records: [] });
  assert.equal(second.offers.length, 1);
  assert.equal(second.offers[0]!.sourceStatus, 'expired');
  assert.equal(second.games.length, 1); // game kept while it has an expired offer
  assert.equal(offerStatus(second.offers[0]!, NOW + 2 * DAY), 'expired');
  const t2 = iso(NOW + 40 * DAY);
  const prev2 = { ...prev, ...second, generatedAt: t1 };
  const third = mergeRecords({ now: t2, mode: 'live', prev: prev2, okSources: new Set(['gamerpower']), records: [] });
  assert.equal(third.offers.length, 0);
});
test('merge: failed source keeps previous data untouched (and it ages to unverified)', () => {
  const t0 = iso(NOW);
  const first = mergeRecords({ now: t0, mode: 'live', prev: null, okSources: new Set(['gamerpower']), records: gp(1, 'PC, Steam', '2026-06-20 00:00:00').records });
  const prev = { schemaVersion: 1 as const, generatedAt: t0, mode: 'live' as const, sources: [], ...first };
  const second = mergeRecords({ now: iso(NOW + 3 * DAY), mode: 'live', prev, okSources: new Set(), records: [] });
  assert.equal(second.offers.length, 1);
  assert.equal(second.offers[0]!.sourceStatus, 'active');
  assert.equal(second.offers[0]!.lastVerified, t0);
  assert.equal(offerStatus(second.offers[0]!, NOW + 3 * DAY), 'unverified');
});
test('merge: addedAt and firstSeen survive re-syncs', () => {
  const t0 = iso(NOW);
  const first = mergeRecords({ now: t0, mode: 'live', prev: null, okSources: new Set(['gamerpower']), records: gp(1, 'PC, Steam', '2026-06-20 00:00:00').records });
  const prev = { schemaVersion: 1 as const, generatedAt: t0, mode: 'live' as const, sources: [], ...first };
  const again = mergeRecords({ now: iso(NOW + DAY), mode: 'live', prev, okSources: new Set(['gamerpower']), records: gp(1, 'PC, Steam', '2026-06-20 00:00:00').records });
  assert.equal(again.games[0]!.addedAt, t0);
  assert.equal(again.offers[0]!.firstSeen, t0);
  assert.equal(again.offers[0]!.lastVerified, iso(NOW + DAY));
});

/* ---------- Steam adapter: HAND-WRITTEN sample payloads in the documented-by-convention shape. Not real Steam data. ---------- */
import { parseSteamSpecials, parseSteamDetails, resolveSteamId, stripHtml } from '../src/sync/adapters/steam.js';

test('steam specials: only 100% off become free-to-keep, with official URL and real end time', () => {
  const res = parseSteamSpecials({ specials: { items: [
    { id: 1, name: 'Sample A', discount_percent: 100, final_price: 0, discounted: true, windows_available: true, mac_available: false, linux_available: true, discount_expiration: 1900000000, header_image: 'https://x/a.jpg' },
    { id: 2, name: 'Sample B', discount_percent: 50, final_price: 500, discounted: true, windows_available: true },
    { id: 3, name: 'Sample C', discount_percent: 100, final_price: 0, discounted: true },
  ] } });
  assert.equal(res.records.length, 1);
  const r = res.records[0]!;
  assert.equal(r.offers.length, 2);
  assert.ok(r.offers.every((o) => o.type === 'free-to-keep' && o.claimUrlKind === 'official' && o.claimUrl === 'https://store.steampowered.com/app/1/'));
  assert.equal(r.offers[0]!.endDate, new Date(1900000000 * 1000).toISOString());
  assert.equal(res.rejected.length, 1); // no platform flags -> refuse to guess
});
test('steam specials: wrong shape throws instead of inventing data', () => assert.throws(() => parseSteamSpecials({ nope: 1 })));
test('steam id resolution requires a single exact title match', () => {
  const items = [{ id: 10, type: 'app', name: 'Sample Game' }, { id: 11, type: 'app', name: 'Sample Game 2' }];
  assert.equal(resolveSteamId({ items }, 'Sample Game'), '10');
  assert.equal(resolveSteamId({ items }, 'Sample'), null);
  assert.equal(resolveSteamId({ items: [...items, { id: 12, type: 'app', name: 'Sample Game' }] }, 'Sample Game'), null);
});
test('steam details: free game gets official platform links, art, shots, requirements', () => {
  const res = parseSteamDetails({ '10': { success: true, data: {
    type: 'game', name: 'Sample Game', is_free: true, short_description: 'd', header_image: 'https://x/h.jpg',
    platforms: { windows: true, mac: false, linux: true }, genres: [{ description: 'Action' }, { description: 'Free to Play' }],
    categories: [{ description: 'Multi-player' }, { description: 'Full controller support' }],
    screenshots: [{ path_thumbnail: 'https://x/1.jpg' }], pc_requirements: { minimum: '<strong>OS:</strong> Win10<br>RAM: 4 GB' },
    release_date: { coming_soon: false, date: '3 Mar, 2020' },
  } } }, '10');
  const r = res.records[0]!;
  assert.deepEqual(r.platforms.map((p) => p.platform).sort(), ['linux', 'windows']);
  assert.ok(r.platforms.every((p) => p.urlKind === 'official'));
  assert.deepEqual(r.gameplay.sort(), ['controller', 'multiplayer']);
  assert.equal(r.requirements?.minimum, 'OS: Win10\nRAM: 4 GB');
  assert.equal(r.releaseDate, '2020-03-03');
  assert.deepEqual(r.genres, ['Action']);
});
test('steam details: paid game gets metadata but NO free access or platform listing', () => {
  const res = parseSteamDetails({ '5': { success: true, data: { type: 'game', name: 'Paid', is_free: false, platforms: { windows: true } } } }, '5');
  assert.deepEqual(res.records[0]!.access, []);
  assert.equal(res.records[0]!.platforms.length, 0);
});
test('steam details: unavailable or non-game apps are rejected', () => {
  assert.equal(parseSteamDetails({ '1': { success: false } }, '1').records.length, 0);
  assert.equal(parseSteamDetails({ '1': { success: true, data: { type: 'dlc', name: 'x' } } }, '1').records.length, 0);
});
test('stripHtml', () => assert.equal(stripHtml('a&amp;b<br>c'), 'a&b\nc'));
