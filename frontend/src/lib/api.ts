export const API_BASE = import.meta.env.VITE_API_URL || '';
export const MCP_BASE = import.meta.env.VITE_MCP_URL || 'http://localhost:4001';

let accessTokenMemory: string | null = localStorage.getItem('agsk_access_token');

export function getAccessToken() {
  return accessTokenMemory;
}

export function setAccessToken(token: string | null) {
  accessTokenMemory = token;
  if (token) localStorage.setItem('agsk_access_token', token);
  else localStorage.removeItem('agsk_access_token');
}

export async function apiFetch<T = any>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<T> {
  const url = `${API_BASE}${path}`;
  const headers = new Headers(options.headers || {});
  if (!options.skipAuth && accessTokenMemory) {
    headers.set('Authorization', `Bearer ${accessTokenMemory}`);
  }
  if (!(options.body instanceof FormData) && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res = await fetch(url, { ...options, headers, credentials: 'include' });

  if (res.status === 401 && !options.skipAuth && !path.includes('/api/auth/')) {
    // Try rotating refresh cookie
    const refreshRes = await fetch(`${API_BASE}/api/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    });
    if (refreshRes.ok) {
      const refreshData = await refreshRes.json();
      setAccessToken(refreshData.accessToken);
      headers.set('Authorization', `Bearer ${refreshData.accessToken}`);
      res = await fetch(url, { ...options, headers, credentials: 'include' });
    } else {
      setAccessToken(null);
    }
  }

  if (!res.ok) {
    let errBody: any = { error: res.statusText };
    try {
      errBody = await res.json();
    } catch {
      // ignore non-json error
    }
    const err = new Error(errBody.error || `HTTP ${res.status}`) as Error & {
      status?: number;
      code?: string;
      required_permission?: string;
      required_scope?: string;
    };
    err.status = res.status;
    err.code = errBody.code;
    err.required_permission = errBody.required_permission;
    err.required_scope = errBody.required_scope;
    throw err;
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

export async function downloadWithAuth(path: string, fallbackName: string) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: accessTokenMemory ? { Authorization: `Bearer ${accessTokenMemory}` } : {},
    credentials: 'include',
  });
  if (!res.ok) {
    throw new Error(`Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') || '';
  const match = disp.match(/filename="([^"]+)"/);
  const fileName = match?.[1] || fallbackName;
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}
