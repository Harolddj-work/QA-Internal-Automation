export type AuthIdentifierMode = "email" | "email-or-username";

export type UserRole = "user" | "admin";

export type AuthErrorCode =
  | "NOT_CONFIGURED"
  | "INVALID_CREDENTIALS"
  | "ACCOUNT_INACTIVE"
  | "PROFILE_MISSING"
  | "SESSION_EXPIRED"
  | "NETWORK_ERROR"
  | "SERVICE_UNAVAILABLE"
  | "VALIDATION_ERROR"
  | "UNEXPECTED_ERROR";

export interface AuthProfile {
  id: string;
  email: string;
  display_name: string | null;
  role: UserRole;
  is_active: boolean;
}

export interface AuthUser {
  id: string;
  identifier: string;
  displayName?: string;
  email?: string;
  role?: UserRole | string;
  isActive?: boolean;
}

export type AuthSessionState =
  | {
      status: "loading";
      user: null;
      profile?: null;
    }
  | {
      status: "unconfigured";
      user: null;
      profile?: null;
      message: string;
    }
  | {
      status: "authenticated";
      user: AuthUser;
      profile?: AuthProfile | null;
    }
  | {
      status: "unauthenticated";
      user: null;
      profile?: null;
      reason: "none" | "signed-out" | "session-expired";
    }
  | {
      status: "inactive";
      user: null;
      profile?: null;
      message: string;
    }
  | {
      status: "error";
      user: null;
      profile?: null;
      message: string;
    };

export interface SignInCredentials {
  identifier: string;
  password: string;
}

export type SignInResult =
  | {
      ok: true;
      user: AuthUser;
      redirectTo: string;
    }
  | {
      ok: false;
      code: AuthErrorCode;
      message: string;
    };

export type SignOutResult =
  | {
      ok: true;
    }
  | {
      ok: false;
      code: AuthErrorCode;
      message: string;
    };

export interface AuthService {
  isConfigured(): boolean;
  getIdentifierMode(): AuthIdentifierMode;
  signIn(
    credentials: SignInCredentials,
    options?: { nextPath?: string | null },
  ): Promise<SignInResult>;
  getSession(): Promise<AuthSessionState>;
  signOut(): Promise<SignOutResult>;
}
