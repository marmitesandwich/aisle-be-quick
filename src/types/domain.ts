export type SortMode =
  | 'relevance'
  | 'unit_price_asc'
  | 'price_asc'
  | 'clubcard_savings'
  | 'price_drop'
  | 'title_asc';

export type OpRole =
  | 'search'
  | 'favourites'
  | 'basket_get'
  | 'basket_mutate'
  | 'unknown';

export interface Product {
  id: string;
  tpnb?: string;
  tpnc?: string;
  title: string;
  brand?: string;
  price: number | null;
  clubcardPrice: number | null;
  clubcardOfferText?: string;
  unitPrice: number | null;
  unitOfMeasure?: string;
  imageUrl?: string;
  productUrl?: string;
  aisle?: string;
  department?: string;
  isSponsored: boolean;
  available: boolean;
  isFavourite?: boolean;
  favouriteRank?: number;
  lastSeenAt: number;
  source?: string;
}

export interface PricePoint {
  id?: number;
  productId: string;
  price: number | null;
  clubcardPrice: number | null;
  unitPrice: number | null;
  recordedAt: number;
}

export interface ItemMeta {
  productId: string;
  note: string;
  hidden: boolean;
  tags: string[];
  preferredQty?: number;
  updatedAt: number;
}

export interface ShoppingListItem {
  productId: string;
  qty: number;
  fallbackTitle: string;
  fallbackPrice?: number | null;
}

export interface ShoppingList {
  id: string;
  name: string;
  description?: string;
  items: ShoppingListItem[];
  createdAt: number;
  updatedAt: number;
}

export interface TrolleyItem {
  productId: string;
  tpnb?: string;
  tpnc?: string;
  qty: number;
  title: string;
  price: number | null;
  clubcardPrice: number | null;
  lineCost?: number | null;
  imageUrl?: string;
  unitPrice?: number | null;
  unitOfMeasure?: string;
}

export interface TrolleyState {
  items: Record<string, TrolleyItem>;
  subtotal: number;
  clubcardSavings: number;
  totalCount: number;
  syncedAt: number | null;
  hasServerTotals?: boolean;
}

export interface CapturedOp {
  id: string;
  role: OpRole;
  operationName?: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  bodyText?: string;
  status: number;
  capturedAt: number;
  productCount: number;
  trolleyCount: number;
  sampleResponseSnippet?: string;
}

export interface ShimSettings {
  hideSponsored: boolean;
  hideHiddenItems: boolean;
  hideOutOfStock: boolean;
  clubcardOnly: boolean;
  defaultSort: SortMode;
  density: 'table' | 'grid';
  autoOpenOverlay: boolean;
  queueDelayMs: number;
  autoRefreshCache: boolean;
  searchCacheTtlMinutes: number;
  favouritesCacheTtlMinutes: number;
  trolleyCacheTtlMinutes: number;
  pruneAfterDays: number;
}

export const DEFAULT_SETTINGS: ShimSettings = {
  hideSponsored: true,
  hideHiddenItems: true,
  hideOutOfStock: false,
  clubcardOnly: false,
  defaultSort: 'unit_price_asc',
  density: 'table',
  autoOpenOverlay: false,
  queueDelayMs: 400,
  autoRefreshCache: true,
  searchCacheTtlMinutes: 15,
  favouritesCacheTtlMinutes: 60,
  trolleyCacheTtlMinutes: 10,
  pruneAfterDays: 30,
};

export interface CacheSyncMeta {
  lastFavouritesSyncAt: number | null;
  lastTrolleySyncAt: number | null;
  searchQueryTimestamps: Record<string, number>;
}

export const EMPTY_CACHE_META: CacheSyncMeta = {
  lastFavouritesSyncAt: null,
  lastTrolleySyncAt: null,
  searchQueryTimestamps: {},
};

export const EMPTY_TROLLEY: TrolleyState = {
  items: {},
  subtotal: 0,
  clubcardSavings: 0,
  totalCount: 0,
  syncedAt: null,
};
