import React, { useState } from 'react';
import { useApp } from '../store';
import { errorText, post } from '../api';
import { Banner, Btn, Card, Confirm, Field, Modal, Select, Textarea } from '../ui';
import type { Appraisal, User } from '../../types';

/** HR-only controls. Each one is a server-side, audited transition that needs a written reason. */
export function HrTools({ a, users, onChanged }: { a: Appraisal; users: User[]; onChanged: () => void }) {
  const { toast, t } = useApp();
  const [modal, setModal] = useState<'' | 'reassign' | 'override' | 'restart'>('');
  const [busy, setBusy] = useState(false);
  const step = a.currentStep || 0;
  const [form, setForm] = useState({ step: Math.max(1, step), newUserId: '', reason: '', action: 'force_reopen' });
  const eligible = users.filter(u => !u.deactivated && ['supervisor', 'hod', 'snr_hod', 'third_party', 'hr_admin'].includes(u.systemRole) && u.id !== a.employeeId && !(a.chain || []).filter((_, i) => i !== form.step).includes(u.id));
  const reassignable = (a.chain || []).map((_, i) => i).filter(i => i >= 1 && i >= step);

  const run = async (path: string, body: any, ok: string) => {
    setBusy(true);
    try { await post(`/api/appraisals/${a.id}/${path}`, body); toast(ok, 'success'); setModal(''); setForm(f => ({ ...f, reason: '' })); onChanged(); }
    catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };

  return (
    <Card title="HR tools">
      <p className="faint" style={{ marginBottom: 12 }}>Every action below needs a reason and is written to the audit log by the server.</p>
      <div className="row">
        {a.status !== 'completed' && reassignable.length > 0 && <Btn onClick={() => setModal('reassign')}>Reassign reviewer</Btn>}
        <Btn onClick={() => setModal('override')}>Override…</Btn>
        {a.status !== 'completed' && <Btn onClick={() => run('nudge', {}, 'Reminder sent.')}>Send reminder</Btn>}
        {a.status === 'completed' && a.lifecycle === 'held' && <Btn variant="primary" onClick={() => run('release', {}, 'Result released.')}>Release result</Btn>}
        {a.status === 'completed' && a.lifecycle !== 'closed' && a.lifecycle !== 'disputed' && <Btn onClick={() => run('close', {}, 'Appraisal closed.')}>Close appraisal</Btn>}
        <Btn variant="danger" onClick={() => setModal('restart')}>Archive and restart</Btn>
      </div>

      {modal === 'reassign' && (
        <Modal title="Reassign a reviewer" onClose={() => setModal('')} footer={<><Btn onClick={() => setModal('')}>Cancel</Btn><Btn variant="primary" disabled={busy || !form.newUserId || form.reason.trim().length < 5} onClick={() => run('reassign', { step: form.step, newUserId: form.newUserId, reason: form.reason }, 'Reviewer reassigned and notified.')}>Reassign</Btn></>}>
          <div className="stack">
            <Banner tone="info">Submitted steps cannot be changed. Pick the step that is still open or waiting.</Banner>
            <Field label="Step"><Select value={form.step} onChange={e => setForm({ ...form, step: Number(e.target.value) })}>{reassignable.map(i => <option key={i} value={i}>{i === 1 ? t('reviewStage') : t('secondStage')} (currently {users.find(u => u.id === a.chain[i])?.name || a.chain[i]})</option>)}</Select></Field>
            <Field label="New reviewer"><Select value={form.newUserId} onChange={e => setForm({ ...form, newUserId: e.target.value })}><option value="">Choose…</option>{eligible.map(u => <option key={u.id} value={u.id}>{u.name} ({t(u.systemRole)}, {u.department})</option>)}</Select></Field>
            <Field label="Reason"><Textarea value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} placeholder="e.g. Reviewer on long leave" /></Field>
          </div>
        </Modal>
      )}
      {modal === 'override' && (
        <Modal title="Override" onClose={() => setModal('')} footer={<><Btn onClick={() => setModal('')}>Cancel</Btn><Btn variant="primary" disabled={busy || form.reason.trim().length < 10} onClick={() => run('override', { action: form.action, reason: form.reason }, form.action === 'force_reopen' ? 'Step reopened.' : 'You can now write at the current step.')}>Apply override</Btn></>}>
          <div className="stack">
            <Field label="Action"><Select value={form.action} onChange={e => setForm({ ...form, action: e.target.value })}>
              <option value="force_reopen">Reopen the last submitted step (the previous version is kept)</option>
              {a.status !== 'completed' && <option value="bypass_lock">Write on behalf at the current step</option>}
            </Select></Field>
            <Field label="Reason (at least 10 characters)"><Textarea value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></Field>
          </div>
        </Modal>
      )}
      {modal === 'restart' && (
        <Confirm title="Archive and restart?" danger confirmLabel="Archive and restart" busy={busy || form.reason.trim().length < 5} onClose={() => setModal('')} onConfirm={() => run('restart', { reason: form.reason }, 'Archived. A fresh appraisal has been opened.')}>
          <div className="stack"><p>The current record is kept in history and a new appraisal starts from the latest published form.</p><Field label="Reason"><Textarea value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></Field></div>
        </Confirm>
      )}
    </Card>
  );
}
