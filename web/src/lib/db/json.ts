/**
 * Parse a stored JSON TEXT column into a plain object.
 * Returns {} for NULL, malformed JSON, and any valid JSON that is not an object
 * (`null`, arrays, numbers, strings) so callers can read properties safely.
 */
export function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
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
