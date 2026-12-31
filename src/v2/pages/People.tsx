import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../store';
import { useFetch } from '../data';
import { del, errorText, patch, post } from '../api';
import { Banner, Btn, Card, Chip, Confirm, Empty, Field, Input, Modal, Select, Tabs } from '../ui';
import { downloadText, parseCsv, toCsv } from '../lib';
import type { User } from '../../types';

const ROLES = ['employee', 'supervisor', 'hod', 'snr_hod', 'third_party', 'hr_admin'] as const;
const tempPassword = () => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'; const b = crypto.getRandomValues(new Uint8Array(12)); return [...b].map(x => a[x % a.length]).join('') + '7'; };

export function People() {
  const { users, refreshUsers, t, toast } = useApp();
  const [tab, setTab] = useState<'dir' | 'chart' | 'import' | 'health'>('dir');
  useEffect(() => { void refreshUsers(); }, [refreshUsers]);
  const health = useFetch<{ checked: number; issues: any[] }>('/api/chain-health', [users.length]);
  const errs = (health.data?.issues || []).filter(i => i.severity === 'error').length;
  return (
    <div className="fadein">
      <div className="page-head"><div><h1>People</h1><p>Everyone who takes part, and who reports to whom. Reporting lines decide who reviews whom.</p></div></div>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'dir', label: 'Directory', badge: users.filter(u => !u.deactivated).length }, { id: 'chart', label: 'Org chart' }, { id: 'import', label: 'Bulk import' }, { id: 'health', label: 'Reporting-line check', badge: errs }]} />
      {tab === 'dir' && <Directory />}
      {tab === 'chart' && <OrgChart />}
      {tab === 'import' && <BulkImport onDone={() => { void refreshUsers(); health.reload(); }} />}
      {tab === 'health' && <Health data={health.data} loading={health.loading} reload={health.reload} />}
    </div>
  );
}

