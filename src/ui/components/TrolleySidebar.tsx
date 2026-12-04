import type { QueueStateSnapshot } from '../../tesco/queue';
import type { TrolleyItem, TrolleyState } from '../../types/domain';
import { formatGbp, formatTimeAgo } from '../format';

interface TrolleySidebarProps {
  trolley: TrolleyState;
  queueState: QueueStateSnapshot;
  onChangeQty: (item: TrolleyItem, nextQty: number) => void;
  onRefreshTrolley: () => void;
  onSaveAsList: () => void;
  onStartCalibration: () => void;
  onNavigateNative: (path: string) => void;
}

export function TrolleySidebar({
  trolley,
  queueState,
  onChangeQty,
  onRefreshTrolley,
  onSaveAsList,
  onStartCalibration,
  onNavigateNative,
}: TrolleySidebarProps) {
  const items = Object.values(trolley.items).filter((i) => i.qty > 0);

  return (
    <aside className="tfs-sidebar">
      <div className="tfs-sidebar-header">
        <div className="tfs-sidebar-title">
          <span>Quick Trolley ({trolley.totalCount})</span>
          <span
            className="tfs-pill"
            style={{
              background:
                queueState.status === 'needs_calibration'
                  ? '#fef3c7'
                  : queueState.status === 'error'
                    ? '#fee2e2'
                    : queueState.status === 'syncing'
                      ? '#dbeafe'
                      : '#dcfce7',
              color:
                queueState.status === 'needs_calibration'
                  ? '#92400e'
                  : queueState.status === 'error'
                    ? '#991b1b'
                    : queueState.status === 'syncing'
                      ? '#1e40af'
                      : '#166534',
            }}
          >
            {queueState.status === 'syncing'
              ? `Syncing (${queueState.pendingCount + 1})`
              : queueState.status === 'needs_calibration'
                ? 'Needs Calibration'
                : queueState.status === 'error'
                  ? 'Sync Error'
                  : 'Ready'}
          </span>
        </div>

        <div className="tfs-sidebar-metrics">
          <div className="tfs-metric-box">
            <div className="tfs-metric-label">Est. Total</div>
            <div className="tfs-metric-val">{formatGbp(trolley.subtotal)}</div>
          </div>
          <div className="tfs-metric-box">
            <div className="tfs-metric-label">Clubcard Saved</div>
            <div className="tfs-metric-val" style={{ color: '#166534' }}>
              {formatGbp(trolley.clubcardSavings)}
            </div>
          </div>
        </div>

        {queueState.status === 'needs_calibration' && (
          <div style={{ marginTop: '8px' }}>
            <button
              type="button"
              className="tfs-btn tfs-btn-accent"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={onStartCalibration}
            >
              ⚡ Calibrate Live Trolley (1 Click)
            </button>
          </div>
        )}

        <div style={{ fontSize: '11px', color: '#64748b', marginTop: '6px' }}>
          Last synced: {formatTimeAgo(trolley.syncedAt)}
        </div>
      </div>

      <div className="tfs-sidebar-list">
        {items.length === 0 ? (
          <div style={{ textAlign: 'center', color: '#64748b', padding: '24px 8px', fontSize: '12px' }}>
            Your tracked trolley is empty. Click <strong>Refresh</strong> to sync from Tesco or add items from the left.
          </div>
        ) : (
          items.map((item) => {
            const unitEff = item.clubcardPrice ?? item.price;
            const lineTotal = item.lineCost ?? (unitEff !== null ? unitEff * item.qty : null);
            return (
              <div key={item.productId} className="tfs-trolley-item">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="tfs-trolley-item-title">{item.title}</div>
                  <div className="tfs-trolley-item-sub">
                    {formatGbp(unitEff)} each · <strong>{formatGbp(lineTotal)}</strong>
                  </div>
                </div>
                <div className="tfs-stepper">
                  <button type="button" onClick={() => onChangeQty(item, Math.max(0, item.qty - 1))}>
                    −
                  </button>
                  <span>{item.qty}</span>
                  <button type="button" onClick={() => onChangeQty(item, item.qty + 1)}>
                    +
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="tfs-sidebar-footer">
        <div className="tfs-row-btns">
          <button type="button" className="tfs-btn" onClick={onRefreshTrolley}>
            ↻ Refresh
          </button>
          <button
            type="button"
            className="tfs-btn"
            disabled={items.length === 0}
            onClick={onSaveAsList}
          >
            Save as List
          </button>
        </div>
        <div className="tfs-row-btns">
          <button
            type="button"
            className="tfs-btn tfs-btn-primary"
            onClick={() => onNavigateNative('/groceries/en-GB/slots/delivery')}
          >
            Book Slot ↗
          </button>
          <button
            type="button"
            className="tfs-btn tfs-btn-accent"
            onClick={() => onNavigateNative('/groceries/en-GB/trolley')}
          >
            Checkout ↗
          </button>
        </div>
      </div>
    </aside>
  );
}
