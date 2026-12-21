import { describe, it, expect } from "vitest";

import { evaluateAccuracyBar } from "@/lib/snapshotDesk/accuracyBar";
import {
  decideSnapshotDelivery,
  isSnapshotAutoDeliverEnabled,
  isSnapshotK14Unblocked,
} from "@/lib/snapshotDesk/gate";
import { namedDataSourcePerField } from "@/lib/snapshotDesk/fieldTemplate";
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

function validTribalDraft(): SnapshotDraft {
  const fields: SnapshotFieldValue[] = [
    dcField("site_address", "client_intake", "Tribal admin building"),
    dcField("renewal_window", "client_intake", "2027-H1"),
    dcField("current_carriers", "client_intake", "Client-stated primary and backup"),
    dcField("alternatives_read", "human_analyst_synthesis", "Gap on diverse entrance B."),
    dcField("indicative_mrc_band", "public_median_benchmarks", "Low five figures USD/mo band.", {
      sourceLink: "https://example.com/tribal-median-2026",
    }),
    dcField("non_public_proof", "carrier_se_correspondence", "SE email confirms alternate path feasibility."),
    dcField("recommended_next_step", "human_analyst_synthesis", "Schedule continuity workshop."),
  ];
  return {
    variant: "tribal_continuity",
    siteLabel: "Tribal admin building",
    fields,
    humanApprovedBy: "jeramey",
    humanApprovedAt: "2026-12-03T20:30:00Z",
  };
}

