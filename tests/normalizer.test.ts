import { describe, expect, it } from 'vitest';
import {
  classifyOperation,
  extractClubcardFromPromotions,
  extractFromHtmlDocument,
  extractProductsFromPayload,
  extractTescoListsFromPayload,
  extractTrolleyFromPayload,
  parsePrice,
  parseUnitPrice,
} from '../src/tesco/normalizer';

describe('price and unit price parsing', () => {
  it('parses pounds, pence, numbers, and objects', () => {
    expect(parsePrice(1.75)).toBe(1.75);
    expect(parsePrice('£2.40')).toBe(2.4);
    expect(parsePrice('75p')).toBe(0.75);
    expect(parsePrice({ actual: 3.1 })).toBe(3.1);
    expect(parsePrice(null)).toBeNull();
  });

  it('parses unit prices with unit of measure', () => {
    expect(parseUnitPrice('£2.50/kg')).toEqual({ unitPrice: 2.5, unitOfMeasure: 'kg' });
    expect(parseUnitPrice('35p/100g')).toEqual({ unitPrice: 0.35, unitOfMeasure: '100g' });
    expect(parseUnitPrice(1.2, 'litre')).toEqual({ unitPrice: 1.2, unitOfMeasure: 'litre' });
  });

  it('extracts Clubcard price from promotions', () => {
    const res = extractClubcardFromPromotions([
      { promotionType: 'Multibuy', offerText: 'Any 2 for £3' },
      {
        isClubcard: true,
        offerText: '£1.50 Clubcard Price',
        price: { afterDiscount: 1.5 },
      },
    ]);
    expect(res).toEqual({
      clubcardPrice: 1.5,
      clubcardOfferText: '£1.50 Clubcard Price',
    });
  });
});

