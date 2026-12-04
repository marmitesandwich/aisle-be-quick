import type {
  OpRole,
  Product,
  TescoNativeList,
  TrolleyItem,
  TrolleyState,
} from '../types/domain';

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
    const offerText = str(
      promo.offerText ?? promo.headline ?? promo.description ?? promo.label ?? promo.name
    );
    const promoType = str(promo.promotionType ?? promo.type ?? promo.mechanic)?.toLowerCase() ?? '';
    const hasClubcardAttr =
      Array.isArray(promo.attributes) &&
      promo.attributes.some((a) => typeof a === 'string' && /clubcard/i.test(a));
    const isClubcard =
      promo.isClubcard === true ||
      promo.clubcard === true ||
      hasClubcardAttr ||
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

export function isMarketplaceUrl(url?: string): boolean {
  return Boolean(url && /\/(?:media\/)?marketplace\//i.test(url));
}

export function isMarketplaceProduct(
  p: Pick<Product, 'isMarketplace' | 'sellerName' | 'imageUrl' | 'productUrl'>
): boolean {
  return Boolean(
    p.isMarketplace || p.sellerName || isMarketplaceUrl(p.imageUrl) || isMarketplaceUrl(p.productUrl)
  );
}

function detectMarketplace(
  node: AnyObj,
  forceMarketplace?: boolean
): { isMarketplace: boolean; sellerName?: string } {
  const typename = str(node.__typename ?? node.typename);
  const lowerTypename = typename?.toLowerCase() ?? '';
  const productType = str(node.productType)?.toLowerCase() ?? '';

  let sellerObj: AnyObj | null = isRecord(node.seller) ? node.seller : null;
  const sellerResults =
    isRecord(node.sellers) && Array.isArray(node.sellers.results) ? node.sellers.results : [];

  if (!sellerObj && sellerResults.length > 0) {
    for (const res of sellerResults) {
      if (isRecord(res) && isRecord(res.seller)) {
        sellerObj = res.seller;
        break;
      }
    }
  }

  const sellerName = sellerObj
    ? str(sellerObj.name ?? sellerObj.partnerName ?? sellerObj.businessName)
    : undefined;
  const hasSeller = Boolean(sellerObj && (str(sellerObj.id) || sellerName));

  const hasProductDelivery = (val: unknown): boolean => {
    if (isRecord(val)) {
      return (
        str(val.__typename) === 'ProductDeliveryType' ||
        Boolean(str(val.deliveryType))
      );
    }
    if (Array.isArray(val)) {
      return val.some((entry) => hasProductDelivery(entry));
    }
    return false;
  };

  const hasMpSellerResults = sellerResults.some(
    (res) =>
      isRecord(res) &&
      (str(res.__typename)?.toLowerCase() === 'mpproduct' ||
        (isRecord(res.seller) &&
          Boolean(
            str(res.seller.id) ||
              str(res.seller.name ?? res.seller.partnerName ?? res.seller.businessName)
          )) ||
        hasProductDelivery(res.fulfilment) ||
        hasProductDelivery(res.bestDelivery))
  );

  const hasMpFulfilment =
    hasProductDelivery(node.fulfilment) ||
    hasProductDelivery(node.bestDelivery);

  const imgUrl = pickImageUrl(node);
  const rawProdUrl = str(node.productUrl ?? node.url ?? node.href);

  const isMarketplace =
    forceMarketplace === true ||
    lowerTypename === 'mpproduct' ||
    lowerTypename.includes('marketplace') ||
    productType.includes('marketplace') ||
    productType === 'mpproduct' ||
    hasSeller ||
    hasMpSellerResults ||
    hasMpFulfilment ||
    isMarketplaceUrl(imgUrl) ||
    isMarketplaceUrl(rawProdUrl);

  return { isMarketplace, sellerName };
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
    const defImg = node.media.defaultImage;
    if (isRecord(defImg)) {
      const nested = str(defImg.url ?? defImg.src);
      if (nested) return nested;
    }
    return str(defImg ?? node.media.url);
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
  context?: { isFavourites?: boolean; forceMarketplace?: boolean; source?: string },
  rank?: number
): Product | null {
  const node: AnyObj = isRecord(raw.product) ? { ...raw, ...raw.product } : raw;
  const title = str(node.title ?? node.name ?? node.productName);
  const tpnc = str(node.tpnc ?? node.productId);
  const tpnb = str(node.tpnb);
  const id = tpnc ?? str(node.id) ?? tpnb;
  if (!title || !id) return null;

  const mpSellerNode =
    isRecord(node.sellers) && Array.isArray(node.sellers.results) && isRecord(node.sellers.results[0])
      ? node.sellers.results[0]
      : null;
  const priceObj = isRecord(node.price)
    ? node.price
    : isRecord(node.prices)
      ? node.prices
      : mpSellerNode && isRecord(mpSellerNode.price)
        ? mpSellerNode.price
        : null;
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
    const fromPromos = extractClubcardFromPromotions(
      node.promotions ?? node.offers ?? mpSellerNode?.promotions
    );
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

  const lastPurchaseStr = str(
    (isRecord(node.additionalProductInfo) ? node.additionalProductInfo.lastPurchaseDate : undefined) ??
      node.lastPurchaseDate
  );
  let lastPurchasedAt: number | undefined;
  if (lastPurchaseStr) {
    const parsedTs = Date.parse(lastPurchaseStr);
    if (Number.isFinite(parsedTs)) {
      lastPurchasedAt = parsedTs;
    }
  }

  const mpRaw = detectMarketplace(raw, context?.forceMarketplace);
  const mpNode = detectMarketplace(node, context?.forceMarketplace);
  const isMarketplace = mpRaw.isMarketplace || mpNode.isMarketplace;
  const sellerName = mpNode.sellerName ?? mpRaw.sellerName;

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
    isMarketplace,
    sellerName,
    available,
    isFavourite: context?.isFavourites
      ? true
      : node.isInFavourites === true || node.isFavourite === true
        ? true
        : undefined,
    favouriteRank: context?.isFavourites ? rank : undefined,
    lastPurchasedAt,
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
  context?: { isFavourites?: boolean; forceMarketplace?: boolean; source?: string }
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
            isMarketplace: Boolean(existing.isMarketplace || product.isMarketplace),
            sellerName: product.sellerName ?? existing.sellerName,
            price: product.price ?? existing.price,
            clubcardPrice: product.clubcardPrice ?? existing.clubcardPrice,
            unitPrice: product.unitPrice ?? existing.unitPrice,
            isFavourite: existing.isFavourite || product.isFavourite,
          });
        }
      }
    }

    for (const key of Object.keys(obj)) {
      // Skip giant query strings, metadata blobs, substitutions, exploratory, or nested product/sellers/variations we already processed
      if (
        key === 'query' ||
        key === 'extensions' ||
        key === '__typename' ||
        key === 'substitutions' ||
        key === 'exploratory' ||
        (extractedSelf &&
          (key === 'sellers' ||
            key === 'variations' ||
            (nestedProduct !== null && key === 'product')))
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
    subtotal +=
      item.lineCost !== null && item.lineCost !== undefined
        ? item.lineCost
        : eff * item.qty;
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
  const candidates: AnyObj[] = [];

  function collectBaskets(node: unknown, depth: number) {
    if (depth > 16 || !node || typeof node !== 'object') return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (const item of node) collectBaskets(item, depth + 1);
      return;
    }

    const obj = node as AnyObj;
    const basketCandidate = obj.basket ?? obj.trolley ?? obj.cart;
    if (
      isRecord(basketCandidate) &&
      (Array.isArray(basketCandidate.splitView) || Array.isArray(basketCandidate.items))
    ) {
      candidates.push(basketCandidate);
    }

    if (
      Array.isArray(obj.splitView) &&
      obj.splitView.some((sv) => isRecord(sv) && Array.isArray(sv.items))
    ) {
      candidates.push(obj);
    } else if (
      Array.isArray(obj.items) &&
      (obj.totalPrice !== undefined ||
        obj.guidePrice !== undefined ||
        obj.basketId !== undefined ||
        obj.trolleyId !== undefined ||
        obj.items.some((it) => isRecord(it) && (it.quantity !== undefined || it.qty !== undefined)))
    ) {
      candidates.push(obj);
    }

    for (const key of Object.keys(obj)) {
      if (key === 'query' || key === 'extensions') continue;
      collectBaskets(obj[key], depth + 1);
    }
  }

  collectBaskets(payload, 0);
  if (candidates.length === 0) return null;

  function scoreBasketSource(source: AnyObj): {
    score: number;
    rawItems: unknown[];
    totalPrice: number | null;
    discountsTotal: number | null;
  } {
    const rawItems = Array.isArray(source.items) ? source.items : [];
    let score = rawItems.length;
    for (const entry of rawItems) {
      if (!isRecord(entry)) continue;
      const prod = isRecord(entry.product) ? entry.product : entry;
      if (str(prod.title ?? prod.name ?? prod.productName)) score += 10;
      if (parsePrice(isRecord(prod.price) ? prod.price.actual ?? prod.price.price : prod.price) !== null) {
        score += 5;
      }
    }
    const totalPrice = parsePrice(source.totalPrice ?? source.guidePrice);
    if (totalPrice !== null) score += 3;
    const discountsTotal = isRecord(source.discounts) ? parsePrice(source.discounts.total) : null;
    return { score, rawItems, totalPrice, discountsTotal };
  }

  let best: ReturnType<typeof scoreBasketSource> | null = null;
  for (const basket of candidates) {
    if (Array.isArray(basket.splitView)) {
      const splitItems: unknown[] = [];
      let splitTotalSum = 0;
      let hasSplitTotal = false;
      let splitDiscountSum = 0;
      let hasSplitDiscount = false;

      for (const sv of basket.splitView) {
        if (!isRecord(sv) || !Array.isArray(sv.items)) continue;
        splitItems.push(...sv.items);
        const svTotal = parsePrice(sv.totalPrice ?? sv.guidePrice);
        if (svTotal !== null) {
          splitTotalSum += svTotal;
          hasSplitTotal = true;
        }
        const svDisc = isRecord(sv.discounts) ? parsePrice(sv.discounts.total) : null;
        if (svDisc !== null) {
          splitDiscountSum += svDisc;
          hasSplitDiscount = true;
        }
      }

      if (splitItems.length > 0) {
        const basketTotal = parsePrice(basket.totalPrice ?? basket.guidePrice);
        const basketDisc = isRecord(basket.discounts) ? parsePrice(basket.discounts.total) : null;
        const scored = scoreBasketSource({
          items: splitItems,
          totalPrice: basketTotal ?? (hasSplitTotal ? roundMoney(splitTotalSum) : null),
          discounts: {
            total: basketDisc ?? (hasSplitDiscount ? roundMoney(splitDiscountSum) : null),
          },
        });
        if (!best || scored.score > best.score) best = scored;
      }
    }
    if (Array.isArray(basket.items)) {
      const scored = scoreBasketSource(basket);
      if (!best || scored.score > best.score) best = scored;
    }
  }

  if (!best) return null;

  const items: Record<string, TrolleyItem> = {};

  for (const entry of best.rawItems) {
    if (!isRecord(entry)) continue;
    const qtyRaw = entry.quantity ?? entry.qty ?? entry.count;
    const qty = typeof qtyRaw === 'number' ? qtyRaw : Number(qtyRaw);
    if (!Number.isFinite(qty) || qty <= 0) continue;

    const prodObj = isRecord(entry.product) ? entry.product : null;
    const product = prodObj ? toProduct(prodObj, now) : toProduct(entry, now);
    const id =
      (prodObj ? str(prodObj.tpnc ?? prodObj.id ?? prodObj.tpnb) : undefined) ??
      product?.id ??
      str(entry.productId ?? entry.tpnc ?? entry.id ?? entry.tpnb);
    if (!id) continue;

    const costTotal = parsePrice(entry.cost);
    const perItemFromCost = costTotal !== null ? roundMoney(costTotal / qty) : null;
    const price = product?.price ?? parsePrice(entry.price) ?? perItemFromCost;
    const clubcardPrice = product?.clubcardPrice ?? parsePrice(entry.clubcardPrice);
    const title = product?.title ?? str(entry.title ?? entry.name) ?? `Item ${id}`;

    items[id] = {
      productId: id,
      tpnb: product?.tpnb ?? str(prodObj?.tpnb ?? entry.tpnb),
      tpnc: product?.tpnc ?? str(prodObj?.tpnc ?? entry.tpnc) ?? id,
      qty,
      title,
      price,
      clubcardPrice,
      lineCost: costTotal,
      imageUrl: product?.imageUrl ?? pickImageUrl(prodObj ?? entry),
      unitPrice: product?.unitPrice,
      unitOfMeasure: product?.unitOfMeasure,
    };
  }

  const computed = computeTrolleyTotals(items, now);
  return {
    ...computed,
    subtotal: best.totalPrice ?? computed.subtotal,
    clubcardSavings: best.discountsTotal ?? computed.clubcardSavings,
    hasServerTotals: best.totalPrice !== null,
  };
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

  if (
    lowerUrl.includes('/groceries/discover') ||
    lowerUrl.includes('groceries-route=prefetch') ||
    lowerUrl.includes('/search/suggestion') ||
    /\.(js|css|svg|png|jpg|webp|woff2?)(\?|$)/i.test(lowerUrl)
  ) {
    return { role: 'unknown' };
  }

  let operationName: string | undefined;

  if (bodyText) {
    try {
      const parsed = JSON.parse(bodyText);
      const ops = (Array.isArray(parsed) ? parsed : [parsed]).filter(isRecord);
      if (ops.length > 0) {
        const firstOpName = str(ops[0].operationName);
        operationName = firstOpName;

        // 1. Basket mutation in batch (strictly check mutation keyword or mutation op name)
        for (const op of ops) {
          const opName = str(op.operationName) ?? '';
          const query = str(op.query) ?? '';
          const isGqlMutation =
            /^\s*mutation\b/i.test(query) ||
            /^(update|add|remove|delete|change|set|amend)/i.test(opName);
          if (isGqlMutation && /(basket|trolley|cart)/i.test(`${opName} ${query}`)) {
            return { role: 'basket_mutate', operationName: opName || firstOpName };
          }
        }

        // 2. Basket query (ignore sparse mfe-plp / mfe-digital-content GetBasket without title and Analytics*)
        for (const op of ops) {
          const opName = str(op.operationName) ?? '';
          const query = str(op.query) ?? '';
          if (/^analytics/i.test(opName)) continue;
          if (/^(get|fetch|load|view)?(basket|trolley|cart)/i.test(opName)) {
            const isRichBasket = !query || /\btitle\b/i.test(query);
            if (isRichBasket) {
              return { role: 'basket_get', operationName: opName };
            }
          }
        }

        // 3. Favourites / usuals query
        for (const op of ops) {
          const opName = str(op.operationName) ?? '';
          if (
            /favou?rite|usual|buy.?again|previously.?bought|my.?list/i.test(opName) ||
            (opName === 'GetCategoryProducts' &&
              isRecord(op.variables) &&
              op.variables.favourites === true)
          ) {
            return { role: 'favourites', operationName: opName };
          }
        }

        // 4. Search query (strictly search operations or explicit non-empty search term variables)
        for (const op of ops) {
          const opName = str(op.operationName) ?? '';
          const vars = isRecord(op.variables) ? op.variables : null;
          const hasSearchTerm =
            vars !== null &&
            Boolean(str(vars.query) ?? str(vars.searchTerm) ?? str(vars.keyword));
          if (/search/i.test(opName) || hasSearchTerm) {
            return { role: 'search', operationName: opName };
          }
        }

        // Valid GraphQL JSON that wasn't a search/favourites/basket op -> unknown (never fall through to loose bodyText regex)
        return { role: 'unknown', operationName: firstOpName };
      }
    } catch {
      // non-JSON body — fall through to REST/URL classification
    }
  }

  const combined = `${lowerUrl} ${(operationName ?? '').toLowerCase()} ${(bodyText ?? '').toLowerCase()}`;

  const isRestMutation =
    method.toUpperCase() !== 'GET' &&
    (/(add|update|change|remove|delete|mutate|set)(?:.*)(basket|trolley|cart|item)/i.test(combined) ||
      /(basket|trolley|cart).*(add|update|change|remove|quantity|newvalue)/i.test(combined) ||
      combined.includes('updatebasket') ||
      combined.includes('addtobasket') ||
      combined.includes('changequantity'));

  if (isRestMutation) {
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
  context?: { isFavourites?: boolean; forceMarketplace?: boolean; source?: string }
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
            isMarketplace:
              /marketplace|sold by|delivered by/i.test(cardText) ||
              isMarketplaceUrl(img) ||
              Boolean(card?.querySelector('[data-auto*="marketplace" i], [class*="marketplace" i]')),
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

/**
 * Extracts custom shopping lists from Tesco's GetCustomShoppingLists GraphQL payloads.
 */
export function extractTescoListsFromPayload(payload: unknown): TescoNativeList[] {
  const byId = new Map<string, TescoNativeList>();
  const visited = new Set<unknown>();

  function walk(node: unknown, depth: number) {
    if (depth > 12 || !node || typeof node !== 'object') return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }

    const obj = node as AnyObj;
    if (Array.isArray(obj.shoppingLists)) {
      for (const entry of obj.shoppingLists) {
        if (!isRecord(entry)) continue;
        const id = str(entry.id);
        const name = str(entry.name);
        if (!id || !name) continue;
        const productIds: string[] = [];
        if (Array.isArray(entry.items)) {
          for (const li of entry.items) {
            if (!isRecord(li)) continue;
            const nested = isRecord(li.item) ? li.item : null;
            const pid = str(nested?.tpnc ?? nested?.id ?? li.productId ?? li.id);
            if (pid && !productIds.includes(pid)) {
              productIds.push(pid);
            }
          }
        }
        const prev = byId.get(id);
        if (!prev || productIds.length >= prev.productIds.length) {
          byId.set(id, { id, name, productIds });
        }
      }
    }

    for (const key of Object.keys(obj)) {
      if (key === 'query' || key === 'extensions') continue;
      walk(obj[key], depth + 1);
    }
  }

  walk(payload, 0);
  return Array.from(byId.values());
}
