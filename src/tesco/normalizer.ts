import type { OpRole, Product, TrolleyItem, TrolleyState } from '../types/domain';

type AnyObj = Record<string, unknown>;

function isRecord(v: unknown): v is AnyObj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | undefined {
  if (typeof v === 'string') {
    const t = v.trim();
    return t.length > 0 ? t : undefined;
  }
  if (typeof v === 'number' && Number.isFinite(v)) {
    return String(v);
  }
  return undefined;
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Parses GBP prices from numbers, "£1.75", "75p", or Tesco price objects.
 */
export function parsePrice(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) && val >= 0 ? roundMoney(val) : null;
  }
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/,/g, '');
    if (!cleaned) return null;
    const poundMatch = cleaned.match(/£\s*(\d+(?:\.\d{1,2})?)/);
    if (poundMatch) {
      return roundMoney(parseFloat(poundMatch[1]));
    }
    const penceMatch = cleaned.match(/^(\d+(?:\.\d+)?)\s*p\b/i);
    if (penceMatch) {
      return roundMoney(parseFloat(penceMatch[1]) / 100);
    }
    const numMatch = cleaned.match(/^(\d+(?:\.\d{1,2})?)$/);
    if (numMatch) {
      return roundMoney(parseFloat(numMatch[1]));
    }
    return null;
  }
  if (isRecord(val)) {
    const candidateKeys = ['actual', 'value', 'amount', 'price', 'unitPrice', 'regular', 'current'];
    for (const k of candidateKeys) {
      if (k in val) {
        const parsed = parsePrice(val[k]);
        if (parsed !== null) return parsed;
      }
    }
  }
  return null;
}

/**
 * Parses unit price & unit of measure from Tesco fields or strings like "£2.50/kg" or "35p/100g".
 */
export function parseUnitPrice(
  val: unknown,
  uom?: unknown
): { unitPrice: number | null; unitOfMeasure?: string } {
  const unitHint = str(uom);
  if (typeof val === 'number') {
    return {
      unitPrice: Number.isFinite(val) && val >= 0 ? roundMoney(val) : null,
      unitOfMeasure: unitHint,
    };
  }
  if (typeof val === 'string') {
    const s = val.trim();
    if (!s) return { unitPrice: null, unitOfMeasure: unitHint };
    const slashIdx = s.indexOf('/');
    if (slashIdx !== -1) {
      const pricePart = s.slice(0, slashIdx).trim();
      const uomPart = s.slice(slashIdx + 1).trim();
      return {
        unitPrice: parsePrice(pricePart),
        unitOfMeasure: unitHint ?? (uomPart || undefined),
      };
    }
    const eachMatch = s.match(/^([£\d.p\s]+?)\s+(each|per\s+\S.+)$/i);
    if (eachMatch) {
      return {
        unitPrice: parsePrice(eachMatch[1]),
        unitOfMeasure: unitHint ?? eachMatch[2].replace(/^per\s+/i, '').trim(),
      };
    }
    return { unitPrice: parsePrice(s), unitOfMeasure: unitHint };
  }
  if (isRecord(val)) {
    const parsed = parsePrice(val);
    const nestedUom = str(val.unitOfMeasure ?? val.uom ?? val.measure ?? val.unit);
    return { unitPrice: parsed, unitOfMeasure: unitHint ?? nestedUom };
  }
  return { unitPrice: null, unitOfMeasure: unitHint };
}

/**
 * Extracts Clubcard promotional price and offer text from Tesco promotions array.
 */
