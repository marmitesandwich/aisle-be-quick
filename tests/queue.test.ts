import { describe, expect, it, vi } from 'vitest';
import { TrolleyMutationQueue } from '../src/tesco/queue';

describe('TrolleyMutationQueue', () => {
  it('coalesces rapid quantity edits for the same product into a single execution', async () => {
    const executed: Array<{ id: string; qty: number; prev: number }> = [];
    const queue = new TrolleyMutationQueue(
      async (item) => {
        executed.push({ id: item.productId, qty: item.targetQty, prev: item.previousQty });
        return { ok: true };
      },
      { delayMs: 10 }
    );

    // Enqueue 3 rapid updates on product A before drain runs next tick
    queue.enqueue({ productId: 'A', targetQty: 1, previousQty: 0 });
    queue.enqueue({ productId: 'A', targetQty: 2, previousQty: 1 });
    queue.enqueue({ productId: 'A', targetQty: 3, previousQty: 2 });

    await vi.waitFor(() => {
      expect(queue.getSnapshot().status).toBe('idle');
    });

    expect(executed).toEqual([{ id: 'A', qty: 3, prev: 0 }]);
  });

  it('transitions to needs_calibration and clears queue when uncalibrated', async () => {
    const queue = new TrolleyMutationQueue(
      async () => ({ ok: false, needsCalibration: true, error: 'Not calibrated' }),
      { delayMs: 10 }
    );

    queue.enqueue({ productId: 'A', targetQty: 1, previousQty: 0 });
    queue.enqueue({ productId: 'B', targetQty: 2, previousQty: 0 });

    await vi.waitFor(() => {
      expect(queue.getSnapshot().status).toBe('needs_calibration');
    });
    expect(queue.getSnapshot().pendingCount).toBe(0);
  });
});
