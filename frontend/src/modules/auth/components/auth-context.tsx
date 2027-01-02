"use client";

import * as React from "react";
import {
  getSupabaseBrowserClientSafe,
  isSupabaseAuthConfigured,
  mapSupabaseAuthError,
  resolveUserProfile,
} from "@/modules/auth/services/supabase-auth";
import type {
  AuthProfile,
  AuthSessionState,
  AuthUser,
  SignOutResult,
} from "@/shared/types";

export interface AuthSessionContextValue {
  session: AuthSessionState;
  profile: AuthProfile | null;
  isChecking: boolean;
  isConfigured: boolean;
  refreshSession: () => Promise<AuthSessionState>;
  setAuthenticatedUser: (user: AuthUser, profile?: AuthProfile | null) => void;
  setInactiveAccount: (message?: string) => void;
  signOut: () => Promise<SignOutResult>;
}

const AUTH_SESSION_CONTEXT_KEY = Symbol.for("qa.authSessionContext");

type GlobalWithAuthSessionContext = typeof globalThis & {
  [AUTH_SESSION_CONTEXT_KEY]?: React.Context<AuthSessionContextValue | null>;
};

// Keep a single Context identity across webpack HMR / Fast Refresh module
// re-evaluations so consumers (e.g. WorkbenchHeader) always resolve the active
// AuthSessionProvider mounted in RootLayout.
const globalWithAuth = globalThis as GlobalWithAuthSessionContext;
const AuthSessionContext: React.Context<AuthSessionContextValue | null> =
  globalWithAuth[AUTH_SESSION_CONTEXT_KEY] ??
  (globalWithAuth[AUTH_SESSION_CONTEXT_KEY] =
    React.createContext<AuthSessionContextValue | null>(null));

const DEFAULT_INACTIVE_MESSAGE =
  "Your account is inactive and cannot access the workbench. Contact an administrator.";

