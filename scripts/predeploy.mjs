/**
 * predeploy.mjs — preflight before `npm run deploy:remote` (a live Cloudflare
 * deploy). It answers the three questions that actually break a first deploy,
 * in the order they break it:
 *
 *   1. does wrangler.toml point at a real remote D1 database (not the local
 *      .wrangler SQLite uuid, which uploads fine and then 500s on every query)?
 *   2. is web/build the current SPA (the Worker serves it; a stale bundle ships
 *      old UI)?
 *   3. are this project's migrations applied on that remote database?
 *
 * It changes nothing. Exit code 0 = ready to deploy, 1 = fix the reported item.
 * Usage: node scripts/predeploy.mjs
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
let failures = 0;
const ok = (m) => console.log(`  ok  ${m}`);
const bad = (m) => {
  failures++;
  console.log(`FAIL  ${m}`);
};
const note = (m) => console.log(`  ..  ${m}`);

/** Run wrangler and return its combined output (never throws). */
function wrangler(args) {
  // Run the local CLI with Node directly: no shell, so no Windows .cmd shim and
  // no argument-escaping hazard (npx.cmd would need shell:true).
  const bin = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const [cmd, argv] = existsSync(bin)
    ? [process.execPath, [bin, ...args]]
    : [process.platform === 'win32' ? 'npx.cmd' : 'npx', ['wrangler', ...args]];
  try {
    return execFileSync(cmd, argv, {
      cwd: root,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 120_000,
      shell: !existsSync(bin) && process.platform === 'win32',
    });
  } catch (e) {
    return `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
}

// ── 1. the D1 binding ───────────────────────────────────────────────────────
// The live deploy uses wrangler.live.toml (real remote D1 id); wrangler.toml is
// deliberately the local dev config, so checking it here would be meaningless.
const toml = readFileSync(join(root, 'wrangler.live.toml'), 'utf8');
const dbId = /database_id\s*=\s*"([^"]+)"/.exec(toml)?.[1] ?? '';
const dbName = /database_name\s*=\s*"([^"]+)"/.exec(toml)?.[1] ?? '';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

if (!uuid.test(dbId)) {
  bad(`wrangler.toml has no usable database_id ("${dbId}") — run: npx wrangler d1 create ${dbName || 'billing-db'}`);
} else {
  const list = wrangler(['d1', 'list']);
  if (list.includes(dbId)) ok(`D1 ${dbName} exists in this account (${dbId})`);
  else if (/logged in|Account ID/i.test(list) === false) note('could not read the D1 list — check `npx wrangler whoami`');
  else bad(`database_id ${dbId} is not one of this account's D1 databases — create it, or paste the right id into wrangler.toml`);
}

// ── 2. the SPA bundle the Worker serves ─────────────────────────────────────
const built = join(root, 'web', 'build', 'index.html');
if (!existsSync(built)) {
  bad('web/build is missing — run: npm run build:all');
} else {
  const builtAt = statSync(built).mtimeMs;
  let newest = 0;
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else newest = Math.max(newest, statSync(p).mtimeMs);
    }
  };
  walk(join(root, 'web', 'src'));
  if (newest > builtAt) bad('web/build is older than web/src — run: npm run build:all (it rebuilds before deploying anyway)');
  else ok('web/build is present and newer than the SPA source');
}

// ── 3. remote migrations ────────────────────────────────────────────────────
if (uuid.test(dbId)) {
  // --config matters: without it wrangler reads wrangler.toml and looks up the
  // LOCAL database id on the remote account, which does not exist there.
  const out = wrangler(['d1', 'migrations', 'list', dbName || 'billing-db', '--remote', '--config', 'wrangler.live.toml']);
  const pending = [...out.matchAll(/^\D*(\d{4}_[a-z0-9_]+\.sql)/gim)].map((m) => m[1]);
  if (/No migrations to apply/i.test(out)) ok('remote database has every migration applied');
  else if (pending.length > 0) {
    bad(`remote database is missing ${pending.length} migration(s): ${pending.join(', ')}`);
    note('apply them with: npx wrangler d1 migrations apply ' + (dbName || 'billing-db') + ' --remote');
  } else if (/not found|ERROR/i.test(out)) bad(`could not read remote migrations — ${out.trim().split('\n').pop()}`);
  else note('remote migration status unclear (no pending migrations reported)');
}

console.log('');
if (failures > 0) {
  console.log(`${failures} check(s) failed — fix them before deploying.`);
  process.exit(1);
}
console.log('Ready to deploy. Then, once:');
console.log('  npx wrangler secret put JWT_SECRET     # long random value, e.g. `openssl rand -hex 32`');
console.log('  open the workers.dev URL → the setup screen creates the owner account');
