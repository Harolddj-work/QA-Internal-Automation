import { getAuthServiceConfig } from "../../../config/env.ts";
import type {
  AuthIdentifierMode,
  AuthService,
  AuthSessionState,
  AuthUser,
  SignInCredentials,
  SignInResult,
  SignOutResult,
} from "../../../shared/types/auth.ts";
import {
  resolveSafeRedirectPath,
  validateSignInCredentials,
} from "./auth-validation.ts";

export interface AuthApiEndpoints {
  /** Expected contract: POST { identifier, password } -> { user: AuthUser, redirectTo?: string } */
  signInPath: string;
  /** Expected contract: GET -> { authenticated: boolean, user?: AuthUser } */
  sessionPath: string;
  /** Expected contract: POST -> 200/204 */
  signOutPath: string;
}

export const DEFAULT_AUTH_ENDPOINTS: AuthApiEndpoints = {
  signInPath: "/auth/login",
  sessionPath: "/auth/session",
  signOutPath: "/auth/logout",
};

export interface CreateAuthServiceOptions {
  baseUrl?: string;
  identifierMode?: AuthIdentifierMode;
  endpoints?: Partial<AuthApiEndpoints>;
  fetchFn?: typeof fetch;
}

function parseAuthUser(candidate: unknown): AuthUser | null {
  if (!candidate || typeof candidate !== "object") {
    return null;
  }
  const obj = candidate as Record<string, unknown>;
  const rawId = obj.id;
  const rawIdentifier =
    obj.identifier ?? obj.email ?? obj.username ?? obj.displayName;

  if (
    (typeof rawId !== "string" && typeof rawId !== "number") ||
    typeof rawIdentifier !== "string" ||
    rawIdentifier.trim().length === 0
  ) {
    return null;
  }

  return {
    id: String(rawId),
    identifier: rawIdentifier.trim(),
    displayName:
      typeof obj.displayName === "string" ? obj.displayName : undefined,
    email: typeof obj.email === "string" ? obj.email : undefined,
    role: typeof obj.role === "string" ? obj.role : undefined,
  };
}

