import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { matchKey } from './merge.js';
import type { AdapterResult, SourceRecord } from './draft.js';
import { parseSteamDetails, resolveSteamId, steamDetailsUrl, steamSearchUrl, trimDetails } from './adapters/steam.js';

const TTL = 7 * 86_400_000;
const DELAY = 1300; // ms between requests: these endpoints are undocumented, so be gentle.

interface Cache {
  search: Record<string, { id: string | null; ts: number }>;
  details: Record<string, { raw: unknown; ts: number }>;
}
type Fetcher = (url: string) => Promise<unknown>;

export interface EnrichOptions { cachePath: string; maxRequests: number; fetchJson: Fetcher; now?: number; delayMs?: number }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Resolve Steam app ids for known games (exact title match only) and fetch their store metadata.
 * Budgeted per run and cached for 7 days, so repeated runs fill in gradually and stay polite.
 * Stops at the first sign of throttling (HTTP 403/429/5xx) and keeps whatever it already got.
 */
export async function steamEnrich(known: SourceRecord[], opts: EnrichOptions): Promise<AdapterResult & { requests: number; stoppedEarly: string | null }> {
  const now = opts.now ?? Date.now();
  const delay = opts.delayMs ?? DELAY;
  const cache: Cache = existsSync(opts.cachePath) ? JSON.parse(await readFile(opts.cachePath, 'utf8')) : { search: {}, details: {} };
  const out: AdapterResult & { requests: number; stoppedEarly: string | null } = { sourceId: 'steam', records: [], rejected: [], requests: 0, stoppedEarly: null };
  const fresh = (ts: number) => now - ts < TTL;

  const call = async (url: string): Promise<unknown | undefined> => {
    if (out.stoppedEarly || out.requests >= opts.maxRequests) return undefined;
    if (out.requests > 0) await sleep(delay);
    out.requests++;
    try { return await opts.fetchJson(url); }
    catch (e) { out.stoppedEarly = e instanceof Error ? e.message : String(e); return undefined; }
  };

  const ids = new Map<string, string>(); // appid -> title that led us there
  const titles = new Map<string, string>();
  for (const r of known) {
    const sid = r.externalIds?.steam;
    if (sid) ids.set(sid, r.title);
    else if (r.kind === 'game') titles.set(matchKey(r.title, 'game'), r.title);
  }
  for (const [key, title] of titles) {
    let hit = cache.search[key];
    if (!hit || !fresh(hit.ts)) {
      const raw = await call(steamSearchUrl(title));
      if (raw === undefined) continue;
      hit = { id: resolveSteamId(raw, title), ts: now };
      cache.search[key] = hit;
    }
    if (hit.id) ids.set(hit.id, title);
  }
  for (const [id, title] of ids) {
    let d = cache.details[id];
    if (!d || !fresh(d.ts)) {
      const raw = await call(steamDetailsUrl(id));
      if (raw === undefined) continue;
      d = { raw: trimDetails(raw, id), ts: now };
      cache.details[id] = d;
    }
    const res = parseSteamDetails(d.raw, id);
    out.records.push(...res.records);
    out.rejected.push(...res.rejected.map((r) => ({ ...r, reason: `${title}: ${r.reason}` })));
  }
  await writeFile(opts.cachePath, JSON.stringify(cache));
  return out;
}
