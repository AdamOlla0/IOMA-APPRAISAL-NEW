import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Check, Download, PanelLeft, PanelRight } from 'lucide-react';
import { useApp } from '../store';
import { ApiError, del, errorText, get, post, put } from '../api';
import { Banner, Bar, Btn, Card, Chip, Empty, Field, Input, Loading, Modal, Select, Textarea, Timeline } from '../ui';
import { appraisalStatus, fmtDate, fmtDateTime, nameOf } from '../lib';
import { calculateTemplateStageScore, formTemplateToJobRole, missingExtremeJustifications, NOT_APPLICABLE, validateTemplateResponses } from '../../formTemplate';
import { exportAppraisalPDF } from '../../pdfExport';
import { ResultResponsePanel } from '../../components/ResultResponsePanel';
import type { Appraisal, AppraisalFormData, FormTemplateItem, FormTemplateSection, User } from '../../types';
import { HrTools } from './WorkspaceHr';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

/* ---------- data helpers (mirror the engine's rules; the server remains the authority) ---------- */
const flat = (store: any, step: number): Record<string, number> => {
  if (!store || typeof store !== 'object') return {};
  const nested = store[String(step)];
  return nested && typeof nested === 'object' ? nested : store;
};
function stepData(a: Appraisal, form: AppraisalFormData | null, step: number): any {
  const live = Number.isInteger(a.currentStep) ? a.currentStep : 0;
  if (a.status !== 'completed' && live === step) return form || a.formData;
  return (a.submissions as any)?.[step]?.data || (a.submissions as any)?.[String(step)]?.data;
}
function ratingAt(section: FormTemplateSection, item: FormTemplateItem, data: any, step: number): number | null {
  if (!data) return null;
  const generic = data.sectionResponses?.[section.id]?.[item.id];
  if (generic !== undefined && generic !== '') return Number(generic) || 0;
  if (section.type === 'technical') { const v = flat(data.technicalRatings, step)[item.id]; return v === undefined ? null : Number(v); }
  if (section.type === 'behavioural') { const v = flat(data.behaviouralRatings, step)[item.id]; return v === undefined ? null : Number(v); }
  if (section.type === 'kra') {
    const staged = flat(data.kraRatings, step)[item.id];
    if (staged !== undefined) return Number(staged);
    if (step === 1) { const row = (data.keyAccountabilities || []).find((r: any) => r.id === item.id); return row?.reviewerRating ? Number(row.reviewerRating) : null; }
  }
  return null;
}
const selfPct = (data: any, id: string): number | null => {
  const row = (data?.keyAccountabilities || []).find((r: any) => r.id === id);
  return row && row.selfAchievement !== '' && row.selfAchievement != null ? Number(row.selfAchievement) : null;
};

type Mode = 'rating' | 'percentage' | 'text' | 'none';
const modeFor = (section: FormTemplateSection, item: FormTemplateItem, step: number): Mode => {
  if (section.type === 'kra') return step === 0 ? 'percentage' : 'rating';
  if (section.type === 'narrative') return (step === 0 ? item.selfInput : item.reviewerInput) === 'none' ? 'none' : ((step === 0 ? item.selfInput : item.reviewerInput) as Mode) === 'rating' ? 'rating' : 'text';
  return (step === 0 ? item.selfInput : item.reviewerInput) || 'rating';
};

