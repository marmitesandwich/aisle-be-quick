import { describe, expect, it } from 'vitest';
import {
  isStale,
  normalizeSearchKey,
  recordQueryTimestamp,
  selectPrunableProductIds,
  shouldAutoRefreshQuery,
} from '../src/storage/cache-policy';
import { EMPTY_CACHE_META, type Product } from '../src/types/domain';

describe('cache-policy', () => {
  it('normalizes search keys by trimming, lowercasing, and collapsing whitespace', () => {
    expect(normalizeSearchKey('  Sliced   BREAD \n ')).toBe('sliced bread');
  });

  it('evaluates staleness against TTL', () => {
    const now = 1_000_000_000;
    expect(isStale(null, 15, now)).toBe(true);
    expect(isStale(undefined, 15, now)).toBe(true);
    expect(isStale(now - 5 * 60_000, 15, now)).toBe(false);
    expect(isStale(now - 15 * 60_000, 15, now)).toBe(true);
  });

  it('decides whether a search query needs auto-refresh', () => {
    const now = 1_000_000_000;
    const meta = {
      ...EMPTY_CACHE_META,
      searchQueryTimestamps: {
        milk: now - 2 * 60_000,
        butter: now - 20 * 60_000,
      },
    };
    expect(shouldAutoRefreshQuery('a', meta, 15, now)).toBe(false);
    expect(shouldAutoRefreshQuery('  MILK ', meta, 15, now)).toBe(false);
    expect(shouldAutoRefreshQuery('butter', meta, 15, now)).toBe(true);
    expect(shouldAutoRefreshQuery('cheese', meta, 15, now)).toBe(true);
  });

  it('caps recorded search timestamps to maxEntries keeping newest', () => {
    let meta = EMPTY_CACHE_META;
    meta = recordQueryTimestamp(meta, 'q1', 100, 2);
    meta = recordQueryTimestamp(meta, 'q2', 200, 2);
    meta = recordQueryTimestamp(meta, 'q3', 300, 2);
    expect(Object.keys(meta.searchQueryTimestamps).sort()).toEqual(['q2', 'q3']);
  });

  it('selects only old, unprotected, non-favourite products for pruning', () => {
    const now = 100 * 86_400_000;
    const oldTs = now - 35 * 86_400_000;
    const freshTs = now - 5 * 86_400_000;

    const products: Product[] = [
      { id: 'fav', title: 'Fav', price: 1, clubcardPrice: null, unitPrice: null, isSponsored: false, available: true, isFavourite: true, lastSeenAt: oldTs },
      { id: 'list', title: 'List', price: 1, clubcardPrice: null, unitPrice: null, isSponsored: false, available: true, lastSeenAt: oldTs },
      { id: 'fresh', title: 'Fresh', price: 1, clubcardPrice: null, unitPrice: null, isSponsored: false, available: true, lastSeenAt: freshTs },
      { id: 'stale', title: 'Stale', price: 1, clubcardPrice: null, unitPrice: null, isSponsored: false, available: true, lastSeenAt: oldTs },
    ];

    const prunable = selectPrunableProductIds(products, new Set(['list']), 30, now);
    expect(prunable).toEqual(['stale']);
  });
});
