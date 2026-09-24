<script lang="ts">
  import { onMount } from 'svelte';
  import { api, ApiError } from '../api';
  import { me, notify } from '../stores';

  interface UserRow {
    id: string;
    username: string;
    role: 'admin' | 'viewer';
    created_at: string;
  }

  let users: UserRow[] = $state([]);
  let newUsername = $state('');
  let newPassword = $state('');
  let newRole: 'admin' | 'viewer' = $state('viewer');
  let resetFor: UserRow | null = $state(null);
  let resetPassword = $state('');

  let isAdmin = $derived($me?.role === 'admin');

  onMount(load);

  async function load() {
    try {
      users = (await api.users()).users;
    } catch (e) {
      notify(e instanceof ApiError ? e.message : 'Failed to load users', 'error');
    }
  }

  async function create(e: SubmitEvent) {
    e.preventDefault();
    try {
      await api.createUser(newUsername.trim(), newPassword, newRole);
      notify('User created');
      newUsername = '';
      newPassword = '';
      newRole = 'viewer';
      await load();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Create failed', 'error');
    }
  }

  async function setRole(u: UserRow, role: 'admin' | 'viewer') {
    try {
      await api.updateUser(u.id, { role });
      notify(`${u.username} is now ${role}`);
      await load();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Update failed', 'error');
    }
  }

  async function doReset(e: SubmitEvent) {
    e.preventDefault();
    if (!resetFor) return;
    try {
      await api.updateUser(resetFor.id, { password: resetPassword });
      notify(`Password reset for ${resetFor.username}`);
      resetFor = null;
      resetPassword = '';
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Reset failed', 'error');
    }
  }

  async function remove(u: UserRow) {
    if (!confirm(`Delete user "${u.username}"?`)) return;
    try {
      await api.deleteUser(u.id);
      notify('User deleted');
      await load();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Delete failed', 'error');
    }
  }
</script>

<h1>Users</h1>

<form class="card row" onsubmit={create}>
  <input placeholder="Username" bind:value={newUsername} required />
  <input placeholder="Password (min 6)" type="password" bind:value={newPassword} required />
  <select bind:value={newRole}>
    <option value="viewer">Viewer</option>
    <option value="admin">Admin</option>
  </select>
  <button disabled={!newUsername.trim() || newPassword.length < 6}>Add user</button>
</form>

<div class="card">
  <table class="grid">
    <thead>
      <tr><th>Username</th><th>Role</th><th class="num">Actions</th></tr>
    </thead>
    <tbody>
      {#each users as u (u.id)}
        <tr>
          <td>{u.username}{u.id === $me?.id ? ' (you)' : ''}</td>
          <td>
            <select
              value={u.role}
              disabled={!isAdmin || u.id === $me?.id}
              onchange={(e) => setRole(u, (e.currentTarget as HTMLSelectElement).value as 'admin' | 'viewer')}
            >
              <option value="viewer">viewer</option>
              <option value="admin">admin</option>
            </select>
          </td>
          <td class="num">
            <div class="row" style="justify-content: flex-end;">
              {#if isAdmin}
                <button class="ghost" onclick={() => { resetFor = u; resetPassword = ''; }}>Reset password</button>
                <button class="bin" title="Delete user" disabled={u.id === $me?.id} onclick={() => remove(u)}>🗑</button>
              {/if}
            </div>
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>

{#if resetFor}
  <div class="card editor">
    <h2>Reset password — {resetFor.username}</h2>
    <form class="row" onsubmit={doReset}>
      <input type="password" placeholder="New password (min 6)" bind:value={resetPassword} required />
      <button disabled={resetPassword.length < 6}>Set password</button>
      <button type="button" class="ghost" onclick={() => (resetFor = null)}>Cancel</button>
    </form>
  </div>
{/if}

<style>
  form.card { margin-bottom: 0.9rem; }
  .editor { margin-top: 0.9rem; }
</style>
