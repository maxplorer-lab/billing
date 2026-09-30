<script lang="ts">
  import { onMount } from 'svelte';
  import { api, ApiError } from '../api';
  import { me, notify } from '../stores';
  import { countryName } from '../../../src/lib/countries';
  import { describeRename, isEmptyRename } from '../../../src/lib/rename';
  import { countryOptions } from '../countries';
  import type { WorkerRow } from '../../../src/lib/api';

  let workers: WorkerRow[] = $state([]);
  let loading = $state(true);
  let editingId: string | null = $state(null);
  let activeCountries = $state<string[]>([]);

  // ── List controls ────────────────────────────────────────────────────────
  let query = $state('');
  /** Retired workers stay out of the way by default; the checkbox opts in. */
  let showRetired = $state(false);
  type SortKey = 'name' | 'country' | 'city' | 'source' | 'status';
  let sortKey: SortKey = $state('country');
  let sortDir: 'asc' | 'desc' = $state('asc');

  const blank = {
    name: '',
    city: '',
    country_code: 'GR',
    source: 'direct' as 'direct' | 'recruiter',
    source_note: '',
  };
  let form = $state({ ...blank });

  let isAdmin = $derived($me?.role === 'admin');
  let countryList = $derived(countryOptions(activeCountries));

  let retiredCount = $derived(workers.filter((w) => w.active !== 1).length);
  let activeCount = $derived(workers.length - retiredCount);

  /**
   * The rendered rows: retired filter + free-text search, then a stable
   * multi-part sort key so equal countries/cities keep a sensible order
   * (country → city → name, and so on).
   */
  let rows = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const sourceLabel = (w: WorkerRow) => (w.source === 'recruiter' ? 'recruiter' : 'direct');
    const matches = (w: WorkerRow) =>
      q === '' ||
      w.name.toLowerCase().includes(q) ||
      w.city.toLowerCase().includes(q) ||
      w.country_code.toLowerCase().includes(q) ||
      countryName(w.country_code).toLowerCase().includes(q) ||
      sourceLabel(w).includes(q);

    const key = (w: WorkerRow): string => {
      switch (sortKey) {
        case 'country':
          return `${w.country_code} ${w.city} ${w.name}`;
        case 'city':
          return `${w.city} ${w.country_code} ${w.name}`;
        case 'source':
          return `${sourceLabel(w)} ${w.name}`;
        case 'status':
          return `${w.active === 1 ? '0' : '1'} ${w.name}`;
        default:
          return w.name;
      }
    };

    const dir = sortDir === 'asc' ? 1 : -1;
    return workers
      .filter((w) => (showRetired || w.active === 1) && matches(w))
      .sort((a, b) => key(a).localeCompare(key(b), undefined, { sensitivity: 'base' }) * dir);
  });

  function toggleSort(k: SortKey) {
    if (sortKey === k) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
    else {
      sortKey = k;
      sortDir = 'asc';
    }
  }

  function arrow(k: SortKey): string {
    if (sortKey !== k) return '';
    return sortDir === 'asc' ? '▲' : '▼';
  }

  /** Initials for the avatar chip — first + last word, at most two letters. */
  function initials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    const first = parts[0][0] ?? '';
    const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '';
    return (first + last).toUpperCase();
  }

  onMount(load);

  async function load() {
    loading = true;
    try {
      const [w, s] = await Promise.all([api.workers(), api.settings()]);
      workers = w.workers;
      activeCountries = s.active_countries;
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load workers', 'error');
    } finally {
      loading = false;
    }
  }

  function startCreate() {
    editingId = null;
    form = { ...blank };
  }

  function startEdit(w: WorkerRow) {
    editingId = w.id;
    form = {
      name: w.name,
      city: w.city,
      country_code: w.country_code,
      source: w.source === 'recruiter' ? 'recruiter' : 'direct',
      source_note: w.source_note,
    };
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    const body = {
      name: form.name.trim(),
      city: form.city.trim(),
      country_code: form.country_code,
      source: form.source,
      source_note: form.source_note.trim(),
    };
    try {
      if (editingId) {
        const res = await api.updateWorker(editingId, { ...body, active: 1 });
        // §2.2: a rename is applied to every saved month and version too, so say
        // exactly what moved instead of a bare "updated".
        notify(
          res.renamed && !isEmptyRename(res.renamed)
            ? `Renamed to ${body.name} everywhere — ${describeRename(res.renamed)} updated`
            : 'Worker updated',
        );
      } else {
        await api.createWorker(body.name, body.city, body.country_code, body.source, body.source_note);
        notify(`${body.name} onboarded (${body.country_code})`);
      }
      editingId = null;
      form = { ...blank };
      await load();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Save failed', 'error');
    }
  }

  async function toggleRetired(w: WorkerRow) {
    try {
      await api.updateWorker(w.id, {
        name: w.name,
        city: w.city,
        country_code: w.country_code,
        source: w.source,
        source_note: w.source_note,
        active: w.active === 1 ? 0 : 1,
      });
      await load();
      notify(w.active === 1 ? `${w.name} retired` : `${w.name} reactivated`);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Update failed', 'error');
    }
  }
