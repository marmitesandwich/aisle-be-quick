import { Fragment } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { parseQuickTextList } from '../../storage/usuals';
import type {
  Product,
  ShoppingList,
  ShoppingListItem,
  TescoNativeList,
  TrolleyState,
} from '../../types/domain';
import { formatGbp, formatUnitPrice } from '../format';

interface ListsViewProps {
  lists: ShoppingList[];
  products: Product[];
  productsById: Map<string, Product>;
  trolley: TrolleyState;
  tescoLists: TescoNativeList[];
  onCreateList: (name: string) => void;
  onCreateListWithItems: (name: string, items: ShoppingListItem[]) => void;
  onAutoBuildUsuals: () => void;
  onImportTescoList: (tescoList: TescoNativeList) => void;
  onDuplicateList: (id: string) => void;
  onToggleRecurring: (id: string, isRecurring: boolean, cadenceDays: number) => void;
  onRenameList: (id: string, name: string) => void;
  onDeleteList: (id: string) => void;
  onAddProductToList: (listId: string, product: Product) => void;
  onUpdateListItemQty: (listId: string, productId: string, qty: number) => void;
  onRemoveListItem: (listId: string, productId: string) => void;
  onAddAllToTrolley: (list: ShoppingList, mode: 'add' | 'ensure_min') => void;
  onChangeTrolleyQty: (product: Product | { id: string; title: string; price: number | null; clubcardPrice: number | null }, nextQty: number) => void;
}

