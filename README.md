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
  with the other sections (Extra Support, OT, Additional Costs, Notes) unchanged.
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
thing for double-clicking. It prints the LAN URL as well.

### Linux / macOS

`scripts/dev.sh` is the same launcher in plain bash — it needs nothing but
Node 20+ and npm (no PowerShell, no curl; the readiness poll uses Node's
`fetch`):

```bash
cd billing
bash scripts/dev.sh                   # → http://127.0.0.1:8787   (or: npm run serve:linux)
```

Same steps, same order: dependencies (root + `web/`), a `.dev.vars` with a
random `JWT_SECRET` when one is missing, local D1 migrations, the SPA build
when `web/build` is absent, then `wrangler dev`, polled until it answers 200.
Flags are the long GNU style: `--port 8788`, `--ip 127.0.0.1` (loopback only),
`--skip-migrate` (fast restarts), `--background` (detached; logs to
`.wrangler/dev-server.log`, pid in `.wrangler/dev-server.pid`). Run it in the
foreground and **Ctrl+C** stops the server with it. For LAN access on a Linux
host, open the port once: `sudo ufw allow 8787/tcp`.

### Reaching it from another PC

`npm run dev` (and the launcher) bind `0.0.0.0`, so any machine on the same
network opens `http://<this-pc-ip>:8787/` — run `ipconfig` for the IPv4 address,
or read the `LAN` line the launcher prints. Nothing else needs configuring
except, once, the Windows firewall: accept the "allow Node.js on private
networks" prompt, or add the rule from an elevated PowerShell:

```powershell
New-NetFirewallRule -DisplayName "billing dev 8787" -Direction Inbound `\
  -Protocol TCP -LocalPort 8787 -Action Allow
```

The API and the SPA share one origin, so there is no CORS or proxy to set up,
and the session cookie is deliberately **not** `Secure` — login works over plain
http on the LAN. That is safe here because the app is a LAN/desktop tool and is
never published to the internet. Keep it loopback-only when you do not need LAN
access: `npm run serve -- -Ip 127.0.0.1`.

The individual steps, if you prefer them:

```powershell
npm install --legacy-peer-deps        # wrangler ↔ workers-types peer conflict
cd web; npm install; cd ..
npm run web:build                     # web/build must exist before wrangler dev
copy .dev.vars.example .dev.vars      # then set any random JWT_SECRET
npm run db:migrate:local              # applies migrations/ to the local D1
npm run dev                           # → http://127.0.0.1:8787 (binds 0.0.0.0: LAN too)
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

The live deploy uses **`wrangler.live.toml`**: identical to `wrangler.toml`
except for the real remote D1 id. `wrangler.toml` stays the *local dev* config
on purpose — `wrangler dev` keys its local database by that `database_id`, so
pointing it at the remote id makes the local app open an empty database.

```bash
npm run preflight                        # read-only: db exists, web/build current, migrations applied
npm run deploy:remote                    # build:all → preflight → remote migrations → deploy
npx wrangler secret put JWT_SECRET       # once: openssl rand -hex 32
npm run deploy                           # afterwards: bundle + upload only
```

Already provisioned here: D1 **`billing-db`** `04604fe9-e5df-4a7d-96ef-37b86412a2ea`
(WEUR) with migrations 0001–0013 applied, in the MaxX Lab account. On a
**different** account: `npx wrangler login`, `npx wrangler d1 create
billing-db`, paste the printed id into `wrangler.live.toml`, then the commands
above (`npm run db:migrate:remote` applies migrations to it).

A brand-new database is empty: the first visit shows the setup screen and the
account created there **is the owner** (admin); later users come from the
Users page. `JWT_SECRET` must be set before anyone signs in — without it every
login is a 500, not a redirect. Re-arm setup only by truncating `users`
(`npx wrangler d1 execute billing-db --remote --config wrangler.live.toml
--command "DELETE FROM users"`), never by redeploying.

