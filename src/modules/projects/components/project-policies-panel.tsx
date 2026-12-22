"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Globe,
  Headphones,
  Info,
  MessageSquareText,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/components/ui/card";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { SelectField } from "@/shared/components/ui/select-field";
import { Skeleton } from "@/shared/components/ui/skeleton";
import { Textarea } from "@/shared/components/ui/textarea";
import type {
  BehaviorDayOfWeek,
  BusinessHoursWindow,
  HandoverExpectationMode,
  ProjectQaPolicy,
} from "../../../../apps/worker/src/qa/contracts.ts";

interface ProjectPoliciesPanelProps {
  projectId: string;
}

interface PolicyApiData {
  policy?: ProjectQaPolicy | null;
  policyVersion?: string | null;
  policyHash?: string | null;
  updatedAt?: string | null;
  migrationPending?: boolean;
  cleared?: boolean;
}

interface PolicyApiEnvelope {
  data?: PolicyApiData;
  error?: string | { message?: string };
  message?: string;
}

type SectionKey = "hours" | "languages" | "tone" | "handover";

interface PolicyFormState {
  timezone: string;
  days: BehaviorDayOfWeek[];
  start: string;
  end: string;
  holidaysText: string;
  extraWindows: BusinessHoursWindow[];
  permittedLanguagesText: string;
  allowMixedLanguage: boolean;
  toneRubric: string;
  prohibitedPatternsText: string;
  handoverMode: "" | HandoverExpectationMode;
  handoverEvidenceAvailable: boolean;
  availableNluSourcesText: string;
}

const ORDERED_WEEKDAYS: readonly {
  value: BehaviorDayOfWeek;
  shortLabel: string;
  fullLabel: string;
}[] = [
  { value: "mon", shortLabel: "Mon", fullLabel: "Monday" },
  { value: "tue", shortLabel: "Tue", fullLabel: "Tuesday" },
  { value: "wed", shortLabel: "Wed", fullLabel: "Wednesday" },
  { value: "thu", shortLabel: "Thu", fullLabel: "Thursday" },
  { value: "fri", shortLabel: "Fri", fullLabel: "Friday" },
  { value: "sat", shortLabel: "Sat", fullLabel: "Saturday" },
  { value: "sun", shortLabel: "Sun", fullLabel: "Sunday" },
];

const HANDOVER_MODE_OPTIONS = [
  { value: "", label: "Unset" },
  { value: "offer", label: "Offer transfer (offer)" },
  { value: "request", label: "Request transfer (request)" },
  { value: "confirmed_transfer", label: "Confirmed transfer (confirmed_transfer)" },
] as const;

const TIME_24H_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function createEmptyFormState(): PolicyFormState {
  return {
    timezone: "",
    days: [],
    start: "",
    end: "",
    holidaysText: "",
    extraWindows: [],
    permittedLanguagesText: "",
    allowMixedLanguage: false,
    toneRubric: "",
    prohibitedPatternsText: "",
    handoverMode: "",
    handoverEvidenceAvailable: false,
    availableNluSourcesText: "",
  };
}

function policyToFormState(policy: ProjectQaPolicy | null | undefined): PolicyFormState {
  if (!policy) {
    return createEmptyFormState();
  }
  const schedule = policy.businessHoursSchedule;
  const primaryWindow = schedule?.windows?.[0];
  const extraWindows = schedule?.windows && schedule.windows.length > 1
    ? schedule.windows.slice(1)
    : [];

  return {
    timezone: schedule?.timezone ?? "",
    days: primaryWindow?.days ? [...primaryWindow.days] : [],
    start: primaryWindow?.start ?? "",
    end: primaryWindow?.end ?? "",
    holidaysText: schedule?.holidays?.join("\n") ?? "",
    extraWindows,
    permittedLanguagesText: policy.permittedLanguages?.join(", ") ?? "",
    allowMixedLanguage: policy.allowMixedLanguage === true,
    toneRubric: policy.toneRubric ?? "",
    prohibitedPatternsText: policy.prohibitedTonePatterns?.join("\n") ?? "",
    handoverMode: policy.handoverMode ?? "",
    handoverEvidenceAvailable: policy.handoverEvidenceAvailable === true,
    availableNluSourcesText: policy.availableNluSources?.join(", ") ?? "",
  };
}

