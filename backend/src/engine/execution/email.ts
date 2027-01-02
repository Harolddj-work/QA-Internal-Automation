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
  inReplyTo?: string;
}

export interface ReceivedEmailReply {
  from: string;
  subject: string;
  text: string;
  receivedAt: string;
  messageId?: string;
  replyTo?: string;
  references?: string[];
}

export interface MatchedEmailThread {
  messageId: string;
  references: string[];
  replyTo?: string;
  from?: string;
  to?: string;
  subject: string;
  isFromSelf: boolean;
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

export class EmailThreadNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailThreadNotFoundError";
  }
}

export class RecentEmailNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecentEmailNotFoundError";
  }
}

export const DEFAULT_EMAIL_REPLY_TIMEOUT_MS = 90_000;
export const DEFAULT_RECENT_EMAIL_LOOKBACK_MINUTES = 30;
export const DEFAULT_RECENT_EMAIL_TIMEOUT_MS = 45_000;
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

export function buildReplySubject(subject: string): string {
  const trimmed = subject.trim();
  if (!trimmed) return "Re:";
  return /^re\s*:/i.test(trimmed) ? trimmed : `Re: ${trimmed}`;
}

export function normalizeReferencesList(
  references: string | readonly string[] | undefined,
): string[] {
  if (!references) return [];
  const rawList = Array.isArray(references) ? references : [references];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    for (const token of String(item).split(/\s+/)) {
      const cleaned = token.trim();
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

export function buildReplyReferences(
  existingReferences: readonly string[] | undefined,
  inReplyToMessageId: string | undefined,
): string[] {
  const merged = [
    ...(existingReferences ?? []),
    ...(inReplyToMessageId ? [inReplyToMessageId] : []),
  ];
  return normalizeReferencesList(merged);
}

function extractFirstAddress(
  field:
    | { value?: Array<{ address?: string | undefined }> }
    | Array<{ value?: Array<{ address?: string | undefined }> }>
    | undefined,
): string | undefined {
  if (!field) return undefined;
  const list = Array.isArray(field) ? field : [field];
  for (const group of list) {
    const addr = group?.value?.[0]?.address?.trim();
    if (addr) return addr;
  }
  return undefined;
}

function envelopeMatchesTicketId(
  ticketId: string,
  subject: string,
  addresses: readonly string[],
): boolean {
  const digits = ticketId.trim().replace(/^#/, "");
  if (!digits) return false;
  const escaped = digits.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`(?:#|\\b(?:ticket|request|id)\\s*#?)\\s*${escaped}\\b`, "i").test(subject)) {
    return true;
  }
  const addrPattern = new RegExp(`(?:\\+|_)id${escaped}@`, "i");
  return addresses.some((addr) => addrPattern.test(addr));
}

function textMatchesTicketId(ticketId: string, text: string): boolean {
  const digits = ticketId.trim().replace(/^#/, "");
  if (!digits) return false;
  const escaped = digits.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:#|\\b(?:ticket|request|case|id)\\s*#?)\\s*${escaped}\\b`, "i").test(text);
}

export function matchesRecentEmailCriteria(
  email: Pick<ReceivedEmailReply, "from" | "replyTo" | "subject" | "text">,
  criteria: {
    subject?: string;
    ticketId?: string;
    contains?: string;
    preferredContains?: readonly string[];
  },
): { matched: boolean; preferredMatched: boolean } {
  const targetSubj = criteria.subject ? normalizeSubjectForMatch(criteria.subject) : "";
  const ticketId = criteria.ticketId?.trim().replace(/^#/, "") ?? "";
  const targetContains = criteria.contains ? normalizeEmailText(criteria.contains).toLowerCase() : "";

  const haystack = normalizeEmailText(`${email.subject} ${email.text}`).toLowerCase();

  if (targetSubj && !normalizeSubjectForMatch(email.subject).includes(targetSubj)) {
    return { matched: false, preferredMatched: false };
  }
  if (ticketId) {
    const inEnv = envelopeMatchesTicketId(ticketId, email.subject, [
      email.replyTo ?? "",
      email.from,
    ]);
    const inBody = textMatchesTicketId(ticketId, email.text);
    if (!inEnv && !inBody) {
      return { matched: false, preferredMatched: false };
    }
  }
  if (targetContains && !haystack.includes(targetContains)) {
    return { matched: false, preferredMatched: false };
  }

  const preferred = (criteria.preferredContains ?? [])
    .map((v) => normalizeEmailText(v).toLowerCase())
    .filter(Boolean);
  const preferredMatched = preferred.length === 0 || preferred.every((needle) => haystack.includes(needle));
  return { matched: true, preferredMatched };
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
            const messageId = parsed.messageId?.trim() || undefined;
            const replyTo = extractFirstAddress(parsed.replyTo) || extractFirstAddress(parsed.from);
            const references = normalizeReferencesList(parsed.references);
            return {
              from: parsed.from?.text || candidate.from,
              subject: parsed.subject || candidate.subject,
              text: combined,
              receivedAt: (parsed.date ?? new Date(candidate.dateMs)).toISOString(),
              ...(messageId ? { messageId } : {}),
              ...(replyTo ? { replyTo } : {}),
              ...(references.length ? { references } : {}),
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

export async function checkRecentEmailViaImap(
  config: EmailConnectionConfig,
  params: {
    subject?: string;
    ticketId?: string;
    contains?: string;
    preferredContains?: readonly string[];
    lookbackMinutes?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
    progress?: (message: string) => void;
  },
): Promise<ReceivedEmailReply> {
  const targetSubj = params.subject ? normalizeSubjectForMatch(params.subject) : "";
  const ticketId = params.ticketId?.trim().replace(/^#/, "") ?? "";
  const contains = params.contains?.trim() ?? "";

  if (!targetSubj && !ticketId && !contains) {
    throw new RecentEmailNotFoundError(
      "Provide TICKET_ID, SUBJECT, or CONTAINS so the worker knows which recent email to check.",
    );
  }

  const lookbackMinutes = params.lookbackMinutes ?? DEFAULT_RECENT_EMAIL_LOOKBACK_MINUTES;
  const timeoutMs = params.timeoutMs ?? DEFAULT_RECENT_EMAIL_TIMEOUT_MS;
  const startedAtMs = Date.now();
  const earliestAcceptableMs = startedAtMs - lookbackMinutes * 60_000;
  const deadline = startedAtMs + timeoutMs;
  const ownEmail = config.email.trim().toLowerCase();

  const label = [
    ticketId ? `ticket #${ticketId}` : "",
    params.subject ? `subject "${params.subject}"` : "",
    contains ? `containing "${contains}"` : "",
  ].filter(Boolean).join(" / ");

  let bestFallback: ReceivedEmailReply | undefined;

  while (Date.now() < deadline) {
    params.signal?.throwIfAborted();
    params.progress?.(
      `Checking recent emails in ${config.email} (${label}, last ${lookbackMinutes}m)...`,
    );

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
          const startSeq = Math.max(1, exists - 49);
          const range = `${startSeq}:${exists}`;
          const candidates: Array<{
            seq: number;
            dateMs: number;
            envelopeTicketHit: boolean;
            subject: string;
            from: string;
          }> = [];

          for await (const msg of imap.fetch(range, { envelope: true, internalDate: true })) {
            const envSubject = msg.envelope?.subject ?? "";
            const normSubj = normalizeSubjectForMatch(envSubject);
            const fromAddr = msg.envelope?.from?.[0]?.address?.trim().toLowerCase() ?? "";
            const replyToAddrs = (msg.envelope?.replyTo ?? [])
              .map((a) => a.address?.trim().toLowerCase() ?? "")
              .filter(Boolean);
            const dateMs = msg.internalDate
              ? new Date(msg.internalDate).getTime()
              : msg.envelope?.date
                ? new Date(msg.envelope.date).getTime()
                : Date.now();

            if (dateMs < earliestAcceptableMs) continue;
            if (fromAddr && fromAddr === ownEmail) continue;
            if (targetSubj && !normSubj.includes(targetSubj)) continue;

            const envelopeTicketHit = Boolean(
              ticketId && envelopeMatchesTicketId(ticketId, envSubject, [...replyToAddrs, fromAddr]),
            );
            candidates.push({
              seq: msg.seq,
              dateMs,
              envelopeTicketHit,
              subject: envSubject,
              from: fromAddr,
            });
          }

          candidates.sort(
            (a, b) =>
              (Number(b.envelopeTicketHit) - Number(a.envelopeTicketHit))
              || (b.dateMs - a.dateMs),
          );

          for (const candidate of candidates.slice(0, 20)) {
            const full = await imap.fetchOne(String(candidate.seq), { source: true });
            if (!full || !full.source) continue;
            const parsed = await simpleParser(full.source);
            const plain = parsed.text?.trim() ?? "";
            const htmlText = typeof parsed.html === "string" ? stripHtmlTags(parsed.html) : "";
            const combined = normalizeEmailText([plain, htmlText].filter(Boolean).join(" "));
            const messageId = parsed.messageId?.trim() || undefined;
            const replyTo = extractFirstAddress(parsed.replyTo) || extractFirstAddress(parsed.from);
            const references = normalizeReferencesList(parsed.references);

            const record: ReceivedEmailReply = {
              from: parsed.from?.text || candidate.from,
              subject: parsed.subject || candidate.subject,
              text: combined,
              receivedAt: (parsed.date ?? new Date(candidate.dateMs)).toISOString(),
              ...(messageId ? { messageId } : {}),
              ...(replyTo ? { replyTo } : {}),
              ...(references.length ? { references } : {}),
            };

            const match = matchesRecentEmailCriteria(record, {
              ...(params.subject ? { subject: params.subject } : {}),
              ...(ticketId ? { ticketId } : {}),
              ...(contains ? { contains } : {}),
              ...(params.preferredContains ? { preferredContains: params.preferredContains } : {}),
            });
            if (!match.matched) continue;
            if (match.preferredMatched) {
              await imap.logout().catch(() => {});
              return record;
            }
            if (!bestFallback) bestFallback = record;
          }
        }
      } finally {
        lock.release();
      }
      await imap.logout();
    } catch (err) {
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

  if (bestFallback) {
    return bestFallback;
  }

  throw new RecentEmailNotFoundError(
    `No recent email matching ${label} was found in ${config.email} (checked last ${lookbackMinutes} minutes and waited ${Math.round(timeoutMs / 1000)}s).`,
  );
}

async function scanMailboxForReplyThread(
  imap: ImapFlow,
  mailboxPath: string,
  ownEmail: string,
  targetSubj: string,
  ticketId: string,
  preferExternalSender: boolean,
): Promise<MatchedEmailThread | undefined> {
  const lock = await imap.getMailboxLock(mailboxPath);
  try {
    const mailbox = imap.mailbox;
    const exists = mailbox && typeof mailbox === "object" ? mailbox.exists : 0;
    if (exists <= 0) return undefined;

    const startSeq = Math.max(1, exists - 49);
    const range = `${startSeq}:${exists}`;
    type Candidate = {
      seq: number;
      dateMs: number;
      score: number;
      isFromSelf: boolean;
      subject: string;
    };
    const candidates: Candidate[] = [];

    for await (const msg of imap.fetch(range, { envelope: true, internalDate: true })) {
      const envSubject = msg.envelope?.subject ?? "";
      const normSubj = normalizeSubjectForMatch(envSubject);
      const fromAddr = msg.envelope?.from?.[0]?.address?.trim().toLowerCase() ?? "";
      const replyToAddrs = (msg.envelope?.replyTo ?? [])
        .map((a) => a.address?.trim().toLowerCase() ?? "")
        .filter(Boolean);
      const isFromSelf = Boolean(fromAddr && fromAddr === ownEmail);
      if (preferExternalSender && isFromSelf) continue;

      const subjectMatch = Boolean(targetSubj && normSubj.includes(targetSubj));
      const ticketMatch = Boolean(
        ticketId && envelopeMatchesTicketId(ticketId, envSubject, [...replyToAddrs, fromAddr]),
      );

      if (ticketId && targetSubj) {
        if (!ticketMatch && !subjectMatch) continue;
      } else if (ticketId) {
        if (!ticketMatch) continue;
      } else if (targetSubj) {
        if (!subjectMatch) continue;
      } else {
        continue;
      }

      const dateMs = msg.internalDate
        ? new Date(msg.internalDate).getTime()
        : msg.envelope?.date
          ? new Date(msg.envelope.date).getTime()
          : 0;
      const score = (ticketMatch ? 2 : 0) + (subjectMatch ? 1 : 0);
      candidates.push({ seq: msg.seq, dateMs, score, isFromSelf, subject: envSubject });
    }

    candidates.sort((a, b) => (b.score - a.score) || (b.dateMs - a.dateMs));

    for (const candidate of candidates) {
      const full = await imap.fetchOne(String(candidate.seq), { source: true });
      if (!full || !full.source) continue;
      const parsed = await simpleParser(full.source);
      const messageId = parsed.messageId?.trim();
      if (!messageId) continue;
      const replyTo = extractFirstAddress(parsed.replyTo);
      const from = extractFirstAddress(parsed.from);
      const to = extractFirstAddress(parsed.to);
      const references = normalizeReferencesList(parsed.references);
      return {
        messageId,
        references,
        ...(replyTo ? { replyTo } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        subject: parsed.subject?.trim() || candidate.subject,
        isFromSelf: candidate.isFromSelf,
      };
    }
    return undefined;
  } finally {
    lock.release();
  }
}

export async function findPreviousEmailForReplyViaImap(
  config: EmailConnectionConfig,
  params: {
    subject?: string;
    ticketId?: string;
    signal?: AbortSignal;
    progress?: (message: string) => void;
  },
): Promise<MatchedEmailThread> {
  const targetSubj = params.subject ? normalizeSubjectForMatch(params.subject) : "";
  const ticketId = params.ticketId?.trim().replace(/^#/, "") ?? "";
  if (!targetSubj && !ticketId) {
    throw new EmailThreadNotFoundError(
      "Provide SUBJECT or TICKET_ID in Test Data so the worker knows which email thread to reply to.",
    );
  }

  const label = [
    ticketId ? `ticket #${ticketId}` : "",
    params.subject ? `subject "${params.subject}"` : "",
  ].filter(Boolean).join(" / ");

  params.signal?.throwIfAborted();
  params.progress?.(`Looking up previous email thread (${label}) in ${config.email}...`);

  const ownEmail = config.email.trim().toLowerCase();
  const imap = new ImapFlow({
    host: config.imapHost,
    port: config.imapPort,
    secure: config.imapSecure,
    auth: { user: config.email, pass: config.password },
    logger: false,
  });

  try {
    await imap.connect();

    // 1. Prefer the newest external email in INBOX (e.g. Zendesk notification/reply carrying Reply-To: support+id<TICKET>@...)
    const inboxMatch = await scanMailboxForReplyThread(
      imap,
      "INBOX",
      ownEmail,
      targetSubj,
      ticketId,
      true,
    );
    if (inboxMatch) {
      await imap.logout().catch(() => {});
      return inboxMatch;
    }

    // 2. Fallback: look in the Sent mailbox for the customer's own original email on this thread
    const sentCandidates: string[] = [];
    try {
      const mailboxes = await imap.list();
      for (const box of mailboxes) {
        if (box.specialUse === "\\Sent" && box.path && !sentCandidates.includes(box.path)) {
          sentCandidates.push(box.path);
        }
      }
    } catch {
      // ignore list errors and fall back to standard names
    }
    for (const fallbackName of ["[Gmail]/Sent Mail", "Sent", "Sent Items", "Sent Mail"]) {
      if (!sentCandidates.includes(fallbackName)) sentCandidates.push(fallbackName);
    }

    for (const sentPath of sentCandidates) {
      try {
        const sentMatch = await scanMailboxForReplyThread(
          imap,
          sentPath,
          ownEmail,
          targetSubj,
          ticketId,
          false,
        );
        if (sentMatch) {
          await imap.logout().catch(() => {});
          return sentMatch;
        }
      } catch {
        // mailbox name does not exist on this server; try next
      }
    }

    await imap.logout().catch(() => {});
  } catch (err) {
    if (err instanceof EmailThreadNotFoundError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    if (/auth|credentials|login|invalid|application-specific password/i.test(msg)) {
      throw new Error(`IMAP authentication failed for ${config.email}: ${msg}`);
    }
    throw new EmailThreadNotFoundError(
      `Failed to search mailbox ${config.email} for previous email (${label}): ${msg}`,
    );
  } finally {
    try {
      imap.close();
    } catch {
      // ignore
    }
  }

  throw new EmailThreadNotFoundError(
    `Could not find a previous email matching ${label} in ${config.email} (checked INBOX and Sent). Ensure the prior email or Zendesk notification has arrived before replying.`,
  );
}

export async function replyToEmailViaSmtp(
  config: EmailConnectionConfig,
  params: {
    subject?: string;
    ticketId?: string;
    to?: string;
    body: string;
    previousReply?: ReceivedEmailReply;
    allowedRecipientsCsv?: string;
    onSendAttempt?: () => void;
    signal?: AbortSignal;
    progress?: (message: string) => void;
  },
): Promise<SentEmailRecord> {
  const targetSubj = params.subject ? normalizeSubjectForMatch(params.subject) : "";
  const ticketId = params.ticketId?.trim().replace(/^#/, "") ?? "";

  let thread: MatchedEmailThread | undefined;
  const prev = params.previousReply;
  if (prev?.messageId) {
    const prevSubjMatch = !targetSubj || normalizeSubjectForMatch(prev.subject).includes(targetSubj);
    const prevTicketMatch = !ticketId || envelopeMatchesTicketId(ticketId, prev.subject, [prev.replyTo ?? "", prev.from]);
    if (prevSubjMatch && prevTicketMatch) {
      thread = {
        messageId: prev.messageId,
        references: prev.references ?? [],
        ...(prev.replyTo ? { replyTo: prev.replyTo } : {}),
        subject: prev.subject,
        isFromSelf: false,
      };
    }
  }

  if (!thread) {
    thread = await findPreviousEmailForReplyViaImap(config, {
      ...(params.subject ? { subject: params.subject } : {}),
      ...(ticketId ? { ticketId } : {}),
      ...(params.signal ? { signal: params.signal } : {}),
      ...(params.progress ? { progress: params.progress } : {}),
    });
  }

  const recipient = (
    params.to?.trim()
    || (!thread.isFromSelf ? (thread.replyTo || thread.from) : thread.to)
    || ""
  ).trim();

  if (!recipient) {
    throw new EmailThreadNotFoundError(
      `Found previous email "${thread.subject}" (${thread.messageId}), but could not determine a reply recipient address. Provide TO in Test Data.`,
    );
  }

  if (!isEmailRecipientAllowed(recipient, params.allowedRecipientsCsv)) {
    throw new EmailRecipientBlockedError(recipient);
  }

  const replySubject = buildReplySubject(thread.subject || params.subject || "");
  const references = buildReplyReferences(thread.references, thread.messageId);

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
      to: recipient,
      subject: replySubject,
      inReplyTo: thread.messageId,
      references,
      text: params.body,
    });
    return {
      messageId: String(info.messageId ?? ""),
      to: recipient,
      subject: replySubject,
      sentAtMs,
      inReplyTo: thread.messageId,
    };
  } finally {
    transporter.close();
  }
}

export function evaluateEmailReplyAssertion(
  reply: ReceivedEmailReply | undefined,
  assertion: Extract<PlannedAssertion, { type: "emailReply" }>,
  sensitiveValues: readonly string[] = [],
): Observation {
  const safe = (v: string) => safeObservation(v, sensitiveValues);
  if (!reply) {
    const explanation = "No email was captured before this check. Add a 'Wait for email reply' or 'Check recent email' step first.";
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