export function extractClubcardFromPromotions(promotions: unknown): {
  clubcardPrice: number | null;
  clubcardOfferText?: string;
} {
  if (!Array.isArray(promotions)) {
    return { clubcardPrice: null };
  }
  for (const promo of promotions) {
    if (!isRecord(promo)) continue;
    const offerText = str(promo.offerText ?? promo.description ?? promo.label ?? promo.name);
    const promoType = str(promo.promotionType ?? promo.type ?? promo.mechanic)?.toLowerCase() ?? '';
    const isClubcard =
      promo.isClubcard === true ||
      promo.clubcard === true ||
      promoType.includes('clubcard') ||
      (offerText !== undefined && /clubcard/i.test(offerText));

    if (!isClubcard) continue;

    let price: number | null = null;
    if (isRecord(promo.price)) {
      price = parsePrice(promo.price.afterDiscount ?? promo.price.clubcard ?? promo.price.actual);
    }
    if (price === null) {
      price = parsePrice(promo.clubcardPrice ?? promo.offerPrice ?? promo.priceValue);
    }
    if (price === null && offerText) {
      const ccMatch =
        offerText.match(/(£\s*\d+(?:\.\d{1,2})?)\s*clubcard/i) ??
        offerText.match(/(\d+(?:\.\d+)?\s*p)\s*clubcard/i) ??
        offerText.match(/clubcard[^£\d]*(£\s*\d+(?:\.\d{1,2})?|\d+(?:\.\d+)?\s*p)/i);
      if (ccMatch) {
        price = parsePrice(ccMatch[1]);
      }
    }
    return {
      clubcardPrice: price,
      clubcardOfferText: offerText,
    };
  }
  return { clubcardPrice: null };
}

function detectSponsored(node: AnyObj): boolean {
  if (node.isSponsored === true || node.sponsored === true) return true;
  if (str(node.adId) || str(node.adFormat) || str(node.sponsoredText)) return true;
  const mediaType = str(node.mediaType ?? node.listingType ?? node.typeName)?.toUpperCase();
  if (mediaType && mediaType.includes('SPONSOR')) return true;
  if (isRecord(node.ad) || isRecord(node.sponsoredAd)) return true;
  return false;
}

function pickImageUrl(node: AnyObj): string | undefined {
  const direct = str(node.defaultImageUrl ?? node.imageUrl ?? node.image ?? node.thumbnailUrl);
  if (direct) return direct;
  if (Array.isArray(node.images) && node.images.length > 0) {
    const first = node.images[0];
    if (typeof first === 'string') return first;
    if (isRecord(first)) return str(first.url ?? first.src ?? first.default);
  }
  if (isRecord(node.media)) {
    return str(node.media.defaultImage ?? node.media.url);
  }
  return undefined;
}

function looksLikeProduct(node: AnyObj): boolean {
  const title = str(node.title ?? node.name ?? node.productName ?? node.description);
  if (!title || title.length < 2) return false;
  const hasId = Boolean(str(node.tpnc) || str(node.tpnb) || str(node.id) || str(node.productId));
  if (!hasId) return false;
  const hasGrocerySignal =
    node.price !== undefined ||
    node.prices !== undefined ||
    node.unitPrice !== undefined ||
    node.tpnc !== undefined ||
    node.tpnb !== undefined ||
    node.defaultImageUrl !== undefined ||
    node.promotions !== undefined ||
    node.aisleName !== undefined ||
    node.superDepartmentName !== undefined;
  return hasGrocerySignal;
}

function toProduct(
  raw: AnyObj,
  now: number,
  context?: { isFavourites?: boolean; source?: string },
  rank?: number
): Product | null {
  const node: AnyObj = isRecord(raw.product) ? { ...raw, ...raw.product } : raw;
  const title = str(node.title ?? node.name ?? node.productName);
  const tpnc = str(node.tpnc ?? node.productId);
  const tpnb = str(node.tpnb);
  const id = tpnc ?? str(node.id) ?? tpnb;
  if (!title || !id) return null;

  const priceObj = isRecord(node.price) ? node.price : isRecord(node.prices) ? node.prices : null;
  const regularPrice =
    parsePrice(priceObj ? (priceObj.price ?? priceObj.actual ?? priceObj.regular ?? priceObj.value) : node.price) ??
    parsePrice(node.regularPrice ?? node.currentPrice);

  const unitRaw =
    priceObj?.unitPrice ?? node.unitPrice ?? node.unitPriceText ?? priceObj?.unit;
  const uomRaw =
    priceObj?.unitOfMeasure ?? node.unitOfMeasure ?? node.uom ?? node.measureType;
  const { unitPrice, unitOfMeasure } = parseUnitPrice(unitRaw, uomRaw);

  let clubcardPrice = parsePrice(
    node.clubcardPrice ?? priceObj?.clubcardPrice ?? priceObj?.clubcard
  );
  let clubcardOfferText = str(node.clubcardOfferText);

  if (clubcardPrice === null) {
    const fromPromos = extractClubcardFromPromotions(node.promotions ?? node.offers);
    clubcardPrice = fromPromos.clubcardPrice;
    clubcardOfferText = clubcardOfferText ?? fromPromos.clubcardOfferText;
  }

  const available =
    node.isForSale === false ||
    node.available === false ||
    node.inStock === false ||
    str(node.status)?.toLowerCase() === 'unavailable' ||
    str(node.status)?.toLowerCase() === 'outofstock'
      ? false
      : true;

  const slugId = tpnc ?? id;
  const rawUrl = str(node.productUrl ?? node.url ?? node.href);
  const productUrl = rawUrl
    ? rawUrl.startsWith('http')
      ? rawUrl
      : `https://www.tesco.com${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`
    : `https://www.tesco.com/groceries/en-GB/products/${slugId}`;

  return {
    id,
    tpnb,
    tpnc: tpnc ?? (id.length >= 6 ? id : undefined),
    title,
    brand: str(node.brandName ?? node.brand),
    price: regularPrice,
    clubcardPrice,
    clubcardOfferText,
    unitPrice,
    unitOfMeasure,
    imageUrl: pickImageUrl(node),
    productUrl,
    aisle: str(node.aisleName ?? node.aisle),
    department: str(node.superDepartmentName ?? node.departmentName ?? node.department),
    isSponsored: detectSponsored(raw) || detectSponsored(node),
    available,
    isFavourite: context?.isFavourites ? true : node.isFavourite === true ? true : undefined,
    favouriteRank: context?.isFavourites ? rank : undefined,
    lastSeenAt: now,
    source: context?.source,
  };
}

