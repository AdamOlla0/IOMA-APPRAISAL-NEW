# Version 2 backend: what changed and where

Every item below comes from the audit of V1. "Where" names the file to read. Everything here is covered by an automated test unless marked *(manual)*.

## Security

| V1 problem | V2 fix | Where |
|---|---|---|
| `GET /api/appraisals`, `/api/logs`, `/api/users`, templates, weights open to anyone; any logged-in user received every appraisal | Every `/api` route requires a verified session unless whitelisted (status, setup, login, branding settings, health). Reads are scoped by relationship: self, people in the chain, direct and skip-level manager, department head, HR / senior head / independent reviewer. Pre-login directory is minimal (id, name, department, role) and can be switched off | `server.ts` (auth middleware, `scopedAppraisals`), `server/helpers.ts` (`canViewAppraisal`) |
| Legacy `gpp.` token accepted without checking its signature (forgeable) | Same token format so old clients still decode it, but the signature is an HMAC verified in constant time. Sessions end on password change or deactivation (`tokenVersion`) | `server/security.ts` |
| Hard-coded fallback JWT secret | Production refuses to start without `GPP_JWT_SECRET` (32+ chars). Development uses a random per-process secret | `server/security.ts` |
| No rate limiting, empty passwords allowed | 5 failed attempts lock an account for 15 minutes (per-IP limit is 6x higher so a shared office is not locked out); per-IP request limiter; password policy (length, letters and numbers, not the staff ID, not common); temporary passwords generated when HR sets none; users created by HR must change password at first sign-in | `server/security.ts`, `server.ts` |
| Open CORS, CSP off, cookie flags | Same-origin by default with an allow-list; strict CSP in production; `HttpOnly`, `SameSite=Lax`, `Secure` behind HTTPS; origin check on state-changing requests | `server.ts` |
| SVG logo could carry script | Scripts, event handlers, `foreignObject` and `javascript:` links are stripped on upload and on settings save; `/uploads` is served sandboxed | `server/security.ts` |
| Gemini key baked into the browser bundle by `vite.config.ts` | Removed. The key is server-only | `vite.config.ts` |
| Corrupt `db.json` was silently replaced with an empty database | Falls back to the last good copy; otherwise refuses to start | `server.ts` (`readDB`) |
| Tampered ratings accepted (e.g. rating 99, rewriting an earlier step) | Out-of-range values rejected; earlier steps are restored from their locked submissions on every save | `src/formTemplate.ts`, `src/appraisalEngine.ts` |

## Governance that was cosmetic and is now real

| Feature | V2 behaviour | Where |
|---|---|---|
| Conflict-of-interest declaration | Stored per reviewer step; a reviewer cannot submit without it; declaring a conflict flags the appraisal and notifies HR | `server/lifecycle.ts` |
| Overrides | `force_reopen` reopens the last submitted step and keeps the previous version; `bypass_lock` lets the authorised person write at the current step; both need a reason of 10+ characters and are audited | `server/lifecycle.ts` |
| Dispute | Employee files within a configurable window; HR (not part of the chain) resolves with upheld / partly upheld / rejected and the exact rating adjustments; score is recalculated; before and after are recorded | `server/lifecycle.ts` |
| Results release | Optional hold: completed results stay hidden from the employee until HR releases them | `server/helpers.ts` (`redactAppraisalFor`) |
| Acknowledgement | Agree / agree with comments / disagree, with comments | `server/lifecycle.ts` |
| Audit trail | Written by the server for sign-ins, failures, submissions, completion, overrides, reassignment, release, dispute, settings, user changes and exports. Each entry is hash-chained; `/api/audit/verify` detects edits | `server/helpers.ts` (`audit`) |

## Lifecycle

| V1 problem | V2 fix |
|---|---|
| One appraisal per person, restart wiped it, deleting staff deleted history | Cycles (`/api/cycles`, launch, close). Restart and cycle launch **archive** the old record; staff are **deactivated**, never deleted; `/api/appraisals/:id/history` |
| Chain frozen at creation | Reporting-line, role or department changes rebuild the unsubmitted part of in-flight chains; deactivating a reviewer flags the appraisal; HR can reassign any open step (`/reassign`); loops and self-review are rejected; `/api/chain-health` reports problems |
| Employee whose manager has no manager could never be appraised | Policy `allowShortChain` (default on): the manager reviews alone, with a warning |
| SLA engine read legacy fields and never fired | Deadline engine on the chain model: reminder before due, overdue notice to writer and their manager, escalation to HR and a STALLED flag; runs at start and hourly. In-app notifications always; email when `SMTP_*` is set and `nodemailer` installed |
| No employee closure | Lifecycle `in_review > held > released > acknowledged > disputed > resolved > closed`; unchallenged results close automatically when the window ends |

## Scoring

* New per-template `ratingScale.normalization`: `ratio` (V1 behaviour, the default so no result changes silently) or `min_max` (lowest rating = 0%). The builder (Version B) and `/api/form-templates/:id/validate` show a simulator and warn when "all middle ratings" lands in a low band.
* Items can allow **N/A**; the remaining weights re-normalise. N/A is ignored when the item does not allow it (so it cannot be used to game a score).
* Final score is rounded to 2 decimals before banding; the breakdown records which steps were counted for each section (`sectionSources`).
* No organisation-specific content in code: the seeded default form is generic. Sample forms from the original deployment are seeded only when `SEED_SAMPLE_FORMS=true` and never overwrite an administrator's templates. Six industry presets are available at `/api/presets`.
* Optional policies: blind review, mandatory justification at the extremes, hold results.

## Data and operations

* Reads no longer write. Writes are atomic (temp file then rename), with a rolling `.bak` and a timestamped backup every 6 hours (28 kept) in `data/backups`.
* Optimistic concurrency: send `baseRev` with a save; a stale revision returns 409.
* `better-sqlite3` (unused) removed; `multer` upgraded to 2.x.
* `GET /api/admin/export` for a full JSON export (credentials excluded).
* Health check at `/api/health`.

## Not done, on purpose, and why

* **Still a single JSON file.** It is now safe (atomic, backed up, concurrency-checked) but is single-instance only. Move to PostgreSQL before running more than one server or beyond a few thousand staff. The route layer calls only `readDB`/`writeDB`, which is the seam for that change.
* **In-process scheduler.** Run one instance, or move `runBackgroundJobs` to a queue when scaling out.
* **No SSO or MFA.** Add OIDC (Entra, Google, Okta) before enterprise customers ask.
* **`xlsx@0.18.5`** (client-side bulk import in the legacy UI) has known advisories and no fixed release on npm. Version B parses CSV instead and does not use it; Version A keeps it. Prefer CSV for imports.
* **No translations.** Wording is configurable (terminology) but the interface is English.
* **Unreviewed legal settings.** Retention, confidentiality and rebuttal rules differ by country and sector. Defaults are documented here; have them checked for your market.
