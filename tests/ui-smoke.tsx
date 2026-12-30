// Renders the real V2 UI in jsdom against a running server and walks each role through its key screens.
//   GPP_DATA_DIR=$(mktemp -d) PORT=3100 GPP_JWT_SECRET=$(openssl rand -hex 32) npm run dev
//   BASE_URL=http://localhost:3100 npm run test:ui
import { JSDOM } from 'jsdom';

const BASE = process.env.BASE_URL || 'http://localhost:3100';
const PW = 'Welcome123';
const realFetch = globalThis.fetch;
let jar = '';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: BASE, pretendToBeVisual: true });
const g: any = globalThis;
g.window = dom.window; g.document = dom.window.document; g.HTMLElement = dom.window.HTMLElement; g.Node = dom.window.Node; g.Event = dom.window.Event;
g.KeyboardEvent = dom.window.KeyboardEvent; g.MouseEvent = dom.window.MouseEvent; g.getComputedStyle = dom.window.getComputedStyle;
Object.defineProperty(g, 'navigator', { value: dom.window.navigator, configurable: true });
g.localStorage = dom.window.localStorage; g.sessionStorage = dom.window.sessionStorage;
g.IS_REACT_ACT_ENVIRONMENT = false;
dom.window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as any; g.matchMedia = dom.window.matchMedia;
dom.window.scrollTo = (() => {}) as any; g.scrollTo = dom.window.scrollTo;
class FakeES { onmessage: any; constructor(_u: string) {} close() {} } ; g.EventSource = FakeES; dom.window.EventSource = FakeES as any;
g.requestAnimationFrame = (cb: any) => setTimeout(cb, 0);
dom.window.URL.createObjectURL = () => 'blob:x';

g.fetch = async (url: string, init: any = {}) => {
  const headers = { ...(init.headers || {}), ...(jar ? { cookie: jar } : {}) };
  const res = await realFetch(url.startsWith('http') ? url : BASE + url, { ...init, headers });
  const sc = (res.headers as any).getSetCookie?.() || [];
  for (const c of sc) { const [kv] = c.split(';'); const [k] = kv.split('='); jar = jar.split('; ').filter(x => x && !x.startsWith(k + '=')).concat(/=;|=$|Expires=Thu, 01 Jan 1970/.test(c) && kv.endsWith('=') ? [] : [kv]).join('; '); }
  return res;
};

const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { default: V2App } = await import('../src/v2/App');

const errors: string[] = [];
const origError = console.error;
console.error = (...a: any[]) => { const m = a.map(String).join(' '); if (!/not wrapped in act|IS_REACT_ACT_ENVIRONMENT|Download the React DevTools|A future version/.test(m)) errors.push(m.slice(0, 300)); };

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const text = () => document.body.textContent || '';
async function until(cond: () => boolean, label: string, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (cond()) return; await sleep(60); }
  throw new Error(`Timed out waiting for: ${label}\n--- page text ---\n${text().slice(0, 600)}\n--- console errors ---\n${errors.slice(-3).join('\n')}`);
}
const ok = (m: string) => console.log('  ok  ' + m);

async function api(path: string, method = 'GET', body?: any, cookie = jar) {
  const r = await realFetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = (r.headers as any).getSetCookie?.() || [];
  return { status: r.status, body: await r.json().catch(() => null), cookie: sc.map((c: string) => c.split(';')[0]).join('; ') };
}
const changed = new Set<string>();
async function loginApi(id: string, pw = PW) {
  if (changed.has(id)) { const r0 = await api('/api/login', 'POST', { staffId: id, password: pw + 'x9' }, ''); return r0.cookie; }
  const r = await api('/api/login', 'POST', { staffId: id, password: pw }, '');
  if (r.status !== 200) throw new Error('login failed ' + id);
  if (r.body?.mustChangePassword) { // accounts created by HR must choose their own password first
    const c = await api('/api/me/password', 'POST', { currentPassword: pw, newPassword: pw + 'x9' }, r.cookie);
    if (c.status !== 200) throw new Error('password change failed ' + id);
    changed.add(id);
    return c.cookie;
  }
  return r.cookie;
}

let root: any = null;
async function mount(cookie: string, path: string) {
  if (root) { root.unmount(); root = null; }
  document.getElementById('root')!.innerHTML = '';
  jar = cookie;
  window.history.pushState({}, '', path);
  root = createRoot(document.getElementById('root')!);
  root.render(React.createElement(V2App));
}

