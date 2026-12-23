"use client";

import { useState } from "react";
import { CheckCircle2, Eye, EyeOff, Loader2, Mail, Unplug } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { SelectField } from "@/shared/components/ui/select-field";

export type EmailProviderPreset = "gmail" | "outlook" | "custom";

export interface ConnectedEmailAccount {
  connectionId: string;
  email: string;
  provider: EmailProviderPreset;
  smtpHost: string;
  smtpPort: number;
  imapHost: string;
  imapPort: number;
  expiresAt: number;
}

interface EmailConnectorProps {
  idPrefix?: string;
  emailAccount: ConnectedEmailAccount | null;
  disabled?: boolean;
  onConnectionChange: (next: ConnectedEmailAccount | null) => void;
}

export function EmailConnector({
  idPrefix = "email-conn",
  emailAccount,
  disabled = false,
  onConnectionChange,
}: EmailConnectorProps) {
  const [provider, setProvider] = useState<EmailProviderPreset>("gmail");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [smtpHost, setSmtpHost] = useState("smtp.gmail.com");
  const [smtpPort, setSmtpPort] = useState("465");
  const [imapHost, setImapHost] = useState("imap.gmail.com");
  const [imapPort, setImapPort] = useState("993");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function handleProviderChange(next: string) {
    const preset = (next === "outlook" || next === "custom" ? next : "gmail") as EmailProviderPreset;
    setProvider(preset);
    if (preset === "gmail") {
      setSmtpHost("smtp.gmail.com");
      setSmtpPort("465");
      setImapHost("imap.gmail.com");
      setImapPort("993");
    } else if (preset === "outlook") {
      setSmtpHost("smtp.office365.com");
      setSmtpPort("587");
      setImapHost("outlook.office365.com");
      setImapPort("993");
    }
  }

  async function handleConnect() {
    setError("");
    if (!email.trim() || !password.trim()) {
      setError("Enter both your test email address and App Password.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/email-connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          email: email.trim(),
          password: password.trim(),
          ...(provider === "custom"
            ? {
                smtpHost: smtpHost.trim(),
                smtpPort: Number(smtpPort),
                imapHost: imapHost.trim(),
                imapPort: Number(imapPort),
              }
            : {}),
        }),
      });
      const data = (await response.json()) as {
        connected?: boolean;
        error?: string;
        connectionId?: string;
        email?: string;
        provider?: EmailProviderPreset;
        smtpHost?: string;
        smtpPort?: number;
        imapHost?: string;
        imapPort?: number;
        expiresAt?: number;
      };
      if (!response.ok || !data.connected || !data.email || !data.connectionId) {
        setError(data.error || "Unable to verify SMTP/IMAP email connection.");
        return;
      }
      setPassword("");
      onConnectionChange({
        connectionId: data.connectionId,
        email: data.email,
        provider: data.provider ?? provider,
        smtpHost: data.smtpHost ?? smtpHost,
        smtpPort: data.smtpPort ?? Number(smtpPort),
        imapHost: data.imapHost ?? imapHost,
        imapPort: data.imapPort ?? Number(imapPort),
        expiresAt: data.expiresAt ?? Date.now() + 4 * 60 * 60 * 1000,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to connect email.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    setBusy(true);
    setError("");
    try {
      await fetch("/api/email-connection", { method: "DELETE" });
      onConnectionChange(null);
    } finally {
      setBusy(false);
    }
  }

  if (emailAccount) {
    return (
      <div className="space-y-2.5 rounded-lg border border-[var(--status-pass-border)] bg-[var(--status-pass-bg)]/45 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--status-pass-fg)]" aria-hidden="true" />
            <div className="min-w-0">
              <p className="truncate font-semibold text-[var(--text-primary)]">
                {emailAccount.email}
              </p>
              <p className="truncate text-[11px] text-[var(--text-secondary)]">
                SMTP: {emailAccount.smtpHost}:{emailAccount.smtpPort} · IMAP: {emailAccount.imapHost}:{emailAccount.imapPort}
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || busy}
            onClick={() => void handleDisconnect()}
          >
            <Unplug className="h-3.5 w-3.5" aria-hidden="true" />
            Disconnect
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-provider`} className="text-xs">
            Email Provider
          </Label>
          <SelectField
            id={`${idPrefix}-provider`}
            aria-label="Email provider"
            value={provider}
            disabled={disabled || busy}
            onValueChange={handleProviderChange}
            options={[
              { value: "gmail", label: "Gmail (App Password)" },
              { value: "outlook", label: "Outlook / Microsoft 365" },
              { value: "custom", label: "Custom SMTP & IMAP" },
            ]}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-email`} className="text-xs">
            Test Email Address
          </Label>
          <Input
            id={`${idPrefix}-email`}
            type="email"
            placeholder="qa.tester@gmail.com"
            value={email}
            disabled={disabled || busy}
            onChange={(e) => setEmail(e.target.value)}
            className="h-9 text-xs"
          />
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-password`} className="text-xs">
          {provider === "gmail" ? "Gmail App Password (16 characters)" : "App Password / Mailbox Password"}
        </Label>
        <div className="relative">
          <Input
            id={`${idPrefix}-password`}
            type={showPassword ? "text" : "password"}
            placeholder={provider === "gmail" ? "xxxx xxxx xxxx xxxx" : "Enter mailbox password"}
            value={password}
            disabled={disabled || busy}
            onChange={(e) => setPassword(e.target.value)}
            className="h-9 pr-9 text-xs"
          />
          <button
            type="button"
            tabIndex={-1}
            aria-label={showPassword ? "Hide password" : "Show password"}
            onClick={() => setShowPassword((prev) => !prev)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
        </div>
        {provider === "gmail" && (
          <p className="text-[11px] text-[var(--text-muted)]">
            Use a Google App Password (Google Account → Security → 2-Step Verification → App passwords). Stored in memory only for this session.
          </p>
        )}
      </div>

      {provider === "custom" && (
        <div className="grid gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-smtp-host`} className="text-xs">SMTP Host</Label>
            <Input
              id={`${idPrefix}-smtp-host`}
              value={smtpHost}
              disabled={disabled || busy}
              onChange={(e) => setSmtpHost(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-smtp-port`} className="text-xs">SMTP Port</Label>
            <Input
              id={`${idPrefix}-smtp-port`}
              type="number"
              value={smtpPort}
              disabled={disabled || busy}
              onChange={(e) => setSmtpPort(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-imap-host`} className="text-xs">IMAP Host</Label>
            <Input
              id={`${idPrefix}-imap-host`}
              value={imapHost}
              disabled={disabled || busy}
              onChange={(e) => setImapHost(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-imap-port`} className="text-xs">IMAP Port</Label>
            <Input
              id={`${idPrefix}-imap-port`}
              type="number"
              value={imapPort}
              disabled={disabled || busy}
              onChange={(e) => setImapPort(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-[var(--status-fail-fg)]">
          {error}
        </p>
      )}

      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          disabled={disabled || busy}
          onClick={() => void handleConnect()}
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Mail className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {busy ? "Verifying SMTP & IMAP…" : "Test & Connect Email"}
        </Button>
      </div>
    </div>
  );
}
