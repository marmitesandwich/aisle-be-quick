import { describe, expect, it } from 'vitest';
import { buildReplayedRequest, redactCapturedOp } from '../src/tesco/replay';
import type { CapturedOp } from '../src/types/domain';

describe('request replay', () => {
  it('replaces query and page variables in GraphQL search op', () => {
    const op: CapturedOp = {
      id: 'op-1',
      role: 'search',
      operationName: 'SearchProducts',
      url: 'https://xapi.tesco.com/graphql?query=old',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': 'stale-token',
      },
      bodyText: JSON.stringify({
        operationName: 'SearchProducts',
        variables: { query: 'bread', page: 1, count: 24 },
      }),
      status: 200,
      capturedAt: 1000,
      productCount: 24,
      trolleyCount: 0,
    };

    const req = buildReplayedRequest(
      op,
      { query: 'cheddar', page: 2, count: 48 },
      { 'x-csrf-token': 'fresh-token' }
    );

    expect(req).not.toBeNull();
    expect(req?.url).toContain('query=cheddar');
    expect(req?.headers['x-csrf-token']).toBe('fresh-token');
    expect(req?.headers['content-type']).toBe('application/json');
    const parsedBody = JSON.parse(req!.body!);
    expect(parsedBody.variables).toEqual({
      query: 'cheddar',
      page: 2,
      count: 48,
    });
  });

  it('replaces IDs and quantities inside batched GraphQL basket mutation', () => {
    const op: CapturedOp = {
      id: 'op-2',
      role: 'basket_mutate',
      operationName: 'UpdateBasketItem',
      url: 'https://xapi.tesco.com/graphql',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      bodyText: JSON.stringify([
        {
          operationName: 'UpdateBasketItem',
          variables: {
            items: [
              { id: '111', tpnc: '111', tpnb: '000111', newValue: 1, oldValue: 0 },
            ],
          },
        },
      ]),
      status: 200,
      capturedAt: 1000,
      productCount: 0,
      trolleyCount: 1,
    };

    const req = buildReplayedRequest(op, {
      productId: '999',
      tpnc: '999',
      tpnb: '000999',
      quantity: 4,
      oldQuantity: 2,
    });

    const parsed = JSON.parse(req!.body!);
    expect(parsed[0].variables.items[0]).toEqual({
      id: '999',
      tpnc: '999',
      tpnb: '000999',
      newValue: 4,
      oldValue: 2,
    });
  });

  it('redacts sensitive headers and PII from exported diagnostics', () => {
    const op: CapturedOp = {
      id: 'op-3',
      role: 'search',
      url: 'https://xapi.tesco.com/graphql',
      method: 'POST',
      headers: {
        authorization: 'Bearer secret123',
        'x-csrf-token': 'abc',
        'content-type': 'application/json',
      },
      bodyText: '{"email":"paul@example.com","postcode":"SW1A 1AA"}',
      status: 200,
      capturedAt: 1000,
      productCount: 1,
      trolleyCount: 0,
    };

    const safe = redactCapturedOp(op);
    expect(safe.headers.authorization).toBe('[REDACTED]');
    expect(safe.headers['x-csrf-token']).toBe('[REDACTED]');
    expect(safe.headers['content-type']).toBe('application/json');
    expect(safe.bodyText).not.toContain('paul@example.com');
    expect(safe.bodyText).not.toContain('SW1A 1AA');
  });

  it('replays live batched UpdateBasket + GetBasket, drops Analytics, and redacts customer-uuid', () => {
    const op: CapturedOp = {
      id: 'op-live',
      role: 'basket_mutate',
      operationName: 'UpdateBasket',
      url: 'https://xapi.tesco.com/',
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'customer-uuid': '00000000-0000-4000-8000-000000000001',
        traceid: '00000000-0000-4000-8000-000000000002:00000000-0000-4000-8000-000000000003',
      },
      bodyText: JSON.stringify([
        {
          operationName: 'UpdateBasket',
          variables: {
            orderId: 'trn:tesco:order:v3:r2:uuid:00000000-0000-4000-8000-000000000004',
            items: [
              {
                adjustment: false,
                id: '254638565',
                newValue: 7,
                newUnitChoice: 'pcs',
                substitutionOption: 'FindSuitableAlternative',
              },
            ],
          },
          query: 'mutation UpdateBasket($items: [BasketLineItemInputType], $orderId: ID) { basket(items: $items, orderId: $orderId) { id } }',
        },
        {
          operationName: 'AnalyticsSellerIds',
          variables: {},
          query: 'query AnalyticsSellerIds { basket { id } }',
        },
        {
          operationName: 'GetBasket',
          variables: { isClothingCCPEnabled: false },
          query: 'query GetBasket($isClothingCCPEnabled: Boolean!) { basket { id } }',
        },
      ]),
      status: 200,
      capturedAt: 1000,
      productCount: 32,
      trolleyCount: 81,
    };

    const replayed = buildReplayedRequest(
      op,
      { productId: '999888', quantity: 3 },
      {
        authorization: 'Bearer fresh-jwt',
        'x-apikey': 'fresh-key',
      }
    );

    expect(replayed).not.toBeNull();
    expect(replayed?.headers.authorization).toBe('Bearer fresh-jwt');
    expect(replayed?.headers['x-apikey']).toBe('fresh-key');
    expect(replayed?.headers['customer-uuid']).toBe('00000000-0000-4000-8000-000000000001');
    expect(replayed?.headers.traceid).toMatch(/^00000000-0000-4000-8000-000000000002:/);
    expect(replayed?.headers.traceid).not.toBe(op.headers.traceid);

    const parsedBody = JSON.parse(replayed!.body!);
    expect(parsedBody).toHaveLength(2);
    expect(parsedBody.map((x: { operationName: string }) => x.operationName)).toEqual([
      'UpdateBasket',
      'GetBasket',
    ]);
    expect(parsedBody[0].variables).toEqual({
      orderId: 'trn:tesco:order:v3:r2:uuid:00000000-0000-4000-8000-000000000004',
      items: [
        {
          adjustment: false,
          id: '999888',
          newValue: 3,
          newUnitChoice: 'pcs',
          substitutionOption: 'FindSuitableAlternative',
        },
      ],
    });
    expect(parsedBody[1].variables).toEqual({ isClothingCCPEnabled: false });

    const safe = redactCapturedOp(op);
    expect(safe.headers['customer-uuid']).toBe('[REDACTED]');
  });

  it('slims batched Search op to [Search] and disables exploratory & popular filters', () => {
    const op: CapturedOp = {
      id: 'op-search-batch',
      role: 'search',
      operationName: 'Search',
      url: 'https://xapi.tesco.com/',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      bodyText: JSON.stringify([
        {
          operationName: 'Search',
          variables: {
            query: 'sliced bread',
            page: 1,
            includeSearchExploratory: true,
            showPopularFilter: true,
            showExpandedResults: true,
          },
          query: 'query Search { search { results { node { id } } } }',
        },
        {
          operationName: 'GetBasket',
          variables: {},
          query: 'query GetBasket { basket { id } }',
        },
      ]),
      status: 200,
      capturedAt: 1000,
      productCount: 24,
      trolleyCount: 0,
    };

    const replayed = buildReplayedRequest(op, { query: 'olive oil', page: 2 });
    const parsed = JSON.parse(replayed!.body!);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].operationName).toBe('Search');
    expect(parsed[0].variables).toEqual({
      query: 'olive oil',
      page: 2,
      includeSearchExploratory: false,
      showPopularFilter: false,
      showExpandedResults: false,
    });
  });

  it('slims batched GetFavourites op to [GetFavourites] and updates page/count', () => {
    const op: CapturedOp = {
      id: 'op-fav-batch',
      role: 'favourites',
      operationName: 'GetFavourites',
      url: 'https://xapi.tesco.com/',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      bodyText: JSON.stringify([
        {
          operationName: 'GetCustomShoppingLists',
          variables: { limit: 20 },
          query: 'query GetCustomShoppingLists { getShoppingLists { shoppingLists { id } } }',
        },
        {
          operationName: 'GetBuylist',
          variables: { count: 24 },
          query: 'query GetBuylist { buylist { title } }',
        },
        {
          operationName: 'GetFavourites',
          variables: { page: 1, count: 50, includePurchaseInfo: false },
          query: 'query GetFavourites { favourites { productItems { id } } }',
        },
        {
          operationName: 'GetBasketAndProfile',
          variables: {},
          query: 'query GetBasketAndProfile { basket { id } }',
        },
      ]),
      status: 200,
      capturedAt: 1000,
      productCount: 77,
      trolleyCount: 80,
    };

    const replayed = buildReplayedRequest(op, { page: 2, count: 50 });
    const parsed = JSON.parse(replayed!.body!);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].operationName).toBe('GetFavourites');
    expect(parsed[0].variables).toEqual({ page: 2, count: 50, includePurchaseInfo: true });
  });
});
