import type { CapturedOp, Product, TescoNativeList, TrolleyState } from '../types/domain';

export const BRIDGE_MAIN_SOURCE = 'tesco-shim-main';
export const BRIDGE_UI_SOURCE = 'tesco-shim-ui';

export type RpcAction =
  | 'PING'
  | 'REPLAY_SEARCH'
  | 'FETCH_HTML_SEARCH'
  | 'SYNC_FAVOURITES'
  | 'MUTATE_TROLLEY'
  | 'GET_TROLLEY'
  | 'GET_TAP_STATE'
  | 'SET_SAVED_OPS';

export interface TapCapturedPayload {
  op: CapturedOp;
  products: Product[];
  trolley: TrolleyState | null;
  isFavourites: boolean;
  tescoLists?: TescoNativeList[];
}

export interface BridgeMessageFromMain {
  source: typeof BRIDGE_MAIN_SOURCE;
  kind: 'TAP_CAPTURED' | 'RPC_RESPONSE';
  payload?: TapCapturedPayload;
  requestId?: string;
  ok?: boolean;
  data?: unknown;
  error?: string;
}

export interface BridgeMessageFromUi {
  source: typeof BRIDGE_UI_SOURCE;
  kind: 'RPC_REQUEST';
  requestId: string;
  action: RpcAction;
  payload?: unknown;
}

type PendingResolver = {
  resolve: (val: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

/**
 * Isolated-world RPC client communicating with the MAIN-world network tap via window.postMessage.
 */
export class TapBridge {
  private pending = new Map<string, PendingResolver>();
  private captureListeners = new Set<(payload: TapCapturedPayload) => void>();
  private seq = 0;
  private boundHandler: (e: MessageEvent) => void;

  constructor() {
    this.boundHandler = (e: MessageEvent) => this.handleMessage(e);
    window.addEventListener('message', this.boundHandler);
  }

  destroy(): void {
    window.removeEventListener('message', this.boundHandler);
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('TapBridge destroyed'));
    }
    this.pending.clear();
  }

  onCapture(listener: (payload: TapCapturedPayload) => void): () => void {
    this.captureListeners.add(listener);
    return () => this.captureListeners.delete(listener);
  }

  private handleMessage(e: MessageEvent): void {
    if (e.source !== window || e.origin !== window.location.origin) return;
    const msg = e.data as BridgeMessageFromMain | undefined;
    if (!msg || msg.source !== BRIDGE_MAIN_SOURCE) return;

    if (msg.kind === 'TAP_CAPTURED' && msg.payload) {
      for (const listener of this.captureListeners) {
        listener(msg.payload);
      }
      return;
    }

    if (msg.kind === 'RPC_RESPONSE' && msg.requestId) {
      const entry = this.pending.get(msg.requestId);
      if (!entry) return;
      this.pending.delete(msg.requestId);
      clearTimeout(entry.timer);
      if (msg.ok) {
        entry.resolve(msg.data);
      } else {
        entry.reject(new Error(msg.error ?? 'Bridge RPC failed'));
      }
    }
  }

  call<T = unknown>(action: RpcAction, payload?: unknown, timeoutMs = 15000): Promise<T> {
    const requestId = `req-${Date.now()}-${++this.seq}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`Bridge timeout for ${action}`));
      }, timeoutMs);

      this.pending.set(requestId, {
        resolve: resolve as (val: unknown) => void,
        reject,
        timer,
      });

      const msg: BridgeMessageFromUi = {
        source: BRIDGE_UI_SOURCE,
        kind: 'RPC_REQUEST',
        requestId,
        action,
        payload,
      };
      window.postMessage(msg, window.location.origin);
    });
  }
}
