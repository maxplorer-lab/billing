## 1. Overview

This is a **Cloudflare Workers project**: a multi-user web application for a cleaning contractor who manages multiple client sites, built and hosted entirely on Cloudflare's platform.

The system allows:
- Managing clients and their sites (projects)
- Recording monthly attendance of one Full-time (FT) worker and any number of Backfill (BF) workers per site
- Calculating what the client should be billed
- Producing clean, professional PDF and CSV exports for invoicing purposes

**Technology stack**
- Cloudflare Workers (free tier)
- Cloudflare D1 (SQLite)
- Durable Objects for live collaborative state, one instance per project, flushing through to D1 on save
- PDF generated entirely on the frontend using a layout-engine library (pdfmake) — no server-side PDF storage or R2

**Platform**
Desktop-only. No mobile-responsive layout is required or planned.

**Scale**
Fully flexible. No artificial limits on number of clients, projects, or monthly entries — only the practical limits of Cloudflare's free-tier quotas.

**Billing cadence**
Billing is done in the first week of the new month, for the month that just ended. The Dashboard's month selector defaults to **current month − 1** whenever it's opened, rather than the current calendar month.

**History & versioning policy**
- The current month + the previous 2 months (3 months total) remain fully editable.
- Months older than 3 months become **frozen archives** (immutable snapshots).
- Saving does not always create a new version — see §7.7 for the exact prompt logic.
- Any version of a monthly entry can be opened read-only via a **View** button, at any time.
- Multiple saved versions of the same month/project can coexist and are all individually viewable.
- Archived/frozen versions keep the exact worker names, numbers and rates that existed at the moment they were saved — later changes elsewhere never alter them.

---

## 2. Core Entities

### 2.1 Client
- Plain-text name only
- One client owns many sites
- Primary export unit = one PDF / one CSV per client (with the option to export a single site)

### 2.2 Workers Pool (system-wide)
A single global pool of workers, managed on its own page:
- Full name
- City
- Country (full ISO 3166-1 dropdown)
- Internal-only `source` (direct / recruiter + note) — never appears on any export
- Status: **active** or **retired**. Retiring keeps a worker's history but removes them from every assignment picker.
- **A rename is system-wide**: it rewrites the name on every saved month the worker appears in — FT name, BF lines, Extra Support and OT lines — and in every saved version, past and archived alike, because a save copies the name into the entry. The register reports what it changed.

The pool list is a proper staff register, not a bare table: a **search box** (name / city / country / source), **click-to-sort column headers** (worker, country, city, source, status — with the active direction marked), an active/retired counter, and a **Show retired (n)** toggle. **Retired workers are hidden by default**; ticking the toggle reveals them dimmed. Being present in this pool is **onboarding only**. It does not make a worker usable on any given site — see 2.3.

### 2.3 Project / Site
Belongs to exactly one Client.

**Fields:**
- Name
- City
- Site address (plain text)
- Billing type: **Monthly**, **Daily**, or **Dispatch** (on-request, paid daily)
- Currency: EUR (default), USD, or GBP
- Rate:
  - Monthly projects → Monthly Rate
  - Daily projects → explicit Daily Rate
  - Dispatch projects → explicit Daily Rate (each dispatched day bills at it)
- Full-time (FT) worker — selected from the Workers Pool; the current default / permanent FT for this site. **Dispatch sites have no FT worker** (see below).
- **Assigned Workers list** — a project-specific list of workers who may be selected as BFs for this site. Candidates are drawn from the Workers Pool, filtered to workers whose country matches the project's country. Adding a worker to this list is always a manual, per-project action — being in the global pool never implies being assigned to a site.

**Dispatch sites (on request only, paid daily).** A dispatch site is worked only when the client asks: unlike a fixed Daily contract, a month may hold 30 days or none at all over three months. It has **no full-time worker** — the site is simply **linked to workers** (the same per-site worker list, freed of the main/BF split), and each month records dispatch lines (see §3). Everything else — versioning, the freeze window, Extra Support, OT, Additional Costs, Notes, and the PDF/CSV exports — behaves exactly as it does for any other site.

**Important**
- The same pool worker can be assigned to multiple projects, but each assignment is a separate manual action.
- Changing the Project's FT worker, rate, or billing type is not retroactive: already-created monthly entries (even those inside the 3-month editable window) keep the values that were stored when they were last saved.
- An **"Apply backwards"** control (default off) is available when editing a Project's rate, FT worker, or billing type, for correcting test/seed data. Ticking it opens a **month picker** listing every month the site already holds — all ticked by default, with All/None shortcuts — and pushes the new rate, billing type and main-worker name into **only the ticked months**. Left off (or with nothing ticked) past entries are untouched. Used deliberately, not as a routine option.

