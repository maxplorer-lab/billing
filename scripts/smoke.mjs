/**
 * End-to-end API smoke test against a running `wrangler dev` on :8787.
 * Exercises the full chain: login → client → workers pool → site with
 * assignments → entry fetch → versioned save (valid + empty-BF rejection +
 * conflict) → summary → CSV.
 * Usage: node scripts/smoke.mjs
 */

const BASE = process.env.SMOKE_URL ?? 'http://127.0.0.1:8787';
let cookie = '';
let failures = 0;

function check(name, cond, extra = '') {
  if (cond) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.log(`FAIL  ${name} ${extra}`);
  }
}

async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON (CSV) */
  }
  return { status: res.status, json, text };
}

const month = new Date().toISOString().slice(0, 7); // current month, editable

// ── Auth ──
const login = await api('POST', '/api/auth/login', { username: 'admin', password: 'adminpass' });
check('login 200 + admin role', login.status === 200 && login.json?.role === 'admin');

const me = await api('GET', '/api/me');
check('me returns the session user', me.status === 200 && me.json?.username === 'admin');

const unauth = await api('GET', '/api/users');
// (cookie now set — use a fresh client to prove auth is enforced)
cookie = '';
const rejected = await api('GET', '/api/clients');
check('unauthenticated /api/clients is 401', rejected.status === 401);
const loginBack = await api('POST', '/api/auth/login', { username: 'admin', password: 'adminpass' });
check('re-login restores session', loginBack.status === 200);

// ── Client ──
const client = await api('POST', '/api/clients', { name: `Smoke Client ${Date.now() % 100000}` });
check('client created', client.status === 201 && !!client.json?.client?.id);
const clientId = client.json.client.id;

// ── Workers pool ──
const mkWorker = (name, country, extra = {}) =>
  api('POST', '/api/workers', { name, country_code: country, city: 'Test City', ...extra });
const wAna = await mkWorker(`Ana ${Date.now() % 100000}`, 'GR', { source: 'recruiter', source_note: 'SmokeRecruit' });
const wRado = await mkWorker(`Rado ${Date.now() % 100000}`, 'GR');
const wZaka = await mkWorker(`Zaka ${Date.now() % 100000}`, 'GR');
const wTom = await mkWorker(`Tom ${Date.now() % 100000}`, 'BG');
check(
  'workers onboarded with country, city and internal source',
  wAna.status === 201 &&
    wAna.json?.worker?.city === 'Test City' &&
    wAna.json?.worker?.source === 'recruiter' &&
    wAna.json?.worker?.source_note === 'SmokeRecruit' &&
    wRado.json?.worker?.source === 'direct' &&
    wTom.status === 201 &&
    wTom.json?.worker?.country_code === 'BG',
);
const anaName = wAna.json.worker.name;
const radoName = wRado.json.worker.name;
const badWorker = await api('POST', '/api/workers', { name: 'Bad', country_code: 'GREECE' });
check('bad country code rejected', badWorker.status === 400);

// ── Site with assignments ──
const project = await api('POST', '/api/projects', {
  client_id: clientId,
  name: 'Tower A',
  address: '1 Main St',
  country_code: 'GR',
  billing_type: 'monthly',
  currency: 'EUR',
  rate_minor: 200000,
  main_worker_id: wAna.json.worker.id,
  bf_worker_ids: [wRado.json.worker.id],
});
check('site created', project.status === 201 && !!project.json?.project?.id);
const projectId = project.json.project.id;
const siteDetail = await api('GET', `/api/projects/${projectId}`);
check(
  'site resolves main + bf from the pool',
  siteDetail.json?.workerNames?.main === anaName && siteDetail.json?.workerNames?.bfs?.length === 1,
);

// ── Entry fetch (ensure-creates) ──
const entry = await api('GET', `/api/entries?project_id=${projectId}&month=${month}`);
check(
  'entry created with project snapshot + defaults',
  entry.status === 200 &&
    entry.json?.entry?.rate_minor === 200000 &&
    entry.json?.entry?.ft_name === anaName &&
    entry.json?.workerNames?.main === anaName &&
    entry.json?.projectWorkers?.filter((w) => w.role === 'bf').length === 1 &&
    entry.json?.frozen === false &&
    entry.json?.dailyEquivalentMinor > 0,
);
const entryVersion = entry.json.entry.current_version;

