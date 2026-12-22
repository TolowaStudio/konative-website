// @vitest-environment happy-dom
import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LatestNewsFeedBlock } from "../Component";

describe("LatestNewsFeedBlock (KON-59)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders public empty-state copy without internal ingestion instructions", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        json: async () => ({ items: [] }),
      }),
    );

    render(React.createElement(LatestNewsFeedBlock, { heading: "Market Intel" }));

    await waitFor(() => {
      expect(screen.getByText(/No recent infrastructure stories match this feed yet/i)).toBeTruthy();
    });

    const bodyText = document.body.textContent ?? "";
    expect(bodyText).not.toMatch(/ingest|run the .*script/i);
  });
});
