import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { Pin, Sparkles, ImageDown, FileText, Share2 } from 'lucide-react';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import { apiFetch } from '../lib/api';
import { useUi } from '../context/ThemeAndUiContext';

const COLORS = ['#6366f1', '#10b981', '#f59e0b', '#06b6d4', '#ec4899', '#8b5cf6'];

export function DashboardsPage() {
  const { setJsonPayload, addToast } = useUi();
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('Show monthly revenue by category for the last 6 months');
  const exportRef = useRef<HTMLDivElement>(null);

  const listQuery = useQuery({
    queryKey: ['dashboards'],
    queryFn: () => apiFetch('/api/dashboards'),
  });

  const activeId = selectedId || listQuery.data?.dashboards?.[0]?.id;

  const detailQuery = useQuery({
    queryKey: ['dashboard-detail', activeId],
    enabled: Boolean(activeId),
    queryFn: () => apiFetch(`/api/dashboards/${activeId}`),
  });

  useEffect(() => {
    if (detailQuery.data) setJsonPayload(detailQuery.data);
  }, [detailQuery.data, setJsonPayload]);

  const generateMutation = useMutation({
    mutationFn: async (text: string) => {
      const plan = await apiFetch('/api/prompt/plan', {
        method: 'POST',
        body: JSON.stringify({ prompt: text }),
      });
      if (plan.requiresConfirmation && plan.promptRunId) {
        return apiFetch(`/api/prompt/confirm/${plan.promptRunId}`, { method: 'POST' });
      }
      return plan;
    },
    onSuccess: (res) => {
      const newId = res?.executionResult?.dashboard?.id;
      if (newId) setSelectedId(newId);
      addToast({ title: 'Dashboard compiled & saved', variant: 'success' });
      qc.invalidateQueries({ queryKey: ['dashboards'] });
      qc.invalidateQueries({ queryKey: ['dashboard-detail'] });
    },
    onError: (err: any) => addToast({ title: 'Dashboard prompt failed', description: err.message, variant: 'error' }),
  });

  const pinMutation = useMutation({
    mutationFn: (dash: any) =>
      apiFetch(`/api/dashboards/${dash.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isPinned: !dash.isPinned }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['dashboards'] }),
  });

  const exportPng = async () => {
    if (!exportRef.current) return;
    const canvas = await html2canvas(exportRef.current);
    const link = document.createElement('a');
    link.download = `dashboard_${activeId}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const exportPdf = async () => {
    if (!exportRef.current) return;
    const canvas = await html2canvas(exportRef.current);
    const imgData = canvas.toDataURL('image/png');
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'px', format: [canvas.width, canvas.height] });
    pdf.addImage(imgData, 'PNG', 0, 0, canvas.width, canvas.height);
    pdf.save(`dashboard_${activeId}.pdf`);
  };

  const activeDash = detailQuery.data?.dashboard;
  const widgets = detailQuery.data?.compiledWidgets ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Prompt-Generated Dashboards</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Validated DashboardSpec JSON compiled into parameterized Prisma queries & rendered with Recharts.
          </p>
        </div>
        {activeDash && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => pinMutation.mutate(activeDash)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs inline-flex items-center gap-1"
            >
              <Pin className="h-3.5 w-3.5" />
              <span>{activeDash.isPinned ? 'Unpin' : 'Pin'}</span>
            </button>
            <button
              onClick={() => {
                navigator.clipboard.writeText(`${window.location.origin}/dashboards?share=${activeDash.shareToken}`);
                addToast({ title: 'Share link copied', variant: 'success' });
              }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs inline-flex items-center gap-1"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span>Share</span>
            </button>
            <button
              onClick={exportPng}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs inline-flex items-center gap-1"
            >
              <ImageDown className="h-3.5 w-3.5" />
              <span>PNG</span>
            </button>
            <button
              onClick={exportPdf}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs inline-flex items-center gap-1"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>PDF</span>
            </button>
          </div>
        )}
      </div>

      {/* Prompt Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (prompt.trim()) generateMutation.mutate(prompt.trim());
        }}
        className="flex flex-wrap gap-2 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
      >
        <input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe a dashboard or edit (e.g. 'Top 10 products by units sold with current stock' or 'add a pie chart of sales by channel')"
          className="flex-1 min-w-[240px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm outline-none"
        />
        <button
          type="submit"
          disabled={generateMutation.isPending}
          className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>{generateMutation.isPending ? 'Compiling...' : 'Generate Dashboard'}</span>
        </button>
      </form>

      {/* Dashboard Selector Tabs */}
      <div className="flex flex-wrap gap-2">
        {(listQuery.data?.dashboards ?? []).map((d: any) => (
          <button
            key={d.id}
            onClick={() => setSelectedId(d.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
              activeId === d.id
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {d.isPinned ? '📌 ' : ''}
            {d.name}
          </button>
        ))}
      </div>

      {/* Compiled Widgets Grid */}
      <div ref={exportRef} className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {widgets.map((w: any) => {
          if (w.type === 'kpi') {
            return (
              <div key={w.id} className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-xs text-slate-400">{w.title}</div>
                <div className="text-3xl font-bold mt-2">
                  {w.metric === 'revenue' ? `₹${Number(w.scalarValue || 0).toLocaleString()}` : Number(w.scalarValue || 0).toLocaleString()}
                </div>
              </div>
            );
          }

          if (w.type === 'table') {
            return (
              <div key={w.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 lg:col-span-2">
                <h3 className="font-semibold text-sm mb-3">{w.title}</h3>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <th className="py-2">Label</th>
                      <th className="py-2">Value</th>
                      <th className="py-2">Units Sold</th>
                      <th className="py-2">Stock On Hand</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(w.rows || []).map((r: any, idx: number) => (
                      <tr key={idx} className="border-b border-slate-100 dark:border-slate-800/60">
                        <td className="py-2 font-medium">{r.label}</td>
                        <td className="py-2">{Number(r.value).toLocaleString()}</td>
                        <td className="py-2">{r.unitsSold}</td>
                        <td className="py-2">{r.stockOnHand}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }

          return (
            <div key={w.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <h3 className="font-semibold text-sm mb-3">{w.title}</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  {w.type === 'line' ? (
                    <LineChart data={w.rows}>
                      <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Line type="monotone" dataKey="value" stroke="#6366f1" strokeWidth={2} />
                    </LineChart>
                  ) : w.type === 'area' ? (
                    <AreaChart data={w.rows}>
                      <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Area type="monotone" dataKey="value" stroke="#10b981" fill="#10b981" fillOpacity={0.2} />
                    </AreaChart>
                  ) : w.type === 'pie' ? (
                    <PieChart>
                      <Pie data={w.rows} dataKey="value" nameKey="label" cx="50%" cy="50%" outerRadius={85} label>
                        {(w.rows || []).map((_: any, i: number) => (
                          <Cell key={i} fill={COLORS[i % COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  ) : (
                    <BarChart data={w.rows}>
                      <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="value" fill="#6366f1" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  )}
                </ResponsiveContainer>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
