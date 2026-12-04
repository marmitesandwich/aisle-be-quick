import type { CapturedOp } from '../types/domain';

export interface ReplayOverrides {
  query?: string;
  page?: number;
  count?: number;
  productId?: string;
  tpnb?: string;
  tpnc?: string;
  quantity?: number;
  oldQuantity?: number;
}

export interface ReplayedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

const SENSITIVE_HEADER_PATTERNS = [
  /^cookie$/i,
  /^set-cookie$/i,
  /^authorization$/i,
  /^x-csrf-token$/i,
  /^csrf-token$/i,
  /^x-auth/i,
  /^x-session/i,
  /^x-api-?key$/i,
  /^customer-uuid$/i,
];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function patchVariablesObject(vars: Record<string, unknown>, overrides: ReplayOverrides): void {
  const walk = (obj: Record<string, unknown>) => {
    for (const key of Object.keys(obj)) {
      const lower = key.toLowerCase();
      const val = obj[key];

      if (overrides.query !== undefined && (lower === 'query' || lower === 'searchterm' || lower === 'term' || lower === 'keyword')) {
        obj[key] = overrides.query;
        continue;
      }
      if (overrides.page !== undefined && (lower === 'page' || lower === 'pagenumber')) {
        obj[key] = overrides.page;
        continue;
      }
      if (overrides.count !== undefined && (lower === 'count' || lower === 'pagesize' || lower === 'limit')) {
        obj[key] = overrides.count;
        continue;
      }
      if (overrides.tpnc !== undefined && lower === 'tpnc') {
        obj[key] = overrides.tpnc;
        continue;
      }
      if (overrides.tpnb !== undefined && lower === 'tpnb') {
        obj[key] = overrides.tpnb;
        continue;
      }
      if (
        overrides.productId !== undefined &&
        (lower === 'id' || lower === 'productid' || lower === 'itemid')
      ) {
        obj[key] = overrides.productId;
        continue;
      }
      if (
        overrides.quantity !== undefined &&
        (lower === 'newvalue' || lower === 'quantity' || lower === 'qty' || lower === 'count')
      ) {
        obj[key] = overrides.quantity;
        continue;
      }
      if (
        overrides.oldQuantity !== undefined &&
        (lower === 'oldvalue' || lower === 'originalquantity' || lower === 'previousquantity')
      ) {
        obj[key] = overrides.oldQuantity;
        continue;
      }

      if (Array.isArray(val)) {
        for (const item of val) {
          if (isRecord(item)) walk(item);
        }
      } else if (isRecord(val)) {
        walk(val);
      }
    }
  };

  walk(vars);
}

/**
 * Rebuilds a captured Tesco request with updated search or basket mutation variables.
 */
