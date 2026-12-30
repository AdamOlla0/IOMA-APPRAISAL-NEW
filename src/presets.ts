import { DEFAULT_PDF_REPORT_SETTINGS } from './formTemplate';
import type { FormTemplate, FormTemplateItem, FormTemplateSection, PerformanceBand } from './types';

/**
 * Industry presets. They are starting points only: choosing one creates an editable draft template
 * for the organisation. No organisation-specific content lives in application code.
 */
export interface FormPreset {
  id: string;
  name: string;
  archetype: string;
  description: string;
  cadence: string;
  suggestedWorkflow: string;
  build: (now: string, actor: string) => FormTemplate;
}

type Def = { label: string; description?: string; weight?: number; allowNA?: boolean };

const band = (id: string, label: string, min: number, max: number, color: string): PerformanceBand => ({ id, label, min, max, color });

function items(defs: Def[], kind: 'kra' | 'rating', allowNA = false): FormTemplateItem[] {
  const given = defs.reduce((sum, d) => sum + (d.weight ?? 0), 0);
  const unspecified = defs.filter(d => d.weight === undefined).length;
  const share = unspecified ? Math.max(0, (100 - given) / unspecified) : 0;
  return defs.map((d, i) => ({
    id: `${kind}-${i + 1}`,
    label: d.label,
    description: d.description || '',
    helpText: '',
    weight: d.weight ?? share,
    required: true,
    visible: true,
    selfInput: kind === 'kra' ? 'percentage' : 'rating',
    reviewerInput: 'rating',
    allowNA: allowNA || d.allowNA || undefined,
  }));
}

function section(id: string, title: string, type: FormTemplateSection['type'], weight: number, list: FormTemplateItem[], description = ''): FormTemplateSection {
  return { id, title, description, type, weight, required: true, visible: true, items: list };
}

function make(
  id: string, name: string, dept: string, now: string, actor: string,
  scale: { min: number; max: number; labels: Record<number, string>; descriptors?: Record<number, string> },
  bands: PerformanceBand[], sections: FormTemplateSection[], decisive: FormTemplate['decisiveRatingSource'] = 'direct_supervisor',
): FormTemplate {
  return {
    id, name, department: dept, appliesTo: [id], status: 'draft', version: 1, decisiveRatingSource: decisive,
    ratingScale: { ...scale, normalization: 'min_max' }, performanceBands: bands,
    pdfReport: { ...DEFAULT_PDF_REPORT_SETTINGS }, sections, createdAt: now, updatedAt: now, updatedBy: actor,
  };
}

const FIVE = { min: 1, max: 5, labels: { 1: 'Unsatisfactory', 2: 'Needs improvement', 3: 'Meets expectations', 4: 'Exceeds expectations', 5: 'Outstanding' } };
const FIVE_BANDS = [
  band('low', 'Unsatisfactory', 0, 20, '#E74C3C'), band('dev', 'Needs improvement', 20, 45, '#FF6B35'),
  band('meets', 'Meets expectations', 45, 70, '#F5A623'), band('exceeds', 'Exceeds expectations', 70, 90, '#4EA8DE'), band('outstanding', 'Outstanding', 90, 100, '#00C48C'),
];

