import {IdentityStudio} from '../Identity';
import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../store';
import { apiUrl, errorText, put } from '../api';
import { Banner, Btn, Card, Field, Input, Select, Tabs } from '../ui';

const TERMS: [string, string][] = [['appraisal', 'What you call an appraisal'], ['cycle', 'What you call a cycle'], ['employee', 'Employee'], ['supervisor', 'Line manager'], ['hod', 'Head of department'], ['snr_hod', 'Senior head'], ['hr_admin', 'HR administrator'], ['third_party', 'Independent reviewer'], ['staffId', 'Staff ID label'], ['dispute', 'Dispute / appeal / rebuttal'], ['selfStage', 'Self-appraisal stage'], ['reviewStage', 'First review stage'], ['secondStage', 'Second review stage']];
const FLAGS: [string, string, string][] = [
  ['holdResults', 'Hold results until HR releases them', 'Completed appraisals stay hidden from employees until you release them. Use this when you calibrate before telling people.'],
  ['blindReview', 'Blind review', 'Reviewers cannot see the employee’s self-assessment until they have submitted their own ratings. Reduces anchoring.'],
  ['requireJustificationAtExtremes', 'Require a written reason for the lowest and highest ratings', 'Applies to reviewers. Makes extreme ratings defensible later.'],
  ['allowShortChain', 'Let a manager review alone when nobody sits above them', 'Otherwise employees of a top-level manager cannot be appraised.'],
  ['employeeSeesResultsAfterRelease', 'Hide reviewer ratings from the employee until results are released', 'Prevents people from seeing a half-finished review.'],
  ['aiImportEnabled', 'Allow AI import of paper forms', 'Sends the uploaded document to a third-party AI service. Switch off if your policy forbids it.'],
];
const NUMS: [string, string, string][] = [['stageDueDays', 'Days each person has per step', 'Reminders and escalation are measured from this.'], ['reminderDaysBeforeDue', 'Remind this many days before due', ''], ['escalateAfterOverdueDays', 'Escalate to HR this many days after due', ''], ['disputeWindowDays', 'Days an employee has to respond or dispute', ''], ['passwordMinLength', 'Minimum password length', ''], ['sessionHours', 'Session length (hours)', '']];

export function SettingsPage() {
  const { settings, policy, t, toast } = useApp();
  const [tab, setTab] = useState<'org' | 'policy' | 'terms' | 'data'>('org');
  const [b, setB] = useState<any>({}); const [p, setP] = useState<any>(policy); const [terms, setTerms] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false); const file = useRef<HTMLInputElement>(null);
  useEffect(() => { setB(settings.branding || {}); setP(policy); setTerms(Object.fromEntries(TERMS.map(([k]) => [k, t(k)]))); }, [settings]); // eslint-disable-line
  const save = async (body: any, ok: string) => { setBusy(true); try { await put('/api/settings', body); toast(ok, 'success'); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); } };
  return (
    <div className="fadein" style={{ maxWidth: 1280 }}>
      <div className="page-head"><div><h1>Settings</h1><p>Make the portal fit how your organisation really works.</p></div></div>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'org', label: 'White label' }, { id: 'policy', label: 'Rules and deadlines' }, { id: 'terms', label: 'Words you use' }, { id: 'data', label: 'Data and privacy' }]} />
      {tab === 'org' && <IdentityStudio/>}
      {tab === 'policy' && <div className="stack">
        <Card title="Behaviour"><div className="stack">{FLAGS.map(([k, label, hint]) => <label key={k} className="check"><input type="checkbox" checked={!!p[k]} onChange={e => setP({ ...p, [k]: e.target.checked })} /><span><b>{label}</b><div className="hint">{hint}</div></span></label>)}</div></Card>
        <Card title="Deadlines and limits"><div className="grid cols-2">{NUMS.map(([k, label, hint]) => <Field key={k} label={label} hint={hint}><Input type="number" min={0} value={p[k] ?? ''} onChange={e => setP({ ...p, [k]: Number(e.target.value) })} /></Field>)}</div></Card>
        <div><Btn variant="primary" disabled={busy} onClick={() => save({ policy: Object.fromEntries([...FLAGS.map(([k]) => k), ...NUMS.map(([k]) => k)].map(k => [k, p[k]])) }, 'Rules saved. They apply immediately.')}>Save rules</Btn></div>
      </div>}
      {tab === 'terms' && <Card title="Words you use"><div className="stack"><Banner tone="info">These labels replace the defaults across the portal, so it speaks your organisation’s language.</Banner>
        <div className="grid cols-2">{TERMS.map(([k, label]) => <Field key={k} label={label}><Input value={terms[k] || ''} onChange={e => setTerms({ ...terms, [k]: e.target.value })} /></Field>)}</div>
        <div><Btn variant="primary" disabled={busy} onClick={() => save({ terminology: terms }, 'Saved.')}>Save words</Btn></div></div></Card>}
      {tab === 'data' && <div className="stack">
        <Card title="Your data"><p className="muted" style={{ marginBottom: 12 }}>Download everything except password hashes: people, appraisals, history, forms and the audit log.</p><Btn onClick={() => window.open(apiUrl('/api/admin/export'), '_blank')}>Download full export (JSON)</Btn></Card>
        <Card title="Retention"><p className="muted">Deactivating a person never deletes their appraisals. Restarting an appraisal archives the old one. Records are kept until you export and remove them from the server’s data folder.</p></Card>
      </div>}
    </div>
  );
}
