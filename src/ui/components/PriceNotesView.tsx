import { useState } from 'preact/hooks';
import { computePriceDelta } from '../../storage/filtering';
import type { ItemMeta, PricePoint, Product } from '../../types/domain';
import { formatGbp } from '../format';
import { PriceSparkline } from './ProductDetailRow';

interface PriceNotesViewProps {
  products: Product[];
  priceHistoryMap: Map<string, PricePoint[]>;
  itemMetaMap: Map<string, ItemMeta>;
  onSaveNote: (productId: string, note: string) => void;
  onToggleHidden: (productId: string, hidden: boolean) => void;
}

export function PriceNotesView({
  products,
  priceHistoryMap,
  itemMetaMap,
  onSaveNote,
  onToggleHidden,
}: PriceNotesViewProps) {
  const [subTab, setSubTab] = useState<'prices' | 'notes' | 'hidden'>('prices');
  const byId = new Map(products.map((p) => [p.id, p]));

  const trackedWithChanges = products
    .map((p) => {
      const history = priceHistoryMap.get(p.id) ?? [];
      const delta = computePriceDelta(p, history);
      return { product: p, history, delta };
    })
    .filter((x) => x.history.length > 1)
    .sort((a, b) => (a.delta ?? 0) - (b.delta ?? 0));

  const notedItems = Array.from(itemMetaMap.values()).filter((m) => m.note.trim().length > 0);
  const hiddenItems = Array.from(itemMetaMap.values()).filter((m) => m.hidden);

  return (
    <div>
      <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
        <button
          type="button"
          className={`tfs-chip ${subTab === 'prices' ? 'active' : ''}`}
          onClick={() => setSubTab('prices')}
        >
          Price Changes ({trackedWithChanges.length})
        </button>
        <button
          type="button"
          className={`tfs-chip ${subTab === 'notes' ? 'active' : ''}`}
          onClick={() => setSubTab('notes')}
        >
          Noted Items ({notedItems.length})
        </button>
        <button
          type="button"
          className={`tfs-chip ${subTab === 'hidden' ? 'active' : ''}`}
          onClick={() => setSubTab('hidden')}
        >
          Hidden Items ({hiddenItems.length})
        </button>
      </div>

      {subTab === 'prices' && (
        <div className="tfs-panel">
          <h3 className="tfs-panel-title">Observed Price History & Drops</h3>
          {trackedWithChanges.length === 0 ? (
            <div className="tfs-empty">
              Multi-point price history appears automatically as prices change across your visits and searches.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {trackedWithChanges.map(({ product, history, delta }) => (
                <div
                  key={product.id}
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '12px',
                    paddingBottom: '10px',
                    borderBottom: '1px solid #f1f5f9',
                  }}
                >
                  <div style={{ minWidth: '220px', flex: 1 }}>
                    <div className="tfs-prod-title">{product.title}</div>
                    <div style={{ fontSize: '12px', color: '#475569', marginTop: '3px' }}>
                      Current: <strong>{formatGbp(product.clubcardPrice ?? product.price)}</strong>{' '}
                      {delta !== null && delta < 0 && (
                        <span className="tfs-pill tfs-pill-drop">↓ {formatGbp(Math.abs(delta))}</span>
                      )}
                      {delta !== null && delta > 0 && (
                        <span className="tfs-pill tfs-pill-hike">↑ {formatGbp(delta)}</span>
                      )}
                    </div>
                  </div>
                  <PriceSparkline points={history} />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'notes' && (
        <div className="tfs-panel">
          <h3 className="tfs-panel-title">Personal Item Notes</h3>
          {notedItems.length === 0 ? (
            <div className="tfs-empty">
              No notes saved yet. Click ▼ on any product row to add a note.
            </div>
          ) : (
            <table className="tfs-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Note</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {notedItems.map((meta) => {
                  const p = byId.get(meta.productId);
                  return (
                    <tr key={meta.productId} className="tfs-row">
                      <td className="tfs-prod-title">{p?.title ?? `Product ${meta.productId}`}</td>
                      <td>{meta.note}</td>
                      <td>
                        <button
                          type="button"
                          className="tfs-btn tfs-btn-danger"
                          onClick={() => onSaveNote(meta.productId, '')}
                        >
                          Clear Note
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {subTab === 'hidden' && (
        <div className="tfs-panel">
          <h3 className="tfs-panel-title">Hidden Products</h3>
          {hiddenItems.length === 0 ? (
            <div className="tfs-empty">
              No hidden items. Use the <strong>Hide</strong> button on any product you never want to see again.
            </div>
          ) : (
            <table className="tfs-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Note</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {hiddenItems.map((meta) => {
                  const p = byId.get(meta.productId);
                  return (
                    <tr key={meta.productId} className="tfs-row">
                      <td className="tfs-prod-title">{p?.title ?? `Product ${meta.productId}`}</td>
                      <td>{meta.note || '—'}</td>
                      <td>
                        <button
                          type="button"
                          className="tfs-btn tfs-btn-primary"
                          onClick={() => onToggleHidden(meta.productId, false)}
                        >
                          Unhide
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
