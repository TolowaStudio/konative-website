/** Client-side Konative web analytics (PostHog via `tolowa:analytics`). No PII in properties. */

export const ESTIMATOR_USE_SESSION_KEY = 'konative:estimator_use_sent';

const SNAPSHOT_CONTACT_PROJECT_TYPES = new Set([
  'tribal_enterprise',
  'data_center',
  'market_intelligence',
]);

export type KonativeWebAnalyticsEvent = 'snapshot_request' | 'demo_request' | 'booking' | 'estimator_use';

const CONTACT_DEMO_REQUEST = { event: 'demo_request' as const, properties: { form: 'contact', page: 'contact' } };

export function analyticsEventForContactSubmit(projectType: string | undefined): {
  event: 'snapshot_request' | 'demo_request';
  properties: Record<string, string>;
} {
  const pt = (projectType ?? '').trim();
  // tribal_carrier_check on /contact stays a plain demo_request: the dedicated
  // carrier-check form owns its own snapshot_request (KON-44 review).
  if (SNAPSHOT_CONTACT_PROJECT_TYPES.has(pt)) {
    const snapshotKind =
      pt === 'data_center' ? 'site_brief' : pt === 'tribal_enterprise' ? 'continuity' : 'brief';
    return {
      event: 'snapshot_request',
      properties: { form: 'contact', snapshot_kind: snapshotKind, project_type: pt },
    };
  }
  return CONTACT_DEMO_REQUEST;
}

/** Snapshot-intent contact submits keep `demo_request` and add `snapshot_request` (KON-44). */
export function contactSubmitAnalyticsEvents(projectType: string | undefined): Array<{
  event: KonativeWebAnalyticsEvent;
  properties: Record<string, string>;
}> {
  const primary = analyticsEventForContactSubmit(projectType);
  if (primary.event === 'snapshot_request') {
    return [CONTACT_DEMO_REQUEST, primary];
  }
  return [primary];
}

export function dispatchContactSubmitAnalytics(projectType: string | undefined) {
  for (const detail of contactSubmitAnalyticsEvents(projectType)) {
    dispatchKonativeAnalytics(detail);
  }
}

export function dispatchCarrierCheckSubmitAnalytics() {
  dispatchKonativeAnalytics(carrierCheckSnapshotAnalytics());
}

export function carrierCheckSnapshotAnalytics(): {
  event: 'snapshot_request';
  properties: Record<string, string>;
} {
  return {
    event: 'snapshot_request',
    properties: { form: 'carrier_check', snapshot_kind: 'carrier_coverage' },
  };
}

export function estimatorUseProperties(input: {
  constructionType: string;
  terrain: string;
  diversity: string;
}): Record<string, string> {
  return {
    page: '/tools/lateral-estimator',
    construction_type: input.constructionType,
    terrain: input.terrain,
    diversity: input.diversity,
  };
}

export function dispatchKonativeAnalytics(detail: { event: string; properties?: Record<string, string> }) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('tolowa:analytics', { detail }));
}

export function sessionEstimatorUseWasSent(): boolean {
  try {
    if (typeof sessionStorage === 'undefined') return false;
    return sessionStorage.getItem(ESTIMATOR_USE_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

export function markSessionEstimatorUseSent(): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(ESTIMATOR_USE_SESSION_KEY, '1');
  } catch {
    // Privacy modes may block storage; in-memory guard still applies.
  }
}

export function shouldEmitEstimatorUse(input: {
  valid: boolean;
  touched: boolean;
  inMemorySent: boolean;
  sessionAlreadyUsed: boolean;
}): boolean {
  if (!input.valid || !input.touched || input.inMemorySent || input.sessionAlreadyUsed) {
    return false;
  }
  return true;
}

export function dispatchEstimatorUseAnalytics(input: {
  constructionType: string;
  terrain: string;
  diversity: string;
}) {
  dispatchKonativeAnalytics({
    event: 'estimator_use',
    properties: estimatorUseProperties(input),
  });
}

type CalEmbed = ((...args: unknown[]) => void) & { loaded?: boolean };

const CAL_POLL_MS = 1000;

/**
 * Cal.com embed fires `bookingSuccessful` after confirmation, not on link click (KON-44).
 * The embed can load at any time (client-side navigation, late script), so keep looking for
 * `window.Cal` for the lifetime of the page until the handler is attached; cleanup stops
 * the poll, detaches the handler and mutes any callback that is already registered.
 */
export function registerCalBookingListener(
  capture: (event: string, properties: Record<string, string>) => void,
): () => void {
  let active = true;
  let attachedTo: CalEmbed | undefined;
  const callback = () => {
    if (active) capture('booking', { placement: window.location.pathname });
  };
  const attach = (): boolean => {
    const Cal = (window as Window & { Cal?: CalEmbed }).Cal;
    if (typeof Cal !== 'function') return false;
    Cal('on', { action: 'bookingSuccessful', callback });
    attachedTo = Cal;
    return true;
  };

  let intervalId: number | undefined;
  if (!attach()) {
    intervalId = window.setInterval(() => {
      if (attach()) window.clearInterval(intervalId);
    }, CAL_POLL_MS);
  }

  return () => {
    active = false;
    if (intervalId !== undefined) window.clearInterval(intervalId);
    try {
      attachedTo?.('off', { action: 'bookingSuccessful', callback });
    } catch (err) {
      // Embed may not support `off`; the `active` guard already mutes the callback.
      console.warn('[analytics] Cal unsubscribe failed; listener muted by guard', err);
    }
  };
}
