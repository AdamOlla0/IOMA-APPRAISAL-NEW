# Architecture

Single TypeScript project: React + Vite front end, Express API in `server.ts`, JSON-file data store.

```
server.ts                 composition root: middleware, auth gate, users, settings, appraisals, templates, startup
server/security.ts        session tokens, login throttling, password policy, SVG sanitiser
server/helpers.ts         policy and terminology defaults, hash-chained audit, notifications, read scoping and redaction
server/lifecycle.ts       conflict, override, reassign, release, acknowledge, dispute, nudge, history, notes, cycles, analytics, audit and export routes
server/scheduler.ts       deadline engine and optional email outbox
src/appraisalEngine.ts    chain building, step submission, locked-step protection (pure, tested)
src/formTemplate.ts       templates, validation, scoring, simulator (pure, tested)
src/presets.ts            industry form presets
src/types.ts              shared types
data/db.json              all data (git-ignored). data/backups/ rolling backups. data/uploads/ logos
```

## Request flow

1. Every `/api` call passes the auth gate (`server.ts`). A session comes from the `gpp_jwt` HttpOnly cookie or an `Authorization: Bearer` token. Public routes are whitelisted by name.
2. Handlers load `db` (in-memory copy), check the caller's relationship to the record (`canViewAppraisal`), change state, write an audit entry (`audit`), then `writeDB`.
3. Reads return records through `redactAppraisalFor`, which hides fields the viewer should not see yet (blind review, held results).

## Appraisal lifecycle

```
in_review (one chain writer at a time)
  -> completed
     -> held (if policy.holdResults) -> released
     -> released -> acknowledged | disputed -> resolved -> closed
     -> closed automatically when the response window ends
```
`status` is `in_progress` or `completed`; `lifecycle` carries the rest. `currentStep` is the index into `chain` of the only person who may write.

## Data model (db.json)

`users`, `credentials` (hash, tokenVersion, mustChangePassword), `appraisals` (current record per person, keyed by staff ID), `archive` (superseded records), `cycles`, `formTemplates` (versioned), `scoringWeights`, `settings` (branding, policy, terminology), `logs` (hash-chained audit), `notifications`, `outbox`, `notes` (private, per author and employee).

## Tests

`npm test` runs type-check, scoring (V1 and V2), PDF, chain, template API, presets and deadline tests. `npm run test:integration` drives the whole API against a fresh server (see the header of `tests/integration/basic_flow.js`).
