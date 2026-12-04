import { useState } from 'preact/hooks';
import type { EnrichedProduct } from '../../storage/filtering';
import type { PricePoint, ShoppingList } from '../../types/domain';
import { formatGbp, formatShortDate } from '../format';

interface PriceSparklineProps {
  points: PricePoint[];
}

export function PriceSparkline({ points }: PriceSparklineProps) {
  if (points.length === 0) {
    return <div style={{ color: '#64748b', fontSize: '12px' }}>No price history recorded yet.</div>;
  }

  const values = points.map((p) => p.clubcardPrice ?? p.price ?? 0);
  const regValues = points.map((p) => p.price ?? p.clubcardPrice ?? 0);
  const allVals = [...values, ...regValues];
  const minVal = Math.min(...allVals);
  const maxVal = Math.max(...allVals);
  const span = maxVal - minVal || 0.1;

  const width = 220;
  const height = 58;
  const pad = 6;

  const toCoords = (vals: number[]) =>
    vals.map((v, idx) => {
      const x =
        vals.length === 1
          ? width / 2
          : pad + (idx / (vals.length - 1)) * (width - pad * 2);
      const y = height - pad - ((v - minVal) / span) * (height - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

  const effCoords = toCoords(values);
  const regCoords = toCoords(regValues);

  return (
    <div>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '6px' }}
      >
        {regCoords.length > 1 && (
          <polyline
            fill="none"
            stroke="#94a3b8"
            strokeWidth="1.5"
            strokeDasharray="3 2"
            points={regCoords.join(' ')}
          />
        )}
        {effCoords.length > 1 ? (
          <polyline
            fill="none"
            stroke="#00539f"
            strokeWidth="2.2"
            points={effCoords.join(' ')}
          />
        ) : null}
        {effCoords.map((pt, i) => {
          const [cx, cy] = pt.split(',');
          return <circle key={i} cx={cx} cy={cy} r="3" fill="#003366" />;
        })}
      </svg>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: '#475569', marginTop: '3px' }}>
        <span>Min: {formatGbp(minVal)}</span>
        <span>Max: {formatGbp(maxVal)}</span>
        <span>{points.length} obs</span>
      </div>
      <div style={{ fontSize: '10.5px', color: '#64748b', marginTop: '2px' }}>
        First: {formatShortDate(points[0].recordedAt)} · Latest: {formatShortDate(points[points.length - 1].recordedAt)}
      </div>
    </div>
  );
}

interface ProductDetailRowProps {
  product: EnrichedProduct;
  history: PricePoint[];
  lists: ShoppingList[];
  onSaveNote: (productId: string, note: string) => void;
  onToggleHidden: (productId: string, hidden: boolean) => void;
  onAddToList: (listId: string, product: EnrichedProduct) => void;
  onCreateListWithProduct: (name: string, product: EnrichedProduct) => void;
}

export function ProductDetailRow({
  product,
  history,
  lists,
  onSaveNote,
  onToggleHidden,
  onAddToList,
  onCreateListWithProduct,
}: ProductDetailRowProps) {
  const [noteDraft, setNoteDraft] = useState(product.meta?.note ?? '');
  const [selectedListId, setSelectedListId] = useState(lists[0]?.id ?? '');
  const [newListName, setNewListName] = useState('');

  return (
    <div className="tfs-detail-box">
      <div>
        <div style={{ fontWeight: 700, fontSize: '12px', marginBottom: '4px', color: '#003366' }}>
          Price History
        </div>
        <PriceSparkline points={history} />
      </div>

      <div>
        <div style={{ fontWeight: 700, fontSize: '12px', marginBottom: '4px', color: '#003366' }}>
          Personal Note
        </div>
        <textarea
          className="tfs-textarea"
          value={noteDraft}
          placeholder="e.g. Kids prefer this one, freeze extras, avoid brand X..."
          onInput={(e) => setNoteDraft((e.target as HTMLTextAreaElement).value)}
        />
        <div style={{ display: 'flex', gap: '8px', marginTop: '6px', alignItems: 'center' }}>
          <button
            type="button"
            className="tfs-btn tfs-btn-primary"
            onClick={() => onSaveNote(product.id, noteDraft.trim())}
          >
            Save Note
          </button>
          <button
            type="button"
            className="tfs-btn"
            onClick={() => onToggleHidden(product.id, !product.meta?.hidden)}
          >
            {product.meta?.hidden ? 'Unhide Item' : 'Hide Item'}
          </button>
          {product.productUrl && (
            <a
              href={product.productUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="tfs-btn"
              style={{ textDecoration: 'none' }}
            >
              Open on Tesco ↗
            </a>
          )}
        </div>
      </div>

      <div>
        <div style={{ fontWeight: 700, fontSize: '12px', marginBottom: '4px', color: '#003366' }}>
          Add to Shopping List
        </div>
        {lists.length > 0 ? (
          <div style={{ display: 'flex', gap: '6px', marginBottom: '8px' }}>
            <select
              className="tfs-select"
              style={{ flex: 1 }}
              value={selectedListId}
              onChange={(e) => setSelectedListId((e.target as HTMLSelectElement).value)}
            >
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.items.length})
                </option>
              ))}
            </select>
            <button
              type="button"
              className="tfs-btn tfs-btn-accent"
              onClick={() => {
                if (selectedListId) onAddToList(selectedListId, product);
              }}
            >
              + List
            </button>
          </div>
        ) : null}
        <div style={{ display: 'flex', gap: '6px' }}>
          <input
            type="text"
            className="tfs-input-sm"
            style={{ flex: 1 }}
            placeholder="New list name..."
            value={newListName}
            onInput={(e) => setNewListName((e.target as HTMLInputElement).value)}
          />
          <button
            type="button"
            className="tfs-btn"
            onClick={() => {
              const trimmed = newListName.trim();
              if (!trimmed) return;
              onCreateListWithProduct(trimmed, product);
              setNewListName('');
            }}
          >
            Create
          </button>
        </div>
      </div>
    </div>
  );
}
