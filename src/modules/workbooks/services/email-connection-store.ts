import "server-only";

import { randomUUID } from "node:crypto";
import type { EmailConnectionConfig } from "../../../../apps/worker/src/execution/email";

const EMAIL_SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

export type EmailProviderPreset = "gmail" | "outlook" | "custom";

export interface StoredEmailConnection {
  connectionId: string;
  userId: string;
  provider: EmailProviderPreset;
  config: EmailConnectionConfig;
  expiresAt: number;
}

export interface EmailConnectionSummary {
  connected: true;
  connectionId: string;
  email: string;
  provider: EmailProviderPreset;
  smtpHost: string;
  smtpPort: number;
  imapHost: string;
  imapPort: number;
  expiresAt: number;
}

const EMAIL_STORE_SYMBOL = Symbol.for("qa.workbook.email.connections");

function getEmailStore(): Map<string, StoredEmailConnection> {
  const g = globalThis as Record<symbol, Map<string, StoredEmailConnection> | undefined>;
  let map = g[EMAIL_STORE_SYMBOL];
  if (!map) {
    map = new Map();
    g[EMAIL_STORE_SYMBOL] = map;
  }
  return map;
}

function pruneExpired(): void {
  const now = Date.now();
  for (const [key, entry] of getEmailStore()) {
    if (entry.expiresAt <= now) getEmailStore().delete(key);
  }
}

export function resolveProviderDefaults(provider: EmailProviderPreset): {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
} {
  if (provider === "outlook") {
    return {
      smtpHost: "smtp.office365.com",
      smtpPort: 587,
      smtpSecure: false,
      imapHost: "outlook.office365.com",
      imapPort: 993,
      imapSecure: true,
    };
  }
  return {
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
    smtpSecure: true,
    imapHost: "imap.gmail.com",
    imapPort: 993,
    imapSecure: true,
  };
}

export function saveUserEmailConnection(input: {
  userId: string;
  provider: EmailProviderPreset;
  config: EmailConnectionConfig;
}): EmailConnectionSummary {
  pruneExpired();
  const entry: StoredEmailConnection = {
    connectionId: randomUUID(),
    userId: input.userId,
    provider: input.provider,
    config: input.config,
    expiresAt: Date.now() + EMAIL_SESSION_TTL_MS,
  };
  getEmailStore().set(input.userId, entry);
  return toEmailSummary(entry);
}

export function getUserEmailConnection(userId: string): StoredEmailConnection | null {
  pruneExpired();
  const entry = getEmailStore().get(userId);
  if (!entry || entry.expiresAt <= Date.now()) {
    getEmailStore().delete(userId);
    return null;
  }
  return entry;
}

export function clearUserEmailConnection(userId: string): void {
  getEmailStore().delete(userId);
}

export function toEmailSummary(entry: StoredEmailConnection): EmailConnectionSummary {
  return {
    connected: true,
    connectionId: entry.connectionId,
    email: entry.config.email,
    provider: entry.provider,
    smtpHost: entry.config.smtpHost,
    smtpPort: entry.config.smtpPort,
    imapHost: entry.config.imapHost,
    imapPort: entry.config.imapPort,
    expiresAt: entry.expiresAt,
  };
}
