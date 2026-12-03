/** Client-side Konative web analytics (PostHog via `tolowa:analytics`). No PII in properties. */

export const ESTIMATOR_USE_SESSION_KEY = 'konative:estimator_use_sent';

const SNAPSHOT_CONTACT_PROJECT_TYPES = new Set([
  'tribal_enterprise',
  'data_center',
  'market_intelligence',
]);

export type KonativeWebAnalyticsEvent = 'snapshot_request' | 'demo_request' | 'booking' | 'estimator_use';

export function analyticsEventForContactSubmit(projectType: string | undefined): {
  event: 'snapshot_request' | 'demo_request';
  properties: Record<string, string>;
} {
  const pt = (projectType ?? '').trim();
  if (pt === 'tribal_carrier_check') {
    return {
      event: 'snapshot_request',
      properties: { form: 'carrier_check', snapshot_kind: 'carrier_coverage' },
    };
  }
  if (SNAPSHOT_CONTACT_PROJECT_TYPES.has(pt)) {
    const snapshotKind =
      pt === 'data_center' ? 'site_brief' : pt === 'tribal_enterprise' ? 'continuity' : 'brief';
    return {
      event: 'snapshot_request',
      properties: { form: 'contact', snapshot_kind: snapshotKind, project_type: pt },
    };
  }
  return { event: 'demo_request', properties: { form: 'contact', page: 'contact' } };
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

type CalEmbed = ((...args: unknown[]) => void) & { loaded?: boolean };

/** Cal.com embed fires `bookingSuccessful` after confirmation — not on link click (KON-44). */
export function registerCalBookingListener(
  capture: (event: string, properties: Record<string, string>) => void,
): () => void {
  const attach = (): boolean => {
    const Cal = (window as Window & { Cal?: CalEmbed }).Cal;
    if (typeof Cal !== 'function') return false;
    Cal('on', {
      action: 'bookingSuccessful',
      callback: () => {
        capture('booking', { placement: window.location.pathname });
      },
    });
    return true;
  };

  if (attach()) return () => undefined;

  const intervalId = window.setInterval(() => {
    if (attach()) window.clearInterval(intervalId);
  }, 300);
  const timeoutId = window.setTimeout(() => window.clearInterval(intervalId), 30_000);

  return () => {
    window.clearInterval(intervalId);
    window.clearTimeout(timeoutId);
  };
}