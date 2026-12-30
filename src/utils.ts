import { User, RatingScale, AuditLogEntry, AppraisalFormData, Appraisal, SystemRole, Competency, ScoringWeights } from './types';
import { BEHAVIOURAL, RATING_SCALE, STAGE_KEYS, equalSplitWeights } from './data';
import { canWriteAppraisal, getActiveChainWriter, stepRatingKey } from './appraisalEngine';
import { calculateTemplateScore, calculateTemplateStageScore, decisiveStepsFor } from './formTemplate';

export { getActiveChainWriter as getChainActiveWriter, stepRatingKey, canWriteAppraisal } from './appraisalEngine';

export const GOLD = "var(--accent-blue)";
export const ROLE_COLORS: Record<string, string> = {
  employee: "var(--accent-blue)",
  supervisor: "#00C48C",
  hod: "#C8A96E",
  snr_hod: "#F5A623",
  hr_admin: "#888",
  third_party: "#F5A623"
};

export const ROLE_LABELS: Record<string, string> = {
  employee: "Employee",
  supervisor: "Supervisor",
  hod: "HOD",
  snr_hod: "Senior HOD",
  hr_admin: "HR Admin",
  third_party: "Third-Party Reviewer"
};

export function chainStepColumnLabel(step: number): string {
  if (step === 0) return 'Self';
  if (step === 1) return 'Supervisor';
  if (step === 2) return 'Next line';
  return `R${step}`;
}

export function disciplinaryChoice(value?: string): 'yes' | 'no' | '' {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'yes' || raw.startsWith('yes')) return 'yes';
  if (raw === 'no') return 'no';
  return '';
}

export function formatDisciplinaryDisplay(record?: string, details?: string): string {
  const choice = disciplinaryChoice(record);
  if (choice === 'no') return 'No';
  if (choice === 'yes') {
    const extra = String(details || '').trim();
    return extra ? `Yes — ${extra}` : 'Yes';
  }
  const leftover = String(record || '').trim();
  return leftover || '—';
}

export function generateToken(userId: string, role: string) {
  const payload = btoa(JSON.stringify({ userId, role, iat:Date.now(), exp:Date.now()+8*3600000 }));
  return `gpp.${payload}.${btoa(userId+role+Date.now())}`;
}

export function verifyToken(token: string | null) {
  if (!token?.startsWith("gpp.")) return null;
  try {
    let base64 = token.split(".")[1];
    while (base64.length % 4 !== 0) base64 += "=";
    const p = JSON.parse(atob(base64));
    const now = Date.now();
    if (now > p.exp) {
      console.warn("Token expired", { now, exp: p.exp });
      return null;
    }
    return p;
  } catch (err) { 
    console.error("Token verification failed", err);
    return null; 
  }
}

