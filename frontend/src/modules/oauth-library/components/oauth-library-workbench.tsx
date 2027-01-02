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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import {
  DataSurface,
  DataToolbar,
  Table,
  TableBody,
  TableCell,
  TableEmptyRow,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeletonRows,
} from "@/shared/components/ui/table";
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

  const filtersActive = Boolean(searchQuery.trim() || scopeTab !== "all");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3 text-xs text-[var(--text-secondary)]">
        <div className="flex items-start gap-2.5">
          <ShieldCheck
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--gold-primary)]"
            aria-hidden="true"
          />
          <p>
            <span className="font-semibold text-[var(--text-primary)]">
              Private by default:
            </span>{" "}
            Only you can see your saved OAuth connections unless you share them with teammates.
            Saved secrets are always encrypted and cannot be copied.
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

      {/* Persistent Enterprise Table Surface */}
      <DataSurface>
        <DataToolbar>
          <div
            role="tablist"
            aria-label="OAuth Library scope"
            className="inline-flex w-fit items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/50 p-1"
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
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? "bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xs"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
            {filtersActive ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearchQuery("");
                  setScopeTab("all");
                }}
              >
                Clear filters
              </Button>
            ) : null}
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
        </DataToolbar>

        <div className="w-full overflow-x-auto qa-scrollbar">
          <Table aria-label="Saved OAuth connections">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Connection</TableHead>
                <TableHead>Subdomain</TableHead>
                <TableHead>Credentials</TableHead>
                <TableHead>Access</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isRefreshing && filteredConfigs.length === 0 ? (
                <TableSkeletonRows columns={5} rows={4} />
              ) : filteredConfigs.length === 0 ? (
                <TableEmptyRow
                  colSpan={5}
                  icon={<KeyRound className="h-5 w-5" aria-hidden="true" />}
                  title={
                    configs.length === 0
                      ? "No OAuth connections yet"
                      : "No results match your filters"
                  }
                  description={
                    configs.length === 0
                      ? "Add your Zendesk OAuth connection once so projects can automatically authenticate test cases."
                      : "Try adjusting your search query or scope filter to view saved connections."
                  }
                  action={
                    configs.length === 0 ? (
                      <Button type="button" size="sm" onClick={() => setIsAddOpen(true)}>
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        Add OAuth
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setSearchQuery("");
                          setScopeTab("all");
                        }}
                      >
                        Clear filters
                      </Button>
                    )
                  }
                />
              ) : (
                filteredConfigs.map((cfg) => (
                  <TableRow key={cfg.id}>
                    <TableCell className="min-w-[180px]">
                      <div className="space-y-1">
                        <p className="font-semibold text-[var(--text-primary)]">
                          {cfg.name}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="default" className="text-[10px] uppercase">
                            {cfg.provider}
                          </Badge>
                          {cfg.isOwner ? (
                            <Badge variant="emerald" className="text-[10px]">
                              <User className="mr-1 h-2.5 w-2.5" aria-hidden="true" />
                              Personal
                            </Badge>
                          ) : (
                            <Badge variant="gold" className="text-[10px]">
                              <Users className="mr-1 h-2.5 w-2.5" aria-hidden="true" />
                              Shared with Me
                            </Badge>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="min-w-[180px]">
                      <div className="space-y-0.5 text-xs">
                        <p className="flex items-center gap-1.5 font-mono text-[var(--text-primary)]">
                          <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                          <span>{cfg.subdomain}.zendesk.com</span>
                        </p>
                        {cfg.brandSubdomains.length > 0 ? (
                          <p className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                            Also: {cfg.brandSubdomains.join(", ")}
                          </p>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="min-w-[230px]">
                      {/* Protected non-copyable OAuth credentials box */}
                      <div
                        className="space-y-0.5 text-xs select-none"
                        onCopy={(event) => event.preventDefault()}
                        onCut={(event) => event.preventDefault()}
                        onContextMenu={(event) => event.preventDefault()}
                        draggable={false}
                      >
                        <p className="font-mono text-[11px] text-[var(--text-primary)]">
                          ID: {cfg.clientId}
                        </p>
                        <p className="flex items-center gap-1 font-mono text-[11px] text-[var(--text-secondary)]">
                          <Lock className="h-3 w-3 shrink-0 text-[var(--gold-primary)]" aria-hidden="true" />
                          {cfg.hasClientSecret
                            ? `Hidden (${cfg.secretMaskedPreview || "••••••••"})`
                            : "No secret required"}
                        </p>
                        <p className="font-mono text-[10px] text-[var(--text-muted)]">
                          Scopes: {cfg.scopes}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell className="min-w-[160px] text-xs text-[var(--text-secondary)]">
                      {cfg.isOwner ? (
                        <span className="inline-flex items-center gap-1.5">
                          <Users className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                          {cfg.members.length === 0
                            ? "Private"
                            : `${cfg.members.length} ${cfg.members.length === 1 ? "member" : "members"}`}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5">
                          <User className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                          <span className="truncate">
                            {cfg.owner?.displayName || cfg.owner?.email || "Owner"}
                          </span>
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      {cfg.isOwner ? (
                        <div className="inline-flex items-center justify-end gap-1.5">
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
                            className="text-[var(--status-fail-fg)] hover:text-[var(--status-fail-fg)]"
                            onClick={() => setDeletingConfig(cfg)}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Delete
                          </Button>
                        </div>
                      ) : (
                        <span className="text-xs text-[var(--text-muted)]">
                          Read-only
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-4 py-2.5 text-xs text-[var(--text-muted)]">
          <span className="tabular-nums">
            Showing {filteredConfigs.length} of {configs.length}{" "}
            {configs.length === 1 ? "connection" : "connections"}
          </span>
          <span>Encrypted at rest</span>
        </div>
      </DataSurface>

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
            <DialogTitle>Delete Saved OAuth</DialogTitle>
            <DialogDescription>
              Are you sure you want to remove{" "}
              <span className="font-semibold text-[var(--text-primary)]">
                {deletingConfig?.name}
              </span>
              ? Teammates it was shared with will also lose access to it.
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
