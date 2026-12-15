import React, { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { Send, Check, RotateCcw, ShieldAlert, HelpCircle, Upload, Download } from 'lucide-react';
import { apiFetch, downloadWithAuth } from '../lib/api';
import { useUi } from '../context/ThemeAndUiContext';

const EXAMPLE_PROMPTS = [
  'Add a new product Oxford Shirt Blue, SKU BB-OX-001, price 2499, 40 units in Delhi',
  'Show all products with fewer than 10 units',
  'Update the price of SKU BB-OX-001 to 2299',
  'Reduce stock of the black chinos in Mumbai by 5, reason damaged',
  'Delete all discontinued products with zero stock',
  'Export low stock items for Mumbai as Excel',
  'Show monthly revenue by category for the last 6 months',
];

interface ConsoleEntry {
  id: string;
  prompt: string;
  response: any;
  confirmed?: boolean;
  undone?: boolean;
}

export function PromptConsolePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { setJsonPayload, addToast } = useUi();
  const [input, setInput] = useState(searchParams.get('q') || '');
  const [entries, setEntries] = useState<ConsoleEntry[]>([]);
  const [dragActive, setDragActive] = useState(false);

  useEffect(() => {
    setJsonPayload(entries);
  }, [entries, setJsonPayload]);

  const planMutation = useMutation({
    mutationFn: (promptText: string) =>
      apiFetch('/api/prompt/plan', {
        method: 'POST',
        body: JSON.stringify({ prompt: promptText }),
      }),
    onSuccess: (res, promptText) => {
      setEntries((prev) => [{ id: res.promptRunId || String(Date.now()), prompt: promptText, response: res }, ...prev]);
      setInput('');
    },
    onError: (err: any) => addToast({ title: 'Prompt failed', description: err.message, variant: 'error' }),
  });

  const confirmMutation = useMutation({
    mutationFn: (runId: string) => apiFetch(`/api/prompt/confirm/${runId}`, { method: 'POST' }),
    onSuccess: (res, runId) => {
      setEntries((prev) =>
        prev.map((e) =>
          e.response.promptRunId === runId
            ? { ...e, confirmed: true, response: { ...e.response, status: res.status, executionResult: res.executionResult } }
            : e
        )
      );
      addToast({ title: 'Plan executed', description: 'AuditLog & StockMovement updated. Undo is available.', variant: 'success' });
    },
    onError: (err: any) => addToast({ title: 'Confirm failed', description: err.message, variant: 'error' }),
  });

  const undoMutation = useMutation({
    mutationFn: (runId: string) => apiFetch(`/api/prompt/undo/${runId}`, { method: 'POST' }),
    onSuccess: (res, runId) => {
      setEntries((prev) => prev.map((e) => (e.response.promptRunId === runId ? { ...e, undone: true } : e)));
      addToast({ title: 'Action Reverted (Undo)', description: `Reverted ${res.revertedCount} audit record(s).`, variant: 'success' });
    },
    onError: (err: any) => addToast({ title: 'Undo failed', description: err.message, variant: 'error' }),
  });

  const handleDropFile = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    try {
      const preview = await apiFetch('/api/excel/preview?type=INVENTORY', { method: 'POST', body: fd });
      setEntries((prev) => [
        {
          id: preview.jobId,
          prompt: `Upload file: ${file.name}`,
          response: {
            status: 'EXECUTED',
            intentSummary: `Parsed ${preview.summary.totalRows} rows (${preview.summary.validRows} valid, ${preview.summary.errorRows} errors).`,
            executionResult: preview,
          },
        },
        ...prev,
      ]);
      addToast({ title: 'File parsed from Prompt Console', description: 'Visit Import/Export to commit or inspect.', variant: 'success' });
    } catch (err: any) {
      addToast({ title: 'Upload failed', description: err.message, variant: 'error' });
    }
  };

  return (
    <div
      className="space-y-4"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        const f = e.dataTransfer.files?.[0];
        if (f) handleDropFile(f);
      }}
    >
      <div>
        <h1 className="text-xl font-bold">Prompt Console (Safe Typed-Tool Execution)</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Natural-language CRUD, uploads, exports, and dashboards. LLM never writes SQL — every mutation shows a Plan Preview & Diff, Confirm gate, and AuditLog Undo.
        </p>
      </div>

      {/* Prompt Input */}
      <div
        className={`p-4 rounded-xl border ${
          dragActive ? 'border-indigo-500 bg-indigo-500/10' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
        } space-y-3`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (input.trim()) planMutation.mutate(input.trim());
          }}
          className="flex gap-2"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Type a command (e.g. 'Add a new product Oxford Shirt Blue, SKU BB-OX-001, price 2499, 40 units in Delhi') or drop an .xlsx file..."
            className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm outline-none focus:border-indigo-500"
          />
          <label className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs flex items-center gap-1 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800">
            <Upload className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Attach .xlsx</span>
            <input
              type="file"
              accept=".xlsx,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleDropFile(f);
              }}
            />
          </label>
          <button
            type="submit"
            disabled={planMutation.isPending}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium inline-flex items-center gap-1.5"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{planMutation.isPending ? 'Planning...' : 'Run'}</span>
          </button>
        </form>

        <div className="flex flex-wrap gap-1.5">
          {EXAMPLE_PROMPTS.map((ex) => (
            <button
              key={ex}
              onClick={() => setInput(ex)}
              className="text-[11px] px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-indigo-500/20 text-slate-600 dark:text-slate-300 transition-colors"
            >
              {ex}
            </button>
          ))}
        </div>
      </div>

      {/* Results Timeline */}
      <div className="space-y-4">
        {entries.map((entry) => {
          const r = entry.response;
          const downloadUrl = r.executionResult?.downloadUrl;
          const createdDashId = r.executionResult?.dashboard?.id;

          return (
            <div key={entry.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-sm">“{entry.prompt}”</div>
                <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                  {r.provider || 'agentstock'} · {r.status}
                </span>
              </div>

              <div className="text-xs text-slate-500 dark:text-slate-300">{r.intentSummary}</div>

              {r.permissionError && (
                <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/30 text-red-400 text-xs flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>{r.permissionError}</span>
                </div>
              )}

              {r.clarificationQuestion && (
                <div className="p-3 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-400 text-xs flex items-center gap-2">
                  <HelpCircle className="h-4 w-4 shrink-0" />
                  <span>{r.clarificationQuestion}</span>
                </div>
              )}

              {/* Plan Preview & Diff */}
              {r.requiresConfirmation && !entry.confirmed && (
                <div className="p-3 rounded-lg border border-indigo-500/40 bg-indigo-500/5 space-y-3">
                  <div className="text-xs font-bold text-indigo-400">
                    Plan Preview (Confirmation Required)
                  </div>
                  {(r.previews || []).map((p: any, i: number) => (
                    <div key={i} className="p-2.5 rounded bg-slate-950/60 border border-slate-800 text-xs space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold text-indigo-300">{p.tool}</span>
                        <span className="text-[11px] text-slate-400">Affected records: {p.affectedCount}</span>
                      </div>
                      <div>{p.summary}</div>
                      <pre className="text-[11px] text-emerald-300 overflow-x-auto">
                        {JSON.stringify(p.affectedRecords, null, 2)}
                      </pre>
                    </div>
                  ))}
                  <div className="flex gap-2">
                    <button
                      onClick={() => confirmMutation.mutate(r.promptRunId)}
                      disabled={confirmMutation.isPending}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>{confirmMutation.isPending ? 'Executing...' : 'Confirm & Execute'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Executed Result + Undo */}
              {r.executionResult && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {entry.confirmed && !entry.undone && (
                      <button
                        onClick={() => undoMutation.mutate(r.promptRunId)}
                        disabled={undoMutation.isPending}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 text-amber-400 hover:bg-amber-500/10 text-xs font-medium"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>{undoMutation.isPending ? 'Reverting...' : 'Undo Action'}</span>
                      </button>
                    )}
                    {entry.undone && (
                      <span className="px-2 py-1 rounded bg-emerald-500/15 text-emerald-400 text-xs">
                        ✓ Reverted via AuditLog
                      </span>
                    )}
                    {downloadUrl && (
                      <button
                        onClick={() => downloadWithAuth(downloadUrl, 'agentstock_export.xlsx')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download Generated Export</span>
                      </button>
                    )}
                    {createdDashId && (
                      <button
                        onClick={() => navigate('/dashboards')}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium"
                      >
                        Open Saved Dashboard →
                      </button>
                    )}
                  </div>
                  <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 text-[11px] overflow-x-auto max-h-64">
                    {JSON.stringify(r.executionResult, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
