/**
 * Frontend mirror of the server-side defaults (spec §2.4): suggestions only —
 * every field stays fully editable. Numeric fields are held as strings so the
 * inputs can stay type="text" + inputmode="numeric" (manual typing only).
 */
import type { EntryResponse } from '../../src/lib/api';
import { countWorkDays } from '../../src/lib/workdays';
import { otAmountIsAuto } from '../../src/lib/calc';

export interface EntryFormState {
  workDays: string;
  publicHolidays: string;
  missedCoverage: string;
  ftDaysWorked: string;
  ftLeave: string;
  ftName: string;
  /** §3: Half Day Rate for the FT line; 0/empty = half the daily equivalent. */
  ftHalfRate: string;
  /** §3: when Missed Coverage > 0, tick to show the line on exports (default off). */
  showMissedCoverage: boolean;
  /** Additional Costs lines: description + unit price (major units) + §2.5 qty. */
  additionalCosts: { label: string; unit: string; qty: string }[];
  notes: string;
  bfs: { name: string; daysWorked: string; halfRate: string }[];
  /** Dispatch sites only: worker + days + a per-line note (e.g. a ticket number). */
  dispatchLines: { workerName: string; other: boolean; days: string; notes: string }[];
  /** §2.5 multiplier: days × rate × multiplier; '1' is the plain line. */
  extraSupport: { workerName: string; other: boolean; days: string; rate: string; halfRate: string; multiplier: string }[];
  /** KT session lines: same shape and rules as Extra Support, own section. */
  ktLines: { workerName: string; other: boolean; days: string; rate: string; halfRate: string }[];
  otLines: {
    workerName: string;
    /** true → free-text mode (picked "+ Other / New tech…" from the dropdown). */
    other: boolean;
    otType: 'daily' | 'hourly';
    quantity: string;
    multiplier: string;
    /** §2.4 per-unit OT rate (major units); empty = the site default. */
    rate: string;
    amount: string;
    /** Once the user types an amount, the OT defaulting stops touching it. */
    amountTouched: boolean;
  }[];
}

const s = (n: number) => (n === 0 ? '' : String(n));

/** Build the editable form state from a server EntryResponse. */
export function toFormState(res: EntryResponse): EntryFormState {
  const e = res.entry;
  const dailyEq = res.dailyEquivalentMinor;
  return {
    workDays: s(e.work_days),
    publicHolidays: s(e.public_holidays),
    missedCoverage: e.missed_coverage === 0 ? '' : s(e.missed_coverage),
    ftDaysWorked: s(e.ft_days_worked),
    ftLeave: s(e.ft_leave),
    ftName: e.ft_name,
    ftHalfRate: e.ft_half_day_rate_minor === 0 ? '' : (e.ft_half_day_rate_minor / 100).toFixed(2),
    showMissedCoverage: e.show_missed_coverage === 1,
    additionalCosts: res.additionalCosts.map((l) => ({
      label: l.label,
      unit: l.unit_minor === 0 ? '' : (l.unit_minor / 100).toFixed(2),
      qty: String(l.qty ?? 1),
    })),
    notes: e.notes,
    bfs: res.bfs.map((b) => ({
      name: b.name,
      daysWorked: s(b.days_worked),
      halfRate: b.half_day_rate_minor === 0 ? '' : (b.half_day_rate_minor / 100).toFixed(2),
    })),
    dispatchLines: res.dispatchLines.map((l) => ({
      workerName: l.worker_name,
      other: false,
      days: s(l.days),
      notes: l.notes,
    })),
    extraSupport: res.extraSupport.map((l) => ({
      workerName: l.worker_name,
      other: false,
      days: s(l.days),
      rate: l.rate_minor === 0 ? '' : (l.rate_minor / 100).toFixed(2),
      halfRate: l.half_day_rate_minor === 0 ? '' : (l.half_day_rate_minor / 100).toFixed(2),
      multiplier: String(l.multiplier ?? 1),
    })),
    ktLines: res.ktLines.map((l) => ({
      workerName: l.worker_name,
      other: false,
      days: s(l.days),
      rate: l.rate_minor === 0 ? '' : (l.rate_minor / 100).toFixed(2),
      halfRate: l.half_day_rate_minor === 0 ? '' : (l.half_day_rate_minor / 100).toFixed(2),
    })),
    otLines: res.otLines.map((l) => ({
      workerName: l.worker_name,
      other: false,
      otType: l.ot_type,
      quantity: l.quantity === 0 ? '' : String(l.quantity),
      multiplier: l.multiplier === 0 ? '' : String(l.multiplier),
      rate: l.rate_minor === 0 ? '' : (l.rate_minor / 100).toFixed(2),
      amount: l.amount_minor === 0 ? '' : (l.amount_minor / 100).toFixed(2),
      // A stored amount that IS the default formula's output stays live, so
      // editing Hours/rate/multiplier re-defaults it (e.g. 0.5 h → half the
      // hourly rate). A hand-typed figure is pinned and never overwritten.
      amountTouched: !otAmountIsAuto(l.amount_minor, l.ot_type, l.quantity, l.multiplier, l.rate_minor, dailyEq),
    })),
  };
}

