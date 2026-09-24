<script lang="ts">
  import { api, ApiError } from '../api';
  import { me } from '../stores';

  let username = $state('');
  let password = $state('');
  let error = $state('');
  let busy = $state(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = '';
    try {
      me.set(await api.login(username, password));
    } catch (err) {
      error = err instanceof ApiError ? err.message : 'Login failed';
    } finally {
      busy = false;
    }
  }
</script>

<div class="wrap">
  <form class="card login" onsubmit={submit}>
    <h1>🧹 Billing</h1>
    <p class="empty">Cleaning agency invoicing dashboard</p>
    <label>
      Username
      <input bind:value={username} autocomplete="username" />
    </label>
    <label>
      Password
      <input type="password" bind:value={password} autocomplete="current-password" />
    </label>
    {#if error}<div class="banner error">{error}</div>{/if}
    <button disabled={busy || !username || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
  </form>
</div>

<style>
  .wrap {
    display: grid;
    place-items: center;
    min-height: 80vh;
    background: var(--cream-100);
  }
  .login {
    width: min(22rem, 90vw);
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
</style>
