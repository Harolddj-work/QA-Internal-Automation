"use client";

import * as React from "react";
import { SelectField } from "@/shared/components/ui/select-field";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  LoaderCircle,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
  XCircle,
} from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import {
  resolveZendeskConnectionBadge,
  type ZendeskSessionVerificationState,
} from "@/modules/workbooks/services/zendesk-session-core";

export interface SignedInZendeskAccount {
  signedIn: true;
  identityKey?: string;
  subdomain: string;
  accountName: string | null;
  accountEmail: string | null;
  role: string | null;
  signedInAt: string;
  expiresAt: string;
  lastVerifiedAt?: string | null;
  verificationState?: Exclude<ZendeskSessionVerificationState, "verifying" | "disconnected">;
}

export interface ZendeskAccountConnectorProps {
  idPrefix: string;
  detectedSubdomain: string | null;
  accountSession: SignedInZendeskAccount | null;
  identityKey?: string;
  disabled?: boolean;
  lockSite?: boolean;
  transferAgent?: boolean;
  onSessionChange: (session: SignedInZendeskAccount | null) => void;
}

interface AccountEntry {
  alias: string;
  subdomain: string;
  accountName: string | null;
  accountEmail: string | null;
  role: string | null;
  signedIn: boolean;
  signedInAt: string | null;
  expiresAt: string | null;
  lastVerifiedAt: string | null;
  verificationState: Exclude<ZendeskSessionVerificationState, "verifying">;
  notice?: string | null;
}

const ALIAS_PATTERN = /^[a-z][a-z0-9_-]{0,47}$/i;

function normalizeAlias(raw?: string | null): string {
  const cleaned = raw?.trim().toLowerCase() ?? "";
  return cleaned || "default";
}

function cleanSubdomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, "")
    .split("/")[0]!
    .replace(/\.zendesk\.com$/i, "")
    .trim();
}

function formatVerifiedTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function toEntry(session: SignedInZendeskAccount): AccountEntry {
  const alias = normalizeAlias(session.identityKey);
  return {
    alias,
    subdomain: session.subdomain,
    accountName: session.accountName,
    accountEmail: session.accountEmail,
    role: session.role,
    signedIn: true,
    signedInAt: session.signedInAt,
    expiresAt: session.expiresAt,
    lastVerifiedAt: session.lastVerifiedAt ?? null,
    verificationState: session.verificationState ?? (session.lastVerifiedAt ? "verified" : "saved"),
    notice: null,
  };
}

function sortEntries(entries: AccountEntry[]): AccountEntry[] {
  return [...entries].sort((a, b) => {
    if (a.alias === "admin" && b.alias !== "admin") return -1;
    if (b.alias === "admin" && a.alias !== "admin") return 1;
    return a.alias.localeCompare(b.alias);
  });
}

