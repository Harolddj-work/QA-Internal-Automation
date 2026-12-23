import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import {
  clearUserEmailConnection,
  getUserEmailConnection,
  resolveProviderDefaults,
  saveUserEmailConnection,
  toEmailSummary,
  type EmailProviderPreset,
} from "@/modules/workbooks/services/email-connection-store";
import {
  verifyEmailConnection,
  type EmailConnectionConfig,
} from "../../../../apps/worker/src/execution/email";

export const runtime = "nodejs";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  const existing = getUserEmailConnection(auth.user.id);
  if (!existing) {
    return Response.json({ connected: false }, { headers: NO_STORE_HEADERS });
  }
  return Response.json(toEmailSummary(existing), { headers: NO_STORE_HEADERS });
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json(
      { error: "Invalid JSON payload." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const rawProvider = String(body.provider ?? "gmail").trim().toLowerCase();
  const provider: EmailProviderPreset =
    rawProvider === "outlook" || rawProvider === "custom" ? rawProvider : "gmail";
  const email = String(body.email ?? "").trim();
  const rawPassword = String(body.password ?? "").trim();
  // Gmail App Passwords are displayed in 4-character groups with spaces; strip spaces for Gmail preset.
  const password = provider === "gmail" ? rawPassword.replace(/\s+/g, "") : rawPassword;

  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return Response.json(
      { error: "Please provide a valid email address." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  if (!password) {
    return Response.json(
      { error: "Please enter the mailbox password or App Password." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const defaults = resolveProviderDefaults(provider);
  const smtpHost =
    provider === "custom" ? String(body.smtpHost ?? "").trim() || defaults.smtpHost : defaults.smtpHost;
  const smtpPort =
    provider === "custom" ? Number(body.smtpPort) || defaults.smtpPort : defaults.smtpPort;
  const imapHost =
    provider === "custom" ? String(body.imapHost ?? "").trim() || defaults.imapHost : defaults.imapHost;
  const imapPort =
    provider === "custom" ? Number(body.imapPort) || defaults.imapPort : defaults.imapPort;

  const config: EmailConnectionConfig = {
    email,
    password,
    smtpHost,
    smtpPort,
    smtpSecure: smtpPort === 465,
    imapHost,
    imapPort,
    imapSecure: imapPort === 993,
  };

  try {
    await verifyEmailConnection(config);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unable to verify SMTP/IMAP credentials.";
    return Response.json(
      { error: message },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const summary = saveUserEmailConnection({
    userId: auth.user.id,
    provider,
    config,
  });

  return Response.json(summary, { headers: NO_STORE_HEADERS });
}

export async function DELETE(): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;

  clearUserEmailConnection(auth.user.id);
  return Response.json({ connected: false }, { headers: NO_STORE_HEADERS });
}
