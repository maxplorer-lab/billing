import { describe, expect, it } from 'vitest';
import { buildClientSummary } from './summary';
import { summaryToCsv } from './csv';
import type {
  AdditionalCostRow,
  ClientRow,
  EntryBfRow,
  ExtraSupportRow,
  KtLineRow,
  MonthlyEntryRow,
  OtLineRow,
  ProjectRow,
} from '../types';

function project(over: Partial<ProjectRow> = {}): ProjectRow {
  return {
    id: 'p1',
    client_id: 'c1',
    name: 'Tower A',
    address: '1 Main St',
    city: 'Athens',
    country_code: 'GR',
    billing_type: 'monthly',
    currency: 'EUR',
    rate_minor: 200_000,
    archived: 0,
    created_at: '',
    ...over,
  };
}

function entry(over: Partial<MonthlyEntryRow> = {}): MonthlyEntryRow {
  return {
    id: 'e1',
    project_id: 'p1',
    month: '2026-09',
    work_days: 20,
    public_holidays: 1,
    missed_coverage: 0,
    ft_days_worked: 19,
    ft_leave: 0,
    ft_name: 'Ana',
    ft_half_day_rate_minor: 0,
    show_missed_coverage: 0,
    billing_type: 'monthly',
    rate_minor: 200_000,
    extra_costs_minor: 0,
    notes: '',
    current_version: 3,
    created_at: '',
    updated_at: '',
    ...over,
  };
}

function client(): ClientRow {
  return { id: 'c1', name: 'Acme Facilities', created_at: '' };
}

