"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ChevronRight, Eye, EyeOff, FileText, Plus, Search, ShieldAlert } from "lucide-react";
import Link from "next/link";
import type { AdminAuditLogItem } from "@/app/api/admin/audit-logs/route";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { hasPotentialUnvaultedSecret } from "./case-details-drawer";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Pagination } from "@/shared/components/ui/pagination";
import { SelectField } from "@/shared/components/ui/select-field";
import { TableSkeleton } from "@/shared/components/ui/skeletons";
import {
  DataSurface, DataToolbar, Table, TableBody, TableCell, TableEmptyRow, TableHead, TableHeader, TableRow,
} from "@/shared/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/components/ui/tabs";
import { Textarea } from "@/shared/components/ui/textarea";
import { paginateItems } from "@/shared/utils/pagination";
import { formatCredentialsForDisplay, redactSecretValuesInText } from "@/infrastructure/security/qa-credentials";
import { matchingMethods, qaRequest, type QaCaseContent } from "@/modules/reviews/services/qa-workflow";
import {
  emptyTemplate, fillCaseTemplate, getTemplateCaseChanges, isSensitiveTemplateInput, parseTemplateDefinition, prefillCaseTemplateInputs,
  templateFields, templatePlaceholderLabel, templatePlaceholders, templateScopeLabels, templateScopes,
  type CaseTemplate, type CaseTemplateLibrary, type TemplateContent, type TemplateDefinition, type TemplateScope,
} from "../services/qa-case-templates";
import { templateActivityActions, type TemplateActivityAction } from "../services/qa-template-activity";

const labelClass = "grid gap-1.5 text-sm font-medium";
const templatePageSize = 10;

const compactTemplateScopeLabels: Record<TemplateScope, string> = {
  personal: "Personal",
  project: "Shared",
  team: "Everyone",
};

function isWideTemplateInput(name: string): boolean {
  return /(?:^|_)(?:url|endpoint|selector|message|description|body|query|subject|comment|note|text|expected|path)$/.test(name);
}

function getTemplateInputPlaceholder(name: string): string | undefined {
  if (name.endsWith("_selector") || name === "selector") return "e.g. #sign-in";
  if (name.endsWith("_url") || name === "url") return "e.g. https://example.com";
  if (name.endsWith("_email") || name === "email") return "e.g. user@example.com";
  return undefined;
}

function renderLiveTemplatePreview(rawText: string, values: Record<string, string>): string {
  const substituted = rawText.replace(/\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/g, (match, name: string) => {
    const entered = values[name]?.trim();
    if (!entered) return match;
    if (isSensitiveTemplateInput(name)) return "••••••••";
    return entered;
  });
  return formatCredentialsForDisplay(substituted, { revealed: false, decryptedByToken: {} });
}

function splitTemplateSteps(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
}

function useTemplateBrowser(initialScope: TemplateScope) {
  const [scope, setScope] = useState(initialScope);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(templatePageSize);

  return {
    scope, search, page, pageSize, setPage,
    changeScope: (next: TemplateScope) => { setScope(next); setPage(1); },
    changeSearch: (next: string) => { setSearch(next); setPage(1); },
    changePageSize: (next: number) => { setPageSize(next); setPage(1); },
  };
}

