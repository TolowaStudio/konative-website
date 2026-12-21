/**
 * Kit (Briefing platform) — public signup form shared by /dispatch, the tribal
 * funding calendar (KON-54), and other newsletter CTAs. Form id from Kit Grow.
 */
export const KIT_BRIEFING_FORM_ID = "10232167" as const;

export const KIT_BRIEFING_FORM_ACTION =
  `https://app.convertkit.com/forms/${KIT_BRIEFING_FORM_ID}/subscriptions` as const;

export type KitBriefingSubmitResult = "success" | "error";

/**
 * Post a Briefing signup to Kit's public form endpoint (browser-safe, no API key).
 * `no-cors` yields an opaque response, so only network failures can be reported.
 */
export async function submitKitBriefingSignup(
  email: string,
  fetchImpl: typeof fetch = fetch,
): Promise<KitBriefingSubmitResult> {
  const trimmed = email.trim();
  if (!trimmed) return "error";
  try {
    await fetchImpl(KIT_BRIEFING_FORM_ACTION, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email_address: trimmed }),
    });
    return "success";
  } catch {
    return "error";
  }
}
