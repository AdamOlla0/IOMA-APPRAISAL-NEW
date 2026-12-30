import assert from 'node:assert/strict';
import { BEHAVIOURAL, DEFAULT_SCORING_WEIGHTS, equalSplitWeights, rebalanceOnItemCountChange, STAGE_KEYS } from '../src/data';
import { computeScores, getScoreStageForView, hasSeniorHodForDepartment, isFeedbackTrainingEditable, isDisciplinaryRecordEditable, getHodAccessBlockReason, isSelfAppraisalFieldEditable, getEffectiveStageKey, previewKraSelfScore, withKraSelfLivePreview } from '../src/utils';
import { calculateTemplateScore, calculateTemplateStageScore, createDefaultTemplate, ensureVisibleKraSection, equalTemplateItemWeights, isStandardCommentNarrativeSection, kraRowsFromTemplate, legacyWeightsFromTemplate, performanceBandForScore, validateFormTemplate, validateTemplateResponses } from '../src/formTemplate';
import { createUploadedFormTemplates } from '../src/builtInFormTemplates';

const nearlyEqual = (actual: number, expected: number, message: string) => {
  assert.ok(Math.abs(actual - expected) < 0.000001, `${message}: ${actual} !== ${expected}`);
};

const equal = equalSplitWeights(['a', 'b', 'c']);
nearlyEqual(equal.a, 100 / 3, 'equal split');
nearlyEqual(equal.a + equal.b + equal.c, 100, 'equal split total');

const added = rebalanceOnItemCountChange({ a: 30, b: 70 }, ['a', 'b', 'c']);
nearlyEqual(added.a, 20, 'proportional add preserves a');
nearlyEqual(added.b, 140 / 3, 'proportional add preserves b ratio');
nearlyEqual(added.c, 100 / 3, 'proportional add gives new item equal share');
nearlyEqual(Object.values(added).reduce((sum, value) => sum + value, 0), 100, 'add total');

const removed = rebalanceOnItemCountChange(added, ['a', 'c']);
nearlyEqual(removed.a, 37.5, 'proportional remove folds weight into a');
nearlyEqual(removed.c, 62.5, 'proportional remove folds weight into c');
nearlyEqual(Object.values(removed).reduce((sum, value) => sum + value, 0), 100, 'remove total');

const technicalRatings = { t1: 4, t2: 5 };
const behaviouralRatings = Object.fromEntries(BEHAVIOURAL.map(item => [item.id, 4]));
const scores = computeScores({
  keyAccountabilities: [],
  technicalRatings: { self: technicalRatings },
  behaviouralRatings: { self: behaviouralRatings },
  comments: {},
  justifications: {},
}, {
  sections: [{ id: 'section', competencies: [{ id: 't1', name: 'One', desc: '' }, { id: 't2', name: 'Two', desc: '' }] }],
}, { ...DEFAULT_SCORING_WEIGHTS, itemWeights: { keyAccountabilities: {}, technical: {}, behavioural: {} } }, 'self');

nearlyEqual(scores.s1, 0, 'default KPI score');
nearlyEqual(scores.s2, 36, 'default technical score (40% * 4.5 avg)');
nearlyEqual(scores.s3, 24, 'default behavioural score (30% * 4 rating)');
nearlyEqual(scores.total, 60, 'default total score');

