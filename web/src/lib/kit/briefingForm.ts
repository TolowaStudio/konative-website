/**
 * Kit (Briefing platform) — public signup form shared by /dispatch, the tribal
 * funding calendar (KON-54), and other newsletter CTAs. Form id from Kit Grow.
 */
export const KIT_BRIEFING_FORM_ID = "10232167" as const;

export const KIT_BRIEFING_FORM_ACTION =
  `https://app.convertkit.com/forms/${KIT_BRIEFING_FORM_ID}/subscriptions` as const;