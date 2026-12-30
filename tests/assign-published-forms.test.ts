import assert from 'node:assert/strict';
import { JOB_ROLES } from '../src/data';
import { assignableFormOptions, findPublishedTemplate, formTemplateToJobRole } from '../src/formTemplate';
import type { FormTemplate } from '../src/types';

const custom: FormTemplate = {
  id: 'sales-appraisal',
  name: 'Sales Appraisal',
  department: 'Sales',
  appliesTo: ['sales-appraisal'],
  status: 'published',
  version: 2,
  decisiveRatingSource: 'direct_supervisor',
  ratingScale: { min: 1, max: 5, labels: { 1: 'Low', 5: 'High' } },
  performanceBands: [],
  sections: [
    {
      id: 'technical',
      title: 'Technical',
      type: 'technical',
      weight: 100,
      required: true,
      visible: true,
      items: [{ id: 'close-rate', label: 'Close rate', weight: 100, required: true, visible: true, selfInput: 'rating', reviewerInput: 'rating' }],
    },
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  updatedBy: 'HR001',
  publishedAt: '2026-01-01T00:00:00.000Z',
};

const draft: FormTemplate = { ...custom, id: 'hidden-draft', name: 'Hidden Draft', status: 'draft', version: 1 };
const older: FormTemplate = { ...custom, version: 1, name: 'Sales Appraisal v1' };

const options = assignableFormOptions([older, custom, draft]);
assert.equal(options.length, 1);
assert.deepEqual(options[0], { key: 'sales-appraisal', label: 'Sales Appraisal (Sales)' });
assert.equal(JOB_ROLES['sales-appraisal'], undefined, 'custom published forms are not built-in job roles');

const resolved = findPublishedTemplate([older, custom, draft], 'sales-appraisal');
assert.equal(resolved?.version, 2);
const jobRole = formTemplateToJobRole(resolved!);
assert.equal(jobRole.label, 'Sales Appraisal');
assert.equal(jobRole.sections[0].competencies[0].id, 'close-rate');
assert.ok(jobRole, 'users can resolve a published custom form without a JOB_ROLES entry');

console.log('Assignable published-form catalog tests passed');
