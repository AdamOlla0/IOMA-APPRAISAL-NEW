import React, { useState } from 'react';
import { post, errorText } from '../api';
import { useApp } from '../store';
import { Banner, Btn, Field, Input } from '../ui';

import {SignFrame,Mode} from '../Identity';
export function Login() {
  const { reload, t, settings } = useApp();
  const [id, setId] = useState(''); const [pw, setPw] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await post('/api/login', { staffId: id.trim(), password: pw }); await reload(); }
    catch (x) { setErr(errorText(x)); } finally { setBusy(false); }
  };
  return (
    <SignFrame><form onSubmit={submit} noValidate>
      
      <div className="stack">
        {err && <Banner tone="danger">{err}</Banner>}
        <Field label={t('staffId')}><Input autoFocus autoComplete="username" value={id} onChange={e => setId(e.target.value)} required /></Field>
        <Field label="Password"><Input type="password" autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)} required /></Field>
        <Btn variant="primary" type="submit" disabled={busy || !id || !pw}>{busy ? 'Signing in…' : 'Sign in'}</Btn>
        <p className="faint" style={{ textAlign: 'center' }}>{settings.branding?.support||'Forgotten your password? Ask your HR administrator for a reset.'}</p>
      </div>
    </form></SignFrame>
  );
}

export function Setup() {
  const { reload } = useApp();
  const [f, setF] = useState({ name: '', id: '', password: '', confirm: '', token: '' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    if (f.password !== f.confirm) return setErr('Passwords do not match.');
    setBusy(true);
    try { await post('/api/setup', { name: f.name, id: f.id, password: f.password, setupToken: f.token || undefined }); await post('/api/login', { staffId: f.id, password: f.password }); await reload(); }
    catch (x) { setErr(errorText(x)); } finally { setBusy(false); }
  };
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="auth"><form className="card fadein" onSubmit={submit}>
      <div style={{ textAlign: 'center', marginBottom: 18 }}><Mode/><h1>Set up your portal</h1><p className="muted" style={{ marginTop: 4 }}>Create the first HR administrator. After setup, add your logo in Settings → White label.</p></div>
      <div className="stack">
        {err && <Banner tone="danger">{err}</Banner>}
        <Field label="Full name"><Input value={f.name} onChange={set('name')} required /></Field>
        <Field label="Staff ID" hint="Letters, numbers, dot, dash or underscore."><Input value={f.id} onChange={set('id')} required /></Field>
        <Field label="Password" hint="At least 8 characters with letters and numbers."><Input type="password" autoComplete="new-password" value={f.password} onChange={set('password')} required /></Field>
        <Field label="Confirm password"><Input type="password" autoComplete="new-password" value={f.confirm} onChange={set('confirm')} required /></Field>
        <Field label="Setup token (only if your server requires one)"><Input value={f.token} onChange={set('token')} /></Field>
        <Btn variant="primary" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create administrator'}</Btn>
      </div>
    </form></div>
  );
}

export function ChangePassword({ forced }: { forced?: boolean }) {
  const { policy, setMustChange, toast } = useApp();
  const [f, setF] = useState({ cur: '', next: '', confirm: '' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    if (f.next !== f.confirm) return setErr('The new passwords do not match.');
    setBusy(true);
    try { await post('/api/me/password', { currentPassword: f.cur, newPassword: f.next }); setMustChange(false); setF({ cur: '', next: '', confirm: '' }); toast('Password updated. Other devices were signed out.', 'success'); }
    catch (x) { setErr(errorText(x)); } finally { setBusy(false); }
  };
  const body = (
    <form onSubmit={submit} className="stack">
      {forced && <Banner tone="warning" title="Choose your own password">Your administrator set a temporary password. Replace it to continue.</Banner>}
      {err && <Banner tone="danger">{err}</Banner>}
      <Field label={forced ? 'Temporary password' : 'Current password'}><Input type="password" autoComplete="current-password" value={f.cur} onChange={e => setF({ ...f, cur: e.target.value })} required /></Field>
      <Field label="New password" hint={`At least ${policy.passwordMinLength} characters, with letters and numbers.`}><Input type="password" autoComplete="new-password" value={f.next} onChange={e => setF({ ...f, next: e.target.value })} required /></Field>
      <Field label="Confirm new password"><Input type="password" autoComplete="new-password" value={f.confirm} onChange={e => setF({ ...f, confirm: e.target.value })} required /></Field>
      <Btn variant="primary" type="submit" disabled={busy}>Update password</Btn>
    </form>
  );
  if (forced) return <div className="auth"><div className="card fadein"><div style={{ marginBottom: 16 }}><h1>Update your password</h1></div>{body}</div></div>;
  return body;
}
