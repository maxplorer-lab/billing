/**
 * Client-side PDF export engine (spec §8 layout, §9 implementation note).
 *
 * pdfmake draws the document itself — nothing goes through the browser's
 * print engine, so no page titles, URLs or app chrome can ever leak in.
 * The numbers come from the same ClientSummary the on-screen view uses,
 * so screen and PDF can never disagree.
 *
 * pdfmake 0.3 integration (per docs):
 *   import pdfMake from 'pdfmake/build/pdfmake';
 *   import vfs from 'pdfmake/build/vfs_fonts';
 *   pdfMake.addVirtualFileSystem(vfs);
 */
import pdfMake from 'pdfmake/build/pdfmake';
import vfsFonts from 'pdfmake/build/vfs_fonts';
import type { TDocumentDefinitions } from 'pdfmake/interfaces';
import type { ClientSummary, SummarySite } from '../../../src/lib/summary';
import { monthLabel, monthShort } from '../format';
import { dailyEquivalent } from '../../../src/lib/calc';

pdfMake.addVirtualFileSystem(vfsFonts as never);

const CURRENCY_SIGNS: Record<string, string> = { EUR: '€', USD: '$', GBP: '£' };

/** Brand palette (from the app UI) — kept print-friendly. */
const GREEN_DARK = '#346739';
const GREEN_MID = '#79AE6F';
const GREEN_LIGHT = '#9FCB98';
const CREAM = '#F2EDC2';
/** Client + month + Work Days grey in the header (matches the on-screen header). */
const GREY = '#55654F';

