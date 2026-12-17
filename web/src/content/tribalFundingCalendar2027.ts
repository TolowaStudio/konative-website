/**
 * Structured 2027 tribal broadband funding calendar (source: web/content/funding-calendar-2027.md).
 */

export type FundingCalendarStatus =
  | "closed"
  | "awards_pending"
  | "open_window"
  | "not_announced"
  | "varies";

export interface FundingCalendarProgram {
  id: string;
  name: string;
  agency: string;
  status: FundingCalendarStatus;
  statusLabel: string;
  keyDates: string[];
  notes: string;
  sourceHref?: string;
}

export const FUNDING_CALENDAR_PAGE_PATH = "/tribal/funding-calendar" as const;

export const KIT_FUNDING_CALENDAR_FORM_ID = "10232167" as const;

export const KIT_FUNDING_CALENDAR_FORM_ACTION =
  `https://app.convertkit.com/forms/${KIT_FUNDING_CALENDAR_FORM_ID}/subscriptions` as const;

/** All eight programs from the approved calendar draft (KON-54). */
export const TRIBAL_FUNDING_CALENDAR_2027: readonly FundingCalendarProgram[] = [
  {
    id: "tbcp-round-3",
    name: "TBCP Round 3",
    agency: "NTIA BroadbandUSA (2026-NTIA-TBCP)",
    status: "closed",
    statusLabel: "Applications closed",
    keyDates: [
      "November 17, 2026, 11:59 p.m. ET — application window closed",
      "Rolling awards expected beginning Spring 2027",
    ],
    notes:
      "$540 million round. Infrastructure deployment and broadband use/adoption (including affordability subsidies) are eligible. Confirm details in the Round 3 NOFO.",
    sourceHref:
      "https://broadbandusa.ntia.gov/funding-programs/tribal-broadband-connectivity/round-three-notice-of-funding-opportunity",
  },
  {
    id: "negp",
    name: "NEGP",
    agency: "NTIA — Native Entities Grant Program (2026-NTIA-NEGP)",
    status: "closed",
    statusLabel: "Applications closed",
    keyDates: [
      "November 17, 2026, 11:59 p.m. ET — application window closed",
      "Rolling awards expected beginning Spring 2027",
    ],
    notes:
      "$250 million Digital Equity Act set-aside. Awards $500,000–$2.5 million; 10% match waivable. Focused digital-equity and inclusion activities.",
    sourceHref:
      "https://broadbandusa.ntia.gov/funding-programs/native-entities-grant-program",
  },
  {
    id: "digital-equity",
    name: "Digital Equity",
    agency: "NTIA — Digital Equity Act (state plans & competitive grants)",
    status: "varies",
    statusLabel: "State-specific timelines",
    keyDates: [
      "No single 2027 federal deadline applies to every Tribe",
      "Follow your state Digital Equity plan and NTIA competitive grant notices",
    ],
    notes:
      "Tribal participation often runs through state broadband offices and competitive opportunities — not one national application date.",
    sourceHref: "https://www.ntia.gov/funding-programs/digital-equity-act-programs",
  },
  {
    id: "e-rate-fy2027",
    name: "E-Rate FY2027",
    agency: "FCC — Schools and Libraries (E-Rate)",
    status: "open_window",
    statusLabel: "FY2027 funding year",
    keyDates: [
      "Funding year July 1, 2027 – June 30, 2028",
      "Category Two Form 471 filing typically early 2027 (confirm USAC annual schedule)",
      "Tribal library Category Two floor $66,385 at up to 90% discount (FY2026; verify FY2027 when published)",
    ],
    notes:
      "FCC T-LEAP (Tribal Library E-Rate Advocacy Program) offers free help for Tribal libraries.",
    sourceHref: "https://www.usac.org/e-rate/",
  },
  {
    id: "bead-tribal-consent",
    name: "BEAD — Tribal consent windows",
    agency: "NTIA — BEAD (via states and territories)",
    status: "not_announced",
    statusLabel: "Not yet announced (state-specific)",
    keyDates: [
      "Tribal consent and consultation milestones are set per state/Tribe — no single national 2027 date published",
    ],
    notes:
      "Track your state broadband office and NTIA BEAD guidance. Consent windows will not align across all Tribes.",
    sourceHref: "https://broadbandusa.ntia.gov/funding-programs/broadband-equity-access-and-deployment-bead-program",
  },
  {
    id: "doe-indian-energy",
    name: "DOE Office of Indian Energy",
    agency: "U.S. Department of Energy — Office of Indian Energy",
    status: "awards_pending",
    statusLabel: "Awards pending",
    keyDates: ["Final awards expected ~February 3, 2027 (per DOE schedule — confirm in active NOFO)"],
    notes: "Energy and related infrastructure awards; verify against the specific NOFO you applied under.",
    sourceHref: "https://www.energy.gov/indianenergy/office-indian-energy-policy-and-programs",
  },
  {
    id: "usda-reconnect",
    name: "USDA ReConnect",
    agency: "USDA Rural Development — ReConnect Program",
    status: "not_announced",
    statusLabel: "No open window",
    keyDates: ["Next application window not yet announced as of December 2026"],
    notes:
      "ReConnect has funded rural and tribal broadband in prior rounds. Watch USDA for the next NOFO publication.",
    sourceHref: "https://www.usda.gov/reconnect",
  },
  {
    id: "community-connect",
    name: "NTIA Community Connect",
    agency: "NTIA — Community Connect Grant Program",
    status: "not_announced",
    statusLabel: "Not yet announced",
    keyDates: ["No 2027 NOFO deadline published yet"],
    notes:
      "Smaller rural broadband deployment grants. Confirm eligibility and dates when NTIA publishes the notice.",
    sourceHref:
      "https://broadbandusa.ntia.gov/funding-programs/community-connect-grant-program",
  },
] as const;

export const EXPECTED_FUNDING_CALENDAR_PROGRAM_COUNT = 8;