/**
 * CSV export of the Client Summary (spec §6.3: same data in a flat structure).
 * Layout: one row per worker / dispatch / extra-support / OT line, with site
 * context columns repeated; a single Grand Total row ends the file. Contains no
 * formulas and no daily equivalent. The trailing `Notes` column carries a
 * dispatch line's per-line note (e.g. a ticket number).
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
    'OT Quantity',
    'OT Multiplier',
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
        '',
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
        money(l.amount),
        '',
      ]);
    }
    if (site.extraCosts != null) {
      rows.push([
        summary.client.name,
        summary.month,
        ...head,
        'Extra Costs',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        money(site.extraCosts),
        '',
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
    money(summary.grandTotal),
    '',
  ]);

  return rows.map((r) => r.map(esc).join(SEP)).join('\r\n');
}
