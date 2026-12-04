import { Fragment } from 'preact';
import type { ProductCheaperHint } from '../../storage/alternatives';
import type { EnrichedProduct } from '../../storage/filtering';
import type { PricePoint, ShoppingList } from '../../types/domain';
import { formatGbp, formatTimeAgo, formatUnitPrice } from '../format';
import { ProductDetailRow } from './ProductDetailRow';

interface ProductListProps {
  products: EnrichedProduct[];
  density: 'table' | 'grid';
  selectedIndex: number;
  expandedProductId: string | null;
  priceHistoryMap: Map<string, PricePoint[]>;
  cheaperAltMap?: Map<string, ProductCheaperHint>;
  lists: ShoppingList[];
  onSelectIndex: (idx: number) => void;
  onToggleExpand: (productId: string) => void;
  onChangeQty: (product: EnrichedProduct, nextQty: number) => void;
  onSaveNote: (productId: string, note: string) => void;
  onToggleHidden: (productId: string, hidden: boolean) => void;
  onAddToList: (listId: string, product: EnrichedProduct) => void;
  onCreateListWithProduct: (name: string, product: EnrichedProduct) => void;
  onOpenListPicker: (product: EnrichedProduct) => void;
  onFindCheaper?: (product: EnrichedProduct) => void;
}

