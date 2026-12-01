/**
 * PresenceDO — live-editing presence (spec §5/§7) with the least possible
 * machinery: one Durable Object instance, WebSocket rooms keyed
 * `project:month`, the WebSocket *Hibernation* API so idle rooms cost nothing
 * on the free plan, and zero persistence. Presence is ephemeral by design —
 * drafts stay in the browser until the explicit versioned Save into D1, and a
 * stale save is reconciled with the 409 conflict flow (decision 3).
 *
 * Protocol (client → DO): query params `room` and `name` on the upgrade
 * request; afterwards plain text "hb" heartbeats keep the socket alive.
 * (DO → client): JSON `{ type: 'presence', room, users }` after every join,
 * leave and prune.
 */

const STALE_MS = 90_000; // heartbeat every 30 s client-side; 3 missed = gone

interface Attachment {
  room: string;
  name: string;
  lastSeen: number;
}

export class PresenceDO {
  private ctx: DurableObjectState;

  constructor(state: DurableObjectState, _env: unknown) {
    this.ctx = state;
  }

  async fetch(request: Request): Promise<Response> {
    const upgrade = request.headers.get('Upgrade');
    if (upgrade !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 400 });
    }
    const url = new URL(request.url);
    const room = url.searchParams.get('room') ?? '';
    const name = url.searchParams.get('name') ?? '?';
    if (room === '') return new Response('Missing room', { status: 400 });

    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ room, name, lastSeen: Date.now() } satisfies Attachment);
    await this.broadcast(room);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att) return;
    att.lastSeen = Date.now();
    ws.serializeAttachment(att);
    if (typeof message === 'string' && message === 'hb') {
      // A hibernated socket can close between the message arriving and this
      // reply: a bare send() then throws "WebSocket send() after close()" as an
      // uncaught error. There is nobody left to hear the ack, so swallow it —
      // the close handler re-broadcasts the room without this client.
      try {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'hb' }));
      } catch {
        // socket already gone
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as Attachment | null;
    if (att) await this.broadcast(att.room);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as Attachment | null;
    if (att) await this.broadcast(att.room);
  }

  /** Prune heartbeats gone stale; the only scheduled work in this DO. */
  async alarm(): Promise<void> {
    const now = Date.now();
    const rooms = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (!att) continue;
      if (now - att.lastSeen > STALE_MS) {
        ws.close(1000, 'stale');
        continue;
      }
      rooms.add(att.room);
    }
    for (const room of rooms) await this.broadcast(room);
    if (rooms.size > 0) await this.ctx.storage.setAlarm(now + STALE_MS);
  }

  private async schedulePrune(): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    if (current == null) await this.ctx.storage.setAlarm(Date.now() + STALE_MS);
  }

  /** Push the deduplicated user list of one room to everyone in it. */
  private async broadcast(room: string): Promise<void> {
    await this.schedulePrune();
    const names = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (att?.room === room && att.name) names.add(att.name);
    }
    const msg = JSON.stringify({ type: 'presence', room, users: [...names] });
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (att?.room === room) {
        try {
          ws.send(msg);
        } catch {
          // socket dying — its close handler will re-broadcast
        }
      }
    }
  }
}
