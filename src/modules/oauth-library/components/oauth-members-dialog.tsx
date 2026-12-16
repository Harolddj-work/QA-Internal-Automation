"use client";

import * as React from "react";
import { LoaderCircle, ShieldCheck, Users } from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { OAuthMemberPicker } from "@/modules/oauth-library/components/oauth-member-picker";
import type {
  OAuthLibraryConfig,
  OAuthLibraryPerson,
} from "@/modules/oauth-library/services/oauth-library-core";
import { updateOAuthLibraryMembers } from "@/modules/oauth-library/services/oauth-library-client";

export interface OAuthMembersDialogProps {
  config: OAuthLibraryConfig | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: (config: OAuthLibraryConfig) => void;
}

function OAuthMembersForm({
  config,
  onClose,
  onUpdated,
  onSavingChange,
}: {
  config: OAuthLibraryConfig;
  onClose: () => void;
  onUpdated: (config: OAuthLibraryConfig) => void;
  onSavingChange: (saving: boolean) => void;
}) {
  const [selected, setSelected] = React.useState<OAuthLibraryPerson[]>(config.members);
  const [isSaving, setIsSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleSave = async () => {
    if (isSaving) return;
    setIsSaving(true);
    onSavingChange(true);
    setError(null);
    try {
      const updated = await updateOAuthLibraryMembers(
        config.id,
        selected.map((member) => member.email),
      );
      onUpdated(updated);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to update member access.",
      );
    } finally {
      setIsSaving(false);
      onSavingChange(false);
    }
  };

  return (
    <div className="space-y-4">
      {error ? (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      ) : null}

      <OAuthMemberPicker
        configId={config.id}
        selected={selected}
        onChange={setSelected}
        disabled={isSaving}
        label="Shared members"
      />

      <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 p-2.5 text-xs text-[var(--text-secondary)]">
        <ShieldCheck
          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gold-primary)]"
          aria-hidden="true"
        />
        <span>
          Shared members can view and use this OAuth configuration during project automation
          runs, but they cannot edit, delete, or view/copy the encrypted secret.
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
        <Button
          type="button"
          disabled={isSaving}
          onClick={() => void handleSave()}
        >
          {isSaving ? (
            <>
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              Saving Access…
            </>
          ) : (
            "Save Member Access"
          )}
        </Button>
      </DialogFooter>
    </div>
  );
}

export function OAuthMembersDialog({
  config,
  open,
  onOpenChange,
  onUpdated,
}: OAuthMembersDialogProps) {
  const [isSaving, setIsSaving] = React.useState(false);

  if (!config) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!isSaving) onOpenChange(next); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-[var(--gold-primary)]" aria-hidden="true" />
            Manage Member Access
          </DialogTitle>
          <DialogDescription>
            Share <span className="font-medium text-[var(--text-primary)]">{config.name}</span>{" "}
            with specific teammates. Other users cannot see this OAuth configuration unless you
            add them here.
          </DialogDescription>
        </DialogHeader>

        {open ? (
          <OAuthMembersForm
            key={`${config.id}:${config.updatedAt}:${config.members.length}`}
            config={config}
            onClose={() => onOpenChange(false)}
            onUpdated={onUpdated}
            onSavingChange={setIsSaving}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