export function getLineManagerForStage(
  targetEmp: User,
  requestedStageKey: string,
  allUsers: User[]
): User | null {
  // Resolve who the Line Manager is for a given appraisee at a given stage
  // Per spec §1: Line Manager is resolved from actual reporting line, not job title
  
  if (requestedStageKey === 'self' || requestedStageKey === 'setup' || requestedStageKey === 'dispute' || requestedStageKey === 'submission') {
    return null; // No Line Manager for these stages
  }

  if (targetEmp.systemRole === 'employee') {
    // Employee has two review stages: supervisor (stage 2) and hod (stage 3)
    if (requestedStageKey === 'supervisor') {
      // Stage 2: Direct supervisor
      if (targetEmp.supervisorId) {
        return allUsers.find(u => u.id === targetEmp.supervisorId) || null;
      }
      return null;
    }
    if (requestedStageKey === 'hod') {
      // Stage 3: HOD (who appraises the supervisor)
      if (targetEmp.hodId) {
        return allUsers.find(u => u.id === targetEmp.hodId) || null;
      }
      // Fallback to department HOD
      return allUsers.find(u => u.systemRole === 'hod' && u.departmentScope === targetEmp.department) || null;
    }
  }

  if (targetEmp.systemRole === 'supervisor') {
    // Supervisor has one review stage: hod (stage 3)
    if (requestedStageKey === 'hod') {
      // Stage 3: HOD (who appraises the supervisor)
      if (targetEmp.hodId) {
        return allUsers.find(u => u.id === targetEmp.hodId) || null;
      }
      // Fallback to department HOD
      return allUsers.find(u => u.systemRole === 'hod' && u.departmentScope === targetEmp.department) || null;
    }
  }

  if (targetEmp.systemRole === 'hod') {
    // HOD has one review stage: snr_hod (stage 3)
    if (requestedStageKey === 'hod') {
      // Stage 3 for HOD is actually SNR HOD review (from their line manager)
      if (targetEmp.supervisorId) {
        return allUsers.find(u => u.id === targetEmp.supervisorId) || null;
      }
      // Fallback to any SNR HOD in the same department
      return allUsers.find(u => u.systemRole === 'snr_hod' || u.systemRole === 'third_party') || null;
    }
  }

  return null;
}

export function isUserLineManagerForStage(
  user: User,
  targetEmp: User,
  requestedStageKey: string,
  allUsers: User[]
): boolean {
  const lineManager = getLineManagerForStage(targetEmp, requestedStageKey, allUsers);
  if (!lineManager) return false;
  return user.id === lineManager.id;
}

export function serverCheckPermission(
  token: string,
  targetEmployeeId: string,
  requestedStageKey: string,
  currentAppraisal: Appraisal | undefined,
  allUsers: User[]
): { allowed: boolean; readOnly?: boolean; reason?: string; user?: User } {
  const payload = verifyToken(token);
  if (!payload) return { allowed: false, reason: "Invalid or expired session. Please sign in again." };
  const user = allUsers.find(u => u.id === payload.userId);
  if (!user) return { allowed: false, reason: "User not found." };

  if (currentAppraisal) {
    if (currentAppraisal.status === 'completed') {
      return { allowed: true, readOnly: true, reason: "Appraisal complete — no further writes are allowed.", user };
    }
    if (canWriteAppraisal(currentAppraisal, user.id)) {
      return { allowed: true, readOnly: false, reason: "Current chain writer", user };
    }
    return { allowed: true, readOnly: true, reason: "Read-only: this user is not the current chain writer.", user };
  }

  return { allowed: true, readOnly: true, reason: "No appraisal chain is available.", user };
}

export function getRating(total: number): RatingScale | undefined {
  return RATING_SCALE.find(r => {
    if (r.score === 5) return total >= 81;
    if (r.score === 4) return total >= 71;
    if (r.score === 3) return total >= 61;
    if (r.score === 2) return total >= 51;
    return true;
  });
}

export function hasSeniorHodForDepartment(currentUser: User | null | undefined, allUsers: User[] = []): boolean {
  if (!currentUser || currentUser.systemRole !== 'hod') return true;
  const departmentScope = currentUser.departmentScope || currentUser.department;
  if (!departmentScope) return true;

  return allUsers.some((user) => {
    if ((user.systemRole !== 'snr_hod' && user.systemRole !== 'third_party') || user.id === currentUser.id) return false;
    const candidateScope = user.departmentScope || user.department;
    return !!candidateScope && candidateScope === departmentScope;
  });
}

export function getHodAccessBlockReason(currentUser: User | null | undefined, allUsers: User[] = []): string {
  if (!currentUser || currentUser.systemRole !== 'hod') {
    return '';
  }
  if (hasSeniorHodForDepartment(currentUser, allUsers)) {
    return '';
  }
  return 'A senior HOD must be assigned to this department before HOD reviews can proceed.';
}

