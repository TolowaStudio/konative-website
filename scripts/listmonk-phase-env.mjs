#!/usr/bin/env node
/**
 * Resolve Listmonk URL + basic auth: all three LISTMONK_* variables, or none of them.
 *
 * With none set, a dry run falls back to the estate host and the Phase secret
 * listmonk-api-user (JSON). The secret's base_url is ignored: it still names the retired
 * Railway host. A partial set is refused, because filling the gap would send one server's
 * credentials to another.
 */

import { spawnSync } from 'node:child_process';

const DEFAULT_LISTMONK_SECRET = 'listmonk-api-user';
const DEFAULT_LISTMONK_URL = 'https://listmonk.tolowastudio.com';
const VARIABLES = ['LISTMONK_URL', 'LISTMONK_USER', 'LISTMONK_PASSWORD'];

const norm = (v) => (v === null || v === undefined ? '' : String(v).trim());

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{ listmonkSecret?: string, spawn?: typeof spawnSync, requireExplicit?: boolean }} [opts]
 *   requireExplicit: refuse the fallback host (used for --apply)
 */
export function resolveListmonkEnv(env = process.env, opts = {}) {
  const spawn = opts.spawn ?? spawnSync;
  const missing = VARIABLES.filter((name) => !norm(env[name]));
  if (missing.length === 0) {
    const baseUrl = norm(env.LISTMONK_URL);
    if (!/^https?:$/.test(URL.parse(baseUrl)?.protocol ?? '')) {
      throw new Error('LISTMONK_URL must be a full http(s) URL');
    }
    return { baseUrl, user: norm(env.LISTMONK_USER), password: norm(env.LISTMONK_PASSWORD) };
  }
  if (missing.length < VARIABLES.length) {
    throw new Error(`Set all of ${VARIABLES.join(', ')} or none of them; missing ${missing.join(', ')}`);
  }
  if (opts.requireExplicit) {
    throw new Error(`--apply has no default host: set ${VARIABLES.join(', ')} for the Listmonk to write to`);
  }

  const secretName = norm(opts.listmonkSecret) || DEFAULT_LISTMONK_SECRET;
  const r = spawn(
    'motion-secret',
    ['run', secretName, 'LISTMONK_API', '--', 'node', '-e', 'process.stdout.write(process.env.LISTMONK_API||"")'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 45000 },
  );
  const raw = norm(r?.stdout);
  if (r?.status !== 0 || !raw) {
    throw new Error(`Could not read Listmonk credentials from Phase secret ${secretName}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('listmonk-api-user must be JSON with username and password');
  }
  const user = norm(parsed.username);
  const password = norm(parsed.password);
  if (!user || !password) {
    throw new Error('Listmonk JSON must include username and password');
  }
  return { baseUrl: DEFAULT_LISTMONK_URL, user, password };
}
