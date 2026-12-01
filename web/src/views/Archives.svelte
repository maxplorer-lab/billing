<script lang="ts">
  import { onMount } from 'svelte';
  import { api, ApiError } from '../api';
  import { notify } from '../stores';
  import { monthLabel, fmtDateTime } from '../format';
  import type { VersionDetail } from '../../../src/lib/api';

  interface ArchiveData {
    windowStart: string;
    frozen: {
      entry_id: string;
      project_id: string;
      project_name: string;
      currency: string;
      month: string;
      current_version: number;
      updated_at: string;
    }[];
    archivedVersions: {
      version: number;
      entry_id: string;
      project_name: string;
      currency: string;
      month: string;
      created_by: string | null;
      created_at: string;
      archived_at: string | null;
    }[];
  }

  let clients: { id: string; name: string }[] = $state([]);
  let clientId = $state('');
  let data: ArchiveData | null = $state(null);
  let loading = $state(true);
  let openSnapshot = $state<{ title: string; currency: string; v: number; detail: VersionDetail } | null>(null);
  let openSnap = $derived(openSnapshot?.detail.snapshot ?? null);

  /** Snapshot cost line: unit price × qty, reading the pre-0013 amount_minor/multiplier keys too. */
  function snapCost(l: { unit_minor?: number; qty?: number; amount_minor?: number; multiplier?: number }) {
    const unit = l.unit_minor ?? l.amount_minor ?? 0;
    const qty = l.qty ?? l.multiplier ?? 1;
    return { unit, qty, amount: Math.round(unit * qty) };
  }

  onMount(async () => {
    try {
      clients = (await api.clients()).clients;
      if (clients.length > 0) {
        clientId = clients[0].id;
        await load();
      }
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load', 'error');
    } finally {
      loading = false;
    }
  });

  async function load() {
    if (!clientId) return;
    loading = true;
    openSnapshot = null;
    try {
      data = await callArchives(clientId);
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load archives', 'error');
    } finally {
      loading = false;
    }
  }

  async function callArchives(id: string): Promise<ArchiveData> {
    const res = await fetch(`/api/archives?client_id=${encodeURIComponent(id)}`, { credentials: 'same-origin' });
    if (!res.ok) throw new ApiError(res.status, 'Failed to load archives');
    return (await res.json()) as ArchiveData;
  }

  async function viewFrozen(entryId: string, projectName: string, currency: string, month: string, version: number) {
    try {
      const detail = await api.version(entryId, version);
      openSnapshot = { title: `${projectName} — ${monthLabel(month)} (frozen, v${version})`, currency, v: version, detail };
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load snapshot', 'error');
    }
  }

  async function viewArchived(v: ArchiveData['archivedVersions'][number]) {
    try {
      const detail = await api.version(v.entry_id, v.version);
      openSnapshot = {
        title: `${v.project_name} — ${monthLabel(v.month)} (archived v${v.version})`,
        currency: v.currency,
        v: v.version,
        detail,
      };
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load snapshot', 'error');
    }
  }

  function money(minor: number, currency: string) {
    return new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(minor / 100);
  }
</script>

<h1>Archives</h1>
<p class="empty">
  Months older than the current + previous 2 are frozen automatically and shown read-only.
  Versions archived manually from a month's History appear with their snapshot.
</p>

