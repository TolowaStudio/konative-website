/** Visitor-facing /news empty-state copy — no internal ops instructions (KON-59). */

export function publicNewsEmptyTitle(isDataUnavailable: boolean): string {
  if (isDataUnavailable) return "Feed unavailable";
  return "No stories match this view yet";
}

export function publicNewsEmptyBody(isDataUnavailable: boolean): string {
  if (isDataUnavailable) {
    return "We're having trouble loading the live desk. Please check back shortly.";
  }
  return "Try broadening your country or topic filters, or clear filters to see the full desk.";
}