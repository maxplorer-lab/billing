/**
 * Every /api/* failure must be JSON — a non-JSON 500 has crashed frontends in
 * this workspace before. Use these helpers for all error exits.
 */
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppEnv } from './auth';

export function jsonError(c: Context<AppEnv>, status: ContentfulStatusCode, message: string) {
  return c.json({ error: message }, status);
}

export function badRequest(c: Context<AppEnv>, message: string) {
  return jsonError(c, 400, message);
}

export function unauthorized(c: Context<AppEnv>) {
  return jsonError(c, 401, 'Not signed in');
}

export function forbidden(c: Context<AppEnv>, message = 'Admin rights required') {
  return jsonError(c, 403, message);
}

export function notFound(c: Context<AppEnv>, what = 'Resource') {
  return jsonError(c, 404, `${what} not found`);
}

export function conflict(c: Context<AppEnv>, message: string, extra: Record<string, unknown> = {}) {
  return c.json({ error: message, ...extra }, 409);
}

export function gone(c: Context<AppEnv>, message: string) {
  return jsonError(c, 410, message);
}

export function serverError(c: Context<AppEnv>, err: unknown) {
  console.error('API error:', err);
  return jsonError(c, 500, 'Internal server error');
}
