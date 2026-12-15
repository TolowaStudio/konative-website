"use client";

import { useState, type CSSProperties, type FormEvent } from "react";
import {
  KIT_FUNDING_CALENDAR_FORM_ACTION,
  KIT_FUNDING_CALENDAR_FORM_ID,
} from "@/content/tribalFundingCalendar2027";
import { submitKitFundingCalendarSignup } from "@/lib/kit/fundingCalendarSubscribe";

const BODY = "Inter, sans-serif";
const RED = "#C8001F";

const formStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 12,
  maxWidth: 440,
};

const inputStyle: CSSProperties = {
  fontFamily: BODY,
  fontSize: 16,
  padding: "14px 16px",
  border: "1px solid #E5E7EB",
  borderRadius: 0,
  width: "100%",
};

const buttonStyle: CSSProperties = {
  fontFamily: BODY,
  fontSize: 13,
  fontWeight: 700,
  letterSpacing: "0.14em",
  textTransform: "uppercase",
  padding: "14px 20px",
  background: RED,
  color: "#fff",
  border: "none",
  cursor: "pointer",
};

/**
 * Kit (ConvertKit) form 10232167 — calendar + The Konative Briefing.
 * Posts directly to Kit’s public subscription endpoint (no API key in the browser).
 */
export default function KitFundingCalendarSignup() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "submitting" | "done" | "error">(
    "idle",
  );

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!email.trim()) return;
    setStatus("submitting");
    const result = await submitKitFundingCalendarSignup(email);
    if (result === "success") {
      setStatus("done");
      setEmail("");
    } else {
      setStatus("error");
    }
  }

  if (status === "done") {
    return (
      <p style={{ fontFamily: BODY, fontSize: 16, lineHeight: 1.6, color: "#111" }}>
        You&apos;re on the list. Watch your inbox for calendar updates and The Konative Briefing.
      </p>
    );
  }

  return (
    <form
      action={KIT_FUNDING_CALENDAR_FORM_ACTION}
      method="post"
      data-sv-form={KIT_FUNDING_CALENDAR_FORM_ID}
      className="seva-form formkit-form"
      style={formStyle}
      onSubmit={onSubmit}
    >
      <label htmlFor="funding-calendar-email" style={{ fontFamily: BODY, fontSize: 14 }}>
        Email
      </label>
      <input
        id="funding-calendar-email"
        type="email"
        name="email_address"
        required
        autoComplete="email"
        placeholder="you@tribe.gov"
        value={email}
        onChange={(ev) => setEmail(ev.target.value)}
        style={inputStyle}
      />
      <button type="submit" style={buttonStyle} disabled={status === "submitting"}>
        {status === "submitting" ? "Submitting…" : "Get the calendar & briefing"}
      </button>
      {status === "error" ? (
        <p style={{ fontFamily: BODY, fontSize: 13, color: RED }}>
          Something went wrong. Try again or email hello@konative.com.
        </p>
      ) : null}
      <p style={{ fontFamily: BODY, fontSize: 12, color: "#6B7280", lineHeight: 1.5 }}>
        Konative uses Kit to send the funding calendar and The Konative Briefing. Unsubscribe anytime.
      </p>
    </form>
  );
}