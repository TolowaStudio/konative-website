#!/usr/bin/env node
/**
 * Resolve Konative Twenty CRM API token from Phase (motion-secret), not GSM gcloud.
 */

import { spawnSync } from 'node:child_process';

/** Phase name first; GSM mirror is the Dec 2025 production route when Phase id is absent. */
export const TWENTY_TOKEN_SECRET_CANDIDATES = ['motion-twenty-crm-api-token', 'MOTION-TWENTY-CRM-API-TOKEN'];
export const DEFAULT_TWENTY_SECRET = TWENTY_TOKEN_SECRET_CANDIDATES[0];
export const DEFAULT_TWENTY_BASE_URL = 'https://crm.tolowastudio.com';

const SECRET_NAME = /^[A-Za-z0-9_-]{1,255}$/;

const norm = (v) => (v === null || v === undefined ? '' : String(v).trim());

/**
 * @param {{ tokenSecret?: string }} args
 * @param {NodeJS.ProcessEnv} [env]
 * @param {typeof spawnSync} [spawn]
 */
export function resolveTwentyToken(args = {}, env = process.env, spawn = spawnSync) {
  const fromEnv = norm(env.TWENTY_API_TOKEN);
  if (fromEnv) return fromEnv;

  const candidates = args.tokenSecret
    ? [norm(args.tokenSecret)]
    : TWENTY_TOKEN_SECRET_CANDIDATES;
  let lastExit = 'none';
  for (const secretName of candidates) {
    if (!SECRET_NAME.test(secretName)) {
      throw new Error('--token-secret must be a plain secret name');
    }
    const r = spawn(
      'motion-secret',
      ['run', secretName, 'TWENTY_API_TOKEN', '--', 'node', '-e', 'process.stdout.write(process.env.TWENTY_API_TOKEN||"")'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 45000 },
    );
    const token = norm(r?.stdout);
    if (r?.status === 0 && token) return token;
    lastExit = r?.status ?? 'none';
  }
  throw new Error(
    `Could not read Twenty token via motion-secret (${candidates.join(' → ')}); last exit ${lastExit}. Set TWENTY_API_TOKEN.`,
  );
}