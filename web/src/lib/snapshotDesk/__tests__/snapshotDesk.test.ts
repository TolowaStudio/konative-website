import { describe, it, expect } from "vitest";

import { evaluateAccuracyBar } from "@/lib/snapshotDesk/accuracyBar";
import {
  decideSnapshotDelivery,
  isSnapshotAutoDeliverEnabled,
  isSnapshotK14Unblocked,
} from "@/lib/snapshotDesk/gate";
import { getFieldTemplate, namedDataSourcePerField } from "@/lib/snapshotDesk/fieldTemplate";
import {
  buyerFacingMoneyHasDisclaimer,
  markdownSectionForField,
  renderSnapshotDesk,
} from "@/lib/snapshotDesk/render";
import {
  BUDGETARY_DISCLAIMER,
  SNAPSHOT_ACCURACY_BAR_VERSION,
  type SnapshotDraft,
  type SnapshotFieldValue,
} from "@/lib/snapshotDesk/types";

function dcField(
  fieldId: string,
  dataSource: SnapshotFieldValue["dataSource"],
  body: string,
  extra?: Partial<SnapshotFieldValue>,
): SnapshotFieldValue {
  return {
    fieldId,
    dataSource,
    body,
    capturedAt: "2026-12-03T20:00:00Z",
    ...extra,
  };
}

function validDcDraft(overrides?: Partial<SnapshotDraft>): SnapshotDraft {
  const fields: SnapshotFieldValue[] = [
    dcField("site_address", "client_intake", "123 Build Ln, Quincy, WA"),
    dcField("required_services", "client_intake", "DIA 10G, diverse paths"),
    dcField("target_in_service", "client_intake", "2027-Q2"),
    dcField("on_net_read", "pathfinder_partner_lookup", "Two on-net paths at entrance A (internal lookup)."),
    dcField("near_net_lateral", "konative_lateral_estimator", "~400 ft lateral to entrance B."),
    dcField("diversity_read", "human_analyst_synthesis", "Single-entrance risk; recommend second entrance."),
    dcField("indicative_mrc_band", "public_median_benchmarks", "Mid four figures USD/mo band for 10G DIA in market.", {
      sourceLink: "https://example.com/median-benchmark-2026",
    }),
    dcField("lead_time_risk", "human_analyst_synthesis", "Construction season may add 8–12 weeks."),
    dcField("non_public_proof", "pathfinder_partner_lookup", "Partner tool shows lateral <500 ft to alternate carrier."),
    dcField("recommended_next_step", "human_analyst_synthesis", "Mutual NDA then firm quote set."),
  ];
  return {
    variant: "dc_site_brief",
    siteLabel: "123 Build Ln, Quincy, WA",
    fields,
    humanApprovedBy: "jeramey",
    humanApprovedAt: "2026-12-03T20:30:00Z",
    ...overrides,
  };
}

describe("K-E1 snapshot desk field template", () => {
  it("assigns exactly one named data source per field", () => {
    for (const variant of ["dc_site_brief", "tribal_continuity"] as const) {
      const map = namedDataSourcePerField(variant);
      const defs = getFieldTemplate(variant);
      expect(Object.keys(map).length).toBe(defs.length);
      for (const def of defs) {
        expect(map[def.fieldId]).toBe(def.dataSource);
      }
    }
  });
});

describe("K-E1 accuracy bar", () => {
  it("passes a complete DC draft", () => {
    const r = evaluateAccuracyBar(validDcDraft());
    expect(r.ok).toBe(true);
    expect(r.version).toBe(SNAPSHOT_ACCURACY_BAR_VERSION);
  });

  it("fails when data source does not match the template", () => {
    const draft = validDcDraft();
    draft.fields = draft.fields.map((f) =>
      f.fieldId === "on_net_read" ? { ...f, dataSource: "client_intake" } : f,
    );
    const r = evaluateAccuracyBar(draft);
    expect(r.ok).toBe(false);
    expect(r.failures).toContain("data-source-mismatch:on_net_read");
  });

  it("rejects non-ISO capturedAt timestamps", () => {
    const draft = validDcDraft();
    draft.fields = draft.fields.map((f) =>
      f.fieldId === "site_address" ? { ...f, capturedAt: "yes" } : f,
    );
    const r = evaluateAccuracyBar(draft);
    expect(r.ok).toBe(false);
    expect(r.failures).toContain("invalid-captured-at:site_address");
  });

  it("requires source links for public median MRC", () => {
    const draft = validDcDraft();
    draft.fields = draft.fields.map((f) =>
      f.fieldId === "indicative_mrc_band" ? { ...f, sourceLink: undefined } : f,
    );
    const r = evaluateAccuracyBar(draft);
    expect(r.ok).toBe(false);
    expect(r.failures).toContain("missing-source-link:indicative_mrc_band");
  });
});

describe("K-E1 snapshot render", () => {
  it("labels buyer-facing money as budgetary, not a quote (G3)", () => {
    const rendered = renderSnapshotDesk(validDcDraft({ humanApprovedBy: undefined }));
    const mrcSection = markdownSectionForField(rendered.markdown, "indicative_mrc_band", "dc_site_brief");
    expect(mrcSection).not.toBeNull();
    expect(mrcSection).toContain(BUDGETARY_DISCLAIMER);
    expect(buyerFacingMoneyHasDisclaimer(rendered.markdown, "indicative_mrc_band", "dc_site_brief")).toBe(true);
  });

  it("does not assert on-net, carrier brands, or commission (G3, G4)", () => {
    const rendered = renderSnapshotDesk(validDcDraft());
    const all = rendered.markdown + rendered.text;
    expect(all).not.toMatch(/commission|Verizon|AT&T|Lumen|on-net at this address is guaranteed/i);
  });
});

describe("K-E1 delivery gate", () => {
  const enabledK14 = {
    autoDeliverEnabled: true,
    k14Unblocked: true,
    accuracyBarVersion: SNAPSHOT_ACCURACY_BAR_VERSION,
  };

  it("is OFF by default (G1)", () => {
    expect(isSnapshotAutoDeliverEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(
      decideSnapshotDelivery(validDcDraft(), {
        autoDeliverEnabled: false,
        k14Unblocked: true,
        accuracyBarVersion: SNAPSHOT_ACCURACY_BAR_VERSION,
      }),
    ).toEqual({ deliver: false, reason: "auto-deliver-disabled" });
  });

  it("stays held until K-14", () => {
    expect(isSnapshotK14Unblocked({} as NodeJS.ProcessEnv)).toBe(false);
    expect(
      decideSnapshotDelivery(validDcDraft(), {
        autoDeliverEnabled: true,
        k14Unblocked: false,
        accuracyBarVersion: SNAPSHOT_ACCURACY_BAR_VERSION,
      }),
    ).toEqual({ deliver: false, reason: "held-until-k-14" });
  });

  it("requires human approval even when flags are on", () => {
    expect(decideSnapshotDelivery(validDcDraft({ humanApprovedBy: "", humanApprovedAt: "" }), enabledK14)).toEqual({
      deliver: false,
      reason: "human-approval-required",
    });
  });

  it("allows deliver only when bar passes, human approved, and flags on", () => {
    expect(decideSnapshotDelivery(validDcDraft(), enabledK14)).toEqual({ deliver: true });
  });

  it("blocks when accuracy bar fails", () => {
    const draft = validDcDraft();
    draft.fields = draft.fields.filter((f) => f.fieldId !== "non_public_proof");
    expect(decideSnapshotDelivery(draft, enabledK14)).toEqual({ deliver: false, reason: "accuracy-bar-failed" });
  });
});