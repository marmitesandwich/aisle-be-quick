import type { Product, TrolleyState } from '../types/domain';
import {
  extractProductsFromPayload,
  extractTrolleyFromPayload,
  isMarketplaceUrl,
  parsePrice,
  parseUnitPrice,
} from './normalizer';

/**
 * Scrapes embedded page JSON (__NEXT_DATA__, redux state) and visible product tiles
 * from the active Tesco page DOM without network calls.
 */
export function scrapeCurrentPageDom(doc: Document, urlStr: string): {
  products: Product[];
  trolley: TrolleyState | null;
  isFavouritesPage: boolean;
} {
  const isFavouritesPage = /\/(favorites|favourites|buy-lists|my-list)/i.test(urlStr);
  const byId = new Map<string, Product>();
  let trolley: TrolleyState | null = null;

  const merge = (list: Product[]) => {
    for (const p of list) {
      if (!byId.has(p.id)) byId.set(p.id, p);
    }
  };

  // 1. Embedded JSON scripts (__NEXT_DATA__, Apollo, etc.)
  const scripts = doc.querySelectorAll('script#__NEXT_DATA__, script[type="application/json"]');
  scripts.forEach((script) => {
    const raw = script.textContent?.trim();
    if (!raw || (!raw.startsWith('{') && !raw.startsWith('['))) return;
    try {
      const parsed = JSON.parse(raw);
      merge(
        extractProductsFromPayload(parsed, {
          isFavourites: isFavouritesPage,
          source: 'page-json',
        })
      );
      if (!trolley) {
        trolley = extractTrolleyFromPayload(parsed);
      }
    } catch {
      // ignore invalid JSON scripts
    }
  });

  // 2. Visible DOM product tiles as fallback
  if (byId.size === 0) {
    const now = Date.now();
    const anchors = doc.querySelectorAll('a[href*="/groceries/en-GB/products/"]');
    anchors.forEach((a, idx) => {
      const href = a.getAttribute('href') ?? '';
      const idMatch = href.match(/\/products\/(\d+)/);
      if (!idMatch) return;
      const id = idMatch[1];
      if (byId.has(id)) return;

      const card =
        a.closest('li, article, [data-auto="product-tile"], .product-list--list-item') ??
        a.parentElement;
      const title =
        a.textContent?.trim() ||
        card?.querySelector('h2, h3, [data-auto="product-tile--title"]')?.textContent?.trim() ||
        '';
      if (!title || title.length < 3) return;

      const cardText = card?.textContent ?? '';
      const prices = cardText.match(/£\s*\d+(?:\.\d{1,2})?/g) ?? [];
      const price = prices[0] ? parsePrice(prices[0]) : null;
      const unitMatch = cardText.match(/(?:£\s*\d+(?:\.\d{1,2})?|\d+(?:\.\d+)?\s*p)\s*\/\s*[a-zA-Z0-9]+/);
      const { unitPrice, unitOfMeasure } = parseUnitPrice(unitMatch?.[0]);
      const ccMatch = cardText.match(/(£\s*\d+(?:\.\d{1,2})?|\d+(?:\.\d+)?\s*p)\s*clubcard/i);
      const clubcardPrice = ccMatch ? parsePrice(ccMatch[1]) : null;
      const img = card?.querySelector('img')?.getAttribute('src') ?? undefined;

      byId.set(id, {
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
        isFavourite: isFavouritesPage ? true : undefined,
        favouriteRank: isFavouritesPage ? idx + 1 : undefined,
        lastSeenAt: now,
        source: 'dom',
      });
    });
  }

  return {
    products: Array.from(byId.values()),
    trolley,
    isFavouritesPage,
  };
}
