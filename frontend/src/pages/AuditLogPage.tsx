import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useUi } from '../context/ThemeAndUiContext';

export function AuditLogPage() {
  const { setJsonPayload, addToast } = useUi();
  const qc = useQueryClient();
  const [channel, setChannel] = useState('');

  const { data, error } = useQuery({
    queryKey: ['audit', channel],
    queryFn: () => apiFetch(`/api/audit${channel ? `?channel=${channel}` : ''}`),
  });

  useEffect(() => {
    if (data) setJsonPayload(data);
  }, [data, setJsonPayload]);

  const revertMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/audit/${id}/revert`, { method: 'POST' }),
    onSuccess: () => {
      addToast({ title: 'Audit action reverted', variant: 'success' });
      qc.invalidateQueries({ queryKey: ['audit'] });
    },
    onError: (err: any) => addToast({ title: 'Revert failed', description: err.message, variant: 'error' }),
  });

  if (error) {
    return (
      <div className="p-4 rounded-xl bg-red-500/15 border border-red-500/30 text-red-400 text-sm">
        RBAC Restricted: {(error as Error).message}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Audit Log & One-Click Rollback</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Every change across WEB, PROMPT, AGENT, MCP, EXCEL, and SETUP with before/after JSON snapshots.
          </p>
        </div>
        <select
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
        >
          <option value="">All Channels</option>
          <option value="WEB">WEB</option>
          <option value="PROMPT">PROMPT</option>
          <option value="AGENT">AGENT</option>
          <option value="MCP">MCP</option>
          <option value="EXCEL">EXCEL</option>
          <option value="SETUP">SETUP</option>
        </select>
      </div>

      <div className="space-y-2">
        {(data?.logs ?? []).map((log: any) => {
          const canRevert =
            !log.revertedAt &&
            ['InventoryLevel', 'Product', 'Dashboard'].includes(log.entityType) &&
            !log.action.startsWith('REVERTED:') &&
            !log.action.includes('DENIED');
          return (
            <div key={log.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-400 font-mono font-semibold">
                    {log.channel}
                  </span>
                  <span className="font-bold">{log.action}</span>
                  <span className="text-slate-400">by {log.actorLabel}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-slate-400 font-mono">{log.requestId}</span>
                  {log.revertedAt ? (
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400">Reverted</span>
                  ) : (
                    canRevert && (
                      <button
                        onClick={() => revertMutation.mutate(log.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-500/40 text-amber-400 hover:bg-amber-500/10"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Revert</span>
                      </button>
                    )
                  )}
                </div>
              </div>
              {(log.beforeJson || log.afterJson) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                  {log.beforeJson && (
                    <pre className="p-2 rounded bg-slate-950 text-amber-300 text-[10px] overflow-x-auto max-h-36">
                      BEFORE: {JSON.stringify(log.beforeJson, null, 2)}
                    </pre>
                  )}
                  {log.afterJson && (
                    <pre className="p-2 rounded bg-slate-950 text-emerald-300 text-[10px] overflow-x-auto max-h-36">
                      AFTER: {JSON.stringify(log.afterJson, null, 2)}
                    </pre>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
