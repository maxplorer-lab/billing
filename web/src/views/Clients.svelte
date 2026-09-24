<script lang="ts">
  import { onMount } from 'svelte';
  import { api, ApiError } from '../api';
  import { me, notify, view } from '../stores';
  import { currentMonthUtc } from '../lib/month';
  import type { ClientRow } from '../../../src/lib/api';

  function currentMonth(): string {
    return currentMonthUtc();
  }

  let clients: ClientRow[] = $state([]);
  let loading = $state(true);
  let newName = $state('');
  let editingId: string | null = $state(null);
  let editName = $state('');

  let isAdmin = $derived($me?.role === 'admin');

  onMount(load);

  async function load() {
    loading = true;
    try {
      clients = (await api.clients()).clients;
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load clients', 'error');
    } finally {
      loading = false;
    }
  }

  async function create(e: SubmitEvent) {
    e.preventDefault();
    try {
      await api.createClient(newName.trim());
      newName = '';
      notify('Client created');
      await load();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Create failed', 'error');
    }
  }

  function startEdit(c: ClientRow) {
    editingId = c.id;
    editName = c.name;
  }

  async function saveEdit(id: string) {
    try {
      await api.updateClient(id, editName.trim());
      editingId = null;
      notify('Client renamed');
      await load();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Rename failed', 'error');
    }
  }

  async function remove(c: ClientRow) {
    if (!confirm(`Delete client "${c.name}"? Only possible when it has no sites.`)) return;
    try {
      await api.deleteClient(c.id);
      notify('Client deleted');
      await load();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Delete failed', 'error');
    }
  }
</script>

<div class="row spread">
  <h1>Clients</h1>
</div>

{#if isAdmin}
  <form class="card row" onsubmit={create}>
    <input class="grow" placeholder="New client name" bind:value={newName} required />
    <button disabled={!newName.trim()}>Add client</button>
  </form>
{/if}

{#if loading}
  <p class="empty">Loading…</p>
{:else if clients.length === 0}
  <p class="empty">No clients yet{isAdmin ? ' — add the first one above.' : '.'}</p>
{:else}
  <div class="card">
    <table class="grid">
      <thead>
        <tr><th>Name</th><th class="num">Actions</th></tr>
      </thead>
      <tbody>
        {#each clients as c (c.id)}
          <tr>
            <td>
              {#if editingId === c.id}
                <input bind:value={editName} />
              {:else}
                {c.name}
              {/if}
            </td>
            <td class="num">
              <div class="row" style="justify-content: flex-end;">
                {#if editingId === c.id}
                  <button onclick={() => saveEdit(c.id)}>Save</button>
                  <button class="ghost" onclick={() => (editingId = null)}>Cancel</button>
                {:else}
                  <button class="ghost" onclick={() => view.set({ name: 'projects', clientId: c.id })}>Manage sites</button>
                  <button
                    class="ghost"
                    onclick={() =>
                      view.set({ name: 'summary', clientId: c.id, month: currentMonth() })}>Summary</button>
                {/if}
                {#if isAdmin}
                  <button class="ghost" onclick={() => startEdit(c)}>Rename</button>
                  <button class="bin" title="Delete client" onclick={() => remove(c)}>🗑</button>
                {/if}
              </div>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}

<style>
  form.card { margin-bottom: 0.9rem; }
</style>
