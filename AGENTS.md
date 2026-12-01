# AGENTS.md — Billing

Orientation for any AI agent or developer touching this codebase. The product
spec is `project.md` (single source of truth, §-references below); this file is
the operational contract. Together they are sufficient to recreate the project —
read `project.md` for behaviour, this file for how the code is organized and
which rules keep it working.

## Commands

```powershell
# ONE command for a working local instance: installs deps, writes .dev.vars
# when missing, migrates, builds the SPA, starts wrangler dev and waits for 200
powershell -ExecutionPolicy Bypass -File scripts/dev.ps1     # or: npm run serve
#   -Background  start detached    -Port 8788    -SkipMigrate
bash scripts/dev.sh                   # the same launcher on Linux/macOS (npm run serve:linux)
#   --background  detached    --port 8788    --skip-migrate    --ip 127.0.0.1
npm run preflight                     # read-only: live D1 exists, SPA build current, remote migrations applied
npm run deploy:remote                 # build → preflight → remote migrations → deploy (wrangler.live.toml)

# ...or the individual steps:
npm install --legacy-peer-deps   # wrangler ↔ workers-types peer conflict
cd web && npm install            # SPA deps
npm run web:build                # web/build/ must exist before wrangler dev
npm run db:migrate:local         # apply migrations/ to the local D1
npm run dev                      # wrangler dev on :8787, bound to 0.0.0.0 (LAN)
npm run verify                   # tsc + vitest (69) + svelte-check — before EVERY commit
node scripts/smoke.mjs           # 51-check end-to-end API suite vs a running dev server
```

Local secrets live in `.dev.vars` (`JWT_SECRET`, gitignored; see
`.dev.vars.example`). Local dev DB is `.wrangler/` — deleting it is always
safe; re-run `db:migrate:local`. The local preview convention is `admin` /
`adminpass`.

## Hard rules

### Behaviour (spec § references are authoritative)

1. **Auto-calc always re-applies (§3).** On **Monthly** sites, FT Days Worked
   (`WorkDays − PH − Leave`) and Missed Coverage (`WorkDays − PH − FT − ΣBF`,
   clamped ≥ 0) recompute on *every* upstream change — Work Days, PH, Leave,
   FT Days, any BF days — **including over a previous manual override**. An
   override holds only until the next upstream change. On **Daily** sites
   these fields never auto-apply; they only *suggest*. Never reintroduce
   detach/re-arm state for this. **Opening a saved month applies nothing:**
   the effects are keyed to their upstream inputs, so the loaded FT Days and
   Missed Coverage stay exactly as stored — a month saved as 20 FT / 1 missed
   reopens as 20 / 1, never 22 / 0.
2. **Leave → BF creates exactly ONE line, ever (§4).** First Leave > 0 pushes
   one empty-named BF line (`days = Leave`). Every later Leave edit **re-syncs
   `bfs[0].daysWorked` to the new Leave — even over a manual edit** — it never
   pushes a second line, no matter how many times Leave changes. If the user
   deleted the line, the next Leave edit re-creates it. Its Days cell is blue
   while it carries the synced value.
3. **Auto-cell colours (§3): blue when value > 0** for FT Days Worked and the
   synced BF line; **Missed Coverage is red when > 0**, blue at 0, with a
   brief flash when a recompute lands. There is no yellow/detached state.
4. **Empty BF names block Save AND Export** — client-side (highlight +
   disabled buttons) and server-side (`normalizeEntryPayload` throws → 400).
   Never loosen one side only.
5. **Save semantics are §7.7, not "append a version every save":** a month
   with no version yet → Save creates **v1 silently**; after that, Save
   **overwrites the current working state without creating a version** unless
   the user explicitly picks **Save as New Version** in the prompt. Opening a
   month writes **nothing**. Exporting with unsaved changes triggers the same
   prompt first.
