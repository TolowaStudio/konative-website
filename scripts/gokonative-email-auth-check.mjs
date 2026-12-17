#!/usr/bin/env node
// Read-only SPF / DKIM / DMARC check for gokonative.com (Konative bulk / Listmonk + SES).
// DNS lookups only: it sends nothing and changes nothing.
//
//   node scripts/gokonative-email-auth-check.mjs
//
// Exit 0: every sender is ready. 1: a DNS fault. 2: a lookup failed.
// 3: DNS is fine, but a sender has a known blocker DNS cannot fix.
//
// SES Easy DKIM uses three CNAME tokens; record them in config/gokonative-ses-sending.json
// after creating the identity in AWS (Muse lane).

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Resolver } from 'node:dns/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_CONFIG_PATH = join(__dirname, '../config/gokonative-ses-sending.json');

const ABSENT = new Set(['ENOTFOUND', 'ENODATA']);

/** @typedef {{ domain: string, sesRegion: string, easyDkimTokens: string[], mailFromSubdomain: string }} SendingConfig */

/** @param {string} [configPath] */
export function loadSendingConfig(configPath = DEFAULT_CONFIG_PATH) {
  return /** @type {SendingConfig} */ (JSON.parse(readFileSync(configPath, 'utf8')));
}

/** @param {SendingConfig} config */
export function buildSenders(config) {
  const { domain, mailFromSubdomain, easyDkimTokens } = config;
  const mailHost = `${mailFromSubdomain}.${domain}`;
  const tokens = Array.isArray(easyDkimTokens) ? easyDkimTokens.filter(Boolean) : [];
  const listmonkBlocker =
    tokens.length === 3
      ? null
      : `SES Easy DKIM needs exactly 3 tokens in config/gokonative-ses-sending.json (have ${tokens.length})`;

  return [
    {
      name: 'Microsoft 365 mailbox',
      dkim: ['selector1', 'selector2'],
      spf: { host: domain, include: 'spf.protection.outlook.com' },
    },
    {
      name: 'Listmonk bulk (SES)',
      sesEasyDkim: tokens,
      spf: [
        { host: domain, include: 'amazonses.com' },
        { host: mailHost, include: 'amazonses.com' },
      ],
      blocker: listmonkBlocker,
    },
  ];
}

/** DNS answer as strings. "No such record" is []; any other failure throws. */
export function systemLookup(resolver = new Resolver({ timeout: 5000, tries: 3 })) {
  return async (host, type) => {
    try {
      const answer = await resolver.resolve(host, type);
      if (type === 'TXT') return answer.map((chunks) => chunks.join(''));
      if (type === 'MX') return answer.map((mx) => `${mx.priority} ${mx.exchange}`);
      if (type === 'CNAME') return answer.map(String);
      return answer;
    } catch (err) {
      if (ABSENT.has(err.code)) return [];
      throw new Error(`${type} ${host}: ${err.code ?? err.message}`);
    }
  };
}

const hasDkimKey = (records) => records.some((r) => /(^|;)\s*p=[A-Za-z0-9+/]/.test(r));

const sesDkimCnameOk = (records, token) => {
  const expected = `${String(token).toLowerCase()}.dkim.amazonses.com`;
  return records.some((target) => target.toLowerCase().replace(/\.$/, '') === expected);
};

/** @param {ReturnType<typeof buildSenders>[number]} sender @param {string} domain */
async function checkSender(sender, domain, lookup) {
  const dnsProblems = [];

  for (const selector of sender.dkim ?? []) {
    const host = `${selector}._domainkey.${domain}`;
    if (!hasDkimKey(await lookup(host, 'TXT'))) dnsProblems.push(`no DKIM public key at ${host}`);
  }

  for (const token of sender.sesEasyDkim ?? []) {
    const host = `${token}._domainkey.${domain}`;
    const cnames = await lookup(host, 'CNAME');
    if (!sesDkimCnameOk(cnames, token)) {
      dnsProblems.push(`no SES Easy DKIM CNAME at ${host} → ${token}.dkim.amazonses.com`);
    }
  }

  const spfRules = sender.spf ? (Array.isArray(sender.spf) ? sender.spf : [sender.spf]) : [];
  for (const { host, include } of spfRules) {
    const spf = (await lookup(host, 'TXT')).filter((r) => /^v=spf1(\s|$)/i.test(r));
    if (spf.length !== 1) dnsProblems.push(`${host} has ${spf.length} SPF records, needs exactly 1`);
    else if (!spf[0].split(/\s+/).includes(`include:${include}`)) {
      dnsProblems.push(`SPF at ${host} lacks include:${include}`);
    }
  }

  const configBlocker = sender.blocker ?? null;
  const problems = configBlocker ? [configBlocker, ...dnsProblems] : [...dnsProblems];
  const blocked = Boolean(configBlocker) && dnsProblems.length === 0;

  return {
    name: sender.name,
    ready: problems.length === 0,
    blocked,
    proof: sender.proof ?? null,
    problems,
  };
}

/** @param {Awaited<ReturnType<typeof systemLookup>>} lookup @param {SendingConfig} config */
export async function checkGokonativeAuth(lookup, config) {
  const domain = config.domain;
  const senders = [];
  for (const sender of buildSenders(config)) {
    senders.push(await checkSender(sender, domain, lookup));
  }

  const dmarcRecords = (await lookup(`_dmarc.${domain}`, 'TXT')).filter((r) => r.startsWith('v=DMARC1'));
  const record = dmarcRecords.length === 1 ? dmarcRecords[0] : null;
  const dmarc = {
    record,
    policy: record?.match(/;\s*p=\s*(none|quarantine|reject)/)?.[1] ?? null,
  };

  const dnsReady = dmarc.policy !== null && senders.every((s) => s.ready || s.blocked);
  return { senders, dmarc, dnsReady, ready: dnsReady && senders.every((s) => s.ready) };
}

export const exitCode = ({ ready, dnsReady }) => (ready ? 0 : dnsReady ? 3 : 1);

export function render({ senders, dmarc }) {
  const lines = senders.map((s) => {
    const delivery = s.proof ? `delivery proven ${s.proof}` : 'delivery unproven';
    const status = s.ready ? `DNS READY  ${s.name} (${delivery})` : `NOT READY  ${s.name}`;
    return `${status}${s.problems.map((p) => `\n           - ${p}`).join('')}`;
  });
  lines.push(`DMARC      ${dmarc.record ?? 'MISSING or duplicated'}`);
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const config = loadSendingConfig();
    const result = await checkGokonativeAuth(systemLookup(), config);
    console.log(render(result));
    process.exitCode = exitCode(result);
  } catch (err) {
    console.error(`lookup failed, no verdict: ${err.message}`);
    process.exitCode = 2;
  }
}