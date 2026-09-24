/** Collision-resistant ids for D1 rows; ISO timestamps in UTC. */

export function newId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

export function nowIso(): string {
  return new Date().toISOString();
}
