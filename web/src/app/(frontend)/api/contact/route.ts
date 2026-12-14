import { NextResponse } from "next/server";
import {
  checkContactRateLimit,
  getClientIpFromRequest,
  isContactHoneypotTripped,
  stripContactHoneypot,
} from "@/lib/forms/contactAntiSpam";
import { evaluateInquiryAutoReply } from "@/lib/forms/autoReply";
import { sendInquiryAutoReply } from "@/lib/forms/inquiryAutoReplySend";
import { submitForm } from "@/lib/forms/submit";
import { submitFormResponse } from "@/lib/forms/formResponse";
import { contactSchema } from "@/lib/forms/schemas/contact";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const record = body as Record<string, unknown>;

  if (isContactHoneypotTripped(record)) {
    return NextResponse.json({ success: true, id: "dropped" });
  }

  const rate = checkContactRateLimit(getClientIpFromRequest(request));
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many submissions. Please try again later." },
      {
        status: 429,
        headers: { "Retry-After": String(rate.retryAfterSeconds) },
      },
    );
  }

  const payload = stripContactHoneypot(record);
  const b = payload as Record<string, string>;
  const result = await submitForm({
    schemaType: "contactInquiry",
    zodSchema: contactSchema,
    payload,
    emailSubject: `New Konative Contact: ${b?.name ?? "Unknown"} from ${b?.organization ?? "Unknown"}`,
  });

  // K-10: the acknowledgement gate calls the shared suppression check.
  // The flag defaults off. sendInquiryAutoReply sends only when
  // INQUIRY_AUTO_REPLY_ENABLED=true. A failure here must not change the
  // inquiry result already stored.
  if (result.ok) {
    await evaluateInquiryAutoReply({
      name: b?.name,
      email: b?.email,
      fundingProgram: b?.fundingProgram,
    });
    try {
      await sendInquiryAutoReply({
        name: b?.name,
        email: b?.email,
        fundingProgram: b?.fundingProgram,
      });
    } catch (err) {
      console.error("[contact] inquiry auto-reply failed closed:", err);
    }
  }

  return submitFormResponse(result);
}
