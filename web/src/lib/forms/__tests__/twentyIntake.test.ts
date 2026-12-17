import { describe, expect, it } from "vitest";
import {
  formatAttributionForCrmNotes,
  twentyLaneFromAudience,
  twentyOpportunityStage,
} from "@/lib/forms/twentyIntake";
import { CAL_BOOKING_SCHEMA_TYPE } from "@/lib/forms/calBooking";

describe("twentyOpportunityStage", () => {
  it("starts form inquiries at NEW and Cal bookings at MEETING", () => {
    expect(twentyOpportunityStage("contactInquiry")).toBe("NEW");
    expect(twentyOpportunityStage(CAL_BOOKING_SCHEMA_TYPE)).toBe("MEETING");
  });
});

describe("twentyLaneFromAudience", () => {
  it("maps to the live Twenty lane enum", () => {
    expect(twentyLaneFromAudience("tribal nation")).toBe("TRIBAL");
    expect(twentyLaneFromAudience("datacenter colo")).toBe("DATACENTER");
    expect(twentyLaneFromAudience("enterprise buyer")).toBe("GENERAL");
  });
});

describe("formatAttributionForCrmNotes", () => {
  it("serializes non-empty UTM fields for n8n opportunity detail", () => {
    expect(
      formatAttributionForCrmNotes({
        utm_source: "konative.com",
        utm_campaign: "booking",
        utm_medium: "",
      }),
    ).toBe("utm_source=konative.com; utm_campaign=booking");
  });

  it("tolerates null attribution and null values", () => {
    expect(formatAttributionForCrmNotes(null)).toBe("");
    expect(formatAttributionForCrmNotes({ utm_source: null as unknown as string, a: "b" })).toBe("a=b");
  });
});