const template = createDefaultTemplate(
  'worked-example',
  'Worked 61/100 Example',
  'Finance',
  [{ id: 't1', name: 'Technical delivery' }],
  Array.from({ length: 6 }, (_, index) => ({ id: `b${index + 1}`, name: `Behaviour ${index + 1}` })),
);
assert.deepEqual(validateFormTemplate(template), [], 'default 30/40/30 template is valid');
assert.equal(performanceBandForScore(50.9999995, template.performanceBands)?.id, 'below', 'fractional scores in the tiny default band boundary gap remain classified');
assert.equal(performanceBandForScore(51, template.performanceBands)?.id, 'average', 'the next band takes effect at its configured minimum');
const gappedBandsTemplate = {
  ...template,
  performanceBands: template.performanceBands.map(band => band.id === 'below' ? { ...band, max: 50 } : band),
};
assert.ok(validateFormTemplate(gappedBandsTemplate).some(error => /without gaps/i.test(error)), 'meaningful uncovered gaps between performance bands are rejected');
assert.equal(template.sections[0].type, 'kra', 'KRA is Section 1');
assert.equal(template.sections[0].title, 'Key Result Areas (KRA)');
assert.equal(template.sections[0].visible, true);
assert.equal(template.sections[0].items.length, 5, 'paper KRA list is seeded');
assert.equal(template.sections[1].type, 'technical');
assert.equal(template.sections[2].type, 'behavioural');
template.sections[0].items = equalTemplateItemWeights([{
  id: 'kra-1',
  name: 'Primary KRA',
  description: 'Worked example accountability',
  selfInput: 'percentage',
  reviewerInput: 'rating',
} as any]);
assert.equal(template.pdfReport?.includeScoreBreakdown, true, 'published templates include auditable PDF reporting defaults');
const noPdfContent = {
  ...template,
  pdfReport: {
    ...template.pdfReport!,
    includeGoals: false,
    includeKra: false,
    includeTechnical: false,
    includeBehavioural: false,
    includeNarrative: false,
    includeComments: false,
    includeScoreBreakdown: false,
    includeAuditTrail: false,
  },
};
assert.ok(validateFormTemplate(noPdfContent).some(error => /PDF report must include/i.test(error)), 'empty PDF report configuration is rejected');
const managerData = {
  keyAccountabilities: [{ id: 'kra-1', name: 'Primary KRA', target: 100, score: '', weight: 100, selfAchievement: 95 }],
  kraRatings: { '1': { 'kra-1': 3 } },
  technicalRatings: { '1': { t1: 3 } },
  behaviouralRatings: { '1': { b1: 4, b2: 3, b3: 3, b4: 3, b5: 3, b6: 3 } },
  sectionResponses: {},
};
const workedAppraisal: any = {
  id: 'EMP1',
  employeeId: 'EMP1',
  appraiseeId: 'EMP1',
  chain: ['EMP1', 'SUP1', 'HOD1'],
  currentStep: 2,
  status: 'in_progress',
  submissions: {
    0: { step: 0, userId: 'EMP1', submittedAt: '', data: { ...managerData, technicalRatings: { '0': { t1: 5 } }, behaviouralRatings: { '0': { b1: 5, b2: 5, b3: 5, b4: 5, b5: 5, b6: 5 } } } },
    1: { step: 1, userId: 'SUP1', submittedAt: '', data: managerData },
    2: { step: 2, userId: 'HOD1', submittedAt: '', data: { ...managerData, technicalRatings: { '2': { t1: 5 } }, behaviouralRatings: { '2': { b1: 5, b2: 5, b3: 5, b4: 5, b5: 5, b6: 5 } } } },
  },
  formTemplate: template,
};
const worked = calculateTemplateScore(workedAppraisal, template);
nearlyEqual(worked.sectionTotals.keyAccountabilities, 18, 'KRA contribution');
nearlyEqual(worked.sectionTotals.technical, 24, 'technical contribution');
nearlyEqual(worked.sectionTotals.behavioural, 19, 'behavioural contribution');
nearlyEqual(worked.total, 61, 'worked normalized score');
assert.deepEqual(worked.decisiveSteps, [1], 'direct supervisor is decisive by default');

const carriedStageView: any = {
  ...workedAppraisal,
  currentStep: 1,
  status: 'in_progress',
  submissions: { 0: workedAppraisal.submissions[0] },
  formData: {
    keyAccountabilities: managerData.keyAccountabilities,
    kraRatings: {},
    technicalRatings: { '0': { t1: 5 } },
    behaviouralRatings: { '0': { b1: 5, b2: 5, b3: 5, b4: 5, b5: 5, b6: 5 } },
    comments: {},
    justifications: {},
  },
};
assert.equal(getScoreStageForView(carriedStageView), 0, 'the last submitted stage remains visible while the next stage is empty');
carriedStageView.formData.technicalRatings['1'] = { t1: 3 };
assert.equal(getScoreStageForView(carriedStageView), 1, 'a new active-stage rating switches the live score to that stage');
carriedStageView.currentStep = 2;
delete carriedStageView.formData.technicalRatings['1'];
assert.equal(getScoreStageForView(carriedStageView), 0, 'the latest submitted stage is restored when a later stage is still empty');
carriedStageView.status = 'completed';
assert.equal(getScoreStageForView(carriedStageView), undefined, 'completed appraisals use the final overall score');

