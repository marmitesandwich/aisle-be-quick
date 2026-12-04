import { isMarketplaceProduct } from '../tesco/normalizer';
import type { CheaperAlternative, Product, TrolleyState } from '../types/domain';

export interface ProductCheaperHint {
  alternative: Product;
  currentUnitPrice: number;
  altUnitPrice: number;
  unitLabel: string;
  savingsPct: number;
  isClubcardDeal: boolean;
}

export interface NormalizedUnitPrice {
  value: number;
  family: string;
  label: string;
}

const BRAND_AND_STOP_WORDS = new Set([
  'the',
  'and',
  'with',
  'for',
  'from',
  'into',
  'per',
  'pack',
  'packs',
  'pints',
  'pint',
  'british',
  'fresh',
  'tesco',
  'finest',
  'everyday',
  'value',
  'stockwell',
  'eastmans',
  'mollys',
  'woodside',
  'farms',
  'creamfields',
  'growers',
  'harvest',
  'nightingale',
  'willow',
  'rosemary',
  'warburtons',
  'hovis',
  'kingsmill',
  'heinz',
  'kelloggs',
  'cathedral',
  'city',
  'pilgrims',
  'choice',
  'lurpak',
  'anchor',
  'flora',
  'clover',
  'alpro',
  'oatly',
  'muller',
  'yeo',
  'valley',
  'mccain',
  'birds',
  'eye',
  'yorkshire',
  'tetley',
  'nescafe',
  'kenco',
  'andrex',
  'cushelle',
  'persil',
  'ariel',
  'fairy',
  'finish',
  'colgate',
  'pampers',
]);

const RANGE_AND_MARKETING_WORDS = new Set([
  'gold',
  'silver',
  'reserve',
  'signature',
  'classic',
  'original',
  'premium',
  'luxury',
  'best',
  'selection',
  'collection',
  'deluxe',
  'special',
  'authentic',
  'artisan',
  'heritage',
  'farmhouse',
  'style',
  'essentials',
  'basics',
  'choice',
  'range',
  'finest',
  'extra',
  'super',
  'traditional',
  'vintage',
]);

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Normalizes unit prices across weight (kg), volume (litre), each, sheets, and wash families.
 */
export function normalizeUnitPrice(
  unitPrice: number | null | undefined,
  uom?: string
): NormalizedUnitPrice | null {
  if (unitPrice === null || unitPrice === undefined || !Number.isFinite(unitPrice) || unitPrice <= 0) {
    return null;
  }
  const raw = (uom ?? 'each').trim().toLowerCase();
  if (!raw) return { value: unitPrice, family: 'each', label: 'each' };

  const roundUnit = (n: number) => Math.round(n * 1000) / 1000;

  if (raw === 'kg' || raw === 'kilogram' || raw === 'kilo') {
    return { value: roundUnit(unitPrice), family: 'weight', label: 'kg' };
  }
  if (raw === '100g') {
    return { value: roundUnit(unitPrice * 10), family: 'weight', label: 'kg' };
  }
  if (raw === '10g') {
    return { value: roundUnit(unitPrice * 100), family: 'weight', label: 'kg' };
  }
  if (raw === 'g' || raw === 'gram') {
    return { value: roundUnit(unitPrice * 1000), family: 'weight', label: 'kg' };
  }

  if (raw === 'litre' || raw === 'ltr' || raw === 'l' || raw === 'lt') {
    return { value: roundUnit(unitPrice), family: 'volume', label: 'litre' };
  }
  if (raw === '100ml') {
    return { value: roundUnit(unitPrice * 10), family: 'volume', label: 'litre' };
  }
  if (raw === 'ml') {
    return { value: roundUnit(unitPrice * 1000), family: 'volume', label: 'litre' };
  }

  if (raw === 'each' || raw === 'ea' || raw === 'unit' || raw === 'item') {
    return { value: unitPrice, family: 'each', label: 'each' };
  }
  if (raw === '100sht' || raw === '100 sheets' || raw === '100 sheet' || raw === '100s') {
    return { value: unitPrice, family: 'sheets', label: '100sht' };
  }
  if (raw === 'wash' || raw === 'washes') {
    return { value: unitPrice, family: 'wash', label: 'wash' };
  }

  return { value: unitPrice, family: raw, label: raw };
}