function money(minor: number, currency: string): string {
  const sign = CURRENCY_SIGNS[currency] ?? currency + ' ';
  const v = (minor / 100).toLocaleString('en-IE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return sign + v;
}

/** §8.1: the month + Work Days line lives in the DOCUMENT header, shown once —
 *  never repeated per site block. The count is included only when every site
 *  shares the same Work Days value; otherwise it is omitted (never wrong). */
function docWorkDaysLabel(summary: ClientSummary): string | null {
  const wds = [...new Set(summary.sites.map((s) => s.workDays))];
  return wds.length === 1 ? `${wds[0]} Work Days` : null;
}

const CELL = { fontSize: 7.4, paddingTop: 0.8, paddingBottom: 0.8 } as const;

/** Outlined box that frames one site block (clear visual separation). */
function boxLayout() {
  return {
    hLineWidth: () => 0.8,
    vLineWidth: () => 0.8,
    hLineColor: () => GREEN_DARK,
    vLineColor: () => GREEN_DARK,
    paddingLeft: () => 5,
    paddingRight: () => 5,
    paddingTop: () => 4,
    paddingBottom: () => 4,
  };
}

/** Horizontal-only grid lines tinted with the brand greens. */
function gridLayout() {
  return {
    hLineWidth: (i: number, node: { table: { body: unknown[] } }) =>
      i === 0 || i === 1 || i === node.table.body.length ? 0.8 : 0.4,
    vLineWidth: () => 0,
    hLineColor: (i: number, node: { table: { body: unknown[] } }) =>
      i === 0 || i === node.table.body.length ? GREEN_DARK : GREEN_LIGHT,
    vLineColor: () => GREEN_LIGHT,
    paddingLeft: () => 3,
    paddingRight: () => 3,
    paddingTop: () => 1,
    paddingBottom: () => 1,
  };
}

/** Single-row shaded bar (site totals, grand total). */
function barLayout() {
  return {
    hLineWidth: () => 0,
    vLineWidth: () => 0,
    paddingLeft: () => 3,
    paddingRight: () => 3,
    paddingTop: () => 1.5,
    paddingBottom: () => 1.5,
  };
}

function headCell(text: string) {
  return { text, bold: true, ...CELL, fillColor: CREAM, color: GREEN_DARK };
}

function workerTable(site: SummarySite): any {
  const hasLeave = site.workers.some((w) => w.leave !== null);
  const hasPh = site.workers.some((w) => w.ph !== null);
  const body: any[][] = [
    [
      headCell('Worker'),
      headCell('Role'),
      headCell('Days Worked'),
      ...(hasLeave ? [headCell('Leave')] : []),
      ...(hasPh ? [headCell('PH')] : []),
      { text: 'Billable', bold: true, alignment: 'right', ...CELL, fillColor: CREAM, color: GREEN_DARK },
    ],
  ];
  for (const w of site.workers) {
    body.push([
      w.name ?? '',
      w.role ?? '',
      String(w.daysWorked ?? ''),
      ...(hasLeave ? [w.leave === null ? '' : String(w.leave)] : []),
      ...(hasPh ? [w.ph === null ? '' : String(w.ph)] : []),
      { text: money(w.billable, site.project.currency), alignment: 'right', ...CELL },
    ]);
  }
  return {
    table: {
      // '*' on Worker stretches the table to the site block's full width.
      widths: ['*', 'auto', 'auto', ...(hasLeave ? ['auto'] : []), ...(hasPh ? ['auto'] : []), 70],
      headerRows: 1,
      body,
    },
    layout: gridLayout(),
  };
}

function dispatchTable(site: SummarySite): any {
  return {
    table: {
      widths: ['*', 'auto', 'auto', 60],
      headerRows: 1,
      body: [
        [
          headCell('Worker'),
          { text: 'Days', bold: true, alignment: 'right', ...CELL, fillColor: CREAM, color: GREEN_DARK },
          headCell('Notes'),
          { text: 'Amount', bold: true, alignment: 'right', ...CELL, fillColor: CREAM, color: GREEN_DARK },
        ],
        ...site.dispatchLines.map((l: any) => [
          l.workerName,
          { text: String(l.days), alignment: 'right', ...CELL },
          { text: l.notes ?? '', color: '#555555', ...CELL },
          { text: money(l.amount, site.project.currency), alignment: 'right', ...CELL },
        ]),
      ],
    },
    layout: gridLayout(),
  };
}

function supportTable(site: SummarySite): any {
  // §2.5: the Multiplier column only appears when a line actually uses one, and
  // the line's own day rate only when it differs from the site's daily equivalent.
  const hasMult = site.extraSupport.some((l: any) => l.multiplier !== 1);
  const dailyEq = dailyEquivalent(site.entry.billing_type, site.rateMinor, site.workDays);
  const hasRate = site.extraSupport.some((l: any) => l.rateMinor !== dailyEq);
  return {
    table: {
      widths: ['*', 'auto', ...(hasMult ? ['auto'] : []), ...(hasRate ? ['auto'] : []), 70],
      headerRows: 1,
      body: [
        [
          headCell('Extra Support'),
          headCell('Days'),
          ...(hasMult ? [headCell('Multiplier')] : []),
          ...(hasRate ? [headCell('Day Rate')] : []),
          { text: 'Amount', bold: true, alignment: 'right', ...CELL, fillColor: CREAM, color: GREEN_DARK },
        ],
        ...site.extraSupport.map((l: any) => [
          l.workerName,
          String(l.days),
          ...(hasMult ? [{ text: '×' + l.multiplier, alignment: 'right', ...CELL }] : []),
          ...(hasRate ? [{ text: money(l.rateMinor, site.project.currency), alignment: 'right', ...CELL }] : []),
          { text: money(l.amount, site.project.currency), alignment: 'right', ...CELL },
        ]),
      ],
    },
    layout: gridLayout(),
  };
}

function ktTable(site: SummarySite): any {
  return {
    table: {
      widths: ['*', 'auto', 70],
      headerRows: 1,
      body: [
        [
          headCell('KT session'),
          headCell('Days'),
          { text: 'Amount', bold: true, alignment: 'right', ...CELL, fillColor: CREAM, color: GREEN_DARK },
        ],
        ...site.ktLines.map((l: any) => [
          l.workerName,
          String(l.days),
          { text: money(l.amount, site.project.currency), alignment: 'right', ...CELL },
        ]),
      ],
    },
    layout: gridLayout(),
  };
}

/** Additional Costs: one row per cost line — unit price × qty = amount, in the danger red. */
function costTable(site: SummarySite): any {
  return {
    table: {
      widths: ['*', 'auto', 'auto', 70],
      headerRows: 1,
      body: [
        [
          { ...headCell('Additional Costs'), color: '#a33' },
          { text: 'Unit', bold: true, alignment: 'right', ...CELL, fillColor: CREAM, color: '#a33' },
          { text: 'Qty', bold: true, alignment: 'right', ...CELL, fillColor: CREAM, color: '#a33' },
          { text: 'Amount', bold: true, alignment: 'right', ...CELL, fillColor: CREAM, color: '#a33' },
        ],
        ...site.additionalCosts.map((l) => [
          { text: l.label || 'Additional cost', color: '#a33', ...CELL },
          { text: money(l.unit, site.project.currency), alignment: 'right', color: '#a33', ...CELL },
          { text: String(l.qty), alignment: 'right', color: '#a33', ...CELL },
          { text: money(l.amount, site.project.currency), alignment: 'right', color: '#a33', ...CELL },
        ]),
      ],
    },
    layout: gridLayout(),
  };
}

function otTable(site: SummarySite): any {
  return {
    table: {
      widths: ['*', 'auto', 'auto', 'auto', 'auto', 55],
      headerRows: 1,
      body: [
        [
          headCell('Overtime'),
          headCell('Type'),
          headCell('Rate'),
          headCell('Qty'),
          headCell('Multiplier'),
          { text: 'Amount', bold: true, alignment: 'right', ...CELL, fillColor: CREAM, color: GREEN_DARK },
        ],
        ...site.otLines.map((l: any) => [
          l.workerName,
          l.type,
          money(l.rateMinor, site.project.currency),
          String(l.quantity),
          `×${l.multiplier}`,
          { text: money(l.amount, site.project.currency), alignment: 'right', ...CELL },
        ]),
      ],
    },
    layout: gridLayout(),
  };
}

/** One compact site block: header line, workers, extras, total — framed in an outline. */
function siteBlock(site: SummarySite): any {
  const cur = site.project.currency;
  const inner: any[] = [
    // Cream band with the site name + billing info — identifies the block at a glance.
    {
      table: {
        widths: ['*', 'auto'],
        body: [
          [
            { text: site.project.name, bold: true, fontSize: 9.6, color: GREEN_DARK },
            {
              text: `${site.billingType} · ${money(site.rateMinor, cur)}`,
              fontSize: 7.6,
              alignment: 'right',
              color: '#444444',
            },
          ],
        ],
      },
      layout: barLayout(),
      fillColor: CREAM,
      margin: [0, 0, 0, 2],
    },
    { text: site.project.city, fontSize: 7.4, color: '#555555', margin: [0, 0, 0, 1] },
  ];
  // Dispatch sites replace the worker table with the dispatch days table.
  if (site.dispatchLines.length > 0) inner.push(dispatchTable(site));
  else if (site.workers.length > 0) inner.push(workerTable(site));
  // PH appears once, in the workers table's PH column (FT row) — no standalone line.
  if (site.missedCoverage !== null) {
    inner.push({ text: `Missed Coverage: ${site.missedCoverage}`, fontSize: 7.4, color: GREEN_DARK, margin: [0, 1.5, 0, 0] });
  }
  if (site.extraSupport.length > 0) inner.push(supportTable(site));
  if (site.ktLines.length > 0) inner.push(ktTable(site));
  if (site.otLines.length > 0) inner.push(otTable(site));
  if (site.additionalCosts.length > 0) inner.push(costTable(site));
  if (site.notes !== null) {
    inner.push({ text: `Notes: ${site.notes}`, fontSize: 7.4, italics: true, margin: [0, 1.5, 0, 0] });
  }
  // §8.1: the site's own name — "Milan total", never "Site total".
  inner.push({
    table: {
      widths: ['*', 'auto'],
      body: [
        [
          { text: `${site.project.name} total:`, bold: true, fontSize: 8.4, color: GREEN_DARK },
          { text: money(site.siteTotal, cur), bold: true, fontSize: 8.4, alignment: 'right', color: GREEN_DARK },
        ],
      ],
    },
    layout: barLayout(),
    fillColor: GREEN_LIGHT,
    margin: [0, 2.5, 0, 0],
  });

  // Outline the whole block so each site reads as one clear unit.
  return [
    {
      table: { widths: ['*'], body: [[inner]] },
      layout: boxLayout(),
    },
  ];
}

export function buildClientPdfDoc(summary: ClientSummary, companyName: string): TDocumentDefinitions {
  const [y] = summary.month.split('-');
  const label = `${monthShort(summary.month)} ${y}`; // §3 short form everywhere
  const workDaysLabel = docWorkDaysLabel(summary);
  const cur = summary.sites[0]?.project.currency ?? 'EUR';

  const content: any[] = [
    // §8.1 header, once at the top — brand-styled, one line in three positions:
    // company LEFT, `ISG September 2026` CENTRED (bold grey, the title), and the
    // Work Days count RIGHT. Equal `*` side columns are what hold the middle
    // cell on the true centre line of the page.
    {
      table: {
        widths: ['*', 'auto', '*'],
        body: [
          [
            { text: companyName, bold: true, fontSize: 13, color: GREEN_DARK, alignment: 'left' },
            {
              text: `${summary.client.name} ${monthLabel(summary.month)}`,
              bold: true,
              fontSize: 11.5,
              color: GREY,
              alignment: 'center',
            },
            { text: workDaysLabel ?? '', fontSize: 10, color: GREY, alignment: 'right' },
          ],
        ],
      },
      layout: barLayout(),
      fillColor: CREAM,
      margin: [0, 0, 0, 6],
    },
  ];

  if (summary.sites.length === 0) {
    content.push({ text: `No site has data for ${label} yet.`, italics: true, margin: [0, 8, 0, 0] });
  } else {
    // §8.3: two-column grid of framed site blocks — ~4+ per page, continuing as needed.
    for (let i = 0; i < summary.sites.length; i += 2) {
      const pair = summary.sites.slice(i, i + 2);
      content.push({
        columns: pair.map((s) => ({ stack: siteBlock(s), width: '*' })),
        columnGap: 10,
        margin: [0, 0, 0, 8],
      });
    }
  }

  return {
    pageSize: 'A4',
    pageOrientation: 'landscape',
    pageMargins: [24, 22, 24, 40],
    defaultStyle: { font: 'Roboto', fontSize: 8, lineHeight: 1.15 },
    content,
    // §8.1/§8.3: the Grand Total lives ONLY in the dynamic footer, rendered
    // exclusively when the engine reaches the final page — never repeated,
    // no per-page totals anywhere.
    footer: (currentPage: number, pageCount: number) => {
      if (currentPage !== pageCount) return null;
      return {
        table: {
          // Same three positions as the on-screen bar (§8.3): CLIENT NAME on the
          // left, then the label and its figure paired hard right. '*' on the
          // first cell is what pushes the name to the left edge.
          widths: ['*', 'auto', 'auto'],
          body: [
            [
              { text: summary.client.name, bold: true, fontSize: 10.5, color: GREEN_DARK },
              { text: `Grand Total — ${monthLabel(summary.month)}`, fontSize: 10.5, alignment: 'right', color: GREEN_DARK },
              { text: money(summary.grandTotal, cur), bold: true, fontSize: 10.5, alignment: 'right', color: GREEN_DARK },
            ],
          ],
        },
        layout: barLayout(),
        fillColor: GREEN_LIGHT,
        margin: [24, 8, 24, 0],
      };
    },
  };
}

/** Build + download the PDF for one client summary. */
export async function downloadClientPdf(
  summary: ClientSummary,
  companyName: string,
  fileSuffix = '',
): Promise<void> {
  const doc = buildClientPdfDoc(summary, companyName);
  const filename = `${companyName} - ${summary.client.name} - ${summary.month}${fileSuffix}.pdf`;
  await pdfMake.createPdf(doc).download(filename);
}
