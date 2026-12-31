import React, { useState } from 'react';
import { useApp } from '../store';
import { useFetch } from '../data';
import { del, errorText, post } from '../api';
import { Banner, Btn, Card, Chip, Confirm, Empty, Field, Input, Modal, Select } from '../ui';
import { fmtDate } from '../lib';

export function Cycles() {
  const { t, toast, policy } = useApp();
  const { data, reload } = useFetch<any[]>('/api/cycles');
  const [creating, setCreating] = useState(false);
  const [launch, setLaunch] = useState<any>(null);
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [purge, setPurge] = useState<any>(null);
  const [f, setF] = useState({ name: '', type: 'annual', startDate: '', endDate: '' });
  const cycles = [...(data || [])].reverse();

  const create = async () => { setBusy(true); try { await post('/api/cycles', f); setCreating(false); setF({ name: '', type: 'annual', startDate: '', endDate: '' }); await reload(); toast('Cycle created as a draft.', 'success'); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); } };
  const doLaunch = async () => { setBusy(true); try { const r = await post(`/api/cycles/${launch.id}/launch`); setResult(r); setLaunch(null); await reload(); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); } };
  const close = async (c: any) => { try { await post(`/api/cycles/${c.id}/close`); await reload(); toast('Cycle closed.', 'success'); } catch (e) { toast(errorText(e), 'error'); } };

  return (
    <div className="fadein">
      <div className="page-head"><div><h1>{t('cycle')}s</h1><p>A cycle is one round of appraisals. Launching a cycle opens an appraisal for every active person and archives the previous round.</p></div><Btn variant="primary" onClick={() => setCreating(true)}>New cycle</Btn></div>
      {cycles.length === 0 ? <Card><Empty title="No cycles yet" /></Card> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Cycle</th><th>Type</th><th>Dates</th><th>Status</th><th /></tr></thead><tbody>
          {cycles.map(c => <tr key={c.id}><td><b>{c.name}</b><div className="faint">{c.id}</div></td><td>{c.type}</td><td>{fmtDate(c.startDate)} to {fmtDate(c.endDate)}</td>
            <td><Chip tone={c.status === 'open' ? 'success' : c.status === 'draft' ? 'info' : 'plain'}>{c.status}</Chip></td>
            <td><div className="row" style={{ justifyContent: 'flex-end' }}>{c.status !== 'closed' && <Btn size="sm" variant={c.status === 'draft' ? 'primary' : undefined} onClick={() => setLaunch(c)}>{c.status === 'draft' ? 'Launch' : 'Add missing people'}</Btn>}{c.status === 'open' && <Btn size="sm" onClick={() => close(c)}>Close</Btn>}<Btn size="sm" variant="danger" onClick={() => setPurge(c)}>Delete</Btn></div></td></tr>)}
        </tbody></table></div>
      )}
      {creating && <Modal title="New cycle" onClose={() => setCreating(false)} footer={<><Btn onClick={() => setCreating(false)}>Cancel</Btn><Btn variant="primary" disabled={busy || !f.name.trim()} onClick={create}>Create</Btn></>}>
        <div className="stack">
          <Field label="Name"><Input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Annual appraisal 2027" /></Field>
          <Field label="Type"><Select value={f.type} onChange={e => setF({ ...f, type: e.target.value })}>{['annual', 'half-year', 'quarterly', 'probation', 'project'].map(x => <option key={x}>{x}</option>)}</Select></Field>
          <div className="grid cols-2"><Field label="Starts"><Input type="date" value={f.startDate} onChange={e => setF({ ...f, startDate: e.target.value })} /></Field><Field label="Ends"><Input type="date" value={f.endDate} onChange={e => setF({ ...f, endDate: e.target.value })} /></Field></div>
        </div>
      </Modal>}
      {purge && <Confirm title={`Delete ${purge.name} permanently?`} danger confirmLabel="Delete permanently" busy={busy} onClose={() => setPurge(null)} onConfirm={async () => { setBusy(true); try { await del(`/api/cycles/${purge.id}`); setPurge(null); await reload(); toast('Cycle and linked appraisal records deleted.', 'success'); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); } }}>
        <p>This permanently removes the cycle and appraisals linked to it. This cannot be undone.</p>
      </Confirm>}
      {launch && <Confirm title={`Launch ${launch.name}?`} confirmLabel="Launch cycle" busy={busy} onClose={() => setLaunch(null)} onConfirm={doLaunch}>
        <div className="stack"><p>This will:</p><ul style={{ margin: 0, paddingLeft: 20 }}><li>open a fresh appraisal for every active employee, supervisor and head of department who does not have one in this cycle;</li><li>archive their previous appraisal (nothing is deleted);</li><li>notify each person that their self-appraisal is ready;</li><li>use the latest published form for each person and fix it for this cycle.</li></ul><p className="faint">Each step is due {policy.stageDueDays} days after it opens. Change this in Settings.</p></div>
      </Confirm>}
      {result && <Modal title="Cycle launched" onClose={() => setResult(null)} footer={<Btn variant="primary" onClick={() => setResult(null)}>Done</Btn>}>
        <div className="stack"><Banner tone="success" title={`${result.created} appraisals opened, ${result.archived} archived`} />
          {result.errors.length > 0 && <Banner tone="warning" title={`${result.errors.length} people could not be added`}><ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{result.errors.slice(0, 10).map((e: string, i: number) => <li key={i}>{e}</li>)}</ul>Fix their reporting lines under People, then use “Add missing people”.</Banner>}
          {result.warnings.length > 0 && <Banner tone="info" title="Short chains">{result.warnings.slice(0, 5).join(' ')}</Banner>}</div>
      </Modal>}
    </div>
  );
}
