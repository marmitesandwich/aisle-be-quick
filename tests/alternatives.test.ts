import { describe, expect, it } from 'vitest';
import {
  buildBroadenedQueries,
  computeEffectiveUnitPrice,
  deriveGenericQuery,
  extractCoreTokens,
  findBestProductForGenericQuery,
  findCheaperAlternativeForProduct,
  findCheaperAlternativesForTrolley,
  findCheaperAlternativesMap,
  normalizeUnitPrice,
} from '../src/storage/alternatives';
import { EMPTY_TROLLEY, type Product, type TrolleyState } from '../src/types/domain';

describe('alternatives & flexible matching engine', () => {
  it('normalizes 100g/kg and 100ml/litre unit prices and scales by Clubcard ratio', () => {
    expect(normalizeUnitPrice(0.45, '100g')).toEqual({
      value: 4.5,
      family: 'weight',
      label: 'kg',
    });
    expect(normalizeUnitPrice(0.18, '100ml')).toEqual({
      value: 1.8,
      family: 'volume',
      label: 'litre',
    });

    const ccNorm = computeEffectiveUnitPrice({
      price: 4.0,
      clubcardPrice: 2.0,
      unitPrice: 1.0,
      unitOfMeasure: '100g',
    });
    expect(ccNorm).toEqual({
      value: 5.0,
      family: 'weight',
      label: 'kg',
    });
  });

  it('strips brands and pack sizes to derive generic core tokens', () => {
    expect(extractCoreTokens('Warburtons Toastie Thick Sliced White Bread 800g', 'Warburtons')).toEqual([
      'toastie',
      'thick',
      'sliced',
      'white',
      'bread',
    ]);
    expect(deriveGenericQuery('Tesco British Semi Skimmed Milk 2.272L', 'Tesco')).toBe(
      'semi skimmed milk'
    );
  });

  it('picks the cheapest in-stock non-marketplace product for a generic query', () => {
    const products: Product[] = [
      {
        id: '1',
        title: 'Warburtons Sliced White Bread 800g',
        price: 1.45,
        clubcardPrice: null,
        unitPrice: 1.81,
        unitOfMeasure: 'kg',
        isSponsored: false,
        available: true,
        lastSeenAt: 1,
      },
      {
        id: '2',
        title: 'Hovis Soft White Sliced Bread 800g',
        price: 1.4,
        clubcardPrice: 0.95,
        unitPrice: 1.75,
        unitOfMeasure: 'kg',
        isSponsored: false,
        available: true,
        lastSeenAt: 1,
      },
      {
        id: '3',
        title: 'Marketplace Artisan Sliced White Bread 800g',
        price: 0.5,
        clubcardPrice: null,
        unitPrice: 0.63,
        unitOfMeasure: 'kg',
        isSponsored: false,
        isMarketplace: true,
        available: true,
        lastSeenAt: 1,
      },
    ];

    const best = findBestProductForGenericQuery('sliced white bread', products, new Set(), true);
    expect(best?.id).toBe('2');
  });

  it('flags cheaper per-unit Clubcard/competing alternatives in the same aisle and skips cross-aisle or snoozed items', () => {
    const products: Product[] = [
      {
        id: 'b1',
        title: 'Cathedral City Mature Cheddar 350g',
        brand: 'Cathedral City',
        aisle: 'Cheese',
        price: 3.75,
        clubcardPrice: null,
        unitPrice: 1.07,
        unitOfMeasure: '100g',
        isSponsored: false,
        available: true,
        lastSeenAt: 1,
      },
      {
        id: 'b2',
        title: 'Pilgrims Choice Mature Cheddar 350g',
        brand: 'Pilgrims Choice',
        aisle: 'Cheese',
        price: 3.5,
        clubcardPrice: 2.25,
        unitPrice: 10.0,
        unitOfMeasure: 'kg',
        isSponsored: false,
        available: true,
        lastSeenAt: 1,
      },
      {
        id: 'b3',
        title: 'Mature Cheddar Crisps 150g',
        aisle: 'Crisps',
        price: 1.2,
        clubcardPrice: null,
        unitPrice: 0.8,
        unitOfMeasure: '100g',
        isSponsored: false,
        available: true,
        lastSeenAt: 1,
      },
    ];

    const trolley: TrolleyState = {
      ...EMPTY_TROLLEY,
      items: {
        b1: {
          productId: 'b1',
          qty: 1,
          title: 'Cathedral City Mature Cheddar 350g',
          price: 3.75,
          clubcardPrice: null,
          unitPrice: 1.07,
          unitOfMeasure: '100g',
        },
      },
      totalCount: 1,
    };

    const alts = findCheaperAlternativesForTrolley({
      trolley,
      products,
      hiddenIds: new Set(),
      now: 1000,
    });

    expect(alts).toHaveLength(1);
    expect(alts[0]).toMatchObject({
      trolleyItemId: 'b1',
      isClubcardDeal: true,
      unitLabel: 'kg',
      estSavingsPerPack: 1.5,
    });
    expect(alts[0].alternative.id).toBe('b2');
    expect(alts[0].savingsPct).toBeGreaterThanOrEqual(35);

    const snoozed = findCheaperAlternativesForTrolley({
      trolley,
      products,
      hiddenIds: new Set(),
      snoozedSwaps: { b1: 5000 },
      now: 1000,
    });
    expect(snoozed).toHaveLength(0);
  });

  it('builds a cheaper alternatives map for search/list products while ignoring marketplace items when hidden', () => {
    const catalog: Product[] = [
      {
        id: 'c1',
        title: 'Cathedral City Mature Cheddar 350g',
        brand: 'Cathedral City',
        aisle: 'Cheese',
        price: 3.75,
        clubcardPrice: null,
        unitPrice: 10.71,
        unitOfMeasure: 'kg',
        isSponsored: false,
        available: true,
        lastSeenAt: 1,
      },
      {
        id: 'c2',
        title: 'Tesco Everyday Value Mature Cheddar 400g',
        brand: 'Tesco',
        aisle: 'Cheese',
        price: 2.2,
        clubcardPrice: null,
        unitPrice: 5.5,
        unitOfMeasure: 'kg',
        isSponsored: false,
        available: true,
        lastSeenAt: 1,
      },
      {
        id: 'c3',
        title: 'Marketplace Mature Cheddar 500g',
        aisle: 'Cheese',
        price: 1.0,
        clubcardPrice: null,
        unitPrice: 2.0,
        unitOfMeasure: 'kg',
        isSponsored: false,
        isMarketplace: true,
        available: true,
        lastSeenAt: 1,
      },
    ];

    expect(findCheaperAlternativeForProduct(catalog[0], catalog, new Set(), true)?.alternative.id).toBe('c2');
    const map = findCheaperAlternativesMap(catalog, catalog, new Set(), true);
    expect(map.get('c1')?.alternative.id).toBe('c2');
    expect(map.get('c1')?.savingsPct).toBe(49);
    expect(map.get('c2')).toBeUndefined();
  });

  it('strips unknown brands, marketing words, and sauces to broaden queries like Goosnargh Gold Double Gloucester', () => {
    expect(deriveGenericQuery('Goosnargh Gold Double Gloucester 200g', 'Goosnargh Gold')).toBe(
      'double gloucester'
    );

    const cheeseCatalog: Product[] = [
      {
        id: 'gg1',
        title: 'Goosnargh Gold Double Gloucester 200g',
        aisle: 'Cheese',
        price: 3.0,
        clubcardPrice: null,
        unitPrice: 15.0,
        unitOfMeasure: 'kg',
        isSponsored: false,
        available: true,
        lastSeenAt: 1,
      },
      {
        id: 'tdg1',
        title: 'Tesco Double Gloucester Cheese 250g',
        aisle: 'Cheese',
        price: 2.5,
        clubcardPrice: null,
        unitPrice: 10.0,
        unitOfMeasure: 'kg',
        isSponsored: false,
        available: true,
        lastSeenAt: 1,
      },
      {
        id: 'wdg1',
        title: 'Waitrose Style Double Gloucester 220g',
        aisle: 'Cheese',
        price: 2.4,
        clubcardPrice: null,
        unitPrice: 10.9,
        unitOfMeasure: 'kg',
        isSponsored: false,
        available: true,
        lastSeenAt: 1,
      },
    ];

    expect(
      deriveGenericQuery('Goosnargh Gold Double Gloucester 200g', undefined, cheeseCatalog, 'Cheese')
    ).toBe('double gloucester');

    expect(buildBroadenedQueries('Goosnargh Gold Double Gloucester 200g')).toEqual([
      'goosnargh double gloucester',
      'double gloucester',
    ]);

    expect(deriveGenericQuery('Heinz Baked Beans in Tomato Sauce 415g', 'Heinz')).toBe(
      'baked beans'
    );
    expect(deriveGenericQuery('Tesco British Semi Skimmed Milk 2.272L', 'Tesco')).toBe(
      'semi skimmed milk'
    );
  });
});
