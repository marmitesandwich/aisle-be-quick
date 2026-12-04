import type { TrolleyState } from '../types/domain';

export interface QueuedMutation {
  productId: string;
  tpnb?: string;
  tpnc?: string;
  targetQty: number;
  previousQty: number;
  title?: string;
}

export type QueueSyncStatus = 'idle' | 'syncing' | 'needs_calibration' | 'error';

export interface QueueStateSnapshot {
  status: QueueSyncStatus;
  pendingCount: number;
  lastError?: string;
}

export interface MutationExecResult {
  ok: boolean;
  needsCalibration?: boolean;
  trolley?: TrolleyState;
  error?: string;
}

export type MutationExecutor = (item: QueuedMutation) => Promise<MutationExecResult>;

/**
 * Coalesces rapid quantity edits per product and spaces requests politely.
 */
export class TrolleyMutationQueue {
  private readonly pending = new Map<string, QueuedMutation>();
  private readonly executor: MutationExecutor;
  private delayMs: number;
  private coalesceMs: number;
  private coalesceTimer: ReturnType<typeof setTimeout> | null = null;
  private processing = false;
  private status: QueueSyncStatus = 'idle';
  private lastError: string | undefined;
  private listeners = new Set<(state: QueueStateSnapshot) => void>();
  private onTrolleyUpdate?: (trolley: TrolleyState) => void;

  constructor(
    executor: MutationExecutor,
    opts?: { delayMs?: number; coalesceMs?: number; onTrolleyUpdate?: (trolley: TrolleyState) => void }
  ) {
    this.executor = executor;
    this.delayMs = opts?.delayMs ?? 400;
    this.coalesceMs = opts?.coalesceMs ?? 80;
    this.onTrolleyUpdate = opts?.onTrolleyUpdate;
  }

  setDelayMs(delayMs: number): void {
    this.delayMs = Math.max(100, delayMs);
  }

  subscribe(listener: (state: QueueStateSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): QueueStateSnapshot {
    return {
      status: this.status,
      pendingCount: this.pending.size,
      lastError: this.lastError,
    };
  }

  enqueue(mutation: QueuedMutation): void {
    const existing = this.pending.get(mutation.productId);
    if (existing) {
      // Coalesce to the latest targetQty while preserving original previousQty
      this.pending.set(mutation.productId, {
        ...existing,
        ...mutation,
        previousQty: existing.previousQty,
      });
    } else {
      this.pending.set(mutation.productId, mutation);
    }

    if (this.status === 'needs_calibration' || this.status === 'error') {
      this.lastError = undefined;
    }
    this.status = 'syncing';
    this.emit();
    this.scheduleDrain();
  }

  clear(): void {
    if (this.coalesceTimer) {
      clearTimeout(this.coalesceTimer);
      this.coalesceTimer = null;
    }
    this.pending.clear();
    this.status = 'idle';
    this.lastError = undefined;
    this.emit();
  }

  private scheduleDrain(): void {
    if (this.processing) return;
    if (this.coalesceTimer) {
      clearTimeout(this.coalesceTimer);
    }
    this.coalesceTimer = setTimeout(() => {
      this.coalesceTimer = null;
      void this.drain();
    }, this.coalesceMs);
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    this.processing = true;

    try {
      while (this.pending.size > 0) {
        const firstEntry = this.pending.entries().next();
        if (firstEntry.done) break;
        const [productId, item] = firstEntry.value;
        this.pending.delete(productId);

        this.status = 'syncing';
        this.emit();

        const res = await this.executor(item);
        if (res.trolley && this.onTrolleyUpdate) {
          this.onTrolleyUpdate(res.trolley);
        }

        if (!res.ok) {
          if (res.needsCalibration) {
            this.status = 'needs_calibration';
            this.lastError = res.error ?? 'Trolley mutation endpoint not yet calibrated.';
            this.pending.clear();
            this.emit();
            return;
          }
          this.status = 'error';
          this.lastError = res.error ?? 'Failed to update trolley item.';
        }

        if (this.pending.size > 0) {
          await this.sleep(this.delayMs);
        }
      }

      if (this.status === 'syncing') {
        this.status = 'idle';
        this.lastError = undefined;
      }
      this.emit();
    } finally {
      this.processing = false;
    }
  }
}
