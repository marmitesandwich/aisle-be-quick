import type { CacheSyncMeta, Product } from '../types/domain';

export function normalizeSearchKey(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function isStale(
  lastSyncAt: number | null | undefined,
  ttlMinutes: number,
  now = Date.now()
): boolean {
  if (!lastSyncAt || !Number.isFinite(lastSyncAt)) return true;
  const ttlMs = Math.max(1, ttlMinutes) * 60_000;
  return now - lastSyncAt >= ttlMs;
}

export function shouldAutoRefreshQuery(
  query: string,
  meta: CacheSyncMeta,
  ttlMinutes: number,
  now = Date.now()
): boolean {
  const key = normalizeSearchKey(query);
  if (key.length < 2) return false;
  return isStale(meta.searchQueryTimestamps[key], ttlMinutes, now);
}

export function recordQueryTimestamp(
  meta: CacheSyncMeta,
  query: string,
  now = Date.now(),
  maxEntries = 100
): CacheSyncMeta {
  const key = normalizeSearchKey(query);
  if (!key) return meta;

  const nextMap: Record<string, number> = {
    ...meta.searchQueryTimestamps,
    [key]: now,
  };

  const entries = Object.entries(nextMap);
  if (entries.length > maxEntries) {
    entries.sort((a, b) => b[1] - a[1]);
    entries.length = maxEntries;
    return {
      ...meta,
      searchQueryTimestamps: Object.fromEntries(entries),
    };
  }

  return {
    ...meta,
    searchQueryTimestamps: nextMap,
  };
}

export function selectPrunableProductIds(
  products: Product[],
  protectedIds: Set<string>,
  maxAgeDays: number,
  now = Date.now()
): string[] {
  const maxAgeMs = Math.max(1, maxAgeDays) * 86_400_000;
  const prunable: string[] = [];
  for (const p of products) {
    if (p.isFavourite) continue;
    if (protectedIds.has(p.id)) continue;
    if (now - p.lastSeenAt > maxAgeMs) {
      prunable.push(p.id);
    }
  }
  return prunable;
}