/** Fresh month: compute suggestions from zeroed counters + workday count. */
export function freshDefaults(res: EntryResponse): Partial<EntryFormState> {
  const workDays = countWorkDays(res.entry.month);
  // A dispatch site has no full-time worker, so no FT name / FT-days default.
  if (res.entry.billing_type === 'dispatch') {
    return { workDays: String(workDays), ftDaysWorked: '', ftName: '' };
  }
  // A Daily site bills only the days actually worked, so a new month starts at
  // zero — never at the calendar's full month (that is a Monthly contract).
  if (res.entry.billing_type === 'daily') {
    return { workDays: '0', ftDaysWorked: '0', ftName: res.workerNames.main || res.entry.ft_name };
  }
  return {
    workDays: String(workDays),
    ftDaysWorked: String(workDays),
    ftName: res.workerNames.main || res.entry.ft_name,
  };
}

/**
 * Missed Coverage suggestion = days nobody was on site:
 * Work Days − PH − FT Days Worked − Σ(BF days), clamped at 0.
 * FT leave is NOT subtracted separately — a covered leave day is a BF day,
 * an uncovered one is exactly Missed Coverage.
 */
export function missedCoverageSuggestion(f: EntryFormState): number {
  const wd = parseInt(f.workDays, 10) || 0;
  const ph = parseInt(f.publicHolidays, 10) || 0;
  const ftDays = toHalfNum(f.ftDaysWorked);
  const bfDays = f.bfs.reduce((sum, b) => sum + toHalfNum(b.daysWorked), 0);
  return Math.max(0, wd - ph - ftDays - bfDays);
}

/** §3: parse a Days input, clamped to the nearest 0.5 step. */
export function toHalfNum(v: string): number {
  const n = parseFloat(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 2) / 2;
}

/** Display a days value without a trailing .0 */
export const showDays = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** FT Days Worked suggestion = WorkDays − PH − Leave. */
export function ftDaysSuggestion(f: EntryFormState): number {
  const wd = parseInt(f.workDays, 10) || 0;
  const ph = parseInt(f.publicHolidays, 10) || 0;
  const leave = toHalfNum(f.ftLeave);
  return wd - ph - leave;
}

/**
 * OT line defaulting lives in the shared calc engine so the dashboard, the
 * summary and the tests use one formula:
 *   - `otDefaultRateMinor` → the rate shown as the OT rate box's placeholder
 *   - `otAmount`           → the auto-amount (0 rate = "use the site default")
 *   - `otAmountIsAuto`     → whether a stored figure is still the default one
 * A typed amount always wins (`amountTouched`); the old rule "hourly > 4 h =
 * one full day" is kept inside `otAmount`.
 */
export { otAmount, otDefaultRateMinor } from '../../src/lib/calc';
