import type { QaCaseContent, QaCaseSnapshot } from "./contracts.ts";
import { applySocialSetup } from "./social-setup.js";

export type EnvironmentAuthMode = "none" | "login" | "zendesk_oauth";

export interface ProjectEnvironment {
    id: string;
    name: string;
    base_url: string;
    auth_mode: EnvironmentAuthMode;
    ticket_forms: Record<string, { value: string; original?: string }>;
}

export interface RunEnvironment extends ProjectEnvironment {
    sourceBaseUrl: string;
}

export interface EnvironmentLogin {
    username: string;
    password: string;
    originalUsername?: string;
}

export interface EnvironmentCredentials {
    login?: EnvironmentLogin;
    oauthToken?: string;
}

export const environmentLoginValues = {
    __QA_ENV_LOGIN_USERNAME__: "username",
    __QA_ENV_LOGIN_PASSWORD__: "password",
} as const;

export function environmentLoginField(value: string): keyof EnvironmentLogin | undefined {
    return Object.hasOwn(environmentLoginValues, value)
        ? environmentLoginValues[value as keyof typeof environmentLoginValues]
        : undefined;
}

export class ProjectEnvironmentError extends Error {}

export function normalizeEnvironmentBaseUrl(value: string): string | null {
    try {
        if (!/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return null;
        const url = new URL(value);
        if (url.username || url.password || value.includes("?") || value.includes("#")) return null;
        return url.origin + url.pathname.replace(/\/+$/, "");
    } catch {
        return null;
    }
}

const caseFields = ["steps", "testData", "expected", "precondition"] as const;
const absoluteUrl = /https?:\/\/[^\s"'<>`)\]},]+/gi;
const oauthVariable = /\{\{\s*(?:ZENDESK_OAUTH_KEY|ZENDESK_OAUTH_TOKEN|OAUTH_API_KEY|OAUTH_KEY)\s*\}\}/i;
const environmentVariablePattern = /\{\{\s*(?:BASE_URL|TICKET_FORM_[A-Z0-9_]+|ENV_USERNAME|ENV_PASSWORD)\s*\}\}/i;

export function caseUsesEnvironmentVariables(
    content: Pick<QaCaseContent, "steps" | "testData" | "expected" | "precondition" | "conversation">,
): boolean {
    if (content.conversation?.url && environmentVariablePattern.test(content.conversation.url)) {
        return true;
    }
    return caseFields.some((field) => environmentVariablePattern.test(content[field] ?? ""));
}

function resolveUrl(value: string, environment: RunEnvironment, oldForms: ReadonlyMap<string, string>): string {
    const trailing = value.match(/[.;]+$/)?.[0] ?? "";
    const raw = trailing ? value.slice(0, -trailing.length) : value;
    try {
        const url = new URL(raw);
        if (url.username || url.password) return value;
        const source = new URL(environment.sourceBaseUrl);
        const target = new URL(environment.base_url);
        const sourcePath = source.pathname.replace(/\/$/, "");
        const targetPath = target.pathname.replace(/\/$/, "");
        if (url.origin !== source.origin || (sourcePath && url.pathname !== sourcePath && !url.pathname.startsWith(`${sourcePath}/`))) return value;
        const suffix = url.pathname.slice(sourcePath.length);
        const query = url.search.replace(/([?&]ticket_form_id=)([^&]*)/g, (match, prefix: string, id: string) => {
            const replacement = oldForms.get(id);
            return replacement === undefined ? match : `${prefix}${encodeURIComponent(replacement)}`;
        });
        return `${target.origin}${targetPath}${suffix}${query}${url.hash}${trailing}`;
    } catch {
        return value;
    }
}

export function applyProjectEnvironment(content: QaCaseContent, environment: RunEnvironment, originalUsername?: string): QaCaseContent {
    content = applySocialSetup(content, environment.id);
    const resolved = { ...content };
    const oldForms = new Map(Object.values(environment.ticket_forms).flatMap(({ original, value }) => original ? [[original, value] as const] : []));

    for (const field of caseFields) {
        // Resolve legacy URLs before expanding explicit variables so the target is never rebased twice.
        const text = content[field].replace(absoluteUrl, (url) => resolveUrl(url, environment, oldForms));
        resolved[field] = text.replace(/\{\{\s*(BASE_URL|TICKET_FORM_[A-Z0-9_]+|ENV_USERNAME|ENV_PASSWORD|VAULT_CRED_[a-f0-9]{12,36})\s*\}\}/gi, (match, rawName: string, index: number) => {
            const name = rawName.toUpperCase();
            if (name === "BASE_URL") return environment.base_url;
            if (name.startsWith("TICKET_FORM_")) {
                const key = name.slice("TICKET_FORM_".length);
                const form = Object.hasOwn(environment.ticket_forms, key) ? environment.ticket_forms[key] : undefined;
                if (!form) throw new ProjectEnvironmentError(`Set ${match} in the selected environment's ticket forms.`);
                return form.value;
            }
            if (field !== "steps" && field !== "testData") throw new ProjectEnvironmentError("Use environment login variables only in fill steps or Test Data.");
            const preceding = text.slice(text.lastIndexOf("\n", index - 1) + 1, index);
            const legacyPassword = name.startsWith("VAULT_CRED_") && /\bpassword\b/i.test(preceding);
            if (name.startsWith("VAULT_CRED_") && !legacyPassword) {
                throw new ProjectEnvironmentError("This case uses a case-specific credential. Use a supported environment login variable for the target account.");
            }
            if (environment.auth_mode !== "login") throw new ProjectEnvironmentError("Set the selected environment's authentication to Browser login and enter the test account credentials.");
            return name === "ENV_USERNAME" ? "__QA_ENV_LOGIN_USERNAME__" : "__QA_ENV_LOGIN_PASSWORD__";
        });
        if (originalUsername && field === "testData") {
            resolved[field] = resolved[field].replace(/^(\s*(?:user(?:[ _-]?name)?|login|e-?mail(?: address)?)\s*:\s*)(.*)$/gim, (line, prefix: string, value: string) => (
                value.trim() === originalUsername || value.trim() === JSON.stringify(originalUsername)
                    ? `${prefix}__QA_ENV_LOGIN_USERNAME__` : line
            ));
        }
        if (originalUsername && field === "steps") {
            const quotedUsername = JSON.stringify(originalUsername);
            resolved[field] = resolved[field].split("\n").map((line) => {
                if (!/\b(?:fill|enter)\b/i.test(line) || !/user[ _-]?name|e-?mail|\blogin\b/i.test(line.replace(quotedUsername, ""))) return line;
                return line.replace(quotedUsername, '"__QA_ENV_LOGIN_USERNAME__"');
            }).join("\n");
        }
        if (oauthVariable.test(resolved[field]) && environment.auth_mode !== "zendesk_oauth") {
            throw new ProjectEnvironmentError("Set the selected environment's authentication to Zendesk OAuth and enter its access token.");
        }
    }
    if (content.conversation) {
        const url = content.conversation.url;
        resolved.conversation = {
            ...content.conversation,
            url: url.startsWith("{{BASE_URL}}")
                ? environment.base_url + url.slice("{{BASE_URL}}".length)
                : resolveUrl(url, environment, oldForms),
        };
    }
    return resolved;
}

export function projectEnvironmentRuntime(
    environment: RunEnvironment,
    credentials: EnvironmentCredentials,
    env: NodeJS.ProcessEnv,
    selection: readonly QaCaseSnapshot[] = [],
): NodeJS.ProcessEnv {
    const origin = new URL(environment.base_url).origin;
    const allowed = new Set((env.QA_ALLOWED_ORIGINS ?? "").split(",").map(value => normalizeEnvironmentBaseUrl(value.trim())));
    if (!allowed.has(origin)) {
        throw new ProjectEnvironmentError(`The selected environment (${origin}) must be in the server's QA_ALLOWED_ORIGINS.`);
    }
    const origins = [origin];
    const seenOrigins = new Set(origins);
    for (const item of selection) {
        const setupUrl = item.content.socialSetup?.[environment.id]?.url;
        if (!setupUrl) continue;
        try {
            const setupOrigin = new URL(setupUrl).origin;
            if (allowed.has(setupOrigin) && !seenOrigins.has(setupOrigin)) {
                seenOrigins.add(setupOrigin);
                origins.push(setupOrigin);
            }
        } catch {
            // ignore malformed URL
        }
    }
    const runtime: NodeJS.ProcessEnv = { ...env, QA_ALLOWED_ORIGINS: origins.join(","), QA_TARGET_ENVIRONMENT: environment.name };
    delete runtime.QA_STORAGE_STATE;
    delete runtime.QA_IDENTITY_STORAGE_STATES;
    delete runtime.QA_ZENDESK_OAUTH_TOKEN;
    if (credentials.oauthToken) runtime.QA_ZENDESK_OAUTH_TOKEN = credentials.oauthToken;
    return runtime;
}

export function applyEnvironmentToSelection(selection: readonly QaCaseSnapshot[], environment: RunEnvironment, originalUsername?: string): QaCaseSnapshot[] {
    return selection.map((item) => {
        if (item.content.skipReason?.trim()) return item;
        try {
            return { ...item, content: applyProjectEnvironment(item.content, environment, originalUsername) };
        } catch (error) {
            if (!(error instanceof ProjectEnvironmentError)) throw error;
            throw new ProjectEnvironmentError(`${item.key}: ${error.message}`);
        }
    });
}
