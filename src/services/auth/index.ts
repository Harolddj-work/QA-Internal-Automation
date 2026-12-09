export {
  createAuthService,
  DEFAULT_AUTH_ENDPOINTS,
  authService,
} from "./auth-service.ts";
export type {
  AuthApiEndpoints,
  CreateAuthServiceOptions,
} from "./auth-service.ts";
export {
  resolveSafeRedirectPath,
  validateSignInCredentials,
} from "./auth-validation.ts";
export type {
  SignInFormErrors,
  SignInValidationResult,
} from "./auth-validation.ts";
