export const templateScopes = ["personal", "project", "team"] as const;
export type TemplateScope = (typeof templateScopes)[number];

export const templateScopeLabels: Record<TemplateScope, string> = {
  personal: "Personal",
  project: "Shared with this project",
  team: "Everyone",
};

export const templateActivityActions = {
  "qa.case_created_from_template": "Case created from template",
  "qa.template_applied_to_case": "Template applied to case",
  "qa.template_created": "Template created",
  "qa.template_edited": "Template edited",
  "qa.template_retired": "Template retired",
} as const;

export type TemplateActivityAction = keyof typeof templateActivityActions;

export const templateChangeLabels: Record<string, string> = {
  title: "Case title",
  precondition: "Preconditions",
  testData: "Test data",
  steps: "Steps",
  expected: "Expected result",
  method: "Matching method",
  visibility: "Availability",
  name: "Template name",
  status: "Status",
};

export function templateChangeValue(field: string, value: string) {
  const scope = field === "visibility" ? templateScopes.find((option) => option === value) : undefined;
  return scope ? templateScopeLabels[scope] : value;
}

export interface TemplateActivityChange {
  field: "visibility" | "name" | "method" | "status";
  before: string;
  after: string;
}

export interface TemplateActivityRow {
  id: string;
  created_at: string;
  action: TemplateActivityAction;
  actor: string;
  caseId: string | null;
  caseKey: string | null;
  projectId: string | null;
  templateName: string | null;
  scope: TemplateScope;
  previousScope: TemplateScope | null;
  version: number | null;
  changedFields: string[] | null;
  changes?: TemplateActivityChange[] | null;
}

export interface TemplateActivityPage {
  snapshot: string;
  total: number;
  logs: TemplateActivityRow[];
}
