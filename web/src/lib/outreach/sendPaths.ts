/**
 * K-09 (KON-47): one shared send check for every outbound path.
 *
 * | Path | Ticket | Entry |
 * |------|--------|-------|
 * | Inquiry acknowledgement | K-10 | `sendInquiryAutoReply` → `sendOutreachEmail` |
 * | Newsletter signup confirmation | K-11 | `checkTwentySuppression` before Ghost magic link |
 * | Warm/campaign Mailgun dispatch | K-12 | `dispatchCanaryBatchMailgun` → `sendOutreachEmail` |
 *
 * All Mailgun sends funnel through `sendOutreachEmail`, which calls
 * `assertNotSuppressed`. K-11 calls the same checker directly for Ghost.
 *
 * Send flags stay OFF until Jeramey / Jake enable per channel.
 */

import {
  assertNotSuppressed,
  createTwentySuppressionChecker,
  type SuppressionChecker,
} from "@/lib/outreach/suppression";

export { assertNotSuppressed, createTwentySuppressionChecker };

/** Default checker for production send paths (Twenty env). */
export function sharedSuppressionChecker(): SuppressionChecker {
  return createTwentySuppressionChecker();
}

/**
 * K-10 gate helper: true when the address must not receive mail.
 * Throws when the suppression source fails (fail-closed for auto-reply).
 */
export async function emailIsSuppressedForSend(
  email: string,
  checker: SuppressionChecker = sharedSuppressionChecker(),
): Promise<boolean> {
  const result = await assertNotSuppressed(email, checker);
  if (result.ok) return false;
  if (result.reason === "suppressed") return true;
  throw new Error(result.reason);
}

/** Fixed test address for staging verification (optional env override). */
export const SUPPRESSED_TEST_ADDRESS_ENV = "KONATIVE_SUPPRESSED_TEST_EMAIL";

export function suppressedTestAddress(env: NodeJS.ProcessEnv = process.env): string {
  return (env[SUPPRESSED_TEST_ADDRESS_ENV] ?? "dnc+suppression-test@konative.com").trim().toLowerCase();
}