6. **Entry rows snapshot `billing_type` + `rate_minor` on first creation**
   (ensureEntry). Project edits are never retroactive; the **Apply backwards**
   control (with its month picker) is the only way to push
   rate/FT/billing-type into existing entries, and it touches **only the months
   ticked** — an explicit empty list applies nothing (it must never fall back to
   "every month"). Re-saving a month must not re-copy the rate.
7. **Half-days (§3):** every Days field accepts `0.5` steps — FT Days Worked,
   BF Days Worked, FT Leave and the Missed Coverage they derive. A half leave
   day syncs a `0.5`-day BF line, so the half-day equivalent is what gets
   paid. The trailing `.5` bills at that line's **Half Day Rate**, which
   defaults to **half the applicable full rate** — on a monthly site, half the
   **daily equivalent**, never half the monthly rate — when the stored value
   is 0; > 0 overrides. Numeric
   inputs are `type="text" inputmode="decimal|numeric"` — manual typing only,
   no spinners, no wheel stepping. OT quantities take fractions the same way:
   `0.5` h is half the hourly rate.
7b. **Dispatch sites (§2.3, §3) are a third billing type.** An entry with
   `billing_type = 'dispatch'` has **no main worker** — `ensureEntry` stores an
   empty `ft_name` and the read paths must **never** heal it from an assignment
   — and no FT/Leave/BF/Missed Coverage fields. The month is a `dispatch_lines`
   list: **worker + days + a free-text note** (e.g. a ticket number). An empty
   worker name blocks Save/Export exactly like an empty BF name
   (`normalizeEntryPayload`). Billing is `Σ days × the project's daily
   rate` (Extra Support days fold in at the same rate) `+ Additional Costs + OT`.
   Worker names are snapshotted, so a pool rename rewrites `dispatch_lines` and
   every version snapshot too.
7c. **KT session is Extra Support's twin (§2.5).** `kt_lines` has the same
   shape and rules as `extra_support_lines` — worker + days + rate + optional
   half-day rate, the trailing `.5` priced at that line's half-day rate — but
   it is a **separate list, section and export table**. Never merge the two: a
   month may hold both, and the dashboard, summary, PDF and CSV each show KT
   session as its own block with its own amounts. Empty names do not block a
   save (same as Extra Support). A pool rename rewrites `kt_lines` and every
   version snapshot as well.
   One deliberate difference: **only Extra Support carries a `multiplier`**
   (NOT NULL DEFAULT 1, migration 0011) and the line bills
   `days × rate × multiplier` — on Daily/Dispatch sites the factor also scales
   the day count billed at the site's daily rate. KT session billing stays a
   plain `days × rate` on screen, in the PDF and in the CSV alike; do not add a
   factor there without an explicit request.
7d. **Additional Costs are lines, not one amount (§3).** `additional_cost_lines`
   holds any number of **description + unit price + qty** rows per month
   (transport, materials…), each billed on top of everything else — never
   reconciled with the day pool. The columns are `unit_minor` and `qty`
   (renamed from `amount_minor`/`multiplier` by migration 0013) and a line
   bills `unit × qty`: €40 per day for 4 days is **Unit 40.00 · Qty 4 · Amount
   160.00**. Blank/0 qty normalises to 1, but qty **never** scales a day count —
   a cost is not per-day work. Unit, Qty and Amount are shown on screen, in the
   PDF and in the CSV, always in that order and always all three, so the amount
   can be checked without opening the dashboard. `monthly_entries.extra_costs_minor`
   is legacy only (always 0 since migration 0010 folded the old totals into
   one line) and must never be re-introduced as a billing source. A line with
   neither a description nor a unit price is dropped on save.
8. **Rounding (§5.4):** FT + BF day-based amounts (incl. half-day portions)
   are reconciled by **largest-remainder** so shares sum exactly to the site
   total — no phantom cents. OT and Extra Support round **independently** and
   are added on top. All money is integer minor units end to end; convert at
   the UI edge only (`parseMoneyInput` / `fmtMoney`).
