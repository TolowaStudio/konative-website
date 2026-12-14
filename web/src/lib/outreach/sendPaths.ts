/**
 * K-09 (KON-47): one shared send check for every outbound path.
 *
 * | Path | Ticket | Entry | Flag (off until Jeramey turns it on) |
 * |------|--------|-------|--------------------------------------|
 * | Inquiry acknowledgement | K-10 | `sendInquiryAutoReply` | `INQUIRY_AUTO_REPLY_ENABLED` |
 * | Newsletter signup confirmation | K-11 | `checkTwentySuppression` before Ghost | user-requested confirmation only; no issue send |
 * | Warm/campaign dispatch | K-12 | `dispatchCanaryBatchMailgun` and `ntia-outreach-send` | `KONATIVE_CAMPAIGN_SEND_ENABLED` |
 *
 * Mailgun sends funnel through `sendOutreachEmail`, which calls
 * `assertNotSuppressed`. K-11 calls the same checker before Ghost.
 */

import {
  assertNotSuppressed,
  createTwentySuppressionChecker,
  type SuppressionChecker,
} from "@/lib/outreach/suppression";

export { assertNotSuppressed, createTwentySuppressionChecker };

export const CAMPAIGN_SEND_FLAG = "KONATIVE_CAMPAIGN_SEND_ENABLED";

/** Default checker for production send paths (Twenty env). */
export function sharedSuppressionChecker(): SuppressionChecker {
  return createTwentySuppressionChecker();
}

/** K-12 stays off unless this flag is exactly "true". */
export function isCampaignSendEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env[CAMPAIGN_SEND_FLAG] ?? "").trim().toLowerCase() === "true";
}

/**
 * Live campaign sends require the flag. Dry runs are allowed so an operator
 * can preview without enabling the channel.
 */
export function campaignLiveSendBlocked(dryRun: boolean, env: NodeJS.ProcessEnv = process.env): boolean {
  return !dryRun && !isCampaignSendEnabled(env);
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
