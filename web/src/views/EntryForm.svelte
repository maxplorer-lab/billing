<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { api, ApiError } from '../api';
  import { entryDirty, me, notify, view } from '../stores';
  import { presenceStore } from '../presence';
  import { fmtMoney, fmtDateTime, parseMoneyInput, monthLabel, monthShort } from '../format';
  import {
    toFormState,
    freshDefaults,
    missedCoverageSuggestion,
    ftDaysSuggestion,
    otAmount,
    otDefaultRateMinor,
    toHalfNum,
    showDays,
    type EntryFormState,
  } from '../defaults';
  import type { EntryResponse, VersionDetail, VersionMeta } from '../../../src/lib/api';
  import { countWorkDays } from '../../../src/lib/workdays';
  import { computeWorkerShares, defaultHalfDayRate } from '../../../src/lib/calc';

  let { projectId, month, frozen = false }: { projectId: string; month: string; frozen?: boolean } = $props();

  interface BfRow {
    name: string;
    daysWorked: string;
    /** §3: empty = half the applicable full rate. */
    halfRate: string;
    other: boolean;
  }
  interface OtRow {
    workerName: string;
    other: boolean;
    otType: 'daily' | 'hourly';
    quantity: string;
    multiplier: string;
    /** §2.4 per-unit OT rate (major units); empty = the site default. */
    rate: string;
    amount: string;
    amountTouched: boolean;
  }

  let res = $state<EntryResponse | null>(null);
  let form = $state<EntryFormState | null>(null);
  let bfs: BfRow[] = $state([]);
  let loading = $state(false);
  let saving = $state(false);
  let saveError = $state('');
  let conflict: { currentVersion: number } | null = $state(null);
  let prevLeave = 0;

  // Auto-calc guards (§3). The FT/MC effects must fire when an UPSTREAM input
  // changes — never on the load of an already-saved month, which would
  // overwrite the stored FT Days / Missed Coverage with the suggestion (a
  // month saved as 20 / 1 kept snapping back to 22 / 0). Both keys are
  // reseeded from the freshly loaded form, so the first run after a load is
  // a no-op and every later input change applies as before.
  let ftdKey = '';
  let mcKey = '';

  // §7.7: Save on a versioned month asks overwrite-vs-new-version first.
  let showSavePrompt = $state(false);
  let pendingExport = $state(false);

  let showVersions = $state(false);
  let versions: VersionMeta[] = $state([]);
  let viewing: VersionDetail | null = $state(null);
  let loadingVersion = $state(false);

  const presence = presenceStore();
  onDestroy(() => presence.leave());

  let isAdmin = $derived($me?.role === 'admin');
  let editable = $derived(isAdmin && !frozen && !!form);
  let dailyEq = $derived(res?.dailyEquivalentMinor ?? 0);
  let currency = $derived(res?.project.currency ?? 'EUR');
  let emptyBfIdx = $derived(form ? bfs.findIndex((b) => b.name.trim() === '') : -1);
  let hasEmptyBf = $derived(emptyBfIdx !== -1);
  let emptyDispatchIdx = $derived(form ? form.dispatchLines.findIndex((l) => l.workerName.trim() === '') : -1);
  let hasEmptyDispatch = $derived(emptyDispatchIdx !== -1);
  let mcSuggestion = $derived(form ? missedCoverageSuggestion({ ...form, bfs }) : 0);
  let ftdSuggestion = $derived(form ? ftDaysSuggestion(form) : 0);
  let version = $derived(res?.entry.current_version ?? 0);
  /** Line-worker dropdown = main worker + assigned BFs (Extra Support + OT). */
  let lineWorkerNames = $derived(
    res
      ? [
          ...(res.workerNames.main ? [res.workerNames.main] : []),
          ...res.projectWorkers.filter((w) => w.role === 'bf').map((w) => w.name),
        ]
      : [],
  );
  // Daily-billed sites are not full-time contracts: FT Days / Missed Coverage
  // keep suggestions but never auto-apply. Dispatch has no FT at all.
  let dailyProject = $derived(res?.entry.billing_type === 'daily');
  let dispatch = $derived(res?.entry.billing_type === 'dispatch');
  let simpleProject = $derived(dailyProject || dispatch);
  let billingLabel = $derived(
    res?.entry.billing_type === 'monthly' ? 'Monthly' : res?.entry.billing_type === 'daily' ? 'Daily' : 'Dispatch',
  );

  // ── Auto-calculated cells (always-on) ───────────────────────────────────
  // Every upstream change (Work Days, PH, Leave, BF days, FT Days) recomputes
  // FT Days Worked and Missed Coverage and applies the result — even over a
  // previous override. An override survives only until the next upstream
  // change; typing in the cell itself never triggers re-application (its
  // current value is read untracked, so it is not a dependency).
  // Opening a SAVED month is NOT an upstream change: the loaded FT Days /
  // Missed Coverage stay exactly as stored (the effects are keyed to their
  // upstream inputs), so a month saved 20 FT / 1 missed reopens 20 / 1.
  let flashFtd = $state(false);
  let flashMc = $state(false);
  let flashBf = $state(false);
  let flashTimers: Record<string, ReturnType<typeof setTimeout>> = {};

  function flash(field: 'ftd' | 'mc' | 'bf') {
    if (field === 'ftd') flashFtd = true;
    else if (field === 'bf') flashBf = true;
    else flashMc = true;
    clearTimeout(flashTimers[field]);
    flashTimers[field] = setTimeout(() => {
      if (field === 'ftd') flashFtd = false;
      else if (field === 'bf') flashBf = false;
      else flashMc = false;
    }, 1400);
  }

  /** The inputs FT Days Worked is derived from — its change key. */
  function ftdInputKey(f: EntryFormState): string {
    return [parseInt(f.workDays, 10) || 0, parseInt(f.publicHolidays, 10) || 0, toHalfNum(f.ftLeave)].join('|');
  }

  /** The inputs Missed Coverage is derived from — its change key. */
  function mcInputKey(f: EntryFormState): string {
    const bfDays = bfs.reduce((s, b) => s + toHalfNum(b.daysWorked), 0);
    return [parseInt(f.workDays, 10) || 0, parseInt(f.publicHolidays, 10) || 0, toHalfNum(f.ftDaysWorked), bfDays].join('|');
  }

  // FT Days Worked = Work Days − PH − Leave (clamped).
  // Daily-billed sites are not full-time contracts — suggestions only there.
  $effect(() => {
    const f = form;
    if (!f || !editable || simpleProject) return;
    const key = ftdInputKey(f);
    if (key === ftdKey) return; // loaded value (or already applied) — keep it
    const wd = parseInt(f.workDays, 10) || 0;
    const ph = parseInt(f.publicHolidays, 10) || 0;
    const leave = toHalfNum(f.ftLeave);
    untrack(() => {
      ftdKey = key;
      const s = Math.max(0, wd - ph - leave);
      if (f.ftDaysWorked !== showDays(s)) {
        f.ftDaysWorked = showDays(s);
        flash('ftd');
      }
    });
  });

  // Missed Coverage = Work Days − PH − FT Days Worked − Σ(BF days), clamped;
  // depends on FT Days Worked so the chain re-applies after every change.
  $effect(() => {
    const f = form;
    if (!f || !editable || simpleProject) return;
    const key = mcInputKey(f);
    if (key === mcKey) return; // loaded value (or already applied) — keep it
    const wd = parseInt(f.workDays, 10) || 0;
    const ph = parseInt(f.publicHolidays, 10) || 0;
    const ftDays = toHalfNum(f.ftDaysWorked);
    const bfDays = bfs.reduce((s, b) => s + toHalfNum(b.daysWorked), 0);
    untrack(() => {
      mcKey = key;
      const s = Math.max(0, wd - ph - ftDays - bfDays);
      if (f.missedCoverage !== showDays(s)) {
        f.missedCoverage = showDays(s);
        flash('mc');
      }
    });
  });

  // ── Unsaved-changes tracking (gates the export buttons in Preview) ────
  function signature(): string {
    if (!form) return '';
    return JSON.stringify({
      f: [
        form.workDays,
        form.publicHolidays,
        form.ftLeave,
        form.ftDaysWorked,
        form.ftName,
        form.ftHalfRate,
        form.missedCoverage,
        form.notes,
      ],
      c: form.additionalCosts.map((l) => [l.label, l.unit, l.qty]),
      b: bfs.map((b) => [b.name, b.daysWorked, b.halfRate]),
      d: form.dispatchLines.map((l) => [l.workerName, l.days, l.notes]),
      s: form.extraSupport.map((l) => [l.workerName, l.days, l.rate, l.halfRate, l.multiplier]),
      k: form.ktLines.map((l) => [l.workerName, l.days, l.rate, l.halfRate]),
      o: form.otLines.map((l) => [l.workerName, l.otType, l.quantity, l.multiplier, l.rate, l.amount]),
    });
  }
  let savedSig = '';
  let dirty = $state(false);
  $effect(() => {
    dirty = form !== null && signature() !== savedSig;
    entryDirty.set(dirty);
  });

  $effect(() => {
    if (projectId && month) void load(projectId, month);
  });

  async function load(pid: string, m: string) {
    loading = true;
    saveError = '';
    conflict = null;
    viewing = null;
    showVersions = false;
    try {
      const r = await api.entry(pid, m);
      res = r;
      form = toFormState(r);
      bfs = form.bfs.map((b) => ({ ...b, other: false }));
      prevLeave = r.entry.ft_leave;
      // A brand-new month (created empty by the server) gets the suggestions
      // filled in immediately: work days, FT days, FT name, missed coverage.
      // §7.7: an unsaved month sits at version 0 — version 1 appears on the
      // first real Save.
      const fresh = r.entry.current_version === 0 && r.entry.work_days === 0 && bfs.length === 0;
      if (fresh && form) {
        const d = freshDefaults(r);
        form.workDays = d.workDays ?? '';
        form.ftDaysWorked = d.ftDaysWorked ?? '';
        form.ftName = d.ftName ?? '';
        if (r.entry.billing_type !== 'dispatch') {
          form.missedCoverage = showDays(missedCoverageSuggestion({ ...form, bfs }));
        }
      }
      // Seed the auto-calc guards from what was just loaded: opening a month
      // never recomputes — and so never overwrites — its saved values.
      if (form) {
        ftdKey = ftdInputKey(form);
        mcKey = mcInputKey(form);
      }
      savedSig = signature();
      presence.join(`entry:${pid}:${m}`, $me?.username ?? '?');
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load entry', 'error');
      res = null;
      form = null;
    } finally {
      loading = false;
    }
  }

  // ── Leave → BF automation (spec §2.5): once, one empty-named line ──────
  function selectBf(b: BfRow) {
    if (b.name === '__other__') {
      b.other = true;
      b.name = '';
    }
  }

  function selectSupport(l: { workerName: string; other: boolean }) {
    if (l.workerName === '__other__') {
      l.other = true;
      l.workerName = '';
    }
  }

  function selectOtWorker(l: { workerName: string; other: boolean }) {
    if (l.workerName === '__other__') {
      l.other = true;
      l.workerName = '';
    }
  }

  // Leave → BF automation (§4): the automation BF line's days ALWAYS re-sync
  // to the current Leave value on every Leave edit — even over a manual edit.
  function onLeaveInput() {
    if (!form || dispatch) return;
    const v = toHalfNum(form.ftLeave);
    if (v > 0 && bfs.length === 0) {
      bfs.push({ name: '', daysWorked: String(v), halfRate: '', other: false });
    } else if (v > 0 && bfs.length > 0) {
      bfs[0].daysWorked = String(v);
      flash('bf');
    }
    prevLeave = v;
  }

  // Removing a BF line folds its days back into Missed Coverage (editable after).
  function removeBf(i: number) {
    const days = toHalfNum(bfs[i]?.daysWorked ?? '');
    const cur = toHalfNum(form?.missedCoverage ?? '');
    if (form) form.missedCoverage = showDays(cur + days);
    bfs.splice(i, 1);
  }

  function addSupport() {
    if (!form) return;
    form.extraSupport.push({
      workerName: '',
      other: false,
      days: '',
      rate: dailyEq > 0 ? (dailyEq / 100).toFixed(2) : '',
      halfRate: '',
      // §2.5: every new line starts as a plain line.
      multiplier: '1',
    });
  }

  // KT session lines mirror Extra Support exactly — worker, days, rate and an
  // optional half-day rate — but live in their own list and section.
  function addKt() {
    if (!form) return;
    form.ktLines.push({
      workerName: '',
      other: false,
      days: '',
      rate: dailyEq > 0 ? (dailyEq / 100).toFixed(2) : '',
      halfRate: '',
    });
  }

  function selectDispatchWorker(l: { workerName: string; other: boolean }) {
    if (l.workerName === '__other__') {
      l.other = true;
      l.workerName = '';
    }
  }

  function addDispatch() {
    if (!form) return;
    form.dispatchLines.push({ workerName: '', other: false, days: '', notes: '' });
  }

  // Additional Costs: any number of described site-level costs (transport,
  // materials…). Each is a unit price × qty, added on top of the site total.
  function addCost() {
    if (!form) return;
    form.additionalCosts.push({ label: '', unit: '', qty: '1' });
  }

  function addOt() {
    if (!form) return;
    form.otLines.push({
      workerName: '',
      other: false,
      otType: 'daily',
      quantity: '',
      multiplier: '1',
      rate: '',
      amount: '',
      amountTouched: false,
    });
  }

  // OT amount default (decision 5): recompute while the user hasn't typed an
  // amount. An empty rate = the site default (daily equivalent, or an eighth of
  // it per hour); a typed rate overrides it.
  function otAmountFor(row: OtRow) {
    return otAmount(
      row.otType,
      parseFloat(row.quantity) || 0,
      parseFloat(row.multiplier) || 0,
      parseMoneyInput(row.rate),
      dailyEq,
    );
  }

  function otRecalc(row: OtRow) {
    if (row.amountTouched) return;
    const amt = otAmountFor(row);
    row.amount = amt === 0 ? '' : (amt / 100).toFixed(2);
  }

  // ── Save ────────────────────────────────────────────────────────────────
  function buildPayload() {
    if (!form) return null;
    return {
      work_days: parseInt(form.workDays, 10) || 0,
      public_holidays: parseInt(form.publicHolidays, 10) || 0,
      missed_coverage: Math.max(0, toHalfNum(form.missedCoverage)),
      ft_days_worked: toHalfNum(form.ftDaysWorked),
      ft_leave: toHalfNum(form.ftLeave),
      ft_name: form.ftName.trim(),
      ft_half_day_rate_minor: parseMoneyInput(form.ftHalfRate),
      show_missed_coverage: form.showMissedCoverage,
      additional_costs: form.additionalCosts.map((l) => ({
        label: l.label.trim(),
        unit_minor: parseMoneyInput(l.unit),
        // §2.5: a blank/0 qty bills one unit.
        qty: parseFloat(l.qty) > 0 ? parseFloat(l.qty) : 1,
      })),
      notes: form.notes,
      bfs: bfs.map((b) => ({
        name: b.name.trim(),
        days_worked: toHalfNum(b.daysWorked),
        half_day_rate_minor: parseMoneyInput(b.halfRate),
      })),
      dispatch_lines: form.dispatchLines.map((l) => ({
        worker_name: l.workerName.trim(),
        days: toHalfNum(l.days),
        notes: l.notes,
      })),
      extra_support: form.extraSupport.map((l) => ({
        worker_name: l.workerName.trim(),
        days: toHalfNum(l.days),
        rate_minor: parseMoneyInput(l.rate),
        half_day_rate_minor: parseMoneyInput(l.halfRate),
        multiplier: parseFloat(l.multiplier) || 1,
      })),
      kt_lines: form.ktLines.map((l) => ({
        worker_name: l.workerName.trim(),
        days: toHalfNum(l.days),
        rate_minor: parseMoneyInput(l.rate),
        half_day_rate_minor: parseMoneyInput(l.halfRate),
      })),
      ot_lines: form.otLines.map((l) => ({
        worker_name: l.workerName.trim(),
        ot_type: l.otType,
        quantity: parseFloat(l.quantity) || 0,
        multiplier: parseFloat(l.multiplier) || 1,
        rate_minor: parseMoneyInput(l.rate),
        amount_minor: parseMoneyInput(l.amount),
      })),
    };
  }

  async function save(overwrite: boolean, versionMode: 'new' | 'overwrite' = 'new') {
    if (!form || !res) return false;
    saving = true;
    saveError = '';
    conflict = null;
    try {
      const payload = buildPayload();
      const out = await api.saveEntry(projectId, month, res.entry.current_version, payload!, overwrite, versionMode);
      notify(`Saved as version ${out.version}`);
      savedSig = signature();
      await load(projectId, month);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.conflict) {
        conflict = { currentVersion: e.currentVersion ?? 0 };
      } else {
        saveError = e instanceof ApiError ? e.message : 'Save failed';
      }
      return false;
    } finally {
      saving = false;
    }
  }

  /**
   * §7.7 Save button: version 0 → first save, silently becomes v1. A saved
   * month asks the user: overwrite the current version, or snapshot a new one.
   */
  function onSaveButton() {
    if (!form || !res) return;
    if (hasEmptyBf || hasEmptyDispatch) return;
    if (res.entry.current_version === 0) {
      void save(false, 'new');
      return;
    }
    showSavePrompt = true;
  }

  async function savePromptChoose(mode: 'new' | 'overwrite') {
    showSavePrompt = false;
    const ok = await save(false, mode);
    if (ok && pendingExport) {
      pendingExport = false;
      if (res) view.set({ name: 'summary', clientId: res.project.client_id, month, projectId });
    }
  }

  async function reloadLatest() {
    conflict = null;
    await load(projectId, month);
    notify('Loaded the latest saved version');
  }

  // ── Versions / archives ─────────────────────────────────────────────────
  async function toggleVersions() {
    showVersions = !showVersions;
    if (showVersions && res) {
      try {
        versions = (await api.versions(res.entry.id)).versions;
      } catch (e) {
        notify(e instanceof ApiError ? e.message : 'Failed to load versions', 'error');
      }
    }
  }

  async function viewVersion(v: VersionMeta) {
    if (!res) return;
    loadingVersion = true;
    try {
      viewing = await api.version(res.entry.id, v.version);
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load version', 'error');
    } finally {
      loadingVersion = false;
    }
  }

  async function archiveVersion(v: VersionMeta) {
    if (!res) return;
    try {
      await api.archiveVersion(res.entry.id, v.version);
      notify(`Version ${v.version} archived`);
      versions = (await api.versions(res.entry.id)).versions;
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Archive failed', 'error');
    }
  }

  /**
   * Live worker table (export-shaped): one row per worker with billable,
   * computed from the current edit state — no save needed.
   */
  type WorkerLine = { name: string; role: 'FT' | 'BF'; days: number; leave: number; ph: number; billable: number };
  let workerLines = $derived.by<WorkerLine[]>(() => {
    if (!form || !res) return [];
    // §5.4: the exact reconciled shares the export will show, computed live.
    const probe = {
      billing_type: res.entry.billing_type,
      rate_minor: res.entry.rate_minor,
      work_days: parseInt(form.workDays, 10) || 0,
      ft_days_worked: toHalfNum(form.ftDaysWorked),
      public_holidays: parseInt(form.publicHolidays, 10) || 0,
      missed_coverage: Math.max(0, toHalfNum(form.missedCoverage)),
      ft_half_day_rate_minor: parseMoneyInput(form.ftHalfRate),
    };
    const namedBfs = bfs.filter((b) => b.name.trim() !== '');
    const shares = computeWorkerShares(
      probe,
      namedBfs.map((b) => ({ days_worked: toHalfNum(b.daysWorked), half_day_rate_minor: parseMoneyInput(b.halfRate) })),
    );
    const lines: WorkerLine[] = [];
    if (form.ftName.trim() !== '') {
      lines.push({
        name: form.ftName.trim(),
        role: 'FT',
        days: toHalfNum(form.ftDaysWorked),
        leave: toHalfNum(form.ftLeave),
        ph: parseInt(form.publicHolidays, 10) || 0,
        billable: shares.ft,
      });
    }
    namedBfs.forEach((b, i) => {
      lines.push({
        name: b.name.trim(),
        role: 'BF',
        days: toHalfNum(b.daysWorked),
        leave: 0,
        ph: 0,
        billable: shares.bfs[i] ?? 0,
      });
    });
    return lines;
  });
  let supportTotal = $derived(
    form
      ? form.extraSupport.reduce((s, l) => {
          const whole = Math.floor(toHalfNum(l.days));
          const half = Math.round((toHalfNum(l.days) - whole) * 2);
          const hr = parseMoneyInput(l.halfRate) || defaultHalfDayRate(parseMoneyInput(l.rate));
          // §2.5: the multiplier scales the whole line, half-day portion included.
          return s + (whole * parseMoneyInput(l.rate) + half * hr) * (parseFloat(l.multiplier) || 1);
        }, 0)
      : 0,
  );
  /** KT session lines price exactly like Extra Support (same half-day rule). */
  let ktTotal = $derived(
    form
      ? form.ktLines.reduce((s, l) => {
          const whole = Math.floor(toHalfNum(l.days));
          const half = Math.round((toHalfNum(l.days) - whole) * 2);
          const hr = parseMoneyInput(l.halfRate) || defaultHalfDayRate(parseMoneyInput(l.rate));
          return s + whole * parseMoneyInput(l.rate) + half * hr;
        }, 0)
      : 0,
  );
  let otTotal = $derived(form ? form.otLines.reduce((s, l) => s + parseMoneyInput(l.amount), 0) : 0);
  let runningTotal = $derived(
    form
      ? (() => {
          const wd = parseInt(form.workDays, 10) || 0;
          const rate = res?.entry.rate_minor ?? 0;
          const costs = form.additionalCosts.reduce(
            (s, l) => s + parseMoneyInput(l.unit) * (parseFloat(l.qty) || 1),
            0,
          );
          if (res?.entry.billing_type === 'dispatch') {
            // Every dispatched day bills at the site's daily rate.
            const dispatchDays = form.dispatchLines.reduce((s, l) => s + toHalfNum(l.days), 0);
            const supportDays = form.extraSupport.reduce((s, l) => s + toHalfNum(l.days) * (parseFloat(l.multiplier) || 1), 0);
            const ktDays = form.ktLines.reduce((s, l) => s + toHalfNum(l.days), 0);
            return (dispatchDays + supportDays + ktDays) * rate + costs + otTotal;
          }
          if (res?.entry.billing_type === 'daily') {
            // Daily contracts bill the days actually worked (FT + BF + support).
            const bfDays = bfs.reduce((s, b) => s + toHalfNum(b.daysWorked), 0);
            const supportDays = form.extraSupport.reduce((s, l) => s + toHalfNum(l.days) * (parseFloat(l.multiplier) || 1), 0);
            const ktDays = form.ktLines.reduce((s, l) => s + toHalfNum(l.days), 0);
            const worked = toHalfNum(form.ftDaysWorked) + bfDays + supportDays + ktDays;
            return worked * rate + costs + otTotal;
          }
          const billedDays = Math.max(0, wd - (parseInt(form.missedCoverage, 10) || 0));
          const base = wd <= 0 ? 0 : Math.round((billedDays * rate) / wd);
          return base + supportTotal + ktTotal + otTotal + costs;
        })()
      : 0,
  );

  /**
   * One snapshot cost line: unit price × qty, reading the current keys
   * (unit_minor/qty) and the pre-0013 ones (amount_minor/multiplier) so an
   * older version still shows what it was billed at.
   */
  function snapshotCost(l: { unit_minor?: number; qty?: number; amount_minor?: number; multiplier?: number }) {
    const unit = l.unit_minor ?? l.amount_minor ?? 0;
    const qty = l.qty ?? l.multiplier ?? 1;
    return { unit, qty, amount: Math.round(unit * qty) };
  }

  /** Live preview payload: the current edit state in server snapshot shape. */
  function liveSitePayload(): Record<string, unknown> | null {
    if (!form || !res) return null;
    return {
      project_id: projectId,
      work_days: parseInt(form.workDays, 10) || 0,
      public_holidays: parseInt(form.publicHolidays, 10) || 0,
      missed_coverage: Math.max(0, toHalfNum(form.missedCoverage)),
      ft_days_worked: toHalfNum(form.ftDaysWorked),
      ft_leave: toHalfNum(form.ftLeave),
      ft_name: form.ftName.trim(),
      ft_half_day_rate_minor: parseMoneyInput(form.ftHalfRate),
      show_missed_coverage: form.showMissedCoverage,
      additional_costs: form.additionalCosts.map((l) => ({
        label: l.label.trim(),
        unit_minor: parseMoneyInput(l.unit),
        // §2.5: a blank/0 qty bills one unit.
        qty: parseFloat(l.qty) > 0 ? parseFloat(l.qty) : 1,
      })),
      notes: form.notes,
      bfs: bfs.map((b) => ({
        name: b.name.trim(),
        days_worked: toHalfNum(b.daysWorked),
        half_day_rate_minor: parseMoneyInput(b.halfRate),
      })),
      dispatch_lines: form.dispatchLines.map((l) => ({
        worker_name: l.workerName.trim(),
        days: toHalfNum(l.days),
        notes: l.notes,
      })),
      extra_support: form.extraSupport.map((l) => ({
        worker_name: l.workerName.trim(),
        days: toHalfNum(l.days),
        rate_minor: parseMoneyInput(l.rate),
        half_day_rate_minor: parseMoneyInput(l.halfRate),
        multiplier: parseFloat(l.multiplier) || 1,
      })),
      kt_lines: form.ktLines.map((l) => ({
        worker_name: l.workerName.trim(),
        days: toHalfNum(l.days),
        rate_minor: parseMoneyInput(l.rate),
        half_day_rate_minor: parseMoneyInput(l.halfRate),
      })),
      ot_lines: form.otLines.map((l) => ({
        worker_name: l.workerName.trim(),
        ot_type: l.otType,
        quantity: parseFloat(l.quantity) || 0,
        multiplier: parseFloat(l.multiplier) || 1,
        rate_minor: parseMoneyInput(l.rate),
        amount_minor: parseMoneyInput(l.amount),
      })),
    };
  }

  /** Preview needs no save — POST the live edit state for an exact export render. */
  function openSitePreview() {
    if (!res) return;
    const site = liveSitePayload();
    view.set({
      name: 'summary',
      clientId: res.project.client_id,
      month,
      projectId,
      live: site ? { sites: [site] } : undefined,
    });
  }

  /**
   * Export (§7.7): an export always reflects a saved state. Dirty + versioned
   * → the Save prompt (overwrite vs new version) first; dirty + unsaved → the
   * first save (v1) happens silently; clean → straight to the export view.
   */
  async function saveThenExport() {
    if (!form || !res || !editable) {
      openSitePreview();
      return;
    }
    if (dirty) {
      pendingExport = true;
      if (res.entry.current_version === 0) {
        await save(false, 'new');
        if (conflict) return;
        pendingExport = false;
        view.set({ name: 'summary', clientId: res.project.client_id, month, projectId });
        return;
      }
      showSavePrompt = true;
      return;
    }
    view.set({ name: 'summary', clientId: res.project.client_id, month, projectId });
  }
