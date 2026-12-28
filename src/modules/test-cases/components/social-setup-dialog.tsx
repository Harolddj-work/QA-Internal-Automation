"use client";

import { useState } from "react";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Progress } from "@/shared/components/ui/progress";
import { buildSocialUpdates, socialPlan, type SocialSetupRequest } from "../../../../apps/worker/src/qa/social-setup";
import type { LibraryCase, QaCaseContent } from "@/modules/reviews/services/qa-workflow";

type SocialRow = { item: LibraryCase; plan: NonNullable<ReturnType<typeof socialPlan>> };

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
    const existing = item.content.testData.match(/^\s*(?:message text|zendesk search|ticket id)\s*:/im);
    if (!existing) sources[item.id] = saved ?? (matches.length === 1 ? matches[0]!.item.case_key : "");
  }
  const destinations = (platform: string) => creators.filter(row => row.plan.platform === platform).map(row => row.plan.data.get("url"));
  const postUrl = unique(destinations("Facebook Post"));
  const messengerUrl = unique(destinations("Facebook Messenger"));
  const zendeskUrl = unique(creators.map(row => row.plan.data.get("zendesk url") || row.item.content.socialSetup?.[scope]?.zendeskUrl))
    || zendeskSite || "";
  for (const { item, plan } of creators) {
    const settings = item.content.socialSetup?.[scope];
    const shared = plan.platform === "Facebook Post" ? postUrl : messengerUrl;
    overrides[item.id] = {
      ...(settings?.url && settings.url !== shared ? { url: settings.url } : {}),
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const creators = rows.filter(row => row.plan.operation !== "Find social ticket");
  const checks = rows.filter(row => row.plan.operation === "Find social ticket");
  const scope = environmentId || "default";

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
      <DialogContent size="lg" className="grid-cols-1 [overflow-wrap:anywhere]">
        <DialogHeader>
          <DialogTitle>Shared Facebook setup</DialogTitle>
          <DialogDescription>{environmentName} · Apply these settings to the cases below. Values already in a case’s Test Data take priority.</DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="space-y-4 text-sm">
          <label className="block space-y-1">
            <span className="font-medium">Zendesk test account</span>
            <Input value={input.zendeskUrl} placeholder="Subdomain or HTTPS account URL" onChange={e => setInput({ ...input, zendeskUrl: e.target.value })} />
          </label>
          {(["postUrl", "messengerUrl"] as const).map(key => {
            const post = key === "postUrl";
            const targets = creators.filter(row => row.plan.platform === (post ? "Facebook Post" : "Facebook Messenger"));
            if (!targets.length) return null;
            return (
              <label key={key} className="block space-y-1">
                <span className="font-medium">{post ? "Facebook test page URL" : "Messenger conversation URL"}</span>
                <Input type="url" value={input[key]} placeholder={post ? "https://www.facebook.com/profile.php?id=..." : "https://www.facebook.com/messages/t/..."} onChange={e => setInput({ ...input, [key]: e.target.value })} />
                <span className="block text-xs text-[var(--text-secondary)]">{targets.map(row => row.item.case_key).join(", ")}</span>
              </label>
            );
          })}
          {creators.map(({ item, plan }) => {
            const data = item.content.testData;
            const explicit = /^\s*message text\s*:/im.test(data);
            const overrides = input.overrides[item.id] ?? {};
            return (
              <div key={item.id} className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-3">
                {plan.platform === "Facebook Post" ? (
                  <p className="text-sm">
                    <span className="font-medium">{item.case_key}</span>
                    {explicit || input.messages[item.id] ? " · Uses the saved comment." : " · Generates a test comment with a unique run reference."}
                  </p>
                ) : (
                  <label className="block space-y-1">
                    <span className="font-medium">{item.case_key} · Message</span>
                    <Input value={explicit ? plan.data.get("message text") : input.messages[item.id] ?? ""} disabled={explicit} placeholder="Enter the exact customer text" onChange={e => setInput({ ...input, messages: { ...input.messages, [item.id]: e.target.value } })} />
                  </label>
                )}
                <details>
                  <summary className="cursor-pointer text-xs text-[var(--text-secondary)]">Case-specific destinations{overrides.url || overrides.zendeskUrl ? " ? Override active" : ""}</summary>
                  <div className="mt-2 space-y-2">
                    {(["url", "zendeskUrl"] as const).map(key => {
                      const locked = key === "url" ? /^\s*(?:url|customer url)\s*:/im.test(data) : /^\s*zendesk (?:url|subdomain|search)\s*:/im.test(data);
                      const current = key === "url" ? plan.data.get("url") : plan.data.get("zendesk url") || plan.data.get("zendesk search");
                      return (
                        <label key={key} className="block space-y-1">
                          <span>{key === "url" ? "Facebook URL" : "Zendesk account"}</span>
                          <Input disabled={locked} value={locked ? current ?? "" : overrides[key] ?? ""} placeholder="Use shared setting" onChange={e => setInput({ ...input, overrides: { ...input.overrides, [item.id]: { ...overrides, [key]: e.target.value } } })} />
                        </label>
                      );
                    })}
                  </div>
                </details>
              </div>
            );
          })}
          {checks.length > 0 && (
            <div className="space-y-2">
              <h3 className="font-semibold">Follow-up checks</h3>
              <p className="text-xs text-[var(--text-secondary)]">Select the creation case and its checks in the same run. Each check uses the verified ticket from that case.</p>
              {checks.map(({ item, plan }) => {
                const options = creators.filter(row => row.plan.platform === plan.platform);
                const existing = /^\s*(?:message text|zendesk search|ticket id)\s*:/im.test(item.content.testData);
                return (
                  <label key={item.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>{item.case_key} · {item.content.title}</span>
                    {existing ? <span className="text-xs text-[var(--text-secondary)]">Uses case data</span> : (
                      <select className="max-w-full rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2" value={input.sources[item.id] ?? ""}
                        onChange={e => setInput({ ...input, sources: { ...input.sources, [item.id]: e.target.value } })}>
                        <option value="">{item.content.socialSetup?.[scope]?.sourceCase ? "Keep existing link" : "Leave unlinked"}</option>
                        {options.map(row => <option key={row.item.id} value={row.item.case_key}>{row.item.case_key}</option>)}
                      </select>
                    )}
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>
        {error && <p role="alert" className="text-sm text-[var(--status-fail-fg)]">{error}</p>}
        {busy && <Progress indeterminate aria-label="Saving setup" />}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Close</Button>
          <Button disabled={busy || !creators.length} onClick={() => void save()}>{busy ? "Saving..." : "Save and prepare"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