9. **Exports (§8):** Daily Equivalent, formulas, and per-page totals must
   never appear. Site totals are labelled with the **site's own name**
   ("Milan total"). Missed Coverage appears only when **both** MC > 0 **and**
   the month's `show_missed_coverage` flag is set (the subtle "show on
   export" checkbox; default off — the amount is unaffected either way);
   Additional Costs only when at least one line carries a unit price (one row
   per line: unit price, qty, amount and its description); Notes only when present. Short month form
   everywhere (`SEP 2026`); Dashboard month selector **defaults to current − 1**.
   PH appears **only in the workers table's PH column** (FT row) — never as a
   standalone "Public Holidays: N" line in the PDF, the on-screen preview, or
   anywhere else. The **export header is ONE LINE IN THREE POSITIONS** in the
   cream band: **company name left**, **`Client September 2026` centred**
   (bold grey `--ink-soft` — the title, full month name here), **`N Work Days`
   right** (regular, same grey). The centre part must land on the page's true
   centre line, so the two side columns are equal (screen: `grid-template-columns:
   1fr auto 1fr`; PDF: `widths: ['*', 'auto', '*']`). It appears **once per
   document** — never per site block; omit the count from the header if the
   exported sites' Work Days differ. Everywhere else month codes are always
   **three letters** (`SEP`, `OCT`, `DEC` — never `SEPT`), from the explicit
   `MONTH_CODES` table in `web/src/format.ts`: never `toLocaleDateString`
   (en-GB gives "Sept"); the document header is the deliberate exception that
   spells the month out. Screen and PDF headers must render the same three
   parts in the same order — change one, change the other. In the **dashboard
   form only**, the PH input (and FT PH chip) **and the unpaid-Leave input**
   get the red `--danger` edge + tint when > 0 (`.cost-flag`, same signal as
   Additional Costs); exports stay neutral.
9b. **Dashboard context is session-sticky (`web/src/stores.ts` →
   `dashContext`).** The month defaults to current − 1 only on the first
   Dashboard visit of a session; afterwards the chosen month + client + site
   survive navigation (Preview, Clients, … → back). Never re-derive the month
   from the clock on remount — that resets the user's working context.
9c. **Fresh months start at zero — never seeded from the previous month.**
   `ensureEntry` hardcodes PH 0, Leave 0, FT Days 0, MC 0 and no lines; only
   Work Days and the site's current FT name default in. Work Days is the
   calendar (Mon–Fri) count for **Monthly** sites and **0 for Daily sites** —
   a Daily contract bills the days actually worked, so the operator types the
   count instead of inheriting a full month. Never "helpfully" copy last month's values forward; the smoke suite's
   fresh-month-isolation check guards this.
9d. **Export site selection (§8.1):** the Client Summary shows one tick per
   site (all ticked by default). Unticking drops it from the screen, the PDF
   (a filtered summary subset) and the CSV (`?project_ids=a,b,c`, which also
   recomputes the CSV GRAND TOTAL over the ticked sites only). Selection state
   is `selectedIds`, where **`[]` means "all sites"** — a toggle therefore
   works on the effective set and normalises back to `[]` when everything is
   ticked again; unticking the last remaining site is refused (never export
   nothing). The picker and the `n sites` badge (the count of sites actually
   exported — never "n of m") are screen-only.
10. **Frozen months reject saves** server-side (`isFrozenMonth`, UTC;
    current + previous 2 months editable). The UI's read-only mode is
    convenience; the API check is the law.
10b. **Archived sites are invisible to the working Dashboard** (site list
    filtered on `archived` for every month); they also refuse new months
    server-side. Their historical data still exports for past months and
    remains viewable in Archives.
11. **D1 writes for a save go through one `db.batch`** (entry update + line
    replace + version snapshot when applicable) — a half-saved month is
    impossible.

### Code / platform