/**
 * Computes effective unit price, scaling regular unitPrice by Clubcard discount ratio when applicable.
 */
export function computeEffectiveUnitPrice(p: {
  price: number | null;
  clubcardPrice: number | null;
  unitPrice?: number | null;
  unitOfMeasure?: string;
}): NormalizedUnitPrice | null {
  const base = normalizeUnitPrice(p.unitPrice, p.unitOfMeasure);
  if (!base) return null;

  if (
    p.price !== null &&
    p.clubcardPrice !== null &&
    p.price > 0 &&
    p.clubcardPrice > 0 &&
    p.clubcardPrice < p.price
  ) {
    const ratio = p.clubcardPrice / p.price;
    return {
      ...base,
      value: Math.round(base.value * ratio * 1000) / 1000,
    };
  }
  return base;
}

/**
 * Extracts brand-stripped, pack-size-stripped core product tokens (length >= 3).
 */
export function extractCoreTokens(title: string, brand?: string): string[] {
  const brandWords = new Set(
    (brand ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2)
  );

  const cleaned = title
    .toLowerCase()
    .replace(/\b\d+(?:\.\d+)?\s*(?:kg|g|ml|l|ltr|litre|litres|cl|pk|pack|pints|pint|oz|lb|x\d+)\b/g, ' ')
    .replace(/\bx\s*\d+\b/g, ' ')
    .replace(/[^a-z\s]/g, ' ');

  const out: string[] = [];
  const seen = new Set<string>();
  for (const tok of cleaned.split(/\s+/)) {
    if (tok.length < 3) continue;
    if (BRAND_AND_STOP_WORDS.has(tok) || brandWords.has(tok)) continue;
    if (!seen.has(tok)) {
      seen.add(tok);
      out.push(tok);
    }
  }
  return out;
}

export function deriveGenericQuery(
  title: string,
  brand?: string,
  catalog?: Product[],
  aisle?: string
): string {
  let effectiveTitle = title;
  const prepMatch = title.match(/^(.+?)\s+(?:in|with)\s+.+$/i);
  if (prepMatch && extractCoreTokens(prepMatch[1], brand).length >= 2) {
    effectiveTitle = prepMatch[1];
  }

  let tokens = extractCoreTokens(effectiveTitle, brand);
  const withoutMarketing = tokens.filter((t) => !RANGE_AND_MARKETING_WORDS.has(t));
  if (withoutMarketing.length >= 2) {
    tokens = withoutMarketing;
  }

  if (catalog && catalog.length > 0 && tokens.length >= 3) {
    const sameAislePool = aisle
      ? catalog.filter((p) => p.aisle === aisle)
      : [];
    const pool = sameAislePool.length >= 2 ? sameAislePool : catalog;
    const poolTitles = pool.map((p) => p.title.toLowerCase());
    const countMatches = (tok: string) => {
      let count = 0;
      for (const t of poolTitles) {
        if (t.includes(tok)) count += 1;
      }
      return count;
    };

    while (tokens.length > 2) {
      const firstCount = countMatches(tokens[0]);
      const restAllCommon = tokens.slice(1).every((t) => countMatches(t) >= 2);
      if (firstCount <= 1 && restAllCommon) {
        tokens = tokens.slice(1);
      } else {
        break;
      }
    }
  }

  return tokens.slice(-3).join(' ');
}

export function buildBroadenedQueries(
  title: string,
  brand?: string,
  catalog?: Product[],
  aisle?: string
): string[] {
  const initial = deriveGenericQuery(title, brand, catalog, aisle).trim();
  if (!initial) return [];
  const words = initial.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (q: string) => {
    const trimmed = q.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  };
  add(initial);
  for (let start = 1; start <= Math.max(0, words.length - 2); start += 1) {
    add(words.slice(start).join(' '));
  }
  return out;
}

export function matchesGenericQuery(
  productTitle: string,
  genericQuery: string,
  brand?: string,
  aisle?: string
): boolean {
  const tokens = genericQuery
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return false;
  const hay = `${productTitle} ${brand ?? ''} ${aisle ?? ''}`.toLowerCase();
  return tokens.every((t) => hay.includes(t));
}

/**
 * Finds the cheapest in-stock, non-hidden product matching a brand-agnostic generic query.
 */
