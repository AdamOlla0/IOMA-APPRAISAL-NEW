import { calculateTemplateScore, validateFormTemplate } from '../src/formTemplate';
import { buildAppraisalChain, createAppraisalRecord } from '../src/appraisalEngine';
import { audit, addDays, canViewAppraisal, getPolicy, hrAdmins, notify, redactAppraisalFor, userById, verifyAuditChain } from './helpers';

export type Ctx = {
  app: any;
  readDB: () => Promise<any>;
  writeDB: (db: any) => Promise<void>;
  asyncHandler: (fn: Function) => any;
  templateSnapshotExtras: (db: any, key?: string | null) => Record<string, unknown>;
};

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const REVIEW_ROLES = new Set(['supervisor', 'hod', 'snr_hod', 'third_party', 'hr_admin']);

export function currentCycle(db: any) {
  const open = (db.cycles || []).filter((c: any) => c.status === 'open');
  return open[open.length - 1] || null;
}

export function ensureDefaultCycle(db: any) {
  db.cycles = Array.isArray(db.cycles) ? db.cycles : [];
  if (db.cycles.length === 0) {
    const y = new Date().getFullYear();
    db.cycles.push({ id: `fy-${y}`, name: `Annual appraisal ${y}`, type: 'annual', startDate: `${y}-01-01`, endDate: `${y}-12-31`, status: 'open', createdAt: new Date().toISOString(), createdBy: 'system' });
  }
}

export function archiveAppraisal(db: any, appraisal: any, reason: string, actorId: string) {
  db.archive = Array.isArray(db.archive) ? db.archive : [];
  const entry = {
    archiveId: uid('arc'),
    archivedAt: new Date().toISOString(),
    archivedBy: actorId,
    reason,
    employeeId: appraisal.employeeId || appraisal.id,
    cycleId: appraisal.cycleId || null,
    incomplete: appraisal.status !== 'completed',
    appraisal: clone(appraisal),
  };
  db.archive.push(entry);
  return entry;
}

export function chainPolicyOptions(db: any) {
  return { allowShortChain: getPolicy(db).allowShortChain };
}

export function recomputeScore(appraisal: any) {
  if (!appraisal.formTemplate) return;
  const breakdown = calculateTemplateScore(appraisal, appraisal.formTemplate);
  appraisal.scoreBreakdown = breakdown;
  appraisal.finalScore = breakdown.total;
}

/** Called when the last chain step is submitted (or a result is re-released). */
export function onAppraisalCompleted(db: any, appraisal: any) {
  const policy = getPolicy(db);
  const empId = appraisal.employeeId || appraisal.id;
  appraisal.completedAt = appraisal.completedAt || new Date().toISOString();
  if (policy.holdResults) {
    appraisal.lifecycle = 'held';
    notify(db, { userIds: hrAdmins(db), type: 'results_held', title: 'Results ready for release', body: `Appraisal for ${userById(db, empId)?.name || empId} is complete and waiting for release.`, appraisalId: empId });
  } else {
    appraisal.lifecycle = 'released';
    appraisal.releasedAt = appraisal.completedAt;
    notify(db, { userIds: [empId], type: 'results_released', title: 'Your appraisal result is available', body: `Your appraisal is complete. You can review the result and respond within ${policy.disputeWindowDays} days.`, appraisalId: empId });
  }
}

function windowEnds(db: any, appraisal: any) {
  const policy = getPolicy(db);
  return addDays(appraisal.releasedAt || appraisal.completedAt || new Date().toISOString(), policy.disputeWindowDays);
}

function setSlaForStep(appraisal: any, step: number) {
  appraisal.sla = { ...(appraisal.sla || {}), [step]: { stageEntryTime: new Date().toISOString(), isStalled: false, warningSent: false } };
}

function reassignStep(db: any, appraisal: any, step: number, newUserId: string, actor: any, reason: string, type: 'reassign' | 'delegate' | 'auto_rebuild' = 'reassign') {
  const empId = appraisal.employeeId || appraisal.id;
  const current = Number.isInteger(appraisal.currentStep) ? appraisal.currentStep : 0;
  if (appraisal.status === 'completed') throw new Error('The appraisal is already completed.');
  if (step < 1 || step >= appraisal.chain.length) throw new Error('That step does not exist or cannot be reassigned.');
  if (step < current) throw new Error('A submitted step cannot be reassigned. Reopen it first.');
  const target = userById(db, newUserId);
  if (!target || target.deactivated) throw new Error('New reviewer not found or inactive.');
  if (!REVIEW_ROLES.has(target.systemRole)) throw new Error('New reviewer must hold a reviewing role.');
  if (target.id === empId) throw new Error('A person cannot review their own appraisal.');
  const others = appraisal.chain.filter((_: string, i: number) => i !== step);
  if (others.includes(target.id)) throw new Error('That person is already in this appraisal chain.');
  const fromChain = [...appraisal.chain];
  appraisal.chain[step] = target.id;
  appraisal.chainVersion = (appraisal.chainVersion || 1) + 1;
  if (appraisal.writerOverride) delete appraisal.writerOverride[step];
  appraisal.chainChanges = [...(appraisal.chainChanges || []), { id: uid('chg'), at: new Date().toISOString(), by: actor === 'SYSTEM' ? 'SYSTEM' : actor.id, reason, type, fromChain, toChain: [...appraisal.chain], step }];
  if (step === current) setSlaForStep(appraisal, step);
  if (appraisal.flagged === 'CHAIN_BROKEN' || appraisal.flagged === 'CONFLICT') appraisal.flagged = null;
  notify(db, { userIds: [target.id], type: 'assigned', title: 'An appraisal has been assigned to you', body: `You are now the reviewer for ${userById(db, empId)?.name || empId} (step ${step}). Reason: ${reason}`, appraisalId: empId });
  const prev = userById(db, fromChain[step]);
  if (prev && prev.id !== target.id) notify(db, { userIds: [prev.id], type: 'unassigned', title: 'Appraisal reassigned', body: `${userById(db, empId)?.name || empId} is no longer in your review queue.`, appraisalId: empId });
  audit(db, { action: 'Reviewer Reassigned', actor: actor === 'SYSTEM' ? 'SYSTEM' : actor, stage: `step ${step}`, appraisalId: empId, details: `${fromChain[step]} -> ${target.id}. Reason: ${reason}`, snapshot: { fromChain, toChain: appraisal.chain } });
}
export { reassignStep };

