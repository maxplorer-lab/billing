<script lang="ts">
  import { onMount } from 'svelte';
  import { api, ApiError } from '../api';
  import { companyName as companyNameStore, notify } from '../stores';
  import { COUNTRIES } from '../../../src/lib/countries';

  let companyName = $state('Billing');
  let active = $state<string[]>([]);
  let loading = $state(true);
  let saving = $state(false);

  let activeSet = $derived(new Set(active));

  onMount(async () => {
    try {
      const s = await api.settings();
      companyName = s.company_name;
      active = s.active_countries;
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load settings', 'error');
    } finally {
      loading = false;
    }
  });

  function toggle(code: string) {
    active = activeSet.has(code) ? active.filter((c) => c !== code) : [...active, code].sort();
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    saving = true;
    try {
      const s = await api.updateSettings({ company_name: companyName.trim(), active_countries: active });
      companyName = s.company_name;
      active = s.active_countries;
      companyNameStore.set(s.company_name);
      notify('Settings saved');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Save failed', 'error');
    } finally {
      saving = false;
    }
  }
</script>

<h1>Settings</h1>

{#if loading}
  <p class="empty">Loading…</p>
{:else}
  <div class="card">
    <form onsubmit={save}>
      <h2>Company profile</h2>
      <div class="row">
        <label class="grow">Company name (shown as the export header instead of the generic app title)
          <input bind:value={companyName} placeholder="e.g. SparkleClean Services" />
        </label>
      </div>

      <h2>Active countries</h2>
      <p class="empty">
        Only these countries appear in the country pickers on Workers and Sites. Leave all unchecked to allow every ISO
        country. The full ISO list stays available for future expansion.
      </p>
      <div class="country-grid">
        {#each COUNTRIES as c (c.code)}
          <label class="check">
            <input type="checkbox" checked={activeSet.has(c.code)} onchange={() => toggle(c.code)} />
            {c.name} ({c.code})
          </label>
        {/each}
      </div>

      <div class="row" style="margin-top: 0.75rem;">
        <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</button>
        {#if active.length > 0}
          <span class="empty note">{active.length} active countr{active.length === 1 ? 'y' : 'ies'}</span>
        {:else}
          <span class="empty note">All ISO countries allowed</span>
        {/if}
      </div>
    </form>
  </div>
{/if}

<style>
  .country-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
    gap: 0.15rem 0.9rem;
    max-height: 22rem;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.5rem 0.75rem;
  }
  .check {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font-weight: 400;
    font-size: 0.84rem;
    white-space: nowrap;
  }
  .note { font-size: 0.8rem; }
</style>
