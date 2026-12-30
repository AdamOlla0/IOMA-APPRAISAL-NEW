import { Appraisal, AppraisalFormData, AppraisalSubmission, FormTemplate } from './types';
import { calculateTemplateStageScore, ensureVisibleKraSection, kraRowsFromTemplate } from './formTemplate';

export type ChainUser = {
  id: string;
  systemRole?: string;
  supervisorId?: string;
};

export function emptyAppraisalFormData(): AppraisalFormData {
  return {
    goals: [],
    justifications: {},
    keyAccountabilities: [],
    appraisalPeriod: '',
    disciplinaryRecord: '',
    disciplinaryDetails: '',
    employeeComments: '',
    feedbackAndTraining: '',
    technicalRatings: {},
    behaviouralRatings: {},
    kraRatings: {},
    technicalRemarks: {},
    comments: {},
  };
}

export function requiredChainLength(systemRole?: string): number {
  return systemRole === 'employee' ? 3 : 2;
}

export function stepRatingKey(step: number): string {
  return String(step);
}

export function getActiveChainWriter(appraisal: Pick<Appraisal, 'chain' | 'currentStep' | 'status'> | null | undefined): string | null {
  if (!appraisal || !Array.isArray(appraisal.chain) || appraisal.chain.length === 0) return null;
  if (appraisal.status === 'completed') return null;
  const step = Number.isInteger(appraisal.currentStep) ? appraisal.currentStep! : 0;
  if (step < 0 || step >= appraisal.chain.length) return null;
  return appraisal.chain[step] ?? null;
}

export function canWriteAppraisal(appraisal: Appraisal | null | undefined, userId: string | null | undefined): boolean {
  if (!appraisal || !userId) return false;
  if (appraisal.status === 'completed') return false;
  const step = Number.isInteger(appraisal.currentStep) ? appraisal.currentStep! : 0;
  const override = appraisal.writerOverride?.[step];
  if (override && override === userId) return true;
  return getActiveChainWriter(appraisal) === userId;
}

export type ChainOptions = { allowShortChain?: boolean };

export function buildAppraisalChain(appraisee: ChainUser | null | undefined, users: ChainUser[], options: ChainOptions = {}): { chain: string[]; errors: string[]; warnings?: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!appraisee) return { chain: [], errors: ['Appraisee not found'] };

  const findUser = (id: string | undefined) => {
    if (!id) return undefined;
    const upper = id.toUpperCase();
    return users.find(u => u.id.toUpperCase() === upper);
  };

  const chain: string[] = [appraisee.id];

  const directManager = findUser(appraisee.supervisorId);
  if (!appraisee.supervisorId) {
    errors.push(`Missing direct manager for ${appraisee.id}`);
    return { chain: [], errors };
  }
  if (!directManager) {
    errors.push(`Direct manager ${appraisee.supervisorId.toUpperCase()} could not be resolved for ${appraisee.id}`);
    return { chain: [], errors };
  }
  chain.push(directManager.id);

  if (appraisee.systemRole === 'employee') {
    if (!directManager.supervisorId) {
      if (!options.allowShortChain) {
        errors.push(`Missing manager above ${directManager.id} for employee ${appraisee.id}`);
        return { chain: [], errors };
      }
      warnings.push(`${directManager.id} has no manager above; ${appraisee.id} will be reviewed by ${directManager.id} only (short chain).`);
    } else {
      const managerOfManager = findUser(directManager.supervisorId);
      if (!managerOfManager) {
        errors.push(`Manager above ${directManager.id} (${directManager.supervisorId.toUpperCase()}) could not be resolved for employee ${appraisee.id}`);
        return { chain: [], errors };
      }
      chain.push(managerOfManager.id);
    }
  }

  // Guard against loops (A manages B manages A) and self-review.
  if (new Set(chain.map(id => id.toUpperCase())).size !== chain.length) {
    errors.push(`Reporting line for ${appraisee.id} contains a loop or self-review (${chain.join(' > ')})`);
    return { chain: [], errors };
  }

  const expected = requiredChainLength(appraisee.systemRole);
  if (chain.length !== expected && !(options.allowShortChain && appraisee.systemRole === 'employee' && chain.length === 2)) {
    errors.push(`Chain for ${appraisee.id} has ${chain.length} position(s); role ${appraisee.systemRole || 'unknown'} requires ${expected}`);
    return { chain: [], errors };
  }

  return { chain, errors, warnings };
}

