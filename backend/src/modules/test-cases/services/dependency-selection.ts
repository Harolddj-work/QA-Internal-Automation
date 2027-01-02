export interface SelectableDependencyCase {
  id: string;
  case_key: string;
  current_version: number;
  content: {
    steps?: string;
    dependencies?: { requires?: ReadonlyArray<{ caseKey: string }> } | undefined;
    mutation?: { mode?: string } | undefined;
  };
}

export interface PrerequisiteResolution {
  missingCases: SelectableDependencyCase[];
  unresolvedKeys: string[];
  orderedIds: string[];
  includesMutatingPrerequisite: boolean;
}

function normalizeKey(key: string): string {
  return key.trim().toLowerCase();
}

// Keep only prerequisites still needed by a requested case that survived review.
export function readyDependencySelection(
  requestedIds: readonly string[] | undefined,
  readyIds: readonly string[],
  cases: readonly SelectableDependencyCase[],
): string[] {
  if (!requestedIds) return [...readyIds];
  const ready = new Set(readyIds);
  const roots = requestedIds.filter(id => ready.has(id));
  return resolveMissingPrerequisites(roots, cases).orderedIds.filter(id => ready.has(id));
}

function isMutatingCase(item: SelectableDependencyCase): boolean {
  const mode = item.content.mutation?.mode;
  if (mode && mode !== "read_only") return true;
  if (/\bSend email\b/i.test(item.content.steps || "")) return true;
  return false;
}

/**
 * Computes missing transitive prerequisite cases for a user's selected test cases
 * and produces a deterministic dependency-first execution order (topological sort).
 * Pure, generic, and cycle-safe.
 */
export function resolveMissingPrerequisites(
  selectedIds: readonly string[],
  allCases: readonly SelectableDependencyCase[],
): PrerequisiteResolution {
  const byId = new Map<string, SelectableDependencyCase>();
  const byKey = new Map<string, SelectableDependencyCase>();
  for (const c of allCases) {
    byId.set(c.id, c);
    byKey.set(normalizeKey(c.case_key), c);
  }

  const selectedSet = new Set(selectedIds);
  const missingMap = new Map<string, SelectableDependencyCase>();
  const unresolvedSet = new Set<string>();
  const visited = new Set<string>();

  const walk = (item: SelectableDependencyCase) => {
    if (visited.has(item.id)) return;
    visited.add(item.id);
    const reqs = item.content.dependencies?.requires ?? [];
    for (const req of reqs) {
      const target = byKey.get(normalizeKey(req.caseKey));
      if (!target) {
        unresolvedSet.add(req.caseKey);
        continue;
      }
      if (!selectedSet.has(target.id)) {
        missingMap.set(target.id, target);
      }
      walk(target);
    }
  };

  for (const id of selectedIds) {
    const item = byId.get(id);
    if (item) walk(item);
  }

  // Topological ordering over selected + discovered prerequisites
  const combinedIds = new Set<string>([...selectedIds, ...missingMap.keys()]);
  const orderedIds: string[] = [];
  const emitted = new Set<string>();
  const visiting = new Set<string>();

  const emit = (id: string) => {
    if (emitted.has(id) || visiting.has(id)) return;
    visiting.add(id);
    const item = byId.get(id);
    if (item) {
      for (const req of item.content.dependencies?.requires ?? []) {
        const dep = byKey.get(normalizeKey(req.caseKey));
        if (dep && combinedIds.has(dep.id)) {
          emit(dep.id);
        }
      }
    }
    visiting.delete(id);
    emitted.add(id);
    orderedIds.push(id);
  };

  for (const id of combinedIds) {
    emit(id);
  }

  const missingCases = [...missingMap.values()];
  return {
    missingCases,
    unresolvedKeys: [...unresolvedSet],
    orderedIds,
    includesMutatingPrerequisite: missingCases.some(isMutatingCase),
  };
}
