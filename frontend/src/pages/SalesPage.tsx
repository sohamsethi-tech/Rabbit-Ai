import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { apiFetch } from '../lib/api';
import { useUi } from '../context/ThemeAndUiContext';

export function SalesPage() {
  const { setJsonPayload } = useUi();
  const [channel, setChannel] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const summary = useQuery({
    queryKey: ['sales-summary'],
    queryFn: () => apiFetch('/api/sales/summary?days=180'),
  });

  const orders = useQuery({
    queryKey: ['sales-orders', channel, search, page],
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(page), pageSize: '15' });
      if (channel) qs.set('channel', channel);
      if (search) qs.set('search', search);
      return apiFetch(`/api/sales/orders?${qs.toString()}`);
    },
  });

  useEffect(() => {
    if (orders.data || summary.data) {
      setJsonPayload({ summary: summary.data, orders: orders.data });
    }
  }, [orders.data, summary.data, setJsonPayload]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Sales Orders & Channel Performance</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {summary.data?.isSyntheticNote || 'Seeded synthetic 12-month orders across Web, App, Marketplace, and Retail.'}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <h2 className="font-semibold text-sm mb-3">Revenue by Channel (180d)</h2>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.data?.byChannel ?? []}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                <XAxis dataKey="channel" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="revenue" fill="#6366f1" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <h2 className="font-semibold text-sm mb-3">Monthly Revenue Trend</h2>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.data?.byMonth ?? []}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="revenue" fill="#10b981" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Filters + Orders Table */}
      <div className="flex flex-wrap gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search order # or SKU..."
          className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm outline-none"
        />
        <select
          value={channel}
          onChange={(e) => {
            setChannel(e.target.value);
            setPage(1);
          }}
          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
        >
          <option value="">All Channels</option>
          <option value="WEB">WEB</option>
          <option value="APP">APP</option>
          <option value="MARKETPLACE">MARKETPLACE</option>
          <option value="RETAIL">RETAIL</option>
        </select>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <th className="p-3">Order #</th>
              <th className="p-3">Date</th>
              <th className="p-3">Channel</th>
              <th className="p-3">Region</th>
              <th className="p-3">Items</th>
              <th className="p-3">Total (INR)</th>
              <th className="p-3">Status</th>
            </tr>
          </thead>
          <tbody>
            {(orders.data?.items ?? []).map((o: any) => (
              <tr key={o.id} className="border-b border-slate-100 dark:border-slate-800/60">
                <td className="p-3 font-mono font-semibold">{o.orderNumber}</td>
                <td className="p-3">{new Date(o.orderDate).toLocaleDateString()}</td>
                <td className="p-3">{o.channel}</td>
                <td className="p-3">{o.region}</td>
                <td className="p-3 text-slate-400">
                  {o.lines.map((l: any) => `${l.skuSnapshot} ×${l.quantity}`).join(', ')}
                </td>
                <td className="p-3 font-semibold">₹{Number(o.totalAmount).toLocaleString()}</td>
                <td className="p-3">
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-500 text-[10px] font-semibold">
                    {o.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
