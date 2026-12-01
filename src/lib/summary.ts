/**
 * The Client Summary computation (spec §6): one compact read-only block per
 * site that has data for the month, plus the client Grand Total. The result
 * feeds the Summary view, the PDF print layout and the CSV alike, so the
 * numbers can never disagree between surfaces.
 *
 * Export-facing rules enforced here:
 *  - a site appears only when it has data for the month;
 *  - Missed Coverage is reported only when > 0;
 *  - BF rows appear only when the name is filled (export is blocked otherwise
 *    anyway — this is belt and braces);
 *  - no daily equivalent, formulas or per-page totals ever exist here.
 */
import type {
  AdditionalCostRow,
  ClientRow,
  MonthlyEntryRow,
  OtLineRow,
  ProjectRow,
  ExtraSupportRow,
  EntryBfRow,
  DispatchLineRow,
  KtLineRow,
} from '../types';
import {
  computeWorkerShares,
  clientBillingTotal,
  defaultHalfDayRate,
  dailyEquivalent,
  otApplicableRate,
  supportMultiplier,
} from './calc';

export interface SummaryWorker {
  name: string;
  role: 'FT' | 'BF';
  daysWorked: number;
  leave: number | null; // FT only
  ph: number | null; // FT only
  billable: number;
}

export interface SummaryExtraLine {
  workerName: string;
  days: number;
  /** §2.5 quantity factor (1 = plain line); KT session lines are always 1. */
  multiplier: number;
  /** The line's own day rate — exports show it when it differs from the site's daily equivalent. */
  rateMinor: number;
  amount: number;
}

export interface SummaryOtLine {
  workerName: string;
  type: 'Daily' | 'Hourly';
  /** §2.4 the per-unit rate billed (per day when Daily, per hour when Hourly) — the line's own, or the site default. */
  rateMinor: number;
  quantity: number;
  /** §2.4 the OT rate factor (1 = plain rate, 1.5 = time and a half). */
  multiplier: number;
  amount: number;
}

/** One dispatch line: worker + days + optional note (ticket number), + amount. */
export interface SummaryDispatchLine {
  workerName: string;
  days: number;
  notes: string | null; // null → omit the note cell
  amount: number;
}

/**
 * One Additional Costs line: its description (may be blank), the unit price and
 * quantity it was billed at, and the amount (unit × qty).
 */
export interface SummaryCostLine {
  label: string;
  /** §2.5 price of one unit — €40 per day, per van, per permit… */
  unit: number;
  /** §2.5 units billed (1 = a plain line). */
  qty: number;
  amount: number;
}

export interface SummarySite {
  project: ProjectRow;
  entry: MonthlyEntryRow;
  billingType: 'Monthly' | 'Daily' | 'Dispatch';
  rateMinor: number;
  workDays: number;
  publicHolidays: number;
  missedCoverage: number | null; // null → hide (0, or export toggle off)
  workers: SummaryWorker[];
  dispatchLines: SummaryDispatchLine[]; // [] → not a dispatch site (or no lines)
  extraSupport: SummaryExtraLine[]; // [] → omit section
  /** KT session lines — same shape as Extra Support, its own export section. */
  ktLines: SummaryExtraLine[]; // [] → omit section
  otLines: SummaryOtLine[]; // [] → omit section
  additionalCosts: SummaryCostLine[]; // [] → omit section
  notes: string | null; // null → omit
  siteTotal: number;
  /** true → computed from unsaved dashboard edits (Preview), not stored rows. */
  live?: boolean;
}

export interface ClientSummary {
  client: ClientRow;
  month: string;
  sites: SummarySite[];
  grandTotal: number;
  /** true → the whole summary reflects unsaved dashboard edits (Preview). */
  live?: boolean;
}

