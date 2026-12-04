import { describe, expect, it } from 'vitest';
import {
  buildAutoUsualsList,
  computeForgottenItems,
  parseQuickTextList,
  recordTrolleySnapshot,
} from '../src/storage/usuals';
import { EMPTY_SHOP_MEMORY, EMPTY_TROLLEY, type Product, type ShoppingList } from '../src/types/domain';

const DAY = 86_400_000;

const sampleProducts: Product[] = [
  {
    id: '101',
    title: 'Tesco Semi Skimmed Milk 2L',
    price: 1.5,
    clubcardPrice: null,
    unitPrice: 0.75,
    isSponsored: false,
    available: true,
    isFavourite: true,
    lastPurchasedAt: 100 * DAY - 9 * DAY,
    lastSeenAt: 100 * DAY,
  },
  {
    id: '102',
    title: 'Warburtons Sliced Bread 800g',
    price: 1.4,
    clubcardPrice: 1.1,
    unitPrice: 1.38,
    isSponsored: false,
    available: true,
    isFavourite: true,
    lastPurchasedAt: 100 * DAY - 2 * DAY,
    lastSeenAt: 100 * DAY,
  },
  {
    id: '103',
    title: 'Tesco Free Range Eggs 6 Pack',
    price: 1.75,
    clubcardPrice: null,
    unitPrice: 0.29,
    isSponsored: false,
    available: true,
    lastSeenAt: 100 * DAY,
  },
];

describe('usuals, purchase history, and forgotten prompts', () => {
  it('records trolley snapshots idempotently within a day and computes intervals across days', () => {
    const trolley = {
      ...EMPTY_TROLLEY,
      items: {
        '101': {
          productId: '101',
          qty: 2,
          title: 'Tesco Semi Skimmed Milk 2L',
          price: 1.5,
          clubcardPrice: null,
        },
      },
      totalCount: 2,
    };

    const day1 = 10 * DAY;
    const mem1 = recordTrolleySnapshot(EMPTY_SHOP_MEMORY, trolley, day1);
    expect(mem1.stats['101']).toMatchObject({ timesBought: 1, typicalQty: 2 });

    // Same day snapshot should not double increment timesBought
    const mem1Again = recordTrolleySnapshot(mem1, trolley, day1 + 3600_000);
    expect(mem1Again.stats['101'].timesBought).toBe(1);

    // 7 days later should record a 7d interval
    const mem2 = recordTrolleySnapshot(mem1Again, trolley, day1 + 7 * DAY);
    expect(mem2.stats['101'].timesBought).toBe(2);
    expect(mem2.stats['101'].intervalsDays).toEqual([7]);
  });

  it('auto-builds Auto-Usuals list ranked by purchase stats & favourites and preserves existing qtys', () => {
    const memory = {
      ...EMPTY_SHOP_MEMORY,
      stats: {
        '103': {
          productId: '103',
          title: 'Tesco Free Range Eggs 6 Pack',
          timesBought: 4,
          lastBoughtAt: 99 * DAY,
          typicalQty: 2,
          intervalsDays: [7, 7],
        },
      },
    };
    const existingList: ShoppingList = {
      id: 'auto-usuals',
      name: 'Auto-Usuals',
      items: [{ productId: '101', qty: 3, fallbackTitle: 'Milk' }],
      isRecurring: true,
      cadenceDays: 7,
      createdAt: 1,
      updatedAt: 1,
    };

    const built = buildAutoUsualsList(sampleProducts, memory, EMPTY_TROLLEY, existingList, 35, 100 * DAY);
    expect(built.isRecurring).toBe(true);
    expect(built.items[0].productId).toBe('103');
    expect(built.items[0].qty).toBe(2);
    const milkItem = built.items.find((i) => i.productId === '101');
    expect(milkItem?.qty).toBe(3);
  });

  it('computes forgotten items prioritizing recurring lists over overdue usuals and respecting snooze/hidden', () => {
    const now = 100 * DAY;
    const lists: ShoppingList[] = [
      {
        id: 'weekly',
        name: 'Weekly Essentials',
        isRecurring: true,
        cadenceDays: 7,
        items: [
          { productId: '102', qty: 2, fallbackTitle: 'Warburtons Sliced Bread 800g' },
          { productId: '103', qty: 1, fallbackTitle: 'Tesco Free Range Eggs 6 Pack' },
        ],
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const memory = {
      ...EMPTY_SHOP_MEMORY,
      snoozedUntil: { '103': now + 5 * DAY },
    };

    const suggestions = computeForgottenItems({
      lists,
      products: sampleProducts,
      memory,
      trolley: EMPTY_TROLLEY,
      hiddenIds: new Set(),
      now,
    });

    expect(suggestions.map((s) => s.productId)).toEqual(['102', '101']);
    expect(suggestions[0].reason).toBe('Missing from Weekly Essentials');
    expect(suggestions[1].reason).toBe('Last bought 9d ago');
  });

  it('parses quick text lists with quantities and prefers favourite matches', () => {
    const parsed = parseQuickTextList('2x semi skimmed milk\neggs x 3\n- sliced bread', sampleProducts);
    expect(parsed[0]).toMatchObject({ qty: 2 });
    expect(parsed[0].match?.id).toBe('101');
    expect(parsed[1]).toMatchObject({ qty: 3 });
    expect(parsed[1].match?.id).toBe('103');
    expect(parsed[2]).toMatchObject({ qty: 1 });
    expect(parsed[2].match?.id).toBe('102');
  });

  it('satisfies flexible generic recurring items with any matching brand in trolley and suggests cheapest otherwise', () => {
    const now = 100 * DAY;
    const breadCatalog: Product[] = [
      ...sampleProducts,
      {
        id: '104',
        title: 'Hovis Soft Sliced Bread 800g',
        price: 0.76,
        clubcardPrice: null,
        unitPrice: 0.95,
        unitOfMeasure: 'kg',
        isSponsored: false,
        available: true,
        lastSeenAt: now,
      },
    ];

    const flexList: ShoppingList[] = [
      {
        id: 'flex',
        name: 'Staples',
        isRecurring: true,
        cadenceDays: 7,
        items: [
          {
            productId: 'generic:sliced bread',
            qty: 1,
            fallbackTitle: 'sliced bread',
            genericQuery: 'sliced bread',
            pickCheapest: true,
          },
        ],
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    // When trolley is empty, suggests the cheapest match (104 Hovis @ £1.00)
    const missing = computeForgottenItems({
      lists: flexList,
      products: breadCatalog,
      memory: EMPTY_SHOP_MEMORY,
      trolley: EMPTY_TROLLEY,
      hiddenIds: new Set(),
      now,
    });
    const staplesSug = missing.find((s) => s.reason.includes('Staples'));
    expect(staplesSug).toMatchObject({
      productId: '104',
      reason: 'Missing from Staples (cheapest this week)',
    });

    // When trolley has Warburtons (102), generic "sliced bread" is satisfied!
    const trolleyWithWarburtons = {
      ...EMPTY_TROLLEY,
      items: {
        '102': {
          productId: '102',
          qty: 1,
          title: 'Warburtons Sliced Bread 800g',
          price: 1.4,
          clubcardPrice: 1.1,
        },
      },
      totalCount: 1,
    };
    const satisfied = computeForgottenItems({
      lists: flexList,
      products: breadCatalog,
      memory: EMPTY_SHOP_MEMORY,
      trolley: trolleyWithWarburtons,
      hiddenIds: new Set(),
      now,
    });
    expect(satisfied.find((s) => s.reason.includes('Staples'))).toBeUndefined();
  });
});