describe('buildClientSummary', () => {
  it('computes FT + BF billable rows reconciled to the billed pool, and the site total', () => {
    const bfs: EntryBfRow[] = [{ id: 'b1', entry_id: 'e1', name: 'Rado', days_worked: 4, half_day_rate_minor: 0, position: 0 }];
    const support: ExtraSupportRow[] = [{ id: 's1', entry_id: 'e1', worker_name: 'Ana', days: 2, rate_minor: 10_000, half_day_rate_minor: 0, multiplier: 1, position: 0 }];
    const ot: OtLineRow[] = [
      { id: 'o1', entry_id: 'e1', worker_name: 'Rado', ot_type: 'daily', quantity: 1, multiplier: 1.5, rate_minor: 10_000, amount_minor: 15_000, position: 0 },
    ];
    const costs: AdditionalCostRow[] = [{ id: 'c1', entry_id: 'e1', label: 'Transport', unit_minor: 5_000, qty: 1, position: 0 }];
    const s = buildClientSummary(client(), '2026-09', [
      { project: project(), entry: entry(), bfs, extraSupport: support, otLines: ot, dispatchLines: [], additionalCosts: costs },
    ]);
    const site = s.sites[0];
    // FT + BF raw demands (200k + 40k) exceed the billed pool (200k) because
    // the BF covered leave days — shares scale proportionally to what the
    // client actually pays, summing EXACTLY to the pool (§5.4).
    expect(site.workers).toEqual([
      { name: 'Ana', role: 'FT', daysWorked: 19, leave: 0, ph: 1, billable: 166_667 },
      { name: 'Rado', role: 'BF', daysWorked: 4, leave: null, ph: null, billable: 33_333 },
    ]);
    expect(site.workers.reduce((sum, w) => sum + w.billable, 0)).toBe(200_000);
    expect(site.additionalCosts).toEqual([{ label: 'Transport', unit: 5_000, qty: 1, amount: 5_000 }]);
    expect(summaryToCsv(s)).toContain('Additional Costs,,,,,,,1,,50.00,50.00,Transport');
    expect(site.siteTotal).toBe((20 - 0) * 10_000 + 20_000 + 5_000 + 15_000);
    expect(s.grandTotal).toBe(site.siteTotal);
  });

  it('shows Missed Coverage only when > 0 and hides empty extras', () => {
    const s = buildClientSummary(client(), '2026-09', [
      { project: project(), entry: entry({ missed_coverage: 2, show_missed_coverage: 1 }), bfs: [], extraSupport: [], otLines: [], dispatchLines: [] },
    ]);
    const site = s.sites[0];
    expect(site.missedCoverage).toBe(2);
    expect(site.extraSupport).toHaveLength(0);
    expect(site.otLines).toHaveLength(0);
    expect(site.additionalCosts).toHaveLength(0);
    expect(site.notes).toBeNull();
  });

  it('hides Missed Coverage from the export unless the month opted in (default off)', () => {
    const s = buildClientSummary(client(), '2026-09', [
      // MC > 0 but the toggle is at its default (0) → hidden from the export.
      { project: project(), entry: entry({ missed_coverage: 3 }), bfs: [], extraSupport: [], otLines: [], dispatchLines: [] },
    ]);
    expect(s.sites[0].missedCoverage).toBeNull();
    // Ticking "show on export" reveals it — billing math is untouched either way.
    const shown = buildClientSummary(client(), '2026-09', [
      { project: project(), entry: entry({ missed_coverage: 3, show_missed_coverage: 1 }), bfs: [], extraSupport: [], otLines: [], dispatchLines: [] },
    ]);
    expect(shown.sites[0].missedCoverage).toBe(3);
  });

  it('never surfaces unnamed BF rows and never exposes a daily equivalent', () => {
    const bfs: EntryBfRow[] = [
      { id: 'b1', entry_id: 'e1', name: '', days_worked: 3, half_day_rate_minor: 0, position: 0 },
      { id: 'b2', entry_id: 'e1', name: 'Zaka', days_worked: 2, half_day_rate_minor: 0, position: 1 },
    ];
    const s = buildClientSummary(client(), '2026-09', [{ project: project(), entry: entry(), bfs, extraSupport: [], otLines: [], dispatchLines: [] }]);
    expect(s.sites[0].workers.map((w) => w.name)).toEqual(['Ana', 'Zaka']);
    expect(JSON.stringify(s)).not.toContain('dailyEquivalent');
    expect(JSON.stringify(s)).not.toContain('daily_equivalent');
  });

  it("keeps the entry's own rate snapshot, not the project's current one", () => {
    const p = project({ rate_minor: 999_000 }); // project was re-rated after the month was saved
    const s = buildClientSummary(client(), '2026-09', [{ project: p, entry: entry(), bfs: [], extraSupport: [], otLines: [], dispatchLines: [] }]);
    expect(s.sites[0].rateMinor).toBe(200_000);
  });

  it('uses the entry half-day rate override in Extra Support amounts', () => {
    const support: ExtraSupportRow[] = [
      { id: 's1', entry_id: 'e1', worker_name: 'Zaka', days: 1.5, rate_minor: 10_000, half_day_rate_minor: 0, multiplier: 1, position: 0 },
      { id: 's2', entry_id: 'e1', worker_name: 'Rado', days: 1.5, rate_minor: 10_000, half_day_rate_minor: 7_000, multiplier: 1, position: 1 },
    ];
    const s = buildClientSummary(client(), '2026-09', [{ project: project(), entry: entry(), bfs: [], extraSupport: support, otLines: [], dispatchLines: [] }]);
    expect(s.sites[0].extraSupport[0].amount).toBe(15_000); // default: half of 10_000
    expect(s.sites[0].extraSupport[1].amount).toBe(17_000); // override
  });

  it('scales an Extra Support line by its multiplier, half-day portion included', () => {
    // 15 days × €50 is the plain transport line; ×2 is two technicians for
    // those same 15 days. A trailing .5 day is priced first, then scaled.
    const support: ExtraSupportRow[] = [
      { id: 's1', entry_id: 'e1', worker_name: 'Transport', days: 15, rate_minor: 5_000, half_day_rate_minor: 0, multiplier: 1, position: 0 },
      { id: 's2', entry_id: 'e1', worker_name: 'Two techs', days: 1.5, rate_minor: 5_000, half_day_rate_minor: 0, multiplier: 2, position: 1 },
    ];
    const s = buildClientSummary(client(), '2026-09', [{ project: project(), entry: entry(), bfs: [], extraSupport: support, otLines: [], dispatchLines: [] }]);
    expect(s.sites[0].extraSupport[0]).toEqual({ workerName: 'Transport', days: 15, multiplier: 1, rateMinor: 5_000, amount: 75_000 });
    // (1 day × 5,000 + half-day 2,500) × 2 = 15,000
    expect(s.sites[0].extraSupport[1]).toEqual({ workerName: 'Two techs', days: 1.5, multiplier: 2, rateMinor: 5_000, amount: 15_000 });
    // The line's own day rate travels to the exports (nothing to guess).
    expect(s.sites[0].extraSupport[0].rateMinor).toBe(5_000);
  });

  it('bills an Additional Costs line as unit price × qty', () => {
    // €50 per van for 2 vans = 100; the permit is a single unit.
    const costs: AdditionalCostRow[] = [
      { id: 'c1', entry_id: 'e1', label: 'Transport', unit_minor: 5_000, qty: 2, position: 0 },
      { id: 'c2', entry_id: 'e1', label: 'Permit', unit_minor: 1_500, qty: 1, position: 1 },
    ];
    const s = buildClientSummary(client(), '2026-09', [
      { project: project(), entry: entry(), bfs: [], extraSupport: [], otLines: [], dispatchLines: [], additionalCosts: costs },
    ]);
    const site = s.sites[0];
    expect(site.additionalCosts).toEqual([
      { label: 'Transport', unit: 5_000, qty: 2, amount: 10_000 },
      { label: 'Permit', unit: 1_500, qty: 1, amount: 1_500 },
    ]);
    // Site total: billed day pool (200,000) + scaled costs (11,500).
    expect(site.siteTotal).toBe(200_000 + 10_000 + 1_500);
    expect(summaryToCsv(s)).toContain('Additional Costs,,,,,,,2,,50.00,100.00,Transport');
  });

  it('bills KT session lines exactly like Extra Support, in their own section', () => {
    const support: ExtraSupportRow[] = [
      { id: 's1', entry_id: 'e1', worker_name: 'Zaka', days: 1, rate_minor: 10_000, half_day_rate_minor: 0, multiplier: 1, position: 0 },
    ];
    const kt: KtLineRow[] = [
      { id: 'k1', entry_id: 'e1', worker_name: 'Ana', days: 1.5, rate_minor: 10_000, half_day_rate_minor: 0, position: 0 },
      { id: 'k2', entry_id: 'e1', worker_name: 'Rado', days: 1.5, rate_minor: 10_000, half_day_rate_minor: 7_000, position: 1 },
    ];
    const s = buildClientSummary(client(), '2026-09', [
      { project: project(), entry: entry(), bfs: [], extraSupport: support, otLines: [], dispatchLines: [], ktLines: kt },
    ]);
    const site = s.sites[0];
    // Same half-day rule as Extra Support: the trailing .5 day takes the
    // line's half-day rate (default: half the line rate).
    expect(site.ktLines[0].amount).toBe(15_000);
    expect(site.ktLines[1].amount).toBe(17_000);
    // Both kinds coexist, each in its own section.
    expect(site.extraSupport).toHaveLength(1);
    expect(site.ktLines).toHaveLength(2);
    // Site total adds KT days at the line rate, on top of Extra Support.
    expect(site.siteTotal).toBe(20 * 10_000 + 1 * 10_000 + 1.5 * 10_000 + 1.5 * 10_000);
    expect(summaryToCsv(s)).toContain('KT session,Ana');
    expect(summaryToCsv(s)).toContain('Extra Support,Zaka');
  });
});

describe('summaryToCsv', () => {
  it('flattens workers, extras and OT, ends with one Grand Total row', () => {
    const bfs: EntryBfRow[] = [{ id: 'b1', entry_id: 'e1', name: 'Rado', days_worked: 4, half_day_rate_minor: 0, position: 0 }];
    const s = buildClientSummary(client(), '2026-09', [{ project: project(), entry: entry(), bfs, extraSupport: [], otLines: [], dispatchLines: [] }]);
    const csv = summaryToCsv(s);
    const lines = csv.split('\r\n');
    expect(lines[0]).toContain('Client,Month,Site');
    expect(csv).toContain('Worker,Ana,FT');
    expect(csv).toContain('Worker,Rado,BF');
    expect(csv).toContain('GRAND TOTAL');
    expect(lines[lines.length - 1]).toContain('GRAND TOTAL');
    expect(csv.match(/GRAND TOTAL/g)).toHaveLength(1);
  });
});
