// @vitest-environment happy-dom
/** KON-55: drives the rendered pages, so a missing form or a skipped request fails. No request leaves the test. */
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import DispatchArchive from "@/app/(frontend)/dispatch/page";
import PowerMarketsPage from "@/app/(frontend)/power-markets/page";
import PoweredLandPage from "@/app/(frontend)/powered-land/page";
import KitFundingCalendarSignup from "@/components/kit/KitFundingCalendarSignup";
import { KIT_BRIEFING_FORM_ACTION } from "@/lib/kit/briefingForm";

const EMAIL = "reader@example.test";
const fetchMock = vi.fn();

beforeEach(() => {
  // No Ghost config: the archive renders empty and makes no content request.
  for (const key of [
    "GHOST_URL",
    "GHOST_CONTENT_API_KEY",
    "NEXT_PUBLIC_GHOST_URL",
    "NEXT_PUBLIC_GHOST_CONTENT_API_KEY",
  ]) {
    vi.stubEnv(key, "");
  }
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function kitForm() {
  const form = document.querySelector<HTMLFormElement>('form[data-sv-form="10232167"]');
  if (!form) throw new Error("Kit form is not rendered");
  return {
    input: form.querySelector<HTMLInputElement>('input[name="email_address"]')!,
    button: form.querySelector<HTMLButtonElement>('button[type="submit"]')!,
  };
}

function expectKitRequest(call: unknown[]) {
  const [url, init] = call as [string, RequestInit];
  expect(url).toBe(KIT_BRIEFING_FORM_ACTION);
  expect(init.method).toBe("POST");
  expect(String(init.body)).toBe("email_address=reader%40example.test");
}

describe("Kit signup flow (KON-55)", () => {
  it("/dispatch: pending, network failure, retry, then success", async () => {
    let fail: (e: Error) => void = () => {};
    fetchMock.mockImplementationOnce(
      () => new Promise((_resolve, reject) => { fail = reject; }),
    );
    render(await DispatchArchive());
    const { input, button } = kitForm();
    fireEvent.change(input, { target: { value: EMAIL } });
    fireEvent.click(button);

    await waitFor(() => expect(button.disabled).toBe(true));
    expect(button.textContent).toBe("Submitting…");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expectKitRequest(fetchMock.mock.calls[0]);
    expect(screen.queryByRole("status")).toBeNull();

    fail(new Error("network"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Something went wrong/);
    expect(button.disabled).toBe(false);
    expect(input.value).toBe(EMAIL);

    fetchMock.mockResolvedValueOnce({});
    fireEvent.click(button);
    expect((await screen.findByRole("status")).textContent).toMatch(/You're on the list/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expectKitRequest(fetchMock.mock.calls[1]);
  });

  it.each([
    ["power-markets", () => createElement(PowerMarketsPage)],
    ["powered-land", () => createElement(PoweredLandPage)],
    ["funding calendar", () => createElement(KitFundingCalendarSignup)],
  ])("%s sends the email to the same Kit form", async (_name, element) => {
    fetchMock.mockResolvedValue({});
    render(element());
    const { input, button } = kitForm();
    fireEvent.change(input, { target: { value: EMAIL } });
    fireEvent.click(button);
    await screen.findByRole("status");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expectKitRequest(fetchMock.mock.calls[0]);
  });

  it("power-markets says it is a newsletter signup before submit and offers no separate waitlist", () => {
    render(createElement(PowerMarketsPage));
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/Subscribe to The Konative Briefing, our email newsletter/);
    expect(text).not.toMatch(/waitlist|early access/i);
    expect(kitForm().button.textContent).toBe("Subscribe to The Konative Briefing");
  });
});