12. **The calc engine (`src/lib/calc.ts`) is the only place formulas live.**
    Summary/CSV builders (`src/lib/summary.ts`, `src/lib/csv.ts`) are the only
    source of client-facing numbers.
13. **`requireAuth` must stay mounted for all `/api/*` except `/api/auth/*`**
    (src/index.ts). The wrapper must **return** `requireAuth(c, next)` —
    merely awaiting it drops the early 401 ("Context is not finalized"). The
    smoke suite's "unauthenticated /api/clients is 401" check guards this.
14. **Role checks read the fresh D1 user** (`c.get('user')`), never token
    claims. Mutations require admin; GETs stay viewer-readable.
15. **Svelte 5 runes:** components using `$state`/`$derived`/`$effect` take
    props via `$props()` (`export let` errors in runes mode); every
    template-mutated variable must be `$state`; use the `$state<T | null>(
    null)` generic form to avoid a narrowing bug that types unions as
    `never`. Wrap effect bodies that write state the same effect reads in
    `untrack` where needed to avoid loops.
16. **Migrations are append-only** (`migrations/0001`…`0006`); never edit an
    applied file. Remote needs the real `database_id` in wrangler.toml first.

### Brand & export styling (do not drift)

17. **Palette — exactly four colors:** `#346739` (dark green, primary),
    `#79AE6F` (mid green), `#9FCB98` (light green), `#F2EDC2` (cream).
    Defined once as CSS vars in `web/src/app.css` (screen) and mirrored in
    `web/src/print.css` and the `GREEN_DARK/GREEN_MID/GREEN_LIGHT/CREAM`
    constants of `web/src/pdf/buildClientPdf.ts`. New UI/exports use these —
    never introduce ad-hoc colors.
18. **The PDF is built by pdfmake, not the print engine.**
    `web/src/pdf/buildClientPdf.ts` is the only PDF path: landscape A4,
    two-column grid of framed site blocks (cream header bands, green
    outlined tables, green total bars), **Grand Total rendered only on the
    last page** via the footer `(currentPage, pageCount)` callback — that
    footer is a three-cell bar (`['*', 'auto', 'auto']`) reading **client name
    left, `Grand Total — <Month Year>` + amount right**, exactly like the
    on-screen grand-total bar — and the company name from Settings goes in the
    document header's left position. `window.print`/print.css is a manual
    fallback, never the primary export. pdfmake 0.3 wiring:
    `import pdfMake from 'pdfmake/build/pdfmake'` +
    `addVirtualFileSystem` from `pdfmake/build/vfs_fonts` — column `widths`
    arrays must use `'auto'`, never `undefined`.

## Landmines

- **The session cookie's `Secure` flag is derived from the request scheme.**
  `secure: new URL(c.req.url).protocol === 'https:'`. On the office LAN
  (`http://192.168.x.x:8787`) a `Secure` cookie is dropped by the browser and
  every request after login comes back 401, so it must stay false there; on a
  live Cloudflare deployment (https only) it must be true. Do not hard-code
  either value — one code path serves both. `npm run dev` and the launchers
  bind `0.0.0.0` so the LAN can reach it.

- **`wrangler.toml`'s `database_id` is the LOCAL database, and changing it
  silently re-keys local dev state.** `wrangler dev` picks its SQLite file by
  that id: paste the remote id there and the local app opens a brand-new empty
  database (setup screen, no clients) while the old data sits unreferenced in
  `.wrangler/state`. The live deploy therefore uses its own config,
  `wrangler.live.toml` (identical except the real remote D1 id, applied with
  `--config wrangler.live.toml`). Bindings, vars or DO migrations added to one
  must be added to the other.
- **`web/build/` must exist before `wrangler dev`** (assets binding) — run
  `npm run web:build` on a fresh checkout or after frontend changes.
- **After editing anything under `web/src` or `src/`, rebuild AND restart
  `wrangler dev`** — a running server keeps serving the old bundle/worker, so
  fixes look like they "did nothing" on the live preview. After a rebuild the
  browser may also cache a stale `index.html`; hard-reload.
