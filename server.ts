import "dotenv/config";
import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs/promises";
import { existsSync } from "fs";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { GoogleGenAI, Type } from "@google/genai";
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { applyDraft, buildAppraisalChain as resolveAppraisalChain, createAppraisalRecord, getActiveChainWriter as resolveChainWriter, submitCurrentStep } from "./src/appraisalEngine";
import { BEHAVIOURAL } from "./src/data";
import { createUploadedFormTemplates } from "./src/builtInFormTemplates";
import { calculateTemplateScore, createDefaultTemplate, ensureVisibleKraSection, hydrateAppraisalKra, legacyWeightsFromTemplate, validateFormTemplate, validateTemplateResponses } from "./src/formTemplate";
import { FormTemplate } from "./src/types";
import { AI_APPRAISAL_IMPORT_PROMPT } from "./src/aiAppraisalFormat";
import { IS_PRODUCTION, clearLoginFailures, loginLockRemainingMs, passwordProblems, randomPassword, rateLimit, recordLoginFailure, sanitizeSvg, sanitizeSvgDataUrl, signJwt, signSessionToken, payloadFromRequest } from "./server/security";
import { DEFAULT_POLICY, DEFAULT_TERMINOLOGY, audit, canViewAppraisal, getPolicy, getTerminology, hrAdmins, notify, redactAppraisalFor, userById } from "./server/helpers";
import { archiveAppraisal, chainPolicyOptions, currentCycle, ensureDefaultCycle, onAppraisalCompleted, recomputeScore, registerLifecycleRoutes, syncChainAfterOrgChange } from "./server/lifecycle";
import { processOutbox, runDeadlineEngine } from "./server/scheduler";
import { ensurePostgresSchema, postgresConfigured, readPostgresState, writePostgresState } from "./server/postgres";
import { canWriteAppraisal } from "./src/appraisalEngine";
import { GENERIC_BEHAVIOURAL_ITEMS, missingExtremeJustifications, simulateTemplate, templateWarnings, validateRatingRanges } from "./src/formTemplate";
import { FORM_PRESETS, presetById } from "./src/presets";

const app = express();
const settingsClients = new Set<any>();
const VALID_SYSTEM_ROLES = new Set(['employee', 'supervisor', 'hod', 'snr_hod', 'third_party', 'hr_admin']);
const PORT = Number(process.env.PORT) || 3000;
const HMR_PORT = Number(process.env.HMR_PORT) || 24678;
const SERVE_BUILT_CLIENT = process.env.NODE_ENV === "production" || process.argv.includes("--prod");
const DATA_DIR = process.env.GPP_DATA_DIR ? path.resolve(process.env.GPP_DATA_DIR) : path.join(process.cwd(), "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const STORAGE_DRIVER = process.env.STORAGE_DRIVER || (postgresConfigured ? 'postgres' : 'json');
const USE_POSTGRES = STORAGE_DRIVER === 'postgres';
const UPLOADED_FORM_CATALOG_VERSION = 2;
const SEED_SAMPLE_FORMS = process.env.SEED_SAMPLE_FORMS !== 'false';
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
let lastBackupAt = 0;

// In-memory copy so API reads do not parse db.json on every request.
let dbCache: any | null = null;
// Simple in-process write lock to serialize writes and avoid concurrent fs.writeFile collisions
let writeLock: Promise<void> = Promise.resolve();

function emptyDb(settings: any = { branding: { orgName: 'Appraisal Portal', orgSubtitle: 'Access your secure evaluation portal', accentColor: '#3b82f6', footerText: '', showLogo: true, logoDataUrl: null } }) {
  return {
    users: [],
    credentials: {},
    appraisals: {},
    settings,
    logs: [],
    questionnaires: [],
    scoringWeights: {},
    formTemplates: [],
    cycles: [],
    archive: [],
    notifications: [],
    outbox: [],
    notes: {}
  };
}

function normalizeDb(parsed: any) {
  const db = parsed && typeof parsed === 'object' ? parsed : {};
  if (!Array.isArray(db.users)) db.users = [];
  if (!db.credentials) db.credentials = {};
  if (!db.appraisals) db.appraisals = {};
  if (!db.settings) db.settings = {};
  if (!Array.isArray(db.logs)) db.logs = [];
  if (!Array.isArray(db.questionnaires)) db.questionnaires = [];
  if (!db.scoringWeights) db.scoringWeights = {};
  if (!Array.isArray(db.formTemplates)) db.formTemplates = [];
  for (const key of ['cycles', 'archive', 'notifications', 'outbox']) if (!Array.isArray(db[key])) db[key] = [];
  if (!db.notes || typeof db.notes !== 'object') db.notes = {};
  return db;
}

function summarizeTemplate(entry: FormTemplate) {
  return {
    id: entry.id,
    name: entry.name,
    department: entry.department,
    appliesTo: entry.appliesTo || [],
    status: entry.status,
    version: entry.version,
    updatedAt: entry.updatedAt,
    publishedAt: entry.publishedAt,
  };
}

// AI Setup
let _ai: GoogleGenAI | null = null;
// Created only when AI import is actually used, so a missing key can never affect sign-in or setup.
const getAi = () => (_ai ||= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" }));

async function getDefaultBranding(): Promise<{ branding: any }> {
  const defaultBranding = {
    orgName: 'Appraisal Portal',
    orgSubtitle: 'Access your secure evaluation portal',
    accentColor: '#3b82f6',
    secondaryColor: '#8b5cf6',
    successColor: '#10b981',
    warningColor: '#f59e0b',
    dangerColor: '#ef4444',
    lightBackgroundColor: '#f8fafc',
    lightSurfaceColor: '#ffffff',
    lightTextColor: '#0f172a',
    darkBackgroundColor: '#020617',
    darkSurfaceColor: '#0f172a',
    darkTextColor: '#f8fafc',
    themeMode: 'user',
    footerText: '',
    showLogo: true,
    logoDataUrl: null as string | null
  };

  try {
    const logoPath = path.join(DATA_DIR, 'GPP_LOGO.svg');
    const logoSvgContent = await fs.readFile(logoPath, 'utf-8');
    defaultBranding.logoDataUrl = 'data:image/svg+xml;base64,' + Buffer.from(logoSvgContent).toString('base64');
  } catch (err) {
    /* no bundled default logo: use text branding */
  }

  return { branding: defaultBranding };
}

// Ensure the selected storage backend is ready.
async function initDB() {
  if (USE_POSTGRES) {
    if (!postgresConfigured) throw new Error('STORAGE_DRIVER=postgres requires DATABASE_URL or PGHOST/PGDATABASE/PGUSER/PGPASSWORD.');
    await ensurePostgresSchema();
    const existing = await readPostgresState();
    if (existing) return;
    let imported: any = null;
    try {
      imported = JSON.parse(await fs.readFile(DB_FILE, 'utf-8'));
    } catch (_) {
      imported = null;
    }
    const defaultBranding = await getDefaultBranding();
    await writePostgresState(imported ? normalizeDb(imported) : emptyDb(defaultBranding));
    return;
  }

  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(DB_FILE);
  } catch {
    const defaultBranding = await getDefaultBranding();
    await fs.writeFile(DB_FILE, JSON.stringify({
      users: [],
      credentials: {},
      appraisals: {},
      // Global settings stored server-side so clients load consistent branding
      settings: defaultBranding,
      logs: [],
      questionnaires: [],
      scoringWeights: {},
      formTemplates: []
    }, null, 2));
  }
}

async function readDB() {
  if (dbCache) return dbCache;
  if (USE_POSTGRES) {
    const state = await readPostgresState();
    if (state) {
      dbCache = normalizeDb(state);
      return dbCache;
    }
    const defaultBranding = await getDefaultBranding();
    dbCache = emptyDb(defaultBranding);
    await writePostgresState(dbCache);
    return dbCache;
  }

  try {
    const data = await fs.readFile(DB_FILE, "utf-8");
    try {
      dbCache = normalizeDb(JSON.parse(data));
      return dbCache;
    } catch (parseErr) {
      console.error('readDB: db.json is not valid JSON; trying the last good copy.', parseErr);
      try {
        dbCache = normalizeDb(JSON.parse(await fs.readFile(DB_FILE + '.bak', 'utf-8')));
        await fs.copyFile(DB_FILE, DB_FILE + `.corrupt-${Date.now()}`).catch(() => {});
        await fs.copyFile(DB_FILE + '.bak', DB_FILE);
        return dbCache;
      } catch {
        throw new Error('db.json is corrupt and no valid backup exists. Restore from data/backups; refusing to start with an empty database.');
      }
    }
  } catch (err: any) {
    const bakFile = DB_FILE + '.bak';
    try {
      const bakData = await fs.readFile(bakFile, 'utf-8');
      dbCache = normalizeDb(JSON.parse(bakData));
      console.warn('readDB restored data from backup after read failure:', err?.code || err);
      await fs.copyFile(bakFile, DB_FILE);
      return dbCache;
    } catch (_) {
      // fall through to a clean initialize
    }
    console.error('readDB error (missing or unreadable), creating fresh DB:', err?.code || err);
    const defaultBranding = await getDefaultBranding();
    dbCache = emptyDb(defaultBranding);
    try { await fs.mkdir(DATA_DIR, { recursive: true }); } catch(_){}
    await fs.writeFile(DB_FILE, JSON.stringify(dbCache), 'utf-8');
    return dbCache;
  }
}

async function writeDB(data: any) {
  dbCache = data;
  const payload = JSON.stringify(data);
  writeLock = writeLock.catch(() => {}).then(async () => {
    if (USE_POSTGRES) {
      await writePostgresState(data);
      return;
    }

    let lastErr: unknown;
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        // Atomic replace: a crash mid-write can never leave a half-written db.json.
        const tmp = DB_FILE + '.tmp';
        await fs.writeFile(tmp, payload, 'utf-8');
        await fs.copyFile(DB_FILE, DB_FILE + '.bak').catch(() => {});
        await fs.rename(tmp, DB_FILE);
        if (Date.now() - lastBackupAt > 6 * 3600_000) {
          lastBackupAt = Date.now();
          await fs.mkdir(BACKUP_DIR, { recursive: true });
          const stamp = new Date().toISOString().replace(/[:.]/g, '-');
          await fs.writeFile(path.join(BACKUP_DIR, `db-${stamp}.json`), payload, 'utf-8');
          const files = (await fs.readdir(BACKUP_DIR)).filter(f => f.startsWith('db-')).sort();
          for (const old of files.slice(0, Math.max(0, files.length - 28))) await fs.unlink(path.join(BACKUP_DIR, old)).catch(() => {});
        }
        return;
      } catch (err) {
        lastErr = err;
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
      }
    }
    throw lastErr;
  });
  return writeLock;
}

