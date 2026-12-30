import { audit, getPolicy, hrAdmins, notify, userById } from './helpers';

const DAY = 86400_000;

/**
 * Deadline engine. V1 read legacy fields and never fired. This version works on the chain model:
 * every step has a stageEntryTime; the active step is due stageDueDays later.
 *   - reminder   : N days before due   -> writer
 *   - overdue    : past due            -> writer + their manager
 *   - escalation : overdue + N days    -> HR, appraisal flagged STALLED
 * Each rung fires once per step (flags live on the sla entry).
 */
export function runDeadlineEngine(db: any, now = new Date()): boolean {
  const policy = getPolicy(db);
  let changed = false;
  for (const [empId, a] of Object.entries(db.appraisals || {}) as [string, any][]) {
    if (a.status === 'completed' || !Array.isArray(a.chain) || a.chain.length === 0) continue;
    const step = Number.isInteger(a.currentStep) ? a.currentStep : 0;
    a.sla = a.sla || {};
    if (!a.sla[step]) { a.sla[step] = { stageEntryTime: a.updatedAt || a.createdAt || now.toISOString(), isStalled: false, warningSent: false }; changed = true; }
    const sla = a.sla[step];
    const due = new Date(sla.stageEntryTime).getTime() + policy.stageDueDays * DAY;
    const writerId = a.writerOverride?.[step] || a.chain[step];
    const writer = userById(db, writerId);
    const appraisee = userById(db, empId);
    const label = `${appraisee?.name || empId}`;
    const t = now.getTime();

    if (!sla.reminderSent && t >= due - policy.reminderDaysBeforeDue * DAY && t < due) {
      sla.reminderSent = true; changed = true;
      notify(db, { userIds: [writerId], type: 'reminder', title: 'Appraisal due soon', body: `The appraisal for ${label} is due in ${Math.max(1, Math.ceil((due - t) / DAY))} day(s).`, appraisalId: empId });
    }
    if (!sla.overdueSent && t >= due) {
      sla.overdueSent = true; sla.warningSent = true; changed = true;
      const managerId = writer?.supervisorId?.toUpperCase();
      notify(db, { userIds: [writerId, ...(managerId ? [managerId] : [])], type: 'overdue', title: 'Appraisal overdue', body: `The appraisal for ${label} is overdue (waiting on ${writer?.name || writerId}).`, appraisalId: empId });
      audit(db, { action: 'SLA_WARNING', actor: 'SYSTEM', stage: `step ${step}`, appraisalId: undefined, details: `Step ${step} for ${empId} is past its due date.` });
    }
    if (!sla.escalated && t >= due + policy.escalateAfterOverdueDays * DAY) {
      sla.escalated = true; sla.isStalled = true; a.flagged = a.flagged && a.flagged !== 'STALLED' ? a.flagged : 'STALLED'; changed = true;
      notify(db, { userIds: hrAdmins(db), type: 'escalation', title: 'Appraisal stalled', body: `${label} has been waiting on ${writer?.name || writerId} for more than ${policy.stageDueDays + policy.escalateAfterOverdueDays} days.`, appraisalId: empId });
      audit(db, { action: 'SLA_STALL', actor: 'SYSTEM', stage: `step ${step}`, details: `Appraisal for ${empId} has stalled at step ${step}.` });
    }
  }

  // Dispute / acknowledgement window: close results nobody challenged.
  for (const [empId, a] of Object.entries(db.appraisals || {}) as [string, any][]) {
    if (a.status !== 'completed' || !['released', 'acknowledged'].includes(a.lifecycle)) continue;
    const end = new Date(a.releasedAt || a.completedAt || a.updatedAt).getTime() + policy.disputeWindowDays * DAY;
    if (now.getTime() >= end) {
      a.lifecycle = 'closed'; changed = true;
      audit(db, { action: 'Appraisal Closed', actor: 'SYSTEM', appraisalId: empId, details: `Dispute window of ${policy.disputeWindowDays} days elapsed.` });
    }
  }
  return changed;
}

/** Sends queued notification emails when SMTP_* settings and the optional nodemailer package are present. */
export async function processOutbox(db: any): Promise<boolean> {
  if (!process.env.SMTP_HOST) return false;
  const pending = (db.outbox || []).filter((o: any) => !o.sentAt && (o.attempts || 0) < 5).slice(0, 20);
  if (pending.length === 0) return false;
  let transporter: any;
  try {
    const moduleName = 'nodemailer';
    const nodemailer: any = await import(moduleName);
    transporter = (nodemailer.default || nodemailer).createTransport({
      host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT) || 587, secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  } catch { return false; }
  for (const mail of pending) {
    mail.attempts = (mail.attempts || 0) + 1;
    try {
      await transporter.sendMail({ from: process.env.SMTP_FROM || 'appraisals@localhost', to: mail.to, subject: mail.subject, text: mail.text });
      mail.sentAt = new Date().toISOString();
    } catch (e: any) { mail.lastError = String(e?.message || e).slice(0, 200); }
  }
  return true;
}
