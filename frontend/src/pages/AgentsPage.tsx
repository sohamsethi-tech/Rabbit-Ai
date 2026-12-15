import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, KeyRound, Plus, ShieldOff, Radio } from 'lucide-react';
import { API_BASE, apiFetch, getAccessToken } from '../lib/api';
import { useUi } from '../context/ThemeAndUiContext';

export function AgentsPage() {
  const { setJsonPayload, addToast } = useUi();
  const qc = useQueryClient();

  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newScopes, setNewScopes] = useState<string[]>(['catalog:read', 'inventory:read', 'sales:read']);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [liveEvents, setLiveEvents] = useState<any[]>([]);

  const { data, isLoading } = useQuery({
    queryKey: ['agents'],
    queryFn: () => apiFetch('/api/agents'),
  });

  useEffect(() => {
    if (data) setJsonPayload(data);
  }, [data, setJsonPayload]);

  // Connect to Live Agent Activity SSE stream
  useEffect(() => {
    const token = getAccessToken();
    if (!token) return;
    const ctrl = new AbortController();

    const connect = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/agents/activity/stream`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: ctrl.signal,
        });
        const reader = res.body?.getReader();
        if (!reader) return;
        const decoder = new TextDecoder();
        let buf = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            if (line.startsWith('data: ')) {
              try {
                const ev = JSON.parse(line.slice(6));
                setLiveEvents((prev) => [ev, ...prev].slice(0, 30));
              } catch {
                // ignore keepalive
              }
            }
          }
        }
      } catch {
        // stream closed
      }
    };
    connect();
    return () => ctrl.abort();
  }, []);

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/agents', {
        method: 'POST',
        body: JSON.stringify({ name: newName, description: newDesc, scopes: newScopes }),
      }),
    onSuccess: (res) => {
      setRevealedKey(res.apiKeyOnce);
      setNewName('');
      setNewDesc('');
      addToast({ title: 'Agent registered', description: 'Copy API key now — shown once.', variant: 'success' });
      qc.invalidateQueries({ queryKey: ['agents'] });
    },
    onError: (err: any) => addToast({ title: 'Failed', description: err.message, variant: 'error' }),
  });

  const rotateKeyMutation = useMutation({
    mutationFn: (agentId: string) =>
      apiFetch(`/api/agents/${agentId}/keys`, {
        method: 'POST',
        body: JSON.stringify({ label: 'Rotated Key', revokePrevious: true }),
      }),
    onSuccess: (res) => {
      setRevealedKey(res.apiKeyOnce);
      addToast({ title: 'API key rotated', variant: 'success' });
      qc.invalidateQueries({ queryKey: ['agents'] });
    },
  });

  const killSwitchMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'ACTIVE' | 'REVOKED' }) =>
      apiFetch(`/api/agents/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      addToast({ title: 'Agent status updated', variant: 'success' });
      qc.invalidateQueries({ queryKey: ['agents'] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">AI Agents, Keys & Live SSE Activity</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          OAuth2 client-credentials principals with hashed API keys, instant kill-switch revocation, and real-time SSE telemetry.
        </p>
      </div>

      {revealedKey && (
        <div className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-xs space-y-1">
          <div className="font-bold">API Key Created (Shown Once — Store Securely):</div>
          <div className="font-mono text-sm select-all text-white bg-slate-950 p-2 rounded">{revealedKey}</div>
        </div>
      )}

      {/* Register New Agent */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <h2 className="font-semibold text-sm flex items-center gap-2">
          <Plus className="h-4 w-4 text-indigo-500" />
          <span>Register AI Agent</span>
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <input
            placeholder="Agent Name (e.g. inventory-replenisher)"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
          />
          <input
            placeholder="Description"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {(data?.allScopes ?? []).map((sc: string) => (
            <label key={sc} className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border border-slate-300 dark:border-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={newScopes.includes(sc)}
                onChange={(e) =>
                  setNewScopes((prev) => (e.target.checked ? [...prev, sc] : prev.filter((x) => x !== sc)))
                }
              />
              <span className="font-mono">{sc}</span>
            </label>
          ))}
        </div>
        <button
          onClick={() => createMutation.mutate()}
          disabled={!newName || createMutation.isPending}
          className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold disabled:opacity-50"
        >
          Register & Issue Key
        </button>
      </div>

      {/* Registered Agents */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {isLoading ? (
          <div className="p-4 text-xs text-slate-400">Loading agents...</div>
        ) : (
          (data?.agents ?? []).map((a: any) => (
            <div key={a.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Bot className="h-4 w-4 text-indigo-500" />
                  <div>
                    <div className="font-bold text-sm">{a.name}</div>
                    <div className="text-[11px] font-mono text-slate-400">client_id: {a.clientId}</div>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    a.status === 'ACTIVE' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-red-500/20 text-red-400'
                  }`}
                >
                  {a.status}
                </span>
              </div>

              <div className="flex flex-wrap gap-1">
                {a.scopes.map((s: string) => (
                  <span key={s} className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                    {s}
                  </span>
                ))}
              </div>

              <div className="text-[11px] text-slate-400 space-y-1">
                {(a.apiKeys || []).map((k: any) => (
                  <div key={k.id} className="flex justify-between font-mono">
                    <span>
                      {k.prefix}•••• ({k.label})
                    </span>
                    <span className={k.revokedAt ? 'text-red-400' : 'text-emerald-400'}>
                      {k.revokedAt ? 'REVOKED' : 'ACTIVE'}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  onClick={() => rotateKeyMutation.mutate(a.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-xs"
                >
                  <KeyRound className="h-3 w-3" />
                  <span>Rotate Key</span>
                </button>
                <button
                  onClick={() =>
                    killSwitchMutation.mutate({
                      id: a.id,
                      status: a.status === 'ACTIVE' ? 'REVOKED' : 'ACTIVE',
                    })
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs ${
                    a.status === 'ACTIVE'
                      ? 'bg-red-500/15 text-red-400 border border-red-500/30'
                      : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                  }`}
                >
                  <ShieldOff className="h-3 w-3" />
                  <span>{a.status === 'ACTIVE' ? 'Kill Switch (Revoke)' : 'Re-activate'}</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Live SSE Feed */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <h2 className="font-semibold text-sm flex items-center gap-2">
          <Radio className="h-4 w-4 text-emerald-500 animate-pulse" />
          <span>Live Agent & MCP Activity Feed (SSE + Recent)</span>
        </h2>
        <div className="space-y-1.5 max-h-64 overflow-y-auto font-mono text-xs">
          {liveEvents.map((ev) => (
            <div key={ev.id} className="flex items-center justify-between p-2 rounded bg-emerald-500/5 border border-emerald-500/20">
              <span>
                [{ev.channel}] <strong>{ev.actorLabel}</strong> → {ev.action}
              </span>
              <span className={ev.allowed ? 'text-emerald-400' : 'text-red-400'}>
                {ev.allowed ? 'ALLOWED' : 'DENIED'}
              </span>
            </div>
          ))}
          {(data?.recentActivity ?? []).map((a: any) => (
            <div key={a.id} className="flex items-center justify-between p-2 rounded bg-slate-100 dark:bg-slate-950/60">
              <span>
                [{a.channel}] <strong>{a.actorLabel}</strong> → {a.action}
              </span>
              <span className={a.action.includes('DENIED') ? 'text-red-400' : 'text-emerald-400'}>
                {a.action.includes('DENIED') ? 'DENIED' : 'ALLOWED'}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