/**
 * Recursively walks arbitrary Tesco JSON payloads (GraphQL, Apollo, legacy REST)
 * and extracts normalized, deduplicated Product records.
 */
export function extractProductsFromPayload(
  payload: unknown,
  context?: { isFavourites?: boolean; source?: string }
): Product[] {
  const now = Date.now();
  const byId = new Map<string, Product>();
  const visited = new Set<unknown>();
  let rank = 0;

  function walk(node: unknown, depth: number) {
    if (depth > 18 || node === null || node === undefined) return;
    if (typeof node !== 'object') return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item, depth + 1);
      }
      return;
    }

    const obj = node as AnyObj;
    const nestedProduct = isRecord(obj.product) ? obj.product : null;
    const candidate = nestedProduct ? ({ ...obj, ...nestedProduct } as AnyObj) : obj;
    let extractedSelf = false;
    if (looksLikeProduct(candidate)) {
      rank += 1;
      const product = toProduct(obj, now, context, rank);
      if (product) {
        extractedSelf = true;
        const existing = byId.get(product.id);
        if (!existing) {
          byId.set(product.id, product);
        } else {
          byId.set(product.id, {
            ...existing,
            ...product,
            isSponsored: existing.isSponsored && product.isSponsored,
            price: product.price ?? existing.price,
            clubcardPrice: product.clubcardPrice ?? existing.clubcardPrice,
            unitPrice: product.unitPrice ?? existing.unitPrice,
            isFavourite: existing.isFavourite || product.isFavourite,
          });
        }
      }
    }

    for (const key of Object.keys(obj)) {
      // Skip giant query strings, metadata blobs, or the nested product we just merged with its wrapper
      if (
        key === 'query' ||
        key === 'extensions' ||
        key === '__typename' ||
        (extractedSelf && nestedProduct !== null && key === 'product')
      ) {
        continue;
      }
      walk(obj[key], depth + 1);
    }
  }

  walk(payload, 0);
  return Array.from(byId.values());
}

/**
 * Computes totals for a map of trolley items.
 */
export function computeTrolleyTotals(items: Record<string, TrolleyItem>, syncedAt: number | null): TrolleyState {
  let subtotal = 0;
  let clubcardSavings = 0;
  let totalCount = 0;

  for (const item of Object.values(items)) {
    if (item.qty <= 0) continue;
    totalCount += item.qty;
    const reg = item.price ?? item.clubcardPrice ?? 0;
    const eff = item.clubcardPrice ?? item.price ?? 0;
    subtotal += eff * item.qty;
    if (item.price !== null && item.clubcardPrice !== null && item.price > item.clubcardPrice) {
      clubcardSavings += (reg - eff) * item.qty;
    }
  }

  return {
    items,
    subtotal: roundMoney(subtotal),
    clubcardSavings: roundMoney(clubcardSavings),
    totalCount,
    syncedAt,
  };
}

