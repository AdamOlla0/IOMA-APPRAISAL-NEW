import assert from 'node:assert/strict';
import { applyDraft, buildAppraisalChain, createAppraisalRecord, getActiveChainWriter, submitCurrentStep } from '../src/appraisalEngine';
import { emptyAppraisalFormData } from '../src/appraisalEngine';
import { createDefaultTemplate } from '../src/formTemplate';

const hod = { id: 'HOD1', systemRole: 'hod', supervisorId: 'SNR1' };
const sup = { id: 'SUP1', systemRole: 'supervisor', supervisorId: 'HOD1' };
const emp = { id: 'EMP1', systemRole: 'employee', supervisorId: 'SUP1' };
const users = [hod, sup, emp, { id: 'SNR1', systemRole: 'snr_hod' }];

const employeeChain = buildAppraisalChain(emp, users);
assert.deepEqual(employeeChain.chain, ['EMP1', 'SUP1', 'HOD1']);
assert.equal(employeeChain.errors.length, 0);

const supervisorChain = buildAppraisalChain(sup, users);
assert.deepEqual(supervisorChain.chain, ['SUP1', 'HOD1']);
assert.equal(supervisorChain.errors.length, 0);

const hodChain = buildAppraisalChain(hod, users);
assert.deepEqual(hodChain.chain, ['HOD1', 'SNR1']);

const missing = buildAppraisalChain({ id: 'EMP2', systemRole: 'employee' }, users);
assert.ok(missing.errors.some(e => /direct manager/i.test(e)));
assert.equal(missing.chain.length, 0);

const orphanEmployee = buildAppraisalChain({ id: 'EMP3', systemRole: 'employee', supervisorId: 'SUPX' }, users);
assert.ok(orphanEmployee.errors.some(e => /could not be resolved/i.test(e)));

const created = createAppraisalRecord(emp, users);
assert.ok(created.appraisal);
assert.equal(created.appraisal!.currentStep, 0);
assert.equal(created.appraisal!.status, 'in_progress');
assert.equal(getActiveChainWriter(created.appraisal!), 'EMP1');
assert.equal(created.appraisal!.formData.keyAccountabilities.length, 0);

const template = createDefaultTemplate('treasury-manager', 'Treasury Manager', 'Finance', [{ id: 't1', name: 'Cash' }], [{ id: 'b1', name: 'Attitude', def: 'Positive' }]);
template.sections[0].items[0].description = 'Reduce idle cash by 10%';
const createdFromTemplate = createAppraisalRecord(emp, users, { formTemplate: template });
assert.ok(createdFromTemplate.appraisal);
assert.equal(createdFromTemplate.appraisal!.formTemplate?.sections[0].type, 'kra');
assert.equal(createdFromTemplate.appraisal!.formData.keyAccountabilities[0].kpi, 'Reduce idle cash by 10%', 'new appraisals copy KPI from template description');
assert.equal(createdFromTemplate.appraisal!.formData.keyAccountabilities[0].name, template.sections[0].items[0].label);

const templateStageForm = emptyAppraisalFormData();
templateStageForm.keyAccountabilities = template.sections.find(section => section.type === 'kra')!.items.map(item => ({
  id: item.id,
  name: item.label,
  kpi: item.description,
  target: 100,
  score: '',
  weight: item.weight,
  selfAchievement: 80,
  reviewerRating: '',
}));
templateStageForm.technicalRatings = { '0': Object.fromEntries(template.sections.find(section => section.type === 'technical')!.items.map(item => [item.id, 4])) };
templateStageForm.behaviouralRatings = { '0': Object.fromEntries(template.sections.find(section => section.type === 'behavioural')!.items.map(item => [item.id, 4])) };
const templateSelfSubmit = submitCurrentStep(createdFromTemplate.appraisal!, 'EMP1', templateStageForm);
assert.equal(templateSelfSubmit.ok, true);
if (!templateSelfSubmit.ok) throw new Error('template self submit failed');
assert.ok(templateSelfSubmit.appraisal.stageScoreBreakdowns?.[0], 'self stage score snapshot is persisted');
assert.ok((templateSelfSubmit.appraisal.stageScoreBreakdowns?.[0]?.total || 0) > 0, 'self stage score snapshot is calculated');
assert.equal(templateSelfSubmit.appraisal.submissions?.[0]?.stageScore?.total, templateSelfSubmit.appraisal.stageScoreBreakdowns?.[0]?.total, 'submission and appraisal carry the same locked stage score');

const templateSupervisorForm = {
  ...templateStageForm,
  kraRatings: { '1': Object.fromEntries(template.sections.find(section => section.type === 'kra')!.items.map(item => [item.id, 4])) },
  technicalRatings: { '1': Object.fromEntries(template.sections.find(section => section.type === 'technical')!.items.map(item => [item.id, 4])) },
  behaviouralRatings: { '1': Object.fromEntries(template.sections.find(section => section.type === 'behavioural')!.items.map(item => [item.id, 4])) },
};
const templateSupervisorSubmit = submitCurrentStep(templateSelfSubmit.appraisal, 'SUP1', templateSupervisorForm);
assert.equal(templateSupervisorSubmit.ok, true);
if (!templateSupervisorSubmit.ok) throw new Error('template supervisor submit failed');
assert.ok((templateSupervisorSubmit.appraisal.stageScoreBreakdowns?.[1]?.total || 0) > 0, 'supervisor stage score snapshot is calculated');

