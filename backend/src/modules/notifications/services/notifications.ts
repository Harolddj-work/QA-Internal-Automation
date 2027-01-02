export const notificationEventTypes = [
  "review_assigned",
  "review_submitted",
  "review_resubmitted",
  "senior_revision_requested",
  "senior_approved",
  "manager_revision_requested",
  "manager_certified",
] as const;

export type NotificationEventType = (typeof notificationEventTypes)[number];

export interface QaNotificationItem {
  id: string;
  event_type: NotificationEventType;
  title: string;
  body: string;
  project_id: string | null;
  review_id: string | null;
  href: string;
  created_at: string;
  read_at: string | null;
}

export interface NotificationsListResponse {
  items: QaNotificationItem[];
  unreadCount: number;
  totalCount: number;
  hasMore: boolean;
}

export type NotificationTone = "teal" | "emerald" | "amber" | "gold";

export const NOTIFICATION_EVENT_META: Record<
  NotificationEventType,
  { label: string; tone: NotificationTone }
> = {
  review_assigned: { label: "Assigned", tone: "teal" },
  review_submitted: { label: "Submitted", tone: "teal" },
  review_resubmitted: { label: "Resubmitted", tone: "teal" },
  senior_revision_requested: { label: "Revision required", tone: "amber" },
  senior_approved: { label: "Approved", tone: "emerald" },
  manager_revision_requested: { label: "Revision required", tone: "amber" },
  manager_certified: { label: "Certified", tone: "gold" },
};

/**
 * Validates that a notification navigation target is strictly a safe
 * same-origin relative path (never protocol-relative or external).
 */
export function isSafeNotificationHref(href: unknown): href is string {
  if (typeof href !== "string") return false;
  const trimmed = href.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return false;
  if (/[\\\r\n\t]/.test(trimmed)) return false;
  return true;
}

/**
 * Deterministic relative timestamp formatter for notification rows.
 */
export function formatRelativeTimestamp(
  iso: string,
  nowMs: number = Date.now(),
): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "Just now";

  const diffSeconds = Math.floor((nowMs - parsed) / 1000);
  if (diffSeconds < 45) return "Just now";
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) {
    return `${diffMinutes} ${diffMinutes === 1 ? "minute" : "minutes"} ago`;
  }
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours} ${diffHours === 1 ? "hour" : "hours"} ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) {
    return `${diffDays} ${diffDays === 1 ? "day" : "days"} ago`;
  }

  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(parsed));
}
