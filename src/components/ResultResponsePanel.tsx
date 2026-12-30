import React, { useState } from 'react';
import type { Appraisal, User } from '../types';

type Props = {
  appraisal: Appraisal;
  currentUser: User;
  token: string | null;
  onUpdated: (appraisal: Appraisal) => void;
  onNotice: (type: 'success' | 'warning' | 'error', message: string) => void;
};

const box: React.CSSProperties = { padding: 18, marginBottom: 18, border: '1.5px solid var(--accent-blue)', borderRadius: 14 };
const label: React.CSSProperties = { fontSize: 10, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.08em', display: 'block', marginBottom: 6 };
const input: React.CSSProperties = { width: '100%', background: 'var(--input-bg)', border: '1.5px solid var(--input-border)', borderRadius: 8, padding: 10, fontSize: 12, color: 'var(--text-primary)', fontFamily: 'inherit' };
const btn = (primary = true): React.CSSProperties => ({ background: primary ? 'var(--brand-glow)' : 'transparent', color: primary ? '#fff' : 'var(--text-primary)', border: primary ? 'none' : '1px solid var(--card-border)', borderRadius: 8, padding: '9px 14px', fontSize: 12, fontWeight: 700, cursor: 'pointer' });

/**
 * Employee response to a released result (acknowledge / dispute) and HR handling
 * (release, resolve). All state changes happen on the server; this only collects input.
 */
export function ResultResponsePanel({ appraisal, currentUser, token, onUpdated, onNotice }: Props) {
  const [response, setResponse] = useState<'agree' | 'agree_with_comments' | 'disagree'>('agree');
  const [comments, setComments] = useState('');
  const [disputeText, setDisputeText] = useState('');
  const [outcome, setOutcome] = useState<'upheld' | 'partly_upheld' | 'rejected'>('rejected');
  const [resolution, setResolution] = useState('');
  const [adjustments, setAdjustments] = useState<{ key: string; rating: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const [showDispute, setShowDispute] = useState(false);
  const fmt = (iso?: string) => iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';

  if (appraisal.status !== 'completed') return null;
  const lifecycle = appraisal.lifecycle || 'released';
  const isEmployee = currentUser.id === (appraisal.employeeId || appraisal.id);
  const isHr = currentUser.systemRole === 'hr_admin';
  if (!isEmployee && !isHr && lifecycle !== 'disputed') return null;

  const post = async (path: string, body?: any) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/appraisals/${appraisal.id}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body || {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { onNotice('error', data.error || 'The request failed.'); return; }
      if (data.appraisal) onUpdated(data.appraisal);
      onNotice('success', 'Saved.');
    } finally { setBusy(false); }
  };

  const scale = appraisal.formTemplate?.ratingScale;
  const scored = (appraisal.formTemplate?.sections || []).filter(s => s.visible && ['technical', 'behavioural', 'kra'].includes(s.type))
    .flatMap(s => s.items.filter(i => i.visible !== false).map(i => ({ key: `${s.id}::${i.id}`, text: `${s.title} — ${i.label}` })));
  const windowEnds = appraisal.dispute?.windowEndsAt || (appraisal.releasedAt ? new Date(new Date(appraisal.releasedAt).getTime() + 7 * 86400000).toISOString() : undefined);

  return (
    <div className="glass-card" style={box}>
      <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--accent-blue)', marginBottom: 4 }}>Result and response</div>

      {lifecycle === 'held' && (
        <>
          <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '4px 0 12px' }}>This appraisal is complete. Results are held until HR releases them to the employee.</p>
          {isHr && <button type="button" style={btn()} disabled={busy} onClick={() => post('release')}>Release result to employee</button>}
        </>
      )}

      {(lifecycle === 'released' || lifecycle === 'acknowledged') && isEmployee && (
        <div>
          {appraisal.acknowledgement ? (
            <p style={{ fontSize: 12, margin: '6px 0', color: 'var(--text-secondary)' }}>You responded: <strong>{appraisal.acknowledgement.response.replace(/_/g, ' ')}</strong>{appraisal.acknowledgement.comments ? ` — ${appraisal.acknowledgement.comments}` : ''}</p>
          ) : (
            <>
              <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '4px 0 12px' }}>Your result has been released. Please record your response{windowEnds ? ` before ${fmt(windowEnds)}` : ''}.</p>
              <label style={label}>Your response</label>
              <select style={{ ...input, marginBottom: 10 }} value={response} onChange={e => setResponse(e.target.value as any)}>
                <option value="agree">I agree with the result</option>
                <option value="agree_with_comments">I agree, with comments</option>
                <option value="disagree">I disagree</option>
              </select>
              {response !== 'agree' && <textarea style={{ ...input, minHeight: 70, marginBottom: 10 }} placeholder="Your comments" value={comments} onChange={e => setComments(e.target.value)} />}
              <button type="button" style={btn()} disabled={busy} onClick={() => post('acknowledge', { response, comments })}>Submit response</button>
            </>
          )}
          <div style={{ borderTop: '1px solid var(--card-border)', marginTop: 16, paddingTop: 14 }}>
            {!showDispute ? (
              <button type="button" style={btn(false)} onClick={() => setShowDispute(true)}>I want to dispute this result</button>
            ) : (
              <>
                <label style={label}>Dispute this result (HR will review)</label>
                <textarea style={{ ...input, minHeight: 80, marginBottom: 10 }} placeholder="Explain what is factually wrong or unfair (at least 20 characters)" value={disputeText} onChange={e => setDisputeText(e.target.value)} />
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" style={btn(true)} disabled={busy || disputeText.trim().length < 20} onClick={() => post('dispute', { reason: disputeText })}>File dispute</button>
                  <button type="button" style={btn(false)} onClick={() => setShowDispute(false)}>Cancel</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {lifecycle === 'disputed' && (
        <>
          <p style={{ fontSize: 12, margin: '6px 0', color: 'var(--text-secondary)' }}><strong>Dispute pending HR review.</strong> {appraisal.dispute?.reason}</p>
          {isHr && (
            <div style={{ marginTop: 12 }}>
              <label style={label}>Outcome</label>
              <select style={{ ...input, marginBottom: 10 }} value={outcome} onChange={e => setOutcome(e.target.value as any)}>
                <option value="rejected">Rejected: ratings stand</option>
                <option value="partly_upheld">Partly upheld: adjust some ratings</option>
                <option value="upheld">Upheld: adjust ratings</option>
              </select>
              {outcome !== 'rejected' && (
                <div style={{ marginBottom: 10 }}>
                  <label style={label}>Rating adjustments</label>
                  {adjustments.map((a, i) => (
                    <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
                      <select style={{ ...input, flex: 1 }} value={a.key} onChange={e => setAdjustments(list => list.map((x, j) => j === i ? { ...x, key: e.target.value } : x))}>
                        {scored.map(s => <option key={s.key} value={s.key}>{s.text}</option>)}
                      </select>
                      <input style={{ ...input, width: 70 }} type="number" min={scale?.min} max={scale?.max} value={a.rating} onChange={e => setAdjustments(list => list.map((x, j) => j === i ? { ...x, rating: Number(e.target.value) } : x))} />
                      <button type="button" style={btn(false)} onClick={() => setAdjustments(list => list.filter((_, j) => j !== i))}>Remove</button>
                    </div>
                  ))}
                  <button type="button" style={btn(false)} onClick={() => setAdjustments(list => [...list, { key: scored[0]?.key || '', rating: scale?.max || 5 }])}>Add adjustment</button>
                </div>
              )}
              <label style={label}>Written resolution</label>
              <textarea style={{ ...input, minHeight: 70, marginBottom: 10 }} value={resolution} onChange={e => setResolution(e.target.value)} />
              <button type="button" style={btn()} disabled={busy || resolution.trim().length < 10} onClick={() => post('dispute/resolve', {
                outcome, resolution,
                adjustments: outcome === 'rejected' ? [] : adjustments.map(a => { const [sectionId, itemId] = a.key.split('::'); return { sectionId, itemId, rating: a.rating }; }),
              })}>Resolve dispute</button>
            </div>
          )}
        </>
      )}

      {(lifecycle === 'resolved' || lifecycle === 'closed') && (
        <p style={{ fontSize: 12, margin: '6px 0', color: 'var(--text-secondary)' }}>
          {appraisal.dispute?.outcome
            ? <>Dispute <strong>{appraisal.dispute.outcome.replace(/_/g, ' ')}</strong>. {appraisal.dispute.resolution} {appraisal.dispute.scoreBefore != null && appraisal.dispute.scoreAfter != null && appraisal.dispute.scoreBefore !== appraisal.dispute.scoreAfter ? `Score ${appraisal.dispute.scoreBefore} → ${appraisal.dispute.scoreAfter}.` : ''}</>
            : 'The response window has closed. This appraisal is final.'}
        </p>
      )}
    </div>
  );
}
