/** PostHog org project for konative.com (Wave 1 unmix). Public ingest token only — value is a GitHub repository variable, not git (KON-76). */
export const KONATIVE_WEB_POSTHOG_TOKEN_VAR = 'NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN' as const;

/** Shared Tolowa Studio project 620985 (`tolowa-web` / legacy roll-up) — must not power konative.com. */
export const LEGACY_TOLOWA_WEB_POSTHOG_GSM_SECRET = 'posthog-public-project-token' as const;

export const LEGACY_TOLOWA_WEB_POSTHOG_PROJECT_ID = '620985' as const;