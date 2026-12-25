import KitBriefingSignup from "@/components/kit/KitBriefingSignup";

/** KON-54 calendar page — same Kit form as /dispatch, calendar-specific copy. */
export default function KitFundingCalendarSignup() {
  return (
    <KitBriefingSignup
      inputId="funding-calendar-email"
      showEmailLabel
      emailPlaceholder="you@tribe.gov"
      submitLabel="Get the calendar & briefing"
      successMessage="You're on the list. Watch your inbox for calendar updates and The Konative Briefing."
      helperText="Konative uses Kit to send the funding calendar and The Konative Briefing. Unsubscribe anytime."
    />
  );
}