### 2.4 Workers inside a Monthly Entry
- Every Monthly Entry stores **its own copy** (a snapshot) of the FT name and all BF names used that month.
- When a new month is opened, the FT name defaults to the Project's current FT.
- BF names are chosen from the **project's Assigned Workers list** (dropdown), with an always-available **"+ Other / New Worker…"** option for free-text entry — for one-off replacements or technicians not yet assigned to this project.
- Free-text names are stored only on that monthly entry; they are **not** automatically added to the project's Assigned Workers list.
- Both FT name and BF names remain editable while the month is inside the 3-month window.

---

## 3. Monthly Entry (per Project + Month)

Both the Dashboard entry and every export show a short header line under the site name using short month notation — e.g. `SEP 2026: 22 Work Days`, never the spelled-out "September 2026". Month codes are **formal three letters**, `JAN`…`DEC`: `SEP`, `OCT`, `DEC` — never the four-letter `SEPT`. They come from an explicit table in `web/src/format.ts`, not from locale formatting (en-GB renders September as "Sept").

| Field | Behaviour |
|-------|-----------|
| Month | Selected by user. Displayed in short form (e.g. `SEP 2026`). Defaults to current month − 1 on open. |
| Work Days | Auto-calculated as number of Mon–Fri in the month. Still editable. Changing this value updates the suggestions for FT Days Worked and Missed Coverage. |
| Public Holidays (PH) | Integer. Paid only to the FT worker. Never applies to BFs. In the **dashboard form**, the PH textbox (and its FT PH chip) carries a red edge + tint whenever PH > 0 — the same cost-signal treatment as Additional Costs and unpaid Leave; purely an on-screen flag, exports always render PH as a normal workers-table column. |
| FT Days Worked | Suggested value: `Work Days − PH − Leave`. Accepts half-day increments (e.g. `6.5`). Fully editable. |
| FT Leave | Unpaid. Accepts half-day increments (e.g. `0.5`) — a half leave day syncs a 0.5-day BF line, priced at the half-day rate. Triggers the Leave → BF automation (§4). In the dashboard form it carries the same red cost-signal edge as PH when > 0. |
| FT Public Holidays | Always equals the month-level PH value (paid to FT). |
| Missed Coverage | Days nobody was on site. Suggested value: `Work Days − PH − FT Days Worked − Σ(BF Days Worked)`, clamped at 0. Accepts half-day increments (`0.5`). Fully editable. **Hidden on export when 0; when > 0 it is still hidden by default** — a subtle unchecked “show on export” checkbox sits next to the field, and only a ticked checkbox makes the line appear on exports. The billed amount is identical either way. |
| BFs | Dynamic list. Days accept half-day increments. See detailed behaviour in §4. |
| Dispatch days | **Dispatch sites only.** A dynamic list replacing the FT/BF day pool. Each line is a **worker** (dropdown: the site's linked workers + the usual "+ Other / New tech…" free-text escape), a **number of days** (0.5 steps allowed), and an optional **per-line note** (e.g. a ticket number). Lines are billed at the project's daily rate; a month may hold many lines/days or none. Each line has a bin icon; an empty worker name blocks Save and Export (same rule as a BF line). |
| Extra Support lines | Optional, multiple. Worker (dropdown: the site's **main worker + assigned BFs**, same list as OT) + days (half-day increments allowed) + rate (defaults to the internal daily equivalent, editable) + **Multiplier** (defaults to 1; the line bills days × rate × multiplier, so "15 days at €50" is 15 × 50 and two technicians for five days is 5 × 50 × 2). Each line has a bin icon. Exports show the line's own **Day Rate** whenever it differs from the site's daily equivalent, so the amount can always be checked. |
| KT session lines | Optional, multiple — billed **exactly like Extra Support** (same worker dropdown, days at 0.5 steps, rate, half-day rate, bin icon) but held as a **separate list and section**, with its own lines, its own amount column and its own export table. A month shows Extra Support and KT session side by side; the two never merge. |
| Overtime (OT) lines | Optional, multiple. Worker (same dropdown: main worker + assigned BFs) + type (Daily/Hourly) + quantity + **OT rate** + **Multiplier**. The OT rate is the amount billed per unit — per **day** for a Daily line, per **hour** for an Hourly line — and *empty* means "use the site default": the daily equivalent, or an eighth of it per hour. Typing a value overrides it for that line only. Amount defaults to OT rate × quantity × multiplier (an Hourly line over 4 h still bills one full day = 8 hourly rates) and keeps following those inputs — **fractional quantities are allowed**, so 0.5 h re-prices to half the hourly rate, on a freshly added line and on a reopened saved one alike. A typed amount always wins: once you type your own figure that line stops following its inputs. On load, a line whose stored amount equals the formula stays auto (blue in the form); one whose stored amount differs was typed on purpose and is never rewritten by a later Hours/rate/multiplier change. The multiplier is the OT rate factor — `1` = plain rate, `1.5` = time and a half, `2` = double time — and is **labelled explicitly everywhere** — the column/field is always the word `Multiplier` (dashboard field under the *Overtime (OT)* heading with a hint line; `Type · Rate · Qty · Multiplier · Amount` on the on-screen site card and in the PDF; `Multiplier` in the CSV), never a bare `×`. The **value** is rendered as a factor, `×1.5`. The amount defaults to quantity × rate × multiplier. > 4 hours = 1 full day of OT. Each line has a bin icon. Exports always show the line's **applicable rate** — its own rate, or the site default when the box was left empty — next to Type and Qty, so `Daily · 400.00 · 2 · ×1 · 800.00` adds up on its face. |
| Additional Costs | One or more site-level cost **lines**, each a short description (e.g. transport, materials), a **unit price** and a **qty** (default 1, migration 0013 renamed the columns to `unit_minor`/`qty`). The line bills `unit × qty` — €40 per day for 4 days reads **Unit 40.00 · Qty 4 · Amount 160.00**, and the qty repeats a cost (two vans, one line) but never makes it per-day and never touches the day pool. Shown only when at least one line carries a unit price, in a red section, with all three columns (Unit, Qty, Amount) on screen, in the PDF and in the CSV. Stored in `additional_cost_lines`; the old single "Extra Costs" amount (migration 0010) becomes one untitled line. |
| Notes | Free text. |
| Version | See §7.7 for when a new version is created. |

**Auto-calculation behaviour & colour coding**
- On **Monthly** sites, FT Days Worked and Missed Coverage auto-apply their computed value live on **every** upstream change (Work Days, PH, Leave, FT Days, BF days) — including recomputing **over a previous manual override**. An override therefore always holds only until the next upstream change; the user simply types again if an auto value doesn't match what they want. Typing in an auto cell never triggers re-application of that cell by itself.
- On **Daily** sites, these fields never auto-apply — they only ever show a suggestion.
- **Dispatch sites** have no FT, Leave, BF or Missed Coverage fields at all: the FT/BF sections are replaced by the dispatch list, and Work Days is informational only.
- Any auto-calculated cell is **blue** whenever it carries an auto value > 0, with a brief flash at the moment a recompute lands. **Missed Coverage turns red whenever > 0** (days nobody was on site), blue at 0. There are no detached/yellow states and no re-arm buttons.
- The live dashboard renders an export-shaped worker table (Worker · Role · Days · Leave · PH · Billable) with a running total, always reflecting the current in-progress edit state — no save required to see it.

**Half-day support**
- Any Days field (FT Days Worked, each BF line's Days Worked, FT Leave, Missed Coverage, Extra Support and KT session days) accepts increments of `0.5`. A half leave day therefore produces a 0.5-day BF line, and a half day of Missed Coverage bills as half a day.
- The whole-number portion of the value is billed/paid at the normal full rate for that context (Daily Equivalent for monthly sites, the explicit Daily Rate for daily sites, or the line's own rate for an Extra Support line).
- The trailing `.5`, if present, is billed/paid at a **Half Day Rate**, one per line, defaulting to **half of that line's applicable full rate** when left at 0. Setting it to a value **> 0** overrides the default; the UI then shows **"Half day rate: {value}"** next to the line, and calculations use that override for the half-day portion instead of the computed half.

**Input rule (strict)**
All numeric fields accept **manual typing only**. No spinner arrows, no mouse-wheel / scroll-to-increment.

---

## 4. Backfill (BF) Lines – Detailed Behaviour

**Source of names**
- Primary source = the project's Assigned Workers list (dropdown).
- Always available option = "+ Other / New Worker…" → free-text field for one-off or replacement technicians.

**Leave → BF automation**
- When the user first enters a Leave value > 0, the system creates **exactly one** BF line (if none exists yet for this purpose). Changing Leave — however many times, even 10 edits in a row — **never adds a second line**; it only re-syncs the existing one. If the user deleted that line, the next Leave edit re-creates it (again exactly one).
- That BF line's Days Worked always tracks the Leave value: set to the current Leave value on creation, and re-set to match on every subsequent Leave edit — even overriding a manual edit the user had made to it in the meantime.
- The BF name is left empty on creation (user must select from the dropdown or type a free-text name).
- If the user needs this BF line's days to differ from Leave, they must manually override it after the relevant Leave edit; that override holds only until the next Leave edit, which forces it back in sync.
- The BF line follows the same always-blue convention as other auto-calculated fields (§3); its Days cell is blue while carrying the synced Leave value, and the sync re-applies on every Leave edit.
- The BF line remains fully editable otherwise. If the user sets its days lower than Leave, the difference simply contributes to Missed Coverage (or the user can add another BF line manually).

**Empty BF name rule (blocking)**
- Any BF line with an empty / blank name **prevents**:
  - Saving the monthly entry
  - Exporting (PDF or CSV)
- The UI must clearly highlight incomplete BF lines.

**Removing a BF**
- Every BF line has a bin / delete icon.
- When a BF line is removed, Missed Coverage is automatically increased by that BF's Days Worked.
- The user may still edit Missed Coverage afterwards.

**Extra Support / OT linked to a BF that is later deleted**
- The Extra Support or OT line keeps the old worker name and remains editable. It is not automatically deleted.

**Display**
- Only BF lines that exist for the current month are shown.
- Empty-name BF lines stay visible so the user can complete or delete them.

---

## 5. Calculation Rules (Internal only)

These formulas are used by the application logic. **They must never appear on any client-facing export or summary.**

### 5.1 Daily Equivalent (internal)
- Monthly project → `Monthly Rate ÷ Work Days`
- Daily project → the explicit Daily Rate stored on the project

### 5.2 Client Billing (what the client pays)
**Monthly** sites:
```
(Work Days − Missed Coverage) × Daily Equivalent
+ sum of all Extra Support lines
+ sum of all KT session lines
+ Additional Costs
+ sum of all OT amounts
```
**Daily** sites bill the days actually worked (FT days + BF days + Extra Support days + KT session days) × the daily rate, plus Additional Costs and OT.

**Dispatch** sites bill every dispatched day at the project's daily rate:
```
Σ(dispatch line days) × Daily Rate
+ Extra Support and KT session days, if any, at the same daily rate
+ Additional Costs
+ sum of all OT amounts
```
There is **no penalty** for high Missed Coverage. The client simply pays for the service that was completed.

### 5.3 Worker Billable (informational only)
Shown on the internal dashboard for transparency. Never treated as real payroll.
- FT: `(whole Days Worked × Daily Equivalent) + (half-day portion, if any, × its Half Day Rate) + (Public Holidays × Daily Equivalent)` + any OT assigned to them
- BF: `(whole Days Worked × Daily Equivalent) + (half-day portion, if any, × its Half Day Rate)` + any OT assigned to them

### 5.4 Rounding
Client billing and per-worker Billable amounts are computed as `round(days × rate ÷ work_days)`, with each half-day portion computed against its own Half Day Rate (§3) rather than this ratio.

Proportional rounding — individual shares reconciled (e.g. via largest-remainder) so they sum exactly to a fixed total — applies **only** to FT + BF day-based amounts (including any half-day portions) drawn from a site's Work Days pool, so per-day rounded rates never leak phantom cents and worker shares sum exactly to the site rate.

Overtime and Extra Support lines are rounded independently on their own rate × quantity (including their own half-day handling where applicable) and are **never** included in that reconciliation — they are simply added on top of the reconciled FT/BF total.

### 5.5 Business rules
- FT Leave is unpaid → those days are expected to be covered by BFs.
- Public Holidays are always paid to the FT only (even if the FT was on leave).
- PH never applies to BFs.
- When FT and a BF both work the same calendar day, record it as Extra Support.
- Worker Billable figures exist only for client transparency.
- Removing a BF line automatically increases Missed Coverage by that BF's days.
- Changing Project rate or billing type never recalculates already-saved monthly entries, unless the "Apply backwards" toggle (§2.3) is used to push the change into the saved months the operator picks.

---

## 6. User Roles & Authentication

- **Admin**
  - Full create / edit / delete / archive rights
  - Can promote other users to Admin
- **Viewer**
  - Read-only access to all data and exports

Authentication: simple username + hashed password stored in D1. No external identity provider required for the first version.

---

## 7. UI Structure

Desktop-only throughout — no mobile-responsive treatment.

1. **Settings** (admin only)
   - **Company name**, set here, is used in export headers.
   - **Active countries**: filters the country pickers in the Workers Pool and Project screens; empty = all ISO countries allowed.

2. **Workers Pool** page
   List, create, edit pool workers: full name, city, country, internal-only source, retire/reactivate. The register is searchable, sortable by any column, and **excludes retired workers unless "Show retired (n)" is ticked**.

3. **Clients** page
   List, create, edit clients.

4. **Projects** management page
   Create / edit sites: name, city, site address, billing type, currency, rate, permanent FT worker (from the pool), the project's **Assigned Workers list** (candidates filtered to the project's country), and the **"Apply backwards"** control with its **month picker** (§2.3) shown when editing an existing project's rate/FT/billing type.

5. **Dashboard**
   - Client selector + Month selector (short form, e.g. `SEP 2026`; defaults to current month − 1)
   - Left-side list of projects belonging to the selected client, **excluding archived sites** — they accept no new months and are managed on the Sites page; their historical data still appears in past-month client exports and on the Archives page
   - Main area = monthly entry form for the selected project, including the live worker table and running total (§3)
   - "View Client Summary" opens the full static summary for all sites of that client
   - FT Days Worked and Missed Coverage auto-apply live (blue; MC red when > 0) but remain editable — an edit holds until the next upstream change
   - BF name = dropdown of the project's Assigned Workers + "+ Other / New Worker…" free-text option
   - Leave creates and continually re-syncs at most one auto BF line (§4)
   - Every BF / Extra Support / OT line has a bin icon
   - Additional Costs lines (description + amount, any number); the section turns red as soon as one line carries an amount
   - Save is blocked while any BF name is empty
   - Export is blocked while any BF name is empty
   - Live-editing indicator (via the project's Durable Object) when another user is currently editing the same project/month

6. **Archives**
   - Automatic: months older than 3 months become frozen.
   - Manual: a new version can be created at Save time (§7.7).
   - Every version — frozen or not — has a **View** button that opens it read-only.
   - Multiple versions of the same month are all listed and individually viewable.

7. **Save behaviour**
   - Explicit Save action; blocked if any BF name is empty.
   - If the monthly entry has **no** saved version yet, Save simply creates version 1 — no prompt.
   - If a saved version already exists, Save prompts the user to choose:
     - **Save** — updates the current working state without creating a new version, or
     - **Save as New Version** — writes a new, separately viewable version snapshot.
   - Exporting with unsaved changes triggers this same prompt first, since an export should always reflect a saved state.

---

## 8. Export / Client Summary Layout

The Client Summary view and the generated PDF / CSV are the only client-facing documents. All content is **read-only**.

### 8.1 What MUST appear
- **Header — one line in three positions, once at the top**: the **company name is aligned left**, the **client name + full month name is centred** (`ISG September 2026`, bold grey — the title), and the **Work Days count is aligned right** (`22 Work Days`, regular weight, same grey). The full month name is spelled out here (`September 2026`) — the three-letter code (`SEP`) stays for every other month reference. It appears **once per document**, never per site block; the count is omitted when the exported sites disagree. The centred part sits on the true centre line of the band, so the side columns are sized equally.
- The **Work Days count** appears exactly once per document, in that header — never repeated inside the individual site blocks. If the exported sites carry differing Work Days values, the count is omitted from the header rather than shown incorrectly.
- **Site selection**: the on-screen Client Summary offers one tick per site (`Export which sites:`, all ticked by default). Unticking a site drops it from the on-screen document, the PDF and the CSV alike, and the tables re-flow to fill the space. The Grand Total then covers **only the ticked sites**. While a subset is selected a `n sites` badge sits at the right of the header — just the count of sites actually in the export, not "n of m". The picker is screen-only — it never appears in the PDF.
- For every site that has data (compact block):
  - Project / site name + city
  - Billing type (Monthly / Daily / Dispatch) and the contractual Rate
  - Work Days
  - Public Holidays are shown **only in the workers table's PH column** (FT row) — never as a separate "Public Holidays: N" line or stat
  - Missed Coverage **only when > 0**
  - Workers table (compact) — always lists every technician (FT + all named BFs):
    - FT row: Name · Role · Days Worked · Leave · PH · Billable
    - One row per BF that has a filled name: Name · Role · Days Worked · Billable
    - **Dispatch sites** show a **Dispatch** table instead — Worker · Days · Notes · Amount (one row per dispatch line, note included when present)
  - Extra Support table (only if lines exist)
  - KT session table (only if lines exist)
  - Overtime table (only if lines exist)
  - Additional Costs table (only when at least one line carries an amount) — Description · Amount
  - Notes (only if present)
  - Site total, labelled with the site's own name — e.g. **"Milan total"**, not the generic "Site total"
- **Grand Total for the entire client** appears **only once**, at the very bottom of the **last page**. Never repeated on intermediate pages. No per-page subtotals or page summaries.

### 8.2 What MUST NEVER appear on any export
- Daily Equivalent value or label
- Any calculation formula or intermediate expression
- Empty sections (no BF → discreet note or omit; no OT → omit; Missed Coverage → hidden unless the month's show-on-export toggle is on, and always hidden when 0; no Additional Costs / Notes → omit)
- BF lines that still have an empty name (export is blocked)
- Per-page totals, running totals, or page summaries of any kind

### 8.3 Style, density & page layout
- **Orientation**: Landscape A4, laid out as a **two-column grid** — site blocks arranged 2 columns × 2 rows per page, so a normal page holds **4 site blocks**. Additional pages continue the same grid.
- **Density goal**: Compact tables so each site block fits comfortably within its grid cell. When a site has unusually large amounts of data (many BF/Extra Support/OT lines), it may take more than one grid cell's worth of space, reducing that page's count below 4 — this is expected and acceptable.
- Tight spacing, smaller but readable fonts, minimal padding.
- Clean static tables, print-friendly.
- **Brand palette — exactly four colors everywhere** (PDF, on-screen summary, print fallback, app UI): `#346739` dark green (primary, outlines, headers, total text), `#79AE6F` mid green (accents, row separators), `#9FCB98` light green (chips, borders, total bars), `#F2EDC2` cream (header bands, table-header fills). Site blocks are framed outline cards with a cream title band whose header reads the **site name in bold dark green** followed by its **city/address in grey and regular weight** (as secondary information never competing with the name, matching the PDF's grey location line); totals sit on light-green full-width bars. Each **site** bar reads label left / amount hard right. The **Grand Total** bar — on screen and in the PDF footer alike — instead pairs the **client name on the left** with its label + amount grouped hard right (`widths: ['*', 'auto', 'auto']` in the PDF).
- Company name header (not a formal tax invoice).
- The print stylesheet hides the entire app UI chrome — the PDF contains only the document itself.
- One PDF / one view per client (all its sites, or any ticked subset of them) + option to export a single site.
- CSV = same data in a flat structure — a companion export, not the source for the PDF.
- Multi-page documents place the Grand Total solely on the final page, after the last site block.

---

## 9. Technical Implementation Notes

- **Platform**: a Cloudflare Workers project end to end — Workers handles all application logic and routing, on the free tier.
- **Primary storage**: Cloudflare D1.
- **Live state**: one Durable Object per project, holding the in-progress edit state for whichever month is currently open on it. WebSocket connections double as the presence indicator. Save flushes through to D1 per §7.7.
- **Versioning / archives**: each version is stored as a full, denormalized snapshot (all entry fields + all lines). Exports and the "View" action always read from a specific snapshot, never from the live editable tables — this is what makes a saved/archived version immutable regardless of later edits elsewhere.
- **PDF**: generated entirely in the browser using pdfmake — chosen specifically because it supports a dynamic footer callback with `(currentPage, pageCount)`, which is what makes "Grand Total only on the final page" a direct conditional rather than something fought out of the browser's print engine. No R2 or server-side PDF storage.
- **Work Days calculation**: count of Mondays–Fridays in the selected calendar month.
- **Number inputs**: `type="text"` + `inputmode="numeric"` (or number with spinners CSS-hidden), extended to accept `0.5` steps wherever half-day entry is allowed. Manual typing only.
- **Currency**: stored and displayed as selected on the project. No conversion.
- **Validation**: before save or export, every BF line must have a non-empty name. Incomplete lines are highlighted and the action is blocked.
- **Project soft-delete / archive**: hard deletion of a project that has monthly data is prevented. Use archive instead.

### 9.1 Deployment & first-login bootstrap
- Deploy sequence: `npx wrangler login` → create a fresh database (`npx wrangler d1 create billing-db`, paste the printed `database_id` into `wrangler.toml`) → `npm run build:all` → `npx wrangler d1 migrations apply billing-db --remote` → `npx wrangler secret put JWT_SECRET` (long random string) → `npm run deploy`.
- A brand-new database is completely empty: the first visit shows the **setup screen**, and the account created there **is the owner** (admin). `POST /api/setup` refuses once any user exists — every later user is created by the owner on the Users page.
- To re-arm first-run setup on an existing database, truncate the `users` table (`wrangler d1 execute billing-db --remote --command "DELETE FROM users"`); never redeploy for this.
- The `database_id` in `wrangler.toml` is a local-dev placeholder; remote deploy fails until it is replaced with a real one.
- The local smoke suite (`scripts/smoke.mjs`) writes test data — never run it against production.

---

## 10. Explicit Non-Goals (v1)

- Real payroll calculation or payslip generation
- Full date-level attendance calendar
- Multi-currency conversion
- Formal tax invoice numbering, VAT lines, bank details
- Complex leave approval workflows
- Mobile-responsive layout — this is a desktop-only application

---

## 11. Summary of Critical Design Decisions

| Topic | Decision |
|-------|----------|
| Platform | Cloudflare Workers project (Workers + D1 + Durable Objects), free tier, desktop-only |
| Scale | Unlimited clients, projects, monthly entries |
| Billing types | Monthly, Daily, or **Dispatch** (on-request, paid daily) |
| Dispatch sites | A site can be set to on-request only, paid daily. Unlike fixed Daily the day count is irregular — a month may hold 30 days or none over three months. There is **no main/FT worker**: the site is only linked to workers, and each month is a list of dispatch lines (**worker + days + optional note**, e.g. a ticket number). FT/Leave/BF/Missed Coverage are absent; Extra Support, OT, Additional Costs, Notes and every export behave as usual |
| Dispatch billing | `Σ(dispatch line days) × the project's daily rate` (+ Extra Support days at the same rate, Additional Costs, OT). No FT/BF day pool, no Missed Coverage |
| Dispatch worker names | Snapshotted per month like every other line (`dispatch_lines.worker_name` plus each saved version's JSON), so a pool rename rewrites them too |
| Company name | Set in Settings; appears on export headers |
| Workers | System-wide pool (onboarding) is separate from each project's Assigned Workers list (per-project, manual, filtered by country) |
| Project fields | Name, city, address, billing type, currency, rate, FT worker, Assigned Workers list, "Apply backwards" + month picker |
| BF name source | Project's Assigned Workers list (dropdown) + "+ Other / New Worker…" free-text |
| Extra Support / OT name source | Same dropdown UX as BF lines, but the candidate list is the **main worker + assigned BFs** (an FT can log OT or support on their own site); "+ Other / New tech…" free-text available |
| FT / rate / billing changes | Not retroactive by default; the "Apply backwards" control can force it into any chosen subset of the site's saved months, for testing/correction |
| Worker names in monthly entries | Stored per month as a snapshot; default from Project, then editable |
| Fresh-month defaults | Opening a new month always starts from zero: PH 0, Leave 0, FT Days 0, Missed Coverage 0, no BF / Support / KT / OT / Additional Costs lines. **Nothing is ever copied from the previous month** — only Work Days and the site's current FT name default in. Work Days comes from the calendar (Mon–Fri) for **Monthly** sites, but a **Daily** site starts at **0**: it bills only the days actually worked, so the operator types that month's count instead of inheriting a full month. Guaranteed by `ensureEntry` and locked by a dedicated smoke check |
| Leave → BF | Creates one BF line, **only once** (re-created if deleted); days always re-sync to the current Leave value on every Leave edit, overriding any manual edit made since the last sync — Leave changes never stack additional lines |
| Empty BF name | Blocks both Save and Export |
| Removing a BF | Automatically increments Missed Coverage by that BF's days |
| Extra/OT on deleted BF | Keeps the old name; line remains editable |
| Renaming a worker in the pool | **System-wide by design, including previous months.** Saving a month copies the name (`monthly_entries.ft_name`, `entry_bfs.name`, `extra_support_lines.worker_name`, `ot_lines.worker_name`, plus the `entry_versions.snapshot` JSON), so the rename rewrites all of those copies in one batch-for-pool-plus-lines pass and then rewrites every version snapshot holding the old name — on screen the register reports what moved (`12 months, 3 BF lines, 1 Extra Support line, 2 OT lines, 9 versions`). Matching is by exact whole-field value (`Ana` never rewrites `Anabel`); site assignments reference the worker by id and follow automatically. Renaming a **site** needs no sweep at all — `projects.name` is joined live |
| Renaming a site | Nothing to propagate — the site name is **single-sourced** in `projects.name` and joined live by every month, export and archive, so a rename shows everywhere at once |
| OT rate | Each line stores its own per-unit rate (`ot_lines.rate_minor`); `0` = "use the default" (daily equivalent, or its 1/8 share per hour), mirroring the half-day-rate convention. The stored `amount_minor` stays the billed figure; the rate only drives the dashboard's auto-amount. Every export prints the **applicable rate** — the line's own, or that default when the box was left empty — in the OT table's `Rate` column (CSV `Rate`), so an OT row always shows Type, Rate, Qty, Multiplier and Amount. An explicit rate on an Hourly line over 4 h still means one full day (8 × the rate). |
| OT quantity & amount defaulting | Quantity is a fraction-capable number (days for Daily, hours for Hourly) — `0.5 h` is a first-class line and prices at half the hourly rate. Reopening a saved month re-arms the defaulting for lines whose stored amount equals the formula (`otAmountIsAuto`), so changing Hours/rate/multiplier re-prices them; a stored figure that differs from the formula was typed on purpose and stays pinned. A blank amount is always auto. |
| Workers list | Retired workers are **hidden by default** behind a "Show retired (n)" toggle and are never offered in assignment pickers — but an existing assignment is always still shown, so opening a site editor can never silently drop a retired worker. The register is searchable and sortable by any column. |
| OT multiplier label | The OT rate factor column/field is always the word **Multiplier** — dashboard form (with the `1 / 1.5 / 2` hint), on-screen site card and PDF table (`Type · Rate · Qty · Multiplier · Amount`), CSV (`Multiplier`) — never a bare `×`; the cell **value** renders as a factor, `×1.5` |
| Line deletion | Every BF, Extra Support and OT line has a bin icon |
| Missed Coverage | `Work Days − PH − FT Days Worked − Σ(BF Days)`, clamped at 0; still editable; **hidden on export unless the month's "show on export" checkbox is ticked (default off)**; no penalty for high values |
| Auto-apply & colour | Monthly sites auto-apply FT Days Worked / Missed Coverage live on every upstream change (overriding earlier edits); Daily sites show suggestions only; auto cells are blue when > 0, Missed Coverage red when > 0 |
| Additional Costs | Any number of described lines per month (description + amount, face value, never per day); shown only when at least one line carries an amount, in a red section |
| Half-day support | Days fields accept 0.5 increments; the half-day portion bills at a per-line Half Day Rate, defaulting to half the applicable full rate, overridable per line |
| Rounding | Proportional (largest-remainder) reconciliation on FT+BF day-based amounts (including half-days) only; OT and Extra Support round independently |
| Daily Equivalent | Internal only — never shown on exports |
| Formulas on exports | Strictly forbidden |
| Date format | Short form everywhere (e.g. `SEP 2026`), never spelled out — **except the document header**, which names the month in full (`September 2026`) |
| Export header | One line per document in three positions: **company left · `Client September 2026` centred** (bold grey) **· `N Work Days` right** (regular grey); the count is dropped when sites disagree |
| Month codes | Always three letters from a fixed table (`SEP`, `OCT`, `DEC`), never locale-derived (`SEPT`) — the document header is the one place that spells the month out |
| Work Days header | The month + Work Days line appears once per export, in the document header, right-aligned — not per site block |
| Export site selection | Tick/untick sites in the Client Summary (`?project_ids=` on the CSV; a filtered summary subset for the PDF); Grand Total and the `n sites` badge follow the selection; unticking the last remaining site is refused |
| Default dashboard month | Current month − 1 on the **first** Dashboard visit of a session (billing happens first week of the following month); after that the selected month (and client + site) is **sticky for the whole session** — navigating away and back resumes the working context, never resetting to current − 1 |
| Export page layout | Landscape A4, two-column grid of framed brand-styled site blocks (≈4 per page; PDF engine = client-side pdfmake with Grand-Total footer callback) |
| Brand palette | Exactly four colors everywhere — `#346739`, `#79AE6F`, `#9FCB98`, `#F2EDC2` (see §8.3) |
| Site total label | The site's own name — e.g. "Milan total" |
| Grand Total placement | Only once, at the very bottom of the last page; no per-page totals. On screen and in the PDF footer alike the bar shows the **client name on the left** and the Grand Total label + amount on the right |
| Saving | No version created if it's the first save; otherwise prompts "Save" vs "Save as New Version" |
| Archives | Auto-frozen after 3 months; every version (frozen or not) has a **View** button; all versions individually listed |
| Live collaboration | Durable Object presence indicator when someone else is editing the same site/month |
| Archived sites on Dashboard | Hidden from the Dashboard site list entirely (any month); still exported for past months and viewable in Archives |
| Auth | Simple username + hashed password, Admin / Viewer roles |

*End of specification.*
