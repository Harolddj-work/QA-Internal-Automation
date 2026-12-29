"use client";

import { useState } from "react";
import { ChevronRight, Link2, Pencil } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Progress } from "@/shared/components/ui/progress";
import { buildSocialUpdates, socialPlan, type SocialSetupRequest } from "../../../../apps/worker/src/qa/social-setup";
import { facebookPost } from "../../../../apps/worker/src/execution/facebook-page";
import type { LibraryCase, QaCaseContent } from "@/modules/reviews/services/qa-workflow";

type SocialRow = { item: LibraryCase; plan: NonNullable<ReturnType<typeof socialPlan>> };

function usesCaseData(item: LibraryCase) {
  return /^\s*(?:message text|zendesk search|ticket id)\s*:/im.test(item.content.testData);
}

export function socialRows(cases: readonly LibraryCase[], environmentId: string): SocialRow[] {
  return cases.flatMap(item => {
    if (item.content.skipReason || item.content.conversation) return [];
    const plan = socialPlan(item.content, environmentId);
    return plan ? [{ item, plan }] : [];
  });
}

function unique(values: (string | undefined)[]) {
  const distinct = new Set(values.filter(Boolean));
  return distinct.size === 1 ? [...distinct][0] ?? "" : "";
}

function initialSetup(rows: SocialRow[], environmentId: string, zendeskSite?: string): SocialSetupRequest {
  const creators = rows.filter(row => row.plan.operation !== "Find social ticket");
  const sources: Record<string, string> = {};
  const messages: Record<string, string> = {};
  const overrides: SocialSetupRequest["overrides"] = {};
  const scope = environmentId || "default";
  for (const { item, plan } of rows) {
    if (plan.operation !== "Find social ticket") {
      messages[item.id] = item.content.socialSetup?.[scope]?.message ?? "";
      continue;
    }
    const matches = creators.filter(row => row.plan.platform === plan.platform && row.item.content.sourceFile === item.content.sourceFile);
    const saved = item.content.socialSetup?.[scope]?.sourceCase;
    if (!usesCaseData(item)) sources[item.id] = saved ?? (matches.length === 1 ? matches[0]!.item.case_key : "");
  }
  const destinations = (platform: string) => creators.filter(row => row.plan.platform === platform).map(row => row.plan.data.get("url"));
  const postUrl = unique(destinations("Facebook Post").filter(url => url && facebookPost(url)));
  const messengerUrl = unique(destinations("Facebook Messenger"));
  const zendeskUrl = unique(creators.map(row => row.plan.data.get("zendesk url") || row.item.content.socialSetup?.[scope]?.zendeskUrl))
    || zendeskSite || "";
  for (const { item, plan } of creators) {
    const settings = item.content.socialSetup?.[scope];
    const shared = plan.platform === "Facebook Post" ? postUrl : messengerUrl;
    overrides[item.id] = {
      ...(settings?.url && settings.url !== shared && (plan.platform !== "Facebook Post" || facebookPost(settings.url))
        ? { url: settings.url } : {}),
      ...(settings?.zendeskUrl && settings.zendeskUrl !== zendeskUrl ? { zendeskUrl: settings.zendeskUrl } : {}),
    };
  }
  return { zendeskUrl, postUrl, messengerUrl, messages, sources, overrides };
}

