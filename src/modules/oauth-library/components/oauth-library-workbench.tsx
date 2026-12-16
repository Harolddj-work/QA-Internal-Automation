"use client";

import * as React from "react";
import {
  Globe,
  KeyRound,
  LoaderCircle,
  Lock,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  User,
  Users,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent } from "@/shared/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { EmptyState } from "@/shared/components/ui/empty-state";
import { Input } from "@/shared/components/ui/input";
import { OAuthConfigDialog } from "@/modules/oauth-library/components/oauth-config-dialog";
import { OAuthMembersDialog } from "@/modules/oauth-library/components/oauth-members-dialog";
import type { OAuthLibraryConfig } from "@/modules/oauth-library/services/oauth-library-core";
import {
  deleteOAuthLibraryConfig,
  fetchOAuthLibraryConfigs,
} from "@/modules/oauth-library/services/oauth-library-client";

export interface OAuthLibraryWorkbenchProps {
  initialConfigs: OAuthLibraryConfig[];
  initialError?: string | null;
}

type ScopeTab = "all" | "personal" | "shared";

export function OAuthLibraryWorkbench({
  initialConfigs,
  initialError = null,
}: OAuthLibraryWorkbenchProps) {
  const [configs, setConfigs] = React.useState<OAuthLibraryConfig[]>(initialConfigs);
  const [error, setError] = React.useState<string | null>(initialError);
  const [scopeTab, setScopeTab] = React.useState<ScopeTab>("all");
  const [searchQuery, setSearchQuery] = React.useState("");

  const [isAddOpen, setIsAddOpen] = React.useState(false);
  const [editingConfig, setEditingConfig] = React.useState<OAuthLibraryConfig | null>(null);
  const [membersConfig, setMembersConfig] = React.useState<OAuthLibraryConfig | null>(null);
  const [deletingConfig, setDeletingConfig] = React.useState<OAuthLibraryConfig | null>(null);
  const [isDeleting, setIsDeleting] = React.useState(false);
  const [isRefreshing, setIsRefreshing] = React.useState(false);

  const personalCount = React.useMemo(
    () => configs.filter((cfg) => cfg.isOwner).length,
    [configs],
  );
  const sharedCount = React.useMemo(
    () => configs.filter((cfg) => !cfg.isOwner).length,
    [configs],
  );

  const filteredConfigs = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return configs.filter((cfg) => {
      if (scopeTab === "personal" && !cfg.isOwner) return false;
      if (scopeTab === "shared" && cfg.isOwner) return false;
      if (!q) return true;
      return (
        cfg.name.toLowerCase().includes(q)
        || cfg.subdomain.toLowerCase().includes(q)
        || cfg.brandSubdomains.some((brand) => brand.toLowerCase().includes(q))
        || (cfg.owner?.email.toLowerCase().includes(q) ?? false)
        || (cfg.owner?.displayName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [configs, scopeTab, searchQuery]);

  const handleRefresh = React.useCallback(async () => {
    setIsRefreshing(true);
    setError(null);
    try {
      const latest = await fetchOAuthLibraryConfigs();
      setConfigs(latest);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to refresh OAuth Library.",
      );
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  const handleSavedConfig = React.useCallback((saved: OAuthLibraryConfig) => {
    setConfigs((prev) => {
      const exists = prev.some((item) => item.id === saved.id);
      if (exists) {
        return prev.map((item) => (item.id === saved.id ? saved : item));
      }
      return [saved, ...prev];
    });
    setError(null);
  }, []);

  const handleConfirmDelete = async () => {
    if (!deletingConfig || isDeleting) return;
    setIsDeleting(true);
    setError(null);
    try {
      await deleteOAuthLibraryConfig(deletingConfig.id);
      setConfigs((prev) => prev.filter((item) => item.id !== deletingConfig.id));
      setDeletingConfig(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to delete OAuth configuration.",
      );
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 px-4 py-3 text-xs text-[var(--text-secondary)]">
        <div className="flex items-start gap-2.5">
          <ShieldCheck
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gold-primary)]"
            aria-hidden="true"
          />
          <p>
            <span className="font-semibold text-[var(--text-primary)]">
              Personal &amp; Encrypted OAuth Vault:
            </span>{" "}
            Your OAuth configurations are private by default and invisible to other users unless you
            explicitly grant Member Access. Stored secrets are encrypted in the database with
            AES-256-GCM and cannot be revealed or copied once saved.
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => setIsAddOpen(true)}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add OAuth
        </Button>
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>OAuth Library Error</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {/* Filter bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="tablist"
          aria-label="OAuth Library scope"
          className="inline-flex w-fit items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/50 p-1"
        >
          {(
            [
              { id: "all", label: `All (${configs.length})` },
              { id: "personal", label: `Personal (${personalCount})` },
              { id: "shared", label: `Shared with Me (${sharedCount})` },
            ] as const
          ).map((tab) => {
            const active = scopeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setScopeTab(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-sm"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Filter by name or subdomain…"
              className="h-9 pl-9 text-xs"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isRefreshing}
            onClick={() => void handleRefresh()}
          >
            {isRefreshing ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : null}
            Refresh
          </Button>
        </div>
      </div>

      {/* Config List */}
      {filteredConfigs.length === 0 ? (
        <EmptyState
          icon={<KeyRound className="h-6 w-6" aria-hidden="true" />}
          title={
            configs.length === 0
              ? "No OAuth configurations yet"
              : "No matching OAuth configurations"
          }
          description={
            configs.length === 0
              ? "Add your first personal Zendesk OAuth configuration. Projects will automatically detect and select it when running OAuth-enabled test steps."
              : "Adjust your search or scope filter, or add a new personal OAuth configuration."
          }
          action={
            <Button type="button" onClick={() => setIsAddOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add OAuth
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {filteredConfigs.map((cfg) => (
            <Card key={cfg.id} className="flex flex-col justify-between">
              <CardContent className="flex h-full flex-col justify-between gap-4 p-5">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                          {cfg.name}
                        </h3>
                        <Badge variant="default" className="text-[11px] uppercase">
                          {cfg.provider}
                        </Badge>
                        {cfg.isOwner ? (
                          <Badge variant="emerald" className="text-[11px]">
                            <User className="mr-1 h-3 w-3" aria-hidden="true" />
                            Personal
                          </Badge>
                        ) : (
                          <Badge variant="gold" className="text-[11px]">
                            <Users className="mr-1 h-3 w-3" aria-hidden="true" />
                            Shared with Me
                          </Badge>
                        )}
                      </div>
                      <p className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                        <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                        <span className="font-mono">{cfg.subdomain}.zendesk.com</span>
                      </p>
                    </div>
                  </div>

                  {/* Protected non-copyable OAuth credentials box */}
                  <div
                    className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/50 p-3 text-xs select-none"
                    onCopy={(event) => event.preventDefault()}
                    onCut={(event) => event.preventDefault()}
                    onContextMenu={(event) => event.preventDefault()}
                    draggable={false}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)]">Client ID</span>
                      <span className="font-mono text-[var(--text-primary)]">
                        {cfg.clientId}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1 text-[var(--text-muted)]">
                        <Lock className="h-3 w-3 text-[var(--gold-primary)]" aria-hidden="true" />
                        Client Secret
                      </span>
                      <span className="font-mono text-[var(--text-primary)]">
                        {cfg.hasClientSecret
                          ? `Encrypted (${cfg.secretMaskedPreview || "••••••••••••"})`
                          : "Public PKCE (no secret)"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-muted)]">Scopes</span>
                      <span className="font-mono text-[var(--text-secondary)]">
                        {cfg.scopes}
                      </span>
                    </div>
                    {cfg.brandSubdomains.length > 0 ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[var(--text-muted)]">Matched Brands</span>
                        <span className="font-mono text-[var(--text-secondary)]">
                          {cfg.brandSubdomains.join(", ")}
                        </span>
                      </div>
                    ) : null}
                    <p className="border-t border-[var(--border-subtle)] pt-1.5 text-[11px] text-[var(--text-muted)]">
                      Protected in database · Copy &amp; reveal disabled for stored OAuth credentials.
                    </p>
                  </div>

                  {/* Ownership & member access info */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                    {cfg.isOwner ? (
                      <span className="flex items-center gap-1.5">
                        <Users className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                        {cfg.members.length === 0
                          ? "Private — only visible to you"
                          : `Shared with ${cfg.members.length} ${cfg.members.length === 1 ? "member" : "members"}`}
                      </span>
                    ) : (
                      <span className="flex items-center gap-1.5">
                        <User className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                        Shared by{" "}
                        <span className="font-medium text-[var(--text-primary)]">
                          {cfg.owner?.displayName || cfg.owner?.email || "Owner"}
                        </span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
                  {cfg.isOwner ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setMembersConfig(cfg)}
                      >
                        <Users className="h-3.5 w-3.5" aria-hidden="true" />
                        Access ({cfg.members.length})
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setEditingConfig(cfg)}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="text-red-500 hover:text-red-400"
                        onClick={() => setDeletingConfig(cfg)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Delete
                      </Button>
                    </>
                  ) : (
                    <span className="text-xs text-[var(--text-muted)]">
                      Read-only shared access · Ready for use in Projects
                    </span>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Add OAuth Dialog */}
      <OAuthConfigDialog
        open={isAddOpen}
        mode="create"
        onOpenChange={setIsAddOpen}
        onSaved={handleSavedConfig}
      />

      {/* Edit OAuth Dialog */}
      <OAuthConfigDialog
        open={Boolean(editingConfig)}
        mode="edit"
        initialConfig={editingConfig}
        onOpenChange={(next) => {
          if (!next) setEditingConfig(null);
        }}
        onSaved={handleSavedConfig}
      />

      {/* Manage Access Dialog */}
      <OAuthMembersDialog
        config={membersConfig}
        open={Boolean(membersConfig)}
        onOpenChange={(next) => {
          if (!next) setMembersConfig(null);
        }}
        onUpdated={handleSavedConfig}
      />

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(deletingConfig)}
        onOpenChange={(next) => {
          if (!next && !isDeleting) setDeletingConfig(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Delete OAuth Configuration</DialogTitle>
            <DialogDescription>
              Are you sure you want to permanently remove{" "}
              <span className="font-semibold text-[var(--text-primary)]">
                {deletingConfig?.name}
              </span>
              ? Its encrypted secret and shared member access will also be deleted from the
              database.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={isDeleting}
              onClick={() => setDeletingConfig(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isDeleting}
              onClick={() => void handleConfirmDelete()}
            >
              {isDeleting ? (
                <>
                  <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Deleting…
                </>
              ) : (
                "Delete Config"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
