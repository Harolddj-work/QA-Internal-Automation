import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import type { PlannedAssertion } from "../conversion/types/conversion.types.js";
import { safeObservation } from "../qa/matching.js";
import type { Observation } from "./browser.js";

export interface EmailConnectionConfig {
  email: string;
  password: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
}

export interface SentEmailRecord {
  messageId: string;
  to: string;
  subject: string;
  sentAtMs: number;
}

export interface ReceivedEmailReply {
  from: string;
  subject: string;
  text: string;
  receivedAt: string;
}

export class MissingEmailConnectionError extends Error {
  constructor() {
    super(
      "This test case sends or checks email via SMTP/IMAP. Connect your test mailbox in Workbook → Connections → Email (SMTP / IMAP) before running.",
    );
    this.name = "MissingEmailConnectionError";
  }
}

export class EmailRecipientBlockedError extends Error {
  constructor(recipient: string) {
    super(
      `Recipient "${recipient}" is outside QA_ALLOWED_EMAIL_RECIPIENTS. Add the approved staging address or domain before sending.`,
    );
    this.name = "EmailRecipientBlockedError";
  }
}

export const DEFAULT_EMAIL_REPLY_TIMEOUT_MS = 90_000;
const EMAIL_POLL_INTERVAL_MS = 4_000;

export function readEmailConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): EmailConnectionConfig | undefined {
  const email = env.QA_EMAIL_USER?.trim();
  const password = env.QA_EMAIL_PASS?.trim();
  if (!email || !password) return undefined;

  const smtpHost = env.QA_SMTP_HOST?.trim() || "smtp.gmail.com";
  const smtpPort = Number(env.QA_SMTP_PORT?.trim() || "465");
  const imapHost = env.QA_IMAP_HOST?.trim() || "imap.gmail.com";
  const imapPort = Number(env.QA_IMAP_PORT?.trim() || "993");

  return {
    email,
    password,
    smtpHost,
    smtpPort: Number.isFinite(smtpPort) && smtpPort > 0 ? smtpPort : 465,
    smtpSecure: env.QA_SMTP_SECURE ? env.QA_SMTP_SECURE !== "false" : smtpPort === 465,
    imapHost,
    imapPort: Number.isFinite(imapPort) && imapPort > 0 ? imapPort : 993,
    imapSecure: env.QA_IMAP_SECURE ? env.QA_IMAP_SECURE !== "false" : imapPort === 993,
  };
}

export function isEmailRecipientAllowed(
  recipient: string,
  allowedCsv?: string,
): boolean {
  const raw = (allowedCsv ?? "").trim();
  if (!raw) return true;
  const target = recipient.trim().toLowerCase();
  const entries = raw
    .split(/[,\s;]+/)
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  if (entries.length === 0) return true;
  return entries.some((rule) => {
    if (rule.startsWith("@")) return target.endsWith(rule);
    return target === rule;
  });
}

function normalizeEmailText(value: string): string {
  return value.replace(/[\u200b\u00ad]/g, "").replace(/\s+/g, " ").trim();
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"');
}

export function normalizeSubjectForMatch(subject: string): string {
  return subject
    .replace(/^(?:(?:re|fwd|fw)\s*:\s*)+/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export async function verifyEmailConnection(
  config: EmailConnectionConfig,
): Promise<void> {
  // 1. Verify SMTP credentials
  const transporter = nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpSecure,
    auth: { user: config.email, pass: config.password },
    connectionTimeout: 12_000,
    greetingTimeout: 10_000,
  });
  try {
    await transporter.verify();
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`SMTP connection failed (${config.smtpHost}:${config.smtpPort}): ${detail}`);
  } finally {
    transporter.close();
  }

  // 2. Verify IMAP credentials
  const imap = new ImapFlow({
    host: config.imapHost,
    port: config.imapPort,
    secure: config.imapSecure,
    auth: { user: config.email, pass: config.password },
    logger: false,
  });
  try {
    await imap.connect();
    await imap.logout();
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`IMAP connection failed (${config.imapHost}:${config.imapPort}): ${detail}`);
  } finally {
    try {
      imap.close();
    } catch {
      // ignore close errors
    }
  }
}

export async function sendEmailViaSmtp(
  config: EmailConnectionConfig,
  params: {
    to: string;
    subject: string;
    body: string;
    allowedRecipientsCsv?: string;
    onSendAttempt?: () => void;
  },
): Promise<SentEmailRecord> {
  const to = params.to.trim();
  if (!isEmailRecipientAllowed(to, params.allowedRecipientsCsv)) {
    throw new EmailRecipientBlockedError(to);
  }

  const transporter = nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpSecure,
    auth: { user: config.email, pass: config.password },
    connectionTimeout: 15_000,
    greetingTimeout: 12_000,
  });

  try {
    const sentAtMs = Date.now();
    params.onSendAttempt?.();
    const info = await transporter.sendMail({
      from: config.email,
      to,
      subject: params.subject,
      text: params.body,
    });
    return {
      messageId: String(info.messageId ?? ""),
      to,
      subject: params.subject,
      sentAtMs,
    };
  } finally {
    transporter.close();
  }
}

