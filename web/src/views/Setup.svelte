<script lang="ts">
  import { api, ApiError } from '../api';
  import { me, needsSetup } from '../stores';

  let username = $state('');
  let password = $state('');
  let confirm = $state('');
  let error = $state('');
  let busy = $state(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (password !== confirm) {
      error = 'Passwords do not match';
      return;
    }
    busy = true;
    error = '';
    try {
      me.set(await api.setup(username, password));
      needsSetup.set(false);
    } catch (err) {
      error = err instanceof ApiError ? err.message : 'Setup failed';
    } finally {
      busy = false;
    }
  }
</script>

<div class="wrap">
  <form class="card setup" onsubmit={submit}>
    <h1>Welcome</h1>
    <p class="empty">Create the first admin account to start using Billing.</p>
    <label>
      Admin username
      <input bind:value={username} autocomplete="username" />
    </label>
    <label>
      Password (min 6 characters)
      <input type="password" bind:value={password} autocomplete="new-password" />
    </label>
    <label>
      Repeat password
      <input type="password" bind:value={confirm} autocomplete="new-password" />
    </label>
    {#if error}<div class="banner error">{error}</div>{/if}
    <button disabled={busy || !username || password.length < 6}>{busy ? 'Creating…' : 'Create admin account'}</button>
  </form>
</div>

<style>
  .wrap {
    display: grid;
    place-items: center;
    min-height: 80vh;
    background: var(--cream-100);
  }
  .setup {
    width: min(24rem, 90vw);
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
</style>