function seedPublishedTemplates(db: any): boolean {
  db.formTemplates = Array.isArray(db.formTemplates) ? db.formTemplates : [];
  if (Number(db.uploadedFormCatalogVersion) >= UPLOADED_FORM_CATALOG_VERSION) return false;
  const now = new Date().toISOString();
  // Always provide a neutral, organisation-agnostic default. Sample forms from the original deployment are optional.
  const generic = createDefaultTemplate('default', 'General Staff Appraisal', 'Organization-wide', [], GENERIC_BEHAVIOURAL_ITEMS, 'system', now);
  generic.sections[0].items = generic.sections[0].items.map(item => ({ ...item, placeholder: undefined, label: item.label.replace(' (rename me)', '') }));
  const samples = SEED_SAMPLE_FORMS ? createUploadedFormTemplates('system', now).map(t => t.id === 'default' ? { ...t, id: 'data-entry-finance', appliesTo: [...new Set(['data-entry-finance', ...(t.appliesTo || []).filter((k: string) => k !== 'default')])] } : t) : [];
  // Merge by id; never delete or overwrite templates an administrator already has.
  const existingIds = new Set(db.formTemplates.map((t: FormTemplate) => t.id));
  for (const template of [generic, ...samples]) if (!existingIds.has(template.id)) db.formTemplates.push(template);
  db.scoringWeights = db.scoringWeights || {};
  for (const template of db.formTemplates) if (!db.scoringWeights[template.id]) db.scoringWeights[template.id] = legacyWeightsFromTemplate(template);
  db.uploadedFormCatalogVersion = UPLOADED_FORM_CATALOG_VERSION;
  return true;
}

function migrateKraSections(db: any): boolean {
  let changed = seedPublishedTemplates(db);
  db.formTemplates = Array.isArray(db.formTemplates) ? db.formTemplates : [];
  db.scoringWeights = db.scoringWeights || {};
  db.appraisals = db.appraisals || {};
  for (let index = 0; index < db.formTemplates.length; index++) {
    const template = db.formTemplates[index];
    const next = ensureVisibleKraSection(template);
    if (JSON.stringify(next.sections) !== JSON.stringify(template.sections)) {
      db.formTemplates[index] = next;
      changed = true;
      if (next.status === 'published') {
        const latest = [...db.formTemplates.filter((entry: FormTemplate) => entry.id === next.id && entry.status === 'published')].sort((a: FormTemplate, b: FormTemplate) => b.version - a.version)[0];
        if (latest) db.scoringWeights[next.id] = legacyWeightsFromTemplate(latest);
      }
    }
  }
  for (const [id, appraisal] of Object.entries(db.appraisals)) {
    const hydrated = hydrateAppraisalKra(appraisal as any);
    if (JSON.stringify(hydrated) !== JSON.stringify(appraisal)) {
      db.appraisals[id] = hydrated;
      changed = true;
    }
  }
  ensureDefaultCycle(db);
  const cycleId = currentCycle(db)?.id;
  for (const a of Object.values(db.appraisals) as any[]) {
    if (!a.rev) { a.rev = 1; changed = true; }
    if (!a.lifecycle) { a.lifecycle = a.status === 'completed' ? 'released' : 'in_review'; if (a.status === 'completed' && !a.releasedAt) a.releasedAt = a.updatedAt || a.createdAt; changed = true; }
    if (!a.cycleId && cycleId) { a.cycleId = cycleId; changed = true; }
    if (!a.chainVersion) { a.chainVersion = 1; a.chainChanges = a.chainChanges || []; changed = true; }
    if (a.status !== 'completed' && Number.isInteger(a.currentStep) && !a.sla?.[a.currentStep]) {
      a.sla = { ...(a.sla || {}), [a.currentStep]: { stageEntryTime: a.updatedAt || a.createdAt || new Date().toISOString(), isStalled: false, warningSent: false } };
      changed = true;
    }
  }
  for (const cred of Object.values(db.credentials || {}) as any[]) if (cred.tokenVersion === undefined) { cred.tokenVersion = 0; changed = true; }
  if (!db.settings.policy) { db.settings.policy = { ...DEFAULT_POLICY }; changed = true; }
  if (!db.settings.terminology) { db.settings.terminology = { ...DEFAULT_TERMINOLOGY }; changed = true; }
  return changed;
}

function publishedTemplateFor(db: any, templateId?: string | null): FormTemplate {
  const candidates = (db.formTemplates || []).filter((template: FormTemplate) => template.status === 'published');
  return candidates
    .filter((template: FormTemplate) => template.id === (templateId || 'default') || template.appliesTo?.includes(String(templateId)))
    .sort((a: FormTemplate, b: FormTemplate) => b.version - a.version)[0]
    || candidates.filter((template: FormTemplate) => template.id === 'default').sort((a: FormTemplate, b: FormTemplate) => b.version - a.version)[0];
}

function templateSnapshotExtras(db: any, templateId?: string | null) {
  const template = publishedTemplateFor(db, templateId);
  if (!template) return { scoringWeights: resolveWeights(templateId, db.scoringWeights || {}) };
  const snapshot = ensureVisibleKraSection(JSON.parse(JSON.stringify(template)));
  return {
    formTemplate: snapshot,
    formTemplateId: template.id,
    formTemplateVersion: template.version,
    scoringWeights: legacyWeightsFromTemplate(snapshot),
  };
}

// Resolve scoring weights for a role (server-side)
function resolveWeights(jobRoleKey: string | null | undefined, scoringWeights: Record<string, any>) {
  const DEFAULT_SCORING_WEIGHTS = {
    id: "default",
    keyAccountabilities: 30,
    technical: 40,
    behavioural: 30,
    version: 1,
    updatedAt: new Date(0).toISOString(),
    updatedBy: "system",
  };

  const resolved = (jobRoleKey && scoringWeights[jobRoleKey]) || scoringWeights["default"] || DEFAULT_SCORING_WEIGHTS;
  return {
    ...resolved,
    itemWeights: {
      keyAccountabilities: resolved.itemWeights?.keyAccountabilities || {},
      technical: resolved.itemWeights?.technical || {},
      behavioural: resolved.itemWeights?.behavioural || {},
    },
  };
}

function validateScoringWeights(weights: any): string | null {
  if (!weights || !weights.itemWeights) return 'itemWeights is required';
  const bucketTotal = Number(weights.keyAccountabilities) + Number(weights.technical) + Number(weights.behavioural);
  if (![weights.keyAccountabilities, weights.technical, weights.behavioural].every((value: any) => Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 100)) {
    return 'Bucket weights must be numbers between 0 and 100';
  }
  if (Math.abs(bucketTotal - 100) > 0.000001) return 'Bucket weights must total exactly 100';
  for (const bucket of ['keyAccountabilities', 'technical', 'behavioural']) {
    const values = Object.values(weights.itemWeights[bucket] || {}).map(Number);
    if (values.some(value => !Number.isFinite(value) || value < 0 || value > 100)) return `${bucket} item weights are invalid`;
    if (values.length > 0 && Math.abs(values.reduce((sum, value) => sum + value, 0) - 100) > 0.000001) {
      return `${bucket} item weights must total exactly 100`;
    }
  }
  return null;
}
// ---------- Platform hardening ----------
const TRUST_PROXY = process.env.TRUST_PROXY;
if (TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(TRUST_PROXY) ? Number(TRUST_PROXY) : TRUST_PROXY === 'true' ? true : TRUST_PROXY);
app.disable('x-powered-by');
app.use(helmet({
  // Strict CSP for the production bundle. In dev Vite injects inline scripts/HMR sockets, so it stays off there.
  contentSecurityPolicy: SERVE_BUILT_CLIENT ? {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
      formAction: ["'self'"],
    },
  } : false,
  crossOriginEmbedderPolicy: false,
}));
const CORS_ORIGINS = (process.env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
app.use(cors({ origin: (origin, cb) => cb(null, !origin || CORS_ORIGINS.includes(origin)), credentials: true }));
app.use(morgan(SERVE_BUILT_CLIENT ? 'combined' : 'dev'));
app.use('/api/parse-document', express.json({ limit: '12mb' }));
app.use(express.json({ limit: '1mb' }));

// Cookie-authenticated, state-changing requests must come from our own origin (CSRF defence in depth).
app.use('/api', (req: any, res: any, next: any) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin as string | undefined;
  if (!origin) return next();
  try {
    if (new URL(origin).host === req.get('host') || CORS_ORIGINS.includes(origin)) return next();
  } catch { /* fall through */ }
  return res.status(403).json({ error: 'Cross-origin request blocked.' });
});
app.use('/api', rateLimit(900, 60_000));
app.use('/api/login', rateLimit(40, 60_000));
app.use('/api/setup', rateLimit(20, 60_000));

