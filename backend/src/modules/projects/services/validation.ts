export const MAX_PROJECT_NAME_LENGTH = 255;
export const MAX_PROJECT_DESCRIPTION_LENGTH = 1000;

export function parseProjectEmails(value: unknown): string[] | null {
  if (typeof value !== "string" || value.length > 25_500) return null;
  const emails = [...new Set(value.toLowerCase().split(/[\s,;]+/).filter(Boolean))];
  if (emails.some((email) => email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return null;
  return emails;
}
