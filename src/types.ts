export type SystemRole = 'employee' | 'supervisor' | 'hod' | 'snr_hod' | 'third_party' | 'hr_admin';

export interface User {
  id: string;
  name: string;
  systemRole: SystemRole;
  department: string;
  jobRole: string | null;
  supervisorId?: string;
  hodId?: string;
  directReports?: string[];
  departmentScope?: string;
  email?: string;
  phone?: string;
  deactivated?: boolean;
  deactivatedAt?: string;
}

export interface Competency {
  id: string;
  name: string;
  desc: string;
  hints?: Record<number, string>; // optional per-rating hints (1-5)
}

export interface BehaviouralCompetency {
  id: string;
  name: string;
  def: string;
}

export interface RatingScale {
  score: number;
  range: string;
  label: string;
  color: string;
  colorHex: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  action: string;
  stage: string;
  actor: string;
  device: string;
  ip: string;
  details: string;
  snapshot?: any; // JSONB snapshot of action context
}

export interface JobRole {
  label: string;
  department: string;
  sections: QuestionnaireSection[];
}

export interface KeyAccountabilityRow {
  id: string;
  name: string;       // KRA name
  kpi?: string;       // Key Performance Indicator text
  target: number;     // Always 100 per the form standard
  score: number | string;
  weight?: number;
  selfAchievement?: number | string;
  reviewerRating?: number | string;
}

export interface AppraisalFormData {
  goals?: { text: string; agreed: boolean }[];
  /** Dynamic KPI rows replacing the old fixed Jan-Dec grid */
  keyAccountabilities: KeyAccountabilityRow[];
  /** Legacy field — kept for backward compat only; new appraisals use keyAccountabilities */
  monthlyScores?: Record<string, number | string>;
  appraisalPeriod?: string;          // e.g. "January – December 2026"
  disciplinaryRecord?: string;       // 'yes' | 'no' — completed by line manager
  disciplinaryDetails?: string;      // Required when disciplinaryRecord is yes
  employeeComments?: string;         // Employee during self-appraisal
  feedbackAndTraining?: string;      // Direct next-line manager
  technicalRatings: Record<string, Record<string, number>>;
  behaviouralRatings: Record<string, Record<string, number>>;
  kraRatings?: Record<string, Record<string, number>>;
  technicalRemarks?: Record<string, string>;
  sectionResponses?: Record<string, Record<string, number | string>>;
  comments: Record<string, string>;
  justifications: Record<string, string>;
  devPlan?: {
    trainingRecommended?: string[];
    promotionPotential?: boolean;
    pipFlag?: boolean;
    nextSteps?: string;
  };
}

export type StageKey = 'setup' | 'self' | 'supervisor' | 'hod' | 'dispute' | 'submission';

export interface SLAMetadata {
  stageEntryTime: string;
  lastReminderSent?: string;
  isStalled: boolean;
  warningSent: boolean;
}

export interface ScoringWeights {
  id: string;                                          // "default", a JOB_ROLES key, or a questionnaire id
  keyAccountabilities: number;                         // 0–100, % of total score
  technical: number;                                   // 0–100
  behavioural: number;                                 // 0–100
  itemWeights: {
    keyAccountabilities: Record<string, number>;
    technical: Record<string, number>;
    behavioural: Record<string, number>;
  };
  version: number;                                     // increments on every save
  updatedAt: string;                                   // ISO timestamp
  updatedBy: string;                                   // HR Admin user id
}

export type FormTemplateStatus = 'draft' | 'published' | 'archived';
export type FormSectionType = 'kra' | 'technical' | 'behavioural' | 'narrative';
export type DecisiveRatingSource = 'direct_supervisor' | 'last_reviewer' | 'average_reviewers';

