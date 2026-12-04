import { useRef, useState } from 'preact/hooks';
import { redactCapturedOp } from '../../tesco/replay';
import type { CacheSyncMeta, CapturedOp, OpRole, ShimSettings } from '../../types/domain';
import { formatTimeAgo } from '../format';

interface InspectorViewProps {
  capturedOps: CapturedOp[];
  settings: ShimSettings;
  cacheMeta: CacheSyncMeta;
  trolleySyncedAt: number | null;
  onUpdateSettings: (patch: Partial<ShimSettings>) => void;
  onRefreshAll: () => Promise<void>;
  onStartCalibration: () => void;
  onExportBackup: () => Promise<string>;
  onImportBackup: (json: string) => Promise<void>;
  onClearCache: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const ROLE_LABELS: Array<{ role: OpRole; label: string; fallbackNote: string }> = [
  { role: 'search', label: 'Live Search', fallbackNote: 'HTML SSR fallback active' },
  { role: 'favourites', label: 'Favourites / Usuals', fallbackNote: 'HTML SSR fallback active' },
  { role: 'basket_get', label: 'Read Trolley', fallbackNote: 'HTML trolley page fallback' },
  { role: 'basket_mutate', label: 'Update Trolley (+/-)', fallbackNote: 'Click Calibrate to capture' },
];

export function InspectorView({
  capturedOps,
  settings,
  cacheMeta,
  trolleySyncedAt,
  onUpdateSettings,
  onRefreshAll,
  onStartCalibration,
  onExportBackup,
  onImportBackup,
  onClearCache,
  onNotify,
}: InspectorViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [diagCopied, setDiagCopied] = useState(false);

  const latestByRole = new Map<OpRole, CapturedOp>();
  for (const op of capturedOps) {
    if (op.role !== 'unknown' && !latestByRole.has(op.role)) {
      latestByRole.set(op.role, op);
    }
  }

  const handleCopyDiagnostics = async () => {
    const safeOps = capturedOps.slice(0, 12).map(redactCapturedOp);
    const text = JSON.stringify(safeOps, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      setDiagCopied(true);
      onNotify('Copied redacted diagnostics JSON to clipboard.');
      setTimeout(() => setDiagCopied(false), 2000);
    } catch {
      onNotify('Clipboard blocked — check browser permissions.');
    }
  };

  const handleDownloadBackup = async () => {
    const json = await onExportBackup();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aisle-be-quick-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Downloaded local backup JSON.');
  };

  return (
    <div>
      <div className="tfs-panel">
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
          <div>
            <h3 className="tfs-panel-title" style={{ marginBottom: '2px' }}>
              Live Endpoint Calibration
            </h3>
            <div style={{ fontSize: '12px', color: '#475569' }}>
              The network tap automatically learns Tesco&apos;s internal GraphQL/REST endpoints as you browse.
            </div>
          </div>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button type="button" className="tfs-btn tfs-btn-accent" onClick={onStartCalibration}>
              ⚡ Calibrate on Native Tesco
            </button>
            <button type="button" className="tfs-btn" onClick={handleCopyDiagnostics}>
              {diagCopied ? 'Copied!' : 'Copy Redacted Diagnostics'}
            </button>
          </div>
        </div>

        <div className="tfs-status-grid">
          {ROLE_LABELS.map(({ role, label, fallbackNote }) => {
            const op = latestByRole.get(role);
            return (
              <div
                key={role}
                className={`tfs-status-card ${op ? 'tfs-status-ok' : 'tfs-status-warn'}`}
              >
                <div style={{ fontWeight: 700, fontSize: '12.5px', color: '#0f172a' }}>{label}</div>
                <div style={{ fontSize: '11.5px', color: op ? '#166534' : '#92400e', marginTop: '3px' }}>
                  {op
                    ? `Captured${op.operationName ? `: ${op.operationName}` : ''} (${formatTimeAgo(op.capturedAt)})`
                    : fallbackNote}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="tfs-panel">
        <h3 className="tfs-panel-title">Settings &amp; Automatic Cache</h3>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'center', marginBottom: '10px' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.autoRefreshCache}
              onChange={(e) =>
                onUpdateSettings({ autoRefreshCache: (e.target as HTMLInputElement).checked })
              }
            />
            Auto-refresh stale cache (search, favourites, trolley)
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.autoOpenOverlay}
              onChange={(e) =>
                onUpdateSettings({ autoOpenOverlay: (e.target as HTMLInputElement).checked })
              }
            />
            Auto-open Aisle Be Quick on Tesco Groceries
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.hideSponsored}
              onChange={(e) =>
                onUpdateSettings({ hideSponsored: (e.target as HTMLInputElement).checked })
              }
            />
            Hide sponsored items by default
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.hideMarketplace}
              onChange={(e) =>
                onUpdateSettings({ hideMarketplace: (e.target as HTMLInputElement).checked })
              }
            />
            Hide Marketplace items by default
          </label>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', alignItems: 'center', marginBottom: '10px' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            Search TTL (min):
            <input
              type="number"
              className="tfs-input-sm"
              style={{ width: '68px' }}
              min={1}
              max={1440}
              value={settings.searchCacheTtlMinutes}
              onChange={(e) =>
                onUpdateSettings({
                  searchCacheTtlMinutes: Math.max(1, Number((e.target as HTMLInputElement).value) || 15),
                })
              }
            />
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            Favourites TTL (min):
            <input
              type="number"
              className="tfs-input-sm"
              style={{ width: '68px' }}
              min={1}
              max={1440}
              value={settings.favouritesCacheTtlMinutes}
              onChange={(e) =>
                onUpdateSettings({
                  favouritesCacheTtlMinutes: Math.max(1, Number((e.target as HTMLInputElement).value) || 60),
                })
              }
            />
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            Prune unused items after (days):
            <input
              type="number"
              className="tfs-input-sm"
              style={{ width: '68px' }}
              min={1}
              max={365}
              value={settings.pruneAfterDays}
              onChange={(e) =>
                onUpdateSettings({
                  pruneAfterDays: Math.max(1, Number((e.target as HTMLInputElement).value) || 30),
                })
              }
            />
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            Queue pacing (ms):
            <input
              type="number"
              className="tfs-input-sm"
              style={{ width: '74px' }}
              min={150}
              max={3000}
              step={50}
              value={settings.queueDelayMs}
              onChange={(e) =>
                onUpdateSettings({
                  queueDelayMs: Math.max(150, Number((e.target as HTMLInputElement).value) || 400),
                })
              }
            />
          </label>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px', fontSize: '12px', color: '#475569', marginBottom: '12px' }}>
          <span>
            Favourites: <strong>{formatTimeAgo(cacheMeta.lastFavouritesSyncAt)}</strong> · Trolley:{' '}
            <strong>{formatTimeAgo(trolleySyncedAt)}</strong> · Cached queries:{' '}
            <strong>{Object.keys(cacheMeta.searchQueryTimestamps).length}</strong>
          </span>
          <button
            type="button"
            className="tfs-btn tfs-btn-accent"
            onClick={() => void onRefreshAll()}
          >
            ↻ Refresh All Now
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          <button type="button" className="tfs-btn tfs-btn-primary" onClick={handleDownloadBackup}>
            Export Backup JSON
          </button>
          <button
            type="button"
            className="tfs-btn"
            onClick={() => fileInputRef.current?.click()}
          >
            Import Backup JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = (e.target as HTMLInputElement).files?.[0];
              if (!file) return;
              void file.text().then(async (txt) => {
                await onImportBackup(txt);
                onNotify('Imported backup successfully.');
              });
            }}
          />
          <button
            type="button"
            className="tfs-btn tfs-btn-danger"
            onClick={() => {
              void onClearCache().then(() => onNotify('Cleared cached catalog & tap history.'));
            }}
          >
            Clear Catalog Cache
          </button>
        </div>
      </div>

      <div className="tfs-panel">
        <h3 className="tfs-panel-title">Recent Captured Requests ({capturedOps.length})</h3>
        {capturedOps.length === 0 ? (
          <div style={{ fontSize: '12px', color: '#64748b' }}>
            No Tesco API requests intercepted in this session yet.
          </div>
        ) : (
          <table className="tfs-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Role</th>
                <th>Operation</th>
                <th>Method</th>
                <th>Status</th>
                <th>Extracted</th>
              </tr>
            </thead>
            <tbody>
              {capturedOps.slice(0, 20).map((op) => (
                <tr key={op.id} className="tfs-row">
                  <td>{formatTimeAgo(op.capturedAt)}</td>
                  <td>
                    <strong>{op.role}</strong>
                  </td>
                  <td style={{ maxWidth: '240px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {op.operationName ?? op.url}
                  </td>
                  <td>{op.method}</td>
                  <td>{op.status}</td>
                  <td>
                    {op.productCount} items · {op.trolleyCount} trolley
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