function Directory() {
  const { users, refreshUsers, t, toast } = useApp();
  const [q, setQ] = useState(''); const [role, setRole] = useState(''); const [showInactive, setShowInactive] = useState(false);
  const [edit, setEdit] = useState<User | 'new' | null>(null);
  const [creds, setCreds] = useState<{ id: string; password: string; note?: string } | null>(null);
  const [off, setOff] = useState<User | null>(null);
  const [purge, setPurge] = useState<User | null>(null);
  const shown = users.filter(u => (showInactive || !u.deactivated) && (!role || u.systemRole === role) && (!q || `${u.name} ${u.id} ${u.department}`.toLowerCase().includes(q.toLowerCase())));
  const reset = async (u: User) => { const pw = tempPassword(); try { await patch(`/api/users/${u.id}`, { password: pw }); setCreds({ id: u.id, password: pw, note: 'They must choose their own password at first sign-in.' }); } catch (e) { toast(errorText(e), 'error'); } };
  return (
    <>
      <div className="row between" style={{ marginBottom: 14 }}>
        <div className="row"><Input placeholder="Search name, ID or department" value={q} onChange={e => setQ(e.target.value)} style={{ width: 280 }} aria-label="Search" />
          <Select value={role} onChange={e => setRole(e.target.value)} style={{ width: 200 }} aria-label="Role"><option value="">All roles</option>{ROLES.map(r => <option key={r} value={r}>{t(r)}</option>)}</Select>
          <label className="check small"><input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} />Show deactivated</label></div>
        <Btn variant="primary" onClick={() => setEdit('new')}>Add person</Btn>
      </div>
      <div className="table-wrap"><table className="table"><thead><tr><th>Person</th><th>Role</th><th>Department</th><th>Reports to</th><th>Form</th><th /></tr></thead><tbody>
        {shown.map(u => (
          <tr key={u.id} style={{ opacity: u.deactivated ? .55 : 1 }}>
            <td><b>{u.name}</b><div className="faint">{u.id}{u.email ? ` · ${u.email}` : ''}</div></td>
            <td><Chip tone="plain">{t(u.systemRole)}</Chip>{u.deactivated && <> <Chip tone="danger">deactivated</Chip></>}</td>
            <td>{u.department}</td>
            <td>{users.find(x => x.id === u.supervisorId)?.name || (u.supervisorId ? <span style={{ color: 'var(--danger)' }}>{u.supervisorId} (missing)</span> : '—')}</td>
            <td className="small">{u.jobRole || '—'}</td>
            <td><div className="row nowrap" style={{ justifyContent: 'flex-end' }}>
              {!u.deactivated && <><Btn size="sm" onClick={() => setEdit(u)}>Edit</Btn><Btn size="sm" onClick={() => reset(u)}>Reset password</Btn><Btn size="sm" variant="danger" onClick={() => setOff(u)}>Deactivate</Btn></>}
              {u.deactivated && <><Btn size="sm" onClick={async () => { try { await post(`/api/users/${u.id}/reactivate`); await refreshUsers(); toast('Reactivated.', 'success'); } catch (e) { toast(errorText(e), 'error'); } }}>Reactivate</Btn><Btn size="sm" variant="danger" onClick={() => setPurge(u)}>Erase completely</Btn></>}
              {!u.deactivated && <Btn size="sm" variant="danger" onClick={() => setPurge(u)}>Erase completely</Btn>}
            </div></td>
          </tr>))}
      </tbody></table>{shown.length === 0 && <Empty title="No one matches" />}</div>
      {edit && <UserForm user={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={(c) => { setEdit(null); void refreshUsers(); if (c) setCreds(c); }} />}
      {off && <Confirm title={`Deactivate ${off.name}?`} danger confirmLabel="Deactivate" onClose={() => setOff(null)} onConfirm={async () => { try { await del(`/api/users/${off.id}`); toast('Deactivated. Their appraisal history is kept.', 'success'); setOff(null); await refreshUsers(); } catch (e) { toast(errorText(e), 'error'); } }}>
        <p>They will no longer be able to sign in. Appraisal history is kept. Any in-flight appraisal that depends on them is flagged so HR can reassign it.</p></Confirm>}
      {purge && <Confirm title={`Erase ${purge.name} completely?`} danger confirmLabel="Erase permanently" onClose={() => setPurge(null)} onConfirm={async () => { try { await del(`/api/users/${purge.id}/permanent`); toast(`${purge.name} and linked account/appraisal records erased.`, 'success'); setPurge(null); await refreshUsers(); } catch (e) { toast(errorText(e), 'error'); } }}>
        <p>This permanently removes the person, login credentials, appraisal, archived appraisal, notes and notifications. This cannot be undone.</p></Confirm>}
      {creds && <Modal title="Temporary password" onClose={() => setCreds(null)} footer={<Btn variant="primary" onClick={() => setCreds(null)}>Done</Btn>}>
        <Banner tone="warning" title="Shown once">Share it securely. {creds.note}</Banner>
        <div className="row" style={{ marginTop: 14 }}><b>{creds.id}</b><code style={{ fontSize: '1.1rem', padding: '6px 10px', background: 'var(--surface-2)', borderRadius: 8 }}>{creds.password}</code><Btn size="sm" onClick={() => navigator.clipboard?.writeText(creds.password)}>Copy</Btn></div></Modal>}
    </>
  );
}