export function SocialSetupDialog({ rows, environmentId, environmentName, onClose, onSave, zendeskSite }: {
  zendeskSite?: string | undefined;
  rows: SocialRow[];
  environmentId: string;
  environmentName: string;
  onClose: () => void;
  onSave: (updates: Map<string, QaCaseContent>, selected: string[]) => Promise<void>;
}) {
  const [input, setInput] = useState(() => initialSetup(rows, environmentId, zendeskSite));
  const [editingLinks, setEditingLinks] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const creators = rows.filter(row => row.plan.operation !== "Find social ticket");
  const checks = rows.filter(row => row.plan.operation === "Find social ticket");
  const scope = environmentId || "default";
  const groups = new Map<string | null, SocialRow[]>();
  for (const check of checks) {
    const { item } = check;
    const source = usesCaseData(item) ? null : input.sources[item.id] || item.content.socialSetup?.[scope]?.sourceCase || "";
    const group = groups.get(source);
    if (group) group.push(check);
    else groups.set(source, [check]);
  }

  async function save() {
    setError("");
    setBusy(true);
    try {
      const updates = buildSocialUpdates(rows.map(row => row.item), input, environmentId);
      const selected = [...creators.map(row => row.item.id), ...checks.filter(row => input.sources[row.item.id]).map(row => row.item.id)];
      await onSave(updates, selected);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the setup.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent size="lg" className="grid-cols-[minmax(0,1fr)] [overflow-wrap:anywhere]">
        <DialogHeader>
          <DialogTitle>Shared Facebook setup</DialogTitle>
          <DialogDescription>{environmentName} · Enter shared destinations once. A case’s Test Data takes priority.</DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="min-w-0 space-y-4 text-sm">
          <label className="block space-y-1">
            <span className="font-medium">Zendesk test account</span>
            <Input name="zendeskUrl" autoComplete="off" spellCheck={false} value={input.zendeskUrl} placeholder="Subdomain or HTTPS account URL" onChange={e => setInput({ ...input, zendeskUrl: e.target.value })} />
          </label>
          {(["postUrl", "messengerUrl"] as const).map(key => {
            const post = key === "postUrl";
            const targets = creators.filter(row => row.plan.platform === (post ? "Facebook Post" : "Facebook Messenger"));
            if (!targets.length) return null;
            return (
              <label key={key} className="block space-y-1">
                <span className="font-medium">{post ? "Facebook post permalink" : "Messenger conversation URL"}</span>
                <Input name={key} autoComplete="off" spellCheck={false} type="url" value={input[key]} placeholder={post ? "https://www.facebook.com/…/posts/…" : "https://www.facebook.com/messages/t/…"} onChange={e => setInput({ ...input, [key]: e.target.value })} />
                {post && <span className="block text-xs text-[var(--text-secondary)]">
                  Open the post’s timestamp and copy the URL from the address bar. Workbench comments on that post.
                </span>}
                <span className="block text-xs text-[var(--text-secondary)]">{targets.map(row => row.item.case_key).join(", ")}</span>
              </label>
            );
          })}
          {creators.map(({ item, plan }) => {
            const data = item.content.testData;
            const savedMessage = /^\s*message text\s*:[ \t]*\S/im.test(data) || input.messages[item.id];
            const type = plan.platform === "Facebook Post" ? "comment" : "message";
            const overrides = input.overrides[item.id] ?? {};
            const sharedUrl = plan.platform === "Facebook Post" ? input.postUrl : input.messengerUrl;
            return (
              <div key={item.id} className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-3">
                <p className="text-sm">
                  <span className="font-medium">{item.case_key}</span>
                  {" · "}{savedMessage ? `Uses the saved ${type}.` : `Generates a test ${type} with a unique run reference.`}
                </p>
                <details>
                  <summary className="cursor-pointer text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--ring)]">
                    Case-specific settings (optional){overrides.url || overrides.zendeskUrl ? " · Override active" : ""}
                  </summary>
                  <div className="mt-2 space-y-2">
                    <p className="text-xs text-[var(--text-secondary)]">
                      Leave these fields blank to use the shared settings.
                    </p>
                    {(["url", "zendeskUrl"] as const).map(key => {
                      const locked = key === "url"
                        ? /^\s*(?:url|customer url)\s*:/im.test(data) && (plan.platform !== "Facebook Post" || Boolean(facebookPost(plan.data.get("url") ?? "")))
                        : /^\s*zendesk (?:url|subdomain|search)\s*:/im.test(data);
                      const current = key === "url" ? plan.data.get("url") : plan.data.get("zendesk url") || plan.data.get("zendesk search");
                      const shared = key === "url" ? sharedUrl : input.zendeskUrl;
                      const label = key === "zendeskUrl" ? "Zendesk account" : plan.platform === "Facebook Post" ? "Facebook post permalink" : "Messenger conversation URL";
                      return (
                        <label key={key} className="block space-y-1">
                          <span>{label} {locked ? "(from Test Data)" : shared.trim() ? "(optional)" : "(required if blank above)"}</span>
                          <Input name={item.id + "-" + key} autoComplete="off" spellCheck={false} disabled={locked} value={locked ? current ?? "" : overrides[key] ?? ""} placeholder={shared.trim() ? "Use shared setting" : "Enter here or above"} onChange={e => setInput({ ...input, overrides: { ...input.overrides, [item.id]: { ...overrides, [key]: e.target.value } } })} />
                        </label>
                      );
                    })}
                  </div>
                </details>
              </div>
            );
          })}
          {checks.length > 0 && (
            <section className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold">Follow-up Checks</h3>
                {checks.some(({ item }) => !usesCaseData(item)) && (
                  <Button size="sm" variant="ghost" aria-expanded={editingLinks}
                    onClick={() => setEditingLinks(!editingLinks)}>
                    {editingLinks ? "Done" : <><Pencil aria-hidden="true" /> Edit Links</>}
                  </Button>
                )}
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                Run each ticket creation case with its checks. If it fails, those checks are blocked.
              </p>
              {editingLinks ? (
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {checks.map(({ item, plan }) => (
                    <li key={item.id} className="grid items-center gap-2 py-2 sm:grid-cols-[minmax(0,1fr)_12rem]">
                      <div className="min-w-0">
                        <span translate="no" className="font-medium">{item.case_key}</span>
                        <p className="text-xs text-[var(--text-secondary)]">{item.content.title}</p>
                      </div>
                      {usesCaseData(item) ? <span className="text-xs text-[var(--text-secondary)]">Uses Test Data</span> : (
                        <select name={"source-" + item.id} aria-label={"Ticket creation case for " + item.case_key}
                          className="h-10 w-full min-w-0 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                          value={input.sources[item.id] ?? ""}
                          onChange={e => setInput({ ...input, sources: { ...input.sources, [item.id]: e.target.value } })}>
                          <option value="">{item.content.socialSetup?.[scope]?.sourceCase ? "Keep existing link" : "Leave unlinked"}</option>
                          {creators.filter(row => row.plan.platform === plan.platform).map(row => (
                            <option key={row.item.id} value={row.item.case_key} translate="no">{row.item.case_key}</option>
                          ))}
                        </select>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="space-y-2">
                  {Array.from(groups, ([source, group]) => {
                    const creator = creators.find(row => row.item.case_key === source);
                    const type = creator?.plan.platform === "Facebook Post" ? "Post comment" : "Messenger message";
                    return (
                      <details key={source ?? "test-data"} className="group rounded-lg border border-[var(--border-subtle)]">
                        <summary className="grid cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-lg bg-[var(--surface-secondary)] px-3 py-2.5 hover:bg-[var(--nav-active-bg)] focus-visible:ring-2 focus-visible:ring-[var(--ring)] [&::-webkit-details-marker]:hidden">
                          <ChevronRight aria-hidden="true" className="size-4 text-[var(--text-secondary)] group-open:rotate-90" />
                          <span className="min-w-0 font-medium">
                            {source ? <span translate="no">{source}</span> : source === null ? "Uses Test Data" : "Unlinked"}
                            {creator && <span className="block text-xs font-normal text-[var(--text-secondary)] sm:ml-2 sm:inline">{type}</span>}
                          </span>
                          <span className="flex items-center gap-1 text-xs tabular-nums text-[var(--text-secondary)]">
                            {creator && <Link2 aria-hidden="true" className="size-3.5" />}
                            {group.length} {group.length === 1 ? "check" : "checks"}
                          </span>
                        </summary>
                        <ul className="divide-y divide-[var(--border-subtle)] px-3">
                          {group.map(({ item }) => (
                            <li key={item.id} className="grid gap-1 py-2 text-xs sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-3">
                              <span translate="no" className="font-medium">{item.case_key}</span>
                              <span className="text-[var(--text-secondary)]">{item.content.title}</span>
                            </li>
                          ))}
                        </ul>
                      </details>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </fieldset>
        {error && <p role="alert" className="text-sm text-[var(--status-fail-fg)]">{error}</p>}
        {busy && <Progress indeterminate aria-label="Saving setup" />}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Close</Button>
          <Button disabled={busy || !creators.length} onClick={() => void save()}>{busy ? "Saving…" : "Save and Prepare"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
