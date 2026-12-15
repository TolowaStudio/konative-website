import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import KitFundingCalendarSignup from "@/components/kit/KitFundingCalendarSignup";
import HeroBackdrop from "@/components/marketing/HeroBackdrop";
import { PitchSection } from "@/components/marketing/PitchLayout";
import { breadcrumbSchema, JsonLd, SITE_URL } from "@/components/seo/JsonLd";
import { siteOpenGraphImage } from "@/lib/seo/siteOpenGraph";
import {
  FUNDING_CALENDAR_PAGE_PATH,
  TRIBAL_FUNDING_CALENDAR_2027,
} from "@/content/tribalFundingCalendar2027";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: "2027 Tribal Broadband Funding & Deadline Calendar",
  description:
    "Eight federal programs Tribal broadband planners watch in 2027 — TBCP Round 3, NEGP, Digital Equity, E-Rate FY2027, BEAD tribal consent, DOE Indian Energy, USDA ReConnect, and Community Connect — with honest status when agencies have not set dates.",
  alternates: { canonical: FUNDING_CALENDAR_PAGE_PATH },
  openGraph: {
    title: "2027 Tribal Broadband Funding & Deadline Calendar",
    description:
      "Key 2027 deadlines and status for TBCP, NEGP, Digital Equity, E-Rate, BEAD tribal consent, DOE Indian Energy, ReConnect, and Community Connect — plus email updates via The Konative Briefing.",
    url: `${SITE_URL}${FUNDING_CALENDAR_PAGE_PATH}`,
    images: [siteOpenGraphImage()],
  },
};

const RED = "#C8001F";
const DARK = "#08142D";
const DISPLAY = '"Barlow Condensed", sans-serif';
const BODY = "Inter, sans-serif";
const TEXT = "#111111";
const MUTED = "#6B7280";
const DIVIDER = "#E5E7EB";

const breadcrumbJsonLd = breadcrumbSchema([
  { name: "Home", url: SITE_URL },
  { name: "Tribal Connectivity", url: `${SITE_URL}/tribal` },
  { name: "2027 Funding Calendar", url: `${SITE_URL}${FUNDING_CALENDAR_PAGE_PATH}` },
]);

const statusColor: Record<string, string> = {
  closed: "#6B7280",
  awards_pending: "#B45309",
  open_window: "#047857",
  not_announced: "#6B7280",
  varies: "#1D4ED8",
};

const cardStyle: CSSProperties = {
  background: "#fff",
  padding: "28px 26px",
  border: `1px solid ${DIVIDER}`,
  borderTop: `3px solid ${RED}`,
};

const labelStyle: CSSProperties = {
  fontFamily: BODY,
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: "0.16em",
  textTransform: "uppercase",
  color: RED,
  marginBottom: 8,
};

