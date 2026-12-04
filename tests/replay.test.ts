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
});