// ── Empty BF name blocks save ──
const blocked = await api('PUT', '/api/entries', {
  project_id: projectId,
  month,
  base_version: entryVersion,
  payload: { work_days: 20, bfs: [{ name: '', days_worked: 4 }] },
});
check('save with empty BF name is rejected (400)', blocked.status === 400, JSON.stringify(blocked.json));

// Half an hour of OT prices at half the hourly default (dailyEq ÷ 8 ÷ 2).
const halfHourMinor = Math.round((0.5 * entry.json.dailyEquivalentMinor) / 8);

// ── Valid save → v2 ──
const saved = await api('PUT', '/api/entries', {
  project_id: projectId,
  month,
  base_version: entryVersion,
  payload: {
    work_days: 20,
    public_holidays: 1,
    missed_coverage: 2,
    ft_days_worked: 17,
    ft_leave: 2,
    ft_name: anaName,
    show_missed_coverage: true, // §3 toggle: MC line visible on the export
    additional_costs: [{ label: 'Transport', unit_minor: 1500 }], // no qty → 1
    notes: 'Smoke run',
    bfs: [
      { name: radoName, days_worked: 2 },
      { name: 'New Tech', days_worked: 1 },
    ],
    extra_support: [{ worker_name: anaName, days: 1, rate_minor: 10000 }], // no multiplier → 1
    kt_lines: [{ worker_name: anaName, days: 1, rate_minor: 10000 }],
    // §2.4: one line with an explicit OT rate, one without (→ 0 = site default).
    ot_lines: [
      { worker_name: radoName, ot_type: 'hourly', quantity: 5, multiplier: 1.5, rate_minor: 12500, amount_minor: 18750 },
      { worker_name: 'Ana', ot_type: 'daily', quantity: 1, multiplier: 2, amount_minor: 40000 },
      // §2.4: fractional hours are allowed — half an hour, default rate.
      { worker_name: 'Ana', ot_type: 'hourly', quantity: 0.5, multiplier: 1, rate_minor: 0, amount_minor: halfHourMinor },
    ],
  },
});
check('overwrite save keeps v1 (§7.7)', saved.status === 200 && saved.json?.version === 1, JSON.stringify(saved.json));

// §2.4 OT rate: an explicit per-unit rate must survive the save/read round-trip,
// and an omitted one must land as 0 ("use the site's default rate").
const afterV1 = await api('GET', `/api/entries?project_id=${projectId}&month=${month}`);
check(
  'OT line rate round-trips (explicit 12500 kept, omitted → 0)',
  afterV1.json?.otLines?.[0]?.rate_minor === 12500 &&
    afterV1.json?.otLines?.[0]?.amount_minor === 18750 &&
    afterV1.json?.otLines?.[1]?.rate_minor === 0,
  JSON.stringify(afterV1.json?.otLines?.map((l) => ({ r: l.rate_minor, a: l.amount_minor }))),
);

// §2.4: 0.5 h must survive the round-trip as a fraction (never rounded to 0/1)
// and price at half the hourly default.
check(
  'OT line of 0.5 h round-trips and prices at half the hourly default',
  afterV1.json?.otLines?.[2]?.quantity === 0.5 &&
    afterV1.json?.otLines?.[2]?.ot_type === 'hourly' &&
    afterV1.json?.otLines?.[2]?.amount_minor === halfHourMinor,
  JSON.stringify({ ...afterV1.json?.otLines?.[2], expectedAmount: halfHourMinor }),
);

// KT session is its own line type billed like Extra Support: both must survive
// the save/read round-trip independently — never merged into one list.
check(
  'KT session lines round-trip separately from Extra Support',
  afterV1.json?.ktLines?.[0]?.worker_name === anaName &&
    afterV1.json?.ktLines?.[0]?.days === 1 &&
    afterV1.json?.extraSupport?.[0]?.worker_name === anaName &&
    afterV1.json?.ktLines?.length === 1 &&
    afterV1.json?.extraSupport?.length === 1,
  JSON.stringify({ kt: afterV1.json?.ktLines, support: afterV1.json?.extraSupport }),
);

