/**
 * Normalized data model. A game exists ONCE regardless of how many stores or
 * sources list it; per-platform availability and temporary offers hang off it.
 */

export type PlatformId =
  | 'windows'
  | 'macos'
  | 'linux'
  | 'pc' // source says "PC" without naming an OS - never assumed to be Windows
  | 'playstation'
  | 'xbox'
  | 'nintendo'
  | 'android'
  | 'ios'
  | 'browser';

export type StoreId =
  | 'steam'
  | 'epic'
  | 'gog'
  | 'itch'
  | 'ubisoft'
  | 'ea'
  | 'battlenet'
  | 'playstation-store'
  | 'xbox-store'
  | 'nintendo-eshop'
  | 'google-play'
  | 'app-store'
  | 'web'
  | 'official-site'
  | 'other';

/** Permanent access types describe the base game; temporary ones live on offers. */
export type AccessType =
  | 'free-to-play'
  | 'browser'
  | 'open-source'
  | 'demo'
  | 'free-to-keep'
  | 'free-weekend'
  | 'beta'
  | 'dlc'
  | 'in-game-item';

export type PermanentAccess = 'free-to-play' | 'browser' | 'open-source' | 'demo';
export type OfferType = 'free-to-keep' | 'free-weekend' | 'beta' | 'dlc' | 'in-game-item';

export type Gameplay =
  | 'single-player'
  | 'multiplayer'
  | 'online-coop'
  | 'local-coop'
  | 'pvp'
  | 'pve'
  | 'controller';

export type SourceId = 'gamerpower' | 'freetogame' | 'curated' | (string & {});

export interface Artwork {
  url: string;
  /** Where the image comes from, for credit. Never copied to our own hosting. */
  sourceId: SourceId;
}

export interface GamePlatform {
  platform: PlatformId;
  store: StoreId;
  storeUrl: string | null;
  /** 'official' = points at the store/developer; 'source-redirect' = a link served by the data source that redirects to the store. */
  urlKind: 'official' | 'source-redirect' | null;
  access: PermanentAccess;
  availability: 'available' | 'unverified';
  lastChecked: string | null;
  sourceId: SourceId;
}

export interface Game {
  id: string;
  slug: string;
  title: string;
  /** 'addon' = DLC / in-game loot / beta access listing that is NOT a full game. Excluded from catalogue discovery. */
  kind: 'game' | 'addon';
  description: string | null;
  artwork: Artwork | null;
  screenshots: string[];
  genres: string[];
  tags: string[];
  gameplay: Gameplay[];
  developer: string | null;
  publisher: string | null;
  releaseDate: string | null;
  license: string | null;
  officialUrl: string | null;
  systemRequirements: { minimum: string | null; recommended: string | null } | null;
  /** IDs on other services (e.g. steam app id). Used for enrichment and official links. */
  externalIds?: Record<string, string>;
  /** Permanent free access types (never temporary promotions). */
  access: PermanentAccess[];
  platforms: GamePlatform[];
  /** Which source supplied each field - nothing here is invented. */
  fieldSources: Record<string, string>;
  addedAt: string;
  updatedAt: string;
  isFixture?: boolean;
}

export type OfferStatus = 'active' | 'expired' | 'upcoming' | 'unverified';

export interface FreeOffer {
  id: string;
  gameId: string;
  type: OfferType;
  platform: PlatformId;
  store: StoreId;
  sourceId: SourceId;
  sourceOfferId: string;
  listingTitle: string;
  startDate: string | null;
  /** null = the source gave no end date. We never invent one. */
  endDate: string | null;
  claimUrl: string | null;
  claimUrlKind: 'official' | 'source-redirect' | null;
  sourcePageUrl: string | null;
  claimInstructions: string | null;
  /** true = source text says it can be kept; null = not stated by the source. */
  keepAfterClaim: boolean | null;
  /** null = unknown, [] = confirmed none. */
  regionRestrictions: string[] | null;
  worthUsd: number | null;
  /** Status as reported by the source at last verification. */
  sourceStatus: 'active' | 'expired';
  firstSeen: string;
  lastVerified: string;
  /** Set when we saw it disappear from the source feed. */
  expiredDetectedAt?: string | null;
  isFixture?: boolean;
}

export interface Source {
  id: SourceId;
  name: string;
  url: string;
  kind: 'api' | 'curated';
  attribution: string | null;
  lastSuccessfulUpdate: string | null;
  lastError?: string | null;
}

export interface Catalogue {
  schemaVersion: 1;
  generatedAt: string;
  /** 'fixture' = development fixtures, NOT real availability data. */
  mode: 'live' | 'fixture';
  sources: Source[];
  games: Game[];
  offers: FreeOffer[];
}