export interface TemplateRatingScale {
  min: number;
  max: number;
  labels: Record<number, string>;
  /** Optional behavioural anchors per level, shown beside the rating control. */
  descriptors?: Record<number, string>;
  /**
   * 'ratio' (legacy V1): score = rating / max.  3/5 = 60%.
   * 'min_max': score = (rating - min) / (max - min).  3/5 = 50%.
   * Defaults to 'ratio' so existing results never change silently.
   */
  normalization?: 'ratio' | 'min_max';
}

export interface PerformanceBand {
  id: string;
  label: string;
  min: number;
  max: number;
  color: string;
}

export interface FormTemplateItem {
  id: string;
  label: string;
  description?: string;
  helpText?: string;
  weight: number; // Percentage inside its scored section
  required: boolean;
  visible: boolean;
  selfInput: 'rating' | 'percentage' | 'text' | 'none';
  reviewerInput: 'rating' | 'percentage' | 'text' | 'none';
  /** Allow reviewers to mark the item Not Applicable (rating = -1). Weights re-normalise. */
  allowNA?: boolean;
  /** True for the neutral KRA row inserted when a form has no KRAs yet. Must be replaced before publishing. */
  placeholder?: boolean;
}

export interface FormTemplateSection {
  id: string;
  title: string;
  description?: string;
  type: FormSectionType;
  weight: number; // Percentage of the overall appraisal
  required: boolean;
  visible: boolean;
  items: FormTemplateItem[];
}

export interface PDFReportSettings {
  title: string;
  orientation: 'portrait' | 'landscape';
  includeGoals: boolean;
  includeKra: boolean;
  includeTechnical: boolean;
  includeBehavioural: boolean;
  includeNarrative: boolean;
  includeComments: boolean;
  includeReviewerColumns: boolean;
  includeScoreBreakdown: boolean;
  includeAuditTrail: boolean;
  includeSignatures: boolean;
  footerText: string;
}

export interface FormTemplate {
  id: string;
  name: string;
  department: string;
  appliesTo: string[];
  status: FormTemplateStatus;
  version: number;
  decisiveRatingSource: DecisiveRatingSource;
  ratingScale: TemplateRatingScale;
  performanceBands: PerformanceBand[];
  sections: FormTemplateSection[];
  pdfReport?: PDFReportSettings;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  publishedAt?: string;
}

export interface ItemScoreBreakdown {
  sectionId: string;
  itemId: string;
  rating: number;
  itemWeight: number;
  contribution: number;
}

export interface ScoreBreakdown {
  formulaVersion: 'normalized-v1';
  templateId: string;
  templateVersion: number;
  decisiveSteps: number[];
  sectionTotals: Record<string, number>;
  /** Which chain steps' ratings were counted for each section (explains the decisive-rating rule). */
  sectionSources?: Record<string, number[]>;
  /** Items excluded because they were marked Not Applicable. */
  notApplicable?: string[];
  itemContributions: ItemScoreBreakdown[];
  total: number;
  band?: PerformanceBand;
}

export interface InfluenceOverride {
  id: string;
  influencerId: string;
  influencerName: string;
  targetStage: StageKey;
  action: 'bypass_lock' | 'force_reopen' | 'reassign_role';
  timestamp: string;
  reason: string;
}

export interface QuestionnaireSection {
  id: string;
  title: string;
  competencies: Competency[];
}

export interface DraftQuestionnaire {
  id: string;
  name: string;
  sourceFile: string;
  createdAt: string;
  status: 'draft' | 'converted' | 'active';
  sections: QuestionnaireSection[];
}

export interface AppraisalSubmission {
  submittedBy: string;
  submittedAt: string;
  data: Record<string, any>;
  /** Immutable score captured when this stage was submitted. */
  stageScore?: ScoreBreakdown;
}