export function findBestProductForGenericQuery(
  genericQuery: string,
  products: Product[],
  hiddenIds: Set<string>,
  hideMarketplace = true
): Product | null {
  const tokens = genericQuery
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return null;

  const eligible = products.filter((p) => {
    if (!p.available) return false;
    if (hiddenIds.has(p.id)) return false;
    if (hideMarketplace && isMarketplaceProduct(p)) return false;
    return true;
  });

  const exactMatches: Product[] = [];
  const nearMatches: Product[] = [];

  for (const p of eligible) {
    const hay = `${p.title} ${p.brand ?? ''} ${p.aisle ?? ''}`.toLowerCase();
    let hit = 0;
    for (const t of tokens) {
      if (hay.includes(t)) hit += 1;
    }
    if (hit === tokens.length) {
      exactMatches.push(p);
    } else if (tokens.length >= 2 && hit >= Math.ceil(tokens.length * 0.75)) {
      nearMatches.push(p);
    }
  }

  const pool = exactMatches.length > 0 ? exactMatches : nearMatches;
  if (pool.length === 0) return null;

  pool.sort((a, b) => {
    const ua = computeEffectiveUnitPrice(a)?.value ?? Number.POSITIVE_INFINITY;
    const ub = computeEffectiveUnitPrice(b)?.value ?? Number.POSITIVE_INFINITY;
    if (ua !== ub) return ua - ub;
    const pa = a.clubcardPrice ?? a.price ?? Number.POSITIVE_INFINITY;
    const pb = b.clubcardPrice ?? b.price ?? Number.POSITIVE_INFINITY;
    return pa - pb || a.title.localeCompare(b.title);
  });

  return pool[0];
}

/**
 * Finds the best cheaper per-unit alternative (including Clubcard deals) for a single product.
 */
export function findCheaperAlternativeForProduct(
  target: {
    id: string;
    title: string;
    brand?: string;
    aisle?: string;
    price: number | null;
    clubcardPrice: number | null;
    unitPrice?: number | null;
    unitOfMeasure?: string;
  },
  catalog: Product[],
  hiddenIds: Set<string>,
  hideMarketplace = true,
  opts?: { minSavingsPct?: number; excludeIds?: Set<string> }
): ProductCheaperHint | null {
  const minSavingsPct = opts?.minSavingsPct ?? 0.1;
  const currentNorm = computeEffectiveUnitPrice({
    price: target.price,
    clubcardPrice: target.clubcardPrice,
    unitPrice: target.unitPrice ?? null,
    unitOfMeasure: target.unitOfMeasure,
  });
  if (!currentNorm) return null;

  const currentTokens = extractCoreTokens(target.title, target.brand);
  if (currentTokens.length === 0) return null;
  const currentTokenSet = new Set(currentTokens);
  const currentAisle = target.aisle;

  let bestAlt: {
    product: Product;
    norm: NormalizedUnitPrice;
    savingsPct: number;
  } | null = null;

  for (const candidate of catalog) {
    if (candidate.id === target.id) continue;
    if (opts?.excludeIds?.has(candidate.id)) continue;
    if (!candidate.available) continue;
    if (hiddenIds.has(candidate.id)) continue;
    if (hideMarketplace && isMarketplaceProduct(candidate)) continue;

    if (currentAisle && candidate.aisle && currentAisle !== candidate.aisle) {
      continue;
    }

    const altNorm = computeEffectiveUnitPrice(candidate);
    if (!altNorm || altNorm.family !== currentNorm.family) continue;

    if (altNorm.value >= currentNorm.value * (1 - minSavingsPct)) continue;
    if (currentNorm.value - altNorm.value < 0.05) continue;

    const altTokens = extractCoreTokens(candidate.title, candidate.brand);
    if (altTokens.length === 0) continue;

    let shared = 0;
    for (const t of altTokens) {
      if (currentTokenSet.has(t)) shared += 1;
    }

    const minLen = Math.min(currentTokens.length, altTokens.length);
    const isCompatible =
      shared >= 2 ||
      (minLen === 1 && shared === 1 && Boolean(currentAisle && candidate.aisle === currentAisle));
    if (!isCompatible) continue;

    const savingsPct = Math.round(((currentNorm.value - altNorm.value) / currentNorm.value) * 100);
    if (!bestAlt || altNorm.value < bestAlt.norm.value) {
      bestAlt = { product: candidate, norm: altNorm, savingsPct };
    }
  }

  if (!bestAlt) return null;

  return {
    alternative: bestAlt.product,
    currentUnitPrice: roundMoney(currentNorm.value),
    altUnitPrice: roundMoney(bestAlt.norm.value),
    unitLabel: currentNorm.label,
    savingsPct: bestAlt.savingsPct,
    isClubcardDeal:
      bestAlt.product.clubcardPrice !== null &&
      bestAlt.product.price !== null &&
      bestAlt.product.clubcardPrice < bestAlt.product.price,
  };
}