export function getRatingStageKeys(stageSequence?: string[]): string[] {
  const seq = stageSequence && stageSequence.length > 0 ? stageSequence : STAGE_KEYS;
  return seq.filter(key => key !== 'setup' && key !== 'dispute' && key !== 'submission');
}

export function getChainStepStageKey(appraisal: Appraisal | null | undefined): string | null {
  if (!appraisal || !Array.isArray(appraisal.chain) || appraisal.chain.length === 0) return null;
  const step = Number.isInteger(appraisal.currentStep) ? appraisal.currentStep! : 0;
  return stepRatingKey(step);
}

export function getEffectiveStageKey(_currentUser: User | null | undefined, _targetEmployee: User | null | undefined, stageKey: string | null): string | null {
  return stageKey;
}

export function isSelfAppraisalFieldEditable(currentUser: User | null | undefined, targetEmployee: User | null | undefined, _stageKey: string | null): boolean {
  if (!currentUser || !targetEmployee) return false;
  return currentUser.id === targetEmployee.id;
}

export function isFeedbackTrainingEditable(currentUser: User | null | undefined, targetEmployee: User | null | undefined, stageKey: string | null): boolean {
  return isSelfAppraisalFieldEditable(currentUser, targetEmployee, stageKey);
}

export function isDisciplinaryRecordEditable(
  currentUser: User | null | undefined,
  targetEmployee: User | null | undefined,
  _stageKey?: string | null,
  _allUsers?: User[]
): boolean {
  if (!currentUser || !targetEmployee) return false;
  return currentUser.id !== targetEmployee.id;
}

export function getFlatCompetencies(jobRole: any): Competency[] {
  if (!jobRole) return [];
  if (jobRole.sections && Array.isArray(jobRole.sections)) {
    return jobRole.sections.flatMap((s: any) => s.competencies || []);
  }
  if (jobRole.competencies && Array.isArray(jobRole.competencies)) {
    return jobRole.competencies;
  }
  return [];
}

function hasStageRatingInput(appraisal: Appraisal, stage: number): boolean {
  const formData = appraisal.formData || ({} as AppraisalFormData);
  const key = stepRatingKey(stage);
  const stores = [
    formData.kraRatings?.[key],
    formData.technicalRatings?.[key],
    formData.behaviouralRatings?.[key],
  ];
  if (stores.some(store => store && Object.keys(store).length > 0)) return true;
  if (stage !== 0) return false;
  return (formData.keyAccountabilities || []).some(row => row.selfAchievement !== '' && row.selfAchievement != null);
}

/**
 * Select the score stage that should remain visible while a chain advances.
 * A newly active stage is empty immediately after submission, so use the most
 * recent locked stage until the active writer enters a new rating.
 */
export function getScoreStageForView(appraisal: Appraisal | null | undefined): number | undefined {
  if (!appraisal || appraisal.status === 'completed') return undefined;
  const currentStep = Number.isInteger(appraisal.currentStep) ? appraisal.currentStep! : 0;
  if (hasStageRatingInput(appraisal, currentStep)) return currentStep;
  const submitted = Object.keys(appraisal.submissions || {})
    .map(Number)
    .filter(step => Number.isInteger(step) && step >= 0)
    .sort((a, b) => b - a);
  return submitted[0] ?? currentStep;
}

