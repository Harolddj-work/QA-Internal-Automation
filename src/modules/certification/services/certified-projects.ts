import { getPaginationBounds, paginateItems } from "../../../shared/utils/pagination.ts";

export interface CertifiedProjectRecord {
  reviewId: string;
  projectId: string;
  rootRunId?: string | null;
  projectName: string;
  status: "certified" | "certified_with_exceptions";
  managerId: string | null;
  managerName: string;
  certifiedAt: string;
  totalCases: number;
  passedCases: number;
}

export type CertifiedScopeFilter = "mine" | "all";
export type CertifiedStatusFilter =
  | "all"
  | "certified"
  | "certified_with_exceptions";
export type CertifiedSortOrder = "newest" | "oldest" | "name_asc" | "name_desc";

export interface CertifiedFilterOptions {
  scope: CertifiedScopeFilter;
  status: CertifiedStatusFilter;
  query: string;
  sort: CertifiedSortOrder;
  viewerId: string;
  page: number;
  pageSize: number;
}

export function filterAndSortCertifiedProjects(
  records: readonly CertifiedProjectRecord[],
  options: Omit<CertifiedFilterOptions, "page" | "pageSize">,
): CertifiedProjectRecord[] {
  const term = options.query.trim().toLowerCase();

  const filtered = records.filter((item) => {
    if (options.scope === "mine" && item.managerId !== options.viewerId) {
      return false;
    }
    if (options.status !== "all" && item.status !== options.status) {
      return false;
    }
    if (term) {
      const matchProject = item.projectName.toLowerCase().includes(term);
      const matchManager = item.managerName.toLowerCase().includes(term);
      const matchRun = Boolean(item.rootRunId?.toLowerCase().includes(term));
      if (!matchProject && !matchManager && !matchRun) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    switch (options.sort) {
      case "oldest": {
        const diff =
          new Date(a.certifiedAt).getTime() - new Date(b.certifiedAt).getTime();
        return diff !== 0 ? diff : a.reviewId.localeCompare(b.reviewId);
      }
      case "name_asc": {
        const diff = a.projectName.localeCompare(b.projectName, undefined, {
          sensitivity: "base",
        });
        return diff !== 0 ? diff : b.certifiedAt.localeCompare(a.certifiedAt);
      }
      case "name_desc": {
        const diff = b.projectName.localeCompare(a.projectName, undefined, {
          sensitivity: "base",
        });
        return diff !== 0 ? diff : b.certifiedAt.localeCompare(a.certifiedAt);
      }
      case "newest":
      default: {
        const diff =
          new Date(b.certifiedAt).getTime() - new Date(a.certifiedAt).getTime();
        return diff !== 0 ? diff : b.reviewId.localeCompare(a.reviewId);
      }
    }
  });
}

export function paginateCertifiedProjects(
  records: readonly CertifiedProjectRecord[],
  options: CertifiedFilterOptions,
) {
  const sorted = filterAndSortCertifiedProjects(records, options);
  const bounds = getPaginationBounds(options.page, options.pageSize, sorted.length);
  const items = paginateItems(sorted, bounds.currentPage, options.pageSize);
  return {
    items,
    currentPage: bounds.currentPage,
    totalPages: bounds.totalPages,
    totalItems: sorted.length,
  };
}
