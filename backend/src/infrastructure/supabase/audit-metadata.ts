const SENSITIVE_KEY_PATTERN =
  /password|secret|token|apikey|api_key|access_key|private_key|authorization|cookie|credential|signature_data|bearer|session_id/i;

const SENSITIVE_VALUE_PATTERN =
  /^(?:Bearer\s+\S+|data:image\/[^;]+;base64,.{40,})/i;

function sanitizeValue(value: unknown, depth: number): unknown {
  if (depth > 8) return "[Truncated]";
  if (value === null || value === undefined) return value;

  if (typeof value === "string") {
    if (SENSITIVE_VALUE_PATTERN.test(value.trim())) {
      return "[Redacted]";
    }
    return value;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeValue(entry, depth + 1));
  }

  if (typeof value === "object") {
    const clean: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        continue;
      }
      clean[key] = sanitizeValue(entry, depth + 1);
    }
    return clean;
  }

  return undefined;
}

/**
 * Recursively removes sensitive keys and secret-like values from audit metadata
 * before transmitting records to client contexts.
 */
export function sanitizeAuditMetadata(
  raw: unknown,
): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const result = sanitizeValue(raw, 0);
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return {};
  }
  return result as Record<string, unknown>;
}
