import { classifyOperation, isMarketplaceProduct, isMarketplaceUrl } from '../tesco/normalizer';
import {
  DEFAULT_SETTINGS,
  EMPTY_CACHE_META,
  EMPTY_SHOP_MEMORY,
  EMPTY_TROLLEY,
  type CacheSyncMeta,
  type CapturedOp,
  type ItemMeta,
  type PricePoint,
  type Product,
  type ShimSettings,
  type ShopMemory,
  type ShoppingList,
  type TrolleyState,
} from '../types/domain';
import { selectPrunableProductIds } from './cache-policy';

const DB_NAME = '__tesco_fast_shim_v1';
const DB_VERSION = 1;

const STORES = {
  PRODUCTS: 'products',
  PRICE_HISTORY: 'priceHistory',
  ITEM_META: 'itemMeta',
  LISTS: 'lists',
  KV: 'kv',
  CAPTURED_OPS: 'capturedOps',
} as const;

export interface ShimBackupPayload {
  version: number;
  exportedAt: number;
  products: Product[];
  priceHistory: PricePoint[];
  itemMeta: ItemMeta[];
  lists: ShoppingList[];
  settings: ShimSettings;
  shopMemory?: ShopMemory;
}

/**
 * IndexedDB persistence layer with automatic in-memory fallback if storage is blocked.
 */
export class ShimDatabase {
  private db: IDBDatabase | null = null;
  private initPromise: Promise<void> | null = null;

  // In-memory fallback stores
  private memProducts = new Map<string, Product>();
  private memHistory: PricePoint[] = [];
  private memMeta = new Map<string, ItemMeta>();
  private memLists = new Map<string, ShoppingList>();
  private memKv = new Map<string, unknown>();
  private memOps = new Map<string, CapturedOp>();

