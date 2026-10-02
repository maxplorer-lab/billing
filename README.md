# Billing

Multi-user invoicing dashboard for a cleaning contractor: manage clients and
their sites, record monthly attendance (one FT worker + any number of Backfill
workers), calculate what the client should be billed, and produce clean,
client-facing **PDF and CSV exports** — all on the Cloudflare Workers free tier.

> The product specification lives in `project.md` (single source of truth).
> This README is the practical guide; `AGENTS.md` is the operational contract
> for anyone changing the code.

## Features

- **Clients → Sites** — plain-name clients, sites with address, **country
  code**, billing type (Monthly/Daily/Dispatch), currency (EUR/USD/GBP), rate,
  plus the site's **main worker** and backfill (BF) team.
- **Dispatch sites (on request)** — a third billing type for sites worked only
  when the client asks and paid per day. There is **no main/FT worker** — the
  site is only linked to workers, and each month is a list of **worker + days +
  optional note** lines (e.g. ticket numbers). Unlike fixed Daily, a month may
  hold 30 days or none over three months; billing is Σ days × the daily rate,
  with the other sections (Extra Support, OT, Extra Costs, Notes) unchanged.
- **Workers pool** — onboarded staff with a 2-letter country code each; the
  site's pickers list only workers from the site's own country. Retire a
  worker instead of deleting once they're assigned anywhere — the register is
  searchable and sortable by any column, and **retired workers are hidden**
  behind a "Show retired (n)" toggle rather than cluttering the list.
- **Monthly entry dashboard** — client + month selectors (month defaults to
  **current − 1**), one editable entry per site/month, manual typing only
  (no spinners). **Auto-calculation always wins:** on Monthly sites,
  FT Days Worked (`Work Days − PH − Leave`) and Missed Coverage
  (`Work Days − PH − FT − ΣBF`) recompute on **every** upstream change —
  including over a previous manual override. Auto cells are **blue when > 0**;
  **Missed Coverage is red when > 0**. Daily sites show suggestions only.
  When MC > 0, a subtle **"show on export"** checkbox (default off) decides
  whether the line appears on exports — the billed amount never changes.
- **Backfill automation** — the first Leave > 0 creates **exactly one** BF
  line (days = Leave); every later Leave edit **re-syncs that same line's
  days** — never a second line, even over a manual edit. Names come from the
  site's assigned BF team or "+ Other / New tech…" (this month only).
  **Empty BF names block Save and Export.** Removing a BF line folds its days
  back into Missed Coverage. Half-day (`0.5`) steps everywhere, with a
  per-line **Half Day Rate** (default: half the full rate, overridable).
- **Live worker table** — export-shaped breakdown (Worker · Role · Days ·
  Leave · PH · Billable) with running total, reflecting the in-progress edit
  state — no save needed to see it.
- **Versioning & archives (§7.7)** — the first Save of a month creates **v1
  silently**; afterwards Save **overwrites** unless you explicitly pick
  **Save as New Version**. Opening a month creates nothing. Any version is
  viewable read-only; months older than current − 2 (UTC) are frozen.
- **Live presence** — a Durable Object shows who else has the same
  site+month open, and a stale save returns 409 with reload-or-overwrite.
- **Client Summary → PDF/CSV** — a real client-side **pdfmake** document
  (not a browser printout): landscape A4, two-column grid of framed,
  brand-styled site blocks, worker tables, site totals labelled with the
  site's own name ("Milan total"), **Grand Total once on the last page** via
  the footer callback — a three-cell bar reading **client name left, `Grand
  Total — September 2026` + amount right**, same as the on-screen bar. The header is one line in three positions — **company
  left · `Client September 2026` centred** (bold grey, full month name) **·
  `22 Work Days` right** (regular) — with fixed three-letter month codes
  (`SEP`, never `SEPT`) everywhere except that header line;
  Public Holidays only in the workers table's PH column; no Daily Equivalent,
  formulas or per-page totals ever appear. The on-screen preview mirrors the
  PDF's look, and offers **one tick per site** so any subset can be exported
  (screen, PDF and CSV follow the same selection, Grand Total included; the
  header badge reports the count exported — `5 sites`, never `5 of 6`).
  Flat CSV companion export.

