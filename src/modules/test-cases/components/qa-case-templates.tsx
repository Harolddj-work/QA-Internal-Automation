"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import type { AdminAuditLogItem } from "@/app/api/admin/audit-logs/route";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/components/ui/card";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Pagination } from "@/shared/components/ui/pagination";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/components/ui/tabs";
import { paginateItems } from "@/shared/utils/pagination";
import { formatCredentialsForDisplay, redactSecretValuesInText } from "@/infrastructure/security/qa-credentials";
import { matchingMethods, qaRequest, type QaCaseContent } from "@/modules/reviews/services/qa-workflow";
import {
  emptyTemplate, fillCaseTemplate, getTemplateCaseChanges, isSensitiveTemplateInput, parseTemplateDefinition, prefillCaseTemplateInputs,
  templateFields, templatePlaceholderLabel, templatePlaceholders, templateScopeLabels, templateScopes,
  type CaseTemplate, type CaseTemplateLibrary, type TemplateContent, type TemplateDefinition, type TemplateScope,
} from "../services/qa-case-templates";
import { templateActivityActions, type TemplateActivityAction } from "../services/qa-template-activity";

const fieldClass = "w-full rounded-md border border-input bg-background px-3 py-2 text-sm";
const labelClass = "grid gap-1.5 text-sm font-medium";
const templatePageSize = 10;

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

