import assert from 'node:assert/strict';
import { calculateTemplateScore, createDefaultTemplate, simulateTemplate, templateWarnings, validateRatingRanges, validateTemplateResponses, ensureVisibleKraSection } from '../src/formTemplate';
import { createAppraisalRecord, submitCurrentStep, applyDraft } from '../src/appraisalEngine';

const near = (a: number, b: number, msg: string) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} vs ${b}`);
const users: any[] = [
  { id: 'H', systemRole: 'hod' }, { id: 'M', systemRole: 'supervisor', supervisorId: 'H' }, { id: 'E', systemRole: 'employee', supervisorId: 'M' },
];

function build(normalization?: 'ratio' | 'min_max', na = false) {
  const t = ensureVisibleKraSection(createDefaultTemplate('t', 'T', 'X', [{ id: 't1', name: 'One' }, { id: 't2', name: 'Two' }], [{ id: 'b1', name: 'B' }]));
  t.ratingScale.normalization = normalization;
  if (na) t.sections.find(s => s.type === 'technical')!.items.forEach(i => { i.allowNA = true; });
  return t;
}
const ratedAppraisal = (template: any, rating: number, overrides: Record<string, number> = {}) => {
  const { appraisal } = createAppraisalRecord(users[2], users, { formTemplate: template });
  const a: any = appraisal!;
  const kra = template.sections.find((s: any) => s.type === 'kra').items;
  const tech = template.sections.find((s: any) => s.type === 'technical').items;
  const beh = template.sections.find((s: any) => s.type === 'behavioural').items;
  const form = (step: number) => ({
    ...a.formData,
    keyAccountabilities: kra.map((i: any) => ({ id: i.id, name: i.label, target: 100, score: '', weight: i.weight, selfAchievement: 80 })),
    kraRatings: step ? { [step]: Object.fromEntries(kra.map((i: any) => [i.id, rating])) } : {},
    technicalRatings: { [step]: Object.fromEntries(tech.map((i: any) => [i.id, overrides[i.id] ?? rating])) },
    behaviouralRatings: { [step]: Object.fromEntries(beh.map((i: any) => [i.id, rating])) },
  });
  let cur: any = a;
  for (const [step, user] of [[0, 'E'], [1, 'M'], [2, 'H']] as const) {
    const res = submitCurrentStep(cur, user, form(step));
    assert.ok(res.ok, 'submit ' + step);
    cur = (res as any).appraisal;
  }
  return cur;
};

// 1. legacy ratio: all 3s on a 5-point scale = 60%; min_max: 50%
near(calculateTemplateScore(ratedAppraisal(build(), 3)).total, 60, 'ratio mapping (legacy default)');
near(calculateTemplateScore(ratedAppraisal(build('min_max'), 3)).total, 50, 'min-max mapping');
near(calculateTemplateScore(ratedAppraisal(build('min_max'), 5)).total, 100, 'top rating = 100 under min-max');
near(calculateTemplateScore(ratedAppraisal(build('min_max'), 1)).total, 0, 'bottom rating = 0 under min-max');

// 2. N/A drops out and weights renormalise
const withNA = calculateTemplateScore(ratedAppraisal(build('min_max', true), 5, { t2: -1 }));
near(withNA.total, 100, 'an N/A item does not drag a perfect score down');
assert.deepEqual(withNA.notApplicable, ['technical:t2']);
const noNA = calculateTemplateScore(ratedAppraisal(build('min_max', false), 5, { t2: -1 }));
assert.ok(noNA.total < 100, 'N/A is ignored when the item does not allow it');

// 3. ranges
const t = build('min_max', true);
assert.equal(validateRatingRanges(t, { technicalRatings: { 1: { t1: 4, t2: -1 } } }, 1).length, 0);
assert.equal(validateRatingRanges(t, { technicalRatings: { 1: { t1: 99 } } }, 1).length, 1);
assert.equal(validateRatingRanges(build(), { technicalRatings: { 1: { t1: -1 } } }, 1).length, 1);

// 4. scoring explains itself and the band warning appears for the legacy ratio on a 5-pt scale
const bd = calculateTemplateScore(ratedAppraisal(build('min_max'), 4));
assert.ok(bd.sectionSources && Object.keys(bd.sectionSources).length >= 3, 'sectionSources reported');
assert.ok(templateWarnings(build()).some(w => /mid-scale/.test(w)), 'legacy ratio + default bands triggers the mid-scale warning');
assert.equal(simulateTemplate(build('min_max')).length, 3);

// 5. defaults contain no organisation content
assert.ok(!JSON.stringify(build()).match(/petty|waste|treasury/i));

// 6. locked steps cannot be rewritten by a later writer
const { appraisal } = createAppraisalRecord(users[2], users, { formTemplate: build() });
const tpl: any = build();
const a0: any = appraisal;
const fd: any = { ...a0.formData, technicalRatings: { 0: { t1: 2, t2: 2 } }, behaviouralRatings: { 0: { b1: 2 } } };
const s0: any = submitCurrentStep(a0, 'E', fd);
const forged: any = { ...s0.appraisal.formData, technicalRatings: { ...s0.appraisal.formData.technicalRatings, 0: { t1: 5, t2: 5 }, 1: { t1: 3, t2: 3 } } };
const draft: any = applyDraft(s0.appraisal, 'M', forged);
assert.deepEqual(draft.appraisal.formData.technicalRatings[0], { t1: 2, t2: 2 }, 'step 0 restored from the locked submission');
assert.deepEqual(draft.appraisal.formData.technicalRatings[1], { t1: 3, t2: 3 }, 'own step is kept');
console.log('Scoring v2 tests passed');
