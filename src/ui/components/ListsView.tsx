import { useState } from 'preact/hooks';
import type { Product, ShoppingList, TrolleyState } from '../../types/domain';
import { formatGbp, formatUnitPrice } from '../format';

interface ListsViewProps {
  lists: ShoppingList[];
  productsById: Map<string, Product>;
  trolley: TrolleyState;
  onCreateList: (name: string) => void;
  onRenameList: (id: string, name: string) => void;
  onDeleteList: (id: string) => void;
  onUpdateListItemQty: (listId: string, productId: string, qty: number) => void;
  onRemoveListItem: (listId: string, productId: string) => void;
  onAddAllToTrolley: (list: ShoppingList, mode: 'add' | 'ensure_min') => void;
}

export function ListsView({
  lists,
  productsById,
  trolley,
  onCreateList,
  onRenameList,
  onDeleteList,
  onUpdateListItemQty,
  onRemoveListItem,
  onAddAllToTrolley,
}: ListsViewProps) {
  const [activeListId, setActiveListId] = useState<string>(lists[0]?.id ?? '');
  const [newName, setNewName] = useState('');
  const [renameDraft, setRenameDraft] = useState('');

  const activeList = lists.find((l) => l.id === activeListId) ?? lists[0] ?? null;

  const estimatedTotal = activeList
    ? activeList.items.reduce((sum, item) => {
        const p = productsById.get(item.productId);
        const price = p?.clubcardPrice ?? p?.price ?? item.fallbackPrice ?? 0;
        return sum + price * item.qty;
      }, 0)
    : 0;

  return (
    <div className="tfs-two-col">
      <div className="tfs-panel">
        <h3 className="tfs-panel-title">Your Lists & Templates</h3>
        <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }}>
          <input
            type="text"
            className="tfs-input-sm"
            style={{ flex: 1 }}
            placeholder="e.g. Weekly Essentials"
            value={newName}
            onInput={(e) => setNewName((e.target as HTMLInputElement).value)}
          />
          <button
            type="button"
            className="tfs-btn tfs-btn-primary"
            onClick={() => {
              const trimmed = newName.trim();
              if (!trimmed) return;
              onCreateList(trimmed);
              setNewName('');
            }}
          >
            New
          </button>
        </div>

        {lists.length === 0 ? (
          <div style={{ fontSize: '12px', color: '#64748b' }}>
            No lists yet. Create one above or click <strong>Save as List</strong> in the Trolley sidebar.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {lists.map((l) => (
              <button
                key={l.id}
                type="button"
                className={`tfs-list-nav-item ${activeList?.id === l.id ? 'active' : ''}`}
                onClick={() => {
                  setActiveListId(l.id);
                  setRenameDraft(l.name);
                }}
              >
                <span>{l.name}</span>
                <span className="tfs-tab-count">{l.items.length}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="tfs-panel">
        {!activeList ? (
          <div className="tfs-empty">Select or create a custom shopping list to manage reusable weekly templates.</div>
        ) : (
          <div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input
                  type="text"
                  className="tfs-input-sm"
                  value={renameDraft || activeList.name}
                  onInput={(e) => setRenameDraft((e.target as HTMLInputElement).value)}
                  onBlur={() => {
                    const t = renameDraft.trim();
                    if (t && t !== activeList.name) onRenameList(activeList.id, t);
                  }}
                />
                <span style={{ fontSize: '12px', color: '#64748b' }}>
                  Est. {formatGbp(estimatedTotal)} · {activeList.items.length} items
                </span>
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  className="tfs-btn tfs-btn-accent"
                  disabled={activeList.items.length === 0}
                  onClick={() => onAddAllToTrolley(activeList, 'ensure_min')}
                  title="Sets each item in trolley to at least the list quantity"
                >
                  ⚡ Top-up Trolley
                </button>
                <button
                  type="button"
                  className="tfs-btn tfs-btn-primary"
                  disabled={activeList.items.length === 0}
                  onClick={() => onAddAllToTrolley(activeList, 'add')}
                  title="Adds list quantities onto current trolley quantities"
                >
                  + Add All to Trolley
                </button>
                <button
                  type="button"
                  className="tfs-btn tfs-btn-danger"
                  onClick={() => onDeleteList(activeList.id)}
                >
                  Delete
                </button>
              </div>
            </div>

            {activeList.items.length === 0 ? (
              <div className="tfs-empty">
                This list is empty. Use <strong>+ List</strong> on any product row in Search or Favourites.
              </div>
            ) : (
              <table className="tfs-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Cached Price</th>
                    <th>Unit Price</th>
                    <th>In Trolley</th>
                    <th>Template Qty</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {activeList.items.map((item) => {
                    const p = productsById.get(item.productId);
                    const effPrice = p?.clubcardPrice ?? p?.price ?? item.fallbackPrice ?? null;
                    const inTrolley = trolley.items[item.productId]?.qty ?? 0;
                    return (
                      <tr key={item.productId} className="tfs-row">
                        <td>
                          <div className="tfs-prod-title">{p?.title ?? item.fallbackTitle}</div>
                        </td>
                        <td>{formatGbp(effPrice)}</td>
                        <td className="tfs-unit-price">
                          {p ? formatUnitPrice(p.unitPrice, p.unitOfMeasure) : '—'}
                        </td>
                        <td>{inTrolley}</td>
                        <td>
                          <div className="tfs-stepper">
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateListItemQty(activeList.id, item.productId, Math.max(1, item.qty - 1))
                              }
                            >
                              −
                            </button>
                            <span>{item.qty}</span>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateListItemQty(activeList.id, item.productId, item.qty + 1)
                              }
                            >
                              +
                            </button>
                          </div>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="tfs-btn tfs-btn-danger"
                            onClick={() => onRemoveListItem(activeList.id, item.productId)}
                          >
                            Remove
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
    </div>
  );
}