async function main() {
  const seed = Date.now();
  const id = (p: string) => `${p}${seed}`;
  const [HR, SNR, HOD, SUP, EMP, TP] = ['UHR', 'USN', 'UHD', 'USP', 'UEM', 'UTP'].map(id);

  console.log('Boot and sign-in');
  await mount('', '/');
  await until(() => text().includes('Set up your portal'), 'first-run setup screen');
  ok('fresh install shows the setup screen');
  const setup = await api('/api/setup', 'POST', { name: 'Admin User', id: HR, password: PW }, '');
  if (setup.status !== 200) throw new Error('setup failed');
  await mount('', '/');
  await until(() => text().includes('Sign in') && !text().includes('Set up your portal'), 'login page');
  ok('login page renders with no staff directory');
  if (/Admin User/.test(text())) throw new Error('login page leaks the staff directory');

  // drive the real login form
  const setVal = (el: HTMLInputElement, v: string) => { const set = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!; set.call(el, v); el.dispatchEvent(new dom.window.Event('input', { bubbles: true })); };
  const inputs = [...document.querySelectorAll('input')] as HTMLInputElement[];
  setVal(inputs[0], HR); setVal(inputs[1], 'wrong-password');
  (document.querySelector('button[type=submit]') as HTMLButtonElement).click();
  await until(() => /Invalid staff ID or password/.test(text()), 'login error message');
  ok('wrong password shows a clear error');
  setVal(([...document.querySelectorAll('input')] as HTMLInputElement[])[1], PW);
  (document.querySelector('button[type=submit]') as HTMLButtonElement).click();
  await until(() => text().includes('Control room'), 'HR control room after login');
  ok('HR signs in through the form and lands on the control room');

  const adminCookie = jar;
  const mk = (uid: string, name: string, role: string, sup?: string) => api('/api/users', 'POST', { user: { id: uid, name, department: 'Operations', systemRole: role, supervisorId: sup, jobRole: 'default' }, password: PW }, adminCookie);
  await mk(SNR, 'Sena Senior', 'snr_hod'); await mk(HOD, 'Hadiza Head', 'hod', SNR); await mk(SUP, 'Sule Supervisor', 'supervisor', HOD); await mk(EMP, 'Ebi Employee', 'employee', SUP); await mk(TP, 'Tola Independent', 'third_party');

  console.log('HR screens');
  for (const [path, expect] of [['/people', 'Directory'], ['/cycles', 'Cycles'], ['/templates', 'Appraisal forms'], ['/reports', 'Reports'], ['/audit', 'Audit log'], ['/settings', 'Settings'], ['/team', 'All appraisal'], ['/me', 'Profile and security']] as const) {
    await mount(adminCookie, path);
    await until(() => text().includes(expect), `${path} → ${expect}`);
    ok(`${path} renders`);
  }
  await mount(adminCookie, '/people'); await until(() => text().includes('Ebi Employee'), 'directory lists staff'); ok('directory lists registered staff');
  await mount(adminCookie, '/templates');
  await until(() => /Form builder/.test(text()) && /General Staff Appraisal/.test(text()), 'form builder loads templates', 10000); ok('form builder loads the template catalogue');

  console.log('Employee self-appraisal');
  const empCookie = await loginApi(EMP);
  await mount(empCookie, '/');
  await until(() => text().includes('Hello, Ebi') && text().includes('Start self-appraisal'), 'employee home with call to action'); ok('employee home shows the next action');
  await mount(empCookie, `/appraisals/${EMP}`);
  await until(() => text().includes('Review and submit') && document.querySelectorAll('input[type=number]').length > 0, 'self-appraisal workspace'); ok('workspace shows sections, KRA inputs and the submit step');
  const pct = document.querySelector('input[type=number]') as HTMLInputElement;
  setVal(pct, '85');
  await until(() => /Saved|Saving/.test(text()), 'autosave indicator', 6000);
  await until(() => /Saved \d/.test(text()), 'autosave completes', 6000); ok('autosave stores a KRA entry');
  const saved = await api(`/api/appraisals/${EMP}`, 'GET', undefined, empCookie);
  if (!saved.body.formData.keyAccountabilities.some((r: any) => Number(r.selfAchievement) === 85)) throw new Error('autosaved value was not persisted on the server');
  ok('the autosaved value is on the server');
  // move to the first rated section and rate an item
  const rail = [...document.querySelectorAll('.rail-item')] as HTMLElement[];
  rail.find(r => /Technical|Functional|Job|skills/i.test(r.textContent || ''))?.click();
  await until(() => document.querySelectorAll('[role=radio]').length > 0, 'rating buttons'); ok('rating controls render with labels');
  (document.querySelector('[role=radio]') as HTMLElement).click();
  await until(() => !!document.querySelector('[role=radio][aria-checked=true]'), 'rating selected'); ok('clicking a rating selects it');

  // complete the flow through the API so the remaining screens have real data
  const form = (step: number, tpl: any, r = 4) => { const items = (type: string) => tpl.sections.filter((s: any) => s.visible && s.type === type).flatMap((s: any) => s.items.filter((i: any) => i.visible !== false)); const kra = items('kra');
    return { goals: [], justifications: {}, comments: {}, keyAccountabilities: kra.map((i: any) => ({ id: i.id, name: i.label, target: 100, score: '', weight: i.weight, selfAchievement: 80 })), kraRatings: step ? { [step]: Object.fromEntries(kra.map((i: any) => [i.id, r])) } : {}, technicalRatings: { [step]: Object.fromEntries(items('technical').map((i: any) => [i.id, r])) }, behaviouralRatings: { [step]: Object.fromEntries(items('behavioural').map((i: any) => [i.id, r])) } }; };
  const tpl = saved.body.formTemplate;
  await api(`/api/appraisals/${EMP}`, 'PUT', { formData: form(0, tpl), submit: true }, empCookie);

  console.log('Reviewer');
  const supCookie = await loginApi(SUP);
  await mount(supCookie, '/');
  await until(() => text().includes('Waiting on me') && text().includes('Ebi Employee'), 'supervisor queue'); ok('supervisor home lists the person waiting');
  await mount(supCookie, `/appraisals/${EMP}`);
  await until(() => text().includes('Conflict-of-interest declaration'), 'declaration gate'); ok('reviewer must sign the conflict declaration first');
  const nm = [...document.querySelectorAll('input')].find(i => (i as HTMLInputElement).placeholder === 'Sule Supervisor') as HTMLInputElement;
  setVal(nm, 'Sule Supervisor'); (document.querySelector('.check input[type=checkbox]') as HTMLInputElement).click();
  await sleep(100);
  ([...document.querySelectorAll('button')].find(b => /Sign and continue/.test(b.textContent || '')) as HTMLButtonElement).click();
  await until(() => !text().includes('Conflict-of-interest declaration') && text().includes('Review and submit'), 'editor after signing', 8000); ok('signing unlocks the review editor');
  await mount(supCookie, '/team');
  await until(() => text().includes('Ebi Employee') && /Review/.test(text()), 'team board'); ok('team board shows status and actions');

  await api(`/api/appraisals/${EMP}`, 'PUT', { formData: form(1, tpl, 3), submit: true }, supCookie);
  const hodCookie = await loginApi(HOD);
  await api(`/api/appraisals/${EMP}/conflict`, 'POST', { hasConflict: false }, hodCookie);
  const done = await api(`/api/appraisals/${EMP}`, 'PUT', { formData: form(2, tpl, 4), submit: true }, hodCookie);
  if (done.body?.appraisal?.status !== 'completed') throw new Error('could not complete appraisal: ' + JSON.stringify(done.body).slice(0, 300));

  console.log('Result, response and HR tools');
  await mount(empCookie, `/appraisals/${EMP}`);
  await until(() => text().includes('Result and response') && /Submit response/.test(text()) && text().includes('How the score was built'), 'result view for employee'); ok('employee sees the result, the breakdown and the response options');
  await mount(adminCookie, `/appraisals/${EMP}`);
  await until(() => text().includes('HR tools') && text().includes('Reassign') || text().includes('Override'), 'HR tools'); ok('HR sees the audited tools on the appraisal');
  await mount(adminCookie, '/'); await until(() => text().includes('Control room') && /completed/.test(text()), 'control room numbers'); ok('control room shows live numbers');
  await mount(adminCookie, '/reports'); await until(() => text().includes('Ebi Employee'), 'results table'); ok('reports list the completed result');
  await mount(await loginApi(TP), '/'); await until(() => text().includes('Hello, Tola'), 'third party home'); ok('independent reviewer home renders');
  await mount(await loginApi(HOD), '/reports'); await until(() => text().includes('Reports'), 'HOD reports'); ok('head of department can open reports');

  const real = errors.filter(e => !/Warning: Each child|validateDOMNesting/.test(e));
  if (real.length) { console.log('\nConsole errors during the run:'); real.slice(0, 6).forEach(e => console.log(' - ' + e)); throw new Error('console errors were logged'); }
  console.log('\nUI smoke test passed');
}
main().then(() => process.exit(0)).catch(e => { origError(e.message || e); process.exit(1); });
