import { sha256 } from './security';
import type { OrgPolicy } from '../src/types';

export const DEFAULT_POLICY: OrgPolicy & { employeeSeesResultsAfterRelease: boolean; aiImportEnabled: boolean } = {
  stageDueDays: 7,
  reminderDaysBeforeDue: 2,
  escalateAfterOverdueDays: 3,
  disputeWindowDays: 7,
  holdResults: false,
  blindReview: false,
  requireJustificationAtExtremes: false,
  allowShortChain: true,
  passwordMinLength: 8,
  sessionHours: 8,
  employeeSeesResultsAfterRelease: true,
  aiImportEnabled: true,
};

export const DEFAULT_TERMINOLOGY: Record<string, string> = {
  appraisal: 'Appraisal',
  cycle: 'Appraisal cycle',
  employee: 'Employee',
  supervisor: 'Supervisor',
  hod: 'Head of Department',
  snr_hod: 'Senior Head',
  hr_admin: 'HR Administrator',
  third_party: 'Independent Reviewer',
  staffId: 'Staff ID',
  goal: 'Key Result Area',
  dispute: 'Dispute',
  selfStage: 'Self-appraisal',
  reviewStage: 'Supervisor review',
  secondStage: 'Second-level review',
};

export function getPolicy(db: any) {
  return { ...DEFAULT_POLICY, ...(db.settings?.policy || {}) };
}

export function getTerminology(db: any) {
  return { ...DEFAULT_TERMINOLOGY, ...(db.settings?.terminology || {}) };
}

const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export type AuditInput = {
  action: string;
  actor: { id: string; name?: string } | 'SYSTEM';
  stage?: string;
  details?: string;
  ip?: string;
  device?: string;
  appraisalId?: string;
  snapshot?: any;
  source?: 'server' | 'client';
};

/**
 * Append-only, hash-chained audit entry. Each entry commits to the previous entry's hash,
 * so an edited or deleted record is detectable with /api/audit/verify.
 */
export function audit(db: any, input: AuditInput) {
  db.logs = Array.isArray(db.logs) ? db.logs : [];
  const prev = db.logs.length ? db.logs[db.logs.length - 1] : null;
  const actorLabel = input.actor === 'SYSTEM' ? 'SYSTEM' : (input.actor.name || input.actor.id);
  const entry: any = {
    id: uid('aud'),
    timestamp: new Date().toISOString(),
    action: input.action,
    stage: input.stage || 'System',
    actor: actorLabel,
    actorId: input.actor === 'SYSTEM' ? 'SYSTEM' : input.actor.id,
    device: input.device || 'Server',
    ip: input.ip || '',
    details: input.details || '',
    appraisalId: input.appraisalId,
    source: input.source || 'server',
    ...(input.snapshot !== undefined ? { snapshot: input.snapshot } : {}),
    prevHash: prev?.hash || 'GENESIS',
  };
  entry.hash = sha256(entry.prevHash + JSON.stringify({ ...entry, hash: undefined }));
  db.logs.push(entry);
  if (input.appraisalId && db.appraisals?.[input.appraisalId]) {
    const apr = db.appraisals[input.appraisalId];
    apr.auditLog = [...(apr.auditLog || []), { ...entry }];
  }
  return entry;
}

export function verifyAuditChain(logs: any[]): { ok: boolean; checked: number; brokenAt?: number; legacyEntries: number } {
  let prevHash = 'GENESIS';
  let legacy = 0;
  let checked = 0;
  for (let i = 0; i < logs.length; i++) {
    const e = logs[i];
    if (!e.hash) { legacy += 1; continue; } // entries written before hash-chaining
    const { hash, ...rest } = e;
    const expected = sha256((e.prevHash || '') + JSON.stringify({ ...rest, hash: undefined }));
    if (e.prevHash !== prevHash && !(prevHash === 'GENESIS' && legacy > 0)) return { ok: false, checked, brokenAt: i, legacyEntries: legacy };
    if (expected !== hash) return { ok: false, checked, brokenAt: i, legacyEntries: legacy };
    prevHash = hash;
    checked += 1;
  }
  return { ok: true, checked, legacyEntries: legacy };
}

export function notify(db: any, input: { userIds: string | string[]; type: string; title: string; body: string; appraisalId?: string; dedupeKey?: string }) {
  db.notifications = Array.isArray(db.notifications) ? db.notifications : [];
  db.outbox = Array.isArray(db.outbox) ? db.outbox : [];
  const ids = [...new Set(Array.isArray(input.userIds) ? input.userIds : [input.userIds])].filter(Boolean);
  for (const userId of ids) {
    if (input.dedupeKey && db.notifications.some((n: any) => n.userId === userId && n.dedupeKey === input.dedupeKey)) continue;
    const note = {
      id: uid('ntf'),
      userId,
      type: input.type,
      title: input.title,
      body: input.body,
      appraisalId: input.appraisalId,
      dedupeKey: input.dedupeKey,
      createdAt: new Date().toISOString(),
      readAt: null as string | null,
    };
    db.notifications.push(note);
    const user = (db.users || []).find((u: any) => u.id === userId);
    if (user?.email) db.outbox.push({ id: uid('out'), to: user.email, subject: input.title, text: input.body, createdAt: note.createdAt, sentAt: null, attempts: 0 });
  }
  // Keep the in-app store bounded.
  if (db.notifications.length > 5000) db.notifications = db.notifications.slice(-4000);
  if (db.outbox.length > 2000) db.outbox = db.outbox.filter((o: any) => !o.sentAt).concat(db.outbox.filter((o: any) => o.sentAt).slice(-500));
}

