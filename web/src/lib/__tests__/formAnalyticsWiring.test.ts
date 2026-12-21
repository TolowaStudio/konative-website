// @vitest-environment jsdom
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ContactPage from '@/app/(frontend)/contact/page';
import CarrierCheckForm from '@/app/(frontend)/tribal/carrier-check/CarrierCheckForm';

// KON-44: render the real forms, submit them, and assert the dispatched
// tolowa:analytics events (success emits, failure does not).

type Detail = { event: string; properties?: Record<string, string> };

describe('form submit analytics wiring (KON-44)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let events: Detail[];
  const listener = (e: Event) => events.push((e as CustomEvent).detail);

  async function submit(fill: Record<string, string>, ok: boolean) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok, json: async () => ({ error: 'nope' }) })),
    );
    const form = container.querySelector('form')!;
    for (const [name, value] of Object.entries(fill)) {
      const el = form.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`)!;
      const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    }
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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
    vi.unstubAllGlobals();
  });

  it('/contact emits demo_request + snapshot_request on a successful snapshot-intent submit', async () => {
    act(() => root.render(createElement(ContactPage)));
    await submit({ projectType: 'data_center' }, true);
    expect(events.map((e) => e.event)).toEqual(['demo_request', 'snapshot_request']);
  });

  it('/contact emits only demo_request for tribal_carrier_check', async () => {
    act(() => root.render(createElement(ContactPage)));
    await submit({ projectType: 'tribal_carrier_check' }, true);
    expect(events.map((e) => e.event)).toEqual(['demo_request']);
  });

  it('/contact emits nothing when the submission fails', async () => {
    act(() => root.render(createElement(ContactPage)));
    await submit({ projectType: 'data_center' }, false);
    expect(events).toEqual([]);
  });

  it('carrier-check emits snapshot_request on success and nothing on failure', async () => {
    act(() => root.render(createElement(CarrierCheckForm)));
    await submit({}, false);
    expect(events).toEqual([]);
    await submit({}, true);
    expect(events.map((e) => e.event)).toEqual(['snapshot_request']);
  });
});
