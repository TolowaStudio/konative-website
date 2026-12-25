/**
 * Pre-send tiering for Konative Listmonk segments (KON-56 panel rules).
 *
 * Tier A: valid + named + titled (mail first)
 * Tier B: catch-all / no-title (cap enforced at send time)
 * Tier C: invalid, role accounts, personal webmail, duplicates — do not send
 */

import { isEmailAddress } from './listmonk-segment-sync.mjs';

const ROLE_LOCAL = /^(info|admin|contact|office|sales|support|help|hr|jobs|careers|billing|invoices|newsletter|media|press|team|hello|mail|service|customerservice|noreply|no-reply)([._+-]|$)/i;
const WEBMAIL = /@(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|me|mac|aol|protonmail|pm)\./i;

/**
 * @param {{ email: string, name?: string, jobTitle?: string, companyId?: string, verificationResult?: string, verificationFlags?: string[] }} row
 */
export function classifyOutreachTier(row) {
  const email = String(row.email ?? '').trim().toLowerCase();
  const [local] = email.split('@');
  const flags = [...(row.verificationFlags ?? [])];

  if (!isEmailAddress(email)) {
    flags.push('invalid_format');
    return { tier: 'C', flags, reason: 'invalid_format' };
  }
  if (ROLE_LOCAL.test(local)) {
    flags.push('role_account');
    return { tier: 'C', flags, reason: 'role_account' };
  }
  if (WEBMAIL.test(email)) {
    flags.push('personal_webmail');
    return { tier: 'C', flags, reason: 'personal_webmail' };
  }

  const vr = String(row.verificationResult ?? '').toLowerCase();
  if (vr === 'invalid' || vr === 'disposable' || vr === 'spamtrap') {
    flags.push(`verification:${vr}`);
    return { tier: 'C', flags, reason: `verification:${vr}` };
  }

  const name = String(row.name ?? '').trim();
  const title = String(row.jobTitle ?? '').trim();
  const hasName = name.length >= 2 && !name.includes('@');
  const hasTitle = title.length >= 2;

  if (vr === 'catchall' || vr === 'catch-all' || vr === 'unknown') {
    return { tier: 'B', flags: [...flags, 'catchall'], reason: 'catchall' };
  }
  if (!hasTitle) {
    return { tier: 'B', flags: [...flags, 'no_title'], reason: 'no_title' };
  }
  if (hasName && hasTitle && vr === 'valid') {
    return { tier: 'A', flags, reason: 'valid_named_titled' };
  }
  if (hasName && hasTitle && !vr) {
    return { tier: 'B', flags: [...flags, 'unverified'], reason: 'unverified' };
  }
  if (vr === 'valid') return { tier: hasName ? 'A' : 'B', flags, reason: hasName ? 'valid_named' : 'valid_no_name' };
  return { tier: 'B', flags, reason: 'default_b' };
}

/**
 * Mark duplicate emails and >2 per company as Tier C (keeps lowest index per email).
 * @param {Array<{ email: string, companyId?: string } & Record<string, unknown>>} rows
 */
export function applyDuplicateAndCompanyCaps(rows) {
  const out = rows.map((r) => ({ ...r }));
  const emailSeen = new Set();

  for (let i = 0; i < out.length; i++) {
    const email = String(out[i].email).toLowerCase();
    if (emailSeen.has(email)) {
      out[i].tier = 'C';
      out[i].tierFlags = [...(out[i].tierFlags ?? []), 'duplicate_email'];
      out[i].tierReason = 'duplicate_email';
    } else {
      emailSeen.add(email);
    }
  }

  const tierRank = (tier) => {
    if (tier === 'A') return 0;
    if (tier === 'B') return 1;
    return 2;
  };
  /** @type {Map<string, number[]>} */
  const byCompany = new Map();
  for (let i = 0; i < out.length; i++) {
    if (out[i].tier === 'C') continue;
    const companyId = String(out[i].companyId ?? '');
    if (!companyId) continue;
    if (!byCompany.has(companyId)) byCompany.set(companyId, []);
    byCompany.get(companyId).push(i);
  }

  for (const indices of byCompany.values()) {
    indices.sort((a, b) => {
      const d = tierRank(out[a].tier) - tierRank(out[b].tier);
      return d !== 0 ? d : a - b;
    });
    for (let k = 2; k < indices.length; k++) {
      const i = indices[k];
      out[i].tier = 'C';
      out[i].tierFlags = [...(out[i].tierFlags ?? []), 'company_cap_exceeded'];
      out[i].tierReason = 'company_cap_exceeded';
    }
  }

  return out;
}

/**
 * @param {typeof rows} rows with person fields
 */
export function assignTiers(rows) {
  const staged = rows.map((r) => {
    const { tier, flags, reason } = classifyOutreachTier(r);
    return { ...r, tier, tierFlags: flags, tierReason: reason };
  });
  return applyDuplicateAndCompanyCaps(staged);
}

export function verificationEntry(result) {
  return { result, flags: result === 'catchall' ? ['catchall'] : [] };
}

/**
 * @param {string} apiKey
 * @param {string[]} emails
 * @param {typeof fetch} [fetchImpl]
 * @param {{ onResult?: (email: string, result: string) => void, pauseMs?: number }} [opts]
 *   onResult runs after each address, so a caller can keep paid results if a later one fails
 */
export async function neverbounceVerifyEmails(apiKey, emails, fetchImpl = fetch, { onResult, pauseMs = 120 } = {}) {
  /** @type {Map<string, { result: string, flags: string[] }>} */
  const map = new Map();
  for (const [index, email] of emails.entries()) {
    // Key and address go in the body (as NeverBounce's own Node SDK does), never in the URL,
    // and errors name the row, not the address.
    const res = await fetchImpl('https://api.neverbounce.com/v4/single/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: apiKey, email }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`NeverBounce HTTP ${res.status} for address ${index + 1} of ${emails.length}`);
    const json = await res.json();
    if (json.status !== 'success') {
      throw new Error(`NeverBounce returned status "${json.status}" for address ${index + 1} of ${emails.length}`);
    }
    const result = String(json.result ?? 'unknown').toLowerCase();
    map.set(email.toLowerCase(), verificationEntry(result));
    onResult?.(email.toLowerCase(), result);
    if (pauseMs > 0) await new Promise((r) => setTimeout(r, pauseMs));
  }
  return map;
}
