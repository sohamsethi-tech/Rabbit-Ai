import React, { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { Package, AlertTriangle, TrendingUp, Boxes, TerminalSquare, ArrowRight } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useUi } from '../context/ThemeAndUiContext';

export function OverviewPage() {
  const { setJsonPayload } = useUi();
  const { data, isLoading, error } = useQuery({
    queryKey: ['overview'],
    queryFn: () => apiFetch('/api/overview'),
  });

  useEffect(() => {
    if (data) setJsonPayload(data);
  }, [data, setJsonPayload]);

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-28 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
        ))}
      </div>
    );
  }

  if (error) {
    return <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-sm">{String(error)}</div>;
  }

  const kpis = data?.kpis ?? {};
  const brand = data?.brand;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {brand?.name || 'AgentStock'} Operations Overview
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {brand?.dataSourceNote || 'Real catalog paired with seeded synthetic inventory & 12-month sales.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/prompt"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
          >
            <TerminalSquare className="h-3.5 w-3.5" />
            <span>Open Prompt Console</span>
          </Link>
          <Link
            to="/evaluate"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <span>Evaluator Mode</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Catalog Products / SKUs</span>
            <Package className="h-4 w-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-bold mt-2">
            {kpis.productsCount} <span className="text-sm font-normal text-slate-400">/ {kpis.variantsCount} SKUs</span>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Total Units On Hand</span>
            <Boxes className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold mt-2">{Number(kpis.totalStock || 0).toLocaleString()}</div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Low-Stock / Stockouts</span>
            <AlertTriangle className="h-4 w-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold mt-2">
            {kpis.lowStockCount} <span className="text-sm font-normal text-red-400">({kpis.stockoutCount} out)</span>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>12M Synthetic Revenue</span>
            <TrendingUp className="h-4 w-4 text-cyan-500" />
          </div>
          <div className="text-2xl font-bold mt-2">
            ₹{Number(kpis.totalRevenue || 0).toLocaleString()}{' '}
            <span className="text-xs font-normal text-slate-400">({kpis.totalOrders} orders)</span>
          </div>
        </div>
      </div>

      {/* Chart + Insights */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <h2 className="font-semibold text-sm mb-4">Warehouse Stock & Low-Stock Alerts</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data?.stockByLocation ?? []}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                <XAxis dataKey="location" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="stock" name="Units On Hand" fill="#6366f1" radius={[6, 6, 0, 0]} />
                <Bar dataKey="lowStock" name="Low-Stock SKUs" fill="#f59e0b" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold text-sm">Top AI Inventory Insights</h2>
            <Link to="/inventory" className="text-xs text-indigo-500 hover:underline">
              View Insights & Reorder Drafts →
            </Link>
          </div>
          <div className="space-y-2.5">
            {(data?.topInsights ?? []).map((ins: any) => (
              <div key={ins.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-xs">{ins.title}</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                      ins.severity === 'CRITICAL'
                        ? 'bg-red-500/20 text-red-400'
                        : ins.severity === 'WARNING'
                          ? 'bg-amber-500/20 text-amber-400'
                          : 'bg-cyan-500/20 text-cyan-400'
                    }`}
                  >
                    {ins.severity}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{ins.explanation}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recent Audit Events */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-sm">Recent Audit Trail</h2>
          <Link to="/audit" className="text-xs text-indigo-500 hover:underline">
            Full Audit & Rollback →
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <th className="py-2 pr-3">Channel</th>
                <th className="py-2 pr-3">Actor</th>
                <th className="py-2 pr-3">Action</th>
                <th className="py-2 pr-3">Entity</th>
                <th className="py-2">Time</th>
              </tr>
            </thead>
            <tbody>
              {(data?.recentAudits ?? []).map((a: any) => (
                <tr key={a.id} className="border-b border-slate-100 dark:border-slate-800/60">
                  <td className="py-2 pr-3 font-mono">{a.channel}</td>
                  <td className="py-2 pr-3">{a.actorLabel}</td>
                  <td className="py-2 pr-3 font-medium">{a.action}</td>
                  <td className="py-2 pr-3 text-slate-400">{a.entityType}</td>
                  <td className="py-2 text-slate-400">{new Date(a.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