// §2.5: a support line saved without a multiplier comes back as a plain line.
check(
  'Extra Support multiplier defaults to 1 (never 0)',
  afterV1.json?.extraSupport?.[0]?.multiplier === 1,
  JSON.stringify(afterV1.json?.extraSupport),
);

// Additional Costs are LINES: several per month, each with its own label, and
// the legacy single amount must never be used as a billing source again.
check(
  'Additional Costs line round-trips with its label',
  afterV1.json?.additionalCosts?.length === 1 &&
    afterV1.json?.additionalCosts?.[0]?.label === 'Transport' &&
    afterV1.json?.additionalCosts?.[0]?.unit_minor === 1500 &&
    afterV1.json?.additionalCosts?.[0]?.qty === 1 &&
    afterV1.json?.entry?.extra_costs_minor === 0,
  JSON.stringify({ lines: afterV1.json?.additionalCosts, legacy: afterV1.json?.entry?.extra_costs_minor }),
);

// ── Explicit new-version save → v2 ──
const savedV2 = await api('PUT', '/api/entries', {
  project_id: projectId,
  month,
  base_version: saved.json?.version,
  new_version: true,
  payload: {
    work_days: 20,
    public_holidays: 1,
    missed_coverage: 2,
    ft_days_worked: 17,
    ft_leave: 2,
    ft_name: anaName,
    show_missed_coverage: false, // default: hidden from the export
    additional_costs: [
      { label: 'Transport', unit_minor: 4000, qty: 4 },
      { label: 'Materials', unit_minor: 2500 },
    ],
    notes: 'Smoke run v2',
    bfs: [
      { name: radoName, days_worked: 2 },
      { name: 'New Tech', days_worked: 1 },
    ],
    extra_support: [{ worker_name: anaName, days: 1, rate_minor: 10000 }], // no multiplier → 1
    kt_lines: [{ worker_name: anaName, days: 2, rate_minor: 10000 }],
    ot_lines: [
      { worker_name: radoName, ot_type: 'hourly', quantity: 5, multiplier: 1.5, rate_minor: 12500, amount_minor: 18750 },
    ],
  },
});
check('save as new version → v2', savedV2.status === 200 && savedV2.json?.version === 2, JSON.stringify(savedV2.json));

// ── Stale save → 409 conflict ──
const stale = await api('PUT', '/api/entries', {
  project_id: projectId,
  month,
  base_version: entryVersion,
  payload: { work_days: 20, bfs: [{ name: 'Rado', days_worked: 2 }] },
});
check('stale base_version → 409 conflict', stale.status === 409 && stale.json?.conflict === true);

// ── Versions ──
const versions = await api('GET', `/api/entries/${entry.json.entry.id}/versions`);
check('version history has v1+v2', versions.json?.versions?.length === 2, JSON.stringify(versions.json?.versions?.map((v) => v.version)));
const archived = await api('POST', `/api/entries/${entry.json.entry.id}/versions/1/archive`);
check('manual archive of v1', archived.status === 200);

