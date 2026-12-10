// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LateralEstimator from '@/app/(frontend)/tools/lateral-estimator/LateralEstimator';

vi.mock('next/link', () => ({
  default: (props: { href: string; children?: unknown }) =>
    createElement('a', { href: props.href }, props.children as never),
}));

import {
  ESTIMATOR_USE_SESSION_KEY,
  analyticsEventForContactSubmit,
  carrierCheckSnapshotAnalytics,
  contactSubmitAnalyticsEvents,
  dispatchCarrierCheckSubmitAnalytics,
  dispatchContactSubmitAnalytics,
  dispatchEstimatorUseAnalytics,
  estimatorUseProperties,
  markSessionEstimatorUseSent,
  registerCalBookingListener,
  sessionEstimatorUseWasSent,
  shouldEmitEstimatorUse,
} from '@/lib/konativeWebAnalytics';

const webRoot = resolve(__dirname, '../../..');

describe('konativeWebAnalytics (KON-44)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('maps snapshot-intent contact project types to snapshot_request', () => {
    expect(analyticsEventForContactSubmit('data_center')).toEqual({
      event: 'snapshot_request',
      properties: { form: 'contact', snapshot_kind: 'site_brief', project_type: 'data_center' },
    });
    expect(analyticsEventForContactSubmit('tribal_enterprise')).toEqual({
      event: 'snapshot_request',
      properties: { form: 'contact', snapshot_kind: 'continuity', project_type: 'tribal_enterprise' },
    });
    expect(carrierCheckSnapshotAnalytics().event).toBe('snapshot_request');
  });

  it('emits demo_request alongside snapshot_request for snapshot-intent contact submits', () => {
    expect(contactSubmitAnalyticsEvents('data_center')).toEqual([
      { event: 'demo_request', properties: { form: 'contact', page: 'contact' } },
      {
        event: 'snapshot_request',
        properties: { form: 'contact', snapshot_kind: 'site_brief', project_type: 'data_center' },
      },
    ]);
    expect(contactSubmitAnalyticsEvents('partnership')).toEqual([
      { event: 'demo_request', properties: { form: 'contact', page: 'contact' } },
    ]);
  });

  it('dispatches contact submit analytics through tolowa:analytics', () => {
    const events: CustomEvent[] = [];
    vi.stubGlobal('window', {
      dispatchEvent: (event: CustomEvent) => {
        events.push(event);
        return true;
      },
    });
    dispatchContactSubmitAnalytics('market_intelligence');
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.detail.event)).toEqual(['demo_request', 'snapshot_request']);
  });

  it('dispatches carrier-check snapshot_request on successful submit', () => {
    const events: CustomEvent[] = [];
    vi.stubGlobal('window', {
      dispatchEvent: (event: CustomEvent) => {
        events.push(event);
        return true;
      },
    });
    dispatchCarrierCheckSubmitAnalytics();
    expect(events).toHaveLength(1);
    expect(events[0]?.detail).toEqual(carrierCheckSnapshotAnalytics());
  });

  it('contact and carrier-check call sites use the dispatch helpers', () => {
    const contact = readFileSync(resolve(webRoot, 'src/app/(frontend)/contact/page.tsx'), 'utf8');
    const carrier = readFileSync(
      resolve(webRoot, 'src/app/(frontend)/tribal/carrier-check/CarrierCheckForm.tsx'),
      'utf8',
    );
    expect(contact).toContain('dispatchContactSubmitAnalytics(');
    expect(carrier).toContain('dispatchCarrierCheckSubmitAnalytics(');
  });

  it('does not put raw lateral distance into estimator_use properties', () => {
    const props = estimatorUseProperties({
      constructionType: 'underground',
      terrain: 'standard',
      diversity: 'single',
    });
    expect(props).toEqual({
      page: '/tools/lateral-estimator',
      construction_type: 'underground',
      terrain: 'standard',
      diversity: 'single',
    });
    expect(Object.keys(props)).not.toContain('distance');
  });

  it('gates estimator_use on valid inputs, touch, and once-per-session', () => {
    expect(
      shouldEmitEstimatorUse({
        valid: true,
        touched: true,
        inMemorySent: false,
        sessionAlreadyUsed: false,
      }),
    ).toBe(true);
    expect(
      shouldEmitEstimatorUse({
        valid: true,
        touched: false,
        inMemorySent: false,
        sessionAlreadyUsed: false,
      }),
    ).toBe(false);
    expect(
      shouldEmitEstimatorUse({
        valid: true,
        touched: true,
        inMemorySent: true,
        sessionAlreadyUsed: false,
      }),
    ).toBe(false);
    expect(
      shouldEmitEstimatorUse({
        valid: true,
        touched: true,
        inMemorySent: false,
        sessionAlreadyUsed: true,
      }),
    ).toBe(false);
  });

  it('tolerates blocked sessionStorage when reading or writing the session flag', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    expect(sessionEstimatorUseWasSent()).toBe(false);
    expect(() => markSessionEstimatorUseSent()).not.toThrow();

    const events: CustomEvent[] = [];
    vi.stubGlobal('window', {
      dispatchEvent: (event: CustomEvent) => {
        events.push(event);
        return true;
      },
    });
    dispatchEstimatorUseAnalytics({
      constructionType: 'aerial',
      terrain: 'standard',
      diversity: 'single',
    });
    expect(events[0]?.detail.event).toBe('estimator_use');
  });

  it('records estimator session flag when storage is available', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    });
    expect(sessionEstimatorUseWasSent()).toBe(false);
    markSessionEstimatorUseSent();
    expect(store.get(ESTIMATOR_USE_SESSION_KEY)).toBe('1');
    expect(sessionEstimatorUseWasSent()).toBe(true);
  });

  it('registers a Cal bookingSuccessful handler that emits booking with placement only', () => {
    vi.stubGlobal('window', {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      setTimeout: vi.fn(() => 2),
      clearTimeout: vi.fn(),
      location: { pathname: '/call' },
      Cal: undefined as ReturnType<typeof vi.fn> | undefined,
    });
    const capture = vi.fn();
    const cal = vi.fn();
    (window as Window & { Cal?: typeof cal }).Cal = cal;

    registerCalBookingListener(capture);

    expect(cal).toHaveBeenCalledWith(
      'on',
      expect.objectContaining({ action: 'bookingSuccessful' }),
    );
    const onCall = cal.mock.calls.find((c) => c[0] === 'on');
    expect(onCall).toBeDefined();
    const callback = (onCall![1] as { callback: () => void }).callback;
    callback();
    expect(capture).toHaveBeenCalledWith('booking', { placement: '/call' });
  });

  it('does not emit snapshot_request for tribal_carrier_check on /contact', () => {
    expect(analyticsEventForContactSubmit('tribal_carrier_check')).toEqual({
      event: 'demo_request',
      properties: { form: 'contact', page: 'contact' },
    });
    expect(contactSubmitAnalyticsEvents('tribal_carrier_check').map((e) => e.event)).toEqual([
      'demo_request',
    ]);
  });

  it('attaches the Cal booking listener when the embed loads long after mount', () => {
    vi.useFakeTimers();
    try {
      const win: { Cal?: ReturnType<typeof vi.fn>; location: { pathname: string } } & Record<string, unknown> = {
        location: { pathname: '/tools' },
        setInterval: globalThis.setInterval,
        clearInterval: globalThis.clearInterval,
      };
      vi.stubGlobal('window', win);
      const capture = vi.fn();
      const cleanup = registerCalBookingListener(capture);

      vi.advanceTimersByTime(10 * 60_000); // well past the old 30s window
      const cal = vi.fn();
      win.Cal = cal;
      vi.advanceTimersByTime(2_000);

      const onCall = cal.mock.calls.find((c) => c[0] === 'on');
      expect(onCall).toBeDefined();
      (onCall![1] as { callback: () => void }).callback();
      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture).toHaveBeenCalledWith('booking', { placement: '/tools' });

      cleanup();
      expect(cal).toHaveBeenCalledWith('off', expect.objectContaining({ action: 'bookingSuccessful' }));
      (onCall![1] as { callback: () => void }).callback();
      expect(capture).toHaveBeenCalledTimes(1); // muted after cleanup
    } finally {
      vi.useRealTimers();
    }
  });

  describe('LateralEstimator component wiring', () => {
    let container: HTMLDivElement;
    let root: Root;
    let analyticsEvents: Array<{ event: string; properties?: Record<string, string> }>;
    const listener = (e: Event) => analyticsEvents.push((e as CustomEvent).detail);

    function changeInput(el: HTMLInputElement | HTMLSelectElement, value: string) {
      const proto =
        el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
      act(() => {
        el.dispatchEvent(
          new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
        );
      });
    }

    beforeEach(() => {
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
      sessionStorage.clear();
      analyticsEvents = [];
      window.addEventListener('tolowa:analytics', listener);
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => root.unmount());
      container.remove();
      window.removeEventListener('tolowa:analytics', listener);
    });

    it('emits nothing on mount, one estimator_use on first touch, and none on later changes', () => {
      act(() => root.render(createElement(LateralEstimator)));
      expect(analyticsEvents).toEqual([]);

      const distance = container.querySelector<HTMLInputElement>('#lateral-distance')!;
      changeInput(distance, '12');
      expect(analyticsEvents).toHaveLength(1);
      expect(analyticsEvents[0]!.event).toBe('estimator_use');
      expect(Object.keys(analyticsEvents[0]!.properties ?? {})).not.toContain('distance');
      expect(JSON.stringify(analyticsEvents[0])).not.toContain('12');

      changeInput(distance, '15');
      changeInput(container.querySelector<HTMLSelectElement>('#terrain-factor')!, 'rocky-urban');
      expect(analyticsEvents).toHaveLength(1);
    });

    it('does not emit again when the session flag is already set', () => {
      sessionStorage.setItem(ESTIMATOR_USE_SESSION_KEY, '1');
      act(() => root.render(createElement(LateralEstimator)));
      changeInput(container.querySelector<HTMLInputElement>('#lateral-distance')!, '9');
      expect(analyticsEvents).toEqual([]);
    });
  });
});
