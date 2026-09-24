/**
 * Work Days = number of Mondays–Fridays in the calendar month (spec §7).
 * Pure function; months are 'YYYY-MM' keys so there is no timezone drift.
 */

/** True when the string is a well-formed month key like 2026-09. */
export function isMonthKey(s: string): boolean {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) return false;
  return true;
}

/** All days (1..N) of the month that fall Monday–Friday, as a count. */
export function countWorkDays(month: string): number {
  const [y, m] = month.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate(); // day 0 of next month = last day
  let count = 0;
  for (let d = 1; d <= days; d++) {
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (dow >= 1 && dow <= 5) count++;
  }
  return count;
}

/** Month key shifted by n months (negative goes back). */
export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}`;
}
