/**
 * Parse a stored JSON TEXT or JSONB column into a plain object.
 * Returns {} for NULL, malformed JSON, and any valid JSON that is not an object
 * (`null`, arrays, numbers, strings) so callers can read properties safely.
 */
export function parseJsonObject(
  raw: string | Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === "object") {
    return !Array.isArray(raw) ? raw : {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}
