# White-label edition — Version B

Node 22 recommended. From the folder containing package.json run `npm ci` and `npm run dev`. Visit http://localhost:3000. For an existing sandbox back up its data folder and .env and keep the original project intact. Do not run two copies against the same database.

After first administrator setup open Settings → White label. Select an industry first, then customise your identity. Upload a main logo and optionally a light-coloured alternate for dark backgrounds. Preview both and save. Images are converted to PNG locally; small transparent images work best. Sign out to check the public welcome screen. The main mark is used in PDF reports. Choose “Let each person choose” to keep the theme toggle available. The top-left panel control opens phone navigation. Desktop Ctrl/Cmd+B collapses the sidebar. In an editable appraisal the two panel buttons control sections and details separately.

Industry selections are visual presets; they never change scores or reporting lines. Branding is per installation. For private sandbox use set PUBLIC_DIRECTORY=false before startup. Use synthetic data for testing.

# Appraisal System V2 — Version B (new interface on the new backend)

Everything in Version A's backend, plus a rebuilt interface designed to suit different kinds of organisation: task-first home screens per role, a stepped appraisal workspace, an HR control room, and configuration (wording, rules, forms, cycles) instead of code.

Read `docs/V2_CHANGES.md` (backend), `docs/UI_V2_GUIDE.md` (this interface) and `docs/ARCHITECTURE.md`.

## Run it

```bash
npm install
cp .env.example .env          # then set GPP_JWT_SECRET (openssl rand -hex 48)
npm run dev                   # http://localhost:3000, hot reload, random dev secret if none is set
```

Production: `./start.sh` (installs, builds, creates `.env` with a fresh secret on first run, serves on `$PORT`), or `npm run build && NODE_ENV=production npm start`. On first visit you create the HR administrator.

## Test it

```bash
npm test                                      # type-check + unit and API tests (starts its own temporary server where needed)
GPP_DATA_DIR=$(mktemp -d) PORT=3100 npm run dev   # in one terminal: a FRESH database
BASE_URL=http://localhost:3100 npm run test:integration   # in another: full API walk-through (about 100 checks)
```

UI smoke test (renders the real interface in a simulated browser against a running server and walks each role through its screens):

```bash
GPP_DATA_DIR=$(mktemp -d) PORT=3100 npm run dev     # fresh database
BASE_URL=http://localhost:3100 npm run test:ui
```

## Try it in ten minutes

1. Open the site, create the administrator. Settings: set your organisation name, colour, and rename "Supervisor" or "Appraisal" to your own words.
2. People: add a few people, or import a CSV (download the template on the Bulk import tab). Temporary passwords are shown once. Each person must choose their own at first sign-in.
3. Forms: start from a preset (corporate, NGO, public service, school, frontline, startup) or open the builder. Publish a form. The simulator shows what "all 3s" scores and warns about unfair band mapping.
4. Cycles: launch the cycle. Everyone gets an appraisal and a notification.
5. Sign in as an employee (Home shows the next action), then as the supervisor (Team shows who is waiting on whom; Nudge sends a reminder), then as the head of department.
6. As HR: the Control room lists stalled items, disputes, held results and broken reporting lines. Try Settings > Rules: hold results, blind review, justification at extremes.
7. Employee: acknowledge or dispute the released result. HR resolves the dispute with exact rating adjustments; the score updates and both versions are kept.

## Known limits

* Visual checks were done in headless Chromium at desktop width and 390 px wide. Safari, Firefox and real phones were not tested.
* The form builder is the V1 editor with a scale designer, N/A switch, presets and simulator added. At narrow widths its item rows are tight; use a desktop for form design.
* No translations. Wording is configurable (Settings > Words you use) but the interface is English.
* No SSO or MFA yet.
