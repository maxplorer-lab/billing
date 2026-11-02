import { describe, expect, it } from 'vitest';
import { describeRename, isEmptyRename, renameInSnapshot } from './rename';

/** Snapshot shape written by `saveEntry` (§7.1). */
function snap(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    work_days: 20,
    public_holidays: 0,
    missed_coverage: 0,
    ft_days_worked: 18,
    ft_leave: 2,
    ft_name: 'Ana',
    ft_half_day_rate_minor: 0,
    show_missed_coverage: false,
    extra_costs_minor: 0,
    notes: '',
    bfs: [
      { name: 'Rado', days_worked: 2 },
      { name: 'New Tech', days_worked: 1 },
    ],
    extra_support: [{ worker_name: 'Ana', days: 1 }],
    ot_lines: [{ worker_name: 'Mouhannad Ameur', ot_type: 'hourly', quantity: 2 }],
    month: '2026-09',
    project_id: 'p1',
    ...over,
  });
}

describe('renameInSnapshot', () => {
  it('renames the FT, BF, Extra Support and OT occurrences in one pass', () => {
    const res = renameInSnapshot(snap(), 'Ana', 'Ana Silva');
    expect(res.changed).toBe(true);
    const out = JSON.parse(res.json);
    expect(out.ft_name).toBe('Ana Silva');
    expect(out.extra_support[0].worker_name).toBe('Ana Silva');
    // untouched neighbours survive byte-for-byte
    expect(out.bfs).toEqual([
      { name: 'Rado', days_worked: 2 },
      { name: 'New Tech', days_worked: 1 },
    ]);
    expect(out.ot_lines[0].worker_name).toBe('Mouhannad Ameur');
    expect(out.month).toBe('2026-09');
  });

  it('never rewrites a name that merely CONTAINS the old one', () => {
    // every Ana-ish value in this snapshot is Anabel, never a bare "Ana"
    const json = snap({ ft_name: 'Anabel', extra_support: [{ worker_name: 'Anabel', days: 1 }] });
    const res = renameInSnapshot(json, 'Ana', 'Ana Silva');
    expect(res.changed).toBe(false);
    expect(res.json).toBe(json);
  });

  it('leaves the snapshot untouched when the name is absent', () => {
    const json = snap();
    const res = renameInSnapshot(json, 'Nobody', 'Somebody');
    expect(res.changed).toBe(false);
    expect(res.json).toBe(json); // exact same string, not a re-serialised copy
  });

  it('is a no-op for an empty old name or an identical new name', () => {
    const json = snap();
    expect(renameInSnapshot(json, '', 'Ana Silva').json).toBe(json);
    expect(renameInSnapshot(json, 'Ana', 'Ana').changed).toBe(false);
  });

  it('returns malformed or non-object JSON untouched rather than corrupting it', () => {
    expect(renameInSnapshot('{not json', 'Ana', 'Ana Silva')).toEqual({ json: '{not json', changed: false });
    expect(renameInSnapshot('[1,2]', 'Ana', 'Ana Silva').changed).toBe(false);
    expect(renameInSnapshot('"Ana"', 'Ana', 'Ana Silva').changed).toBe(false);
  });

  it('copes with snapshots missing the optional line arrays', () => {
    const json = JSON.stringify({ ft_name: 'Ana', month: '2026-09' });
    const res = renameInSnapshot(json, 'Ana', 'Ana Silva');
    expect(res.changed).toBe(true);
    expect(JSON.parse(res.json).ft_name).toBe('Ana Silva');
  });

  it('renames dispatch line worker names too', () => {
    const json = snap({ dispatch_lines: [{ worker_name: 'Rado', days: 3, notes: 'TICK-1' }] });
    const res = renameInSnapshot(json, 'Rado', 'Rado Novo');
    expect(res.changed).toBe(true);
    const out = JSON.parse(res.json);
    expect(out.dispatch_lines[0].worker_name).toBe('Rado Novo');
    expect(out.dispatch_lines[0].notes).toBe('TICK-1'); // notes never touched
  });

  it('renames KT session line worker names too', () => {
    const json = snap({ kt_lines: [{ worker_name: 'Rado', days: 2 }] });
    const res = renameInSnapshot(json, 'Rado', 'Rado Novo');
    expect(res.changed).toBe(true);
    const out = JSON.parse(res.json);
    expect(out.kt_lines[0].worker_name).toBe('Rado Novo');
    expect(out.kt_lines[0].days).toBe(2);
  });
});

describe('rename counting helpers', () => {
  it('describes the spread of a rename for the dashboard toast', () => {
    expect(describeRename({ entries: 12, bfs: 3, dispatch: 0, support: 0, kt: 0, ot: 1, versions: 9 })).toBe(
      '12 months, 3 BF lines, 1 OT line, 9 versions',
    );
    expect(describeRename({ entries: 1, bfs: 1, dispatch: 2, support: 1, kt: 2, ot: 0, versions: 0 })).toBe(
      '1 month, 1 BF line, 2 dispatch lines, 1 Extra Support line, 2 KT session lines',
    );
  });

  it('reports an empty rename', () => {
    expect(isEmptyRename({ entries: 0, bfs: 0, dispatch: 0, support: 0, kt: 0, ot: 0, versions: 0 })).toBe(true);
    expect(isEmptyRename({ entries: 0, bfs: 0, dispatch: 1, support: 0, kt: 0, ot: 0, versions: 0 })).toBe(false);
    expect(isEmptyRename({ entries: 0, bfs: 0, dispatch: 0, support: 0, kt: 1, ot: 0, versions: 0 })).toBe(false);
  });
});
