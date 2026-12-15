import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Shield, UserPlus } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useUi } from '../context/ThemeAndUiContext';

export function UsersPage() {
  const { setJsonPayload, addToast } = useUi();
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('StrongPass@2026');
  const [role, setRole] = useState<'ADMIN' | 'INVENTORY_MANAGER' | 'ANALYST' | 'VIEWER'>('VIEWER');

  const { data, error } = useQuery({
    queryKey: ['users'],
    queryFn: () => apiFetch('/api/users'),
  });

  useEffect(() => {
    if (data) setJsonPayload(data);
  }, [data, setJsonPayload]);

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({ email, name, password, role }),
      }),
    onSuccess: () => {
      addToast({ title: 'User created', variant: 'success' });
      setEmail('');
      setName('');
      qc.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err: any) => addToast({ title: 'Create user failed', description: err.message, variant: 'error' }),
  });

  const updateRoleMutation = useMutation({
    mutationFn: ({ id, nextRole }: { id: string; nextRole: string }) =>
      apiFetch(`/api/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      }),
    onSuccess: () => {
      addToast({ title: 'User role updated', variant: 'success' });
      qc.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err: any) => addToast({ title: 'Update failed', description: err.message, variant: 'error' }),
  });

  if (error) {
    return (
      <div className="p-4 rounded-xl bg-red-500/15 border border-red-500/30 text-red-400 text-sm">
        RBAC Restricted: {(error as Error).message}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">Users & RBAC Permission Matrix</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Centralized permissions.ts matrix enforced in Fastify middleware (Admin only).
        </p>
      </div>

      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <h2 className="font-semibold text-sm flex items-center gap-2">
          <UserPlus className="h-4 w-4 text-indigo-500" />
          <span>Add User</span>
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
          <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm" />
          <input placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm" />
          <input type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-sm" />
          <select value={role} onChange={(e) => setRole(e.target.value as any)} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm">
            <option value="ADMIN">ADMIN</option>
            <option value="INVENTORY_MANAGER">INVENTORY_MANAGER</option>
            <option value="ANALYST">ANALYST</option>
            <option value="VIEWER">VIEWER</option>
          </select>
        </div>
        <button
          onClick={() => createMutation.mutate()}
          disabled={!email || !name}
          className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold disabled:opacity-50"
        >
          Create User
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <th className="p-3">Name</th>
              <th className="p-3">Email</th>
              <th className="p-3">Role</th>
              <th className="p-3">Status</th>
            </tr>
          </thead>
          <tbody>
            {(data?.users ?? []).map((u: any) => (
              <tr key={u.id} className="border-b border-slate-100 dark:border-slate-800/60">
                <td className="p-3 font-medium">{u.name}</td>
                <td className="p-3 font-mono">{u.email}</td>
                <td className="p-3">
                  <select
                    value={u.role}
                    onChange={(e) => updateRoleMutation.mutate({ id: u.id, nextRole: e.target.value })}
                    className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="ADMIN">ADMIN</option>
                    <option value="INVENTORY_MANAGER">INVENTORY_MANAGER</option>
                    <option value="ANALYST">ANALYST</option>
                    <option value="VIEWER">VIEWER</option>
                  </select>
                </td>
                <td className="p-3">{u.isActive ? 'ACTIVE' : 'DISABLED'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Role Matrix */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
        <h2 className="font-semibold text-sm flex items-center gap-2">
          <Shield className="h-4 w-4 text-emerald-500" />
          <span>Role Permission Matrix</span>
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {(data?.matrix ?? []).map((m: any) => (
            <div key={m.role} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
              <div className="font-bold text-xs text-indigo-400 mb-2">{m.role}</div>
              <div className="flex flex-wrap gap-1">
                {m.permissions.map((p: string) => (
                  <span key={p} className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                    {p}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
