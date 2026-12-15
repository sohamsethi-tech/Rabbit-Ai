import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, XCircle, Play, Key, ArrowRight } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useUi } from '../context/ThemeAndUiContext';

const CREDENTIALS = [
  { label: 'Admin', email: 'admin@agentstock.dev', pass: 'Admin@AgentStock2026!', role: 'ADMIN' },
  { label: 'Inventory Manager', email: 'manager@agentstock.dev', pass: 'Manager@AgentStock2026!', role: 'INVENTORY_MANAGER' },
  { label: 'Analyst', email: 'analyst@agentstock.dev', pass: 'Analyst@AgentStock2026!', role: 'ANALYST' },
  { label: 'Viewer', email: 'viewer@agentstock.dev', pass: 'Viewer@AgentStock2026!', role: 'VIEWER' },
];

const RUBRIC_CHECKLIST = [
  { param: '1. Base Admin & Inventory System', route: '/products', btn: 'Open Products & Inventory' },
  { param: '2. Excel Upload Validation & Export', route: '/excel', btn: 'Open Import/Export Centre' },
  { param: '3. Prompt CRUD with Diff & Undo', route: '/prompt', btn: 'Open Prompt Console' },
  { param: '4. Prompt-Generated Dashboards', route: '/dashboards', btn: 'Open Dashboards' },
  { param: '5. Agentic JSON Site & Auth', route: '/agent-site', btn: 'Open /agent-site' },
  { param: '6. Live Agent Playground & MCP', route: '/playground', btn: 'Open Agent Playground' },
  { param: '7. Brand Setup Workflow', route: '/setup', btn: 'Open Setup Wizard' },
];

export function EvaluatorPage() {
  const { login, user } = useAuth();
  const { setJsonPayload, addToast } = useUi();
  const navigate = useNavigate();
  const [selfTestResult, setSelfTestResult] = useState<any | null>(null);

  useEffect(() => {
    setJsonPayload({ currentUser: user, selfTestResult });
  }, [user, selfTestResult, setJsonPayload]);

  const selfTestMutation = useMutation({
    mutationFn: () => apiFetch('/api/evaluate/self-test', { method: 'POST' }),
    onSuccess: (res) => {
      setSelfTestResult(res);
      addToast({
        title: res.allPassed ? 'All Self-Tests Passed!' : 'Self-Test Completed with Issues',
        variant: res.allPassed ? 'success' : 'error',
      });
    },
    onError: (err: any) => addToast({ title: 'Self-test failed', description: err.message, variant: 'error' }),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Evaluator Mode (/evaluate)</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Verify every rubric parameter in 3 minutes: one-click role switching, agent credentials, and automated end-to-end self-test.
          </p>
        </div>
        <button
          onClick={() => selfTestMutation.mutate()}
          disabled={selfTestMutation.isPending}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
        >
          <Play className="h-3.5 w-3.5" />
          <span>{selfTestMutation.isPending ? 'Running Self-Test...' : 'Run Automated Self-Test'}</span>
        </button>
      </div>

      {/* Self-Test Results */}
      {selfTestResult && (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
          <div className="font-bold text-sm">
            Self-Test Results: {selfTestResult.allPassed ? '✅ ALL PASSED' : '⚠️ CHECK DETAILS'}
          </div>
          {selfTestResult.checks.map((c: any) => (
            <div key={c.name} className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 text-xs">
              {c.passed ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-semibold">{c.name}</div>
                <div className="text-slate-400">{c.detail}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* One-Click Role Switcher */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
          <h2 className="font-semibold text-sm flex items-center gap-2">
            <Key className="h-4 w-4 text-indigo-500" />
            <span>One-Click Human Role Switcher</span>
          </h2>
          <div className="space-y-2">
            {CREDENTIALS.map((c) => (
              <div key={c.email} className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
                <div>
                  <div className="font-bold">{c.label}</div>
                  <div className="font-mono text-slate-400">{c.email}</div>
                </div>
                <button
                  onClick={async () => {
                    await login(c.email, c.pass);
                    addToast({ title: `Switched to ${c.label}`, variant: 'success' });
                  }}
                  className={`px-3 py-1 rounded text-xs font-medium ${
                    user?.email === c.email ? 'bg-emerald-600 text-white' : 'bg-indigo-600 text-white hover:bg-indigo-500'
                  }`}
                >
                  {user?.email === c.email ? 'Active' : 'Sign In'}
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
          <h2 className="font-semibold text-sm">Seeded Agent API Keys</h2>
          <div className="p-3 rounded-lg bg-slate-950 text-xs font-mono space-y-2 text-slate-200">
            <div>
              <div className="text-emerald-400 font-bold">agent-readonly</div>
              <div>client_id: agent-readonly</div>
              <div>api_key: agsk_readonly_demo_key_2026_soham</div>
              <div className="text-slate-400">scopes: catalog:read, inventory:read, sales:read</div>
            </div>
            <div className="pt-2 border-t border-slate-800">
              <div className="text-indigo-400 font-bold">agent-ops</div>
              <div>client_id: agent-ops</div>
              <div>api_key: agsk_ops_demo_key_2026_soham</div>
              <div className="text-slate-400">scopes: + inventory:write, dashboard:create, insights:run</div>
            </div>
          </div>
        </div>
      </div>

      {/* Rubric Checklist */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
        <h2 className="font-semibold text-sm mb-2">Guided Rubric Walkthrough</h2>
        {RUBRIC_CHECKLIST.map((r) => (
          <div key={r.param} className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 text-xs">
            <span className="font-medium">{r.param}</span>
            <button
              onClick={() => navigate(r.route)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-600 text-white"
            >
              <span>{r.btn}</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
