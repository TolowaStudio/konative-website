const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

function trimEnv(value: string | undefined): string {
  return (value ?? "").trim();
}

/** Parse `Name <email@domain>` or bare email into Brevo sender fields. */
export function parseEmailFrom(from: string): { name?: string; email: string } {
  const trimmed = trimEnv(from);
  const angle = trimmed.match(/^(.+?)\s*<([^>]+)>$/);
  if (angle) {
    return { name: angle[1].trim(), email: trimEnv(angle[2]) };
  }
  return { email: trimmed };
}

/** Fail-closed Brevo transactional send — throws when credentials are missing or Brevo rejects the request. */
export async function sendTransactionalEmail(args: {
  to: string;
  from: string;
  subject: string;
  html: string;
  logLabel: string;
}): Promise<void> {
  const apiKey = trimEnv(process.env.BREVO_API_KEY);
  if (!apiKey) {
    console.error(`[submitForm] BREVO_API_KEY not set — cannot send ${args.logLabel}`);
    throw new Error("BREVO_API_KEY not configured");
  }

  const fromParsed = parseEmailFrom(args.from);
  const fromEmail = fromParsed.email;
  if (!fromEmail) {
    console.error(`[submitForm] BREVO_FROM not set — cannot send ${args.logLabel}`);
    throw new Error("BREVO_FROM not configured");
  }

  const toEmail = trimEnv(args.to);
  if (!toEmail) {
    console.error(`[submitForm] BREVO_TO not set — cannot send ${args.logLabel}`);
    throw new Error("BREVO_TO not configured");
  }

  const res = await fetch(BREVO_ENDPOINT, {
    method: "POST",
    headers: {
      accept: "application/json",
      "api-key": apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      sender: { ...(fromParsed.name ? { name: fromParsed.name } : {}), email: fromEmail },
      to: [{ email: toEmail }],
      subject: args.subject,
      htmlContent: args.html,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    console.error(`[submitForm] Brevo non-OK response for ${args.logLabel}: ${res.status} ${body}`);
    throw new Error(`Brevo send failed (${res.status})`);
  }
}