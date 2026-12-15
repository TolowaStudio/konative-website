import { describe, expect, it } from "vitest";
import { FUNDING_CALENDAR_PAGE_PATH } from "@/content/tribalFundingCalendar2027";
import {
  renderSesAudienceTouch1,
  SES_TOUCH_1_CALENDAR_URL,
} from "@/lib/outreach/sesAudienceTouch1";

describe("SES audience Touch 1 (KON-54)", () => {
  it("points Touch 1 at the funding calendar, not the homepage", () => {
    const { html, text } = renderSesAudienceTouch1();
    expect(SES_TOUCH_1_CALENDAR_URL).toBe(
      `https://konative.com${FUNDING_CALENDAR_PAGE_PATH}`,
    );
    expect(text).toContain(SES_TOUCH_1_CALENDAR_URL);
    expect(html).toContain(SES_TOUCH_1_CALENDAR_URL);
    expect(text).not.toMatch(/https:\/\/konative\.com\/?\s*$/m);
    expect(html).not.toContain('href="https://konative.com"');
    expect(html).not.toContain('href="https://konative.com/"');
  });

  it("HTML-escapes the first name in the greeting", () => {
    const { html, text } = renderSesAudienceTouch1({ firstName: '<script>x</script> & "Q"' });
    expect(html).not.toContain("<script>");
    expect(html).toContain("Hi &lt;script&gt;x&lt;/script&gt; &amp; &quot;Q&quot;,");
    expect(text).toContain("<script>");
  });
});
