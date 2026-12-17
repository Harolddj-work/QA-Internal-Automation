import { collectVaultTokenIdsFromText, extractCredentialsFromText, MASKED_CREDENTIAL_DISPLAY, reviewCredentialText } from "../../../infrastructure/security/qa-credentials.ts";
import { isRecord, matchingMethods, type QaCaseContent } from "../../reviews/services/qa-workflow.ts";

export const templateScopes = ["personal", "project", "team"] as const;
export type TemplateScope = typeof templateScopes[number];

export const templateScopeLabels: Record<TemplateScope, string> = {
  personal: "Personal",
  project: "Shared with this project",
  team: "Everyone",
};

export const templateFields = [
  { key: "title", label: "Case title", limit: 240, rows: 1 },
  { key: "precondition", label: "Preconditions", limit: 4000, rows: 2 },
  { key: "testData", label: "Test data", limit: 4000, rows: 2 },
  { key: "steps", label: "Steps", limit: 12000, rows: 4 },
  { key: "expected", label: "Expected result", limit: 8000, rows: 2 },
] as const;

type TemplateField = typeof templateFields[number]["key"];
export type TemplateContent = Pick<QaCaseContent, TemplateField | "method">;
export type TemplateDefinition = { name: string; scope: TemplateScope; content: TemplateContent };
export type CaseTemplate = TemplateDefinition & { id: string; canManage: boolean };
export type CaseTemplateLibrary = { templates: CaseTemplate[]; canShareProject: boolean; canShareTeam: boolean };

const placeholder = /\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/g;

export const emptyTemplate: TemplateDefinition = {
  name: "", scope: "personal",
  content: { title: "", precondition: "", testData: "", steps: "", expected: "", method: "exact" },
};

export function templatePlaceholders(content: TemplateContent): string[] {
  return [...new Set(templateFields.flatMap(({ key }) =>
    Array.from(content[key].matchAll(placeholder), match => match[1]!),
  ))];
}

export function templatePlaceholderLabel(name: string): string {
  const text = name.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function isSensitiveTemplateInput(name: string): boolean {
  return /(?:^|_)(?:password|passcode|pin|secret|api_key|access_token|refresh_token|otp_code)$/.test(name);
}

export function prefillCaseTemplateInputs(template: TemplateContent, current: TemplateContent, knownSecrets: readonly string[] = []): Record<string, string> {
  const candidates = new Map<string, Set<string>>();
  function add(label: string, value: string) {
    const key = label.trim().toLowerCase().replace(/[\s-]+/g, "_");
    const values = candidates.get(key) ?? new Set<string>();
    values.add(value.trim());
    candidates.set(key, values);
  }

  for (const line of current.testData.split(/\r\n?|\n/)) {
    const match = /^\s*([\w -]+?)\s*[:=]\s*(.+)$/.exec(line);
    if (match?.[1] && match[2]) add(match[1], match[2]);
  }
  add("case_title", current.title);
  add("preconditions", current.precondition);
  add("expected_result", current.expected);

  const inputs: Array<[string, string]> = [];
  for (const name of templatePlaceholders(template)) {
    const matches = candidates.get(name);
    if (isSensitiveTemplateInput(name) || matches?.size !== 1) continue;
    const [value] = matches;
    if (!value || /\r|\n|\{\{|\}\}|\*{4,}/.test(value) || value.includes(MASKED_CREDENTIAL_DISPLAY)
      || reviewCredentialText(value).needsReview || /\bhttps?:\/\/[^/\s]+:[^/\s]+@/i.test(value)
      || knownSecrets.some(secret => secret && value.includes(secret))) continue;
    inputs.push([name, value]);
  }
  return Object.fromEntries(inputs);
}

export function getTemplateCaseChanges(current: TemplateContent, proposed: TemplateContent) {
  const fields = [...templateFields, { key: "method", label: "Matching method" } as const];
  return fields.flatMap(({ key, label }) => {
    const before = current[key];
    const after = proposed[key];
    return after.trim() && before !== after ? [{ key, label, before, after }] : [];
  });
}

export function parseTemplateDefinition(value: unknown): TemplateDefinition {
  if (!isRecord(value) || !isRecord(value.content)) throw new Error("Enter the template details.");
  const name = typeof value.name === "string" ? value.name.trim() : "";
  if (!name || name.length > 100) throw new Error("Enter a template name of up to 100 characters.");
  const scope = templateScopes.find(option => option === value.scope);
  if (!scope) throw new Error("Choose who can use this template.");
  const rawContent = value.content;
  const method = matchingMethods.find(option => option === rawContent.method);
  if (!method) throw new Error("Choose a supported matching method.");

  const content: TemplateContent = { ...emptyTemplate.content, method };
  const sampleSecret = "qa-template-secret-placeholder";
  for (const { key, label, limit } of templateFields) {
    const text = rawContent[key];
    if (typeof text !== "string" || text.length > limit) throw new Error(`${label} is limited to ${limit} characters.`);
    const withoutPlaceholders = text.replace(placeholder, "");
    if (collectVaultTokenIdsFromText(text).length || reviewCredentialText(withoutPlaceholders).needsReview
      || /\bhttps?:\/\/[^/\s]+:[^/\s]+@/i.test(withoutPlaceholders)) {
      throw new Error("Use placeholders for credentials. Fill in the account when creating the case.");
    }
    if (/\{\{|\}\}/.test(withoutPlaceholders)) throw new Error("Use placeholder names like {{page_url}}.");
    const sample = text.replace(placeholder, (_, name: string) => isSensitiveTemplateInput(name) ? sampleSecret : "");
    if (sample.includes(sampleSecret) && (
      key !== "testData" || extractCredentialsFromText(sample, () => "abcdef012345").text.includes(sampleSecret)
    )) {
      throw new Error("Put sensitive placeholders in labeled Test Data fields, such as Password: {{password}}.");
    }
    content[key] = text.trim();
  }
  if (!content.title || !content.precondition || !content.steps || !content.expected) {
    throw new Error("Enter the case title, preconditions, steps, and expected result.");
  }
  if (templatePlaceholders(content).length > 20) throw new Error("Use up to 20 placeholders per template.");
  return { name, scope, content };
}

export function fillCaseTemplate(content: TemplateContent, values: Record<string, string>): TemplateContent {
  for (const key of templatePlaceholders(content)) {
    const value = Object.hasOwn(values, key) ? values[key] : "";
    if (!value?.trim()) throw new Error(`Enter ${templatePlaceholderLabel(key).toLowerCase()}.`);
    if (/\r|\n|\{\{|\}\}/.test(value)) throw new Error("Enter one line per placeholder without placeholder markers.");
  }
  const filled = { ...content };
  for (const { key, label, limit } of templateFields) {
    filled[key] = content[key].replace(placeholder, (match, name: string, offset: number, source: string) => {
      const value = values[name]!;
      return source[offset - 1] === '"' && source[offset + match.length] === '"'
        ? JSON.stringify(value).slice(1, -1)
        : value;
    });
    if (filled[key].length > limit) throw new Error(`${label} is limited to ${limit} characters.`);
  }
  return filled;
}
