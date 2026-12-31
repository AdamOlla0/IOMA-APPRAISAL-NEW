import React, { useState } from 'react';
import { useFetch } from '../data';
import { useApp } from '../store';
import { apiUrl, get } from '../api';
import { Banner, Btn, Card, Chip, Empty, Input, Loading } from '../ui';
import { downloadText, fmtDateTime, toCsv } from '../lib';

export function Audit() {
  const { data, loading } = useFetch<any[]>('/api/logs?limit=3000');
  const { toast } = useApp();
  const [q, setQ] = useState(''); const [verify, setVerify] = useState<any>(null);
  if (loading || !data) return <Loading />;
  const rows = [...data].reverse().filter(l => !q || `${l.action} ${l.actor} ${l.details} ${l.appraisalId || ''}`.toLowerCase().includes(q.toLowerCase())).slice(0, 400);
  return (
    <div className="fadein">
      <div className="page-head"><div><h1>Audit log</h1><p>Written by the server for every sign-in, submission, override, release, dispute and settings change. Entries are chained so edits are detectable.</p></div>
        <div className="row"><Btn onClick={async () => { try { setVerify(await get('/api/audit/verify')); } catch { toast('Verification failed.', 'error'); } }}>Verify integrity</Btn><Btn onClick={() => downloadText('audit-log.csv', toCsv([['Time', 'Action', 'Actor', 'Appraisal', 'Details', 'IP', 'Source'], ...data.map(l => [l.timestamp, l.action, l.actor, l.appraisalId, l.details, l.ip, l.source])]))}>Export CSV</Btn><Btn onClick={() => window.open(apiUrl('/api/admin/export'), '_blank')}>Full data export</Btn></div></div>
      {verify && <Banner tone={verify.ok ? 'success' : 'danger'} title={verify.ok ? `Chain intact: ${verify.checked} entries verified` : `Tampering detected at entry ${verify.brokenAt}`}>{verify.legacyEntries ? `${verify.legacyEntries} older entries pre-date integrity chaining.` : ''}</Banner>}
      <div style={{ margin: '14px 0' }}><Input placeholder="Filter by action, person, appraisal or detail" value={q} onChange={e => setQ(e.target.value)} aria-label="Filter" /></div>
      {rows.length === 0 ? <Card><Empty title="Nothing matches" /></Card> : (
        <div className="table-wrap compact"><table className="table"><thead><tr><th>When</th><th>Action</th><th>Who</th><th>Appraisal</th><th>Detail</th></tr></thead><tbody>
          {rows.map(l => <tr key={l.id}><td className="small" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(l.timestamp)}</td><td><b className="small">{l.action}</b> {l.source === 'client' && <Chip tone="plain">client-reported</Chip>}</td><td className="small">{l.actor}</td><td className="small">{l.appraisalId || ''}</td><td className="small muted" style={{ maxWidth: 420 }}>{l.details}{l.ip && <span className="faint"> · {l.ip}</span>}</td></tr>)}
        </tbody></table></div>
      )}
    </div>
  );
}
