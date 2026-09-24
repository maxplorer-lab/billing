/**
 * Browser-side month helpers. Mirrors src/lib/window.ts: months are 'YYYY-MM'
 * keys, "now" is UTC (decision 7). Kept separate from the Worker module so the
 * client bundle has one tiny dependency-free file.
 */

export function currentMonthUtc(now: Date = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}`;
}

export function isFrozenMonth(month: string, now: Date = new Date()): boolean {
  return month < shiftMonth(currentMonthUtc(now), -2);
}

/** Month options for a selector: newest first, default span = 14 back + 1 forward. */
export function monthChoices(back = 14, forward = 1, now = new Date()): string[] {
  const cur = currentMonthUtc(now);
  const out: string[] = [];
  for (let i = -back; i <= forward; i++) out.push(shiftMonth(cur, i));
  return out.reverse();
}