const lastReviewerTemplate = { ...template, decisiveRatingSource: 'last_reviewer' as const };
const lastReviewerAppraisal: any = {
  ...workedAppraisal,
  submissions: {
    ...workedAppraisal.submissions,
    2: {
      step: 2,
      userId: 'HOD1',
      submittedAt: '',
      data: {
        ...managerData,
        kraRatings: { '2': { 'kra-1': 5 } },
        technicalRatings: { '2': { t1: 5 } },
        behaviouralRatings: { '2': { b1: 5, b2: 5, b3: 5, b4: 5, b5: 5, b6: 5 } },
      },
    },
  },
};
nearlyEqual(calculateTemplateScore(lastReviewerAppraisal, lastReviewerTemplate).total, 100, 'last reviewer can be configured as decisive');
const averagedTemplate = { ...template, decisiveRatingSource: 'average_reviewers' as const };
nearlyEqual(calculateTemplateScore(lastReviewerAppraisal, averagedTemplate).total, 80.5, 'reviewer ratings can be averaged');

const unequal = { ...template, sections: template.sections.map(section => section.type === 'technical' ? { ...section, items: equalTemplateItemWeights([...section.items, { ...section.items[0], id: 't2', label: 'Second duty' }]) } : section) };
assert.deepEqual(validateFormTemplate(unequal), [], 'equal redistribution preserves valid item totals');
assert.ok(validateTemplateResponses(template, managerData, 1).length === 0, 'complete direct supervisor response validates');
assert.ok(validateTemplateResponses(template, { ...managerData, technicalRatings: {} }, 1).some(error => /technical delivery/i.test(error)), 'missing required rating is rejected');
assert.ok(validateTemplateResponses(template, { ...managerData, technicalRatings: { '1': { t1: 6 } } }, 1).some(error => /rating from 1 to 5/i.test(error)), 'out-of-scale ratings are rejected');
assert.ok(!validateTemplateResponses(template, { ...managerData, keyAccountabilities: [{ id: 'kra-1', name: 'Primary KRA', target: 100, score: '', weight: 100, selfAchievement: '' }] }, 0).some(error => /self-achievement percentage/i.test(error)), 'blank self-achievement remains optional');
assert.ok(validateTemplateResponses(template, { ...managerData, keyAccountabilities: [{ id: 'kra-1', name: 'Primary KRA', target: 100, score: '', weight: 100, selfAchievement: 101 }] }, 0).some(error => /self-achievement percentage/i.test(error)), 'out-of-range self-achievement is rejected');
assert.ok(validateTemplateResponses(template, { ...managerData, kraRatings: { '1': { 'kra-1': 3 } }, technicalRatings: { '2': { t1: 4 } }, behaviouralRatings: { '2': { b1: 4, b2: 4, b3: 4, b4: 4, b5: 4, b6: 4 } } }, 2).length === 0, 'HOD step does not require a new KRA rating');
const hodOverrideAppraisal: any = {
  ...workedAppraisal,
  submissions: {
    ...workedAppraisal.submissions,
    2: {
      step: 2,
      userId: 'HOD1',
      submittedAt: '',
      data: {
        ...managerData,
        kraRatings: { '1': { 'kra-1': 3 }, '2': { 'kra-1': 5 } },
        technicalRatings: { '2': { t1: 5 } },
        behaviouralRatings: { '2': { b1: 5, b2: 5, b3: 5, b4: 5, b5: 5, b6: 5 } },
      },
    },
  },
};
const hodOverride = calculateTemplateScore(hodOverrideAppraisal, template);
nearlyEqual(hodOverride.sectionTotals.keyAccountabilities, 30, 'HOD KRA rating overrides supervisor when the HOD chooses to rate it');
nearlyEqual(hodOverride.sectionTotals.technical, 24, 'direct-supervisor policy uses the supervisor technical rating');
nearlyEqual(hodOverride.sectionTotals.behavioural, 19, 'direct-supervisor policy uses the supervisor behavioural ratings');
nearlyEqual(hodOverride.total, 73, 'an HOD KRA override changes only the KRA contribution');
assert.deepEqual(hodOverride.decisiveSteps, [1], 'overall decisive step remains the direct supervisor');
const hodWithoutKraOverride = calculateTemplateScore({
  ...hodOverrideAppraisal,
  submissions: {
    ...hodOverrideAppraisal.submissions,
    2: {
      ...hodOverrideAppraisal.submissions[2],
      data: { ...hodOverrideAppraisal.submissions[2].data, kraRatings: { '1': { 'kra-1': 3 } } },
    },
  },
}, template);
nearlyEqual(hodWithoutKraOverride.sectionTotals.keyAccountabilities, 18, 'KRA score falls back to supervisor when HOD leaves it unrated');
const hodLiveScores = computeScores(hodOverrideAppraisal, { sections: [] }, DEFAULT_SCORING_WEIGHTS, '2');
nearlyEqual(hodLiveScores.s1, 30, 'HOD live KRA score reflects the HOD stage rating');
nearlyEqual(hodLiveScores.s2, 40, 'HOD live technical score reflects the HOD stage ratings');
nearlyEqual(hodLiveScores.s3, 30, 'HOD live behavioural score reflects the HOD stage ratings');
nearlyEqual(hodLiveScores.total, 100, 'HOD live total reflects all HOD stage ratings');
nearlyEqual(calculateTemplateStageScore(hodOverrideAppraisal, template, 2).total, 100, 'stage score is independent of the configured final-score reviewer');

