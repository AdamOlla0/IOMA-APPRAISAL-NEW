import type { Appraisal, User } from '../types';

export const DAY = 86400_000;
export const fmtDate = (iso?: string | null) => iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
export const fmtDateTime = (iso?: string | null) => iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
export const daysSince = (iso?: string | null) => iso ? Math.floor((Date.now() - new Date(iso).getTime()) / DAY) : 0;
export const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]?.toUpperCase()).join('') || '?';
export const pct = (n: number, d: number) => d ? Math.round((n / d) * 100) : 0;
export const roleLabelFallback: Record<string, string> = { employee: 'Employee', supervisor: 'Supervisor', hod: 'Head of Department', snr_hod: 'Senior Head', third_party: 'Independent Reviewer', hr_admin: 'HR Administrator' };

export function contrastInk(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.42 ? '#0f172a' : '#ffffff';
}

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'plain';

export interface AppraisalStatus {
  label: string;
  tone: Tone;
  stageIndex: number;       // 0..chain.length-1 while in review; chain.length when completed
  waitingOnId: string | null;
  since: string | null;
  dueAt: string | null;
  overdue: boolean;
  daysLeft: number | null;
}

/** One place that turns the server's lifecycle fields into the status shown everywhere in the UI. */
export function appraisalStatus(a: Appraisal | null | undefined, stageDueDays: number): AppraisalStatus {
  if (!a) return { label: 'Not started', tone: 'plain', stageIndex: 0, waitingOnId: null, since: null, dueAt: null, overdue: false, daysLeft: null };
  const chain = a.chain || [];
  const step = Number.isInteger(a.currentStep) ? a.currentStep! : 0;
  if (a.status === 'completed') {
    const l = a.lifecycle || 'released';
    const map: Record<string, [string, Tone]> = {
      held: ['Result on hold', 'warning'], released: ['Result released', 'info'], acknowledged: ['Acknowledged', 'success'],
      disputed: ['Dispute pending', 'danger'], resolved: ['Dispute resolved', 'success'], closed: ['Closed', 'success'], in_review: ['Completed', 'success'],
    };
    const [label, tone] = map[l] || ['Completed', 'success'];
    return { label, tone, stageIndex: chain.length, waitingOnId: l === 'disputed' ? 'HR' : null, since: a.completedAt || a.updatedAt || null, dueAt: null, overdue: false, daysLeft: null };
  }
  const entry = a.sla?.[step]?.stageEntryTime || a.updatedAt || a.createdAt || null;
  const dueAt = entry ? new Date(new Date(entry).getTime() + stageDueDays * DAY).toISOString() : null;
  const daysLeft = dueAt ? Math.ceil((new Date(dueAt).getTime() - Date.now()) / DAY) : null;
  const overdue = daysLeft !== null && daysLeft < 0;
  let label = step === 0 ? 'Self-appraisal' : step === 1 ? 'With supervisor' : 'With reviewer';
  let tone: Tone = overdue ? 'danger' : daysLeft !== null && daysLeft <= 2 ? 'warning' : 'info';
  if (a.flagged === 'CONFLICT') { label = 'Conflict declared'; tone = 'danger'; }
  else if (a.flagged === 'CHAIN_BROKEN') { label = 'Reviewer missing'; tone = 'danger'; }
  else if (a.flagged === 'STALLED') { label = 'Stalled'; tone = 'danger'; }
  return { label, tone, stageIndex: step, waitingOnId: a.writerOverride?.[step] || chain[step] || null, since: entry, dueAt, overdue, daysLeft };
}

export const nameOf = (users: User[], id?: string | null) => users.find(u => u.id === id)?.name || id || '—';

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map(r => r.map(v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\n');
}
export function downloadText(filename: string, text: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); URL.revokeObjectURL(url);
}
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []; let cur: string[] = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { cur.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; cur.push(cell); rows.push(cur); cur = []; cell = ''; }
    else cell += c;
  }
  if (cell.length || cur.length) { cur.push(cell); rows.push(cur); }
  const [head, ...body] = rows.filter(r => r.some(x => x.trim()));
  if (!head) return [];
  const keys = head.map(h => h.trim().toLowerCase().replace(/[^a-z]/g, ''));
  return body.map(r => Object.fromEntries(keys.map((k, i) => [k, (r[i] || '').trim()])));
}
