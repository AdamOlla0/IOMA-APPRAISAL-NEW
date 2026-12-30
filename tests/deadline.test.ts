import assert from 'node:assert/strict';
import { runDeadlineEngine } from '../server/scheduler';
import { verifyAuditChain, audit } from '../server/helpers';
import { buildAppraisalChain } from '../src/appraisalEngine';

const DAY = 86400_000;
const t0 = new Date('2026-03-01T09:00:00Z');
const mkDb = () => ({
  users: [
    { id: 'HR1', name: 'HR', systemRole: 'hr_admin' }, { id: 'M1', name: 'Mgr', systemRole: 'supervisor', supervisorId: 'H1' },
    { id: 'H1', name: 'Head', systemRole: 'hod' }, { id: 'E1', name: 'Emp', systemRole: 'employee', supervisorId: 'M1' },
  ],
  settings: {}, logs: [] as any[], notifications: [] as any[], outbox: [] as any[],
  appraisals: { E1: { id: 'E1', employeeId: 'E1', chain: ['E1', 'M1', 'H1'], currentStep: 1, status: 'in_progress', sla: { 1: { stageEntryTime: t0.toISOString(), isStalled: false, warningSent: false } } } } as any,
});

const db = mkDb();
// day 4: within default 7-day SLA, reminder window (2 days before) not reached yet
assert.equal(runDeadlineEngine(db, new Date(t0.getTime() + 4 * DAY)), false);
// day 5.5: reminder to the writer
assert.equal(runDeadlineEngine(db, new Date(t0.getTime() + 5.5 * DAY)), true);
assert.ok(db.notifications.some(n => n.userId === 'M1' && n.type === 'reminder'));
// day 7.5: overdue -> writer and the writer's manager
runDeadlineEngine(db, new Date(t0.getTime() + 7.5 * DAY));
assert.ok(db.notifications.some(n => n.type === 'overdue' && n.userId === 'M1'));
assert.ok(db.notifications.some(n => n.type === 'overdue' && n.userId === 'H1'));
assert.equal(db.appraisals.E1.flagged, undefined);
// day 11: escalation to HR + STALLED flag
runDeadlineEngine(db, new Date(t0.getTime() + 11 * DAY));
assert.equal(db.appraisals.E1.flagged, 'STALLED');
assert.ok(db.notifications.some(n => n.type === 'escalation' && n.userId === 'HR1'));
// each rung fires once
const count = db.notifications.length;
runDeadlineEngine(db, new Date(t0.getTime() + 12 * DAY));
assert.equal(db.notifications.length, count);

// dispute window closes unchallenged results
const db2: any = mkDb();
db2.appraisals.E1 = { ...db2.appraisals.E1, status: 'completed', lifecycle: 'released', releasedAt: t0.toISOString() };
runDeadlineEngine(db2, new Date(t0.getTime() + 8 * DAY));
assert.equal(db2.appraisals.E1.lifecycle, 'closed');

// audit hash chain detects tampering
const log: any = { logs: [], appraisals: {} };
for (let i = 0; i < 5; i++) audit(log, { action: `A${i}`, actor: 'SYSTEM' });
assert.equal(verifyAuditChain(log.logs).ok, true);
log.logs[2].details = 'edited';
assert.equal(verifyAuditChain(log.logs).ok, false);

// chain: flat team and loops
const users: any[] = [{ id: 'A', systemRole: 'supervisor' }, { id: 'B', systemRole: 'employee', supervisorId: 'A' }];
assert.ok(buildAppraisalChain(users[1], users).errors.length > 0, 'strict mode rejects flat teams');
const flat = buildAppraisalChain(users[1], users, { allowShortChain: true });
assert.deepEqual(flat.chain, ['B', 'A']);
assert.ok((flat.warnings || []).length === 1);
const loop: any[] = [{ id: 'X', systemRole: 'employee', supervisorId: 'Y' }, { id: 'Y', systemRole: 'supervisor', supervisorId: 'X' }];
assert.ok(buildAppraisalChain(loop[0], loop).errors.length > 0, 'loops are rejected');
console.log('Deadline, audit-chain and chain-policy tests passed');