export const hrAdmins = (db: any): string[] => (db.users || []).filter((u: any) => u.systemRole === 'hr_admin' && !u.deactivated).map((u: any) => u.id);

export function userById(db: any, id?: string | null) {
  if (!id) return undefined;
  const up = String(id).toUpperCase();
  return (db.users || []).find((u: any) => u.id.toUpperCase() === up);
}

/** Relationship-based read access: who may open this appraisal at all. */
export function canViewAppraisal(db: any, viewer: any, appraisal: any): boolean {
  if (!viewer || !appraisal) return false;
  if (viewer.systemRole === 'hr_admin' || viewer.systemRole === 'snr_hod' || viewer.systemRole === 'third_party') return true;
  const id = appraisal.employeeId || appraisal.id;
  if (viewer.id === id) return true;
  if (Array.isArray(appraisal.chain) && appraisal.chain.includes(viewer.id)) return true;
  const appraisee = userById(db, id);
  if (!appraisee) return false;
  if (appraisee.supervisorId && appraisee.supervisorId.toUpperCase() === viewer.id) return true;
  const manager = userById(db, appraisee.supervisorId);
  if (manager?.supervisorId && manager.supervisorId.toUpperCase() === viewer.id) return true; // skip-level
  if (viewer.systemRole === 'hod' && viewer.departmentScope && appraisee.department === viewer.departmentScope) return true;
  return false;
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

/**
 * Field-level redaction applied on every read.
 *  - Blind review: the current reviewer does not see earlier ratings until they submit their own.
 *  - Results hold: the appraisee does not see reviewers' ratings, comments or scores until HR/the cycle releases them.
 */
export function redactAppraisalFor(db: any, viewer: any, appraisal: any) {
  const policy = getPolicy(db);
  const out = clone(appraisal);
  const empId = appraisal.employeeId || appraisal.id;
  const step = Number.isInteger(appraisal.currentStep) ? appraisal.currentStep : 0;

  const stripSteps = (fromStep: number) => {
    for (const key of Object.keys(out.submissions || {})) if (Number(key) >= fromStep) delete out.submissions[key];
    for (const key of Object.keys(out.stageScoreBreakdowns || {})) if (Number(key) >= fromStep) delete out.stageScoreBreakdowns[key];
    const fd = out.formData || {};
    for (const bucket of ['technicalRatings', 'behaviouralRatings', 'kraRatings']) {
      for (const key of Object.keys(fd[bucket] || {})) if (Number(key) >= fromStep) delete fd[bucket][key];
    }
    if (fromStep >= 1) {
      fd.keyAccountabilities = (fd.keyAccountabilities || []).map((r: any) => ({ ...r, reviewerRating: '', score: '' }));
      fd.disciplinaryRecord = ''; fd.disciplinaryDetails = ''; fd.feedbackAndTraining = '';
      fd.justifications = {}; fd.comments = {};
    }
  };

  if (viewer.id === empId && policy.employeeSeesResultsAfterRelease) {
    const released = appraisal.status === 'completed' && ['released', 'acknowledged', 'disputed', 'resolved', 'closed'].includes(appraisal.lifecycle || 'released');
    if (!released) {
      stripSteps(1);
      out.finalScore = null; delete out.scoreBreakdown;
      out.resultsHidden = true;
    }
  } else if (policy.blindReview && step >= 1 && appraisal.status !== 'completed' && viewer.id !== empId &&
             (appraisal.chain?.[step] === viewer.id || appraisal.writerOverride?.[step] === viewer.id)) {
    // Keep structure, hide the employee's own self-assessment values.
    const fd = out.formData || {};
    fd.keyAccountabilities = (fd.keyAccountabilities || []).map((r: any) => ({ ...r, selfAchievement: '' }));
    fd.employeeComments = '';
    if (fd.technicalRatings) delete fd.technicalRatings['0'];
    if (fd.behaviouralRatings) delete fd.behaviouralRatings['0'];
    if (fd.kraRatings) delete fd.kraRatings['0'];
    if (out.submissions) delete out.submissions['0'];
    if (out.stageScoreBreakdowns) delete out.stageScoreBreakdowns['0'];
    out.blindReview = true;
  }
  return out;
}

export function addDays(iso: string, days: number) {
  return new Date(new Date(iso).getTime() + days * 86400_000).toISOString();
}