{#if clients.length > 0}
  <div class="row">
    <select bind:value={clientId} onchange={load} aria-label="Client">
      {#each clients as c (c.id)}
        <option value={c.id}>{c.name}</option>
      {/each}
    </select>
  </div>
{/if}

{#if loading}
  <p class="empty">Loading…</p>
{:else if data}
  <div class="card">
    <h2>Frozen months (automatic)</h2>
    {#if data.frozen.length === 0}
      <p class="empty">Nothing frozen yet for this client.</p>
    {:else}
      <table class="grid">
        <thead><tr><th>Site</th><th>Month</th><th>Version</th><th>Last saved</th><th></th></tr></thead>
        <tbody>
          {#each data.frozen as f (f.entry_id)}
            <tr>
              <td>{f.project_name}</td>
              <td>{monthLabel(f.month)}</td>
              <td>v{f.current_version}</td>
              <td>{fmtDateTime(f.updated_at)}</td>
              <td class="num">
                <button class="ghost mini" onclick={() => viewFrozen(f.entry_id, f.project_name, f.currency, f.month, f.current_version)}>View snapshot</button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>

  <div class="card">
    <h2>Manually archived versions</h2>
    {#if data.archivedVersions.length === 0}
      <p class="empty">No manually archived versions yet — use the Archive button in a month's History.</p>
    {:else}
      <table class="grid">
        <thead><tr><th>Site</th><th>Month</th><th>Version</th><th>Saved</th><th>By</th><th>Archived</th><th></th></tr></thead>
        <tbody>
          {#each data.archivedVersions as v (v.entry_id + ':' + v.version)}
            <tr>
              <td>{v.project_name}</td>
              <td>{monthLabel(v.month)}</td>
              <td>v{v.version}</td>
              <td>{fmtDateTime(v.created_at)}</td>
              <td>{v.created_by ?? '—'}</td>
              <td>{fmtDateTime(v.archived_at)}</td>
              <td class="num"><button class="ghost mini" onclick={() => viewArchived(v)}>View snapshot</button></td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>

  {#if openSnapshot}
    <div class="card snapshot">
      <div class="row spread">
        <h2>{openSnapshot.title}</h2>
        <button class="ghost" onclick={() => (openSnapshot = null)}>Close</button>
      </div>
      <p class="empty">Read-only snapshot · saved {fmtDateTime(openSnapshot.detail.createdAt)} by {openSnapshot.detail.createdBy ?? '—'}</p>
      {#if openSnap}
        <p>Work Days {openSnap.work_days} · PH {openSnap.public_holidays} · FT Leave {openSnap.ft_leave} · FT Days {openSnap.ft_days_worked} · FT {openSnap.ft_name || '—'} · Missed Coverage {openSnap.missed_coverage}</p>
        {#each openSnap.bfs as b}
          <p>BF: {b.name || '(unnamed)'} — {b.days_worked} days</p>
        {/each}
        {#each openSnap.extra_support as l}
          <p>Support: {l.worker_name || '(unnamed)'} — {l.days} d{(l.multiplier ?? 1) !== 1 ? ' × ' + l.multiplier : ''} × {money(l.rate_minor, openSnapshot.currency)}</p>
        {/each}
        {#each openSnap.kt_lines ?? [] as l}
          <p>KT session: {l.worker_name || '(unnamed)'} — {l.days} d × {money(l.rate_minor, openSnapshot.currency)}</p>
        {/each}
        {#each openSnap.ot_lines as l}
          <p>
            OT: {l.worker_name || '(unnamed)'} — {l.ot_type} {l.quantity} × {l.multiplier}{l.rate_minor > 0
              ? ` @ ${money(l.rate_minor, openSnapshot.currency)}`
              : ''} = {money(l.amount_minor, openSnapshot.currency)}
          </p>
        {/each}
        {#each openSnap.additional_costs ?? [] as l}
          {@const c = snapCost(l)}
          <p>Additional cost: {l.label || '(no description)'} — {money(c.unit, openSnapshot.currency)} × {c.qty} = {money(c.amount, openSnapshot.currency)}</p>
        {/each}
        {#if (openSnap.extra_costs_minor ?? 0) > 0}<p>Additional cost (pre-0010 single amount): {money(openSnap.extra_costs_minor ?? 0, openSnapshot.currency)}</p>{/if}
        {#if openSnap.notes}<p>Notes: {openSnap.notes}</p>{/if}
      {/if}
    </div>
  {/if}
{/if}

<style>
  .card { margin-top: 0.8rem; }
  .mini { padding: 0.15rem 0.45rem; font-size: 0.78rem; }
  .snapshot { border-color: var(--green-300); background: var(--cream-100); }
  .snapshot p { margin: 0.15rem 0; font-size: 0.9rem; }
</style>
