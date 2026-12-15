/**
 * SES / listmonk audience-building campaign — Touch 1 (first send).
 * Lead magnet: 2027 Tribal Broadband Funding & Deadline Calendar only.
 */

import { FUNDING_CALENDAR_PAGE_PATH } from "@/content/tribalFundingCalendar2027";
import { SITE_URL } from "@/components/seo/JsonLd";

export const SES_TOUCH_1_CALENDAR_URL = `${SITE_URL}${FUNDING_CALENDAR_PAGE_PATH}`;

export const SES_TOUCH_1_SUBJECT =
  "2027 Tribal broadband deadlines — one calendar";

export interface SesTouch1Copy {
  subject: string;
  html: string;
  text: string;
}

/**
 * Touch 1 — pure signal + single CTA to the funding calendar (no homepage fallback).
 */
export function renderSesAudienceTouch1(args?: { firstName?: string }): SesTouch1Copy {
  const greeting = args?.firstName?.trim()
    ? `Hi ${args.firstName.trim()},`
    : "Hi there,";

  const text = [
    greeting,
    "",
    "If you're tracking Tribal broadband funding into 2027, we maintain a single deadline calendar on konative.com — eight federal programs (TBCP Round 3, NEGP, Digital Equity, E-Rate FY2027, BEAD tribal consent windows, DOE Indian Energy, USDA ReConnect, and Community Connect) with honest notes when agencies haven't published dates yet.",
    "",
    `It's here: ${SES_TOUCH_1_CALENDAR_URL}`,
    "",
    "On that page you can also subscribe for calendar updates and The Konative Briefing.",
    "",
    "— Jeramey",
    "Konative",
  ].join("\n");

  const html = `
<p>${greeting.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")}</p>
<p>If you&rsquo;re tracking Tribal broadband funding into 2027, we maintain a single deadline calendar on konative.com &mdash; eight federal programs (TBCP Round 3, NEGP, Digital Equity, E-Rate FY2027, BEAD tribal consent windows, DOE Indian Energy, USDA ReConnect, and Community Connect) with honest notes when agencies haven&rsquo;t published dates yet.</p>
<p><a href="${SES_TOUCH_1_CALENDAR_URL}">Open the 2027 Tribal Broadband Funding &amp; Deadline Calendar</a></p>
<p>On that page you can also subscribe for calendar updates and The Konative Briefing.</p>
<p>&mdash; Jeramey<br/>Konative</p>
`.trim();

  return { subject: SES_TOUCH_1_SUBJECT, html, text };
}