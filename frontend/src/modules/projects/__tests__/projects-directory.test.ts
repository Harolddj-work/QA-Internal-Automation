import test from "node:test";
import assert from "node:assert/strict";
import { getPaginationBounds, paginateItems } from "../../../shared/utils/pagination.ts";
import {
  buildProjectsUrl,
  parseProjectPage,
  parseProjectScope,
  parseProjectSort,
  parseProjectTab,
  partitionScopedProjects,
  PROJECTS_PAGE_SIZE,
  type ProjectCertificationSummary,
  type ScopedProjectRecord,
} from "../services/projects-directory.ts";

test("parseProjectScope accepts only created or shared and rejects combined/invalid values", () => {
  assert.equal(parseProjectScope("created"), "created");
  assert.equal(parseProjectScope("shared"), "shared");
  assert.equal(parseProjectScope(undefined), null);
  assert.equal(parseProjectScope(""), null);
  assert.equal(parseProjectScope("all"), null);
  assert.equal(parseProjectScope("both"), null);
  assert.equal(parseProjectScope(["created"]), null);
});

test("parseProjectTab defaults to active and recognizes certified", () => {
  assert.equal(parseProjectTab(undefined), "active");
  assert.equal(parseProjectTab("active"), "active");
  assert.equal(parseProjectTab("certified"), "certified");
  assert.equal(parseProjectTab("other"), "active");
});

test("parseProjectSort and parseProjectPage normalize safely", () => {
  assert.equal(parseProjectSort(undefined), "newest");
  assert.equal(parseProjectSort("oldest"), "oldest");
  assert.equal(parseProjectSort("name_asc"), "name_asc");
  assert.equal(parseProjectSort("name_desc"), "name_desc");
  assert.equal(parseProjectSort("invalid"), "newest");

  assert.equal(parseProjectPage(undefined), 1);
  assert.equal(parseProjectPage("0"), 1);
  assert.equal(parseProjectPage("-2"), 1);
  assert.equal(parseProjectPage("abc"), 1);
  assert.equal(parseProjectPage("3"), 3);
});

test("buildProjectsUrl constructs scoped Active/Certified URLs and strips owner on Personal scope", () => {
  assert.equal(
    buildProjectsUrl({ scope: "created" }),
    "/projects?scope=created&tab=active",
  );
  assert.equal(
    buildProjectsUrl({
      scope: "created",
      tab: "certified",
      owner: "user-2",
      q: "Checkout",
      sort: "name_asc",
      page: 2,
    }),
    "/projects?scope=created&tab=certified&q=Checkout&sort=name_asc&page=2",
  );
  assert.equal(
    buildProjectsUrl({
      scope: "shared",
      tab: "active",
      owner: "user-2",
      sort: "newest",
      page: 1,
    }),
    "/projects?scope=shared&tab=active&owner=user-2",
  );
});

test("partitionScopedProjects isolates Personal vs Shared and auto-categorizes certified projects", () => {
  const currentUserId = "user-me";
  const projects: ScopedProjectRecord[] = [
    {
      id: "proj-own-active",
      name: "Own Active",
      user_id: "user-me",
      created_at: "2026-12-10T10:00:00Z",
    },
    {
      id: "proj-own-cert",
      name: "Own Certified",
      user_id: "user-me",
      created_at: "2026-12-09T10:00:00Z",
    },
    {
      id: "proj-shared-active",
      name: "Shared Active",
      user_id: "user-other",
      created_at: "2026-12-08T10:00:00Z",
    },
    {
      id: "proj-shared-cert",
      name: "Shared Certified With Exceptions",
      user_id: "user-other",
      created_at: "2026-12-07T10:00:00Z",
    },
    {
      id: "proj-unshared",
      name: "Other Unshared",
      user_id: "user-other",
      created_at: "2026-12-06T10:00:00Z",
    },
  ];

  // Even if owner appears in memberProjectIds, owned projects stay in Personal and never appear in Shared.
  const memberProjectIds = new Set([
    "proj-own-active",
    "proj-shared-active",
    "proj-shared-cert",
  ]);
  const ownerNames = new Map([
    ["user-me", "QA Owner"],
    ["user-other", "Teammate Owner"],
  ]);
  const certifiedByProjectId = new Map<string, ProjectCertificationSummary>([
    [
      "proj-own-cert",
      {
        reviewId: "rev-1",
        status: "certified",
        qaSeniorName: "Senior A",
        qaManagerName: "Manager A",
        certifiedAt: "2026-12-12T08:00:00Z",
      },
    ],
    [
      "proj-shared-cert",
      {
        reviewId: "rev-2",
        status: "certified_with_exceptions",
        qaSeniorName: "Senior B",
        qaManagerName: "Manager B",
        certifiedAt: "2026-12-13T09:00:00Z",
      },
    ],
  ]);

  const personal = partitionScopedProjects({
    projects,
    scope: "created",
    currentUserId,
    memberProjectIds,
    ownerNames,
    certifiedByProjectId,
    sort: "newest",
  });

  assert.deepEqual(
    personal.active.map((item) => item.id),
    ["proj-own-active"],
  );
  assert.deepEqual(
    personal.certified.map((item) => item.id),
    ["proj-own-cert"],
  );
  assert.equal(personal.certified[0]?.certification?.status, "certified");

  const shared = partitionScopedProjects({
    projects,
    scope: "shared",
    currentUserId,
    memberProjectIds,
    ownerNames,
    certifiedByProjectId,
    sort: "newest",
  });

  assert.deepEqual(
    shared.active.map((item) => item.id),
    ["proj-shared-active"],
  );
  assert.deepEqual(
    shared.certified.map((item) => item.id),
    ["proj-shared-cert"],
  );
  assert.equal(
    shared.certified[0]?.certification?.status,
    "certified_with_exceptions",
  );

  // Removing membership removes the project from Shared with Me immediately.
  const afterRemoval = partitionScopedProjects({
    projects,
    scope: "shared",
    currentUserId,
    memberProjectIds: new Set(["proj-shared-cert"]),
    ownerNames,
    certifiedByProjectId,
    sort: "newest",
  });
  assert.deepEqual(afterRemoval.active, []);
  assert.deepEqual(
    afterRemoval.certified.map((item) => item.id),
    ["proj-shared-cert"],
  );
});

test("PROJECTS_PAGE_SIZE enforces max 10 records per page", () => {
  assert.equal(PROJECTS_PAGE_SIZE, 10);
  const items = Array.from({ length: 23 }, (_, i) => `proj-${i + 1}`);
  const page1 = paginateItems(items, 1, PROJECTS_PAGE_SIZE);
  const page2 = paginateItems(items, 2, PROJECTS_PAGE_SIZE);
  const page3 = paginateItems(items, 3, PROJECTS_PAGE_SIZE);
  const bounds = getPaginationBounds(3, PROJECTS_PAGE_SIZE, items.length);

  assert.equal(page1.length, 10);
  assert.equal(page2.length, 10);
  assert.equal(page3.length, 3);
  assert.equal(bounds.totalPages, 3);
  assert.equal(bounds.displayStart, 21);
  assert.equal(bounds.displayEnd, 23);
});