- **Native `<select>` options can't be clicked via the preview bridge** — set
  `value` + dispatch `change` when smoke-driving the UI.
- **D1 cannot widen a `CHECK` constraint in place, and its migrations run in a
  single transaction** — `PRAGMA foreign_keys = OFF` is a no-op and
  `defer_foreign_keys` does not stop `ON DELETE CASCADE` from firing. Migration
  `0008_dispatch.sql` widened `billing_type` to include `'dispatch'` with the
  **Detach → Rebuild → Reattach** recipe: demote a CASCADE child's FK to NO
  ACTION by rebuilding it, rebuild the parent, reattach the child, then
  `PRAGMA foreign_key_check; PRAGMA defer_foreign_keys = OFF;` immediately
  before the implicit COMMIT (the DROP+RENAME leaves SQLite's deferred-FK
  counter non-zero). Copy the pattern for any future CHECK change; never just
  `PRAGMA foreign_keys = OFF`.
- **D1 has no cascading deletes for entry/line tables** (only
  `project_workers`/`workers` cascade in migration 0002): route code deletes
  children explicitly before parents — keep that order in any new delete path
  (versions and lines before entries; entries before sites).
- **Worker assignments are per-site rows (`project_workers`)**, filtered by
  country. The entry's FT name and BF names are snapshots from save time;
  site re-assignment must never rewrite existing months. **Worker renames are
  the deliberate exception, and they are built in:** renaming a worker is
  system-wide by design, so `PUT /api/workers/:id` calls
  `renameWorkerEverywhere()` (`src/db/queries.ts`) whenever the name actually
  changes — one batch rewriting the pool row plus `monthly_entries.ft_name`,
  `entry_bfs.name`, `dispatch_lines.worker_name`,
  `extra_support_lines.worker_name` and `ot_lines.worker_name` for **every**
  month (archived included), then the JSON
  of every `entry_versions.snapshot` that contains the old
  name, rewritten via `renameInSnapshot()` (`src/lib/rename.ts`). Never rename
  a worker with a bare `UPDATE workers SET name` — past months, exports and
  archives would keep the old name. Matching is by exact whole-field value, so
  `Ana` can never rewrite `Anabel`, and free-text "+ Other" names are only
  touched when they are character-for-character the old name. The endpoint
  returns the counts (`{ entries, bfs, support, ot, versions }`) and the
  Workers register reports them in its toast. **Site names need no such
  sweep** — they are joined live from `projects.name`. Extra Support and
  OT worker dropdowns share one candidate list: **main worker + assigned
  BFs** (BF lines themselves stay BF-only), each with the "+ Other / New
  tech…" free-text escape hatch (`other: true` swaps select → input).
  **OT lines carry an OT rate and an OT multiplier.** The rate
  (`ot_lines.rate_minor`) is per unit — per day for Daily, per hour for Hourly
  — and `0` means "use the site default" (the daily equivalent, or its 1/8
  share per hour), matching the half-day-rate convention; the dashboard shows
  that default as the box's placeholder and a typed value overrides it for
  that line only. Math: `rate × quantity × multiplier`, except an Hourly line
  over 4 h which bills one full day (8 rates). Quantity is fraction-capable:
  **`0.5 h` is a first-class OT line** and prices at half the hourly rate.
  The stored `amount_minor` is still the billed figure, and it keeps following
  its inputs until the user types their own — reopening a saved month re-arms
  that for lines whose stored figure equals the formula (`otAmountIsAuto`),
  while a stored figure that differs was typed on purpose and stays pinned. The **multiplier** (`1` plain, `1.5`
  time and a half) scales the rate. The column/field is always the word
  **`Multiplier`** (`Type · Rate · Qty · Multiplier · Amount` on the on-screen
  site card and in the PDF; `Multiplier` in the CSV), never a bare `×`; the cell
  **value** renders as a factor — `×1.5`. Exports also print the **applicable
  per-unit rate** (`otApplicableRate`: the line's own rate, or the site default
  when the box was left empty), so `Daily · 400.00 · 2 · ×1 · 800.00` adds up on
  its face.
