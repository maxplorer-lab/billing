/**
 * Country options for pickers: the admin-selected active countries, or the
 * full ISO list while nothing is configured (pre-setup / all-allowed).
 */
import { COUNTRIES } from '../../src/lib/countries';

export function countryOptions(activeCountries: string[] | null | undefined) {
  if (!activeCountries || activeCountries.length === 0) return [...COUNTRIES];
  const set = new Set(activeCountries);
  return COUNTRIES.filter((c) => set.has(c.code));
}
