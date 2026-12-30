import type { FormSectionType, FormTemplateItem } from './types';

/** Canonical contract used between document extraction and the form builder. */
export const AI_APPRAISAL_FORMAT_VERSION = 'iom-appraisal-1.0';

export type AIAppraisalInputMode = FormTemplateItem['selfInput'];

export interface AIAppraisalItem {
  id?: string;
  label: string;
  description: string;
  itemWeight?: number;
  inputs?: {
    employee?: AIAppraisalInputMode;
    supervisor?: AIAppraisalInputMode;
    nextLine?: AIAppraisalInputMode;
  };
}

export interface AIAppraisalSection {
  id?: string;
  title: string;
  type: FormSectionType | string;
  weight: number;
  items: AIAppraisalItem[];
}

export interface AIAppraisalDocument {
  formatVersion: string;
  name: string;
  department: string;
  role: string;
  instructions: string;
  ratingScale: Array<{
    score: number;
    range: string;
    label: string;
    description: string;
  }>;
  reviewers: Array<{
    id: string;
    label: string;
    input: string;
  }>;
  sections: AIAppraisalSection[];
  narrativeFields: Array<{
    id: string;
    label: string;
    owner: string;
    input: 'text';
    required: boolean;
  }>;
  signOffs: Array<{
    role: string;
    dateRequired: boolean;
  }>;
}

export const AI_APPRAISAL_IMPORT_PROMPT = [
  `Convert the supplied appraisal document to the ${AI_APPRAISAL_FORMAT_VERSION} JSON contract.`,
  'The document may contain HTML tables. Read each table row as a record and keep values in the correct column.',
  'Do not treat column headings, rating values, totals, sign-off labels, or blank cells as competencies.',
  'Return one object with name, department, role, instructions, ratingScale, reviewers, sections, narrativeFields, and signOffs.',
  'Each scored section must have a title, one type (kra, technical, behavioural, or narrative), an overall weight, and items.',
  'Use section weights explicitly stated in the document. For the standard forms, the scored section weights are KRA 30, technical 40, and behavioural 30.',
  'For KRA items, preserve the row weight exactly when present. For technical and behavioural items, omit itemWeight when the document does not define one.',
  'Use item label for the competency or KRA name and description only for the definition, KPI, or explanatory text in that row.',
  'Use these input modes when the document shows them: KRA employee=percentage, reviewer=rating; technical and behavioural employee=rating, reviewer=rating.',
  'Put employee comments and manager feedback/training needs in narrativeFields. Put employee and line-manager signature requirements in signOffs.',
  'Never invent missing definitions, weights, or scores. Use an empty string for missing text and omit itemWeight when it is not stated.',
  'Return JSON only; do not wrap it in Markdown.',
].join(' ');

export function resolveAiSectionType(rawType: unknown, title: unknown): FormSectionType {
  const explicit = String(rawType || '').trim().toLowerCase().replace('behavioral', 'behavioural');
  if (explicit === 'kra' || explicit === 'technical' || explicit === 'behavioural' || explicit === 'narrative') {
    return explicit;
  }

  const normalized = String(title || '').toLowerCase();
  if (/behavio|conduct|core competenc/.test(normalized)) return 'behavioural';
  if (/key account|\bkra\b|objective|result area|performance target/.test(normalized)) return 'kra';
  if (/comment|feedback|development|training|narrative|summary/.test(normalized)) return 'narrative';
  return 'technical';
}

/** Supports the canonical `items` property and older parser responses. */
export function itemsFromAiSection(section: any): any[] {
  if (Array.isArray(section?.items)) return section.items;
  if (Array.isArray(section?.competencies)) return section.competencies;
  return [];
}

export function finiteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

export function aiItemLabel(item: any, index: number): string {
  return String(item?.label ?? item?.name ?? `Item ${index + 1}`);
}

export function aiItemDescription(item: any): string {
  return String(item?.description ?? item?.desc ?? item?.def ?? '');
}

export function aiInputMode(value: unknown, fallback: AIAppraisalInputMode): AIAppraisalInputMode {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'rating' || normalized === 'percentage' || normalized === 'text' || normalized === 'none') {
    return normalized;
  }
  return fallback;
}
