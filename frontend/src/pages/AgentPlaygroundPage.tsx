import React, { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Play, CheckCircle2, XCircle, Clock } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useUi } from '../context/ThemeAndUiContext';

export function AgentPlaygroundPage() {
  const { setJsonPayload, addToast } = useUi();
  const [agentName, setAgentName] = useState<'agent-ops' | 'agent-readonly'>('agent-ops');
  const [taskPrompt, setTaskPrompt] = useState('Find items about to stock out and raise their reorder points');
  const [result, setResult] = useState<any | null>(null);

  useEffect(() => {
    setJsonPayload(result);
  }, [result, setJsonPayload]);

  const runMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/agents/playground/run', {
        method: 'POST',
        body: JSON.stringify({ agentName, taskPrompt }),
      }),
    onSuccess: (res) => {
      setResult(res);
      addToast({ title: 'Agent Playground run completed', variant: 'success' });
    },
    onError: (err: any) => addToast({ title: 'Playground error', description: err.message, variant: 'error' }),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Agent Playground</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Watch an autonomous agent authenticate via OAuth2 client_credentials, inspect low-stock SKUs, and attempt scope-checked mutations live.
        </p>
      </div>

      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <select
            value={agentName}
            onChange={(e) => setAgentName(e.target.value as any)}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
          >
            <option value="agent-ops">agent-ops (catalog:read, inventory:read/write, sales:read)</option>
            <option value="agent-readonly">agent-readonly (read-only — write will be DENIED)</option>
          </select>
          <input
            value={taskPrompt}
            onChange={(e) => setTaskPrompt(e.target.value)}
            className="md:col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
          />
        </div>
        <button
          onClick={() => runMutation.mutate()}
          disabled={runMutation.isPending}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
        >
          <Play className="h-3.5 w-3.5" />
          <span>{runMutation.isPending ? 'Running Agent...' : 'Run Autonomous Agent Task'}</span>
        </button>
      </div>

      {result && (
        <div className="space-y-3">
          {(result.timeline || []).map((step: any) => (
            <div key={step.step} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {step.status === 'ok' ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <XCircle className="h-4 w-4 text-red-500" />
                  )}
                  <span className="font-bold text-sm">
                    Step {step.step}: {step.phase}
                  </span>
                </div>
                <span className="text-xs font-mono text-slate-400 inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" /> {step.latencyMs}ms
                </span>
              </div>
              <div className="text-xs font-mono text-indigo-400">{step.tool}</div>
              <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 text-[11px] overflow-x-auto max-h-56">
                {JSON.stringify(step.detail, null, 2)}
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
