import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const port = 31991;
const origin = `http://127.0.0.1:${port}`;
const dataDir = await mkdtemp(path.join(os.tmpdir(), 'gpp-template-api-'));
const historicalAppraisal = {
  id: 'OLD001',
  employeeId: 'OLD001',
  status: 'completed',
  currentStage: 5,
  lockedStages: [],
  conflictCleared: {},
  formData: { keyAccountabilities: [{ id: 'historic-kra', name: 'Historic KRA', target: 100, score: 80 }] },
  auditLog: [],
  influenceOverrides: [],
  flagged: null,
  finalScore: 80,
  sla: {},
};
await writeFile(path.join(dataDir, 'db.json'), JSON.stringify({
  users: [],
  credentials: {},
  appraisals: { OLD001: historicalAppraisal },
  settings: { branding: { orgName: 'GLOBAL PLUS PUBLISHING' } },
  logs: [],
  questionnaires: [],
  scoringWeights: { retired: { version: 1 } },
  formTemplates: [{ id: 'retired-form', name: 'Retired Form', status: 'draft', version: 1, sections: [] }],
}));
const server = spawn(process.execPath, [path.resolve('node_modules/tsx/dist/cli.mjs'), 'server.ts'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(port), HMR_PORT: String(port + 1), GPP_DATA_DIR: dataDir },
  stdio: ['ignore', 'pipe', 'pipe'],
});

