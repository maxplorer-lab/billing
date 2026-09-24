/**
 * Worker entrypoint. Static assets (the built Svelte SPA) are matched first by
 * the [assets] config; everything under /api/* is Hono, and /ws proxies a
 * WebSocket upgrade into the PresenceDO room for the current project+month.
 */
import { Hono } from 'hono';
import type { Env } from './types';
import { requireAuth, type AppEnv } from './middleware/auth';
import { SESSION_COOKIE, verifySession } from './lib/jwt';
import { authRoutes } from './routes/auth';
import { userRoutes } from './routes/users';
import { clientRoutes } from './routes/clients';
import { workerRoutes } from './routes/workers';
import { projectRoutes } from './routes/projects';
import { entryRoutes } from './routes/entries';
import { summaryRoutes } from './routes/summary';
import { settingsRoutes } from './routes/settings';
import { archiveRoutes } from './routes/archives';
import { PresenceDO } from './do/PresenceDO';

// Durable Object classes must be exported from the entrypoint.
export { PresenceDO };

const app = new Hono<AppEnv>();

// Every /api/* route requires a signed-in user except the auth endpoints
// themselves (login / setup / logout / setup-status). requireAuth validates
// the session cookie and injects the fresh-from-D1 user for role checks.
app.use('/api/*', async (c, next) => {
  if (c.req.path.startsWith('/api/auth/')) return next();
  // Must return: requireAuth's early 401 response would otherwise be dropped
  // ("Context is not finalized" 500s instead of a clean JSON 401).
  return requireAuth(c, next);
});

app.route('/api/auth', authRoutes);
app.route('/api/users', userRoutes);
app.route('/api/clients', clientRoutes);
app.route('/api/workers', workerRoutes);
app.route('/api/projects', projectRoutes);
app.route('/api/entries', entryRoutes);
app.route('/api/summary', summaryRoutes);
app.route('/api/settings', settingsRoutes);
app.route('/api/archives', archiveRoutes);

app.get('/api/me', requireAuth, (c) => {
  const u = c.get('user');
  return c.json({ id: u.id, username: u.username, role: u.role });
});

app.notFound((c) => c.json({ error: 'Not found' }, 404));

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);

    // Live-editing presence: one DO room per project+month.
    if (url.pathname === '/ws') {
      if (!(await isSignedIn(request, env))) return new Response('Unauthorized', { status: 401 });
      const room = url.searchParams.get('room') ?? '';
      const name = url.searchParams.get('name') ?? '?';
      if (room === '') return new Response('Missing room', { status: 400 });
      const id = env.PRESENCE_DO.idFromName('presence');
      const stub = env.PRESENCE_DO.get(id);
      // Copy the upgrade request onto the room-annotated URL for the DO.
      return stub.fetch(new Request(url.toString(), request));
    }

    return app.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;

function readSessionCookie(request: Request): string | null {
  const header = request.headers.get('Cookie') ?? '';
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === SESSION_COOKIE) return part.slice(eq + 1);
  }
  return null;
}

async function isSignedIn(request: Request, env: Env): Promise<boolean> {
  const token = readSessionCookie(request);
  if (!token) return false;
  return (await verifySession(token, env.JWT_SECRET)) !== null;
}