function hasConfiguredPolicy(policy: ProjectQaPolicy | null | undefined): boolean {
  if (!policy) return false;
  if (policy.businessHoursSchedule) return true;
  if (policy.permittedLanguages && policy.permittedLanguages.length > 0) return true;
  if (policy.allowMixedLanguage === true) return true;
  if (policy.toneRubric && policy.toneRubric.trim().length > 0) return true;
  if (policy.prohibitedTonePatterns && policy.prohibitedTonePatterns.length > 0) return true;
  if (policy.handoverMode) return true;
  if (policy.handoverEvidenceAvailable === true) return true;
  if (policy.availableNluSources && policy.availableNluSources.length > 0) return true;
  return false;
}

function parseCommaList(raw: string, lowercase = false): string[] {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const part of raw.split(/[\n,]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const normalized = lowercase ? trimmed.toLowerCase() : trimmed;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      items.push(normalized);
    }
  }
  return items;
}

function parseLineList(raw: string): string[] {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    items.push(trimmed);
  }
  return items;
}

function buildPolicyPayload(
  form: PolicyFormState,
): { policy: ProjectQaPolicy; error?: undefined } | { policy?: undefined; error: string } {
  const policy: ProjectQaPolicy = {};

  const timezone = form.timezone.trim();
  const start = form.start.trim();
  const end = form.end.trim();
  const holidays = parseLineList(form.holidaysText);
  const hasAnyScheduleInput =
    timezone.length > 0 ||
    form.days.length > 0 ||
    start.length > 0 ||
    end.length > 0 ||
    holidays.length > 0;

  if (hasAnyScheduleInput) {
    if (!timezone) {
      return {
        error: "Support hours require an IANA timezone (for example, UTC or Asia/Manila).",
      };
    }
    if (form.days.length === 0) {
      return {
        error: "Select at least one weekday for the support hours window.",
      };
    }
    if (!TIME_24H_REGEX.test(start) || !TIME_24H_REGEX.test(end)) {
      return {
        error: "Support hours start and end times must use 24-hour HH:MM format (for example, 09:00 and 17:00).",
      };
    }
    const invalidHoliday = holidays.find((date) => !ISO_DATE_REGEX.test(date));
    if (invalidHoliday) {
      return {
        error: `Holiday date "${invalidHoliday}" must use YYYY-MM-DD format.`,
      };
    }
    const orderedDays = ORDERED_WEEKDAYS.map((item) => item.value).filter((day) =>
      form.days.includes(day),
    );
    policy.businessHoursSchedule = {
      timezone,
      windows: [
        { days: orderedDays, start, end },
        ...form.extraWindows,
      ],
      ...(holidays.length > 0 ? { holidays } : {}),
    };
  }

  const permittedLanguages = parseCommaList(form.permittedLanguagesText, true);
  if (permittedLanguages.length > 0) {
    policy.permittedLanguages = permittedLanguages;
  }
  if (form.allowMixedLanguage) {
    policy.allowMixedLanguage = true;
  } else if (permittedLanguages.length > 0) {
    policy.allowMixedLanguage = false;
  }

  const toneRubric = form.toneRubric.trim();
  if (toneRubric.length > 0) {
    policy.toneRubric = toneRubric;
  }

  const prohibitedPatterns = parseLineList(form.prohibitedPatternsText);
  if (prohibitedPatterns.length > 0) {
    policy.prohibitedTonePatterns = prohibitedPatterns;
  }

  if (form.handoverMode) {
    policy.handoverMode = form.handoverMode;
  }
  if (form.handoverEvidenceAvailable) {
    policy.handoverEvidenceAvailable = true;
  }

  const availableNluSources = parseCommaList(form.availableNluSourcesText, false);
  if (availableNluSources.length > 0) {
    policy.availableNluSources = availableNluSources;
  }

  return { policy };
}

