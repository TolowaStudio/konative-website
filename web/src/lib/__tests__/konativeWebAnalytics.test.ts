import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  analyticsEventForContactSubmit,
  carrierCheckSnapshotAnalytics,
  estimatorUseProperties,
  registerCalBookingListener,
} from '@/lib/konativeWebAnalytics';

const webRoot = resolve(__dirname, '../../..');

describe('konativeWebAnalytics (KON-44)', () => {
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

  it('keeps generic contact inquiries on demo_request', () => {
    expect(analyticsEventForContactSubmit('partnership')).toEqual({
      event: 'demo_request',
      properties: { form: 'contact', page: 'contact' },
    });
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
    vi.unstubAllGlobals();
  });

  it('wires snapshot_request, booking, and estimator_use in the PostHog client', () => {
    const snippet = readFileSync(resolve(webRoot, 'src/components/PostHogAnalytics.tsx'), 'utf8');
    expect(snippet).toContain('registerCalBookingListener');
    const lateral = readFileSync(
      resolve(webRoot, 'src/app/(frontend)/tools/lateral-estimator/LateralEstimator.tsx'),
      'utf8',
    );
    expect(lateral).toContain('estimator_use');
    expect(lateral).toContain('ESTIMATOR_USE_SESSION_KEY');
  });
});