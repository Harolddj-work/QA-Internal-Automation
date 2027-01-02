"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Info,
  Search,
  Share2,
  Shield,
  Trash2,
  Users,
} from "lucide-react";
import { ActionMenu, type ActionMenuItem } from "@/shared/components/ui/action-menu";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Pagination } from "@/shared/components/ui/pagination";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableEmptyRow,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";
import { getPaginationBounds, paginateItems } from "@/shared/utils/pagination";
import {
  ProjectMemberPicker,
  type ProjectMember,
} from "@/modules/projects/components/project-member-picker";

export interface ProjectRosterMember {
  id: string;
  email: string;
  display_name: string | null;
  is_owner: boolean;
}

function getInitials(displayName: string | null, email: string): string {
  const name = displayName?.trim();
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean);
    const first = parts[0]?.[0];
    const last = parts[parts.length - 1]?.[0];
    if (parts.length >= 2 && first && last) {
      return `${first}${last}`.toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  }
  return (email.trim()[0] ?? "?").toUpperCase();
}

export function ProjectMembersPanel({
  projectId,
  projectName,
  roster,
  canManage,
  loadError,
}: {
  projectId: string;
  projectName: string;
  roster: ProjectRosterMember[];
  canManage: boolean;
  loadError: boolean;
}) {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [shareOpen, setShareOpen] = useState(false);
  const [draftMembers, setDraftMembers] = useState<ProjectMember[]>([]);
  const [savingShare, setSavingShare] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  const [removeTarget, setRemoveTarget] = useState<ProjectRosterMember | null>(
    null,
  );
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const [notice, setNotice] = useState<string | null>(null);

  const owners = useMemo(
    () => roster.filter((person) => person.is_owner),
    [roster],
  );
  const currentMembers = useMemo<ProjectMember[]>(
    () =>
      roster
        .filter((person) => !person.is_owner)
        .map((person) => ({
          email: person.email,
          display_name: person.display_name,
        })),
    [roster],
  );

  const filteredRoster = useMemo(() => {
    const term = searchQuery.trim().toLowerCase();
    if (!term) return roster;
    return roster.filter((person) => {
      const nameMatch = person.display_name?.toLowerCase().includes(term);
      const emailMatch = person.email.toLowerCase().includes(term);
      return Boolean(nameMatch || emailMatch);
    });
  }, [roster, searchQuery]);

  const rosterBounds = getPaginationBounds(page, pageSize, filteredRoster.length);
  const visibleRoster = paginateItems(
    filteredRoster,
    rosterBounds.currentPage,
    pageSize,
  );

  async function saveMemberList(nextMembers: ProjectMember[]): Promise<string | null> {
    const response = await fetch(`/api/projects/${projectId}/members`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        members: nextMembers.map((person) => person.email).join("\n"),
      }),
    });

    if (response.status === 204) {
      return null;
    }

    try {
      const result = (await response.json()) as { error?: unknown };
      if (typeof result.error === "string" && result.error.trim()) {
        return result.error;
      }
    } catch {
      // Fall through to generic message
    }
    return "Unable to update project access.";
  }

  function handleOpenShare() {
    setDraftMembers(currentMembers);
    setShareError(null);
    setNotice(null);
    setShareOpen(true);
  }

  async function handleSaveShare() {
    if (savingShare) return;
    setSavingShare(true);
    setShareError(null);
    try {
      const errorMessage = await saveMemberList(draftMembers);
      if (errorMessage) {
        setShareError(errorMessage);
        return;
      }
      setShareOpen(false);
      setNotice("Project access updated.");
      router.refresh();
    } catch {
      setShareError("Unable to update project access. Try again.");
    } finally {
      setSavingShare(false);
    }
  }

  async function handleConfirmRemove() {
    if (!removeTarget || removing) return;
    setRemoving(true);
    setRemoveError(null);
    try {
      const nextMembers = currentMembers.filter(
        (member) =>
          member.email.toLowerCase() !== removeTarget.email.toLowerCase(),
      );
      const errorMessage = await saveMemberList(nextMembers);
      if (errorMessage) {
        setRemoveError(errorMessage);
        return;
      }
      const removedLabel = removeTarget.display_name || removeTarget.email;
      setRemoveTarget(null);
      setNotice(`Removed project access for ${removedLabel}.`);
      router.refresh();
    } catch {
      setRemoveError("Unable to remove project access. Try again.");
    } finally {
      setRemoving(false);
    }
  }

  return (
    <div id="manage-access" className="scroll-mt-24 space-y-4">
      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Users
                  className="h-4 w-4 text-[var(--primary)]"
                  aria-hidden="true"
                />
                Members &amp; Access
              </CardTitle>
              {!loadError ? (
                <Badge variant="muted" className="tabular-nums">
                  {roster.length} {roster.length === 1 ? "member" : "members"}
                </Badge>
              ) : null}
            </div>
            <CardDescription>
              View and manage who can access this project.
            </CardDescription>
          </div>
          {canManage && !loadError ? (
            <Button
              type="button"
              size="sm"
              onClick={handleOpenShare}
              title="Share this project with team members"
            >
              <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
              Share
            </Button>
          ) : null}
        </CardHeader>

        <CardContent className="space-y-4">
          {notice ? (
            <Alert variant="emerald" role="status">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          ) : null}

          {loadError ? (
            <Alert variant="destructive" role="alert">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>Unable to load project members.</AlertDescription>
            </Alert>
          ) : (
            <>
              {/* Compact Member Search */}
              <div className="relative max-w-sm">
                <Search
                  className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  className="h-9 pl-9"
                  aria-label="Filter project members"
                  placeholder="Search members by name or email"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                />
              </div>

              {/* Members Table */}
              <TableContainer>
                <Table aria-label="Project members">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Member</TableHead>
                      <TableHead>Access</TableHead>
                      {canManage ? (
                        <TableHead className="w-[88px] text-right">
                          Actions
                        </TableHead>
                      ) : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredRoster.length === 0 ? (
                      <TableEmptyRow
                        colSpan={canManage ? 3 : 2}
                        icon={<Users className="h-5 w-5" aria-hidden="true" />}
                        title={
                          searchQuery.trim()
                            ? "No results match your filters"
                            : "No project members found"
                        }
                        description={
                          searchQuery.trim()
                            ? "Try adjusting your search query."
                            : "Share this project to add authorized team members."
                        }
                        action={
                          searchQuery.trim() ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setSearchQuery("")}
                            >
                              Clear filters
                            </Button>
                          ) : undefined
                        }
                      />
                    ) : (
                      visibleRoster.map((person) => {
                        const displayName = person.display_name?.trim() || null;
                        const initials = getInitials(displayName, person.email);
                        const menuItems: ActionMenuItem[] = !person.is_owner
                          ? [
                              {
                                id: "remove",
                                label: "Remove",
                                icon: <Trash2 className="h-3.5 w-3.5" />,
                                destructive: true,
                                onSelect: () => {
                                  setRemoveError(null);
                                  setRemoveTarget(person);
                                },
                              },
                            ]
                          : [];

                        return (
                          <TableRow key={person.id}>
                            <TableCell>
                              <div className="flex min-w-0 items-center gap-3">
                                <span
                                  aria-hidden="true"
                                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-xs font-semibold text-[var(--text-primary)]"
                                >
                                  {initials}
                                </span>
                                <div className="min-w-0">
                                  <p className="truncate font-medium text-[var(--text-primary)]">
                                    {displayName ?? person.email}
                                  </p>
                                  {displayName ? (
                                    <p className="truncate text-xs text-[var(--text-muted)]">
                                      {person.email}
                                    </p>
                                  ) : null}
                                </div>
                              </div>
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              {person.is_owner ? (
                                <Badge variant="gold">Owner</Badge>
                              ) : (
                                <Badge variant="emerald">Member</Badge>
                              )}
                            </TableCell>
                            {canManage ? (
                              <TableCell className="whitespace-nowrap text-right">
                                {person.is_owner ? (
                                  <span
                                    className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)]"
                                    title="Project owner access cannot be removed"
                                  >
                                    <Shield
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    <span className="sr-only">Owner protected</span>
                                  </span>
                                ) : (
                                  <ActionMenu
                                    triggerLabel={`Actions for ${displayName ?? person.email}`}
                                    items={menuItems}
                                  />
                                )}
                                </TableCell>
                              ) : null}
                            </TableRow>
                          );
                        })
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>

              {filteredRoster.length > 10 || pageSize !== 10 ? (
                <Pagination
                  currentPage={rosterBounds.currentPage}
                  totalItems={filteredRoster.length}
                  pageSize={pageSize}
                  pageSizeOptions={[10, 25, 50]}
                  itemLabel="members"
                  ariaLabel="Project members pagination"
                  onPageChange={setPage}
                  onPageSizeChange={(nextSize) => {
                    setPageSize(nextSize);
                    setPage(1);
                  }}
                />
              ) : null}

              {/* Compact Project Access Information */}
              <div className="flex items-start gap-2.5 rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/30 px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
                <Info
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--primary)]"
                  aria-hidden="true"
                />
                <p>
                  Members can upload workbooks and view project activity,
                  results, and token usage.
                </p>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Share Project Dialog */}
      <Dialog
        open={shareOpen}
        onOpenChange={(open) => {
          if (!savingShare) {
            setShareOpen(open);
            if (!open) setShareError(null);
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Share project</DialogTitle>
            <DialogDescription>
              Add or update team members who can access {projectName}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <ProjectMemberPicker
              projectId={projectId}
              selected={draftMembers}
              onChange={setDraftMembers}
              disabled={savingShare}
            />

            {/* People with access */}
            <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                People with access ({owners.length + draftMembers.length})
              </p>
              <ul className="max-h-48 divide-y divide-[var(--border-subtle)]/70 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 px-3">
                {owners.map((owner) => {
                  const name = owner.display_name?.trim() || null;
                  return (
                    <li
                      key={owner.id}
                      className="flex items-center justify-between gap-3 py-2 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[var(--text-primary)]">
                          {name ?? owner.email}
                        </p>
                        {name ? (
                          <p className="truncate text-xs text-[var(--text-muted)]">
                            {owner.email}
                          </p>
                        ) : null}
                      </div>
                      <Badge variant="gold" className="shrink-0">
                        Owner
                      </Badge>
                    </li>
                  );
                })}
                {draftMembers.map((member) => {
                  const name = member.display_name?.trim() || null;
                  return (
                    <li
                      key={member.email}
                      className="flex items-center justify-between gap-3 py-2 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[var(--text-primary)]">
                          {name ?? member.email}
                        </p>
                        {name ? (
                          <p className="truncate text-xs text-[var(--text-muted)]">
                            {member.email}
                          </p>
                        ) : null}
                      </div>
                      <Badge variant="emerald" className="shrink-0">
                        Member
                      </Badge>
                    </li>
                  );
                })}
              </ul>
            </div>

            {shareError ? (
              <Alert variant="destructive" role="alert">
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                <AlertDescription>{shareError}</AlertDescription>
              </Alert>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={savingShare}
              onClick={() => {
                setShareOpen(false);
                setShareError(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={savingShare}
              onClick={() => void handleSaveShare()}
            >
              {savingShare ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Member Removal Confirmation Dialog */}
      <Dialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open && !removing) {
            setRemoveTarget(null);
            setRemoveError(null);
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Remove project access?</DialogTitle>
            <DialogDescription>
              {removeTarget ? (
                <>
                  Remove{" "}
                  <strong className="text-[var(--text-primary)]">
                    {removeTarget.display_name?.trim() || removeTarget.email}
                  </strong>
                  {removeTarget.display_name?.trim()
                    ? ` (${removeTarget.email})`
                    : ""}{" "}
                  from <strong className="text-[var(--text-primary)]">{projectName}</strong>?
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>

          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
            This revokes their access to this project only. Their user account,
            uploaded workbooks, test cases, execution history, screenshots,
            certification records, and audit logs will not be deleted.
          </p>

          {removeError ? (
            <Alert variant="destructive" role="alert">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>{removeError}</AlertDescription>
            </Alert>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={removing}
              onClick={() => {
                setRemoveTarget(null);
                setRemoveError(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={removing}
              onClick={() => void handleConfirmRemove()}
            >
              {removing ? "Removing…" : "Remove"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
