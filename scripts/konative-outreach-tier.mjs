/**
 * Pre-send tiering for Konative Listmonk segments (KON-56 panel rules).
 *
 * Tier A: valid + named + titled (mail first)
 * Tier B: catch-all / no-title (cap enforced at send time)
 * Tier C: invalid, role accounts, personal webmail, duplicates — do not send
 */

const ROLE_LOCAL = /^(info|admin|contact|office|sales|support|help|hr|jobs|careers|billing|invoices|newsletter|media|press|team|hello|mail|service|customerservice|noreply|no-reply)([._+-]|$)/i;
const WEBMAIL = /@(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|icloud|me|mac|aol|protonmail|pm)\./i;

/**
 * @param {{ email: string, name?: string, jobTitle?: string, companyId?: string, verificationResult?: string, verificationFlags?: string[] }} row
 */
export function classifyOutreachTier(row) {
  const email = String(row.email ?? '').trim().toLowerCase();
  const [local] = email.split('@');
  const flags = [...(row.verificationFlags ?? [])];

  if (!email || !local || !email.includes('@')) {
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
  if (hasName && hasTitle && (vr === 'valid' || vr === '')) {
    return { tier: 'A', flags, reason: 'valid_named_titled' };
  }
  if (vr === 'valid') return { tier: hasName ? 'A' : 'B', flags, reason: hasName ? 'valid_named' : 'valid_no_name' };
  return { tier: 'B', flags, reason: 'default_b' };
}

/**
 * Mark duplicate emails and >2 per company as Tier C (keeps lowest index per email).
 * @param {Array<{ email: string, companyId?: string } & Record<string, unknown>>} rows
 */
export function applyDuplicateAndCompanyCaps(rows) {
  const emailSeen = new Map();
  const companyCounts = new Map();
  const out = [];

  for (let i = 0; i < rows.length; i++) {
    const row = { ...rows[i] };
    const email = String(row.email).toLowerCase();
    const companyId = String(row.companyId ?? '');

    if (emailSeen.has(email)) {
      row.tier = 'C';
      row.tierFlags = [...(row.tierFlags ?? []), 'duplicate_email'];
      row.tierReason = 'duplicate_email';
      out.push(row);
      continue;
    }
    emailSeen.set(email, i);

    const count = companyCounts.get(companyId) ?? 0;
    if (companyId && count >= 2) {
      row.tier = 'C';
      row.tierFlags = [...(row.tierFlags ?? []), 'company_cap_exceeded'];
      row.tierReason = 'company_cap_exceeded';
      out.push(row);
      continue;
    }
    if (companyId) companyCounts.set(companyId, count + 1);
    out.push(row);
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

/** @param {string} apiKey @param {string[]} emails */
export async function neverbounceVerifyEmails(apiKey, emails, fetchImpl = fetch) {
  /** @type {Map<string, { result: string, flags: string[] }>} */
  const map = new Map();
  for (const email of emails) {
    const url = new URL('https://api.neverbounce.com/v4/single/check');
    url.searchParams.set('key', apiKey);
    url.searchParams.set('email', email);
    const res = await fetchImpl(url.toString(), { method: 'GET', signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`NeverBounce HTTP ${res.status} for ${email}`);
    const json = await res.json();
    if (json.status !== 'success') {
      throw new Error(`NeverBounce error for ${email}: ${JSON.stringify(json).slice(0, 120)}`);
    }
    const result = String(json.result ?? 'unknown').toLowerCase();
    map.set(email.toLowerCase(), { result, flags: result === 'catchall' ? ['catchall'] : [] });
    await new Promise((r) => setTimeout(r, 120));
  }
  return map;
}