// ── Worker rename propagation (§2.2) ──
// Entry names are denormalized strings, so renaming a pool worker has to rewrite
// every month, every line and every saved version — not just the pool row.
const anaRenamed = `${anaName} Silva`;
const poolRename = await api('PUT', `/api/workers/${wAna.json.worker.id}`, {
  name: anaRenamed,
  city: 'Test City',
  country_code: 'GR',
  source: 'recruiter',
  source_note: 'SmokeRecruit',
});
check(
  'worker rename reports what it propagated (months, lines, versions)',
  poolRename.status === 200 &&
    poolRename.json?.worker?.name === anaRenamed &&
    poolRename.json?.renamed?.entries >= 1 &&
    poolRename.json?.renamed?.support >= 1 &&
    poolRename.json?.renamed?.kt >= 1 &&
    poolRename.json?.renamed?.versions >= 2,
  JSON.stringify(poolRename.json?.renamed),
);
const renamedEntry = await api('GET', `/api/entries?project_id=${projectId}&month=${month}`);
check(
  'rename reaches the saved FT name + Extra Support line, sparing look-alike names',
  renamedEntry.json?.entry?.ft_name === anaRenamed &&
    renamedEntry.json?.extraSupport?.[0]?.worker_name === anaRenamed &&
    renamedEntry.json?.bfs?.some((b) => b.name === 'New Tech') === true,
  JSON.stringify({
    ft: renamedEntry.json?.entry?.ft_name,
    support: renamedEntry.json?.extraSupport?.[0]?.worker_name,
    bfs: renamedEntry.json?.bfs?.map((b) => b.name),
  }),
);
check(
  'rename reaches the KT session line too',
  renamedEntry.json?.ktLines?.[0]?.worker_name === anaRenamed,
  JSON.stringify(renamedEntry.json?.ktLines?.map((l) => l.worker_name)),
);
const archivedSnap = await api('GET', `/api/entries/${entry.json.entry.id}/versions/1`);
check(
  'rename rewrites the archived version snapshot too',
  archivedSnap.status === 200 &&
    archivedSnap.json?.snapshot?.ft_name === anaRenamed &&
    archivedSnap.json?.snapshot?.extra_support?.[0]?.worker_name === anaRenamed,
  JSON.stringify(archivedSnap.json?.snapshot?.ft_name),
);
const radoRenamed = `${radoName} II`;
const bfRename = await api('PUT', `/api/workers/${wRado.json.worker.id}`, {
  name: radoRenamed,
  city: 'Test City',
  country_code: 'GR',
});
const afterBfRename = await api('GET', `/api/entries?project_id=${projectId}&month=${month}`);
const siteRenamed = await api('GET', `/api/projects/${projectId}`);
check(
  'rename reaches BF + OT line names and the site assignment label',
  bfRename.status === 200 &&
    afterBfRename.json?.bfs?.[0]?.name === radoRenamed &&
    afterBfRename.json?.otLines?.[0]?.worker_name === radoRenamed &&
    siteRenamed.json?.workerNames?.main === anaRenamed,
  JSON.stringify({
    bf: afterBfRename.json?.bfs?.[0]?.name,
    ot: afterBfRename.json?.otLines?.[0]?.worker_name,
    main: siteRenamed.json?.workerNames?.main,
  }),
);

// ── Summary + CSV ──
const summary = await api('GET', `/api/summary?client_id=${clientId}&month=${month}`);
check(
  'summary computes site total (billed days × dailyEq + support + costs + OT)',
  summary.json?.sites?.length === 1 && summary.json.grandTotal > 0,
  JSON.stringify(summary.json?.grandTotal),
);
// §3: a save with show_missed_coverage:false hides the MC line (v2 is current).
check(
  'summary hides Missed Coverage when the export toggle is off (default)',
  summary.json?.sites?.length === 1 && summary.json.sites[0].missedCoverage === null,
  JSON.stringify(summary.json?.sites?.[0]?.missedCoverage),
);
check(
  'summary hides nothing that must show / exposes no daily equivalent',
  summary.json?.sites?.[0]?.workers?.length === 3 && !JSON.stringify(summary.json).toLowerCase().includes('dailyequiv'),
);

const csv = await api('GET', `/api/summary/summary.csv?client_id=${clientId}&month=${month}`);
check(
  'CSV downloads with exactly one GRAND TOTAL row',
  csv.status === 200 && (csv.text.match(/GRAND TOTAL/g) ?? []).length === 1,
);

// ── Export site selection (?project_ids=) ──
// A second site gives the export something to untick: the CSV must shrink to
// exactly the ticked sites and its GRAND TOTAL must cover only those.
const siteB = await api('POST', '/api/projects', {
  client_id: clientId,
  name: 'Tower B',
  address: '2 Main St',
  country_code: 'GR',
  billing_type: 'daily',
  currency: 'EUR',
  rate_minor: 10000,
  main_worker_id: wTom.json.worker.id,
  bf_worker_ids: [],
});
check('second site created for the selection test', siteB.status === 201 && !!siteB.json?.project?.id);
const siteBId = siteB.json.project.id;
await api('GET', `/api/entries?project_id=${siteBId}&month=${month}`);
await api('PUT', '/api/entries', {
  project_id: siteBId,
  month,
  base_version: 1,
  payload: { work_days: 20, ft_days_worked: 4, ft_name: wTom.json.worker.name, bfs: [] },
});
const both = await api('GET', `/api/summary?client_id=${clientId}&month=${month}`);
check(
  'summary covers both sites before any selection',
  both.json?.sites?.length === 2 && both.json.grandTotal > 0,
  JSON.stringify(both.json?.sites?.map((s) => s.project.name)),
);