  async init(): Promise<void> {
    if (this.db) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise<void>((resolve) => {
      if (typeof indexedDB === 'undefined') {
        resolve();
        return;
      }

      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORES.PRODUCTS)) {
            db.createObjectStore(STORES.PRODUCTS, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(STORES.PRICE_HISTORY)) {
            const store = db.createObjectStore(STORES.PRICE_HISTORY, {
              keyPath: 'id',
              autoIncrement: true,
            });
            store.createIndex('by_product', 'productId', { unique: false });
          }
          if (!db.objectStoreNames.contains(STORES.ITEM_META)) {
            db.createObjectStore(STORES.ITEM_META, { keyPath: 'productId' });
          }
          if (!db.objectStoreNames.contains(STORES.LISTS)) {
            db.createObjectStore(STORES.LISTS, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(STORES.KV)) {
            db.createObjectStore(STORES.KV, { keyPath: 'key' });
          }
          if (!db.objectStoreNames.contains(STORES.CAPTURED_OPS)) {
            db.createObjectStore(STORES.CAPTURED_OPS, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => {
          this.db = req.result;
          resolve();
        };
        req.onerror = () => {
          resolve();
        };
      } catch {
        resolve();
      }
    });

    return this.initPromise;
  }

  private async withStore<T>(
    storeName: string,
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => IDBRequest<T>
  ): Promise<T | undefined> {
    await this.init();
    if (!this.db) return undefined;
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = fn(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  private async getAllFromStore<T>(storeName: string): Promise<T[]> {
    await this.init();
    if (!this.db) return [];
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as T[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  }

  async getAllProducts(): Promise<Product[]> {
    await this.init();
    const raw = !this.db
      ? Array.from(this.memProducts.values())
      : await this.getAllFromStore<Product>(STORES.PRODUCTS);
    return raw.map((p) => (isMarketplaceProduct(p) && !p.isMarketplace ? { ...p, isMarketplace: true } : p));
  }

  async getPriceHistoryMap(): Promise<Map<string, PricePoint[]>> {
    await this.init();
    const all = this.db
      ? await this.getAllFromStore<PricePoint>(STORES.PRICE_HISTORY)
      : this.memHistory;

    const map = new Map<string, PricePoint[]>();
    for (const pt of all) {
      const list = map.get(pt.productId) ?? [];
      list.push(pt);
      map.set(pt.productId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.recordedAt - b.recordedAt);
    }
    return map;
  }

  async upsertProducts(
    incoming: Product[],
    opts?: { markFavourite?: boolean }
  ): Promise<{ products: Product[]; priceHistoryMap: Map<string, PricePoint[]> }> {
    await this.init();
    if (incoming.length === 0) {
      return {
        products: await this.getAllProducts(),
        priceHistoryMap: await this.getPriceHistoryMap(),
      };
    }

    const existingList = await this.getAllProducts();
    const existingMap = new Map(existingList.map((p) => [p.id, p]));
    const historyMap = await this.getPriceHistoryMap();
    const now = Date.now();

    const mergedProducts: Product[] = [];
    const newPricePoints: PricePoint[] = [];

    for (const item of incoming) {
      const prev = existingMap.get(item.id);
      const resolvedImageUrl = item.imageUrl ?? prev?.imageUrl;
      const resolvedProductUrl = item.productUrl ?? prev?.productUrl;
      const resolvedSellerName = item.sellerName ?? prev?.sellerName;
      const resolvedMarketplace =
        prev?.isMarketplace === true ||
        item.isMarketplace === true ||
        Boolean(resolvedSellerName) ||
        isMarketplaceUrl(resolvedImageUrl) ||
        isMarketplaceUrl(resolvedProductUrl)
          ? true
          : item.isMarketplace ?? prev?.isMarketplace;

      const merged: Product = {
        ...(prev ?? {}),
        ...item,
        tpnb: item.tpnb ?? prev?.tpnb,
        tpnc: item.tpnc ?? prev?.tpnc,
        brand: item.brand ?? prev?.brand,
        price: item.price ?? prev?.price ?? null,
        clubcardPrice:
          item.clubcardPrice !== null ? item.clubcardPrice : item.price !== null ? null : prev?.clubcardPrice ?? null,
        unitPrice: item.unitPrice ?? prev?.unitPrice ?? null,
        unitOfMeasure: item.unitOfMeasure ?? prev?.unitOfMeasure,
        imageUrl: resolvedImageUrl,
        productUrl: resolvedProductUrl,
        aisle: item.aisle ?? prev?.aisle,
        department: item.department ?? prev?.department,
        isSponsored: prev ? prev.isSponsored && item.isSponsored : item.isSponsored,
        isMarketplace: resolvedMarketplace,
        sellerName: resolvedSellerName,
        isFavourite: opts?.markFavourite ? true : item.isFavourite ?? prev?.isFavourite,
        favouriteRank: item.favouriteRank ?? prev?.favouriteRank,
        lastPurchasedAt:
          item.lastPurchasedAt && prev?.lastPurchasedAt
            ? Math.max(item.lastPurchasedAt, prev.lastPurchasedAt)
            : item.lastPurchasedAt ?? prev?.lastPurchasedAt,
        lastSeenAt: now,
      };
      existingMap.set(merged.id, merged);
      mergedProducts.push(merged);

      if (merged.price !== null || merged.clubcardPrice !== null) {
        const pts = historyMap.get(merged.id) ?? [];
        const latest = pts[pts.length - 1];
        const priceChanged =
          !latest ||
          latest.price !== merged.price ||
          latest.clubcardPrice !== merged.clubcardPrice;
        if (priceChanged) {
          const point: PricePoint = {
            productId: merged.id,
            price: merged.price,
            clubcardPrice: merged.clubcardPrice,
            unitPrice: merged.unitPrice,
            recordedAt: now,
          };
          newPricePoints.push(point);
          pts.push(point);
          historyMap.set(merged.id, pts);
        }
      }
    }

    if (!this.db) {
      for (const p of mergedProducts) this.memProducts.set(p.id, p);
      this.memHistory.push(...newPricePoints);
    } else {
      await new Promise<void>((resolve, reject) => {
        const tx = this.db!.transaction([STORES.PRODUCTS, STORES.PRICE_HISTORY], 'readwrite');
        const prodStore = tx.objectStore(STORES.PRODUCTS);
        const histStore = tx.objectStore(STORES.PRICE_HISTORY);
        for (const p of mergedProducts) prodStore.put(p);
        for (const pt of newPricePoints) histStore.add(pt);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    return {
      products: Array.from(existingMap.values()),
      priceHistoryMap: historyMap,
    };
  }

  async getAllItemMeta(): Promise<Map<string, ItemMeta>> {
    await this.init();
    const list = this.db
      ? await this.getAllFromStore<ItemMeta>(STORES.ITEM_META)
      : Array.from(this.memMeta.values());
    return new Map(list.map((m) => [m.productId, m]));
  }

  async saveItemMeta(meta: ItemMeta): Promise<void> {
    await this.init();
    if (!this.db) {
      this.memMeta.set(meta.productId, meta);
      return;
    }
    await this.withStore(STORES.ITEM_META, 'readwrite', (s) => s.put(meta));
  }

  async getLists(): Promise<ShoppingList[]> {
    await this.init();
    const lists = this.db
      ? await this.getAllFromStore<ShoppingList>(STORES.LISTS)
      : Array.from(this.memLists.values());
    return lists.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async saveList(list: ShoppingList): Promise<void> {
    await this.init();
    if (!this.db) {
      this.memLists.set(list.id, list);
      return;
    }
    await this.withStore(STORES.LISTS, 'readwrite', (s) => s.put(list));
  }

  async deleteList(id: string): Promise<void> {
    await this.init();
    if (!this.db) {
      this.memLists.delete(id);
      return;
    }
    await this.withStore(STORES.LISTS, 'readwrite', (s) => s.delete(id));
  }

  async getTrolley(): Promise<TrolleyState> {
    await this.init();
    const raw = !this.db
      ? ((this.memKv.get('trolley') as TrolleyState | undefined) ?? EMPTY_TROLLEY)
      : ((
          await this.withStore<{ key: string; value: TrolleyState }>(
            STORES.KV,
            'readonly',
            (s) => s.get('trolley')
          )
        )?.value ?? EMPTY_TROLLEY);

    const entries = Object.entries(raw.items ?? {});
    if (
      entries.length > 0 &&
      entries.every(
        ([k, v]) => /^00\d{10,}$/.test(k) && /^Item 00\d{10,}$/.test(v.title)
      )
    ) {
      return EMPTY_TROLLEY;
    }
    return raw;
  }

  async saveTrolley(trolley: TrolleyState): Promise<void> {
    await this.init();
    if (!this.db) {
      this.memKv.set('trolley', trolley);
      return;
    }
    await this.withStore(STORES.KV, 'readwrite', (s) => s.put({ key: 'trolley', value: trolley }));
  }

  async getSettings(): Promise<ShimSettings> {
    await this.init();
    if (!this.db) {
      const saved = this.memKv.get('settings') as Partial<ShimSettings> | undefined;
      return { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
    }
    const row = await this.withStore<{ key: string; value: Partial<ShimSettings> }>(
      STORES.KV,
      'readonly',
      (s) => s.get('settings')
    );
    return { ...DEFAULT_SETTINGS, ...(row?.value ?? {}) };
  }

  async saveSettings(settings: ShimSettings): Promise<void> {
    await this.init();
    if (!this.db) {
      this.memKv.set('settings', settings);
      return;
    }
    await this.withStore(STORES.KV, 'readwrite', (s) => s.put({ key: 'settings', value: settings }));
  }

  async getCacheMeta(): Promise<CacheSyncMeta> {
    await this.init();
    if (!this.db) {
      const saved = this.memKv.get('cacheMeta') as Partial<CacheSyncMeta> | undefined;
      return {
        ...EMPTY_CACHE_META,
        ...(saved ?? {}),
        searchQueryTimestamps: { ...(saved?.searchQueryTimestamps ?? {}) },
      };
    }
    const row = await this.withStore<{ key: string; value: Partial<CacheSyncMeta> }>(
      STORES.KV,
      'readonly',
      (s) => s.get('cacheMeta')
    );
    return {
      ...EMPTY_CACHE_META,
      ...(row?.value ?? {}),
      searchQueryTimestamps: { ...(row?.value?.searchQueryTimestamps ?? {}) },
    };
  }

  async saveCacheMeta(meta: CacheSyncMeta): Promise<void> {
    await this.init();
    if (!this.db) {
      this.memKv.set('cacheMeta', meta);
      return;
    }
    await this.withStore(STORES.KV, 'readwrite', (s) => s.put({ key: 'cacheMeta', value: meta }));
  }

  async getShopMemory(): Promise<ShopMemory> {
    await this.init();
    if (!this.db) {
      const saved = this.memKv.get('shopMemory') as Partial<ShopMemory> | undefined;
      return {
        ...EMPTY_SHOP_MEMORY,
        ...(saved ?? {}),
        stats: { ...(saved?.stats ?? {}) },
        snoozedUntil: { ...(saved?.snoozedUntil ?? {}) },
        snoozedSwaps: { ...(saved?.snoozedSwaps ?? {}) },
        tescoLists: saved?.tescoLists ?? [],
      };
    }
    const row = await this.withStore<{ key: string; value: Partial<ShopMemory> }>(
      STORES.KV,
      'readonly',
      (s) => s.get('shopMemory')
    );
    return {
      ...EMPTY_SHOP_MEMORY,
      ...(row?.value ?? {}),
      stats: { ...(row?.value?.stats ?? {}) },
      snoozedUntil: { ...(row?.value?.snoozedUntil ?? {}) },
      snoozedSwaps: { ...(row?.value?.snoozedSwaps ?? {}) },
      tescoLists: row?.value?.tescoLists ?? [],
    };
  }

  async saveShopMemory(memory: ShopMemory): Promise<void> {
    await this.init();
    if (!this.db) {
      this.memKv.set('shopMemory', memory);
      return;
    }
    await this.withStore(STORES.KV, 'readwrite', (s) => s.put({ key: 'shopMemory', value: memory }));
  }

  async pruneStaleProducts(protectedIds: Set<string>, maxAgeDays: number): Promise<number> {
    await this.init();
    const all = await this.getAllProducts();
    const prunable = selectPrunableProductIds(all, protectedIds, maxAgeDays);
    if (prunable.length === 0) return 0;

    if (!this.db) {
      for (const id of prunable) this.memProducts.delete(id);
      return prunable.length;
    }

    await new Promise<void>((resolve, reject) => {
      const tx = this.db!.transaction(STORES.PRODUCTS, 'readwrite');
      const store = tx.objectStore(STORES.PRODUCTS);
      for (const id of prunable) store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return prunable.length;
  }

  async getCapturedOps(): Promise<CapturedOp[]> {
    await this.init();
    const ops = this.db
      ? await this.getAllFromStore<CapturedOp>(STORES.CAPTURED_OPS)
      : Array.from(this.memOps.values());

    const cleaned: CapturedOp[] = [];
    for (const op of ops) {
      const lowerUrl = (op.url ?? '').toLowerCase();
      if (
        lowerUrl.includes('/groceries/discover') ||
        lowerUrl.includes('groceries-route=prefetch') ||
        lowerUrl.includes('/search/suggestion')
      ) {
        continue;
      }
      const reclassified = classifyOperation(op.url, op.method, op.bodyText);
      const safeHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(op.headers ?? {})) {
        const lower = k.toLowerCase();
        if (lower === 'authorization' || lower === 'x-apikey' || lower === 'x-api-key') continue;
        safeHeaders[k] = v;
      }
      cleaned.push({
        ...op,
        role: reclassified.role,
        operationName: reclassified.operationName ?? op.operationName,
        headers: safeHeaders,
      });
    }

    return cleaned.sort((a, b) => b.capturedAt - a.capturedAt);
  }

  async saveCapturedOp(op: CapturedOp): Promise<CapturedOp[]> {
    await this.init();
    const existing = await this.getCapturedOps();
    // Deduplicate by role+operationName keeping latest, plus cap at 35 entries
    const key = op.role !== 'unknown' ? `role:${op.role}:${op.operationName ?? ''}` : op.id;
    const filtered = existing.filter((item) => {
      const itemKey =
        item.role !== 'unknown' ? `role:${item.role}:${item.operationName ?? ''}` : item.id;
      return itemKey !== key;
    });
    const next = [op, ...filtered].slice(0, 35);

    if (!this.db) {
      this.memOps.clear();
      for (const item of next) this.memOps.set(item.id, item);
      return next;
    }

    await new Promise<void>((resolve, reject) => {
      const tx = this.db!.transaction(STORES.CAPTURED_OPS, 'readwrite');
      const store = tx.objectStore(STORES.CAPTURED_OPS);
      store.clear();
      for (const item of next) store.put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return next;
  }

  async clearCachedCatalog(): Promise<void> {
    await this.init();
    if (!this.db) {
      this.memProducts.clear();
      this.memHistory = [];
      this.memOps.clear();
      this.memKv.delete('cacheMeta');
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const tx = this.db!.transaction(
        [STORES.PRODUCTS, STORES.PRICE_HISTORY, STORES.CAPTURED_OPS, STORES.KV],
        'readwrite'
      );
      tx.objectStore(STORES.PRODUCTS).clear();
      tx.objectStore(STORES.PRICE_HISTORY).clear();
      tx.objectStore(STORES.CAPTURED_OPS).clear();
      tx.objectStore(STORES.KV).delete('cacheMeta');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async exportBackupJson(): Promise<string> {
    const products = await this.getAllProducts();
    const priceHistoryMap = await this.getPriceHistoryMap();
    const priceHistory = Array.from(priceHistoryMap.values()).flat();
    const itemMeta = Array.from((await this.getAllItemMeta()).values());
    const lists = await this.getLists();
    const settings = await this.getSettings();
    const shopMemory = await this.getShopMemory();

    const payload: ShimBackupPayload = {
      version: 1,
      exportedAt: Date.now(),
      products,
      priceHistory,
      itemMeta,
      lists,
      settings,
      shopMemory,
    };
    return JSON.stringify(payload, null, 2);
  }

  async importBackupJson(json: string): Promise<void> {
    const parsed = JSON.parse(json) as Partial<ShimBackupPayload>;
    if (Array.isArray(parsed.products) && parsed.products.length > 0) {
      await this.upsertProducts(parsed.products);
    }
    if (Array.isArray(parsed.itemMeta)) {
      for (const m of parsed.itemMeta) {
        if (m && m.productId) await this.saveItemMeta(m);
      }
    }
    if (Array.isArray(parsed.lists)) {
      for (const l of parsed.lists) {
        if (l && l.id) await this.saveList(l);
      }
    }
    if (parsed.settings) {
      await this.saveSettings({ ...DEFAULT_SETTINGS, ...parsed.settings });
    }
    if (parsed.shopMemory) {
      await this.saveShopMemory({
        ...EMPTY_SHOP_MEMORY,
        ...parsed.shopMemory,
      });
    }
  }
}
