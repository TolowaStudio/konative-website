"use client";

import { useState, type CSSProperties, type FormEvent } from "react";
import {
  KIT_BRIEFING_FORM_ACTION,
  KIT_BRIEFING_FORM_ID,
} from "@/lib/kit/briefingForm";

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
  boxSizing: "border-box",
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

export interface KitBriefingSignupProps {
  submitLabel?: string;
  successMessage?: string;
  helperText?: string;
  emailLabel?: string;
  emailPlaceholder?: string;
  showEmailLabel?: boolean;
  formStyleOverride?: CSSProperties;
  inputId?: string;
  onSubscribed?: () => void;
}

/**
 * Kit form 10232167 — posts to Kit’s public subscription endpoint (no API key in the browser).
 * Same pattern as the tribal funding calendar page (KON-54).
 */
export default function KitBriefingSignup({
  submitLabel = "Subscribe to The Konative Briefing",
  successMessage = "You're on the list. Watch your inbox for The Konative Briefing.",
  helperText = "Konative uses Kit to send The Konative Briefing. Unsubscribe anytime.",
  emailLabel = "Email",
  emailPlaceholder = "you@company.com",
  showEmailLabel = false,
  formStyleOverride,
  inputId = "kit-briefing-email",
  onSubscribed,
}: KitBriefingSignupProps) {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "submitting" | "done" | "error">(
    "idle",
  );

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!email.trim()) return;
    setStatus("submitting");
    try {
      const body = new URLSearchParams({ email_address: email.trim() });
      const res = await fetch(KIT_BRIEFING_FORM_ACTION, {
        method: "POST",
        mode: "no-cors",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
      });
      // no-cors yields opaque response; Kit returns 302 on success — treat submit as done.
      void res;
      setStatus("done");
      setEmail("");
      onSubscribed?.();
    } catch {
      setStatus("error");
    }
  }

  if (status === "done") {
    return (
      <p
        className="kit-briefing-signup__success"
        style={{ fontFamily: BODY, fontSize: 16, lineHeight: 1.6, color: "#111" }}
      >
        {successMessage}
      </p>
    );
  }

  return (
    <form
      action={KIT_BRIEFING_FORM_ACTION}
      method="post"
      data-sv-form={KIT_BRIEFING_FORM_ID}
      className="seva-form formkit-form kit-briefing-signup"
      style={{ ...formStyle, ...formStyleOverride }}
      onSubmit={onSubmit}
    >
      {showEmailLabel ? (
        <label htmlFor={inputId} style={{ fontFamily: BODY, fontSize: 14 }}>
          {emailLabel}
        </label>
      ) : null}
      <input
        id={inputId}
        type="email"
        name="email_address"
        required
        autoComplete="email"
        placeholder={emailPlaceholder}
        value={email}
        onChange={(ev) => setEmail(ev.target.value)}
        style={inputStyle}
        aria-label={showEmailLabel ? undefined : emailLabel}
      />
      <button type="submit" style={buttonStyle} disabled={status === "submitting"}>
        {status === "submitting" ? "Submitting…" : submitLabel}
      </button>
      {status === "error" ? (
        <p style={{ fontFamily: BODY, fontSize: 13, color: RED }}>
          Something went wrong. Try again or email hello@konative.com.
        </p>
      ) : null}
      {helperText ? (
        <p style={{ fontFamily: BODY, fontSize: 12, color: "#6B7280", lineHeight: 1.5 }}>
          {helperText}
        </p>
      ) : null}
    </form>
  );
}