</script>

{#if loading || !form || !res}
  <p class="empty">Loading entry…</p>
{:else}
  {#if frozen}
    <div class="banner">🔒 {monthLabel(month)} is frozen — read-only archive. Save and editing are disabled.</div>
  {/if}

  <div class="card">
    <div class="row spread">
      <h2>{res.project.name} — {monthLabel(month)}</h2>
      <div class="row">
        {#if $presence.length > 0}
          <span class="chip presence" title="Currently editing this site/month">
            ✍ {$presence.join(', ')} {$presence.length === 1 ? 'is' : 'are'} editing
          </span>
        {/if}
        <span class="chip" class:stale={conflict !== null}>v{version}{conflict ? ' (newer exists)' : ''}</span>
        {#if res.entry.updated_at}
          <span class="empty saved-at">saved {fmtDateTime(res.entry.updated_at)}</span>
        {/if}
      </div>
    </div>

    <div class="row meta-row">
      <span class="chip">{billingLabel} billing</span>
      <span class="chip">{fmtMoney(res.entry.rate_minor, currency)} / {res.entry.billing_type === 'monthly' ? 'month' : 'day'}</span>
      <span class="chip" title="Internal only — never shown on exports">Daily equivalent {fmtMoney(dailyEq, currency)}</span>
      <span class="chip month-chip">{monthShort(month)}: {parseInt(form.workDays, 10) || 0} Work Days</span>
    </div>

    {#if dispatch}
      <table class="workers-preview">
        <thead>
          <tr><th>Worker</th><th class="num">Days</th><th>Notes</th><th class="num">Amount</th></tr>
        </thead>
        <tbody>
          {#each form.dispatchLines as l (l)}
            {#if l.workerName.trim() !== ''}
              <tr>
                <td>{l.workerName}</td>
                <td class="num">{toHalfNum(l.days)}</td>
                <td class="notes-cell">{l.notes}</td>
                <td class="num">{fmtMoney(Math.round(toHalfNum(l.days) * res.entry.rate_minor), currency)}</td>
              </tr>
            {/if}
          {/each}
          {#if form.dispatchLines.filter((l) => l.workerName.trim() !== '').length === 0}
            <tr><td colspan="4" class="empty">No dispatch days recorded for this month.</td></tr>
          {/if}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="3">Running total (incl. support, OT, additional costs)</td>
            <td class="num"><b>{fmtMoney(runningTotal, currency)}</b></td>
          </tr>
        </tfoot>
      </table>
    {:else}
      <table class="workers-preview">
        <thead>
          <tr><th>Worker</th><th>Role</th><th class="num">Days</th><th class="num">Leave</th><th class="num">PH</th><th class="num">Billable</th></tr>
        </thead>
        <tbody>
          {#each workerLines as w (w.name + w.role)}
            <tr>
              <td>{w.name}</td>
              <td>{w.role}</td>
              <td class="num">{w.days}</td>
              <td class="num">{w.role === 'FT' ? w.leave : ''}</td>
              <td class="num">{w.role === 'FT' ? w.ph : ''}</td>
              <td class="num">{fmtMoney(w.billable, currency)}</td>
            </tr>
          {/each}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="5">Running total (incl. support, OT, additional costs)</td>
            <td class="num"><b>{fmtMoney(runningTotal, currency)}</b></td>
          </tr>
        </tfoot>
      </table>
    {/if}

    {#if saveError}<div class="banner error">{saveError}</div>{/if}
    {#if hasEmptyBf}
      <div class="banner error">A backfill line has no name — complete or remove it before saving or exporting.</div>
    {/if}
    {#if hasEmptyDispatch}
      <div class="banner error">A dispatch line has no worker — complete or remove it before saving or exporting.</div>
    {/if}

    <form onsubmit={(e) => { e.preventDefault(); if (editable) onSaveButton(); }}>
      <fieldset disabled={!editable}>
        <div class="row top-fields">
          <label>Work Days
            <input class="num" inputmode="numeric" bind:value={form.workDays} placeholder={dailyProject ? '' : String(countWorkDays(month))} />
          </label>
          {#if !dispatch}
          <label>Public Holidays (paid to FT)
            <input
              class="num"
              class:cost-flag={(parseInt(form.publicHolidays, 10) || 0) > 0}
              inputmode="numeric"
              bind:value={form.publicHolidays}
            />
          </label>
          <label>FT Leave (unpaid)
            <input
              class="num"
              class:cost-flag={toHalfNum(form.ftLeave) > 0}
              inputmode="decimal"
              bind:value={form.ftLeave}
              oninput={onLeaveInput}
            />
          </label>
          <label>FT Days Worked
            <span class="row">
              <input
                class="num auto-cell"
                class:flash={flashFtd}
                class:blue={toHalfNum(form.ftDaysWorked) > 0}
                inputmode="decimal"
                bind:value={form.ftDaysWorked}
                placeholder={String(ftdSuggestion)}
              />
              <span class="empty note">auto</span>
            </span>
          </label>
          <label class="grow">FT worker
            <input bind:value={form.ftName} placeholder="Full-time worker name" />
          </label>
          <label class="days-label" title="The FT's trailing .5 day bills at this rate; empty = half the daily equivalent">FT half-day rate
            <input class="num" inputmode="decimal" bind:value={form.ftHalfRate} placeholder={dailyEq > 0 ? (defaultHalfDayRate(dailyEq) / 100).toFixed(2) : ''} />
          </label>
          <span
            class="chip ph-chip"
            class:cost-flag={(parseInt(form.publicHolidays, 10) || 0) > 0}
            title="FT Public Holidays always equal the month-level value"
          >FT PH: {form.publicHolidays || 0}</span>
          {/if}
        </div>

        {#if !dispatch}
        <h3>Backfill (BF) workers</h3>
        {#if bfs.length === 0}
          <p class="empty">No BF lines. Enter an FT Leave &gt; 0 to get one suggested, or add one manually.</p>
        {/if}
        {#each bfs as b, i}
          <div class="row line" class:incomplete={b.name.trim() === ''}>
            {#if b.other}
              <input class="grow" placeholder="Technician / replacement name" bind:value={b.name} />
              <button type="button" class="ghost mini" onclick={() => { b.other = false; if (b.name === '') b.name = ''; }}>Use list</button>
            {:else}
              <select class="grow" bind:value={b.name} onchange={() => selectBf(b)}>
                <option value="" disabled>Select BF…</option>
                {#each res!.projectWorkers.filter((w) => w.role === 'bf') as pb (pb.id)}
                  <option value={pb.name}>{pb.name}</option>
                {/each}
                {#if b.name !== '' && !res!.projectWorkers.some((w) => w.role === 'bf' && w.name === b.name)}
                  <option value={b.name}>{b.name} (this month only)</option>
                {/if}
                <option value="__other__">+ Other / New tech…</option>
              </select>
            {/if}
            <label class="days-label">Days
              <input
                class="num"
                class:auto-cell={i === 0}
                class:flash={i === 0 && flashBf}
                class:blue={i === 0 && toHalfNum(b.daysWorked) > 0}
                inputmode="decimal"
                bind:value={b.daysWorked}
                placeholder="0.5 steps"
                title={i === 0 ? 'Always re-syncs to FT Leave on every Leave edit' : undefined}
              />
            </label>
            <label class="days-label" title="The trailing .5 day bills at this rate; empty = half the daily equivalent">Half rate
              <input class="num" inputmode="decimal" bind:value={b.halfRate} placeholder={dailyEq > 0 ? (defaultHalfDayRate(dailyEq) / 100).toFixed(2) : ''} />
            </label>
            {#if toHalfNum(b.daysWorked) % 1 !== 0}
              <span class="empty note">Half day rate: {fmtMoney(parseMoneyInput(b.halfRate) || defaultHalfDayRate(dailyEq), currency)}</span>
            {/if}
            <button type="button" class="bin" title="Remove BF (adds its days back to Missed Coverage)" onclick={() => removeBf(i)}>🗑</button>
          </div>
        {/each}
        <div class="row">
          <button type="button" class="ghost" onclick={() => bfs.push({ name: '', daysWorked: '', halfRate: '', other: false })}>+ Add BF line</button>
        </div>

        <div class="row mc-row">
          <label>Missed Coverage
            <span class="row">
              <input
                class="num auto-cell"
                class:flash={flashMc}
                class:blue={toHalfNum(form.missedCoverage) === 0}
                class:red={toHalfNum(form.missedCoverage) > 0}
                inputmode="decimal"
                bind:value={form.missedCoverage}
                placeholder={String(mcSuggestion)}
              />
              <span class="empty note">auto</span>
            </span>
          </label>
          {#if toHalfNum(form.missedCoverage) > 0}<span class="mc-warn">{toHalfNum(form.missedCoverage)} day{toHalfNum(form.missedCoverage) === 1 ? '' : 's'} with nobody on site</span>{/if}
          {#if toHalfNum(form.missedCoverage) > 0}
            <label class="mc-show" title="Show the Missed Coverage line on exports">
              <input type="checkbox" bind:checked={form.showMissedCoverage} /> show on export
            </label>
          {/if}
        </div>
        {/if}

        {#if dispatch}
          <h3>Dispatch days</h3>
          <p class="note">
            On-request work only, billed per day at the site's daily rate. Add one line per worker with the number of days and an optional note
            (e.g. a ticket number). A month may have many days — or none at all.
          </p>
          {#if form.dispatchLines.length === 0}
            <p class="empty">No dispatch days yet. Add a line for each worker/day set.</p>
          {/if}
          {#each form.dispatchLines as l, i}
            <div class="row line" class:incomplete={l.workerName.trim() === ''}>
              {#if l.other}
                <input class="grow" placeholder="Worker name" bind:value={l.workerName} />
                <button type="button" class="ghost mini" onclick={() => (l.other = false)}>Use list</button>
              {:else}
                <select class="grow" bind:value={l.workerName} onchange={() => selectDispatchWorker(l)}>
                  <option value="" disabled>Select worker…</option>
                  {#each lineWorkerNames as n (n)}
                    <option value={n}>{n}</option>
                  {/each}
                  {#if l.workerName !== '' && !lineWorkerNames.includes(l.workerName)}
                    <option value={l.workerName}>{l.workerName} (this month only)</option>
                  {/if}
                  <option value="__other__">+ Other / New tech…</option>
                </select>
              {/if}
              <label class="days-label">Days
                <input class="num" inputmode="decimal" bind:value={l.days} placeholder="e.g. 3" />
              </label>
              <label class="grow">Notes
                <input bind:value={l.notes} placeholder="Ticket number / note (optional)" />
              </label>
              <span class="empty note">= {fmtMoney(Math.round(toHalfNum(l.days) * res!.entry.rate_minor), currency)}</span>
              <button type="button" class="bin" title="Remove line" onclick={() => form!.dispatchLines.splice(form!.dispatchLines.indexOf(l), 1)}>🗑</button>
            </div>
          {/each}
          <div class="row">
            <button type="button" class="ghost" onclick={addDispatch}>+ Add dispatch day</button>
          </div>
        {/if}

        <h3>Extra Support</h3>
        {#if form.extraSupport.length === 0}<p class="empty">None. FT and a BF working the same day is recorded here.</p>{/if}
        {#each form.extraSupport as l}
          <div class="row line">
            {#if l.other}
              <input class="grow" placeholder="Technician / replacement name" bind:value={l.workerName} />
              <button type="button" class="ghost mini" onclick={() => (l.other = false)}>Use list</button>
            {:else}
              <select class="grow" bind:value={l.workerName} onchange={() => selectSupport(l)}>
                <option value="" disabled>Select worker…</option>
                {#each lineWorkerNames as n (n)}
                  <option value={n}>{n}</option>
                {/each}
                {#if l.workerName !== '' && !lineWorkerNames.includes(l.workerName)}
                  <option value={l.workerName}>{l.workerName} (this month only)</option>
                {/if}
                <option value="__other__">+ Other / New tech…</option>
              </select>
            {/if}
            <label class="days-label">Days
              <input class="num" inputmode="decimal" bind:value={l.days} placeholder="0.5 steps" />
            </label>
            <label class="days-label" title="Quantity factor: the line bills days × rate × multiplier (1 = a plain line)">Multiplier
              <input class="num" inputmode="decimal" bind:value={l.multiplier} placeholder="1" />
            </label>
            <label class="days-label">Rate
              <input class="num" inputmode="decimal" bind:value={l.rate} />
            </label>
            <label class="days-label" title="The trailing .5 day bills at this rate; empty = half this line's rate">Half rate
              <input class="num" inputmode="decimal" bind:value={l.halfRate} />
            </label>
            {#if toHalfNum(l.days) % 1 !== 0}
              <span class="empty note">Half day rate: {fmtMoney(parseMoneyInput(l.halfRate) || defaultHalfDayRate(parseMoneyInput(l.rate)), currency)}</span>
            {/if}
            <span class="empty note">= {fmtMoney((Math.floor(toHalfNum(l.days)) * parseMoneyInput(l.rate) + Math.round((toHalfNum(l.days) % 1) * 2) * (parseMoneyInput(l.halfRate) || defaultHalfDayRate(parseMoneyInput(l.rate)))) * (parseFloat(l.multiplier) || 1), currency)}</span>
            <button type="button" class="bin" title="Remove line" onclick={() => form!.extraSupport.splice(form!.extraSupport.indexOf(l), 1)}>🗑</button>
          </div>
        {/each}
        <div class="row">
          <button type="button" class="ghost" onclick={addSupport}>+ Add Extra Support</button>
        </div>

        <h3>KT session</h3>
        {#if form.ktLines.length === 0}<p class="empty">None. Knowledge-transfer days are billed exactly like Extra Support.</p>{/if}
        {#each form.ktLines as l}
          <div class="row line">
            {#if l.other}
              <input class="grow" placeholder="Technician / replacement name" bind:value={l.workerName} />
              <button type="button" class="ghost mini" onclick={() => (l.other = false)}>Use list</button>
            {:else}
              <select class="grow" bind:value={l.workerName} onchange={() => selectSupport(l)}>
                <option value="" disabled>Select worker…</option>
                {#each lineWorkerNames as n (n)}
                  <option value={n}>{n}</option>
                {/each}
                {#if l.workerName !== '' && !lineWorkerNames.includes(l.workerName)}
                  <option value={l.workerName}>{l.workerName} (this month only)</option>
                {/if}
                <option value="__other__">+ Other / New tech…</option>
              </select>
            {/if}
            <label class="days-label">Days
              <input class="num" inputmode="decimal" bind:value={l.days} placeholder="0.5 steps" />
            </label>
            <label class="days-label">Rate
              <input class="num" inputmode="decimal" bind:value={l.rate} />
            </label>
            <label class="days-label" title="The trailing .5 day bills at this rate; empty = half this line's rate">Half rate
              <input class="num" inputmode="decimal" bind:value={l.halfRate} />
            </label>
            {#if toHalfNum(l.days) % 1 !== 0}
              <span class="empty note">Half day rate: {fmtMoney(parseMoneyInput(l.halfRate) || defaultHalfDayRate(parseMoneyInput(l.rate)), currency)}</span>
            {/if}
            <span class="empty note">= {fmtMoney(Math.floor(toHalfNum(l.days)) * parseMoneyInput(l.rate) + Math.round((toHalfNum(l.days) % 1) * 2) * (parseMoneyInput(l.halfRate) || defaultHalfDayRate(parseMoneyInput(l.rate))), currency)}</span>
            <button type="button" class="bin" title="Remove line" onclick={() => form!.ktLines.splice(form!.ktLines.indexOf(l), 1)}>🗑</button>
          </div>
        {/each}
        <div class="row">
          <button type="button" class="ghost" onclick={addKt}>+ Add KT session</button>
        </div>

        <h3>Overtime (OT)</h3>
        <p class="note">
          OT rate defaults to the site's daily equivalent for a Daily line and an eighth of it per hour for an Hourly line — type a value to
          override it. Multiplier is the OT rate factor: 1 = plain rate, 1.5 = time and a half, 2 = double time. The amount defaults to OT rate
          × quantity × multiplier (an Hourly line over 4 h bills one full day) and keeps following those inputs — half an hour re-prices to
          half the hourly rate, including on a saved month — until you type an amount of your own, which then stays put (blue = auto).
        </p>
        {#if form.otLines.length === 0}<p class="empty">None.</p>{/if}          {#each form.otLines as l}
          <div class="row line">
            {#if l.other}
              <input class="grow" placeholder="Technician / replacement name" bind:value={l.workerName} />
              <button type="button" class="ghost mini" onclick={() => (l.other = false)}>Use list</button>
            {:else}
              <select class="grow" bind:value={l.workerName} onchange={() => selectOtWorker(l)}>
                <option value="" disabled>Select worker…</option>
                {#each lineWorkerNames as n (n)}
                  <option value={n}>{n}</option>
                {/each}
                {#if l.workerName !== '' && !lineWorkerNames.includes(l.workerName)}
                  <option value={l.workerName}>{l.workerName} (this month only)</option>
                {/if}
                <option value="__other__">+ Other / New tech…</option>
              </select>
            {/if}
            <select bind:value={l.otType} onchange={() => otRecalc(l)}>
              <option value="daily">Daily</option>
              <option value="hourly">Hourly</option>
            </select>
            <label class="days-label">{l.otType === 'daily' ? 'Days' : 'Hours'}
              <input class="num" inputmode="decimal" bind:value={l.quantity} oninput={() => otRecalc(l)} />
            </label>
            <label
              class="days-label"
              title="OT rate per day (Daily) or per hour (Hourly). Empty = the site's daily equivalent, or an eighth of it per hour"
            >OT rate
              <input
                class="num"
                inputmode="decimal"
                bind:value={l.rate}
                oninput={() => otRecalc(l)}
                placeholder={dailyEq > 0 ? (otDefaultRateMinor(l.otType, dailyEq) / 100).toFixed(2) : ''}
              />
            </label>
            <label class="days-label" title="OT rate factor — 1.5 = time and a half">Multiplier
              <input class="num" inputmode="decimal" bind:value={l.multiplier} oninput={() => otRecalc(l)} />
            </label>
            <label class="days-label">Amount
              <input
                class="num auto-cell"
                class:blue={!l.amountTouched && l.amount !== ''}
                inputmode="decimal"
                bind:value={l.amount}
                oninput={() => (l.amountTouched = true)}
                title="Auto while it follows OT rate × quantity × multiplier — type your own amount to pin it"
              />
            </label>
            {#if l.otType === 'hourly' && (parseFloat(l.quantity) || 0) > 4 && !l.amountTouched}
              <span class="chip" title="More than 4 hours defaults to one full day">= 1 day</span>
            {/if}
            <button type="button" class="bin" title="Remove line" onclick={() => form!.otLines.splice(form!.otLines.indexOf(l), 1)}>🗑</button>
          </div>
        {/each}
        <div class="row">
          <button type="button" class="ghost" onclick={addOt}>+ Add Overtime</button>
        </div>

        <h3>Additional Costs</h3>
        <p class="note">
          Site-level extras billed on top of the day work — transport, materials, a permit. One line per cost: its unit price
          (per day, per van, per permit…) and how many units (4 days, 2 vans). Amount = unit price × qty; empty or 0 qty bills one unit.
        </p>
        {#if form.additionalCosts.length === 0}<p class="empty">None.</p>{/if}
        {#each form.additionalCosts as c, i}
          <div class="row line">
            <label class="grow">Description
              <input bind:value={c.label} placeholder="e.g. Transport" />
            </label>
            <label class="days-label" title="Price of one unit — per day, per van, per permit…">Unit price
              <input class="num" inputmode="decimal" bind:value={c.unit} placeholder="0.00" />
            </label>
            <label class="days-label" title="How many units — 4 × 40.00 bills 160.00; empty or 0 bills one">Qty
              <input class="num" inputmode="decimal" bind:value={c.qty} placeholder="1" />
            </label>
            {#if parseMoneyInput(c.unit) > 0}
              <span class="empty note">= {fmtMoney(parseMoneyInput(c.unit) * (parseFloat(c.qty) || 1), currency)}</span>
            {/if}
            <button type="button" class="bin" title="Remove line" onclick={() => form!.additionalCosts.splice(i, 1)}>🗑</button>
          </div>
        {/each}
        <div class="row">
          <button type="button" class="ghost" onclick={addCost}>+ Add additional cost</button>
        </div>

        <div class="row top-fields">
          <label class="grow">Notes<textarea rows="2" bind:value={form.notes}></textarea></label>
        </div>
      </fieldset>

      {#if showSavePrompt}
        <div class="banner save-prompt">
          This month already has saved versions (current: v{version}). How should these edits be stored?
          <div class="row" style="margin-top:0.5rem">
            <button type="button" onclick={() => savePromptChoose('overwrite')}>Save (update v{version})</button>
            <button type="button" class="ghost" onclick={() => savePromptChoose('new')}>Save as New Version (v{version + 1})</button>
            <button type="button" class="ghost" onclick={() => { showSavePrompt = false; pendingExport = false; }}>Cancel</button>
          </div>
        </div>
      {/if}

      {#if conflict}
        <div class="banner conflict">
          ⚠ Someone saved version {conflict.currentVersion} while you were editing (you are on v{version}).
          <div class="row" style="margin-top:0.5rem">
            <button type="button" onclick={reloadLatest}>Reload their version (discard my edits)</button>
            <button type="button" class="ghost" onclick={() => save(true)}>Save anyway (overwrite as v{conflict.currentVersion + 1})</button>
          </div>
        </div>
      {/if}

      {#if isAdmin && !frozen}
        <div class="row actions">
          <button type="submit" disabled={saving || hasEmptyBf || hasEmptyDispatch}>
            {saving ? 'Saving…' : version === 0 ? 'Save (creates v1)' : 'Save…'}
          </button>
          <button
            type="button"
            class="ghost"
            disabled={hasEmptyBf || hasEmptyDispatch}
            title={hasEmptyBf || hasEmptyDispatch ? 'Complete every named line first' : 'Read-only preview of the last saved data'}
            onclick={openSitePreview}
          >
            Preview
          </button>
          <button
            type="button"
            class="ghost"
            disabled={hasEmptyBf || hasEmptyDispatch}
            title={hasEmptyBf || hasEmptyDispatch ? 'Complete every named line first' : dirty ? 'Saves the current edits first, then opens the export view' : 'Opens the printable export view'}
            onclick={saveThenExport}
          >
            {dirty ? 'Save & Export' : 'Export'}
          </button>
          <button type="button" class="ghost" onclick={toggleVersions}>
            {showVersions ? 'Hide history' : `History (${versions.length || '…'})`}
          </button>
        </div>
      {/if}
    </form>

    {#if showVersions}
      <div class="versions">
        <h3>Version history</h3>
        {#if versions.length === 0}<p class="empty">No versions yet.</p>{/if}
        <ul>
          {#each versions as v (v.id)}
            <li>
              <span class="chip">v{v.version}</span>
              {fmtDateTime(v.createdAt)} · {v.createdBy ?? '—'}
              {#if v.archived}<span class="chip arch">archived</span>{/if}
              <span class="row vbtns">
                <button class="ghost mini" onclick={() => viewVersion(v)}>View</button>
                {#if isAdmin && !v.archived}
                  <button class="ghost mini" onclick={() => archiveVersion(v)}>Archive</button>
                {/if}
              </span>
            </li>
          {/each}
        </ul>
        {#if loadingVersion}<p class="empty">Loading version…</p>{/if}
        {#if viewing}
          <div class="snapshot">
            <h4>Snapshot v{viewing.version} (read-only)</h4>
            <p class="empty">Work Days {viewing.snapshot.work_days} · PH {viewing.snapshot.public_holidays} · Leave {viewing.snapshot.ft_leave} · FT Days {viewing.snapshot.ft_days_worked} · FT {viewing.snapshot.ft_name || '—'} · Missed {viewing.snapshot.missed_coverage}</p>
            {#each viewing.snapshot.bfs as b}
              <p>BF: {b.name || '(unnamed)'} — {b.days_worked} days</p>
            {/each}
            {#each viewing.snapshot.dispatch_lines ?? [] as l}
              <p>Dispatch: {l.worker_name || '(unnamed)'} — {l.days} day{l.days === 1 ? '' : 's'}{l.notes ? ` · ${l.notes}` : ''}</p>
            {/each}
            {#each viewing.snapshot.extra_support as l}
              <p>Support: {l.worker_name || '(unnamed)'} — {l.days} d × {fmtMoney(l.rate_minor, currency)}</p>
            {/each}
            {#each viewing.snapshot.kt_lines ?? [] as l}
              <p>KT session: {l.worker_name || '(unnamed)'} — {l.days} d × {fmtMoney(l.rate_minor, currency)}</p>
            {/each}
            {#each viewing.snapshot.ot_lines as l}
              <p>
                OT: {l.worker_name || '(unnamed)'} — {l.ot_type} {l.quantity} × {l.multiplier}{l.rate_minor > 0
                  ? ` @ ${fmtMoney(l.rate_minor, currency)}`
                  : ''} = {fmtMoney(l.amount_minor, currency)}
              </p>
            {/each}
            {#each viewing.snapshot.additional_costs ?? [] as l}
              {@const c = snapshotCost(l)}
              <p>
                Additional cost: {l.label || '(no description)'} — {fmtMoney(c.unit, currency)} × {c.qty}
                = {fmtMoney(c.amount, currency)}
              </p>
            {/each}
            {#if (viewing.snapshot.extra_costs_minor ?? 0) > 0}
              <p>Additional cost (pre-0010 single amount): {fmtMoney(viewing.snapshot.extra_costs_minor ?? 0, currency)}</p>
            {/if}
            {#if viewing.snapshot.notes}<p>Notes: {viewing.snapshot.notes}</p>{/if}
          </div>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  fieldset {
    border: none;
    padding: 0;
    margin: 0;
  }
  fieldset:disabled {
    opacity: 0.65;
  }
  h3 {
    margin: 1rem 0 0.35rem;
    font-size: 0.9rem;
    color: var(--green-900);
    border-bottom: 1px solid var(--border);
    padding-bottom: 0.15rem;
  }
  .meta-row { margin-bottom: 0.6rem; }
  .top-fields {
    align-items: flex-end;
    margin: 0.5rem 0;
  }
  .line {
    margin: 0.3rem 0;
    padding: 0.3rem 0.4rem;
    border-radius: 6px;
  }
  .line.incomplete {
    background: var(--danger-bg);
    outline: 1px solid var(--danger);
  }
  .days-label {
    flex-direction: row;
    align-items: center;
    gap: 0.35rem;
  }
  .mc-row { margin: 0.6rem 0; align-items: center; }
  .note { font-size: 0.78rem; }
  .mini { padding: 0.15rem 0.45rem; font-size: 0.78rem; }
  .ph-chip { white-space: nowrap; }
  .presence {
    background: var(--green-300);
  }
  .stale {
    background: var(--danger-bg);
    border-color: var(--danger);
    color: var(--danger);
  }
  .saved-at { font-size: 0.78rem; }
  .notes-cell {
    color: var(--ink-soft);
    font-style: italic;
  }
  .actions { margin-top: 0.9rem; }
  .conflict {
    margin-top: 0.7rem;
  }
  .versions {
    margin-top: 1rem;
    border-top: 1px dashed var(--border);
    padding-top: 0.6rem;
  }
  .versions ul {
    list-style: none;
    padding: 0;
    margin: 0.3rem 0;
  }
  .versions li {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.25rem 0;
    flex-wrap: wrap;
  }
  .vbtns { margin-left: auto; }
  .chip.arch {
    background: var(--green-300);
  }
  .snapshot {
    background: var(--cream-100);
    border: 1px solid var(--green-300);
    border-radius: var(--radius);
    padding: 0.6rem 0.8rem;
    margin-top: 0.5rem;
    font-size: 0.86rem;
  }
  .snapshot h4 { margin: 0 0 0.3rem; }
  .snapshot p { margin: 0.15rem 0; }
  .month-chip {
    background: var(--green-300);
    font-weight: 600;
  }
  .workers-preview {
    width: 100%;
    margin: 0.4rem 0 0.6rem;
    font-size: 0.86rem;
  }
  .workers-preview th {
    text-align: left;
    font-size: 0.76rem;
    color: var(--ink-soft);
    border-bottom: 1px solid var(--green-300);
    padding: 0.15rem 0.35rem;
  }
  .workers-preview td {
    padding: 0.18rem 0.35rem;
    border-bottom: 1px solid var(--border);
  }
  .workers-preview tfoot td {
    border-bottom: none;
    font-size: 0.82rem;
    color: var(--ink-soft);
  }
  /* Auto-calculated cells: always blue while carrying an auto value
     (> 0); flash marks the moment a recompute landed. Missed Coverage
     turns red whenever it is > 0 — days nobody was on site. */
  .auto-cell {
    transition: background-color 0.6s ease, border-color 0.6s ease;
  }
  .auto-cell.flash {
    background: var(--cream-100);
    border-color: var(--green-900);
  }
  .auto-cell.blue {
    background: #eaf2fb;
    border-color: #7ba7d9;
    color: #1c4e89;
    font-weight: 600;
  }
  .auto-cell.red {
    background: var(--danger-bg);
    border-color: var(--danger);
    color: var(--danger);
    font-weight: 600;
  }
  .mc-warn {
    color: var(--danger);
    font-size: 0.8rem;
    font-style: italic;
  }
  /* PH > 0 and unpaid Leave > 0 are cost signals in the dashboard form only
     (red edge, same treatment as Extra Costs). Exports render PH as a normal
     workers-table column — the flag never leaves this screen. */
  .cost-flag {
    border-color: var(--danger);
    background: var(--danger-bg);
    color: var(--danger);
    font-weight: 600;
  }
  .ph-chip.cost-flag {
    color: var(--danger);
  }
  /* §3 export toggle: subtle on purpose — small, muted, sits after the warning */
  .mc-show {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font-size: 0.75rem;
    color: var(--muted, #6b7280);
    font-style: italic;
    cursor: pointer;
    user-select: none;
  }
  .mc-show input {
    accent-color: var(--green-600, #79ae6f);
    margin: 0;
  }
</style>