describe("K-E1 snapshot desk field template", () => {
  const VALID_SOURCES = [
    "client_intake",
    "fcc_public_filings",
    "konative_intel_map",
    "konative_lateral_estimator",
    "public_median_benchmarks",
    "pathfinder_partner_lookup",
    "carrier_se_correspondence",
    "human_analyst_synthesis",
  ];
  const EXPECTED = {
    dc_site_brief: {
      site_address: "client_intake",
      required_services: "client_intake",
      target_in_service: "client_intake",
      on_net_read: "pathfinder_partner_lookup",
      near_net_lateral: "konative_lateral_estimator",
      diversity_read: "human_analyst_synthesis",
      indicative_mrc_band: "public_median_benchmarks",
      lead_time_risk: "human_analyst_synthesis",
      non_public_proof: "pathfinder_partner_lookup",
      recommended_next_step: "human_analyst_synthesis",
    },
    tribal_continuity: {
      site_address: "client_intake",
      renewal_window: "client_intake",
      current_carriers: "client_intake",
      alternatives_read: "human_analyst_synthesis",
      indicative_mrc_band: "public_median_benchmarks",
      non_public_proof: "carrier_se_correspondence",
      recommended_next_step: "human_analyst_synthesis",
    },
  } as const;

  it("assigns the literal named data source to each field", () => {
    for (const variant of ["dc_site_brief", "tribal_continuity"] as const) {
      const map = namedDataSourcePerField(variant);
      expect(map).toEqual(EXPECTED[variant]);
      for (const src of Object.values(map)) {
        expect(VALID_SOURCES).toContain(src);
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

  it.each(["yes", "December 3, 2026", "12/03/2026"])("rejects non-ISO capturedAt timestamps (%s)", (capturedAt) => {
    const draft = validDcDraft();
    draft.fields = draft.fields.map((f) =>
      f.fieldId === "site_address" ? { ...f, capturedAt } : f,
    );
    const r = evaluateAccuracyBar(draft);
    expect(r.ok).toBe(false);
    expect(r.failures).toContain("invalid-captured-at:site_address");
  });

  it("rejects MRC wording that reads like a firm quote", () => {
    const draft = validDcDraft();
    draft.fields = draft.fields.map((f) =>
      f.fieldId === "indicative_mrc_band" ? { ...f, body: "Guaranteed $4500/mo locked rate." } : f,
    );
    const r = evaluateAccuracyBar(draft);
    expect(r.ok).toBe(false);
    expect(r.failures).toContain("mrc-looks-like-firm-quote");
  });

  it("fails when a non-NDA field carries a carrier brand (G3)", () => {
    const draft = validDcDraft();
    draft.fields = draft.fields.map((f) =>
      f.fieldId === "diversity_read" ? { ...f, body: "Lumen has on-net fiber at entrance A." } : f,
    );
    const r = evaluateAccuracyBar(draft);
    expect(r.ok).toBe(false);
    expect(r.failures).toContain("forbidden-carrier-claim:diversity_read");
  });

  it("reports unknown and duplicate field ids", () => {
    const draft = validDcDraft();
    draft.fields = [...draft.fields, dcField("not_in_template", "client_intake", "extra")];
    expect(evaluateAccuracyBar(draft).failures).toContain("unknown-field:not_in_template");

    const dup = validDcDraft();
    dup.fields = [...dup.fields, dcField("site_address", "client_intake", "dup row")];
    expect(evaluateAccuracyBar(dup).failures).toContain("duplicate-field-id");
  });

  it("passes a complete tribal continuity draft", () => {
    const draft = validTribalDraft();
    expect(evaluateAccuracyBar(draft).ok).toBe(true);
    const rendered = renderSnapshotDesk(draft);
    expect(
      buyerFacingMoneyHasDisclaimer(rendered.markdown, "indicative_mrc_band", "tribal_continuity"),
    ).toBe(true);
    expect(
      decideSnapshotDelivery(draft, {
        autoDeliverEnabled: true,
        k14Unblocked: true,
        accuracyBarVersion: SNAPSHOT_ACCURACY_BAR_VERSION,
      }),
    ).toEqual({ deliver: true });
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

  it.each(["on_net_read", "near_net_lateral"])("rejects commission and guarantee language in %s (G3/G4)", (id) => {
    for (const body of [
      "Verizon on-net at this address is guaranteed; 12% commission on MRC.",
      "Route is on-net at this address is guaranteed.",
      "Partner commission applies.",
    ]) {
      const draft = validDcDraft();
      draft.fields = draft.fields.map((f) => (f.fieldId === id ? { ...f, body } : f));
      const r = evaluateAccuracyBar(draft);
      expect(r.ok).toBe(false);
      expect(r.failures).toContain(`forbidden-claim:${id}`);
    }
  });

  it("blocks carrier-bearing on-net text from automated delivery (no NDA state)", () => {
    const draft = validDcDraft();
    draft.fields = draft.fields.map((f) =>
      f.fieldId === "on_net_read" ? { ...f, body: "Verizon and AT&T on-net at entrance A (partner lookup)." } : f,
    );
    expect(
      decideSnapshotDelivery(draft, {
        autoDeliverEnabled: true,
        k14Unblocked: true,
        accuracyBarVersion: SNAPSHOT_ACCURACY_BAR_VERSION,
      }),
    ).toEqual({ deliver: false, reason: "carrier-names-require-manual-delivery" });
  });

  it("allows carrier-bearing text in NDA-gated on-net fields for human review", () => {
    const draft = validDcDraft();
    draft.fields = draft.fields.map((f) =>
      f.fieldId === "on_net_read"
        ? { ...f, body: "Verizon and AT&T on-net at entrance A (partner lookup)." }
        : f,
    );
    expect(evaluateAccuracyBar(draft).ok).toBe(true);
  });
});

describe("K-E1 delivery gate", () => {
  const enabledK14 = {
    autoDeliverEnabled: true,
    k14Unblocked: true,
    accuracyBarVersion: SNAPSHOT_ACCURACY_BAR_VERSION,
  };

  it("reads env flags when set to true", () => {
    const env = {
      SNAPSHOT_DESK_AUTO_DELIVER_ENABLED: "true",
      SNAPSHOT_DESK_K14_UNBLOCKED: "TRUE",
    } as NodeJS.ProcessEnv;
    expect(isSnapshotAutoDeliverEnabled(env)).toBe(true);
    expect(isSnapshotK14Unblocked(env)).toBe(true);
    expect(isSnapshotAutoDeliverEnabled({ SNAPSHOT_DESK_AUTO_DELIVER_ENABLED: "1" } as NodeJS.ProcessEnv)).toBe(
      false,
    );
  });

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

  it("allows deliver only when bar passes, human approved, flags on, and no NDA-gated field is populated", () => {
    expect(decideSnapshotDelivery(validTribalDraft(), enabledK14)).toEqual({ deliver: true });
  });

  it("keeps a DC brief with brand-free on-net / lateral reads on the manual path (G3)", () => {
    // validDcDraft carries "Two on-net paths at entrance A" and a lateral estimate: no brand named.
    expect(decideSnapshotDelivery(validDcDraft(), enabledK14)).toEqual({
      deliver: false,
      reason: "nda-gated-fields-require-manual-delivery",
    });
    for (const id of ["on_net_read", "near_net_lateral"]) {
      const draft = validDcDraft();
      draft.fields = draft.fields.map((f) =>
        f.fieldId === id ? { ...f, body: "Lit building; on-net at the meet-me room." } : f,
      );
      expect(evaluateAccuracyBar(draft).ok).toBe(true);
      expect(decideSnapshotDelivery(draft, enabledK14)).toEqual({
        deliver: false,
        reason: "nda-gated-fields-require-manual-delivery",
      });
    }
  });

  it.each(["Ziply", "Spectrum", "Cox", "Frontier", "Crown Castle", "Lightpath"])(
    "treats %s as a carrier name: blocked from unattended delivery and from non-NDA fields",
    (brand) => {
      const onNet = validDcDraft();
      onNet.fields = onNet.fields.map((f) =>
        f.fieldId === "on_net_read" ? { ...f, body: `${brand} on-net at entrance A.` } : f,
      );
      expect(decideSnapshotDelivery(onNet, enabledK14)).toEqual({
        deliver: false,
        reason: "carrier-names-require-manual-delivery",
      });

      const tribal = validTribalDraft();
      tribal.fields = tribal.fields.map((f) =>
        f.fieldId === "alternatives_read" ? { ...f, body: `${brand} has a diverse path.` } : f,
      );
      expect(evaluateAccuracyBar(tribal).failures).toContain("forbidden-carrier-claim:alternatives_read");
      expect(decideSnapshotDelivery(tribal, enabledK14)).toMatchObject({ deliver: false });
    },
  );

  it("blocks when accuracy bar fails", () => {
    const draft = validDcDraft();
    draft.fields = draft.fields.filter((f) => f.fieldId !== "non_public_proof");
    expect(decideSnapshotDelivery(draft, enabledK14)).toEqual({ deliver: false, reason: "accuracy-bar-failed" });
  });

  it("blocks when accuracy bar version does not match deps", () => {
    expect(
      decideSnapshotDelivery(validDcDraft(), {
        ...enabledK14,
        accuracyBarVersion: "k-e1-stale",
      }),
    ).toEqual({ deliver: false, reason: "accuracy-bar-version-mismatch" });
  });
});