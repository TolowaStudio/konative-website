import type { Metadata } from "next";
import Link from "next/link";
import { SITE_URL } from "@/components/seo/JsonLd";
import { siteOpenGraphImage } from "@/lib/seo/siteOpenGraph";

export const metadata: Metadata = {
  title: "Terms of Use | Konative",
  description:
    "Terms of use for konative.com — how we provide connectivity brokerage information, limitations of liability, and acceptable use of the site.",
  alternates: { canonical: "/terms" },
  openGraph: {
    title: "Terms of Use | Konative",
    description:
      "Terms governing use of konative.com, including informational content and vendor-neutral connectivity brokerage positioning.",
    url: `${SITE_URL}/terms`,
    images: [siteOpenGraphImage()],
  },
};

const BODY = "Inter, sans-serif";
const MUTED = "#6B7280";
const TEXT = "#111111";
const LAST_UPDATED = "December 14, 2026";

const SECTIONS: { title: string; paragraphs: string[] }[] = [
  {
    title: "Who operates this site",
    paragraphs: [
      "Konative is a trade name of Tolowa Pacific LLC (\"we,\" \"us\"). These terms govern your access to konative.com and related pages, forms, and booking tools (the \"Site\"). By using the Site, you agree to these terms. If you do not agree, do not use the Site.",
    ],
  },
  {
    title: "What Konative does",
    paragraphs: [
      "Konative provides vendor-neutral connectivity brokerage and related business information. We help buyers compare suppliers for internet, transport, voice, security, colocation, and related services. Suppliers may compensate us when they win business; buyers do not pay Konative advisory fees for standard brokerage work unless we agree otherwise in writing.",
      "Content on the Site — including market intelligence, program summaries, and editorial material — is for general business information. It is not legal, financial, tax, engineering, or investment advice, and it is not a grant application, NTIA filing, or government submission.",
    ],
  },
  {
    title: "No professional relationship from browsing",
    paragraphs: [
      "Viewing the Site does not create a client, fiduciary, or advisory relationship. A business relationship begins only when we mutually agree to engage, typically after you contact us, submit an inquiry, or book a call and we accept the work.",
    ],
  },
  {
    title: "Your responsibilities",
    paragraphs: [
      "You agree to provide accurate information in forms and communications, to use the Site lawfully, and not to attempt to disrupt, scrape, or reverse-engineer the Site in ways that impose unreasonable load or circumvent security controls.",
      "You are responsible for decisions you make with suppliers, counsel, engineers, and funding authorities. We do not guarantee carrier availability, pricing, award outcomes, or project timelines.",
    ],
  },
  {
    title: "Intellectual property",
    paragraphs: [
      "The Site and its content (text, design, logos, and data presentations) are owned by Tolowa Pacific LLC or its licensors. You may view and print pages for your internal business use. You may not republish, sell, or systematically redistribute Site content without our written permission.",
    ],
  },
  {
    title: "Third-party services",
    paragraphs: [
      "The Site links to third-party sites and embeds services such as scheduling tools. Those services have their own terms and privacy practices. We are not responsible for third-party sites or their content.",
    ],
  },
  {
    title: "Disclaimer and limitation of liability",
    paragraphs: [
      "The Site and its content are provided \"as is.\" To the fullest extent permitted by law, we disclaim warranties of MERCHANTABILITY, fitness for a particular purpose, and non-infringement.",
      "Tolowa Pacific LLC and its officers and contractors are not liable for indirect, incidental, special, consequential, or punitive damages, or for lost profits or data, arising from use of the Site or reliance on its content. Our aggregate liability for claims relating to the Site is limited to one hundred U.S. dollars (US$100) unless a higher amount is required by applicable law.",
    ],
  },
  {
    title: "Governing law",
    paragraphs: [
      "These terms are governed by the laws of the State of Washington, USA, without regard to conflict-of-law rules. Courts in King County, Washington, have exclusive jurisdiction over disputes arising from these terms or the Site, except where applicable law requires otherwise.",
    ],
  },
  {
    title: "Changes and contact",
    paragraphs: [
      "We may update these terms by posting a revised version on this page and updating the date above. Continued use after changes means you accept the revised terms.",
      "__CONTACT__",
    ],
  },
];

const paragraphStyle = { fontSize: 15, lineHeight: 1.75, color: MUTED, margin: "0 0 16px" } as const;

export default function TermsPage() {
  return (
    <main style={{ background: "#fff", color: TEXT, padding: "96px 0 128px", fontFamily: BODY }}>
      <div style={{ maxWidth: 760, margin: "0 auto", padding: "0 32px" }}>
        <p style={{ fontSize: 11, letterSpacing: "0.18em", textTransform: "uppercase", color: MUTED, marginBottom: 12 }}>
          Legal
        </p>
        <h1 style={{ fontFamily: '"Barlow Condensed", sans-serif', fontSize: 48, fontWeight: 800, marginBottom: 12 }}>
          Terms of use
        </h1>
        <p style={paragraphStyle}>Last updated: {LAST_UPDATED}</p>
        {SECTIONS.map((section) => (
          <section key={section.title}>
            <h2
              style={{
                fontFamily: '"Barlow Condensed", sans-serif',
                fontSize: 26,
                fontWeight: 700,
                margin: "40px 0 12px",
              }}
            >
              {section.title}
            </h2>
            {section.paragraphs.map((text) => (
              <p key={text.slice(0, 48)} style={paragraphStyle}>
                {text === "__CONTACT__" ? (
                  <>
                    Questions:{" "}
                    <Link href="/contact" style={{ color: "#C8001F" }}>
                      konative.com/contact
                    </Link>{" "}
                    or email{" "}
                    <a href="mailto:deals@konative.com" style={{ color: "#C8001F" }}>
                      deals@konative.com
                    </a>
                    .
                  </>
                ) : (
                  text
                )}
              </p>
            ))}
          </section>
        ))}
      </div>
    </main>
  );
}