export function AuthSessionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const isConfigured = isSupabaseAuthConfigured();

  const [session, setSession] = React.useState<AuthSessionState>(() =>
    isConfigured
      ? { status: "loading", user: null, profile: null }
      : {
          status: "unconfigured",
          user: null,
          profile: null,
          message: "Supabase authentication is not configured.",
        },
  );

  const mountedRef = React.useRef(true);
  const requestSeqRef = React.useRef(0);
  const preserveInactiveRef = React.useRef(false);

  const applyVerifiedSession = React.useCallback(
    (next: AuthSessionState, requestSeq: number) => {
      if (!mountedRef.current || requestSeq !== requestSeqRef.current) {
        return;
      }
      if (next.status === "inactive") {
        preserveInactiveRef.current = true;
      }
      setSession(next);
    },
    [],
  );

  const loadSupabaseAuthState = React.useCallback(async (): Promise<{
    next: AuthSessionState;
    requestSeq: number;
  }> => {
    const requestSeq = ++requestSeqRef.current;

    const clientResult = getSupabaseBrowserClientSafe();
    if (!clientResult.ok) {
      return {
        requestSeq,
        next: {
          status: "unconfigured",
          user: null,
          profile: null,
          message: clientResult.message,
        },
      };
    }

    const supabase = clientResult.client;

    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) {
        const lower = userError.message.toLowerCase();
        if (
          lower.includes("auth session missing") ||
          lower.includes("session_not_found") ||
          userError.status === 400 ||
          userError.status === 401 ||
          userError.status === 403
        ) {
          return {
            requestSeq,
            next: preserveInactiveRef.current
              ? {
                  status: "inactive",
                  user: null,
                  profile: null,
                  message: DEFAULT_INACTIVE_MESSAGE,
                }
              : {
                  status: "unauthenticated",
                  user: null,
                  profile: null,
                  reason: "none",
                },
          };
        }

        const mapped = mapSupabaseAuthError(userError);
        return {
          requestSeq,
          next: {
            status: "error",
            user: null,
            profile: null,
            message: mapped.message,
          },
        };
      }

      if (!user) {
        return {
          requestSeq,
          next: preserveInactiveRef.current
            ? {
                status: "inactive",
                user: null,
                profile: null,
                message: DEFAULT_INACTIVE_MESSAGE,
              }
            : {
                status: "unauthenticated",
                user: null,
                profile: null,
                reason: "none",
              },
        };
      }

      preserveInactiveRef.current = false;
      const resolved = await resolveUserProfile(supabase, user);

      if (resolved.status === "inactive") {
        return {
          requestSeq,
          next: {
            status: "inactive",
            user: null,
            profile: null,
            message: resolved.message,
          },
        };
      }

      if (resolved.status === "error") {
        return {
          requestSeq,
          next: {
            status: "error",
            user: null,
            profile: null,
            message: resolved.message,
          },
        };
      }

      return {
        requestSeq,
        next: {
          status: "authenticated",
          user: resolved.user,
          profile: resolved.profile,
        },
      };
    } catch (error) {
      const mapped = mapSupabaseAuthError(error);
      return {
        requestSeq,
        next: {
          status: "error",
          user: null,
          profile: null,
          message: mapped.message,
        },
      };
    }
  }, []);

  const refreshSession = React.useCallback(async (): Promise<AuthSessionState> => {
    const { next, requestSeq } = await loadSupabaseAuthState();
    applyVerifiedSession(next, requestSeq);
    return next;
  }, [applyVerifiedSession, loadSupabaseAuthState]);

  React.useEffect(() => {
    mountedRef.current = true;
    const clientResult = getSupabaseBrowserClientSafe();
    if (!clientResult.ok) {
      return () => {
        mountedRef.current = false;
      };
    }

    const supabase = clientResult.client;
    let scheduledTimer: ReturnType<typeof setTimeout> | null = null;

    void loadSupabaseAuthState().then(({ next, requestSeq }) => {
      applyVerifiedSession(next, requestSeq);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mountedRef.current) {
        return;
      }

      if (event === "SIGNED_OUT" || !nextSession?.user) {
        requestSeqRef.current += 1;
        if (preserveInactiveRef.current) {
          setSession({
            status: "inactive",
            user: null,
            profile: null,
            message: DEFAULT_INACTIVE_MESSAGE,
          });
          return;
        }
        setSession({
          status: "unauthenticated",
          user: null,
          profile: null,
          reason: event === "SIGNED_OUT" ? "signed-out" : "none",
        });
        return;
      }

      // Defer profile queries outside the auth callback to prevent Supabase lock deadlocks.
      preserveInactiveRef.current = false;
      if (scheduledTimer !== null) {
        clearTimeout(scheduledTimer);
      }
      scheduledTimer = setTimeout(() => {
        scheduledTimer = null;
        if (mountedRef.current) {
          void loadSupabaseAuthState().then(({ next, requestSeq }) => {
            applyVerifiedSession(next, requestSeq);
          });
        }
      }, 0);
    });

    return () => {
      mountedRef.current = false;
      if (scheduledTimer !== null) {
        clearTimeout(scheduledTimer);
      }
      subscription.unsubscribe();
    };
  }, [applyVerifiedSession, loadSupabaseAuthState]);

  const setAuthenticatedUser = React.useCallback(
    (user: AuthUser, profile?: AuthProfile | null) => {
      preserveInactiveRef.current = false;
      requestSeqRef.current += 1;
      setSession({
        status: "authenticated",
        user,
        profile: profile ?? null,
      });
    },
    [],
  );

  const setInactiveAccount = React.useCallback((message?: string) => {
    preserveInactiveRef.current = true;
    requestSeqRef.current += 1;
    setSession({
      status: "inactive",
      user: null,
      profile: null,
      message: message || DEFAULT_INACTIVE_MESSAGE,
    });
  }, []);

  const signOut = React.useCallback(async (): Promise<SignOutResult> => {
    preserveInactiveRef.current = false;
    const clientResult = getSupabaseBrowserClientSafe();
    if (!clientResult.ok) {
      return {
        ok: false,
        code: clientResult.code,
        message: clientResult.message,
      };
    }

    try {
      const { error } = await clientResult.client.auth.signOut();
      if (error) {
        const mapped = mapSupabaseAuthError(error);
        return {
          ok: false,
          code: mapped.code,
          message: "Unable to sign out right now. Please try again.",
        };
      }

      requestSeqRef.current += 1;
      setSession({
        status: "unauthenticated",
        user: null,
        profile: null,
        reason: "signed-out",
      });
      return { ok: true };
    } catch (error) {
      const mapped = mapSupabaseAuthError(error);
      return {
        ok: false,
        code: mapped.code,
        message:
          mapped.code === "NETWORK_ERROR"
            ? mapped.message
            : "Unable to sign out right now. Please try again.",
      };
    }
  }, []);

  const profile =
    session.status === "authenticated" ? (session.profile ?? null) : null;
  const isChecking = session.status === "loading";

  const value = React.useMemo<AuthSessionContextValue>(
    () => ({
      session,
      profile,
      isChecking,
      isConfigured,
      refreshSession,
      setAuthenticatedUser,
      setInactiveAccount,
      signOut,
    }),
    [
      session,
      profile,
      isChecking,
      isConfigured,
      refreshSession,
      setAuthenticatedUser,
      setInactiveAccount,
      signOut,
    ],
  );

  return (
    <AuthSessionContext.Provider value={value}>
      {children}
    </AuthSessionContext.Provider>
  );
}

export function useAuthSession(): AuthSessionContextValue {
  const ctx = React.useContext(AuthSessionContext);
  if (!ctx) {
    throw new Error("useAuthSession must be used within an AuthSessionProvider");
  }
  return ctx;
}
