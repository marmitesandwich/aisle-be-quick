export function formatGbp(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `£${val.toFixed(2)}`;
}

export function formatUnitPrice(unitPrice: number | null | undefined, uom?: string): string {
  if (unitPrice === null || unitPrice === undefined || !Number.isFinite(unitPrice)) return '—';
  const pricePart = unitPrice < 1 ? `${Math.round(unitPrice * 100)}p` : `£${unitPrice.toFixed(2)}`;
  return uom ? `${pricePart}/${uom}` : pricePart;
}

export function formatShortDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

export function formatTimeAgo(ts: number | null | undefined): string {
  if (!ts) return 'Never';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return formatShortDate(ts);
}
