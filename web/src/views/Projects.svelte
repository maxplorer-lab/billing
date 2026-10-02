<script lang="ts">
  import { onMount } from 'svelte';
  import { api, ApiError } from '../api';
  import { me, notify, view } from '../stores';
  import type { ClientRow, ProjectListItem, ProjectRow, WorkerRow } from '../../../src/lib/api';
  import { countryOptions } from '../countries';
  import { fmtMoney, monthLabel } from '../format';

  let clients: ClientRow[] = $state([]);
  let clientId = $state('');
  let projects: ProjectListItem[] = $state([]);
  let loading = $state(false);
  let showArchived = $state(false);

  let editing: ProjectRow | null = $state(null);
  let creating = $state(false);

  const blank = {
    name: '',
    address: '',
    country_code: 'GR',
    billing_type: 'monthly' as 'monthly' | 'daily' | 'dispatch',
    currency: 'EUR' as 'EUR' | 'USD' | 'GBP',
    rate: '',
    main_worker_id: '',
    bf_worker_ids: [] as string[],
    apply_past_months: false,
  };
  let form = $state({ ...blank });

  /** Months this site already holds an entry for — the "apply backwards" targets. */
  let siteMonths: string[] = $state([]);
  /** The subset actually pushed backwards; defaults to every existing month. */
  let applyMonths: string[] = $state([]);

  // Global workers pool (managed on the Workers page) for the assignment pickers.
  let workers: WorkerRow[] = $state([]);
  let activeCountries = $state<string[]>([]);

  let { initialClientId = undefined }: { initialClientId?: string } = $props();

  let isAdmin = $derived($me?.role === 'admin');
  let countryList = $derived(countryOptions(activeCountries));

  /**
   * Pool workers matching the form's country; retired workers stay hidden
   * unless they are already assigned to this site (so an existing assignment is
   * never silently dropped by opening the editor).
   */
  let countryWorkers = $derived(
    workers.filter(
      (w) =>
        w.country_code === form.country_code &&
        (w.active === 1 || w.id === form.main_worker_id || form.bf_worker_ids.includes(w.id)),
    ),
  );
  let mainOptions = $derived(countryWorkers.filter((w) => w.id === form.main_worker_id || !form.bf_worker_ids.includes(w.id)));
  let bfOptions = $derived(countryWorkers.filter((w) => w.id === form.main_worker_id ? false : true));

  let mainName = $derived(workers.find((w) => w.id === form.main_worker_id)?.name ?? '');

  onMount(async () => {
    try {
      const [cs, ws, s] = await Promise.all([api.clients(), api.workers(), api.settings()]);
      clients = cs.clients;
      workers = ws.workers;
      activeCountries = s.active_countries;
      if (initialClientId && clients.some((c) => c.id === initialClientId)) clientId = initialClientId;
      else if (clients.length > 0) clientId = clients[0].id;
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load data', 'error');
    }
  });

  $effect(() => {
    if (clientId) void loadProjects(clientId);
  });

  async function loadProjects(id: string) {
    loading = true;
    try {
      projects = (await api.projects(id)).projects;
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load sites', 'error');
    } finally {
      loading = false;
    }
  }

  async function refreshWorkers() {
    try {
      workers = (await api.workers()).workers;
    } catch {
      // pool is best-effort; pickers just show what we have
    }
  }

  async function startCreate() {
    creating = true;
    editing = null;
    siteMonths = [];
    applyMonths = [];
    form = { ...blank, bf_worker_ids: [] };
    await refreshWorkers();
  }

  async function startEdit(p: ProjectRow) {
    editing = p;
    creating = false;
    let main = '';
    let bfs: string[] = [];
    siteMonths = [];
    applyMonths = [];
    try {
      const detail = await api.project(p.id);
      await refreshWorkers();
      const rows = detail.projectWorkers ?? [];
      main = rows.find((r) => r.role === 'main')?.id ?? '';
      bfs = rows.filter((r) => r.role === 'bf').map((r) => r.id);
      siteMonths = detail.months ?? [];
      applyMonths = [...siteMonths];
    } catch {
      // assignment detail is best-effort; the site fields still load
    }
    form = {
      name: p.name,
      address: p.address,
      country_code: p.country_code,
      billing_type: p.billing_type,
      currency: p.currency,
      rate: p.rate_minor === 0 ? '' : (p.rate_minor / 100).toFixed(2),
      main_worker_id: main,
      bf_worker_ids: bfs,
      apply_past_months: false,
    };
  }

  function parseMoney(v: string): number {
    const n = parseFloat(v.replace(',', '.'));
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.round(n * 100);
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    const body = {
      name: form.name.trim(),
      address: form.address.trim(),
      country_code: form.country_code,
      billing_type: form.billing_type,
      currency: form.currency,
      rate_minor: parseMoney(form.rate),
      main_worker_id: form.main_worker_id || null,
      bf_worker_ids: form.bf_worker_ids,
    };
    try {
      if (editing) {
        const out = await api.updateProject(editing.id, {
          ...body,
          client_id: editing.client_id,
          apply_past_months: form.apply_past_months,
          apply_months: form.apply_past_months ? applyMonths : [],
        });
        const applied = out.applied_past ?? 0;
        notify(
          form.apply_past_months && applied > 0
            ? `Site updated — applied to ${applied} month${applied === 1 ? '' : 's'}`
            : 'Site updated — existing months keep their saved values',
        );
      } else {
        await api.createProject({ ...body, client_id: clientId });
        notify('Site created');
      }
      creating = false;
      editing = null;
      form.apply_past_months = false;
      await loadProjects(clientId);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Save failed', 'error');
    }
  }

  async function toggleArchive(p: ProjectRow) {
    try {
      if (p.archived) await api.unarchiveProject(p.id);
      else await api.archiveProject(p.id);
      notify(p.archived ? 'Site restored' : 'Site archived');
      await loadProjects(clientId);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Archive failed', 'error');
    }
  }

  async function remove(p: ProjectRow) {
    if (!confirm(`Delete site "${p.name}"? Only possible while it has no monthly data.`)) return;
    try {
      await api.deleteProject(p.id);
      notify('Site deleted');
      await loadProjects(clientId);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Delete failed', 'error');
    }
  }


