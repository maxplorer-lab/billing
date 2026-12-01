/**
 * CSV export of the Client Summary (spec §6.3: same data in a flat structure).
 * Layout: one row per worker / dispatch / extra-support / KT / additional-cost
 * / OT line, with site context columns repeated; a single Grand Total row ends
 * the file. Contains no formulas and no daily equivalent. The trailing `Notes`
 * column carries a dispatch line's per-line note (e.g. a ticket number).
 *
 * Every billed line carries its own rate and factor: `Qty` and `Multiplier` are
 * the §2.5 factors (an Additional Costs line's units, an Extra Support or OT
 * line's multiplier) and `Rate` is the price per unit — a day rate for Extra
 * Support/KT, a unit price for a cost, the per-day/per-hour rate for OT. Rows
 * keep the same number of cells as the header, so positions are stable.
 */
import type { ClientSummary, SummarySite } from './summary';

const SEP = ',';

function esc(v: unknown): string {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function money(minor: number): string {
  return (minor / 100).toFixed(2);
}

/** The seven site-context cells repeated on every row of the site. */
function siteHeader(site: SummarySite): string[] {
  return [
    site.project.name,
    site.project.address,
    site.billingType,
    money(site.rateMinor),
    String(site.workDays),
    String(site.publicHolidays),
    site.missedCoverage != null ? String(site.missedCoverage) : '',
  ];
}

export function summaryToCsv(summary: ClientSummary): string {
  const rows: string[][] = [];
  rows.push([
    'Client',
    'Month',
    'Site',
    'Address',
    'Billing Type',
    'Rate',
    'Work Days',
    'Public Holidays',
    'Missed Coverage',
    'Kind',
    'Worker',
    'Role',
    'Days Worked',
    'Leave',
    'PH',
    'OT Type',
    'Qty',
    'Multiplier',
    'Rate',
    'Billable / Amount',
    'Notes',
  ]);

  for (const site of summary.sites) {
    const head = siteHeader(site);
    if (
      site.workers.length === 0 &&
      site.dispatchLines.length === 0 &&
      site.extraSupport.length === 0 &&
      site.ktLines.length === 0 &&
      site.additionalCosts.length === 0 &&
      site.otLines.length === 0
    ) {
      rows.push([
        summary.client.name,
        summary.month,
        ...head,
        'Site Total',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        money(site.siteTotal),
        '',
      ]);
    }
    for (const w of site.workers) {
      rows.push([
        summary.client.name,
        summary.month,
        ...head,
        'Worker',
        w.name,
        w.role,
        String(w.daysWorked),
        w.leave != null ? String(w.leave) : '',
        w.ph != null ? String(w.ph) : '',
        '',
        '',
        '',
        '',
        money(w.billable),
        '',
      ]);
    }
    for (const l of site.dispatchLines) {
      rows.push([
        summary.client.name,
        summary.month,
        ...head,
        'Dispatch',
        l.workerName,
        '',
        String(l.days),
        '',
        '',
        '',
        '',
        '',
        '',
        money(l.amount),
        l.notes ?? '',
      ]);
    }
    for (const l of site.extraSupport) {
      rows.push([
        summary.client.name,
        summary.month,
        ...head,
        'Extra Support',
        l.workerName,
        '',
        String(l.days),
        '',
        '',
        '',
        '',
        // §2.5: the factor rides in the same column OT uses for its multiplier.
        String(l.multiplier),
        // §2.5: the line's own day rate — the billed basis of the amount.
        money(l.rateMinor),
        money(l.amount),
        '',
      ]);
    }
    for (const l of site.ktLines) {
      rows.push([
        summary.client.name,
        summary.month,
        ...head,
        'KT session',
        l.workerName,
        '',
        String(l.days),
        '',
        '',
        '',
        '',
        '',
        money(l.rateMinor),
        money(l.amount),
        '',
      ]);
    }
    for (const l of site.otLines) {
      rows.push([
        summary.client.name,
        summary.month,
        ...head,
        'Overtime',
        l.workerName,
        '',
        '',
        '',
        '',
        l.type,
        String(l.quantity),
        String(l.multiplier),
        // §2.4: the per-unit rate the line bills at (per day or per hour).
        money(l.rateMinor),
        money(l.amount),
        '',
      ]);
    }
    for (const l of site.additionalCosts) {
      rows.push([
        summary.client.name,
        summary.month,
        ...head,
        'Additional Costs',
        '',
        '',
        '',
        '',
        '',
        '',
        // §2.5: the units billed…
        String(l.qty),
        '',
        // …at this unit price.
        money(l.unit),
        money(l.amount),
        l.label,
      ]);
    }
  }

  rows.push([
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    'GRAND TOTAL',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    money(summary.grandTotal),
    '',
  ]);

  return rows.map((r) => r.map(esc).join(SEP)).join('\r\n');
}
