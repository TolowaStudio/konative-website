import { CAL_BOOKING_SCHEMA_TYPE } from "@/lib/forms/calBooking";

/** Twenty opportunity stage for a konative.com intake envelope (W6+W7 / KON-10). */
export type TwentyOpportunityStage = "NEW" | "MEETING";

export function twentyOpportunityStage(schemaType: string): TwentyOpportunityStage {
  return schemaType === CAL_BOOKING_SCHEMA_TYPE ? "MEETING" : "NEW";
}

/** Live Twenty lane enum (see docs/operations/n8n/runtime-notes.md). */
export type TwentyOpportunityLane = "TRIBAL" | "DATACENTER" | "GENERAL";

export function twentyLaneFromAudience(audience: string): TwentyOpportunityLane {
  const a = audience.toLowerCase();
  if (a.includes("trib")) return "TRIBAL";
  if (a.includes("data") || a.includes("colo") || a.includes("datacenter")) return "DATACENTER";
  return "GENERAL";
}

export function formatAttributionForCrmNotes(attribution: Record<string, string> | null | undefined): string {
  // Attribution arrives as runtime JSON: tolerate null / non-string values.
  const entries = Object.entries(attribution ?? {}).filter(([, v]) => typeof v === "string" && v.trim());
  if (!entries.length) return "";
  return entries.map(([k, v]) => `${k}=${v}`).join("; ");
}
