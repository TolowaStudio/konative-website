/**
 * K-10 send path: acknowledgement-only auto-reply via Mailgun.
 *
 * OFF unless `INQUIRY_AUTO_REPLY_ENABLED === "true"`. Calls the shared
 * suppression check before any render or API call.
 */

import {
  decideAutoReply,
  getAutoReplyConfig,
  isAutoReplyEnabled,
  renderAcknowledgementEmail,
  type AutoReplyInquiry,
} from "@/lib/forms/autoReply";
import { sendOutreachEmail, type OutreachResult } from "@/lib/outreach/mailgun";
import { emailIsSuppressedForSend, sharedSuppressionChecker } from "@/lib/outreach/sendPaths";
import type { SuppressionChecker } from "@/lib/outreach/suppression";

export type InquiryAutoReplyResult =
  | { sent: false; reason: string }
  | { sent: true; outreach: OutreachResult };

export interface InquiryAutoReplyDeps {
  env?: NodeJS.ProcessEnv;
  suppression?: SuppressionChecker;
  send?: typeof sendOutreachEmail;
}

export async function sendInquiryAutoReply(
  inquiry: AutoReplyInquiry,
  deps: InquiryAutoReplyDeps = {},
): Promise<InquiryAutoReplyResult> {
  const env = deps.env ?? process.env;
  if (!isAutoReplyEnabled(env)) return { sent: false, reason: "disabled" };

  const checker = deps.suppression ?? sharedSuppressionChecker();
  const decision = await decideAutoReply(inquiry, {
    enabled: true,
    config: getAutoReplyConfig(env),
    isSuppressed: (email) => emailIsSuppressedForSend(email, checker),
  });
  if (!decision.send) return { sent: false, reason: decision.reason };

  const rendered = renderAcknowledgementEmail(inquiry, getAutoReplyConfig(env));
  const send = deps.send ?? sendOutreachEmail;
  const to = (inquiry.email ?? "").trim();
  const outreach = await send(
    {
      to,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      tags: ["inquiry-auto-reply", "k-10"],
    },
    { suppression: checker },
  );

  if (!outreach.ok) return { sent: false, reason: outreach.reason ?? "send-failed" };
  return { sent: true, outreach };
}