/**
 * Extracts basket/trolley state from Tesco GraphQL or REST responses.
 */
export function extractTrolleyFromPayload(payload: unknown): TrolleyState | null {
  const visited = new Set<unknown>();
  const now = Date.now();
  let foundBasketNode: AnyObj | null = null;

  function findBasket(node: unknown, depth: number) {
    if (depth > 14 || foundBasketNode || !node || typeof node !== 'object') return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (const item of node) findBasket(item, depth + 1);
      return;
    }

    const obj = node as AnyObj;
    const basketCandidate = obj.basket ?? obj.trolley ?? obj.cart;
    if (isRecord(basketCandidate) && Array.isArray(basketCandidate.items)) {
      foundBasketNode = basketCandidate;
      return;
    }

    if (
      Array.isArray(obj.items) &&
      (obj.totalPrice !== undefined ||
        obj.basketId !== undefined ||
        obj.trolleyId !== undefined ||
        obj.items.some((it) => isRecord(it) && (it.quantity !== undefined || it.qty !== undefined)))
    ) {
      foundBasketNode = obj;
      return;
    }

    for (const key of Object.keys(obj)) {
      if (key === 'query' || key === 'extensions') continue;
      findBasket(obj[key], depth + 1);
    }
  }

  findBasket(payload, 0);
  if (!foundBasketNode) return null;

  const basket = foundBasketNode as AnyObj;
  const rawItems = Array.isArray(basket.items) ? basket.items : [];
  const items: Record<string, TrolleyItem> = {};

  for (const entry of rawItems) {
    if (!isRecord(entry)) continue;
    const qtyRaw = entry.quantity ?? entry.qty ?? entry.count;
    const qty = typeof qtyRaw === 'number' ? qtyRaw : Number(qtyRaw);
    if (!Number.isFinite(qty) || qty <= 0) continue;

    const prodNode = isRecord(entry.product) ? entry.product : entry;
    const product = toProduct(prodNode, now);
    const id = product?.id ?? str(entry.productId ?? entry.tpnc ?? entry.id ?? entry.tpnb);
    if (!id) continue;

    const price = product?.price ?? parsePrice(entry.price ?? entry.cost);
    const clubcardPrice = product?.clubcardPrice ?? parsePrice(entry.clubcardPrice);
    const title = product?.title ?? str(entry.title ?? entry.name) ?? `Item ${id}`;

    items[id] = {
      productId: id,
      tpnb: product?.tpnb ?? str(entry.tpnb),
      tpnc: product?.tpnc ?? str(entry.tpnc) ?? id,
      qty,
      title,
      price,
      clubcardPrice,
      imageUrl: product?.imageUrl ?? pickImageUrl(entry),
      unitPrice: product?.unitPrice,
      unitOfMeasure: product?.unitOfMeasure,
    };
  }

  return computeTrolleyTotals(items, now);
}

/**
 * Classifies an intercepted Tesco API call into a semantic role for replay.
 */
export function classifyOperation(
  url: string,
  method: string,
  bodyText?: string,
  responseData?: unknown
): { role: OpRole; operationName?: string } {
  const lowerUrl = url.toLowerCase();
  let operationName: string | undefined;

  if (bodyText) {
    try {
      const parsed = JSON.parse(bodyText);
      const first = Array.isArray(parsed) ? parsed[0] : parsed;
      if (isRecord(first) && typeof first.operationName === 'string') {
        operationName = first.operationName;
      }
    } catch {
      // non-JSON body
    }
  }

  const combined = `${lowerUrl} ${(operationName ?? '').toLowerCase()} ${(bodyText ?? '').toLowerCase()}`;

  const isMutation =
    method.toUpperCase() !== 'GET' &&
    (/(add|update|change|remove|delete|mutate|set)(?:.*)(basket|trolley|cart|item)/i.test(combined) ||
      /(basket|trolley|cart).*(add|update|change|remove|quantity|newvalue)/i.test(combined) ||
      combined.includes('updatebasket') ||
      combined.includes('addtobasket') ||
      combined.includes('changequantity'));

  if (isMutation) {
    return { role: 'basket_mutate', operationName };
  }

  if (
    /(get|fetch|load|view)?(basket|trolley|cart)/i.test(operationName ?? '') ||
    /\/(basket|trolley|cart)\b/.test(lowerUrl) ||
    (responseData !== undefined && extractTrolleyFromPayload(responseData) !== null && !/search/i.test(combined))
  ) {
    return { role: 'basket_get', operationName };
  }

  if (/(favou?rite|usual|buy.?list|my.?list)/i.test(combined)) {
    return { role: 'favourites', operationName };
  }

  if (/(search|productlist|category|browse|taxonomy)/i.test(combined)) {
    return { role: 'search', operationName };
  }

  return { role: 'unknown', operationName };
}