export function ProductList({
  products,
  density,
  selectedIndex,
  expandedProductId,
  priceHistoryMap,
  cheaperAltMap,
  lists,
  onSelectIndex,
  onToggleExpand,
  onChangeQty,
  onSaveNote,
  onToggleHidden,
  onAddToList,
  onCreateListWithProduct,
  onOpenListPicker,
  onFindCheaper,
}: ProductListProps) {
  if (products.length === 0) {
    return (
      <div className="tfs-empty">
        <div style={{ fontWeight: 700, fontSize: '14px', color: '#0f172a', marginBottom: '4px' }}>
          No matching products yet
        </div>
        <div>
          Try switching Search scope to <strong>Live Tesco</strong>, clicking{' '}
          <strong>Sync Favourites</strong>, or browsing a Tesco category page to populate your fast cache.
        </div>
      </div>
    );
  }

  const renderTrendPill = (p: EnrichedProduct) => {
    if (p.priceDelta === null || p.priceDelta === 0) return null;
    if (p.priceDelta < 0) {
      return <span className="tfs-pill tfs-pill-drop">↓ {formatGbp(Math.abs(p.priceDelta))}</span>;
    }
    return <span className="tfs-pill tfs-pill-hike">↑ {formatGbp(p.priceDelta)}</span>;
  };

  const renderCheaperPill = (p: EnrichedProduct) => {
    const hint = cheaperAltMap?.get(p.id);
    if (!hint) return null;
    return (
      <button
        type="button"
        className="tfs-pill tfs-pill-drop"
        style={{ border: 'none', cursor: 'pointer' }}
        onClick={(e) => {
          e.stopPropagation();
          onFindCheaper?.(p);
        }}
        title={`Not cheapest! "${hint.alternative.title}" is ${formatGbp(hint.altUnitPrice)}/${hint.unitLabel} vs ${formatGbp(hint.currentUnitPrice)}/${hint.unitLabel}. Click to find all cheaper options.`}
      >
        💸 Cheaper alt −{hint.savingsPct}%
      </button>
    );
  };

  const renderStepper = (p: EnrichedProduct) => {
    if (p.inTrolleyQty <= 0) {
      return (
        <button
          type="button"
          className="tfs-btn tfs-btn-primary"
          disabled={!p.available}
          onClick={(e) => {
            e.stopPropagation();
            onChangeQty(p, 1);
          }}
        >
          + Add
        </button>
      );
    }
    return (
      <div className="tfs-stepper" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          title="Decrease quantity"
          onClick={() => onChangeQty(p, Math.max(0, p.inTrolleyQty - 1))}
        >
          −
        </button>
        <span>{p.inTrolleyQty}</span>
        <button
          type="button"
          title="Increase quantity"
          onClick={() => onChangeQty(p, p.inTrolleyQty + 1)}
        >
          +
        </button>
      </div>
    );
  };

  if (density === 'grid') {
    return (
      <div>
        <div className="tfs-grid">
          {products.map((p, idx) => (
            <div
              key={p.id}
              className={`tfs-card ${idx === selectedIndex ? 'selected' : ''} ${!p.available ? 'unavailable' : ''}`}
              onClick={() => onSelectIndex(idx)}
            >
              <div className="tfs-card-top">
                {p.imageUrl ? (
                  <img className="tfs-thumb" src={p.imageUrl} alt="" loading="lazy" />
                ) : (
                  <div className="tfs-thumb-placeholder">IMG</div>
                )}
                <div style={{ minWidth: 0 }}>
                  <div className="tfs-prod-title">{p.title}</div>
                  <div className="tfs-prod-sub">
                    {p.aisle && <span>{p.aisle}</span>}
                    {p.isSponsored && <span className="tfs-pill tfs-pill-sponsored">Sponsored</span>}
                    {!p.available && <span className="tfs-pill tfs-pill-oos">Out of stock</span>}
                    {p.isMarketplace && (
                      <span className="tfs-pill tfs-pill-mp">
                        Marketplace{p.sellerName ? `: ${p.sellerName}` : ''}
                      </span>
                    )}
                    {p.meta?.note && <span className="tfs-pill tfs-pill-note">Note</span>}
                    {Date.now() - p.lastSeenAt > 86_400_000 && (
                      <span className="tfs-pill tfs-pill-sponsored">Cached {formatTimeAgo(p.lastSeenAt)}</span>
                    )}
                    {renderCheaperPill(p)}
                    {renderTrendPill(p)}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <div>
                  <span className="tfs-price-main">{formatGbp(p.effectivePrice)}</span>
                  {p.clubcardPrice !== null && p.price !== null && p.price > p.clubcardPrice && (
                    <span className="tfs-price-strike">{formatGbp(p.price)}</span>
                  )}
                  {p.clubcardPrice !== null && (
                    <div style={{ marginTop: '2px' }}>
                      <span className="tfs-pill tfs-pill-cc">
                        Clubcard{p.clubcardSavings > 0 ? ` −${formatGbp(p.clubcardSavings)}` : ''}
                      </span>
                    </div>
                  )}
                </div>
                <div className="tfs-unit-price">{formatUnitPrice(p.unitPrice, p.unitOfMeasure)}</div>
              </div>

              <div className="tfs-card-footer">
                {renderStepper(p)}
                <div style={{ display: 'flex', gap: '4px' }}>
                  {onFindCheaper && (
                    <button
                      type="button"
                      className="tfs-btn"
                      title="Find cheaper / competing brands sorted by lowest unit price"
                      onClick={(e) => {
                        e.stopPropagation();
                        onFindCheaper(p);
                      }}
                    >
                      🔍 Cheaper
                    </button>
                  )}
                  <button
                    type="button"
                    className="tfs-btn"
                    title="Add to custom list"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenListPicker(p);
                    }}
                  >
                    + List
                  </button>
                  <button
                    type="button"
                    className="tfs-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleExpand(p.id);
                    }}
                  >
                    {expandedProductId === p.id ? 'Less' : 'Info'}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
        {expandedProductId && (() => {
          const target = products.find((p) => p.id === expandedProductId);
          if (!target) return null;
          return (
            <div className="tfs-panel" style={{ marginTop: '12px', padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '8px 14px', fontWeight: 700, background: '#e6f0fa', color: '#003366' }}>
                {target.title}
              </div>
              <ProductDetailRow
                product={target}
                history={priceHistoryMap.get(target.id) ?? []}
                lists={lists}
                onSaveNote={onSaveNote}
                onToggleHidden={onToggleHidden}
                onAddToList={onAddToList}
                onCreateListWithProduct={onCreateListWithProduct}
              />
            </div>
          );
        })()}
      </div>
    );
  }

  return (
    <table className="tfs-table">
      <thead>
        <tr>
          <th>Product</th>
          <th>Unit Price</th>
          <th>Price</th>
          <th>Trend</th>
          <th>Trolley</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        {products.map((p, idx) => {
          const isExpanded = expandedProductId === p.id;
          return (
            <Fragment key={p.id}>
              <tr
                className={`tfs-row ${idx === selectedIndex ? 'selected' : ''} ${!p.available ? 'unavailable' : ''}`}
                onClick={() => onSelectIndex(idx)}
              >
                <td>
                  <div className="tfs-prod-cell">
                    {p.imageUrl ? (
                      <img className="tfs-thumb" src={p.imageUrl} alt="" loading="lazy" />
                    ) : (
                      <div className="tfs-thumb-placeholder">IMG</div>
                    )}
                    <div>
                      <div className="tfs-prod-title">{p.title}</div>
                      <div className="tfs-prod-sub">
                        {p.aisle && <span>{p.aisle}</span>}
                        {p.isFavourite && <span>★ Fav</span>}
                        {p.isSponsored && <span className="tfs-pill tfs-pill-sponsored">Sponsored</span>}
                        {!p.available && <span className="tfs-pill tfs-pill-oos">Out of stock</span>}
                        {p.isMarketplace && (
                          <span className="tfs-pill tfs-pill-mp">
                            Marketplace{p.sellerName ? `: ${p.sellerName}` : ''}
                          </span>
                        )}
                        {p.meta?.hidden && <span className="tfs-pill tfs-pill-sponsored">Hidden</span>}
                        {Date.now() - p.lastSeenAt > 86_400_000 && (
                          <span className="tfs-pill tfs-pill-sponsored">Cached {formatTimeAgo(p.lastSeenAt)}</span>
                        )}
                        {p.meta?.note && (
                          <span className="tfs-pill tfs-pill-note" title={p.meta.note}>
                            Note: {p.meta.note.slice(0, 26)}
                            {p.meta.note.length > 26 ? '…' : ''}
                          </span>
                        )}
                        {renderCheaperPill(p)}
                      </div>
                    </div>
                  </div>
                </td>
                <td>
                  <span className="tfs-unit-price">{formatUnitPrice(p.unitPrice, p.unitOfMeasure)}</span>
                </td>
                <td>
                  <div className="tfs-price-main">
                    {formatGbp(p.effectivePrice)}
                    {p.clubcardPrice !== null && p.price !== null && p.price > p.clubcardPrice && (
                      <span className="tfs-price-strike">{formatGbp(p.price)}</span>
                    )}
                  </div>
                  {p.clubcardPrice !== null && (
                    <span className="tfs-pill tfs-pill-cc">
                      Clubcard{p.clubcardSavings > 0 ? ` save ${formatGbp(p.clubcardSavings)}` : ''}
                    </span>
                  )}
                </td>
                <td>{renderTrendPill(p) ?? <span style={{ color: '#94a3b8' }}>—</span>}</td>
                <td>{renderStepper(p)}</td>
                <td>
                  <div style={{ display: 'flex', gap: '4px' }} onClick={(e) => e.stopPropagation()}>
                    {onFindCheaper && (
                      <button
                        type="button"
                        className="tfs-btn"
                        title="Find cheaper / competing brands sorted by lowest unit price"
                        onClick={() => onFindCheaper(p)}
                      >
                        🔍 Cheaper
                      </button>
                    )}
                    <button
                      type="button"
                      className="tfs-btn"
                      title="Expand price history & notes"
                      onClick={() => onToggleExpand(p.id)}
                    >
                      {isExpanded ? '▲' : '▼'}
                    </button>
                    <button
                      type="button"
                      className="tfs-btn"
                      title="Add to custom list"
                      onClick={() => onOpenListPicker(p)}
                    >
                      + List
                    </button>
                    <button
                      type="button"
                      className="tfs-btn"
                      title={p.meta?.hidden ? 'Unhide item' : 'Hide item'}
                      onClick={() => onToggleHidden(p.id, !p.meta?.hidden)}
                    >
                      {p.meta?.hidden ? 'Show' : 'Hide'}
                    </button>
                  </div>
                </td>
              </tr>
              {isExpanded && (
                <tr>
                  <td colSpan={6} style={{ padding: 0 }}>
                    <ProductDetailRow
                      product={p}
                      history={priceHistoryMap.get(p.id) ?? []}
                      lists={lists}
                      onSaveNote={onSaveNote}
                      onToggleHidden={onToggleHidden}
                      onAddToList={onAddToList}
                      onCreateListWithProduct={onCreateListWithProduct}
                    />
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
