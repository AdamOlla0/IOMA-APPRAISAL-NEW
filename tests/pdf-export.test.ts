import assert from 'node:assert/strict';
import { buildAppraisalPDF } from '../src/pdfExport';
import { createDefaultTemplate, DEFAULT_PDF_REPORT_SETTINGS, equalTemplateItemWeights, calculateTemplateScore } from '../src/formTemplate';

async function run() {
  const template = createDefaultTemplate(
    'pdf-layout-test',
    'PDF Layout Test',
    'Finance',
    Array.from({ length: 8 }, (_, index) => ({ id: `tech-${index + 1}`, name: `Technical measure ${index + 1}` })),
    Array.from({ length: 10 }, (_, index) => ({ id: `behaviour-${index + 1}`, name: `Behaviour measure ${index + 1}` })),
  );
  template.pdfReport = {
    ...DEFAULT_PDF_REPORT_SETTINGS,
    includeReviewerColumns: true,
    includeAuditTrail: true,
  };
  const kra = template.sections.find(section => section.type === 'kra')!;
  const technical = template.sections.find(section => section.type === 'technical')!;
  const behavioural = template.sections.find(section => section.type === 'behavioural')!;
  const valuesFor = (items: typeof technical.items, rating: number) =>
    Object.fromEntries(items.map(item => [item.id, rating]));
  const keyAccountabilities = kra.items.map(item => ({
    id: item.id,
    name: item.label,
    kpi: item.description || 'Measure and achieve assigned result.',
    target: 100,
    score: '',
    weight: item.weight,
    selfAchievement: 82,
    reviewerRating: 4,
  }));
  const dataForStep = (step: number) => ({
    keyAccountabilities,
    appraisalPeriod: 'January – December 2026',
    kraRatings: { [step]: valuesFor(kra.items, step === 2 ? 5 : 4) },
    technicalRatings: { [step]: valuesFor(technical.items, step === 0 ? 3 : 4) },
    behaviouralRatings: { [step]: valuesFor(behavioural.items, step === 0 ? 3 : 4) },
    sectionResponses: {},
    goals: [{ text: `Deliver annual goal ${step + 1}`, agreed: true }],
    employeeComments: 'Completed key responsibilities and improved the month-end reporting process.',
    feedbackAndTraining: 'Continue to develop reporting and team coaching skills.',
    disciplinaryRecord: 'no',
    comments: { employmentDate: '01 March 2022' },
    justifications: {},
  });
  const appraisal: any = {
    id: 'PDFEMP',
    employeeId: 'PDFEMP',
    appraiseeId: 'PDFEMP',
    chain: ['PDFEMP', 'PDFSUP', 'PDFHOD'],
    currentStep: 2,
    currentStage: 2,
    status: 'completed',
    lockedStages: [],
    conflictCleared: {},
    formData: dataForStep(2),
    submissions: {
      0: { submittedBy: 'PDFEMP', submittedAt: '2026-01-01T00:00:00Z', data: dataForStep(0) },
      1: { submittedBy: 'PDFSUP', submittedAt: '2026-01-02T00:00:00Z', data: dataForStep(1) },
      2: { submittedBy: 'PDFHOD', submittedAt: '2026-01-03T00:00:00Z', data: dataForStep(2) },
    },
    auditLog: Array.from({ length: 6 }, (_, index) => ({
      id: `audit-${index}`,
      timestamp: `2026-01-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
      action: 'Appraisal updated',
      stage: 'review',
      actor: 'PDFSUP',
      device: 'Test',
      ip: '127.0.0.1',
      details: `Test audit note ${index + 1}`,
    })),
    influenceOverrides: [],
    flagged: null,
    finalScore: null,
    sla: {},
    formTemplate: template,
  };
  appraisal.scoreBreakdown = calculateTemplateScore(appraisal, template);
  const employee: any = {
    id: 'PDFEMP',
    name: 'Test Employee',
    systemRole: 'employee',
    department: 'Finance',
    jobRole: 'pdf-layout-test',
  };
  const role: any = { label: 'Finance role', department: 'Finance', sections: [] };
  const { doc } = await buildAppraisalPDF(appraisal, employee, role);
  const pageCount = doc.getNumberOfPages();
  assert.ok(pageCount <= 3, `standard multi-section appraisal PDF should fit within three pages, got ${pageCount}`);
  assert.ok(pageCount >= 2, 'the sample includes enough material to exercise the compact multi-page layout');
  const pageOperators = (doc as any).internal.pages.slice(1) as string[][];
  const allOperators = pageOperators.flat();
  const finalRatingOps = allOperators.filter(operator => operator.includes('FINAL RATING SCORE'));
  assert.equal(finalRatingOps.length, 1, 'PDF includes one final rating block');
  assert.ok(finalRatingOps[0].includes(' Tj'), 'PDF renders the final rating block visibly');
  const finalSectionIndex = allOperators.findIndex(operator => operator.includes('Section 3') && operator.includes('Behavioural Competencies'));
  const finalRatingIndex = allOperators.findIndex(operator => operator.includes('FINAL RATING SCORE'));
  assert.ok(finalSectionIndex >= 0 && finalRatingIndex > finalSectionIndex, 'final rating block appears below the final scored section');
  assert.ok(allOperators.some(operator => operator.includes(`${appraisal.scoreBreakdown.total.toFixed(1)} / 100`)), 'PDF includes the calculated final score');
  assert.ok(allOperators.some(operator => operator.includes('Timeline & Population')), 'PDF includes the timeline and population section');
  assert.ok(allOperators.some(operator => operator.includes('Appraisal Period')), 'PDF includes the appraisal period label');
  assert.ok(allOperators.some(operator => operator.includes('January')), 'PDF includes the configured appraisal period');
  assert.ok(allOperators.some(operator => operator.includes('PDF Generated At')), 'PDF includes its generated timestamp');
  assert.ok(allOperators.some(operator => operator.includes('Self Stage Populated')), 'PDF includes the self-stage population timestamp');
  assert.ok(allOperators.some(operator => operator.includes('Supervisor Stage Populated')), 'PDF includes the supervisor-stage population timestamp');
  console.log(`Representative appraisal report uses ${pageCount} pages`);
}

run().then(() => console.log('PDF export layout tests passed')).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
