"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { displayTime } from "@/shared/utils/display-time";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { SelectField } from "@/shared/components/ui/select-field";
import { formatCredentialsForDisplay } from "@/infrastructure/security/qa-credentials";
import {
  resolveCaseFailureClassification,
  UNCLASSIFIED_CATEGORY,
  type ResolvedFailureClassification,
} from "@/modules/automation/services/failure-classification";
import {
  failureCategories,
  type FailureCategory,
  type FailureClassificationOverrideRecord,
  type QaResultCase,
} from "@/shared/qa/qa-workflow";

export function classificationSourceBadgeMeta(
  source: ResolvedFailureClassification["source"],
): { label: string; variant: "default" | "gold" | "emerald" | "muted"; className?: string } {
  switch (source) {
    case "auto_deterministic":
      return { label: "Auto", variant: "default", className: "border-[var(--primary)]/35 bg-[var(--primary)]/10 text-[var(--text-primary)]" };
    case "auto_ai_assisted":
      return { label: "AI", variant: "emerald" };
    case "manual_override":
      return { label: "Overridden", variant: "gold" };
    case "historical":
      return { label: "Historical", variant: "muted" };
    case "unclassified":
      return { label: "Unclassified", variant: "muted" };
  }
}

export function FailureClassificationPanel({
  item,
  manualCategory,
  overrideRecord,
  canClassify,
  certified,
  onClassify,
  onResetClassification,
}: {
  item: QaResultCase;
  manualCategory?: string | undefined;
  overrideRecord?: FailureClassificationOverrideRecord | undefined;
  canClassify: boolean;
  certified: boolean;
  onClassify: (category: FailureCategory, reason: string) => Promise<void>;
  onResetClassification: (reason: string) => Promise<void>;
}) {
  const resolved = useMemo(
    () => resolveCaseFailureClassification(item, manualCategory, overrideRecord),
    [item, manualCategory, overrideRecord],
  );
  const [mode, setMode] = useState<"view" | "edit" | "reset">("view");
  const [draftCategory, setDraftCategory] = useState<string>(resolved.effectiveCategory !== UNCLASSIFIED_CATEGORY ? resolved.effectiveCategory : "");
  const [draftReason, setDraftReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState("");

  function openEdit() {
    setDraftCategory(resolved.effectiveCategory !== UNCLASSIFIED_CATEGORY ? resolved.effectiveCategory : "");
    setDraftReason("");
    setLocalError("");
    setMode("edit");
  }

  function openReset() {
    setDraftReason("");
    setLocalError("");
    setMode("reset");
  }

  function cancelInline() {
    setMode("view");
    setDraftReason("");
    setLocalError("");
  }

  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draftCategory) { setLocalError("Select a failure category."); return; }
    const trimmed = draftReason.trim();
    if (trimmed.length < 3 || trimmed.length > 500) { setLocalError("Enter a brief reason (3–500 characters)."); return; }
    setSaving(true);
    setLocalError("");
    try {
      await onClassify(draftCategory as FailureCategory, trimmed);
      setMode("view");
      setDraftReason("");
    } catch (cause) {
      setLocalError(cause instanceof Error ? cause.message : "Unable to update classification.");
    } finally { setSaving(false); }
  }

  async function submitReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = draftReason.trim();
    if (trimmed.length < 3 || trimmed.length > 500) { setLocalError("Enter a brief reason (3–500 characters)."); return; }
    setSaving(true);
    setLocalError("");
    try {
      await onResetClassification(trimmed);
      setMode("view");
      setDraftReason("");
    } catch (cause) {
      setLocalError(cause instanceof Error ? cause.message : "Unable to reset classification.");
    } finally { setSaving(false); }
  }

  return (
    <section
      aria-label={`Failure classification for ${item.key}`}
      className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">Failure Classification</h3>
          <Badge variant={resolved.effectiveCategory === UNCLASSIFIED_CATEGORY ? "muted" : "gold"} className="text-[11px]">{resolved.effectiveCategory}</Badge>
          <Badge variant={classificationSourceBadgeMeta(resolved.source).variant} className="text-[11px]">{classificationSourceBadgeMeta(resolved.source).label}</Badge>
          {resolved.isOverridden && resolved.originalCategory ? <Badge variant="muted" className="text-[11px]">Original: {resolved.originalCategory}</Badge> : null}
        </div>
        {canClassify && mode === "view" ? (
          <div className="flex gap-1.5">
            <Button type="button" variant="outline" size="sm" disabled={certified || saving} onClick={openEdit}>Edit</Button>
            {resolved.isOverridden && item.autoFailureClassification ? <Button type="button" variant="ghost" size="sm" disabled={certified || saving} onClick={openReset}>Reset</Button> : null}
          </div>
        ) : null}
      </div>
      {(resolved.systemReason || resolved.overrideReason) && <div className="space-y-1 text-xs">
        {resolved.systemReason ? <p className="break-words text-[var(--text-secondary)]"><strong>Reason:</strong> {formatCredentialsForDisplay(resolved.systemReason)}</p> : null}
        {resolved.overrideReason ? <p className="break-words text-[var(--text-secondary)]"><strong>QA override reason:</strong> {formatCredentialsForDisplay(resolved.overrideReason)}{resolved.overrideActorEmail ? ` · ${resolved.overrideActorEmail}` : ""}</p> : null}
      </div>}
      {mode === "edit" && canClassify && !certified && <form onSubmit={submitEdit} className="space-y-2.5">
        <SelectField aria-label={`Failure classification for ${item.key}`} value={draftCategory} onValueChange={setDraftCategory} placeholder="Select category" options={failureCategories.map(option => ({ value: option, label: option }))} />
        <Input value={draftReason} onChange={event => setDraftReason(event.target.value)} minLength={3} maxLength={500} required placeholder="Why are you changing this category?" aria-label={`Classification override reason for ${item.key}`} />
        {localError ? <p role="alert" className="text-xs text-[var(--status-fail-fg)]">{localError}</p> : null}
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={cancelInline}>Cancel</Button>
        <Button type="submit" size="sm" disabled={saving || !draftCategory || draftReason.trim().length < 3 || draftReason.trim().length > 500}>{saving ? "Saving…" : "Save"}</Button>
      </form>}
      {mode === "reset" && canClassify && !certified && <form onSubmit={submitReset} className="space-y-2.5">
        <p className="text-xs text-[var(--text-secondary)]">Restore automatic category <strong>{resolved.originalCategory}</strong>.</p>
        <Input value={draftReason} onChange={event => setDraftReason(event.target.value)} minLength={3} maxLength={500} required placeholder="Why are you restoring the automatic category?" aria-label={`Classification reset reason for ${item.key}`} />
        {localError ? <p role="alert" className="text-xs text-[var(--status-fail-fg)]">{localError}</p> : null}
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={cancelInline}>Cancel</Button>
        <Button type="submit" variant="outline" size="sm" disabled={saving || draftReason.trim().length < 3 || draftReason.trim().length > 500}>{saving ? "Resetting…" : "Confirm Reset"}</Button>
      </form>}
      {(resolved.evidenceRefs.length > 0 || resolved.attemptClassifications.length > 1) && <details className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-1.5 text-xs">
        <summary className="cursor-pointer select-none font-medium text-[var(--text-secondary)]">Evidence</summary>
        <div className="mt-2 space-y-2">{resolved.evidenceRefs.map((ref, idx) => <Badge key={`${ref}-${idx}`} variant="muted" className="font-mono text-[10.5px]">{formatCredentialsForDisplay(ref)}</Badge>)}{resolved.attemptClassifications.map(entry => <p key={`attempt-cls-${entry.attempt}`}>Attempt {entry.attempt}: {entry.category} ({entry.source}){entry.reason ? ` — ${formatCredentialsForDisplay(entry.reason)}` : ""}</p>)}</div>
      </details>}
    </section>
  );
}