</script>

<div class="head">
  <div>
    <h1>Workers</h1>
    <p class="sub">
      System-wide pool of onboarded workers. Sites pick main + backfill workers from this pool, filtered by the site's country. Retired
      workers keep their history but are never offered for new assignments.
    </p>
    <p class="sub rename-note">
      Renaming a worker updates their name <b>everywhere</b> — every month they appear in, on past entries and saved
      versions alike — not just this list.
    </p>
  </div>
  <div class="stats">
    <span class="stat"><b>{activeCount}</b> active</span>
    <span class="stat off"><b>{retiredCount}</b> retired</span>
  </div>
</div>

{#if isAdmin}
  <div class="card">
    <h2>{editingId ? 'Edit worker' : 'Onboard a worker'}</h2>
    <form onsubmit={save}>
      <div class="row">
        <label class="grow">Full name<input bind:value={form.name} required placeholder="e.g. Anastasios Papadopoulos" /></label>
        <label class="grow">City<input bind:value={form.city} placeholder="e.g. Thessaloniki" /></label>
      </div>
      <div class="row">
        <label>Country
          <select bind:value={form.country_code}>
            {#each countryList as c (c.code)}
              <option value={c.code}>{c.name} ({c.code})</option>
            {/each}
          </select>
        </label>
        <label>Source
          <select bind:value={form.source}>
            <option value="direct">Direct</option>
            <option value="recruiter">Recruiter</option>
          </select>
        </label>
        {#if form.source === 'recruiter'}
          <label class="grow">Recruiter / note (internal only)<input bind:value={form.source_note} placeholder="e.g. Acme Recruitment" /></label>
        {/if}
      </div>
      <div class="row">
        <button type="submit" disabled={!form.name.trim()}>{editingId ? 'Save changes' : 'Onboard worker'}</button>
        {#if editingId}<button type="button" class="ghost" onclick={() => (editingId = null)}>Cancel</button>{/if}
        {#if !editingId}<button type="button" class="ghost" onclick={startCreate}>Clear form</button>{/if}
      </div>
    </form>
  </div>
{/if}

<div class="card">
  <div class="toolbar">
    <input class="search" type="search" placeholder="Search name, city or country…" bind:value={query} aria-label="Search workers" />
    <label class="check" title="Include retired workers in the list — they are hidden by default">
      <input type="checkbox" bind:checked={showRetired} />
      Show retired ({retiredCount})
    </label>
    <span class="shown">{rows.length} of {workers.length} shown</span>
  </div>

  {#if loading}
    <p class="empty">Loading…</p>
  {:else if workers.length === 0}
    <p class="empty">No workers onboarded yet.</p>
  {:else if rows.length === 0}
    <p class="empty">
      No {showRetired ? '' : 'active '}workers match “{query.trim()}”.{showRetired ? '' : ' Tick “Show retired” to include retired ones.'}
    </p>
  {:else}
    <div class="table-wrap">
      <table class="workers">
        <thead>
          <tr>
            <th class="sortable" onclick={() => toggleSort('name')} title="Sort by name">Worker <span class="arrow">{arrow('name')}</span></th>
            <th class="sortable" onclick={() => toggleSort('country')} title="Sort by country">Country <span class="arrow">{arrow('country')}</span></th>
            <th class="sortable" onclick={() => toggleSort('city')} title="Sort by city">City <span class="arrow">{arrow('city')}</span></th>
            <th class="sortable" onclick={() => toggleSort('source')} title="Sort by source">Source <span class="arrow">{arrow('source')}</span></th>
            <th class="sortable" onclick={() => toggleSort('status')} title="Sort by status">Status <span class="arrow">{arrow('status')}</span></th>
            {#if isAdmin}<th class="actions-col"></th>{/if}
          </tr>
        </thead>
        <tbody>
          {#each rows as w (w.id)}
            <tr class:retired={w.active !== 1}>
              <td class="worker">
                <span class="avatar" aria-hidden="true">{initials(w.name)}</span>
                <span class="who">{w.name}</span>
              </td>
              <td>
                <span class="chip cc" title={countryName(w.country_code)}>{w.country_code}</span>
                <span class="cc-name">{countryName(w.country_code)}</span>
              </td>
              <td>{w.city || '—'}</td>
              <td>
                {#if w.source === 'recruiter'}
                  <span class="chip src-recruiter">recruiter</span>
                  {#if w.source_note}<span class="note">{w.source_note}</span>{/if}
                {:else}
                  <span class="chip src-direct">direct</span>
                {/if}
              </td>
              <td>
                <span class="status" class:off={w.active !== 1}>{w.active === 1 ? 'Active' : 'Retired'}</span>
              </td>
              {#if isAdmin}
                <td class="actions">
                  <button class="ghost mini" onclick={() => startEdit(w)}>Edit</button>
                  <button class="ghost mini" onclick={() => toggleRetired(w)}>{w.active === 1 ? 'Retire' : 'Reactivate'}</button>
                </td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    flex-wrap: wrap;
  }
  .head h1 { margin: 0 0 0.15rem; }
  .sub {
    margin: 0;
    max-width: 62ch;
    font-size: 0.85rem;
    color: var(--ink-soft);
  }
  /* The rename notice sits under the pool blurb, a shade quieter than it. */
  .rename-note {
    margin-top: 0.25rem;
    font-size: 0.8rem;
    opacity: 0.85;
  }
  .stats { display: flex; gap: 0.5rem; }
  .stat {
    background: var(--green-300);
    color: var(--green-900);
    border-radius: 999px;
    padding: 0.2rem 0.7rem;
    font-size: 0.82rem;
    white-space: nowrap;
  }
  .stat b { font-size: 0.92rem; }
  .stat.off { background: var(--cream-100); border: 1px solid var(--border); color: var(--ink-soft); }

  .toolbar {
    display: flex;
    align-items: center;
    gap: 1rem;
    flex-wrap: wrap;
    margin-bottom: 0.7rem;
    padding-bottom: 0.6rem;
    border-bottom: 1px solid var(--border);
  }
  .toolbar .search { flex: 1 1 16rem; min-width: 12rem; }
  .toolbar .check {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 0.85rem;
    font-weight: 400;
    white-space: nowrap;
    cursor: pointer;
  }
  .toolbar .check input { accent-color: var(--green-900); margin: 0; }
  .shown { margin-left: auto; font-size: 0.78rem; color: var(--ink-soft); white-space: nowrap; }

  .table-wrap { overflow-x: auto; }
  table.workers {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.88rem;
  }
  table.workers th {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--cream-100);
    text-align: left;
    font-size: 0.74rem;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: var(--ink-soft);
    padding: 0.45rem 0.6rem;
    border-bottom: 1px solid var(--green-300);
    white-space: nowrap;
  }
  table.workers th.sortable {
    cursor: pointer;
    user-select: none;
  }
  table.workers th.sortable:hover { color: var(--green-900); }
  .arrow { font-size: 0.6rem; opacity: 0.85; }
  table.workers td {
    padding: 0.42rem 0.6rem;
    border-bottom: 1px solid var(--border);
    vertical-align: middle;
  }
  table.workers tbody tr:hover { background: var(--cream-100); }
  table.workers tr.retired td { opacity: 0.62; }

  .worker { display: flex; align-items: center; gap: 0.55rem; }
  .avatar {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.7rem;
    height: 1.7rem;
    flex: 0 0 auto;
    border-radius: 50%;
    background: var(--green-300);
    color: var(--green-900);
    font-size: 0.7rem;
    font-weight: 700;
    letter-spacing: 0.02em;
  }
  .who { font-weight: 600; }
  .cc-name { font-size: 0.82rem; color: var(--ink-soft); }
  .note { font-size: 0.78rem; color: var(--ink-soft); }
  .chip.cc { font-weight: 700; }
  .chip.src-direct { background: var(--cream-100); border: 1px solid var(--border); color: var(--ink-soft); }
  .chip.src-recruiter { background: var(--green-600); color: #fff; }
  .status {
    display: inline-block;
    border-radius: 999px;
    padding: 0.1rem 0.55rem;
    font-size: 0.75rem;
    background: var(--green-300);
    color: var(--green-900);
  }
  .status.off { background: var(--danger-bg); color: var(--danger); }
  .actions { text-align: right; white-space: nowrap; }
  .mini { padding: 0.15rem 0.45rem; font-size: 0.78rem; }
</style>
