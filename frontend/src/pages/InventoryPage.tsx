import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Download, Sparkles, SlidersHorizontal } from 'lucide-react';
import { apiFetch, downloadWithAuth } from '../lib/api';
import { useUi } from '../context/ThemeAndUiContext';

export function InventoryPage() {
  const { setJsonPayload, addToast } = useUi();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [locationCode, setLocationCode] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [adjustItem, setAdjustItem] = useState<any | null>(null);
  const [delta, setDelta] = useState('10');
  const [reason, setReason] = useState('Cycle count adjustment');

  const { data, isLoading } = useQuery({
    queryKey: ['inventory', search, locationCode, lowStockOnly],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (locationCode) qs.set('locationCode', locationCode);
      if (lowStockOnly) qs.set('lowStockOnly', 'true');
      return apiFetch(`/api/inventory?${qs.toString()}`);
    },
  });

  const insightsQuery = useQuery({
    queryKey: ['insights'],
    queryFn: () => apiFetch('/api/insights'),
  });

  useEffect(() => {
    if (data) setJsonPayload({ inventory: data, insights: insightsQuery.data });
  }, [data, insightsQuery.data, setJsonPayload]);

  const adjustMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/inventory/adjust', {
        method: 'POST',
        body: JSON.stringify({
          sku: adjustItem.sku,
          locationCodeOrCity: adjustItem.locationCode,
          delta: Number(delta),
          reason,
        }),
      }),
    onSuccess: () => {
      addToast({ title: 'Inventory adjusted & StockMovement recorded', variant: 'success' });
      setAdjustItem(null);
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
    onError: (err: any) => addToast({ title: 'Adjustment blocked', description: err.message, variant: 'error' }),
  });

  const runInsightsMutation = useMutation({
    mutationFn: () => apiFetch('/api/insights/run', { method: 'POST' }),
    onSuccess: () => {
      addToast({ title: 'AI Insights refreshed', variant: 'success' });
      qc.invalidateQueries({ queryKey: ['insights'] });
    },
    onError: (err: any) => addToast({ title: 'Insights error', description: err.message, variant: 'error' }),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Warehouse Inventory & AI Insights</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Variant × Location stock matrix with transactional StockMovement ledger and demand-forecast insights.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => runInsightsMutation.mutate()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{runInsightsMutation.isPending ? 'Analyzing...' : 'Run AI Insights'}</span>
          </button>
          <button
            onClick={() => downloadWithAuth('/api/insights/reorder-draft', 'agentstock_reorder_po_draft.xlsx')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Create Reorder Draft (.xlsx)</span>
          </button>
        </div>
      </div>

      {/* Insights strip */}
      {(insightsQuery.data?.insights?.length ?? 0) > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {insightsQuery.data.insights.slice(0, 6).map((ins: any) => (
            <div key={ins.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-mono text-indigo-400">{ins.type}</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                    ins.severity === 'CRITICAL' ? 'bg-red-500/20 text-red-400' : 'bg-amber-500/20 text-amber-400'
                  }`}
                >
                  {ins.severity}
                </span>
              </div>
              <div className="font-semibold text-xs mt-1">{ins.title}</div>
              <p className="text-[11px] text-slate-400 mt-1">{ins.explanation}</p>
            </div>
          ))}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search SKU or product..."
          className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm outline-none"
        />
        <select
          value={locationCode}
          onChange={(e) => setLocationCode(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
        >
          <option value="">All Warehouses</option>
          {(data?.locations ?? []).map((l: any) => (
            <option key={l.code} value={l.code}>
              {l.city} ({l.code})
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-xs cursor-pointer">
          <input type="checkbox" checked={lowStockOnly} onChange={(e) => setLowStockOnly(e.target.checked)} />
          <span>Low-Stock Only</span>
        </label>
      </div>

      {/* Inventory Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40">
              <th className="p-3">SKU</th>
              <th className="p-3">Product</th>
              <th className="p-3">Warehouse</th>
              <th className="p-3">On Hand</th>
              <th className="p-3">Reserved</th>
              <th className="p-3">Available</th>
              <th className="p-3">Reorder Pt</th>
              <th className="p-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={8} className="p-6 text-center text-slate-400">
                  Loading inventory...
                </td>
              </tr>
            ) : (
              (data?.items ?? []).slice(0, 80).map((row: any) => (
                <tr key={row.id} className="border-b border-slate-100 dark:border-slate-800/60">
                  <td className="p-3 font-mono">{row.sku}</td>
                  <td className="p-3 font-medium">{row.productTitle}</td>
                  <td className="p-3">
                    {row.city} <span className="text-slate-400 font-mono">({row.locationCode})</span>
                  </td>
                  <td className="p-3 font-semibold">{row.quantityOnHand}</td>
                  <td className="p-3 text-slate-400">{row.reserved}</td>
                  <td className="p-3">
                    <span className={`inline-flex items-center gap-1 font-semibold ${row.isLowStock ? 'text-amber-500' : 'text-emerald-500'}`}>
                      {row.isLowStock && <AlertTriangle className="h-3 w-3" />}
                      {row.available}
                    </span>
                  </td>
                  <td className="p-3 text-slate-400">{row.reorderPoint}</td>
                  <td className="p-3 text-right">
                    <button
                      onClick={() => {
                        setAdjustItem(row);
                        setDelta('10');
                        setReason('Replenishment / cycle count');
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      <span>Adjust</span>
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {adjustItem && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setAdjustItem(null)}>
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-bold text-base">Adjust Stock · {adjustItem.sku}</h2>
            <p className="text-xs text-slate-400">
              {adjustItem.productTitle} at {adjustItem.city} ({adjustItem.locationCode}) — current on-hand: {adjustItem.quantityOnHand}
            </p>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Delta (+/- units)</label>
              <input
                type="number"
                value={delta}
                onChange={(e) => setDelta(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Reason (logged to StockMovement)</label>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setAdjustItem(null)} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">
                Cancel
              </button>
              <button
                onClick={() => adjustMutation.mutate()}
                disabled={adjustMutation.isPending}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium"
              >
                {adjustMutation.isPending ? 'Applying...' : 'Confirm Adjustment'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
