import type { CampaignBatch } from "@/lib/outreach/campaign/batchLifecycle";
import { transitionCanaryToSending } from "@/lib/outreach/campaign/batchLifecycle";
import type { SendSafetyGateDeps } from "@/lib/jev/sendSafetyGate";
import { sendOutreachEmail, type OutreachEmail, type OutreachResult } from "@/lib/outreach/mailgun";
import { campaignLiveSendBlocked } from "@/lib/outreach/sendPaths";

export type DispatchCanarySendResult =
  | { ok: true; batch: CampaignBatch; send: OutreachResult }
  | { ok: false; batch: CampaignBatch; reason: string; send?: OutreachResult };

/**
 * K-12 Mailgun dispatch for an existing canary batch.
 * Live sends stay off unless `KONATIVE_CAMPAIGN_SEND_ENABLED=true`.
 * When a live send is allowed, send_safety runs at canary→sending immediately
 * before `sendOutreachEmail`, which applies the shared suppression check.
 */
export async function dispatchCanaryBatchMailgun(args: {
  batch: CampaignBatch;
  to: string | string[];
  tags?: string[];
  dryRun?: boolean;
  env?: NodeJS.ProcessEnv;
  gate?: Partial<SendSafetyGateDeps>;
}): Promise<DispatchCanarySendResult> {
  if (campaignLiveSendBlocked(args.dryRun === true, args.env ?? process.env)) {
    return { ok: false, batch: args.batch, reason: "disabled" };
  }

  const transition = await transitionCanaryToSending({ batch: args.batch, gate: args.gate });
  if (!transition.ok) {
    return { ok: false, batch: transition.batch, reason: transition.reason };
  }

  const email: OutreachEmail = {
    to: args.to,
    subject: args.batch.touch.subject,
    html: args.batch.touch.html,
    text: args.batch.touch.text,
    tags: args.tags,
    dryRun: args.dryRun,
  };

  // K-12: campaign mail goes through sendOutreachEmail, which calls the shared check.
  const send = await sendOutreachEmail(email);
  if (!send.ok) {
    return { ok: false, batch: args.batch, reason: send.reason ?? "mailgun-failed", send };
  }

  args.batch.status = "completed";
  return { ok: true, batch: args.batch, send };
}
