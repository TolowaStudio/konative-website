// @vitest-environment happy-dom
/** KON-55: the confirmation stays readable on the dark sections. No request leaves the test. */
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import KitBriefingSignup from "@/components/kit/KitBriefingSignup";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("KitBriefingSignup on a dark background", () => {
  it.each([
    [true, /^(#fff|#ffffff|rgb\(255, 255, 255\))$/i],
    [false, /^(#111|#111111|rgb\(17, 17, 17\))$/i],
  ])("onDark=%s colours the success message to match", async (onDark, colour) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({}));
    render(createElement(KitBriefingSignup, { onDark }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "reader@example.test" } });
    fireEvent.click(screen.getByRole("button"));
    const message = await screen.findByText(/You're on the list/);
    expect(message.style.color).toMatch(colour);
  });
});
