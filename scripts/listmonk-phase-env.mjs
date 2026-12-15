#!/usr/bin/env node
/**
 * Resolve Listmonk URL + basic auth from Phase secret listmonk-api-user (JSON).
 */

import { spawnSync } from 'node:child_process';

const DEFAULT_LISTMONK_SECRET = 'listmonk-api-user';
const DEFAULT_LISTMONK_URL = 'https://listmonk.tolowastudio.com';

const norm = (v) => (v === null || v === undefined ? '' : String(v).trim());

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{ listmonkSecret?: string, spawn?: typeof spawnSync }} [opts]
 */
export function resolveListmonkEnv(env = process.env, opts = {}) {
  const spawn = opts.spawn ?? spawnSync;
  const baseFromEnv = norm(env.LISTMONK_URL);
  const userFromEnv = norm(env.LISTMONK_USER);
  const passFromEnv = norm(env.LISTMONK_PASSWORD);
  if (baseFromEnv && userFromEnv && passFromEnv) {
    return { baseUrl: baseFromEnv, user: userFromEnv, password: passFromEnv };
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
    throw new Error('listmonk-api-user must be JSON with username, password, base_url');
  }
  const user = norm(parsed.username);
  const password = norm(parsed.password);
  const secretBase = norm(parsed.base_url).replace(/\/+$/, '');
  const baseUrl = baseFromEnv || DEFAULT_LISTMONK_URL || secretBase;
  if (!baseUrl || !user || !password) {
    throw new Error('Listmonk JSON must include username and password; set LISTMONK_URL when base_url is stale');
  }
  return { baseUrl, user, password };
}