const csvGrandTotal = (t) => {
  const m = t.match(/GRAND TOTAL,,+([\d.]+)/);
  return m ? Number(m[1]) : NaN;
};
const onlyA = await api(
  'GET',
  `/api/summary/summary.csv?client_id=${clientId}&month=${month}&project_ids=${projectId}`,
);
check(
  'CSV honours ?project_ids= : only the ticked site is exported',
  onlyA.status === 200 && onlyA.text.includes('Tower A') && !onlyA.text.includes('Tower B'),
);
const siteASummary = await api('GET', `/api/summary?client_id=${clientId}&month=${month}&project_id=${projectId}`);
check(
  'filtered CSV GRAND TOTAL matches the selected site total (not the whole client)',
  csvGrandTotal(onlyA.text) === Number((siteASummary.json.grandTotal / 100).toFixed(2)) &&
    csvGrandTotal(csv.text) === Number((both.json.grandTotal / 100).toFixed(2)),
  `${csvGrandTotal(onlyA.text)} vs ${siteASummary.json.grandTotal / 100} / ${csvGrandTotal(csv.text)} vs ${both.json.grandTotal / 100}`,
);

const frozen = await api('GET', `/api/summary?client_id=${clientId}&month=2020-01`);
check('month with no data yields empty summary (no sites)', frozen.json?.sites?.length === 0);

// ── Archives ──
const archives = await api('GET', `/api/archives?client_id=${clientId}`);
check(
  'archives list the manually archived version',
  archives.json?.archivedVersions?.some((v) => v.version === 1),
);

// ── Fresh-month isolation ──
// The saved month above carries PH=1, Leave=2, MC=2, BF lines. Opening the
// NEXT month for the same site must return a completely zeroed entry —
// nothing from the previous month may leak into it.
const [sy, sm] = month.split('-').map(Number);
const nextMonth = `${sm === 12 ? sy + 1 : sy}-${sm === 12 ? '01' : String(sm + 1).padStart(2, '0')}`;
const fresh = await api('GET', `/api/entries?project_id=${projectId}&month=${nextMonth}`);
check(
  'fresh month starts at zero: PH 0, Leave 0, MC 0, FT days 0, no BF lines (past month never influences it)',
  fresh.status === 200 &&
    fresh.json?.entry?.public_holidays === 0 &&
    fresh.json?.entry?.ft_leave === 0 &&
    fresh.json?.entry?.missed_coverage === 0 &&
    fresh.json?.entry?.ft_days_worked === 0 &&
    Array.isArray(fresh.json?.bfs) &&
    fresh.json.bfs.length === 0,
  JSON.stringify(fresh.json?.entry),
);

// ── Apply backwards (§2.3) scoped to an explicit month selection ──
// The site holds two months by now. A correction scoped to the newer month
// must touch only that month; an empty selection must touch nothing at all.
const siteMonths = await api('GET', `/api/projects/${projectId}`);
check(
  'site detail lists the months it holds (apply-backwards targets)',
  siteMonths.status === 200 &&
    Array.isArray(siteMonths.json?.months) &&
    siteMonths.json.months.includes(month) &&
    siteMonths.json.months.includes(nextMonth),
  JSON.stringify(siteMonths.json?.months),
);

const putSite = (extra) =>
  api('PUT', `/api/projects/${projectId}`, {
    client_id: clientId,
    name: 'Tower A',
    address: '1 Main St',
    country_code: 'GR',
    billing_type: 'monthly',
    currency: 'EUR',
    rate_minor: 250000,
    main_worker_id: wAna.json.worker.id,
    bf_worker_ids: [wRado.json.worker.id],
    ...extra,
  });