// Uploaded assets are SVG logos only: sandbox them so embedded script can never run in our origin.
app.use('/uploads', (req: any, res: any, next: any) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
}, express.static(path.join(DATA_DIR, 'uploads')));

// Multer setup for file uploads
const uploadDir = path.join(DATA_DIR, 'uploads');
import { mkdir } from 'fs/promises';
await mkdir(uploadDir, { recursive: true }).catch(()=>{});
const storage = multer.diskStorage({
  destination: function (req, file, cb) { cb(null, uploadDir); },
  filename: function (req, file, cb) {
    const safeName = Date.now() + '-' + file.originalname.replace(/[^a-zA-Z0-9_.-]/g, '_');
    const finalName = safeName.toLowerCase().endsWith('.svg') ? safeName : safeName + '.svg';
    cb(null, finalName);
  }
});
const upload = multer({ storage: storage, limits: { fileSize: 500 * 1024 } });

// Helper to handle async routes with error handling
const asyncHandler = (fn: Function) => (req: any, res: any, next: any) => {
  Promise.resolve(fn(req, res, next)).catch((err) => {
    console.error("API Error:", err);
    if (!res.headersSent) res.status(500).json({ error: "Internal Server Error" });
  });
};

// ---------- Authentication: every /api route requires a verified session unless whitelisted ----------
const PUBLIC_ROUTES = new Set([
  'GET /api/status', 'GET /api/bootstrap', 'POST /api/setup', 'POST /api/login', 'POST /api/logout',
  'GET /api/me', 'GET /api/settings', 'GET /api/settings/stream', 'GET /api/users', 'GET /api/health',
]);
const PUBLIC_DIRECTORY = process.env.PUBLIC_DIRECTORY !== 'false'; // legacy landing page lists staff before login

app.use('/api', asyncHandler(async (req: any, res: any, next: any) => {
  req.auth = null;
  const payload = payloadFromRequest(req);
  if (payload) {
    const db = await readDB();
    const user = db.users.find((u: any) => u.id === payload.userId);
    const tv = db.credentials?.[payload.userId]?.tokenVersion || 0;
    if (user && !user.deactivated && (payload.tv || 0) === tv) req.auth = { user, payload };
  }
  const key = `${req.method} ${req.baseUrl}${req.path}`.replace(/\/$/, '');
  if (!req.auth && !PUBLIC_ROUTES.has(key)) return res.status(401).json({ error: 'Authentication required.' });
  next();
}));

function requireHrAdmin(req: any, res: any, _db?: any): any | null {
  if (!req.auth) { res.status(401).json({ error: 'A signed HR Admin session is required.' }); return null; }
  if (req.auth.user.systemRole !== 'hr_admin') { res.status(403).json({ error: 'HR Admin access required.' }); return null; }
  return req.auth.user;
}
const hrAdminOnly = (req: any, res: any, next: any) => { if (requireHrAdmin(req, res)) next(); };

function sessionTokens(db: any, user: any) {
  const tv = db.credentials?.[user.id]?.tokenVersion || 0;
  const hours = getPolicy(db).sessionHours;
  return {
    token: signSessionToken({ userId: user.id, role: user.systemRole, tv }, hours),
    jwt: signJwt({ userId: user.id, role: user.systemRole, tv }, hours),
    hours,
  };
}
function setSessionCookie(req: any, res: any, jwtToken: string, hours: number) {
  const crossOriginFrontend = CORS_ORIGINS.length > 0;
  res.cookie('gpp_jwt', jwtToken, {
    httpOnly: true,
    sameSite: crossOriginFrontend ? 'none' : 'lax',
    secure: IS_PRODUCTION && (crossOriginFrontend || req.secure),
    maxAge: hours * 3600_000,
    path: '/',
  });
}

// ---------- View helpers ----------
const minimalUser = (u: any) => ({ id: u.id, name: u.name, department: u.department, systemRole: u.systemRole, jobRole: u.jobRole ?? null });
function usersVisibleTo(db: any, viewer: any, includeInactive = false) {
  return (db.users || [])
    .filter((u: any) => includeInactive && viewer?.systemRole === 'hr_admin' ? true : !u.deactivated)
    .map((u: any) => (viewer && (viewer.systemRole === 'hr_admin' || viewer.id === u.id)) ? u : { ...u, email: undefined, phone: undefined });
}
function scopedAppraisals(db: any, viewer: any) {
  const out: Record<string, any> = {};
  for (const [id, a] of Object.entries(db.appraisals || {}) as [string, any][]) {
    if (!canViewAppraisal(db, viewer, a)) continue;
    out[id] = redactAppraisalFor(db, viewer, a.status === 'completed' ? a : hydrateAppraisalKra(a));
  }
  return out;
}
function publicSettings(db: any) {
  return { ...(db.settings || {}), policy: getPolicy(db), terminology: getTerminology(db) };
}
function detectsLoop(users: any[], userId: string, newSupervisorId?: string | null): boolean {
  let cursor = newSupervisorId ? String(newSupervisorId).toUpperCase() : null;
  const seen = new Set<string>([userId]);
  while (cursor) {
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    cursor = users.find(u => u.id === cursor)?.supervisorId?.toUpperCase() || null;
  }
  return false;
}
const readDedupe = new Map<string, number>();

function newAppraisalExtras(db: any, templateKey?: string | null) {
  ensureDefaultCycle(db);
  return { ...templateSnapshotExtras(db, templateKey), cycleId: currentCycle(db)?.id };
}
const activeUsers = (db: any) => (db.users || []).filter((u: any) => !u.deactivated);

// --- BACKGROUND JOBS ---
async function runBackgroundJobs() {
  try {
    const db = await readDB();
    const changedDeadlines = runDeadlineEngine(db);
    const sent = await processOutbox(db);
    if (changedDeadlines || sent) await writeDB(db);
  } catch (err) { console.error('Background job failed:', err); }
}

// --- API ROUTES ---
app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

app.get("/api/status", asyncHandler(async (req: any, res: any) => {
  const db = await readDB();
  res.json({ initialized: db.users.some((u: any) => u.systemRole === "hr_admin") });
}));

app.get("/api/bootstrap", asyncHandler(async (req: any, res: any) => {
  const db = await readDB();
  const initialized = db.users.some((u: any) => u.systemRole === "hr_admin");
  const auth = req.auth;
  let me: any = null;
  if (auth) {
    const { token } = sessionTokens(db, auth.user);
    me = { success: true, user: auth.user, token };
  }
  res.json({
    initialized,
    users: auth ? usersVisibleTo(db, auth.user) : (PUBLIC_DIRECTORY ? activeUsers(db).map(minimalUser) : []),
    questionnaires: auth ? db.questionnaires || [] : [],
    formTemplates: auth ? (db.formTemplates || []).map(summarizeTemplate) : [],
    settings: publicSettings(db),
    me,
    appraisals: auth ? scopedAppraisals(db, auth.user) : {},
    logs: auth ? (auth.user.systemRole === 'hr_admin' ? (db.logs || []).slice(-2000) : []) : [],
  });
}));

// Setup Initial Admin (first run only)
app.post("/api/setup", asyncHandler(async (req: any, res: any) => {
  const { name, id, password, setupToken } = req.body || {};
  const db = await readDB();
  if (db.users.some((u: any) => u.systemRole === "hr_admin")) return res.status(400).json({ error: "System already initialized" });
  if (process.env.SETUP_TOKEN && setupToken !== process.env.SETUP_TOKEN) return res.status(403).json({ error: 'A valid setup token is required.' });
  if (!id || !/^[A-Za-z0-9._@-]{2,60}$/.test(String(id).trim())) return res.status(400).json({ error: 'Staff ID must be 2-60 characters: letters, numbers, dot, dash, underscore or @ (no spaces).' });
  if (!name || String(name).trim().length < 2) return res.status(400).json({ error: 'Name is required.' });
  const problems = passwordProblems(password, DEFAULT_POLICY.passwordMinLength, String(id));
  if (problems.length) return res.status(400).json({ error: problems.join(' ') });

  const admin = { id: String(id).trim().toUpperCase(), name: String(name).trim(), systemRole: "hr_admin", department: "Human Resources", departmentScope: "Organization-wide" };
  db.users.push(admin);
  db.credentials[admin.id] = { passwordHash: bcrypt.hashSync(String(password), 12), tokenVersion: 0, mustChangePassword: false };
  const defaultBranding = await getDefaultBranding();
  db.settings = db.settings || {};
  db.settings.branding = { ...defaultBranding.branding, ...(db.settings.branding || {}) };
  db.settings.policy = { ...DEFAULT_POLICY };
  db.settings.terminology = { ...DEFAULT_TERMINOLOGY };
  ensureDefaultCycle(db);
  audit(db, { action: 'System Initialized', actor: admin, ip: req.ip, details: 'Primary HR Admin created.' });
  await writeDB(db);
  res.json({ success: true, user: admin });
}));