/** Rebuild the not-yet-submitted part of a chain after a reporting-line change. */
export function syncChainAfterOrgChange(db: any, empId: string, actor: any, why: string) {
  const appraisal = db.appraisals?.[empId];
  if (!appraisal || appraisal.status === 'completed') return;
  const appraisee = userById(db, empId);
  if (!appraisee) return;
  const built = buildAppraisalChain(appraisee, db.users.filter((u: any) => !u.deactivated), chainPolicyOptions(db));
  if (built.errors.length > 0) {
    appraisal.flagged = 'CHAIN_BROKEN';
    audit(db, { action: 'Chain Broken', actor: actor || 'SYSTEM', appraisalId: empId, details: `${why}. ${built.errors.join('; ')}` });
    notify(db, { userIds: hrAdmins(db), type: 'chain_broken', title: 'Appraisal chain needs attention', body: `${appraisee.name}: ${built.errors.join('; ')}`, appraisalId: empId });
    return;
  }
  const current = Number.isInteger(appraisal.currentStep) ? appraisal.currentStep : 0;
  const newChain = [...built.chain];
  // Submitted steps keep the people who actually submitted.
  for (let i = 0; i < current && i < appraisal.chain.length; i++) newChain[i] = appraisal.chain[i];
  if (JSON.stringify(newChain) === JSON.stringify(appraisal.chain)) return;
  const fromChain = [...appraisal.chain];
  appraisal.chain = newChain;
  appraisal.chainVersion = (appraisal.chainVersion || 1) + 1;
  appraisal.chainChanges = [...(appraisal.chainChanges || []), { id: uid('chg'), at: new Date().toISOString(), by: actor ? actor.id : 'SYSTEM', reason: why, type: 'auto_rebuild', fromChain, toChain: newChain }];
  if (appraisal.chain[current] !== fromChain[current]) setSlaForStep(appraisal, current);
  if (appraisal.flagged === 'CHAIN_BROKEN') appraisal.flagged = null;
  audit(db, { action: 'Chain Rebuilt', actor: actor || 'SYSTEM', appraisalId: empId, details: `${why}. ${fromChain.join(' > ')} => ${newChain.join(' > ')}`, snapshot: { fromChain, toChain: newChain } });
  const writer = appraisal.chain[current];
  if (writer && writer !== fromChain[current]) notify(db, { userIds: [writer], type: 'assigned', title: 'An appraisal has been assigned to you', body: `Reporting lines changed. You are now the active writer for ${appraisee.name}.`, appraisalId: empId });
}

