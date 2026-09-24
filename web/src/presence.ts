/**
 * Presence socket — joins the /ws room for the current project+month and
 * exposes a Svelte 5 store of who else is editing. Reconnects with backoff;
 * silence (401 / dead socket) just means no indicator.
 */

import { writable } from 'svelte/store';

const OTHERS = 'others';

function connect(room: string, name: string, onPresence: (users: string[]) => void): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let retry = 0;
  let hb: ReturnType<typeof setInterval> | null = null;

  function open() {
    if (closed) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws?room=${encodeURIComponent(room)}&name=${encodeURIComponent(name)}`);
    ws.onopen = () => {
      retry = 0;
      hb = setInterval(() => ws?.send('hb'), 30_000);
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as { type: string; users?: string[] };
        if (msg.type === 'presence' && Array.isArray(msg.users)) {
          onPresence(msg.users.filter((u) => u !== name));
        }
      } catch {
        /* ignore malformed frames */
      }
    };
    ws.onclose = () => {
      if (hb) clearInterval(hb);
      if (closed) return;
      retry += 1;
      setTimeout(open, Math.min(1000 * 2 ** retry, 15_000));
    };
    ws.onerror = () => ws?.close();
  }

  open();
  return () => {
    closed = true;
    if (hb) clearInterval(hb);
    ws?.close();
  };
}

export function presenceStore() {
  const { subscribe, set } = writable<string[]>([]);
  let disconnect: (() => void) | null = null;

  return {
    subscribe,
    join(room: string, name: string) {
      disconnect?.();
      set([]);
      disconnect = connect(room, name, set);
    },
    leave() {
      disconnect?.();
      disconnect = null;
      set([]);
    },
  };
}
