"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Award,
  ExternalLink,
  Folder,
  FolderGit2,
  FolderOpen,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Badge, StatusBadge } from "@/shared/components/ui/badge";
import { Button, IconButton } from "@/shared/components/ui/button";
import { EmptyState } from "@/shared/components/ui/empty-state";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { Pagination } from "@/shared/components/ui/pagination";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";
import { TabNav } from "@/shared/components/ui/tabs";
import { APP_ROUTES } from "@/shared/constants/constants";
import { getPaginationBounds, paginateItems } from "@/shared/utils/pagination";
import { cn } from "@/shared/utils/utils";
import {
  buildProjectsUrl,
  PROJECTS_PAGE_SIZE,
  type ProjectDirectoryItem,
  type ProjectDirectoryTab,
  type ProjectScope,
  type ProjectSortOrder,
} from "@/modules/projects/services/projects-directory";

export interface ProjectOwnerOption {
  id: string;
  label: string;
}

export interface ProjectsWorkspaceProps {
  scope: ProjectScope;
  activeTab: ProjectDirectoryTab;
  activeProjects: ProjectDirectoryItem[];
  certifiedProjects: ProjectDirectoryItem[];
  owners: ProjectOwnerOption[];
  ownerFilterError: boolean;
  initialSearch: string;
  initialOwner: string;
  initialFrom: string;
  initialTo: string;
  initialSort: ProjectSortOrder;
  initialPage: number;
}

const FIXED_PAGE_SIZE_OPTIONS = [PROJECTS_PAGE_SIZE] as const;

