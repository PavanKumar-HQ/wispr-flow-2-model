import React, { useState, useEffect, useCallback } from 'react';
import { HardDrive, RefreshCw, Sparkles, CheckCircle2, Cpu, MemoryStick, ShieldCheck } from 'lucide-react';
import { safeInvoke } from '../../lib/ipc';

interface SystemTelemetry {
  cpu_percent: number;
  battery_percent: number;
  is_charging: boolean;
  memory_pressure_pct: number;
}

interface StorageCategoryFinding {
  id: string;
  name: string;
  description: string;
  size_mb: number;
  path_display: string;
  is_safe: boolean;
}

interface SystemCleanResult {
  ram_reclaimed_mb: number;
  disk_cache_cleared_mb: number;
  summary_headline: string;
  items_cleaned: string[];
}

function formatSize(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb} MB`;
}

export const SystemCleanerWidget: React.FC = () => {
  const [telemetry, setTelemetry] = useState<SystemTelemetry | null>(null);
  const [findings, setFindings] = useState<StorageCategoryFinding[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isScanning, setIsScanning] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [result, setResult] = useState<SystemCleanResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshTelemetry = useCallback(async () => {
    try {
      const t = await safeInvoke<SystemTelemetry>('get_system_telemetry_cmd');
      if (t) setTelemetry(t);
    } catch {
      // ignore in browser preview
    }
  }, []);

  const handleScan = useCallback(async () => {
    setIsScanning(true);
    setError(null);
    setResult(null);
    try {
      await refreshTelemetry();
      const list = await safeInvoke<StorageCategoryFinding[]>('scan_mac_storage_cmd');
      if (Array.isArray(list)) {
        setFindings(list);
        setSelectedIds(new Set(list.filter((f) => f.is_safe && f.size_mb > 0).map((f) => f.id)));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsScanning(false);
    }
  }, [refreshTelemetry]);

  useEffect(() => {
    refreshTelemetry();
  }, [refreshTelemetry]);

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleClean = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setIsCleaning(true);
    setError(null);
    try {
      const res = await safeInvoke<SystemCleanResult>('clean_mac_storage_categories_cmd', {
        categoryIds: ids,
      });
      setResult(res);
      await refreshTelemetry();
      const refreshed = await safeInvoke<StorageCategoryFinding[]>('scan_mac_storage_cmd').catch(() => null);
      if (Array.isArray(refreshed)) {
        setFindings(refreshed);
        setSelectedIds(new Set(refreshed.filter((f) => f.is_safe && f.size_mb > 0).map((f) => f.id)));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsCleaning(false);
    }
  };

  const totalSelectedMb = findings
    .filter((f) => selectedIds.has(f.id))
    .reduce((acc, f) => acc + f.size_mb, 0);

  return (
    <div className="bg-white dark:bg-darkTealSurface rounded-2xl p-4 sm:p-5 border border-charcoal/15 dark:border-darkTealBorder shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-darkTeal/10 dark:bg-darkTealElevated border border-darkTeal/15">
            <HardDrive className="w-4 h-4 text-darkTeal dark:text-amber" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-darkTeal dark:text-cream">System Storage &amp; RAM Cleaner</h3>
            <p className="text-[11px] text-charcoal/60 dark:text-sage">
              Scan real macOS caches, build artifacts, and memory pressure before cleaning.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleScan}
            disabled={isScanning || isCleaning}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-stone-50 hover:bg-stone-100 dark:bg-darkTealElevated border border-charcoal/20 text-xs font-bold text-darkTeal dark:text-cream cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            <span>{isScanning ? 'Scanning...' : 'Scan Device'}</span>
          </button>

          <button
            type="button"
            onClick={handleClean}
            disabled={isCleaning || isScanning || selectedIds.size === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-darkTeal hover:bg-[#0D6E67] text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-45"
          >
            <Sparkles className={`w-3.5 h-3.5 text-amber ${isCleaning ? 'animate-pulse' : ''}`} />
            <span>
              {isCleaning
                ? 'Cleaning...'
                : totalSelectedMb > 0
                ? `Clean (${formatSize(totalSelectedMb)})`
                : 'Clean Selected'}
            </span>
          </button>
        </div>
      </div>

      {/* Live Device Metrics */}
      {telemetry && (
        <div className="grid grid-cols-2 gap-3">
          <div className="p-3 rounded-xl bg-stone-50 dark:bg-darkTealElevated/60 border border-charcoal/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-charcoal/75 dark:text-cream">
              <MemoryStick className="w-4 h-4 text-darkTeal dark:text-amber" />
              <span>RAM Usage</span>
            </div>
            <span className="font-mono text-sm font-extrabold text-darkTeal dark:text-cream">
              {telemetry.memory_pressure_pct >= 0 ? `${telemetry.memory_pressure_pct}%` : '—'}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-stone-50 dark:bg-darkTealElevated/60 border border-charcoal/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-charcoal/75 dark:text-cream">
              <Cpu className="w-4 h-4 text-terracotta" />
              <span>CPU Load</span>
            </div>
            <span className="font-mono text-sm font-extrabold text-charcoal dark:text-cream">
              {`${Math.round(telemetry.cpu_percent)}%`}
            </span>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-terracotta/10 border border-terracotta/30 text-xs text-terracotta font-medium">
          {error}
        </div>
      )}

      {result && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/40 text-xs space-y-1">
          <div className="flex items-center gap-1.5 font-bold text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4" />
            <span>
              {result.summary_headline ||
                `Cleared ${formatSize(result.disk_cache_cleared_mb)} disk cache · ${formatSize(result.ram_reclaimed_mb)} RAM reclaimed`}
            </span>
          </div>
          {result.items_cleaned?.length > 0 && (
            <ul className="pl-5 list-disc text-[11px] text-emerald-900/80 dark:text-emerald-200/80">
              {result.items_cleaned.slice(0, 5).map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Findings List */}
      {findings.length === 0 ? (
        <div className="py-7 px-4 rounded-xl border border-dashed border-charcoal/15 bg-stone-50/60 dark:bg-darkTealElevated/30 text-center space-y-1">
          <ShieldCheck className="w-5 h-5 text-darkTeal/50 mx-auto" />
          <p className="text-xs font-semibold text-charcoal/70 dark:text-cream">
            Click <strong>Scan Device</strong> to inspect real caches and build folders
          </p>
          <p className="text-[11px] text-charcoal/50 dark:text-sage">
            Nothing is deleted until you review and confirm selected categories.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-charcoal/10 dark:divide-darkTealBorder rounded-xl border border-charcoal/12 overflow-hidden">
          {findings.map((item) => {
            const checked = selectedIds.has(item.id);
            return (
              <label
                key={item.id}
                className="flex items-start justify-between gap-3 p-3 bg-white dark:bg-darkTealSurface hover:bg-stone-50 dark:hover:bg-darkTealElevated/40 cursor-pointer transition-colors"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={item.size_mb === 0}
                    onChange={() => toggleId(item.id)}
                    className="mt-0.5 accent-darkTeal cursor-pointer"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-charcoal dark:text-cream">{item.name}</span>
                      {item.is_safe && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[9px] font-bold text-emerald-700 uppercase">
                          Safe
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-charcoal/60 dark:text-sage mt-0.5">{item.description}</p>
                    <p className="text-[10px] font-mono text-charcoal/45 dark:text-sage/70 truncate mt-0.5">{item.path_display}</p>
                  </div>
                </div>
                <span className="text-xs font-mono font-bold text-darkTeal dark:text-amber shrink-0">
                  {formatSize(item.size_mb)}
                </span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
};