function TemplateBrowser({ templates, browser, renderList }: {
  templates: CaseTemplate[];
  browser: ReturnType<typeof useTemplateBrowser>;
  renderList: (items: CaseTemplate[]) => ReactNode;
}) {
  const { scope, search, page, pageSize } = browser;
  const scoped = templates.filter(template => template.scope === scope);
  const query = search.trim().toLowerCase();
  const filtered = scoped.filter(template => template.name.toLowerCase().includes(query));

  return (
    <Tabs value={scope} onValueChange={value => {
      const next = templateScopes.find(option => option === value);
      if (next) browser.changeScope(next);
    }}>
      <TabsList aria-label="Template visibility">
        {templateScopes.map(option => (
          <TabsTrigger key={option} value={option}>{templateScopeLabels[option]}</TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={scope} className="space-y-3">
        {scoped.length > 0 && (
          <Input type="search" aria-label="Search templates in this group" placeholder="Search templates" value={search}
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

export function CaseTemplateDialog({ projectId, onApply, editContext, disabled }: {
  projectId: string;
  onApply?: ApplyTemplateChanges;
  editContext?: TemplateEditContext | undefined;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled}>
          {onApply ? "Use a template" : "Manage templates"}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{onApply ? "Use a template" : "Manage templates"}</DialogTitle>
          <DialogDescription>
            {onApply ? "Fill in a starting point, then review the case before saving." : "Create reusable starting points for test cases."}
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
    <Card>
      <CardHeader>
        <CardTitle>Manage templates</CardTitle>
        <CardDescription>Manage templates available to everyone who can create test cases.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <TemplatePanel path="/api/admin/templates" fixedScope="team" onSaved={() => setActivityRevision(current => current + 1)} />
        <details className="rounded-md border px-3 py-2" onToggle={event => setActivityOpen(event.currentTarget.open)}>
          <summary className="cursor-pointer text-sm font-medium">Recent activity</summary>
          {activityOpen && <RecentTemplateActivity revision={activityRevision} />}
        </details>
        <Link className="block w-fit text-sm underline underline-offset-4" href="/admin?tab=audit-logs&view=templates">
          View template activity
        </Link>
      </CardContent>
    </Card>
  );
}

export function PersonalCaseTemplates() {
  return (
    <Card>
      <CardContent className="pt-6">
        <TemplatePanel path="/api/my-templates" fixedScope="personal" />
      </CardContent>
    </Card>
  );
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

function TemplatePanel({ path, onApply, editContext, fixedScope, onSaved }: {
  path: string;
  onApply?: ApplyTemplateChanges | undefined;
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
        ? onApply
          ? <ApplyTemplate templates={library.templates} onApply={onApply} editContext={editContext} />
          : <ManageTemplates path={path} library={library} onChange={setLibrary} fixedScope={fixedScope} onSaved={onSaved} />
        : !loadError && <p role="status" className="text-sm text-muted-foreground">Loading templates…</p>}
    </>
  );
}

function ApplyTemplate({ templates, onApply, editContext }: {
  templates: CaseTemplate[];
  onApply: ApplyTemplateChanges;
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

  if (!templates.length) return <p className="text-sm text-muted-foreground">No templates are available yet.</p>;

  return (
    <>
      <TemplateBrowser templates={templates} browser={browser} renderList={items => (
        <fieldset className="divide-y rounded-md border">
          <legend className="sr-only">Choose a template</legend>
          {items.map(item => (
            <label key={item.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm">
              <input type="radio" name={`${previewId}-template`} value={item.id} checked={selected === item.id}
                className="accent-primary" onChange={() => {
                  setSelected(item.id);
                  setValues(editContext ? prefillCaseTemplateInputs(item.content, editContext.content, editContext.knownSecrets) : {});
                  setRevealedFields([]);
                  setError("");
                }} />
              <span className="min-w-0 break-words">{item.name}</span>
            </label>
          ))}
        </fieldset>
      )} />
      <form className="space-y-4" onSubmit={apply}>
        {template && (
          <>
            <h3 className="font-medium">{template.name}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {templatePlaceholders(template.content).map(name => {
                const label = templatePlaceholderLabel(name);
                const id = `${previewId}-input-${name}`;
                const sensitive = isSensitiveTemplateInput(name);
                const revealed = revealedFields.includes(name);
                return (
                  <div key={name} className={labelClass}>
                    <label htmlFor={id}>{label}</label>
                    <div className="flex items-center gap-1">
                      <Input
                        id={id}
                        type={sensitive && !revealed ? "password" : "text"}
                        autoComplete={sensitive ? "new-password" : "off"}
                        placeholder={name.endsWith("_selector") ? "e.g. #sign-in" : undefined}
                        required
                        value={values[name] ?? ""}
                        onChange={event => setValues(current => ({ ...current, [name]: event.target.value }))}
                      />
                      {sensitive && (
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          aria-label={`${revealed ? "Hide" : "Show"} ${label.toLowerCase()}`}
                          aria-controls={id}
                          onClick={() => setRevealedFields(current =>
                            current.includes(name) ? current.filter(field => field !== name) : [...current, name],
                          )}
                        >
                          {revealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <section aria-labelledby={previewId} className="space-y-1 rounded-md border bg-muted/20 p-3 text-sm">
              <h3 id={previewId} className="font-medium">Template steps</h3>
              <p className="whitespace-pre-wrap break-words text-muted-foreground">{template.content.steps}</p>
            </section>
          </>
        )}
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <DialogFooter><Button type="submit" disabled={!template}>{editContext ? "Review changes" : "Apply template"}</Button></DialogFooter>
      </form>
    </>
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
    <section aria-labelledby={heading} className="space-y-3">
      <h3 id={heading} ref={headingRef} tabIndex={-1} className="font-medium">Review template changes</h3>
      <p className="text-sm text-muted-foreground">Choose which fields to apply to this case.</p>
      {changes.map(({ key, label, before, after }) => (
        <div key={key} className="space-y-2 rounded-md border p-3 text-sm">
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" checked={selected.has(key)} className="accent-primary" onChange={event => {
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
          <dl className="grid gap-2 sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted-foreground">Current</dt>
              <dd className="whitespace-pre-wrap break-words">{before.trim() ? display(before) : "Empty"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">From template</dt>
              <dd className="whitespace-pre-wrap break-words">{display(after)}</dd>
            </div>
          </dl>
        </div>
      ))}
      {hasAssertionOverrides && selected.has("expected") && (
        <p className="text-sm text-muted-foreground">Replacing the expected result clears its per-assertion matching overrides. Review the matching settings before saving.</p>
      )}
      {replacing.length > 0 && (
        <p role="status" className="text-sm">Replace the current values for {replacing.map(change => change.label).join(", ")}?</p>
      )}
      <DialogFooter>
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
              <label className={labelClass}>
                Available to
                <select className={fieldClass} disabled={busy} value={editor.definition.scope}
                  onChange={event => update({ ...editor.definition, scope: event.target.value as TemplateScope })}>
                  {scopeOptions.map(scope => <option key={scope} value={scope}>{templateScopeLabels[scope]}</option>)}
                </select>
              </label>
            )}
          </div>
          {editor.definition.scope === "team" && (
            <p className="text-xs text-muted-foreground">Available across the workspace to testers who can create cases in their project.</p>
          )}
          <p className="text-xs text-muted-foreground">Use {"{{page_url}}"} for values testers fill in when they apply the template.</p>
          {templateFields.map(({ key, label, rows, limit }) => (
            <label key={key} className={labelClass}>
              {label}
              <textarea className={fieldClass} rows={rows} maxLength={limit} required={key !== "testData"}
                disabled={busy} value={editor.definition.content[key]} onChange={event => update({
                  ...editor.definition, content: { ...editor.definition.content, [key]: event.target.value },
                })} />
            </label>
          ))}
          <label className={labelClass}>
            Matching method
            <select className={fieldClass} disabled={busy} value={editor.definition.content.method}
              onChange={event => update({
                ...editor.definition, content: { ...editor.definition.content, method: event.target.value as TemplateContent["method"] },
              })}>
              {matchingMethods.map(method => <option key={method} value={method}>{method}</option>)}
            </select>
          </label>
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
            <>
              <div className="flex flex-wrap items-end gap-3">
                <label className={`${labelClass} min-w-48 flex-1`}>
                  Search
                  <Input type="search" placeholder="Search template names" value={browser.search}
                    onChange={event => browser.changeSearch(event.target.value)} />
                </label>
                {teamOnly && (
                  <>
                    <label className={labelClass}>
                      Matching method
                      <select className={`${fieldClass} h-10`} value={matchingMethodFilter} onChange={event => {
                        setMatchingMethodFilter(event.target.value);
                        browser.setPage(1);
                      }}>
                        <option value="">All methods</option>
                        {matchingMethods.map(method => (
                          <option key={method} value={method}>{method.charAt(0).toUpperCase() + method.slice(1)}</option>
                        ))}
                      </select>
                    </label>
                    <label className={labelClass}>
                      Template inputs
                      <select className={`${fieldClass} h-10`} value={inputFilter} onChange={event => {
                        setInputFilter(event.target.value);
                        browser.setPage(1);
                      }}>
                        <option value="">All templates</option>
                        <option value="required">Requires inputs</option>
                        <option value="none">No inputs</option>
                      </select>
                    </label>
                  </>
                )}
                {filtersActive && <Button type="button" variant="ghost" onClick={clearFilters}>Clear filters</Button>}
              </div>
              {filtersActive && fixedScopeTemplates.length === 0
                ? <p className="text-sm text-muted-foreground">No templates match your search or filters.</p>
                : renderList(paginateItems(fixedScopeTemplates, browser.page, browser.pageSize))}
              {fixedScopeTemplates.length > Math.min(templatePageSize, browser.pageSize) && (
                <Pagination currentPage={browser.page} pageSize={browser.pageSize} totalItems={fixedScopeTemplates.length}
                  itemLabel="templates" ariaLabel="Template pages" onPageChange={browser.setPage}
                  onPageSizeChange={browser.changePageSize} />
              )}
            </>
          )
            : <TemplateBrowser templates={library.templates} browser={browser} renderList={renderList} />}
          {(fixedScope || browser.scope !== "team" || library.canShareTeam) && (
            <DialogFooter>
              <Button disabled={busy} onClick={() => {
                setEditor({ definition: teamOnly ? { ...emptyTemplate, scope: "team" } : emptyTemplate });
                setError("");
              }}>New template</Button>
            </DialogFooter>
          )}
        </>
      )}
    </>
  );
}
