/**
 * Save-time validation (spec §2.5, §7): every BF line must carry a non-empty
 * name before a monthly entry can be saved or exported. Also normalises the
 * numeric payload so the API always stores clean integers (money stays in
 * minor units; day counts are non-negative integers).
 */
import type { EntryBfRow, ExtraSupportRow, OtLineRow, OtType } from '../types';

export interface EntryPayload {
  work_days: number;
  public_holidays: number;
  missed_coverage: number;
  ft_days_worked: number;
  ft_leave: number;
  ft_name: string;
  /** §3 half-day support: 0 = half of the daily equivalent; > 0 overrides. */
  ft_half_day_rate_minor: number;
  /** §3 export toggle: show the Missed Coverage line on exports when > 0 (default off). */
  show_missed_coverage: boolean;
  /** Additional Costs: description + unit price + §2.5 qty (default 1) — the line bills unit × qty. */
  additional_costs: { label: string; unit_minor: number; qty: number }[];
  notes: string;
  bfs: { name: string; days_worked: number; half_day_rate_minor: number }[];
  /** Dispatch sites only: worker + days + a per-line note (e.g. a ticket number). */
  dispatch_lines: { worker_name: string; days: number; notes: string }[];
  /** §2.5 multiplier: days × rate × multiplier, defaulted to 1 when blank. */
  extra_support: { worker_name: string; days: number; rate_minor: number; multiplier: number; half_day_rate_minor: number }[];
  /** KT session lines — same shape and rules as Extra Support, kept separate. */
  kt_lines: { worker_name: string; days: number; rate_minor: number; half_day_rate_minor: number }[];
  ot_lines: {
    worker_name: string;
    ot_type: OtType;
    quantity: number;
    multiplier: number;
    /** §2.4 per-unit OT rate; 0 = the site default (daily equivalent, or its 1/8 share per hour). */
    rate_minor: number;
    amount_minor: number;
  }[];
}

/** Non-negative int; anything malformed becomes 0. */
export function toInt(v: unknown): number {
  const n = typeof v === 'number' ? Math.round(v) : parseInt(String(v ?? ''), 10);
  if (!Number.isFinite(n) || n < 0) return 0;
  return n;
}

/** §3 half-day support: non-negative value clamped to the nearest 0.5 step. */
export function toHalf(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 2) / 2;
}

/** Non-negative number with up to 2 decimals (quantities/multipliers). */
export function toNum(v: unknown): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100) / 100;
}

export function cleanName(s: unknown): string {
  return typeof s === 'string' ? s.trim() : '';
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

/**
 * Normalise + validate a payload. Throws ValidationError on:
 *  - any BF line with an empty name (the blocking rule)
 *  - any dispatch line with an empty worker name (same blocking rule)
 *  - FT Leave/PH/Days exceeding Work Days is tolerated (user's call), but
 *    negative values are clamped to 0.
 * Missed Coverage is clamped ≥ 0 here too (decision 6).
 */
export function normalizeEntryPayload(raw: unknown): EntryPayload {
  const r = (raw ?? {}) as Record<string, unknown>;
  const bfs = Array.isArray(r.bfs) ? (r.bfs as Record<string, unknown>[]) : [];
  const dispatch = Array.isArray(r.dispatch_lines) ? (r.dispatch_lines as Record<string, unknown>[]) : [];
  const support = Array.isArray(r.extra_support) ? (r.extra_support as Record<string, unknown>[]) : [];
  const kt = Array.isArray(r.kt_lines) ? (r.kt_lines as Record<string, unknown>[]) : [];
  const ot = Array.isArray(r.ot_lines) ? (r.ot_lines as Record<string, unknown>[]) : [];
  const costs = Array.isArray(r.additional_costs) ? (r.additional_costs as Record<string, unknown>[]) : [];

  const payload: EntryPayload = {
    work_days: toInt(r.work_days),
    public_holidays: toInt(r.public_holidays),
    missed_coverage: toHalf(r.missed_coverage),
    ft_days_worked: toHalf(r.ft_days_worked),
    ft_leave: toHalf(r.ft_leave),
    ft_name: cleanName(r.ft_name),
    ft_half_day_rate_minor: toInt(r.ft_half_day_rate_minor),
    show_missed_coverage: r.show_missed_coverage === true,
    // A blank line carries nothing — drop it instead of storing an empty row.
    additional_costs: costs
      .map((l) => {
        const qty = toNum(l.qty);
        return {
          label: cleanName(l.label),
          unit_minor: toInt(l.unit_minor),
          // §2.5: blank, missing or 0 means 1 — a cost line is never zeroed
          // just because its qty box was left empty.
          qty: qty > 0 ? qty : 1,
        };
      })
      .filter((l) => l.label !== '' || l.unit_minor > 0),
    notes: typeof r.notes === 'string' ? r.notes : '',
    bfs: bfs.map((b) => ({
      name: cleanName(b.name),
      days_worked: toHalf(b.days_worked),
      half_day_rate_minor: toInt(b.half_day_rate_minor),
    })),
    dispatch_lines: dispatch.map((l) => ({
      worker_name: cleanName(l.worker_name),
      days: toHalf(l.days),
      notes: typeof l.notes === 'string' ? l.notes.trim() : '',
    })),
    extra_support: support.map((l) => {
      const multiplier = toNum(l.multiplier);
      return {
        worker_name: cleanName(l.worker_name),
        days: toHalf(l.days),
        rate_minor: toInt(l.rate_minor),
        // §2.5: blank, missing or 0 means 1 — a support line is never billed
        // as nothing just because the factor box was left empty.
        multiplier: multiplier > 0 ? multiplier : 1,
        half_day_rate_minor: toInt(l.half_day_rate_minor),
      };
    }),
    kt_lines: kt.map((l) => ({
      worker_name: cleanName(l.worker_name),
      days: toHalf(l.days),
      rate_minor: toInt(l.rate_minor),
      half_day_rate_minor: toInt(l.half_day_rate_minor),
    })),
    ot_lines: ot.map((l) => ({
      worker_name: cleanName(l.worker_name),
      ot_type: l.ot_type === 'hourly' ? 'hourly' : 'daily',
      quantity: toNum(l.quantity),
      multiplier: toNum(l.multiplier),
      rate_minor: toInt(l.rate_minor),
      amount_minor: toInt(l.amount_minor),
    })),
  };

  const empty = payload.bfs.some((b) => b.name === '');
  if (empty) {
    throw new ValidationError('Every Backfill line needs a name before saving. Complete or remove the highlighted lines.');
  }
  const emptyDispatch = payload.dispatch_lines.some((l) => l.worker_name === '');
  if (emptyDispatch) {
    throw new ValidationError('Every dispatch line needs a worker before saving. Complete or remove the highlighted lines.');
  }
  return payload;
}