function UserForm({ user, onClose, onSaved }: { user: User | null; onClose: () => void; onSaved: (c?: { id: string; password: string; note?: string }) => void }) {
  const { users, t, toast } = useApp();
  const templates = useFetch<any[]>('/api/form-templates');
  const [f, setF] = useState<any>({ id: user?.id || '', name: user?.name || '', email: user?.email || '', department: user?.department || '', systemRole: user?.systemRole || 'employee', supervisorId: user?.supervisorId || '', jobRole: user?.jobRole || 'default' });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const depts = [...new Set(users.map(u => u.department).filter(Boolean))];
  const forms = useMemo(() => { const m = new Map<string, any>(); (templates.data || []).filter(x => x.status === 'published').forEach(x => { if (!m.has(x.id) || x.version > m.get(x.id).version) m.set(x.id, x); }); return [...m.values()]; }, [templates.data]);
  const bosses = users.filter(u => !u.deactivated && u.id !== user?.id && ['supervisor', 'hod', 'snr_hod', 'hr_admin'].includes(u.systemRole));
  const save = async () => {
    setBusy(true); setErr('');
    try {
      if (user) { await patch(`/api/users/${user.id}`, { name: f.name, email: f.email, department: f.department, systemRole: f.systemRole, supervisorId: f.supervisorId || null, jobRole: f.jobRole }); toast('Saved. Open appraisals follow the new reporting line.', 'success'); onSaved(); }
      else {
        const res = await post('/api/users', { user: { id: f.id, name: f.name, email: f.email || undefined, department: f.department, systemRole: f.systemRole, supervisorId: f.supervisorId || undefined, jobRole: f.jobRole }, password: undefined });
        if (res.appraisalError) toast(`Created, but no appraisal yet: ${res.appraisalError}`, 'error'); else toast('Person added.', 'success');
        onSaved(res.temporaryPassword ? { id: f.id.toUpperCase(), password: res.temporaryPassword, note: 'They must choose their own password at first sign-in.' } : undefined);
      }
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  const set = (k: string) => (e: React.ChangeEvent<any>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title={user ? `Edit ${user.name}` : 'Add a person'} onClose={onClose} wide footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !f.id || !f.name || !f.department} onClick={save}>{user ? 'Save changes' : 'Add person'}</Btn></>}>
      <div className="stack">
        {err && <Banner tone="danger">{err}</Banner>}
        <div className="grid cols-2">
          <Field label={t('staffId')}><Input value={f.id} onChange={set('id')} disabled={!!user} /></Field>
          <Field label="Full name"><Input value={f.name} onChange={set('name')} /></Field>
          <Field label="Work email (optional)" hint="Used for notifications if email is configured."><Input type="email" value={f.email} onChange={set('email')} /></Field>
          <Field label="Department"><Input list="depts" value={f.department} onChange={set('department')} /><datalist id="depts">{depts.map(d => <option key={d} value={d} />)}</datalist></Field>
          <Field label="Role"><Select value={f.systemRole} onChange={set('systemRole')}>{ROLES.map(r => <option key={r} value={r}>{t(r)}</option>)}</Select></Field>
          <Field label="Reports to" hint="Reviewers are worked out from this."><Select value={f.supervisorId} onChange={set('supervisorId')}><option value="">No one</option>{bosses.map(b => <option key={b.id} value={b.id}>{b.name} ({t(b.systemRole)})</option>)}</Select></Field>
          <Field label="Appraisal form"><Select value={f.jobRole} onChange={set('jobRole')}>{forms.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
        </div>
        {!user && <p className="faint">A strong temporary password is generated for you. The person must replace it at first sign-in.</p>}
      </div>
    </Modal>
  );
}

function OrgChart() {
  const { users, t } = useApp();
  const active = users.filter(u => !u.deactivated);
  const kids = (id: string) => active.filter(u => u.supervisorId === id);
  const roots = active.filter(u => !u.supervisorId || !active.find(x => x.id === u.supervisorId));
  const Node = ({ u, depth }: { u: User; depth: number }): any => (
    <li style={{ listStyle: 'none' }}>
      <div className="row" style={{ padding: '6px 0' }}><b>{u.name}</b><Chip tone="plain">{t(u.systemRole)}</Chip><span className="faint">{u.department}</span></div>
      {depth < 8 && kids(u.id).length > 0 && <ul style={{ margin: 0, paddingLeft: 22, borderLeft: '2px solid var(--border)' }}>{kids(u.id).map(k => <Node key={k.id} u={k} depth={depth + 1} />)}</ul>}
    </li>
  );
  return <Card>{roots.length === 0 ? <Empty title="No people yet" /> : <ul style={{ margin: 0, padding: 0 }}>{roots.map(r => <Node key={r.id} u={r} depth={0} />)}</ul>}</Card>;
}

function Health({ data, loading, reload }: { data: any; loading: boolean; reload: () => void }) {
  if (loading || !data) return <Card><Empty title="Checking…" /></Card>;
  return (
    <Card title={`Reporting-line check (${data.checked} people)`} actions={<Btn size="sm" onClick={reload}>Re-check</Btn>}>
      {data.issues.length === 0 ? <Banner tone="success" title="Every reporting line resolves to a valid chain">Employees have a supervisor and someone above them; there are no loops.</Banner> : (
        <div className="stack">{data.issues.map((i: any, n: number) => <div key={n} className="banner" style={{ alignItems: 'center' }}><Chip tone={i.severity === 'error' ? 'danger' : 'warning'}>{i.severity}</Chip><div><b>{i.name}</b> <span className="faint">{i.userId}</span><div className="small muted">{i.messages.join(' ')}</div></div></div>)}</div>
      )}
    </Card>
  );
}

function BulkImport({ onDone }: { onDone: () => void }) {
  const { users, toast, t } = useApp();
  const [text, setText] = useState('');
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const rows = useMemo(() => parseCsv(text), [text]);
  const checked = useMemo(() => {
    const existing = new Set(users.map(u => u.id.toUpperCase()));
    const inFile = new Map<string, string>();
    rows.forEach(r => { if (r.id) inFile.set(r.id.toUpperCase(), (r.supervisorid || '').toUpperCase()); });
    const seen = new Set<string>();
    return rows.map(r => {
      const id = (r.id || '').toUpperCase(); const problems: string[] = [];
      if (!id) problems.push('missing id'); else if (existing.has(id)) problems.push('already exists'); else if (seen.has(id)) problems.push('duplicate in file');
      seen.add(id);
      if (!r.name) problems.push('missing name');
      const role = (r.systemrole || 'employee').toLowerCase();
      if (!ROLES.includes(role as any)) problems.push(`unknown role "${r.systemrole}"`);
      const sup = (r.supervisorid || '').toUpperCase();
      if (sup && !existing.has(sup) && !inFile.has(sup)) problems.push(`supervisor ${sup} not found`);
      let cur = sup; const loop = new Set([id]);
      while (cur) { if (loop.has(cur)) { problems.push('reporting loop'); break; } loop.add(cur); cur = inFile.get(cur) || users.find(u => u.id === cur)?.supervisorId?.toUpperCase() || ''; }
      return { r, id, role, problems };
    });
  }, [rows, users]);
  const valid = checked.filter(c => c.problems.length === 0);
  const submit = async () => {
    setBusy(true);
    try {
      const registrations = valid.map(({ r, role }) => ({ user: { id: r.id, name: r.name, department: r.department || 'General', systemRole: role, supervisorId: r.supervisorid || undefined, jobRole: r.jobrole || 'default', email: r.email || undefined }, password: r.password || undefined }));
      const res = await post('/api/users/bulk', { registrations });
      setResult(res); onDone(); toast(`${res.success} people added.`, 'success');
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <Card title="Import from CSV" actions={<Btn size="sm" onClick={() => downloadText('people-template.csv', toCsv([['id', 'name', 'department', 'systemRole', 'supervisorId', 'jobRole', 'email', 'password'], ['E1001', 'Ada Obi', 'Finance', 'employee', 'S2001', 'default', 'ada@example.org', '']]))}>Download template</Btn>}>
        <p className="muted" style={{ marginBottom: 10 }}>Columns: id, name, department, systemRole ({ROLES.join(', ')}), supervisorId, jobRole, email, password. Leave password blank to generate a temporary one for each person.</p>
        <input type="file" accept=".csv,text/csv" onChange={async e => { const f = e.target.files?.[0]; if (f) setText(await f.text()); }} aria-label="CSV file" />
        <textarea className="textarea" style={{ marginTop: 10, fontFamily: 'monospace' }} placeholder="…or paste CSV here" value={text} onChange={e => setText(e.target.value)} />
      </Card>
      {rows.length > 0 && (
        <Card title={`Preview: ${valid.length} ready, ${checked.length - valid.length} with problems`} actions={<Btn variant="primary" disabled={busy || valid.length === 0} onClick={submit}>Import {valid.length} people</Btn>}>
          <div className="table-wrap"><table className="table"><thead><tr><th>ID</th><th>Name</th><th>Role</th><th>Reports to</th><th>Check</th></tr></thead><tbody>
            {checked.map((c, i) => <tr key={i}><td>{c.r.id}</td><td>{c.r.name}</td><td>{t(c.role)}</td><td>{c.r.supervisorid || '—'}</td><td>{c.problems.length ? <Chip tone="danger">{c.problems.join('; ')}</Chip> : <Chip tone="success">ok</Chip>}</td></tr>)}
          </tbody></table></div>
        </Card>
      )}
      {result && (
        <Banner tone={result.errors.length ? 'warning' : 'success'} title={`${result.success} added`} actions={Object.keys(result.temporaryPasswords || {}).length ? <Btn onClick={() => downloadText('temporary-passwords.csv', toCsv([['id', 'temporary password'], ...(Object.entries(result.temporaryPasswords) as [string, string][])]))}>Download temporary passwords</Btn> : undefined}>
          {result.errors.length > 0 && <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{result.errors.slice(0, 8).map((e: string, i: number) => <li key={i}>{e}</li>)}</ul>}
        </Banner>
      )}
    </div>
  );
}