/* ---------- rating control ---------- */
function RatingControl({ min, max, labels, value, onChange, disabled, allowNA, invalid }: { min: number; max: number; labels: Record<number, string>; value: number | null; onChange: (v: number) => void; disabled?: boolean; allowNA?: boolean; invalid?: boolean }) {
  const levels = Array.from({ length: max - min + 1 }, (_, i) => min + i);
  return (
    <div>
      <div className="rating" role="radiogroup" aria-label="Rating" aria-invalid={invalid}>
        {levels.map(n => (
          <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} ${labels[n] || ''}`} className={value === n ? 'on' : ''} disabled={disabled} onClick={() => onChange(n)}>
            {n}{levels.length <= 7 && <small>{labels[n] || ''}</small>}
          </button>
        ))}
        {allowNA && <button type="button" role="radio" aria-checked={value === NOT_APPLICABLE} className={`na ${value === NOT_APPLICABLE ? 'on' : ''}`} disabled={disabled} onClick={() => onChange(NOT_APPLICABLE)}>N/A</button>}
      </div>
      {value != null && value > 0 && labels[value] && levels.length > 7 && <div className="small muted" style={{ marginTop: 6 }}>{labels[value]}</div>}
    </div>
  );
}

/* ---------- main page ---------- */
export function Workspace() {
  const { id: rawId } = useParams();
  const id = String(rawId || '').toUpperCase();
  const nav = useNavigate();
  const { user, users, policy, t, toast, settings, refreshNotices } = useApp();
  const [a, setA] = useState<Appraisal | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState<AppraisalFormData | null>(null);
  const [section, setSection] = useState<string>('');
  const [saveState, setSaveState] = useState<'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'stale'>('idle');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [showSubmit, setShowSubmit] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [history, setHistory] = useState<any[]>([]);
  const [hideRail, setHideRail] = useState(() => localStorage.getItem('v2_ws_rail') === 'hidden');
  const [hideSide, setHideSide] = useState(() => localStorage.getItem('v2_ws_side') === 'hidden');
  const flip = (key: string, set: React.Dispatch<React.SetStateAction<boolean>>) => set(v => { localStorage.setItem(key, v ? 'shown' : 'hidden'); return !v; });
  const rev = useRef(1);
  const dirty = useRef(false);
  const saving = useRef(false);
  const timer = useRef<any>(null);
  const formRef = useRef<AppraisalFormData | null>(null);

  const load = useCallback(async () => {
    try {
      const data: Appraisal = await get(`/api/appraisals/${id}`);
      setA(data); rev.current = data.rev || 1;
      const fd = clone(data.formData);
      setForm(fd); formRef.current = fd; dirty.current = false; setSaveState('idle'); setError('');
    } catch (e) { setError(e instanceof ApiError && e.status === 404 ? 'This appraisal does not exist or you do not have access to it.' : errorText(e)); }
  }, [id]);
  useEffect(() => { setA(null); setForm(null); void load(); get(`/api/appraisals/${id}/history`).then(setHistory).catch(() => setHistory([])); }, [load, id]);

  const step = a && Number.isInteger(a.currentStep) ? a.currentStep! : 0;
  const template = a?.formTemplate;
  const isWriter = !!a && a.status !== 'completed' && (a.chain?.[step] === user!.id || a.writerOverride?.[step] === user!.id);
  const declared = !!a && (step === 0 || (a.conflict || []).some(c => c.step === step && c.declaredBy === user!.id && c.hasConflict === false));
  const editable = isWriter && declared;
  const employee = users.find(u => u.id === id) || ({ id, name: id, department: '', systemRole: 'employee', jobRole: null } as User);
  const key = String(step);

  /* autosave with optimistic concurrency */
  const flush = useCallback(async () => {
    if (saving.current || !dirty.current || !formRef.current) return;
    saving.current = true; setSaveState('saving');
    const snapshot = formRef.current; dirty.current = false;
    try {
      const res = await put(`/api/appraisals/${id}`, { formData: snapshot, baseRev: rev.current });
      rev.current = res.appraisal.rev || rev.current;
      setSavedAt(new Date()); setSaveState(dirty.current ? 'dirty' : 'saved');
    } catch (e) {
      dirty.current = true;
      if (e instanceof ApiError && e.status === 409) setSaveState('stale');
      else { setSaveState('error'); if (e instanceof ApiError && e.status === 422) toast(errorText(e), 'error'); }
    } finally { saving.current = false; if (dirty.current && saveStateRef.current !== 'stale' && saveStateRef.current !== 'error') timer.current = setTimeout(flush, 600); }
  }, [id, toast]);
  const saveStateRef = useRef(saveState); saveStateRef.current = saveState;

  const update = (fn: (f: AppraisalFormData) => AppraisalFormData) => {
    if (!editable) return;
    const next = fn(clone(formRef.current!));
    formRef.current = next; setForm(next); dirty.current = true; setSaveState('dirty');
    clearTimeout(timer.current); timer.current = setTimeout(flush, 900);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => { const h = (e: BeforeUnloadEvent) => { if (dirty.current) { e.preventDefault(); e.returnValue = ''; } }; window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h); }, []);

  /* sections */
  const sections = useMemo(() => (template?.sections || []).filter(s => s.visible).map(s => ({ ...s, items: s.items.filter(i => i.visible !== false) })), [template]);
  const showEmployeeComments = step === 0 && isWriter;
  const showManagerNotes = step === 1;
  useEffect(() => { if (!section && sections.length) setSection(sections[0].id); }, [sections, section]);

  const setRating = (sec: FormTemplateSection, itemId: string, value: number) => update(f => {
    const bucket = sec.type === 'technical' ? 'technicalRatings' : sec.type === 'behavioural' ? 'behaviouralRatings' : 'kraRatings';
    (f as any)[bucket] = { ...((f as any)[bucket] || {}), [key]: { ...(((f as any)[bucket] || {})[key] || {}), [itemId]: value } };
    if (sec.type === 'kra' && step === 1) f.keyAccountabilities = (f.keyAccountabilities || []).map(r => r.id === itemId ? { ...r, reviewerRating: value } : r);
    return f;
  });
  const setPct = (itemId: string, raw: string) => update(f => { f.keyAccountabilities = (f.keyAccountabilities || []).map(r => r.id === itemId ? { ...r, selfAchievement: raw === '' ? '' : Math.max(0, Math.min(100, Number(raw))) } : r); return f; });
  const setResp = (secId: string, itemId: string, v: string) => update(f => { f.sectionResponses = { ...(f.sectionResponses || {}), [secId]: { ...((f.sectionResponses || {})[secId] || {}), [itemId]: v } }; return f; });
  const setJust = (itemId: string, v: string) => update(f => { f.justifications = { ...(f.justifications || {}), [itemId]: v }; return f; });
  const setField = (k: keyof AppraisalFormData, v: any) => update(f => { (f as any)[k] = v; return f; });

  /* validation */
  const problems = useMemo(() => {
    if (!a || !template || !form || !editable) return [] as string[];
    const out: string[] = [];
    try { out.push(...validateTemplateResponses(template, form, step)); } catch { /* template invalid */ }
    if (policy.requireJustificationAtExtremes && step >= 1) out.push(...missingExtremeJustifications(template, form, step));
    if (step === 1 && !form.disciplinaryRecord) out.push('Disciplinary record: choose Yes or No.');
    if (step === 1 && form.disciplinaryRecord === 'yes' && !String(form.disciplinaryDetails || '').trim()) out.push('Disciplinary record: details are required.');
    return out;
  }, [a, template, form, editable, step, policy.requireJustificationAtExtremes]);

  const score = useMemo(() => {
    if (!a || !template || !form || !editable) return null;
    try { return calculateTemplateStageScore({ ...a, formData: form } as Appraisal, template, step); } catch { return null; }
  }, [a, template, form, editable, step]);

  const itemDone = (sec: FormTemplateSection, item: FormTemplateItem) => {
    if (!form) return false;
    const mode = modeFor(sec, item, step);
    if (mode === 'none') return true;
    if (mode === 'percentage') return selfPct(form, item.id) !== null;
    if (mode === 'text') return !!String((form.sectionResponses || {})[sec.id]?.[item.id] || '').trim();
    const v = ratingAt(sec, item, form, step);
    return v != null && (v > 0 || v === NOT_APPLICABLE);
  };
  const progress = (sec: FormTemplateSection & { items: FormTemplateItem[] }) => {
    const list = sec.items.filter(i => modeFor(sec, i, step) !== 'none');
    return { done: list.filter(i => itemDone(sec, i)).length, total: list.length };
  };

  /* submit */
  const [submitting, setSubmitting] = useState(false);
  const [submitErrors, setSubmitErrors] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const submit = async () => {
    setSubmitting(true); setSubmitErrors([]);
    try {
      clearTimeout(timer.current);
      while (saving.current) await new Promise(r => setTimeout(r, 100));
      const res = await put(`/api/appraisals/${id}`, { formData: formRef.current, submit: true, baseRev: rev.current });
      setShowSubmit(false); dirty.current = false;
      toast(res.appraisal.status === 'completed' ? 'Submitted. The appraisal is now complete.' : 'Submitted. The next person has been notified.', 'success');
      await load(); void refreshNotices();
    } catch (e) {
      setSubmitErrors(e instanceof ApiError && e.errors.length ? e.errors : [errorText(e)]);
      if (e instanceof ApiError && e.status === 409) setSaveState('stale');
    } finally { setSubmitting(false); }
  };

  const downloadPdf = async () => {
    try { if (a) await exportAppraisalPDF(a, employee, formTemplateToJobRole(a.formTemplate!) as any, settings.branding); }
    catch (e) { toast(errorText(e), 'error'); }
  };

  if (error) return <div className="stack"><Btn onClick={() => nav(-1)}><ArrowLeft size={16} /> Back</Btn><Card><Empty title="Cannot open this appraisal">{error}</Empty></Card></div>;
  if (!a || !form || !template) return <Loading />;

  const st = appraisalStatus(a, policy.stageDueDays);
  const isHr = user!.systemRole === 'hr_admin';
  const isSelf = user!.id === id;
  const labels = template.ratingScale.labels || {};
  const { min, max } = template.ratingScale;
  const stepNames = (a.chain || []).map((uid, i) => ({ uid, label: i === 0 ? t('selfStage') : i === 1 ? t('reviewStage') : t('secondStage') }));

  const header = (
    <div className="page-head no-print">
      <div>
        <Btn variant="ghost" size="sm" onClick={() => nav(-1)} style={{ marginLeft: -10 }}><ArrowLeft size={16} /> Back</Btn>
        <h1 style={{ marginTop: 4 }}>{isSelf ? `My ${t('appraisal').toLowerCase()}` : employee.name}</h1>
        <p>{[employee.department, template.name, `v${template.version}`].filter(Boolean).join(' · ')}</p>
      </div>
      <div className="row">
        <Chip tone={st.tone}>{st.label}</Chip>
        {editable && <div className="panel-toggles" role="group" aria-label="Panels">
          <button className="icon-btn" aria-pressed={!hideRail} title="Sections panel" aria-label="Toggle sections panel" onClick={() => flip('v2_ws_rail', setHideRail)}><PanelLeft size={18} /></button>
          <button className="icon-btn" aria-pressed={!hideSide} title="Details panel" aria-label="Toggle details panel" onClick={() => flip('v2_ws_side', setHideSide)}><PanelRight size={18} /></button>
        </div>}
        {a.status === 'completed' && <Btn onClick={downloadPdf}><Download size={16} /> PDF</Btn>}
      </div>
    </div>
  );

  const timeline = <Card><Timeline steps={[...stepNames.map(s => s.label), 'Result']} current={st.stageIndex} done={a.status === 'completed'} />
    {a.status !== 'completed' && <div className="small muted" style={{ marginTop: 14 }}>With <b>{st.waitingOnId === user!.id ? 'you' : nameOf(users, st.waitingOnId)}</b> since {fmtDate(st.since)} · due {fmtDate(st.dueAt)}{st.overdue && <> <Chip tone="danger">overdue</Chip></>}</div>}</Card>;

  const notices = (
    <div className="stack no-print">
      {saveState === 'stale' && <Banner tone="danger" title="This appraisal changed elsewhere" actions={<Btn onClick={load}>Reload latest</Btn>}>Another window or device saved a newer version, so your last edits were not stored. Reload to continue.</Banner>}
      {a.blindReview && <Banner tone="info" title="Blind review is on">The employee's self-assessment is hidden until you submit your own ratings.</Banner>}
      {(a as any).resultsHidden && <Banner tone="info" title="Results are not visible yet">Reviewer ratings and scores are hidden until the result is released to you.</Banner>}
      {a.flagged === 'CONFLICT' && <Banner tone="warning" title="A conflict of interest was declared">HR will assign a replacement reviewer.</Banner>}
      {a.flagged === 'CHAIN_BROKEN' && <Banner tone="warning" title="A reviewer is missing">HR needs to reassign this step before it can continue.</Banner>}
      {isWriter && step >= 1 && !declared && (a.chain?.[step] === user!.id) && <Declaration appraisalId={id} person={employee.name} onDone={load} />}
    </div>
  );

  /* ---------- read-only / result view ---------- */
  if (!editable) {
    return (
      <div className="stack fadein" style={{ gap: 16 }}>
        {header}{notices}{timeline}
        <ResultResponsePanel appraisal={a} currentUser={user!} token={null} onUpdated={setA} onNotice={(type, msg) => toast(msg, type === 'error' ? 'error' : 'success')} />
        <ReadOnly a={a} template={template} users={users} labels={labels} min={min} max={max} t={t} />
        <div className="grid cols-2">
          <ChainCard a={a} users={users} t={t} />
          {!isSelf && <NotesCard employeeId={id} />}
        </div>
        {history.length > 0 && <HistoryCard rows={history} />}
        <ActivityCard a={a} isHr={isHr} />
        {isHr && <HrTools a={a} users={users} onChanged={load} />}
      </div>
    );
  }

  /* ---------- editing view ---------- */
  const current = sections.find(s => s.id === section) || sections[0];
  const standard = showEmployeeComments ? 'employee' : showManagerNotes ? 'manager' : null;
  const railItems = [...sections.map(s => ({ id: s.id, title: s.title, ...progress(s) })), ...(standard ? [{ id: '__notes', title: standard === 'employee' ? 'Your comments' : "Manager's notes", done: 0, total: 0 }] : []), { id: '__review', title: 'Review and submit', done: 0, total: 0 }];
  const ids = railItems.map(r => r.id);
  const idx = Math.max(0, ids.indexOf(section || ids[0]));
  const go = (d: number) => { const n = ids[Math.min(ids.length - 1, Math.max(0, idx + d))]; setSection(n); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  return (
    <div className="stack fadein" style={{ gap: 16 }}>
      {header}{notices}{timeline}
      <div className={`ws${hideRail ? ' no-rail' : ''}${hideSide ? ' no-side' : ''}`}>
        {!hideRail && <nav className="ws-rail no-print" aria-label="Sections"><div className="ws-rail-title">Sections</div>
          {railItems.map(r => (
            <button key={r.id} className={`rail-item${(section || ids[0]) === r.id ? ' active' : ''}`} onClick={() => { setSection(r.id); window.scrollTo({ top: 0 }); }}>
              {r.total > 0 && r.done === r.total ? <Check size={16} color="var(--success)" /> : null}
              <span>{r.title}</span>{r.total > 0 && <span className="state">{r.done}/{r.total}</span>}
            </button>
          ))}
        </nav>}

        <div>
          {(section || ids[0]) === '__review' ? (
            <Card title="Review and submit">
              {problems.length === 0 ? <Banner tone="success" title="Everything required is filled in">You can submit when you are ready.</Banner> : (
                <Banner tone="warning" title={`${problems.length} thing${problems.length > 1 ? 's' : ''} still need attention`}>
                  <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{problems.slice(0, 12).map((p, i) => <li key={i}>{p}</li>)}</ul>
                </Banner>
              )}
              <p className="muted" style={{ margin: '14px 0' }}>{step === 0 ? `After you submit, ${nameOf(users, a.chain[1])} will review your self-appraisal. You will not be able to edit it again.` : (step + 1 >= a.chain.length ? 'This is the final step. Submitting completes the appraisal and calculates the result.' : `After you submit, ${nameOf(users, a.chain[step + 1])} will be notified and your ratings lock.`)}</p>
              <Btn variant="primary" disabled={problems.length > 0} onClick={() => { setConsent(false); setShowSubmit(true); }}>{step + 1 >= a.chain.length ? 'Submit and complete' : 'Submit'}</Btn>
            </Card>
          ) : (section || ids[0]) === '__notes' ? (
            standard === 'employee' ? (
              <Card title="Your comments"><Field label="Anything you want your supervisor to know" hint="Optional."><Textarea value={form.employeeComments || ''} onChange={e => setField('employeeComments', e.target.value)} /></Field></Card>
            ) : (
              <Card title="Manager's notes">
                <div className="stack">
                  <Field label="Any disciplinary record in this period?"><Select value={form.disciplinaryRecord || ''} onChange={e => setField('disciplinaryRecord', e.target.value)}><option value="">Choose…</option><option value="no">No</option><option value="yes">Yes</option></Select></Field>
                  {form.disciplinaryRecord === 'yes' && <Field label="Details"><Textarea value={form.disciplinaryDetails || ''} onChange={e => setField('disciplinaryDetails', e.target.value)} /></Field>}
                  <Field label="Feedback and training recommendations" hint="Shown to the employee when the result is released."><Textarea value={form.feedbackAndTraining || ''} onChange={e => setField('feedbackAndTraining', e.target.value)} /></Field>
                </div>
              </Card>
            )
          ) : current && (
            <Card title={<>{current.title}<span className="faint" style={{ fontWeight: 400 }}> · {Math.round(current.weight)}% of total</span></>}>
              {current.description && <p className="muted" style={{ marginBottom: 12 }}>{current.description}</p>}
              {current.items.map(item => {
                const mode = modeFor(current, item, step);
                if (mode === 'none') return null;
                const row = (form.keyAccountabilities || []).find(r => r.id === item.id);
                const mine = ratingAt(current, item, form, step);
                const selfData = stepData(a, form, 0);
                const selfRating = ratingAt(current, item, selfData, 0);
                const selfKra = selfPct(selfData, item.id);
                const prevReviewer = step >= 2 ? ratingAt(current, item, stepData(a, form, 1), 1) : null;
                const extreme = mine != null && (mine === min || mine === max) && step >= 1;
                const needJust = policy.requireJustificationAtExtremes && extreme;
                const invalid = showErrors && problems.some(p => p.includes(item.label));
                const gap = mode === 'rating' && step >= 1 && selfRating && mine && mine > 0 && Math.abs(selfRating - mine) >= 2;
                const kraGap = current.type === 'kra' && step >= 1 && selfKra != null && mine && mine > 0 && Math.abs(selfKra - ((mine - min) / (max - min)) * 100) >= 30;
                return (
                  <div key={item.id} className={`item-card${invalid ? ' invalid' : ''}`}>
                    <div className="item-head">
                      <div><div className="item-title">{item.label}{item.required && <span aria-label="required" style={{ color: 'var(--danger)' }}> *</span>}</div>{(row?.kpi || item.description) && <div className="item-desc">{current.type === 'kra' ? (row?.kpi || item.description) : item.description}</div>}{item.helpText && <div className="hint">{item.helpText}</div>}</div>
                      {current.type === 'kra' && <Chip tone="plain">weight {Math.round(Number(row?.weight ?? item.weight))}%</Chip>}
                    </div>
                    {mode === 'percentage' && (
                      <div className="pill-input" style={{ marginTop: 12 }}><label className="small muted" htmlFor={`p-${item.id}`}>Your achievement against target</label><Input id={`p-${item.id}`} type="number" inputMode="numeric" min={0} max={100} value={row?.selfAchievement ?? ''} onChange={e => setPct(item.id, e.target.value)} /><span>%</span></div>
                    )}
                    {mode === 'rating' && (
                      <RatingControl min={min} max={max} labels={labels} value={mine} allowNA={item.allowNA} invalid={invalid}
                        onChange={v => setRating(current, item.id, v)} />
                    )}
                    {mode === 'text' && <Textarea style={{ marginTop: 10 }} value={String((form.sectionResponses || {})[current.id]?.[item.id] || '')} onChange={e => setResp(current.id, item.id, e.target.value)} />}
                    {step >= 1 && (selfRating != null || selfKra != null || prevReviewer != null) && (
                      <div className="compare">
                        {selfKra != null && <div className="cmp">Employee<b>{selfKra}%</b></div>}
                        {selfRating != null && selfRating !== 0 && <div className="cmp">Employee<b>{selfRating === NOT_APPLICABLE ? 'N/A' : selfRating}</b></div>}
                        {prevReviewer != null && prevReviewer !== 0 && <div className="cmp">{t('supervisor')}<b>{prevReviewer === NOT_APPLICABLE ? 'N/A' : prevReviewer}</b></div>}
                        {(gap || kraGap) && <div className="cmp" style={{ background: 'color-mix(in srgb, var(--warning) 16%, transparent)' }}><AlertTriangle size={14} /> Big gap<b style={{ fontSize: '.8rem' }}>discuss with employee</b></div>}
                      </div>
                    )}
                    {step >= 1 && current.type !== 'narrative' && (needJust || typeof form.justifications?.[item.id] === 'string') && (
                      <Field label={needJust ? 'Justification (required for this rating)' : 'Comment'}><Textarea className={needJust && !String(form.justifications?.[item.id] || '').trim() && showErrors ? 'invalid' : ''} value={form.justifications?.[item.id] || ''} onChange={e => setJust(item.id, e.target.value)} /></Field>
                    )}
                    {step >= 1 && current.type !== 'narrative' && !needJust && typeof form.justifications?.[item.id] !== 'string' && <button type="button" className="btn ghost sm" style={{ marginTop: 8 }} onClick={() => setJust(item.id, '')}>+ Add a comment</button>}
                  </div>
                );
              })}
            </Card>
          )}
          <div className="sticky-foot no-print">
            <Btn onClick={() => go(-1)} disabled={idx === 0}>Back</Btn>
            <Btn variant="primary" onClick={() => go(1)} disabled={idx >= ids.length - 1}>{idx === ids.length - 2 ? 'Review' : 'Next'}</Btn>
            <span style={{ flex: 1 }} />
            <span className="savestate" role="status">{saveState === 'saving' ? 'Saving…' : saveState === 'saved' && savedAt ? `Saved ${savedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : saveState === 'dirty' ? 'Unsaved changes…' : saveState === 'error' ? <span style={{ color: 'var(--danger)' }}>Could not save. <button className="btn sm" onClick={() => { dirty.current = true; void flush(); }}>Retry</button></span> : saveState === 'stale' ? <span style={{ color: 'var(--danger)' }}>Not saved: out of date</span> : 'Autosave is on'}</span>
          </div>
        </div>

        {!hideSide && <aside className="ws-side no-print">
          {score && (
            <Card title={step === 0 ? 'Self-assessment preview' : 'Your score so far'}>
              <div className="scorebox"><div className="num">{score.total > 0 ? score.total.toFixed(1) : '—'}</div>{score.total > 0 && score.band && <div style={{ marginTop: 6 }}><Chip tone="info">{score.band.label}</Chip></div>}{score.total === 0 && <p className="faint" style={{ marginTop: 6 }}>Your score appears as you fill things in.</p>}</div>
              <div style={{ marginTop: 14 }} className="stack">{Object.entries(score.sectionTotals).map(([sid, v]) => { const sec = sections.find(s => s.id === sid); return sec ? <div key={sid}><div className="row between small"><span>{sec.title}</span><span>{v.toFixed(1)} / {Math.round(sec.weight)}</span></div><Bar value={sec.weight ? (v / sec.weight) * 100 : 0} /></div> : null; })}</div>
              <p className="faint" style={{ marginTop: 10 }}>Unrated items count as zero until you rate them.</p>
            </Card>
          )}
          <ChainCard a={a} users={users} t={t} />
          {!isSelf && <NotesCard employeeId={id} />}
          {history.length > 0 && <HistoryCard rows={history} />}
        </aside>}
      </div>

      {showSubmit && (
        <Modal title="Submit your ratings?" onClose={() => setShowSubmit(false)} footer={<><Btn onClick={() => setShowSubmit(false)}>Not yet</Btn><Btn variant="primary" disabled={submitting || (step === 0 && !consent)} onClick={submit}>{submitting ? 'Submitting…' : 'Yes, submit'}</Btn></>}>
          <div className="stack">
            {submitErrors.length > 0 && <Banner tone="danger" title="Could not submit"><ul style={{ margin: 0, paddingLeft: 18 }}>{submitErrors.map((x, i) => <li key={i}>{x}</li>)}</ul></Banner>}
            <p>{step + 1 >= a.chain.length ? 'This completes the appraisal.' : <>This goes to <b>{nameOf(users, a.chain[step + 1])}</b>.</>} Your answers will lock and cannot be changed without HR reopening the step.</p>
            {score && <p className="muted">Your score: <b>{score.total.toFixed(1)}</b>{score.band ? ` (${score.band.label})` : ''}</p>}
            {step === 0 && <label className="check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /><span>I confirm this self-assessment is my own, honest account of my performance.</span></label>}
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ---------- conflict declaration ---------- */
function Declaration({ appraisalId, person, onDone }: { appraisalId: string; person: string; onDone: () => void }) {
  const { user, toast } = useApp();
  const [name, setName] = useState(''); const [ok, setOk] = useState(false); const [busy, setBusy] = useState(false);
  const sign = async (hasConflict: boolean) => {
    setBusy(true);
    try { await post(`/api/appraisals/${appraisalId}/conflict`, { hasConflict, note: hasConflict ? 'Declared a conflict of interest' : `Signed by ${name}` }); toast(hasConflict ? 'HR has been told and will assign a replacement.' : 'Declaration recorded.', 'success'); onDone(); }
    catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <Card title="Conflict-of-interest declaration">
      <p className="muted">Before rating <b>{person}</b>, confirm you have no personal, financial or family relationship that could bias your rating, and that you have direct evidence of their work. This is recorded with your name and the time.</p>
      <div className="stack" style={{ marginTop: 14 }}>
        <Field label="Type your full name to sign"><Input value={name} onChange={e => setName(e.target.value)} placeholder={user!.name} /></Field>
        <label className="check"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} /><span>I declare I have no conflict of interest.</span></label>
      </div>
      <div className="row" style={{ marginTop: 14 }}>
        <Btn variant="primary" disabled={busy || name.trim().length < 3 || !ok} onClick={() => sign(false)}>Sign and continue</Btn>
        <Btn variant="danger" disabled={busy} onClick={() => sign(true)}>I have a conflict</Btn>
      </div>
    </Card>
  );
}

/* ---------- side cards ---------- */
function ChainCard({ a, users, t }: { a: Appraisal; users: User[]; t: (k: string) => string }) {
  const step = a.currentStep || 0;
  return (
    <Card title="Who is involved">
      <div className="stack">
        {(a.chain || []).map((uid, i) => {
          const sub: any = (a.submissions as any)?.[i];
          const state = sub ? 'done' : a.status !== 'completed' && i === step ? 'now' : 'next';
          return (
            <div key={uid + i} className="row between">
              <div><b>{nameOf(users, uid)}</b><div className="faint">{i === 0 ? t('employee') : i === 1 ? t('supervisor') : t('hod')}</div></div>
              {state === 'done' ? <Chip tone="success">Submitted {fmtDate(sub.submittedAt)}</Chip> : state === 'now' ? <Chip tone="info">Current</Chip> : <Chip tone="plain">Waiting</Chip>}
            </div>
          );
        })}
        {(a.chainChanges || []).length > 0 && <div className="faint">Reviewer changed {(a.chainChanges || []).length} time(s). Last: {(a.chainChanges || []).slice(-1)[0].reason}</div>}
      </div>
    </Card>
  );
}

function NotesCard({ employeeId }: { employeeId: string }) {
  const [notes, setNotes] = useState<any[]>([]); const [text, setText] = useState(''); const { toast } = useApp();
  const load = useCallback(() => get(`/api/notes/${employeeId}`).then(setNotes).catch(() => setNotes([])), [employeeId]);
  useEffect(() => { void load(); }, [load]);
  const add = async () => { try { await post(`/api/notes/${employeeId}`, { text }); setText(''); await load(); } catch (e) { toast(errorText(e), 'error'); } };
  return (
    <Card title="Private notes">
      <p className="faint" style={{ marginBottom: 8 }}>Only you can see these. Jot down evidence through the year so the review reflects all twelve months, not the last few weeks.</p>
      <Textarea style={{ minHeight: 64 }} value={text} onChange={e => setText(e.target.value)} placeholder="e.g. Closed the month-end early, 3 March" />
      <div style={{ marginTop: 8 }}><Btn size="sm" disabled={!text.trim()} onClick={add}>Add note</Btn></div>
      <div className="stack" style={{ marginTop: 12 }}>{notes.slice(0, 8).map(n => (
        <div key={n.id} className="small"><div className="faint">{fmtDate(n.at)} · <button className="btn ghost sm" style={{ minHeight: 0, padding: 0, color: 'var(--text-3)' }} onClick={async () => { await del(`/api/notes/${employeeId}/${n.id}`); void load(); }}>remove</button></div>{n.text}</div>
      ))}</div>
    </Card>
  );
}

function HistoryCard({ rows }: { rows: any[] }) {
  return (
    <Card title="Previous cycles">
      <div className="stack">{rows.map(h => <div key={h.archiveId} className="row between small"><span>{h.cycleId || 'Earlier cycle'}{h.incomplete ? ' (unfinished)' : ''}<div className="faint">{fmtDate(h.completedAt || h.archivedAt)}</div></span><span><b>{h.finalScore ?? '—'}</b> {h.band && <span className="faint">{h.band}</span>}</span></div>)}</div>
    </Card>
  );
}

function ActivityCard({ a, isHr }: { a: Appraisal; isHr: boolean }) {
  const [open, setOpen] = useState(false);
  const entries = [...(a.auditLog || [])].filter(e => isHr || e.action !== 'Record Viewed').reverse();
  return (
    <Card title="Activity" actions={<Btn size="sm" onClick={() => setOpen(o => !o)}>{open ? 'Hide' : `Show ${entries.length}`}</Btn>}>
      {open ? <div className="table-wrap compact"><table className="table"><tbody>{entries.slice(0, 60).map(e => <tr key={e.id}><td className="small" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(e.timestamp)}</td><td><b className="small">{e.action}</b><div className="faint">{e.actor}{e.details ? ` · ${e.details}` : ''}</div></td></tr>)}</tbody></table></div> : <p className="faint">Every submission, reassignment, override, release and dispute is recorded here by the server.</p>}
    </Card>
  );
}

/* ---------- read-only comparison view ---------- */
function ReadOnly({ a, template, users, labels, min, max, t }: { a: Appraisal; template: NonNullable<Appraisal['formTemplate']>; users: User[]; labels: Record<number, string>; min: number; max: number; t: (k: string) => string }) {
  const chain = a.chain || [];
  const done = a.status === 'completed';
  const bd = a.scoreBreakdown;
  const heads = chain.map((_, i) => i === 0 ? 'Self' : i === 1 ? t('supervisor') : t('hod'));
  const fmt = (v: number | null) => v == null || v === 0 ? '—' : v === NOT_APPLICABLE ? 'N/A' : `${v}`;
  const counted = (secId: string, itemId: string) => bd?.itemContributions.find(c => c.sectionId === secId && c.itemId === itemId)?.rating;
  const fd: any = a.formData;
  return (
    <>
      {done && bd && a.finalScore != null && (
        <div className="grid cols-2">
          <Card title="Result"><div className="scorebox"><div className="num">{a.finalScore}</div>{bd.band && <div style={{ marginTop: 8 }}><span className="chip" style={{ color: bd.band.color, borderColor: bd.band.color }}>{bd.band.label}</span></div>}</div></Card>
          <Card title="How the score was built"><div className="stack">{template.sections.filter(s => s.visible && s.type !== 'narrative').map(s => { const v = bd.sectionTotals[s.id] || 0; const src = bd.sectionSources?.[s.id] || []; return <div key={s.id}><div className="row between small"><span>{s.title}<span className="faint"> · counted from {src.map(x => x === 0 ? 'self' : x === 1 ? t('supervisor') : t('hod')).join(' + ') || '—'}</span></span><b>{v.toFixed(1)} / {Math.round(s.weight)}</b></div><Bar value={s.weight ? (v / s.weight) * 100 : 0} /></div>; })}</div></Card>
        </div>
      )}
      {template.sections.filter(s => s.visible && s.type !== 'narrative').map(sec => {
        const items = sec.items.filter(i => i.visible !== false);
        return (
          <Card key={sec.id} title={sec.title}>
            <div className="table-wrap comparisons"><table className="table"><thead><tr><th>Item</th>{heads.map(h => <th key={h}>{h}</th>)}{done && <th>Counted</th>}</tr></thead><tbody>
              {items.map(item => (
                <tr key={item.id}><td><b>{item.label}</b></td>
                  {chain.map((_, i) => {
                    const data = stepData(a, null, i);
                    if (sec.type === 'kra' && i === 0) { const p = selfPct(data, item.id); return <td key={i} data-col={heads[i]}>{p == null ? '—' : `${p}%`}</td>; }
                    return <td key={i} data-col={heads[i]}>{fmt(ratingAt(sec, item, data, i))}</td>;
                  })}
                  {done && <td data-col="Counted"><b>{counted(sec.id, item.id) === NOT_APPLICABLE ? 'N/A' : counted(sec.id, item.id)?.toFixed?.(1) ?? '—'}</b></td>}
                </tr>
              ))}
            </tbody></table></div>
          </Card>
        );
      })}
      {(fd.employeeComments || fd.feedbackAndTraining || fd.disciplinaryRecord) && (
        <Card title="Comments">
          <div className="stack">
            {fd.employeeComments && <div><div className="label">From the employee</div><p>{fd.employeeComments}</p></div>}
            {fd.feedbackAndTraining && <div><div className="label">Feedback and training</div><p>{fd.feedbackAndTraining}</p></div>}
            {fd.disciplinaryRecord && <div><div className="label">Disciplinary record</div><p>{fd.disciplinaryRecord === 'yes' ? `Yes: ${fd.disciplinaryDetails || ''}` : 'None'}</p></div>}
          </div>
        </Card>
      )}
    </>
  );
}
