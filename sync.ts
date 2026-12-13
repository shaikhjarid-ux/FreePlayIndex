/**
 * Data sync CLI.
 *   tsx src/sync/sync.ts --fixtures   development fixtures (output clearly marked mode:"fixture")
 *   tsx src/sync/sync.ts --live       fetch real APIs (server-side; they do not allow browser CORS)
 *
 * Outputs data/generated/catalogue.<mode>.json. Fixture and live data never mix.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGamerPower, GAMERPOWER_URL } from './adapters/gamerpower.js';
import { parseFreeToGame, FREETOGAME_URL } from './adapters/freetogame.js';
import { parseCurated } from './adapters/curated.js';
import { parseSteamSpecials, STEAM_FEATURED_URL } from './adapters/steam.js';
import { steamEnrich } from './steam-enrich.js';
import { mergeRecords } from './merge.js';
import type { AdapterResult } from './draft.js';
import type { Catalogue, Source, SourceId } from '../shared/types.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const UA = 'FreePlayIndex/0.1 (free-game discovery; contact: set-in-config)';

const pad = (n: number) => String(n).padStart(2, '0');
const toGpDate = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
};

/** Fixture files use relative tokens ("+30h", "-2d") so offers never go stale on disk. */
export function resolveRelativeDates(v: unknown, nowMs: number): unknown {
  if (typeof v === 'string') {
    const m = /^([+-])(\d+)([hd])$/.exec(v);
    if (!m) return v;
    const unit = m[3] === 'h' ? 3_600_000 : 86_400_000;
    return toGpDate(nowMs + (m[1] === '-' ? -1 : 1) * Number(m[2]) * unit);
  }
  if (Array.isArray(v)) return v.map((x) => resolveRelativeDates(x, nowMs));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolveRelativeDates(x, nowMs)]));
  return v;
}

const readJson = async (p: string) => JSON.parse(await readFile(p, 'utf8')) as unknown;

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
  if (res.status === 201) return []; // GamerPower: "no active giveaways"
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
}

export interface SyncOptions {
  mode: 'live' | 'fixture';
  now?: Date;
  root?: string;
  out?: string;
}

export async function runSync(opts: SyncOptions): Promise<Catalogue> {
  const root = opts.root ?? ROOT;
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const outFile = opts.out ?? path.join(root, 'data/generated', `catalogue.${opts.mode}.json`);
  const sourcesMeta = (await readJson(path.join(root, 'data/sources.json'))) as {
    integrated: { id: string; name: string; url: string; kind: 'api' | 'curated'; attribution: string | null }[];
  };

  let prev: Catalogue | null = null;
  if (existsSync(outFile)) {
    try { prev = (await readJson(outFile)) as Catalogue; } catch { prev = null; }
  }
  const prevSources = new Map((prev?.sources ?? []).map((s) => [s.id, s]));

  const loaders: Record<string, () => Promise<AdapterResult>> = {
    gamerpower: async () =>
      parseGamerPower(
        opts.mode === 'fixture'
          ? resolveRelativeDates(await readJson(path.join(root, 'data/fixtures/dev/gamerpower.json')), now.getTime())
          : await fetchJson(GAMERPOWER_URL),
      ),
    freetogame: async () =>
      parseFreeToGame(opts.mode === 'fixture' ? await readJson(path.join(root, 'data/fixtures/dev/freetogame.json')) : await fetchJson(FREETOGAME_URL)),
    curated: async () => parseCurated(await readJson(path.join(root, 'data/curated/games.json'))),
    // Steam has no dev fixture on purpose: we never invent store payloads. It only runs in live mode.
    steam: async () => (opts.mode === 'live' ? parseSteamSpecials(await fetchJson(STEAM_FEATURED_URL)) : { sourceId: 'steam', records: [], rejected: [] }),
  };

  const okSources = new Set<SourceId>();
  const records: AdapterResult['records'] = [];
  const sources: Source[] = [];

  for (const meta of sourcesMeta.integrated) {
    const load = loaders[meta.id];
    const base: Source = {
      id: meta.id, name: meta.name, url: meta.url, kind: meta.kind, attribution: meta.attribution,
      lastSuccessfulUpdate: prevSources.get(meta.id)?.lastSuccessfulUpdate ?? null,
    };
    if (!load) continue;
    if (meta.id === 'steam' && opts.mode !== 'live') continue; // no fixture: omit entirely in dev
    try {
      const res = await load();
      okSources.add(meta.id);
      records.push(...res.records);
      base.lastSuccessfulUpdate = nowIso;
      base.lastError = null;
      console.log(`[sync] ${meta.id}: ${res.records.length} records, ${res.rejected.length} rejected`);
      for (const r of res.rejected) console.log(`[sync]   rejected ${r.id}: ${r.reason}`);
    } catch (err) {
      base.lastError = err instanceof Error ? err.message : String(err);
      console.error(`[sync] ${meta.id} FAILED: ${base.lastError} (keeping previous data for this source)`);
    }
    sources.push(base);
  }

  // Steam enrichment: official art, screenshots, requirements and links for games we already know (live only).
  if (opts.mode === 'live' && process.env.STEAM_ENRICH !== '0') {
    try {
      const res = await steamEnrich(records, {
        cachePath: path.join(root, 'data/generated/steam-cache.json'),
        maxRequests: Number(process.env.STEAM_MAX_REQUESTS ?? 60),
        fetchJson,
      });
      records.push(...res.records);
      okSources.add('steam' as SourceId);
      console.log(`[sync] steam enrich: ${res.records.length} records, ${res.requests} requests${res.stoppedEarly ? `, stopped early (${res.stoppedEarly})` : ''}`);
      if (!sources.some((x) => x.id === 'steam')) {
        const m = sourcesMeta.integrated.find((x) => x.id === 'steam');
        if (m) sources.push({ id: m.id, name: m.name, url: m.url, kind: m.kind, attribution: m.attribution, lastSuccessfulUpdate: nowIso, lastError: res.stoppedEarly });
      }
    } catch (err) {
      console.error(`[sync] steam enrich FAILED: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const { games, offers } = mergeRecords({ now: nowIso, records, okSources, prev: prev?.mode === opts.mode ? prev : null, mode: opts.mode });
  const catalogue: Catalogue = { schemaVersion: 1, generatedAt: nowIso, mode: opts.mode, sources, games, offers };

  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, JSON.stringify(catalogue));
  console.log(`[sync] wrote ${path.relative(root, outFile)}: ${games.length} games, ${offers.length} offers (mode: ${opts.mode})`);
  return catalogue;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv.includes('--live') ? 'live' : 'fixture';
  runSync({ mode }).catch((e) => { console.error(e); process.exit(1); });
}