export default function TribalFundingCalendarPage() {
  return (
    <div style={{ background: "#fff", color: TEXT }}>
      <JsonLd data={breadcrumbJsonLd} />

      <section
        style={{
          position: "relative",
          background: DARK,
          padding: "160px 0 96px",
          overflow: "hidden",
          borderBottom: "1px solid rgba(255,255,255,0.08)",
        }}
      >
        <HeroBackdrop
          src="https://images.unsplash.com/photo-1454165804606-c3d57bc86b40?auto=format&fit=crop&w=2000&q=70"
          alt="Planning documents and calendar on a desk"
        />
        <div style={{ position: "relative", zIndex: 2, maxWidth: 1100, margin: "0 auto", padding: "0 48px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              fontFamily: BODY,
              fontWeight: 600,
              fontSize: 10,
              letterSpacing: "0.24em",
              textTransform: "uppercase",
              color: "#FF526B",
              marginBottom: 28,
            }}
          >
            <span style={{ display: "block", width: 36, height: 2, background: RED }} />
            Free reference · Email updates
          </div>
          <h1
            id="hero-summary"
            style={{
              fontFamily: DISPLAY,
              fontWeight: 800,
              fontSize: "clamp(40px, 5.5vw, 72px)",
              lineHeight: 0.95,
              textTransform: "uppercase",
              letterSpacing: "0.01em",
              color: "#fff",
              margin: "0 0 24px",
              maxWidth: 900,
            }}
          >
            2027 Tribal Broadband Funding &amp; Deadline Calendar
          </h1>
          <p
            style={{
              fontFamily: BODY,
              fontSize: 18,
              lineHeight: 1.65,
              color: "rgba(255,255,255,0.78)",
              maxWidth: 720,
              margin: 0,
            }}
          >
            Eight programs worth tracking — with closed windows, expected award dates, and plain
            &ldquo;not yet announced&rdquo; notes when agencies have not published deadlines.
            Konative does not administer grants; this is a planning reference.
          </p>
        </div>
      </section>

      <PitchSection
        eyebrow="Programs"
        heading="Federal windows Tribal planners are watching in 2027"
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
            gap: 24,
          }}
        >
          {TRIBAL_FUNDING_CALENDAR_2027.map((program) => (
            <article key={program.id} style={cardStyle}>
              <p style={labelStyle}>{program.agency}</p>
              <h2
                style={{
                  fontFamily: DISPLAY,
                  fontSize: 26,
                  fontWeight: 700,
                  textTransform: "uppercase",
                  margin: "0 0 10px",
                }}
              >
                {program.name}
              </h2>
              <p
                style={{
                  fontFamily: BODY,
                  fontSize: 13,
                  fontWeight: 600,
                  color: statusColor[program.status] ?? MUTED,
                  margin: "0 0 14px",
                }}
              >
                {program.statusLabel}
              </p>
              <ul
                style={{
                  fontFamily: BODY,
                  fontSize: 14,
                  lineHeight: 1.55,
                  color: TEXT,
                  margin: "0 0 14px",
                  paddingLeft: 18,
                }}
              >
                {program.keyDates.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p style={{ fontFamily: BODY, fontSize: 13, lineHeight: 1.55, color: MUTED, margin: 0 }}>
                {program.notes}
              </p>
              {program.sourceHref ? (
                <p style={{ marginTop: 14, marginBottom: 0 }}>
                  <a
                    href={program.sourceHref}
                    style={{
                      fontFamily: BODY,
                      fontSize: 12,
                      fontWeight: 600,
                      letterSpacing: "0.08em",
                      textTransform: "uppercase",
                      color: RED,
                    }}
                  >
                    Primary source →
                  </a>
                </p>
              ) : null}
            </article>
          ))}
        </div>
      </PitchSection>

      <section style={{ background: "#F9FAFB", borderTop: `1px solid ${DIVIDER}`, padding: "72px 0" }}>
        <div style={{ maxWidth: 1100, margin: "0 auto", padding: "0 48px" }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
              gap: 48,
              alignItems: "start",
            }}
          >
            <div>
              <p style={labelStyle}>Stay current</p>
              <h2
                style={{
                  fontFamily: DISPLAY,
                  fontSize: 36,
                  fontWeight: 800,
                  textTransform: "uppercase",
                  margin: "0 0 16px",
                }}
              >
                Calendar + The Konative Briefing
              </h2>
              <p style={{ fontFamily: BODY, fontSize: 16, lineHeight: 1.65, color: MUTED, margin: 0 }}>
                Get email when agencies publish new deadlines and when we refresh this page.
                One signup — the 2027 calendar and The Konative Briefing.
              </p>
            </div>
            <KitFundingCalendarSignup />
          </div>
        </div>
      </section>

      <section style={{ padding: "48px 0 96px" }}>
        <div style={{ maxWidth: 1100, margin: "0 auto", padding: "0 48px" }}>
          <p style={{ fontFamily: BODY, fontSize: 14, color: MUTED, lineHeight: 1.6 }}>
            Need post-award connectivity procurement? See the{" "}
            <Link href="/tribal/funding-navigator" style={{ color: RED }}>
              Tribal Broadband Funding Navigator
            </Link>{" "}
            or{" "}
            <Link href="/tribal/sovereignty" style={{ color: RED }}>
              sovereignty commitment
            </Link>
            . Konative is vendor-neutral connectivity brokerage — suppliers pay; Tribes do not.
          </p>
        </div>
      </section>
    </div>
  );
}