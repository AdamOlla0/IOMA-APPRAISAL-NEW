import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../store';
import { useAppraisals } from '../data';
import { Btn, Card, Chip, Empty, Input, Loading, Select, Tabs } from '../ui';
import { appraisalStatus, fmtDate, nameOf } from '../lib';
import { post, errorText } from '../api';

export function Team() {
  const { user, users, policy, t, toast } = useApp();
  const nav = useNavigate();
  const { list, loading, reload } = useAppraisals();
  const [tab, setTab] = useState<'all' | 'mine' | 'overdue' | 'done'>('all');
  const [q, setQ] = useState(''); const [dept, setDept] = useState('');
  const isHr = user!.systemRole === 'hr_admin';
  const rows = useMemo(() => list.filter(a => a.employeeId !== user!.id).map(a => ({ a, s: appraisalStatus(a, policy.stageDueDays), u: users.find(x => x.id === a.employeeId) })), [list, users, policy.stageDueDays, user]);
  if (loading) return <Loading />;
  const depts = [...new Set(rows.map(r => r.u?.department).filter(Boolean))] as string[];
  const shown = rows.filter(r => {
    if (tab === 'mine' && r.s.waitingOnId !== user!.id) return false;
    if (tab === 'overdue' && !r.s.overdue) return false;
    if (tab === 'done' && r.a.status !== 'completed') return false;
    if (dept && r.u?.department !== dept) return false;
    if (q && !`${r.u?.name} ${r.a.employeeId}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  }).sort((x, y) => (x.s.dueAt || 'z').localeCompare(y.s.dueAt || 'z'));
  const nudge = async (id: string) => { try { await post(`/api/appraisals/${id}/nudge`); toast('Reminder sent.', 'success'); await reload(); } catch (e) { toast(errorText(e), 'error'); } };

  return (
    <div className="fadein">
      <div className="page-head"><div><h1>{isHr ? `All ${t('appraisal').toLowerCase()}s` : 'My team'}</h1><p>See who has what, since when, and what is overdue.</p></div></div>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'all', label: 'Everyone', badge: rows.length }, { id: 'mine', label: 'Waiting on me', badge: rows.filter(r => r.s.waitingOnId === user!.id && r.a.status !== 'completed').length }, { id: 'overdue', label: 'Overdue', badge: rows.filter(r => r.s.overdue).length }, { id: 'done', label: 'Completed', badge: rows.filter(r => r.a.status === 'completed').length }]} />
      <div className="row" style={{ marginBottom: 14 }}>
        <Input placeholder="Search by name or ID" value={q} onChange={e => setQ(e.target.value)} style={{ maxWidth: 280 }} aria-label="Search" />
        {depts.length > 1 && <Select value={dept} onChange={e => setDept(e.target.value)} style={{ maxWidth: 220 }} aria-label="Department"><option value="">All departments</option>{depts.map(d => <option key={d}>{d}</option>)}</Select>}
      </div>
      {shown.length === 0 ? <Card><Empty title="Nothing here">No {t('appraisal').toLowerCase()}s match this view.</Empty></Card> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Person</th><th>Status</th><th>Waiting on</th><th>Since</th><th>Due</th><th>Score</th><th /></tr></thead><tbody>
          {shown.map(({ a, s, u }) => (
            <tr key={a.id} className="clickable" onClick={() => nav(`/appraisals/${a.id}`)}>
              <td><b>{u?.name || a.employeeId}</b><div className="faint">{u?.department} · {a.employeeId}</div></td>
              <td><Chip tone={s.tone}>{s.label}</Chip></td>
              <td>{a.status === 'completed' ? '—' : nameOf(users, s.waitingOnId)}</td>
              <td>{fmtDate(s.since)}</td>
              <td>{a.status === 'completed' ? '—' : <span style={{ color: s.overdue ? 'var(--danger)' : undefined }}>{fmtDate(s.dueAt)}</span>}</td>
              <td>{a.finalScore != null ? <b>{a.finalScore}</b> : '—'}</td>
              <td onClick={e => e.stopPropagation()}><div className="row" style={{ justifyContent: 'flex-end' }}>
                {a.status !== 'completed' && s.waitingOnId !== user!.id && <Btn size="sm" onClick={() => nudge(a.id)}>Nudge</Btn>}
                <Btn size="sm" variant={s.waitingOnId === user!.id ? 'primary' : undefined} onClick={() => nav(`/appraisals/${a.id}`)}>{s.waitingOnId === user!.id ? 'Review' : 'Open'}</Btn>
              </div></td>
            </tr>))}
        </tbody></table></div>
      )}
    </div>
  );
}
