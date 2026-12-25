import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SENDING_CONFIG_PATH = join(__dirname, '../config/gokonative-ses-sending.json');

export const REQUIRED_SES_EVENT_TYPES = ['BOUNCE', 'COMPLAINT', 'DELIVERY'];
export const ESTATE_LISTMONK_HOSTNAME = 'listmonk.tolowastudio.com';

/** @param {string} [configPath] */
export function loadGokonativeSesSendingConfig(configPath = DEFAULT_SENDING_CONFIG_PATH) {
  return JSON.parse(readFileSync(configPath, 'utf8'));
}

/** @param {ReturnType<typeof loadGokonativeSesSendingConfig>} config */
export function assertProductionAccessRecorded(config) {
  const status = config?.sesProductionAccess?.status;
  if (status !== 'pending_verification' && status !== 'submitted' && status !== 'granted') {
    throw new Error(
      `sesProductionAccess.status must be "pending_verification", "submitted", or "granted" (got ${JSON.stringify(status)})`,
    );
  }
  if (status === 'submitted') {
    const caseId = config.sesProductionAccess.caseId;
    if (caseId == null || String(caseId).trim() === '') {
      throw new Error('sesProductionAccess.caseId must be a non-empty string');
    }
  }
}

/**
 * KON-53 sending contract: SES us-east-2 over STARTTLS 587 as sole SMTP server,
 * Jake Rivers sender, SNS bounce/complaint/delivery events into Listmonk, and the
 * estate hostname kept resolving. Throws on the first violation.
 * @param {ReturnType<typeof loadGokonativeSesSendingConfig>} config
 */
export function assertKon53SendingContract(config) {
  const fail = (m) => {
    throw new Error(`KON-53 contract: ${m}`);
  };
  if (config.sesRegion !== 'us-east-2') fail(`sesRegion must be "us-east-2" (got ${JSON.stringify(config.sesRegion)})`);
  const lm = config.listmonk ?? {};
  if (lm.host !== 'ventures') fail('listmonk.host must be "ventures"');
  const smtp = lm.smtp ?? {};
  if (smtp.host !== 'email-smtp.us-east-2.amazonaws.com') fail('smtp.host must be the us-east-2 SES endpoint');
  if (smtp.port !== 587 || smtp.tls !== 'STARTTLS') fail('smtp must be port 587 with STARTTLS');
  if (smtp.soleEnabledServer !== true) fail('SES must be the sole enabled SMTP server');
  if (lm.fromAddress !== 'Jake Rivers <jake@gokonative.com>') fail('fromAddress must be "Jake Rivers <jake@gokonative.com>"');

  const er = lm.estateRedirect ?? {};
  if (er.hostname !== ESTATE_LISTMONK_HOSTNAME) fail(`estateRedirect.hostname must be ${ESTATE_LISTMONK_HOSTNAME}`);
  if (!['redirect', 'proxy', 'redirect_or_proxy'].includes(er.mode)) fail('estateRedirect.mode must be redirect or proxy');
  if (lm.publicUrl != null && new URL(lm.publicUrl).hostname === ESTATE_LISTMONK_HOSTNAME) {
    fail('publicUrl must be the ventures URL, not the estate hostname');
  }
  if (lm.migrationStatus === 'cutover_complete') {
    if (!lm.publicUrl || !/^https:\/\//.test(lm.publicUrl)) fail('cutover_complete requires an https publicUrl');
  } else if (lm.migrationStatus !== 'pending_cutover') {
    fail('migrationStatus must be "pending_cutover" or "cutover_complete"');
  }

  const ev = lm.sesEvents ?? {};
  for (const t of REQUIRED_SES_EVENT_TYPES) {
    if (!ev.eventTypes?.includes(t)) fail(`sesEvents.eventTypes must include ${t}`);
  }
  if (!ev.configurationSet || !ev.snsTopic) fail('sesEvents needs configurationSet and snsTopic');
  if (!/^\/webhooks\/service\/ses$/.test(ev.listmonkWebhookPath ?? '')) {
    fail('sesEvents.listmonkWebhookPath must be /webhooks/service/ses');
  }
  if (config.dmarc?.target !== 'p=quarantine') fail('dmarc.target must be p=quarantine');
}

/**
 * Builds the SNS SubscriptionConfirmation-free test notification Listmonk's SES
 * webhook accepts, for demonstrating event flow (one per event type).
 * @param {'BOUNCE'|'COMPLAINT'|'DELIVERY'} type
 * @param {string} recipient
 */
export function buildSesTestEvent(type, recipient) {
  if (!REQUIRED_SES_EVENT_TYPES.includes(type)) throw new Error(`unsupported SES event type ${type}`);
  const eventType = { BOUNCE: 'Bounce', COMPLAINT: 'Complaint', DELIVERY: 'Delivery' }[type];
  const mail = { destination: [recipient], source: 'jake@gokonative.com' };
  const detail = {
    Bounce: { bounce: { bounceType: 'Permanent', bouncedRecipients: [{ emailAddress: recipient }] } },
    Complaint: { complaint: { complainedRecipients: [{ emailAddress: recipient }] } },
    Delivery: { delivery: { recipients: [recipient] } },
  }[eventType];
  return {
    Type: 'Notification',
    Message: JSON.stringify({ eventType, mail, ...detail }),
  };
}
