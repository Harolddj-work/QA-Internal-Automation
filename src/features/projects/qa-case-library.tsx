"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { matchingMethods, preparationLabels, qaRequest, type CasePreparation, type LibraryCase, type QaCaseContent } from "@/services/projects/qa-workflow";
import { credentialReviewMarker } from "@/services/projects/qa-credentials";

const blank: QaCaseContent = { title: "", precondition: "", testData: "", steps: "", expected: "", method: "exact", assertionMethods: {}, draft: false };
const fieldClass = "w-full rounded-md border border-input bg-background px-3 py-2 text-sm";
const textFields = [
  ["precondition", "Preconditions", 4000], ["testData", "Test data", 4000],
  ["steps", "Test steps", 12000], ["expected", "Expected result", 8000],
] as const;

function needsCredentialReview(content: QaCaseContent): boolean {
  return [content.title, content.precondition, content.testData, content.steps, content.expected].some(field => field.includes(credentialReviewMarker));
}

export function QaCaseLibrary({ projectId, cases, canEdit, initialCaseId }: { projectId: string; cases: LibraryCase[]; canEdit: boolean; initialCaseId?: string | undefined }) {
  const router = useRouter();
  const path = `/api/projects/${projectId}/qa`;
  const [editor, setEditor] = useState<LibraryCase | "new" | null>(() => canEdit ? cases.find(item => item.id === initialCaseId && !item.retired) ?? null : null);
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [showRetired, setShowRetired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [prepared, setPrepared] = useState<Record<string, CasePreparation>>({});
  const [retirement, setRetirement] = useState<LibraryCase | null>(null);
  const editorSection = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (editor) editorSection.current?.scrollIntoView({ block: "start" });
  }, [editor]);
  const visible = cases.filter(item => (showRetired || !item.retired) && `${item.case_key} ${item.content.title}`.toLowerCase().includes(filter.toLowerCase()));
  const visibleActive = visible.filter(item => !item.retired);
  const active = cases.filter(item => !item.retired);
  const selectedActive = selected.filter(id => active.some(item => item.id === id));
  const prepFor = (item: LibraryCase) => prepared[item.id]?.version === item.current_version ? prepared[item.id] : undefined;
  const ready = active.filter(item => {
    const preparation = prepFor(item);
    return !item.content.draft && (!preparation || preparation.status === "READY" || preparation.status === "SKIPPED");
  });
  const selectedReady = selected.filter(id => ready.some(item => item.id === id));
  const allVisibleSelected = visibleActive.length > 0 && visibleActive.every(item => selected.includes(item.id));
  const preparationIds = selectedActive.length ? selectedActive : visibleActive.map(item => item.id);

  async function submit(body: Record<string, unknown> | FormData, notice: string, run = false) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const { data, credentialReviewCount = 0, preparation } = await qaRequest<{ data?: string | number; credentialReviewCount?: number; preparation?: CasePreparation[] }>(path, body);
      if (preparation) {
        setPrepared(current => ({ ...current, ...Object.fromEntries(preparation.map(item => [item.id, item])) }));
        const passed = preparation.filter(item => item.status === "READY").length;
        const skipped = preparation.filter(item => item.status === "SKIPPED").length;
        setMessage(`${passed} passed instruction review, ${preparation.length - passed - skipped} need attention, ${skipped} configured to skip. See each case for details.`);
        return;
      }
      if (run && typeof data === "string") {
        router.push(`/projects/${projectId}/runs/${data}`);
        return;
      }
      const reviewNotice = credentialReviewCount > 0
        ? ` ${credentialReviewCount} saved as drafts with suspected credentials removed. Use Prepare Test Cases to see what needs editing.` : "";
      setMessage(typeof data === "number" ? `${data} ${data === 1 ? "case" : "cases"} imported.${reviewNotice}` : notice);
      setEditor(null);
      setRetirement(null);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update the case library.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-5">
    {canEdit && <div className="flex flex-wrap gap-2">
      <Button onClick={() => setEditor("new")} disabled={busy}>New Test Case</Button>
      <Button variant="outline" disabled={busy || !preparationIds.length} onClick={() => void submit({ action: "prepare", selected: preparationIds }, "")}>Prepare Test Cases{selectedActive.length ? ` (${selectedActive.length})` : ""}</Button>
      <Button variant="outline" disabled={busy || !ready.length} onClick={() => void submit({ action: "run", selected: ready.map(item => item.id) }, "", true)}>Run All Ready Cases</Button>
      <Button variant="outline" disabled={busy || !selectedReady.length} onClick={() => void submit({ action: "run", selected: selectedReady }, "", true)}>Run Selected ({selectedReady.length})</Button>
    </div>}
    {canEdit && <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void submit(new FormData(event.currentTarget), "Cases imported."); }}>
      <label className="space-y-1 text-sm">Import Excel and version matching IDs<Input type="file" name="workbook" accept=".xlsx" required /></label>
      <Button type="submit" variant="outline" disabled={busy}>Import Cases</Button>
    </form>}
    {message && <p role="status" className="text-sm">{message}</p>}
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    {editor && <div ref={editorSection} className="scroll-mt-24"><CaseEditor key={editor === "new" ? editor : `${editor.id}:${editor.current_version}`} item={editor === "new" ? null : editor} busy={busy}
      preparation={editor === "new" ? undefined : prepFor(editor)}
      onCancel={() => setEditor(null)} onSave={(key, content) => void submit({ action: "save", key, content,
        ...(editor === "new" ? {} : { id: editor.id, version: editor.current_version }) }, "Test case saved.")} /></div>}
    <div className="flex flex-wrap items-center gap-4">
      <Input className="max-w-sm" aria-label="Search test cases" placeholder="Search by case ID or title" value={filter} onChange={event => setFilter(event.target.value)} />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showRetired} onChange={event => setShowRetired(event.target.checked)} /> Show retired</label>
      {canEdit && <p className="text-sm text-muted-foreground">Select cases, including drafts, to prepare them. Only runnable cases enter the queue.</p>}
    </div>
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-left text-sm">
        <thead className="border-b bg-muted/30"><tr>
          {canEdit && <th className="p-3" scope="col"><input type="checkbox" aria-label="Select all visible cases" disabled={!visibleActive.length || busy} checked={allVisibleSelected}
            onChange={event => {
              const checked = event.currentTarget.checked;
              const ids = new Set(visibleActive.map(item => item.id));
              setSelected(current => checked ? [...new Set([...current, ...ids])] : current.filter(id => !ids.has(id)));
            }} /> Select</th>}
          <th className="p-3" scope="col">Case</th><th className="p-3" scope="col">Version</th><th className="p-3" scope="col">Status</th><th className="p-3" scope="col">Actions</th>
        </tr></thead>
        <tbody className="divide-y">
          {visible.map(item => {
            const preparation = prepFor(item);
            return <tr key={item.id}>
            {canEdit && <td className="p-3"><input type="checkbox" aria-label={`Select ${item.case_key}`} disabled={item.retired || busy}
              checked={selectedActive.includes(item.id)} onChange={event => {
                const checked = event.currentTarget.checked;
                setSelected(current => checked ? [...current.filter(id => id !== item.id), item.id] : current.filter(id => id !== item.id));
              }} /></td>}
            <td className="p-3"><span className="font-medium">{item.case_key}</span><span className="ml-2">{item.content.title}</span>
              <details className="mt-1 text-muted-foreground"><summary>Case details</summary><p className="whitespace-pre-wrap">{item.content.steps || "Steps are missing."}</p><p className="mt-1 whitespace-pre-wrap">{item.content.expected || "Expected result is missing."}</p></details>
            </td>
            <td className="p-3">{item.current_version}</td>
            <td className="p-3"><Badge variant={!item.retired && (preparation?.status === "READY" || (!preparation && !item.content.draft && !item.content.skipReason)) ? "emerald" : "muted"}>{item.retired ? "Retired" : preparation ? preparationLabels[preparation.status] : item.content.draft ? (needsCredentialReview(item.content) ? "Draft · Credential review" : "Draft") : item.content.skipReason ? "Skip configured" : "Ready for preparation"}</Badge>
              {preparation && !item.retired && <div className="mt-2"><PreparationDetails preparation={preparation} /></div>}
            </td>
            <td className="p-3"><div className="flex flex-wrap gap-2">
              <Button asChild size="sm" variant="ghost"><Link href={`/projects/${projectId}/cases/${item.id}`}>Version History</Link></Button>
              {canEdit && !item.retired && <>
                <Button size="sm" variant="outline" onClick={() => setEditor(item)} disabled={busy}>{preparation && preparation.status !== "READY" && preparation.status !== "SKIPPED" ? "Edit Instructions" : "Edit"}</Button>
                {ready.includes(item) && <Button size="sm" variant="outline" disabled={busy} onClick={() => void submit({ action: "run", selected: [item.id] }, "", true)}>{item.current_version > 1 ? "Run Updated Case" : "Run Case"}</Button>}
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setError(""); setRetirement(item); }}>Retire</Button>
              </>}
              {canEdit && item.retired && <Button size="sm" variant="outline" disabled={busy} onClick={() => void submit({ action: "restore", id: item.id }, "Case restored.")}>Unretire</Button>}
            </div></td>
          </tr>;
          })}
          {!visible.length && <tr><td className="p-5 text-muted-foreground" colSpan={canEdit ? 5 : 4}>No cases match this view.</td></tr>}
        </tbody>
      </table>
    </div>
    <Dialog open={retirement !== null} onOpenChange={open => { if (!open && !busy) setRetirement(null); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Retire {retirement?.case_key}?</DialogTitle>
          <DialogDescription>{retirement?.content.title} will be excluded from future runs. Its versions and past results will remain visible, and you can unretire it later.</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
        <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setRetirement(null)}>Cancel</Button>
          <Button variant="destructive" disabled={busy || !retirement} onClick={() => {
            if (retirement) void submit({ action: "remove", id: retirement.id }, "Case retired.");
          }}>{busy ? "Retiring…" : "Retire Case"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}

function PreparationDetails({ preparation }: { preparation: CasePreparation }) {
  return <details open={preparation.status !== "READY"} className="max-w-md space-y-1 text-sm">
    <summary className="cursor-pointer">Preparation details</summary>
    {preparation.reasons.length > 0 && <ul className="list-disc pl-5">{preparation.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
    {!!preparation.actions?.length && <div><p className="font-medium">Actions</p><ol className="list-decimal pl-5">{preparation.actions.map((action, index) => <li key={index}>{action}</li>)}</ol></div>}
    {!!preparation.assertions?.length && <div><p className="font-medium">Assertions</p><ol className="list-decimal pl-5">{preparation.assertions.map((assertion, index) => <li key={index}>{assertion}</li>)}</ol></div>}
  </details>;
}

function CaseEditor({ item, busy, onCancel, onSave, preparation }: { item: LibraryCase | null; busy: boolean; onCancel: () => void; onSave: (key: string, content: QaCaseContent) => void; preparation?: CasePreparation | undefined }) {
  const fieldId = useId();
  const [key, setKey] = useState(item?.case_key ?? "");
  const [content, setContent] = useState(item?.content ?? blank);
  const [overrides, setOverrides] = useState(Object.entries(content.assertionMethods));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave(key, { ...content, assertionMethods: Object.fromEntries(overrides) });
  }
  return <Card>
    <CardHeader><CardTitle>{item ? `Edit ${item.case_key} · version ${item.current_version}` : "New Test Case"}</CardTitle></CardHeader>
    <CardContent><form onSubmit={submit} className="space-y-4">
      {needsCredentialReview(content) && <p className="text-sm">Review fields marked <code>{credentialReviewMarker}</code>. Replace the credential-dependent instructions with a test session or a supported runtime placeholder before clearing the draft status.</p>}
      {preparation && <PreparationDetails preparation={preparation} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">Case ID<Input required maxLength={150} readOnly={Boolean(item)} value={key} onChange={event => setKey(event.target.value)} /></label>
        <label className="space-y-1 text-sm">Title<Input required maxLength={240} value={content.title} onChange={event => setContent(current => ({ ...current, title: event.target.value }))} /></label>
      </div>
      {textFields.map(([field, label, limit]) => <div key={field} className="space-y-1 text-sm">
        <label className="block" htmlFor={`${fieldId}-${field}`}>{label}</label>
        <textarea id={`${fieldId}-${field}`} className={fieldClass} rows={field === "steps" ? 5 : 2} maxLength={limit} value={content[field]} required={!content.draft && !content.skipReason?.trim() && field !== "testData"}
          onChange={event => {
            const value = event.currentTarget.value;
            setContent(current => ({ ...current, [field]: value }));
          }} />
      </div>)}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">Default matching method<select className={fieldClass} value={content.method}
          onChange={event => setContent(current => ({ ...current, method: event.target.value as QaCaseContent["method"] }))}>
          {matchingMethods.map(method => <option key={method} value={method}>{method}</option>)}
        </select></label>
        <label className="space-y-1 text-sm">Login dependency group (optional)<Input maxLength={100} placeholder="Same value for cases that depend on the same login" value={content.loginGroup ?? ""}
          onChange={event => setContent(current => ({ ...current, loginGroup: event.target.value }))} /></label>
      </div>
      <label className="block space-y-1 text-sm">Reason to skip this case during execution (optional)<Input maxLength={1000} value={content.skipReason ?? ""}
        onChange={event => setContent(current => ({ ...current, skipReason: event.target.value }))} /></label>
      <fieldset className="space-y-2 rounded-md border p-3">
        <legend className="px-1 text-sm font-medium">Assertion overrides</legend>
        <p className="text-sm text-muted-foreground">Matching methods apply to text, value, and URL assertions. Visibility and element-state checks keep their own behavior.</p>
        {overrides.map(([index, method], row) => <div className="flex flex-wrap items-center gap-2" key={row}>
          <Input className="w-28" type="number" min={1} max={99} required aria-label="Assertion number" value={index}
            onChange={event => setOverrides(current => current.map((entry, i) => i === row ? [event.target.value, entry[1]] : entry))} />
          <select className="rounded border bg-background px-3 py-2 text-sm" aria-label="Assertion matching method" value={method}
            onChange={event => setOverrides(current => current.map((entry, i) => i === row ? [entry[0], event.target.value as QaCaseContent["method"]] : entry))}>
            {matchingMethods.map(option => <option key={option} value={option}>{option}</option>)}
          </select>
          <Button type="button" size="sm" variant="ghost" onClick={() => setOverrides(current => current.filter((_, i) => i !== row))}>Remove Override</Button>
        </div>)}
        <Button type="button" size="sm" variant="outline" disabled={overrides.length >= 99} onClick={() => setOverrides(current => [...current, ["", "exact"]])}>Add Override</Button>
      </fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={content.draft} onChange={event => {
        const draft = event.currentTarget.checked;
        setContent(current => ({ ...current, draft }));
      }} /> Save as draft</label>
      <div className="flex gap-2"><Button type="submit" disabled={busy || new Set(overrides.map(([index]) => index)).size !== overrides.length}>{content.draft ? "Save Draft" : "Save Case"}</Button><Button type="button" variant="outline" onClick={onCancel}>Cancel</Button></div>
    </form></CardContent>
  </Card>;
}