/**
 * Computes a map of productId -> cheaper alternative hint for a list of target products.
 */
export function findCheaperAlternativesMap(
  targets: Product[],
  catalog: Product[],
  hiddenIds: Set<string>,
  hideMarketplace = true
): Map<string, ProductCheaperHint> {
  const map = new Map<string, ProductCheaperHint>();
  for (const t of targets) {
    const hint = findCheaperAlternativeForProduct(t, catalog, hiddenIds, hideMarketplace);
    if (hint) {
      map.set(t.id, hint);
    }
  }
  return map;
}

/**
 * Flags cheaper per-unit alternatives (including Clubcard deals) for items currently in the trolley.
 */
export function findCheaperAlternativesForTrolley(opts: {
  trolley: TrolleyState;
  products: Product[];
  hiddenIds: Set<string>;
  snoozedSwaps?: Record<string, number>;
  hideMarketplace?: boolean;
  minSavingsPct?: number;
  now?: number;
}): CheaperAlternative[] {
  const now = opts.now ?? Date.now();
  const minSavingsPct = opts.minSavingsPct ?? 0.1;
  const hideMarketplace = opts.hideMarketplace ?? true;
  const byId = new Map(opts.products.map((p) => [p.id, p]));
  const inTrolleyIds = new Set(
    Object.values(opts.trolley.items)
      .filter((i) => i.qty > 0)
      .map((i) => i.productId)
  );
  const results: CheaperAlternative[] = [];

  for (const item of Object.values(opts.trolley.items)) {
    if (item.qty <= 0) continue;
    if ((opts.snoozedSwaps?.[item.productId] ?? 0) > now) continue;

    const trolleyProd = byId.get(item.productId);
    const hint = findCheaperAlternativeForProduct(
      {
        id: item.productId,
        title: item.title,
        brand: trolleyProd?.brand,
        aisle: trolleyProd?.aisle,
        price: item.price ?? trolleyProd?.price ?? null,
        clubcardPrice: item.clubcardPrice ?? trolleyProd?.clubcardPrice ?? null,
        unitPrice: item.unitPrice ?? trolleyProd?.unitPrice ?? null,
        unitOfMeasure: item.unitOfMeasure ?? trolleyProd?.unitOfMeasure,
      },
      opts.products,
      opts.hiddenIds,
      hideMarketplace,
      { minSavingsPct, excludeIds: inTrolleyIds }
    );
    if (!hint) continue;

    const currentEff =
      item.clubcardPrice ?? item.price ?? trolleyProd?.clubcardPrice ?? trolleyProd?.price ?? null;
    const altEff = hint.alternative.clubcardPrice ?? hint.alternative.price;
    const estSavingsPerPack =
      currentEff !== null && altEff !== null && currentEff > altEff
        ? roundMoney(currentEff - altEff)
        : null;

    results.push({
      trolleyItemId: item.productId,
      trolleyItemTitle: item.title,
      currentQty: item.qty,
      currentUnitPrice: hint.currentUnitPrice,
      currentEffectivePrice: currentEff,
      unitLabel: hint.unitLabel,
      alternative: hint.alternative,
      altUnitPrice: hint.altUnitPrice,
      altEffectivePrice: altEff,
      savingsPct: hint.savingsPct,
      estSavingsPerPack,
      isClubcardDeal: hint.isClubcardDeal,
    });
  }

  return results.sort((a, b) => b.savingsPct - a.savingsPct || a.trolleyItemTitle.localeCompare(b.trolleyItemTitle));
}