export function createAppraisalRecord(appraisee: ChainUser, users: ChainUser[], extras: Record<string, unknown> = {}, options: ChainOptions = {}): { appraisal?: Appraisal; errors: string[]; warnings?: string[] } {
  const { chain, errors, warnings } = buildAppraisalChain(appraisee, users, options);
  if (errors.length > 0) return { errors };

  const createdAt = new Date().toISOString();
  const formData = emptyAppraisalFormData();
  const template = (extras as Partial<Appraisal>).formTemplate
    ? ensureVisibleKraSection((extras as Partial<Appraisal>).formTemplate as FormTemplate)
    : undefined;
  formData.keyAccountabilities = kraRowsFromTemplate(template);

  const appraisal: Appraisal = {
    id: appraisee.id,
    employeeId: appraisee.id,
    appraiseeId: appraisee.id,
    createdAt,
    updatedAt: createdAt,
    chain,
    currentStep: 0,
    submissions: {},
    status: 'in_progress',
    currentStage: 0,
    lockedStages: [],
    conflictCleared: {},
    auditLog: [],
    influenceOverrides: [],
    flagged: null,
    finalScore: null,
    sla: { 0: { stageEntryTime: createdAt, isStalled: false, warningSent: false } },
    rev: 1,
    chainVersion: 1,
    chainChanges: [],
    lifecycle: 'in_review',
    revisions: [],
    ...extras,
    ...(template ? { formTemplate: template } : {}),
    formData,
  };

  return { appraisal, errors: [], warnings };
}

export function isSelfAppraisalWriter(appraisal: Appraisal | null | undefined, userId: string | null | undefined): boolean {
  if (!appraisal || !userId) return false;
  return canWriteAppraisal(appraisal, userId) && (appraisal.currentStep || 0) === 0 && appraisal.chain?.[0] === userId;
}

export function isDirectManagerWriter(appraisal: Appraisal | null | undefined, userId: string | null | undefined): boolean {
  if (!appraisal || !userId) return false;
  return canWriteAppraisal(appraisal, userId) && (appraisal.currentStep || 0) === 1 && appraisal.chain?.[1] === userId;
}

function persistKraReviewerRatings(formData: AppraisalFormData, stepKey?: string): AppraisalFormData {
  const ratings = {
    ...(formData.kraRatings?.['1'] || {}),
    ...(stepKey ? (formData.kraRatings?.[stepKey] || {}) : {}),
  };
  const rows = formData.keyAccountabilities || [];
  if (rows.length === 0) return formData;
  return {
    ...formData,
    keyAccountabilities: rows.map(row => {
      const rating = Number(ratings[row.id]) || Number(row.reviewerRating) || 0;
      return rating >= 1 ? { ...row, reviewerRating: rating } : row;
    }),
  };
}

/**
 * Earlier steps are immutable once submitted. A client may resend the whole
 * formData object; anything belonging to a locked step is restored from the
 * stored submission so ratings of earlier reviewers cannot be rewritten.
 */
export function restoreLockedSteps(appraisal: Appraisal, formData: AppraisalFormData): AppraisalFormData {
  const next: any = { ...formData };
  const current = Number.isInteger(appraisal.currentStep) ? appraisal.currentStep! : 0;
  const subs: any = appraisal.submissions || {};
  for (const key of ['technicalRatings', 'behaviouralRatings', 'kraRatings'] as const) {
    next[key] = { ...(next[key] || {}) };
  }
  for (let step = 0; step < current; step++) {
    const sub = subs[step] || subs[String(step)];
    if (!sub?.data) continue;
    const k = String(step);
    next.technicalRatings[k] = sub.data.technicalRatings || {};
    next.behaviouralRatings[k] = sub.data.behaviouralRatings || {};
    const stored = sub.data.kraRatings?.[k];
    if (stored) next.kraRatings[k] = stored; else delete next.kraRatings[k];
    if (sub.data.sectionResponses && step === 0) next.sectionResponses = { ...(next.sectionResponses || {}), ...sub.data.sectionResponses };
  }
  const selfSub = subs[0] || subs['0'];
  if (current > 0 && selfSub?.data?.keyAccountabilities) {
    const selfRows: any[] = selfSub.data.keyAccountabilities;
    next.keyAccountabilities = (next.keyAccountabilities || []).map((row: any) => {
      const locked = selfRows.find(entry => entry.id === row.id);
      return locked ? { ...row, selfAchievement: locked.selfAchievement } : row;
    });
  }
  return next;
}

function applyRestrictedFields(appraisal: Appraisal, userId: string, formData: AppraisalFormData): AppraisalFormData {
  const next = persistKraReviewerRatings(restoreLockedSteps(appraisal, { ...formData }), stepRatingKey(Number.isInteger(appraisal.currentStep) ? appraisal.currentStep! : 0));
  if (!isSelfAppraisalWriter(appraisal, userId)) {
    next.employeeComments = appraisal.formData?.employeeComments || '';
  }
  if (!isDirectManagerWriter(appraisal, userId)) {
    next.disciplinaryRecord = appraisal.formData?.disciplinaryRecord || '';
    next.disciplinaryDetails = appraisal.formData?.disciplinaryDetails || '';
    next.feedbackAndTraining = appraisal.formData?.feedbackAndTraining || '';
  }
  return next;
}

