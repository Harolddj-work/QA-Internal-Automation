"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  Award,
  Bell,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Loader2,
  RotateCcw,
  Send,
  UserCheck,
} from "lucide-react";
import { Button, IconButton } from "@/shared/components/ui/button";
import { cn } from "@/shared/utils/utils";
import {
  formatRelativeTimestamp,
  isSafeNotificationHref,
  type NotificationEventType,
  type NotificationsListResponse,
  type QaNotificationItem,
} from "@/modules/notifications/services/notifications";

const POLL_INTERVAL_MS = 45_000;
const PAGE_SIZE = 15;

function eventIcon(eventType: NotificationEventType) {
  switch (eventType) {
    case "review_assigned":
      return <UserCheck className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />;
    case "review_submitted":
      return <Send className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />;
    case "review_resubmitted":
      return <RotateCcw className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />;
    case "senior_revision_requested":
    case "manager_revision_requested":
      return <AlertTriangle className="h-4 w-4 text-[var(--status-flaky-fg)]" aria-hidden="true" />;
    case "senior_approved":
      return <CheckCircle2 className="h-4 w-4 text-[var(--status-pass-fg)]" aria-hidden="true" />;
    case "manager_certified":
      return <Award className="h-4 w-4 text-[var(--gold-primary)]" aria-hidden="true" />;
  }
}

function eventIconBg(eventType: NotificationEventType): string {
  switch (eventType) {
    case "senior_revision_requested":
    case "manager_revision_requested":
      return "bg-[var(--status-flaky-bg)] border-[var(--status-flaky-border)]";
    case "senior_approved":
      return "bg-[var(--status-pass-bg)] border-[var(--status-pass-border)]";
    case "manager_certified":
      return "bg-[var(--gold-primary)]/12 border-[var(--gold-primary)]/35";
    default:
      return "bg-[var(--primary)]/10 border-[var(--primary)]/25";
  }
}

