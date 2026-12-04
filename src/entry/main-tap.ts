import {
  BRIDGE_MAIN_SOURCE,
  BRIDGE_UI_SOURCE,
  type BridgeMessageFromMain,
  type BridgeMessageFromUi,
  type TapCapturedPayload,
} from '../tesco/bridge';
import {
  classifyOperation,
  extractFromHtmlDocument,
  extractProductsFromPayload,
  extractTescoListsFromPayload,
  extractTrolleyFromPayload,
} from '../tesco/normalizer';
import { buildReplayedRequest } from '../tesco/replay';
import type { CapturedOp, OpRole, Product, TrolleyState } from '../types/domain';

(() => {
  interface TapPersistentState {
    rawFetch: typeof window.fetch;
    opsByRole: Map<OpRole, CapturedOp>;
    recentOps: CapturedOp[];
    liveHeaders: Record<string, string>;
    bufferedCaptures: TapCapturedPayload[];
    fetchPatched: boolean;
    onIntercept?: (
      url: string,
      method: string,
      reqHeaders: Record<string, string>,
      bodyText: string | undefined,
      status: number,
      jsonData: unknown
    ) => void;
    onMessage?: (e: MessageEvent) => void;
    onCloseClick?: (e: MouseEvent) => void;
  }

  const globalAny = window as unknown as Record<string, unknown>;
  let state = globalAny.__tescoFastShimTapState as TapPersistentState | undefined;
  if (!state) {
    state = {
      rawFetch: window.fetch.bind(window),
      opsByRole: new Map<OpRole, CapturedOp>(),
      recentOps: [],
      liveHeaders: {},
      bufferedCaptures: [],
      fetchPatched: false,
    };
    globalAny.__tescoFastShimTapState = state;
  }

  const rawFetch = state.rawFetch;
  const opsByRole = state.opsByRole;
  const recentOps = state.recentOps;
  const liveHeaders = state.liveHeaders;
  const bufferedCaptures = state.bufferedCaptures;
  let uiReady = false;
  let opSeq = Date.now() % 10000;

  const HEADER_WHITELIST = new Set([
    'authorization',
    'x-csrf-token',
    'csrf-token',
    'x-apikey',
    'x-api-key',
    'customer-uuid',
    'accept-language',
    'language',
    'region',
    'trkid',
    'traceid',
    'apollographql-client-name',
    'apollographql-client-version',
    'x-requested-with',
    'accept',
    'content-type',
  ]);

  function stripSecretHeaders(headers: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      const lower = k.toLowerCase();
      if (lower === 'authorization' || lower === 'x-apikey' || lower === 'x-api-key') {
        continue;
      }
      out[k] = v;
    }
    return out;
  }

  function extractStandaloneGetBasketOp(
    url: string,
    method: string,
    safeHeaders: Record<string, string>,
    bodyText: string | undefined,
    status: number
  ): CapturedOp | null {
    if (!bodyText) return null;
    try {
      const parsed = JSON.parse(bodyText);
      if (!Array.isArray(parsed)) return null;
      const getBasketEntry = parsed.find((entry) => {
        if (typeof entry !== 'object' || entry === null) return false;
        const rec = entry as Record<string, unknown>;
        if (typeof rec.operationName !== 'string') return false;
        if (!/^(get|fetch|load|view)?(basket|trolley|cart)$/i.test(rec.operationName)) {
          return false;
        }
        const query = typeof rec.query === 'string' ? rec.query : '';
        return !query || /\btitle\b/i.test(query);
      });
      if (!getBasketEntry) return null;
      return {
        id: `op-${Date.now()}-${++opSeq}`,
        role: 'basket_get',
        operationName: String((getBasketEntry as Record<string, unknown>).operationName),
        url,
        method: method.toUpperCase(),
        headers: safeHeaders,
        bodyText: JSON.stringify([getBasketEntry]),
        status,
        capturedAt: Date.now(),
        productCount: 0,
        trolleyCount: 0,
      };
    } catch {
      return null;
    }
  }

  function recordHeaders(headers: Record<string, string>) {
    for (const [k, v] of Object.entries(headers)) {
      const lower = k.toLowerCase();
      if (HEADER_WHITELIST.has(lower) || lower.startsWith('x-tesco-')) {
        liveHeaders[lower] = v;
      }
    }
  }

  function headersToRecord(initHeaders?: HeadersInit): Record<string, string> {
    const out: Record<string, string> = {};
    if (!initHeaders) return out;
    try {
      const h = new Headers(initHeaders);
      h.forEach((value, key) => {
        out[key.toLowerCase()] = value;
      });
    } catch {
      // ignore invalid headers
    }
    return out;
  }

  function isTescoApiUrl(url: string): boolean {
    try {
      const parsed = new URL(url, window.location.origin);
      return (
        parsed.hostname === 'www.tesco.com' ||
        parsed.hostname === 'xapi.tesco.com' ||
        parsed.hostname.endsWith('.tesco.com')
      );
    } catch {
      return false;
    }
  }

  function emitCapture(payload: TapCapturedPayload) {
    if (!uiReady) {
      if (bufferedCaptures.length < 40) {
        bufferedCaptures.push(payload);
      }
      return;
    }
    const msg: BridgeMessageFromMain = {
      source: BRIDGE_MAIN_SOURCE,
      kind: 'TAP_CAPTURED',
      payload,
    };
    window.postMessage(msg, window.location.origin);
  }

  function processInterceptedJson(
    url: string,
    method: string,
    reqHeaders: Record<string, string>,
    bodyText: string | undefined,
    status: number,
    jsonData: unknown
  ) {
    try {
      const lowerUrl = url.toLowerCase();
      if (
        lowerUrl.includes('/groceries/discover') ||
        lowerUrl.includes('groceries-route=prefetch') ||
        lowerUrl.includes('/search/suggestion')
      ) {
        return;
      }

      recordHeaders(reqHeaders);
      const { role, operationName } = classifyOperation(url, method, bodyText, jsonData);
      const isFavourites = role === 'favourites' || /\/(favorites|favourites|buy-lists)/i.test(window.location.pathname);

      const hasMarketplaceProposition = (vars: unknown): boolean => {
        if (!vars) return false;
        try {
          const text = JSON.stringify(vars);
          return /"value"\s*:\s*"marketplace"|\\"proposition\\"\s*:\s*\\"marketplace\\"/i.test(
            text
          );
        } catch {
          return false;
        }
      };

      let products: Product[] = [];
      let batchParsedReq: unknown[] | null = null;
      if (bodyText) {
        try {
          const p = JSON.parse(bodyText);
          if (Array.isArray(p)) batchParsedReq = p;
        } catch {
          // non-JSON body
        }
      }

      if (batchParsedReq && Array.isArray(jsonData) && batchParsedReq.length === jsonData.length) {
        const byId = new Map<string, Product>();
        for (let i = 0; i < batchParsedReq.length; i += 1) {
          const reqEntry = batchParsedReq[i] as Record<string, unknown> | null;
          const opName = typeof reqEntry?.operationName === 'string' ? reqEntry.operationName : '';
          const vars =
            reqEntry && typeof reqEntry.variables === 'object' && reqEntry.variables !== null
              ? (reqEntry.variables as Record<string, unknown>)
              : null;
          const entryIsFav =
            /favou?rite|usual|buy.?again|previously.?bought/i.test(opName) ||
            (opName === 'GetCategoryProducts' && vars?.favourites === true);
          const entryIsMarketplace = hasMarketplaceProposition(vars);
          const chunk = extractProductsFromPayload(jsonData[i], {
            isFavourites: entryIsFav,
            forceMarketplace: entryIsMarketplace,
            source: opName || operationName || 'tap',
          });
          for (const item of chunk) {
            const prev = byId.get(item.id);
            byId.set(
              item.id,
              prev
                ? {
                    ...prev,
                    ...item,
                    isMarketplace: Boolean(prev.isMarketplace || item.isMarketplace),
                    sellerName: item.sellerName ?? prev.sellerName,
                    isFavourite: prev.isFavourite || item.isFavourite,
                  }
                : item
            );
          }
        }
        products = Array.from(byId.values());
      } else {
        let singleIsMarketplace = false;
        if (bodyText) {
          try {
            singleIsMarketplace = hasMarketplaceProposition(JSON.parse(bodyText));
          } catch {
            singleIsMarketplace = /"value"\s*:\s*"marketplace"|\\"proposition\\"\s*:\s*\\"marketplace\\"/i.test(
              bodyText
            );
          }
        }
        products = extractProductsFromPayload(jsonData, {
          isFavourites: role === 'favourites',
          forceMarketplace: singleIsMarketplace,
          source: operationName ?? 'tap',
        });
      }

      const trolley = extractTrolleyFromPayload(jsonData);
      const tescoLists = extractTescoListsFromPayload(jsonData);

      const shouldStore =
        role !== 'unknown' || products.length > 0 || trolley !== null || tescoLists.length > 0;
      if (!shouldStore) return;

      let snippet = '';
      try {
        snippet = JSON.stringify(jsonData).slice(0, 800);
      } catch {
        snippet = '';
      }

      const safeHeaders = stripSecretHeaders(reqHeaders);
      const op: CapturedOp = {
        id: `op-${Date.now()}-${++opSeq}`,
        role,
        operationName,
        url,
        method: method.toUpperCase(),
        headers: safeHeaders,
        bodyText,
        status,
        capturedAt: Date.now(),
        productCount: products.length,
        trolleyCount: trolley?.totalCount ?? 0,
        sampleResponseSnippet: snippet,
      };

      if (role === 'basket_get') {
        const extractedGet = extractStandaloneGetBasketOp(
          url,
          method,
          safeHeaders,
          bodyText,
          status
        );
        opsByRole.set('basket_get', extractedGet ?? op);
      } else if (role !== 'unknown') {
        opsByRole.set(role, op);
      }
      if (role === 'basket_mutate' && !opsByRole.has('basket_get')) {
        const extractedGet = extractStandaloneGetBasketOp(
          url,
          method,
          safeHeaders,
          bodyText,
          status
        );
        if (extractedGet) {
          opsByRole.set('basket_get', extractedGet);
        }
      }
      recentOps.unshift(op);
      if (recentOps.length > 35) recentOps.length = 35;

      emitCapture({
        op,
        products,
        trolley,
        isFavourites: isFavourites && role === 'favourites',
        tescoLists: tescoLists.length > 0 ? tescoLists : undefined,
      });
    } catch {
      // Never throw into Tesco's runtime
    }
  }

  state.onIntercept = processInterceptedJson;

  if (!state.fetchPatched) {
    state.fetchPatched = true;

    // 1. Wrap window.fetch non-invasively (once per page)
    window.fetch = async function patchedFetch(
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> {
      const response = await rawFetch(input, init);

      try {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;

        if (isTescoApiUrl(url)) {
          const method =
            init?.method ??
            (typeof input === 'object' && !(input instanceof URL) ? input.method : 'GET') ??
            'GET';
          const reqHeaders = {
            ...(typeof input === 'object' && !(input instanceof URL)
              ? headersToRecord(input.headers)
              : {}),
            ...headersToRecord(init?.headers),
          };
          const bodyText = typeof init?.body === 'string' ? init.body : undefined;
          const ct = response.headers.get('content-type') ?? '';
          if (ct.includes('application/json') || url.includes('graphql')) {
            const clone = response.clone();
            void clone
              .json()
              .then((jsonData) => {
                state?.onIntercept?.(
                  url,
                  method,
                  reqHeaders,
                  bodyText,
                  response.status,
                  jsonData
                );
              })
              .catch(() => {});
          }
        }
      } catch {
        // Ignore inspection failures
      }

      return response;
    };

    // 2. Wrap XMLHttpRequest non-invasively (once per page)
    const origOpen = XMLHttpRequest.prototype.open;
    const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
    const origSend = XMLHttpRequest.prototype.send;

    interface XhrMeta {
      method: string;
      url: string;
      headers: Record<string, string>;
    }
    const xhrMetaMap = new WeakMap<XMLHttpRequest, XhrMeta>();

    XMLHttpRequest.prototype.open = function patchedOpen(
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      asyncFlag?: boolean,
      username?: string | null,
      password?: string | null
    ) {
      xhrMetaMap.set(this, {
        method: method.toUpperCase(),
        url: typeof url === 'string' ? url : url.toString(),
        headers: {},
      });
      return origOpen.call(
        this,
        method,
        url,
        asyncFlag ?? true,
        username ?? null,
        password ?? null
      );
    };

    XMLHttpRequest.prototype.setRequestHeader = function patchedSetHeader(
      this: XMLHttpRequest,
      name: string,
      value: string
    ) {
      const meta = xhrMetaMap.get(this);
      if (meta) {
        meta.headers[name.toLowerCase()] = value;
      }
      return origSetHeader.call(this, name, value);
    };

    XMLHttpRequest.prototype.send = function patchedSend(
      this: XMLHttpRequest,
      body?: Document | XMLHttpRequestBodyInit | null
    ) {
      const meta = xhrMetaMap.get(this);
      if (meta && isTescoApiUrl(meta.url)) {
        const bodyText = typeof body === 'string' ? body : undefined;
        this.addEventListener('load', () => {
          try {
            const ct = this.getResponseHeader('content-type') ?? '';
            if (
              (ct.includes('application/json') || meta.url.includes('graphql')) &&
              typeof this.responseText === 'string' &&
              (this.responseText.trim().startsWith('{') || this.responseText.trim().startsWith('['))
            ) {
              const parsed = JSON.parse(this.responseText);
              state?.onIntercept?.(
                meta.url,
                meta.method,
                meta.headers,
                bodyText,
                this.status,
                parsed
              );
            }
          } catch {
            // ignore
          }
        });
      }
      return origSend.call(this, body);
    };
  }

  // 3. Same-origin replay & SSR HTML fallback helpers
  async function fetchHtmlAndExtract(
    path: string,
    opts?: { isFavourites?: boolean; source?: string }
  ): Promise<{ products: Product[]; trolley: TrolleyState | null }> {
    const url = new URL(path, window.location.origin).toString();
    const res = await rawFetch(url, {
      credentials: 'include',
      headers: {
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${path}`);
    }
    const html = await res.text();
    return extractFromHtmlDocument(html, opts);
  }

  async function executeReplayedOp(op: CapturedOp, overrides: Parameters<typeof buildReplayedRequest>[1]) {
    const built = buildReplayedRequest(op, overrides, liveHeaders);
    if (!built) throw new Error('Could not build replayed request');

    const res = await rawFetch(built.url, {
      method: built.method,
      credentials: 'include',
      headers: built.headers,
      body: built.method !== 'GET' && built.method !== 'HEAD' ? built.body : undefined,
    });
    if (!res.ok) {
      throw new Error(`Replay HTTP ${res.status}`);
    }
    return res.json();
  }

  async function handleRpc(msg: BridgeMessageFromUi): Promise<unknown> {
    const payload = (msg.payload ?? {}) as Record<string, unknown>;

    switch (msg.action) {
      case 'PING': {
        uiReady = true;
        const flushed = bufferedCaptures.splice(0, bufferedCaptures.length);
        for (const item of flushed) {
          emitCapture(item);
        }
        return { ok: true, capturedCount: recentOps.length };
      }

      case 'SET_SAVED_OPS': {
        const saved = Array.isArray(payload.ops) ? (payload.ops as CapturedOp[]) : [];
        for (const op of saved) {
          const lowerUrl = (op.url ?? '').toLowerCase();
          if (
            lowerUrl.includes('/groceries/discover') ||
            lowerUrl.includes('groceries-route=prefetch') ||
            lowerUrl.includes('/search/suggestion')
          ) {
            continue;
          }
          const reclassified = classifyOperation(op.url, op.method, op.bodyText);
          const effectiveRole = reclassified.role;
          if (effectiveRole === 'basket_get' && !opsByRole.has('basket_get')) {
            const extractedGet = extractStandaloneGetBasketOp(
              op.url,
              op.method,
              stripSecretHeaders(op.headers ?? {}),
              op.bodyText,
              op.status
            );
            opsByRole.set(
              'basket_get',
              extractedGet ?? {
                ...op,
                role: effectiveRole,
                operationName: reclassified.operationName ?? op.operationName,
              }
            );
          } else if (effectiveRole !== 'unknown' && !opsByRole.has(effectiveRole)) {
            opsByRole.set(effectiveRole, {
              ...op,
              role: effectiveRole,
              operationName: reclassified.operationName ?? op.operationName,
            });
          }
          if (effectiveRole === 'basket_mutate' && !opsByRole.has('basket_get')) {
            const extractedGet = extractStandaloneGetBasketOp(
              op.url,
              op.method,
              stripSecretHeaders(op.headers ?? {}),
              op.bodyText,
              op.status
            );
            if (extractedGet) {
              opsByRole.set('basket_get', extractedGet);
            }
          }
          if (op.headers) {
            recordHeaders(op.headers);
          }
        }
        return { seeded: opsByRole.size };
      }

      case 'GET_TAP_STATE': {
        return {
          roles: Array.from(opsByRole.keys()),
          recentOps,
        };
      }

      case 'REPLAY_SEARCH': {
        const query = String(payload.query ?? '').trim();
        const page = typeof payload.page === 'number' ? payload.page : 1;
        const count = typeof payload.count === 'number' ? payload.count : 48;
        if (!query) return { products: [], source: 'empty' };

        const searchOp = opsByRole.get('search');
        if (searchOp) {
          try {
            const json = await executeReplayedOp(searchOp, { query, page, count });
            const products = extractProductsFromPayload(json, { source: 'live-graphql' });
            if (products.length > 0) {
              return { products, source: 'live-graphql' };
            }
          } catch {
            // Fall through to HTML SSR search
          }
        }

        const htmlRes = await fetchHtmlAndExtract(
          `/groceries/en-GB/search?query=${encodeURIComponent(query)}&page=${page}&count=${count}`,
          { source: 'live-html' }
        );
        return {
          products: htmlRes.products,
          trolley: htmlRes.trolley,
          source: 'live-html',
        };
      }

      case 'FETCH_HTML_SEARCH': {
        const query = String(payload.query ?? '').trim();
        const page = typeof payload.page === 'number' ? payload.page : 1;
        const htmlRes = await fetchHtmlAndExtract(
          `/groceries/en-GB/search?query=${encodeURIComponent(query)}&page=${page}`,
          { source: 'live-html' }
        );
        return {
          products: htmlRes.products,
          trolley: htmlRes.trolley,
          source: 'live-html',
        };
      }

      case 'SYNC_FAVOURITES': {
        const favOp = opsByRole.get('favourites');
        if (favOp) {
          try {
            const pageSize = 50;
            const maxPages = 5;
            const firstJson = await executeReplayedOp(favOp, { page: 1, count: pageSize });
            const combined = new Map<string, Product>();
            for (const p of extractProductsFromPayload(firstJson, {
              isFavourites: true,
              source: 'favourites-graphql',
            })) {
              combined.set(p.id, p);
            }

            // Detect totalCount from Tesco's favourites.pageInformation or category.pageInformation
            const firstArr = Array.isArray(firstJson) ? firstJson : [firstJson];
            let totalCount = 0;
            for (const entry of firstArr) {
              const data = (entry as Record<string, unknown> | null)?.data as
                | Record<string, unknown>
                | undefined;
              const container = (data?.favourites ?? data?.category) as
                | Record<string, unknown>
                | undefined;
              const info = container?.pageInformation as Record<string, unknown> | undefined;
              const tc = Number(info?.totalCount ?? info?.total ?? 0);
              if (Number.isFinite(tc) && tc > totalCount) {
                totalCount = tc;
              }
            }

            const totalPages = Math.min(maxPages, Math.ceil(totalCount / pageSize));
            for (let page = 2; page <= totalPages; page += 1) {
              await new Promise((r) => setTimeout(r, 250));
              const nextJson = await executeReplayedOp(favOp, { page, count: pageSize });
              const nextItems = extractProductsFromPayload(nextJson, {
                isFavourites: true,
                source: 'favourites-graphql',
              });
              if (nextItems.length === 0) break;
              for (const p of nextItems) {
                if (!combined.has(p.id)) combined.set(p.id, p);
              }
            }

            if (combined.size > 0) {
              return { products: Array.from(combined.values()), source: 'favourites-graphql' };
            }
          } catch {
            // Fallback to HTML
          }
        }

        for (const path of ['/groceries/en-GB/favorites', '/groceries/en-GB/buy-lists']) {
          try {
            const res = await fetchHtmlAndExtract(path, {
              isFavourites: true,
              source: 'favourites-html',
            });
            if (res.products.length > 0) {
              return { products: res.products, trolley: res.trolley, source: path };
            }
          } catch {
            // try next path
          }
        }
        return { products: [], source: 'none' };
      }

      case 'GET_TROLLEY': {
        const getOp = opsByRole.get('basket_get');
        if (getOp) {
          try {
            const json = await executeReplayedOp(getOp, {});
            const trolley = extractTrolleyFromPayload(json);
            if (trolley) return { trolley, source: 'graphql' };
          } catch {
            // fallback to HTML
          }
        }
        const htmlRes = await fetchHtmlAndExtract('/groceries/en-GB/trolley', {
          source: 'trolley-html',
        });
        return { trolley: htmlRes.trolley, products: htmlRes.products, source: 'html' };
      }

      case 'MUTATE_TROLLEY': {
        const mutateOp = opsByRole.get('basket_mutate');
        if (!mutateOp) {
          return {
            ok: false,
            needsCalibration: true,
            error: 'No trolley mutation endpoint captured yet.',
          };
        }

        if (
          mutateOp.url.toLowerCase().includes('xapi.tesco.com') &&
          !liveHeaders['authorization'] &&
          !mutateOp.headers['authorization']
        ) {
          return {
            ok: false,
            error: 'Waiting for Tesco session auth header — refresh page or click once on native Tesco.',
          };
        }

        const productId = String(payload.productId ?? '');
        const tpnc = typeof payload.tpnc === 'string' ? payload.tpnc : productId;
        const tpnb = typeof payload.tpnb === 'string' ? payload.tpnb : undefined;
        const quantity = Number(payload.quantity ?? 0);
        const oldQuantity = Number(payload.oldQuantity ?? 0);

        const json = await executeReplayedOp(mutateOp, {
          productId,
          tpnc,
          tpnb,
          quantity,
          oldQuantity,
        });
        const trolley = extractTrolleyFromPayload(json);
        return { ok: true, trolley };
      }

      default:
        throw new Error(`Unknown RPC action: ${String(msg.action)}`);
    }
  }

  if (state.onMessage) {
    window.removeEventListener('message', state.onMessage);
  }
  const messageHandler = (e: MessageEvent) => {
    if (e.source !== window || e.origin !== window.location.origin) return;
    const msg = e.data as BridgeMessageFromUi | undefined;
    if (!msg || msg.source !== BRIDGE_UI_SOURCE || msg.kind !== 'RPC_REQUEST') return;

    void handleRpc(msg)
      .then((data) => {
        const resp: BridgeMessageFromMain = {
          source: BRIDGE_MAIN_SOURCE,
          kind: 'RPC_RESPONSE',
          requestId: msg.requestId,
          ok: true,
          data,
        };
        window.postMessage(resp, window.location.origin);
      })
      .catch((err: unknown) => {
        const resp: BridgeMessageFromMain = {
          source: BRIDGE_MAIN_SOURCE,
          kind: 'RPC_RESPONSE',
          requestId: msg.requestId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
        window.postMessage(resp, window.location.origin);
      });
  };
  state.onMessage = messageHandler;
  window.addEventListener('message', messageHandler);

  // Dead-realm Close fallback: if the extension was unloaded/reloaded and an orphaned overlay
  // remains open whose isolated content script died, clicking Close removes the orphaned root.
  if (state.onCloseClick) {
    window.removeEventListener('click', state.onCloseClick, true);
  }
  const closeClickHandler = (e: MouseEvent) => {
    const path = e.composedPath?.() ?? [];
    const clickedClose = path.some(
      (node) =>
        node instanceof Element && node.getAttribute('data-tfs-close') === 'true'
    );
    if (!clickedClose) return;

    setTimeout(() => {
      const root = document.getElementById('tesco-fast-shim-root');
      if (root?.shadowRoot?.querySelector('.tfs-overlay')) {
        root.remove();
      }
    }, 120);
  };
  state.onCloseClick = closeClickHandler;
  window.addEventListener('click', closeClickHandler, true);
})();