export function computeScores(
  appraisal: Appraisal | AppraisalFormData,
  jobRole: any,
  weights: ScoringWeights,
  overrideStage?: string
): { s1: number; s2: number; s3: number; total: number; rating: RatingScale | undefined; sectionTotals?: Record<string, number> } {
  if ('formTemplate' in appraisal && appraisal.formTemplate) {
    const requestedStep = overrideStage === undefined ? NaN : Number(overrideStage);
    const isLiveRequestedStep = appraisal.status !== 'completed' && Number.isInteger(appraisal.currentStep) && appraisal.currentStep === requestedStep;
    const savedStageScore = appraisal.status !== 'completed' && !isLiveRequestedStep && Number.isInteger(requestedStep) && requestedStep >= 0
      ? appraisal.stageScoreBreakdowns?.[requestedStep]
      : undefined;
    const breakdown = appraisal.status !== 'completed' && Number.isInteger(requestedStep) && requestedStep >= 0
      ? (savedStageScore || calculateTemplateStageScore(appraisal, appraisal.formTemplate, requestedStep))
      : calculateTemplateScore(appraisal, appraisal.formTemplate);
    const totalFor = (type: 'kra' | 'technical' | 'behavioural') => appraisal.formTemplate!.sections
      .filter(section => section.type === type)
      .reduce((sum, section) => sum + Number(breakdown.sectionTotals[section.id] || 0), 0);
    return {
      s1: totalFor('kra'),
      s2: totalFor('technical'),
      s3: totalFor('behavioural'),
      total: breakdown.total,
      rating: breakdown.band ? {
        score: appraisal.formTemplate.performanceBands.indexOf(breakdown.band) + 1,
        range: `${breakdown.band.min}–${breakdown.band.max}`,
        label: breakdown.band.label,
        color: breakdown.band.color,
        colorHex: breakdown.band.color,
      } : getRating(breakdown.total),
      sectionTotals: breakdown.sectionTotals,
    };
  }
  const fd = 'formData' in appraisal ? appraisal.formData : appraisal;
  
  // Use stageSequence if available (new model), otherwise fall back to STAGE_KEYS
  let currentStageKey: string;
  if ('currentStage' in appraisal && 'stageSequence' in appraisal) {
    const seq = (appraisal as Appraisal).stageSequence || STAGE_KEYS;
    currentStageKey = seq[appraisal.currentStage] || 'self';
  } else if ('currentStage' in appraisal) {
    currentStageKey = STAGE_KEYS[appraisal.currentStage] || 'self';
  } else {
    currentStageKey = 'self';
  }
  
  const sk = overrideStage || currentStageKey;

  // BUGFIX: Handle legacy appraisals where ratings might be under 'self' key
  // Fallback to 'self' if current stage has no ratings
  let techRatings = fd.technicalRatings?.[sk] || {};
  let behavRatings = fd.behaviouralRatings?.[sk] || {};
  
  // If current stage is empty, try 'self' for backward compatibility with old appraisals
  if (Object.keys(techRatings).length === 0 && sk !== 'self') {
    techRatings = fd.technicalRatings?.['self'] || {};
  }
  if (Object.keys(behavRatings).length === 0 && sk !== 'self') {
    behavRatings = fd.behaviouralRatings?.['self'] || {};
  }
  
  const kpiRows = fd.keyAccountabilities || [];
  const roleCompetencies = getFlatCompetencies(jobRole);
  const templateBehaviouralIds = 'formTemplate' in appraisal && appraisal.formTemplate
    ? appraisal.formTemplate.sections
      .filter(section => section.visible && section.type === 'behavioural')
      .flatMap(section => section.items.filter(item => item.visible !== false).map(item => item.id))
    : [];

  const resolveItemWeights = (configured: Record<string, number> | undefined, ids: string[]) => {
    const available = ids.filter(Boolean);
    const configuredIds = available.filter(id => configured && Object.prototype.hasOwnProperty.call(configured, id));
    if (configuredIds.length === available.length && configuredIds.length > 0) return configured as Record<string, number>;
    return equalSplitWeights(available);
  };

  const bucketScore = (ratings: Record<string, number>, itemWeights: Record<string, number>) =>
    Object.entries(itemWeights).reduce((sum, [itemId, itemWeight]) => {
      return sum + ((Number(ratings[itemId]) || 0) * (Number(itemWeight) || 0)) / 5;
    }, 0);

  const kpiRatings: Record<string, number> = {};
  for (const row of kpiRows) {
    const stagedStore = fd.kraRatings || {};
    const later = Object.keys(stagedStore)
      .map(Number)
      .filter(step => Number.isInteger(step) && step > 1)
      .sort((a, b) => b - a)
      .map(step => Number(stagedStore[String(step)]?.[row.id]))
      .find(value => value >= 1);
    const staged = later || Number(stagedStore[sk]?.[row.id]) || Number(stagedStore['1']?.[row.id]) || Number(row.reviewerRating) || 0;
    kpiRatings[row.id] = staged >= 1 ? staged : (Number(row.score) || 0) / 20;
  }
  const kpiWeights = resolveItemWeights(weights.itemWeights?.keyAccountabilities, kpiRows.map(row => row.id));
  const techWeights = resolveItemWeights(weights.itemWeights?.technical, roleCompetencies.map(comp => comp.id).length > 0 ? roleCompetencies.map(comp => comp.id) : Object.keys(techRatings));
  const behaviouralIds = templateBehaviouralIds.length > 0
    ? templateBehaviouralIds
    : BEHAVIOURAL.map(comp => comp.id).length > 0 ? BEHAVIOURAL.map(comp => comp.id) : Object.keys(behavRatings);
  const behavWeights = resolveItemWeights(weights.itemWeights?.behavioural, behaviouralIds);

  const s1 = weights.keyAccountabilities > 0 ? bucketScore(kpiRatings, kpiWeights) * (weights.keyAccountabilities / 100) : 0;
  const s2 = bucketScore(techRatings, techWeights) * (weights.technical / 100);
  const s3 = bucketScore(behavRatings, behavWeights) * (weights.behavioural / 100);

  const total = s1 + s2 + s3;
  const withTemplateKra = 'formTemplate' in appraisal && appraisal.formTemplate && decisiveStepsFor(appraisal, appraisal.formTemplate).length === 0
    ? { s1: 0, s2, s3, total: s2 + s3, rating: getRating(s2 + s3) }
    : { s1, s2, s3, total, rating: getRating(total) };
  return withTemplateKra;
}

