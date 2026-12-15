import { KIT_FUNDING_CALENDAR_FORM_ACTION } from "@/content/tribalFundingCalendar2027";

export type KitFundingCalendarSubmitResult = "success" | "error";

/** Post a calendar signup to Kit’s public form endpoint (browser-safe, no API key). */
export async function submitKitFundingCalendarSignup(
  email: string,
  fetchImpl: typeof fetch = fetch,
): Promise<KitFundingCalendarSubmitResult> {
  const trimmed = email.trim();
  if (!trimmed) return "error";

  try {
    const res = await fetchImpl(KIT_FUNDING_CALENDAR_FORM_ACTION, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email_address: trimmed }),
    });
    if (!res.ok) return "error";
    return "success";
  } catch {
    return "error";
  }
}