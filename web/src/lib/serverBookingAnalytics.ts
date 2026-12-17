import { createHash } from "node:crypto";
import { SITE_SUPER_PROPERTIES, analyticsEnv } from "@/lib/analyticsEnv";

/**
 * Server-side `booking` capture (KON-44). The site has no Cal.com embed: every booking
 * surface links out to cal.com, so the only real confirmation signal konative.com receives
 * is the signed BOOKING_CREATED webhook. Uses the same public ingestion token as the browser
 * (no new secret). No PII: no name, email, notes or booking uid in properties; the uid only
 * seeds a deterministic event uuid so a Cal.com webhook retry is deduplicated by PostHog.
 * Best-effort: never throws, never blocks the webhook response on failure.
 */
export async function captureBookingServerSide(
  booking: { externalId: string; eventSlug: string },
  requestHost?: string,
): Promise<void> {
  const token = (process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN ?? "").trim();
  if (!token) return;
  const host = (process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com").replace(/\/+$/, "");
  try {
    const h = createHash("sha256").update(String(booking.externalId)).digest("hex");
    const uuid = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
    const response = await fetch(`${host}/capture/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: token,
        event: "booking",
        uuid,
        distinct_id: "cal-webhook",
        properties: {
          ...SITE_SUPER_PROPERTIES,
          env: analyticsEnv(requestHost),
          source: "cal_webhook",
          event_type: booking.eventSlug || "unknown",
          $process_person_profile: false,
        },
      }),
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) {
      console.error(`[cal-webhook] PostHog booking capture returned ${response.status}`);
    }
  } catch (err) {
    console.error("[cal-webhook] PostHog booking capture failed:", err);
  }
}