export function buildReplayedRequest(
  op: CapturedOp,
  overrides: ReplayOverrides,
  liveHeaders: Record<string, string> = {}
): ReplayedRequest | null {
  if (!op.url) return null;

  let nextUrl = op.url;
  try {
    const parsedUrl = new URL(op.url, 'https://www.tesco.com');
    if (overrides.query !== undefined && parsedUrl.searchParams.has('query')) {
      parsedUrl.searchParams.set('query', overrides.query);
    }
    if (overrides.page !== undefined && parsedUrl.searchParams.has('page')) {
      parsedUrl.searchParams.set('page', String(overrides.page));
    }
    if (overrides.count !== undefined && parsedUrl.searchParams.has('count')) {
      parsedUrl.searchParams.set('count', String(overrides.count));
    }
    nextUrl = parsedUrl.toString();
  } catch {
    // Keep original URL if URL parsing fails
  }

  const mergedHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(op.headers)) {
    mergedHeaders[k.toLowerCase()] = v;
  }
  for (const [k, v] of Object.entries(liveHeaders)) {
    const lower = k.toLowerCase();
    if (lower !== 'content-type' && lower !== 'content-length') {
      mergedHeaders[lower] = v;
    }
  }
  if (mergedHeaders.traceid && mergedHeaders.traceid.includes(':')) {
    const [prefix] = mergedHeaders.traceid.split(':');
    const spanId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
    mergedHeaders.traceid = `${prefix}:${spanId}`;
  }

  let nextBody = op.bodyText;
  if (op.bodyText) {
    try {
      const parsed = JSON.parse(op.bodyText);
      const cloned = deepClone(parsed);

      const isSearchEntry = (entry: unknown): boolean => {
        if (!isRecord(entry)) return false;
        const name = typeof entry.operationName === 'string' ? entry.operationName : '';
        if (/search/i.test(name)) return true;
        if (isRecord(entry.variables)) {
          return Boolean(
            entry.variables.query || entry.variables.searchTerm || entry.variables.keyword
          );
        }
        return false;
      };

      const isFavouritesEntry = (entry: unknown): boolean => {
        if (!isRecord(entry)) return false;
        const name = typeof entry.operationName === 'string' ? entry.operationName : '';
        if (/favou?rite|usual|buy.?again|previously.?bought/i.test(name)) return true;
        return (
          name === 'GetCategoryProducts' &&
          isRecord(entry.variables) &&
          entry.variables.favourites === true
        );
      };

      const patchSingleOp = (node: unknown) => {
        if (!isRecord(node)) return;
        if (op.role === 'basket_mutate') {
          const opName = typeof node.operationName === 'string' ? node.operationName : '';
          const query = typeof node.query === 'string' ? node.query : '';
          const isMutationOp =
            /^\s*mutation\b/i.test(query) ||
            /^(update|add|remove|delete|change|set|amend)/i.test(opName);
          if (query && !isMutationOp) {
            return;
          }
          if (isRecord(node.variables) && Array.isArray(node.variables.items) && overrides.productId !== undefined) {
            const nextItem = isRecord(node.variables.items[0])
              ? deepClone(node.variables.items[0])
              : {};
            patchVariablesObject(nextItem, overrides);
            if (opName === 'UpdateBasket' || 'adjustment' in nextItem) {
              nextItem.adjustment = false;
              nextItem.id = overrides.productId;
              nextItem.newValue = overrides.quantity ?? 0;
              if (!('newUnitChoice' in nextItem)) {
                nextItem.newUnitChoice = 'pcs';
              }
            }
            node.variables.items = [nextItem];
            return;
          }
        }

        if (op.role === 'search' && isRecord(node.variables)) {
          if ('includeSearchExploratory' in node.variables) {
            node.variables.includeSearchExploratory = false;
          }
          if ('showPopularFilter' in node.variables) {
            node.variables.showPopularFilter = false;
          }
          if ('showExpandedResults' in node.variables) {
            node.variables.showExpandedResults = false;
          }
        }

        if (op.role === 'favourites' && isRecord(node.variables)) {
          if ('includePurchaseInfo' in node.variables) {
            node.variables.includePurchaseInfo = true;
          }
        }

        if (isRecord(node.variables)) {
          patchVariablesObject(node.variables, overrides);
        } else {
          patchVariablesObject(node, overrides);
        }
      };

      if (Array.isArray(cloned)) {
        let filtered = cloned;
        if (op.role === 'basket_mutate') {
          filtered = cloned.filter(
            (entry) =>
              !(
                isRecord(entry) &&
                typeof entry.operationName === 'string' &&
                /^analytics/i.test(entry.operationName)
              )
          );
        } else if (op.role === 'search') {
          const searchOnly = cloned.filter(isSearchEntry);
          if (searchOnly.length > 0) filtered = searchOnly;
        } else if (op.role === 'favourites') {
          const favOnly = cloned.filter(isFavouritesEntry);
          if (favOnly.length > 0) filtered = favOnly;
        }
        filtered.forEach(patchSingleOp);
        nextBody = JSON.stringify(filtered);
      } else {
        patchSingleOp(cloned);
        nextBody = JSON.stringify(cloned);
      }
    } catch {
      // Non-JSON body kept as-is
    }
  }

  return {
    url: nextUrl,
    method: op.method || 'GET',
    headers: mergedHeaders,
    body: nextBody,
  };
}

function redactText(text: string | undefined): string | undefined {
  if (!text) return text;
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/gi, '[REDACTED_POSTCODE]')
    .replace(/"(token|csrf|auth|cookie|session|password|secret)":\s*"[^"]+"/gi, '"$1":"[REDACTED]"');
}

/**
 * Strips auth/session headers and masks PII before exporting captured operations.
 */
export function redactCapturedOp(op: CapturedOp): CapturedOp {
  const safeHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(op.headers)) {
    const isSensitive = SENSITIVE_HEADER_PATTERNS.some((re) => re.test(k));
    safeHeaders[k] = isSensitive ? '[REDACTED]' : v;
  }

  return {
    ...op,
    headers: safeHeaders,
    bodyText: redactText(op.bodyText),
    sampleResponseSnippet: redactText(op.sampleResponseSnippet),
  };
}
