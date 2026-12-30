import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight, CheckCircle2, Clock, ClipboardList, CircleCheck, Inbox } from 'lucide-react';
import { useApp } from '../store';
import { useAppraisals, useFetch } from '../data';
import { Banner, Bar, Btn, Card, Chip, Empty, Loading, Timeline } from '../ui';
import { appraisalStatus, fmtDate, nameOf, pct } from '../lib';
import { post, errorText } from '../api';
import type { Appraisal } from '../../types';

export function Home() {
  const { user } = useApp();
  return user!.systemRole === 'hr_admin' ? <ControlRoom /> : <PersonHome />;
}

function stepLabels(a: Appraisal, t: (k: string) => string) {
  const len = a.chain?.length || 3;
  return len >= 3 ? [t('selfStage'), t('reviewStage'), t('secondStage'), 'Result'] : [t('selfStage'), t('reviewStage'), 'Result'];
}

function nextAction(a: Appraisal, userId: string, st: ReturnType<typeof appraisalStatus>) {
  const mine = st.waitingOnId === userId && a.status !== 'completed';
  if (mine) return { label: (a.currentStep || 0) === 0 ? 'Start self-appraisal' : 'Review now', primary: true };
  return { label: a.status === 'completed' ? 'View result' : 'View progress', primary: false };
}

function PersonHome() {
  const { user, users, policy, t, toast } = useApp();
  const nav = useNavigate();
  const { map, list, loading } = useAppraisals();
  const mine = map[user!.id];
  const history = useFetch<any[]>(mine ? `/api/appraisals/${user!.id}/history` : null);
  if (loading) return <Loading />;
  const waiting = list.filter(a => a.employeeId !== user!.id && a.status !== 'completed' && appraisalStatus(a, policy.stageDueDays).waitingOnId === user!.id)
    .sort((a, b) => (appraisalStatus(a, policy.stageDueDays).dueAt || '').localeCompare(appraisalStatus(b, policy.stageDueDays).dueAt || ''));
  const st = appraisalStatus(mine, policy.stageDueDays);
  const ownTurn = !!mine && mine.status !== 'completed' && st.waitingOnId === user!.id;
  const needsResponse = mine?.status === 'completed' && mine.lifecycle === 'released' && !mine.acknowledgement;

  return (
    <div className="stack fadein" style={{ gap: 20 }}>
      <div className="page-head"><div><h1>Hello, {user!.name.split(' ')[0]}</h1><p>{waiting.length || ownTurn ? [ownTurn ? `Your ${t('appraisal').toLowerCase()} is ready for you to complete.` : '', waiting.length ? `${waiting.length} ${t('appraisal').toLowerCase()}${waiting.length > 1 ? 's are' : ' is'} waiting for your review.` : ''].filter(Boolean).join(' ') : 'Nothing is waiting on you right now.'}</p></div></div>

      {needsResponse && <Banner tone="info" title="Your result is ready" actions={<Btn variant="primary" onClick={() => nav(`/appraisals/${user!.id}`)}>View and respond</Btn>}>You can acknowledge or dispute it within {policy.disputeWindowDays} days of release.</Banner>}
      {mine?.flagged === 'CHAIN_BROKEN' && <Banner tone="warning" title="Your reviewer needs to be reassigned">HR has been notified and will fix this. Your self-appraisal is not affected.</Banner>}

      {mine ? (
        <Card title={`My ${t('appraisal').toLowerCase()}`} actions={<Chip tone={st.tone}>{st.label}</Chip>}>
          <Timeline steps={stepLabels(mine, t)} current={st.stageIndex} done={mine.status === 'completed'} />
          <div className="row between" style={{ marginTop: 20 }}>
            <div className="small muted">
              {mine.status === 'completed' ? `Completed ${fmtDate(mine.completedAt)}.`   : <>With <b>{st.waitingOnId === user!.id ? 'you' : nameOf(users, st.waitingOnId)}</b> since {fmtDate(st.since)}{st.dueAt && <> · due {fmtDate(st.dueAt)} {st.overdue ? <Chip tone="danger">overdue</Chip> : st.daysLeft !== null && st.daysLeft <= 2 ? <Chip tone="warning">{st.daysLeft} day(s) left</Chip> : null}</>}</>}
            </div>
            <Btn variant={nextAction(mine, user!.id, st).primary ? 'primary' : undefined} onClick={() => nav(`/appraisals/${user!.id}`)}>{nextAction(mine, user!.id, st).label} <ArrowRight size={16} /></Btn>
          </div>
        </Card>
      ) : user!.systemRole !== 'snr_hod' && user!.systemRole !== 'third_party' ? (
        <Card><Empty title={`No ${t('appraisal').toLowerCase()} yet`}>HR has not opened an appraisal for you in the current cycle.</Empty></Card>
      ) : null}

      {user!.systemRole !== 'employee' && (
        <Card title="Waiting on me" actions={<Link to="/team" className="small">See your whole team</Link>}>
          {waiting.length === 0 ? <Empty title="You are up to date"><CheckCircle2 size={20} /></Empty> : (
            <div className="table-wrap"><table className="table"><thead><tr><th>Person</th><th>Stage</th><th>Due</th><th /></tr></thead><tbody>
              {waiting.map(a => { const s = appraisalStatus(a, policy.stageDueDays); return (
                <tr key={a.id} className="clickable" onClick={() => nav(`/appraisals/${a.id}`)}>
                  <td><b>{nameOf(users, a.employeeId)}</b><div className="faint">{users.find(u => u.id === a.employeeId)?.department}</div></td>
                  <td><Chip tone={s.tone}>{s.label}</Chip></td>
                  <td>{s.overdue ? <span style={{ color: 'var(--danger)' }}><AlertTriangle size={14} /> {Math.abs(s.daysLeft!)} day(s) late</span> : <><Clock size={14} /> {fmtDate(s.dueAt)}</>}</td>
                  <td style={{ textAlign: 'right' }}><Btn size="sm" variant="primary">Open</Btn></td>
                </tr>); })}
            </tbody></table></div>
          )}
        </Card>
      )}

      {history.data && history.data.length > 0 && (
        <Card title="Previous cycles">
          <div className="table-wrap"><table className="table"><thead><tr><th>Cycle</th><th>Completed</th><th>Score</th><th>Band</th></tr></thead><tbody>
            {history.data.map(h => <tr key={h.archiveId}><td>{h.cycleId || '—'}{h.incomplete && <> <Chip tone="plain">unfinished</Chip></>}</td><td>{fmtDate(h.completedAt)}</td><td>{h.finalScore ?? '—'}</td><td>{h.band || '—'}</td></tr>)}
          </tbody></table></div>
        </Card>
      )}
    </div>
  );
}