</script>

{#if !isAdmin}
  <p class="empty">Only admins can manage sites.</p>
{:else}
  <div class="head">
    <h1>Sites</h1>
    <div class="row">
      <select bind:value={clientId} aria-label="Client">
        {#each clients as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
      </select>
      {#if isAdmin}
        <button onclick={startCreate}>New site</button>
      {/if}
    </div>
  </div>

  <div class="card">
    <label class="archived-toggle"><input type="checkbox" bind:checked={showArchived} /> Show archived</label>
    {#if loading}
      <p class="empty">Loading…</p>
    {:else if projects.length === 0}
      <p class="empty">No sites for this client yet.</p>
    {:else}
      <table>
        <thead>
          <tr>
            <th>Name</th><th>Address</th><th>CC</th><th>Billing</th><th class="num">Rate</th><th>Main worker</th><th>BFs</th><th></th>
          </tr>
        </thead>
        <tbody>
          {#each projects.filter((p) => showArchived || !p.archived) as p (p.id)}
            <tr class:dimmed={!!p.archived}>
              <td>{p.name} {#if p.archived}<span class="chip">archived</span>{/if}</td>
              <td>{p.address || '—'}</td>
              <td><span class="chip">{p.country_code}</span></td>
              <td>{p.billing_type === 'monthly' ? 'Monthly' : p.billing_type === 'daily' ? 'Daily' : 'Dispatch'}</td>
              <td class="num">{fmtMoney(p.rate_minor, p.currency)}</td>
              <td>{p.main || '—'}</td>
              <td>{p.bfs.length}</td>
              <td class="num">
                <div class="row" style="justify-content: flex-end;">
                  {#if isAdmin}
                    <button class="ghost" onclick={() => startEdit(p)}>Edit</button>
                    <button class="ghost" onclick={() => toggleArchive(p)}>{p.archived ? 'Restore' : 'Archive'}</button>
                    <button class="bin" title="Delete site" onclick={() => remove(p)}>🗑</button>
                  {/if}
                </div>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>

  {#if creating || editing}
    <div class="card editor">
      <h2>{editing ? `Edit ${editing.name}` : 'New site'}</h2>
      {#if editing}
        <p class="banner">New months pick these values up automatically. Saved months keep what they stored unless you apply backwards below.</p>
      {/if}
      {#if editing}
        <div class="apply-panel">
          <label
            class="check apply-past"
            title="Correction tool: pushes the new rate, billing type and main worker into the months you tick below. Leave off in normal operation."
          >
            <input type="checkbox" bind:checked={form.apply_past_months} />
            Apply backwards (correction tool — overwrites saved months)
          </label>
          {#if form.apply_past_months}
            {#if siteMonths.length === 0}
              <p class="empty">No saved months for this site yet — there is nothing to apply backwards.</p>
            {:else}
              <div class="apply-months">
                <div class="row spread">
                  <span class="empty">
                    {applyMonths.length} of {siteMonths.length} month{siteMonths.length === 1 ? '' : 's'} selected
                  </span>
                  <span class="row">
                    <button type="button" class="ghost mini" onclick={() => (applyMonths = [...siteMonths])}>All</button>
                    <button type="button" class="ghost mini" onclick={() => (applyMonths = [])}>None</button>
                  </span>
                </div>
                <div class="month-chips">
                  {#each siteMonths as m (m)}
                    <label class="chip-tick">
                      <input
                        type="checkbox"
                        checked={applyMonths.includes(m)}
                        onchange={(e) => {
                          const on = (e.currentTarget as HTMLInputElement).checked;
                          applyMonths = on ? [...applyMonths, m] : applyMonths.filter((x) => x !== m);
                        }}
                      />
                      {monthLabel(m)}
                    </label>
                  {/each}
                </div>
                <p class="empty">
                  Rate, billing type and main worker are pushed into the ticked months only. Site names need no such sweep — every month reads
                  them live from the site.
                </p>
              </div>
            {/if}
          {/if}
        </div>
      {/if}
      <form onsubmit={save}>
        <div class="row">
          <label class="grow">Name<input bind:value={form.name} required /></label>
          <label class="grow">Site address<input bind:value={form.address} /></label>
        </div>
        <div class="row">
          <label>Country
            <select bind:value={form.country_code} title="Filters the worker lists">
              {#each countryList as c (c.code)}<option value={c.code}>{c.name} ({c.code})</option>{/each}
            </select>
          </label>
          <label>Billing type
            <select
              bind:value={form.billing_type}
              onchange={() => {
                // §2.3 dispatch: no primary worker — clear any chosen main worker.
                if (form.billing_type === 'dispatch') form.main_worker_id = '';
              }}
            >
              <option value="monthly">Monthly</option>
              <option value="daily">Daily</option>
              <option value="dispatch">Dispatch (on request)</option>
            </select>
          </label>
          <label>Currency
            <select bind:value={form.currency}>
              <option>EUR</option><option>USD</option><option>GBP</option>
            </select>
          </label>
          <label>{form.billing_type === 'monthly' ? 'Monthly rate' : form.billing_type === 'daily' ? 'Daily rate' : 'Daily rate (dispatch)'}
            <input class="num" inputmode="decimal" bind:value={form.rate} placeholder="0.00" />
          </label>
        </div>
        {#if form.billing_type === 'dispatch'}
          <p class="empty">
            Dispatch sites have no full-time worker — they are only linked to the workers below, and each month records the days each worker was
            dispatched (with an optional ticket note).
          </p>
        {:else}
          <div class="row">
            <label class="grow">Main worker
              <select bind:value={form.main_worker_id}>
                <option value="">— none —</option>
                {#each mainOptions as w (w.id)}<option value={w.id}>{w.name}{w.city ? ` · ${w.city}` : ''} ({w.country_code})</option>{/each}
              </select>
            </label>
          </div>
          {#if form.main_worker_id}
            <p class="empty">Main worker for new months: <strong>{mainName}</strong></p>
          {/if}
        {/if}
        {#if countryWorkers.length > 0}
          <fieldset class="bf-picker">
            <legend>{form.billing_type === 'dispatch' ? 'Linked workers' : 'Backfill workers'} ({form.country_code})</legend>
            {#each bfOptions as w (w.id)}
              <label class="check">
                <input
                  type="checkbox"
                  checked={form.bf_worker_ids.includes(w.id)}
                  onchange={(e) => {
                    const on = (e.currentTarget as HTMLInputElement).checked;
                    form.bf_worker_ids = on ? [...form.bf_worker_ids, w.id] : form.bf_worker_ids.filter((id) => id !== w.id);
                  }}
                />
                {w.name}{w.city ? ` · ${w.city}` : ''}
              </label>
            {/each}
          </fieldset>
        {:else}
          <p class="empty">No workers onboarded for {form.country_code} yet — use the Workers button.</p>
        {/if}
        <div class="row">
          <button type="submit" disabled={!form.name.trim()}>Save site</button>
          <button type="button" class="ghost" onclick={() => { creating = false; editing = null; }}>Cancel</button>
        </div>
      </form>
    </div>
  {/if}
{/if}

<style>
  .dimmed { opacity: 0.6; }
  .editor { margin-top: 0.9rem; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
  .archived-toggle {
    flex-direction: row;
    align-items: center;
    gap: 0.4rem;
    margin-bottom: 0.6rem;
  }
  .bf-picker {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem 1rem;
    border: 1px solid var(--green-300);
    border-radius: 8px;
    padding: 0.5rem 0.75rem;
    margin: 0 0 0.75rem;
  }
  .bf-picker legend { font-size: 0.82rem; color: var(--ink-soft); padding: 0 0.3rem; }
  .check { display: inline-flex; align-items: center; gap: 0.3rem; font-weight: 400; }
  .apply-panel {
    background: var(--cream-100);
    border: 1px solid var(--green-300);
    border-radius: var(--radius);
    padding: 0.5rem 0.7rem;
    margin-bottom: 0.75rem;
  }
  .apply-months {
    margin-top: 0.5rem;
    border-top: 1px dashed var(--border);
    padding-top: 0.45rem;
  }
  .month-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem 0.5rem;
    margin: 0.4rem 0;
  }
  .chip-tick {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font-size: 0.82rem;
    font-weight: 400;
    background: #fff;
    border: 1px solid var(--green-300);
    border-radius: 999px;
    padding: 0.12rem 0.6rem;
    white-space: nowrap;
    cursor: pointer;
  }
  .chip-tick input { accent-color: var(--green-900); margin: 0; }
  .mini { padding: 0.15rem 0.45rem; font-size: 0.78rem; }
</style>
