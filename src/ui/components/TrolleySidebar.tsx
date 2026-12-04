import { useState } from 'preact/hooks';
import type { QueueStateSnapshot } from '../../tesco/queue';
import type { ForgottenSuggestion, TrolleyItem, TrolleyState } from '../../types/domain';
import { formatGbp, formatTimeAgo } from '../format';

interface TrolleySidebarProps {
  trolley: TrolleyState;
  queueState: QueueStateSnapshot;
  forgottenItems: ForgottenSuggestion[];
  onChangeQty: (item: TrolleyItem, nextQty: number) => void;
  onAddForgotten: (item: ForgottenSuggestion) => void;
  onSnoozeForgotten: (productId: string) => void;
  onRefreshTrolley: () => void;
  onSaveAsList: () => void;
  onStartCalibration: () => void;
  onNavigateNative: (path: string) => void;
  onCheckoutClick: () => void;
}

export function TrolleySidebar({
  trolley,
  queueState,
  forgottenItems,
  onChangeQty,
  onAddForgotten,
  onSnoozeForgotten,
  onRefreshTrolley,
  onSaveAsList,
  onStartCalibration,
  onNavigateNative,
  onCheckoutClick,
}: TrolleySidebarProps) {
  const [forgetOpen, setForgetOpen] = useState(true);
  const items = Object.values(trolley.items).filter((i) => i.qty > 0);
  const topForgotten = forgottenItems.slice(0, 5);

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

      {topForgotten.length > 0 && (
        <div
          style={{
            background: '#fffbeb',
            borderBottom: '1px solid #fde68a',
            padding: '8px 12px',
            flexShrink: 0,
          }}
        >
          <button
            type="button"
            style={{
              width: '100%',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              background: 'transparent',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              fontWeight: 800,
              fontSize: '12px',
              color: '#92400e',
            }}
            onClick={() => setForgetOpen((v) => !v)}
          >
            <span>Did you forget? ({forgottenItems.length})</span>
            <span>{forgetOpen ? '▲' : '▼'}</span>
          </button>

          {forgetOpen && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', marginTop: '6px' }}>
              {topForgotten.map((sug) => (
                <div
                  key={sug.productId}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '6px',
                    fontSize: '11.5px',
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontWeight: 600,
                        color: '#0f172a',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                      title={sug.title}
                    >
                      {sug.title}
                    </div>
                    <div style={{ fontSize: '10.5px', color: '#92400e' }}>{sug.reason}</div>
                  </div>
                  <button
                    type="button"
                    className="tfs-btn tfs-btn-primary"
                    style={{ padding: '2px 7px', fontSize: '11px' }}
                    onClick={() => onAddForgotten(sug)}
                    title={`Set trolley qty to ${sug.suggestedQty}`}
                  >
                    + {sug.suggestedQty - sug.currentQty}
                  </button>
                  <button
                    type="button"
                    className="tfs-btn"
                    style={{ padding: '2px 6px', fontSize: '11px' }}
                    onClick={() => onSnoozeForgotten(sug.productId)}
                    title="Snooze suggestion for 5 days"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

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
            onClick={onCheckoutClick}
          >
            Checkout ↗
          </button>
        </div>
      </div>
    </aside>
  );
}
