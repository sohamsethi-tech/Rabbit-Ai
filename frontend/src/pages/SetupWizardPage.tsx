import React, { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Wand2, CheckCircle2, SkipForward } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useUi } from '../context/ThemeAndUiContext';

export function SetupWizardPage() {
  const { setJsonPayload, addToast } = useUi();
  const [brandUrl, setBrandUrl] = useState('https://blackberrys.com');
  const [uploadPath, setUploadPath] = useState('./sample-data/inventory_sample.xlsx');
  const [shopifyDryRun, setShopifyDryRun] = useState(true);
  const [report, setReport] = useState<any | null>(null);

  useEffect(() => {
    setJsonPayload(report);
  }, [report, setJsonPayload]);

  const setupMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/setup/brand', {
        method: 'POST',
        body: JSON.stringify({ brandUrl, uploadPath, shopifyDryRun }),
      }),
    onSuccess: (res) => {
      setReport(res);
      addToast({ title: 'Brand Setup Pipeline completed', variant: 'success' });
    },
    onError: (err: any) => addToast({ title: 'Setup failed', description: err.message, variant: 'error' }),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Brand Setup Wizard (7-Stage Pipeline)</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Takes a brand URL + inventory upload, builds the base e-commerce export/Shopify push, and generates agent.json, llms.txt, mcp.json, and a fresh read-only agent key.
        </p>
      </div>

      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-slate-400 block mb-1">Target D2C Brand URL</label>
            <input
              value={brandUrl}
              onChange={(e) => setBrandUrl(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400 block mb-1">Inventory / Sales Upload Path</label>
            <input
              value={uploadPath}
              onChange={(e) => setUploadPath(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
            />
          </div>
        </div>
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={shopifyDryRun} onChange={(e) => setShopifyDryRun(e.target.checked)} />
          <span>Shopify Admin GraphQL Dry-Run (gracefully falls back to products_export.csv if Shopify env vars are unset)</span>
        </label>
        <button
          onClick={() => setupMutation.mutate()}
          disabled={setupMutation.isPending}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
        >
          <Wand2 className="h-3.5 w-3.5" />
          <span>{setupMutation.isPending ? 'Running 7 Stages...' : 'Run Brand Setup Pipeline'}</span>
        </button>
      </div>

      {report && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
            <h2 className="font-semibold text-sm">Pipeline Stages</h2>
            {report.stages.map((s: any) => (
              <div key={s.stage} className="flex items-start justify-between gap-3 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 text-xs">
                <div className="flex items-start gap-2">
                  {s.status === 'completed' ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
                  ) : (
                    <SkipForward className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-semibold">
                      Stage {s.stage}: {s.name}
                    </div>
                    <div className="text-slate-400 mt-0.5">{s.detail}</div>
                  </div>
                </div>
                <span className="font-mono text-[10px] text-slate-400">{s.durationMs}ms</span>
              </div>
            ))}
          </div>

          <div className="p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/5 text-xs space-y-2">
            <div className="font-bold text-emerald-400">Generated Agentic Artifacts & Fresh Credential</div>
            <pre className="p-3 rounded bg-slate-950 text-slate-200 overflow-x-auto">
              {JSON.stringify(
                {
                  urls: report.urls,
                  generatedArtifacts: report.generatedArtifacts,
                  freshAgentCredential: report.freshAgentCredential,
                },
                null,
                2
              )}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