// Login with lockout, generic errors and server-side audit
app.post("/api/login", asyncHandler(async (req: any, res: any) => {
  const { staffId, password } = req.body || {};
  const sid = String(staffId || "").toUpperCase();
  const keys = [`ip:${req.ip}`, `id:${sid}`];
  const locked = Math.max(...keys.map(loginLockRemainingMs));
  const db = await readDB();
  if (locked > 0) {
    audit(db, { action: 'Login Blocked', actor: 'SYSTEM', ip: req.ip, details: `Locked out: ${sid || 'unknown'}`, device: String(req.headers['user-agent'] || '') });
    await writeDB(db);
    return res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil(locked / 60000)} minute(s).` });
  }
  const user = db.users.find((u: any) => u.id === sid);
  const creds = db.credentials[sid];
  const hash = creds?.passwordHash || '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv';
  const passwordOk = typeof password === 'string' && password.length > 0 && bcrypt.compareSync(password, hash);
  if (user && !user.deactivated && creds?.passwordHash && passwordOk) {
    keys.forEach(clearLoginFailures);
    const { token, jwt: jwtToken, hours } = sessionTokens(db, user);
    setSessionCookie(req, res, jwtToken, hours);
    creds.lastLoginAt = new Date().toISOString();
    audit(db, { action: 'Login', actor: user, ip: req.ip, device: String(req.headers['user-agent'] || ''), details: `Role ${user.systemRole}` });
    await writeDB(db);
    return res.json({ success: true, user, token, jwt: jwtToken, mustChangePassword: !!creds.mustChangePassword });
  }
  keys.forEach(recordLoginFailure);
  audit(db, { action: 'Login Failed', actor: 'SYSTEM', ip: req.ip, device: String(req.headers['user-agent'] || ''), details: `Failed login for ${sid || 'unknown'}${user?.deactivated ? ' (deactivated account)' : ''}` });
  await writeDB(db);
  res.status(401).json({ error: "Invalid staff ID or password" });
}));

app.get('/api/me', asyncHandler(async (req: any, res: any) => {
  if (!req.auth) return res.status(401).json({ error: 'Not authenticated' });
  const db = await readDB();
  const { token } = sessionTokens(db, req.auth.user);
  res.json({ success: true, user: req.auth.user, token, mustChangePassword: !!db.credentials[req.auth.user.id]?.mustChangePassword });
}));

app.post('/api/logout', asyncHandler(async (req: any, res: any) => {
  if (req.auth) {
    const db = await readDB();
    audit(db, { action: 'Logout', actor: req.auth.user, ip: req.ip });
    await writeDB(db);
  }
  res.clearCookie('gpp_jwt', { path: '/' });
  res.json({ success: true });
}));

app.post('/api/me/password', asyncHandler(async (req: any, res: any) => {
  const { currentPassword, newPassword } = req.body || {};
  const db = await readDB();
  const user = req.auth.user;
  const creds = db.credentials[user.id];
  if (!creds || typeof currentPassword !== 'string' || !bcrypt.compareSync(currentPassword, creds.passwordHash)) return res.status(400).json({ error: 'Current password is incorrect.' });
  const problems = passwordProblems(newPassword, getPolicy(db).passwordMinLength, user.id);
  if (problems.length) return res.status(400).json({ error: problems.join(' ') });
  if (newPassword === currentPassword) return res.status(400).json({ error: 'Choose a different password.' });
  creds.passwordHash = bcrypt.hashSync(newPassword, 12);
  creds.mustChangePassword = false;
  creds.tokenVersion = (creds.tokenVersion || 0) + 1; // signs out every other session
  creds.passwordChangedAt = new Date().toISOString();
  audit(db, { action: 'Password Changed', actor: user, ip: req.ip });
  await writeDB(db);
  const { token, jwt: jwtToken, hours } = sessionTokens(db, user);
  setSessionCookie(req, res, jwtToken, hours);
  res.json({ success: true, token });
}));

// Users
app.get("/api/users", asyncHandler(async (req: any, res: any) => {
  const db = await readDB();
  if (req.auth) return res.json(usersVisibleTo(db, req.auth.user, String(req.query.includeInactive) === '1'));
  if (!PUBLIC_DIRECTORY) return res.status(401).json({ error: 'Authentication required.' });
  res.json(activeUsers(db).map(minimalUser));
}));

// Settings (branding, terminology, policy). Readable before login so the sign-in page can be branded.
app.get('/api/settings', asyncHandler(async (req: any, res: any) => {
  const db = await readDB();
  res.json(publicSettings(db));
}));

app.get('/api/settings/stream', asyncHandler(async (req: any, res: any) => {
  const db = await readDB();
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  settingsClients.add(res);
  res.write(`data: ${JSON.stringify(publicSettings(db))}\n\n`);
  const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 25000);
  req.on('close', () => { clearInterval(heartbeat); settingsClients.delete(res); });
}));

const POLICY_LIMITS: Record<string, [number, number]> = {
  stageDueDays: [1, 90], reminderDaysBeforeDue: [0, 30], escalateAfterOverdueDays: [0, 90],
  disputeWindowDays: [1, 90], passwordMinLength: [6, 64], sessionHours: [1, 72],
};

app.put('/api/settings', asyncHandler(async (req: any, res: any) => {
  const updates = req.body || {};
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const paletteKeys = [
    'accentColor', 'secondaryColor', 'successColor', 'warningColor', 'dangerColor',
    'lightBackgroundColor', 'lightSurfaceColor', 'lightTextColor',
    'darkBackgroundColor', 'darkSurfaceColor', 'darkTextColor',
  ];
  for (const key of paletteKeys) {
    const value = updates?.branding?.[key];
    if (value !== undefined && !/^#[0-9a-f]{6}$/i.test(String(value))) return res.status(400).json({ error: `${key} must be a six-digit hexadecimal colour.` });
  }
  if (updates?.branding?.themeMode !== undefined && !['user', 'light', 'dark'].includes(updates.branding.themeMode)) return res.status(400).json({ error: 'themeMode must be user, light, or dark.' });

  if (updates.policy) {
    for (const [k, v] of Object.entries(updates.policy)) {
      if (!(k in DEFAULT_POLICY)) return res.status(400).json({ error: `Unknown policy setting: ${k}` });
      if (k in POLICY_LIMITS) {
        const [lo, hi] = POLICY_LIMITS[k];
        if (!Number.isFinite(Number(v)) || Number(v) < lo || Number(v) > hi) return res.status(400).json({ error: `${k} must be between ${lo} and ${hi}.` });
        (updates.policy as any)[k] = Number(v);
      } else if (typeof v !== 'boolean') return res.status(400).json({ error: `${k} must be true or false.` });
    }
  }
  if (updates.terminology) {
    if (typeof updates.terminology !== 'object') return res.status(400).json({ error: 'terminology must be an object.' });
    for (const [k, v] of Object.entries(updates.terminology)) {
      if (!(k in DEFAULT_TERMINOLOGY)) return res.status(400).json({ error: `Unknown terminology key: ${k}` });
      if (typeof v !== 'string' || !v.trim() || v.length > 60) return res.status(400).json({ error: `Terminology for ${k} must be 1-60 characters.` });
    }
  }
  try {
    const logo = updates?.branding?.logoDataUrl;
    for(const value of [logo,updates?.branding?.inverseMark]) {
      if(typeof value==='string' && value.startsWith('data:image/png;base64,')){
        const bytes=Buffer.from(value.slice(22),'base64');
        if(bytes.length>250*1024 || bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a') return res.status(400).json({error:'Invalid logo or over 250 KB.'});
      }else if(value && value===updates?.branding?.inverseMark) return res.status(400).json({error:'Use a PNG for dark mode.'});
    }
    if (logo && typeof logo === 'string' && !logo.startsWith('data:image/png;base64,')) {
      if (!logo.startsWith('data:image/svg+xml')) return res.status(400).json({ error: 'Only SVG format is supported for logos. Please upload a .svg file.' });
      const b64 = logo.slice(logo.indexOf('base64,') + 7);
      if (Buffer.from(b64, 'base64').length > 250 * 1024) return res.status(400).json({ error: 'Logo image too large. Max 250KB.' });
      updates.branding.logoDataUrl = sanitizeSvgDataUrl(logo);
    }
  } catch { return res.status(400).json({ error: 'Invalid logo data.' }); }

  const before = JSON.stringify({ p: db.settings?.policy, t: db.settings?.terminology });
  db.settings = {
    ...(db.settings || {}),
    ...updates,
    branding: updates.branding ? { ...(db.settings?.branding || {}), ...updates.branding } : db.settings?.branding,
    policy: updates.policy ? { ...(db.settings?.policy || {}), ...updates.policy } : db.settings?.policy,
    terminology: updates.terminology ? { ...(db.settings?.terminology || {}), ...updates.terminology } : db.settings?.terminology,
  };
  audit(db, { action: 'Settings Changed', actor, ip: req.ip, details: `Updated: ${Object.keys(updates).join(', ')}`, snapshot: { policyChanged: before !== JSON.stringify({ p: db.settings?.policy, t: db.settings?.terminology }) } });
  await writeDB(db);
  const event = `data: ${JSON.stringify(publicSettings(db))}\n\n`;
  for (const client of settingsClients) client.write(event);
  res.json({ success: true, settings: publicSettings(db) });
}));

// File upload endpoint for logos (SVG only, sanitised)
app.post('/api/upload', hrAdminOnly, upload.single('file'), asyncHandler(async (req: any, res: any) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const filePath = path.join(uploadDir, req.file.filename);
  const raw = await fs.readFile(filePath, 'utf-8');
  if (!/<svg[\s>]/i.test(raw)) { await fs.unlink(filePath).catch(() => {}); return res.status(400).json({ error: 'Only SVG format is supported for logos. Please upload a .svg file.' }); }
  await fs.writeFile(filePath, sanitizeSvg(raw), 'utf-8');
  const db = await readDB();
  const previousLogo = db.settings?.branding?.logoUrl;
  if (previousLogo && previousLogo.startsWith('/uploads/')) await fs.unlink(path.join(uploadDir, path.basename(previousLogo))).catch(() => {});
  const url = `/uploads/${req.file.filename}`;
  db.settings = db.settings || {}; db.settings.branding = db.settings.branding || {};
  db.settings.branding.logoUrl = url;
  db.settings.branding.logoDataUrl = null;
  audit(db, { action: 'Logo Uploaded', actor: req.auth.user, ip: req.ip, details: req.file.filename });
  await writeDB(db);
  res.json({ success: true, url });
}));


// ---------- Staff management ----------
function wireDirectReports(db: any, sid: string, supervisorId?: string, hodId?: string) {
  for (const ref of [supervisorId, hodId]) {
    if (!ref) continue;
    const boss = db.users.find((u: any) => u.id === String(ref).toUpperCase());
    if (boss) {
      boss.directReports = boss.directReports || [];
      if (!boss.directReports.includes(sid)) boss.directReports.push(sid);
    }
  }
}

/** Shared by single and bulk registration. Returns an error string or the created summary. */
function createUserRecord(db: any, actor: any, userData: any, password: string | undefined, req: any): { error?: string; temporaryPassword?: string; appraisalCreated?: boolean; appraisalError?: string | null; warnings?: string[] } {
  if (!userData?.id || !/^[A-Za-z0-9._@-]{2,60}$/.test(String(userData.id).trim())) return { error: 'Staff ID must be 2-60 characters: letters, numbers, dot, dash, underscore or @ (no spaces).' };
  if (!VALID_SYSTEM_ROLES.has(userData.systemRole)) return { error: 'Invalid system role' };
  if (!userData.name || String(userData.name).trim().length < 2) return { error: 'Name is required.' };
  const sid = String(userData.id).toUpperCase();
  if (db.users.find((u: any) => u.id === sid)) return { error: 'User already exists' };
  const supId = userData.supervisorId ? String(userData.supervisorId).toUpperCase() : undefined;
  if (supId === sid) return { error: 'A person cannot supervise themselves.' };
  if (supId && !db.users.find((u: any) => u.id === supId && !u.deactivated)) return { error: `Supervisor ${supId} does not exist.` };
  if (userData.hodId && !db.users.find((u: any) => u.id === String(userData.hodId).toUpperCase() && !u.deactivated)) return { error: `HOD ${String(userData.hodId).toUpperCase()} does not exist.` };

  let temporaryPassword: string | undefined;
  let pw = typeof password === 'string' ? password : '';
  if (!pw) { pw = randomPassword(); temporaryPassword = pw; }
  else {
    const problems = passwordProblems(pw, getPolicy(db).passwordMinLength, sid);
    if (problems.length) return { error: problems.join(' ') };
  }

  const { password: _drop, directReports: _dr, deactivated: _d, ...safe } = userData;
  const enhanced: any = { ...safe, id: sid, name: String(userData.name).trim(), supervisorId: supId, createdAt: new Date().toISOString() };
  if (userData.systemRole === 'hod' && !userData.departmentScope) enhanced.departmentScope = userData.department;
  db.users.push(enhanced);
  db.credentials[sid] = { passwordHash: bcrypt.hashSync(pw, 12), tokenVersion: 0, mustChangePassword: true };

  let appraisalError: string | null = null;
  const warnings: string[] = [];
  if (['employee', 'supervisor', 'hod'].includes(enhanced.systemRole)) {
    const created = createAppraisalRecord(enhanced, activeUsers(db), newAppraisalExtras(db, enhanced.jobRole), chainPolicyOptions(db));
    if (created.errors.length > 0) appraisalError = created.errors.join('; ');
    else if (created.appraisal) { db.appraisals[sid] = created.appraisal; (created.warnings || []).forEach(w => warnings.push(w)); }
  }
  wireDirectReports(db, sid, enhanced.supervisorId, userData.hodId);
  audit(db, { action: 'User Created', actor, ip: req.ip, details: `${sid} (${enhanced.systemRole}) ${appraisalError ? '— no appraisal: ' + appraisalError : ''}` });
  return { temporaryPassword, appraisalCreated: !!db.appraisals[sid], appraisalError, warnings };
}

app.post("/api/users", asyncHandler(async (req: any, res: any) => {
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const body = req.body || {};
  const result = createUserRecord(db, actor, body.user || body, body.password, req);
  if (result.error) return res.status(400).json({ error: result.error });
  await writeDB(db);
  res.json({ success: true, ...result });
}));

app.post("/api/users/bulk", asyncHandler(async (req: any, res: any) => {
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const registrations = Array.isArray(req.body?.registrations) ? req.body.registrations : [];
  if (registrations.length > 2000) return res.status(400).json({ error: 'Import at most 2000 staff at a time.' });
  const results: any = { success: 0, errors: [] as string[], temporaryPasswords: {} as Record<string, string> };
  // Parents must exist before children: register people without a supervisor first.
  const ordered = [...registrations].sort((a, b) => (a?.user?.supervisorId ? 1 : 0) - (b?.user?.supervisorId ? 1 : 0));
  for (const reg of ordered) {
    const { user, password } = reg || {};
    const outcome = createUserRecord(db, actor, user, password, req);
    if (outcome.error) { results.errors.push(`${user?.id || 'missing id'}: ${outcome.error}`); continue; }
    if (outcome.appraisalError) results.errors.push(`Staff ID ${String(user.id).toUpperCase()} was created without an appraisal: ${outcome.appraisalError}`);
    if (outcome.temporaryPassword) results.temporaryPasswords[String(user.id).toUpperCase()] = outcome.temporaryPassword;
    results.success++;
  }
  await writeDB(db);
  res.json(results);
}));

app.patch("/api/users/:id/jobrole", asyncHandler(async (req: any, res: any) => {
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const user = db.users.find((u: any) => u.id === req.params.id.toUpperCase());
  if (!user) return res.status(404).json({ error: "User not found" });
  const before = user.jobRole;
  user.jobRole = req.body?.jobRole;
  audit(db, { action: 'Job Role Changed', actor, ip: req.ip, details: `${user.id}: ${before ?? 'none'} -> ${user.jobRole ?? 'none'}` });
  await writeDB(db);
  res.json({ success: true });
}));

const activeHrCount = (db: any) => db.users.filter((u: any) => u.systemRole === 'hr_admin' && !u.deactivated).length;

app.patch("/api/users/:id/role", asyncHandler(async (req: any, res: any) => {
  const { systemRole } = req.body || {};
  if (!VALID_SYSTEM_ROLES.has(systemRole)) return res.status(400).json({ error: "Invalid system role" });
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const sid = req.params.id.toUpperCase();
  const user = db.users.find((u: any) => u.id === sid);
  if (!user) return res.status(404).json({ error: "User not found" });
  if (user.systemRole === 'hr_admin' && systemRole !== 'hr_admin' && activeHrCount(db) <= 1) return res.status(400).json({ error: 'Cannot demote the last HR administrator.' });
  const oldRole = user.systemRole;
  user.systemRole = systemRole;
  const existing = db.appraisals[sid];
  if (['employee', 'supervisor', 'hod'].includes(systemRole)) {
    const untouched = !existing || (Object.keys(existing.submissions || {}).length === 0 && (existing.currentStep || 0) === 0);
    if (untouched) {
      const created = createAppraisalRecord(user, activeUsers(db), { ...newAppraisalExtras(db, user.jobRole), ...(existing?.cycleId ? { cycleId: existing.cycleId } : {}) }, chainPolicyOptions(db));
      if (created.appraisal) db.appraisals[sid] = created.appraisal;
    } else if (existing) syncChainAfterOrgChange(db, sid, actor, `Role changed ${oldRole} -> ${systemRole}`);
  }
  audit(db, { action: 'Role Changed', actor, ip: req.ip, details: `${sid}: ${oldRole} -> ${systemRole}` });
  await writeDB(db);
  res.json({ success: true });
}));

app.patch("/api/users/:id", asyncHandler(async (req: any, res: any) => {
  const updates = req.body || {};
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const sid = req.params.id.toUpperCase();
  const user = db.users.find((u: any) => u.id === sid);
  if (!user) return res.status(404).json({ error: "User not found" });
  if (updates.systemRole !== undefined && !VALID_SYSTEM_ROLES.has(updates.systemRole)) return res.status(400).json({ error: "Invalid system role" });
  if (user.systemRole === 'hr_admin' && updates.systemRole && updates.systemRole !== 'hr_admin' && activeHrCount(db) <= 1) return res.status(400).json({ error: 'Cannot demote the last HR administrator.' });
  if ('supervisorId' in updates && updates.supervisorId) {
    const newSup = String(updates.supervisorId).toUpperCase();
    if (!db.users.find((u: any) => u.id === newSup && !u.deactivated)) return res.status(400).json({ error: `Supervisor ${newSup} does not exist.` });
    if (detectsLoop(db.users, sid, newSup)) return res.status(400).json({ error: 'That reporting line would create a loop.' });
  }

  const changes: string[] = [];
  const allowedFields = ['name', 'department', 'systemRole', 'jobRole', 'supervisorId', 'hodId', 'departmentScope', 'email', 'phone'];
  for (const key of allowedFields) {
    if (key in updates) {
      const next = key === 'supervisorId' || key === 'hodId' ? (updates[key] ? String(updates[key]).toUpperCase() : undefined) : (updates[key] || undefined);
      if (user[key] !== next) changes.push(`${key}: ${user[key] ?? '—'} -> ${next ?? '—'}`);
      user[key] = next;
    }
  }
  if (typeof updates.password === 'string' && updates.password.trim().length > 0) {
    const problems = passwordProblems(updates.password.trim(), getPolicy(db).passwordMinLength, sid);
    if (problems.length) return res.status(400).json({ error: problems.join(' ') });
    db.credentials[sid] = db.credentials[sid] || {};
    db.credentials[sid].passwordHash = bcrypt.hashSync(updates.password.trim(), 12);
    db.credentials[sid].mustChangePassword = true;
    db.credentials[sid].tokenVersion = (db.credentials[sid].tokenVersion || 0) + 1;
    changes.push('password reset');
  }
  if (user.systemRole === 'hod' && !user.departmentScope) user.departmentScope = user.department;

  if ('supervisorId' in updates || 'hodId' in updates) {
    db.users.forEach((u: any) => { if (Array.isArray(u.directReports)) u.directReports = u.directReports.filter((r: string) => r !== sid); });
    wireDirectReports(db, sid, user.supervisorId, user.hodId);
  }
  if (['employee', 'supervisor', 'hod'].includes(user.systemRole) && !db.appraisals[sid]) {
    const created = createAppraisalRecord(user, activeUsers(db), newAppraisalExtras(db, user.jobRole), chainPolicyOptions(db));
    if (created.appraisal) db.appraisals[sid] = created.appraisal;
  }
  // Reporting-line or role changes must follow through to in-flight appraisals (V1 froze the chain at creation).
  if (changes.some(c => /^(supervisorId|hodId|systemRole|department)/.test(c))) {
    for (const [empId, a] of Object.entries(db.appraisals) as [string, any][]) {
      if (a.status === 'completed') continue;
      const appraisee = db.users.find((u: any) => u.id === empId);
      const mgr = db.users.find((u: any) => u.id === appraisee?.supervisorId);
      if (empId === sid || appraisee?.supervisorId === sid || mgr?.supervisorId === sid || (a.chain || []).includes(sid)) syncChainAfterOrgChange(db, empId, actor, `Organisation change for ${sid}`);
    }
  }
  audit(db, { action: 'User Updated', actor, ip: req.ip, details: `${sid}: ${changes.join('; ') || 'no changes'}` });
  await writeDB(db);
  res.json({ success: true, user });
}));

// Deactivate (soft delete): appraisal history must survive staff leaving.
app.delete("/api/users/:id", asyncHandler(async (req: any, res: any) => {
  const sid = req.params.id.toUpperCase();
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const user = db.users.find((u: any) => u.id === sid);
  if (!user) return res.status(404).json({ error: "User not found" });
  if (sid === actor.id) return res.status(400).json({ error: 'You cannot deactivate your own account.' });
  if (user.systemRole === "hr_admin" && activeHrCount(db) <= 1) return res.status(400).json({ error: "Cannot delete the last HR administrator." });
  user.deactivated = true; user.deactivatedAt = new Date().toISOString(); user.deactivatedBy = actor.id;
  if (db.credentials[sid]) db.credentials[sid].tokenVersion = (db.credentials[sid].tokenVersion || 0) + 1; // end live sessions
  // Appraisals that depend on this person are flagged, not silently orphaned.
  for (const [empId, a] of Object.entries(db.appraisals) as [string, any][]) {
    if (a.status === 'completed' || empId === sid) continue;
    if ((a.chain || []).includes(sid) || db.users.find((u: any) => u.id === empId)?.supervisorId === sid) syncChainAfterOrgChange(db, empId, actor, `${sid} was deactivated`);
  }
  audit(db, { action: 'User Deactivated', actor, ip: req.ip, details: `${sid} deactivated; appraisal history retained.` });
  await writeDB(db);
  res.json({ success: true, retained: true });
}));

// Permanent erase: HR-only, removes account credentials and appraisal data. Audit entries are retained.
app.delete("/api/users/:id/permanent", asyncHandler(async (req: any, res: any) => {
  const sid = req.params.id.toUpperCase();
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const user = db.users.find((u: any) => u.id === sid);
  if (!user) return res.status(404).json({ error: "User not found" });
  if (sid === actor.id) return res.status(400).json({ error: 'You cannot permanently erase your own account.' });
  if (user.systemRole === "hr_admin" && activeHrCount(db) <= 1) return res.status(400).json({ error: "Cannot erase the last HR administrator." });

  db.users = db.users.filter((u: any) => u.id !== sid);
  if (db.credentials) delete db.credentials[sid];
  if (db.appraisals) delete db.appraisals[sid];
  if (Array.isArray(db.archive)) db.archive = db.archive.filter((a: any) => a.employeeId !== sid);
  if (Array.isArray(db.notifications)) db.notifications = db.notifications.filter((n: any) => n.userId !== sid && n.appraisalId !== sid);
  if (Array.isArray(db.outbox)) db.outbox = db.outbox.filter((o: any) => o.userId !== sid && o.appraisalId !== sid);
  if (db.notes) delete db.notes[sid];
  db.users.forEach((u: any) => {
    if (u.supervisorId === sid) delete u.supervisorId;
    if (u.hodId === sid) delete u.hodId;
    if (Array.isArray(u.directReports)) u.directReports = u.directReports.filter((id: string) => id !== sid);
  });
  audit(db, { action: 'User Permanently Erased', actor, ip: req.ip, details: `${sid} and linked person/appraisal records removed.`, appraisalId: null });
  await writeDB(db);
  res.json({ success: true, erased: sid });
}));

app.post("/api/users/:id/reactivate", asyncHandler(async (req: any, res: any) => {
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const user = db.users.find((u: any) => u.id === req.params.id.toUpperCase());
  if (!user) return res.status(404).json({ error: 'User not found' });
  delete user.deactivated; delete user.deactivatedAt; delete user.deactivatedBy;
  audit(db, { action: 'User Reactivated', actor, ip: req.ip, details: user.id });
  await writeDB(db);
  res.json({ success: true, user });
}));


// ---------- Appraisals ----------
app.get("/api/appraisals", asyncHandler(async (req: any, res: any) => {
  const db = await readDB();
  res.json(scopedAppraisals(db, req.auth.user)); // read-only: nothing is written on GET
}));

app.post("/api/appraisals", asyncHandler(async (req: any, res: any) => {
  const { employeeId, jobRoleKey } = req.body || {};
  if (!employeeId) return res.status(400).json({ error: 'employeeId is required' });
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const employee = db.users.find((u: any) => u.id.toUpperCase() === String(employeeId).toUpperCase() && !u.deactivated);
  if (!employee) return res.status(404).json({ error: 'Employee not found' });
  const extras = newAppraisalExtras(db, jobRoleKey || employee.jobRole);
  const created = createAppraisalRecord(employee, activeUsers(db), extras, chainPolicyOptions(db));
  if (created.errors.length > 0 || !created.appraisal) return res.status(400).json({ error: 'Cannot create appraisal: ' + created.errors.join('; ') });
  const id = employee.id;
  if (db.appraisals[id]) archiveAppraisal(db, db.appraisals[id], 'Replaced by a new appraisal', actor.id);
  db.appraisals[id] = created.appraisal;
  audit(db, { action: 'Appraisal Created', actor, appraisalId: id, ip: req.ip, details: `Template ${created.appraisal.formTemplateId || 'none'} v${created.appraisal.formTemplateVersion || '-'}` });
  await writeDB(db);
  res.json({ ...created.appraisal, warnings: created.warnings });
}));

// Restart archives the previous record. It is never wiped.
app.post("/api/appraisals/:id/restart", asyncHandler(async (req: any, res: any) => {
  const id = req.params.id.toUpperCase();
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const employee = db.users.find((u: any) => u.id === id && !u.deactivated);
  if (!employee) return res.status(404).json({ error: 'Employee not found' });
  const previous = db.appraisals?.[id];
  const reason = String(req.body?.reason || 'Restarted by HR').slice(0, 300);
  const created = createAppraisalRecord(employee, activeUsers(db), { ...newAppraisalExtras(db, employee.jobRole), ...(previous?.cycleId ? { cycleId: previous.cycleId } : {}) }, chainPolicyOptions(db));
  if (created.errors.length > 0 || !created.appraisal) return res.status(400).json({ error: 'Cannot restart appraisal: ' + created.errors.join('; ') });
  if (previous) archiveAppraisal(db, previous, reason, actor.id);
  db.appraisals[id] = created.appraisal;
  audit(db, { action: 'Appraisal Restarted', actor, stage: 'setup', appraisalId: id, ip: req.ip, details: `Previous record archived. ${reason}`, snapshot: previous ? { status: previous.status, currentStep: previous.currentStep, finalScore: previous.finalScore, formTemplateId: previous.formTemplateId, formTemplateVersion: previous.formTemplateVersion } : undefined });
  await writeDB(db);
  res.json(redactAppraisalFor(db, actor, db.appraisals[id]));
}));

app.get("/api/appraisals/:id", asyncHandler(async (req: any, res: any) => {
  const id = req.params.id.toUpperCase();
  const db = await readDB();
  const appraisal = db.appraisals[id];
  const viewer = req.auth.user;
  if (!appraisal || !canViewAppraisal(db, viewer, appraisal)) return res.status(404).json({ error: 'Appraisal not found' });
  // Oversight roles reading someone else's record leave a trace (deduplicated to once per 10 minutes).
  if (viewer.id !== id && ['hr_admin', 'snr_hod', 'third_party'].includes(viewer.systemRole)) {
    const key = `${viewer.id}:${id}`;
    if (Date.now() - (readDedupe.get(key) || 0) > 600_000) {
      readDedupe.set(key, Date.now());
      audit(db, { action: 'Record Viewed', actor: viewer, appraisalId: id, ip: req.ip, details: `${viewer.systemRole} opened this appraisal.` });
      await writeDB(db);
    }
  }
  res.json(redactAppraisalFor(db, viewer, appraisal.status === 'completed' ? appraisal : hydrateAppraisalKra(appraisal)));
}));

app.put("/api/appraisals/:id", asyncHandler(async (req: any, res: any) => {
  const id = req.params.id.toUpperCase();
  const incoming = req.body || {};
  const db = await readDB();
  const user = req.auth.user;
  const existingRaw = db.appraisals[id];
  if (!existingRaw || !canViewAppraisal(db, user, existingRaw)) return res.status(404).json({ error: 'Appraisal not found' });
  const existing = existingRaw.status === 'completed' ? existingRaw : hydrateAppraisalKra(existingRaw);

  // Client-reported audit event (informational). Identity, time and IP are stamped by the server.
  if (incoming.auditEvent && typeof incoming.auditEvent === 'object') {
    const event = incoming.auditEvent;
    const entry = audit(db, {
      action: String(event.action || 'Appraisal event').slice(0, 120), actor: user, stage: String(event.stage || existing.currentStage || 'unknown').slice(0, 60),
      details: String(event.details || '').slice(0, 1000), ip: req.ip, device: String(req.headers['user-agent'] || 'Unknown'),
      appraisalId: id, source: 'client',
    });
    existing.updatedAt = entry.timestamp;
    existing.auditLog = existingRaw.auditLog; // audit() appended the entry to the stored record
    db.appraisals[id] = existing;
    await writeDB(db);
    return res.json({ success: true, appraisal: redactAppraisalFor(db, user, existing), entry });
  }

  if (incoming.baseRev !== undefined && Number(incoming.baseRev) !== (existing.rev || 1)) {
    return res.status(409).json({ error: 'This appraisal was changed in another window or device. Reload to see the latest version.', currentRev: existing.rev || 1 });
  }
  const step = Number(existing.currentStep) || 0;
  const policy = getPolicy(db);
  const formData = incoming.formData
    ? { ...incoming.formData, keyAccountabilities: (incoming.formData.keyAccountabilities || []).length ? incoming.formData.keyAccountabilities : existing.formData.keyAccountabilities }
    : existing.formData;

  if (existing.formTemplate && canWriteAppraisal(existing, user.id)) {
    const rangeErrors = validateRatingRanges(existing.formTemplate, formData, step);
    if (rangeErrors.length) return res.status(422).json({ error: 'Some values are outside the allowed range.', errors: rangeErrors });
  }
  if (incoming.submit && existing.formTemplate) {
    const responseErrors = validateTemplateResponses(existing.formTemplate, formData, step);
    if (policy.requireJustificationAtExtremes && step >= 1) responseErrors.push(...missingExtremeJustifications(existing.formTemplate, formData, step));
    if (responseErrors.length > 0) return res.status(422).json({ error: 'Complete all required template fields.', errors: responseErrors });
    // Reviewers must have signed a conflict-of-interest declaration for their step.
    if (step >= 1 && existing.chain?.[step] === user.id && !(existing.conflict || []).some((c: any) => c.step === step && c.declaredBy === user.id && c.hasConflict === false)) {
      return res.status(422).json({ error: 'Sign the conflict-of-interest declaration before submitting.', errors: ['Conflict declaration missing'] });
    }
  }
  const result = incoming.submit ? submitCurrentStep(existing, user.id, formData) : applyDraft(existing, user.id, formData);
  if (result.ok !== true) return res.status(403).json({ error: result.error });
  const next: any = result.appraisal;

  if (incoming.submit) {
    audit(db, { action: 'Step Submitted', actor: user, stage: step === 0 ? 'self' : `step ${step}`, appraisalId: id, ip: req.ip, device: String(req.headers['user-agent'] || ''), details: `Step ${step} submitted by ${user.name}.` });
    if (next.status === 'completed' && next.formTemplate) {
      try { recomputeScore(next); }
      catch (error) { return res.status(422).json({ error: 'Unable to calculate final score.', details: error instanceof Error ? error.message : String(error) }); }
      onAppraisalCompleted(db, next);
      audit(db, { action: 'Appraisal Completed', actor: user, appraisalId: id, ip: req.ip, details: `Final score ${next.finalScore} (${next.scoreBreakdown?.band?.label || 'unbanded'}). Lifecycle: ${next.lifecycle}.` });
    } else if (next.status === 'completed') onAppraisalCompleted(db, next);
    else {
      const writer = next.chain[next.currentStep];
      notify(db, { userIds: [writer], type: 'your_turn', title: 'An appraisal is waiting for you', body: `${userById(db, id)?.name || id}: it is your turn to complete the appraisal.`, appraisalId: id });
    }
  }
  const savedAt = new Date().toISOString();
  next.updatedAt = savedAt;
  next.rev = (existing.rev || 1) + 1;
  if (!next.createdAt) next.createdAt = existing.createdAt || savedAt;
  next.auditLog = existingRaw.auditLog; // includes entries appended by audit() above
  db.appraisals[id] = next;
  try { await writeDB(db); }
  catch (err) {
    console.error(`Failed to write appraisal ${id}:`, err);
    return res.status(500).json({ error: 'Failed to save appraisal' });
  }
  res.json({ success: true, appraisal: redactAppraisalFor(db, user, db.appraisals[id]) });
}));

// AI Document Parsing
app.post("/api/parse-document", asyncHandler(async (req: any, res: any) => {
  const { contentPart } = req.body;
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  if (!process.env.GEMINI_API_KEY) return res.status(503).json({ error: 'AI import is not configured. Set GEMINI_API_KEY on the server, or build the form manually.' });
  if (!getPolicy(db).aiImportEnabled) return res.status(403).json({ error: 'AI document import is switched off in Settings (it sends the document to a third-party AI service).' });
  audit(db, { action: 'AI Document Import', actor, ip: req.ip, details: 'A document was sent to the AI import service.' });
  await writeDB(db);

  if (!contentPart) {
    return res.status(400).json({ error: "No content provided" });
  }

  let response;
  try {
    response = await getAi().models.generateContent({
      model: "gemini-3-flash-preview",
      contents: { parts: [
        contentPart,
        { text: AI_APPRAISAL_IMPORT_PROMPT }
      ]},
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            formatVersion: { type: Type.STRING },
            name: { type: Type.STRING },
            department: { type: Type.STRING },
            role: { type: Type.STRING },
            instructions: { type: Type.STRING },
            ratingScale: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  score: { type: Type.NUMBER },
                  range: { type: Type.STRING },
                  label: { type: Type.STRING },
                  description: { type: Type.STRING }
                },
                required: ["score", "range", "label", "description"]
              }
            },
            reviewers: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  label: { type: Type.STRING },
                  input: { type: Type.STRING }
                },
                required: ["id", "label", "input"]
              }
            },
            sections: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  title: { type: Type.STRING },
                  type: { type: Type.STRING },
                  weight: { type: Type.NUMBER },
                  items: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        id: { type: Type.STRING },
                        label: { type: Type.STRING },
                        description: { type: Type.STRING },
                        itemWeight: { type: Type.NUMBER },
                        inputs: {
                          type: Type.OBJECT,
                          properties: {
                            employee: { type: Type.STRING },
                            supervisor: { type: Type.STRING },
                            nextLine: { type: Type.STRING }
                          }
                        }
                      },
                      required: ["label", "description"]
                    }
                  }
                },
                required: ["title", "type", "weight", "items"]
              }
            },
            narrativeFields: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  label: { type: Type.STRING },
                  owner: { type: Type.STRING },
                  input: { type: Type.STRING },
                  required: { type: Type.BOOLEAN }
                },
                required: ["id", "label", "owner", "input", "required"]
              }
            },
            signOffs: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  role: { type: Type.STRING },
                  dateRequired: { type: Type.BOOLEAN }
                },
                required: ["role", "dateRequired"]
              }
            }
          },
          required: ["name", "sections"]
        }
      }
    });
  } catch (error) {
    console.error('AI document parse failed:', error);
    const message = error instanceof Error ? error.message : 'The AI document extraction request failed.';
    return res.status(502).json({ error: message });
  }

  if (!response.text) {
    throw new Error("AI failed to extract content");
  }

  try {
    res.json(JSON.parse(response.text));
  } catch (error) {
    console.error('AI document parse returned invalid JSON:', error);
    return res.status(502).json({ error: 'The AI returned an invalid appraisal format. Please retry the import.' });
  }
}));

// Versioned no-code form templates
app.get("/api/form-templates", asyncHandler(async (req: any, res: any) => {
  const db = await readDB();
  const list = db.formTemplates || [];
  if (String(req.query.full) === '1' && req.auth.user.systemRole === 'hr_admin') return res.json(list);
  res.json(list.map(summarizeTemplate));
}));

app.get("/api/form-templates/:id", asyncHandler(async (req: any, res: any) => {
  const db = await readDB();
  const version = Number(req.query.version);
  const matches = (db.formTemplates || []).filter((entry: FormTemplate) => entry.id === req.params.id);
  const template = matches.find((entry: FormTemplate) => !version || entry.version === version)
    || matches.sort((a: FormTemplate, b: FormTemplate) => b.version - a.version)[0];
  if (!template) return res.status(404).json({ error: 'Template not found.' });
  if (req.auth.user.systemRole !== 'hr_admin' && template.status !== 'published') return res.status(404).json({ error: 'Template not found.' });
  res.json(template);
}));

app.post("/api/form-templates", asyncHandler(async (req, res) => {
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const requestedId = String(req.body?.id || req.body?.name || `template-${Date.now()}`)
    .trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
  if (!requestedId) return res.status(400).json({ error: 'Template id is required.' });
  const latestVersion = Math.max(0, ...(db.formTemplates || []).filter((entry: FormTemplate) => entry.id === requestedId).map((entry: FormTemplate) => Number(entry.version) || 0));
  const now = new Date().toISOString();
  const preset = req.body?.presetId ? presetById(String(req.body.presetId)) : undefined;
  if (req.body?.presetId && !preset) return res.status(404).json({ error: 'Preset not found.' });
  const base = preset ? preset.build(now, actor.id) : publishedTemplateFor(db, req.body?.copyFrom || 'default');
  const draft: FormTemplate = {
    ...(base ? ensureVisibleKraSection(JSON.parse(JSON.stringify(base))) : createDefaultTemplate(requestedId, req.body?.name || 'Untitled Form', req.body?.department || 'Organization-wide', [], BEHAVIOURAL, actor.id, now)),
    ...req.body,
    id: requestedId,
    name: String(req.body?.name || 'Untitled Form'),
    department: String(req.body?.department || base?.department || 'Organization-wide'),
    status: 'draft',
    version: latestVersion + 1,
    createdAt: now,
    updatedAt: now,
    updatedBy: actor.id,
    publishedAt: undefined,
  };
  db.formTemplates.push(draft);
  await writeDB(db);
  res.status(201).json(draft);
}));

app.put("/api/form-templates/:id/draft", asyncHandler(async (req, res) => {
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const id = String(req.params.id);
  const version = Number(req.body?.version);
  const index = (db.formTemplates || []).findIndex((entry: FormTemplate) => entry.id === id && entry.status === 'draft' && (!version || entry.version === version));
  if (index < 0) return res.status(404).json({ error: 'Draft template not found.' });
  const existing = db.formTemplates[index];
  const updated: FormTemplate = ensureVisibleKraSection({
    ...existing,
    ...req.body,
    id: existing.id,
    version: existing.version,
    status: 'draft',
    updatedAt: new Date().toISOString(),
    updatedBy: actor.id,
    publishedAt: undefined,
  });
  db.formTemplates[index] = updated;
  await writeDB(db);
  res.json(updated);
}));

app.post("/api/form-templates/:id/validate", asyncHandler(async (req, res) => {
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const template = req.body?.template || (db.formTemplates || []).find((entry: FormTemplate) => entry.id === req.params.id && entry.status === 'draft');
  if (!template) return res.status(404).json({ error: 'Template draft not found.' });
  const errors = validateFormTemplate(template);
  const warnings = errors.length ? [] : templateWarnings(template);
  const simulation = errors.length ? [] : simulateTemplate(template);
  res.status(errors.length > 0 ? 422 : 200).json({ valid: errors.length === 0, errors, warnings, simulation });
}));

app.post("/api/form-templates/:id/publish", asyncHandler(async (req, res) => {
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const id = String(req.params.id);
  const requestedVersion = Number(req.body?.version);
  const index = (db.formTemplates || []).findIndex((entry: FormTemplate) => entry.id === id && entry.status === 'draft' && (!requestedVersion || entry.version === requestedVersion));
  if (index < 0) return res.status(404).json({ error: 'Template draft not found.' });
  db.formTemplates[index] = ensureVisibleKraSection(db.formTemplates[index]);
  const errors = validateFormTemplate(db.formTemplates[index]);
  if (errors.length > 0) return res.status(422).json({ error: 'Template validation failed.', errors });
  const placeholders = db.formTemplates[index].sections.filter((s: any) => s.items.some((i: any) => i.placeholder)).map((s: any) => s.title);
  if (placeholders.length > 0) return res.status(422).json({ error: 'Replace the placeholder items before publishing.', errors: placeholders.map((title: string) => `${title}: contains placeholder items ("rename me").`) });
  const now = new Date().toISOString();
  const published: FormTemplate = {
    ...db.formTemplates[index],
    status: 'published',
    publishedAt: now,
    updatedAt: now,
    updatedBy: actor.id,
  };
  db.formTemplates[index] = published;
  db.scoringWeights = db.scoringWeights || {};
  db.scoringWeights[id] = legacyWeightsFromTemplate(published);
  audit(db, { action: 'Form Template Published', actor, ip: req.ip, details: `Published ${published.name} version ${published.version}. Existing appraisal cycles were not changed.` });
  await writeDB(db);
  res.json({ ...published, warnings: templateWarnings(published) });
}));

app.post("/api/form-templates/:id/duplicate", asyncHandler(async (req, res) => {
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const source = (db.formTemplates || []).filter((entry: FormTemplate) => entry.id === req.params.id).sort((a: FormTemplate, b: FormTemplate) => b.version - a.version)[0];
  if (!source) return res.status(404).json({ error: 'Template not found.' });
  const id = String(req.body?.id || `${source.id}-copy-${Date.now()}`).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  if ((db.formTemplates || []).some((entry: FormTemplate) => entry.id === id)) return res.status(409).json({ error: 'A template with that id already exists.' });
  const now = new Date().toISOString();
  const duplicate: FormTemplate = ensureVisibleKraSection({ ...JSON.parse(JSON.stringify(source)), id, name: req.body?.name || `${source.name} Copy`, status: 'draft', version: 1, createdAt: now, updatedAt: now, updatedBy: actor.id, publishedAt: undefined });
  db.formTemplates.push(duplicate);
  await writeDB(db);
  res.status(201).json(duplicate);
}));

app.post("/api/form-templates/:id/archive", asyncHandler(async (req, res) => {
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const version = Number(req.body?.version);
  const index = (db.formTemplates || []).findIndex((entry: FormTemplate) => entry.id === req.params.id && (!version || entry.version === version));
  if (index < 0) return res.status(404).json({ error: 'Template not found.' });
  db.formTemplates[index] = { ...db.formTemplates[index], status: 'archived', updatedAt: new Date().toISOString(), updatedBy: actor.id };
  await writeDB(db);
  res.json(db.formTemplates[index]);
}));


app.get("/api/presets", (req: any, res: any) => {
  res.json(FORM_PRESETS.map(p => ({ id: p.id, name: p.name, archetype: p.archetype, description: p.description, cadence: p.cadence, suggestedWorkflow: p.suggestedWorkflow })));
});

// Legacy questionnaires (kept for existing custom form compatibility)
app.get("/api/questionnaires", asyncHandler(async (req, res) => {
  const db = await readDB();
  res.json(db.questionnaires);
}));

app.post("/api/questionnaires", asyncHandler(async (req, res) => {
  const questionnaire = req.body;
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  db.questionnaires.push(questionnaire);
  await writeDB(db);
  res.json({ success: true });
}));

app.put("/api/questionnaires/:id", asyncHandler(async (req, res) => {
  const { id } = req.params;
  const updated = req.body;
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  const idx = db.questionnaires.findIndex((q: any) => q.id === id);
  if (idx !== -1) {
    db.questionnaires[idx] = updated;
    await writeDB(db);
  }
  res.json({ success: true });
}));

app.delete("/api/questionnaires/:id", asyncHandler(async (req, res) => {
  const { id } = req.params;
  const db = await readDB();
  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;
  db.questionnaires = db.questionnaires.filter((q: any) => q.id !== id);
  await writeDB(db);
  res.json({ success: true });
}));

// Scoring weights endpoints
app.get("/api/scoring-weights", asyncHandler(async (req: any, res: any) => {
  const db = await readDB();
  if (!requireHrAdmin(req, res, db)) return;
  res.json(db.scoringWeights || {});
}));

app.get("/api/scoring-weights/:id", asyncHandler(async (req: any, res: any) => {
  const { id } = req.params;
  const db = await readDB();
  if (!requireHrAdmin(req, res, db)) return;
  const weights = db.scoringWeights[id];
  if (!weights) {
    return res.status(404).json({ error: "Weights not found" });
  }
  res.json(weights);
}));

app.put("/api/scoring-weights/:id", asyncHandler(async (req, res) => {
  const { id } = req.params;
  const weights = req.body;
  const db = await readDB();

  const actor = requireHrAdmin(req, res, db);
  if (!actor) return;

  const validationError = validateScoringWeights(weights);
  if (validationError) return res.status(400).json({ error: validationError });
  const template = publishedTemplateFor(db, id);
  if (template) {
    const typeToBucket: Record<string, string> = { kra: 'keyAccountabilities', technical: 'technical', behavioural: 'behavioural' };
    for (const [type, bucket] of Object.entries(typeToBucket)) {
      const allowed = new Set(template.sections.filter(section => section.type === type).flatMap(section => section.items.map(item => item.id)));
      const orphan = Object.keys(weights.itemWeights?.[bucket] || {}).find(itemId => !allowed.has(itemId));
      if (orphan) return res.status(400).json({ error: `${bucket} contains an unknown item weight (${orphan}). Edit weights through the published form template.` });
    }
  }

  const previous = db.scoringWeights?.[id];
  const nextVersion = Number(previous?.version || weights.version || 0) + 1;
  const normalizedWeights = {
    ...weights,
    id,
    itemWeights: {
      keyAccountabilities: { ...(weights.itemWeights.keyAccountabilities || {}) },
      technical: { ...(weights.itemWeights.technical || {}) },
      behavioural: { ...(weights.itemWeights.behavioural || {}) },
    },
    version: nextVersion,
    updatedAt: new Date().toISOString(),
    updatedBy: actor.id,
  };
  
  db.scoringWeights = db.scoringWeights || {};
  db.scoringWeights[id] = normalizedWeights;
  audit(db, { action: 'Scoring Weights Changed', actor, ip: req.ip, details: `Changed scoring weights for ${id}.` });
  await writeDB(db);
  res.json(normalizedWeights);
}));


async function startServer() {
  await initDB();
  const db = await readDB();
  if (migrateKraSections(db)) await writeDB(db);
  registerLifecycleRoutes({ app, readDB, writeDB, asyncHandler, templateSnapshotExtras });
  void runBackgroundJobs();
  setInterval(runBackgroundJobs, 3600 * 1000).unref(); // in-process scheduler: run one instance, or move to a job queue when scaling out

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  if (SERVE_BUILT_CLIENT) {
    const distPath = path.join(process.cwd(), "dist");
    if (!existsSync(path.join(distPath, "index.html"))) {
      console.error("Production client build not found. Run `npm run build` before `npm start`.");
      process.exit(1);
    }
    app.use(express.static(distPath));
    // Single-page app fallback so deep links (e.g. /appraisals/E123) load after a refresh.
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api") || req.path.startsWith("/uploads")) return next();
      res.sendFile(path.join(distPath, "index.html"));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: { port: HMR_PORT } },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running at http://localhost:${PORT}${SERVE_BUILT_CLIENT ? " (production build)" : ""}`);
  });

  server.on("error", (err: any) => {
    if (err.code === "EADDRINUSE") {
      console.error(`Port ${PORT} is already in use. Set PORT to a free port and restart.`);
      process.exit(1);
    }
    throw err;
  });
}

startServer();
