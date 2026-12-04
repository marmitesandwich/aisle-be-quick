import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  buildBroadenedQueries,
  deriveGenericQuery,
  findBestProductForGenericQuery,
  findCheaperAlternativesForTrolley,
  findCheaperAlternativesMap,
} from '../storage/alternatives';
import {
  isStale,
  normalizeSearchKey,
  recordQueryTimestamp,
  shouldAutoRefreshQuery,
} from '../storage/cache-policy';
import { ShimDatabase } from '../storage/db';
import { type EnrichedProduct, filterAndSortProducts } from '../storage/filtering';
import {
  buildAutoUsualsList,
  computeForgottenItems,
  countMatchingTrolleyQty,
  recordTrolleySnapshot,
} from '../storage/usuals';
import { TapBridge } from '../tesco/bridge';
import { scrapeCurrentPageDom } from '../tesco/dom-scraper';
import {
  computeTrolleyTotals,
  isMarketplaceProduct,
  isMarketplaceUrl,
} from '../tesco/normalizer';
import { type QueueStateSnapshot, TrolleyMutationQueue } from '../tesco/queue';
import {
  DEFAULT_SETTINGS,
  EMPTY_CACHE_META,
  EMPTY_SHOP_MEMORY,
  EMPTY_TROLLEY,
  type CacheSyncMeta,
  type CapturedOp,
  type CheaperAlternative,
  type ForgottenSuggestion,
  type ItemMeta,
  type PricePoint,
  type Product,
  type ShimSettings,
  type ShopMemory,
  type ShoppingList,
  type ShoppingListItem,
  type SortMode,
  type TescoNativeList,
  type TrolleyItem,
  type TrolleyState,
} from '../types/domain';
import { InspectorView } from './components/InspectorView';
import { ListsView } from './components/ListsView';
import { PriceNotesView } from './components/PriceNotesView';
import { ProductList } from './components/ProductList';
import { TrolleySidebar } from './components/TrolleySidebar';

type TabId = 'search' | 'favourites' | 'lists' | 'insights' | 'inspector';

interface AppProps {
  initialToggleRegister: (fn: () => void) => void;
}

function enrichTrolleyWithCatalog(
  incoming: TrolleyState,
  prev: TrolleyState,
  catalog: Map<string, Product>
): TrolleyState {
  const nextItems: Record<string, TrolleyItem> = {};
  for (const [id, item] of Object.entries(incoming.items)) {
    const prod = catalog.get(id);
    const prevItem = prev.items[id];
    const isFallbackTitle = /^Item \d+$/.test(item.title);
    const prevValidTitle =
      prevItem && !/^Item \d+$/.test(prevItem.title) ? prevItem.title : undefined;

    nextItems[id] = {
      ...item,
      title: isFallbackTitle ? (prod?.title ?? prevValidTitle ?? item.title) : item.title,
      price: item.price ?? prod?.price ?? prevItem?.price ?? null,
      clubcardPrice: item.clubcardPrice ?? prod?.clubcardPrice ?? prevItem?.clubcardPrice ?? null,
      lineCost:
        item.lineCost ??
        (prevItem && prevItem.qty === item.qty ? prevItem.lineCost : null),
      imageUrl: item.imageUrl ?? prod?.imageUrl ?? prevItem?.imageUrl,
      unitPrice: item.unitPrice ?? prod?.unitPrice ?? prevItem?.unitPrice,
      unitOfMeasure: item.unitOfMeasure ?? prod?.unitOfMeasure ?? prevItem?.unitOfMeasure,
    };
  }

  if (incoming.hasServerTotals) {
    return {
      ...incoming,
      items: nextItems,
    };
  }

  const sameQuantitiesAsPrev =
    prev.hasServerTotals === true &&
    Object.keys(nextItems).length === Object.keys(prev.items).length &&
    Object.entries(nextItems).every(([id, item]) => prev.items[id]?.qty === item.qty);

  if (sameQuantitiesAsPrev) {
    return {
      ...incoming,
      items: nextItems,
      subtotal: prev.subtotal,
      clubcardSavings: prev.clubcardSavings,
      hasServerTotals: true,
    };
  }

  const recomputed = computeTrolleyTotals(nextItems, incoming.syncedAt);
  return {
    ...recomputed,
    hasServerTotals: false,
  };
}