const selfLive: any = {
  id: 'EMP1',
  employeeId: 'EMP1',
  appraiseeId: 'EMP1',
  chain: ['EMP1', 'SUP1', 'HOD1'],
  currentStep: 0,
  status: 'in_progress',
  submissions: {},
  formData: {
    keyAccountabilities: [{ id: 'kra-1', name: 'Primary KRA', target: 100, score: '', weight: 100, selfAchievement: 95 }],
    kraRatings: {},
    technicalRatings: { '0': { t1: 5 } },
    behaviouralRatings: { '0': { b1: 5, b2: 5, b3: 5, b4: 5, b5: 5, b6: 5 } },
    comments: {},
    justifications: {},
  },
  formTemplate: template,
};
const selfScores = computeScores(selfLive, { sections: [{ id: 'section', competencies: [{ id: 't1', name: 'One', desc: '' }] }] }, { ...DEFAULT_SCORING_WEIGHTS, itemWeights: { keyAccountabilities: { 'kra-1': 100 }, technical: { t1: 100 }, behavioural: {} } }, '0');
nearlyEqual(selfScores.s1, 28.5, 'self-stage live KRA uses self-achievement percentage');
nearlyEqual(selfScores.s2, 40, 'self-stage live technical score uses self ratings');
nearlyEqual(selfScores.s3, 30, 'self-stage live behavioural score uses self ratings');
nearlyEqual(selfScores.total, 98.5, 'self-stage live total combines all three live sections');
const customBehaviouralTemplate: any = {
  ...template,
  sections: template.sections.map(section => section.type === 'behavioural'
    ? { ...section, items: section.items.map((item, index) => ({ ...item, id: `custom-behaviour-${index + 1}` })) }
    : section),
};
const customBehaviouralRatings = Object.fromEntries(
  customBehaviouralTemplate.sections.find((section: any) => section.type === 'behavioural').items.map((item: any) => [item.id, 4]),
);
const customBehaviouralLive = {
  ...selfLive,
  formTemplate: customBehaviouralTemplate,
  scoringWeights: legacyWeightsFromTemplate(customBehaviouralTemplate),
  formData: {
    ...selfLive.formData,
    behaviouralRatings: { '0': customBehaviouralRatings },
  },
};
const customBehaviouralScores = computeScores(customBehaviouralLive, { sections: [] }, customBehaviouralLive.scoringWeights, '0');
nearlyEqual(customBehaviouralScores.s3, 24, 'live behavioural score uses the assigned form template item IDs and weights');
const selfPreviewRows = selfLive.formData.keyAccountabilities;
const selfPreviewSnapshot = JSON.parse(JSON.stringify(selfLive.formData));
nearlyEqual(previewKraSelfScore(selfPreviewRows, 30), 28.5, 'self 95% of a 100% item in a 30-weight KRA section');
nearlyEqual(previewKraSelfScore([{ id: 'kra-1', weight: 35, selfAchievement: 80 }], 30), 8.4, '80% on a 35% item of a 30-weight KRA section');
assert.deepEqual(selfLive.formData, selfPreviewSnapshot, 'preview helper must not mutate kraRatings/reviewerRating/score');
assert.equal(selfLive.formData.keyAccountabilities[0].score, '');
assert.equal(selfLive.formData.kraRatings?.['1'], undefined);
assert.equal(selfLive.formData.keyAccountabilities[0].reviewerRating, undefined);
const selfPreviewLive = withKraSelfLivePreview(selfScores, selfLive, 30, { 'kra-1': 100 });
nearlyEqual(selfPreviewLive.s1, 28.5, 'self-appraisal overlay uses dummy KRA preview');
nearlyEqual(selfPreviewLive.total, selfScores.s2 + selfScores.s3 + 28.5, 'self-appraisal overlay includes dummy s1 in overall total');