## Brand palette

Exactly four colors, everywhere (screen, print fallback, PDF):

| Hex | Role |
| --- | --- |
| `#346739` | dark green — primary, outlines, headers |
| `#79AE6F` | mid green — accents, hover |
| `#9FCB98` | light green — chips, borders, total bars |
| `#F2EDC2` | cream — page tint, header bands |

Defined as CSS vars in `web/src/app.css`, mirrored in `web/src/print.css` and
`web/src/pdf/buildClientPdf.ts`. Never introduce ad-hoc colors.

## Stack

**Cloudflare Workers + Hono** · **D1 (SQLite)** · one **Durable Object**
(presence, hibernation API) · **Svelte 5 + Vite SPA** (built to `web/build/`,
served via `[assets]`) · **pdfmake** (client-side PDF engine). TypeScript
strict throughout. Auth is PBKDF2-SHA256 password hashing + HMAC-signed
session cookies; roles: `admin` (full edit) and `viewer` (read-only).

## Quick start (local)

```powershell
cd billing
.\scripts\dev.ps1                     # → http://127.0.0.1:8787   (or: npm run serve)
```

The launcher does the whole setup in one go — installs dependencies (root +
`web/`), writes a `.dev.vars` with a random `JWT_SECRET` when one is missing,
applies pending local D1 migrations, builds the SPA when `web/build` is absent,
starts `wrangler dev`, then **polls until the app actually answers 200** before
printing the URL. Useful flags: `-Background` (detached, quiet),
`-Port 8788`, `-SkipMigrate` (fast restarts). `scripts\dev.cmd` is the same
thing for double-clicking.

The individual steps, if you prefer them:

```powershell
npm install --legacy-peer-deps        # wrangler ↔ workers-types peer conflict
cd web; npm install; cd ..
npm run web:build                     # web/build must exist before wrangler dev
copy .dev.vars.example .dev.vars      # then set any random JWT_SECRET
npm run db:migrate:local              # applies migrations/ to the local D1
npm run dev                           # → http://127.0.0.1:8787
```

First run shows the **setup screen** — the account created there is the owner
(admin); the screen refuses once any user exists. (The local dev DB in this
workspace already has `admin` / `adminpass`.) After that, create a client, a
site, onboard some BFs, and open the Dashboard.

End-to-end API smoke test (against a running dev server, expects the admin
login above — **never run it against production**, it writes test data):

```powershell
node scripts/smoke.mjs
```

Verification gate before committing:

```powershell
npm run verify      # tsc --noEmit + vitest (69 tests) + svelte-check
```

## Deploy (production)

```powershell
npx wrangler login
npx wrangler d1 create billing-db     # paste the printed id into wrangler.toml
npm run build:all                     # web/build/ must exist before deploy
npx wrangler d1 migrations apply billing-db --remote
npx wrangler secret put JWT_SECRET    # long random string; sessions fail without it
npm run deploy                        # → https://billing.<subdomain>.workers.dev
```

A brand-new D1 is empty: the first visit shows the setup screen, and the
account created there **is the owner** (admin). Further users come from the
Users page. To re-arm setup on an existing database, truncate the `users`
table (`wrangler d1 execute billing-db --remote --command "DELETE FROM
users"`) — never redeploy for this. `wrangler.toml` carries a placeholder
`database_id` that works for local dev only.

## Layout

```
migrations/               append-only schema: 0001 (users, clients, projects,
                          entries, lines, versions), 0002 (workers pool, site
                          assignments, site country codes), 0003 (worker
                          fields), 0004 (settings), 0005 (half-day rates),
                          0006 (missed-coverage export toggle),
                          0007 (per-line OT rate),
                          0008 (Dispatch billing type + dispatch_lines)
src/index.ts              Hono mount, auth middleware, /ws proxy to the DO
src/routes/               auth, users, clients, workers, projects, entries,
                          summary, archives
src/db/queries.ts         every D1 query, one function per operation
src/lib/                  calc engine (formulas + rounding live ONLY here),
                          workdays, freeze window, ISO countries, validation,
                          summary/CSV builders, hashing, session tokens
src/do/PresenceDO.ts      WebSocket presence rooms (project:month)
web/src/views/            Login, Setup, Clients, Projects, Users, Dashboard,
                          EntryForm, Summary, SiteBlock, Archives
web/src/pdf/              buildClientPdf.ts — the pdfmake export engine
web/src/print.css         print fallback styling
web/src/app.css           brand palette vars + base styling
scripts/smoke.mjs         51-check end-to-end API smoke suite
scripts/dev.ps1           one-command local server (npm run serve)
scripts/dev.cmd           double-clickable wrapper for dev.ps1
```

