import crypto from 'crypto';
import jwt from 'jsonwebtoken';

const PROD = process.env.NODE_ENV === 'production' || process.argv.includes('--prod');

function resolveSecret(): string {
  const configured = process.env.GPP_JWT_SECRET;
  if (configured && configured.length >= 32) return configured;
  if (PROD) {
    console.error('FATAL: GPP_JWT_SECRET must be set to a random string of at least 32 characters in production.');
    process.exit(1);
  }
  // Development: a fresh random secret per process. Sessions simply end on restart.
  console.warn('[security] GPP_JWT_SECRET not set; using a random development secret (sessions reset on restart).');
  return crypto.randomBytes(48).toString('hex');
}

export const JWT_SECRET = resolveSecret();
export const IS_PRODUCTION = PROD;

export type SessionPayload = { userId: string; role: string; iat: number; exp: number; tv?: number };

/**
 * Client-compatible session token: gpp.<base64 payload>.<HMAC-SHA256 signature>.
 * V1 accepted these without ever checking the signature (forgeable). The format is kept so the
 * existing UI can still decode the payload, but the signature is now verified in constant time.
 */
export function signSessionToken(payload: Omit<SessionPayload, 'iat' | 'exp'>, hours: number): string {
  const full: SessionPayload = { ...payload, iat: Date.now(), exp: Date.now() + hours * 3600_000 };
  const body = Buffer.from(JSON.stringify(full)).toString('base64');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(body).digest('base64url');
  return `gpp.${body}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || !token.startsWith('gpp.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const expected = crypto.createHmac('sha256', JWT_SECRET).update(parts[1]).digest('base64url');
  const a = Buffer.from(parts[2]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString('utf-8')) as SessionPayload;
    if (!payload.userId || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function signJwt(payload: { userId: string; role: string; tv?: number }, hours: number): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: `${hours}h` });
}

export function verifyJwt(token: string | undefined | null): SessionPayload | null {
  if (!token || token.startsWith('gpp.')) return null;
  try {
    return jwt.verify(token, JWT_SECRET) as unknown as SessionPayload;
  } catch {
    return null;
  }
}

export function tokenFromRequest(req: any): string | null {
  const header = String(req.headers.authorization || req.headers['x-access-token'] || '');
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : header;
  if (bearer) return bearer;
  return null;
}

export function cookieFromRequest(req: any, name = 'gpp_jwt'): string | null {
  const cookies = String(req.headers.cookie || '').split(';').map((entry: string) => entry.trim());
  const hit = cookies.find((entry: string) => entry.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
}

/** Resolve a signed payload from the cookie JWT or an Authorization header (either token format). */
export function payloadFromRequest(req: any): SessionPayload | null {
  const cookie = cookieFromRequest(req);
  if (cookie) {
    const fromCookie = verifyJwt(cookie);
    if (fromCookie) return fromCookie;
  }
  const bearer = tokenFromRequest(req);
  if (!bearer) return null;
  return verifySessionToken(bearer) || verifyJwt(bearer);
}

// ---------- Login throttling ----------
type Attempt = { count: number; first: number; lockedUntil?: number };
const attempts = new Map<string, Attempt>();
const MAX_ATTEMPTS = Number(process.env.LOGIN_MAX_ATTEMPTS) || 5;
const WINDOW_MS = 15 * 60_000;
const LOCK_MS = 15 * 60_000;

export function loginLockRemainingMs(key: string): number {
  const entry = attempts.get(key);
  if (!entry?.lockedUntil) return 0;
  const left = entry.lockedUntil - Date.now();
  if (left <= 0) { attempts.delete(key); return 0; }
  return left;
}

export function recordLoginFailure(key: string): number {
  const max = key.startsWith('ip:') ? MAX_ATTEMPTS * 6 : MAX_ATTEMPTS; // one shared office IP must not lock everyone out
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now - entry.first > WINDOW_MS) {
    attempts.set(key, { count: 1, first: now });
    return 1;
  }
  entry.count += 1;
  if (entry.count >= max) entry.lockedUntil = now + LOCK_MS;
  return entry.count;
}

export function clearLoginFailures(key: string) { attempts.delete(key); }

// ---------- Generic per-IP request limiter ----------
const buckets = new Map<string, { n: number; reset: number }>();
export function rateLimit(limit: number, windowMs: number) {
  return (req: any, res: any, next: any) => {
    const key = `${req.ip}:${req.baseUrl || ''}${req.path.split('/').slice(0, 3).join('/')}`;
    const now = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || now > bucket.reset) {
      buckets.set(key, { n: 1, reset: now + windowMs });
      return next();
    }
    bucket.n += 1;
    if (bucket.n > limit) {
      res.setHeader('Retry-After', Math.ceil((bucket.reset - now) / 1000));
      return res.status(429).json({ error: 'Too many requests. Please slow down.' });
    }
    next();
  };
}
setInterval(() => { const now = Date.now(); for (const [k, v] of buckets) if (now > v.reset) buckets.delete(k); }, 60_000).unref();

// ---------- Passwords ----------
export function passwordProblems(password: unknown, minLength = 8, userId?: string): string[] {
  const problems: string[] = [];
  const value = typeof password === 'string' ? password : '';
  if (value.length < minLength) problems.push(`Password must be at least ${minLength} characters.`);
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) problems.push('Password must contain letters and numbers.');
  return problems;
}

export function randomPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  const bytes = crypto.randomBytes(12);
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return `${out}7`;
}

// ---------- SVG hygiene ----------
export function sanitizeSvg(svg: string): string {
  return svg
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<script[^>]*\/>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<(iframe|object|embed|audio|video)[\s\S]*?(<\/\1>|\/>)/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|xlink:href)\s*=\s*("\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '$1=""');
}

export function sanitizeSvgDataUrl(dataUrl: string): string {
  const idx = dataUrl.indexOf('base64,');
  if (idx === -1) return dataUrl;
  const raw = Buffer.from(dataUrl.slice(idx + 7), 'base64').toString('utf-8');
  return 'data:image/svg+xml;base64,' + Buffer.from(sanitizeSvg(raw)).toString('base64');
}

export const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