export function NotificationBell() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [filter, setFilter] = React.useState<"all" | "unread">("all");
  const [items, setItems] = React.useState<QaNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [hasMore, setHasMore] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [markingAll, setMarkingAll] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [migrationRequired, setMigrationRequired] = React.useState(false);
  const [hasLoadedOnce, setHasLoadedOnce] = React.useState(false);

  const containerRef = React.useRef<HTMLDivElement>(null);
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const requestIdRef = React.useRef(0);

  const fetchNotifications = React.useCallback(
    async ({
      targetFilter,
      offset = 0,
      append = false,
      silent = false,
    }: {
      targetFilter: "all" | "unread";
      offset?: number;
      append?: boolean;
      silent?: boolean;
    }) => {
      const reqId = ++requestIdRef.current;
      if (append) {
        setLoadingMore(true);
      } else if (!silent) {
        setLoading(true);
      }

      try {
        const params = new URLSearchParams({
          filter: targetFilter,
          limit: String(PAGE_SIZE),
          offset: String(offset),
        });
        const response = await fetch(`/api/notifications?${params.toString()}`, {
          cache: "no-store",
        });
        const payload = (await response.json().catch(() => null)) as
          | (NotificationsListResponse & { error?: string; migrationRequired?: boolean })
          | null;

        if (requestIdRef.current !== reqId) return;

        if (!response.ok) {
          setMigrationRequired(Boolean(payload?.migrationRequired));
          if (!silent || !hasLoadedOnce) {
            setError(payload?.error ?? "Unable to load notifications.");
          }
          return;
        }

        setMigrationRequired(false);
        setError(null);
        setHasLoadedOnce(true);
        setUnreadCount(payload?.unreadCount ?? 0);
        setHasMore(Boolean(payload?.hasMore));
        const nextItems = payload?.items ?? [];
        setItems((current) => (append ? [...current, ...nextItems] : nextItems));
      } catch {
        if (requestIdRef.current !== reqId) return;
        if (!silent || !hasLoadedOnce) {
          setError("Unable to load notifications.");
        }
      } finally {
        if (requestIdRef.current === reqId) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [hasLoadedOnce],
  );

  // Initial lightweight fetch + focus refresh + 45s polling while visible.
  React.useEffect(() => {
    let active = true;

    async function refreshSilently() {
      const reqId = ++requestIdRef.current;
      try {
        const params = new URLSearchParams({
          filter,
          limit: String(PAGE_SIZE),
          offset: "0",
        });
        const response = await fetch(`/api/notifications?${params.toString()}`, {
          cache: "no-store",
        });
        const payload = (await response.json().catch(() => null)) as
          | (NotificationsListResponse & { error?: string; migrationRequired?: boolean })
          | null;
        if (!active || requestIdRef.current !== reqId) return;
        if (!response.ok) {
          setMigrationRequired(Boolean(payload?.migrationRequired));
          return;
        }
        setMigrationRequired(false);
        setError(null);
        setHasLoadedOnce(true);
        setUnreadCount(payload?.unreadCount ?? 0);
        setHasMore(Boolean(payload?.hasMore));
        setItems(payload?.items ?? []);
      } catch {
        // Silent background refresh keeps existing state intact.
      }
    }

    void refreshSilently();

    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshSilently();
      }
    }, POLL_INTERVAL_MS);

    const onFocus = () => {
      void refreshSilently();
    };
    window.addEventListener("focus", onFocus);

    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [filter]);

  // Outside click / focus dismissal.
  React.useEffect(() => {
    if (!open) return;

    const closeOnOutside = (event: Event) => {
      if (
        event.target instanceof Node &&
        !containerRef.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("focusin", closeOnOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("focusin", closeOnOutside);
    };
  }, [open]);

  function handleToggle() {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen) {
      void fetchNotifications({ targetFilter: filter, silent: hasLoadedOnce });
    }
  }

  function handleFilterChange(nextFilter: "all" | "unread") {
    if (nextFilter === filter) return;
    setFilter(nextFilter);
    void fetchNotifications({ targetFilter: nextFilter });
  }

  async function handleMarkAllRead() {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    setError(null);
    const nowIso = new Date().toISOString();
    const prevItems = items;
    const prevUnread = unreadCount;

    setUnreadCount(0);
    setItems((current) =>
      filter === "unread"
        ? []
        : current.map((item) => (item.read_at ? item : { ...item, read_at: nowIso })),
    );

    try {
      const response = await fetch("/api/notifications", { method: "PATCH" });
      if (!response.ok) {
        setItems(prevItems);
        setUnreadCount(prevUnread);
        setError("Unable to mark all notifications as read.");
      }
    } catch {
      setItems(prevItems);
      setUnreadCount(prevUnread);
      setError("Unable to mark all notifications as read.");
    } finally {
      setMarkingAll(false);
    }
  }

  async function handleNotificationClick(item: QaNotificationItem) {
    const destination = isSafeNotificationHref(item.href) ? item.href : "/projects";

    if (!item.read_at) {
      const nowIso = new Date().toISOString();
      setUnreadCount((count) => Math.max(0, count - 1));
      setItems((current) =>
        filter === "unread"
          ? current.filter((row) => row.id !== item.id)
          : current.map((row) => (row.id === item.id ? { ...row, read_at: nowIso } : row)),
      );
      void fetch(`/api/notifications/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
      }).catch(() => {
        // Keep navigation responsive; next refresh reconciles state.
      });
    }

    setOpen(false);
    router.push(destination);
  }

  const badgeText = unreadCount > 99 ? "99+" : String(unreadCount);

  return (
    <div
      ref={containerRef}
      className="relative"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
    >
      <IconButton
        ref={buttonRef}
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : "Notifications"
        }
        aria-expanded={open}
        aria-controls="workbench-notifications-panel"
        onClick={handleToggle}
        className="relative h-9 w-9 rounded-full text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--primary)] px-1 text-[10px] font-semibold leading-none tabular-nums text-[var(--primary-foreground)] ring-2 ring-[var(--surface-header-panel)]"
          >
            {badgeText}
          </span>
        ) : null}
      </IconButton>

      {open ? (
        <div
          id="workbench-notifications-panel"
          role="dialog"
          aria-label="Notifications"
          className="fixed right-3 top-16 z-50 flex w-[min(92vw,408px)] flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-2xl sm:absolute sm:right-0 sm:top-full sm:mt-2.5"
        >
          {/* Persistent Header */}
          <div className="shrink-0 space-y-2.5 border-b border-[var(--border-subtle)] px-4 pb-3 pt-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Notifications
                </h2>
                <p className="text-[11.5px] tabular-nums text-[var(--text-secondary)]">
                  {unreadCount > 0
                    ? `${unreadCount} unread`
                    : "All caught up"}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={markingAll || unreadCount === 0 || migrationRequired}
                onClick={() => void handleMarkAllRead()}
                className="h-7 gap-1 px-2 text-xs text-[var(--primary)]"
              >
                {markingAll ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Mark all as read
              </Button>
            </div>

            {/* All | Unread Segmented Tabs */}
            <div
              role="tablist"
              aria-label="Filter notifications"
              className="grid grid-cols-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/55 p-0.5"
            >
              {(["all", "unread"] as const).map((option) => {
                const active = filter === option;
                return (
                  <button
                    key={option}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleFilterChange(option)}
                    className={cn(
                      "cursor-pointer rounded-md px-2 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
                      active
                        ? "bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xs"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                    )}
                  >
                    {option === "all" ? "All" : "Unread"}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable List */}
          <div className="qa-scrollbar max-h-[380px] min-h-[140px] flex-1 overflow-y-auto">
            {loading && !hasLoadedOnce ? (
              <div className="divide-y divide-[var(--border-subtle)]/70" aria-busy="true">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="flex items-start gap-3 px-4 py-3">
                    <span className="h-8 w-8 shrink-0 animate-pulse rounded-lg bg-[var(--surface-secondary)]" />
                    <div className="flex-1 space-y-1.5">
                      <span className="block h-3.5 w-3/5 animate-pulse rounded bg-[var(--surface-secondary)]" />
                      <span className="block h-3 w-4/5 animate-pulse rounded bg-[var(--surface-secondary)]" />
                      <span className="block h-2.5 w-20 animate-pulse rounded bg-[var(--surface-secondary)]" />
                    </div>
                  </div>
                ))}
              </div>
            ) : error ? (
              <div className="flex flex-col items-center justify-center gap-2.5 px-5 py-8 text-center">
                <AlertCircle className="h-5 w-5 text-[var(--status-fail-fg)]" aria-hidden="true" />
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-[var(--text-primary)]">
                    {migrationRequired
                      ? "Notifications migration pending"
                      : "Unable to load notifications"}
                  </p>
                  <p className="text-[11.5px] text-[var(--text-secondary)]">{error}</p>
                </div>
                {!migrationRequired ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => void fetchNotifications({ targetFilter: filter })}
                  >
                    Retry
                  </Button>
                ) : null}
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-1.5 px-5 py-10 text-center">
                <ClipboardCheck className="h-5 w-5 text-[var(--text-muted)]" aria-hidden="true" />
                <p className="text-xs font-medium text-[var(--text-primary)]">
                  {filter === "unread" ? "No unread notifications" : "No notifications yet"}
                </p>
                <p className="text-[11.5px] text-[var(--text-muted)]">
                  {filter === "unread"
                    ? "You have reviewed all recent QA workflow updates."
                    : "Review assignments, approvals, and certifications will appear here."}
                </p>
              </div>
            ) : (
              <>
                <ul className="divide-y divide-[var(--border-subtle)]/70">
                  {items.map((item) => {
                    const isUnread = !item.read_at;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => void handleNotificationClick(item)}
                          className={cn(
                            "group flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]",
                            isUnread
                              ? "bg-[var(--primary)]/[0.055] hover:bg-[var(--primary)]/[0.1]"
                              : "hover:bg-[var(--surface-secondary)]/50",
                          )}
                        >
                          <span
                            className={cn(
                              "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border",
                              eventIconBg(item.event_type),
                            )}
                          >
                            {eventIcon(item.event_type)}
                          </span>

                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-start justify-between gap-2">
                              <p
                                className={cn(
                                  "text-xs leading-snug text-[var(--text-primary)]",
                                  isUnread ? "font-semibold" : "font-medium",
                                )}
                              >
                                {item.title}
                              </p>
                              {isUnread ? (
                                <span
                                  aria-label="Unread"
                                  className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[var(--primary)]"
                                />
                              ) : null}
                            </div>
                            <p className="line-clamp-2 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                              {item.body}
                            </p>
                            <p className="text-[11px] tabular-nums text-[var(--text-muted)]">
                              {formatRelativeTimestamp(item.created_at)}
                            </p>
                          </div>

                          <ChevronRight
                            className="mt-2 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[var(--text-primary)] motion-reduce:transform-none"
                            aria-hidden="true"
                          />
                        </button>
                      </li>
                    );
                  })}
                </ul>

                {hasMore ? (
                  <div className="border-t border-[var(--border-subtle)]/70 p-2 text-center">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={loadingMore}
                      className="h-7 w-full text-xs text-[var(--text-secondary)]"
                      onClick={() =>
                        void fetchNotifications({
                          targetFilter: filter,
                          offset: items.length,
                          append: true,
                        })
                      }
                    >
                      {loadingMore ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          Loading…
                        </>
                      ) : (
                        "Load more"
                      )}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
