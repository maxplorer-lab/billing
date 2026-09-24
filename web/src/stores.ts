/** Small shared stores: current user, toasts, and the active view. */
import { writable } from 'svelte/store';
import type { Me } from '../../src/lib/api';

export const me = writable<Me | null>(null);
export const booted = writable(false);
export const needsSetup = writable(false);

export type View =
  | { name: 'dashboard' }
  | { name: 'clients' }
  | { name: 'workers' }
  | { name: 'projects'; clientId?: string }
  | { name: 'summary'; clientId: string; month: string; projectId?: string; live?: Record<string, unknown> }
  | { name: 'archives' }
  | { name: 'users' }
  | { name: 'settings' };

/** True while some monthly entry has edits not saved yet (gates exports). */
export const entryDirty = writable(false);

/**
 * The user's working context on the Dashboard: client + month + site, kept
 * across navigation (Preview → back, Clients → back, …) within the session.
 * The month selector shows this value on every Dashboard visit — it only
 * falls back to current − 1 when nothing was chosen yet this session.
 */
export const dashContext = writable<{ clientId: string; month: string; projectId: string }>({
  clientId: '',
  month: '',
  projectId: '',
});

/** Company profile name (settings); shown in the app header and exports. */
export const companyName = writable('Billing');

export const view = writable<View>({ name: 'dashboard' });

export interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'error';
}

export const toasts = writable<Toast[]>([]);
let toastId = 0;

export function notify(text: string, kind: 'ok' | 'error' = 'ok') {
  const id = ++toastId;
  toasts.update((t) => [...t, { id, text, kind }]);
  setTimeout(() => toasts.update((t) => t.filter((x) => x.id !== id)), 4200);
}
