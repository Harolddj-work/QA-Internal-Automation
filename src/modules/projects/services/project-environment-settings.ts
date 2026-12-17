import {
  normalizeEnvironmentBaseUrl,
  type EnvironmentCredentials,
  type ProjectEnvironment,
} from "../../../../apps/worker/src/qa/project-environment.ts";

export const projectEnvironmentColumns = "id,name,base_url,auth_mode,ticket_forms";

export interface CaseEnvironmentVariable {
  token: string;
  label: string;
  credential?: boolean;
}

export function projectCaseEnvironmentOptions(environments: readonly ProjectEnvironment[]) {
  const variables: CaseEnvironmentVariable[] = [];
  if (environments.length > 0) {
    variables.push({ token: "{{BASE_URL}}", label: "Base URL" });
  }

  const forms = new Set(environments.flatMap((environment) => Object.keys(environment.ticket_forms)));
  for (const name of [...forms].sort()) {
    variables.push({ token: `{{TICKET_FORM_${name}}}`, label: `Ticket form · ${name}` });
  }
  if (environments.some((environment) => environment.auth_mode === "login")) {
    variables.push(
      { token: "{{ENV_USERNAME}}", label: "Test account username", credential: true },
      { token: "{{ENV_PASSWORD}}", label: "Test account password", credential: true },
    );
  }
  if (environments.some((environment) => environment.auth_mode === "zendesk_oauth")) {
    variables.push({ token: "{{ZENDESK_OAUTH_KEY}}", label: "Zendesk OAuth access token", credential: true });
  }

  return {
    environments: environments.map(({ id, name, base_url }) => ({ id, name, base_url })),
    environmentVariables: variables,
  };
}

export function parseEnvironmentSettings(id: string, input: Record<string, unknown>) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 100) throw new Error("Enter an environment name of 1 to 100 characters.");
  const base_url = parseBaseUrl(input.baseUrl);
  const sourceBaseUrl = input.sourceBaseUrl ? parseBaseUrl(input.sourceBaseUrl) : null;
  const auth_mode = input.authMode;
  if (auth_mode !== "none" && auth_mode !== "login" && auth_mode !== "zendesk_oauth") {
    throw new Error("Choose an authentication mode.");
  }
  const ticket_forms: ProjectEnvironment["ticket_forms"] = {};
  const forms = typeof input.ticketForms === "string" ? input.ticketForms.trim() : "";
  if (forms.length > 4000) throw new Error("Keep ticket form mappings within 4,000 characters.");
  const originalIds = new Set<string>();
  for (const line of forms.split(/\r?\n/).filter((entry) => entry.trim())) {
    const mapping = line.trim().match(/^([A-Z][A-Z0-9_]{0,39})\s*=\s*([a-zA-Z0-9_-]{1,80})(?:\s*,\s*([a-zA-Z0-9_-]{1,80}))?$/i);
    if (!mapping) throw new Error("Enter each ticket form as NAME=target ID or NAME=target ID,original ID.");
    const key = mapping[1]!.toUpperCase();
    const value = mapping[2]!;
    const original = mapping[3];
    if (Object.hasOwn(ticket_forms, key) || (original && originalIds.has(original))) throw new Error("Use each ticket form name and original ID once.");
    if (original) originalIds.add(original);
    ticket_forms[key] = { value, ...(original ? { original } : {}) };
  }
  const credentials: EnvironmentCredentials = {};
  if (auth_mode === "login") {
    const username = typeof input.username === "string" ? input.username.trim() : "";
    const password = typeof input.password === "string" ? input.password : "";
    const originalUsername = typeof input.originalUsername === "string" ? input.originalUsername.trim() : "";
    if (username || password || originalUsername) {
      if (!username || !password || username.length > 320 || originalUsername.length > 320 || password.length > 2048) throw new Error("Enter both the test account username and password.");
      credentials.login = { username, password, ...(originalUsername ? { originalUsername } : {}) };
    }
  }
  if (auth_mode === "zendesk_oauth") {
    if (!/^https:\/\/[a-z0-9-]+\.zendesk\.com(?:\/|$)/i.test(base_url)) throw new Error("Zendesk OAuth requires an HTTPS Zendesk Base URL.");
    const token = typeof input.oauthToken === "string" ? input.oauthToken.trim().replace(/^Bearer\s+/i, "") : "";
    if (token) {
      if (token.length > 4096 || !/^[\w.+/~=-]+$/.test(token)) throw new Error("Enter a valid Zendesk access token.");
      credentials.oauthToken = token;
    }
  }
  const environment: ProjectEnvironment = { id, name, base_url, auth_mode, ticket_forms };
  return { environment, sourceBaseUrl, credentials: credentials.login || credentials.oauthToken ? credentials : null };
}

export function parseBaseUrl(value: unknown): string {
  const url = typeof value === "string" && value.length <= 2048 ? normalizeEnvironmentBaseUrl(value.trim()) : null;
  if (!url) throw new Error("Enter an HTTP(S) Base URL without a query, fragment, or embedded credentials.");
  return url;
}