export interface Appraisal {
  id: string;
  employeeId: string;
  appraiseeId?: string;
  /** ISO timestamp for when this appraisal cycle was created. */
  createdAt?: string;
  /** ISO timestamp for the most recent draft or submission save. */
  updatedAt?: string;
  chain?: string[];
  currentStep?: number;
  submissions?: Record<number, AppraisalSubmission>;
  status?: 'in_progress' | 'completed';
  stageSequence?: string[]; // Legacy compatibility only
  currentStage: number; // Legacy compatibility only
  lockedStages: number[];
  conflictCleared: Record<string, boolean>;
  formData: AppraisalFormData;
  auditLog: AuditLogEntry[];
  influenceOverrides: InfluenceOverride[];
  flagged: string | null;
  finalScore: number | null;
  scoreBreakdown?: ScoreBreakdown;
  /** Immutable score snapshots keyed by the chain step that produced them. */
  stageScoreBreakdowns?: Record<number, ScoreBreakdown>;
  sla: Record<number, SLAMetadata>;
  scoringWeights?: ScoringWeights; // snapshot of weights at cycle creation
  formTemplate?: FormTemplate; // immutable published template snapshot
  formTemplateId?: string;
  formTemplateVersion?: number;
  disputeNotes?: string;
  disputeStatus?: 'none' | 'pending' | 'resolved';
  disputedStage?: number; // which stage (0-4) is being disputed; set when dispute is filed
  // ---- V2 server-side lifecycle ----
  rev?: number;                                   // optimistic-concurrency revision
  cycleId?: string;
  chainVersion?: number;
  chainChanges?: ChainChange[];
  writerOverride?: Record<number, string>;        // step -> user allowed to write on behalf (audited)
  lifecycle?: AppraisalLifecycle;
  completedAt?: string;
  releasedAt?: string;
  conflict?: { step?: number; declaredBy: string; declaredAt: string; hasConflict: boolean; note?: string }[];
  blindReview?: boolean;                          // read-time flag set by the server when self-assessment is hidden
  resultsHidden?: boolean;                        // read-time flag set while an employee may not yet see reviewer ratings
  nudges?: { at: string; by: string }[];
  acknowledgement?: Acknowledgement;
  dispute?: DisputeRecord;
  revisions?: AppraisalRevision[];                // prior versions kept when ratings change after submission
}

export type AppraisalLifecycle = 'in_review' | 'held' | 'released' | 'acknowledged' | 'disputed' | 'resolved' | 'closed';

export interface ChainChange {
  id: string;
  at: string;
  by: string;
  reason: string;
  type: 'reassign' | 'auto_rebuild' | 'delegate' | 'reopen';
  fromChain: string[];
  toChain: string[];
  step?: number;
}

export interface Acknowledgement {
  by: string;
  at: string;
  response: 'agree' | 'agree_with_comments' | 'disagree';
  comments?: string;
}

export interface DisputeRecord {
  id: string;
  filedBy: string;
  filedAt: string;
  windowEndsAt: string;
  items: string[];                                // item ids or section ids being disputed
  reason: string;
  status: 'pending' | 'resolved';
  adjudicator?: string;
  outcome?: 'upheld' | 'partly_upheld' | 'rejected';
  resolution?: string;
  resolvedAt?: string;
  scoreBefore?: number | null;
  scoreAfter?: number | null;
}

export interface AppraisalRevision {
  id: string;
  at: string;
  by: string;
  reason: string;
  kind: 'reopen' | 'dispute_adjustment' | 'restart';
  snapshot: { submissions: any; finalScore: number | null; scoreBreakdown?: any; currentStep?: number; status?: string };
}

export interface OrgPolicy {
  stageDueDays: number;               // days a writer has per step
  reminderDaysBeforeDue: number;
  escalateAfterOverdueDays: number;   // notify manager/HR
  disputeWindowDays: number;
  holdResults: boolean;               // HR must release results to employees
  blindReview: boolean;               // reviewers cannot see earlier ratings until they submit
  requireJustificationAtExtremes: boolean;
  allowShortChain: boolean;           // employee whose manager has no manager above is reviewed by the manager only
  passwordMinLength: number;
  sessionHours: number;
}

export type Terminology = Record<string, string>;
