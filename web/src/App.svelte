<script lang="ts">
  import { onMount } from 'svelte';
  import { me, booted, needsSetup, view, toasts, companyName } from './stores';
  import { api } from './api';
  import Login from './views/Login.svelte';
  import Setup from './views/Setup.svelte';
  import Dashboard from './views/Dashboard.svelte';
  import Clients from './views/Clients.svelte';
  import Workers from './views/Workers.svelte';
  import Projects from './views/Projects.svelte';
  import Summary from './views/Summary.svelte';
  import Archives from './views/Archives.svelte';
  import Users from './views/Users.svelte';
  import Settings from './views/Settings.svelte';

  let current = $derived($view);

  // Company profile loads whenever a session exists (initial load with a valid
  // cookie *or* right after a fresh login) — onMount alone misses the login path.
  $effect(() => {
    if (!$me) return;
    api
      .settings()
      .then((s) => companyName.set(s.company_name))
      .catch(() => {
        // keep the default
      });
  });

  onMount(async () => {
    try {
      const status = await api.setupStatus();
      if (status.needsSetup) {
        needsSetup.set(true);
      } else {
        try {
          me.set(await api.me());
        } catch {
          me.set(null);
        }
      }
    } catch {
      // API unreachable — show login; it will surface the error.
    }
    booted.set(true);
  });

  async function logout() {
    try {
      await api.logout();
    } finally {
      me.set(null);
      view.set({ name: 'dashboard' });
    }
  }
</script>

{#if !$booted}
  <div class="boot">Loading…</div>
{:else if $needsSetup}
  <Setup />
{:else if !$me}
  <Login />
{:else}
  <header class="topbar">
    <div class="brand">🧹 {$companyName}</div>
    <nav>
      <button class="ghost nav" class:active={current.name === 'dashboard'} onclick={() => view.set({ name: 'dashboard' })}>Dashboard</button>
      <button class="ghost nav" class:active={current.name === 'clients'} onclick={() => view.set({ name: 'clients' })}>Clients</button>
      <button class="ghost nav" class:active={current.name === 'workers'} onclick={() => view.set({ name: 'workers' })}>Workers</button>
      <button class="ghost nav" class:active={current.name === 'projects'} onclick={() => view.set({ name: 'projects' })}>Sites</button>
      <button class="ghost nav" class:active={current.name === 'archives'} onclick={() => view.set({ name: 'archives' })}>Archives</button>
      {#if $me?.role === 'admin'}
      <button class="ghost nav" class:active={current.name === 'users'} onclick={() => view.set({ name: 'users' })}>Users</button>
      <button class="ghost nav" class:active={current.name === 'settings'} onclick={() => view.set({ name: 'settings' })}>Settings</button>
    {/if}
    </nav>
    <div class="who">
      <span class="chip">{$me.username} · {$me.role}</span>
      <button class="ghost" onclick={logout}>Sign out</button>
    </div>
  </header>

  <main>
    {#if current.name === 'dashboard'}
      <Dashboard />
    {:else if current.name === 'clients'}
      <Clients />
    {:else if current.name === 'workers'}
      <Workers />
    {:else if current.name === 'projects'}
      <Projects initialClientId={current.clientId} />
    {:else if current.name === 'summary'}
      <Summary clientId={current.clientId} month={current.month} projectId={current.projectId} live={current.live} />
    {:else if current.name === 'archives'}
      <Archives />
    {:else if current.name === 'users'}
      <Users />
    {:else if current.name === 'settings'}
      <Settings />
    {/if}
  </main>
{/if}

<div class="toast-wrap">
  {#each $toasts as t (t.id)}
    <div class="toast" class:error={t.kind === 'error'}>{t.text}</div>
  {/each}
</div>

<style>
  .boot {
    display: grid;
    place-items: center;
    min-height: 60vh;
    color: var(--ink-soft);
  }
  .topbar {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.55rem 1rem;
    background: var(--green-900);
    color: #fff;
    flex-wrap: wrap;
  }
  .brand {
    font-weight: 700;
    letter-spacing: 0.02em;
  }
  nav {
    display: flex;
    gap: 0.25rem;
    flex-wrap: wrap;
  }
  button.nav {
    color: #fff;
    border-color: transparent;
    background: transparent;
  }
  button.nav:hover,
  button.nav.active {
    background: var(--green-600);
    border-color: var(--green-600);
    color: #fff;
  }
  .who {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .who button {
    color: #fff;
    border-color: var(--green-600);
    background: transparent;
  }
  .who button:hover {
    background: var(--green-600);
  }
  main {
    flex: 1;
    padding: 1rem;
    max-width: 1400px;
    width: 100%;
    margin: 0 auto;
  }
</style>
