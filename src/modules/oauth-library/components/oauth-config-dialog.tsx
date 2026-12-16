"use client";

import * as React from "react";
import { KeyRound, LoaderCircle, Lock, ShieldCheck } from "lucide-react";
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
  const [isSaving, setIsSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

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
          : "Unable to save OAuth configuration.",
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

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-name`}>Configuration Name *</Label>
          <Input
            id={`${idPrefix}-name`}
            required
            maxLength={120}
            placeholder="e.g. Blink CX Zendesk"
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={isSaving}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-subdomain`}>Primary Zendesk Subdomain *</Label>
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
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-brands`}>
          Associated Brand Subdomains{" "}
          <span className="font-normal text-[var(--text-muted)]">(optional, for auto-matching)</span>
        </Label>
        <Input
          id={`${idPrefix}-brands`}
          placeholder="e.g. harayabank, support-brand2"
          value={brandSubdomainsText}
          onChange={(event) => setBrandSubdomainsText(event.target.value)}
          disabled={isSaving}
          className="font-mono text-sm"
        />
        <p className="text-xs text-[var(--text-muted)]">
          If your workbook opens a secondary Zendesk Help Center brand (e.g.{" "}
          <code>harayabank.zendesk.com</code>) while OAuth belongs to your primary account,
          add that brand subdomain here so projects auto-select this OAuth config.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-client-id`}>OAuth Client ID (Unique Identifier) *</Label>
          <Input
            id={`${idPrefix}-client-id`}
            required
            maxLength={200}
            placeholder="autoqa_test_api"
            value={clientId}
            onChange={(event) => setClientId(event.target.value)}
            disabled={isSaving}
            autoComplete="off"
            className="font-mono text-sm"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-scopes`}>Allowed Scopes *</Label>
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
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-redirect`}>Redirect URL</Label>
        <Input
          id={`${idPrefix}-redirect`}
          type="url"
          placeholder="http://localhost:3000/api/oauth/zendesk/callback"
          value={redirectUri}
          onChange={(event) => setRedirectUri(event.target.value)}
          disabled={isSaving}
          className="font-mono text-xs"
        />
        <p className="text-xs text-[var(--text-muted)]">
          Register this exact Redirect URL in Zendesk Admin Center → OAuth clients.
        </p>
      </div>

      <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor={`${idPrefix}-secret`} className="flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-[var(--gold-primary)]" aria-hidden="true" />
            OAuth Client Secret
          </Label>
          <Badge variant="muted" className="text-[11px]">
            AES-256-GCM Encrypted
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
                  "Secret will be removed (Public PKCE client)."
                ) : initialConfig.hasClientSecret ? (
                  <>
                    Stored &amp; encrypted:{" "}
                    <span className="font-mono text-[var(--text-primary)]">
                      {initialConfig.secretMaskedPreview || "••••••••••••"}
                    </span>{" "}
                    (non-copyable)
                  </>
                ) : (
                  "No client secret stored (Public PKCE client)."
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
                    {initialConfig.hasClientSecret ? "Replace secret" : "Add secret"}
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
                    Keep existing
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
                placeholder="Paste new Zendesk OAuth Client Secret"
              />
            ) : null}
          </div>
        ) : (
          <ProtectedKeyInput
            id={`${idPrefix}-secret`}
            value={clientSecret}
            onChange={setClientSecret}
            disabled={isSaving}
            placeholder="Paste Zendesk OAuth Client Secret (leave blank for Public PKCE)"
          />
        )}
      </div>

      {mode === "create" ? (
        <OAuthMemberPicker
          selected={members}
          onChange={setMembers}
          disabled={isSaving}
        />
      ) : null}

      <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-2.5 text-xs text-[var(--text-secondary)]">
        <ShieldCheck
          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gold-primary)]"
          aria-hidden="true"
        />
        <span>
          Once saved to the database, the OAuth secret is encrypted at rest and can never be
          retrieved, revealed, or copied from the system.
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
              Encrypting &amp; Saving…
            </>
          ) : mode === "edit" ? (
            "Save Changes"
          ) : (
            "Save & Encrypt OAuth"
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
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-[var(--gold-primary)]" aria-hidden="true" />
            {mode === "edit" ? "Edit OAuth Configuration" : "Add OAuth Configuration"}
          </DialogTitle>
          <DialogDescription>
            {mode === "edit"
              ? "Modify your personal OAuth settings. Stored client secrets remain encrypted and are never exposed."
              : prefillSubdomain
                ? `Prefilled from workbook subdomain (${prefillSubdomain}.zendesk.com). Saved privately to your OAuth Library and encrypted in the database.`
                : "Save a personal Zendesk OAuth client to the database. Only you and people you share it with can see or use it."}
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