function TemplateBrowser({
  templates,
  browser,
  renderList,
  compact = false,
}: {
  templates: CaseTemplate[];
  browser: ReturnType<typeof useTemplateBrowser>;
  renderList: (items: CaseTemplate[]) => ReactNode;
  compact?: boolean;
}) {
  const { scope, search, page, pageSize } = browser;
  const scoped = templates.filter(template => template.scope === scope);
  const query = search.trim().toLowerCase();
  const filtered = scoped.filter(template => template.name.toLowerCase().includes(query));

  if (compact) {
    return (
      <Tabs
        value={scope}
        onValueChange={value => {
          const next = templateScopes.find(option => option === value);
          if (next) browser.changeScope(next);
        }}
        className="flex min-h-0 flex-1 flex-col space-y-3"
      >
        <TabsList
          aria-label="Template visibility"
          className="grid h-auto w-full grid-cols-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/55 p-1"
        >
          {templateScopes.map(option => (
            <TabsTrigger
              key={option}
              value={option}
              className="rounded-md border-0 px-2 py-1.5 text-xs font-medium text-[var(--text-secondary)] shadow-none transition-colors duration-150 data-[state=active]:bg-[var(--surface-elevated)] data-[state=active]:text-[var(--text-primary)] data-[state=active]:shadow-xs"
            >
              {compactTemplateScopeLabels[option]}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value={scope} className="mt-0 flex min-h-0 flex-1 flex-col gap-3">
          <div className="relative shrink-0">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <Input
              type="search"
              aria-label="Search templates in this group"
              placeholder="Search templates..."
              value={search}
              className="h-9 pl-8 text-xs"
              onChange={event => browser.changeSearch(event.target.value)}
            />
          </div>

          <div className="qa-scrollbar min-h-0 flex-1 overflow-y-auto">
            {filtered.length > 0 ? (
              renderList(paginateItems(filtered, page, pageSize))
            ) : (
              <div className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--surface-elevated)]/60 px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                {scoped.length > 0
                  ? "No templates match your search."
                  : "No templates in this group yet."}
              </div>
            )}
          </div>

          {filtered.length > Math.min(templatePageSize, pageSize) && (
            <div className="shrink-0">
              <Pagination
                compact
                currentPage={page}
                pageSize={pageSize}
                totalItems={filtered.length}
                itemLabel="templates"
                ariaLabel="Template pages"
                onPageChange={browser.setPage}
                onPageSizeChange={browser.changePageSize}
              />
            </div>
          )}
        </TabsContent>
      </Tabs>
    );
  }

  return (
    <Tabs value={scope} onValueChange={value => {
      const next = templateScopes.find(option => option === value);
      if (next) browser.changeScope(next);
    }}>
      <TabsList aria-label="Template visibility">
        {templateScopes.map(option => (
          <TabsTrigger key={option} value={option}>{compactTemplateScopeLabels[option]}</TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={scope} className="space-y-3">
        {scoped.length > 0 && (
          <Input type="search" aria-label="Search templates in this group" placeholder="Search templates..." value={search}
            onChange={event => browser.changeSearch(event.target.value)} />
        )}
        {filtered.length > 0 ? renderList(paginateItems(filtered, page, pageSize)) : (
          <p className="text-sm text-muted-foreground">
            {scoped.length > 0 ? "No templates match your search." : "No templates in this group yet."}
          </p>
        )}
        {filtered.length > Math.min(templatePageSize, pageSize) && (
          <Pagination currentPage={page} pageSize={pageSize} totalItems={filtered.length}
            itemLabel="templates" ariaLabel="Template pages" onPageChange={browser.setPage}
            onPageSizeChange={browser.changePageSize} />
        )}
      </TabsContent>
    </Tabs>
  );
}

type TemplateEditContext = { content: QaCaseContent; knownSecrets: readonly string[] };
type ApplyTemplateChanges = (changes: Partial<TemplateContent>, templateId: string) => void;

export function CaseTemplateDialog({ projectId, onApply, editContext, disabled, triggerLabel }: {
  projectId: string;
  onApply?: ApplyTemplateChanges;
  editContext?: TemplateEditContext | undefined;
  disabled?: boolean;
  triggerLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled}>
          {triggerLabel ?? (onApply ? "Use a template" : "Manage templates")}
        </Button>
      </DialogTrigger>
      <DialogContent
        size={onApply ? "2xl" : "lg"}
        className={
          onApply
            ? "flex max-h-[92dvh] w-[min(94vw,1280px)] max-w-[1280px] flex-col gap-0 overflow-hidden p-0"
            : "max-h-[90dvh]"
        }
        overlayClassName={onApply ? "qa-drawer-overlay" : undefined}
      >
        <DialogHeader
          className={
            onApply
              ? "shrink-0 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-6 py-4 pr-12"
              : undefined
          }
        >
          <DialogTitle>{onApply ? "Use a Template" : "Manage templates"}</DialogTitle>
          <DialogDescription className={onApply ? "text-xs text-[var(--text-secondary)]" : undefined}>
            {onApply
              ? "Choose a template, configure its inputs, and preview before applying."
              : "Create reusable starting points for test cases."}
          </DialogDescription>
          {!onApply && (
            <Link className="w-fit text-sm underline underline-offset-4" href={`/projects/${projectId}?tab=runs&view=templates`}>
              View template activity
            </Link>
          )}
        </DialogHeader>
        {open && (
          <TemplatePanel
            path={`/api/projects/${projectId}/qa/templates`}
            editContext={editContext}
            onClose={() => setOpen(false)}
            onApply={onApply ? (content, templateId) => { onApply(content, templateId); setOpen(false); } : undefined}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function TeamCaseTemplates() {
  const [activityOpen, setActivityOpen] = useState(false);
  const [activityRevision, setActivityRevision] = useState(0);

  return (
    <div className="space-y-4">
      <div className="space-y-0.5">
        <h2 className="text-base font-semibold text-[var(--text-primary)]">Manage templates</h2>
        <p className="text-xs text-[var(--text-secondary)]">
          Manage templates available to everyone who can create test cases.
        </p>
      </div>
      <TemplatePanel path="/api/admin/templates" fixedScope="team" onSaved={() => setActivityRevision(current => current + 1)} />
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3">
        <details className="min-w-0 flex-1" onToggle={event => setActivityOpen(event.currentTarget.open)}>
          <summary className="cursor-pointer text-sm font-medium text-[var(--text-primary)]">Recent activity</summary>
          {activityOpen && <RecentTemplateActivity revision={activityRevision} />}
        </details>
        <Link className="shrink-0 text-xs font-medium text-[var(--primary)] underline underline-offset-4" href="/admin?tab=audit-logs&view=templates">
          View template activity
        </Link>
      </div>
    </div>
  );
}

export function PersonalCaseTemplates() {
  return <TemplatePanel path="/api/my-templates" fixedScope="personal" />;
}

function RecentTemplateActivity({ revision }: { revision: number }) {
  const [response, setResponse] = useState<{ revision: number; logs?: AdminAuditLogItem[]; error?: string }>();
  const current = response?.revision === revision ? response : undefined;
  useEffect(() => {
    let active = true;
    qaRequest<{ logs: AdminAuditLogItem[] }>("/api/admin/audit-logs?view=everyone-templates").then(
      ({ logs }) => { if (active) setResponse({ revision, logs }); },
      () => { if (active) setResponse({ revision, error: "Unable to load recent activity." }); },
    );
    return () => { active = false; };
  }, [revision]);

  if (!current) return <p className="mt-2 text-sm text-muted-foreground" role="status">Loading recent activity…</p>;
  if (current.error) return <p className="mt-2 text-sm text-muted-foreground" role="alert">{current.error}</p>;
  if (!current.logs?.length) return <p className="mt-2 text-sm text-muted-foreground">No template changes recorded yet.</p>;
  return (
    <ol className="mt-2 divide-y">
      {current.logs.map(entry => (
        <li key={entry.id} className="py-2">
          <p className="break-words text-sm">
            {templateActivityActions[entry.action as TemplateActivityAction]} · {typeof entry.metadata.templateName === "string"
              ? entry.metadata.templateName : "Template"}
          </p>
          <p className="break-words text-xs text-muted-foreground">
            {entry.actor_email ?? "Unknown actor"} · {historyTimestamp(entry.created_at)} UTC
          </p>
        </li>
      ))}
    </ol>
  );
}

function TemplatePanel({ path, onApply, onClose, editContext, fixedScope, onSaved }: {
  path: string;
  onApply?: ApplyTemplateChanges | undefined;
  onClose?: (() => void) | undefined;
  editContext?: TemplateEditContext | undefined;
  fixedScope?: "personal" | "team" | undefined;
  onSaved?: (() => void) | undefined;
}) {
  const [library, setLibrary] = useState<CaseTemplateLibrary>();
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    qaRequest<CaseTemplateLibrary>(path).then(data => {
      if (active) setLibrary(data);
    }).catch((error: unknown) => {
      if (active) setLoadError(error instanceof Error ? error.message : "Unable to load templates.");
    });
    return () => { active = false; };
  }, [path, loadAttempt]);

  if (onApply) {
    if (loadError) {
      return (
        <div className="p-6">
          <Alert variant="destructive">
            <AlertDescription className="flex flex-wrap items-center gap-2">
              <span>{loadError}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => {
                setLoadError("");
                setLoadAttempt(current => current + 1);
              }}>Try again</Button>
            </AlertDescription>
          </Alert>
        </div>
      );
    }
    if (!library) {
      return (
        <div className="p-6">
          <TableSkeleton showHeader={false} columns={3} rows={4} />
        </div>
      );
    }
    return <ApplyTemplate templates={library.templates} onApply={onApply} onClose={onClose} editContext={editContext} />;
  }

  return (
    <>
      {loadError && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>{loadError}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => {
              setLoadError("");
              setLoadAttempt(current => current + 1);
            }}>Try again</Button>
          </AlertDescription>
        </Alert>
      )}
      {library
        ? <ManageTemplates path={path} library={library} onChange={setLibrary} fixedScope={fixedScope} onSaved={onSaved} />
        : !loadError && (
          fixedScope
            ? <TableSkeleton showHeader={false} columns={4} rows={5} />
            : <TableSkeleton showHeader={false} columns={3} rows={4} />
        )}
    </>
  );
}

function ApplyTemplate({ templates, onApply, onClose, editContext }: {
  templates: CaseTemplate[];
  onApply: ApplyTemplateChanges;
  onClose?: (() => void) | undefined;
  editContext?: TemplateEditContext | undefined;
}) {
  const [selected, setSelected] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [revealedFields, setRevealedFields] = useState<string[]>([]);
  const [error, setError] = useState("");
  const browser = useTemplateBrowser(templates.some(item => item.scope === "team") ? "team" : templates[0]?.scope ?? "personal");
  const template = templates.find(item => item.id === selected);
  const previewId = useId();
  const [review, setReview] = useState<ReturnType<typeof getTemplateCaseChanges>>();

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!template) return;
    try {
      const filled = fillCaseTemplate(template.content, values);
      if (!editContext) {
        onApply(filled, template.id);
        return;
      }

      const changes = getTemplateCaseChanges(editContext.content, filled);
      if (!changes.length) {
        setError("This template has no changes to apply.");
        return;
      }
      setError("");
      setReview(changes);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to apply the template.");
    }
  }

  if (review && template && editContext) {
    const sensitiveValues = templatePlaceholders(template.content)
      .filter(isSensitiveTemplateInput)
      .map(name => values[name] ?? "");
    return (
      <TemplateChangeReview
        changes={review}
        knownSecrets={[...editContext.knownSecrets, ...sensitiveValues]}
        hasAssertionOverrides={Object.keys(editContext.content.assertionMethods).length > 0}
        onBack={() => setReview(undefined)}
        onConfirm={changes => onApply(changes, template.id)}
      />
    );
  }

  if (!templates.length) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <FileText className="h-6 w-6 text-[var(--text-muted)]" aria-hidden="true" />
          <p className="mt-2 text-sm font-medium text-[var(--text-primary)]">No templates available</p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            No reusable templates have been created for this project yet.
          </p>
        </div>
        <DialogFooter className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-6 py-3.5">
          {onClose ? (
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
          ) : null}
        </DialogFooter>
      </div>
    );
  }

  const placeholders = template ? templatePlaceholders(template.content) : [];
  const rawStepsPreview = template ? renderLiveTemplatePreview(template.content.steps, values) : "";
  const rawExpectedPreview = template ? renderLiveTemplatePreview(template.content.expected, values) : "";
  const stepsWithheld = template ? hasPotentialUnvaultedSecret(template.content.steps) : false;
  const expectedWithheld = template ? hasPotentialUnvaultedSecret(template.content.expected) : false;
  const previewSteps = stepsWithheld ? [] : splitTemplateSteps(rawStepsPreview);

  return (
    <form className="flex min-h-0 flex-1 flex-col overflow-hidden" onSubmit={apply}>
      <div className="qa-scrollbar min-h-0 flex-1 overflow-y-auto lg:grid lg:grid-cols-[minmax(300px,34%)_minmax(0,1fr)] lg:overflow-hidden">
        {/* Left Panel: Template Browser (32%–35% on desktop) */}
        <div className="flex min-w-0 flex-col border-b border-[var(--border-subtle)] bg-[var(--surface-primary)]/45 p-4 sm:p-5 lg:min-h-0 lg:border-b-0 lg:border-r">
          <TemplateBrowser
            compact
            templates={templates}
            browser={browser}
            renderList={items => (
              <div
                role="radiogroup"
                aria-label="Choose a template"
                className="divide-y divide-[var(--border-subtle)]/70 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)]"
              >
                {items.map(item => {
                  const isSelected = selected === item.id;
                  const inputCount = templatePlaceholders(item.content).length;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => {
                        setSelected(item.id);
                        setValues(
                          editContext
                            ? prefillCaseTemplateInputs(item.content, editContext.content, editContext.knownSecrets)
                            : {},
                        );
                        setRevealedFields([]);
                        setError("");
                      }}
                      className={
                        isSelected
                          ? "group flex w-full cursor-pointer items-center justify-between gap-2.5 border-l-2 border-l-[var(--primary)] bg-[var(--primary)]/[0.08] px-3 py-2.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
                          : "group flex w-full cursor-pointer items-center justify-between gap-2.5 border-l-2 border-l-transparent px-3 py-2.5 text-left transition-colors duration-150 hover:bg-[var(--surface-secondary)]/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
                      }
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p
                          title={item.name}
                          className={
                            isSelected
                              ? "truncate text-xs font-semibold text-[var(--text-primary)]"
                              : "truncate text-xs font-medium text-[var(--text-primary)]"
                          }
                        >
                          {item.name}
                        </p>
                        <p className="truncate text-[11px] text-[var(--text-muted)]">
                          {inputCount === 0
                            ? "No inputs"
                            : `${inputCount} ${inputCount === 1 ? "input" : "inputs"}`}
                          {" · "}
                          <span className="capitalize">{item.content.method}</span>
                        </p>
                      </div>
                      <ChevronRight
                        className={
                          isSelected
                            ? "h-3.5 w-3.5 shrink-0 text-[var(--primary)] transition-transform duration-150 motion-reduce:transform-none"
                            : "h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[var(--text-primary)] motion-reduce:transform-none"
                        }
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>
            )}
          />
        </div>

        {/* Right Panel: Template Configuration & Live Preview (65%–68% on desktop) */}
        <div className="qa-scrollbar min-w-0 p-5 sm:p-6 lg:min-h-0 lg:overflow-y-auto">
          {template ? (
            <div className="space-y-5">
              {/* Selected Template Header */}
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
                <div className="min-w-0 space-y-0.5">
                  <h3 className="break-words text-base font-semibold tracking-tight text-[var(--text-primary)]">
                    {template.name}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {compactTemplateScopeLabels[template.scope]} template
                  </p>
                </div>
                <Badge variant="muted" className="shrink-0 capitalize">
                  Method: {template.content.method}
                </Badge>
              </div>

              {/* Configurable Inputs */}
              <section aria-label="Template inputs" className="space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Inputs
                </h4>
                {placeholders.length > 0 ? (
                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    {placeholders.map(name => {
                      const label = templatePlaceholderLabel(name);
                      const id = `${previewId}-input-${name}`;
                      const sensitive = isSensitiveTemplateInput(name);
                      const revealed = revealedFields.includes(name);
                      const wide = isWideTemplateInput(name);
                      return (
                        <div key={name} className={wide ? "grid gap-1.5 sm:col-span-2" : "grid gap-1.5"}>
                          <label htmlFor={id} className="text-xs font-medium text-[var(--text-secondary)]">
                            {label}
                          </label>
                          <div className="flex items-center gap-1.5">
                            <Input
                              id={id}
                              type={sensitive && !revealed ? "password" : "text"}
                              autoComplete={sensitive ? "new-password" : "off"}
                              placeholder={getTemplateInputPlaceholder(name)}
                              required
                              value={values[name] ?? ""}
                              onChange={event =>
                                setValues(current => ({ ...current, [name]: event.target.value }))
                              }
                            />
                            {sensitive && (
                              <Button
                                type="button"
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`${revealed ? "Hide" : "Show"} ${label.toLowerCase()}`}
                                aria-controls={id}
                                onClick={() =>
                                  setRevealedFields(current =>
                                    current.includes(name)
                                      ? current.filter(field => field !== name)
                                      : [...current, name],
                                  )
                                }
                              >
                                {revealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="rounded-lg bg-[var(--surface-secondary)]/40 px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
                    This template requires no custom inputs and is ready to apply immediately.
                  </p>
                )}
              </section>

              {/* Read-Only Live Preview: Steps + Expected Result */}
              <section aria-labelledby={previewId} className="space-y-4 border-t border-[var(--border-subtle)] pt-4">
                <div className="space-y-1.5">
                  <h4 id={previewId} className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Steps
                  </h4>
                  {stepsWithheld ? (
                    <div
                      role="status"
                      className="flex items-start gap-2.5 rounded-lg bg-[var(--status-flaky-bg)]/70 p-3 text-xs text-[var(--text-primary)]"
                    >
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-flaky-fg)]" aria-hidden="true" />
                      <span>Preview withheld pending credential review.</span>
                    </div>
                  ) : previewSteps.length > 0 ? (
                    <ol className="space-y-2 rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 text-xs leading-relaxed text-[var(--text-primary)]">
                      {previewSteps.map((step, index) => (
                        <li key={index} className="flex items-start gap-2.5">
                          <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[var(--surface-elevated)] text-[11px] font-medium tabular-nums text-[var(--text-secondary)]">
                            {index + 1}
                          </span>
                          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                            {step}
                          </span>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 text-xs text-[var(--text-muted)]">
                      No template steps recorded.
                    </p>
                  )}
                </div>

                {template.content.expected ? (
                  <div className="space-y-1.5">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Expected Result
                    </h4>
                    {expectedWithheld ? (
                      <div
                        role="status"
                        className="flex items-start gap-2.5 rounded-lg bg-[var(--status-flaky-bg)]/70 p-3 text-xs text-[var(--text-primary)]"
                      >
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-flaky-fg)]" aria-hidden="true" />
                        <span>Preview withheld pending credential review.</span>
                      </div>
                    ) : (
                      <p className="whitespace-pre-wrap break-words rounded-lg bg-[var(--surface-secondary)]/45 p-3.5 text-xs leading-relaxed text-[var(--text-primary)]">
                        {rawExpectedPreview}
                      </p>
                    )}
                  </div>
                ) : null}
              </section>

              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
            </div>
          ) : (
            <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-6 text-center">
              <FileText className="h-6 w-6 text-[var(--text-muted)]" aria-hidden="true" />
              <p className="mt-2.5 text-sm font-medium text-[var(--text-primary)]">
                Select a template
              </p>
              <p className="mt-1 max-w-xs text-xs text-[var(--text-muted)]">
                Choose a template to configure its inputs and preview its steps.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Persistent Dialog Footer */}
      <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-6 py-3.5">
        {onClose ? (
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" disabled={!template}>
          {editContext ? "Review changes" : "Apply template"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function TemplateChangeReview({ changes, knownSecrets, hasAssertionOverrides, onBack, onConfirm }: {
  changes: ReturnType<typeof getTemplateCaseChanges>;
  knownSecrets: readonly string[];
  hasAssertionOverrides: boolean;
  onBack: () => void;
  onConfirm: (changes: Partial<TemplateContent>) => void;
}) {
  const [selected, setSelected] = useState(() => new Set(changes.map(change => change.key)));
  const replacing = changes.filter(change => selected.has(change.key) && change.before.trim());
  const heading = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => { headingRef.current?.focus(); }, []);

  function display(value: string) {
    return formatCredentialsForDisplay(redactSecretValuesInText(value, knownSecrets));
  }

  return (
    <section aria-labelledby={heading} className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="qa-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
        <div className="space-y-1">
          <h3 id={heading} ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-[var(--text-primary)] focus:outline-none">
            Review template changes
          </h3>
          <p className="text-xs text-[var(--text-secondary)]">Choose which fields to apply to this case.</p>
        </div>
        <div className="space-y-3">
          {changes.map(({ key, label, before, after }) => (
            <div key={key} className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3.5 text-sm">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                <input type="checkbox" checked={selected.has(key)} className="h-4 w-4 rounded accent-[var(--primary)]" onChange={event => {
                  const checked = event.target.checked;
                  setSelected(current => {
                    const next = new Set(current);
                    if (checked) next.add(key);
                    else next.delete(key);
                    return next;
                  });
                }} />
                {label}
              </label>
              <dl className="grid gap-3 sm:grid-cols-2">
                <div className="min-w-0 rounded-md bg-[var(--surface-secondary)]/35 p-2.5">
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">Current</dt>
                  <dd className="mt-1 whitespace-pre-wrap break-words text-xs text-[var(--text-secondary)]">{before.trim() ? display(before) : "Empty"}</dd>
                </div>
                <div className="min-w-0 rounded-md bg-[var(--primary)]/[0.06] p-2.5">
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--primary)]">From template</dt>
                  <dd className="mt-1 whitespace-pre-wrap break-words text-xs text-[var(--text-primary)]">{display(after)}</dd>
                </div>
              </dl>
            </div>
          ))}
        </div>
        {hasAssertionOverrides && selected.has("expected") && (
          <p className="text-xs text-[var(--text-secondary)]">Replacing the expected result clears its per-assertion matching overrides. Review the matching settings before saving.</p>
        )}
        {replacing.length > 0 && (
          <p role="status" className="text-xs font-medium text-[var(--text-primary)]">Replace the current values for {replacing.map(change => change.label).join(", ")}?</p>
        )}
      </div>
      <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-6 py-3.5">
        <Button type="button" variant="outline" onClick={onBack}>Back</Button>
        <Button type="button" disabled={!selected.size} onClick={() => onConfirm(Object.fromEntries(
          changes.filter(change => selected.has(change.key)).map(change => [change.key, change.after]),
        ))}>
          {replacing.length ? "Replace selected fields" : "Apply template"}
        </Button>
      </DialogFooter>
    </section>
  );
}

function ManageTemplates({ path, library, onChange, fixedScope, onSaved }: {
  path: string;
  library: CaseTemplateLibrary;
  onChange: (library: CaseTemplateLibrary) => void;
  fixedScope?: "personal" | "team" | undefined;
  onSaved?: (() => void) | undefined;
}) {
  const teamOnly = fixedScope === "team";
  const [editor, setEditor] = useState<{ id?: string; definition: TemplateDefinition }>();
  const [retiring, setRetiring] = useState<CaseTemplate>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [matchingMethodFilter, setMatchingMethodFilter] = useState("");
  const [inputFilter, setInputFilter] = useState("");
  const browser = useTemplateBrowser("personal");
  const scopeOptions = templateScopes.filter(scope =>
    scope === "personal" || (scope === "project" ? library.canShareProject : library.canShareTeam),
  );
  const query = browser.search.trim().toLowerCase();
  const filtersActive = Boolean(query || matchingMethodFilter || inputFilter);
  const fixedScopeTemplates = fixedScope ? library.templates.filter(template =>
    template.scope === fixedScope && template.name.toLowerCase().includes(query)
    && (!matchingMethodFilter || template.content.method === matchingMethodFilter)
    && (!inputFilter || (templatePlaceholders(template.content).length > 0) === (inputFilter === "required")),
  ) : [];

  function clearFilters() {
    browser.changeSearch("");
    setMatchingMethodFilter("");
    setInputFilter("");
  }

  async function persist(body: Record<string, unknown>, savedScope?: TemplateScope) {
    setBusy(true);
    setError("");
    try {
      await qaRequest(path, body);
      onSaved?.();
      setEditor(undefined);
      setRetiring(undefined);
      onChange(await qaRequest<CaseTemplateLibrary>(path));
      if (!teamOnly && savedScope) {
        browser.changeScope(savedScope);
        browser.changeSearch("");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save the template change.");
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    try {
      const definition = parseTemplateDefinition(editor.definition);
      void persist({ action: "save", id: editor.id, definition }, definition.scope);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Enter the template details.");
    }
  }

  function update(definition: TemplateDefinition) {
    setEditor(current => current ? { ...current, definition } : undefined);
  }

  const renderList = (templates: CaseTemplate[]) => templates.length > 0 ? (
    <ul className="divide-y rounded-md border">
      {templates.map(template => (
        <li key={template.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <p className="min-w-0 break-words text-sm font-medium">{template.name}</p>
          {template.canManage && (
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" disabled={busy} aria-label={`Edit ${template.name}`}
                onClick={() => { setEditor({ id: template.id, definition: template }); setError(""); }}>Edit</Button>
              <Button size="sm" variant="ghost" disabled={busy} aria-label={`Retire ${template.name}`}
                onClick={() => { setRetiring(template); setError(""); }}>Retire</Button>
            </div>
          )}
        </li>
      ))}
    </ul>
  ) : (
    <p className="text-sm text-muted-foreground">{teamOnly ? "No templates available to everyone yet." : "You have no personal templates yet."}</p>
  );

  return (
    <>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {editor ? (
        <form className="space-y-3" onSubmit={save}>
          <div className={fixedScope ? "grid gap-3" : "grid gap-3 sm:grid-cols-2"}>
            <label className={labelClass}>
              Template name
              <Input required maxLength={100} disabled={busy} value={editor.definition.name}
                onChange={event => update({ ...editor.definition, name: event.target.value })} />
            </label>
            {!fixedScope && (
              <div className={labelClass}>
                <span>Available to</span>
                <SelectField
                  aria-label="Template visibility"
                  disabled={busy}
                  value={editor.definition.scope}
                  onValueChange={(next) => update({ ...editor.definition, scope: next as TemplateScope })}
                  options={scopeOptions.map((scope) => ({
                    value: scope,
                    label: templateScopeLabels[scope],
                  }))}
                />
              </div>
            )}
          </div>
          {editor.definition.scope === "team" && (
            <p className="text-xs text-muted-foreground">Available across the workspace to testers who can create cases in their project.</p>
          )}
          <p className="text-xs text-muted-foreground">Use {"{{page_url}}"} for values testers fill in when they apply the template.</p>
          {templateFields.map(({ key, label, rows, limit }) => (
            <label key={key} className={labelClass}>
              {label}
              <Textarea rows={rows} maxLength={limit} required={key !== "testData"}
                disabled={busy} value={editor.definition.content[key]} onChange={event => update({
                  ...editor.definition, content: { ...editor.definition.content, [key]: event.target.value },
                })} />
            </label>
          ))}
          <div className={labelClass}>
            <span>Matching method</span>
            <SelectField
              aria-label="Matching method"
              disabled={busy}
              value={editor.definition.content.method}
              onValueChange={(next) => update({
                ...editor.definition, content: { ...editor.definition.content, method: next as TemplateContent["method"] },
              })}
              options={matchingMethods.map((method) => ({
                value: method,
                label: method,
              }))}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => { setEditor(undefined); setError(""); }}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save template"}</Button>
          </DialogFooter>
        </form>
      ) : retiring ? (
        <>
          <p className="text-sm">Retire <strong>{retiring.name}</strong> from the template picker?</p>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => { setRetiring(undefined); setError(""); }}>Cancel</Button>
            <Button variant="destructive" disabled={busy} onClick={() => void persist({ action: "retire", id: retiring.id })}>
              {busy ? "Retiring…" : "Retire template"}
            </Button>
          </DialogFooter>
        </>
      ) : (
        <>
          {fixedScope ? (
            <DataSurface>
              <DataToolbar>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-64">
                    <Search
                      className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]"
                      aria-hidden="true"
                    />
                    <Input
                      type="search"
                      aria-label="Search template names"
                      placeholder="Search template names…"
                      className="h-9 pl-9 text-xs"
                      value={browser.search}
                      onChange={event => browser.changeSearch(event.target.value)}
                    />
                  </div>
                  {teamOnly && (
                    <>
                      <SelectField
                        aria-label="Filter by matching method"
                        className="h-9 w-36 text-xs"
                        value={matchingMethodFilter}
                        onValueChange={(next) => {
                          setMatchingMethodFilter(next);
                          browser.setPage(1);
                        }}
                        options={[
                          { value: "", label: "All methods" },
                          ...matchingMethods.map((method) => ({
                            value: method,
                            label: method.charAt(0).toUpperCase() + method.slice(1),
                          })),
                        ]}
                      />
                      <SelectField
                        aria-label="Filter by template inputs"
                        className="h-9 w-40 text-xs"
                        value={inputFilter}
                        onValueChange={(next) => {
                          setInputFilter(next);
                          browser.setPage(1);
                        }}
                        options={[
                          { value: "", label: "All inputs" },
                          { value: "required", label: "Requires inputs" },
                          { value: "none", label: "No inputs" },
                        ]}
                      />
                    </>
                  )}
                  {filtersActive && (
                    <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  )}
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setEditor({ definition: teamOnly ? { ...emptyTemplate, scope: "team" } : emptyTemplate });
                    setError("");
                  }}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  New template
                </Button>
              </DataToolbar>

              <div className="w-full overflow-x-auto qa-scrollbar">
                <Table aria-label={teamOnly ? "Team templates" : "Personal templates"}>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Template Name</TableHead>
                      <TableHead>Matching Method</TableHead>
                      <TableHead>Inputs</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {fixedScopeTemplates.length === 0 ? (
                      <TableEmptyRow
                        colSpan={4}
                        icon={<FileText className="h-5 w-5" aria-hidden="true" />}
                        title={
                          filtersActive
                            ? "No results match your filters"
                            : teamOnly
                              ? "No team templates yet"
                              : "No templates yet"
                        }
                        description={
                          filtersActive
                            ? "Try adjusting your search query or filters to view templates."
                            : teamOnly
                              ? "Create reusable test case templates available across all workspace projects."
                              : "Create reusable personal templates to speed up authoring test cases across your projects."
                        }
                        action={
                          filtersActive ? (
                            <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                              Clear filters
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              disabled={busy}
                              onClick={() => {
                                setEditor({ definition: teamOnly ? { ...emptyTemplate, scope: "team" } : emptyTemplate });
                                setError("");
                              }}
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              New template
                            </Button>
                          )
                        }
                      />
                    ) : (
                      paginateItems(fixedScopeTemplates, browser.page, browser.pageSize).map((template) => {
                        const placeholders = templatePlaceholders(template.content);
                        return (
                          <TableRow key={template.id}>
                            <TableCell className="min-w-[200px] font-medium text-[var(--text-primary)]">
                              {template.name}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              <Badge variant="muted" className="text-[11px] capitalize">
                                {template.content.method}
                              </Badge>
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-xs text-[var(--text-secondary)]">
                              {placeholders.length === 0
                                ? "None"
                                : `${placeholders.length} ${placeholders.length === 1 ? "input" : "inputs"}`}
                            </TableCell>
                            <TableCell className="whitespace-nowrap text-right">
                              {template.canManage ? (
                                <div className="inline-flex items-center justify-end gap-1">
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={busy}
                                    aria-label={`Edit ${template.name}`}
                                    onClick={() => { setEditor({ id: template.id, definition: template }); setError(""); }}
                                  >
                                    Edit
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={busy}
                                    aria-label={`Retire ${template.name}`}
                                    onClick={() => { setRetiring(template); setError(""); }}
                                  >
                                    Retire
                                  </Button>
                                </div>
                              ) : (
                                <span className="text-xs text-[var(--text-muted)]">Read-only</span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-4 py-2.5 text-xs text-[var(--text-muted)]">
                <span className="tabular-nums">
                  {fixedScopeTemplates.length}{" "}
                  {fixedScopeTemplates.length === 1 ? "template" : "templates"}
                </span>
                {fixedScopeTemplates.length > Math.min(templatePageSize, browser.pageSize) ? (
                  <Pagination
                    currentPage={browser.page}
                    pageSize={browser.pageSize}
                    totalItems={fixedScopeTemplates.length}
                    itemLabel="templates"
                    ariaLabel="Template pages"
                    onPageChange={browser.setPage}
                    onPageSizeChange={browser.changePageSize}
                  />
                ) : null}
              </div>
            </DataSurface>
          )
            : (
              <>
                <TemplateBrowser templates={library.templates} browser={browser} renderList={renderList} />
                {(browser.scope !== "team" || library.canShareTeam) && (
                  <DialogFooter>
                    <Button disabled={busy} onClick={() => {
                      setEditor({ definition: emptyTemplate });
                      setError("");
                    }}>New template</Button>
                  </DialogFooter>
                )}
              </>
            )}
        </>
      )}
    </>
  );
}
