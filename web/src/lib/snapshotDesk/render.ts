import { fieldDefById, getFieldTemplate } from "@/lib/snapshotDesk/fieldTemplate";
import {
  BUDGETARY_DISCLAIMER,
  type RenderedSnapshotDesk,
  type SnapshotDraft,
} from "@/lib/snapshotDesk/types";

const VARIANT_TITLE: Record<SnapshotDraft["variant"], string> = {
  dc_site_brief: "One-Page Site Brief (desk draft)",
  tribal_continuity: "Continuity Snapshot (desk draft)",
};

/**
 * Pure render for human review. Does not imply delivery permission — use `decideSnapshotDelivery`.
 */
export function renderSnapshotDesk(draft: SnapshotDraft): RenderedSnapshotDesk {
  const template = getFieldTemplate(draft.variant);
  const byId = new Map(draft.fields.map((f) => [f.fieldId, f]));
  const lines: string[] = [
    `# ${VARIANT_TITLE[draft.variant]}`,
    "",
    `**Site:** ${draft.siteLabel.trim()}`,
    "",
    "_Internal desk draft — not a customer-facing send until human approval and delivery gates pass._",
    "",
  ];

  for (const def of template) {
    const value = byId.get(def.fieldId);
    const body = (value?.body ?? "").trim() || "—";
    lines.push(`## ${def.label}`);
    lines.push(`_Source: \`${def.dataSource}\`${value?.capturedAt ? ` · captured ${value.capturedAt}` : ""}_`);
    if (value?.sourceLink) {
      lines.push(`_Citation: ${value.sourceLink}_`);
    }
    lines.push("");
    lines.push(body);
    if (def.buyerFacingMoney && body !== "—") {
      lines.push("");
      lines.push(`> ${BUDGETARY_DISCLAIMER}`);
    }
    lines.push("");
  }

  lines.push("---");
  lines.push(BUDGETARY_DISCLAIMER);

  const markdown = lines.join("\n");
  const text = markdown.replace(/^#+\s/gm, "").replace(/\*\*/g, "").replace(/`/g, "").replace(/^>/gm, "");
  return { title: VARIANT_TITLE[draft.variant], markdown, text };
}

/** Guardrail: buyer-facing money sections must include the budgetary line (G3). */
export function buyerFacingMoneyHasDisclaimer(markdown: string, fieldId: string, variant: SnapshotDraft["variant"]): boolean {
  const def = fieldDefById(variant, fieldId);
  if (!def?.buyerFacingMoney) return true;
  return markdown.includes(BUDGETARY_DISCLAIMER);
}