export async function waitForEmailReplyViaImap(
  config: EmailConnectionConfig,
  params: {
    subject: string;
    sentAfterMs: number;
    timeoutMs?: number;
    signal?: AbortSignal;
    progress?: (message: string) => void;
  },
): Promise<ReceivedEmailReply> {
  const timeoutMs = params.timeoutMs ?? DEFAULT_EMAIL_REPLY_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  const targetSubj = normalizeSubjectForMatch(params.subject);
  const ownEmail = config.email.trim().toLowerCase();
  // Allow 30 seconds of mail server clock skew
  const earliestAcceptableMs = params.sentAfterMs - 30_000;

  while (Date.now() < deadline) {
    params.signal?.throwIfAborted();
    params.progress?.(`Checking IMAP inbox (${config.email}) for reply matching "${params.subject}"...`);

    const imap = new ImapFlow({
      host: config.imapHost,
      port: config.imapPort,
      secure: config.imapSecure,
      auth: { user: config.email, pass: config.password },
      logger: false,
    });

    try {
      await imap.connect();
      const lock = await imap.getMailboxLock("INBOX");
      try {
        const mailbox = imap.mailbox;
        const exists = mailbox && typeof mailbox === "object" ? mailbox.exists : 0;
        if (exists > 0) {
          const startSeq = Math.max(1, exists - 24);
          const range = `${startSeq}:${exists}`;
          const candidates: Array<{ seq: number; dateMs: number; subject: string; from: string }> = [];

          for await (const msg of imap.fetch(range, { envelope: true, internalDate: true })) {
            const envSubject = msg.envelope?.subject ?? "";
            const normSubj = normalizeSubjectForMatch(envSubject);
            const fromAddr = msg.envelope?.from?.[0]?.address?.trim().toLowerCase() ?? "";
            const dateMs = msg.internalDate
              ? new Date(msg.internalDate).getTime()
              : msg.envelope?.date
                ? new Date(msg.envelope.date).getTime()
                : Date.now();

            if (dateMs < earliestAcceptableMs) continue;
            if (fromAddr && fromAddr === ownEmail) continue;
            if (targetSubj && !normSubj.includes(targetSubj)) continue;

            candidates.push({ seq: msg.seq, dateMs, subject: envSubject, from: fromAddr });
          }

          // Inspect newest matching candidate first
          candidates.sort((a, b) => b.dateMs - a.dateMs);
          for (const candidate of candidates) {
            const full = await imap.fetchOne(String(candidate.seq), { source: true });
            if (!full || !full.source) continue;
            const parsed = await simpleParser(full.source);
            const plain = parsed.text?.trim() ?? "";
            const htmlText = typeof parsed.html === "string" ? stripHtmlTags(parsed.html) : "";
            const combined = normalizeEmailText([plain, htmlText].filter(Boolean).join(" "));
            return {
              from: parsed.from?.text || candidate.from,
              subject: parsed.subject || candidate.subject,
              text: combined,
              receivedAt: (parsed.date ?? new Date(candidate.dateMs)).toISOString(),
            };
          }
        }
      } finally {
        lock.release();
      }
      await imap.logout();
    } catch (err) {
      // Surface auth errors immediately; retry transient poll/network hiccups until deadline
      const msg = err instanceof Error ? err.message : String(err);
      if (/auth|credentials|login|invalid|application-specific password/i.test(msg)) {
        throw new Error(`IMAP authentication failed for ${config.email}: ${msg}`);
      }
    } finally {
      try {
        imap.close();
      } catch {
        // ignore
      }
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise<void>((resolve) =>
      setTimeout(resolve, Math.min(EMAIL_POLL_INTERVAL_MS, remaining)),
    );
  }

  throw new Error(
    `Timed out waiting for an email reply matching "${params.subject}" in ${config.email} after ${Math.round(timeoutMs / 1000)}s.`,
  );
}

export function evaluateEmailReplyAssertion(
  reply: ReceivedEmailReply | undefined,
  assertion: Extract<PlannedAssertion, { type: "emailReply" }>,
  sensitiveValues: readonly string[] = [],
): Observation {
  const safe = (v: string) => safeObservation(v, sensitiveValues);
  if (!reply) {
    const explanation = "No email reply was captured before this check. Add a 'Wait for email reply' step first.";
    return {
      passed: false,
      detail: explanation,
      structured: {
        method: assertion.match === "exact" ? "exact" : "contains",
        expected: safe(assertion.expected),
        observed: "",
        explanation,
      },
    };
  }

  const haystack = normalizeEmailText(`${reply.subject} ${reply.text}`);
  const needle = normalizeEmailText(assertion.expected);
  const passed =
    assertion.match === "exact"
      ? normalizeEmailText(reply.text).toLowerCase() === needle.toLowerCase()
      : haystack.toLowerCase().includes(needle.toLowerCase());

  const excerpt = safe(reply.text.slice(0, 260) || reply.subject);
  const explanation = passed
    ? `Email reply from ${safe(reply.from)} matched "${safe(assertion.expected)}" (${assertion.match}).`
    : `Email reply from ${safe(reply.from)} did not match "${safe(assertion.expected)}" (${assertion.match}). Observed: "${excerpt}".`;

  return {
    passed,
    detail: explanation,
    structured: {
      method: assertion.match === "exact" ? "exact" : "contains",
      expected: safe(assertion.expected),
      observed: excerpt,
      explanation,
    },
  };
}
