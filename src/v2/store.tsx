import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiUrl, get } from './api';
import { contrastInk } from './lib';
import type { User } from '../types';

export type Policy = {
  stageDueDays: number; reminderDaysBeforeDue: number; escalateAfterOverdueDays: number; disputeWindowDays: number;
  holdResults: boolean; blindReview: boolean; requireJustificationAtExtremes: boolean; allowShortChain: boolean;
  passwordMinLength: number; sessionHours: number; employeeSeesResultsAfterRelease: boolean; aiImportEnabled: boolean;
};
export type Settings = { branding?: any; policy?: Policy; terminology?: Record<string, string> };
export type Notice = { id: string; userId: string; type: string; title: string; body: string; appraisalId?: string; createdAt: string; readAt: string | null };
type Toast = { id: number; type: 'info' | 'success' | 'error'; text: string };

const DEFAULT_POLICY: Policy = { stageDueDays: 7, reminderDaysBeforeDue: 2, escalateAfterOverdueDays: 3, disputeWindowDays: 7, holdResults: false, blindReview: false, requireJustificationAtExtremes: false, allowShortChain: true, passwordMinLength: 8, sessionHours: 8, employeeSeesResultsAfterRelease: true, aiImportEnabled: true };

type Ctx = {
  booting: boolean; initialized: boolean; user: User | null; users: User[]; settings: Settings; policy: Policy;
  mustChangePassword: boolean; notices: Notice[]; unread: number; theme: 'light' | 'dark';
  t: (key: string) => string;
  reload: () => Promise<void>; refreshUsers: () => Promise<void>; refreshNotices: () => Promise<void>;
  setUser: (u: User | null) => void; toast: (text: string, type?: Toast['type']) => void; toggleTheme: () => void;
  setMustChange: (v: boolean) => void;
};
const AppCtx = createContext<Ctx>(null as any);
export const useApp = () => useContext(AppCtx);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [booting, setBooting] = useState(true);
  const [initialized, setInitialized] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [settings, setSettings] = useState<Settings>({});
  const [mustChangePassword, setMustChange] = useState(false);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => (localStorage.getItem('v2_theme') as any) || 'dark');
  const seq = useRef(0);

  const toast = useCallback((text: string, type: Toast['type'] = 'info') => {
    const id = ++seq.current;
    setToasts(list => [...list, { id, type, text }]);
    setTimeout(() => setToasts(list => list.filter(x => x.id !== id)), type === 'error' ? 7000 : 3800);
  }, []);

  const reload = useCallback(async () => {
    try {
      const data = await get('/api/bootstrap');
      setInitialized(!!data.initialized);
      setSettings(data.settings || {});
      if (data.me?.user) {
        setUser(data.me.user);
        setUsers(Array.isArray(data.users) ? data.users : []);
        const me = await get('/api/me').catch(() => null);
        setMustChange(!!me?.mustChangePassword);
      } else { setUser(null); setUsers([]); }
    } catch { /* offline: stay on current screen */ }
    finally { setBooting(false); }
  }, []);

  const refreshUsers = useCallback(async () => { setUsers(await get('/api/users?includeInactive=1').catch(() => [])); }, []);
  const refreshNotices = useCallback(async () => {
    const r = await get('/api/notifications').catch(() => null);
    if (r) setNotices(r.items || []);
  }, []);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { const on = () => { setUser(null); toast('Your session has ended. Please sign in again.', 'error'); }; window.addEventListener('auth:expired', on); return () => window.removeEventListener('auth:expired', on); }, [toast]);
  useEffect(() => {
    if (!user) return;
    void refreshNotices();
    const id = setInterval(refreshNotices, 60_000);
    return () => clearInterval(id);
  }, [user?.id, refreshNotices]);

  // Live branding updates over the settings stream.
  useEffect(() => {
    const es = new EventSource(apiUrl('/api/settings/stream'), { withCredentials: true });
    es.onmessage = e => { try { setSettings(JSON.parse(e.data)); } catch { /* ignore */ } };
    return () => es.close();
  }, []);

  const policy = useMemo(() => ({ ...DEFAULT_POLICY, ...(settings.policy || {}) }), [settings.policy]);
  const terminology = settings.terminology || {};
  const t = useCallback((key: string) => terminology[key] || ({ appraisal: 'Appraisal', cycle: 'Appraisal cycle', employee: 'Employee', supervisor: 'Supervisor', hod: 'Head of Department', snr_hod: 'Senior Head', hr_admin: 'HR Administrator', third_party: 'Independent Reviewer', staffId: 'Staff ID', goal: 'Key Result Area', dispute: 'Dispute', selfStage: 'Self-appraisal', reviewStage: 'Supervisor review', secondStage: 'Second-level review' } as Record<string, string>)[key] || key, [terminology]);

  // Tenant theme: accent colour, dark/light, document title.
  useEffect(() => {
    const b = settings.branding || {};
    const root = document.documentElement;
    const accent = /^#[0-9a-f]{6}$/i.test(b.accentColor || '') ? b.accentColor : '#2563eb';
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-ink', contrastInk(accent));
    const mode = b.themeMode === 'light' || b.themeMode === 'dark' ? b.themeMode : theme;
    root.setAttribute('data-theme', mode);
    root.style.setProperty('--accent-2',b.secondaryColor||'#8766de');
    const icon=document.querySelector<HTMLLinkElement>('link[rel=icon]');if(icon){icon.href=(mode==='dark'&&b.inverseMark)||b.logoDataUrl||b.logoUrl||'data:,';}
    document.title = `${b.orgName || 'Appraisal'} · ${t('appraisal')}`;
  }, [settings.branding, theme, t]);

  const toggleTheme = useCallback(() => setTheme(v => { const n = v === 'light' ? 'dark' : 'light'; localStorage.setItem('v2_theme', n); return n; }), []);
  const unread = notices.filter(n => !n.readAt).length;

  const value: Ctx = { booting, initialized, user, users, settings, policy, mustChangePassword, notices, unread, theme, t, reload, refreshUsers, refreshNotices, setUser, toast, toggleTheme, setMustChange };
  return (
    <AppCtx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">{toasts.map(x => <div key={x.id} className={`toast ${x.type}`}>{x.text}</div>)}</div>
    </AppCtx.Provider>
  );
}
