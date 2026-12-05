export const BREVO_EMAIL_URL = "https://api.brevo.com/v3/smtp/email";

/** Parse `Name <email@domain>` or a bare address for Brevo's sender/to objects. */
export function parseMailboxAddress(raw: string): { name?: string; email: string } {
  const trimmed = raw.trim();
  const m = trimmed.match(/^(.+?)\s*<([^>]+)>$/);
  const email = (m ? m[2] : trimmed).trim();
  const name = m ? m[1].trim().replace(/^["']|["']$/g, "") : undefined;
  return name ? { name, email } : { email };
}

export async function sendBrevoEmail(args: {
  apiKey: string;
  to: string;
  from: string;
  subject: string;
  html: string;
  logLabel: string;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const fetchImpl = args.fetchImpl ?? fetch;
  const payload = {
    sender: parseMailboxAddress(args.from),
    to: [{ email: parseMailboxAddress(args.to).email }],
    subject: args.subject,
    htmlContent: args.html,
  };

  const res = await fetchImpl(BREVO_EMAIL_URL, {
    method: "POST",
    headers: {
      "api-key": args.apiKey,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const body = await res.text();
    console.error(`[brevo] non-OK response for ${args.logLabel}: ${res.status} ${body}`);
    throw new Error(`Brevo send failed (${res.status})`);
  }
}