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
  ClientRow,
  MonthlyEntryRow,
  OtLineRow,
  ProjectRow,
  ExtraSupportRow,
  EntryBfRow,
  DispatchLineRow,
  KtLineRow,
} from '../types';
import { computeWorkerShares, clientBillingTotal, defaultHalfDayRate, dailyEquivalent } from './calc';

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
  amount: number;
}

export interface SummaryOtLine {
  workerName: string;
  type: 'Daily' | 'Hourly';
  quantity: number;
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
  extraCosts: number | null; // null → hide (0)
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
  }[],
  opts?: { live?: boolean },
): ClientSummary {
  const sites: SummarySite[] = rows.map(({ project, entry, bfs, extraSupport, otLines, dispatchLines, ktLines }) => {
    const kt = ktLines ?? [];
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

    const siteTotal = clientBillingTotal(entry, extraSupport, otLines, bfs, dispatchLines, kt);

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
        amount: supportAmount(l.days, l.rate_minor, l.half_day_rate_minor),
      })),
      ktLines: kt.map((l) => ({
        workerName: l.worker_name,
        days: l.days,
        amount: supportAmount(l.days, l.rate_minor, l.half_day_rate_minor),
      })),
      otLines: otLines.map((l) => ({
        workerName: l.worker_name,
        type: l.ot_type === 'hourly' ? 'Hourly' : 'Daily',
        quantity: l.quantity,
        multiplier: l.multiplier,
        amount: l.amount_minor,
      })),
      extraCosts: entry.extra_costs_minor > 0 ? entry.extra_costs_minor : null,
      notes: entry.notes.trim() !== '' ? entry.notes.trim() : null,
      siteTotal,
      live: opts?.live,
    };
  });

  const grandTotal = sites.reduce((s, site) => s + site.siteTotal, 0);
  return { client, month, sites, grandTotal, live: opts?.live };
}

/** §3 half-day support: whole days at the rate; the trailing .5 costs the Half Day Rate. */
function supportAmount(days: number, rateMinor: number, halfRateMinor: number): number {
  const whole = Math.floor(days);
  const half = Math.round((days - whole) * 2); // 0 or 1
  if (half === 0) return Math.round(whole * rateMinor);
  const hr = halfRateMinor > 0 ? halfRateMinor : defaultHalfDayRate(rateMinor);
  return Math.round(whole * rateMinor + hr);
}

/** Half Day Rate shown next to a line when > 0 (§3). Internal — never exported. */
export { defaultHalfDayRate, dailyEquivalent };