async function safeParseJson(
  response: Response,
): Promise<Record<string, unknown> | null> {
  try {
    const data: unknown = await response.json();
    if (data && typeof data === "object" && !Array.isArray(data)) {
      return data as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Creates a frontend authentication adapter ready to connect to a backend
 * authentication service via HttpOnly session cookies (`credentials: "include"`).
 *
 * When `baseUrl` is not configured, no credentials are accepted and no fake
 * authentication success is ever returned.
 */
export function createAuthService(
  options?: CreateAuthServiceOptions,
): AuthService {
  const normalizedBaseUrl = (options?.baseUrl ?? "").trim().replace(/\/+$/, "");
  const identifierMode: AuthIdentifierMode =
    options?.identifierMode ?? "email-or-username";
  const endpoints: AuthApiEndpoints = {
    ...DEFAULT_AUTH_ENDPOINTS,
    ...options?.endpoints,
  };

  const getFetch = (): typeof fetch | null => {
    if (options?.fetchFn) {
      return options.fetchFn;
    }
    if (typeof globalThis.fetch === "function") {
      return globalThis.fetch.bind(globalThis);
    }
    return null;
  };

  const buildUrl = (path: string): string => {
    const cleanPath = path.startsWith("/") ? path : `/${path}`;
    return `${normalizedBaseUrl}${cleanPath}`;
  };

  return {
    isConfigured(): boolean {
      return normalizedBaseUrl.length > 0;
    },

    getIdentifierMode(): AuthIdentifierMode {
      return identifierMode;
    },

    async signIn(
      credentials: SignInCredentials,
      signInOptions?: { nextPath?: string | null },
    ): Promise<SignInResult> {
      const validation = validateSignInCredentials(credentials, identifierMode);
      if (!validation.valid) {
        const firstMsg =
          validation.errors.identifier ??
          validation.errors.password ??
          "Check your sign-in details.";
        return {
          ok: false,
          code: "VALIDATION_ERROR",
          message: firstMsg,
        };
      }

      if (!normalizedBaseUrl) {
        return {
          ok: false,
          code: "NOT_CONFIGURED",
          message:
            "Backend authentication is not configured yet. Set NEXT_PUBLIC_AUTH_API_BASE_URL to connect an authentication endpoint.",
        };
      }

      const fetchImpl = getFetch();
      if (!fetchImpl) {
        return {
          ok: false,
          code: "SERVICE_UNAVAILABLE",
          message: "HTTP client is unavailable in this environment.",
        };
      }

      let response: Response;
      try {
        response = await fetchImpl(buildUrl(endpoints.signInPath), {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            identifier: validation.trimmedIdentifier,
            password: credentials.password,
          }),
        });
      } catch {
        return {
          ok: false,
          code: "NETWORK_ERROR",
          message:
            "Unable to reach the authentication service. Check your network connection or backend availability.",
        };
      }

      const body = await safeParseJson(response);

      if (response.status === 401 || response.status === 403) {
        const backendCode =
          typeof body?.code === "string" ? body.code.toUpperCase() : "";
        if (backendCode === "SESSION_EXPIRED") {
          return {
            ok: false,
            code: "SESSION_EXPIRED",
            message: "Your session has expired. Please sign in again.",
          };
        }
        return {
          ok: false,
          code: "INVALID_CREDENTIALS",
          message: "Invalid email/username or password.",
        };
      }

      if (
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504
      ) {
        return {
          ok: false,
          code: "SERVICE_UNAVAILABLE",
          message:
            "The authentication service is temporarily unavailable. Please try again shortly.",
        };
      }

      if (!response.ok) {
        return {
          ok: false,
          code: "UNEXPECTED_ERROR",
          message:
            "Sign-in could not be completed due to an unexpected response. Please try again.",
        };
      }

      const user = parseAuthUser(body?.user ?? body);
      if (!user) {
        return {
          ok: false,
          code: "UNEXPECTED_ERROR",
          message:
            "Authentication endpoint returned an unrecognized user payload.",
        };
      }

      const backendRedirect =
        typeof body?.redirectTo === "string" ? body.redirectTo : undefined;
      const redirectTo = resolveSafeRedirectPath(
        signInOptions?.nextPath ?? backendRedirect,
        "/dashboard",
      );

      return {
        ok: true,
        user,
        redirectTo,
      };
    },

    async getSession(): Promise<AuthSessionState> {
      if (!normalizedBaseUrl) {
        return {
          status: "unconfigured",
          user: null,
          message:
            "Backend authentication endpoint is not configured.",
        };
      }

      const fetchImpl = getFetch();
      if (!fetchImpl) {
        return {
          status: "unauthenticated",
          user: null,
          reason: "none",
        };
      }

      try {
        const response = await fetchImpl(buildUrl(endpoints.sessionPath), {
          method: "GET",
          credentials: "include",
          headers: { Accept: "application/json" },
        });

        if (response.status === 401) {
          const body = await safeParseJson(response);
          const backendCode =
            typeof body?.code === "string" ? body.code.toUpperCase() : "";
          return {
            status: "unauthenticated",
            user: null,
            reason:
              backendCode === "SESSION_EXPIRED" ? "session-expired" : "none",
          };
        }

        if (!response.ok) {
          return {
            status: "unauthenticated",
            user: null,
            reason: "none",
          };
        }

        const body = await safeParseJson(response);
        const user = parseAuthUser(body?.user ?? body);
        if (body?.authenticated === false || !user) {
          return {
            status: "unauthenticated",
            user: null,
            reason: "none",
          };
        }

        return {
          status: "authenticated",
          user,
        };
      } catch {
        return {
          status: "unauthenticated",
          user: null,
          reason: "none",
        };
      }
    },

    async signOut(): Promise<SignOutResult> {
      if (!normalizedBaseUrl) {
        return {
          ok: false,
          code: "NOT_CONFIGURED",
          message: "Backend authentication is not configured.",
        };
      }

      const fetchImpl = getFetch();
      if (!fetchImpl) {
        return {
          ok: false,
          code: "SERVICE_UNAVAILABLE",
          message: "HTTP client is unavailable in this environment.",
        };
      }

      try {
        const response = await fetchImpl(buildUrl(endpoints.signOutPath), {
          method: "POST",
          credentials: "include",
        });
        if (!response.ok) {
          return {
            ok: false,
            code: "UNEXPECTED_ERROR",
            message: "Unable to complete sign-out. Please try again.",
          };
        }
        return { ok: true };
      } catch {
        return {
          ok: false,
          code: "NETWORK_ERROR",
          message: "Network error while signing out.",
        };
      }
    },
  };
}

const initialConfig = getAuthServiceConfig();

export const authService: AuthService = createAuthService({
  baseUrl: initialConfig.apiBaseUrl,
  identifierMode: initialConfig.identifierMode,
});