const managerLive: any = {
  ...selfLive,
  currentStep: 1,
  formData: {
    ...selfLive.formData,
    kraRatings: { '1': { 'kra-1': 3 } },
    keyAccountabilities: [{ id: 'kra-1', name: 'Primary KRA', target: 100, score: '', weight: 100, selfAchievement: 95, reviewerRating: 3 }],
    technicalRatings: { '1': { t1: 3 } },
    behaviouralRatings: { '1': { b1: 4, b2: 3, b3: 3, b4: 3, b5: 3, b6: 3 } },
  },
};
const managerLiveScore = calculateTemplateScore(managerLive, template);
nearlyEqual(managerLiveScore.sectionTotals.keyAccountabilities, 18, 'live manager KRA uses 1–5, not self %');
nearlyEqual(computeScores(managerLive, { sections: [] }, DEFAULT_SCORING_WEIGHTS).s1, 18, 'computeScores live KRA matches template formula');
const managerPreviewLive = withKraSelfLivePreview(computeScores(managerLive, { sections: [] }, DEFAULT_SCORING_WEIGHTS), managerLive, 30);
nearlyEqual(managerPreviewLive.s1, 18, 'supervisor overlay is skipped; official KRA 1–5 remains');

const multiSectionTemplate = {
  ...template,
  sections: template.sections.map(section => section.type === 'technical'
    ? { ...section, weight: 20 }
    : section).concat({
      id: 'technical-secondary',
      title: 'Technical Skills — Secondary',
      description: '',
      type: 'technical' as const,
      weight: 20,
      required: true,
      visible: true,
      items: [{ id: 't2', label: 'Second duty', weight: 100, required: true, visible: true, selfInput: 'rating' as const, reviewerInput: 'rating' as const }],
    }),
};
const multiSectionAppraisal = {
  ...managerLive,
  formTemplate: multiSectionTemplate,
  formData: {
    ...managerLive.formData,
    technicalRatings: { '1': { t1: 4, t2: 2 } },
  },
};
const multiSectionScores = computeScores(multiSectionAppraisal, { sections: [] }, DEFAULT_SCORING_WEIGHTS, '1');
nearlyEqual(multiSectionScores.sectionTotals?.technical, 16, 'first technical section has its own live total');
nearlyEqual(multiSectionScores.sectionTotals?.['technical-secondary'], 8, 'additional technical section has its own live total');
nearlyEqual(multiSectionScores.s2, 24, 'technical category total combines every visible technical section');