export const FORM_PRESETS: FormPreset[] = [
  {
    id: 'preset-corporate-annual', name: 'Corporate annual review', archetype: 'Corporate and financial services',
    description: 'Weighted KRAs plus technical and behavioural competencies, manager then head-of-department sign-off, calibration and result release.',
    cadence: 'Annual (optional mid-year check-in)', suggestedWorkflow: 'Self > Manager > Head of department > Calibration > Release > Acknowledgement',
    build: (now, actor) => make('corporate-annual', 'Corporate Annual Review', 'Organization-wide', now, actor, FIVE, FIVE_BANDS, [
      section('keyAccountabilities', 'Key Result Areas', 'kra', 50, items([
        { label: 'Delivery against annual targets', weight: 40 }, { label: 'Quality and accuracy of output', weight: 25 },
        { label: 'Customer or stakeholder outcomes', weight: 20 }, { label: 'Cost, risk and compliance', weight: 15 }], 'kra')),
      section('technical', 'Functional competencies', 'technical', 20, items([
        { label: 'Job knowledge', allowNA: false }, { label: 'Planning and prioritisation' }, { label: 'Use of systems and data' }, { label: 'Process and policy adherence' }], 'rating')),
      section('behavioural', 'Core behaviours', 'behavioural', 30, items([
        { label: 'Integrity and accountability' }, { label: 'Teamwork and collaboration' }, { label: 'Communication' }, { label: 'Initiative and problem solving' }, { label: 'Leadership and development of others', allowNA: true }], 'rating')),
    ]),
  },
  {
    id: 'preset-ngo-workplan', name: 'NGO work plan and competencies', archetype: 'International organisations and NGOs',
    description: 'SMART objectives agreed at the start, competency ratings on a four-level descriptive scale, first and second supervisor.',
    cadence: 'Annual with mid-year review', suggestedWorkflow: 'Objectives > Mid-year > Self > First supervisor > Second supervisor > Acknowledgement and rebuttal',
    build: (now, actor) => make('ngo-workplan', 'Work Plan and Competency Review', 'Organization-wide', now, actor,
      { min: 1, max: 4, labels: { 1: 'Does not meet expectations', 2: 'Partially meets expectations', 3: 'Fully meets expectations', 4: 'Outstanding' } },
      [band('dnm', 'Does not meet expectations', 0, 25, '#E74C3C'), band('pm', 'Partially meets expectations', 25, 55, '#F5A623'), band('fm', 'Fully meets expectations', 55, 90, '#4EA8DE'), band('out', 'Outstanding', 90, 100, '#00C48C')],
      [
        section('keyAccountabilities', 'Work plan objectives', 'kra', 40, items([{ label: 'Objective 1 (SMART)', weight: 35 }, { label: 'Objective 2 (SMART)', weight: 35 }, { label: 'Objective 3 (SMART)', weight: 30 }], 'kra')),
        section('technical', 'Technical and programme skills', 'technical', 20, items([{ label: 'Programme or project management' }, { label: 'Reporting and documentation' }, { label: 'Donor and compliance requirements' }], 'rating')),
        section('behavioural', 'Organisational competencies', 'behavioural', 40, items([{ label: 'Accountability' }, { label: 'Respect for diversity and inclusion' }, { label: 'Teamwork' }, { label: 'Communication' }, { label: 'Learning and knowledge sharing' }, { label: 'Managing performance and developing others', allowNA: true }], 'rating')),
      ], 'last_reviewer'),
  },
  {
    id: 'preset-public-service', name: 'Public service annual performance report', archetype: 'Public service',
    description: 'Reporting officer and countersigning officer, grade-level criteria, strict timelines and long retention.',
    cadence: 'Annual', suggestedWorkflow: 'Self > Reporting officer > Countersigning officer > Release > Rebuttal',
    build: (now, actor) => make('public-service-apr', 'Annual Performance Report', 'Organization-wide', now, actor, FIVE,
      [band('u', 'Unsatisfactory', 0, 20, '#E74C3C'), band('b', 'Below average', 20, 45, '#FF6B35'), band('s', 'Satisfactory', 45, 65, '#F5A623'), band('g', 'Good', 65, 85, '#4EA8DE'), band('e', 'Excellent', 85, 100, '#00C48C')],
      [
        section('keyAccountabilities', 'Targets for the year', 'kra', 40, items([{ label: 'Target 1' }, { label: 'Target 2' }, { label: 'Target 3' }, { label: 'Target 4' }], 'kra')),
        section('technical', 'Job performance', 'technical', 30, items([{ label: 'Knowledge of regulations and procedures' }, { label: 'Quality of work' }, { label: 'Output and timeliness' }, { label: 'Record keeping' }], 'rating')),
        section('behavioural', 'Personal qualities', 'behavioural', 30, items([{ label: 'Integrity and ethics' }, { label: 'Discipline and punctuality' }, { label: 'Public relations and courtesy' }, { label: 'Initiative' }, { label: 'Supervision of subordinates', allowNA: true }], 'rating')),
      ], 'last_reviewer'),
  },
  {
    id: 'preset-school-teaching', name: 'Teaching staff review', archetype: 'Education',
    description: 'Learner outcomes, a teaching-practice rubric from classroom observation, and professional conduct.',
    cadence: 'Academic year (observations each term)', suggestedWorkflow: 'Self > Observer(s) > Head of school > Release',
    build: (now, actor) => make('school-teaching', 'Teaching Staff Review', 'Academic', now, actor,
      { min: 1, max: 4, labels: { 1: 'Inadequate', 2: 'Developing', 3: 'Proficient', 4: 'Exemplary' } },
      [band('i', 'Inadequate', 0, 25, '#E74C3C'), band('d', 'Developing', 25, 55, '#F5A623'), band('p', 'Proficient', 55, 90, '#4EA8DE'), band('x', 'Exemplary', 90, 100, '#00C48C')],
      [
        section('keyAccountabilities', 'Learner outcomes and results', 'kra', 30, items([{ label: 'Learner attainment and progress', weight: 50 }, { label: 'Attendance and engagement', weight: 25 }, { label: 'Contribution to school priorities', weight: 25 }], 'kra')),
        section('technical', 'Teaching practice (observation rubric)', 'technical', 45, items([{ label: 'Lesson planning and preparation' }, { label: 'Delivery and explanation' }, { label: 'Classroom management' }, { label: 'Assessment and feedback' }, { label: 'Differentiation and inclusion' }], 'rating')),
        section('behavioural', 'Professional conduct', 'behavioural', 25, items([{ label: 'Collaboration with colleagues' }, { label: 'Communication with parents and learners' }, { label: 'Professional development' }], 'rating')),
      ], 'average_reviewers'),
  },
  {
    id: 'preset-retail-probation', name: 'Frontline probation and confirmation', archetype: 'Retail, hospitality, manufacturing, logistics',
    description: 'Ten quick items on a three-level scale for supervisors on shared devices. Built for 3 and 6 month confirmations.',
    cadence: 'Probation (3 and 6 months) and annual', suggestedWorkflow: 'Supervisor with employee > Manager confirmation',
    build: (now, actor) => make('frontline-probation', 'Probation and Confirmation Review', 'Operations', now, actor,
      { min: 1, max: 3, labels: { 1: 'Below standard', 2: 'Meets standard', 3: 'Exceeds standard' } },
      [band('b', 'Below standard', 0, 40, '#E74C3C'), band('m', 'Meets standard', 40, 85, '#F5A623'), band('e', 'Exceeds standard', 85, 100, '#00C48C')],
      [
        section('keyAccountabilities', 'Targets and attendance', 'kra', 30, items([{ label: 'Output or sales against target', weight: 50 }, { label: 'Attendance and punctuality', weight: 30 }, { label: 'Quality, safety or stock accuracy', weight: 20 }], 'kra')),
        section('technical', 'Job skills', 'technical', 40, items([{ label: 'Follows work procedures' }, { label: 'Safety and hygiene practice' }, { label: 'Uses equipment correctly' }, { label: 'Learns new tasks quickly' }], 'rating')),
        section('behavioural', 'Attitude at work', 'behavioural', 30, items([{ label: 'Works well with the team' }, { label: 'Customer or colleague courtesy' }, { label: 'Honesty and reliability' }], 'rating')),
      ]),
  },
  {
    id: 'preset-startup-quarterly', name: 'Quarterly goals check-in', archetype: 'Technology, startups and agencies',
    description: 'Lightweight objectives-and-values review for fast teams. Two scored sections, short narrative.',
    cadence: 'Quarterly', suggestedWorkflow: 'Self > Manager',
    build: (now, actor) => make('startup-quarterly', 'Quarterly Check-in', 'Organization-wide', now, actor, FIVE, FIVE_BANDS, [
      section('keyAccountabilities', 'Objectives and key results', 'kra', 60, items([{ label: 'Objective 1', weight: 40 }, { label: 'Objective 2', weight: 35 }, { label: 'Objective 3', weight: 25 }], 'kra')),
      section('behavioural', 'How you work', 'behavioural', 40, items([{ label: 'Ownership' }, { label: 'Collaboration and feedback' }, { label: 'Craft and quality' }, { label: 'Learning and growth' }], 'rating')),
    ]),
  },
];

export const presetById = (id: string) => FORM_PRESETS.find(p => p.id === id);
