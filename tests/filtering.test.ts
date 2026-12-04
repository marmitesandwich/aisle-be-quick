import { describe, expect, it } from 'vitest';
import { ShimDatabase } from '../src/storage/db';
import { filterAndSortProducts } from '../src/storage/filtering';
import type { ItemMeta, PricePoint, Product } from '../src/types/domain';

const sampleProducts: Product[] = [
  {
    id: '1',
    title: 'Sponsored Expensive Cheese',
    price: 4.5,
    clubcardPrice: null,
    unitPrice: 22.5,
    unitOfMeasure: 'kg',
    isSponsored: true,
    available: true,
    lastSeenAt: 1000,
  },
  {
    id: '2',
    title: 'Tesco Mature Cheddar 400g',
    aisle: 'Cheese',
    price: 3.2,
    clubcardPrice: 2.5,
    unitPrice: 6.25,
    unitOfMeasure: 'kg',
    isSponsored: false,
    available: true,
    lastSeenAt: 1000,
  },
  {
    id: '3',
    title: 'Tesco Value Cheddar 900g',
    aisle: 'Cheese',
    price: 4.95,
    clubcardPrice: null,
    unitPrice: 5.5,
    unitOfMeasure: 'kg',
    isSponsored: false,
    available: true,
    lastSeenAt: 1000,
  },
  {
    id: '4',
    title: 'Artisan Brie (No Unit Price)',
    aisle: 'Cheese',
    price: 2.8,
    clubcardPrice: null,
    unitPrice: null,
    isSponsored: false,
    available: false,
    lastSeenAt: 1000,
  },
];

describe('product filtering and sorting', () => {
  it('hides sponsored and hidden items and sorts by unit price asc with nulls last', () => {
    const metaMap = new Map<string, ItemMeta>([
      ['3', { productId: '3', note: 'good for toasties', hidden: false, tags: [], updatedAt: 1 }],
    ]);

    const res = filterAndSortProducts(sampleProducts, {
      hideSponsored: true,
      hideHiddenItems: true,
      sort: 'unit_price_asc',
      itemMetaMap: metaMap,
    });

    expect(res.map((p) => p.id)).toEqual(['3', '2', '4']);
  });

  it('filters by multi-token query across title and personal note', () => {
    const metaMap = new Map<string, ItemMeta>([
      ['3', { productId: '3', note: 'kids lunchbox', hidden: false, tags: [], updatedAt: 1 }],
    ]);

    const res = filterAndSortProducts(sampleProducts, {
      query: 'cheddar lunchbox',
      itemMetaMap: metaMap,
    });
    expect(res.map((p) => p.id)).toEqual(['3']);
  });

  it('excludes hidden items when hideHiddenItems is true and sorts by price drop', () => {
    const metaMap = new Map<string, ItemMeta>([
      ['4', { productId: '4', note: '', hidden: true, tags: [], updatedAt: 1 }],
    ]);
    const historyMap = new Map<string, PricePoint[]>([
      [
        '2',
        [
          { productId: '2', price: 3.5, clubcardPrice: 3.0, unitPrice: 7.5, recordedAt: 100 },
          { productId: '2', price: 3.2, clubcardPrice: 2.5, unitPrice: 6.25, recordedAt: 200 },
        ],
      ],
    ]);

    const res = filterAndSortProducts(sampleProducts, {
      hideSponsored: true,
      hideHiddenItems: true,
      sort: 'price_drop',
      itemMetaMap: metaMap,
      priceHistoryMap: historyMap,
    });

    expect(res[0].id).toBe('2');
    expect(res[0].priceDelta).toBe(-0.5);
    expect(res.find((p) => p.id === '4')).toBeUndefined();
  });

  it('filters out marketplace items when hideMarketplace is true', () => {
    const withMp: Product[] = [
      ...sampleProducts,
      {
        id: '5',
        title: 'Marketplace Coffee Grinder',
        price: 29.99,
        clubcardPrice: null,
        unitPrice: null,
        isSponsored: false,
        isMarketplace: true,
        sellerName: 'Third Party Co',
        available: true,
        lastSeenAt: 1000,
      },
    ];

    const hidden = filterAndSortProducts(withMp, { hideMarketplace: true });
    expect(hidden.find((p) => p.id === '5')).toBeUndefined();

    const shown = filterAndSortProducts(withMp, { hideMarketplace: false });
    expect(shown.find((p) => p.id === '5')).toBeDefined();
  });

  it('hides legacy /media/marketplace/ items lacking explicit flag and preserves sticky isMarketplace in ShimDatabase', async () => {
    const legacyMp: Product = {
      id: '380057594',
      title: 'David Fischhoff Rose Bowl Graveside Ornament',
      price: 19.99,
      clubcardPrice: null,
      unitPrice: null,
      imageUrl: 'https://digitalcontent.api.tesco.com/v2/media/marketplace/5aab169f/img.jpeg',
      isSponsored: false,
      available: true,
      lastSeenAt: 1000,
    };

    expect(filterAndSortProducts([legacyMp], { hideMarketplace: true })).toHaveLength(0);
    const revealed = filterAndSortProducts([legacyMp], { hideMarketplace: false });
    expect(revealed).toHaveLength(1);
    expect(revealed[0].isMarketplace).toBe(true);

    const db = new ShimDatabase();
    await db.upsertProducts([{ ...legacyMp, isMarketplace: true, sellerName: 'Fischhoff' }]);
    // Later sparse payload claiming isMarketplace: false must NOT clear true
    const afterSparse = await db.upsertProducts([
      {
        id: '380057594',
        title: 'David Fischhoff Rose Bowl Graveside Ornament',
        price: 19.99,
        clubcardPrice: null,
        unitPrice: null,
        isSponsored: false,
        isMarketplace: false,
        available: true,
        lastSeenAt: 2000,
      },
    ]);
    const stored = afterSparse.products.find((p) => p.id === '380057594');
    expect(stored?.isMarketplace).toBe(true);
    expect(stored?.sellerName).toBe('Fischhoff');

    // Retroactive normalization via getAllProducts()
    await db.upsertProducts([
      {
        id: 'legacy-mp-2',
        title: 'Legacy Rose Bowl',
        price: 15.0,
        clubcardPrice: null,
        unitPrice: null,
        imageUrl: 'https://digitalcontent.api.tesco.com/v2/media/marketplace/xyz/bowl.jpg',
        isSponsored: false,
        isMarketplace: false,
        available: true,
        lastSeenAt: 2000,
      },
    ]);
    const all = await db.getAllProducts();
    expect(all.find((p) => p.id === 'legacy-mp-2')?.isMarketplace).toBe(true);
  });
});