type KraSelfPreviewRow = {
  id?: string;
  weight?: number;
  selfAchievement?: number | string;
};

/** Display-only self-appraisal KRA preview. Never persist; never call from calculateTemplateScore, PDF, or server. */
export function previewKraSelfScore(
  keyAccountabilities: KraSelfPreviewRow[] | undefined,
  sectionWeight: number,
  itemWeights?: Record<string, number>,
): number {
  const rows = Array.isArray(keyAccountabilities) ? keyAccountabilities : [];
  let dummyS1 = 0;
  for (const row of rows) {
    const itemWeight = Number(row.weight ?? (row.id ? itemWeights?.[row.id] : 0)) || 0;
    const raw = row.selfAchievement;
    const selfPercent = raw === '' || raw == null ? 0 : Number(raw);
    const pct = Number.isFinite(selfPercent) ? selfPercent : 0;
    dummyS1 += Number(sectionWeight || 0) * (itemWeight / 100) * (pct / 100);
  }
  return dummyS1;
}

function hasOfficialKraReviewerRating(appraisal: Appraisal | AppraisalFormData): boolean {
  const fd = 'formData' in appraisal ? appraisal.formData : appraisal;
  const staged = fd?.kraRatings || {};
  for (const [key, ratings] of Object.entries(staged)) {
    const step = Number(key);
    if (!Number.isInteger(step) || step < 1) continue;
    if (ratings && Object.values(ratings).some(value => Number(value) >= 1)) return true;
  }
  return (fd?.keyAccountabilities || []).some(row => Number(row.reviewerRating) >= 1);
}

