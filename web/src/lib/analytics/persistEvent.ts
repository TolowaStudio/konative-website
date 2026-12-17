export interface AnalyticsEventPayload {
  event_type: string;
  entity_type: string;
  entity_id: string;
  metadata?: Record<string, unknown>;
  created_at?: string;
}

/**
 * Persist a first-party analytics event without a third-party database.
 * Events are written to structured logs (Cloud Logging / Worker logs).
 */
export async function persistAnalyticsEvent(payload: AnalyticsEventPayload): Promise<void> {
  if (process.env.KONATIVE_ANALYTICS_PERSIST === "off") {
    throw new Error("analytics persist disabled");
  }
  const created_at = payload.created_at ?? new Date().toISOString();
  console.info("Konative analytics event", {
    event: "konative_analytics_event",
    ...payload,
    created_at,
  });
}