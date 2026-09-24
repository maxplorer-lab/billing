/**
 * The 3-month editable window (spec §1): the current month plus the previous
 * two remain fully editable; anything older is a frozen archive. UTC decides
 * "current" (decision 7) — frozen is derived from the month key, never stored,
 * so no cron is needed.
 */
import { shiftMonth } from './workdays';

/** Current 'YYYY-MM' in UTC. */
export function currentMonthUtc(now: Date = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The oldest month still editable: current − 2. */
export function editableWindowStart(now: Date = new Date()): string {
  return shiftMonth(currentMonthUtc(now), -2);
}

/** Frozen = strictly older than the window start. */
export function isFrozenMonth(month: string, now: Date = new Date()): boolean {
  return month < editableWindowStart(now);
}

/** Editable = current, previous one or previous two months. */
export function isEditableMonth(month: string, now: Date = new Date()): boolean {
  return !isFrozenMonth(month, now);
}

/** Sensible default for a month selector: the current month. */
export const DEFAULT_MONTH = currentMonthUtc;