/** Overlay dummy Section 1 on self-appraisal live totals only. Official scoring is unchanged. */
export function withKraSelfLivePreview<T extends { s1: number; s2: number; s3: number; total: number; rating: ReturnType<typeof getRating> }>(
  liveScores: T,
  appraisal: Appraisal | AppraisalFormData,
  sectionWeight: number,
  itemWeights?: Record<string, number>,
): T {
  const stepNow = 'currentStep' in appraisal && Number.isInteger(appraisal.currentStep) ? appraisal.currentStep! : 0;
  if (stepNow > 0 || hasOfficialKraReviewerRating(appraisal)) return liveScores;
  const fd = 'formData' in appraisal ? appraisal.formData : appraisal;
  const dummyS1 = previewKraSelfScore(fd?.keyAccountabilities, sectionWeight, itemWeights);
  const total = dummyS1 + liveScores.s2 + liveScores.s3;
  return { ...liveScores, s1: dummyS1, total, rating: getRating(total) };
}

export function getStageLabel(stageIndex: number, appraiseeSystemRole: string): string {
  const labels = ["Self-Appraisal", "Self-Appraisal", "Supervisor Review", "HOD Review", "Dispute Window", "Submission"];

  if (stageIndex === 0) return "Self-Appraisal";
  if (stageIndex === 3) {
    if (appraiseeSystemRole === 'hod') return "Senior HOD Review";
    if (appraiseeSystemRole === 'supervisor') return "HOD Review";
    return "HOD Review";
  }
  if (stageIndex === 5) return "Submission";
  return labels[stageIndex] || "Unknown Stage";
}

export function getAppraisalStages(appraiseeSystemRole?: string): number[] {
  // Role-based stage sequences per consolidated spec §2:
  // Employee: Self → Supervisor → HOD → Dispute → Submission
  // Supervisor: Self → HOD → Dispute → Submission
  // HOD: Self → SNR HOD → Dispute → Submission
  // SNR HOD: Self → Dispute → Submission
  switch (appraiseeSystemRole) {
    case 'employee':
      return [0, 1, 2, 3, 4, 5]; // Setup, Self, Supervisor, HOD, Dispute, Submission
    case 'supervisor':
      return [0, 1, 3, 4, 5];    // Setup, Self, HOD, Dispute, Submission (skip Supervisor stage)
    case 'hod':
      return [0, 1, 3, 4, 5];    // Setup, Self, SNR HOD, Dispute, Submission (skip Supervisor, stage 3 is SNR HOD)
    case 'snr_hod':
      return [0, 1, 4, 5];       // Setup, Self, Dispute, Submission (no reviewer stage)
    default:
      return [0, 1, 2, 3, 4, 5]; // Fallback to employee sequence
  }
}

export function getNextAppraisalStage(currentStage: number, appraiseeSystemRole?: string): number {
  const stages = getAppraisalStages(appraiseeSystemRole);
  return stages.find(stage => stage > currentStage) ?? stages[stages.length - 1];
}

export function createLog(action: string, stage: string, actor: string, details: string): AuditLogEntry {
  return {
    id: Math.random().toString(36).slice(2),
    timestamp: new Date().toISOString(),
    action, stage, actor,
    device: navigator.userAgent.includes("Mobile") ? "Mobile" : "Desktop",
    ip: "192.168.1." + (Math.floor(Math.random() * 200) + 10),
    details
  };
}

export function getVisibleEmployees(user: User, allUsers: User[]): User[] {
  switch (user.systemRole) {
    case "employee":
      return allUsers.filter(u => u.id === user.id);
    case "supervisor":
      // Supervisors see themselves + employees assigned to them.
      return allUsers.filter(u => u.id === user.id || u.supervisorId === user.id || (user.directReports || []).includes(u.id));
    case "hod":
      // HODs see themselves + everyone in their department scope, or those assigned to them.
      return allUsers.filter(
        u => u.id === user.id ||
             u.hodId === user.id ||
             (user.departmentScope ? u.department === user.departmentScope : u.department === user.department)
      );
    case "hr_admin":
      return allUsers;
    case "third_party":
      return allUsers;
    default:
      return allUsers.filter(u => u.systemRole === 'employee' || u.id === user.id);
  }
}
