import { useState } from 'preact/hooks';
import type { QueueStateSnapshot } from '../../tesco/queue';
import type {
  CheaperAlternative,
  ForgottenSuggestion,
  Product,
  TrolleyItem,
  TrolleyState,
} from '../../types/domain';
import { formatGbp, formatTimeAgo } from '../format';

interface TrolleySidebarProps {
  trolley: TrolleyState;
  productsById?: Map<string, Product>;
  queueState: QueueStateSnapshot;
  forgottenItems: ForgottenSuggestion[];
  cheaperAlternatives: CheaperAlternative[];
  dealsChecking: boolean;
  onChangeQty: (item: TrolleyItem, nextQty: number) => void;
  onAddForgotten: (item: ForgottenSuggestion) => void;
  onSnoozeForgotten: (productId: string) => void;
  onSwapAlternative: (alt: CheaperAlternative) => void;
  onSnoozeSwap: (trolleyItemId: string) => void;
  onFindCheaper: (item: { id?: string; title: string; brand?: string; aisle?: string }) => void;
  onCheckLiveDeals: () => void;
  onRefreshTrolley: () => void;
  onSaveAsList: () => void;
  onStartCalibration: () => void;
  onNavigateNative: (path: string) => void;
  onCheckoutClick: () => void;
}

export function TrolleySidebar({
  trolley,
  productsById,
  queueState,
  forgottenItems,
  cheaperAlternatives,
  dealsChecking,
  onChangeQty,
  onAddForgotten,
  onSnoozeForgotten,
  onSwapAlternative,
  onSnoozeSwap,
  onFindCheaper,
  onCheckLiveDeals,
  onRefreshTrolley,
  onSaveAsList,
  onStartCalibration,
  onNavigateNative,
  onCheckoutClick,
}: TrolleySidebarProps) {
  const [forgetOpen, setForgetOpen] = useState(true);
  const [swapsOpen, setSwapsOpen] = useState(true);
  const items = Object.values(trolley.items).filter((i) => i.qty > 0);
  const topForgotten = forgottenItems.slice(0, 5);
  const altByTrolleyId = new Map(cheaperAlternatives.map((a) => [a.trolleyItemId, a]));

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

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px', color: '#64748b', marginTop: '6px', gap: '6px' }}>
          <span>Last synced: {formatTimeAgo(trolley.syncedAt)}</span>
          {items.length > 0 && (
            <button
              type="button"
              className="tfs-btn"
              style={{ padding: '2px 7px', fontSize: '11px' }}
              disabled={dealsChecking}
              onClick={onCheckLiveDeals}
              title="Search live Tesco for cheaper competing brands & Clubcard deals on items in your trolley"
            >
              {dealsChecking ? 'Checking…' : '🔍 Check Live Deals'}
            </button>
          )}
        </div>
      </div>

      {cheaperAlternatives.length > 0 && (
        <div
          style={{
            background: '#f0fdf4',
            borderBottom: '1px solid #bbf7d0',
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
              color: '#166534',
            }}
            onClick={() => setSwapsOpen((v) => !v)}
          >
            <span>💰 Switch &amp; Save ({cheaperAlternatives.length})</span>
            <span>{swapsOpen ? '▲' : '▼'}</span>
          </button>

          {swapsOpen && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '6px' }}>
              {cheaperAlternatives.slice(0, 4).map((alt) => (
                <div
                  key={alt.trolleyItemId}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '6px',
                    fontSize: '11px',
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontWeight: 700,
                        color: '#0f172a',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                      title={`Swap "${alt.trolleyItemTitle}" for "${alt.alternative.title}"`}
                    >
                      ⇄ {alt.alternative.title}
                    </div>
                    <div style={{ fontSize: '10.5px', color: '#166534' }}>
                      {formatGbp(alt.currentUnitPrice)}/{alt.unitLabel} →{' '}
                      <strong>{formatGbp(alt.altUnitPrice)}/{alt.unitLabel}</strong> (−{alt.savingsPct}%
                      {alt.isClubcardDeal ? ' · Clubcard' : ''})
                    </div>
                  </div>
                  <button
                    type="button"
                    className="tfs-btn tfs-btn-primary"
                    style={{ padding: '2px 7px', fontSize: '11px', background: '#15803d', borderColor: '#15803d' }}
                    onClick={() => onSwapAlternative(alt)}
                    title={`Replace "${alt.trolleyItemTitle}" with "${alt.alternative.title}"`}
                  >
                    Swap
                  </button>
                  <button
                    type="button"
                    className="tfs-btn"
                    style={{ padding: '2px 6px', fontSize: '11px' }}
                    onClick={() => onSnoozeSwap(alt.trolleyItemId)}
                    title="Keep mine (hide suggestion for 5 days)"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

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
            const alt = altByTrolleyId.get(item.productId);
            const thumbUrl = item.imageUrl ?? productsById?.get(item.productId)?.imageUrl;
            return (
              <div key={item.productId} className="tfs-trolley-item">
                {thumbUrl ? (
                  <img className="tfs-thumb-sm" src={thumbUrl} alt="" loading="lazy" />
                ) : (
                  <div className="tfs-thumb-sm-placeholder">—</div>
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="tfs-trolley-item-title">{item.title}</div>
                  <div className="tfs-trolley-item-sub">
                    {formatGbp(unitEff)} each · <strong>{formatGbp(lineTotal)}</strong>
                    {alt && (
                      <span
                        className="tfs-pill tfs-pill-drop"
                        style={{ marginLeft: '5px', cursor: 'pointer' }}
                        onClick={() => onSwapAlternative(alt)}
                        title={`Cheaper: ${alt.alternative.title} (${formatGbp(alt.altUnitPrice)}/${alt.unitLabel}). Click to swap!`}
                      >
                        💰 −{alt.savingsPct}% alt
                      </span>
                    )}
                    <button
                      type="button"
                      className="tfs-btn"
                      style={{ marginLeft: '5px', padding: '0 5px', fontSize: '10.5px' }}
                      onClick={() => onFindCheaper({ id: item.productId, title: item.title })}
                      title="Find cheaper / competing options for this item on live Tesco"
                    >
                      🔍
                    </button>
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