const withoutKra = {
  ...template,
  sections: template.sections.filter(section => section.type !== 'kra'),
};
const seededKra = ensureVisibleKraSection(withoutKra);
assert.equal(seededKra.sections[0].type, 'kra');
assert.equal(seededKra.sections[0].title, 'Key Result Areas (KRA)');
assert.equal(seededKra.sections[0].visible, true);
nearlyEqual(seededKra.sections.filter(section => section.visible && section.type !== 'narrative').reduce((sum, section) => sum + Number(section.weight), 0), 100, 'seeded KRA keeps scored weights at 100%');
nearlyEqual(seededKra.sections.find(section => section.type === 'kra')!.weight, 30, 'inserted KRA uses the typical 30% weight');
nearlyEqual(seededKra.sections.find(section => section.type === 'technical')!.weight, 40, 'existing technical weight is preserved when it already totals 70% with behavioural');
nearlyEqual(seededKra.sections.find(section => section.type === 'behavioural')!.weight, 30, 'existing behavioural weight is preserved when it already totals 70% with KRA');
const copiedRows = kraRowsFromTemplate(template);
assert.equal(copiedRows[0].id, 'kra-1');
assert.equal(copiedRows[0].kpi, template.sections[0].items[0].description, 'KPI is copied from the template item description');

const paperDefault = createDefaultTemplate('paper-default', 'Paper Default', 'Finance');
assert.equal(paperDefault.sections[0].items.length, 5, 'default KRA uses the paper five-item list');
nearlyEqual(paperDefault.sections[0].items.reduce((sum, item) => sum + Number(item.weight), 0), 100, 'paper KRA weights total 100%');
assert.equal(paperDefault.sections[1].items.length, 8, 'empty technical seed uses the paper eight competencies');
assert.deepEqual(validateFormTemplate(paperDefault), [], 'paper default template is valid');
assert.ok(createUploadedFormTemplates().every(form => !form.sections.some(isStandardCommentNarrativeSection)), 'built-in templates do not duplicate the two standard comment boxes');
assert.equal(isStandardCommentNarrativeSection({ id: 'employee-comments' }), true, 'legacy employee-comment template field is identified as a duplicate');
assert.equal(isStandardCommentNarrativeSection({ id: 'feedback-training' }), true, 'legacy manager-feedback template field is identified as a duplicate');
assert.equal(isStandardCommentNarrativeSection({ id: 'custom-narrative' }), false, 'custom narrative fields remain available');

const hodUsers = [{ id: 'HOD1', name: 'Only HOD', systemRole: 'hod', department: 'Finance', departmentScope: 'Finance', jobRole: null } as any];
assert.equal(hasSeniorHodForDepartment(hodUsers[0], hodUsers), false, 'Single HOD should be flagged until a senior HOD exists');
assert.match(getHodAccessBlockReason(hodUsers[0], hodUsers), /senior HOD/i, 'HOD guidance must mention the senior HOD requirement');

const employee = { id: 'E1', name: 'Employee', systemRole: 'employee', department: 'Finance', jobRole: null } as any;
const reviewer = { id: 'R1', name: 'Supervisor', systemRole: 'supervisor', department: 'Finance', jobRole: null } as any;
assert.equal(isSelfAppraisalFieldEditable(employee, employee, 'self'), true, 'Employee self-stage should edit own comments');
assert.equal(getEffectiveStageKey(employee, employee, 'supervisor'), 'supervisor', 'Stage key is not remapped by role');
assert.equal(isFeedbackTrainingEditable(employee, employee, 'self'), true, 'Employee self-stage should edit feedback and training');
assert.equal(isFeedbackTrainingEditable(reviewer, employee, 'self'), false, 'Reviewers must not edit feedback and training');
assert.equal(isDisciplinaryRecordEditable(employee, employee, 'self'), false, 'Employees must not edit disciplinary record');
assert.equal(isDisciplinaryRecordEditable(reviewer, employee, 'self'), true, 'Reviewers should retain disciplinary record access');
assert.deepEqual(STAGE_KEYS, ['setup', 'self', 'supervisor', 'hod', 'dispute', 'submission'], 'Stage sequence must match the final design spec');

console.log('Scoring and policy tests passed');
