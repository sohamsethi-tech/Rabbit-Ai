import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, Lock, Mail, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useUi } from '../context/ThemeAndUiContext';

const DEMO_ACCOUNTS = [
  { label: 'Admin', email: 'admin@agentstock.dev', pass: 'Admin@AgentStock2026!', desc: 'Full access, users, agents, audit revert' },
  { label: 'Inventory Manager', email: 'manager@agentstock.dev', pass: 'Manager@AgentStock2026!', desc: 'Products/stock CRUD, Excel, soft-delete only' },
  { label: 'Analyst', email: 'analyst@agentstock.dev', pass: 'Analyst@AgentStock2026!', desc: 'Read catalog/stock, create dashboards, exports' },
  { label: 'Viewer', email: 'viewer@agentstock.dev', pass: 'Viewer@AgentStock2026!', desc: 'Read-only access (no mutations or audit)' },
];

export function LoginPage() {
  const { login } = useAuth();
  const { addToast } = useUi();
  const navigate = useNavigate();
  const [email, setEmail] = useState('admin@agentstock.dev');
  const [password, setPassword] = useState('Admin@AgentStock2026!');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const user = await login(email, password);
      addToast({ title: `Welcome back, ${user.name}`, description: `Signed in as ${user.role}`, variant: 'success' });
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const quickLogin = async (acc: (typeof DEMO_ACCOUNTS)[number]) => {
    setEmail(acc.email);
    setPassword(acc.pass);
    setError('');
    setLoading(true);
    try {
      const user = await login(acc.email, acc.pass);
      addToast({ title: `Signed in as ${acc.label}`, description: user.email, variant: 'success' });
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Quick login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-100 p-4">
      <div className="w-full max-w-4xl grid md:grid-cols-2 gap-6 bg-slate-900 border border-slate-800 rounded-2xl p-6 lg:p-8 shadow-2xl">
        <div className="flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-xs font-medium mb-4">
              <Sparkles className="h-3.5 w-3.5" />
              <span>AgentStock · D2C Agentic Admin</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight">Sign in to AgentStock</h1>
            <p className="text-sm text-slate-400 mt-1.5">
              Admin-only inventory platform with Prompt CRUD, AI Insights, Agentic JSON API, and MCP Server.
            </p>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Email</label>
                <div className="relative">
                  <Mail className="h-4 w-4 text-slate-500 absolute left-3 top-2.5" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm focus:border-indigo-500 outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Password</label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-slate-500 absolute left-3 top-2.5" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm focus:border-indigo-500 outline-none"
                  />
                </div>
              </div>

              {error && (
                <div className="p-2.5 rounded-lg bg-red-500/15 border border-red-500/30 text-red-300 text-xs">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 font-medium text-sm transition-colors"
              >
                {loading ? 'Signing in...' : 'Sign In'}
              </button>
            </form>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-800 text-xs text-slate-500">
            Argon2id password hashing · 15m JWT + rotating httpOnly refresh cookie
          </div>
        </div>

        <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-200 mb-3">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span>One-Click Demo RBAC Roles</span>
            </div>
            <div className="space-y-2.5">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  disabled={loading}
                  onClick={() => quickLogin(acc)}
                  className="w-full text-left p-3 rounded-lg border border-slate-800 bg-slate-900/70 hover:border-indigo-500/60 hover:bg-slate-900 transition-all"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sm text-indigo-300">{acc.label}</span>
                    <span className="font-mono text-[11px] text-slate-400">{acc.email}</span>
                  </div>
                  <div className="text-xs text-slate-400 mt-1">{acc.desc}</div>
                </button>
              ))}
            </div>
          </div>
          <div className="mt-4 text-[11px] text-slate-500">
            Tip: After signing in, visit <span className="text-indigo-400 font-mono">/evaluate</span> for the 3-minute Evaluator Mode self-test.
          </div>
        </div>
      </div>
    </div>
  );
}
