// End-to-end API test. Start the server on a FRESH data dir first:
//   GPP_DATA_DIR=$(mktemp -d) PORT=3100 GPP_JWT_SECRET=$(openssl rand -hex 32) npm run dev
//   BASE_URL=http://localhost:3100 npm run test:integration
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const PW = 'Welcome123';

async function req(path, opts = {}) {
  const res = await fetch(BASE + path, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (err) {}
  return { ok: res.ok, status: res.status, body: json ?? text, headers: res.headers };
}
const H = token => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` });
const J = (method, token, body) => ({ method, headers: H(token), body: body === undefined ? undefined : JSON.stringify(body) });
const check = (cond, msg) => { if (!cond) throw new Error('FAILED: ' + msg); console.log('  ok  ' + msg); };

function stepForm(step, template, extra = {}, rating = 4) {
  const itemsFor = type => template.sections.filter(s => s.visible && s.type === type).flatMap(s => s.items.filter(i => i.visible !== false));
  const kraItems = itemsFor('kra');
  return {
    goals: [], justifications: {},
    keyAccountabilities: kraItems.map(i => ({ id: i.id, name: i.label, kpi: i.description || '', target: 100, score: '', weight: i.weight, selfAchievement: 80 })),
    kraRatings: step > 0 ? { [String(step)]: Object.fromEntries(kraItems.map(i => [i.id, rating])) } : {},
    technicalRatings: { [String(step)]: Object.fromEntries(itemsFor('technical').map(i => [i.id, rating])) },
    behaviouralRatings: { [String(step)]: Object.fromEntries(itemsFor('behavioural').map(i => [i.id, rating])) },
    comments: {}, ...extra,
  };
}

async function login(id, password = PW) {
  const r = await req('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staffId: id, password }) });
  if (!r.ok) throw new Error(`login failed for ${id}: ${JSON.stringify(r.body)}`);
  return r.body;
}

async function run() {
  const seed = Date.now();
  const id = p => `${p}${seed}`;
  const [EMP, EMP2, SUP, SUP2, HOD, SNR, HR, HR2, TP] = ['EMP', 'EMT', 'SUP', 'SUQ', 'HOD', 'SNR', 'HRA', 'HRB', 'TPX'].map(id);

  console.log('Setup and authentication');
  const status = await req('/api/status');
  if (status.body.initialized) throw new Error('Integration test requires a fresh, isolated database.');
  const weak = await req('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Admin', id: HR, password: 'abc' }) });
  check(weak.status === 400, 'weak admin password is rejected');
  const setup = await req('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'System Admin', id: HR, password: PW }) });
  check(setup.ok, 'setup succeeds with a valid password');

  check((await req('/api/appraisals')).status === 401, 'anonymous cannot read appraisals');
  check((await req('/api/logs')).status === 401, 'anonymous cannot read logs');
  check((await req('/api/form-templates?full=1')).status === 401, 'anonymous cannot read templates');
  const forged = 'gpp.' + Buffer.from(JSON.stringify({ userId: HR, role: 'hr_admin', iat: Date.now(), exp: Date.now() + 3600000 })).toString('base64') + '.AAAA';
  check((await req('/api/appraisals', { headers: { Authorization: `Bearer ${forged}` } })).status === 401, 'forged legacy token is rejected');
  const pub = await req('/api/bootstrap');
  check(pub.body.users.every(u => !('supervisorId' in u) && !('email' in u)) && Object.keys(pub.body.appraisals).length === 0, 'pre-login bootstrap exposes only a minimal directory and no appraisals');

  const admin = await login(HR);
  const A = admin.jwt;
  const catalog = await req('/api/form-templates?full=1', J('GET', A));
  const template = catalog.body.find(t => t.id === 'default' && t.status === 'published');
  check(!!template && !/petty|waste/i.test(JSON.stringify(template)), 'neutral default template is seeded (no organisation-specific KRAs)');

  const mk = (uid, name, role, sup, extra = {}) => req('/api/users', J('POST', A, { user: { id: uid, name, department: 'Sales', systemRole: role, supervisorId: sup, jobRole: 'default', ...extra }, password: PW }));
  const rs = [await mk(SNR, 'Senior', 'snr_hod'), await mk(HOD, 'Head', 'hod', SNR), await mk(SUP, 'Supervisor', 'supervisor', HOD), await mk(SUP2, 'Supervisor B', 'supervisor', HOD),
    await mk(EMP, 'Employee', 'employee', SUP), await mk(EMP2, 'Employee B', 'employee', SUP2), await mk(TP, 'Independent', 'third_party'), await mk(HR2, 'HR Two', 'hr_admin')];
  check(rs.every(r => r.ok), 'staff registered');
  check(rs[4].body.appraisalCreated, 'employee appraisal created with chain');
  check((await req('/api/users', J('POST', A, { user: { id: id('WK'), name: 'Weak Pw', department: 'Sales', systemRole: 'employee', supervisorId: SUP }, password: 'abc' }))).status === 400, 'weak staff password rejected');
  const gen = await req('/api/users', J('POST', A, { user: { id: id('GN'), name: 'Generated', department: 'Sales', systemRole: 'employee', supervisorId: SUP } }));
  check(gen.ok && gen.body.temporaryPassword, 'a temporary password is generated when HR sets none');

  const emp = await login(EMP), sup = await login(SUP), hod = await login(HOD), sup2 = await login(SUP2), tp = await login(TP), emp2 = await login(EMP2);
  const hr2 = await login(HR2);

  console.log('Read scoping');
  const own = await req('/api/appraisals', J('GET', emp.token));
  check(Object.keys(own.body).join() === EMP, 'employee sees only their own appraisal');
  const supList = await req('/api/appraisals', J('GET', sup.token));
  check(!!supList.body[EMP] && !supList.body[EMP2], 'supervisor sees own reports only');
  check((await req(`/api/appraisals/${EMP2}`, J('GET', emp.token))).status === 404, 'employee cannot open a colleague appraisal');
  check((await req('/api/logs', J('GET', emp.token))).body.every(l => l.actorId === EMP), 'employee log view is limited to own actions');
  check((await req('/api/users', J('GET', emp.token))).body.every(u => !u.email), 'staff contact details are hidden from non-HR');
  check((await req('/api/scoring-weights', J('GET', emp.token))).status === 403, 'weights are HR-only');

  console.log('Chain, locking and conflict declaration');
  const sub0 = await req(`/api/appraisals/${EMP}`, J('PUT', emp.token, { formData: stepForm(0, template), submit: true }));
  check(sub0.ok && sub0.body.appraisal.currentStep === 1 && sub0.body.appraisal.stageScoreBreakdowns?.[0]?.total > 0, 'self step submitted and scored');
  check(!(await req(`/api/appraisals/${EMP}`, J('PUT', emp.token, { formData: stepForm(0, template), submit: true }))).ok, 'employee cannot write out of turn');
  const noDecl = await req(`/api/appraisals/${EMP}`, J('PUT', sup.token, { formData: stepForm(1, template), submit: true }));
  check(noDecl.status === 422, 'reviewer cannot submit without the conflict declaration');
  check((await req(`/api/appraisals/${EMP}/conflict`, J('POST', emp.token, { hasConflict: false }))).status === 403, 'only chain reviewers can declare');
  const decl = await req(`/api/appraisals/${EMP}/conflict`, J('POST', sup.token, { hasConflict: false, note: 'Signed', stageKey: 'supervisor' }));
  check(decl.ok && decl.body.appraisal.conflict.length === 1, 'declaration is stored server-side');
  const bad = await req(`/api/appraisals/${EMP}`, J('PUT', sup.token, { formData: stepForm(1, template, {}, 99), submit: true }));
  check(bad.status === 422, 'out-of-range rating (99) is rejected');
  const tamper = stepForm(1, template);
  tamper.technicalRatings['0'] = { x: 5 };
  const sub1 = await req(`/api/appraisals/${EMP}`, J('PUT', sup.token, { formData: tamper, submit: true }));
  check(sub1.ok && sub1.body.appraisal.currentStep === 2, 'supervisor step submitted');
  check(JSON.stringify(sub1.body.appraisal.submissions[0].data.technicalRatings) === JSON.stringify(sub0.body.appraisal.submissions[0].data.technicalRatings), 'locked self-step ratings cannot be rewritten by a later writer');

  console.log('Optimistic concurrency, override and reopen');
  await req(`/api/appraisals/${EMP}/conflict`, J('POST', hod.token, { hasConflict: false, note: 'Signed' }));
  const stale = await req(`/api/appraisals/${EMP}`, J('PUT', hod.token, { formData: stepForm(2, template), baseRev: 1 }));
  check(stale.status === 409, 'stale revision is rejected (409)');
  check((await req(`/api/appraisals/${EMP}/override`, J('POST', emp.token, { action: 'force_reopen', reason: 'because I want' }))).status === 403, 'employee cannot override');
  check((await req(`/api/appraisals/${EMP}/override`, J('POST', tp.token, { action: 'force_reopen', reason: 'short' }))).status === 400, 'override needs a real reason');
  const reopen = await req(`/api/appraisals/${EMP}/override`, J('POST', tp.token, { action: 'force_reopen', reason: 'Supervisor rated the wrong person in error.' }));
  check(reopen.ok && reopen.body.appraisal.currentStep === 1 && reopen.body.appraisal.revisions.length === 1, 'force_reopen reopens the supervisor step and keeps a revision');
  const re1 = await req(`/api/appraisals/${EMP}`, J('PUT', sup.token, { formData: stepForm(1, template, {}, 3), submit: true }));
  check(re1.ok && re1.body.appraisal.currentStep === 2, 'supervisor resubmits');
  const reassign = await req(`/api/appraisals/${EMP}/reassign`, J('POST', A, { step: 2, newUserId: SNR, reason: 'HOD on leave' }));
  check(reassign.ok && reassign.body.appraisal.chain[2] === SNR && reassign.body.appraisal.chainVersion === 2, 'HR reassigns the HOD step; chain version bumps');
  check((await req(`/api/appraisals/${EMP}`, J('PUT', hod.token, { formData: stepForm(2, template), submit: true }))).status === 403, 'replaced reviewer can no longer write');
  const snr = await login(SNR);
  await req(`/api/appraisals/${EMP}/conflict`, J('POST', snr.token, { hasConflict: false, note: 'Signed' }));
  const sub2 = await req(`/api/appraisals/${EMP}`, J('PUT', snr.token, { formData: stepForm(2, template), submit: true }));
  check(sub2.ok && sub2.body.appraisal.status === 'completed' && sub2.body.appraisal.finalScore > 0, 'chain completes with a final score');
  check(sub2.body.appraisal.lifecycle === 'released', 'result is released to the employee (hold off by default)');
  check(!(await req(`/api/appraisals/${EMP}`, J('PUT', tp.token, { formData: stepForm(3, template), submit: true }))).ok, 'nobody can write after completion');

  console.log('Acknowledgement and dispute');
  check((await req(`/api/appraisals/${EMP}/acknowledge`, J('POST', sup.token, { response: 'agree' }))).status === 403, 'only the employee can acknowledge');
  const empView = await req(`/api/appraisals/${EMP}`, J('GET', emp.token));
  check(empView.body.finalScore > 0, 'employee sees the released score');
  check((await req(`/api/appraisals/${EMP}/dispute`, J('POST', emp.token, { reason: 'too short' }))).status === 400, 'dispute needs a substantive reason');
  const disp = await req(`/api/appraisals/${EMP}/dispute`, J('POST', emp.token, { reason: 'My Q3 delivery was not counted in the technical ratings.', items: ['technical'] }));
  check(disp.ok && disp.body.appraisal.dispute.status === 'pending' && disp.body.appraisal.lifecycle === 'disputed', 'dispute filed and stored');
  const before = disp.body.appraisal.finalScore;
  const techItem = template.sections.find(s => s.type === 'technical').items[0];
  const techSec = template.sections.find(s => s.type === 'technical');
  check((await req(`/api/appraisals/${EMP}/dispute/resolve`, J('POST', sup.token, { outcome: 'rejected', resolution: 'Not allowed to resolve' }))).status === 403, 'only HR resolves disputes');
  const resv = await req(`/api/appraisals/${EMP}/dispute/resolve`, J('POST', hr2.token, { outcome: 'partly_upheld', resolution: 'Q3 evidence accepted for item one.', adjustments: [{ sectionId: techSec.id, itemId: techItem.id, rating: 5 }] }));
  check(resv.ok && resv.body.appraisal.finalScore !== before && resv.body.appraisal.dispute.scoreBefore === before && resv.body.appraisal.lifecycle === 'resolved', 'dispute resolved; score recalculated; before/after recorded');
  check(resv.body.appraisal.revisions.some(r => r.kind === 'dispute_adjustment'), 'original ratings are preserved as a revision');

  console.log('Lifecycle, notifications, audit');
  const notes = await req('/api/notifications', J('GET', emp.token));
  check(notes.body.items.some(n => n.type === 'results_released') && notes.body.items.some(n => n.type === 'dispute_resolved'), 'in-app notifications were created');
  const logs = await req('/api/logs', J('GET', A));
  check(['Login', 'Step Submitted', 'Appraisal Completed', 'Dispute Filed', 'Dispute Resolved', 'Reviewer Reassigned', 'Override: force_reopen'].every(a => logs.body.some(l => l.action === a)), 'server wrote audit entries for every key action');
  const ver = await req('/api/audit/verify', J('GET', A));
  check(ver.body.ok === true && ver.body.checked > 10, `audit hash-chain verifies (${ver.body.checked} entries)`);
  const anal = await req('/api/analytics/summary', J('GET', A));
  check(anal.ok && anal.body.completed >= 1, 'analytics summary available to HR');

  console.log('Private notes and presets');
  const n1 = await req(`/api/notes/${EMP}`, J('POST', sup.token, { text: 'Closed month-end two days early.' }));
  check(n1.status === 201, 'supervisor can add a private note');
  check((await req(`/api/notes/${EMP}`, J('GET', sup.token))).body.length === 1, 'author reads own notes');
  check((await req(`/api/notes/${EMP}`, J('GET', A))).body.length === 0, 'notes are private to their author, even from HR');
  check((await req(`/api/notes/${EMP}`, J('POST', emp.token, { text: 'self note' }))).status === 404, 'an employee cannot note on themselves');
  const presets = await req('/api/presets', J('GET', A));
  check(presets.body.length >= 6, 'industry presets are listed');
  const fromPreset = await req('/api/form-templates', J('POST', A, { presetId: presets.body[1].id, id: id('ngo'), name: 'NGO form' }));
  check(fromPreset.status === 201 && fromPreset.body.ratingScale.max === 4 && fromPreset.body.status === 'draft', 'a preset creates an editable draft');
  const val = await req(`/api/form-templates/${fromPreset.body.id}/validate`, J('POST', A, {}));
  check(val.ok && val.body.simulation.length === 3, 'validate returns the scoring simulation');

  console.log('Org changes, soft delete, cycles');
  const move = await req(`/api/users/${EMP2}`, J('PATCH', A, { supervisorId: SUP }));
  check(move.ok, 'supervisor changed mid-cycle');
  const moved = await req(`/api/appraisals/${EMP2}`, J('GET', A));
  check(moved.body.chain[1] === SUP && moved.body.chainChanges.length === 1, 'in-flight chain follows the reporting line (V1 froze it)');
  check((await req(`/api/users/${SUP}`, J('PATCH', A, { supervisorId: EMP }))).status === 400, 'reporting loop is rejected');
  const del = await req(`/api/users/${SUP2}`, J('DELETE', A));
  check(del.ok && del.body.retained, 'deleting staff deactivates and retains history');
  check((await req('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staffId: SUP2, password: PW }) })).status === 401, 'deactivated user cannot sign in');
  check((await req(`/api/users/${HR}`, J('DELETE', A))).status === 400, 'HR cannot delete their own account');
  const hist = await req(`/api/appraisals/${EMP}/restart`, J('POST', A, { reason: 'Test restart' }));
  check(hist.ok, 'restart works');
  const archive = await req(`/api/appraisals/${EMP}/history`, J('GET', A));
  check(archive.body.length === 1 && archive.body[0].finalScore > 0, 'restart archived the previous result instead of wiping it');
  const cyc = await req('/api/cycles', J('POST', A, { name: 'Mid-year test', type: 'half-year' }));
  const launch = await req(`/api/cycles/${cyc.body.id}/launch`, J('POST', A));
  check(launch.ok && launch.body.created > 0, `cycle launched (${launch.body.created} appraisals created, ${launch.body.archived} archived)`);
  const health = await req('/api/chain-health', J('GET', A));
  check(health.ok && Array.isArray(health.body.issues), 'chain health report available');

  console.log('Policy: hold results and blind review');
  const pol = await req('/api/settings', J('PUT', A, { policy: { holdResults: true, blindReview: true, requireJustificationAtExtremes: true } }));
  check(pol.ok && pol.body.settings.policy.holdResults === true, 'HR can change organisation policy');
  check((await req('/api/settings', J('PUT', emp.token, { policy: { holdResults: false } }))).status === 403, 'only HR can change policy');
  const E3 = id('EMV');
  await mk(E3, 'Employee C', 'employee', SUP);
  const e3 = await login(E3);
  const ratings = r => stepForm(0, template, {}, r);
  const s0 = await req(`/api/appraisals/${E3}`, J('PUT', e3.token, { formData: ratings(5), submit: true }));
  check(s0.ok, 'employee C self-step submitted');
  const supBlind = await req(`/api/appraisals/${E3}`, J('GET', sup.token));
  check(supBlind.body.blindReview === true && !supBlind.body.submissions?.[0] && supBlind.body.formData.keyAccountabilities.every(r => r.selfAchievement === ''), 'blind review hides the self-assessment from the reviewer');
  await req(`/api/appraisals/${E3}/conflict`, J('POST', sup.token, { hasConflict: false }));
  const noJust = await req(`/api/appraisals/${E3}`, J('PUT', sup.token, { formData: stepForm(1, template, {}, 5), submit: true }));
  check(noJust.status === 422 && /justification/i.test(JSON.stringify(noJust.body)), 'extreme ratings need a written justification when policy requires it');
  const justFD = stepForm(1, template, {}, 5);
  justFD.justifications = Object.fromEntries(template.sections.flatMap(s => s.items).map(i => [i.id, 'Consistently exceeded the target all year.']));
  const s1 = await req(`/api/appraisals/${E3}`, J('PUT', sup.token, { formData: justFD, submit: true }));
  check(s1.ok, 'supervisor submits with justifications');
  const hodSeesMid = await req(`/api/appraisals/${E3}`, J('GET', emp.token === undefined ? A : (await login(E3)).token));
  check(hodSeesMid.body.resultsHidden === true && !hodSeesMid.body.submissions?.[1], 'employee cannot see reviewer ratings while the appraisal is in review');
  await req(`/api/appraisals/${E3}/conflict`, J('POST', hod.token, { hasConflict: false }));
  const s2 = await req(`/api/appraisals/${E3}`, J('PUT', hod.token, { formData: justFD.technicalRatings ? stepForm(2, template, { justifications: justFD.justifications }, 4) : {}, submit: true }));
  check(s2.ok && s2.body.appraisal.lifecycle === 'held', 'completed result is held for HR release');
  const held = await req(`/api/appraisals/${E3}`, J('GET', (await login(E3)).token));
  check(held.body.finalScore === null && held.body.resultsHidden === true, 'employee sees no score while results are held');
  check((await req(`/api/appraisals/${E3}/release`, J('POST', sup.token))).status === 403, 'only HR can release results');
  const rel = await req(`/api/appraisals/${E3}/release`, J('POST', A));
  check(rel.ok && rel.body.appraisal.lifecycle === 'released', 'HR releases the result');
  const after = await req(`/api/appraisals/${E3}`, J('GET', (await login(E3)).token));
  check(after.body.finalScore > 0, 'employee sees the score after release');
  await req('/api/settings', J('PUT', A, { policy: { holdResults: false, blindReview: false, requireJustificationAtExtremes: false } }));

  console.log('Password and lockout');
  const chg = await req('/api/me/password', J('POST', emp.token, { currentPassword: PW, newPassword: 'NewSecret99' }));
  check(chg.ok, 'user can change their own password');
  check((await req('/api/appraisals', J('GET', emp.token))).status === 401, 'old sessions end after a password change');
  let locked = false;
  for (let i = 0; i < 7; i++) { const r = await req('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staffId: TP, password: 'wrong' + i }) }); if (r.status === 429) locked = true; }
  check(locked, 'repeated failures lock the account temporarily');

  console.log('\nAll checks passed');
}

run().catch(err => { console.error(err); process.exit(1); });