/**
 * Extracts products & trolley from Tesco HTML documents (__NEXT_DATA__, embedded JSON, or DOM cards).
 */
export function extractFromHtmlDocument(
  html: string,
  context?: { isFavourites?: boolean; source?: string }
): { products: Product[]; trolley: TrolleyState | null } {
  const productsMap = new Map<string, Product>();
  let trolley: TrolleyState | null = null;

  const mergeProducts = (list: Product[]) => {
    for (const p of list) {
      if (!productsMap.has(p.id)) {
        productsMap.set(p.id, p);
      }
    }
  };

  // 1. Parse embedded JSON scripts (__NEXT_DATA__, application/json, etc.)
  const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(html)) !== null) {
    const attrs = match[1];
    const content = match[2].trim();
    if (!content) continue;
    const isJsonCandidate =
      /id\s*=\s*["']__NEXT_DATA__["']/i.test(attrs) ||
      /type\s*=\s*["']application\/json["']/i.test(attrs) ||
      content.startsWith('{') ||
      content.startsWith('[');
    if (!isJsonCandidate) continue;

    try {
      const parsed = JSON.parse(content);
      mergeProducts(extractProductsFromPayload(parsed, context));
      if (!trolley) {
        trolley = extractTrolleyFromPayload(parsed);
      }
    } catch {
      // Ignore non-JSON scripts
    }
  }

  // 2. Fallback: extract product links & titles directly from HTML anchor/tile patterns if JSON had nothing
  if (productsMap.size === 0 && typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const now = Date.now();
      const anchors = doc.querySelectorAll('a[href*="/groceries/en-GB/products/"]');
      anchors.forEach((a, idx) => {
        const href = a.getAttribute('href') ?? '';
        const idMatch = href.match(/\/products\/(\d+)/);
        if (!idMatch) return;
        const id = idMatch[1];
        const card = a.closest('li, article, [data-auto="product-tile"], .product-list--list-item') ?? a.parentElement;
        const cardText = card?.textContent ?? a.textContent ?? '';
        const title = (a.textContent ?? '').trim() || card?.querySelector('h2, h3, [data-auto="product-tile--title"]')?.textContent?.trim() || '';
        if (!title) return;

        const priceMatches = cardText.match(/£\s*\d+(?:\.\d{1,2})?/g) ?? [];
        const price = priceMatches[0] ? parsePrice(priceMatches[0]) : null;
        const unitMatch = cardText.match(/(?:£\s*\d+(?:\.\d{1,2})?|\d+(?:\.\d+)?\s*p)\s*\/\s*[a-zA-Z0-9]+/);
        const { unitPrice, unitOfMeasure } = parseUnitPrice(unitMatch?.[0]);
        const ccMatch = cardText.match(/(£\s*\d+(?:\.\d{1,2})?|\d+(?:\.\d+)?\s*p)\s*clubcard/i);
        const clubcardPrice = ccMatch ? parsePrice(ccMatch[1]) : null;
        const img = card?.querySelector('img')?.getAttribute('src') ?? undefined;

        if (!productsMap.has(id)) {
          productsMap.set(id, {
            id,
            tpnc: id,
            title,
            price,
            clubcardPrice,
            unitPrice,
            unitOfMeasure,
            imageUrl: img,
            productUrl: href.startsWith('http') ? href : `https://www.tesco.com${href}`,
            isSponsored: /sponsored/i.test(cardText),
            available: !/out of stock|currently unavailable/i.test(cardText),
            isFavourite: context?.isFavourites ? true : undefined,
            favouriteRank: context?.isFavourites ? idx + 1 : undefined,
            lastSeenAt: now,
            source: context?.source ?? 'html',
          });
        }
      });
    } catch {
      // Ignore DOMParser issues
    }
  }

  return {
    products: Array.from(productsMap.values()),
    trolley,
  };
}