- **The DO export**: `PresenceDO` must be exported from `src/index.ts` or
  wrangler refuses to start ("Durable Objects ... not exported").
- **The first login = the owner:** `POST /api/setup` refuses once any user
  exists; further users come from the Users page. Reset by truncating
  `users` — never by redeploying.

## Where things live

| Path | Role |
| --- | --- |
| `src/routes/entries.ts` | GET (ensure + defaults + frozen flag), PUT (validate → 409 conflict → §7.7 save: overwrite or new version), versions, archive |
| `src/lib/calc.ts` | **all** formulas: daily equivalent, client billing (monthly / daily / dispatch), worker billable, largest-remainder reconciliation, half-day rates, OT/Extra-Support rounding |
| `src/lib/summary.ts` + `src/lib/csv.ts` | the client-facing summary + flat CSV — the only client-facing number sources |
| `src/lib/window.ts` | editable window (current + previous 2 months, UTC) |
| `src/lib/countries.ts` | full ISO 3166-1 list for the country dropdowns |
| `src/db/queries.ts` | every D1 query, one function per operation |
| `web/src/views/EntryForm.svelte` | all form behaviour: always-recompute FT/MC, Leave→BF single-line re-sync, blue/red auto cells, blocking validation, OT defaults, §7.7 save dialog, presence chip, history |
| `web/src/views/Summary.svelte` + `SiteBlock.svelte` | on-screen client preview styled like the export (centred cream header band, framed site cards, green total bars, 2-col grid, per-site export tick boxes) |
| `web/src/pdf/buildClientPdf.ts` | pdfmake export engine (branded, Grand-Total footer callback) |
| `web/src/print.css` | print fallback + brand styling for plain Ctrl+P |
| `web/src/app.css` | brand palette CSS vars + base styling |
| `web/src/lib/month.ts` + `web/src/defaults.ts` | browser-side freeze window, short-month form, form defaults (month = current − 1) |
| `scripts/smoke.mjs` | 41-check end-to-end API suite — run after any API change (leaves `Smoke Client*` rows behind; clean them FK-first) |
| `scripts/dev.ps1` | One-command local server (`npm run serve`): deps + `.dev.vars` + migrations + SPA build + `wrangler dev`, then polls until it answers 200. `dev.cmd` is the double-clickable wrapper. Pure ASCII so legacy consoles render it |
| `scripts/dev.sh` | The same one-command launcher in bash for **Linux/macOS** (`npm run serve:linux`): identical steps and checks, GNU-style flags (`--port`, `--ip`, `--background`, `--skip-migrate`, `--timeout`), readiness polled with Node's `fetch` so curl is not needed. Foreground mode traps Ctrl+C and stops `wrangler dev` with it |
| `wrangler.live.toml` | The **live deploy** config (`--config wrangler.live.toml`): byte-identical to `wrangler.toml` except the real remote D1 id, since local dev state is keyed by `database_id` |
| `scripts/predeploy.mjs` | `npm run preflight` — read-only checks before a live deploy: the configured D1 exists in the account, `web/build` is newer than `web/src`, every migration is applied remotely. Exits 1 on a problem; never writes |

## Reproduction recipe (fresh machine)

```powershell
git clone <repo> && cd billing
npm install --legacy-peer-deps
cd web && npm install && cd ..
copy .dev.vars.example .dev.vars      # set any random JWT_SECRET
npm run web:build
npm run db:migrate:local
npm run dev                           # → http://127.0.0.1:8787
# first visit = setup screen → create the owner (admin)
npm run verify && node scripts/smoke.mjs
```

Production deploy: see README "Deploy (production)".