export function buildClientSummary(
  client: ClientRow,
  month: string,
  rows: {
    project: ProjectRow;
    entry: MonthlyEntryRow;
    bfs: EntryBfRow[];
    extraSupport: ExtraSupportRow[];
    otLines: OtLineRow[];
    dispatchLines: DispatchLineRow[];
    /** KT session lines; optional so existing callers need not pass one. */
    ktLines?: KtLineRow[];
    /** Additional Costs lines; optional so existing callers need not pass one. */
    additionalCosts?: AdditionalCostRow[];
  }[],
  opts?: { live?: boolean },
): ClientSummary {
  const sites: SummarySite[] = rows.map(({ project, entry, bfs, extraSupport, otLines, dispatchLines, ktLines, additionalCosts }) => {
    const kt = ktLines ?? [];
    const costs = additionalCosts ?? [];
    // §5.4: one reconciled computation feeds the worker table so FT + BF
    // billables sum EXACTLY to the billed day-pool total — no phantom cents.
    const shares = computeWorkerShares(entry, bfs);
    let bfIdx = 0;
    const workers: SummaryWorker[] = [];
    if (entry.ft_name !== '') {
      workers.push({
        name: entry.ft_name,
        role: 'FT',
        daysWorked: entry.ft_days_worked,
        leave: entry.ft_leave,
        ph: entry.public_holidays,
        billable: shares.ft,
      });
    }
    for (const bf of bfs) {
      if (bf.name === '') continue; // never surface unnamed BF rows
      workers.push({
        name: bf.name,
        role: 'BF',
        daysWorked: bf.days_worked,
        leave: null,
        ph: null,
        billable: shares.bfs[bfIdx++] ?? 0,
      });
    }

    const siteTotal = clientBillingTotal(entry, extraSupport, otLines, bfs, dispatchLines, kt, costs);
    // The site's daily equivalent — what an OT line bills at when it carries no rate.
    const dailyEq = dailyEquivalent(entry.billing_type, entry.rate_minor, entry.work_days);

    return {
      project,
      entry,
      billingType: entry.billing_type === 'monthly' ? 'Monthly' : entry.billing_type === 'daily' ? 'Daily' : 'Dispatch',
      rateMinor: entry.rate_minor,
      workDays: entry.work_days,
      publicHolidays: entry.public_holidays,
      // §3: shown only when > 0 AND the month's export toggle is on (default off).
      missedCoverage:
        entry.missed_coverage > 0 && entry.show_missed_coverage === 1 ? entry.missed_coverage : null,
      workers,
      // Dispatch is the only type that carries dispatch lines; an unnamed line
      // is skipped here (save/export are blocked on it anyway — belt and braces).
      dispatchLines: dispatchLines
        .filter((l) => l.worker_name !== '')
        .map((l) => ({
          workerName: l.worker_name,
          days: l.days,
          notes: l.notes.trim() !== '' ? l.notes.trim() : null,
          amount: Math.round(l.days * entry.rate_minor),
        })),
      extraSupport: extraSupport.map((l) => ({
        workerName: l.worker_name,
        days: l.days,
        multiplier: supportMultiplier(l.multiplier),
        rateMinor: l.rate_minor,
        amount: supportAmount(l.days, l.rate_minor, l.half_day_rate_minor, l.multiplier),
      })),
      ktLines: kt.map((l) => ({
        workerName: l.worker_name,
        days: l.days,
        multiplier: 1, // KT session lines carry no multiplier (§2.5)
        rateMinor: l.rate_minor,
        amount: supportAmount(l.days, l.rate_minor, l.half_day_rate_minor),
      })),
      otLines: otLines.map((l) => ({
        workerName: l.worker_name,
        type: l.ot_type === 'hourly' ? 'Hourly' : 'Daily',
        // §2.4: the rate the line was actually billed at, never a blank cell.
        rateMinor: otApplicableRate(l.ot_type, l.rate_minor, dailyEq),
        quantity: l.quantity,
        multiplier: l.multiplier,
        amount: l.amount_minor,
      })),
      // One row per Additional Costs line; a zero/blank line is never billed.
      // §2.5/§3: unit price × qty (4 days at €40 = 160) — a cost is never per-day work.
      additionalCosts: costs
        .filter((l) => l.unit_minor > 0)
        .map((l) => {
          const qty = supportMultiplier(l.qty);
          return { label: l.label.trim(), unit: l.unit_minor, qty, amount: Math.round(l.unit_minor * qty) };
        }),
      notes: entry.notes.trim() !== '' ? entry.notes.trim() : null,
      siteTotal,
      live: opts?.live,
    };
  });

  const grandTotal = sites.reduce((s, site) => s + site.siteTotal, 0);
  return { client, month, sites, grandTotal, live: opts?.live };
}

/**
 * §3 half-day support: whole days at the rate; the trailing .5 costs the Half
 * Day Rate. §2.5 then scales the whole line by its multiplier (1 = plain).
 */
function supportAmount(days: number, rateMinor: number, halfRateMinor: number, multiplier?: number): number {
  const whole = Math.floor(days);
  const half = Math.round((days - whole) * 2); // 0 or 1
  const hr = halfRateMinor > 0 ? halfRateMinor : defaultHalfDayRate(rateMinor);
  const base = half === 0 ? Math.round(whole * rateMinor) : Math.round(whole * rateMinor + hr);
  return Math.round(base * supportMultiplier(multiplier));
}

/** Half Day Rate shown next to a line when > 0 (§3). Internal — never exported. */
export { defaultHalfDayRate, dailyEquivalent };
