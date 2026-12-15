import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Trash2, RotateCcw, Eye, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useUi } from '../context/ThemeAndUiContext';
import { useAuth } from '../context/AuthContext';

export function ProductsPage() {
  const { setJsonPayload, addToast } = useUi();
  const { hasPerm } = useAuth();
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [drawerProduct, setDrawerProduct] = useState<any | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const [form, setForm] = useState({
    title: '',
    sku: '',
    price: '2499',
    initialQuantity: '25',
    locationCodeOrCity: 'DEL-WH1',
    categoryName: 'Formal Shirts',
  });

  const { data, isLoading } = useQuery({
    queryKey: ['products', search, statusFilter, includeDeleted, page],
    queryFn: () => {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '12',
        includeDeleted: String(includeDeleted),
      });
      if (search) qs.set('search', search);
      if (statusFilter) qs.set('status', statusFilter);
      return apiFetch(`/api/products?${qs.toString()}`);
    },
  });

  useEffect(() => {
    if (data) setJsonPayload(data);
  }, [data, setJsonPayload]);

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/products', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          price: Number(form.price),
          initialQuantity: Number(form.initialQuantity),
        }),
      }),
    onSuccess: () => {
      addToast({ title: 'Product created', variant: 'success' });
      setCreateOpen(false);
      setForm({ title: '', sku: '', price: '2499', initialQuantity: '25', locationCodeOrCity: 'DEL-WH1', categoryName: 'Formal Shirts' });
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err: any) => addToast({ title: 'Create failed', description: err.message, variant: 'error' }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/products/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      addToast({ title: 'Product soft-deleted', variant: 'success' });
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err: any) => addToast({ title: 'RBAC / Delete blocked', description: err.message, variant: 'error' }),
  });

  const restoreMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/products/${id}/restore`, { method: 'POST' }),
    onSuccess: () => {
      addToast({ title: 'Product restored', variant: 'success' });
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err: any) => addToast({ title: 'Restore failed', description: err.message, variant: 'error' }),
  });

  const bulkMutation = useMutation({
    mutationFn: (action: 'ACTIVATE' | 'DISCONTINUE' | 'SOFT_DELETE' | 'RESTORE') =>
      apiFetch('/api/products/bulk', {
        method: 'POST',
        body: JSON.stringify({ productIds: selectedIds, action }),
      }),
    onSuccess: () => {
      addToast({ title: 'Bulk action applied', variant: 'success' });
      setSelectedIds([]);
      qc.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (err: any) => addToast({ title: 'Bulk action failed', description: err.message, variant: 'error' }),
  });

  const items = data?.items ?? [];
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / 12));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Products Catalog</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Real brand catalog with SKU variants, warehouse stock, and soft-delete/restore.
          </p>
        </div>
        <button
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New Product</span>
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by title, handle, or SKU..."
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm outline-none"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
        >
          <option value="">All Statuses</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="DRAFT">DRAFT</option>
          <option value="DISCONTINUED">DISCONTINUED</option>
        </select>
        <label className="flex items-center gap-1.5 text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={includeDeleted}
            onChange={(e) => setIncludeDeleted(e.target.checked)}
          />
          <span>Show Soft-Deleted</span>
        </label>
        {selectedIds.length > 0 && (
          <div className="flex items-center gap-1.5 ml-auto">
            <span className="text-xs text-slate-400">{selectedIds.length} selected:</span>
            <button
              onClick={() => bulkMutation.mutate('SOFT_DELETE')}
              className="px-2 py-1 rounded bg-red-500/15 text-red-400 text-xs"
            >
              Soft Delete
            </button>
            <button
              onClick={() => bulkMutation.mutate('RESTORE')}
              className="px-2 py-1 rounded bg-emerald-500/15 text-emerald-400 text-xs"
            >
              Restore
            </button>
          </div>
        )}
      </div>

      {/* Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40">
                <th className="p-3 w-8"></th>
                <th className="p-3">Product</th>
                <th className="p-3">Category</th>
                <th className="p-3">Primary SKU</th>
                <th className="p-3">Price</th>
                <th className="p-3">Total Stock</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="p-6 text-center text-slate-400">
                    Loading products...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-6 text-center text-slate-400">
                    No products found.
                  </td>
                </tr>
              ) : (
                items.map((p: any) => {
                  const firstVar = p.variants?.[0];
                  const totalStock = (p.variants || []).reduce(
                    (s: number, v: any) => s + (v.inventoryLevels || []).reduce((ls: number, lv: any) => ls + lv.quantityOnHand, 0),
                    0
                  );
                  return (
                    <tr key={p.id} className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/30">
                      <td className="p-3">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(p.id)}
                          onChange={(e) =>
                            setSelectedIds((prev) =>
                              e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id)
                            )
                          }
                        />
                      </td>
                      <td className="p-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{p.title}</div>
                        <div className="text-[11px] text-slate-400 font-mono">{p.handle}</div>
                      </td>
                      <td className="p-3">{p.category?.name || '—'}</td>
                      <td className="p-3 font-mono">{firstVar?.sku || '—'}</td>
                      <td className="p-3">₹{firstVar ? Number(firstVar.price).toLocaleString() : '—'}</td>
                      <td className="p-3 font-semibold">{totalStock}</td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            p.deletedAt
                              ? 'bg-red-500/20 text-red-400'
                              : p.status === 'ACTIVE'
                                ? 'bg-emerald-500/15 text-emerald-500'
                                : 'bg-amber-500/15 text-amber-400'
                          }`}
                        >
                          {p.deletedAt ? 'DELETED' : p.status}
                        </span>
                      </td>
                      <td className="p-3 text-right space-x-1">
                        <button
                          onClick={() => setDrawerProduct(p)}
                          className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
                          title="Inspect product"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        {p.deletedAt ? (
                          <button
                            onClick={() => restoreMutation.mutate(p.id)}
                            className="p-1.5 rounded hover:bg-emerald-500/20 text-emerald-500"
                            title="Restore"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          <button
                            onClick={() => deleteMutation.mutate(p.id)}
                            className="p-1.5 rounded hover:bg-red-500/20 text-red-400"
                            title={hasPerm('products:soft_delete') ? 'Soft delete' : 'Soft delete (will test RBAC 403)'}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 dark:border-slate-800 text-xs">
          <span className="text-slate-500">
            Page {page} of {totalPages} ({data?.total ?? 0} total)
          </span>
          <div className="flex gap-2">
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40"
            >
              Prev
            </button>
            <button
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Product Detail Drawer */}
      {drawerProduct && (
        <div className="fixed inset-0 z-50 bg-black/50 flex justify-end" onClick={() => setDrawerProduct(null)}>
          <div
            className="w-full max-w-lg bg-white dark:bg-slate-900 h-full p-5 overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h2 className="font-bold text-base">{drawerProduct.title}</h2>
              <button onClick={() => setDrawerProduct(null)} className="p-1 rounded hover:bg-slate-800">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-400 mt-3">{drawerProduct.description}</p>
            <h3 className="font-semibold text-xs uppercase text-slate-400 mt-5 mb-2">Variants & Warehouse Stock</h3>
            <div className="space-y-2">
              {(drawerProduct.variants || []).map((v: any) => (
                <div key={v.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
                  <div className="flex justify-between font-semibold">
                    <span className="font-mono">{v.sku}</span>
                    <span>₹{Number(v.price).toLocaleString()}</span>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    {(v.inventoryLevels || []).map((lv: any) => (
                      <div key={lv.id} className="p-2 rounded bg-slate-100 dark:bg-slate-800">
                        <div className="text-[10px] text-slate-400">{lv.location?.code}</div>
                        <div className="font-bold">{lv.quantityOnHand} units</div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Create Product Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setCreateOpen(false)}>
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-bold text-base">Create Product & Primary SKU</h2>
            <input
              placeholder="Product Title"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                placeholder="SKU (e.g. BB-OX-002)"
                value={form.sku}
                onChange={(e) => setForm({ ...form, sku: e.target.value })}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
              />
              <input
                type="number"
                placeholder="Price (INR)"
                value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                placeholder="Initial Stock"
                value={form.initialQuantity}
                onChange={(e) => setForm({ ...form, initialQuantity: e.target.value })}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm"
              />
              <select
                value={form.locationCodeOrCity}
                onChange={(e) => setForm({ ...form, locationCodeOrCity: e.target.value })}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="DEL-WH1">Delhi (DEL-WH1)</option>
                <option value="MUM-WH1">Mumbai (MUM-WH1)</option>
                <option value="BLR-WH1">Bengaluru (BLR-WH1)</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setCreateOpen(false)} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">
                Cancel
              </button>
              <button
                onClick={() => createMutation.mutate()}
                disabled={createMutation.isPending}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium"
              >
                {createMutation.isPending ? 'Saving...' : 'Create Product'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