const form = emptyAppraisalFormData();
form.technicalRatings = { '0': { t1: 4 } };
const denied = applyDraft(created.appraisal!, 'SUP1', form);
assert.equal(denied.ok, false);

const drafted = applyDraft(created.appraisal!, 'EMP1', form);
assert.equal(drafted.ok, true);

const submitted = submitCurrentStep(drafted.appraisal, 'EMP1', form);
assert.equal(submitted.ok, true);
if (!submitted.ok) throw new Error('submit failed');
assert.equal(submitted.appraisal.currentStep, 1);
assert.equal(submitted.appraisal.status, 'in_progress');
assert.equal(getActiveChainWriter(submitted.appraisal), 'SUP1');
assert.ok(submitted.appraisal.submissions[0]);

const second = submitCurrentStep(submitted.appraisal, 'SUP1', emptyAppraisalFormData());
assert.equal(second.ok, true);
if (!second.ok) throw new Error('second submit failed');
assert.equal(getActiveChainWriter(second.appraisal), 'HOD1');

const last = submitCurrentStep(second.appraisal, 'HOD1', emptyAppraisalFormData());
assert.equal(last.ok, true);
if (!last.ok) throw new Error('last submit failed');
assert.equal(last.appraisal.status, 'completed');
assert.equal(last.appraisal.currentStep, 3);
assert.equal(getActiveChainWriter(last.appraisal), null);

const after = applyDraft(last.appraisal, 'HOD1', emptyAppraisalFormData());
assert.equal(after.ok, false);

const selfForm = emptyAppraisalFormData();
selfForm.employeeComments = 'My comments';
selfForm.feedbackAndTraining = 'Should not stick';
selfForm.disciplinaryRecord = 'Should not stick';
selfForm.disciplinaryDetails = 'Should not stick';
const selfDraft = applyDraft(created.appraisal!, 'EMP1', selfForm);
assert.equal(selfDraft.ok, true);
if (!selfDraft.ok) throw new Error('self draft failed');
assert.equal(selfDraft.appraisal.formData.employeeComments, 'My comments');
assert.equal(selfDraft.appraisal.formData.feedbackAndTraining, '');
assert.equal(selfDraft.appraisal.formData.disciplinaryRecord, '');
assert.equal(selfDraft.appraisal.formData.disciplinaryDetails, '');

const selfSubmitted = submitCurrentStep(selfDraft.appraisal, 'EMP1', selfDraft.appraisal.formData);
assert.equal(selfSubmitted.ok, true);
if (!selfSubmitted.ok) throw new Error('self submit failed');

const managerForm = emptyAppraisalFormData();
managerForm.employeeComments = 'Manager overwrite';
managerForm.feedbackAndTraining = 'Manager development notes';
managerForm.disciplinaryRecord = 'yes';
managerForm.disciplinaryDetails = 'Late attendance warning';
managerForm.kraRatings = { '1': { 'kra-1': 4 } };
managerForm.keyAccountabilities = [{ id: 'kra-1', name: 'Primary', target: 100, score: '', weight: 100, selfAchievement: 80 }];
const managerDraft = applyDraft(selfSubmitted.appraisal, 'SUP1', managerForm);
assert.equal(managerDraft.ok, true);
if (!managerDraft.ok) throw new Error('manager draft failed');
assert.equal(managerDraft.appraisal.formData.employeeComments, 'My comments');
assert.equal(managerDraft.appraisal.formData.feedbackAndTraining, 'Manager development notes');
assert.equal(managerDraft.appraisal.formData.disciplinaryRecord, 'yes');
assert.equal(managerDraft.appraisal.formData.disciplinaryDetails, 'Late attendance warning');
assert.equal(managerDraft.appraisal.formData.keyAccountabilities[0].reviewerRating, 4);

const managerSubmitted = submitCurrentStep(managerDraft.appraisal, 'SUP1', managerDraft.appraisal.formData);
assert.equal(managerSubmitted.ok, true);
if (!managerSubmitted.ok) throw new Error('manager submit failed');

const hodForm = emptyAppraisalFormData();
hodForm.disciplinaryRecord = 'no';
hodForm.disciplinaryDetails = 'HOD should not edit this';
hodForm.employeeComments = 'HOD overwrite';
hodForm.feedbackAndTraining = 'HOD overwrite';
const hodDraft = applyDraft(managerSubmitted.appraisal, 'HOD1', hodForm);
assert.equal(hodDraft.ok, true);
if (!hodDraft.ok) throw new Error('hod draft failed');
assert.equal(hodDraft.appraisal.formData.disciplinaryRecord, 'yes');
assert.equal(hodDraft.appraisal.formData.disciplinaryDetails, 'Late attendance warning');
assert.equal(hodDraft.appraisal.formData.employeeComments, 'My comments');
assert.equal(hodDraft.appraisal.formData.feedbackAndTraining, 'Manager development notes');

console.log('Appraisal chain tests passed');
