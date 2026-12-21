"use client";

import * as React from "react";
import {
  Check,
  ChevronDown,
  Copy,
  HelpCircle,
  KeyRound,
  LoaderCircle,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { ProtectedKeyInput } from "@/modules/workbooks/components/protected-key-input";
import { OAuthMemberPicker } from "@/modules/oauth-library/components/oauth-member-picker";
import {
  buildPrefilledOAuthDraft,
  DEFAULT_ZENDESK_OAUTH_SCOPES,
  type OAuthLibraryConfig,
  type OAuthLibraryPerson,
  type OAuthSecretAction,
} from "@/modules/oauth-library/services/oauth-library-core";
import {
  createOAuthLibraryConfig,
  updateOAuthLibraryConfig,
} from "@/modules/oauth-library/services/oauth-library-client";

export interface OAuthConfigDialogProps {
  open: boolean;
  mode: "create" | "edit";
  initialConfig?: OAuthLibraryConfig | null;
  prefillSubdomain?: string | null;
  onOpenChange: (open: boolean) => void;
  onSaved: (config: OAuthLibraryConfig) => void;
}

interface OAuthConfigFormProps {
  mode: "create" | "edit";
  initialConfig: OAuthLibraryConfig | null;
  prefillSubdomain: string | null;
  onClose: () => void;
  onSaved: (config: OAuthLibraryConfig) => void;
  onSavingChange: (saving: boolean) => void;
}

function OAuthConfigForm({
  mode,
  initialConfig,
  prefillSubdomain,
  onClose,
  onSaved,
  onSavingChange,
}: OAuthConfigFormProps) {
  const idPrefix = React.useId();
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const prefilled = React.useMemo(
    () => buildPrefilledOAuthDraft(prefillSubdomain, origin),
    [prefillSubdomain, origin],
  );

  const [name, setName] = React.useState(
    mode === "edit" && initialConfig ? initialConfig.name : prefilled.name,
  );
  const [subdomain, setSubdomain] = React.useState(
    mode === "edit" && initialConfig ? initialConfig.subdomain : prefilled.subdomain,
  );
  const [brandSubdomainsText, setBrandSubdomainsText] = React.useState(
    mode === "edit" && initialConfig
      ? initialConfig.brandSubdomains.join(", ")
      : prefilled.brandSubdomainsText,
  );
  const [clientId, setClientId] = React.useState(
    mode === "edit" && initialConfig ? initialConfig.clientId : "",
  );
  const [clientSecret, setClientSecret] = React.useState("");
  const [secretAction, setSecretAction] = React.useState<OAuthSecretAction>("keep");
  const [scopes, setScopes] = React.useState(
    mode === "edit" && initialConfig
      ? initialConfig.scopes || DEFAULT_ZENDESK_OAUTH_SCOPES
      : prefilled.scopes,
  );
  const [redirectUri, setRedirectUri] = React.useState(
    mode === "edit" && initialConfig
      ? initialConfig.redirectUri || (origin ? `${origin}/api/oauth/zendesk/callback` : "")
      : prefilled.redirectUri,
  );
  const [members, setMembers] = React.useState<OAuthLibraryPerson[]>(
    mode === "edit" && initialConfig ? initialConfig.members : [],
  );
  const [showGuide, setShowGuide] = React.useState(false);
  const [showMoreOptions, setShowMoreOptions] = React.useState(
    mode === "edit" && Boolean(initialConfig?.brandSubdomains.length),
  );
  const [copiedCallback, setCopiedCallback] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleCopyCallbackUrl = async () => {
    if (!redirectUri.trim()) return;
    try {
      await navigator.clipboard.writeText(redirectUri.trim());
      setCopiedCallback(true);
      window.setTimeout(() => setCopiedCallback(false), 2000);
    } catch {
      // Ignore clipboard failures in restricted environments.
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;

    setIsSaving(true);
    onSavingChange(true);
    setError(null);
    try {
      if (mode === "edit" && initialConfig) {
        const updated = await updateOAuthLibraryConfig(initialConfig.id, {
          name,
          subdomain,
          brandSubdomains: brandSubdomainsText,
          clientId,
          scopes,
          redirectUri: redirectUri.trim() || null,
          secretAction,
          ...(secretAction === "replace" ? { clientSecret } : {}),
        });
        onSaved(updated);
        onClose();
      } else {
        const created = await createOAuthLibraryConfig({
          name,
          provider: "zendesk",
          subdomain,
          brandSubdomains: brandSubdomainsText,
          clientId,
          clientSecret: clientSecret.trim() || null,
          scopes,
          redirectUri: redirectUri.trim() || null,
          memberEmails: members.map((member) => member.email),
        });
        onSaved(created);
        onClose();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to save your Zendesk connection.",
      );
    } finally {
      setIsSaving(false);
      onSavingChange(false);
    }
  };

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
      {error ? (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      ) : null}

      {/* Quick plain-English helper */}
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 px-3 py-2 text-xs">
        <button
          type="button"
          onClick={() => setShowGuide((prev) => !prev)}
          className="flex w-full items-center justify-between gap-2 text-left font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <span className="flex items-center gap-1.5">
            <HelpCircle className="h-3.5 w-3.5 text-[var(--gold-primary)]" aria-hidden="true" />
            Where do I find these details in Zendesk?
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform ${showGuide ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </button>
        {showGuide ? (
          <ol className="mt-2 list-decimal space-y-1 pl-4 text-[var(--text-secondary)]">
            <li>
              Open <strong className="text-[var(--text-primary)]">Zendesk Admin Center</strong> →{" "}
              <strong className="text-[var(--text-primary)]">Apps and integrations</strong> →{" "}
              <strong className="text-[var(--text-primary)]">OAuth clients</strong>.
            </li>
            <li>
              Copy your app&apos;s <strong className="text-[var(--text-primary)]">Unique Identifier</strong>{" "}
              into <em>Client ID</em> and paste its secret into <em>Client Secret</em>.
            </li>
            <li>
              Make sure the <em>Callback URL</em> under <strong>More options</strong> below is added
              to your Zendesk app&apos;s Redirect URLs list.
            </li>
          </ol>
        ) : null}
      </div>

      {/* Step 1: Basic Details */}
      <div className="space-y-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
          1. Zendesk Account
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-name`}>Connection Name *</Label>
            <Input
              id={`${idPrefix}-name`}
              required
              maxLength={120}
              placeholder="e.g. Blink CX Support"
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={isSaving}
            />
            <p className="text-[11px] text-[var(--text-muted)]">
              A friendly label to help you recognize this connection.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-subdomain`}>Zendesk Site *</Label>
            <div className="flex items-center">
              <Input
                id={`${idPrefix}-subdomain`}
                required
                maxLength={63}
                placeholder="con-blinkcx1"
                value={subdomain}
                onChange={(event) => setSubdomain(event.target.value)}
                disabled={isSaving}
                className="rounded-r-none font-mono text-sm"
              />
              <span className="inline-flex h-9 items-center rounded-r-md border border-l-0 border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-xs text-[var(--text-muted)]">
                .zendesk.com
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Your main Zendesk web address.
            </p>
          </div>
        </div>
      </div>

      {/* Step 2: App Credentials */}
      <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
          2. Zendesk OAuth Credentials
        </p>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-client-id`}>Client ID *</Label>
          <Input
            id={`${idPrefix}-client-id`}
            required
            maxLength={200}
            placeholder="e.g. autoqa_test_api"
            value={clientId}
            onChange={(event) => setClientId(event.target.value)}
            disabled={isSaving}
            autoComplete="off"
            className="font-mono text-sm"
          />
          <p className="text-[11px] text-[var(--text-muted)]">
            Listed as &ldquo;Unique Identifier&rdquo; in your Zendesk OAuth client settings.
          </p>
        </div>

        <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor={`${idPrefix}-secret`} className="flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-[var(--gold-primary)]" aria-hidden="true" />
              Client Secret
            </Label>
            <Badge variant="muted" className="text-[11px]">
              Hidden &amp; Protected
            </Badge>
          </div>

          {mode === "edit" && initialConfig ? (
            <div className="space-y-2.5">
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2 text-xs select-none"
                onCopy={(event) => event.preventDefault()}
                onCut={(event) => event.preventDefault()}
                onContextMenu={(event) => event.preventDefault()}
                draggable={false}
              >
                <span className="text-[var(--text-secondary)]">
                  {secretAction === "clear" ? (
                    "Secret will be removed when you save."
                  ) : initialConfig.hasClientSecret ? (
                    <>
                      Saved &amp; hidden:{" "}
                      <span className="font-mono text-[var(--text-primary)]">
                        {initialConfig.secretMaskedPreview || "••••••••••••"}
                      </span>
                    </>
                  ) : (
                    "No secret saved (optional)."
                  )}
                </span>
                <div className="flex items-center gap-1.5">
                  {secretAction !== "replace" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isSaving}
                      onClick={() => setSecretAction("replace")}
                    >
                      {initialConfig.hasClientSecret ? "Change secret" : "Add secret"}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isSaving}
                      onClick={() => {
                        setSecretAction("keep");
                        setClientSecret("");
                      }}
                    >
                      Keep current
                    </Button>
                  )}
                  {initialConfig.hasClientSecret && secretAction !== "clear" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isSaving}
                      onClick={() => {
                        setSecretAction("clear");
                        setClientSecret("");
                      }}
                    >
                      Remove
                    </Button>
                  ) : null}
                </div>
              </div>

              {secretAction === "replace" ? (
                <ProtectedKeyInput
                  id={`${idPrefix}-secret`}
                  value={clientSecret}
                  onChange={setClientSecret}
                  disabled={isSaving}
                  placeholder="Paste your new Client Secret"
                  helperText="Only the first 5 characters stay visible while entering. Once saved, it cannot be viewed or copied."
                />
              ) : null}
            </div>
          ) : (
            <ProtectedKeyInput
              id={`${idPrefix}-secret`}
              value={clientSecret}
              onChange={setClientSecret}
              disabled={isSaving}
              placeholder="Paste Client Secret (leave blank if not required)"
              helperText="Only the first 5 characters stay visible while entering. Once saved, it is safely encrypted and cannot be viewed or copied."
            />
          )}
        </div>
      </div>

      {/* Step 3: Team Sharing (create mode) */}
      {mode === "create" ? (
        <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            3. Who Can Use This
          </p>
          <OAuthMemberPicker
            selected={members}
            onChange={setMembers}
            disabled={isSaving}
            label="Share with teammates (optional)"
          />
          <p className="text-[11px] text-[var(--text-muted)]">
            Leave empty to keep this private to you. Shared teammates can use it in projects
            without seeing your secret.
          </p>
        </div>
      ) : null}

      {/* Optional / Pre-filled Settings (exact same fields, tucked neatly away) */}
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20">
        <button
          type="button"
          onClick={() => setShowMoreOptions((prev) => !prev)}
          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <span className="flex items-center gap-2">
            <span>More options (Other Sites, Permissions, Callback URL)</span>
            <Badge variant="muted" className="text-[10px] font-normal">
              Pre-filled
            </Badge>
          </span>
          <ChevronDown
            className={`h-4 w-4 shrink-0 transition-transform ${showMoreOptions ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </button>

        {showMoreOptions ? (
          <div className="space-y-4 border-t border-[var(--border-subtle)] p-3.5">
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-brands`}>
                Other Zendesk Sites{" "}
                <span className="font-normal text-[var(--text-muted)]">(optional)</span>
              </Label>
              <Input
                id={`${idPrefix}-brands`}
                placeholder="e.g. harayabank"
                value={brandSubdomainsText}
                onChange={(event) => setBrandSubdomainsText(event.target.value)}
                disabled={isSaving}
                className="font-mono text-sm"
              />
              <p className="text-[11px] text-[var(--text-muted)]">
                If your test workbook opens a different Zendesk help center (such as{" "}
                <code>harayabank.zendesk.com</code>), enter it here so this connection is chosen
                automatically.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-scopes`}>Permissions (Scopes)</Label>
              <Input
                id={`${idPrefix}-scopes`}
                required
                maxLength={300}
                placeholder="tickets:read read"
                value={scopes}
                onChange={(event) => setScopes(event.target.value)}
                disabled={isSaving}
                className="font-mono text-sm"
              />
              <p className="text-[11px] text-[var(--text-muted)]">
                Default is <code>tickets:read read</code>. Only change this if your Zendesk setup
                uses different permissions.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-redirect`}>Callback URL (Redirect URL)</Label>
              <div className="flex items-center gap-2">
                <Input
                  id={`${idPrefix}-redirect`}
                  type="url"
                  placeholder="http://localhost:3000/api/oauth/zendesk/callback"
                  value={redirectUri}
                  onChange={(event) => setRedirectUri(event.target.value)}
                  disabled={isSaving}
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleCopyCallbackUrl()}
                  disabled={!redirectUri.trim() || isSaving}
                  className="shrink-0"
                >
                  {copiedCallback ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy URL
                    </>
                  )}
                </Button>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Paste this URL into your Zendesk OAuth client&apos;s Redirect URLs box so sign-in
                returns here.
              </p>
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-2.5 text-xs text-[var(--text-secondary)]">
        <ShieldCheck
          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gold-primary)]"
          aria-hidden="true"
        />
        <span>
          Your secret is encrypted automatically when saved and can never be revealed or copied
          again.
        </span>
      </div>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={isSaving}
          onClick={onClose}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={isSaving}>
          {isSaving ? (
            <>
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              Saving…
            </>
          ) : mode === "edit" ? (
            "Save Changes"
          ) : (
            "Save OAuth"
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function OAuthConfigDialog({
  open,
  mode,
  initialConfig = null,
  prefillSubdomain = null,
  onOpenChange,
  onSaved,
}: OAuthConfigDialogProps) {
  const [isSaving, setIsSaving] = React.useState(false);

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!isSaving) onOpenChange(next); }}>
      <DialogContent className="max-h-[90vh] w-[min(94vw,600px)] max-w-[600px] overflow-x-hidden overflow-y-auto qa-scrollbar">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-[var(--gold-primary)]" aria-hidden="true" />
            {mode === "edit" ? "Edit Zendesk OAuth" : "Add Zendesk OAuth"}
          </DialogTitle>
          <DialogDescription>
            {mode === "edit"
              ? "Update your saved Zendesk connection details. Your saved secret stays hidden and protected."
              : prefillSubdomain
                ? `We pre-filled your Zendesk site (${prefillSubdomain}.zendesk.com) from your workbook. Enter your Client ID and Secret below to save it.`
                : "Save your Zendesk sign-in details once so you can reuse them across projects."}
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <OAuthConfigForm
            key={`${mode}:${initialConfig?.id ?? "new"}:${initialConfig?.updatedAt ?? ""}:${prefillSubdomain ?? ""}`}
            mode={mode}
            initialConfig={initialConfig}
            prefillSubdomain={prefillSubdomain}
            onClose={() => onOpenChange(false)}
            onSaved={onSaved}
            onSavingChange={setIsSaving}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
