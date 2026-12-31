/// <reference types="vite/client" />

export const API_BASE = (import.meta.env.VITE_API_URL || (import.meta.env.PROD ? 'https://ioma-appraisal-new.naijacloud.app' : '')).replace(/\/$/, '');
export const apiUrl = (path: string) => `${API_BASE}${path}`;

export class ApiError extends Error {
  status: number;
  errors: string[];
  body: any;
  constructor(status: number, message: string, body: any) {
    super(message);
    this.status = status;
    this.body = body;
    this.errors = Array.isArray(body?.errors) ? body.errors : [];
  }
}

/** Cookie-authenticated JSON client. Tokens are never kept in JavaScript-readable storage. */
export async function api<T = any>(path: string, options: { method?: string; body?: unknown; quiet401?: boolean } = {}): Promise<T> {
  const res = await fetch(apiUrl(path), {
    method: options.method || 'GET',
    credentials: 'include',
    headers: options.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    if (res.status === 401 && !options.quiet401) window.dispatchEvent(new Event('auth:expired'));
    throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data);
  }
  return data as T;
}

export const get = <T = any>(path: string) => api<T>(path);
export const post = <T = any>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body ?? {} });
export const put = <T = any>(path: string, body?: unknown) => api<T>(path, { method: 'PUT', body: body ?? {} });
export const patch = <T = any>(path: string, body?: unknown) => api<T>(path, { method: 'PATCH', body: body ?? {} });
export const del = <T = any>(path: string) => api<T>(path, { method: 'DELETE' });

export const errorText = (e: unknown) => {
  if (e instanceof ApiError) return e.errors.length ? `${e.message} ${e.errors.slice(0, 3).join(' ')}` : e.message;
  return e instanceof Error ? e.message : 'Something went wrong.';
};