export function ProjectsWorkspace({
  scope,
  activeTab,
  activeProjects,
  certifiedProjects,
  owners,
  ownerFilterError,
  initialSearch,
  initialOwner,
  initialFrom,
  initialTo,
  initialSort,
  initialPage,
}: ProjectsWorkspaceProps) {
  const router = useRouter();
  const isPersonal = scope === "created";
  const isShared = scope === "shared";

  const hasActiveAdvancedFilters = Boolean(
    (isShared && initialOwner) ||
      initialFrom ||
      initialTo ||
      initialSort !== "newest",
  );
  const hasAnyFilter = Boolean(initialSearch || hasActiveAdvancedFilters);
  const [filtersOpen, setFiltersOpen] = React.useState(
    hasActiveAdvancedFilters,
  );
  const [searchValue, setSearchValue] = React.useState(initialSearch);
  const [clientPageOverride, setClientPageOverride] = React.useState<
    number | null
  >(null);

  const normalizedQuery = searchValue.trim().toLowerCase();
  const effectivePage =
    normalizedQuery !== initialSearch.trim().toLowerCase()
      ? (clientPageOverride ?? 1)
      : initialPage;

  const filterByClientSearch = React.useCallback(
    (items: ProjectDirectoryItem[]) => {
      if (!normalizedQuery) return items;
      return items.filter(
        (item) =>
          item.name.toLowerCase().includes(normalizedQuery) ||
          item.ownerName.toLowerCase().includes(normalizedQuery) ||
          (item.certification?.qaSeniorName
            .toLowerCase()
            .includes(normalizedQuery) ??
            false) ||
          (item.certification?.qaManagerName
            .toLowerCase()
            .includes(normalizedQuery) ??
            false),
      );
    },
    [normalizedQuery],
  );

  const filteredActive = React.useMemo(
    () => filterByClientSearch(activeProjects),
    [activeProjects, filterByClientSearch],
  );
  const filteredCertified = React.useMemo(
    () => filterByClientSearch(certifiedProjects),
    [certifiedProjects, filterByClientSearch],
  );

  const currentItems =
    activeTab === "certified" ? filteredCertified : filteredActive;
  const paginationBounds = getPaginationBounds(
    effectivePage,
    PROJECTS_PAGE_SIZE,
    currentItems.length,
  );
  const paginatedItems = paginateItems(
    currentItems,
    paginationBounds.currentPage,
    PROJECTS_PAGE_SIZE,
  );

  const pageHeading = isPersonal ? "Personal Projects" : "Shared with Me";
  const pageDescription = isPersonal
    ? "Projects created and owned by you."
    : "Projects created by teammates and shared with you.";

  const tabItems = [
    {
      label: `Active Projects (${filteredActive.length})`,
      href: buildProjectsUrl({
        scope,
        tab: "active",
        q: initialSearch || undefined,
        owner: isShared ? initialOwner || undefined : undefined,
        from: initialFrom || undefined,
        to: initialTo || undefined,
        sort: initialSort,
      }),
      active: activeTab === "active",
    },
    {
      label: `Certified Projects (${filteredCertified.length})`,
      href: buildProjectsUrl({
        scope,
        tab: "certified",
        q: initialSearch || undefined,
        owner: isShared ? initialOwner || undefined : undefined,
        from: initialFrom || undefined,
        to: initialTo || undefined,
        sort: initialSort,
      }),
      active: activeTab === "certified",
    },
  ];

  const clearHref = buildProjectsUrl({
    scope,
    tab: activeTab,
  });

  const handlePageChange = (nextPage: number) => {
    if (normalizedQuery !== initialSearch.trim().toLowerCase()) {
      setClientPageOverride(nextPage);
      return;
    }
    router.push(
      buildProjectsUrl({
        scope,
        tab: activeTab,
        q: initialSearch || undefined,
        owner: isShared ? initialOwner || undefined : undefined,
        from: initialFrom || undefined,
        to: initialTo || undefined,
        sort: initialSort,
        page: nextPage,
      }),
    );
  };

  return (
    <div className="space-y-5">
      {/* Top Toolbar: Heading, Search, Filter/Sort Toggle, and Create Project (Personal only) */}
      <div className="flex flex-col gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 shadow-[var(--card-shadow)] sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              {isPersonal ? (
                <FolderOpen
                  className="h-5 w-5 shrink-0 text-[var(--primary)]"
                  aria-hidden="true"
                />
              ) : (
                <FolderGit2
                  className="h-5 w-5 shrink-0 text-[var(--primary)]"
                  aria-hidden="true"
                />
              )}
              <h1 className="truncate text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
                {pageHeading}
              </h1>
              <span className="inline-flex h-6 items-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-xs font-semibold tabular-nums text-[var(--text-secondary)]">
                {currentItems.length}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {pageDescription}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-initial">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <Input
                type="search"
                aria-label={`Search ${pageHeading.toLowerCase()}`}
                value={searchValue}
                onChange={(event) => {
                  setSearchValue(event.target.value);
                  setClientPageOverride(1);
                }}
                placeholder="Search projects..."
                className="h-9 pl-9 pr-8 text-sm"
              />
              {searchValue ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearchValue("");
                    setClientPageOverride(null);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <IconButton
              size="icon-sm"
              variant={
                filtersOpen || hasActiveAdvancedFilters
                  ? "secondary"
                  : "outline"
              }
              aria-label="Toggle filters and sorting"
              aria-expanded={filtersOpen}
              aria-controls="projects-filters-panel"
              onClick={() => setFiltersOpen((prev) => !prev)}
              className={cn(
                "h-9 w-9 rounded-lg",
                hasActiveAdvancedFilters && "border-[var(--primary)]/50",
              )}
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            </IconButton>

            {isPersonal ? (
              <Button size="sm" className="h-9" asChild>
                <Link href={`${APP_ROUTES.projects}/new`}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Create Project</span>
                </Link>
              </Button>
            ) : null}
          </div>
        </div>

        {/* Internal Active / Certified Tabs */}
        <div className="border-t border-[var(--border-subtle)]/70 pt-3">
          <TabNav
            items={tabItems}
            aria-label={`${pageHeading} categories`}
          />
        </div>

        {/* Collapsible Server Filter & Sort Panel */}
        {filtersOpen ? (
          <form
            id="projects-filters-panel"
            action={APP_ROUTES.projects}
            method="get"
            className={cn(
              "grid items-end gap-3 border-t border-[var(--border-subtle)]/70 pt-4 sm:grid-cols-2",
              isShared
                ? "lg:grid-cols-[1.2fr_1.4fr_1fr_1fr_auto]"
                : "lg:grid-cols-[1.2fr_1fr_1fr_auto]",
            )}
          >
            <input type="hidden" name="scope" value={scope} />
            <input type="hidden" name="tab" value={activeTab} />
            {searchValue.trim() ? (
              <input type="hidden" name="q" value={searchValue.trim()} />
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="projects-sort" className="text-xs">
                Sort by
              </Label>
              <select
                id="projects-sort"
                name="sort"
                defaultValue={initialSort}
                className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 text-sm text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="name_asc">Name (A–Z)</option>
                <option value="name_desc">Name (Z–A)</option>
              </select>
            </div>

            {isShared ? (
              <div className="space-y-1.5">
                <Label htmlFor="projects-owner" className="text-xs">
                  Owner
                </Label>
                <select
                  id="projects-owner"
                  name="owner"
                  defaultValue={initialOwner}
                  disabled={ownerFilterError}
                  className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 text-sm text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50"
                >
                  <option value="">
                    {ownerFilterError
                      ? "Owner filter unavailable"
                      : "All owners"}
                  </option>
                  {owners.map((owner) => (
                    <option key={owner.id} value={owner.id}>
                      {owner.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="projects-from" className="text-xs">
                Created from (UTC)
              </Label>
              <Input
                id="projects-from"
                type="date"
                name="from"
                defaultValue={initialFrom}
                className="h-9 text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="projects-to" className="text-xs">
                Created through (UTC)
              </Label>
              <Input
                id="projects-to"
                type="date"
                name="to"
                defaultValue={initialTo}
                className="h-9 text-sm"
              />
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                className="h-9"
              >
                Apply
              </Button>
              {hasAnyFilter ? (
                <Button variant="outline" size="sm" className="h-9" asChild>
                  <Link href={clearHref}>Clear</Link>
                </Button>
              ) : null}
            </div>
          </form>
        ) : null}
      </div>

      {/* Tab Content Panel */}
      <div className="space-y-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/65 p-4 shadow-[var(--card-shadow)] sm:p-5">
        {activeTab === "active" ? (
          paginatedItems.length === 0 ? (
            <EmptyState
              title={
                normalizedQuery || hasAnyFilter
                  ? "No matching active projects"
                  : isPersonal
                    ? "No active personal projects"
                    : "No active shared projects"
              }
              description={
                normalizedQuery || hasAnyFilter
                  ? "Try adjusting your search or filter criteria."
                  : isPersonal
                    ? "Create a project to upload workbooks, manage test cases, and run browser automation."
                    : "Uncertified projects shared with you by teammates will appear here."
              }
              action={
                isPersonal && !normalizedQuery && !hasAnyFilter ? (
                  <Button size="sm" asChild>
                    <Link href={`${APP_ROUTES.projects}/new`}>
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      Create Project
                    </Link>
                  </Button>
                ) : undefined
              }
              className="py-10"
            />
          ) : (
            <TableContainer>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Project</TableHead>
                    {isShared ? <TableHead>Owner</TableHead> : null}
                    <TableHead>Created (UTC)</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedItems.map((project) => (
                    <TableRow key={project.id}>
                      <TableCell className="font-medium">
                        <Link
                          href={`${APP_ROUTES.projects}/${project.id}`}
                          className="group inline-flex min-w-0 items-center gap-2.5 text-[var(--text-primary)] hover:text-[var(--primary)]"
                        >
                          <Folder
                            className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-colors group-hover:text-[var(--primary)]"
                            aria-hidden="true"
                          />
                          <span className="truncate">{project.name}</span>
                        </Link>
                      </TableCell>
                      {isShared ? (
                        <TableCell className="text-[var(--text-secondary)]">
                          {project.ownerName}
                        </TableCell>
                      ) : null}
                      <TableCell className="whitespace-nowrap tabular-nums text-xs text-[var(--text-muted)]">
                        {historyTimestamp(project.createdAt)} UTC
                      </TableCell>
                      <TableCell className="text-right">
                        <Button variant="outline" size="sm" asChild>
                          <Link href={`${APP_ROUTES.projects}/${project.id}`}>
                            Open
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )
        ) : paginatedItems.length === 0 ? (
          <EmptyState
            title={
              normalizedQuery || hasAnyFilter
                ? "No matching certified projects"
                : isPersonal
                  ? "No certified personal projects yet"
                  : "No certified shared projects yet"
            }
            description={
              normalizedQuery || hasAnyFilter
                ? "Try adjusting your search or filter criteria."
                : isPersonal
                  ? "Projects you own will appear here automatically once certified by a QA Manager."
                  : "Shared projects will appear here automatically once certified by a QA Manager."
            }
            className="py-10"
          />
        ) : (
          <TableContainer>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Project</TableHead>
                  <TableHead>Owner</TableHead>
                  <TableHead>Certification Status</TableHead>
                  <TableHead>QA Senior</TableHead>
                  <TableHead>QA Manager</TableHead>
                  <TableHead>Certified (UTC)</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedItems.map((project) => {
                  const cert = project.certification;
                  return (
                    <TableRow key={project.id}>
                      <TableCell className="font-medium">
                        <Link
                          href={`${APP_ROUTES.projects}/${project.id}`}
                          className="group inline-flex min-w-0 items-center gap-2 text-[var(--text-primary)] hover:text-[var(--primary)]"
                        >
                          <Award
                            className="h-4 w-4 shrink-0 text-[var(--gold-primary)]"
                            aria-hidden="true"
                          />
                          <span className="truncate">{project.name}</span>
                        </Link>
                      </TableCell>
                      <TableCell className="text-[var(--text-secondary)]">
                        {project.ownerName}
                      </TableCell>
                      <TableCell>
                        {cert ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge status="CERTIFIED" />
                            {cert.status === "certified_with_exceptions" ? (
                              <Badge variant="gold">With Exceptions</Badge>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-xs text-[var(--text-muted)]">
                            Unavailable
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-[var(--text-secondary)]">
                        {cert?.qaSeniorName ?? "Unassigned"}
                      </TableCell>
                      <TableCell className="text-[var(--text-secondary)]">
                        {cert?.qaManagerName ?? "Unavailable"}
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums text-xs text-[var(--text-muted)]">
                        {cert?.certifiedAt
                          ? `${historyTimestamp(cert.certifiedAt)} UTC`
                          : "Unavailable"}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <Button variant="outline" size="sm" asChild>
                            <Link href={`${APP_ROUTES.projects}/${project.id}`}>
                              View Project
                            </Link>
                          </Button>
                          {cert ? (
                            <Button variant="secondary" size="sm" asChild>
                              <Link
                                href={`${APP_ROUTES.projects}/${project.id}/reviews/${cert.reviewId}`}
                              >
                                <span>View Certification</span>
                                <ExternalLink
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              </Link>
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}

        {currentItems.length > PROJECTS_PAGE_SIZE ? (
          <Pagination
            currentPage={paginationBounds.currentPage}
            totalItems={currentItems.length}
            pageSize={PROJECTS_PAGE_SIZE}
            pageSizeOptions={FIXED_PAGE_SIZE_OPTIONS}
            itemLabel={
              activeTab === "certified"
                ? "certified projects"
                : "active projects"
            }
            ariaLabel={`${pageHeading} pagination`}
            onPageChange={handlePageChange}
            onPageSizeChange={() => {}}
          />
        ) : null}
      </div>
    </div>
  );
}