Two live-only notes. The session cookie is `Secure` on https automatically and
plain over the LAN http dev server (one code path, see `src/routes/auth.ts`).
And the `*.workers.dev` URL is public: put **Cloudflare Access** in front of it,
or a custom domain you control, if invoice data must not be reachable by
whoever finds the URL.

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
scripts/dev.sh            same launcher for Linux/macOS (npm run serve:linux)
```

## Interpretation decisions (documented deviations/clarifications)

| Topic | Decision |
| --- | --- |
| Saving (§7.7) | First Save of a month = **v1, no prompt**. After that, plain Save **overwrites** (no new version); "Save as New Version" writes a separate snapshot. Opening a month writes nothing. Export with unsaved changes prompts first. |
| Auto-calc | Monthly sites: FT Days Worked + Missed Coverage **always recompute** on every upstream change, overriding earlier manual edits (an override holds until the next upstream change). Daily sites: suggestions only. Auto cells blue > 0; Missed Coverage red > 0. |
| Leave → BF | Exactly **one** automation line, ever. Its days re-sync to Leave on **every** Leave edit (over manual edits); deleting it lets the next Leave edit recreate it. |
| Rate changes | An entry snapshots billing type + rate when first created; later project edits touch only future months (spec §2.2) unless **Apply backwards** is used, which opens a month picker listing the site's saved months (all ticked by default) and pushes the change into only those ticked — ticking nothing applies nothing. |
| Dispatch | A third billing type for on-request work paid daily: **no main/FT worker**, a per-site worker link list, and a month of **worker + days + note** lines (an empty worker name blocks save/export, like a BF line). Billing = Σ days × the daily rate (+ Extra Support days at the same rate) + Additional Costs + OT; a month may hold 30 days or none. |
| OT rate | Every OT line carries its own per-unit rate (per day for Daily, per hour for Hourly); empty = the site default, shown as the box's placeholder — the site's monthly rate for Daily, an eighth of it for Hourly. Amount = rate × quantity × multiplier, and an Hourly line over 4 h bills one full day (8 rates). Quantity takes fractions — `0.5 h` prices at half the hourly rate, on new and saved lines alike. A user-typed amount still wins. |
| Workers list | Retired workers are hidden unless "Show retired (n)" is ticked, and are never offered in assignment pickers — an existing assignment is still shown so a site editor can never silently drop one. Sortable by any column, searchable by name/city/country/source. |
| Renaming a worker | **System-wide, including previous months**: the pool row, every saved month's FT/BF/Extra Support/OT names and every saved version snapshot are rewritten together, and the register reports what moved (`12 months, 3 BF lines, 1 Extra Support line, 2 OT lines, 9 versions`). Exact-name matching only — `Ana` never rewrites `Anabel`; site assignments follow by id. |
| OT amounts | User-typed amount wins; the auto-default fills until the user types an amount and keeps following Hours/rate/multiplier otherwise — reopening a saved month re-arms it for lines whose stored figure equals the default (shown blue), while a hand-typed figure stays pinned. The OT rate factor column/field is always the word **Multiplier** (`Type · Rate · Qty · Multiplier · Amount` on screen and in the PDF, `Multiplier` in the CSV) — never a bare `×` — with the cell value rendered as a factor, `×1.5`; 1 = plain rate, 1.5 = time and a half, 2 = double time. Hourly qty > 4 h defaults to one full day × multiplier. |
| Extra Support multiplier | Every Extra Support line carries a **Multiplier** (default 1, editable, fractions allowed) and bills `days × rate × multiplier` — "15 days of transport at €50" is 15 × 50, two technicians for five days is 5 × 50 × 2. On Daily and Dispatch sites the factor also scales the day count billed at the site's daily rate. The column appears on screen, in the PDF and in the CSV **only when a line actually uses a factor other than 1**; KT session lines deliberately have none. |
| Extra Support day rate | An exported Extra Support line shows its own **Day Rate** column whenever its rate differs from the site's daily equivalent (15 days at €250 reads as *15 days · €250.00 · €3,750.00*), in the summary, the PDF and in the CSV's **Rate** column. Lines priced at the daily equivalent keep the compact table. |
| OT rate in exports | Every OT row shows the **applicable rate** — the line's own per-day/per-hour rate, or the site default when it was left empty — so *Type · Rate · Qty · Multiplier · Amount* (*Daily · 400.00 · 2 · ×1 · 800.00*) can be checked by the client. Same columns in the CSV (*Rate*). |
| Additional Costs | Each line is a description + **unit price** + **qty**, billing *unit × qty* (€40 per day for 4 days = 160.00). Unit, Qty and Amount are always shown — on screen, in the PDF and in the CSV — so the amount is never a bare figure. |
| Missed Coverage | Clamped ≥ 0 on save (decision 6); suggestion = WorkDays − PH − Leave − ΣBF days. |
| Frozen months | Derived from the month key vs UTC now — no cron, no stored flag. |
| Archive | A flag on a version row; multiple archived versions per month coexist. |
| Deleting | Clients with sites and sites with monthly data cannot be hard-deleted (archive instead). |
| Sites badge | While a subset is ticked, the export header shows the **count of sites exported** (`3 sites`) — not `3 of 6`. |
| Presence | Ephemeral DO only; drafts live in the browser until the explicit Save, reconciled via 409. |
| PDF engine | Client-side pdfmake document; browser printing (print.css) is a manual fallback only. |
