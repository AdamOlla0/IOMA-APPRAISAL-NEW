import React, { useEffect } from 'react';
import type { Tone } from './lib';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Btn({ variant, size, className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'danger' | 'ghost' | 'solid-danger'; size?: 'sm' }) {
  return <button type="button" {...p} className={cx('btn', variant === 'primary' && 'primary', variant === 'danger' && 'danger', variant === 'solid-danger' && 'danger solid', variant === 'ghost' && 'ghost', size === 'sm' && 'sm', className)} />;
}
export const Card = ({ title, actions, children, className }: { title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string }) => (
  <section className={cx('card', className)}>{(title || actions) && <div className="card-title"><h3>{title}</h3><div className="row">{actions}</div></div>}{children}</section>
);
export const Chip = ({ tone = 'plain', children }: { tone?: Tone; children: React.ReactNode }) => <span className={cx('chip', tone)}>{children}</span>;
export const Banner = ({ tone = 'info', title, children, actions }: { tone?: 'info' | 'warning' | 'danger' | 'success'; title?: string; children?: React.ReactNode; actions?: React.ReactNode }) => (
  <div className={cx('banner', tone)} role={tone === 'danger' ? 'alert' : 'status'}><div style={{ flex: 1 }}>{title && <b>{title}</b>}{children && <div className="small muted" style={{ marginTop: title ? 2 : 0 }}>{children}</div>}</div>{actions}</div>
);
export const Empty = ({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) => <div className="empty"><b>{title}</b>{children}{action && <div style={{ marginTop: 14 }}>{action}</div>}</div>;
export const Spinner = () => <span className="spinner" role="progressbar" aria-label="Loading" />;
export const Loading = () => <div className="empty"><Spinner /></div>;
export const Bar = ({ value, tone }: { value: number; tone?: string }) => <div className="bar" role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: tone }} /></div>;

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return <div className="field"><label>{label}</label>{children}{error ? <span className="hint" style={{ color: 'var(--danger)' }}>{error}</span> : hint && <span className="hint">{hint}</span>}</div>;
}
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>((p, ref) => <input ref={ref} {...p} className={cx('input', p.className)} />);
export const Select = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx('select', p.className)} />;
export const Textarea = (p: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx('textarea', p.className)} />;

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className={cx('modal', wide && 'wide')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head"><h2>{title}</h2></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Tabs({ value, onChange, items }: { value: string; onChange: (v: any) => void; items: { id: string; label: string; badge?: number }[] }) {
  return <div className="tabs" role="tablist">{items.map(i => <button key={i.id} role="tab" aria-selected={value === i.id} className={cx('tab', value === i.id && 'active')} onClick={() => onChange(i.id)}>{i.label}{i.badge ? ` (${i.badge})` : ''}</button>)}</div>;
}

export function Timeline({ steps, current, done }: { steps: string[]; current: number; done?: boolean }) {
  return (
    <div className="timeline" aria-label="Progress">
      {steps.map((s, i) => {
        const state = done || i < current ? 'done' : i === current ? 'current' : '';
        return <div key={s + i} className={cx('tl-step', state)}><span className="tl-dot">{state === 'done' ? '✓' : i + 1}</span><span>{s}</span></div>;
      })}
    </div>
  );
}

export const Avatar = ({ name }: { name: string }) => <span className="avatar" aria-hidden>{(name || '?').split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase()}</span>;

export function Confirm({ title, children, confirmLabel = 'Confirm', danger, onConfirm, onClose, busy }: { title: string; children: React.ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: () => void; onClose: () => void; busy?: boolean }) {
  return <Modal title={title} onClose={onClose} footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant={danger ? 'solid-danger' : 'primary'} onClick={onConfirm} disabled={busy}>{confirmLabel}</Btn></>}>{children}</Modal>;
}