export function ListsView({
  lists,
  products,
  productsById,
  trolley,
  tescoLists,
  onCreateList,
  onCreateListWithItems,
  onAutoBuildUsuals,
  onImportTescoList,
  onDuplicateList,
  onToggleRecurring,
  onRenameList,
  onDeleteList,
  onAddProductToList,
  onUpdateListItemQty,
  onRemoveListItem,
  onAddAllToTrolley,
  onChangeTrolleyQty,
}: ListsViewProps) {
  const [activeListId, setActiveListId] = useState<string>(lists[0]?.id ?? '');
  const [newName, setNewName] = useState('');
  const [renameDraft, setRenameDraft] = useState('');
  const [itemFilter, setItemFilter] = useState<'all' | 'missing' | 'in_trolley'>('all');
  const [groupByAisle, setGroupByAisle] = useState(false);
  const [quickAddQuery, setQuickAddQuery] = useState('');

  // Paste Text List modal state
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteListName, setPasteListName] = useState('Imported Text List');
  const [pasteText, setPasteText] = useState('');

  // Import Tesco List modal state
  const [tescoImportOpen, setTescoImportOpen] = useState(false);

  const activeList = lists.find((l) => l.id === activeListId) ?? lists[0] ?? null;

  const quickAddMatches = useMemo(() => {
    const q = quickAddQuery.trim().toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    return products
      .filter((p) => {
        const hay = `${p.title} ${p.brand ?? ''} ${p.aisle ?? ''}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      })
      .sort((a, b) => Number(Boolean(b.isFavourite)) - Number(Boolean(a.isFavourite)) || a.title.localeCompare(b.title))
      .slice(0, 8);
  }, [quickAddQuery, products]);

  const parsedTextLines = useMemo(() => {
    if (!pasteOpen || !pasteText.trim()) return [];
    return parseQuickTextList(pasteText, products);
  }, [pasteOpen, pasteText, products]);

  const listMetrics = useMemo(() => {
    if (!activeList) return { estimatedTotal: 0, satisfiedCount: 0, missingCount: 0 };
    let estimatedTotal = 0;
    let satisfiedCount = 0;
    let missingCount = 0;

    for (const item of activeList.items) {
      const p = productsById.get(item.productId);
      const price = p?.clubcardPrice ?? p?.price ?? item.fallbackPrice ?? 0;
      estimatedTotal += price * item.qty;
      const inTrolley = trolley.items[item.productId]?.qty ?? 0;
      if (inTrolley >= item.qty) satisfiedCount += 1;
      else missingCount += 1;
    }
    return { estimatedTotal, satisfiedCount, missingCount };
  }, [activeList, productsById, trolley]);

  const visibleItems = useMemo(() => {
    if (!activeList) return [];
    const filtered = activeList.items.filter((item) => {
      const inTrolley = trolley.items[item.productId]?.qty ?? 0;
      if (itemFilter === 'missing') return inTrolley < item.qty;
      if (itemFilter === 'in_trolley') return inTrolley >= item.qty;
      return true;
    });
    if (!groupByAisle) return filtered;
    return [...filtered].sort((a, b) => {
      const aisleA = productsById.get(a.productId)?.aisle ?? 'Other';
      const aisleB = productsById.get(b.productId)?.aisle ?? 'Other';
      return aisleA.localeCompare(aisleB) || a.fallbackTitle.localeCompare(b.fallbackTitle);
    });
  }, [activeList, itemFilter, groupByAisle, trolley, productsById]);

  const groupedSections = useMemo(() => {
    if (!groupByAisle) {
      return [{ aisle: null as string | null, items: visibleItems }];
    }
    const map = new Map<string, ShoppingListItem[]>();
    for (const item of visibleItems) {
      const aisle = productsById.get(item.productId)?.aisle ?? 'Other / Uncategorised';
      const arr = map.get(aisle) ?? [];
      arr.push(item);
      map.set(aisle, arr);
    }
    return Array.from(map.entries()).map(([aisle, items]) => ({ aisle, items }));
  }, [groupByAisle, visibleItems, productsById]);

  const progressPct =
    activeList && activeList.items.length > 0
      ? Math.round((listMetrics.satisfiedCount / activeList.items.length) * 100)
      : 0;

  return (
    <div className="tfs-two-col">
      <div className="tfs-panel">
        <h3 className="tfs-panel-title">Managed Lists &amp; Templates</h3>
        <div style={{ display: 'flex', gap: '6px', marginBottom: '8px' }}>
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

        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '12px' }}>
          <button
            type="button"
            className="tfs-btn tfs-btn-accent"
            style={{ justifyContent: 'center' }}
            onClick={onAutoBuildUsuals}
            title="Auto-populate a recurring list from your Tesco favourites, purchase dates, and shop history"
          >
            ✨ Auto-Build Usuals
          </button>
          <button
            type="button"
            className="tfs-btn"
            style={{ justifyContent: 'center' }}
            onClick={() => setPasteOpen(true)}
          >
            📋 Paste Text List
          </button>
          {tescoLists.length > 0 && (
            <button
              type="button"
              className="tfs-btn"
              style={{ justifyContent: 'center' }}
              onClick={() => setTescoImportOpen(true)}
            >
              ↓ Import Tesco List ({tescoLists.length})
            </button>
          )}
        </div>

        {lists.length === 0 ? (
          <div style={{ fontSize: '12px', color: '#64748b' }}>
            No lists yet. Click <strong>✨ Auto-Build Usuals</strong> above, paste a text list, or click <strong>Save as List</strong> in the Trolley sidebar.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {lists.map((l) => {
              const inTrolleyCount = l.items.filter(
                (it) => (trolley.items[it.productId]?.qty ?? 0) >= it.qty
              ).length;
              return (
                <button
                  key={l.id}
                  type="button"
                  className={`tfs-list-nav-item ${activeList?.id === l.id ? 'active' : ''}`}
                  onClick={() => {
                    setActiveListId(l.id);
                    setRenameDraft(l.name);
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {l.isRecurring ? '🔁 ' : ''}
                    {l.name}
                  </span>
                  <span className="tfs-tab-count">
                    {inTrolleyCount}/{l.items.length}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="tfs-panel">
        {!activeList ? (
          <div className="tfs-empty">
            Select a list or click <strong>✨ Auto-Build Usuals</strong> to generate a managed recurring checklist from your Tesco history.
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '10px' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                <input
                  type="text"
                  className="tfs-input-sm"
                  style={{ fontWeight: 700 }}
                  value={renameDraft || activeList.name}
                  onInput={(e) => setRenameDraft((e.target as HTMLInputElement).value)}
                  onBlur={() => {
                    const t = renameDraft.trim();
                    if (t && t !== activeList.name) onRenameList(activeList.id, t);
                  }}
                />
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(activeList.isRecurring)}
                    onChange={(e) =>
                      onToggleRecurring(
                        activeList.id,
                        (e.target as HTMLInputElement).checked,
                        activeList.cadenceDays ?? 7
                      )
                    }
                  />
                  🔁 Recurring checklist
                </label>
                {activeList.isRecurring && (
                  <select
                    className="tfs-select"
                    value={activeList.cadenceDays ?? 7}
                    onChange={(e) =>
                      onToggleRecurring(
                        activeList.id,
                        true,
                        Number((e.target as HTMLSelectElement).value) || 7
                      )
                    }
                  >
                    <option value={7}>Weekly (7d)</option>
                    <option value={14}>Fortnightly (14d)</option>
                    <option value={30}>Monthly (30d)</option>
                  </select>
                )}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                <button
                  type="button"
                  className="tfs-btn tfs-btn-accent"
                  disabled={listMetrics.missingCount === 0}
                  onClick={() => onAddAllToTrolley(activeList, 'ensure_min')}
                  title="Adds only missing/short quantities to reach template qty"
                >
                  ⚡ Add Missing ({listMetrics.missingCount})
                </button>
                <button
                  type="button"
                  className="tfs-btn tfs-btn-primary"
                  disabled={activeList.items.length === 0}
                  onClick={() => onAddAllToTrolley(activeList, 'add')}
                >
                  + Add All
                </button>
                <button
                  type="button"
                  className="tfs-btn"
                  onClick={() => onDuplicateList(activeList.id)}
                >
                  Duplicate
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

            {/* Progress bar + filter toolbar */}
            <div style={{ marginBottom: '10px', padding: '8px 10px', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '5px' }}>
                <span>
                  Checklist: <strong>{listMetrics.satisfiedCount} / {activeList.items.length}</strong> in trolley ({progressPct}%)
                </span>
                <span>
                  Est. List Total: <strong>{formatGbp(listMetrics.estimatedTotal)}</strong>
                </span>
              </div>
              <div style={{ height: '6px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden', marginBottom: '8px' }}>
                <div
                  style={{
                    height: '100%',
                    width: `${progressPct}%`,
                    background: progressPct === 100 ? '#16a34a' : '#00539f',
                    transition: 'width 0.2s ease',
                  }}
                />
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                <button
                  type="button"
                  className={`tfs-chip ${itemFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setItemFilter('all')}
                >
                  All ({activeList.items.length})
                </button>
                <button
                  type="button"
                  className={`tfs-chip ${itemFilter === 'missing' ? 'active' : ''}`}
                  onClick={() => setItemFilter('missing')}
                >
                  Missing ({listMetrics.missingCount})
                </button>
                <button
                  type="button"
                  className={`tfs-chip ${itemFilter === 'in_trolley' ? 'active' : ''}`}
                  onClick={() => setItemFilter('in_trolley')}
                >
                  In Trolley ({listMetrics.satisfiedCount})
                </button>
                <button
                  type="button"
                  className={`tfs-chip ${groupByAisle ? 'active' : ''}`}
                  onClick={() => setGroupByAisle((v) => !v)}
                >
                  {groupByAisle ? '✓ ' : ''}Group by Aisle
                </button>
              </div>
            </div>

            {/* Inline Quick-Add Search */}
            <div style={{ position: 'relative', marginBottom: '10px' }}>
              <input
                type="text"
                className="tfs-input-sm"
                style={{ width: '100%' }}
                placeholder="+ Quick-add item to this list from cached catalog / favourites..."
                value={quickAddQuery}
                onInput={(e) => setQuickAddQuery((e.target as HTMLInputElement).value)}
              />
              {quickAddMatches.length > 0 && (
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    top: '100%',
                    zIndex: 10,
                    background: '#ffffff',
                    border: '1px solid #cbd5e1',
                    borderRadius: '6px',
                    boxShadow: '0 10px 24px rgba(0,0,0,0.15)',
                    maxHeight: '240px',
                    overflowY: 'auto',
                  }}
                >
                  {quickAddMatches.map((p) => (
                    <div
                      key={p.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '6px 10px',
                        borderBottom: '1px solid #f1f5f9',
                        gap: '8px',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: '12.5px' }}>
                          {p.isFavourite ? '★ ' : ''}
                          {p.title}
                        </div>
                        <div style={{ fontSize: '11px', color: '#64748b' }}>
                          {formatGbp(p.clubcardPrice ?? p.price)} · {p.aisle ?? 'Grocery'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="tfs-btn tfs-btn-primary"
                        onClick={() => {
                          onAddProductToList(activeList.id, p);
                          setQuickAddQuery('');
                        }}
                      >
                        + Add
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {visibleItems.length === 0 ? (
              <div className="tfs-empty">
                {activeList.items.length === 0
                  ? 'This list is empty. Use the Quick-Add search box above or "+ List" on any product.'
                  : 'No items match this checklist filter.'}
              </div>
            ) : (
              <table className="tfs-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Price</th>
                    <th>Unit</th>
                    <th>In Trolley</th>
                    <th>List Qty</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {groupedSections.map((section) => (
                    <Fragment key={section.aisle ?? 'all'}>
                      {section.aisle && (
                        <tr>
                          <td
                            colSpan={6}
                            style={{
                              background: '#eef4fa',
                              color: '#003366',
                              fontWeight: 700,
                              fontSize: '11.5px',
                              padding: '5px 10px',
                            }}
                          >
                            {section.aisle} ({section.items.length})
                          </td>
                        </tr>
                      )}
                      {section.items.map((item) => {
                        const p = productsById.get(item.productId);
                        const effPrice = p?.clubcardPrice ?? p?.price ?? item.fallbackPrice ?? null;
                        const inTrolley = trolley.items[item.productId]?.qty ?? 0;
                        const isSatisfied = inTrolley >= item.qty;
                        const targetObj = p ?? {
                          id: item.productId,
                          title: item.fallbackTitle,
                          price: item.fallbackPrice ?? null,
                          clubcardPrice: null,
                        };
                        return (
                          <tr key={item.productId} className="tfs-row">
                            <td>
                              <div className="tfs-prod-title">
                                {isSatisfied ? '✓ ' : ''}
                                {p?.title ?? item.fallbackTitle}
                              </div>
                              {!groupByAisle && p?.aisle && (
                                <div style={{ fontSize: '11px', color: '#64748b' }}>{p.aisle}</div>
                              )}
                            </td>
                            <td>{formatGbp(effPrice)}</td>
                            <td className="tfs-unit-price">
                              {p ? formatUnitPrice(p.unitPrice, p.unitOfMeasure) : '—'}
                            </td>
                            <td>
                              {inTrolley <= 0 ? (
                                <button
                                  type="button"
                                  className="tfs-btn tfs-btn-primary"
                                  onClick={() => onChangeTrolleyQty(targetObj, item.qty)}
                                >
                                  + {item.qty}
                                </button>
                              ) : (
                                <div className="tfs-stepper">
                                  <button
                                    type="button"
                                    onClick={() => onChangeTrolleyQty(targetObj, Math.max(0, inTrolley - 1))}
                                  >
                                    −
                                  </button>
                                  <span>{inTrolley}</span>
                                  <button
                                    type="button"
                                    onClick={() => onChangeTrolleyQty(targetObj, inTrolley + 1)}
                                  >
                                    +
                                  </button>
                                </div>
                              )}
                            </td>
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
                    </Fragment>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* Paste Text List Modal */}
      {pasteOpen && (
        <div className="tfs-modal-backdrop" onClick={() => setPasteOpen(false)}>
          <div className="tfs-modal" style={{ width: 'min(540px, 94vw)' }} onClick={(e) => e.stopPropagation()}>
            <h3 className="tfs-panel-title">Paste Shopping List</h3>
            <div style={{ fontSize: '12px', color: '#475569', marginBottom: '8px' }}>
              Enter one item per line (e.g. <code>2x semi skimmed milk</code>, <code>eggs x 2</code>, <code>bananas</code>) to match against your cached catalog.
            </div>
            <input
              type="text"
              className="tfs-input-sm"
              style={{ width: '100%', marginBottom: '8px' }}
              value={pasteListName}
              onInput={(e) => setPasteListName((e.target as HTMLInputElement).value)}
              placeholder="List name..."
            />
            <textarea
              className="tfs-textarea"
              style={{ minHeight: '110px', marginBottom: '8px' }}
              value={pasteText}
              onInput={(e) => setPasteText((e.target as HTMLTextAreaElement).value)}
              placeholder={'2x semi skimmed milk\nWarburtons sliced bread\neggs x 2'}
            />
            {parsedTextLines.length > 0 && (
              <div style={{ maxHeight: '150px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '6px', padding: '6px 8px', marginBottom: '10px', fontSize: '12px' }}>
                {parsedTextLines.map((line, idx) => (
                  <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
                    <span>
                      <strong>{line.qty}×</strong> {line.match ? line.match.title : `${line.rawLine} (no match)`}
                    </span>
                    <span style={{ color: line.match ? '#166534' : '#991b1b', fontWeight: 700 }}>
                      {line.match ? 'Matched' : 'Skipped'}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" className="tfs-btn" onClick={() => setPasteOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="tfs-btn tfs-btn-primary"
                disabled={parsedTextLines.filter((l) => l.match !== null).length === 0}
                onClick={() => {
                  const items: ShoppingListItem[] = parsedTextLines
                    .filter((l): l is { rawLine: string; qty: number; match: Product } => l.match !== null)
                    .map((l) => ({
                      productId: l.match.id,
                      qty: l.qty,
                      fallbackTitle: l.match.title,
                      fallbackPrice: l.match.clubcardPrice ?? l.match.price,
                    }));
                  if (items.length > 0) {
                    onCreateListWithItems(pasteListName.trim() || 'Imported Text List', items);
                    setPasteText('');
                    setPasteOpen(false);
                  }
                }}
              >
                Create List ({parsedTextLines.filter((l) => l.match !== null).length} matched)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Import Native Tesco List Modal */}
      {tescoImportOpen && (
        <div className="tfs-modal-backdrop" onClick={() => setTescoImportOpen(false)}>
          <div className="tfs-modal" onClick={(e) => e.stopPropagation()}>
            <h3 className="tfs-panel-title">Import Tesco Custom List</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '12px' }}>
              {tescoLists.map((tl) => (
                <button
                  key={tl.id}
                  type="button"
                  className="tfs-btn"
                  style={{ justifyContent: 'space-between' }}
                  onClick={() => {
                    onImportTescoList(tl);
                    setTescoImportOpen(false);
                  }}
                >
                  <span>{tl.name}</span>
                  <span>{tl.productIds.length} items</span>
                </button>
              ))}
            </div>
            <div style={{ textAlign: 'right' }}>
              <button type="button" className="tfs-btn" onClick={() => setTescoImportOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
