export const DEFAULT_PAGE_SIZE = 5;

export const PAGE_SIZE_OPTIONS = [5, 10, 25, 50] as const;

export type PageSizeOption = (typeof PAGE_SIZE_OPTIONS)[number];

export type PaginationToken = number | "ellipsis";

export interface PaginationBounds {
  currentPage: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  displayStart: number;
  displayEnd: number;
}

/**
 * Clamps a 1-based page number into the valid range for the given total count and page size.
 */
export function clampPage(
  page: number,
  totalItems: number,
  pageSize: number,
): number {
  const safePageSize = Number.isFinite(pageSize) && pageSize >= 1 ? Math.floor(pageSize) : DEFAULT_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(Math.max(0, totalItems) / safePageSize));
  if (!Number.isFinite(page) || page < 1) {
    return 1;
  }
  return Math.min(Math.floor(page), totalPages);
}

/**
 * Computes normalized 0-based slice indices and 1-based display bounds for pagination.
 */
export function getPaginationBounds(
  page: number,
  pageSize: number,
  totalItems: number,
): PaginationBounds {
  const safeTotal = Math.max(0, Math.floor(totalItems));
  const safePageSize = Number.isFinite(pageSize) && pageSize >= 1 ? Math.floor(pageSize) : DEFAULT_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(safeTotal / safePageSize));
  const currentPage = clampPage(page, safeTotal, safePageSize);

  if (safeTotal === 0) {
    return {
      currentPage: 1,
      totalPages: 1,
      startIndex: 0,
      endIndex: 0,
      displayStart: 0,
      displayEnd: 0,
    };
  }

  const startIndex = (currentPage - 1) * safePageSize;
  const endIndex = Math.min(safeTotal, startIndex + safePageSize);

  return {
    currentPage,
    totalPages,
    startIndex,
    endIndex,
    displayStart: startIndex + 1,
    displayEnd: endIndex,
  };
}

/**
 * Returns the slice of items corresponding to the requested 1-based page without mutating the source array.
 */
export function paginateItems<T>(
  items: readonly T[],
  page: number,
  pageSize: number,
): T[] {
  const { startIndex, endIndex } = getPaginationBounds(page, pageSize, items.length);
  return items.slice(startIndex, endIndex);
}

/**
 * Builds an accessible list of page numbers with `"ellipsis"` gaps for long ranges.
 */
export function getPageNumbers(
  currentPage: number,
  totalPages: number,
): PaginationToken[] {
  const safeTotalPages = Math.max(1, Math.floor(totalPages));
  const safeCurrent = Math.min(Math.max(1, Math.floor(currentPage)), safeTotalPages);

  if (safeTotalPages <= 7) {
    return Array.from({ length: safeTotalPages }, (_, index) => index + 1);
  }

  const tokens: PaginationToken[] = [1];
  let windowStart = Math.max(2, safeCurrent - 1);
  let windowEnd = Math.min(safeTotalPages - 1, safeCurrent + 1);

  if (safeCurrent <= 3) {
    windowStart = 2;
    windowEnd = 4;
  } else if (safeCurrent >= safeTotalPages - 2) {
    windowStart = safeTotalPages - 3;
    windowEnd = safeTotalPages - 1;
  }

  if (windowStart > 2) {
    if (windowStart === 3) {
      tokens.push(2);
    } else {
      tokens.push("ellipsis");
    }
  }

  for (let p = windowStart; p <= windowEnd; p += 1) {
    tokens.push(p);
  }

  if (windowEnd < safeTotalPages - 1) {
    if (windowEnd === safeTotalPages - 2) {
      tokens.push(safeTotalPages - 1);
    } else {
      tokens.push("ellipsis");
    }
  }

  tokens.push(safeTotalPages);
  return tokens;
}
