import { readdirSync, readFileSync, statSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import KitBriefingSignup from "@/components/kit/KitBriefingSignup";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  KIT_BRIEFING_FORM_ACTION,
  KIT_BRIEFING_FORM_ID,
  submitKitBriefingSignup,
} from "@/lib/kit/briefingForm";

const srcRoot = join(import.meta.dirname, "../../..");

const KIT_SIGNUP_SURFACES = [
  "app/(frontend)/dispatch/page.tsx",
  "app/(frontend)/dispatch/[slug]/page.tsx",
  "app/(frontend)/blog/page.tsx",
  "app/(frontend)/blog/[slug]/page.tsx",
  "app/(frontend)/_sections/MarketIntel.tsx",
  "app/(frontend)/market-intel/page.tsx",
  "app/(frontend)/power-markets/page.tsx",
  "app/(frontend)/powered-land/page.tsx",
  "components/PremiumGate.tsx",
] as const;

const repoRoot = join(srcRoot, "../..");

function walk(dir: string, out: string[] = [], match = /\.(ts|tsx)$/): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      walk(full, out, match);
    } else if (match.test(name)) out.push(full);
  }
  return out;
}

describe("Kit Briefing signup (KON-55)", () => {
  it("uses Kit form 10232167 public subscription endpoint", () => {
    expect(KIT_BRIEFING_FORM_ID).toBe("10232167");
    expect(KIT_BRIEFING_FORM_ACTION).toBe(
      "https://app.convertkit.com/forms/10232167/subscriptions",
    );
    const component = readFileSync(
      join(srcRoot, "components/kit/KitBriefingSignup.tsx"),
      "utf8",
    );
    expect(component).toContain("email_address");
    expect(component).toContain("KIT_BRIEFING_FORM_ACTION");
    expect(component).toContain('data-sv-form={KIT_BRIEFING_FORM_ID}');
  });

  it("embeds KitBriefingSignup on every public newsletter CTA surface", () => {
    for (const rel of KIT_SIGNUP_SURFACES) {
      const src = readFileSync(join(srcRoot, rel), "utf8");
      // The JSX tag, not the import: an unused import must not pass.
      expect(src, rel).toMatch(/<KitBriefingSignup\b/);
      expect(src, rel).not.toContain("NewsletterSignup");
      expect(src, rel).not.toContain("/api/newsletter/subscribe");
    }
  });

  it("retires the Ghost newsletter API route", () => {
    const route = readFileSync(
      join(srcRoot, "app/(frontend)/api/newsletter/subscribe/route.ts"),
      "utf8",
    );
    expect(route).toContain("410");
    expect(route).not.toContain("send-magic-link");
    expect(route).not.toContain("KONATIVE_NEWSLETTER_NAME");
  });

  it("calendar wrapper reuses the same KitBriefingSignup component", () => {
    const calendar = readFileSync(
      join(srcRoot, "components/kit/KitFundingCalendarSignup.tsx"),
      "utf8",
    );
    expect(calendar).toContain("KitBriefingSignup");
    expect(calendar).not.toContain("app.convertkit.com/forms/");
  });

  it("renders the Kit form with the public endpoint, field name and form id", () => {
    const html = renderToStaticMarkup(createElement(KitBriefingSignup));
    expect(html).toContain(`action="${KIT_BRIEFING_FORM_ACTION}"`);
    expect(html).toContain('method="post"');
    expect(html).toContain(`data-sv-form="${KIT_BRIEFING_FORM_ID}"`);
    expect(html).toContain('name="email_address"');
    expect(html).toContain('type="email"');
  });

  it("submits a trimmed email to Kit as a URL-encoded no-cors POST", async () => {
    const fetchImpl = vi.fn(async () => ({})) as unknown as typeof fetch;
    await expect(
      submitKitBriefingSignup("  test@tribe.gov ", fetchImpl),
    ).resolves.toBe("success");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0] as [string, RequestInit];
    expect(url).toBe(KIT_BRIEFING_FORM_ACTION);
    expect(init.method).toBe("POST");
    expect(init.mode).toBe("no-cors");
    expect(
      (init.headers as Record<string, string>)["Content-Type"],
    ).toBe("application/x-www-form-urlencoded");
    expect((init.body as URLSearchParams).toString()).toBe(
      "email_address=test%40tribe.gov",
    );
  });

  it("reports error on network failure or empty email without calling Kit", async () => {
    const failing = vi.fn(async () => {
      throw new Error("network");
    }) as unknown as typeof fetch;
    await expect(submitKitBriefingSignup("a@b.co", failing)).resolves.toBe("error");
    const unused = vi.fn() as unknown as typeof fetch;
    await expect(submitKitBriefingSignup("   ", unused)).resolves.toBe("error");
    expect(unused).not.toHaveBeenCalled();
  });

  it("leaves no Ghost newsletter signup path anywhere in web/src", () => {
    const route = join(
      srcRoot,
      "app/(frontend)/api/newsletter/subscribe/route.ts",
    );
    for (const file of walk(srcRoot)) {
      if (file === route) continue;
      const src = readFileSync(file, "utf8");
      const rel = file.slice(srcRoot.length);
      expect(src, rel).not.toContain("NewsletterSignup");
      expect(src, rel).not.toContain("/api/newsletter/subscribe");
      expect(src, rel).not.toContain("send-magic-link");
    }
  });

  it("powered-land links to the dispatch archive without a Ghost signup", () => {
    const src = readFileSync(
      join(srcRoot, "app/(frontend)/powered-land/page.tsx"),
      "utf8",
    );
    expect(src).not.toContain("NewsletterSignup");
    expect(src).not.toContain("/api/newsletter/subscribe");
  });

  it("leaves no public 'Konative Dispatch' copy", () => {
    const allowed = [
      // Ghost identity of the read-only Dispatch archive.
      "src/lib/ghost.ts",
      // Wording shown to people who opted in before Kit; kept as the consent record.
      "src/lib/newsletter/consent.ts",
    ];
    const webRoot = join(srcRoot, "..");
    const offenders = ["src", "scripts", "content"]
      .flatMap((dir) => walk(join(webRoot, dir), [], /\.(tsx?|mjs|md)$/))
      .map((file) => file.slice(webRoot.length + 1))
      .filter((rel) => !allowed.includes(rel))
      .filter((rel) => /Konative\s+Dispatch/i.test(readFileSync(join(webRoot, rel), "utf8")));
    expect(offenders).toEqual([]);
  });

  it("setup docs and the env example do not direct operators to Ghost for the newsletter", () => {
    const read = (rel: string) => readFileSync(join(repoRoot, rel), "utf8");
    const database = read("web/docs/database-setup.md");
    expect(database).toMatch(/\*\*Newsletter\*\* \| Kit \(form `10232167`\)/);
    const email = read("web/docs/email-setup.md");
    expect(email).toMatch(/newsletter \(The Konative Briefing\) uses Kit/);
    const env = read("web/.env.local.example");
    expect(env).toContain("Newsletter — Kit");
    for (const doc of [database, email, env]) {
      expect(doc).not.toMatch(/Konative Dispatch/i);
      expect(doc).not.toMatch(/newsletter uses Ghost/i);
      expect(doc).not.toMatch(/member create/i);
    }
  });

  it("repo docs name Kit as the newsletter platform, not Ghost-only", () => {
    const claude = readFileSync(join(repoRoot, "CLAUDE.md"), "utf8");
    const agents = readFileSync(join(repoRoot, "web/AGENTS.md"), "utf8");
    for (const doc of [claude, agents]) {
      expect(doc).toContain("Kit");
      expect(doc).not.toMatch(/No Kit/i);
      expect(doc).not.toMatch(/newsletter[^.\n]*Ghost[- ]only/i);
    }
    expect(agents).toContain("10232167");
  });
});
