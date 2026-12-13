/** Public surfaces should not imply live stats without an as-of label after this many days. */
export const PUBLIC_CONTENT_MAX_AGE_DAYS = 30;

export function parseIsoDate(value?: string | null): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.valueOf()) ? null : d;
}

export function daysSince(iso: string, now = new Date()): number | null {
  const d = parseIsoDate(iso);
  if (!d) return null;
  return (now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24);
}

export function isOlderThanMaxAge(iso: string | undefined | null, now = new Date()): boolean {
  const age = iso ? daysSince(iso, now) : null;
  if (age === null) return true;
  return age > PUBLIC_CONTENT_MAX_AGE_DAYS;
}

export function formatAsOfLabel(iso: string | undefined | null): string | null {
  const d = parseIsoDate(iso ?? undefined);
  if (!d) return null;
  const formatted = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(d);
  return `Data as of ${formatted} (UTC)`;
}