export function App({ initialToggleRegister }: AppProps) {
  const dbRef = useRef<ShimDatabase | null>(null);
  const bridgeRef = useRef<TapBridge | null>(null);
  const queueRef = useRef<TrolleyMutationQueue | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const productsByIdRef = useRef<Map<string, Product>>(new Map());
  const cacheMetaRef = useRef<CacheSyncMeta>(EMPTY_CACHE_META);
  const searchSeqRef = useRef<number>(0);
  const syncingFavouritesRef = useRef<boolean>(false);
  const syncingTrolleyRef = useRef<boolean>(false);
  const lastAutoFavAttemptRef = useRef<number>(0);
  const lastAutoTrolleyAttemptRef = useRef<number>(0);

  const [isOpen, setIsOpen] = useState(false);
  const [calibrating, setCalibrating] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>('search');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMode, setSearchMode] = useState<'auto' | 'local'>('auto');
  const [liveResults, setLiveResults] = useState<{ key: string; products: Product[] } | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const [cacheMeta, setCacheMeta] = useState<CacheSyncMeta>(EMPTY_CACHE_META);

  const updateCacheMeta = (updater: (prev: CacheSyncMeta) => CacheSyncMeta) => {
    setCacheMeta((prev) => {
      const next = updater(prev);
      cacheMetaRef.current = next;
      if (dbRef.current) {
        void dbRef.current.saveCacheMeta(next);
      }
      return next;
    });
  };

  const [products, setProducts] = useState<Product[]>([]);
  const [priceHistoryMap, setPriceHistoryMap] = useState<Map<string, PricePoint[]>>(new Map());
  const [itemMetaMap, setItemMetaMap] = useState<Map<string, ItemMeta>>(new Map());
  const [lists, setLists] = useState<ShoppingList[]>([]);
  const [trolley, setTrolley] = useState<TrolleyState>(EMPTY_TROLLEY);
  const [shopMemory, setShopMemory] = useState<ShopMemory>(EMPTY_SHOP_MEMORY);
  const [checkoutPromptOpen, setCheckoutPromptOpen] = useState(false);

  const updateShopMemory = (updater: (prev: ShopMemory) => ShopMemory) => {
    setShopMemory((prev) => {
      const next = updater(prev);
      if (next !== prev && dbRef.current) {
        void dbRef.current.saveShopMemory(next);
      }
      return next;
    });
  };

  const applyTrolleyUpdate = (
    incoming: TrolleyState,
    catalogOverride?: Map<string, Product>
  ) => {
    const catalog = catalogOverride ?? productsByIdRef.current;
    setTrolley((prev) => {
      const enriched = enrichTrolleyWithCatalog(incoming, prev, catalog);
      if (dbRef.current) {
        void dbRef.current.saveTrolley(enriched);
      }
      if (incoming.hasServerTotals && enriched.totalCount > 0) {
        updateShopMemory((mem) => recordTrolleySnapshot(mem, enriched));
      }
      return enriched;
    });
  };
  const [capturedOps, setCapturedOps] = useState<CapturedOp[]>([]);
  const [settings, setSettings] = useState<ShimSettings>(DEFAULT_SETTINGS);
  const [queueState, setQueueState] = useState<QueueStateSnapshot>({
    status: 'idle',
    pendingCount: 0,
  });

  const [sortMode, setSortMode] = useState<SortMode>(DEFAULT_SETTINGS.defaultSort);
  const [aisleFilter, setAisleFilter] = useState<string>('ALL');
  const [hideSponsored, setHideSponsored] = useState<boolean>(DEFAULT_SETTINGS.hideSponsored);
  const [hideMarketplace, setHideMarketplace] = useState<boolean>(DEFAULT_SETTINGS.hideMarketplace);
  const [hideHidden, setHideHidden] = useState<boolean>(DEFAULT_SETTINGS.hideHiddenItems);
  const [refreshStatus, setRefreshStatus] = useState<string | null>(null);
  const [dealsChecking, setDealsChecking] = useState(false);
  const [hideOutOfStock, setHideOutOfStock] = useState<boolean>(DEFAULT_SETTINGS.hideOutOfStock);
  const [clubcardOnly, setClubcardOnly] = useState<boolean>(DEFAULT_SETTINGS.clubcardOnly);
  const [density, setDensity] = useState<'table' | 'grid'>(DEFAULT_SETTINGS.density);

  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [expandedProductId, setExpandedProductId] = useState<string | null>(null);
  const [listPickerProduct, setListPickerProduct] = useState<EnrichedProduct | null>(null);
  const [newListInModal, setNewListInModal] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  useEffect(() => {
    initialToggleRegister(() => {
      setCalibrating(false);
      setIsOpen((prev) => !prev);
    });
  }, [initialToggleRegister]);

  // Boot DB, Bridge, Queue, and initial DOM scrape
  useEffect(() => {
    const db = new ShimDatabase();
    const bridge = new TapBridge();
    dbRef.current = db;
    bridgeRef.current = bridge;

    const queue = new TrolleyMutationQueue(
      async (item) => {
        try {
          const res = await bridge.call<{
            ok: boolean;
            needsCalibration?: boolean;
            trolley?: TrolleyState | null;
            error?: string;
          }>('MUTATE_TROLLEY', {
            productId: item.productId,
            tpnb: item.tpnb,
            tpnc: item.tpnc,
            quantity: item.targetQty,
            oldQuantity: item.previousQty,
          });
          return {
            ok: res.ok,
            needsCalibration: res.needsCalibration,
            trolley: res.trolley ?? undefined,
            error: res.error,
          };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      },
      {
        delayMs: DEFAULT_SETTINGS.queueDelayMs,
        onTrolleyUpdate: (nextTrolley) => {
          applyTrolleyUpdate(nextTrolley);
        },
      }
    );
    queueRef.current = queue;
    const unsubQueue = queue.subscribe(setQueueState);

    const unsubCapture = bridge.onCapture(async (payload) => {
      const nextOps = await db.saveCapturedOp(payload.op);
      setCapturedOps(nextOps);

      let latestCatalog: Map<string, Product> | undefined;
      if (payload.products.length > 0) {
        const res = await db.upsertProducts(payload.products, {
          markFavourite: payload.isFavourites,
        });
        latestCatalog = new Map(res.products.map((p) => [p.id, p]));
        productsByIdRef.current = latestCatalog;
        setProducts(res.products);
        setPriceHistoryMap(res.priceHistoryMap);
      }

      if (payload.trolley) {
        applyTrolleyUpdate(payload.trolley, latestCatalog);
        if (payload.trolley.hasServerTotals) {
          updateCacheMeta((prev) => ({ ...prev, lastTrolleySyncAt: Date.now() }));
        }
      }
      if (payload.isFavourites && payload.products.length > 0) {
        updateCacheMeta((prev) => ({ ...prev, lastFavouritesSyncAt: Date.now() }));
      }
      if (payload.tescoLists && payload.tescoLists.length > 0) {
        updateShopMemory((prev) => {
          const merged = new Map(prev.tescoLists.map((l) => [l.id, l]));
          for (const tl of payload.tescoLists!) {
            const existing = merged.get(tl.id);
            if (!existing || tl.productIds.length >= existing.productIds.length) {
              merged.set(tl.id, tl);
            }
          }
          return { ...prev, tescoLists: Array.from(merged.values()) };
        });
      }

      if (payload.op.role === 'basket_mutate') {
        setCalibrating((wasCalibrating) => {
          if (wasCalibrating) {
            setIsOpen(true);
            showToast('Live trolley endpoint calibrated!');
          }
          return false;
        });
      }
    });

    void (async () => {
      await db.init();
      const [
        storedProducts,
        storedHistory,
        storedMeta,
        storedLists,
        storedTrolley,
        storedOps,
        storedSettings,
        storedCacheMeta,
        storedMemory,
      ] = await Promise.all([
        db.getAllProducts(),
        db.getPriceHistoryMap(),
        db.getAllItemMeta(),
        db.getLists(),
        db.getTrolley(),
        db.getCapturedOps(),
        db.getSettings(),
        db.getCacheMeta(),
        db.getShopMemory(),
      ]);

      const protectedIds = new Set<string>();
      for (const l of storedLists) {
        for (const item of l.items) protectedIds.add(item.productId);
      }
      for (const id of storedMeta.keys()) protectedIds.add(id);
      for (const id of Object.keys(storedTrolley.items)) protectedIds.add(id);
      for (const id of Object.keys(storedMemory.stats)) protectedIds.add(id);

      const prunedCount = await db.pruneStaleProducts(protectedIds, storedSettings.pruneAfterDays);
      const effectiveProducts =
        prunedCount > 0 ? await db.getAllProducts() : storedProducts;

      const bootCatalog = new Map(effectiveProducts.map((p) => [p.id, p]));
      productsByIdRef.current = bootCatalog;
      cacheMetaRef.current = storedCacheMeta;
      setCacheMeta(storedCacheMeta);
      setShopMemory(storedMemory);
      setProducts(effectiveProducts);
      setPriceHistoryMap(storedHistory);
      setItemMetaMap(storedMeta);
      setLists(storedLists);
      applyTrolleyUpdate(storedTrolley, bootCatalog);
      setCapturedOps(storedOps);
      setSettings(storedSettings);
      setSortMode(storedSettings.defaultSort);
      setHideSponsored(storedSettings.hideSponsored);
      setHideMarketplace(storedSettings.hideMarketplace);
      setHideHidden(storedSettings.hideHiddenItems);
      setHideOutOfStock(storedSettings.hideOutOfStock);
      setClubcardOnly(storedSettings.clubcardOnly);
      setDensity(storedSettings.density);
      queue.setDelayMs(storedSettings.queueDelayMs);

      if (storedSettings.autoOpenOverlay && window.location.pathname.startsWith('/groceries')) {
        setIsOpen(true);
      }

      // Harvest initial page DOM immediately
      const scraped = scrapeCurrentPageDom(document, window.location.href);
      let latestCatalog = bootCatalog;
      if (scraped.products.length > 0) {
        const updated = await db.upsertProducts(scraped.products, {
          markFavourite: scraped.isFavouritesPage,
        });
        latestCatalog = new Map(updated.products.map((p) => [p.id, p]));
        productsByIdRef.current = latestCatalog;
        setProducts(updated.products);
        setPriceHistoryMap(updated.priceHistoryMap);
      }
      if (scraped.trolley) {
        applyTrolleyUpdate(scraped.trolley, latestCatalog);
      }

      // Seed MAIN tap with persisted op templates & flush buffered captures
      if (storedOps.length > 0) {
        await bridge.call('SET_SAVED_OPS', { ops: storedOps }).catch(() => {});
      }
      await bridge.call('PING').catch(() => {});
    })();

    return () => {
      unsubCapture();
      unsubQueue();
      bridge.destroy();
    };
  }, []);

  const productsById = useMemo(() => {
    const map = new Map(products.map((p) => [p.id, p]));
    productsByIdRef.current = map;
    return map;
  }, [products]);

  const availableAisles = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      if (p.aisle) set.add(p.aisle);
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [products]);

  const favouriteCount = useMemo(
    () => products.filter((p) => p.isFavourite).length,
    [products]
  );

  const hiddenIds = useMemo(() => {
    const set = new Set<string>();
    for (const [id, meta] of itemMetaMap.entries()) {
      if (meta.hidden) set.add(id);
    }
    return set;
  }, [itemMetaMap]);

  const forgottenItems = useMemo(() => {
    return computeForgottenItems({
      lists,
      products,
      memory: shopMemory,
      trolley,
      hiddenIds,
      hideMarketplace,
    });
  }, [lists, products, shopMemory, trolley, hiddenIds, hideMarketplace]);

  const cheaperAlternatives = useMemo(() => {
    return findCheaperAlternativesForTrolley({
      trolley,
      products,
      hiddenIds,
      snoozedSwaps: shopMemory.snoozedSwaps,
      hideMarketplace,
    });
  }, [trolley, products, hiddenIds, shopMemory.snoozedSwaps, hideMarketplace]);

  const displayedProducts = useMemo(() => {
    const activeKey = normalizeSearchKey(searchQuery);
    let baseList = products;

    if (
      activeTab === 'search' &&
      searchMode === 'auto' &&
      liveResults !== null &&
      liveResults.key === activeKey
    ) {
      const merged = new Map<string, Product>();
      for (const p of liveResults.products) {
        const cached = productsById.get(p.id);
        merged.set(p.id, {
          ...p,
          isMarketplace:
            p.isMarketplace ||
            cached?.isMarketplace ||
            isMarketplaceUrl(p.imageUrl ?? cached?.imageUrl) ||
            isMarketplaceUrl(p.productUrl ?? cached?.productUrl)
              ? true
              : p.isMarketplace,
          sellerName: p.sellerName ?? cached?.sellerName,
        });
      }
      for (const p of products) {
        if (merged.has(p.id)) continue;
        // Skip legacy pre-feature cached products lacking Marketplace metadata when hiding Marketplace
        if (
          hideMarketplace &&
          liveResults.products.length > 0 &&
          p.isMarketplace === undefined &&
          !isMarketplaceProduct(p) &&
          !(p.imageUrl && /\/media\/ghs\//i.test(p.imageUrl))
        ) {
          continue;
        }
        merged.set(p.id, p);
      }
      baseList = Array.from(merged.values());
    }

    return filterAndSortProducts(baseList, {
      query: activeTab === 'search' || activeTab === 'favourites' ? searchQuery : '',
      hideSponsored,
      hideMarketplace,
      hideHiddenItems: hideHidden,
      hideOutOfStock,
      clubcardOnly,
      favouritesOnly: activeTab === 'favourites',
      aisle: aisleFilter,
      sort: sortMode,
      itemMetaMap,
      priceHistoryMap,
      trolley,
    });
  }, [
    activeTab,
    searchMode,
    liveResults,
    products,
    productsById,
    searchQuery,
    hideSponsored,
    hideMarketplace,
    hideHidden,
    hideOutOfStock,
    clubcardOnly,
    aisleFilter,
    sortMode,
    itemMetaMap,
    priceHistoryMap,
    trolley,
  ]);

  const visibleCheaperAltMap = useMemo(
    () => findCheaperAlternativesMap(displayedProducts, products, hiddenIds, hideMarketplace),
    [displayedProducts, products, hiddenIds, hideMarketplace]
  );

  // Actions
  const handleRunLiveSearch = async (
    queryOverride?: string,
    opts?: { silent?: boolean; manageStatus?: boolean; onFound?: (found: Product[]) => void }
  ): Promise<number | null> => {
    const q = (queryOverride ?? searchQuery).trim();
    if (!q || !bridgeRef.current || !dbRef.current) return null;
    const key = normalizeSearchKey(q);
    const seq = ++searchSeqRef.current;
    setLiveLoading(true);
    if (!opts?.silent && opts?.manageStatus !== false) {
      setRefreshStatus(`Searching live Tesco for "${q}"…`);
    }
    try {
      const res = await bridgeRef.current.call<{
        products: Product[];
        trolley?: TrolleyState | null;
        source: string;
      }>('REPLAY_SEARCH', { query: q, page: 1, count: 48 });

      if (seq !== searchSeqRef.current) return null;
      const found = res.products ?? [];
      opts?.onFound?.(found);
      setLiveResults({ key, products: found });
      updateCacheMeta((prev) => recordQueryTimestamp(prev, q));
      if (found.length > 0) {
        const updated = await dbRef.current.upsertProducts(found);
        const nextCat = new Map(updated.products.map((p) => [p.id, p]));
        productsByIdRef.current = nextCat;
        setProducts(updated.products);
        setPriceHistoryMap(updated.priceHistoryMap);
      }
      if (res.trolley) {
        applyTrolleyUpdate(res.trolley);
      }
      if (!opts?.silent) {
        showToast(`Loaded ${found.length} live results (${res.source}).`);
      }
      return found.length;
    } catch (err) {
      if (!opts?.silent) {
        showToast(`Live search failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      return null;
    } finally {
      if (seq === searchSeqRef.current) {
        setLiveLoading(false);
      }
      if (!opts?.silent && opts?.manageStatus !== false) {
        setRefreshStatus(null);
      }
    }
  };

  const handleSyncFavourites = async (opts?: { silent?: boolean; manageStatus?: boolean }): Promise<number | null> => {
    if (!bridgeRef.current || !dbRef.current || syncingFavouritesRef.current) return null;
    syncingFavouritesRef.current = true;
    lastAutoFavAttemptRef.current = Date.now();
    if (!opts?.silent) {
      setLiveLoading(true);
      if (opts?.manageStatus !== false) {
        setRefreshStatus('Syncing favourites & purchase dates from Tesco…');
      }
    }
    try {
      const res = await bridgeRef.current.call<{
        products: Product[];
        trolley?: TrolleyState | null;
        source: string;
      }>('SYNC_FAVOURITES');
      const favs = res.products ?? [];
      if (favs.length > 0) {
        const updated = await dbRef.current.upsertProducts(favs, { markFavourite: true });
        const nextCat = new Map(updated.products.map((p) => [p.id, p]));
        productsByIdRef.current = nextCat;
        setProducts(updated.products);
        setPriceHistoryMap(updated.priceHistoryMap);
        updateCacheMeta((prev) => ({ ...prev, lastFavouritesSyncAt: Date.now() }));
        if (!opts?.silent) {
          showToast(`Synced ${favs.length} favourites/usuals.`);
        }
      } else if (!opts?.silent) {
        showToast('No favourites returned — open your Tesco Favourites page once while logged in.');
      }
      if (res.trolley) {
        applyTrolleyUpdate(res.trolley);
      }
      return favs.length;
    } catch (err) {
      if (!opts?.silent) {
        showToast(`Sync failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      return null;
    } finally {
      syncingFavouritesRef.current = false;
      if (!opts?.silent) {
        setLiveLoading(false);
        if (opts?.manageStatus !== false) {
          setRefreshStatus(null);
        }
      }
    }
  };

  const handleRefreshTrolley = async (opts?: { silent?: boolean; manageStatus?: boolean }): Promise<number | null> => {
    if (!bridgeRef.current || !dbRef.current || syncingTrolleyRef.current) return null;
    syncingTrolleyRef.current = true;
    lastAutoTrolleyAttemptRef.current = Date.now();
    if (!opts?.silent && opts?.manageStatus !== false) {
      setRefreshStatus('Reading live trolley from Tesco…');
    }
    try {
      const res = await bridgeRef.current.call<{
        trolley: TrolleyState | null;
        products?: Product[];
      }>('GET_TROLLEY');
      if (res.trolley) {
        applyTrolleyUpdate(res.trolley);
        updateCacheMeta((prev) => ({ ...prev, lastTrolleySyncAt: Date.now() }));
        if (!opts?.silent) {
          showToast(`Synced trolley (${res.trolley.totalCount} items).`);
        }
        return res.trolley.totalCount;
      } else if (!opts?.silent) {
        showToast('Could not read trolley from page — visit /groceries/en-GB/trolley once to calibrate.');
      }
      return null;
    } catch (err) {
      if (!opts?.silent) {
        showToast(`Trolley refresh failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      return null;
    } finally {
      syncingTrolleyRef.current = false;
      if (!opts?.silent && opts?.manageStatus !== false) {
        setRefreshStatus(null);
      }
    }
  };

  const handleRefreshAll = async () => {
    const trimmedQuery = searchQuery.trim();
    const hasSearch = trimmedQuery.length >= 2;
    const totalSteps = hasSearch ? 3 : 2;
    const summaryParts: string[] = [];

    setLiveLoading(true);
    try {
      setRefreshStatus(`Step 1/${totalSteps}: Reading live trolley from Tesco…`);
      const trolleyCount = await handleRefreshTrolley({ silent: true, manageStatus: false });
      summaryParts.push(trolleyCount !== null ? `Trolley: ${trolleyCount} items` : 'Trolley: skipped');

      setRefreshStatus(`Step 2/${totalSteps}: Syncing favourites & purchase dates…`);
      const favCount = await handleSyncFavourites({ silent: true, manageStatus: false });
      summaryParts.push(favCount !== null ? `Favourites: ${favCount} items` : 'Favourites: skipped');

      if (hasSearch) {
        setRefreshStatus(`Step 3/3: Updating live search for "${trimmedQuery}"…`);
        const searchCount = await handleRunLiveSearch(trimmedQuery, {
          silent: true,
          manageStatus: false,
        });
        summaryParts.push(searchCount !== null ? `Search: ${searchCount} results` : 'Search: skipped');
      }

      showToast(`Refresh complete — ${summaryParts.join(' · ')}`);
    } finally {
      setRefreshStatus(null);
      setLiveLoading(false);
    }
  };

  // SWR: auto-revalidate stale search queries in the background while typing
  useEffect(() => {
    if (!isOpen || activeTab !== 'search' || searchMode !== 'auto' || !settings.autoRefreshCache) {
      return;
    }
    if (!shouldAutoRefreshQuery(searchQuery, cacheMetaRef.current, settings.searchCacheTtlMinutes)) {
      return;
    }
    const timer = setTimeout(() => {
      void handleRunLiveSearch(searchQuery, { silent: true });
    }, 450);
    return () => clearTimeout(timer);
  }, [
    isOpen,
    activeTab,
    searchQuery,
    searchMode,
    settings.autoRefreshCache,
    settings.searchCacheTtlMinutes,
  ]);

  // SWR: auto-refresh stale favourites & trolley when overlay is opened
  useEffect(() => {
    if (!isOpen || !settings.autoRefreshCache) return;
    const now = Date.now();
    const hasFavOp = capturedOps.some((o) => o.role === 'favourites');
    const hasBasketOp = capturedOps.some((o) => o.role === 'basket_get');

    if (
      hasFavOp &&
      isStale(cacheMetaRef.current.lastFavouritesSyncAt, settings.favouritesCacheTtlMinutes, now) &&
      now - lastAutoFavAttemptRef.current > 60_000
    ) {
      void handleSyncFavourites({ silent: true });
    }

    if (
      hasBasketOp &&
      isStale(trolley.syncedAt, settings.trolleyCacheTtlMinutes, now) &&
      now - lastAutoTrolleyAttemptRef.current > 60_000
    ) {
      void handleRefreshTrolley({ silent: true });
    }
  }, [
    isOpen,
    activeTab,
    settings.autoRefreshCache,
    settings.favouritesCacheTtlMinutes,
    settings.trolleyCacheTtlMinutes,
    capturedOps.length,
  ]);

  const handleChangeProductQty = (
    item: {
      id?: string;
      productId?: string;
      tpnb?: string;
      tpnc?: string;
      title: string;
      price: number | null;
      clubcardPrice: number | null;
      imageUrl?: string;
      unitPrice?: number | null;
      unitOfMeasure?: string;
    },
    nextQty: number
  ) => {
    const productId = item.productId ?? item.id;
    if (!productId || !dbRef.current || !queueRef.current) return;

    const prevQty = trolley.items[productId]?.qty ?? 0;
    if (prevQty === nextQty) return;

    // Optimistic local trolley update
    const nextItems: Record<string, TrolleyItem> = { ...trolley.items };
    if (nextQty <= 0) {
      delete nextItems[productId];
    } else {
      nextItems[productId] = {
        productId,
        tpnb: item.tpnb,
        tpnc: item.tpnc,
        qty: nextQty,
        title: item.title,
        price: item.price,
        clubcardPrice: item.clubcardPrice,
        lineCost: null,
        imageUrl: item.imageUrl,
        unitPrice: item.unitPrice,
        unitOfMeasure: item.unitOfMeasure,
      };
    }
    const optimistic = computeTrolleyTotals(nextItems, Date.now());
    setTrolley(optimistic);
    void dbRef.current.saveTrolley(optimistic);

    queueRef.current.enqueue({
      productId,
      tpnb: item.tpnb,
      tpnc: item.tpnc,
      targetQty: nextQty,
      previousQty: prevQty,
      title: item.title,
    });
  };

  const handleSaveNote = async (productId: string, note: string) => {
    if (!dbRef.current) return;
    const prev = itemMetaMap.get(productId);
    const next: ItemMeta = {
      productId,
      note,
      hidden: prev?.hidden ?? false,
      tags: prev?.tags ?? [],
      preferredQty: prev?.preferredQty,
      updatedAt: Date.now(),
    };
    await dbRef.current.saveItemMeta(next);
    setItemMetaMap((m) => {
      const copy = new Map(m);
      copy.set(productId, next);
      return copy;
    });
    showToast(note ? 'Saved note.' : 'Cleared note.');
  };

  const handleToggleHidden = async (productId: string, hidden: boolean) => {
    if (!dbRef.current) return;
    const prev = itemMetaMap.get(productId);
    const next: ItemMeta = {
      productId,
      note: prev?.note ?? '',
      hidden,
      tags: prev?.tags ?? [],
      preferredQty: prev?.preferredQty,
      updatedAt: Date.now(),
    };
    await dbRef.current.saveItemMeta(next);
    setItemMetaMap((m) => {
      const copy = new Map(m);
      copy.set(productId, next);
      return copy;
    });
    showToast(hidden ? 'Hidden from results.' : 'Item unhidden.');
  };

  const handleCreateList = async (name: string, initialProduct?: EnrichedProduct) => {
    if (!dbRef.current) return;
    const now = Date.now();
    const list: ShoppingList = {
      id: `list-${now}`,
      name,
      items: initialProduct
        ? [
            {
              productId: initialProduct.id,
              qty: 1,
              fallbackTitle: initialProduct.title,
              fallbackPrice: initialProduct.effectivePrice,
            },
          ]
        : [],
      createdAt: now,
      updatedAt: now,
    };
    await dbRef.current.saveList(list);
    setLists((prev) => [list, ...prev]);
    showToast(`Created list "${name}".`);
  };

  const handleAddToList = async (
    listId: string,
    product: { id: string; title: string; price: number | null; clubcardPrice: number | null }
  ) => {
    if (!dbRef.current) return;
    const target = lists.find((l) => l.id === listId);
    if (!target) return;

    const existing = target.items.find((i) => i.productId === product.id);
    const updatedItems = existing
      ? target.items.map((i) =>
          i.productId === product.id ? { ...i, qty: i.qty + 1 } : i
        )
      : [
          ...target.items,
          {
            productId: product.id,
            qty: 1,
            fallbackTitle: product.title,
            fallbackPrice: product.clubcardPrice ?? product.price,
          },
        ];

    const updated: ShoppingList = {
      ...target,
      items: updatedItems,
      updatedAt: Date.now(),
    };
    await dbRef.current.saveList(updated);
    setLists((prev) => prev.map((l) => (l.id === listId ? updated : l)));
    showToast(`Added "${product.title}" to "${target.name}".`);
  };

  const handleCreateListWithItems = async (
    name: string,
    items: ShoppingListItem[],
    opts?: { isRecurring?: boolean; cadenceDays?: number }
  ) => {
    if (!dbRef.current) return;
    const now = Date.now();
    const list: ShoppingList = {
      id: `list-${now}`,
      name,
      items,
      isRecurring: opts?.isRecurring,
      cadenceDays: opts?.cadenceDays,
      createdAt: now,
      updatedAt: now,
    };
    await dbRef.current.saveList(list);
    setLists((prev) => [list, ...prev]);
    setActiveTab('lists');
    showToast(`Created "${name}" (${items.length} items).`);
  };

  const handleAutoBuildUsuals = async () => {
    if (!dbRef.current) return;
    const existingAuto = lists.find((l) => l.id === 'auto-usuals' || l.autoGenerated);
    const built = buildAutoUsualsList(products, shopMemory, trolley, existingAuto);
    if (built.items.length === 0) {
      showToast('No favourites or shop history cached yet — click ↻ Refresh first.');
      return;
    }
    await dbRef.current.saveList(built);
    setLists((prev) => {
      const hasExisting = prev.some((l) => l.id === built.id);
      return hasExisting ? prev.map((l) => (l.id === built.id ? built : l)) : [built, ...prev];
    });
    setActiveTab('lists');
    showToast(`Auto-populated "${built.name}" with ${built.items.length} usuals.`);
  };

  const handleImportTescoList = async (tl: TescoNativeList) => {
    const items: ShoppingListItem[] = tl.productIds.map((pid) => {
      const p = productsById.get(pid);
      return {
        productId: pid,
        qty: 1,
        fallbackTitle: p?.title ?? `Tesco Item ${pid}`,
        fallbackPrice: p ? (p.clubcardPrice ?? p.price) : null,
      };
    });
    await handleCreateListWithItems(tl.name, items);
  };

  const handleToggleListRecurring = async (
    id: string,
    isRecurring: boolean,
    cadenceDays: number
  ) => {
    const target = lists.find((l) => l.id === id);
    if (!target || !dbRef.current) return;
    const next: ShoppingList = {
      ...target,
      isRecurring,
      cadenceDays,
      updatedAt: Date.now(),
    };
    await dbRef.current.saveList(next);
    setLists((prev) => prev.map((l) => (l.id === id ? next : l)));
  };

  const handleDuplicateList = async (id: string) => {
    const target = lists.find((l) => l.id === id);
    if (!target || !dbRef.current) return;
    const now = Date.now();
    const copy: ShoppingList = {
      ...target,
      id: `list-${now}`,
      name: `${target.name} (Copy)`,
      autoGenerated: false,
      createdAt: now,
      updatedAt: now,
    };
    await dbRef.current.saveList(copy);
    setLists((prev) => [copy, ...prev]);
    showToast(`Duplicated "${target.name}".`);
  };

  const handleSnoozeForgotten = (productId: string) => {
    const fiveDaysMs = 5 * 86_400_000;
    updateShopMemory((prev) => ({
      ...prev,
      snoozedUntil: {
        ...prev.snoozedUntil,
        [productId]: Date.now() + fiveDaysMs,
      },
    }));
    showToast('Snoozed suggestion for 5 days.');
  };

  const handleAddForgotten = (sug: ForgottenSuggestion) => {
    const p = productsById.get(sug.productId);
    handleChangeProductQty(
      p ?? {
        id: sug.productId,
        title: sug.title,
        price: sug.price,
        clubcardPrice: sug.clubcardPrice,
        imageUrl: sug.imageUrl,
      },
      sug.suggestedQty
    );
  };

  const handleSwapAlternative = (alt: CheaperAlternative) => {
    const currentItem = trolley.items[alt.trolleyItemId];
    if (currentItem) {
      handleChangeProductQty(currentItem, 0);
    }
    handleChangeProductQty(alt.alternative, alt.currentQty);
    showToast(`Swapped to ${alt.alternative.title} (save ~${alt.savingsPct}%).`);
  };

  const handleSnoozeSwap = (trolleyItemId: string) => {
    const fiveDaysMs = 5 * 86_400_000;
    updateShopMemory((prev) => ({
      ...prev,
      snoozedSwaps: {
        ...(prev.snoozedSwaps ?? {}),
        [trolleyItemId]: Date.now() + fiveDaysMs,
      },
    }));
    showToast('Kept your choice (snoozed swap for 5 days).');
  };

  const handleCheckLiveDeals = async () => {
    if (!bridgeRef.current || !dbRef.current || dealsChecking) return;
    const activeTrolleyItems = Object.values(trolley.items).filter((i) => i.qty > 0);
    if (activeTrolleyItems.length === 0) return;

    const queries: string[] = [];
    const seen = new Set<string>();
    for (const item of activeTrolleyItems) {
      const prod = productsById.get(item.productId);
      const q = deriveGenericQuery(item.title, prod?.brand, products, prod?.aisle);
      if (q.length >= 3 && !seen.has(q)) {
        seen.add(q);
        queries.push(q);
      }
      if (queries.length >= 5) break;
    }
    if (queries.length === 0) {
      showToast('No comparable trolley items to scan.');
      return;
    }

    setDealsChecking(true);
    let latestProducts = products;
    try {
      for (let i = 0; i < queries.length; i += 1) {
        const q = queries[i];
        setRefreshStatus(`Checking live deals ${i + 1}/${queries.length}: "${q}"…`);
        try {
          const res = await bridgeRef.current.call<{ products: Product[] }>('REPLAY_SEARCH', {
            query: q,
            page: 1,
            count: 24,
          });
          if (res.products && res.products.length > 0) {
            const updated = await dbRef.current.upsertProducts(res.products);
            latestProducts = updated.products;
            productsByIdRef.current = new Map(latestProducts.map((p) => [p.id, p]));
            setProducts(latestProducts);
            setPriceHistoryMap(updated.priceHistoryMap);
          }
        } catch {
          // Skip individual query errors cleanly
        }
        if (i < queries.length - 1) {
          await new Promise((r) => setTimeout(r, 250));
        }
      }

      const nextAlts = findCheaperAlternativesForTrolley({
        trolley,
        products: latestProducts,
        hiddenIds,
        snoozedSwaps: shopMemory.snoozedSwaps,
        hideMarketplace,
      });
      showToast(
        nextAlts.length > 0
          ? `Scanned ${queries.length} staples — found ${nextAlts.length} cheaper alternatives!`
          : `Scanned ${queries.length} staples — your trolley already has the best deals.`
      );
    } finally {
      setRefreshStatus(null);
      setDealsChecking(false);
    }
  };

  const handleAddGenericToList = async (listId: string, genericQuery: string) => {
    if (!dbRef.current) return;
    const target = lists.find((l) => l.id === listId);
    if (!target) return;
    const normQuery = genericQuery.trim().toLowerCase();
    const id = `generic:${normQuery}`;
    const existing = target.items.find((i) => i.productId === id);
    const updatedItems = existing
      ? target.items.map((i) => (i.productId === id ? { ...i, qty: i.qty + 1 } : i))
      : [
          ...target.items,
          {
            productId: id,
            qty: 1,
            fallbackTitle: normQuery,
            genericQuery: normQuery,
            pickCheapest: true,
          },
        ];
    const updated: ShoppingList = {
      ...target,
      items: updatedItems,
      updatedAt: Date.now(),
    };
    await dbRef.current.saveList(updated);
    setLists((prev) => prev.map((l) => (l.id === listId ? updated : l)));
    showToast(`Added flexible "${normQuery}" to "${target.name}".`);
  };

  const handleToggleItemFlexible = async (
    listId: string,
    item: ShoppingListItem,
    resolvedProduct: Product | null
  ) => {
    if (!dbRef.current) return;
    const target = lists.find((l) => l.id === listId);
    if (!target) return;

    const isCurrentlyFlexible = Boolean(item.pickCheapest && item.genericQuery);
    let nextItem: ShoppingListItem;
    if (isCurrentlyFlexible) {
      if (!resolvedProduct) {
        showToast('No cached product to pin yet — search once first.');
        return;
      }
      nextItem = {
        productId: resolvedProduct.id,
        qty: item.qty,
        fallbackTitle: resolvedProduct.title,
        fallbackPrice: resolvedProduct.clubcardPrice ?? resolvedProduct.price,
      };
    } else {
      const q =
        deriveGenericQuery(resolvedProduct?.title ?? item.fallbackTitle, resolvedProduct?.brand) ||
        item.fallbackTitle.toLowerCase();
      nextItem = {
        productId: `generic:${q}`,
        qty: item.qty,
        fallbackTitle: q,
        fallbackPrice: resolvedProduct?.clubcardPrice ?? resolvedProduct?.price ?? item.fallbackPrice,
        genericQuery: q,
        pickCheapest: true,
      };
    }

    const updated: ShoppingList = {
      ...target,
      items: target.items.map((i) => (i.productId === item.productId ? nextItem : i)),
      updatedAt: Date.now(),
    };
    await dbRef.current.saveList(updated);
    setLists((prev) => prev.map((l) => (l.id === listId ? updated : l)));
    showToast(isCurrentlyFlexible ? 'Pinned item to specific brand.' : `Made flexible ("${nextItem.genericQuery}").`);
  };

  const handleFindCheaper = async (item: {
    id?: string;
    productId?: string;
    title: string;
    brand?: string;
    aisle?: string;
  }) => {
    const cached = productsById.get(item.id ?? item.productId ?? '');
    const brand = item.brand ?? cached?.brand;
    const aisle = item.aisle ?? cached?.aisle;
    const derived = buildBroadenedQueries(item.title, brand, products, aisle);
    const fallback = item.title.trim();
    const queries = derived.length > 0 ? derived : fallback ? [fallback] : [];
    if (queries.length === 0) return;

    setActiveTab('search');
    setSearchMode('auto');
    setSortMode('unit_price_asc');
    setSelectedIndex(0);

    let bestQuery = queries[0];
    let bestCount = 0;

    setRefreshStatus(`Finding competing options for "${queries[0]}"…`);
    try {
      for (let i = 0; i < queries.length; i += 1) {
        const q = queries[i];
        setSearchQuery(q);
        setRefreshStatus(
          i === 0
            ? `Searching live Tesco for "${q}"…`
            : `Only ${bestCount} match${bestCount === 1 ? '' : 'es'} — broadening search to "${q}"…`
        );

        let eligibleCount = 0;
        const total = await handleRunLiveSearch(q, {
          silent: true,
          manageStatus: false,
          onFound: (found) => {
            eligibleCount = hideMarketplace
              ? found.filter((p) => !isMarketplaceProduct(p)).length
              : found.length;
          },
        });

        if (total === null) {
          // Superseded by a newer search or bridge unavailable
          break;
        }

        if (eligibleCount > bestCount) {
          bestCount = eligibleCount;
          bestQuery = q;
        }

        if (eligibleCount >= 3) {
          bestQuery = q;
          bestCount = eligibleCount;
          break;
        }

        if (i === queries.length - 1 && eligibleCount === 0 && bestCount > 0 && bestQuery !== q) {
          setSearchQuery(bestQuery);
          await handleRunLiveSearch(bestQuery, { silent: true, manageStatus: false });
        }
      }

      if (bestCount > 0) {
        showToast(
          `Found ${bestCount} option${bestCount === 1 ? '' : 's'} for "${bestQuery}" (sorted by unit price).`
        );
      } else {
        showToast(`No live alternatives found for "${bestQuery}".`);
      }
    } finally {
      setRefreshStatus(null);
    }
  };

  const handleCheckoutClick = () => {
    if (trolley.totalCount > 0) {
      updateShopMemory((mem) => recordTrolleySnapshot(mem, trolley));
    }
    if (forgottenItems.length > 0 || cheaperAlternatives.length > 0) {
      setCheckoutPromptOpen(true);
      return;
    }
    setIsOpen(false);
    window.location.assign('https://www.tesco.com/groceries/en-GB/trolley');
  };

  const handleSaveTrolleyAsList = async () => {
    if (!dbRef.current) return;
    const items = Object.values(trolley.items).filter((i) => i.qty > 0);
    if (items.length === 0) return;
    const now = Date.now();
    const name = `Trolley Snapshot (${new Date(now).toLocaleDateString()})`;
    const list: ShoppingList = {
      id: `list-${now}`,
      name,
      items: items.map((i) => ({
        productId: i.productId,
        qty: i.qty,
        fallbackTitle: i.title,
        fallbackPrice: i.clubcardPrice ?? i.price,
      })),
      createdAt: now,
      updatedAt: now,
    };
    await dbRef.current.saveList(list);
    setLists((prev) => [list, ...prev]);
    setActiveTab('lists');
    showToast(`Saved ${items.length} trolley items as "${name}".`);
  };

  const handleAddAllListToTrolley = (list: ShoppingList, mode: 'add' | 'ensure_min') => {
    let queued = 0;
    for (const item of list.items) {
      if (item.pickCheapest && item.genericQuery) {
        const best = findBestProductForGenericQuery(
          item.genericQuery,
          products,
          hiddenIds,
          hideMarketplace
        );
        if (!best) continue;
        const matchingQty = countMatchingTrolleyQty(trolley, item.genericQuery, productsById);
        const existingTargetQty = trolley.items[best.id]?.qty ?? 0;
        const neededDelta =
          mode === 'ensure_min' ? Math.max(0, item.qty - matchingQty) : item.qty;
        if (neededDelta <= 0) continue;
        queued += 1;
        handleChangeProductQty(best, existingTargetQty + neededDelta);
        continue;
      }

      const p = productsById.get(item.productId);
      const currentQty = trolley.items[item.productId]?.qty ?? 0;
      const targetQty =
        mode === 'ensure_min' ? Math.max(currentQty, item.qty) : currentQty + item.qty;
      if (targetQty === currentQty) continue;
      queued += 1;
      handleChangeProductQty(
        {
          id: item.productId,
          tpnb: p?.tpnb,
          tpnc: p?.tpnc,
          title: p?.title ?? item.fallbackTitle,
          price: p?.price ?? item.fallbackPrice ?? null,
          clubcardPrice: p?.clubcardPrice ?? null,
          imageUrl: p?.imageUrl,
          unitPrice: p?.unitPrice,
          unitOfMeasure: p?.unitOfMeasure,
        },
        targetQty
      );
    }
    showToast(
      queued > 0
        ? `Queued ${queued} items from "${list.name}".`
        : `All items from "${list.name}" already at target quantities.`
    );
  };

  const handleUpdateSettings = async (patch: Partial<ShimSettings>) => {
    if (!dbRef.current) return;
    let nextSettings: ShimSettings | null = null;
    setSettings((prev) => {
      nextSettings = { ...prev, ...patch };
      return nextSettings;
    });
    if (patch.hideSponsored !== undefined) setHideSponsored(patch.hideSponsored);
    if (patch.hideMarketplace !== undefined) setHideMarketplace(patch.hideMarketplace);
    if (patch.queueDelayMs !== undefined && queueRef.current) {
      queueRef.current.setDelayMs(patch.queueDelayMs);
    }
    if (nextSettings) {
      await dbRef.current.saveSettings(nextSettings);
    }
  };

  // Global keyboard shortcuts (Shadow DOM safe via composedPath)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        setCalibrating(false);
        setIsOpen((prev) => !prev);
        return;
      }

      if (!isOpen) return;

      const target = (e.composedPath?.()[0] ?? e.target) as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isTyping =
        tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable;

      if (e.key === 'Escape') {
        if (checkoutPromptOpen) {
          setCheckoutPromptOpen(false);
        } else if (listPickerProduct) {
          setListPickerProduct(null);
        } else if (isTyping && searchQuery) {
          setSearchQuery('');
        } else {
          setIsOpen(false);
        }
        return;
      }

      if (isTyping) return;

      if (e.key === '/') {
        e.preventDefault();
        setActiveTab('search');
        setTimeout(() => searchInputRef.current?.focus(), 0);
        return;
      }

      if (e.key === '1') setActiveTab('search');
      else if (e.key === '2') setActiveTab('favourites');
      else if (e.key === '3') setActiveTab('lists');
      else if (e.key === '4') setActiveTab('insights');
      else if (e.key === '5') setActiveTab('inspector');

      if (activeTab === 'search' || activeTab === 'favourites') {
        if (e.key === 'j' || e.key === 'ArrowDown') {
          e.preventDefault();
          setSelectedIndex((i) => Math.min(Math.max(0, displayedProducts.length - 1), i + 1));
        } else if (e.key === 'k' || e.key === 'ArrowUp') {
          e.preventDefault();
          setSelectedIndex((i) => Math.max(0, i - 1));
        } else if (e.key === '+' || e.key === '=') {
          const item = displayedProducts[selectedIndex];
          if (item) {
            e.preventDefault();
            handleChangeProductQty(item, item.inTrolleyQty + 1);
          }
        } else if (e.key === '-') {
          const item = displayedProducts[selectedIndex];
          if (item && item.inTrolleyQty > 0) {
            e.preventDefault();
            handleChangeProductQty(item, item.inTrolleyQty - 1);
          }
        } else if (e.key === 'Enter') {
          const item = displayedProducts[selectedIndex];
          if (item) {
            e.preventDefault();
            setExpandedProductId((prev) => (prev === item.id ? null : item.id));
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, activeTab, displayedProducts, selectedIndex, listPickerProduct, searchQuery]);

  // Calibrating banner when minimized to capture live trolley mutation
  if (!isOpen && calibrating) {
    return (
      <div className="tfs-calib-banner">
        <span>
          <strong>Calibration Mode:</strong> Click <strong>Add</strong> or <strong>+ / −</strong> on any product on the Tesco page below to auto-capture the live trolley API.
        </span>
        <button
          type="button"
          className="tfs-btn tfs-btn-accent"
          onClick={() => {
            setCalibrating(false);
            setIsOpen(true);
          }}
        >
          Back to Aisle Be Quick
        </button>
      </div>
    );
  }

  if (!isOpen) {
    return (
      <button
        type="button"
        className="tfs-launcher"
        onClick={() => setIsOpen(true)}
        title="Open Aisle Be Quick (Alt+T)"
      >
        <span className="tfs-bolt">⚡</span>
        <span>Aisle Be Quick</span>
        <span className="tfs-launcher-badge">{trolley.totalCount}</span>
      </button>
    );
  }

  return (
    <div className="tfs-overlay" role="dialog" aria-label="Aisle Be Quick Overlay">
      <header className="tfs-header">
        <div className="tfs-brand">
          <span className="tfs-bolt">⚡</span>
          <span>Aisle Be Quick</span>
        </div>

        <nav className="tfs-tabs">
          <button
            type="button"
            className={`tfs-tab ${activeTab === 'search' ? 'active' : ''}`}
            onClick={() => setActiveTab('search')}
          >
            Search <span className="tfs-tab-count">({products.length})</span>
          </button>
          <button
            type="button"
            className={`tfs-tab ${activeTab === 'favourites' ? 'active' : ''}`}
            onClick={() => setActiveTab('favourites')}
          >
            Favourites <span className="tfs-tab-count">({favouriteCount})</span>
          </button>
          <button
            type="button"
            className={`tfs-tab ${activeTab === 'lists' ? 'active' : ''}`}
            onClick={() => setActiveTab('lists')}
          >
            Lists <span className="tfs-tab-count">({lists.length})</span>
          </button>
          <button
            type="button"
            className={`tfs-tab ${activeTab === 'insights' ? 'active' : ''}`}
            onClick={() => setActiveTab('insights')}
          >
            Prices &amp; Notes
          </button>
          <button
            type="button"
            className={`tfs-tab ${activeTab === 'inspector' ? 'active' : ''}`}
            onClick={() => setActiveTab('inspector')}
          >
            Inspector
          </button>
        </nav>

        <form
          className="tfs-search-wrap"
          onSubmit={(e) => {
            e.preventDefault();
            setActiveTab('search');
            if (searchQuery.trim()) {
              void handleRunLiveSearch();
            }
          }}
        >
          <input
            ref={searchInputRef}
            type="text"
            className="tfs-search-input"
            placeholder="Instant search (auto-syncs live Tesco)... (/)"
            value={searchQuery}
            onInput={(e) => {
              const val = (e.target as HTMLInputElement).value;
              setSearchQuery(val);
              setSelectedIndex(0);
            }}
          />
          {searchQuery && (
            <button
              type="button"
              style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748b', padding: '0 6px' }}
              onClick={() => {
                setSearchQuery('');
                setLiveResults(null);
              }}
              title="Clear search"
            >
              ✕
            </button>
          )}
          <button
            type="button"
            className={`tfs-scope-toggle ${searchMode === 'auto' ? 'live' : ''}`}
            onClick={() => {
              const next = searchMode === 'auto' ? 'local' : 'auto';
              setSearchMode(next);
              if (next === 'local') {
                setLiveResults(null);
              }
            }}
            title="Auto (Live): instant cache + background Tesco refresh. Local Only: offline cache only."
          >
            {searchMode === 'auto' ? 'Auto (Live)' : 'Local Only'}
          </button>
          {searchQuery.trim() && (
            <button
              type="submit"
              className="tfs-btn tfs-btn-accent"
              style={{ marginLeft: '4px', padding: '4px 8px' }}
              disabled={liveLoading}
              title="Force live Tesco search refresh now"
            >
              {liveLoading ? '…' : '↻'}
            </button>
          )}
        </form>

        <div className="tfs-header-spacer" />

        <button
          type="button"
          className="tfs-btn-header"
          onClick={() => void handleRefreshAll()}
          disabled={liveLoading}
          title="Refresh trolley, favourites, and current search from Tesco"
        >
          {liveLoading ? '↻ Syncing…' : '↻ Refresh'}
        </button>
        <button
          type="button"
          className="tfs-btn-header"
          data-tfs-close="true"
          onClick={() => setIsOpen(false)}
          title="Minimize back to native Tesco (Alt+T / Esc)"
        >
          Close ✕
        </button>
      </header>

      {refreshStatus && (
        <div className="tfs-refresh-bar" role="status" aria-live="polite">
          <span>⏳</span>
          <span>{refreshStatus}</span>
        </div>
      )}

      <div className="tfs-body">
        <main className="tfs-main">
          {(activeTab === 'search' || activeTab === 'favourites') && (
            <div className="tfs-toolbar">
              <select
                className="tfs-select"
                value={sortMode}
                onChange={(e) => setSortMode((e.target as HTMLSelectElement).value as SortMode)}
                title="Sort order"
              >
                <option value="unit_price_asc">Sort: Unit Price (Low → High)</option>
                <option value="price_asc">Sort: Price (Low → High)</option>
                <option value="clubcard_savings">Sort: Clubcard Savings</option>
                <option value="price_drop">Sort: Biggest Price Drop</option>
                <option value="title_asc">Sort: Name (A → Z)</option>
                <option value="relevance">Sort: Default / Rank</option>
              </select>

              <select
                className="tfs-select"
                value={aisleFilter}
                onChange={(e) => setAisleFilter((e.target as HTMLSelectElement).value)}
                title="Filter by aisle"
              >
                {availableAisles.map((aisle) => (
                  <option key={aisle} value={aisle}>
                    {aisle === 'ALL' ? 'All Aisles' : aisle}
                  </option>
                ))}
              </select>

              <button
                type="button"
                className={`tfs-chip ${hideSponsored ? 'active' : ''}`}
                onClick={() => setHideSponsored((v) => !v)}
              >
                {hideSponsored ? '✓ ' : ''}Hide Sponsored
              </button>

              <button
                type="button"
                className={`tfs-chip ${hideMarketplace ? 'active' : ''}`}
                onClick={() => {
                  const next = !hideMarketplace;
                  setHideMarketplace(next);
                  void handleUpdateSettings({ hideMarketplace: next });
                }}
                title="Hide third-party Tesco Marketplace items (MPProduct)"
              >
                {hideMarketplace ? '✓ ' : ''}Hide Marketplace
              </button>

              <button
                type="button"
                className={`tfs-chip ${clubcardOnly ? 'active' : ''}`}
                onClick={() => setClubcardOnly((v) => !v)}
              >
                {clubcardOnly ? '✓ ' : ''}Clubcard Deals
              </button>

              <button
                type="button"
                className={`tfs-chip ${hideOutOfStock ? 'active' : ''}`}
                onClick={() => setHideOutOfStock((v) => !v)}
              >
                {hideOutOfStock ? '✓ ' : ''}In Stock Only
              </button>

              <button
                type="button"
                className={`tfs-chip ${hideHidden ? 'active' : ''}`}
                onClick={() => setHideHidden((v) => !v)}
              >
                {hideHidden ? '✓ ' : ''}Hide Unwanted
              </button>

              <button
                type="button"
                className="tfs-btn"
                onClick={() => setDensity((d) => (d === 'table' ? 'grid' : 'table'))}
              >
                View: {density === 'table' ? 'Dense Table' : 'Compact Grid'}
              </button>

              {liveLoading && (
                <span className="tfs-pill tfs-pill-note">Refreshing live…</span>
              )}

              <span className="tfs-stat-muted">
                {displayedProducts.length} shown · j/k move · +/- qty · / search
              </span>
            </div>
          )}

          <div className="tfs-scroll-area">
            {(activeTab === 'search' || activeTab === 'favourites') && (
              <ProductList
                products={displayedProducts}
                density={density}
                selectedIndex={selectedIndex}
                expandedProductId={expandedProductId}
                priceHistoryMap={priceHistoryMap}
                cheaperAltMap={visibleCheaperAltMap}
                lists={lists}
                onSelectIndex={setSelectedIndex}
                onToggleExpand={(id) =>
                  setExpandedProductId((prev) => (prev === id ? null : id))
                }
                onChangeQty={handleChangeProductQty}
                onSaveNote={(id, note) => void handleSaveNote(id, note)}
                onToggleHidden={(id, hidden) => void handleToggleHidden(id, hidden)}
                onAddToList={(listId, product) => void handleAddToList(listId, product)}
                onCreateListWithProduct={(name, product) =>
                  void handleCreateList(name, product)
                }
                onOpenListPicker={(product) => setListPickerProduct(product)}
                onFindCheaper={handleFindCheaper}
              />
            )}

            {activeTab === 'lists' && (
              <ListsView
                lists={lists}
                products={products}
                productsById={productsById}
                hiddenIds={hiddenIds}
                hideMarketplace={hideMarketplace}
                trolley={trolley}
                tescoLists={shopMemory.tescoLists}
                onCreateList={(name) => void handleCreateList(name)}
                onCreateListWithItems={(name, items) => void handleCreateListWithItems(name, items)}
                onAutoBuildUsuals={() => void handleAutoBuildUsuals()}
                onImportTescoList={(tl) => void handleImportTescoList(tl)}
                onDuplicateList={(id) => void handleDuplicateList(id)}
                onToggleRecurring={(id, rec, days) => void handleToggleListRecurring(id, rec, days)}
                onRenameList={(id, name) => {
                  const target = lists.find((l) => l.id === id);
                  if (!target || !dbRef.current) return;
                  const next = { ...target, name, updatedAt: Date.now() };
                  void dbRef.current.saveList(next);
                  setLists((prev) => prev.map((l) => (l.id === id ? next : l)));
                }}
                onDeleteList={(id) => {
                  if (!dbRef.current) return;
                  void dbRef.current.deleteList(id);
                  setLists((prev) => prev.filter((l) => l.id !== id));
                  showToast('Deleted list.');
                }}
                onAddProductToList={(listId, product) => void handleAddToList(listId, product)}
                onAddGenericToList={(listId, query) => void handleAddGenericToList(listId, query)}
                onToggleItemFlexible={(listId, item, resolved) =>
                  void handleToggleItemFlexible(listId, item, resolved)
                }
                onUpdateListItemQty={(listId, productId, qty) => {
                  const target = lists.find((l) => l.id === listId);
                  if (!target || !dbRef.current) return;
                  const next: ShoppingList = {
                    ...target,
                    items: target.items.map((i) =>
                      i.productId === productId ? { ...i, qty } : i
                    ),
                    updatedAt: Date.now(),
                  };
                  void dbRef.current.saveList(next);
                  setLists((prev) => prev.map((l) => (l.id === listId ? next : l)));
                }}
                onRemoveListItem={(listId, productId) => {
                  const target = lists.find((l) => l.id === listId);
                  if (!target || !dbRef.current) return;
                  const next: ShoppingList = {
                    ...target,
                    items: target.items.filter((i) => i.productId !== productId),
                    updatedAt: Date.now(),
                  };
                  void dbRef.current.saveList(next);
                  setLists((prev) => prev.map((l) => (l.id === listId ? next : l)));
                }}
                onAddAllToTrolley={handleAddAllListToTrolley}
                onChangeTrolleyQty={(prod, nextQty) => handleChangeProductQty(prod, nextQty)}
                onFindCheaper={handleFindCheaper}
              />
            )}

            {activeTab === 'insights' && (
              <PriceNotesView
                products={products}
                priceHistoryMap={priceHistoryMap}
                itemMetaMap={itemMetaMap}
                onSaveNote={(id, note) => void handleSaveNote(id, note)}
                onToggleHidden={(id, hidden) => void handleToggleHidden(id, hidden)}
              />
            )}

            {activeTab === 'inspector' && (
              <InspectorView
                capturedOps={capturedOps}
                settings={settings}
                cacheMeta={cacheMeta}
                trolleySyncedAt={trolley.syncedAt}
                onUpdateSettings={(patch) => void handleUpdateSettings(patch)}
                onRefreshAll={handleRefreshAll}
                onStartCalibration={() => {
                  setIsOpen(false);
                  setCalibrating(true);
                }}
                onExportBackup={async () => {
                  if (!dbRef.current) return '{}';
                  return dbRef.current.exportBackupJson();
                }}
                onImportBackup={async (json) => {
                  if (!dbRef.current) return;
                  await dbRef.current.importBackupJson(json);
                  const [p, h, m, l, s, mem] = await Promise.all([
                    dbRef.current.getAllProducts(),
                    dbRef.current.getPriceHistoryMap(),
                    dbRef.current.getAllItemMeta(),
                    dbRef.current.getLists(),
                    dbRef.current.getSettings(),
                    dbRef.current.getShopMemory(),
                  ]);
                  setProducts(p);
                  setPriceHistoryMap(h);
                  setItemMetaMap(m);
                  setLists(l);
                  setSettings(s);
                  setShopMemory(mem);
                }}
                onClearCache={async () => {
                  if (!dbRef.current) return;
                  await dbRef.current.clearCachedCatalog();
                  cacheMetaRef.current = EMPTY_CACHE_META;
                  setCacheMeta(EMPTY_CACHE_META);
                  setProducts([]);
                  setPriceHistoryMap(new Map());
                  setCapturedOps([]);
                }}
                onNotify={showToast}
              />
            )}
          </div>
        </main>

        <TrolleySidebar
          trolley={trolley}
          productsById={productsById}
          queueState={queueState}
          forgottenItems={forgottenItems}
          cheaperAlternatives={cheaperAlternatives}
          dealsChecking={dealsChecking}
          onChangeQty={(item, qty) => handleChangeProductQty(item, qty)}
          onAddForgotten={handleAddForgotten}
          onSnoozeForgotten={handleSnoozeForgotten}
          onSwapAlternative={handleSwapAlternative}
          onSnoozeSwap={handleSnoozeSwap}
          onFindCheaper={handleFindCheaper}
          onCheckLiveDeals={() => void handleCheckLiveDeals()}
          onRefreshTrolley={() => void handleRefreshTrolley()}
          onSaveAsList={() => void handleSaveTrolleyAsList()}
          onStartCalibration={() => {
            setIsOpen(false);
            setCalibrating(true);
          }}
          onNavigateNative={(path) => {
            setIsOpen(false);
            window.location.assign(`https://www.tesco.com${path}`);
          }}
          onCheckoutClick={handleCheckoutClick}
        />
      </div>

      {checkoutPromptOpen && (
        <div className="tfs-modal-backdrop" onClick={() => setCheckoutPromptOpen(false)}>
          <div className="tfs-modal" style={{ width: 'min(580px, 94vw)' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <h3 className="tfs-panel-title" style={{ margin: 0 }}>Before You Checkout</h3>
              <button
                type="button"
                className="tfs-btn"
                disabled={dealsChecking}
                onClick={() => void handleCheckLiveDeals()}
              >
                {dealsChecking ? 'Checking…' : '🔍 Check Live Deals'}
              </button>
            </div>

            {cheaperAlternatives.length > 0 && (
              <div style={{ marginBottom: '12px' }}>
                <div style={{ fontWeight: 800, fontSize: '12.5px', color: '#166534', marginBottom: '6px' }}>
                  💰 Switch &amp; Save ({cheaperAlternatives.length} cheaper alternatives found)
                </div>
                <div style={{ maxHeight: '190px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {cheaperAlternatives.map((alt) => (
                    <div
                      key={alt.trolleyItemId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        padding: '6px 8px',
                        border: '1px solid #bbf7d0',
                        background: '#f0fdf4',
                        borderRadius: '6px',
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="tfs-prod-title">
                          {alt.trolleyItemTitle} → {alt.alternative.title}
                        </div>
                        <div style={{ fontSize: '11px', color: '#166534' }}>
                          £{alt.currentUnitPrice.toFixed(2)}/{alt.unitLabel} →{' '}
                          <strong>£{alt.altUnitPrice.toFixed(2)}/{alt.unitLabel}</strong> (−{alt.savingsPct}%
                          {alt.isClubcardDeal ? ' · Clubcard' : ''})
                        </div>
                      </div>
                      <button
                        type="button"
                        className="tfs-btn tfs-btn-primary"
                        style={{ background: '#15803d', borderColor: '#15803d' }}
                        onClick={() => handleSwapAlternative(alt)}
                      >
                        ⇄ Swap
                      </button>
                      <button
                        type="button"
                        className="tfs-btn"
                        onClick={() => handleSnoozeSwap(alt.trolleyItemId)}
                      >
                        Keep Mine
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {forgottenItems.length > 0 && (
              <div style={{ marginBottom: '14px' }}>
                <div style={{ fontWeight: 800, fontSize: '12.5px', color: '#92400e', marginBottom: '6px' }}>
                  📋 Did You Forget? ({forgottenItems.length})
                </div>
                <div style={{ maxHeight: '200px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {forgottenItems.map((sug) => (
                    <div
                      key={sug.productId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        padding: '6px 8px',
                        border: '1px solid #e2e8f0',
                        borderRadius: '6px',
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="tfs-prod-title">{sug.title}</div>
                        <div style={{ fontSize: '11px', color: '#92400e' }}>{sug.reason}</div>
                      </div>
                      <button
                        type="button"
                        className="tfs-btn tfs-btn-primary"
                        onClick={() => handleAddForgotten(sug)}
                      >
                        + Add {sug.suggestedQty - sug.currentQty}
                      </button>
                      <button
                        type="button"
                        className="tfs-btn"
                        onClick={() => handleSnoozeForgotten(sug.productId)}
                      >
                        Snooze
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                className="tfs-btn"
                onClick={() => setCheckoutPromptOpen(false)}
              >
                Keep Shopping
              </button>
              <button
                type="button"
                className="tfs-btn tfs-btn-accent"
                onClick={() => {
                  setCheckoutPromptOpen(false);
                  setIsOpen(false);
                  window.location.assign('https://www.tesco.com/groceries/en-GB/trolley');
                }}
              >
                Continue to Tesco Checkout ↗
              </button>
            </div>
          </div>
        </div>
      )}

      {listPickerProduct && (
        <div
          className="tfs-modal-backdrop"
          onClick={() => setListPickerProduct(null)}
        >
          <div className="tfs-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="tfs-panel-title">Add to Shopping List</h3>
            <div style={{ fontSize: '12.5px', color: '#475569', marginBottom: '10px' }}>
              {listPickerProduct.title}
            </div>

            {lists.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '12px' }}>
                {lists.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    className="tfs-btn"
                    style={{ justifyContent: 'space-between' }}
                    onClick={() => {
                      void handleAddToList(l.id, listPickerProduct);
                      setListPickerProduct(null);
                    }}
                  >
                    <span>{l.name}</span>
                    <span>{l.items.length} items</span>
                  </button>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', gap: '6px' }}>
              <input
                type="text"
                className="tfs-input-sm"
                style={{ flex: 1 }}
                placeholder="Or create new list..."
                value={newListInModal}
                onInput={(e) => setNewListInModal((e.target as HTMLInputElement).value)}
              />
              <button
                type="button"
                className="tfs-btn tfs-btn-primary"
                onClick={() => {
                  const trimmed = newListInModal.trim();
                  if (!trimmed) return;
                  void handleCreateList(trimmed, listPickerProduct);
                  setNewListInModal('');
                  setListPickerProduct(null);
                }}
              >
                Create &amp; Add
              </button>
            </div>
            <div style={{ marginTop: '10px', textAlign: 'right' }}>
              <button
                type="button"
                className="tfs-btn"
                onClick={() => setListPickerProduct(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="tfs-toast">{toast}</div>}
    </div>
  );
}
