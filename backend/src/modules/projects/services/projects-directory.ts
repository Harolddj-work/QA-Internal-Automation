const PROJECTS_BASE_PATH = "/projects";

export type ProjectScope = "created" | "shared";
export type ProjectDirectoryTab = "active" | "certified";
export type ProjectSortOrder = "newest" | "oldest" | "name_asc" | "name_desc";

export const PROJECTS_PAGE_SIZE = 10;

export interface ProjectCertificationSummary {
  reviewId: string;
  status: "certified" | "certified_with_exceptions";
  qaSeniorName: string;
  qaManagerName: string;
  certifiedAt: string | null;
}

export interface ProjectDirectoryItem {
  id: string;
  name: string;
  ownerName: string;
  createdAt: string;
  certification: ProjectCertificationSummary | null;
}

export interface ScopedProjectRecord {
  id: string;
  name: string;
  user_id: string;
  created_at: string;
}

export function parseProjectScope(
  value: string | string[] | undefined,
): ProjectScope | null {
  if (value === "created" || value === "shared") {
    return value;
  }
  return null;
}

export function parseProjectTab(
  value: string | string[] | undefined,
): ProjectDirectoryTab {
  return value === "certified" ? "certified" : "active";
}

export function parseProjectSort(
  value: string | string[] | undefined,
): ProjectSortOrder {
  if (
    value === "oldest" ||
    value === "name_asc" ||
    value === "name_desc" ||
    value === "newest"
  ) {
    return value;
  }
  return "newest";
}

export function parseProjectPage(
  value: string | string[] | undefined,
): number {
  if (typeof value !== "string") return 1;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
}

export function buildProjectsUrl(params: {
  scope: ProjectScope;
  tab?: ProjectDirectoryTab;
  q?: string;
  owner?: string;
  from?: string;
  to?: string;
  sort?: ProjectSortOrder;
  page?: number;
}): string {
  const search = new URLSearchParams();
  search.set("scope", params.scope);
  search.set("tab", params.tab === "certified" ? "certified" : "active");

  const trimmedQuery = params.q?.trim();
  if (trimmedQuery) {
    search.set("q", trimmedQuery);
  }
  if (params.owner && params.scope === "shared") {
    search.set("owner", params.owner);
  }
  if (params.from) {
    search.set("from", params.from);
  }
  if (params.to) {
    search.set("to", params.to);
  }
  if (params.sort && params.sort !== "newest") {
    search.set("sort", params.sort);
  }
  if (params.page && params.page > 1) {
    search.set("page", String(Math.floor(params.page)));
  }

  return `${PROJECTS_BASE_PATH}?${search.toString()}`;
}

export function partitionScopedProjects(input: {
  projects: readonly ScopedProjectRecord[];
  scope: ProjectScope;
  currentUserId: string;
  memberProjectIds: ReadonlySet<string>;
  ownerNames: ReadonlyMap<string, string>;
  certifiedByProjectId: ReadonlyMap<string, ProjectCertificationSummary>;
  sort: ProjectSortOrder;
}): {
  active: ProjectDirectoryItem[];
  certified: ProjectDirectoryItem[];
} {
  const active: ProjectDirectoryItem[] = [];
  const certified: ProjectDirectoryItem[] = [];

  for (const project of input.projects) {
    const isOwner = project.user_id === input.currentUserId;
    const isSharedMember =
      !isOwner && input.memberProjectIds.has(project.id);

    if (input.scope === "created" && !isOwner) {
      continue;
    }
    if (input.scope === "shared" && !isSharedMember) {
      continue;
    }

    const certification = input.certifiedByProjectId.get(project.id) ?? null;
    const item: ProjectDirectoryItem = {
      id: project.id,
      name: project.name,
      ownerName: input.ownerNames.get(project.user_id) ?? "Unavailable",
      createdAt: project.created_at,
      certification,
    };

    if (certification) {
      certified.push(item);
    } else {
      active.push(item);
    }
  }

  // For certified projects, sort date orders by certification date (falling back to created_at).
  if (input.sort === "newest" || input.sort === "oldest") {
    const direction = input.sort === "oldest" ? 1 : -1;
    certified.sort((a, b) => {
      const aTime = Date.parse(a.certification?.certifiedAt ?? a.createdAt) || 0;
      const bTime = Date.parse(b.certification?.certifiedAt ?? b.createdAt) || 0;
      if (aTime !== bTime) {
        return (aTime - bTime) * direction;
      }
      return a.id.localeCompare(b.id);
    });
  }

  return { active, certified };
}
