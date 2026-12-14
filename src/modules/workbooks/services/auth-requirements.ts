import type { ParsedWorkbookResult } from "@/shared/types";

export const TWO_FACTOR_TIMEOUT_MS = 120_000;
export const PROTECTED_KEY_VISIBLE_PREFIX = 5;

const ZENDESK_OAUTH_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  {
    pattern: /zendesk[\s_-]*(?:oauth|o-auth)/i,
    label: "Zendesk OAuth mentioned in workbook",
  },
  {
    pattern: /(?:oauth|o-auth)[\s_-]*(?:api[\s_-]*key|access[\s_-]*token|token|bearer)[\s\S]{0,60}zendesk|zendesk[\s\S]{0,60}(?:oauth|o-auth)[\s_-]*(?:api[\s_-]*key|access[\s_-]*token|token|bearer)/i,
    label: "Zendesk OAuth token/API key reference",
  },
  {
    pattern: /\{\{\s*(?:ZENDESK_OAUTH_KEY|ZENDESK_OAUTH_TOKEN|OAUTH_API_KEY|OAUTH_KEY)\s*\}\}/i,
    label: "Zendesk OAuth key placeholder",
  },
  {
    pattern: /\buse\s+(?:the\s+)?zendesk\s+oauth\b|\bvia\s+zendesk\s+oauth\b|\bauthenticate\s+(?:with|using)\s+zendesk\s+oauth\b/i,
    label: "Zendesk OAuth authentication step",
  },
];

export interface WorkbookAuthRequirements {
  requiresZendeskOAuth: boolean;
  matchedSignals: string[];
  zendeskSubdomain: string | null;
}

const ZENDESK_SUBDOMAIN_URL_PATTERN = /https?:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.zendesk\.com\b/i;

/**
 * Inspects parsed workbook text to determine whether test steps, pre-conditions,
 * or test data require a Zendesk OAuth API key and extracts the Zendesk subdomain if present.
 */
export function detectWorkbookAuthRequirementsFromTexts(
  texts: Iterable<string>,
): WorkbookAuthRequirements {
  const matched = new Set<string>();
  let zendeskSubdomain: string | null = null;

  for (const raw of texts) {
    if (!raw || raw.trim().length === 0) continue;
    if (!zendeskSubdomain) {
      const subMatch = raw.match(ZENDESK_SUBDOMAIN_URL_PATTERN);
      if (subMatch?.[1]) {
        zendeskSubdomain = subMatch[1].toLowerCase();
      }
    }
    for (const entry of ZENDESK_OAUTH_PATTERNS) {
      if (entry.pattern.test(raw)) {
        matched.add(entry.label);
      }
    }
  }

  return {
    requiresZendeskOAuth: matched.size > 0,
    matchedSignals: Array.from(matched),
    zendeskSubdomain,
  };
}

export function detectWorkbookAuthRequirements(
  parsed: ParsedWorkbookResult | null,
): WorkbookAuthRequirements {
  if (!parsed) {
    return { requiresZendeskOAuth: false, matchedSignals: [], zendeskSubdomain: null };
  }

  const cells: string[] = [];
  for (const worksheet of Object.values(parsed.worksheets)) {
    for (const row of worksheet.rows) {
      for (const cell of row) {
        if (typeof cell === "string" && cell.trim().length > 0) {
          cells.push(cell);
        }
      }
    }
  }

  return detectWorkbookAuthRequirementsFromTexts(cells);
}

/**
 * Masks a sensitive key so only the first `visiblePrefix` (default 5) characters
 * remain visible, replacing every remaining character with a bullet.
 */
export function maskSecretKeepPrefix(
  value: string,
  visiblePrefix: number = PROTECTED_KEY_VISIBLE_PREFIX,
): string {
  if (!value) return "";
  const safePrefix = Math.max(0, Math.floor(visiblePrefix));
  if (value.length <= safePrefix) {
    return value;
  }
  return `${value.slice(0, safePrefix)}${"•".repeat(value.length - safePrefix)}`;
}
