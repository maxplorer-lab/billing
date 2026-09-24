/**
 * /api/settings — company profile + active countries (admin-writes,
 * everyone reads). Active countries gate the country pickers on the Workers
 * and Sites pages; an empty list means "all ISO countries" (pre-config state).
 */
import { Hono } from 'hono';
import type { AppEnv } from '../middleware/auth';
import { forbidden, serverError } from '../middleware/errors';
import { getAllSettings, setSetting } from '../db/queries';
import { isValidCountryCode } from '../lib/countries';

export const settingsRoutes = new Hono<AppEnv>();

export const COMPANY_NAME_KEY = 'company_name';
export const ACTIVE_COUNTRIES_KEY = 'active_countries';

settingsRoutes.get('/', async (c) => {
  try {
    const s = await getAllSettings(c.env.DB);
    let countries: string[] = [];
    try {
      countries = JSON.parse(s[ACTIVE_COUNTRIES_KEY] ?? '[]');
    } catch {
      countries = [];
    }
    return c.json({
      company_name: s[COMPANY_NAME_KEY] ?? 'Billing',
      active_countries: countries,
    });
  } catch (e) {
    return serverError(c, e);
  }
});

settingsRoutes.put('/', async (c) => {
  if (c.get('user')?.role !== 'admin') return forbidden(c, 'Viewers cannot change settings');
  try {
    const raw = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (typeof raw.company_name === 'string') {
      await setSetting(c.env.DB, COMPANY_NAME_KEY, raw.company_name.trim().slice(0, 120));
    }
    if (Array.isArray(raw.active_countries)) {
      const codes = [...new Set(raw.active_countries.filter((v): v is string => typeof v === 'string' && isValidCountryCode(v)))].sort();
      await setSetting(c.env.DB, ACTIVE_COUNTRIES_KEY, JSON.stringify(codes));
    }
    const s = await getAllSettings(c.env.DB);
    let countries: string[] = [];
    try {
      countries = JSON.parse(s[ACTIVE_COUNTRIES_KEY] ?? '[]');
    } catch {
      countries = [];
    }
    return c.json({ company_name: s[COMPANY_NAME_KEY] ?? 'Billing', active_countries: countries });
  } catch (e) {
    return serverError(c, e);
  }
});
