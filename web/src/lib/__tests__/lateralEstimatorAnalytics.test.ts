// @vitest-environment jsdom
// Renders the real LateralEstimator so removing its estimator_use wiring (the useEffect or the
// onChange touch tracking) fails this suite (KON-44).
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LateralEstimator from '@/app/(frontend)/tools/lateral-estimator/LateralEstimator';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/link', () => ({
  default: (props: { href: string; children?: unknown }) => createElement('a', { href: props.href }, props.children as never),
}));

let container: HTMLDivElement;
let root: Root;
let events: Array<{ event: string; properties?: Record<string, string> }>;
const listener = (e: Event) => events.push((e as CustomEvent).detail);

function change(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  act(() => {
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

beforeEach(() => {
  sessionStorage.clear();
  events = [];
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

describe('LateralEstimator estimator_use wiring (KON-44)', () => {
  it('emits nothing on mount, one estimator_use on first touch, and none on later changes', { timeout: 30_000 }, () => {
    act(() => root.render(createElement(LateralEstimator)));
    expect(events).toEqual([]); // mount with prefilled valid input

    const distance = container.querySelector<HTMLInputElement>('#lateral-distance')!;
    change(distance, '12');
    expect(events).toHaveLength(1);
    expect(events[0]!.event).toBe('estimator_use');
    expect(Object.keys(events[0]!.properties ?? {})).not.toContain('distance');
    expect(JSON.stringify(events[0])).not.toContain('12');

    change(distance, '15');
    change(container.querySelector<HTMLSelectElement>('#terrain-factor')!, 'rocky-urban');
    expect(events).toHaveLength(1);
  });

  it('does not emit again when the session flag is already set', () => {
    sessionStorage.setItem('konative:estimator_use_sent', '1');
    act(() => root.render(createElement(LateralEstimator)));
    change(container.querySelector<HTMLInputElement>('#lateral-distance')!, '9');
    expect(events).toEqual([]);
  });
});
