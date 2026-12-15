import React, { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Package,
  Boxes,
  ShoppingCart,
  FileSpreadsheet,
  BarChart3,
  TerminalSquare,
  Bot,
  PlaySquare,
  Globe,
  Users,
  History,
  Wand2,
  CheckCircle2,
  Sun,
  Moon,
  LogOut,
  Search,
  Code2,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useUi } from '../context/ThemeAndUiContext';
import { API_BASE } from '../lib/api';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/products', label: 'Products', icon: Package },
  { to: '/inventory', label: 'Inventory & Insights', icon: Boxes },
  { to: '/sales', label: 'Sales Orders', icon: ShoppingCart },
  { to: '/excel', label: 'Import / Export', icon: FileSpreadsheet },
  { to: '/dashboards', label: 'Dashboards', icon: BarChart3 },
  { to: '/prompt', label: 'Prompt Console', icon: TerminalSquare },
  { to: '/agents', label: 'Agents & Live SSE', icon: Bot },
  { to: '/playground', label: 'Agent Playground', icon: PlaySquare },
  { to: '/agent-site', label: 'Agentic Site', icon: Globe },
  { to: '/users', label: 'Users & RBAC', icon: Users },
  { to: '/audit', label: 'Audit & Rollback', icon: History },
  { to: '/setup', label: 'Brand Setup Wizard', icon: Wand2 },
  { to: '/evaluate', label: 'Evaluator Mode', icon: CheckCircle2 },
];

export function Layout() {
  const { user, logout } = useAuth();
  const { theme, toggleTheme, viewAsJson, setViewAsJson, jsonPayload, commandOpen, setCommandOpen } = useUi();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');

  const filteredCmds = NAV_ITEMS.filter((n) =>
    n.label.toLowerCase().includes(cmdQuery.toLowerCase())
  );

  const handleRunPromptFromPalette = () => {
    if (!cmdQuery.trim()) return;
    setCommandOpen(false);
    navigate(`/prompt?q=${encodeURIComponent(cmdQuery.trim())}`);
    setCmdQuery('');
  };

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-30 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-bold text-sm">
              AS
            </div>
            <div>
              <div className="font-bold text-sm tracking-tight">AgentStock</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Agentic D2C Admin</div>
            </div>
          </div>
          <button
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-2.5 space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                onClick={() => setSidebarOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 text-xs space-y-2">
          <a
            href={`${API_BASE || 'http://localhost:4000'}/docs`}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between px-2.5 py-1.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:opacity-90 text-slate-700 dark:text-slate-300"
          >
            <span>OpenAPI 3.1 Docs</span>
            <span className="text-[10px] font-mono">/docs</span>
          </a>
          <div className="px-2.5 py-2 rounded-lg bg-slate-100 dark:bg-slate-800/80">
            <div className="font-semibold truncate">{user?.name}</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{user?.email}</div>
            <div className="mt-1 inline-block px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-mono text-[10px]">
              {user?.role}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 px-4 lg:px-6 border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 backdrop-blur sticky top-0 z-20 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-700"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <button
              onClick={() => setCommandOpen(true)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-500 dark:text-slate-400 hover:border-indigo-400 transition-colors"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Search pages or run prompt...</span>
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 font-mono text-[10px]">
                ⌘K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setViewAsJson(!viewAsJson)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                viewAsJson
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Toggle machine-readable JSON view for current page"
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>View as JSON</span>
            </button>

            <button
              onClick={toggleTheme}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              onClick={logout}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-red-500/10 hover:text-red-500 text-xs font-medium"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 overflow-x-hidden">
          {viewAsJson ? (
            <div className="rounded-xl border border-emerald-500/30 bg-slate-900 text-emerald-300 p-4 font-mono text-xs overflow-auto max-h-[80vh]">
              <div className="flex items-center justify-between mb-2 pb-2 border-b border-slate-800">
                <span className="font-semibold text-emerald-400">application/json — Page State Snapshot</span>
                <button
                  onClick={() => setViewAsJson(false)}
                  className="text-slate-400 hover:text-white underline"
                >
                  Back to UI
                </button>
              </div>
              <pre>{JSON.stringify(jsonPayload ?? { info: 'Page JSON payload ready as soon as page data loads.' }, null, 2)}</pre>
            </div>
          ) : (
            <Outlet />
          )}
        </main>
      </div>

      {/* Cmd/Ctrl+K Command Palette */}
      {commandOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-start justify-center pt-20 p-4"
          onClick={() => setCommandOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <Search className="h-4 w-4 text-slate-400" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && cmdQuery.trim().length > 4 && filteredCmds.length === 0) {
                    handleRunPromptFromPalette();
                  }
                }}
                placeholder="Jump to page or type a natural-language prompt..."
                className="w-full bg-transparent outline-none text-sm"
              />
              <button onClick={() => setCommandOpen(false)} className="text-xs text-slate-400">
                ESC
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto p-2 space-y-1">
              {cmdQuery.trim().length > 3 && (
                <button
                  onClick={handleRunPromptFromPalette}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-sm bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/20"
                >
                  <TerminalSquare className="h-4 w-4" />
                  <span>Run in Prompt Console: "{cmdQuery}"</span>
                </button>
              )}
              {filteredCmds.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.to}
                    onClick={() => {
                      navigate(item.to);
                      setCommandOpen(false);
                      setCmdQuery('');
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Icon className="h-4 w-4 text-slate-400" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
