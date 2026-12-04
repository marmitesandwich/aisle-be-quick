import { isMarketplaceProduct } from '../tesco/normalizer';
import type { ItemMeta, PricePoint, Product, SortMode, TrolleyState } from '../types/domain';

export interface EnrichedProduct extends Product {
  effectivePrice: number | null;
  clubcardSavings: number;
  priceDelta: number | null;
  meta?: ItemMeta;
  inTrolleyQty: number;
}

export interface FilterSortOptions {
  query?: string;
  hideSponsored?: boolean;
  hideMarketplace?: boolean;
  hideHiddenItems?: boolean;
  hideOutOfStock?: boolean;
  clubcardOnly?: boolean;
  favouritesOnly?: boolean;
  aisle?: string;
  sort?: SortMode;
  itemMetaMap?: Map<string, ItemMeta>;
  priceHistoryMap?: Map<string, PricePoint[]>;
  trolley?: TrolleyState;
}

export function computePriceDelta(product: Product, history?: PricePoint[]): number | null {
  if (!history || history.length < 2) return null;
  const current = product.clubcardPrice ?? product.price;
  if (current === null) return null;
  const prevPoint = history[history.length - 2];
  const prev = prevPoint.clubcardPrice ?? prevPoint.price;
  if (prev === null) return null;
  const delta = Math.round((current - prev) * 100) / 100;
  return delta === 0 ? 0 : delta;
}

/**
 * Enriches, filters, searches, and sorts products client-side with zero latency.
 */
export function filterAndSortProducts(
  products: Product[],
  opts: FilterSortOptions = {}
): EnrichedProduct[] {
  const tokens = (opts.query ?? '')
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const enriched: EnrichedProduct[] = [];

  for (const p of products) {
    const mp = isMarketplaceProduct(p);
    if (opts.hideSponsored && p.isSponsored) continue;
    if (opts.hideMarketplace && mp) continue;
    if (opts.hideOutOfStock && !p.available) continue;
    if (opts.favouritesOnly && !p.isFavourite) continue;
    if (opts.clubcardOnly && p.clubcardPrice === null) continue;
    if (opts.aisle && opts.aisle !== 'ALL' && p.aisle !== opts.aisle) continue;

    const meta = opts.itemMetaMap?.get(p.id);
    if (opts.hideHiddenItems && meta?.hidden) continue;

    if (tokens.length > 0) {
      const haystack = [
        p.title,
        p.brand,
        p.aisle,
        p.department,
        p.id,
        meta?.note,
        ...(meta?.tags ?? []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      const allMatch = tokens.every((t) => haystack.includes(t));
      if (!allMatch) continue;
    }

    const effectivePrice = p.clubcardPrice ?? p.price;
    const clubcardSavings =
      p.price !== null && p.clubcardPrice !== null && p.price > p.clubcardPrice
        ? Math.round((p.price - p.clubcardPrice) * 100) / 100
        : 0;
    const priceDelta = computePriceDelta(p, opts.priceHistoryMap?.get(p.id));
    const inTrolleyQty = opts.trolley?.items[p.id]?.qty ?? 0;

    enriched.push({
      ...p,
      isMarketplace: mp,
      effectivePrice,
      clubcardSavings,
      priceDelta,
      meta,
      inTrolleyQty,
    });
  }

  const sortMode = opts.sort ?? 'relevance';
  if (sortMode === 'relevance') {
    if (opts.favouritesOnly) {
      enriched.sort((a, b) => (a.favouriteRank ?? 999999) - (b.favouriteRank ?? 999999));
    }
    return enriched;
  }

  enriched.sort((a, b) => {
    switch (sortMode) {
      case 'unit_price_asc': {
        if (a.unitPrice === null && b.unitPrice === null) return a.title.localeCompare(b.title);
        if (a.unitPrice === null) return 1;
        if (b.unitPrice === null) return -1;
        return a.unitPrice - b.unitPrice || a.title.localeCompare(b.title);
      }
      case 'price_asc': {
        if (a.effectivePrice === null && b.effectivePrice === null) return 0;
        if (a.effectivePrice === null) return 1;
        if (b.effectivePrice === null) return -1;
        return a.effectivePrice - b.effectivePrice;
      }
      case 'clubcard_savings': {
        return b.clubcardSavings - a.clubcardSavings || a.title.localeCompare(b.title);
      }
      case 'price_drop': {
        const da = a.priceDelta ?? 0;
        const db = b.priceDelta ?? 0;
        return da - db || a.title.localeCompare(b.title);
      }
      case 'title_asc':
        return a.title.localeCompare(b.title);
      default:
        return 0;
    }
  });

  return enriched;
}
