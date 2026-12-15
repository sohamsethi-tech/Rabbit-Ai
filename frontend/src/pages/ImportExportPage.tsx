import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UploadCloud, Download, FileSpreadsheet, AlertCircle, CheckCircle2, AlertTriangle } from 'lucide-react';
import { apiFetch, downloadWithAuth } from '../lib/api';
import { useUi } from '../context/ThemeAndUiContext';

export function ImportExportPage() {
  const { setJsonPayload, addToast } = useUi();
  const qc = useQueryClient();
  const [importType, setImportType] = useState<'INVENTORY' | 'SALES'>('INVENTORY');
  const [preview, setPreview] = useState<any | null>(null);
  const [upsertBySku, setUpsertBySku] = useState(true);
  const [skipErrorRows, setSkipErrorRows] = useState(true);

  const jobsQuery = useQuery({
    queryKey: ['excel-jobs'],
    queryFn: () => apiFetch('/api/excel/jobs'),
  });

  useEffect(() => {
    setJsonPayload({ preview, jobs: jobsQuery.data });
  }, [preview, jobsQuery.data, setJsonPayload]);

  const previewMutation = useMutation({
    mutationFn: async (file: File) => {
      const fd = new FormData();
      fd.append('file', file);
      return apiFetch(`/api/excel/preview?type=${importType}`, { method: 'POST', body: fd });
    },
    onSuccess: (res) => {
      setPreview(res);
      addToast({
        title: `Parsed ${res.summary.totalRows} rows`,
        description: `${res.summary.validRows} valid · ${res.summary.warningRows} warnings · ${res.summary.errorRows} errors`,
        variant: res.summary.errorRows > 0 ? 'default' : 'success',
      });
      qc.invalidateQueries({ queryKey: ['excel-jobs'] });
    },
    onError: (err: any) => addToast({ title: 'Upload preview failed', description: err.message, variant: 'error' }),
  });

  const commitMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/excel/commit/${preview.jobId}`, {
        method: 'POST',
        body: JSON.stringify({ upsertBySku, skipErrorRows }),
      }),
    onSuccess: (res) => {
      addToast({
        title: res.idempotentNoop ? 'Idempotent No-Op' : 'Import Committed',
        description: res.message,
        variant: 'success',
      });
      qc.invalidateQueries({ queryKey: ['excel-jobs'] });
    },
    onError: (err: any) => addToast({ title: 'Commit failed', description: err.message, variant: 'error' }),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Excel & CSV Import / Export Centre</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Row-level validation preview, transactional upsert-by-SKU, idempotent re-uploads, and 50k+ streaming exports.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => downloadWithAuth('/api/excel/template/inventory', 'inventory_template.xlsx')}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Inventory Template (.xlsx)
          </button>
          <button
            onClick={() => downloadWithAuth('/api/excel/template/sales', 'sales_template.xlsx')}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Sales Template (.xlsx)
          </button>
        </div>
      </div>

      {/* Upload & Export Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-sm flex items-center gap-2">
              <UploadCloud className="h-4 w-4 text-indigo-500" />
              <span>Upload .xlsx or .csv for Validation Preview</span>
            </h2>
            <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-xs">
              {(['INVENTORY', 'SALES'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setImportType(t)}
                  className={`px-3 py-1 ${importType === t ? 'bg-indigo-600 text-white' : 'bg-transparent'}`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <label className="flex flex-col items-center justify-center p-8 border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-xl cursor-pointer hover:border-indigo-500 transition-colors">
            <FileSpreadsheet className="h-8 w-8 text-indigo-500 mb-2" />
            <span className="text-sm font-medium">
              {previewMutation.isPending ? 'Parsing & validating rows...' : 'Click to select .xlsx or .csv file'}
            </span>
            <span className="text-xs text-slate-400 mt-1">
              Try sample-data/inventory_sample.xlsx or sample-data/inventory_with_errors.xlsx
            </span>
            <input
              type="file"
              accept=".xlsx,.csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) previewMutation.mutate(file);
              }}
            />
          </label>
        </div>

        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
          <h2 className="font-semibold text-sm flex items-center gap-2">
            <Download className="h-4 w-4 text-emerald-500" />
            <span>Formatted Exports</span>
          </h2>
          <p className="text-xs text-slate-400">
            Frozen header rows, typed columns, and chunked streaming for 50k+ sales lines.
          </p>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              onClick={() => downloadWithAuth('/api/excel/export/inventory?format=xlsx', 'agentstock_inventory.xlsx')}
              className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-indigo-500/15 text-xs font-medium"
            >
              Inventory (.xlsx)
            </button>
            <button
              onClick={() => downloadWithAuth('/api/excel/export/inventory?format=csv', 'agentstock_inventory.csv')}
              className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-indigo-500/15 text-xs font-medium"
            >
              Inventory (.csv)
            </button>
            <button
              onClick={() => downloadWithAuth('/api/excel/export/sales?format=xlsx', 'agentstock_sales.xlsx')}
              className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-emerald-500/15 text-xs font-medium"
            >
              Sales (.xlsx)
            </button>
            <button
              onClick={() => downloadWithAuth('/api/excel/export/sales?format=csv', 'agentstock_sales.csv')}
              className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-emerald-500/15 text-xs font-medium"
            >
              Sales (.csv)
            </button>
          </div>
        </div>
      </div>

      {/* Validation Preview */}
      {preview && (
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-sm">
                Validation Preview · {preview.fileName}
                {preview.alreadyCommitted && (
                  <span className="ml-2 px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-400 text-[10px]">
                    Idempotent Duplicate Hash
                  </span>
                )}
              </h3>
              <div className="flex gap-3 text-xs mt-1">
                <span className="text-emerald-500 font-semibold">{preview.summary.validRows} Valid</span>
                <span className="text-amber-500 font-semibold">{preview.summary.warningRows} Warnings</span>
                <span className="text-red-400 font-semibold">{preview.summary.errorRows} Errors</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-xs">
                <input type="checkbox" checked={upsertBySku} onChange={(e) => setUpsertBySku(e.target.checked)} />
                <span>Upsert by SKU</span>
              </label>
              <label className="flex items-center gap-1.5 text-xs">
                <input type="checkbox" checked={skipErrorRows} onChange={(e) => setSkipErrorRows(e.target.checked)} />
                <span>Skip Error Rows</span>
              </label>
              {preview.summary.errorRows > 0 && (
                <button
                  onClick={() => downloadWithAuth(`/api/excel/errors/${preview.jobId}`, `errors_${preview.jobId}.xlsx`)}
                  className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-400 text-xs"
                >
                  Download Error Report (.xlsx)
                </button>
              )}
              <button
                onClick={() => commitMutation.mutate()}
                disabled={commitMutation.isPending}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
              >
                {commitMutation.isPending ? 'Committing...' : 'Commit Import'}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-80">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <th className="p-2">Row</th>
                  <th className="p-2">Status</th>
                  <th className="p-2">SKU</th>
                  <th className="p-2">Location</th>
                  <th className="p-2">Qty</th>
                  <th className="p-2">Reasons</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r: any) => (
                  <tr key={r.rowNumber} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="p-2 font-mono">{r.rowNumber}</td>
                    <td className="p-2">
                      {r.severity === 'VALID' && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                      {r.severity === 'WARNING' && <AlertTriangle className="h-4 w-4 text-amber-500" />}
                      {r.severity === 'ERROR' && <AlertCircle className="h-4 w-4 text-red-500" />}
                    </td>
                    <td className="p-2 font-mono">{String(r.raw.sku ?? '')}</td>
                    <td className="p-2 font-mono">{String(r.raw.location_code ?? '')}</td>
                    <td className="p-2">{String(r.raw.quantity_on_hand ?? r.raw.quantity ?? '')}</td>
                    <td className="p-2 text-red-400">
                      {r.issues.map((i: any) => `[${i.field}] ${i.reason}`).join(' · ') || 'OK'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Import Job History */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <h2 className="font-semibold text-sm mb-3">Recent ImportJobs</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <th className="py-2">File</th>
                <th className="py-2">Type</th>
                <th className="py-2">Status</th>
                <th className="py-2">Valid / Warn / Err</th>
                <th className="py-2">Applied</th>
                <th className="py-2">Hash</th>
              </tr>
            </thead>
            <tbody>
              {(jobsQuery.data?.jobs ?? []).map((j: any) => (
                <tr key={j.id} className="border-b border-slate-100 dark:border-slate-800/60">
                  <td className="py-2 font-medium">{j.fileName}</td>
                  <td className="py-2 font-mono">{j.type}</td>
                  <td className="py-2">{j.status}</td>
                  <td className="py-2">
                    {j.validRows} / {j.warningRows} / {j.errorRows}
                  </td>
                  <td className="py-2 font-semibold">{j.appliedRows}</td>
                  <td className="py-2 font-mono text-slate-400">{j.fileHash.slice(0, 12)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
