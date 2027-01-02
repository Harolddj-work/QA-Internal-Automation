import { openResponse, sealResponse } from "./sealed-response.ts";
import type { EnvironmentCredentials, ProjectEnvironment } from "./project-environment.ts";

function context(projectId: string, environment: ProjectEnvironment): string {
    return `project-environment:${projectId.toLowerCase()}:${environment.id.toLowerCase()}:${environment.base_url}:${environment.auth_mode}`;
}

export function sealEnvironmentCredentials(credentials: EnvironmentCredentials, secret: string, projectId: string, environment: ProjectEnvironment): string {
    return sealResponse(JSON.stringify(credentials), secret, context(projectId, environment));
}

export function readEnvironmentCredentials(envelope: string | null, secret: string, projectId: string, environment: ProjectEnvironment): EnvironmentCredentials {
    if (environment.auth_mode === "none") return {};
    try {
        const credentials = JSON.parse(openResponse(envelope ?? "", secret, context(projectId, environment))) as EnvironmentCredentials;
        if (environment.auth_mode === "login" && typeof credentials.login?.username === "string" && credentials.login.username
            && typeof credentials.login.password === "string" && credentials.login.password) return { login: credentials.login };
        if (environment.auth_mode === "zendesk_oauth" && typeof credentials.oauthToken === "string" && credentials.oauthToken) return { oauthToken: credentials.oauthToken };
    } catch {
        // Keep envelope and credential data out of caller-facing errors.
    }
    throw new Error("The selected environment's credentials are unavailable. Save its authentication settings again.");
}