async function waitForServer() {
  for (let attempt = 0; attempt < 150; attempt++) {
    try {
      const response = await fetch(`${origin}/api/status`);
      if (response.ok) return;
    } catch {
      // Server is still starting.
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('Test server did not start.');
}

async function json(pathname: string, init: RequestInit = {}) {
  const response = await fetch(`${origin}${pathname}`, init);
  const body = await response.json().catch(() => ({}));
  return { response, body };
}

try {
  await waitForServer();
  const anonymous = await json('/api/form-templates');
  assert.equal(anonymous.response.status, 401, 'templates require a session');
  const setupRes = await json('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'ADMIN', name: 'Admin', password: 'secure-pass-123' }) });
  assert.ok(setupRes.response.ok, JSON.stringify(setupRes.body));
  const login = await json('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staffId: 'ADMIN', password: 'secure-pass-123' }) });
  assert.ok(login.response.ok);
  const cookie = login.response.headers.get('set-cookie')?.split(';')[0] || '';
  const authHeaders = { 'Content-Type': 'application/json', Cookie: cookie };
  const seeded = await json('/api/form-templates', { headers: authHeaders });
  assert.ok(seeded.response.ok && seeded.body.some((entry: any) => entry.id === 'default' && entry.status === 'published'));
  const seededFull = await json('/api/form-templates?full=1', { headers: authHeaders });
  const defaultForm = (seededFull.body as any[]).find((entry: any) => entry.id === 'default' && entry.status === 'published');
  assert.equal(defaultForm.sections[0].type, 'kra');
  assert.match(defaultForm.sections[0].title, /Key Result Areas \(KRA\)/i);
  const builtInIds = (seededFull.body as any[])
    .filter((entry: any) => entry.status === 'published')
    .map((entry: any) => entry.id)
    .sort();
  assert.deepEqual(builtInIds, [
    'data-entry-finance',
    'default',
    'drivers',
    'graphic',
    'hr-office-assistant',
    'junior-production-stitchmaster',
    'polar',
    'pre-press-manager',
    'prepress-junior',
    'store-executive',
    'supervisors-above-press',
    'utility-officers',
  ]);
  const sampleForm = (seededFull.body as any[]).find((entry: any) => entry.id === 'data-entry-finance');
  assert.ok(sampleForm.sections.find((section: any) => section.type === 'technical').items.some((item: any) => item.label === 'Accounting software'));
  assert.ok(!/petty|waste|treasury/i.test(JSON.stringify(defaultForm)), 'the generic default carries no organisation-specific content');
  assert.ok(!defaultForm.sections.some((section: any) => ['employee-comments', 'feedback-training'].includes(section.id)), 'built-in comment fields are not duplicated in the template');
  assert.ok(defaultForm.sections.filter((section: any) => section.type === 'narrative').every((section: any) => section.items.every((item: any) => !item.required)), 'uploaded-form narrative fields are optional');
  assert.ok((seededFull.body as any[]).every((entry: any) => !['treasury-manager', 'accounts-payable', 'store-manager'].includes(entry.id)));
  for (const form of (seededFull.body as any[]).filter((f: any) => f.status === 'published')) {
    const scoredSections = form.sections.filter((section: any) => section.visible && section.type !== 'narrative');
    assert.ok(Math.abs(scoredSections.reduce((total: number, section: any) => total + section.weight, 0) - 100) < 0.000001, `${form.name} has valid section weights`);
    for (const section of scoredSections) {
      assert.ok(Math.abs(section.items.reduce((total: number, item: any) => total + item.weight, 0) - 100) < 0.000001, `${form.name} / ${section.title} has valid item weights`);
    }
  }
  const migratedDb = JSON.parse(await readFile(path.join(dataDir, 'db.json'), 'utf-8'));
  assert.equal(migratedDb.uploadedFormCatalogVersion, 2);
  assert.equal(migratedDb.appraisals.OLD001.finalScore, 80, 'seeding preserves submitted appraisals');
  assert.equal(migratedDb.appraisals.OLD001.lifecycle, 'released', 'legacy completed appraisals migrate to a released lifecycle');
  assert.ok(migratedDb.formTemplates.some((t: any) => t.id === 'retired-form'), 'seeding never deletes an administrator template');

  const unauthorized = await json('/api/form-templates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'blocked', name: 'Blocked' }) });
  assert.equal(unauthorized.response.status, 401);


  const removedRole = await json('/api/users', { method: 'POST', headers: authHeaders, body: JSON.stringify({ user: { id: 'D1', name: 'Removed Role', systemRole: 'delegate', department: 'Finance' }, password: 'password-123' }) });
  assert.equal(removedRole.response.status, 400, 'removed Delegate role is rejected by the server');

  const invalidTheme = await json('/api/settings', { method: 'PUT', headers: authHeaders, body: JSON.stringify({ branding: { accentColor: 'blue' } }) });
  assert.equal(invalidTheme.response.status, 400);
  const savedTheme = await json('/api/settings', { method: 'PUT', headers: authHeaders, body: JSON.stringify({ branding: { accentColor: '#112233', secondaryColor: '#445566', themeMode: 'dark' } }) });
  assert.ok(savedTheme.response.ok);
  assert.equal(savedTheme.body.settings.branding.themeMode, 'dark');
  assert.equal(savedTheme.body.settings.branding.orgName, 'GLOBAL PLUS PUBLISHING', 'partial palette saves preserve existing branding');
  const streamController = new AbortController();
  const streamResponse = await fetch(`${origin}/api/settings/stream`, { signal: streamController.signal });
  const streamReader = streamResponse.body!.getReader();
  await streamReader.read(); // Initial settings event.
  await json('/api/settings', { method: 'PUT', headers: authHeaders, body: JSON.stringify({ branding: { accentColor: '#223344' } }) });
  const broadcast = await Promise.race([
    streamReader.read(),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Theme broadcast timed out.')), 2000)),
  ]);
  assert.match(new TextDecoder().decode(broadcast.value), /#223344/i, 'saved palette is broadcast to connected devices');
  streamController.abort();

  const created = await json('/api/form-templates', { method: 'POST', headers: authHeaders, body: JSON.stringify({ id: 'api-test', name: 'API Test Form', copyFrom: 'default' }) });
  assert.equal(created.response.status, 201);
  assert.equal(created.body.version, 1);

  const invalid = { ...created.body, sections: created.body.sections.map((section: any, index: number) => index === 0 ? { ...section, weight: 20 } : section) };
  await json('/api/form-templates/api-test/draft', { method: 'PUT', headers: authHeaders, body: JSON.stringify(invalid) });
  const rejected = await json('/api/form-templates/api-test/publish', { method: 'POST', headers: authHeaders, body: JSON.stringify({ version: 1 }) });
  assert.equal(rejected.response.status, 422);

  await json('/api/form-templates/api-test/draft', { method: 'PUT', headers: authHeaders, body: JSON.stringify(created.body) });
  const publishedV1 = await json('/api/form-templates/api-test/publish', { method: 'POST', headers: authHeaders, body: JSON.stringify({ version: 1 }) });
  assert.ok(publishedV1.response.ok);

  const catalog = await json('/api/form-templates', { headers: authHeaders });
  const assignable = (catalog.body as any[])
    .filter((entry: any) => entry.status === 'published')
    .reduce((latest: Record<string, any>, entry: any) => {
      if (!latest[entry.id] || entry.version > latest[entry.id].version) latest[entry.id] = entry;
      return latest;
    }, {});
  assert.ok(assignable['api-test'], 'published custom form appears in the assign catalog');
  assert.equal(assignable['api-test'].name, 'API Test Form');

  const v2 = await json('/api/form-templates', { method: 'POST', headers: authHeaders, body: JSON.stringify({ id: 'api-test', name: 'API Test Form', copyFrom: 'api-test' }) });
  assert.equal(v2.body.version, 2);
  const publishedV2 = await json('/api/form-templates/api-test/publish', { method: 'POST', headers: authHeaders, body: JSON.stringify({ version: 2 }) });
  assert.ok(publishedV2.response.ok);

  const users = [
    { id: 'SNR1', name: 'Senior HOD', systemRole: 'snr_hod', department: 'Finance', jobRole: 'api-test' },
    { id: 'HOD1', name: 'HOD', systemRole: 'hod', department: 'Finance', supervisorId: 'SNR1', jobRole: 'api-test' },
    { id: 'SUP1', name: 'Supervisor', systemRole: 'supervisor', department: 'Finance', supervisorId: 'HOD1', jobRole: 'api-test' },
    { id: 'EMP1', name: 'Employee', systemRole: 'employee', department: 'Finance', supervisorId: 'SUP1', jobRole: 'api-test' },
  ];
  for (const user of users) {
    const result = await json('/api/users', { method: 'POST', headers: authHeaders, body: JSON.stringify({ user, password: 'password-123' }) });
    assert.ok(result.response.ok, result.body.error || `Unable to create ${user.id}`);
  }
  let appraisals = await json('/api/appraisals', { headers: authHeaders });
  assert.equal(appraisals.body.EMP1.formTemplateVersion, 2);
  assert.equal(appraisals.body.EMP1.formTemplateId, 'api-test');
  assert.equal(appraisals.body.EMP1.formTemplate?.name, 'API Test Form');
  assert.ok((appraisals.body.EMP1.formTemplate?.sections || []).length > 0, 'assigned user receives the published form snapshot');
  const staff = await json('/api/users', { headers: authHeaders });
  assert.equal(staff.body.find((user: any) => user.id === 'EMP1')?.jobRole, 'api-test');

  const v3 = await json('/api/form-templates', { method: 'POST', headers: authHeaders, body: JSON.stringify({ id: 'api-test', name: 'API Test Form', copyFrom: 'api-test' }) });
  await json('/api/form-templates/api-test/publish', { method: 'POST', headers: authHeaders, body: JSON.stringify({ version: v3.body.version }) });
  appraisals = await json('/api/appraisals', { headers: authHeaders });
  assert.equal(appraisals.body.EMP1.formTemplateVersion, 2, 'active appraisal snapshot remains immutable');

  const restarted = await json('/api/appraisals/EMP1/restart', { method: 'POST', headers: authHeaders });
  assert.ok(restarted.response.ok);
  assert.equal(restarted.body.formTemplateVersion, 3, 'restart adopts latest published template');

  const archived = await json('/api/form-templates/api-test/archive', { method: 'POST', headers: authHeaders, body: JSON.stringify({ version: 1 }) });
  assert.equal(archived.body.status, 'archived');

  console.log('Form template API tests passed');
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    const stopped = once(server, 'close');
    server.kill();
    await stopped;
  }
  await rm(dataDir, { recursive: true, force: true });
}
