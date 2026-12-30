import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Appraisal, FormTemplateSection, JobRole, User } from './types';
import { BEHAVIOURAL, resolveWeights } from './data';
import { chainStepColumnLabel, computeScores, formatDisciplinaryDisplay, getRating } from './utils';
import {
  calculateTemplateScore,
  DEFAULT_PDF_REPORT_SETTINGS,
  ensureVisibleKraSection,
  isStandardCommentNarrativeSection,
  legacyWeightsFromTemplate,
} from './formTemplate';

export type PdfBranding = {
  orgName?: string;
  accentColor?: string;
  secondaryColor?: string;
  footerText?: string;
  logoDataUrl?: string | null;
  logoUrl?: string | null;
  showLogo?: boolean;
};

function hexToRgb(hex: string | undefined, fallback: [number, number, number]): [number, number, number] {
  const value = hex || '';
  if (!/^#[0-9a-f]{6}$/i.test(value)) return fallback;
  return [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16)) as [number, number, number];
}

function slugFile(value: string): string {
  return value.trim().replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'Appraisal_Report';
}

function formatTimestamp(value: unknown): string {
  if (!value) return 'Not recorded';
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString();
}

async function rasterizeLogo(src: string): Promise<string | null> {
  if (typeof document === 'undefined') return /^data:image\/(png|jpe?g)/i.test(src) ? src : null;
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const width = img.naturalWidth || 240;
        const height = img.naturalHeight || 80;
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function buildAppraisalPDF(appraisal: Appraisal, employee: User, role: JobRole, branding?: PdfBranding): Promise<{ doc: jsPDF; fileName: string }> {
  if (!appraisal || !employee || !role) {
    throw new Error('Missing appraisal, employee, or form template for PDF export.');
  }

  const report = { ...DEFAULT_PDF_REPORT_SETTINGS, ...(appraisal.formTemplate?.pdfReport || {}) };
  const generatedAt = new Date();
  const generatedAtLabel = formatTimestamp(generatedAt);
  const doc = new jsPDF({ orientation: report.orientation });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const primary = hexToRgb(branding?.accentColor, [249, 115, 22]);
  const secondary = hexToRgb(branding?.secondaryColor, [139, 92, 246]);
  const template = appraisal.formTemplate ? ensureVisibleKraSection(appraisal.formTemplate) : undefined;
  const chain = appraisal.chain || [employee.id];
  const weights = template ? legacyWeightsFromTemplate(template) : appraisal.scoringWeights || resolveWeights(employee.jobRole);
  const templateBreakdown = template ? calculateTemplateScore(appraisal, template) : undefined;
  const legacyScores = template ? undefined : computeScores(appraisal, role, weights);
  const totalScore = templateBreakdown?.total ?? legacyScores?.total ?? 0;
  const rating = templateBreakdown?.band
    ? { label: templateBreakdown.band.label }
    : appraisal.scoreBreakdown?.band
      ? { label: appraisal.scoreBreakdown.band.label }
      : legacyScores?.rating || getRating(totalScore);

  const sections = template?.sections.filter(section => section.visible && section.type !== 'narrative') || [];
  const kraSection = sections.find(section => section.type === 'kra');
  const showKra = Boolean(kraSection) || Number(weights.keyAccountabilities) > 0;
  const showTech = template ? sections.some(section => section.type === 'technical') : true;
  const showBehav = template ? sections.some(section => section.type === 'behavioural') : true;
  const categoryWeight = (type: FormTemplateSection['type'], legacyValue: number) => template
    ? sections.filter(section => section.type === type).reduce((sum, section) => sum + Number(section.weight || 0), 0)
    : legacyValue;

  const chainLength = Math.max(chain.length, 1);
  const decisiveSteps = templateBreakdown?.decisiveSteps
    || appraisal.scoreBreakdown?.decisiveSteps
    || [1];
  const reportSteps = report.includeReviewerColumns
    ? Array.from({ length: chainLength }, (_, step) => step)
    : decisiveSteps;
  const reviewerSteps = reportSteps.filter(step => step > 0 && step < chainLength);
  const tableSteps = report.includeReviewerColumns ? reportSteps : reviewerSteps.length ? reviewerSteps : reportSteps;
  const stepLabel = (step: number) => step === 0 ? 'Self' : chainStepColumnLabel(step);

  const submittedData = (step: number): any => {
    const submission = appraisal.submissions?.[step] || (appraisal.submissions as any)?.[String(step)];
    if (submission?.data) return submission.data;
    if (Number(appraisal.currentStep) === step && appraisal.formData) return appraisal.formData;
    return undefined;
  };
  const ratingMap = (data: any, field: 'technicalRatings' | 'behaviouralRatings' | 'kraRatings', step: number) => {
    const values = data?.[field] || {};
    return values[String(step)] && typeof values[String(step)] === 'object' ? values[String(step)] : values;
  };
  const ratingFor = (section: FormTemplateSection, itemId: string, step: number): string => {
    const data = submittedData(step);
    const generic = data?.sectionResponses?.[section.id]?.[itemId];
    let value: unknown = generic;
    if (generic === undefined) {
      const field = section.type === 'technical' ? 'technicalRatings'
        : section.type === 'behavioural' ? 'behaviouralRatings'
          : section.type === 'kra' ? 'kraRatings' : undefined;
      value = field ? ratingMap(data, field, step)?.[itemId] : undefined;
      if (section.type === 'kra' && value === undefined && step === 1) {
        value = (data?.keyAccountabilities || []).find((row: any) => row.id === itemId)?.reviewerRating;
      }
    }
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 0 ? String(numeric) : '—';
  };
  const itemScore = new Map(
    (templateBreakdown?.itemContributions || []).map(item => [`${item.sectionId}\u0000${item.itemId}`, item]),
  );
  const finalItemRating = (section: FormTemplateSection, itemId: string) => {
    const score = itemScore.get(`${section.id}\u0000${itemId}`);
    return score && score.rating > 0 ? score.rating.toFixed(1) : '—';
  };
  const kraRowsById = new Map(
    (appraisal.formData.keyAccountabilities || []).map(row => [row.id, row]),
  );
  const selfRowsById = new Map(
    ((submittedData(0)?.keyAccountabilities || appraisal.formData.keyAccountabilities || []) as any[]).map(row => [row.id, row]),
  );

  const logoSrc = branding?.showLogo === false ? '' : (branding?.logoDataUrl || branding?.logoUrl || '');
  const logoPng = logoSrc ? await rasterizeLogo(logoSrc) : null;
  const leftMargin = 12;
  const rightMargin = 12;
  const bottomMargin = 17;
  const compactHeader = (pageNumber: number) => {
    doc.setFillColor(...primary);
    doc.rect(0, 0, pageW, 4, 'F');
    if (pageNumber > 1) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(`${report.title}  |  ${employee.name} (${employee.id})`, leftMargin, 10);
    }
  };
  doc.setFillColor(...primary);
  doc.rect(0, 0, pageW, 5, 'F');
  doc.setFillColor(...secondary);
  doc.rect(0, 5, pageW, 1, 'F');

  let cursorY = 13;
  if (logoPng) {
    try {
      doc.addImage(logoPng, 'PNG', leftMargin, 10, 24, 14);
    } catch {
      // A malformed optional logo should not prevent the report from being exported.
    }
  }
  const titleX = logoPng ? 40 : leftMargin;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...primary);
  doc.text(branding?.orgName || 'Appraisal System', titleX, 14);
  doc.setTextColor(30, 41, 59);
  doc.setFontSize(15);
  doc.text(report.title, titleX, 22);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Generated ${generatedAtLabel}`, titleX, 28);
  cursorY = 34;

  type TableRow = Array<string | number>;
  const addTable = (title: string, head: string[], body: TableRow[], compact = false) => {
    if (body.length === 0) return;
    if (cursorY > pageH - 42) {
      doc.addPage();
      cursorY = 16;
      compactHeader(doc.getNumberOfPages());
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(compact ? 9 : 10);
    doc.setTextColor(30, 41, 59);
    const titleLines = doc.splitTextToSize(title, pageW - leftMargin - rightMargin);
    doc.text(titleLines, leftMargin, cursorY);
    cursorY += titleLines.length * (compact ? 4 : 4.5) + 2;
    autoTable(doc, {
      startY: cursorY,
      head: [head],
      body,
      theme: 'striped',
      margin: { top: 15, bottom: bottomMargin, left: leftMargin, right: rightMargin },
      styles: {
        font: 'helvetica',
        fontSize: compact ? 7 : 8,
        cellPadding: compact ? 1.15 : 1.6,
        overflow: 'linebreak',
        valign: 'middle',
      },
      headStyles: { fillColor: primary, textColor: 255, fontStyle: 'bold', fontSize: compact ? 7 : 8 },
      alternateRowStyles: { fillColor: [245, 247, 250] },
      didDrawPage: () => compactHeader(doc.getNumberOfPages()),
    });
    const tableDoc = doc as jsPDF & { lastAutoTable?: { finalY: number } };
    cursorY = (tableDoc.lastAutoTable?.finalY ?? cursorY) + (compact ? 4 : 6);
  };

  let sectionSummary: TableRow[];
  if (template) {
    sectionSummary = sections.map(section => [
        section.title,
        `${Number(section.weight).toFixed(1)}%`,
        `${Number(templateBreakdown?.sectionTotals[section.id] || 0).toFixed(1)}`,
    ]);
  } else {
    sectionSummary = [];
    if (showKra) sectionSummary.push(['Key Result Areas (KRA)', `${Number(weights.keyAccountabilities).toFixed(1)}%`, `${Number(legacyScores?.s1 || 0).toFixed(1)}`]);
    if (showTech) sectionSummary.push(['Technical Skills / Job Duties', `${Number(weights.technical).toFixed(1)}%`, `${Number(legacyScores?.s2 || 0).toFixed(1)}`]);
    if (showBehav) sectionSummary.push(['Behavioural Competencies', `${Number(weights.behavioural).toFixed(1)}%`, `${Number(legacyScores?.s3 || 0).toFixed(1)}`]);
  }
  const summaryBody: TableRow[] = [
    ['Employee', employee.name],
    ['Staff ID', employee.id],
    ['Department', employee.department],
    ['Role / Form', template?.name || role.label],
    ['Appraisal Period', appraisal.formData.appraisalPeriod?.trim() || 'Not provided'],
    ...sectionSummary.map(row => [`${row[0]} (${row[1]} weight)`, `${row[2]} / ${row[1]}`]),
    ['Final Score', `${totalScore.toFixed(1)} / 100`],
    ['Performance Rating', rating?.label || 'N/A'],
    ['Disciplinary Record', formatDisciplinaryDisplay(appraisal.formData.disciplinaryRecord, appraisal.formData.disciplinaryDetails)],
  ];
  addTable('Appraisal Summary', ['Item', 'Result'], summaryBody);

  const savedSubmissions = Object.entries(appraisal.submissions || {})
    .map(([step, submission]) => ({ step: Number(step), submission }))
    .filter(entry => Number.isInteger(entry.step) && Boolean(entry.submission?.submittedAt))
    .sort((a, b) => new Date(a.submission.submittedAt).getTime() - new Date(b.submission.submittedAt).getTime());
  const auditTimestamps = (appraisal.auditLog || [])
    .filter(entry => Boolean(entry.timestamp))
    .map(entry => entry.timestamp)
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  const firstRecordedAt = savedSubmissions[0]?.submission.submittedAt || auditTimestamps[0];
  const lastRecordedAt = appraisal.updatedAt || savedSubmissions[savedSubmissions.length - 1]?.submission.submittedAt || auditTimestamps[auditTimestamps.length - 1];
  const timelineRows: TableRow[] = [
    ['Appraisal Period', appraisal.formData.appraisalPeriod?.trim() || 'Not provided'],
    ['Date of Employment', appraisal.formData.comments?.employmentDate?.trim() || 'Not provided'],
    ['Cycle Created At', formatTimestamp(appraisal.createdAt || firstRecordedAt)],
    ['First Recorded Population', formatTimestamp(firstRecordedAt)],
    ['Last Populated / Saved At', formatTimestamp(lastRecordedAt)],
    ['PDF Generated At', generatedAtLabel],
    ...savedSubmissions.map(({ step, submission }) => [
      `${stepLabel(step)} Stage Populated / Submitted (${submission.submittedBy})`,
      formatTimestamp(submission.submittedAt),
    ] as TableRow),
  ];
  addTable('Timeline & Population', ['Event', 'Date / Time'], timelineRows, true);
  if (report.includeScoreBreakdown && templateBreakdown && template) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    const formula = 'Calculation: each item rating is normalized to the form rating scale, weighted within its section, then multiplied by the section weight. Section contributions sum to the final score.';
    const formulaLines = doc.splitTextToSize(formula, pageW - leftMargin - rightMargin);
    if (cursorY + formulaLines.length * 3.5 > pageH - bottomMargin) {
      doc.addPage();
      cursorY = 16;
      compactHeader(doc.getNumberOfPages());
    }
    doc.text(formulaLines, leftMargin, cursorY);
    cursorY += formulaLines.length * 3.5 + 3;
  }

  const goals = appraisal.formData.goals || [];
  if (report.includeGoals && goals.length > 0) {
    addTable('Goals & Agreements', ['#', 'Goal', 'Agreed'], goals.map((goal, index) => [
      String(index + 1),
      goal.text,
      goal.agreed ? 'Yes' : 'No',
    ]), true);
  }

  let categoryNumber = 0;
  const nextSectionTitle = (title: string, weight: number) => {
    categoryNumber++;
    return `Section ${categoryNumber} — ${title} (${weight.toFixed(1)}% of total)`;
  };
  if (report.includeKra && showKra) {
    const kraTitle = nextSectionTitle(kraSection?.title || 'Key Result Areas (KRA)', categoryWeight('kra', weights.keyAccountabilities));
    const templateKraItems = kraSection?.items.filter(item => item.visible !== false) || [];
    const rows: TableRow[] = templateKraItems.length > 0
      ? templateKraItems.map((item, index) => {
          const row = kraRowsById.get(item.id);
          const selfRow = selfRowsById.get(item.id);
          const selfRaw = selfRow?.selfAchievement ?? selfRow?.score ?? '';
          const selfLabel = selfRaw === '' || selfRaw === undefined || selfRaw === null ? '—' : `${String(selfRaw).replace(/%$/, '')}%`;
          const reviewerRatings = report.includeReviewerColumns
            ? reviewerSteps.map(step => ratingFor(kraSection!, item.id, step))
            : [finalItemRating(kraSection!, item.id)];
          return [
            String(index + 1),
            `${item.label}${item.description ? `\n${item.description}` : row?.kpi ? `\n${row.kpi}` : ''}`,
            `${Number(item.weight).toFixed(1)}%`,
            selfLabel,
            ...reviewerRatings,
            ...(report.includeReviewerColumns ? [finalItemRating(kraSection!, item.id)] : []),
          ];
        })
      : (appraisal.formData.keyAccountabilities || []).map((row, index) => {
          const selfRaw = row.selfAchievement ?? row.score ?? '';
          const selfLabel = selfRaw === '' || selfRaw === undefined || selfRaw === null ? '—' : `${String(selfRaw).replace(/%$/, '')}%`;
          const finalRating = kraSection
            ? finalItemRating(kraSection, row.id)
            : String(row.reviewerRating || '—');
          const reviewerRatings = report.includeReviewerColumns
            ? reviewerSteps.map(step => kraSection ? ratingFor(kraSection, row.id, step) : '—')
            : [finalRating];
          return [
            String(index + 1),
            `${row.name}${row.kpi ? `\n${row.kpi}` : ''}`,
            `${Number(row.weight || 0).toFixed(1)}%`,
            selfLabel,
            ...reviewerRatings,
            ...(report.includeReviewerColumns ? [finalRating] : []),
          ];
        });
    const kraHead = ['#', 'Key Result Area / KPI', 'Weight', 'Self'];
    kraHead.push(...(report.includeReviewerColumns ? reviewerSteps.map(stepLabel) : ['Final']));
    if (report.includeReviewerColumns) kraHead.push('Final');
    addTable(kraTitle, kraHead, rows, true);
  }

  const addScoredSection = (section: FormTemplateSection, title: string, indexOffset = 0) => {
    const items = section.items.filter(item => item.visible !== false);
    if (items.length === 0) return;
    const titleText = nextSectionTitle(section.title || title, Number(section.weight));
    const head = ['#', 'Competency / Measure'];
    if (report.includeReviewerColumns) head.push(...tableSteps.map(stepLabel), 'Final');
    else head.push('Final');
    const body = items.map((item, index) => [
      String(index + indexOffset + 1),
      item.label,
      ...(report.includeReviewerColumns
        ? [...tableSteps.map(step => ratingFor(section, item.id, step)), finalItemRating(section, item.id)]
        : [finalItemRating(section, item.id)]),
    ]);
    addTable(titleText, head, body, true);
  };

  if (template) {
    for (const section of sections) {
      if (section.type === 'kra' || (section.type === 'technical' && !report.includeTechnical) ||
          (section.type === 'behavioural' && !report.includeBehavioural)) continue;
      addScoredSection(section, section.title);
    }
  } else {
    if (report.includeTechnical && showTech) {
      const competencies = role.sections.flatMap(section => section.competencies);
      const head = ['#', 'Competency', ...(report.includeReviewerColumns ? tableSteps.map(stepLabel) : []), 'Final'];
      addTable(nextSectionTitle('Technical Skills / Job Duties', categoryWeight('technical', weights.technical)), head,
        competencies.map((item, index) => {
          const ratings = tableSteps.map(step => ratingMap(submittedData(step), 'technicalRatings', step)?.[item.id] || '—');
          const final = ratings.map(Number).filter(value => value > 0);
          return [
            String(index + 1),
            item.name,
            ...(report.includeReviewerColumns ? ratings : []),
            final.length ? (final.reduce((sum, value) => sum + value, 0) / final.length).toFixed(1) : '—',
          ];
        }), true);
    }
    if (report.includeBehavioural && showBehav) {
      const head = ['#', 'Competency', ...(report.includeReviewerColumns ? tableSteps.map(stepLabel) : []), 'Final'];
      addTable(nextSectionTitle('Behavioural Competencies', categoryWeight('behavioural', weights.behavioural)), head,
        BEHAVIOURAL.map((item, index) => {
          const ratings = tableSteps.map(step => ratingMap(submittedData(step), 'behaviouralRatings', step)?.[item.id] || '—');
          const final = ratings.map(Number).filter(value => value > 0);
          return [
            String(index + 1),
            item.name,
            ...(report.includeReviewerColumns ? ratings : []),
            final.length ? (final.reduce((sum, value) => sum + value, 0) / final.length).toFixed(1) : '—',
          ];
        }), true);
    }
  }

  if (report.includeNarrative && template) {
    for (const section of template.sections.filter(entry =>
      entry.visible && entry.type === 'narrative' && !isStandardCommentNarrativeSection(entry))) {
      const items = section.items.filter(item => item.visible !== false);
      if (items.length === 0) continue;
      const steps = report.includeReviewerColumns ? tableSteps : decisiveSteps;
      addTable(section.title, ['Field', ...(report.includeReviewerColumns ? steps.map(stepLabel) : ['Response'])],
        items.map(item => [
          item.label,
          ...(report.includeReviewerColumns
            ? steps.map(step => String(submittedData(step)?.sectionResponses?.[section.id]?.[item.id] ?? '—'))
            : [String(steps.map(step => submittedData(step)?.sectionResponses?.[section.id]?.[item.id]).find(value => value !== undefined && value !== '') ?? '—')]),
        ]), true);
    }
  }

  if (report.includeComments) {
    const commentRows: TableRow[] = [];
    if (String(appraisal.formData.employeeComments || '').trim()) {
      commentRows.push(['Employee Comments', appraisal.formData.employeeComments!]);
    }
    if (String(appraisal.formData.feedbackAndTraining || '').trim()) {
      commentRows.push(['Supervisor Feedback & Development Needs', appraisal.formData.feedbackAndTraining!]);
    }
    const disciplinary = formatDisciplinaryDisplay(appraisal.formData.disciplinaryRecord, appraisal.formData.disciplinaryDetails);
    if (disciplinary && disciplinary !== '—') commentRows.push(['Disciplinary Record', disciplinary]);
    if (commentRows.length > 0) addTable('Comments & Manager Notes', ['Field', 'Response'], commentRows, true);
  }

  if (report.includeAuditTrail && (appraisal.auditLog || []).length > 0) {
    addTable('Audit Trail', ['Date / Time', 'User', 'Stage', 'Action', 'Notes'], appraisal.auditLog.map(log => [
      formatTimestamp(log.timestamp),
      log.actor,
      log.stage,
      log.action,
      log.details || '',
    ]), true);
  }

  if (report.includeSignatures && chain.length > 0) {
    addTable('Approvals & Signatures', ['Role', 'Name / Staff ID', 'Signature', 'Date / Time'],
      chain.map((userId, step) => [
        step === 0 ? 'Employee' : chainStepColumnLabel(step),
        userId,
        '',
        formatTimestamp(appraisal.submissions?.[step]?.submittedAt || (appraisal.submissions as any)?.[String(step)]?.submittedAt),
      ]), true);
  }

  // Keep the final rating attached to the end of the report body. This makes it
  // visible below the last section even when the report spans multiple pages.
  const finalRatingHeight = 28;
  if (cursorY > pageH - bottomMargin - finalRatingHeight) {
    doc.addPage();
    cursorY = 16;
    compactHeader(doc.getNumberOfPages());
  }
  doc.setFillColor(...primary);
  doc.roundedRect(leftMargin, cursorY, pageW - leftMargin - rightMargin, finalRatingHeight, 3, 3, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('FINAL RATING SCORE', leftMargin + 6, cursorY + 9);
  doc.setFontSize(15);
  doc.text(`${totalScore.toFixed(1)} / 100`, pageW - rightMargin - 6, cursorY + 10, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Performance Rating: ${rating?.label || 'N/A'}`, leftMargin + 6, cursorY + 20);

  const footer = branding?.footerText || report.footerText || '';
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(110, 110, 110);
    const footerText = `${footer}  |  Page ${page} of ${pageCount}`;
    const footerWidth = pageW - leftMargin - rightMargin - 55;
    const footerLine = doc.splitTextToSize(footerText, footerWidth)[0] || '';
    doc.text(footerLine, leftMargin, pageH - 7);
  }

  return {
    doc,
    fileName: `${slugFile(report.title)}_${employee.name.replace(/\s+/g, '_')}_${generatedAt.toISOString().split('T')[0]}.pdf`,
  };
}

export async function exportAppraisalPDF(appraisal: Appraisal, employee: User, role: JobRole, branding?: PdfBranding): Promise<number> {
  const { doc, fileName } = await buildAppraisalPDF(appraisal, employee, role, branding);
  const pageCount = doc.getNumberOfPages();
  doc.save(fileName);
  return pageCount;
}