const accountRoles = [
  { value: "admin", label: "Admin" },
  { value: "team_lead", label: "Team Lead" },
  { value: "customer", label: "Customer" },
  { value: "agent", label: "Agent" },
];
export function ZendeskAccountConnector({
  idPrefix,
  detectedSubdomain,
  accountSession,
  identityKey,
  disabled = false,
  lockSite = false,
  transferAgent = false,
  onSessionChange,
}: ZendeskAccountConnectorProps) {
  const sessionApiBase = transferAgent ? "/api/zendesk-session?agent=transfer" : "/api/zendesk-session";
  const [accounts, setAccounts] = React.useState<AccountEntry[]>(() => accountSession ? [toEntry(accountSession)] : []);
  const [subdomainInput, setSubdomainInput] = React.useState(detectedSubdomain ?? "");
  );
  const [hasLoadedList, setHasLoadedList] = React.useState(false);
  const [isLoadingList, setIsLoadingList] = React.useState(true);
  const [showAddForm, setShowAddForm] = React.useState(false);
  const [newAliasInput, setNewAliasInput] = React.useState(accountRoles.find(role => role.value === identityKey)?.value ?? "admin");
  const [subdomainInput, setSubdomainInput] = React.useState(detectedSubdomain ?? "");
  const [hasTypedSubdomain, setHasTypedSubdomain] = React.useState(false);
  const [allowReplace, setAllowReplace] = React.useState(false);
  const [isAdding, setIsAdding] = React.useState(false);
  const [busyAlias, setBusyAlias] = React.useState<Record<string, "verifying" | "signingOut" | "removing" | "reconnecting">>({});
  const [error, setError] = React.useState<string | null>(null);

  const displayedAccounts = React.useMemo(() => {
    if (!hasLoadedList && accountSession && !accounts.some((a) => a.alias === normalizeAlias(accountSession.identityKey))) {
      return sortEntries([...accounts, toEntry(accountSession)]);
    }
    return accounts;
  }, [accounts, accountSession, hasLoadedList]);

  const effectiveSubdomain = hasTypedSubdomain
    ? subdomainInput
    : (detectedSubdomain ?? displayedAccounts[0]?.subdomain ?? subdomainInput);

  // Load all saved Zendesk identities for the authenticated user on mount
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/zendesk-session?list=1", { cache: "no-store" });
        const payload = (await res.json().catch(() => null)) as
          | { accounts?: SignedInZendeskAccount[] }
          | null;
        if (cancelled) return;
        if (res.ok && Array.isArray(payload?.accounts)) {
          const loaded = sortEntries(payload.accounts.map(toEntry));
          setAccounts(loaded);
          setHasLoadedList(true);
          const defaultAcc = payload.accounts.find(a => a.identityKey === "admin") ?? payload.accounts.find((a) => normalizeAlias(a.identityKey) === "default") ?? null;
          if (defaultAcc) {
            onSessionChange(defaultAcc);
          }
          if (loaded.length === 0) {
            setShowAddForm(true);
          }
        }
      } catch {
        // Keep initial prop state on transient list fetch failure
      } finally {
        if (!cancelled) setIsLoadingList(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const existingAliasSet = React.useMemo(
    () => new Set(displayedAccounts.filter((a) => a.signedIn).map((a) => a.alias)),
    [displayedAccounts],
  );

  const normalizedNewAlias = normalizeAlias(newAliasInput);
  const isDuplicateAlias = existingAliasSet.has(normalizedNewAlias);

  const openAddForm = () => {
    setError(null);
    setAllowReplace(false);
    setNewAliasInput("admin");
    setShowAddForm(true);
  };

  const handleAddAccount = async () => {
    const cleanedSite = cleanSubdomain(effectiveSubdomain);
    if (!cleanedSite) {
      setError("Enter your Zendesk site name (for example: con-blinkcx1).");
      return;
    }
    if (!ALIAS_PATTERN.test(normalizedNewAlias)) {
      setError("Identity alias must start with a letter and use letters, digits, hyphens, or underscores.");
      return;
    }
    if (isDuplicateAlias && !allowReplace) {
      setError(
        `Role "${normalizedNewAlias}" is already connected. Choose another role or confirm replacing the existing connection.`,
      );
      return;
    }

    setError(null);
    setIsAdding(true);
    try {
      const response = await fetch(sessionApiBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subdomain: cleaned, ...(transferAgent ? { agent: "transfer" } : {}), ...(normalizedNewAlias !== "default" ? { identityKey: normalizedNewAlias } : {}), ...(allowReplace ? { replace: true } : {}) }),
      });
      const payload = (await response.json().catch(() => null)) as
        | SignedInZendeskAccount
        | { error?: string; code?: string }
        | null;

      if (!response.ok || !payload || !("signedIn" in payload) || !payload.signedIn) {
        const message =
          payload && "error" in payload && typeof payload.error === "string"
            ? payload.error
            : "Unable to complete Zendesk sign-in.";
        setError(message);
        return;
      }

      const entry = toEntry(payload);
      setAccounts((prev) => sortEntries([...prev.filter((a) => a.alias !== entry.alias), entry]));
      if (entry.alias === "admin" || (entry.alias === "default" && !existingAliasSet.has("admin"))) {
        onSessionChange(payload);
      }
      setAllowReplace(false);
      setShowAddForm(false);
    } catch {
      setError("Could not connect to the sign-in service. Please try again.");
    } finally {
      setIsAdding(false);
    }
  };

  const handleVerifyAccount = async (entry: AccountEntry) => {
    if (busyAlias[entry.alias]) return;
    setBusyAlias((prev) => ({ ...prev, [entry.alias]: "verifying" }));
    setError(null);
    try {
      const query = new URLSearchParams({ verify: "1", subdomain: entry.subdomain, ...(transferAgent ? { agent: "transfer" } : {}) });
      query.set("identityKey", entry.alias);
      const response = await fetch(`/api/zendesk-session?${query.toString()}`, {
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => null)) as
        | (SignedInZendeskAccount & { verificationOutcome?: string; verificationMessage?: string })
        | { signedIn?: false; verificationState?: string; reason?: string }
        | null;

      if (!response.ok || !payload) {
        setAccounts((prev) =>
          prev.map((a) =>
            a.alias === entry.alias
              ? { ...a, notice: "Unable to verify session right now. Saved session preserved." }
              : a,
          ),
        );
        return;
      }

      if ("signedIn" in payload && payload.signedIn) {
        const updated: AccountEntry = {
          ...toEntry({
            ...payload,
            identityKey: entry.alias,
          }),
          notice: payload.verificationMessage ?? null,
        };
        setAccounts((prev) => prev.map((a) => (a.alias === entry.alias ? updated : a)));
        if (entry.alias === "admin" || (entry.alias === "default" && !existingAliasSet.has("admin"))) {
          onSessionChange(payload);
        }
        return;
      }

      setAccounts((prev) =>
        prev.map((a) =>
          a.alias === entry.alias
            ? {
                ...a,
                signedIn: false,
                verificationState: "expired",
                notice:
                  (payload && "reason" in payload && payload.reason)
                  || "Session expired or invalid. Reconnect this account before running test cases.",
              }
            : a,
        ),
      );
      if (entry.alias === "admin" || (entry.alias === "default" && !existingAliasSet.has("admin"))) {
        onSessionChange(null);
      }
    } catch {
      setAccounts((prev) =>
        prev.map((a) =>
          a.alias === entry.alias
            ? { ...a, notice: "Network error while verifying session. Saved session preserved." }
            : a,
        ),
      );
    } finally {
      setBusyAlias((prev) => {
        const next = { ...prev };
        delete next[entry.alias];
        return next;
      });
    }
  };

  const handleReconnectAccount = async (entry: AccountEntry) => {
    if (busyAlias[entry.alias]) return;
    setBusyAlias((prev) => ({ ...prev, [entry.alias]: "reconnecting" }));
    setError(null);
    try {
      if (transferAgent) {
        await fetch(sessionApiBase, { method: "DELETE" });
        onSessionChange(null);
      } else {
        const response = await fetch("/api/zendesk-session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subdomain: entry.subdomain, identityKey: entry.alias, replace: true }) });
        const payload = await response.json().catch(() => null) as SignedInZendeskAccount | { error?: string } | null;
        if (!response.ok || !payload || !("signedIn" in payload) || !payload.signedIn) {
          const msg = payload && "error" in payload && typeof payload.error === "string" ? payload.error : "Unable to reconnect Zendesk account.";
          setAccounts(prev => prev.map(account => account.alias === entry.alias ? { ...account, notice: msg } : account));
          return;
        }
        const updated = toEntry(payload);
        setAccounts(prev => prev.map(account => account.alias === entry.alias ? updated : account));
        if (entry.alias === "admin" || (entry.alias === "default" && !existingAliasSet.has("admin"))) onSessionChange(payload);
      }
    } catch {
      setAccounts((prev) =>
        prev.map((a) =>
          a.alias === entry.alias
            ? { ...a, notice: "Could not reach sign-in service. Try again." }
            : a,
        ),
      );
    } finally {
      setBusyAlias((prev) => {
        const next = { ...prev };
        delete next[entry.alias];
        return next;
      });
    }
  };

  const handleSignOutAccount = async (entry: AccountEntry) => {
    if (busyAlias[entry.alias]) return;
    setBusyAlias((prev) => ({ ...prev, [entry.alias]: "signingOut" }));
    setError(null);
    try {
      const delQuery = `?identityKey=${encodeURIComponent(entry.alias)}`;
      await fetch(`/api/zendesk-session${delQuery}`, { method: "DELETE" });
      setAccounts((prev) =>
        prev.map((a) =>
          a.alias === entry.alias
            ? {
                ...a,
                signedIn: false,
                verificationState: "disconnected",
                lastVerifiedAt: null,
                notice: "Signed out. Click Reconnect to sign in again or Remove to delete this entry.",
              }
            : a,
        ),
      );
      if (entry.alias === "admin" || (entry.alias === "default" && !existingAliasSet.has("admin"))) {
        onSessionChange(null);
      }
    } catch {
      setError(`Unable to sign out identity "${entry.alias}".`);
    } finally {
      setBusyAlias((prev) => {
        const next = { ...prev };
        delete next[entry.alias];
        return next;
      });
    }
  };

  const handleRemoveAccount = async (entry: AccountEntry) => {
    if (busyAlias[entry.alias]) return;
    setBusyAlias((prev) => ({ ...prev, [entry.alias]: "removing" }));
    setError(null);
    try {
      const delQuery = `?identityKey=${encodeURIComponent(entry.alias)}`;
      await fetch(`/api/zendesk-session${delQuery}`, { method: "DELETE" });
      setAccounts((prev) => {
        const next = prev.filter((a) => a.alias !== entry.alias);
        if (next.length === 0) setShowAddForm(true);
        return next;
      });
      if (entry.alias === "admin" || (entry.alias === "default" && !existingAliasSet.has("admin"))) {
        onSessionChange(null);
      }
    } catch {
      setError(`Unable to remove identity "${entry.alias}".`);
    } finally {
      setBusyAlias((prev) => {
        const next = { ...prev };
        delete next[entry.alias];
        return next;
      });
    }
  };

  const connectedCount = displayedAccounts.filter((a) => a.signedIn).length;

  return (
    <div className="space-y-3" data-testid="zendesk-multi-account-manager">
      {/* Header bar with saved account count and dedicated Add Zendesk Account button */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            {isLoadingList
              ? "Loading saved Zendesk accounts..."
              : connectedCount === 0
                ? "No Zendesk accounts connected"
                : `${connectedCount} Zendesk ${connectedCount === 1 ? "account" : "accounts"} connected`}
          </span>
          {!isLoadingList && displayedAccounts.length > connectedCount && (
            <Badge variant="muted" className="text-[10px]">
              {displayedAccounts.length - connectedCount} signed out
            </Badge>
          )}
        </div>
        <Button
          type="button"
          variant={showAddForm ? "outline" : "default"}
          size="sm"
          disabled={disabled || isAdding}
          onClick={() => (showAddForm ? setShowAddForm(false) : openAddForm())}
          data-testid="add-zendesk-account-btn"
        >
          {showAddForm ? (
            <>
              <X className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Close
            </>
          ) : (
            <>
              <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {transferAgent ? "Sign in Agent B (Transfer Only)" : "Add Zendesk Account"}
            </>
          )}
        </Button>
      </div>

      {/* Simultaneous list of all saved Zendesk identities */}
      {displayedAccounts.length > 0 && (
        <div className="space-y-2" data-testid="zendesk-accounts-list">
          {displayedAccounts.map((entry) => {
            const busy = busyAlias[entry.alias];
            const isVerifying = busy === "verifying";
            const isSigningOut = busy === "signingOut";
            const isRemoving = busy === "removing";
            const isReconnecting = busy === "reconnecting";
            const effectiveState: ZendeskSessionVerificationState = isVerifying
              ? "verifying"
              : entry.verificationState;
            const badge = resolveZendeskConnectionBadge(effectiveState);
            const badgeVariant =
              badge.tone === "emerald"
                ? "emerald"
                : badge.tone === "amber"
                  ? "gold"
                  : "muted";
            const badgeClassName =
              badge.tone === "destructive"
                ? "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]"
                : undefined;
            const verifiedLabel = formatVerifiedTime(entry.lastVerifiedAt);
            const displayName = entry.accountName || entry.accountEmail || "Zendesk account";

            return (
              <div
                key={entry.alias}
                data-testid={`zendesk-account-card-${entry.alias}`}
                className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/50 p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {effectiveState === "verified" ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" aria-hidden="true" />
                      ) : effectiveState === "unavailable" ? (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
                      ) : effectiveState === "expired" || effectiveState === "disconnected" ? (
                        <XCircle className="h-4 w-4 shrink-0 text-[var(--status-fail-fg)]" aria-hidden="true" />
                      ) : (
                        <UserCheck className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                      )}
                      <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                        {displayName}
                      </span>
                      <Badge variant="default" className="font-mono text-[10px]">
                        {accountRoles.find(role => role.value === entry.alias)?.label ?? (entry.alias === "default" && existingAliasSet.has("admin") ? "Legacy default" : entry.alias)}
                      </Badge>
                      {entry.alias === "admin" && <Badge variant="muted">Default</Badge>}
                      {entry.role && (
                        <Badge variant="muted" className="text-[10px] capitalize">
                          Zendesk · {entry.role}
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--text-muted)]">
                      {entry.accountEmail && (
                        <span className="truncate">{entry.accountEmail}</span>
                      )}
                      <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                        {entry.subdomain}.zendesk.com
                      </span>
                    </div>
                  </div>

                  <Badge variant={badgeVariant} className={badgeClassName}>
                    {isVerifying && (
                      <LoaderCircle className="mr-1 h-3 w-3 animate-spin" aria-hidden="true" />
                    )}
                    {badge.label}
                    {verifiedLabel && effectiveState === "verified" ? ` · ${verifiedLabel}` : ""}
                  </Badge>
                </div>

                {entry.notice && (
                  <p className="text-xs text-[var(--text-muted)]">{entry.notice}</p>
                )}

                <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                  {entry.signedIn ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={disabled || Boolean(busy)}
                        onClick={() => void handleVerifyAccount(entry)}
                        data-testid={`verify-account-${entry.alias}`}
                      >
                        {isVerifying ? (
                          <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Verify
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={disabled || Boolean(busy)}
                        onClick={() => void handleSignOutAccount(entry)}
                        data-testid={`signout-account-${entry.alias}`}
                      >
                        {isSigningOut ? (
                          <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <LogOut className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Sign out
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      disabled={disabled || Boolean(busy)}
                      onClick={() => void handleReconnectAccount(entry)}
                      data-testid={`reconnect-account-${entry.alias}`}
                    >
                      {isReconnecting ? (
                        <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <ExternalLink className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      Reconnect
                    </Button>
                  )}

                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled || Boolean(busy)}
                    onClick={() => void handleRemoveAccount(entry)}
                    className="text-[var(--text-muted)] hover:text-[var(--status-fail-fg)]"
                    data-testid={`remove-account-${entry.alias}`}
                  >
                    {isRemoving ? (
                      <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Remove
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Dedicated Add Zendesk Account form */}
      {showAddForm && (
        <div
          data-testid="add-zendesk-account-form"
          className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-primary)]">
              Add Zendesk Account
            </span>
            <span className="text-[11px] text-[var(--text-muted)]">
              Encrypted session · SSO &amp; MFA supported
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-zd-account-alias`} className="text-xs">
                Role
              </Label>
              <SelectField
                id={`${idPrefix}-zd-account-alias`}
                options={accountRoles}
                value={newAliasInput}
                disabled={disabled || isAdding}
                className="w-full"
                onValueChange={(value) => {
                  setNewAliasInput(value);
                  setAllowReplace(false);
                  setError(null);
                }}
              />
              <p className="text-[11px] text-[var(--text-muted)]">
                Admin is the default account. Selecting a role does not change Zendesk permissions.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-zd-account-site`} className="text-xs">
                Zendesk site
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id={`${idPrefix}-zd-account-site`}
                  value={effectiveSubdomain}
                  disabled={disabled || isAdding || lockSite}
                  readOnly={lockSite}
                  placeholder="con-blinkcx1"
                  onChange={(e) => {
                    setSubdomainInput(e.target.value);
                    setHasTypedSubdomain(true);
                    setError(null);
                  }}
                />
                <span className="shrink-0 text-xs text-[var(--text-muted)]">
                  .zendesk.com
                </span>
              </div>
            </div>
          </div>

          {isDuplicateAlias && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-[var(--text-primary)]">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={allowReplace}
                  onChange={(e) => {
                    setAllowReplace(e.target.checked);
                    setError(null);
                  }}
                  className="h-3.5 w-3.5 accent-amber-500"
                />
                <span>
                  Role <code className="font-mono">{normalizedNewAlias}</code> already exists — explicitly replace it
                </span>
              </label>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
              Credentials stay in Zendesk; only the encrypted session is saved.
            </span>

            <Button
              type="button"
              size="sm"
              disabled={disabled || isAdding || (isDuplicateAlias && !allowReplace)}
              onClick={() => void handleAddAccount()}
              data-testid="submit-add-zendesk-account-btn"
            >
              {isAdding ? (
                <>
                  <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Waiting for Zendesk sign-in...
                </>
              ) : (
                <>
                  <ExternalLink className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {isDuplicateAlias && allowReplace ? `Replace "${normalizedNewAlias}"` : "Sign in to Zendesk"}
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      {error && (
        <Alert variant="destructive">
          <XCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