function extractApiError(payload: PolicyApiEnvelope | null, status: number): string {
  const rawMessage =
    typeof payload?.error === "string"
      ? payload.error
      : payload?.error && typeof payload.error === "object" && typeof payload.error.message === "string"
        ? payload.error.message
        : typeof payload?.message === "string"
          ? payload.message
          : null;

  if (rawMessage && rawMessage.trim().length > 0) {
    return rawMessage.trim();
  }
  if (status === 403) {
    return "You do not have permission to update project QA policies.";
  }
  if (status === 503) {
    return "Project QA policies are temporarily unavailable while a database migration is pending.";
  }
  if (status === 400) {
    return "One or more policy fields are invalid. Please review your entries and try again.";
  }
  return "Unable to complete the project QA policy request.";
}

function formatShortVersion(version: string | null | undefined, hash: string | null | undefined): string | null {
  const candidate = (version ?? hash ?? "").trim();
  if (!candidate) return null;
  return candidate.length > 14 ? candidate.slice(0, 14) : candidate;
}

function formatUpdatedAt(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function CollapsibleSection({
  id,
  title,
  summary,
  configured,
  icon,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  summary: string;
  configured: boolean;
  icon: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)]/40">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={id}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--surface-secondary)]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]/50 rounded-lg"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-[var(--text-secondary)]" aria-hidden="true">
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </span>
          <span className="text-[var(--primary)]" aria-hidden="true">
            {icon}
          </span>
          <div className="min-w-0">
            <span className="block text-sm font-medium text-[var(--text-primary)]">
              {title}
            </span>
            <span className="block truncate text-xs text-[var(--text-secondary)]">
              {summary}
            </span>
          </div>
        </div>
        <Badge variant={configured ? "emerald" : "muted"} className="shrink-0">
          {configured ? "Set" : "Not set"}
        </Badge>
      </button>
      {open && (
        <div
          id={id}
          className="space-y-4 border-t border-[var(--border-subtle)]/80 px-3.5 py-3.5"
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function ProjectPoliciesPanel({ projectId }: ProjectPoliciesPanelProps) {
  const idPrefix = useId();
  const [expanded, setExpanded] = useState(false);
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    hours: false,
    languages: false,
    tone: false,
    handover: false,
  });

  const [loadedProjectId, setLoadedProjectId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const [migrationPending, setMigrationPending] = useState(false);
  const [savedPolicy, setSavedPolicy] = useState<ProjectQaPolicy | null>(null);
  const [policyVersion, setPolicyVersion] = useState<string | null>(null);
  const [policyHash, setPolicyHash] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [form, setForm] = useState<PolicyFormState>(() => createEmptyFormState());

  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const loading = loadedProjectId !== projectId;

  useEffect(() => {
    const controller = new AbortController();

    async function fetchPolicies() {
      try {
        const response = await fetch(`/api/projects/${projectId}/policies`, {
          method: "GET",
          headers: { Accept: "application/json" },
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = (await response.json().catch(() => null)) as PolicyApiEnvelope | null;
        if (controller.signal.aborted) return;

        if (!response.ok) {
          if (response.status === 503 && payload?.data?.migrationPending) {
            setMigrationPending(true);
            setSavedPolicy(null);
            setPolicyVersion(null);
            setPolicyHash(null);
            setUpdatedAt(null);
            setForm(createEmptyFormState());
            setError("");
            return;
          }
          setError(extractApiError(payload, response.status));
          return;
        }

        const data = payload?.data;
        const nextPolicy = data?.policy ?? null;
        setError("");
        setMigrationPending(data?.migrationPending === true);
        setSavedPolicy(nextPolicy);
        setPolicyVersion(data?.policyVersion ?? nextPolicy?.policyVersion ?? null);
        setPolicyHash(data?.policyHash ?? null);
        setUpdatedAt(data?.updatedAt ?? null);
        setForm(policyToFormState(nextPolicy));
      } catch {
        if (controller.signal.aborted) return;
        setError("Unable to load project QA policies. Please refresh and try again.");
      } finally {
        if (!controller.signal.aborted) {
          setLoadedProjectId(projectId);
        }
      }
    }

    void fetchPolicies();
    return () => controller.abort();
  }, [projectId]);

  function toggleSection(section: SectionKey) {
    setOpenSections((prev) => ({ ...prev, [section]: !prev[section] }));
  }

  function toggleWeekday(day: BehaviorDayOfWeek) {
    setForm((prev) => {
      const exists = prev.days.includes(day);
      return {
        ...prev,
        days: exists ? prev.days.filter((item) => item !== day) : [...prev.days, day],
      };
    });
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (migrationPending || saving || clearing) return;

    setError("");
    setSuccessMessage("");
    setConfirmClear(false);

    const built = buildPolicyPayload(form);
    if (built.error || !built.policy) {
      setError(built.error ?? "Unable to validate project QA policies.");
      return;
    }
    const payloadPolicy = built.policy;

    setSaving(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/policies`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payloadPolicy),
      });
      const payload = (await response.json().catch(() => null)) as PolicyApiEnvelope | null;

      if (!response.ok) {
        if (response.status === 503 && payload?.data?.migrationPending) {
          setMigrationPending(true);
          return;
        }
        setError(extractApiError(payload, response.status));
        return;
      }

      const data = payload?.data;
      const nextPolicy = data?.policy ?? payloadPolicy;
      setMigrationPending(data?.migrationPending === true);
      setSavedPolicy(nextPolicy);
      setPolicyVersion(data?.policyVersion ?? nextPolicy?.policyVersion ?? null);
      setPolicyHash(data?.policyHash ?? null);
      setUpdatedAt(data?.updatedAt ?? new Date().toISOString());
      setForm(policyToFormState(nextPolicy));
      setSuccessMessage("Project QA policies saved.");
    } catch {
      setError("Unable to save project QA policies. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function handleClear() {
    if (migrationPending || saving || clearing) return;

    setError("");
    setSuccessMessage("");
    setClearing(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/policies`, {
        method: "DELETE",
        headers: { Accept: "application/json" },
      });
      const payload = (await response.json().catch(() => null)) as PolicyApiEnvelope | null;

      if (!response.ok) {
        if (response.status === 503 && payload?.data?.migrationPending) {
          setMigrationPending(true);
          setConfirmClear(false);
          return;
        }
        setError(extractApiError(payload, response.status));
        return;
      }

      setSavedPolicy(null);
      setPolicyVersion(null);
      setPolicyHash(null);
      setUpdatedAt(null);
      setForm(createEmptyFormState());
      setConfirmClear(false);
      setSuccessMessage("Project QA policies cleared.");
    } catch {
      setError("Unable to clear project QA policies. Please try again.");
    } finally {
      setClearing(false);
    }
  }

  const isConfigured = hasConfiguredPolicy(savedPolicy);
  const shortVersion = formatShortVersion(policyVersion, policyHash);
  const formattedUpdatedAt = formatUpdatedAt(updatedAt);
  const controlsDisabled = loading || saving || clearing || migrationPending;

  const hoursConfigured = Boolean(
    form.timezone.trim() ||
      form.days.length > 0 ||
      form.start.trim() ||
      form.end.trim() ||
      form.holidaysText.trim(),
  );
  const languagesConfigured = Boolean(
    form.permittedLanguagesText.trim() || form.allowMixedLanguage,
  );
  const toneConfigured = Boolean(
    form.toneRubric.trim() || form.prohibitedPatternsText.trim(),
  );
  const handoverConfigured = Boolean(
    form.handoverMode ||
      form.handoverEvidenceAvailable ||
      form.availableNluSourcesText.trim(),
  );

  const hoursSummary = hoursConfigured
    ? `${form.timezone.trim() || "Timezone unset"}${form.start && form.end ? ` · ${form.start}–${form.end}` : ""}`
    : "Optional timezone, operating window, and holiday dates";

  const languagesSummary = languagesConfigured
    ? `${form.permittedLanguagesText.trim() || "Any language"}${form.allowMixedLanguage ? " · Mixed language allowed" : ""}`
    : "Optional permitted ISO language codes and mixed-language setting";

  const toneSummary = toneConfigured
    ? [
        form.toneRubric.trim() ? "Tone rubric set" : null,
        parseLineList(form.prohibitedPatternsText).length > 0
          ? `${parseLineList(form.prohibitedPatternsText).length} prohibited pattern(s)`
          : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "Optional tone rubric and prohibited regex patterns";

  const handoverSummary = handoverConfigured
    ? [
        form.handoverMode ? `Mode: ${form.handoverMode}` : null,
        form.handoverEvidenceAvailable ? "Transfer evidence available" : null,
        parseCommaList(form.availableNluSourcesText).length > 0
          ? `${parseCommaList(form.availableNluSourcesText).length} NLU source(s)`
          : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "Optional handover expectation mode, transfer evidence, and NLU source allowlist";

  const panelContentId = `${idPrefix}-panel-content`;

  return (
    <Card>
      <CardHeader className="gap-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck
                className="h-4 w-4 text-[var(--primary)]"
                aria-hidden="true"
              />
              <CardTitle>QA policies</CardTitle>
              {loading ? (
                <Badge variant="muted">Loading…</Badge>
              ) : migrationPending ? (
                <Badge variant="gold">Migration pending</Badge>
              ) : isConfigured ? (
                <>
                  <Badge variant="emerald">Configured</Badge>
                  {shortVersion && (
                    <Badge
                      variant="muted"
                      className="font-mono text-[11px]"
                      title={policyVersion ?? policyHash ?? undefined}
                    >
                      {shortVersion}
                    </Badge>
                  )}
                </>
              ) : (
                <Badge variant="muted">Not set</Badge>
              )}
            </div>
            <CardDescription>
              Optional shared defaults for this project. Ordinary test cases run without configuring policies.
            </CardDescription>
            {!loading && formattedUpdatedAt && isConfigured && (
              <p className="text-xs text-[var(--text-secondary)]">
                Last updated {formattedUpdatedAt}
              </p>
            )}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            aria-controls={panelContentId}
            aria-label={expanded ? "Collapse QA policies" : "Expand QA policies"}
          >
            {expanded ? "Hide policies" : isConfigured ? "Edit policies" : "Configure"}
            {expanded ? (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        </div>
      </CardHeader>

      {(expanded || migrationPending || error) && (
        <CardContent id={panelContentId} className="space-y-4">
          {migrationPending && (
            <Alert variant="default">
              <Info className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>
                Project QA policy storage is waiting for a database migration to be applied. Ordinary test cases continue to run normally; saving and clearing policies are disabled until the migration completes.
              </AlertDescription>
            </Alert>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {expanded && loading && (
            <div className="space-y-3" aria-busy="true" aria-label="Loading QA policies">
              <Skeleton className="h-12 w-full rounded-lg" />
              <Skeleton className="h-12 w-full rounded-lg" />
              <Skeleton className="h-12 w-full rounded-lg" />
              <Skeleton className="h-12 w-full rounded-lg" />
            </div>
          )}

          {expanded && !loading && (
            <form onSubmit={handleSave} className="space-y-4">
              <fieldset disabled={controlsDisabled} className="space-y-3">
                <legend className="sr-only">Project QA policy defaults</legend>

                <CollapsibleSection
                  id={`${idPrefix}-section-hours`}
                  title="Support Hours & Timezone"
                  summary={hoursSummary}
                  configured={hoursConfigured}
                  icon={<Clock className="h-4 w-4" />}
                  open={openSections.hours}
                  onToggle={() => toggleSection("hours")}
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor={`${idPrefix}-timezone`}>IANA timezone</Label>
                      <Input
                        id={`${idPrefix}-timezone`}
                        value={form.timezone}
                        onChange={(event) =>
                          setForm((prev) => ({ ...prev, timezone: event.target.value }))
                        }
                        placeholder="Asia/Manila"
                        autoComplete="off"
                      />
                      <p className="text-xs text-[var(--text-secondary)]">
                        Examples: <code>UTC</code>, <code>Asia/Manila</code>, <code>America/New_York</code>.
                      </p>
                    </div>

                    <div className="space-y-2 sm:col-span-2">
                      <span
                        id={`${idPrefix}-weekdays-label`}
                        className="block text-sm font-medium text-[var(--text-primary)]"
                      >
                        Operating weekdays
                      </span>
                      <div
                        role="group"
                        aria-labelledby={`${idPrefix}-weekdays-label`}
                        className="flex flex-wrap gap-1.5"
                      >
                        {ORDERED_WEEKDAYS.map((day) => {
                          const active = form.days.includes(day.value);
                          return (
                            <Button
                              key={day.value}
                              type="button"
                              size="sm"
                              variant={active ? "default" : "outline"}
                              aria-pressed={active}
                              aria-label={day.fullLabel}
                              disabled={controlsDisabled}
                              onClick={() => toggleWeekday(day.value)}
                            >
                              {day.shortLabel}
                            </Button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={`${idPrefix}-hours-start`}>Start time (HH:MM)</Label>
                      <Input
                        id={`${idPrefix}-hours-start`}
                        value={form.start}
                        onChange={(event) =>
                          setForm((prev) => ({ ...prev, start: event.target.value }))
                        }
                        placeholder="09:00"
                        inputMode="numeric"
                        autoComplete="off"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={`${idPrefix}-hours-end`}>End time (HH:MM)</Label>
                      <Input
                        id={`${idPrefix}-hours-end`}
                        value={form.end}
                        onChange={(event) =>
                          setForm((prev) => ({ ...prev, end: event.target.value }))
                        }
                        placeholder="17:00"
                        inputMode="numeric"
                        autoComplete="off"
                      />
                    </div>

                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor={`${idPrefix}-holidays`}>
                        Holiday dates (optional)
                      </Label>
                      <Textarea
                        id={`${idPrefix}-holidays`}
                        rows={3}
                        value={form.holidaysText}
                        onChange={(event) =>
                          setForm((prev) => ({ ...prev, holidaysText: event.target.value }))
                        }
                        placeholder={"2026-01-01\n2026-12-25"}
                      />
                      <p className="text-xs text-[var(--text-secondary)]">
                        Enter one <code>YYYY-MM-DD</code> date per line.
                      </p>
                    </div>
                  </div>
                </CollapsibleSection>

                <CollapsibleSection
                  id={`${idPrefix}-section-languages`}
                  title="Languages"
                  summary={languagesSummary}
                  configured={languagesConfigured}
                  icon={<Globe className="h-4 w-4" />}
                  open={openSections.languages}
                  onToggle={() => toggleSection("languages")}
                >
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor={`${idPrefix}-languages`}>
                        Permitted ISO language codes
                      </Label>
                      <Input
                        id={`${idPrefix}-languages`}
                        value={form.permittedLanguagesText}
                        onChange={(event) =>
                          setForm((prev) => ({
                            ...prev,
                            permittedLanguagesText: event.target.value,
                          }))
                        }
                        placeholder="en, tl, es"
                        autoComplete="off"
                      />
                      <p className="text-xs text-[var(--text-secondary)]">
                        Comma-separated ISO 639-1 codes (for example, <code>en, tl, es</code>).
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <input
                        id={`${idPrefix}-allow-mixed-language`}
                        type="checkbox"
                        checked={form.allowMixedLanguage}
                        onChange={(event) =>
                          setForm((prev) => ({
                            ...prev,
                            allowMixedLanguage: event.target.checked,
                          }))
                        }
                        className="h-4 w-4 rounded border border-[var(--border-subtle)] accent-[var(--primary)]"
                      />
                      <Label
                        htmlFor={`${idPrefix}-allow-mixed-language`}
                        className="cursor-pointer font-normal"
                      >
                        Allow mixed language replies
                      </Label>
                    </div>
                  </div>
                </CollapsibleSection>

                <CollapsibleSection
                  id={`${idPrefix}-section-tone`}
                  title="Tone Rules"
                  summary={toneSummary}
                  configured={toneConfigured}
                  icon={<MessageSquareText className="h-4 w-4" />}
                  open={openSections.tone}
                  onToggle={() => toggleSection("tone")}
                >
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor={`${idPrefix}-tone-rubric`}>Tone rubric</Label>
                      <Textarea
                        id={`${idPrefix}-tone-rubric`}
                        rows={3}
                        value={form.toneRubric}
                        onChange={(event) =>
                          setForm((prev) => ({ ...prev, toneRubric: event.target.value }))
                        }
                        placeholder="Concise, courteous, and direct. Avoid jargon or defensive phrasing."
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={`${idPrefix}-prohibited-patterns`}>
                        Prohibited regex patterns (optional)
                      </Label>
                      <Textarea
                        id={`${idPrefix}-prohibited-patterns`}
                        rows={3}
                        value={form.prohibitedPatternsText}
                        onChange={(event) =>
                          setForm((prev) => ({
                            ...prev,
                            prohibitedPatternsText: event.target.value,
                          }))
                        }
                        placeholder={"\\bcalm down\\b\n\\bnot my problem\\b"}
                      />
                      <p className="text-xs text-[var(--text-secondary)]">
                        Enter one regular expression pattern per line.
                      </p>
                    </div>
                  </div>
                </CollapsibleSection>

                <CollapsibleSection
                  id={`${idPrefix}-section-handover`}
                  title="Handover & Native Metadata"
                  summary={handoverSummary}
                  configured={handoverConfigured}
                  icon={<Headphones className="h-4 w-4" />}
                  open={openSections.handover}
                  onToggle={() => toggleSection("handover")}
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor={`${idPrefix}-handover-mode`}>
                        Default handover mode
                      </Label>
                      <SelectField
                        id={`${idPrefix}-handover-mode`}
                        aria-label="Default handover mode"
                        value={form.handoverMode}
                        disabled={controlsDisabled}
                        onValueChange={(next) =>
                          setForm((prev) => ({
                            ...prev,
                            handoverMode: next as "" | HandoverExpectationMode,
                          }))
                        }
                        options={HANDOVER_MODE_OPTIONS}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor={`${idPrefix}-nlu-sources`}>
                        Allowlisted NLU source IDs
                      </Label>
                      <Input
                        id={`${idPrefix}-nlu-sources`}
                        value={form.availableNluSourcesText}
                        onChange={(event) =>
                          setForm((prev) => ({
                            ...prev,
                            availableNluSourcesText: event.target.value,
                          }))
                        }
                        placeholder="nlu_primary, nlu_secondary"
                        autoComplete="off"
                      />
                      <p className="text-xs text-[var(--text-secondary)]">
                        Comma-separated native NLU capture source identifiers.
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5 sm:col-span-2">
                      <input
                        id={`${idPrefix}-handover-evidence`}
                        type="checkbox"
                        checked={form.handoverEvidenceAvailable}
                        onChange={(event) =>
                          setForm((prev) => ({
                            ...prev,
                            handoverEvidenceAvailable: event.target.checked,
                          }))
                        }
                        className="h-4 w-4 rounded border border-[var(--border-subtle)] accent-[var(--primary)]"
                      />
                      <Label
                        htmlFor={`${idPrefix}-handover-evidence`}
                        className="cursor-pointer font-normal"
                      >
                        Handover transfer evidence available
                      </Label>
                    </div>
                  </div>
                </CollapsibleSection>
              </fieldset>

              {successMessage && (
                <Alert variant="emerald" role="status">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>{successMessage}</AlertDescription>
                </Alert>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="submit" disabled={controlsDisabled}>
                    {saving ? "Saving…" : "Save policies"}
                  </Button>
                  {isConfigured && !confirmClear && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={controlsDisabled}
                      onClick={() => {
                        setError("");
                        setSuccessMessage("");
                        setConfirmClear(true);
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      Clear policies
                    </Button>
                  )}
                </div>

                {confirmClear && (
                  <div
                    role="group"
                    aria-label="Confirm clearing QA policies"
                    className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] px-3 py-1.5 text-xs text-[var(--status-fail-fg)]"
                  >
                    <span>Remove all project QA policies?</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={controlsDisabled}
                      onClick={() => void handleClear()}
                    >
                      {clearing ? "Clearing…" : "Confirm clear"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={clearing}
                      onClick={() => setConfirmClear(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                )}
              </div>
            </form>
          )}
        </CardContent>
      )}
    </Card>
  );
}
