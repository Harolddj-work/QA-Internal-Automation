const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidAutomationRunId(runId: string): boolean {
  return UUID_PATTERN.test(runId);
}
