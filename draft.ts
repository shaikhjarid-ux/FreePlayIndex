import type {
  Gameplay, GamePlatform, OfferType, PermanentAccess, PlatformId, SourceId, StoreId,
} from '../shared/types.js';

/** What an adapter hands to the merger: one source's view of one game/listing. */
export interface OfferDraft {
  sourceOfferId: string;
  type: OfferType;
  platform: PlatformId;
  store: StoreId;
  listingTitle: string;
  startDate: string | null;
  endDate: string | null;
  claimUrl: string | null;
  claimUrlKind: 'official' | 'source-redirect' | null;
  sourcePageUrl: string | null;
  claimInstructions: string | null;
  keepAfterClaim: boolean | null;
  regionRestrictions: string[] | null;
  worthUsd: number | null;
  sourceStatus: 'active' | 'expired';
}

export interface SourceRecord {
  sourceId: SourceId;
  title: string;
  kind: 'game' | 'addon';
  description: string | null;
  artworkUrl: string | null;
  genres: string[];
  tags: string[];
  gameplay: Gameplay[];
  gameplayBasis: 'source' | 'derived:genre' | null;
  developer: string | null;
  publisher: string | null;
  releaseDate: string | null;
  license: string | null;
  officialUrl: string | null;
  access: PermanentAccess[];
  screenshots?: string[];
  requirements?: { minimum: string | null; recommended: string | null } | null;
  externalIds?: Record<string, string>;
  /** lastChecked: omit for API sources (stamped with sync time); curated entries give their own date or null. */
  platforms: (Omit<GamePlatform, 'lastChecked'> & { lastChecked?: string | null })[];
  offers: OfferDraft[];
}

export interface AdapterResult {
  sourceId: SourceId;
  records: SourceRecord[];
  /** Raw items we could not use, with reasons. Surfaced in sync logs - never silently dropped. */
  rejected: { id: string; reason: string }[];
}

export const asString = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() && v.trim().toUpperCase() !== 'N/A' ? v.trim() : null;
