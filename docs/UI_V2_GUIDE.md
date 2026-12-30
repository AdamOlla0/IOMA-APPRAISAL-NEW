# Interface guide (Version B)

## Principles applied

1. **Task first.** Each role lands on what it must do now, not on a menu of data.
2. **The organisation's words.** Role names, "appraisal", "cycle", stage names and the dispute label come from Settings > Words you use.
3. **Show status honestly.** Everywhere: who holds it, since when, when it is due, whether it is overdue.
4. **Progressive disclosure.** Rules and deadlines are defaults; a small business never needs to open them.
5. **Calm, readable, accessible.** 16 px base text, solid surfaces, labelled controls, keyboard operable, status never shown by colour alone, light and dark themes, a single brand colour you set.
6. **Phone friendly.** Bottom navigation and a single-column workspace under 820 px.

## Screens by role

| Role | Home | Other screens |
|---|---|---|
| Employee | Current appraisal with a progress line, who has it, due date, next action; previous cycles | Workspace (self-appraisal, then result, acknowledge, dispute), Profile |
| Supervisor / head of department | Own appraisal, "Waiting on me" queue | Team board (filters, nudge), Workspace with conflict declaration, employee's self-ratings beside yours with gap markers, private notes, previous cycles; HODs also see Reports |
| Senior head / independent reviewer | Waiting queue | Team, Workspace with override tools where authorised |
| HR administrator | **Control room**: completion, overdue, by department, and an inbox of stalled items, disputes, held results, broken reporting lines | People (directory, org chart, bulk import with validation, reporting-line check), Cycles, Forms (builder, presets, PDF), Reports (results, distribution, manager calibration), Audit log (filter, verify, export), Settings (look, rules, words, data) |

## The appraisal workspace

Left: section rail with per-section progress. Centre: one section at a time, large rating buttons showing the label of each level, N/A where the form allows it, KRA percentage inputs for the self-assessment. Right: your live score and breakdown, who is involved, private notes, previous cycles. Footer: Back / Next, autosave status. "Review and submit" lists anything missing before it lets you submit, and says who receives the result.

* Two windows editing the same appraisal: the second save is refused with a clear message instead of overwriting.
* Reviewers see the employee's rating beside theirs and a marker where the two differ by 2+ levels (30+ points for KRAs).
* A reviewer must sign the conflict declaration before the editor unlocks.
* Completed or not-your-turn appraisals open a read-only comparison: self, each reviewer and what counted, with an explanation of how each section was built.

## Making it fit your organisation (all in Settings, Forms and Cycles)

* Words, brand colour, logo, light/dark.
* Deadlines, reminder and escalation timing, dispute window.
* Hold results for calibration, blind review, justification at extremes, short chains.
* Forms from presets or the builder: scale from 3 to 10 levels, how ratings become a percentage, N/A, weights, bands, PDF layout.
* Cycles for annual, half-year, quarterly, probation or project rounds.

## Files

`src/v2/App.tsx` routes and gate · `store.tsx` session, settings, terminology, notifications · `ui.tsx` components · `styles.css` design tokens (tenant theming changes `--accent` only) · `pages/*` one file per screen · `components/Shell.tsx` navigation.

## Look and feel

Layered glass panels over a tinted backdrop, hairline gradient strokes, dark theme by default (light available from the sun/moon button; per-person, or forced by HR in Settings).

* **Sidebar** collapses to an icon rail: button in the top bar, button at the bottom of the sidebar, or **Ctrl/Cmd + B**. The choice is remembered. Collapsed icons show their name on hover.
* **Appraisal workspace** has two more collapsible panels: **Sections** (left) and **Details** (right: live score, who is involved, notes, history). Toggle them from the buttons beside the status chip; remembered per browser. Hide both for a focused, full-width form.
* On phones the sidebar becomes a floating bottom bar and blur is reduced to stay smooth.
* White label supports two colours, two logos and a branded welcome screen.