type Summary = { total: number; completed: number; overdue: number; byStage: Record<string, number>; byDept: Record<string, { total: number; completed: number; overdue: number }>; lifecycle: Record<string, number>; flagged: number };

function ControlRoom() {
  const { users, policy, t, toast } = useApp();
  const nav = useNavigate();
  const { list, reload } = useAppraisals();
  const sum = useFetch<Summary>('/api/analytics/summary');
  const health = useFetch<{ checked: number; issues: any[] }>('/api/chain-health');
  const cycles = useFetch<any[]>('/api/cycles');
  const [busy, setBusy] = React.useState('');
  const s = sum.data;
  if (!s) return <Loading />;
  const cycle = (cycles.data || []).filter(c => c.status === 'open').slice(-1)[0];

  const act = async (id: string, path: string, body?: any, ok = 'Done.') => {
    setBusy(id + path);
    try { await post(`/api/appraisals/${id}/${path}`, body); toast(ok, 'success'); await reload(); sum.reload(); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(''); }
  };

  type Row = { key: string; kind: string; tone: 'danger' | 'warning' | 'info'; person: string; detail: string; id: string; actions: React.ReactNode };
  const rows: Row[] = [];
  for (const a of list) {
    const st = appraisalStatus(a, policy.stageDueDays);
    const name = nameOf(users, a.employeeId);
    if (a.lifecycle === 'disputed') rows.push({ key: `d${a.id}`, kind: `${t('dispute')} pending`, tone: 'danger', person: name, detail: (a.dispute?.reason || '').slice(0, 110), id: a.id, actions: <Btn size="sm" variant="primary" onClick={() => nav(`/appraisals/${a.id}`)}>Review</Btn> });
    if (a.status === 'completed' && a.lifecycle === 'held') rows.push({ key: `h${a.id}`, kind: 'Result on hold', tone: 'warning', person: name, detail: `Completed ${fmtDate(a.completedAt)}. Release to the employee when calibration is done.`, id: a.id, actions: <Btn size="sm" variant="primary" disabled={busy === a.id + 'release'} onClick={() => act(a.id, 'release', {}, 'Result released.')}>Release</Btn> });
    if (a.flagged === 'CHAIN_BROKEN') rows.push({ key: `c${a.id}`, kind: 'Reviewer missing', tone: 'danger', person: name, detail: 'A reviewer was removed or the reporting line changed.', id: a.id, actions: <Btn size="sm" variant="primary" onClick={() => nav(`/appraisals/${a.id}`)}>Reassign</Btn> });
    if (a.flagged === 'CONFLICT') rows.push({ key: `x${a.id}`, kind: 'Conflict declared', tone: 'danger', person: name, detail: 'The reviewer declared a conflict of interest and needs replacing.', id: a.id, actions: <Btn size="sm" variant="primary" onClick={() => nav(`/appraisals/${a.id}`)}>Reassign</Btn> });
    if (a.flagged === 'STALLED' && a.status !== 'completed') rows.push({ key: `s${a.id}`, kind: 'Stalled', tone: 'danger', person: name, detail: `Waiting on ${nameOf(users, st.waitingOnId)} since ${fmtDate(st.since)}.`, id: a.id, actions: <><Btn size="sm" disabled={busy === a.id + 'nudge'} onClick={() => act(a.id, 'nudge', {}, 'Reminder sent.')}>Nudge</Btn><Btn size="sm" variant="primary" onClick={() => nav(`/appraisals/${a.id}`)}>Open</Btn></> });
  }
  for (const i of health.data?.issues.filter(x => x.severity === 'error') || []) {
    if (!rows.some(r => r.id === i.userId && r.kind === 'Reviewer missing')) rows.push({ key: `ch${i.userId}`, kind: 'Reporting line', tone: 'warning', person: i.name, detail: i.messages.join(' '), id: i.userId, actions: <Btn size="sm" onClick={() => nav('/people')}>Fix in People</Btn> });
  }
  const stages = [['step0', t('selfStage')], ['step1', t('reviewStage')], ['step2', t('secondStage')], ['completed', 'Completed']] as const;
  const maxStage = Math.max(1, ...stages.map(([k]) => s.byStage[k] || 0));

  return (
    <div className="stack fadein" style={{ gap: 20 }}>
      <div className="page-head"><div><h1>Control room</h1><p>{cycle ? <>{cycle.name} · {fmtDate(cycle.startDate)} to {fmtDate(cycle.endDate)}</> : 'No cycle is open. Create one under Cycles.'}</p></div><Btn variant="primary" onClick={() => nav('/cycles')}>Manage cycles</Btn></div>
      <div className="grid cols-4">
        <Card><div className="stat"><ClipboardList/><b>{s.total}</b><span>{t('appraisal')}s in this cycle</span></div></Card>
        <Card><div className="stat"><CircleCheck/><b>{pct(s.completed, s.total)}%</b><span>completed ({s.completed})</span></div><div style={{ marginTop: 8 }}><Bar value={pct(s.completed, s.total)} /></div></Card>
        <Card><div className="stat"><Clock/><b style={{ color: s.overdue ? 'var(--danger)' : undefined }}>{s.overdue}</b><span>overdue steps</span></div></Card>
        <Card><div className="stat"><Inbox/><b>{(s.lifecycle.disputed || 0) + (s.lifecycle.held || 0)}</b><span>need HR action ({s.lifecycle.disputed || 0} disputes, {s.lifecycle.held || 0} on hold)</span></div></Card>
      </div>

      <div className="grid cols-2">
        <Card title="Where everyone is">
          <div className="dist">{stages.map(([k, label]) => <div key={k} className="dist-row"><span>{label}</span><Bar value={pct(s.byStage[k] || 0, maxStage)} /><b>{s.byStage[k] || 0}</b></div>)}</div>
        </Card>
        <Card title="By department">
          {Object.keys(s.byDept).length === 0 ? <Empty title="No data yet" /> : (
            <div className="dist">{Object.entries(s.byDept).map(([d, v]) => <div key={d} className="dist-row"><span>{d}{v.overdue ? <> <Chip tone="danger">{v.overdue} late</Chip></> : null}</span><Bar value={pct(v.completed, v.total)} /><b>{pct(v.completed, v.total)}%</b></div>)}</div>
          )}
        </Card>
      </div>

      <Card title={`Needs your attention (${rows.length})`}>
        {rows.length === 0 ? <Empty title="No exceptions"><CheckCircle2 size={22} />Stalled items, disputes, held results and broken reporting lines appear here.</Empty> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>Issue</th><th>Person</th><th>Detail</th><th /></tr></thead><tbody>
            {rows.map(r => <tr key={r.key}><td><Chip tone={r.tone}>{r.kind}</Chip></td><td><b>{r.person}</b></td><td className="muted small">{r.detail}</td><td><div className="row" style={{ justifyContent: 'flex-end' }}>{r.actions}</div></td></tr>)}
          </tbody></table></div>
        )}
      </Card>
    </div>
  );
}