describe('payload extraction', () => {
  it('extracts GraphQL search results, sponsored flags, and Clubcard pricing', () => {
    const payload = {
      data: {
        search: {
          results: [
            {
              node: {
                id: '254656543',
                tpnb: '050123456',
                tpnc: '254656543',
                title: 'Tesco British Semi Skimmed Milk 2.272L',
                brandName: 'Tesco',
                aisleName: 'Fresh Milk',
                price: {
                  actual: 1.65,
                  unitPrice: 0.73,
                  unitOfMeasure: 'litre',
                },
                promotions: [
                  {
                    offerText: '£1.40 Clubcard Price',
                  },
                ],
                isSponsored: false,
                isForSale: true,
              },
            },
            {
              adId: 'ad-99',
              mediaType: 'SPONSORED',
              product: {
                tpnc: '300112233',
                title: 'Sponsored Oat Drink 1L',
                price: { actual: 2.1, unitPrice: 2.1, unitOfMeasure: 'litre' },
              },
            },
          ],
        },
      },
    };

    const products = extractProductsFromPayload(payload, { source: 'graphql' });
    expect(products).toHaveLength(2);
    expect(products[0]).toMatchObject({
      id: '254656543',
      title: 'Tesco British Semi Skimmed Milk 2.272L',
      price: 1.65,
      clubcardPrice: 1.4,
      unitPrice: 0.73,
      unitOfMeasure: 'litre',
      aisle: 'Fresh Milk',
      isSponsored: false,
      available: true,
    });
    expect(products[1]).toMatchObject({
      id: '300112233',
      isSponsored: true,
    });
  });

  it('extracts trolley state and computes Clubcard savings', () => {
    const payload = {
      data: {
        basket: {
          basketId: 'b-1',
          items: [
            {
              quantity: 2,
              product: {
                tpnc: '111222',
                title: 'Heinz Beans 415g',
                price: { actual: 1.4 },
                promotions: [{ isClubcard: true, offerText: '£1.00 Clubcard Price' }],
              },
            },
          ],
        },
      },
    };

    const trolley = extractTrolleyFromPayload(payload);
    expect(trolley).not.toBeNull();
    expect(trolley?.totalCount).toBe(2);
    expect(trolley?.subtotal).toBe(2);
    expect(trolley?.clubcardSavings).toBe(0.8);
    expect(trolley?.items['111222']?.qty).toBe(2);
  });

  it('extracts products from SSR __NEXT_DATA__ HTML', () => {
    const html = `<!doctype html><html><head></head><body>
      <script id="__NEXT_DATA__" type="application/json">
        {"props":{"pageProps":{"items":[{"tpnc":"999888","title":"Tesco Bananas 5 Pack","price":0.78,"unitPrice":"15.6p/each"}]}}}
      </script>
    </body></html>`;

    const res = extractFromHtmlDocument(html);
    expect(res.products).toHaveLength(1);
    expect(res.products[0]).toMatchObject({
      id: '999888',
      title: 'Tesco Bananas 5 Pack',
      price: 0.78,
      unitPrice: 0.16,
      unitOfMeasure: 'each',
    });
  });

  it('classifies GraphQL operations accurately', () => {
    expect(
      classifyOperation(
        'https://xapi.tesco.com/graphql',
        'POST',
        JSON.stringify({ operationName: 'SearchProducts', variables: { query: 'milk' } })
      ).role
    ).toBe('search');

    expect(
      classifyOperation(
        'https://xapi.tesco.com/graphql',
        'POST',
        JSON.stringify({ operationName: 'GetFavourites', variables: { page: 1 } })
      ).role
    ).toBe('favourites');

    expect(
      classifyOperation(
        'https://xapi.tesco.com/graphql',
        'POST',
        JSON.stringify({ operationName: 'UpdateBasketItem', variables: { newValue: 3 } })
      ).role
    ).toBe('basket_mutate');

    expect(
      classifyOperation(
        'https://xapi.tesco.com/graphql',
        'POST',
        JSON.stringify({ operationName: 'GetBasket', variables: {} })
      ).role
    ).toBe('basket_get');
  });

  it('classifies live xapi.tesco.com GetBasket, batched UpdateBasket, and ignores discover prefetch', () => {
    // 1. GetBasket query mentioning quantity/newValue fields inside GraphQL string must still be basket_get
    expect(
      classifyOperation(
        'https://xapi.tesco.com/',
        'POST',
        JSON.stringify([
          {
            operationName: 'GetBasket',
            variables: { isClothingCCPEnabled: false },
            query: 'query GetBasket { basket { splitView { items { id quantity originalQuantity product { title } } } } }',
          },
        ])
      )
    ).toEqual({ role: 'basket_get', operationName: 'GetBasket' });

    // 2. Batched [UpdateBasket, AnalyticsSellerIds, GetBasket] must be basket_mutate
    expect(
      classifyOperation(
        'https://xapi.tesco.com/',
        'POST',
        JSON.stringify([
          {
            operationName: 'UpdateBasket',
            variables: { items: [{ id: '254638565', newValue: 7 }] },
            query: 'mutation UpdateBasket($items: [BasketLineItemInputType]) { basket(items: $items) { id } }',
          },
          {
            operationName: 'AnalyticsSellerIds',
            variables: {},
            query: 'query AnalyticsSellerIds { basket { id } }',
          },
          {
            operationName: 'GetBasket',
            variables: {},
            query: 'query GetBasket { basket { id } }',
          },
        ])
      )
    ).toEqual({ role: 'basket_mutate', operationName: 'UpdateBasket' });

    // 3. /groceries/discover prefetch must be ignored as unknown
    expect(
      classifyOperation(
        '/groceries/discover?mfe%5B%5D=mfe-favourites&groceries-route=prefetch',
        'GET'
      ).role
    ).toBe('unknown');
  });

  it('prefers rich GetBasket splitView over sparse UpdateBasket and parses Tesco promotions/media', () => {
    const batchedResponse = [
      {
        data: {
          basket: {
            id: 'trn:tesco:order:1',
            splitView: [
              {
                items: [
                  {
                    id: '00267730000000',
                    quantity: 7,
                    cost: 0.84,
                    product: { id: '254638565' },
                  },
                ],
              },
            ],
          },
        },
      },
      { data: { basket: { id: 'trn:tesco:order:1' } } },
      {
        data: {
          basket: {
            id: 'trn:tesco:order:1',
            totalPrice: 171.64,
            discounts: { total: 19.12 },
            splitView: [
              {
                totalPrice: 171.64,
                discounts: { total: 19.12 },
                items: [
                  {
                    id: '00267730000000',
                    quantity: 7,
                    cost: 0.84,
                    product: {
                      id: '254638565',
                      tpnb: '050111111',
                      title: 'Tesco Loose Banana',
                      media: {
                        defaultImage: { url: 'https://digitalcontent.api.tesco.com/banana.jpg' },
                      },
                      price: { actual: 0.14, unitPrice: 0.14, unitOfMeasure: 'each' },
                      promotions: [
                        {
                          headline: '12p Clubcard Price',
                          attributes: ['CLUBCARD_PRICING'],
                          price: { beforeDiscount: 0.14, afterDiscount: 0.12 },
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          },
        },
      },
    ];

    const trolley = extractTrolleyFromPayload(batchedResponse);
    expect(trolley).not.toBeNull();
    expect(trolley?.subtotal).toBe(171.64);
    expect(trolley?.clubcardSavings).toBe(19.12);
    expect(trolley?.items['254638565']).toMatchObject({
      productId: '254638565',
      qty: 7,
      title: 'Tesco Loose Banana',
      price: 0.14,
      clubcardPrice: 0.12,
      imageUrl: 'https://digitalcontent.api.tesco.com/banana.jpg',
    });
    expect(trolley?.items['00267730000000']).toBeUndefined();
  });

  it('computes per-item price from cost/quantity when UpdateBasket response has no product.price', () => {
    const sparseResponse = {
      data: {
        basket: {
          splitView: [
            {
              items: [
                {
                  id: '00267730000000',
                  quantity: 7,
                  cost: 0.84,
                  product: { id: '254638565' },
                },
              ],
            },
          ],
        },
      },
    };

    const trolley = extractTrolleyFromPayload(sparseResponse);
    expect(trolley).not.toBeNull();
    expect(trolley?.items['254638565']).toMatchObject({
      productId: '254638565',
      qty: 7,
      price: 0.12,
    });
  });

  it('classifies GetCategoryProducts browse as unknown and maps isInFavourites to isFavourite', () => {
    const browseBody = JSON.stringify([
      {
        operationName: 'GetCategoryProducts',
        variables: { page: 1, facet: 'b;Fruit', filterCriteria: [] },
        query: 'query GetCategoryProducts($favourites: Boolean) { category(favourites: $favourites) { results { node { id title isInFavourites } } } }',
      },
    ]);
    expect(classifyOperation('https://xapi.tesco.com/', 'POST', browseBody).role).toBe('unknown');

    const extracted = extractProductsFromPayload({
      data: {
        category: {
          results: [
            {
              node: {
                id: '253560634',
                tpnc: '253560634',
                title: 'Tesco Apples',
                isInFavourites: true,
                price: { actual: 1.8 },
              },
            },
          ],
        },
      },
    });
    expect(extracted).toHaveLength(1);
    expect(extracted[0].isFavourite).toBe(true);
  });

  it('classifies GetCategoryProducts with variables.favourites=true as favourites', () => {
    const favBody = JSON.stringify([
      {
        operationName: 'GetCategoryProducts',
        variables: { page: 1, favourites: true },
        query: 'query GetCategoryProducts($favourites: Boolean) { category(favourites: $favourites) { results { node { id } } } }',
      },
    ]);
    expect(classifyOperation('https://xapi.tesco.com/', 'POST', favBody)).toEqual({
      role: 'favourites',
      operationName: 'GetCategoryProducts',
    });
  });

  it('treats sparse mfe-plp GetBasket, PlpSeoText, Taxonomy, and Page as unknown', () => {
    const taxonomyPlusSparseBasket = JSON.stringify([
      {
        operationName: 'Taxonomy',
        variables: { includeInspirationEvents: true },
        query: 'query Taxonomy { taxonomy { catId name } }',
      },
      {
        operationName: 'GetBasket',
        variables: {},
        query: 'query GetBasket { basket { id items { id quantity } } }',
      },
    ]);
    expect(classifyOperation('https://xapi.tesco.com/', 'POST', taxonomyPlusSparseBasket).role).toBe('unknown');

    const plpSeo = JSON.stringify([
      {
        operationName: 'PlpSeoText',
        variables: { categoryName: 'fresh-fruit' },
        query: 'query PlpSeoText { seoText { title } }',
      },
    ]);
    expect(classifyOperation('/bff', 'POST', plpSeo).role).toBe('unknown');

    const pageOp = JSON.stringify([
      {
        operationName: 'Page',
        variables: { pageName: 'taxonomy-content-stamps' },
        query: 'query Page { page { children { type } } }',
      },
    ]);
    expect(classifyOperation('https://xapi.tesco.com/', 'POST', pageOp).role).toBe('unknown');
  });

  it('classifies batched [rich GetBasket, GetProfile, GetFulfilmentEstimatedArrival] as basket_get', () => {
    const batch = JSON.stringify([
      {
        operationName: 'GetBasket',
        variables: {},
        query: 'query GetBasket { basket { splitView { totalPrice items { id quantity product { title } } } } }',
      },
      {
        operationName: 'GetProfile',
        variables: { status: 'Pending' },
        query: 'query GetProfile { profile { isFirstTimeShopper } }',
      },
      {
        operationName: 'GetFulfilmentEstimatedArrival',
        variables: {},
        query: 'query GetFulfilmentEstimatedArrival { fulfilmentEstimatedArrival { time { unit } } }',
      },
    ]);
    expect(classifyOperation('https://xapi.tesco.com/', 'POST', batch)).toEqual({
      role: 'basket_get',
      operationName: 'GetBasket',
    });
  });

  it('sets hasServerTotals based on presence of server totalPrice', () => {
    const rich = extractTrolleyFromPayload({
      data: {
        basket: {
          totalPrice: 42.5,
          splitView: [{ items: [{ id: '1', quantity: 1, product: { id: '10', title: 'Milk', price: { actual: 1.5 } } }] }],
        },
      },
    });
    expect(rich?.hasServerTotals).toBe(true);

    const sparse = extractTrolleyFromPayload({
      data: {
        basket: {
          items: [{ id: '1', quantity: 2, product: { id: '10' } }],
        },
      },
    });
    expect(sparse?.hasServerTotals).toBe(false);
  });

  it('ignores search/suggestion URLs and sparse mfe-digital-content GetBasket with splitView but no title', () => {
    expect(
      classifyOperation(
        'https://search.api.tesco.com/search/suggestion/?distchannel=ghs&query=sliced%20bread',
        'GET'
      ).role
    ).toBe('unknown');

    const digitalContentBatch = JSON.stringify([
      {
        operationName: 'getPage',
        variables: { pageName: '/shop/list-all-categories' },
        query: 'query getPage { page { pageName } }',
      },
      {
        operationName: 'GetBasket',
        variables: {},
        query: 'query GetBasket { basket { id splitView { totalPrice items { id product { id } } } } }',
      },
    ]);
    expect(classifyOperation('https://xapi.tesco.com/', 'POST', digitalContentBatch).role).toBe(
      'unknown'
    );
  });

  it('skips exploratory and substitutions subtrees when extracting products', () => {
    const payload = {
      data: {
        search: {
          results: [
            {
              node: {
                id: '321548190',
                tpnc: '321548190',
                title: 'Tesco Wholemeal Bread',
                price: { actual: 1.1 },
                substitutions: [
                  {
                    id: '999000',
                    tpnc: '999000',
                    title: 'Sub Bread',
                    price: { actual: 1.2 },
                  },
                ],
              },
            },
          ],
        },
        exploratory: {
          results: [
            {
              node: {
                id: '888000',
                title: 'Exploratory Toast',
                defaultImageUrl: 'https://example.com/toast.jpg',
              },
            },
          ],
        },
      },
    };

    const products = extractProductsFromPayload(payload);
    expect(products.map((p) => p.id)).toEqual(['321548190']);
  });

  it('extracts additionalProductInfo.lastPurchaseDate and GetCustomShoppingLists', () => {
    const payload = [
      {
        data: {
          getShoppingLists: {
            shoppingLists: [
              {
                id: 'list-1',
                name: 'My List',
                items: [{ id: '87797571', item: { id: '305987407', tpnb: '87797571' } }],
              },
            ],
          },
        },
      },
      {
        data: {
          favourites: {
            productItems: [
              {
                id: '305987407',
                tpnc: '305987407',
                title: 'Tesco Oat Milk 1L',
                price: { actual: 1.5 },
                additionalProductInfo: { lastPurchaseDate: '2026-11-28T10:00:00Z' },
              },
            ],
          },
        },
      },
    ];

    const products = extractProductsFromPayload(payload, { isFavourites: true });
    expect(products[0].lastPurchasedAt).toBe(Date.parse('2026-11-28T10:00:00Z'));

    const tescoLists = extractTescoListsFromPayload(payload);
    expect(tescoLists).toEqual([
      { id: 'list-1', name: 'My List', productIds: ['305987407'] },
    ]);
  });

  it('detects MPProduct marketplace items and sellerName while marking ProductType as non-marketplace', () => {
    const payload = {
      data: {
        search: {
          results: [
            {
              node: {
                __typename: 'MPProduct',
                id: '900111222',
                tpnc: '900111222',
                title: 'Air Fryer 5L',
                seller: { id: 'seller-1', name: 'Third Party Co' },
                sellers: {
                  results: [
                    {
                      price: { actual: 49.99, unitPrice: 49.99, unitOfMeasure: 'each' },
                    },
                  ],
                },
              },
            },
            {
              node: {
                __typename: 'ProductType',
                id: '254656543',
                tpnc: '254656543',
                title: 'Tesco Whole Milk 2.272L',
                seller: null,
                price: { actual: 1.65 },
              },
            },
          ],
        },
      },
    };

    const products = extractProductsFromPayload(payload);
    expect(products).toHaveLength(2);
    expect(products[0]).toMatchObject({
      id: '900111222',
      isMarketplace: true,
      sellerName: 'Third Party Co',
      price: 49.99,
    });
    expect(products[1]).toMatchObject({
      id: '254656543',
      isMarketplace: false,
      sellerName: undefined,
    });
  });

  it('detects Marketplace via sellers.results without nested seller and ProductDeliveryType without MPProduct', () => {
    const payload = {
      data: {
        search: {
          results: [
            {
              node: {
                __typename: 'MPProduct',
                id: '900111222',
                tpnc: '900111222',
                title: 'Marketplace Kettle',
                sellers: {
                  results: [
                    {
                      id: '900111222',
                      isForSale: true,
                      price: { actual: 34.99 },
                      fulfilment: { __typename: 'ProductDeliveryType', deliveryType: 'DELIVERY' },
                    },
                  ],
                },
              },
            },
            {
              node: {
                id: '900333444',
                tpnc: '900333444',
                title: 'Partner Toaster',
                price: { actual: 24.99 },
                fulfilment: { __typename: 'ProductDeliveryType', deliveryType: 'DELIVERY' },
              },
            },
          ],
        },
      },
    };

    const products = extractProductsFromPayload(payload);
    expect(products).toHaveLength(2);
    expect(products[0]).toMatchObject({
      id: '900111222',
      isMarketplace: true,
      price: 34.99,
    });
    expect(products[1]).toMatchObject({
      id: '900333444',
      isMarketplace: true,
    });
  });

  it('detects Marketplace via /media/marketplace/ URLs, forceMarketplace, HTML img tags, and skips empty GetProductMultiseller sellers.results', () => {
    const urlBased = extractProductsFromPayload({
      data: {
        search: {
          results: [
            {
              node: {
                id: '380057594',
                tpnc: '380057594',
                title: 'David Fischhoff Rose Bowl Graveside Ornament',
                defaultImageUrl:
                  'https://digitalcontent.api.tesco.com/v2/media/marketplace/5aab169f/img.jpeg',
                price: { actual: 19.99 },
              },
            },
          ],
        },
      },
    });
    expect(urlBased[0]?.isMarketplace).toBe(true);

    const forced = extractProductsFromPayload(
      {
        data: {
          recommendations: {
            productItems: [
              {
                id: '380057631',
                title: 'Recommendation Item',
                price: { actual: 14.99 },
              },
            ],
          },
        },
      },
      { forceMarketplace: true }
    );
    expect(forced[0]?.isMarketplace).toBe(true);

    const ghsMultiseller = extractProductsFromPayload({
      data: {
        product: {
          __typename: 'ProductType',
          id: '254638565',
          tpnc: '254638565',
          title: 'Tesco Carrots Loose',
          price: { actual: 0.65 },
          sellers: { results: [] },
        },
      },
    });
    expect(ghsMultiseller[0]?.isMarketplace).toBe(false);

    const htmlDoc = `<!doctype html><html><body>
      <script id="__NEXT_DATA__" type="application/json">
        {"props":{"pageProps":{"items":[{"id":"325513915","tpnc":"325513915","title":"Rose Bowl Tribute Ornament","defaultImageUrl":"https://digitalcontent.api.tesco.com/v2/media/marketplace/abc/rose.jpg","price":12.99}]}}}
      </script>
    </body></html>`;
    const htmlParsed = extractFromHtmlDocument(htmlDoc);
    expect(htmlParsed.products[0]).toMatchObject({
      id: '325513915',
      isMarketplace: true,
    });
  });
});
