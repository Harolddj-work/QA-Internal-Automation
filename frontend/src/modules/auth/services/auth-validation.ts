import type { AuthIdentifierMode } from "../../../shared/types/auth.ts";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{2,128}$/;

export interface SignInFormErrors {
  identifier?: string;
  password?: string;
}

export type SignInValidationResult =
  | {
      valid: true;
      trimmedIdentifier: string;
    }
  | {
      valid: false;
      errors: SignInFormErrors;
    };

/**
 * Validates login form fields without logging or mutating the password.
 */
export function validateSignInCredentials(
  input: { identifier: string; password: string },
  identifierMode: AuthIdentifierMode = "email-or-username",
): SignInValidationResult {
  const trimmedIdentifier = input.identifier.trim();
  const errors: SignInFormErrors = {};

  if (!trimmedIdentifier) {
    errors.identifier =
      identifierMode === "email"
        ? "Enter your email address."
        : "Enter your email address or username.";
  } else if (identifierMode === "email") {
    if (!EMAIL_PATTERN.test(trimmedIdentifier)) {
      errors.identifier = "Enter a valid email address (for example, name@company.com).";
    }
  } else if (trimmedIdentifier.includes("@")) {
    if (!EMAIL_PATTERN.test(trimmedIdentifier)) {
      errors.identifier = "Enter a valid email address or a valid username.";
    }
  } else if (!USERNAME_PATTERN.test(trimmedIdentifier)) {
    errors.identifier =
      "Username must be at least 2 characters and contain only letters, numbers, '.', '_', or '-'.";
  }

  if (input.password.length === 0) {
    errors.password = "Enter your password.";
  }

  if (errors.identifier || errors.password) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    trimmedIdentifier,
  };
}

/**
 * Restricts post-login redirects to safe internal application routes,
 * blocking external URLs, protocol-relative URLs, and login redirect loops.
 */
export function resolveSafeRedirectPath(
  candidate: string | null | undefined,
  fallback = "/dashboard",
): string {
  if (!candidate) {
    return fallback;
  }
  const trimmed = candidate.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    trimmed.includes("\\") ||
    trimmed.toLowerCase().startsWith("/login")
  ) {
    return fallback;
  }
  return trimmed;
}

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export interface PasswordSetupFormErrors {
  password?: string;
  confirmPassword?: string;
}

export type PasswordSetupValidationResult =
  | { valid: true }
  | { valid: false; errors: PasswordSetupFormErrors };

/**
 * Validates initial password setup without trimming or logging password values.
 */
export function validatePasswordSetup(input: {
  password: string;
  confirmPassword: string;
}): PasswordSetupValidationResult {
  const errors: PasswordSetupFormErrors = {};

  if (input.password.length === 0) {
    errors.password = "Enter a password.";
  } else if (input.password.length < PASSWORD_MIN_LENGTH) {
    errors.password = `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  } else if (input.password.length > PASSWORD_MAX_LENGTH) {
    errors.password = `Password must be ${PASSWORD_MAX_LENGTH} characters or fewer.`;
  }

  if (input.confirmPassword.length === 0) {
    errors.confirmPassword = "Confirm your password.";
  } else if (input.password !== input.confirmPassword) {
    errors.confirmPassword = "Passwords do not match.";
  }

  if (errors.password || errors.confirmPassword) {
    return { valid: false, errors };
  }

  return { valid: true };
}