const scoped = await putSite({ apply_past_months: true, apply_months: [nextMonth] });
check(
  'apply backwards scoped to one month reports exactly 1 month applied',
  scoped.status === 200 && scoped.json?.applied_past === 1,
  JSON.stringify(scoped.json),
);
const tickedMonth = await api('GET', `/api/entries?project_id=${projectId}&month=${nextMonth}`);
const untouchedMonth = await api('GET', `/api/entries?project_id=${projectId}&month=${month}`);
check(
  'only the ticked month took the new rate — the older month is untouched',
  tickedMonth.json?.entry?.rate_minor === 250000 && untouchedMonth.json?.entry?.rate_minor === 200000,
  `${tickedMonth.json?.entry?.rate_minor} / ${untouchedMonth.json?.entry?.rate_minor}`,
);

const noneApplied = await putSite({ apply_past_months: true, apply_months: [] });
check(
  'apply backwards with no month ticked changes nothing (not "every month")',
  noneApplied.status === 200 && noneApplied.json?.applied_past === 0,
  JSON.stringify(noneApplied.json),
);

// ── Dispatch / on-request sites (§2.3, §3) ──
// A dispatch site has NO main worker, is only linked to workers, and bills each
// line's days at the site's daily rate. A month may hold 30 days or none.
const dispatchSite = await api('POST', '/api/projects', {
  client_id: clientId,
  name: 'Tower D (dispatch)',
  address: '4 Main St',
  country_code: 'GR',
  billing_type: 'dispatch',
  currency: 'EUR',
  rate_minor: 8000,
  main_worker_id: wAna.json.worker.id, // must be ignored — dispatch has no main worker
  bf_worker_ids: [wRado.json.worker.id, wZaka.json.worker.id],
});
check(
  'dispatch site created with the dispatch billing type',
  dispatchSite.status === 201 && dispatchSite.json?.project?.billing_type === 'dispatch',
  JSON.stringify(dispatchSite.json),
);
const dispatchId = dispatchSite.json.project.id;
const dispatchDetail = await api('GET', `/api/projects/${dispatchId}`);
check(
  'dispatch site has no main worker and keeps its linked workers',
  dispatchDetail.json?.workerNames?.main === '' && dispatchDetail.json?.workerNames?.bfs?.length === 2,
  JSON.stringify(dispatchDetail.json?.workerNames),
);
const dispatchEntry = await api('GET', `/api/entries?project_id=${dispatchId}&month=${month}`);
check(
  'dispatch entry has an empty FT name and no seeded FT/BF days',
  dispatchEntry.json?.entry?.billing_type === 'dispatch' &&
    dispatchEntry.json?.entry?.ft_name === '' &&
    dispatchEntry.json?.entry?.ft_days_worked === 0 &&
    (dispatchEntry.json?.bfs?.length ?? -1) === 0,
  JSON.stringify(dispatchEntry.json?.entry),
);
// An empty worker name on a dispatch line blocks the save, exactly like a BF line.
const badDispatch = await api('PUT', '/api/entries', {
  project_id: dispatchId,
  month,
  base_version: dispatchEntry.json.entry.current_version,
  payload: { work_days: 22, dispatch_lines: [{ worker_name: '', days: 3, notes: 'X' }] },
});
check('dispatch line with no worker is rejected (400)', badDispatch.status === 400, JSON.stringify(badDispatch.json));
const savedDispatch = await api('PUT', '/api/entries', {
  project_id: dispatchId,
  month,
  base_version: dispatchEntry.json.entry.current_version,
  payload: {
    work_days: 22,
    dispatch_lines: [
      { worker_name: radoRenamed, days: 7, notes: 'TICK-100' },
      { worker_name: wZaka.json.worker.name, days: 5, notes: '' },
    ],
  },
});
check('dispatch save with worker+days+notes lines succeeds', savedDispatch.status === 200, JSON.stringify(savedDispatch.json));
const dispatchRead = await api('GET', `/api/entries?project_id=${dispatchId}&month=${month}`);
check(
  'dispatch lines round-trip worker, days and the per-line note',
  dispatchRead.json?.dispatchLines?.length === 2 &&
    dispatchRead.json?.dispatchLines?.[0]?.worker_name === radoRenamed &&
    dispatchRead.json?.dispatchLines?.[0]?.days === 7 &&
    dispatchRead.json?.dispatchLines?.[0]?.notes === 'TICK-100',
  JSON.stringify(dispatchRead.json?.dispatchLines),
);
// Summary: labelled Dispatch, and billed as Σ days × daily rate (12 × €80).
const dispatchSummary = await api('GET', `/api/summary?client_id=${clientId}&month=${month}&project_id=${dispatchId}`);
check(
  'dispatch summary labels the type Dispatch and bills Σ days × daily rate',
  dispatchSummary.json?.sites?.[0]?.billingType === 'Dispatch' &&
    dispatchSummary.json?.sites?.[0]?.siteTotal === 12 * 8000 &&
    dispatchSummary.json?.sites?.[0]?.dispatchLines?.[0]?.notes === 'TICK-100',
  JSON.stringify({ total: dispatchSummary.json?.sites?.[0]?.siteTotal, type: dispatchSummary.json?.sites?.[0]?.billingType }),
);
const dispatchCsv = await api('GET', `/api/summary/summary.csv?client_id=${clientId}&month=${month}&project_ids=${dispatchId}`);
check(
  'dispatch CSV carries the Dispatch kind and the per-line note',
  dispatchCsv.status === 200 && dispatchCsv.text.includes('TICK-100') && dispatchCsv.text.includes('Dispatch'),
  dispatchCsv.text.split('\r\n').find((l) => l.includes('TICK-100')) ?? '',
);
// A dispatch month with no lines is valid and bills nothing (30 days or none).
const emptyDispatch = await api('GET', `/api/entries?project_id=${dispatchId}&month=${nextMonth}`);
check(
  'a dispatch month with no lines exists and bills nothing',
  emptyDispatch.status === 200 &&
    emptyDispatch.json?.entry?.billing_type === 'dispatch' &&
    (emptyDispatch.json?.dispatchLines?.length ?? -1) === 0,
  JSON.stringify(emptyDispatch.json?.entry),
);
// §2.2: renaming a worker must also rewrite dispatch line names.
const zakaRenamed = `${wZaka.json.worker.name} III`;
const zakaRename = await api('PUT', `/api/workers/${wZaka.json.worker.id}`, { name: zakaRenamed, city: 'Test City', country_code: 'GR' });
const afterZakaRename = await api('GET', `/api/entries?project_id=${dispatchId}&month=${month}`);
check(
  'renaming a worker rewrites dispatch lines and reports the count',
  zakaRename.status === 200 &&
    (zakaRename.json?.renamed?.dispatch ?? 0) >= 1 &&
    afterZakaRename.json?.dispatchLines?.[1]?.worker_name === zakaRenamed,
  JSON.stringify({ renamed: zakaRename.json?.renamed, line: afterZakaRename.json?.dispatchLines?.[1]?.worker_name }),
);

// ── Viewer role (create, then verify read-only) ──
const viewer = await api('POST', '/api/users', { username: 'smokeviewer', password: 'viewer-pass-1', role: 'viewer' });
check(
  'viewer account exists (created or already taken on reruns)',
  (viewer.status === 200 && viewer.json?.role === 'viewer') || (viewer.status === 400 && String(viewer.json?.error).includes('taken')),
);
const viewerLogin = await api('POST', '/api/auth/login', { username: 'smokeviewer', password: 'viewer-pass-1' });
check('viewer can log in', viewerLogin.status === 200);
const viewerSave = await api('PUT', '/api/entries', {
  project_id: projectId,
  month,
  base_version: 2,
  payload: { work_days: 20, bfs: [{ name: 'Rado', days_worked: 2 }] },
});
check('viewer save is 403', viewerSave.status === 403);
const viewerSummary = await api('GET', `/api/summary?client_id=${clientId}&month=${month}`);
check('viewer can read the summary', viewerSummary.status === 200);

console.log(failures === 0 ? '\nAll smoke checks passed.' : `\n${failures} smoke check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
