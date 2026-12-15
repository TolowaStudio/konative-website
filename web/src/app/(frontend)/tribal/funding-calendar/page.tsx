import type { Metadata } from "next";
import Link from "next/link";
import { SITE_URL } from "@/components/seo/JsonLd";
import { siteOpenGraphImage } from "@/lib/seo/siteOpenGraph";

const RED = "#C8001F";
const DISPLAY = '"Barlow Condensed", sans-serif';
const BODY = "Inter, sans-serif";
const TEXT = "#111111";
const MUTED = "#6B7280";

export const metadata: Metadata = {
  title: "Tribal Broadband Funding Calendar — TBCP 3 & NEGP | Konative",
  description:
    "Key 2026–2027 dates for NTIA TBCP Round 3 and the Native Entities Grant Program: application window, Nov 17, 2026 close, and rolling awards from Spring 2027.",
  alternates: { canonical: "/tribal/funding-calendar" },
  openGraph: {
    title: "Tribal Broadband Funding Calendar — Konative",
    description:
      "TBCP 3 and NEGP timelines: opened June 17, 2026; closed November 17, 2026; rolling awards from Spring 2027.",
    url: `${SITE_URL}/tribal/funding-calendar`,
    images: [siteOpenGraphImage()],
  },
};

const MILESTONES = [
  {
    date: "June 17, 2026",
    label: "TBCP Round 3 & NEGP opened",
    note: "NTIA published both notices; applications filed through the NTIA grants portal.",
  },
  {
    date: "November 17, 2026 (11:59 p.m. ET)",
    label: "Application deadline",
    note: "Both TBCP Round 3 ($540M) and NEGP ($250M) closed on this date.",
  },
  {
    date: "Spring 2027 onward",
    label: "Rolling awards",
    note: "NTIA expects to announce awards on a rolling basis after review.",
  },
] as const;

export default function TribalFundingCalendarPage() {
  return (
    <main style={{ background: "#fff", color: TEXT, padding: "96px 0 128px", fontFamily: BODY }}>
      <div style={{ maxWidth: 760, margin: "0 auto", padding: "0 32px" }}>
        <p
          style={{
            fontSize: 11,
            letterSpacing: "0.18em",
            textTransform: "uppercase",
            color: MUTED,
            marginBottom: 12,
          }}
        >
          Tribal funding
        </p>
        <h1
          style={{
            fontFamily: DISPLAY,
            fontSize: 48,
            fontWeight: 800,
            marginBottom: 16,
            lineHeight: 1.05,
          }}
        >
          Funding calendar
        </h1>
        <p style={{ fontSize: 16, lineHeight: 1.75, color: MUTED, marginBottom: 32 }}>
          TBCP Round 3 and NEGP are closed for applications. Use this timeline for planning post-close work —
          especially carrier-grade operational connectivity once awards land.
        </p>
        <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: 40, fontSize: 15 }}>
          <thead>
            <tr style={{ borderBottom: `2px solid ${TEXT}` }}>
              <th style={{ textAlign: "left", padding: "12px 8px", fontFamily: DISPLAY, fontSize: 14 }}>Date</th>
              <th style={{ textAlign: "left", padding: "12px 8px", fontFamily: DISPLAY, fontSize: 14 }}>Milestone</th>
            </tr>
          </thead>
          <tbody>
            {MILESTONES.map((row) => (
              <tr key={row.label} style={{ borderBottom: "1px solid #E5E7EB" }}>
                <td style={{ padding: "16px 8px", verticalAlign: "top", color: TEXT, fontWeight: 600 }}>
                  {row.date}
                </td>
                <td style={{ padding: "16px 8px", verticalAlign: "top", color: MUTED }}>
                  <strong style={{ color: TEXT, display: "block", marginBottom: 4 }}>{row.label}</strong>
                  {row.note}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p style={{ fontSize: 15, lineHeight: 1.75, color: MUTED, margin: 0 }}>
          Deeper program links and application resources:{" "}
          <Link href="/tribal/funding-navigator" style={{ color: RED }}>
            Funding navigator
          </Link>
          . Connectivity fit for funded builds:{" "}
          <Link href="/ntia" style={{ color: RED }}>
            NTIA Round 3 page
          </Link>
          .
        </p>
      </div>
    </main>
  );
}