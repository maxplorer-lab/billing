<script lang="ts">
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { api, ApiError } from '../api';
  import { dashContext, me, notify, view } from '../stores';
  import { currentMonthUtc, isFrozenMonth, monthChoices, shiftMonth } from '../lib/month';
  import { monthLabel } from '../format';
  import type { ClientRow, ProjectRow } from '../../../src/lib/api';
  import EntryForm from './EntryForm.svelte';

  let clients: ClientRow[] = $state([]);
  let clientId = $state('');
  let projects: ProjectRow[] = $state([]);
  let projectId = $state('');
  // The month the user is working on. First visit this session defaults to
  // current − 1 (billing happens for the month just ended, §1); after that the
  // selection is sticky for the whole session — navigating away and back never
  // resets it, and exactly one month is selected at a time.
  let month = $state(get(dashContext).month || shiftMonth(currentMonthUtc(), -1));

  let loading = $state(true);

  let isAdmin = $derived($me?.role === 'admin');
  let frozen = $derived(isFrozenMonth(month));
  let selectedClient = $derived(clients.find((c) => c.id === clientId) ?? null);

  onMount(async () => {
    try {
      clients = (await api.clients()).clients;
      if (clients.length > 0) {
        // Restore this session's working context (client + month + site) so the
        // Dashboard resumes exactly where the user left it.
        const ctx = get(dashContext);
        if (ctx.clientId && clients.some((c) => c.id === ctx.clientId)) {
          clientId = ctx.clientId;
          projectId = ctx.projectId;
        } else {
          clientId = clients[0].id;
        }
        await loadProjects();
      }
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load', 'error');
    } finally {
      loading = false;
    }
  });

  // Persist the working context on every change, in one place.
  $effect(() => {
    dashContext.set({ clientId, month, projectId });
  });

  async function loadProjects() {
    if (!clientId) return;
    try {
      // Archived sites are managed on the Sites page; they accept no new months,
      // so they stay out of the working Dashboard. Their historical data still
      // appears on the Archives page and in past-month client exports.
      projects = (await api.projects(clientId)).projects.filter((p) => !p.archived);
      if (!projects.some((p) => p.id === projectId)) projectId = projects[0]?.id ?? '';
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load sites', 'error');
    }
  }

  function onClientChange() {
    projectId = '';
    loadProjects();
  }

  function openSummary(clientId_: string) {
    view.set({ name: 'summary', clientId: clientId_, month });
  }
</script>

<div class="row spread">
  <h1>Dashboard</h1>
  <div class="row">
    <select bind:value={clientId} onchange={onClientChange} aria-label="Client">
      {#each clients as c (c.id)}
        <option value={c.id}>{c.name}</option>
      {/each}
    </select>
    <select bind:value={month} aria-label="Month">
      {#each monthChoices() as m}
        <option value={m}>{monthLabel(m)}</option>
      {/each}
    </select>
    {#if selectedClient}
      <button class="ghost" onclick={() => openSummary(clientId)}>Client Preview</button>
    {/if}
  </div>
</div>

{#if loading}
  <p class="empty">Loading…</p>
{:else if clients.length === 0}
  <div class="banner">No clients yet{isAdmin ? ' — create one on the Clients page.' : '. Ask an admin to create one.'}</div>
{:else if projects.length === 0}
  <div class="banner">No sites for this client{isAdmin ? ' — add one on the Sites page.' : ' yet.'}</div>
{:else}
  {#if frozen}
    <div class="banner">🗓 {monthLabel(month)} is a frozen archive — read-only. Older months beyond the current + previous 2 can no longer be edited.</div>
  {/if}
  <div class="dash">
    <aside class="card sitelist">
      <h2>Sites</h2>
      {#each projects as p (p.id)}
        <button class="ghost site" class:sel={p.id === projectId} onclick={() => (projectId = p.id)}>
          <span class="site-name">{p.name}</span>
          <span class="site-sub">{p.billing_type === 'monthly' ? 'Monthly' : p.billing_type === 'daily' ? 'Daily' : 'Dispatch'}{p.archived ? ' · archived' : ''}</span>
        </button>
      {/each}
    </aside>
    <section class="grow">
      {#if projectId}
        <EntryForm projectId={projectId} {month} {frozen} />
      {:else}
        <p class="empty">Select a site.</p>
      {/if}
    </section>
  </div>
{/if}

<style>
  .dash {
    display: grid;
    grid-template-columns: 15rem 1fr;
    gap: 1rem;
    align-items: start;
  }
  .sitelist {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  button.site {
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
  }
  button.site.sel {
    background: var(--cream-100);
    border-color: var(--green-600);
    color: var(--green-900);
  }
  .site-sub {
    font-size: 0.75rem;
    opacity: 0.7;
  }
  @media (max-width: 900px) {
    .dash {
      grid-template-columns: 1fr;
    }
  }
</style>
