/** Money + number formatting shared across views. */

export function fmtMoney(minor: number, currency: string): string {
  return new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
  }).format(minor / 100);
}

/** Plain decimal string for <input> values (no currency symbol). */
export function moneyInputValue(minor: number): string {
  return (minor / 100).toFixed(2);
}

export function parseMoneyInput(v: string): number {
  const n = parseFloat(v.replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

/** Month key → human label, e.g. 2026-09 → September 2026. */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Formal 3-letter month codes — locale-independent (en-GB would give "SEPT"). */
const MONTH_CODES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const;

/** Month key → short code, e.g. 2026-09 → SEP. Always exactly 3 letters. */
export function monthShort(month: string): string {
  const m = Number(month.split('-')[1]);
  return MONTH_CODES[m - 1] ?? '';
}

/** Descriptive month list, newest first, spanning ±N months around `now` (UTC). */
export function monthOptions(back: number, forward: number, now = new Date()): string[] {
  const out: string[] = [];
  for (let i = -back; i <= forward; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out.reverse();
}

export function fmtDateTime(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}
