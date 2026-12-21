'use client';

import { useEffect } from 'react';
import posthog from 'posthog-js';
import { SITE_SUPER_PROPERTIES, analyticsEnv } from '@/lib/analyticsEnv';
import { registerCalBookingListener } from '@/lib/konativeWebAnalytics';

const PROD_HOSTS = new Set(['konative.com', 'www.konative.com']);
const PERMITTED_UTM = new Set(['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']);

export function sanitizeAnalyticsUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    const kept = new URLSearchParams();
    url.searchParams.forEach((v, k) => {
      const lower = k.toLowerCase();
      if (PERMITTED_UTM.has(lower)) kept.set(lower, v);
    });
    const qs = kept.toString();
    return `${url.origin}${url.pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return undefined;
  }
}

export function shouldCaptureHost(hostname?: string): boolean {
  if (typeof window === 'undefined' && hostname === undefined) return false;
  if (hostname === undefined && process.env.NODE_ENV === 'test') return true;
  const h = (hostname ?? window.location.hostname).toLowerCase();
  return PROD_HOSTS.has(h);
}

export default function PostHogAnalytics() {
  useEffect(() => {
    const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
    if (!token || !shouldCaptureHost()) return;
    posthog.init(token, {
      api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com',
      defaults: '2026-05-30',
      autocapture: true,
      capture_dead_clicks: false,
      capture_heatmaps: false,
      capture_pageview: 'history_change',
      capture_pageleave: true,
      capture_performance: true,
      capture_exceptions: true,
      disable_session_recording: false,
      session_recording: { maskAllInputs: true },
      disable_surveys: true,
      mask_all_element_attributes: true,
      mask_all_text: true,
      person_profiles: 'identified_only',
      rageclick: false,
      respect_dnt: true,
      save_campaign_params: true,
      // Super properties (TOL-1738 taxonomy): site is the production hostname, venture the slug.
      // Registered in `loaded` so the initial $pageview carries them.
      loaded: (ph) => ph.register({ ...SITE_SUPER_PROPERTIES, env: analyticsEnv() }),
      before_send: (event) => {
        if (!event?.properties) return event;
        for (const key of ['$current_url', '$referrer']) {
          const value = event.properties[key];
          if (typeof value === 'string') {
            const sanitized = sanitizeAnalyticsUrl(value);
            if (sanitized) event.properties[key] = sanitized;
            else delete event.properties[key];
          }
        }
        return event;
      },
    });
    const capture = (event: Event) => {
      const detail = (event as CustomEvent<{ event?: string; properties?: Record<string, string> }>).detail;
      if (detail?.event) posthog.capture(detail.event, detail.properties);
    };
    const captureDiscoveryCta = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href*="cal.com"]') : null;
      if (link) {
        posthog.capture('cta_click', {
          cta_id: 'book_cal',
          placement: window.location.pathname,
        });
      }
    };
    const unregisterCalBooking = registerCalBookingListener((event, properties) =>
      posthog.capture(event, properties),
    );
    window.addEventListener('tolowa:analytics', capture);
    document.addEventListener('click', captureDiscoveryCta);
    return () => {
      unregisterCalBooking();
      window.removeEventListener('tolowa:analytics', capture);
      document.removeEventListener('click', captureDiscoveryCta);
    };
  }, []);
  return null;
}
