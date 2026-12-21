// Express-consent record for Konative Dispatch signups (TS-4378, G5/G6).
//
// Legacy: the wording and record shape below describe the Sanity newsletterSubscriber
// records written by the retired Ghost signup path (KON-55). New signups go to Kit.
// Keep it as the record of what those visitors were shown.

export const CONSENT_VERSION = "2026-11-26.1";

export const CONSENT_WORDING =
  "Yes, email me the Konative Dispatch. I understand I can unsubscribe at any time, and I have read the Privacy Policy.";

/**
 * Sender postal address (CAN-SPAM / CASL / WA CEMA). Real value comes from env
 * at deploy time; the repo only carries the placeholder (no address in code).
 */
export const POSTAL_ADDRESS_PLACEHOLDER = "{{POSTAL_ADDRESS}}";

export function postalAddress(): string {
  const v = (process.env.NEXT_PUBLIC_POSTAL_ADDRESS ?? "").trim();
  return v || POSTAL_ADDRESS_PLACEHOLDER;
}

/**
 * Postal address for public page chrome (footer). Returns "" while the env var
 * is unset, so visitors never see the raw {{POSTAL_ADDRESS}} placeholder.
 */
export function postalAddressForDisplay(): string {
  const v = postalAddress();
  return v === POSTAL_ADDRESS_PLACEHOLDER ? "" : v;
}

export interface ConsentRecord {
  consentGiven: true;
  consentWording: string;
  consentVersion: string;
  consentAt: string;
  consentFormId: string;
  optInMethod: "double_opt_in";
  /** pending until the Ghost confirmation link was clicked. */
  optInStatus: "pending_confirmation";
}

export function buildConsentRecord(formId: string, now: Date = new Date()): ConsentRecord {
  return {
    consentGiven: true,
    consentWording: CONSENT_WORDING,
    consentVersion: CONSENT_VERSION,
    consentAt: now.toISOString(),
    consentFormId: formId,
    optInMethod: "double_opt_in",
    optInStatus: "pending_confirmation",
  };
}
