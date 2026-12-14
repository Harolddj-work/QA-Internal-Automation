import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageContainer } from "@/shared/components/layout/page-container";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { ProjectsWorkspace } from "@/modules/projects/components/projects-workspace";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import {
  buildProjectsUrl,
  parseProjectPage,
  parseProjectScope,
  parseProjectSort,
  parseProjectTab,
  partitionScopedProjects,
  type ProjectCertificationSummary,
} from "@/modules/projects/services/projects-directory";

export const metadata: Metadata = { title: "Projects" };

function calendarDate(value: string | string[] | undefined) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? value
    : "";
}

interface CertifiedReviewRow {
  id: string;
  project_id: string;
  status: "certified" | "certified_with_exceptions";
  reviewer_id: string | null;
  manager_name: string | null;
  certified_at: string | null;
}

interface ProjectPersonRow {
  user_id: string;
  is_owner: boolean;
  display_name: string | null;
  email: string;
}

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { profile } = await requireUser();
  const filters = await searchParams;

  const search =
    typeof filters.q === "string" ? filters.q.trim().slice(0, 255) : "";
  const from = calendarDate(filters.from);
  const to = calendarDate(filters.to);
  const sort = parseProjectSort(filters.sort);
  const tab = parseProjectTab(filters.tab);
  const page = parseProjectPage(filters.page);
  const scope = parseProjectScope(filters.scope);

  // Preserve /projects route compatibility by redirecting to Personal → Active Projects
  // instead of rendering a combined listing.
  if (!scope) {
    redirect(
      buildProjectsUrl({
        scope: "created",
        tab,
        q: search || undefined,
        from: from || undefined,
        to: to || undefined,
        sort,
        page,
      }),
    );
  }

  const ownerId =
    scope === "shared" &&
    typeof filters.owner === "string" &&
    isValidUuid(filters.owner)
      ? filters.owner
      : "";

  const supabase = await createSupabaseServerClient();

  let query = supabase
    .from("projects")
    .select(
      "id, name, user_id, qa_senior_id, created_at, owner:profiles!projects_user_id_fkey(email, display_name)",
    );

  if (scope === "created") {
    query = query.eq("user_id", profile.id);
  } else {
    query = query.neq("user_id", profile.id);
  }

  if (search) {
    query = query.ilike("name", `%${search.replace(/[\\%_]/g, "\\$&")}%`);
  }
  if (ownerId) {
    query = query.eq("user_id", ownerId);
  }
  if (from) {
    query = query.gte("created_at", `${from}T00:00:00Z`);
  }
  if (to) {
    query = query.lt(
      "created_at",
      new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString(),
    );
  }

  if (sort === "oldest") {
    query = query.order("created_at", { ascending: true }).order("id");
  } else if (sort === "name_asc") {
    query = query.order("name", { ascending: true }).order("id");
  } else if (sort === "name_desc") {
    query = query.order("name", { ascending: false }).order("id");
  } else {
    query = query.order("created_at", { ascending: false }).order("id");
  }

  const [projectsRes, membershipsRes, ownerOptionsRes] = await Promise.all([
    query.limit(200),
    scope === "shared"
      ? supabase
          .from("project_members")
          .select("project_id")
          .eq("user_id", profile.id)
      : Promise.resolve({ data: [] as Array<{ project_id: string }>, error: null }),
    scope === "shared"
      ? supabase.rpc("project_owner_options")
      : Promise.resolve({
          data: [] as Array<{ id: string; display_name: string | null; email: string }>,
          error: null,
        }),
  ]);

  const owners: Array<{ id: string; display_name: string | null; email: string }> =
    ownerOptionsRes.data ?? [];
  const personNames = new Map<string, string>(
    owners.map((item) => [item.id, item.display_name || item.email]),
  );
  personNames.set(profile.id, profile.display_name || profile.email);

  const memberProjectIds = new Set(
    (membershipsRes.data ?? []).map((row) => row.project_id as string),
  );

  const rawProjects = projectsRes.data ?? [];
  const scopedProjects = rawProjects.filter((project) =>
    scope === "created"
      ? project.user_id === profile.id
      : project.user_id !== profile.id && memberProjectIds.has(project.id),
  );

  for (const project of scopedProjects) {
    const owner = Array.isArray(project.owner) ? project.owner[0] : project.owner;
    if (owner) {
      personNames.set(project.user_id, owner.display_name || owner.email);
    }
  }

  const scopedProjectIds = scopedProjects.map((project) => project.id);

  // Authoritatively derive certification status from project-level qa_reviews.
  const certifiedReviewsRes =
    scopedProjectIds.length > 0
      ? await supabase
          .from("qa_reviews")
          .select("id, project_id, status, reviewer_id, manager_name, certified_at")
          .is("root_run_id", null)
          .in("project_id", scopedProjectIds)
          .in("status", ["certified", "certified_with_exceptions"])
          .order("certified_at", { ascending: false, nullsFirst: false })
          .order("id", { ascending: false })
      : { data: [] as CertifiedReviewRow[], error: null };

  const latestCertifiedReviewByProject = new Map<string, CertifiedReviewRow>();
  for (const review of (certifiedReviewsRes.data ?? []) as CertifiedReviewRow[]) {
    if (!latestCertifiedReviewByProject.has(review.project_id)) {
      latestCertifiedReviewByProject.set(review.project_id, review);
    }
  }

  // Resolve any owner or QA Senior names hidden from direct profiles RLS via project_people RPC.
  const projectsNeedingRoster = new Set<string>();
  for (const project of scopedProjects) {
    if (!personNames.has(project.user_id)) {
      projectsNeedingRoster.add(project.id);
    }
    const certifiedReview = latestCertifiedReviewByProject.get(project.id);
    if (certifiedReview) {
      const seniorId = certifiedReview.reviewer_id ?? project.qa_senior_id;
      if (seniorId && !personNames.has(seniorId)) {
        projectsNeedingRoster.add(project.id);
      }
    }
  }

  if (projectsNeedingRoster.size > 0) {
    const rosters = await Promise.all(
      Array.from(projectsNeedingRoster, async (projectId) => {
        const { data } = await supabase.rpc("project_people", {
          target_project: projectId,
        });
        return (data as ProjectPersonRow[] | null) ?? [];
      }),
    );
    for (const roster of rosters) {
      for (const person of roster) {
        const name = person.display_name || person.email;
        if (person.user_id && name) {
          personNames.set(person.user_id, name);
        }
      }
    }
  }

  const certifiedByProjectId = new Map<string, ProjectCertificationSummary>();
  for (const project of scopedProjects) {
    const review = latestCertifiedReviewByProject.get(project.id);
    if (!review) continue;
    const seniorId = review.reviewer_id ?? project.qa_senior_id;
    certifiedByProjectId.set(project.id, {
      reviewId: review.id,
      status: review.status,
      qaSeniorName: seniorId
        ? (personNames.get(seniorId) ?? "Unassigned")
        : "Unassigned",
      qaManagerName: review.manager_name?.trim() || "Unavailable",
      certifiedAt: review.certified_at,
    });
  }

  const { active: activeProjects, certified: certifiedProjects } =
    partitionScopedProjects({
      projects: scopedProjects,
      scope,
      currentUserId: profile.id,
      memberProjectIds,
      ownerNames: personNames,
      certifiedByProjectId,
      sort,
    });

  const ownerSelectOptions = owners
    .filter((owner) => owner.id !== profile.id)
    .map((owner) => ({
      id: owner.id,
      label: owner.display_name
        ? `${owner.display_name} (${owner.email})`
        : owner.email,
    }));

  return (
    <PageContainer className="space-y-4">
      {scope === "shared" && ownerOptionsRes.error ? (
        <Alert variant="warning">
          <AlertDescription>
            {ownerOptionsRes.error.code === "PGRST202"
              ? profile.role === "admin"
                ? (
                  <>
                    Apply <code>20261209000003_project_search.sql</code> in
                    Supabase to enable owner filtering.
                  </>
                )
                : "Owner filtering is waiting for a database update. Contact a workbench administrator."
              : "Owner filtering is temporarily unavailable."}
          </AlertDescription>
        </Alert>
      ) : null}

      {certifiedReviewsRes.error ? (
        <Alert variant="warning">
          <AlertDescription>
            Certification status could not be loaded completely. Showing available
            project records.
          </AlertDescription>
        </Alert>
      ) : null}

      {projectsRes.error ? (
        <Alert variant="destructive">
          <AlertDescription>Unable to load projects.</AlertDescription>
        </Alert>
      ) : (
        <ProjectsWorkspace
          scope={scope}
          activeTab={tab}
          activeProjects={activeProjects}
          certifiedProjects={certifiedProjects}
          owners={ownerSelectOptions}
          ownerFilterError={Boolean(ownerOptionsRes.error)}
          initialSearch={search}
          initialOwner={ownerId}
          initialFrom={from}
          initialTo={to}
          initialSort={sort}
          initialPage={page}
        />
      )}
    </PageContainer>
  );
}
