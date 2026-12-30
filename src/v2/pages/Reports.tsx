import React, { useMemo, useState } from 'react';
import { useApp } from '../store';
import { useAppraisals, useFetch } from '../data';
import { Bar, Btn, Card, Chip, Empty, Loading, Tabs } from '../ui';
import { downloadText, fmtDate, nameOf, pct, toCsv } from '../lib';
import { exportAppraisalPDF } from '../../pdfExport';
import { formTemplateToJobRole } from '../../formTemplate';

export function Reports() {
  const { users, t, settings, toast } = useApp();
  const { list } = useAppraisals();
  const sum = useFetch<any>('/api/analytics/summary');
  const [tab, setTab] = useState<'results' | 'distribution' | 'calibration'>('results');
  const done = useMemo(() => list.filter(a => a.status === 'completed' && a.finalScore != null), [list]);
  if (!sum.data) return <Loading />;
  const s = sum.data;
  const bands = Object.entries(s.bands as Record<string, number>);
  const maxBand = Math.max(1, ...bands.map(([, n]) => n));

  const exportCsv = () => downloadText('results.csv', toCsv([['ID', 'Name', 'Department', 'Score', 'Band', 'Status', 'Completed'], ...done.map(a => [a.employeeId, nameOf(users, a.employeeId), users.find(u => u.id === a.employeeId)?.department, a.finalScore, a.scoreBreakdown?.band?.label, a.lifecycle, a.completedAt])]));
  const pdf = async (a: any) => { try { await exportAppraisalPDF(a, users.find(u => u.id === a.employeeId) || ({ id: a.employeeId, name: a.employeeId } as any), formTemplateToJobRole(a.formTemplate) as any, settings.branding); } catch (e: any) { toast(e.message || 'PDF failed', 'error'); } };

  return (
    <div className="fadein">
      <div className="page-head"><div><h1>Reports</h1><p>Completion, results and how consistently managers rate.</p></div><Btn onClick={exportCsv} disabled={!done.length}>Export results (CSV)</Btn></div>
      <div className="grid cols-4" style={{ marginBottom: 18 }}>
        <Card><div className="stat"><b>{pct(s.completed, s.total)}%</b><span>completed ({s.completed} of {s.total})</span></div></Card>
        <Card><div className="stat"><b>{s.meanScore ?? '—'}</b><span>average score</span></div></Card>
        <Card><div className="stat"><b>{s.overdue}</b><span>overdue steps</span></div></Card>
        <Card><div className="stat"><b>{s.lifecycle.disputed || 0}</b><span>open disputes</span></div></Card>
      </div>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'results', label: 'Results', badge: done.length }, { id: 'distribution', label: 'Score distribution' }, { id: 'calibration', label: 'Manager calibration', badge: s.managers.filter((m: any) => m.flag).length }]} />
      {tab === 'results' && (done.length === 0 ? <Card><Empty title="No completed appraisals yet" /></Card> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Person</th><th>Department</th><th>Score</th><th>Band</th><th>Status</th><th>Completed</th><th /></tr></thead><tbody>
          {done.sort((a, b) => (b.finalScore || 0) - (a.finalScore || 0)).map(a => <tr key={a.id}><td><b>{nameOf(users, a.employeeId)}</b></td><td>{users.find(u => u.id === a.employeeId)?.department}</td><td><b>{a.finalScore}</b></td><td>{a.scoreBreakdown?.band ? <span className="chip" style={{ color: a.scoreBreakdown.band.color, borderColor: a.scoreBreakdown.band.color }}>{a.scoreBreakdown.band.label}</span> : '—'}</td><td><Chip tone="plain">{a.lifecycle}</Chip></td><td>{fmtDate(a.completedAt)}</td><td><Btn size="sm" onClick={() => pdf(a)}>PDF</Btn></td></tr>)}
        </tbody></table></div>))}
      {tab === 'distribution' && <Card title="How results are spread">{bands.length === 0 ? <Empty title="No completed appraisals yet" /> : <div className="dist">{bands.map(([label, n]) => <div key={label} className="dist-row"><span>{label}</span><Bar value={pct(n, maxBand)} /><b>{n}</b></div>)}</div>}</Card>}
      {tab === 'calibration' && (
        <Card title="Do managers rate on the same scale?">
          <p className="muted" style={{ marginBottom: 12 }}>A manager whose average sits far from the organisation's is flagged. That may reflect a stronger or weaker team, or a harsher or more generous hand. Use this to start a calibration conversation, not to conclude.</p>
          {s.managers.length === 0 ? <Empty title="Not enough completed appraisals yet" /> : (
            <div className="table-wrap"><table className="table"><thead><tr><th>Manager</th><th>Appraisals</th><th>Average</th><th>Spread</th><th>Vs organisation</th><th /></tr></thead><tbody>
              {s.managers.map((m: any) => <tr key={m.managerId}><td><b>{m.name}</b></td><td>{m.count}</td><td>{m.average}</td><td>±{m.spread}</td><td style={{ color: m.deviation > 0 ? 'var(--success)' : m.deviation < 0 ? 'var(--danger)' : undefined }}>{m.deviation > 0 ? '+' : ''}{m.deviation}</td><td>{m.flag ? <Chip tone="warning">Review</Chip> : m.count < 3 ? <span className="faint">too few</span> : ''}</td></tr>)}
            </tbody></table></div>
          )}
        </Card>
      )}
    </div>
  );
}