export function registerLifecycleRoutes(ctx: Ctx) {
  const { app, readDB, writeDB, asyncHandler } = ctx;
  const me = (req: any) => req.auth.user;
  const hrOnly = (req: any, res: any) => {
    if (me(req).systemRole !== 'hr_admin') { res.status(403).json({ error: 'HR Admin access required.' }); return false; }
    return true;
  };
  const load = (db: any, req: any, res: any) => {
    const id = String(req.params.id).toUpperCase();
    const appraisal = db.appraisals?.[id];
    if (!appraisal || !canViewAppraisal(db, me(req), appraisal)) { res.status(404).json({ error: 'Appraisal not found' }); return null; }
    return { id, appraisal };
  };
  const send = (db: any, req: any, appraisal: any, extra: any = {}) => ({ success: true, appraisal: redactAppraisalFor(db, me(req), appraisal), ...extra });

  // ---- Conflict-of-interest declaration (persisted; V1 kept it in the browser only) ----
  app.post('/api/appraisals/:id/conflict', asyncHandler(async (req: any, res: any) => {
    const db = await readDB();
    const found = load(db, req, res); if (!found) return;
    const { id, appraisal } = found;
    const user = me(req);
    if (!Array.isArray(appraisal.chain) || !appraisal.chain.includes(user.id) || user.id === id) return res.status(403).json({ error: 'Only a reviewer in this chain can declare.' });
    const step = appraisal.chain.indexOf(user.id);
    const hasConflict = req.body?.hasConflict === true;
    const note = String(req.body?.note || '').slice(0, 500);
    appraisal.conflict = [...(appraisal.conflict || []), { step, declaredBy: user.id, declaredAt: new Date().toISOString(), hasConflict, note }];
    if (hasConflict) {
      appraisal.flagged = 'CONFLICT';
      notify(db, { userIds: hrAdmins(db), type: 'conflict', title: 'Conflict of interest declared', body: `${user.name} declared a conflict reviewing ${userById(db, id)?.name || id}. A replacement reviewer is needed.`, appraisalId: id });
    } else {
      const key = String(req.body?.stageKey || step);
      appraisal.conflictCleared = { ...(appraisal.conflictCleared || {}), [key]: true, [`step${step}`]: true };
    }
    appraisal.rev = (appraisal.rev || 1) + 1;
    audit(db, { action: hasConflict ? 'Conflict of Interest Declared' : 'Conflict Declaration Signed', actor: user, stage: `step ${step}`, appraisalId: id, ip: req.ip, device: req.headers['user-agent'], details: note || (hasConflict ? 'Conflict declared' : 'No conflict declared') });
    await writeDB(db);
    res.json(send(db, req, appraisal));
  }));

  // ---- Overrides: now actually change state, require a reason, and are audited ----
  app.post('/api/appraisals/:id/override', asyncHandler(async (req: any, res: any) => {
    const db = await readDB();
    const found = load(db, req, res); if (!found) return;
    const { id, appraisal } = found;
    const user = me(req);
    if (!['hr_admin', 'snr_hod', 'third_party'].includes(user.systemRole)) return res.status(403).json({ error: 'You do not have authority to override.' });
    const action = String(req.body?.action || '');
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 10) return res.status(400).json({ error: 'A reason of at least 10 characters is required.' });
    if (!['force_reopen', 'bypass_lock', 'reassign_role'].includes(action)) return res.status(400).json({ error: 'Unknown override action.' });
    const current = Number.isInteger(appraisal.currentStep) ? appraisal.currentStep : 0;
    try {
      if (action === 'force_reopen') {
        const lastSubmitted = appraisal.status === 'completed' ? appraisal.chain.length - 1 : current - 1;
        const target = Number.isInteger(req.body?.step) ? Number(req.body.step) : lastSubmitted;
        if (target < 0 || target > lastSubmitted || !(appraisal.submissions?.[target] || appraisal.submissions?.[String(target)])) return res.status(400).json({ error: 'There is no submitted step to reopen.' });
        if (appraisal.dispute?.status === 'pending') return res.status(409).json({ error: 'Resolve the pending dispute first.' });
        appraisal.revisions = [...(appraisal.revisions || []), { id: uid('rev'), at: new Date().toISOString(), by: user.id, reason, kind: 'reopen', snapshot: clone({ submissions: appraisal.submissions, finalScore: appraisal.finalScore, scoreBreakdown: appraisal.scoreBreakdown, currentStep: appraisal.currentStep, status: appraisal.status }) }];
        for (const key of Object.keys(appraisal.submissions || {})) if (Number(key) >= target) delete appraisal.submissions[key];
        for (const key of Object.keys(appraisal.stageScoreBreakdowns || {})) if (Number(key) >= target) delete appraisal.stageScoreBreakdowns[key];
        appraisal.lockedStages = (appraisal.lockedStages || []).filter((s: number) => s < target);
        appraisal.currentStep = target; appraisal.currentStage = target; appraisal.status = 'in_progress';
        appraisal.lifecycle = 'in_review'; appraisal.finalScore = null; delete appraisal.scoreBreakdown; delete appraisal.completedAt; delete appraisal.releasedAt; delete appraisal.acknowledgement;
        setSlaForStep(appraisal, target);
        notify(db, { userIds: [appraisal.chain[target]], type: 'reopened', title: 'A submitted step was reopened', body: `${userById(db, id)?.name || id}: step ${target} was reopened. Reason: ${reason}`, appraisalId: id });
      } else if (action === 'bypass_lock') {
        if (appraisal.status === 'completed') return res.status(400).json({ error: 'Completed appraisals cannot be written to; reopen first.' });
        appraisal.writerOverride = { ...(appraisal.writerOverride || {}), [current]: user.id };
      } else {
        if (!req.body?.targetUserId) return res.status(400).json({ error: 'targetUserId is required to reassign the current step.' });
        reassignStep(db, appraisal, current, String(req.body.targetUserId).toUpperCase(), user, reason);
      }
    } catch (e: any) { return res.status(400).json({ error: e.message }); }
    appraisal.influenceOverrides = [...(appraisal.influenceOverrides || []), { id: uid('ovr'), influencerId: user.id, influencerName: user.name, targetStage: String(req.body?.targetStage || current), action, timestamp: new Date().toISOString(), reason }];
    appraisal.rev = (appraisal.rev || 1) + 1;
    audit(db, { action: `Override: ${action}`, actor: user, stage: `step ${current}`, appraisalId: id, ip: req.ip, details: reason });
    await writeDB(db);
    res.json(send(db, req, appraisal));
  }));

  // ---- Reviewer reassignment (HR) ----
  app.post('/api/appraisals/:id/reassign', asyncHandler(async (req: any, res: any) => {
    if (!hrOnly(req, res)) return;
    const db = await readDB();
    const found = load(db, req, res); if (!found) return;
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) return res.status(400).json({ error: 'A reason is required.' });
    try { reassignStep(db, found.appraisal, Number(req.body?.step), String(req.body?.newUserId || '').toUpperCase(), me(req), reason); }
    catch (e: any) { return res.status(400).json({ error: e.message }); }
    found.appraisal.rev = (found.appraisal.rev || 1) + 1;
    await writeDB(db);
    res.json(send(db, req, found.appraisal));
  }));

  // ---- Result release, acknowledgement, dispute ----
  app.post('/api/appraisals/:id/release', asyncHandler(async (req: any, res: any) => {
    if (!hrOnly(req, res)) return;
    const db = await readDB();
    const found = load(db, req, res); if (!found) return;
    const { id, appraisal } = found;
    if (appraisal.status !== 'completed' || appraisal.lifecycle !== 'held') return res.status(409).json({ error: 'Only completed results that are on hold can be released.' });
    appraisal.lifecycle = 'released'; appraisal.releasedAt = new Date().toISOString(); appraisal.rev = (appraisal.rev || 1) + 1;
    notify(db, { userIds: [id], type: 'results_released', title: 'Your appraisal result is available', body: `You can now review your result and respond within ${getPolicy(db).disputeWindowDays} days.`, appraisalId: id });
    audit(db, { action: 'Results Released', actor: me(req), appraisalId: id, ip: req.ip, details: 'Result released to employee.' });
    await writeDB(db);
    res.json(send(db, req, appraisal));
  }));

  app.post('/api/appraisals/:id/acknowledge', asyncHandler(async (req: any, res: any) => {
    const db = await readDB();
    const found = load(db, req, res); if (!found) return;
    const { id, appraisal } = found;
    if (me(req).id !== id) return res.status(403).json({ error: 'Only the appraised employee can acknowledge the result.' });
    if (appraisal.status !== 'completed' || appraisal.lifecycle !== 'released') return res.status(409).json({ error: 'The result is not open for acknowledgement.' });
    const response = String(req.body?.response || '');
    if (!['agree', 'agree_with_comments', 'disagree'].includes(response)) return res.status(400).json({ error: 'Choose agree, agree_with_comments or disagree.' });
    const comments = String(req.body?.comments || '').trim().slice(0, 4000);
    if (response !== 'agree' && comments.length < 5) return res.status(400).json({ error: 'Please add a comment.' });
    appraisal.acknowledgement = { by: id, at: new Date().toISOString(), response, comments };
    appraisal.lifecycle = 'acknowledged'; appraisal.rev = (appraisal.rev || 1) + 1;
    notify(db, { userIds: [appraisal.chain[1], ...hrAdmins(db)].filter(Boolean), type: 'acknowledged', title: 'Employee responded to appraisal result', body: `${me(req).name}: ${response.replace(/_/g, ' ')}.`, appraisalId: id });
    audit(db, { action: 'Result Acknowledged', actor: me(req), appraisalId: id, ip: req.ip, details: `${response}${comments ? ` — ${comments}` : ''}` });
    await writeDB(db);
    res.json(send(db, req, appraisal));
  }));

  app.post('/api/appraisals/:id/dispute', asyncHandler(async (req: any, res: any) => {
    const db = await readDB();
    const found = load(db, req, res); if (!found) return;
    const { id, appraisal } = found;
    if (me(req).id !== id) return res.status(403).json({ error: 'Only the appraised employee can file a dispute.' });
    if (appraisal.status !== 'completed' || !['released', 'acknowledged'].includes(appraisal.lifecycle)) return res.status(409).json({ error: 'A dispute can only be filed on a released result.' });
    if (appraisal.dispute?.status === 'pending') return res.status(409).json({ error: 'A dispute is already pending.' });
    const endsAt = windowEnds(db, appraisal);
    if (Date.now() > new Date(endsAt).getTime()) return res.status(409).json({ error: 'The dispute window has closed.' });
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 20) return res.status(400).json({ error: 'Please explain the dispute in at least 20 characters.' });
    const items = Array.isArray(req.body?.items) ? req.body.items.map(String).slice(0, 50) : [];
    appraisal.dispute = { id: uid('dsp'), filedBy: id, filedAt: new Date().toISOString(), windowEndsAt: endsAt, items, reason: reason.slice(0, 4000), status: 'pending', scoreBefore: appraisal.finalScore ?? null };
    appraisal.disputeStatus = 'pending'; appraisal.disputeNotes = reason; appraisal.lifecycle = 'disputed'; appraisal.rev = (appraisal.rev || 1) + 1;
    notify(db, { userIds: hrAdmins(db), type: 'dispute', title: 'New dispute filed', body: `${me(req).name} disputed their appraisal result.`, appraisalId: id });
    audit(db, { action: 'Dispute Filed', actor: me(req), appraisalId: id, ip: req.ip, details: reason.slice(0, 500), snapshot: { items } });
    await writeDB(db);
    res.json(send(db, req, appraisal));
  }));

  app.post('/api/appraisals/:id/dispute/resolve', asyncHandler(async (req: any, res: any) => {
    if (!hrOnly(req, res)) return;
    const db = await readDB();
    const found = load(db, req, res); if (!found) return;
    const { id, appraisal } = found;
    const user = me(req);
    if (appraisal.dispute?.status !== 'pending') return res.status(409).json({ error: 'There is no pending dispute.' });
    if (appraisal.chain.includes(user.id) && hrAdmins(db).some(h => !appraisal.chain.includes(h))) return res.status(403).json({ error: 'You are part of this appraisal chain; another HR administrator must adjudicate.' });
    const outcome = String(req.body?.outcome || '');
    const resolution = String(req.body?.resolution || '').trim();
    if (!['upheld', 'partly_upheld', 'rejected'].includes(outcome)) return res.status(400).json({ error: 'Outcome must be upheld, partly_upheld or rejected.' });
    if (resolution.length < 10) return res.status(400).json({ error: 'A written resolution is required.' });
    const adjustments: any[] = Array.isArray(req.body?.adjustments) ? req.body.adjustments : [];
    if (outcome !== 'rejected' && adjustments.length === 0) return res.status(400).json({ error: 'List the rating adjustments that implement this outcome.' });
    if (outcome === 'rejected' && adjustments.length > 0) return res.status(400).json({ error: 'A rejected dispute cannot carry adjustments.' });
    const before = appraisal.finalScore ?? null;
    try {
      if (adjustments.length) {
        const template = appraisal.formTemplate;
        const { min, max } = template.ratingScale;
        const snapshot = clone({ submissions: appraisal.submissions, finalScore: appraisal.finalScore, scoreBreakdown: appraisal.scoreBreakdown, currentStep: appraisal.currentStep, status: appraisal.status });
        const decisive = appraisal.scoreBreakdown?.decisiveSteps?.[0] ?? 1;
        for (const adj of adjustments) {
          const rating = Number(adj.rating);
          if (!Number.isFinite(rating) || rating < min || rating > max) throw new Error(`Rating ${adj.rating} is outside the ${min}-${max} scale.`);
          const section = template.sections.find((s: any) => s.id === adj.sectionId);
          const item = section?.items.find((i: any) => i.id === adj.itemId);
          if (!section || !item) throw new Error(`Unknown item ${adj.sectionId}/${adj.itemId}.`);
          const step = Number.isInteger(adj.step) ? adj.step : decisive;
          const sub = appraisal.submissions?.[step] || appraisal.submissions?.[String(step)];
          if (!sub) throw new Error(`Step ${step} has no submission.`);
          const key = String(step);
          sub.data = sub.data || {};
          if (section.type === 'technical') sub.data.technicalRatings = { ...(sub.data.technicalRatings || {}), [item.id]: rating };
          else if (section.type === 'behavioural') sub.data.behaviouralRatings = { ...(sub.data.behaviouralRatings || {}), [item.id]: rating };
          else if (section.type === 'kra') {
            sub.data.kraRatings = { ...(sub.data.kraRatings || {}), [key]: { ...(sub.data.kraRatings?.[key] || {}), [item.id]: rating } };
            sub.data.keyAccountabilities = (sub.data.keyAccountabilities || []).map((r: any) => r.id === item.id ? { ...r, reviewerRating: rating } : r);
          } else throw new Error('Only scored items can be adjusted.');
        }
        appraisal.revisions = [...(appraisal.revisions || []), { id: uid('rev'), at: new Date().toISOString(), by: user.id, reason: resolution, kind: 'dispute_adjustment', snapshot }];
        recomputeScore(appraisal);
      }
    } catch (e: any) { return res.status(400).json({ error: e.message }); }
    Object.assign(appraisal.dispute, { status: 'resolved', adjudicator: user.id, outcome, resolution, resolvedAt: new Date().toISOString(), scoreBefore: before, scoreAfter: appraisal.finalScore ?? null });
    appraisal.disputeStatus = 'resolved'; appraisal.lifecycle = 'resolved'; appraisal.rev = (appraisal.rev || 1) + 1;
    notify(db, { userIds: [id, appraisal.chain[1]].filter(Boolean), type: 'dispute_resolved', title: 'Dispute resolved', body: `Outcome: ${outcome.replace(/_/g, ' ')}.`, appraisalId: id });
    audit(db, { action: 'Dispute Resolved', actor: user, appraisalId: id, ip: req.ip, details: `${outcome}. ${resolution}`, snapshot: { adjustments, scoreBefore: before, scoreAfter: appraisal.finalScore } });
    await writeDB(db);
    res.json(send(db, req, appraisal));
  }));

  app.post('/api/appraisals/:id/close', asyncHandler(async (req: any, res: any) => {
    if (!hrOnly(req, res)) return;
    const db = await readDB();
    const found = load(db, req, res); if (!found) return;
    const { id, appraisal } = found;
    if (appraisal.status !== 'completed' || appraisal.dispute?.status === 'pending') return res.status(409).json({ error: 'Only completed appraisals without a pending dispute can be closed.' });
    appraisal.lifecycle = 'closed'; appraisal.rev = (appraisal.rev || 1) + 1;
    audit(db, { action: 'Appraisal Closed', actor: me(req), appraisalId: id, ip: req.ip, details: 'Closed by HR.' });
    await writeDB(db);
    res.json(send(db, req, appraisal));
  }));

  // ---- Nudge ----
  app.post('/api/appraisals/:id/nudge', asyncHandler(async (req: any, res: any) => {
    const db = await readDB();
    const found = load(db, req, res); if (!found) return;
    const { id, appraisal } = found;
    const user = me(req);
    const allowed = user.systemRole === 'hr_admin' || (appraisal.chain || []).includes(user.id) || userById(db, id)?.supervisorId?.toUpperCase() === user.id;
    if (!allowed || user.id === id) return res.status(403).json({ error: 'You cannot nudge on this appraisal.' });
    if (appraisal.status === 'completed') return res.status(409).json({ error: 'Nothing is pending.' });
    const writer = appraisal.chain[appraisal.currentStep || 0];
    const last = (appraisal.nudges || []).slice(-1)[0];
    if (last && Date.now() - new Date(last.at).getTime() < 24 * 3600_000) return res.status(429).json({ error: 'A reminder was already sent in the last 24 hours.' });
    appraisal.nudges = [...(appraisal.nudges || []), { at: new Date().toISOString(), by: user.id }];
    notify(db, { userIds: [writer], type: 'nudge', title: 'Reminder: appraisal waiting for you', body: `${user.name} asked you to complete the appraisal for ${userById(db, id)?.name || id}.`, appraisalId: id });
    audit(db, { action: 'Reminder Sent', actor: user, appraisalId: id, details: `Reminder to ${writer}` });
    await writeDB(db);
    res.json({ success: true, notified: writer });
  }));

  // ---- History / archive ----
  app.get('/api/appraisals/:id/history', asyncHandler(async (req: any, res: any) => {
    const db = await readDB();
    const id = String(req.params.id).toUpperCase();
    const live = db.appraisals?.[id];
    const probe = live || { employeeId: id, id, chain: [] };
    if (!canViewAppraisal(db, me(req), probe)) return res.status(404).json({ error: 'Not found' });
    const rows = (db.archive || []).filter((a: any) => a.employeeId === id && canViewAppraisal(db, me(req), a.appraisal));
    if (req.query.archiveId) {
      const hit = rows.find((a: any) => a.archiveId === req.query.archiveId);
      if (!hit) return res.status(404).json({ error: 'Archived appraisal not found' });
      return res.json({ ...hit, appraisal: redactAppraisalFor(db, me(req), hit.appraisal) });
    }
    res.json(rows.map((a: any) => ({
      archiveId: a.archiveId, cycleId: a.cycleId, archivedAt: a.archivedAt, reason: a.reason, incomplete: a.incomplete,
      completedAt: a.appraisal.completedAt, templateId: a.appraisal.formTemplateId,
      finalScore: me(req).id === id && !['released', 'acknowledged', 'disputed', 'resolved', 'closed'].includes(a.appraisal.lifecycle || 'released') ? null : a.appraisal.finalScore,
      band: a.appraisal.scoreBreakdown?.band?.label || null,
    })));
  }));

  // ---- Notifications ----
  app.get('/api/notifications', asyncHandler(async (req: any, res: any) => {
    const db = await readDB();
    const list = (db.notifications || []).filter((n: any) => n.userId === me(req).id).slice(-100).reverse();
    res.json({ unread: list.filter((n: any) => !n.readAt).length, items: list });
  }));
  app.post('/api/notifications/read', asyncHandler(async (req: any, res: any) => {
    const db = await readDB();
    const ids: string[] | undefined = Array.isArray(req.body?.ids) ? req.body.ids : undefined;
    const now = new Date().toISOString();
    for (const n of db.notifications || []) if (n.userId === me(req).id && !n.readAt && (!ids || ids.includes(n.id))) n.readAt = now;
    await writeDB(db);
    res.json({ success: true });
  }));

  // ---- Private notes through the year (visible only to their author) ----
  const notesKey = (req: any, empId: string) => `${me(req).id}:${empId}`;
  const canNote = (db: any, req: any, empId: string) => {
    const appraisal = db.appraisals?.[empId];
    return !!appraisal && me(req).id !== empId && canViewAppraisal(db, me(req), appraisal);
  };
  app.get('/api/notes/:employeeId', asyncHandler(async (req: any, res: any) => {
    const db = await readDB();
    const empId = String(req.params.employeeId).toUpperCase();
    if (!canNote(db, req, empId)) return res.status(404).json({ error: 'Not found' });
    res.json(((db.notes || {})[notesKey(req, empId)] || []).slice().reverse());
  }));
  app.post('/api/notes/:employeeId', asyncHandler(async (req: any, res: any) => {
    const db = await readDB();
    const empId = String(req.params.employeeId).toUpperCase();
    if (!canNote(db, req, empId)) return res.status(404).json({ error: 'Not found' });
    const text = String(req.body?.text || '').trim().slice(0, 2000);
    if (!text) return res.status(400).json({ error: 'Write something first.' });
    db.notes = db.notes || {};
    const key = notesKey(req, empId);
    const note = { id: uid('note'), at: new Date().toISOString(), text };
    db.notes[key] = [...(db.notes[key] || []), note].slice(-200);
    await writeDB(db);
    res.status(201).json(note);
  }));
  app.delete('/api/notes/:employeeId/:noteId', asyncHandler(async (req: any, res: any) => {
    const db = await readDB();
    const empId = String(req.params.employeeId).toUpperCase();
    const key = notesKey(req, empId);
    db.notes = db.notes || {};
    db.notes[key] = (db.notes[key] || []).filter((n: any) => n.id !== req.params.noteId);
    await writeDB(db);
    res.json({ success: true });
  }));

  // ---- Cycles ----
  app.get('/api/cycles', asyncHandler(async (req: any, res: any) => {
    const db = await readDB();
    ensureDefaultCycle(db);
    res.json(db.cycles);
  }));
  app.post('/api/cycles', asyncHandler(async (req: any, res: any) => {
    if (!hrOnly(req, res)) return;
    const db = await readDB();
    ensureDefaultCycle(db);
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Cycle name is required.' });
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || uid('cycle');
    if (db.cycles.some((c: any) => c.id === id)) return res.status(409).json({ error: 'A cycle with that name already exists.' });
    const cycle = { id, name, type: String(req.body?.type || 'annual'), startDate: String(req.body?.startDate || ''), endDate: String(req.body?.endDate || ''), status: 'draft', createdAt: new Date().toISOString(), createdBy: me(req).id };
    db.cycles.push(cycle);
    audit(db, { action: 'Cycle Created', actor: me(req), details: name, ip: req.ip });
    await writeDB(db);
    res.status(201).json(cycle);
  }));
  app.post('/api/cycles/:id/launch', asyncHandler(async (req: any, res: any) => {
    if (!hrOnly(req, res)) return;
    const db = await readDB();
    ensureDefaultCycle(db);
    const cycle = db.cycles.find((c: any) => c.id === req.params.id);
    if (!cycle) return res.status(404).json({ error: 'Cycle not found.' });
    if (cycle.status === 'closed') return res.status(409).json({ error: 'A closed cycle cannot be launched.' });
    const result = { created: 0, archived: 0, skipped: [] as string[], errors: [] as string[], warnings: [] as string[] };
    const activeUsers = db.users.filter((u: any) => !u.deactivated);
    for (const u of activeUsers) {
      if (!['employee', 'supervisor', 'hod'].includes(u.systemRole)) continue;
      const existing = db.appraisals[u.id];
      if (existing?.cycleId === cycle.id) { result.skipped.push(u.id); continue; }
      const created = createAppraisalRecord(u, activeUsers, { ...ctx.templateSnapshotExtras(db, u.jobRole), cycleId: cycle.id }, chainPolicyOptions(db));
      if (created.errors.length || !created.appraisal) { result.errors.push(`${u.id}: ${created.errors.join('; ')}`); continue; }
      if (existing) { archiveAppraisal(db, existing, `Superseded by cycle ${cycle.name}`, me(req).id); result.archived++; }
      db.appraisals[u.id] = created.appraisal;
      (created.warnings || []).forEach(w => result.warnings.push(w));
      result.created++;
      notify(db, { userIds: [u.id], type: 'cycle_open', title: `${cycle.name} has opened`, body: 'Your self-appraisal is ready to complete.', appraisalId: u.id });
    }
    // Only one cycle is "current": the launched one. Earlier open cycles close.
    for (const c of db.cycles) if (c.id !== cycle.id && c.status === 'open') c.status = 'closed';
    cycle.status = 'open'; cycle.launchedAt = new Date().toISOString();
    audit(db, { action: 'Cycle Launched', actor: me(req), details: `${cycle.name}: ${result.created} created, ${result.archived} archived, ${result.errors.length} errors`, ip: req.ip });
    await writeDB(db);
    res.json({ success: true, cycle, ...result });
  }));
  app.delete('/api/cycles/:id', asyncHandler(async (req: any, res: any) => {
    if (!hrOnly(req, res)) return;
    const db = await readDB();
    const id = String(req.params.id);
    const cycle = (db.cycles || []).find((c: any) => c.id === id);
    if (!cycle) return res.status(404).json({ error: 'Cycle not found.' });

    db.cycles = (db.cycles || []).filter((c: any) => c.id !== id);
    const appraisalIds = new Set<string>();
    if (db.appraisals) {
      for (const [employeeId, appraisal] of Object.entries(db.appraisals) as [string, any][]) {
        if (appraisal?.cycleId === id) { appraisalIds.add(employeeId); delete db.appraisals[employeeId]; }
      }
    }
    if (Array.isArray(db.archive)) db.archive = db.archive.filter((a: any) => a.cycleId !== id);
    if (Array.isArray(db.notifications)) db.notifications = db.notifications.filter((n: any) => !n.appraisalId || !appraisalIds.has(n.appraisalId));
    if (Array.isArray(db.outbox)) db.outbox = db.outbox.filter((o: any) => !o.appraisalId || !appraisalIds.has(o.appraisalId));
    audit(db, { action: 'Cycle Permanently Deleted', actor: me(req), details: `${cycle.name} (${id}) and linked appraisal records removed.`, ip: req.ip });
    await writeDB(db);
    res.json({ success: true, erased: id });
  }));

  app.post('/api/cycles/:id/close', asyncHandler(async (req: any, res: any) => {
    if (!hrOnly(req, res)) return;
    const db = await readDB();
    const cycle = (db.cycles || []).find((c: any) => c.id === req.params.id);
    if (!cycle) return res.status(404).json({ error: 'Cycle not found.' });
    cycle.status = 'closed'; cycle.closedAt = new Date().toISOString();
    audit(db, { action: 'Cycle Closed', actor: me(req), details: cycle.name, ip: req.ip });
    await writeDB(db);
    res.json({ success: true, cycle });
  }));

  // ---- Chain health ----
  app.get('/api/chain-health', asyncHandler(async (req: any, res: any) => {
    if (!hrOnly(req, res)) return;
    const db = await readDB();
    const active = db.users.filter((u: any) => !u.deactivated);
    const issues: any[] = [];
    for (const u of active) {
      if (!['employee', 'supervisor', 'hod'].includes(u.systemRole)) continue;
      const built = buildAppraisalChain(u, active, chainPolicyOptions(db));
      if (built.errors.length) issues.push({ userId: u.id, name: u.name, severity: 'error', messages: built.errors });
      else if ((built.warnings || []).length) issues.push({ userId: u.id, name: u.name, severity: 'warning', messages: built.warnings });
      const a = db.appraisals[u.id];
      if (a && a.status !== 'completed') {
        const gone = (a.chain || []).filter((cid: string) => !active.find((x: any) => x.id === cid));
        if (gone.length) issues.push({ userId: u.id, name: u.name, severity: 'error', messages: [`Chain includes inactive or removed user(s): ${gone.join(', ')}`] });
        else if (!built.errors.length && a.chain?.[1] && built.chain?.[1] && a.chain[1] !== built.chain[1] && (a.currentStep || 0) <= 1)
          issues.push({ userId: u.id, name: u.name, severity: 'warning', messages: [`Reporting line says ${built.chain[1]} but the live chain has ${a.chain[1]}.`] });
      }
    }
    res.json({ checked: active.length, issues });
  }));

  // ---- Analytics for the control room and calibration ----
  app.get('/api/analytics/summary', asyncHandler(async (req: any, res: any) => {
    const user = me(req);
    if (!['hr_admin', 'snr_hod', 'hod'].includes(user.systemRole)) return res.status(403).json({ error: 'Not permitted.' });
    const db = await readDB();
    const policy = getPolicy(db);
    const all: any[] = Object.values(db.appraisals || {});
    const list = all.filter(a => canViewAppraisal(db, user, a) && (user.systemRole !== 'hod' || userById(db, a.employeeId)?.department === user.departmentScope));
    const byStage: Record<string, number> = {};
    const byDept: Record<string, { total: number; completed: number; overdue: number }> = {};
    const lifecycle: Record<string, number> = {};
    const bands: Record<string, number> = {};
    const managerStats: Record<string, number[]> = {};
    const now = Date.now();
    let overdue = 0;
    for (const a of list) {
      const emp = userById(db, a.employeeId);
      const dept = emp?.department || 'Unassigned';
      byDept[dept] = byDept[dept] || { total: 0, completed: 0, overdue: 0 };
      byDept[dept].total++;
      const step = a.currentStep || 0;
      const key = a.status === 'completed' ? 'completed' : `step${step}`;
      byStage[key] = (byStage[key] || 0) + 1;
      lifecycle[a.lifecycle || 'in_review'] = (lifecycle[a.lifecycle || 'in_review'] || 0) + 1;
      if (a.status === 'completed') {
        byDept[dept].completed++;
        const band = a.scoreBreakdown?.band?.label || 'Unbanded';
        bands[band] = (bands[band] || 0) + 1;
        const mgr = a.chain?.[1];
        if (mgr && typeof a.finalScore === 'number') (managerStats[mgr] = managerStats[mgr] || []).push(a.finalScore);
      } else {
        const entry = a.sla?.[step]?.stageEntryTime;
        if (entry && now > new Date(entry).getTime() + policy.stageDueDays * 86400_000) { overdue++; byDept[dept].overdue++; }
      }
    }
    const scores = Object.values(managerStats).flat();
    const mean = scores.length ? scores.reduce((s, v) => s + v, 0) / scores.length : null;
    const managers = Object.entries(managerStats).map(([id, vals]) => {
      const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
      const sd = Math.sqrt(vals.reduce((s, v) => s + (v - avg) ** 2, 0) / vals.length);
      return { managerId: id, name: userById(db, id)?.name || id, count: vals.length, average: Math.round(avg * 100) / 100, spread: Math.round(sd * 100) / 100, deviation: mean == null ? 0 : Math.round((avg - mean) * 100) / 100, flag: mean != null && vals.length >= 3 && Math.abs(avg - mean) >= 8 };
    }).sort((a, b) => b.average - a.average);
    res.json({ total: list.length, completed: byStage.completed || 0, overdue, byStage, byDept, lifecycle, bands, meanScore: mean == null ? null : Math.round(mean * 100) / 100, managers, flagged: list.filter(a => a.flagged).length });
  }));

  // ---- Audit explorer, integrity check and full export ----
  app.get('/api/logs', asyncHandler(async (req: any, res: any) => {
    const db = await readDB();
    const user = me(req);
    const logs: any[] = db.logs || [];
    if (user.systemRole !== 'hr_admin') return res.json(logs.filter(l => l.actorId === user.id || l.actor === user.name).slice(-100));
    const { action, actor, appraisalId } = req.query as any;
    const limit = Math.min(Number(req.query.limit) || 5000, 20000);
    let out = logs;
    if (action) out = out.filter(l => String(l.action).toLowerCase().includes(String(action).toLowerCase()));
    if (actor) out = out.filter(l => String(l.actor).toLowerCase().includes(String(actor).toLowerCase()) || l.actorId === actor);
    if (appraisalId) out = out.filter(l => l.appraisalId === String(appraisalId).toUpperCase());
    res.json(out.slice(-limit));
  }));
  app.post('/api/logs', asyncHandler(async (req: any, res: any) => {
    const db = await readDB();
    const user = me(req);
    const body = req.body || {};
    audit(db, { action: String(body.action || 'Client event').slice(0, 120), actor: user, stage: String(body.stage || 'System').slice(0, 60), details: String(body.details || '').slice(0, 1000), ip: req.ip, device: String(req.headers['user-agent'] || ''), source: 'client' });
    await writeDB(db);
    res.json({ success: true });
  }));
  app.get('/api/audit/verify', asyncHandler(async (req: any, res: any) => {
    if (!hrOnly(req, res)) return;
    const db = await readDB();
    res.json(verifyAuditChain(db.logs || []));
  }));
  app.get('/api/admin/export', asyncHandler(async (req: any, res: any) => {
    if (!hrOnly(req, res)) return;
    const db = await readDB();
    audit(db, { action: 'Data Export', actor: me(req), ip: req.ip, details: 'Full JSON export (credentials excluded).' });
    await writeDB(db);
    const { credentials, outbox, ...rest } = db;
    res.setHeader('Content-Disposition', `attachment; filename="appraisal-export-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json(rest);
  }));
}
