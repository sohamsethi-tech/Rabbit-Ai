import React, { useEffect, useState } from 'react';
import { Globe, KeyRound, Play, ShieldCheck } from 'lucide-react';
import { API_BASE } from '../lib/api';
import { useUi } from '../context/ThemeAndUiContext';

const EXPLORER_ENDPOINTS = [
  { method: 'GET', path: '/agent/v1/catalog/products?limit=5&fields=id,title,handle,status', scope: 'catalog:read', body: '' },
  { method: 'GET', path: '/agent/v1/inventory/low-stock', scope: 'inventory:read', body: '' },
  { method: 'GET', path: '/agent/v1/sales/summary?days=90', scope: 'sales:read', body: '' },
  {
    method: 'PATCH',
    path: '/agent/v1/inventory/BB-CHINO-BLK-32',
    scope: 'inventory:write',
    body: JSON.stringify({ locationCodeOrCity: 'MUM-WH1', delta: 0, reorderPoint: 16, reason: 'Agent Site explorer test' }, null, 2),
  },
  { method: 'GET', path: '/agent/v1/admin/stats', scope: 'admin:read', body: '' },
];

export function AgentSitePage() {
  const { setJsonPayload, addToast } = useUi();
  const [agentToken, setAgentToken] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [customBody, setCustomBody] = useState('');
  const [responseStatus, setResponseStatus] = useState<number | null>(null);
  const [responseBody, setResponseBody] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const selected = EXPLORER_ENDPOINTS[selectedIdx];

  useEffect(() => {
    setCustomBody(selected.body);
  }, [selected]);

  useEffect(() => {
    setJsonPayload({ endpoint: selected, responseStatus, responseBody });
  }, [selected, responseStatus, responseBody, setJsonPayload]);

  const mintDemoToken = async (clientId: 'agent-readonly' | 'agent-ops', secret: string) => {
    const res = await fetch(`${API_BASE}/agent/v1/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'client_credentials', client_id: clientId, client_secret: secret }),
    });
    const data = await res.json();
    if (!res.ok) {
      addToast({ title: 'Token mint failed', description: data.error, variant: 'error' });
      return;
    }
    setAgentToken(data.access_token);
    addToast({ title: `Minted JWT for ${clientId}`, description: `Scopes: ${data.scope}`, variant: 'success' });
  };

  const executeCall = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}${selected.path}`, {
        method: selected.method,
        headers: {
          ...(agentToken ? { Authorization: `Bearer ${agentToken}` } : {}),
          ...(selected.method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(selected.method !== 'GET' && customBody ? { body: customBody } : {}),
      });
      setResponseStatus(res.status);
      const text = await res.text();
      try {
        setResponseBody(JSON.parse(text));
      } catch {
        setResponseBody(text);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <Globe className="h-5 w-5 text-emerald-500" />
            <span>Agent-Facing Site (/agent-site)</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Machine-discoverable, JSON-first version of AgentStock with OAuth2 token minting, ETag caching, and scope-gated endpoint explorer.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs font-mono">
          <a href={`${API_BASE || 'http://localhost:4000'}/.well-known/agent.json`} target="_blank" rel="noreferrer" className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-indigo-500">
            /.well-known/agent.json
          </a>
          <a href={`${API_BASE || 'http://localhost:4000'}/llms.txt`} target="_blank" rel="noreferrer" className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-indigo-500">
            /llms.txt
          </a>
          <a href={`${API_BASE || 'http://localhost:4000'}/openapi.json`} target="_blank" rel="noreferrer" className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-indigo-500">
            /openapi.json
          </a>
        </div>
      </div>

      {/* Token Bar */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold flex items-center gap-1.5">
            <KeyRound className="h-3.5 w-3.5 text-indigo-500" />
            <span>Agent Bearer JWT (POST /agent/v1/auth/token)</span>
          </span>
          <div className="flex gap-2">
            <button
              onClick={() => mintDemoToken('agent-readonly', 'agsk_readonly_demo_key_2026_soham')}
              className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-indigo-500/20 text-xs font-mono"
            >
              Mint agent-readonly JWT
            </button>
            <button
              onClick={() => mintDemoToken('agent-ops', 'agsk_ops_demo_key_2026_soham')}
              className="px-2.5 py-1 rounded bg-indigo-600 text-white text-xs font-mono"
            >
              Mint agent-ops JWT
            </button>
          </div>
        </div>
        <input
          value={agentToken}
          onChange={(e) => setAgentToken(e.target.value)}
          placeholder="Paste Agent Bearer JWT or click a Mint button above..."
          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent font-mono text-xs"
        />
      </div>

      {/* Live Endpoint Explorer */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
          <h2 className="font-semibold text-sm mb-2">Agent Endpoints</h2>
          {EXPLORER_ENDPOINTS.map((ep, idx) => (
            <button
              key={ep.path}
              onClick={() => setSelectedIdx(idx)}
              className={`w-full text-left p-2.5 rounded-lg border text-xs transition-colors ${
                selectedIdx === idx
                  ? 'border-indigo-500 bg-indigo-500/10'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800/50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-indigo-400">{ep.method}</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono text-[10px]">
                  <ShieldCheck className="h-3 w-3 inline mr-0.5" />
                  {ep.scope}
                </span>
              </div>
              <div className="font-mono text-[11px] mt-1 truncate">{ep.path}</div>
            </button>
          ))}
        </div>

        <div className="lg:col-span-2 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="font-mono text-xs">
              <span className="font-bold text-indigo-400 mr-2">{selected.method}</span>
              <span>{selected.path}</span>
            </div>
            <button
              onClick={executeCall}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{loading ? 'Calling...' : 'Send Request'}</span>
            </button>
          </div>

          {selected.method !== 'GET' && (
            <textarea
              rows={4}
              value={customBody}
              onChange={(e) => setCustomBody(e.target.value)}
              className="w-full p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-950 text-emerald-300 font-mono text-xs"
            />
          )}

          {responseStatus !== null && (
            <div className="space-y-2">
              <div className="text-xs font-mono">
                HTTP Status:{' '}
                <span className={responseStatus < 300 ? 'text-emerald-400 font-bold' : 'text-red-400 font-bold'}>
                  {responseStatus}
                </span>
              </div>
              <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 text-[11px] overflow-auto max-h-80">
                {typeof responseBody === 'string' ? responseBody : JSON.stringify(responseBody, null, 2)}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