## Interpretation decisions (documented deviations/clarifications)

| Topic | Decision |
| --- | --- |
| Saving (§7.7) | First Save of a month = **v1, no prompt**. After that, plain Save **overwrites** (no new version); "Save as New Version" writes a separate snapshot. Opening a month writes nothing. Export with unsaved changes prompts first. |
| Auto-calc | Monthly sites: FT Days Worked + Missed Coverage **always recompute** on every upstream change, overriding earlier manual edits (an override holds until the next upstream change). Daily sites: suggestions only. Auto cells blue > 0; Missed Coverage red > 0. |
| Leave → BF | Exactly **one** automation line, ever. Its days re-sync to Leave on **every** Leave edit (over manual edits); deleting it lets the next Leave edit recreate it. |
| Rate changes | An entry snapshots billing type + rate when first created; later project edits touch only future months (spec §2.2) unless **Apply backwards** is used, which opens a month picker listing the site's saved months (all ticked by default) and pushes the change into only those ticked — ticking nothing applies nothing. |
| Dispatch | A third billing type for on-request work paid daily: **no main/FT worker**, a per-site worker link list, and a month of **worker + days + note** lines (an empty worker name blocks save/export, like a BF line). Billing = Σ days × the daily rate (+ Extra Support days at the same rate) + Extra Costs + OT; a month may hold 30 days or none. |
| OT rate | Every OT line carries its own per-unit rate (per day for Daily, per hour for Hourly); empty = the site default, shown as the box's placeholder — the site's monthly rate for Daily, an eighth of it for Hourly. Amount = rate × quantity × multiplier, and an Hourly line over 4 h bills one full day (8 rates). Quantity takes fractions — `0.5 h` prices at half the hourly rate, on new and saved lines alike. A user-typed amount still wins. |
| Workers list | Retired workers are hidden unless "Show retired (n)" is ticked, and are never offered in assignment pickers — an existing assignment is still shown so a site editor can never silently drop one. Sortable by any column, searchable by name/city/country/source. |
| Renaming a worker | **System-wide, including previous months**: the pool row, every saved month's FT/BF/Extra Support/OT names and every saved version snapshot are rewritten together, and the register reports what moved (`12 months, 3 BF lines, 1 Extra Support line, 2 OT lines, 9 versions`). Exact-name matching only — `Ana` never rewrites `Anabel`; site assignments follow by id. |
| OT amounts | User-typed amount wins; the auto-default fills until the user types an amount and keeps following Hours/rate/multiplier otherwise — reopening a saved month re-arms it for lines whose stored figure equals the default (shown blue), while a hand-typed figure stays pinned. The OT rate factor column/field is always the word **Multiplier** (`Type · Qty · Multiplier · Amount` on screen and in the PDF, `OT Multiplier` in the CSV) — never a bare `×` — with the cell value rendered as a factor, `×1.5`; 1 = plain rate, 1.5 = time and a half, 2 = double time. Hourly qty > 4 h defaults to one full day × multiplier. |
| Missed Coverage | Clamped ≥ 0 on save (decision 6); suggestion = WorkDays − PH − Leave − ΣBF days. |
| Frozen months | Derived from the month key vs UTC now — no cron, no stored flag. |
| Archive | A flag on a version row; multiple archived versions per month coexist. |
| Deleting | Clients with sites and sites with monthly data cannot be hard-deleted (archive instead). |
| Sites badge | While a subset is ticked, the export header shows the **count of sites exported** (`3 sites`) — not `3 of 6`. |
| Presence | Ephemeral DO only; drafts live in the browser until the explicit Save, reconciled via 409. |
| PDF engine | Client-side pdfmake document; browser printing (print.css) is a manual fallback only. |
