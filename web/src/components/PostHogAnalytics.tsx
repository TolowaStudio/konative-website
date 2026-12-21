'use client';

import { useEffect } from 'react';
import posthog from 'posthog-js';
import { SITE_SUPER_PROPERTIES, analyticsEnv } from '@/lib/analyticsEnv';
import { registerCalBookingListener } from '@/lib/konativeWebAnalytics';

const PROD_HOSTS = new Set(['konative.com', 'www.konative.com']);

function shouldCaptureHost(): boolean {
  if (typeof window === 'undefined') return false;
  if (process.env.NODE_ENV === 'test') return true;
  return PROD_HOSTS.has(window.location.hostname.toLowerCase());
}

export default function PostHogAnalytics() {
  useEffect(() => {
    const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
    if (!token || !shouldCaptureHost()) return;
    posthog.init(token, {
      api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com',
      defaults: '2026-05-30',
      autocapture: true,
      capture_pageview: 'history_change',
      capture_pageleave: true,
      capture_performance: true,
      capture_exceptions: true,
      disable_session_recording: false,
      session_recording: { maskAllInputs: true },
      disable_surveys: true,
      person_profiles: 'identified_only',
      respect_dnt: true,
      // Super properties (TOL-1738 taxonomy): site is the production hostname, venture the slug.
      // Registered in `loaded` so the initial $pageview carries them.
      loaded: (ph) => ph.register({ ...SITE_SUPER_PROPERTIES, env: analyticsEnv() }),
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