export function applyDraft(appraisal: Appraisal, userId: string, formData: AppraisalFormData): { ok: true; appraisal: Appraisal } | { ok: false; error: string } {
  if (appraisal.status === 'completed') return { ok: false, error: 'Appraisal is completed. No further writes are allowed.' };
  if (!canWriteAppraisal(appraisal, userId)) return { ok: false, error: 'Only the current chain writer can edit this appraisal.' };
  const restricted = applyRestrictedFields(appraisal, userId, formData);
  return {
    ok: true,
    appraisal: {
      ...appraisal,
      formData: restricted,
    },
  };
}

export function submitCurrentStep(appraisal: Appraisal, userId: string, formData: AppraisalFormData, submittedAt = new Date().toISOString()): { ok: true; appraisal: Appraisal } | { ok: false; error: string } {
  if (appraisal.status === 'completed') return { ok: false, error: 'Appraisal is completed. No further writes are allowed.' };
  if (!canWriteAppraisal(appraisal, userId)) return { ok: false, error: 'Only the current chain writer can submit this step.' };

  const step = Number.isInteger(appraisal.currentStep) ? appraisal.currentStep! : 0;
  const submissions = { ...(appraisal.submissions || {}) };
  if (submissions[step] || submissions[String(step) as any]) {
    return { ok: false, error: `Step ${step} is already submitted and locked.` };
  }

  const restricted = applyRestrictedFields(appraisal, userId, formData);
  const key = stepRatingKey(step);
  const entry: AppraisalSubmission = {
    submittedBy: userId,
    submittedAt,
    data: {
      ...restricted,
      technicalRatings: restricted.technicalRatings?.[key] || {},
      behaviouralRatings: restricted.behaviouralRatings?.[key] || {},
    },
  };
  submissions[step] = entry;

  const nextStep = step + 1;
  const completed = nextStep >= (appraisal.chain || []).length;
  const nextAppraisal: Appraisal = {
    ...appraisal,
    formData: restricted,
    submissions,
    currentStep: nextStep,
    status: completed ? 'completed' : 'in_progress',
    currentStage: nextStep,
    lockedStages: [...new Set([...(appraisal.lockedStages || []), step])],
    flagged: appraisal.flagged === 'STALLED' || appraisal.flagged === 'CHAIN_BROKEN' ? null : appraisal.flagged,
    sla: completed
      ? { ...(appraisal.sla || {}) }
      : { ...(appraisal.sla || {}), [nextStep]: { stageEntryTime: submittedAt, isStalled: false, warningSent: false } },
    completedAt: completed ? submittedAt : appraisal.completedAt,
  };

  // Capture the submitted stage before the active step advances. This keeps a
  // locked score available while the next reviewer is still completing their
  // empty stage, and gives the server a durable audit of each stage result.
  if (nextAppraisal.formTemplate) {
    const stageScore = calculateTemplateStageScore(nextAppraisal, nextAppraisal.formTemplate, step);
    entry.stageScore = stageScore;
    nextAppraisal.stageScoreBreakdowns = {
      ...(appraisal.stageScoreBreakdowns || {}),
      [step]: stageScore,
    };
    nextAppraisal.submissions = submissions;
  }

  return {
    ok: true,
    appraisal: nextAppraisal,
  };
}

export function submittedSteps(appraisal: Appraisal | null | undefined): number[] {
  if (!appraisal?.submissions) return [];
  return Object.keys(appraisal.submissions)
    .map(key => Number(key))
    .filter(n => Number.isInteger(n))
    .sort((a, b) => a - b);
}

export function ratingsFromStep(appraisal: Appraisal, step: number): { technical: Record<string, number>; behavioural: Record<string, number> } {
  const key = stepRatingKey(step);
  const submission = appraisal.submissions?.[step] || (appraisal.submissions as any)?.[String(step)];
  const data = submission?.data;
  if (data) {
    return {
      technical: flattenRatings(data.technicalRatings, key),
      behavioural: flattenRatings(data.behaviouralRatings, key),
    };
  }
  return {
    technical: flattenRatings(appraisal.formData.technicalRatings, key),
    behavioural: flattenRatings(appraisal.formData.behaviouralRatings, key),
  };
}

function flattenRatings(store: any, key: string): Record<string, number> {
  if (!store || typeof store !== 'object') return {};
  const nested = store[key];
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    const values = Object.values(nested);
    if (values.length === 0 || values.every(v => typeof v === 'number')) return nested as Record<string, number>;
  }
  const values = Object.values(store);
  if (values.length > 0 && values.every(v => typeof v === 'number')) return store as Record<string, number>;
  return {};
}
