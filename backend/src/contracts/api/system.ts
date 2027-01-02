export interface SystemStatusResponse {
  checkedAt: string;
  workbenchStatus: "ready" | "attention";
  executionMode: "simulated" | "playwright-worker";
  worker: {
    playwrightPackageAvailable: boolean;
    chromiumInstalled: boolean;
    allowRepeatAuthorized: boolean;
    allowedOrigins: string[];
    headless: boolean;
    actionTimeoutMs: number;
    assertionTimeoutMs: number;
  };
  conversion: {
    aiMode: "assisted" | "disabled";
    browserMode: "strict" | "legacy";
    aiCredentialsConfigured: boolean;
  };
  integrations: {
    authConfigured: boolean;
    historyBackendConfigured: boolean;
    adminAuthorizationEnforced: boolean;
  };
  diagnostics: Array<{
    severity: "warning" | "info";
    message: string;
  }>;
}
