// @vitest-environment jsdom
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const capture = vi.fn();
vi.mock('posthog-js', () => ({
  default: { init: vi.fn(), capture: (...a: unknown[]) => capture(...a), register: vi.fn() },
}));

import PostHogAnalytics from '@/components/PostHogAnalytics';

const testToken = `t-${Math.random().toString(36).slice(2)}`;

describe('PostHogAnalytics Cal listener wiring (KON-44)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    capture.mockReset();
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = testToken;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (window as { Cal?: unknown }).Cal;
    delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
  });

  it('emits booking for a confirmation long after mount, and detaches on unmount', () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(createElement(PostHogAnalytics)));

    const handlers: Array<() => void> = [];
    const Cal = vi.fn((action: string, opts: { callback: () => void }) => {
      if (action === 'on') handlers.push(opts.callback);
    });
    // Embed loads 5 minutes after mount (well past the old 30s window).
    act(() => {
      vi.advanceTimersByTime(5 * 60_000);
      (window as { Cal?: unknown }).Cal = Cal;
      vi.advanceTimersByTime(5_000);
    });
    expect(handlers).toHaveLength(1);
    handlers[0]();
    expect(capture).toHaveBeenCalledWith('booking', expect.objectContaining({ placement: expect.any(String) }));

    act(() => root.unmount());
    expect(Cal).toHaveBeenCalledWith('off', expect.anything());
    capture.mockReset();
    handlers[0]();
    expect(capture).not.toHaveBeenCalled();
  });
});
