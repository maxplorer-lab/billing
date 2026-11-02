/**
 * Worker rename — the string-level half (spec §2.2, §7.1).
 *
 * A worker lives once in the pool (`workers.name`), but every saved month
 * denormalizes that name: `monthly_entries.ft_name`, `entry_bfs.name`,
 * `extra_support_lines.worker_name`, `ot_lines.worker_name` and
 * `dispatch_lines.worker_name` — and every version additionally stores a full
 * JSON snapshot holding all of them. So renaming a worker has to rewrite those
 * copies too, or past months keep showing the old name. Site assignments
 * (`project_workers`) reference the worker by id, so they follow on their own.
 *
 * Matching is by EXACT whole-field value, never a substring: renaming `Ana`
 * can never quietly rewrite `Anabel`, and a free-text "+ Other / New tech…"
 * name is only touched when it is character-for-character the old name.
 */
export interface SnapshotRename {
  /** The snapshot to store — identical to the input when nothing matched. */
  json: string;
  /** True only when at least one name was rewritten. */
  changed: boolean;
}

/** Fields inside a version snapshot that carry a worker name. */
const LINE_KEYS = ['bfs', 'dispatch_lines', 'extra_support', 'kt_lines', 'ot_lines'] as const;

/**
 * Rewrite the worker name inside one stored version snapshot. Unparseable or
 * non-object JSON is returned untouched — a snapshot is a record, so it is
 * never worth corrupting one to rename a field.
 */
export function renameInSnapshot(json: string, from: string, to: string): SnapshotRename {
  if (from === '' || from === to || !json.includes(from)) return { json, changed: false };

  let snap: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { json, changed: false };
    snap = parsed as Record<string, unknown>;
  } catch {
    return { json, changed: false };
  }

  let changed = false;
  const swap = (v: unknown): string => {
    if (v !== from) return typeof v === 'string' ? v : '';
    changed = true;
    return to;
  };

  if (typeof snap.ft_name === 'string') snap.ft_name = swap(snap.ft_name);

  for (const key of LINE_KEYS) {
    const rows = snap[key];
    if (!Array.isArray(rows)) continue;
    const field = key === 'bfs' ? 'name' : 'worker_name';
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const line = row as Record<string, unknown>;
      if (typeof line[field] === 'string') line[field] = swap(line[field]);
    }
  }

  return changed ? { json: JSON.stringify(snap), changed: true } : { json, changed: false };
}

/** How many stored records a rename rewrote — reported back to the dashboard. */
export interface RenameCounts {
  /** Months whose FT name changed (`monthly_entries.ft_name`). */
  entries: number;
  /** Backfill lines renamed. */
  bfs: number;
  /** Dispatch lines renamed. */
  dispatch: number;
  /** Extra Support lines renamed. */
  support: number;
  /** KT session lines renamed. */
  kt: number;
  /** Overtime lines renamed. */
  ot: number;
  /** Saved versions whose JSON snapshot was rewritten. */
  versions: number;
}

/** True when a rename touched nothing at all. */
export function isEmptyRename(c: RenameCounts): boolean {
  return c.entries + c.bfs + c.dispatch + c.support + c.kt + c.ot + c.versions === 0;
}

/** "12 months, 3 BF lines, 1 OT line, 9 versions" — for the dashboard toast. */
export function describeRename(c: RenameCounts): string {
  const parts: string[] = [];
  const add = (n: number, one: string, many = `${one}s`) => {
    if (n > 0) parts.push(`${n} ${n === 1 ? one : many}`);
  };
  add(c.entries, 'month');
  add(c.bfs, 'BF line');
  add(c.dispatch, 'dispatch line');
  add(c.support, 'Extra Support line');
  add(c.kt, 'KT session line', 'KT session lines');
  add(c.ot, 'OT line');
  add(c.versions, 'version');
  return parts.join(', ');
}
