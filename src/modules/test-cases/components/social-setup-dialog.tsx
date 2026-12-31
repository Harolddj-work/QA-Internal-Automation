"use client";

import { useState } from "react";
import { ChevronRight, Link2, Pencil } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Progress } from "@/shared/components/ui/progress";
import {
  buildSharedSetupUpdates,
  channelDestinationMeta,
  collectSharedSetupRows,
  type SharedSetupRequest,
  type SharedSetupRow,
} from "../../../../apps/worker/src/qa/shared-setup";
import { dynamicChannelLabel, type DynamicChannel } from "../../../../apps/worker/src/conversion/utils/dynamic-workflow";
import { facebookPost } from "../../../../apps/worker/src/execution/facebook-page";
import type { LibraryCase, QaCaseContent } from "@/modules/reviews/services/qa-workflow";

export type SocialRow = SharedSetupRow<LibraryCase>;

export function socialRows(
  cases: readonly LibraryCase[],
  environmentId: string,
  zendeskSite?: string | null,
): SocialRow[] {
  return collectSharedSetupRows(cases, environmentId, zendeskSite);
}

function unique(values: (string | undefined)[]) {
  const distinct = new Set(values.filter(Boolean));
  return distinct.size === 1 ? [...distinct][0] ?? "" : "";
}

function summarizeCaseKeys(rows: readonly SocialRow[], maxShown = 6): string {
  const keys = rows.map(row => row.item.case_key);
  if (keys.length <= maxShown) return keys.join(", ");
  return `${keys.slice(0, maxShown).join(", ")} + ${keys.length - maxShown} more`;
}

function initialSetup(
  rows: readonly SocialRow[],
  environmentId: string,
  zendeskSite?: string,
): SharedSetupRequest {
  const scope = environmentId || "default";
  const creators = rows.filter(row => row.isCreator);
  const destinationRows = rows.filter(row => row.needsDestination !== null);
  const followUpRows = rows.filter(row => row.isFollowUp);

  const sources: Record<string, string> = {};
  const messages: Record<string, string> = {};
  const overrides: SharedSetupRequest["overrides"] = {};
  const channelDestinations: Partial<Record<DynamicChannel, string>> = {};

  for (const row of destinationRows) {
    messages[row.item.id] = row.item.content.socialSetup?.[scope]?.message ?? "";
  }

  for (const row of followUpRows) {
    if (row.lockedSource) continue;
    const sameChannelCreators = creators.filter(
      candidate => candidate.channel === row.channel && candidate.item.content.sourceFile === row.item.content.sourceFile,
    );
    const saved = row.currentSourceCase;
    sources[row.item.id] = saved ?? (sameChannelCreators.length === 1 ? sameChannelCreators[0]!.item.case_key : "");
  }

  const urlChannels = [...new Set(destinationRows.filter(row => row.needsDestination === "url").map(row => row.channel))];
  for (const channel of urlChannels) {
    const channelRows = destinationRows.filter(row => row.channel === channel && row.needsDestination === "url");
    const values = channelRows.map(row => row.currentUrl).filter((url): url is string => {
      if (!url) return false;
      return channel === "facebook_post" ? Boolean(facebookPost(url)) : true;
    });
    channelDestinations[channel] = unique(values);
  }

  const emailRecipient = unique(
    destinationRows
      .filter(row => row.needsDestination === "recipient")
      .map(row => row.currentRecipient),
  );

  const zendeskUrl = zendeskSite
    ? `https://${zendeskSite}.zendesk.com`
    : unique(rows.filter(row => row.usesZendesk).map(row => row.currentZendeskUrl));

  for (const row of destinationRows) {
    const settings = row.item.content.socialSetup?.[scope];
    const sharedUrl = channelDestinations[row.channel] ?? "";
    overrides[row.item.id] = {
      ...(settings?.url && settings.url !== sharedUrl && (row.channel !== "facebook_post" || facebookPost(settings.url))
        ? { url: settings.url }
        : {}),
      ...(settings?.recipient && settings.recipient !== emailRecipient
        ? { recipient: settings.recipient }
        : {}),
      ...(settings?.zendeskUrl && settings.zendeskUrl !== zendeskUrl
        ? { zendeskUrl: settings.zendeskUrl }
        : {}),
    };
  }

  return { zendeskUrl, channelDestinations, emailRecipient, messages, sources, overrides };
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
  const [editingZendesk, setEditingZendesk] = useState(() => !zendeskSite);
  const [editingLinks, setEditingLinks] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const scope = environmentId || "default";
  const destinationRows = rows.filter(row => row.needsDestination !== null);
  const creators = rows.filter(row => row.isCreator);
  const followUps = rows.filter(row => row.isFollowUp);
  const anyUsesZendesk = rows.some(row => row.usesZendesk);

  const destinationChannels = [...new Set(destinationRows.map(row => row.channel))];

  const groups = new Map<string | null, SocialRow[]>();
  for (const check of followUps) {
    const source = check.lockedSource
      ? null
      : input.sources[check.item.id] || check.currentSourceCase || "";
    const group = groups.get(source);
    if (group) group.push(check);
    else groups.set(source, [check]);
  }

  const titleLabel = destinationChannels.length === 1
    ? `Shared ${dynamicChannelLabel(destinationChannels[0]!)} setup`
    : "Shared channel setup";

  const hasAnySaveTarget = destinationRows.length > 0 || followUps.length > 0;

  async function save() {
    setError("");
    setBusy(true);
    try {
      const { updates, affectedIds } = buildSharedSetupUpdates(rows, input, environmentId);
      const selected = affectedIds.length > 0
        ? affectedIds
        : [...new Set([
          ...destinationRows.map(row => row.item.id),
          ...followUps.filter(row => input.sources[row.item.id]).map(row => row.item.id),
        ])];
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
          <DialogTitle>{titleLabel}</DialogTitle>
          <DialogDescription>
            {environmentName} · Enter shared destinations once. A case’s Test Data takes priority.
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="min-w-0 space-y-4 text-sm">
          {anyUsesZendesk && (
            zendeskSite && !editingZendesk ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 px-3 py-2">
                <div className="min-w-0">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">Zendesk test account</span>
                  <p className="text-sm font-medium text-[var(--text-primary)]">{zendeskSite}.zendesk.com (connected)</p>
                </div>
                <Button type="button" size="sm" variant="ghost" onClick={() => setEditingZendesk(true)}>
                  Override
                </Button>
              </div>
            ) : (
              <label className="block space-y-1">
                <span className="font-medium">Zendesk test account</span>
                <Input
                  name="zendeskUrl"
                  autoComplete="off"
                  spellCheck={false}
                  value={input.zendeskUrl}
                  placeholder="Subdomain or HTTPS account URL"
                  onChange={e => setInput({ ...input, zendeskUrl: e.target.value })}
                />
              </label>
            )
          )}

          {destinationChannels.map(channel => {
            const targets = destinationRows.filter(row => row.channel === channel);
            if (!targets.length) return null;
            const meta = channelDestinationMeta(channel);
            const isEmail = channel === "email";
            const value = isEmail ? input.emailRecipient : (input.channelDestinations[channel] ?? "");
            return (
              <label key={channel} className="block space-y-1">
                <span className="font-medium">{meta.label}</span>
                <Input
                  name={`channel-${channel}`}
                  autoComplete="off"
                  spellCheck={false}
                  type={meta.inputType}
                  value={value}
                  placeholder={meta.placeholder}
                  onChange={e => {
                    const nextVal = e.target.value;
                    if (isEmail) {
                      setInput({ ...input, emailRecipient: nextVal });
                    } else {
                      setInput({
                        ...input,
                        channelDestinations: { ...input.channelDestinations, [channel]: nextVal },
                      });
                    }
                  }}
                />
                {meta.hint && (
                  <span className="block text-xs text-[var(--text-secondary)]">{meta.hint}</span>
                )}
                <span className="block text-xs text-[var(--text-secondary)]">
                  Applies to {targets.length} {targets.length === 1 ? "case" : "cases"}: {summarizeCaseKeys(targets)}
                </span>
              </label>
            );
          })}

          {destinationRows.length > 0 && (
            <details className="rounded-lg border border-[var(--border-subtle)] p-3">
              <summary className="cursor-pointer text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--ring)]">
                Case-specific overrides ({destinationRows.length} {destinationRows.length === 1 ? "case" : "cases"})
                {destinationRows.some(row => {
                  const ov = input.overrides[row.item.id];
                  return Boolean(ov?.url || ov?.recipient || ov?.zendeskUrl);
                }) ? " · Override active" : ""}
              </summary>
              <div className="mt-3 space-y-2.5">
                <p className="text-xs text-[var(--text-secondary)]">
                  Leave blank to use the shared destination entered above.
                </p>
                {destinationRows.map(row => {
                  const { item, channel, needsDestination } = row;
                  const meta = channelDestinationMeta(channel);
                  const overrides = input.overrides[item.id] ?? {};
                  const isEmail = needsDestination === "recipient";
                  const sharedDest = isEmail ? input.emailRecipient : (input.channelDestinations[channel] ?? "");
                  const lockedDest = isEmail ? row.lockedRecipient : row.lockedUrl;
                  const currentDest = isEmail ? row.currentRecipient : row.currentUrl;
                  const overrideValue = isEmail ? (overrides.recipient ?? "") : (overrides.url ?? "");
                  return (
                    <div key={item.id} className="space-y-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-2.5">
                      <p className="text-xs">
                        <span className="font-medium text-[var(--text-primary)]">{item.case_key}</span>
                        {" · "}
                        <span className="text-[var(--text-secondary)]">{row.channelLabel} · {item.content.title}</span>
                      </p>
                      <label className="block space-y-1">
                        <span className="text-xs text-[var(--text-secondary)]">
                          {meta.label} {lockedDest ? "(from Test Data)" : sharedDest.trim() ? "(optional)" : "(required if blank above)"}
                        </span>
                        <Input
                          name={`${item.id}-dest`}
                          autoComplete="off"
                          spellCheck={false}
                          type={meta.inputType}
                          disabled={lockedDest}
                          value={lockedDest ? (currentDest ?? "") : overrideValue}
                          placeholder={sharedDest.trim() ? "Use shared setting" : "Enter here or above"}
                          onChange={e => {
                            const nextVal = e.target.value;
                            setInput({
                              ...input,
                              overrides: {
                                ...input.overrides,
                                [item.id]: {
                                  ...overrides,
                                  ...(isEmail ? { recipient: nextVal } : { url: nextVal }),
                                },
                              },
                            });
                          }}
                        />
                      </label>
                    </div>
                  );
                })}
              </div>
            </details>
          )}

          {followUps.length > 0 && (
            <section className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold">Follow-up Checks</h3>
                {followUps.some(row => !row.lockedSource) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-expanded={editingLinks}
                    onClick={() => setEditingLinks(!editingLinks)}
                  >
                    {editingLinks ? "Done" : <><Pencil aria-hidden="true" /> Edit Links</>}
                  </Button>
                )}
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                Run each ticket creation case with its follow-up checks. If the creation case fails, its follow-ups are blocked.
              </p>
              {editingLinks ? (
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {followUps.map(row => {
                    const { item } = row;
                    const sortedCreators = [...creators].sort(
                      (a, b) => (a.channel === row.channel ? 0 : 1) - (b.channel === row.channel ? 0 : 1),
                    );
                    return (
                      <li key={item.id} className="grid items-center gap-2 py-2 sm:grid-cols-[minmax(0,1fr)_13rem]">
                        <div className="min-w-0">
                          <span translate="no" className="font-medium">{item.case_key}</span>
                          <p className="text-xs text-[var(--text-secondary)]">{item.content.title}</p>
                        </div>
                        {row.lockedSource ? (
                          <span className="text-xs text-[var(--text-secondary)]">Uses Test Data</span>
                        ) : (
                          <select
                            name={"source-" + item.id}
                            aria-label={"Ticket creation case for " + item.case_key}
                            className="h-10 w-full min-w-0 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                            value={input.sources[item.id] ?? ""}
                            onChange={e => setInput({ ...input, sources: { ...input.sources, [item.id]: e.target.value } })}
                          >
                            <option value="">
                              {item.content.socialSetup?.[scope]?.sourceCase ? "Keep existing link" : "Leave unlinked"}
                            </option>
                            {sortedCreators.map(creator => (
                              <option key={creator.item.id} value={creator.item.case_key} translate="no">
                                {creator.item.case_key} · {creator.channelLabel}
                              </option>
                            ))}
                          </select>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="space-y-2">
                  {Array.from(groups, ([source, group]) => {
                    const creator = creators.find(row => row.item.case_key === source);
                    return (
                      <details key={source ?? "test-data"} className="group rounded-lg border border-[var(--border-subtle)]">
                        <summary className="grid cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-lg bg-[var(--surface-secondary)] px-3 py-2.5 hover:bg-[var(--nav-active-bg)] focus-visible:ring-2 focus-visible:ring-[var(--ring)] [&::-webkit-details-marker]:hidden">
                          <ChevronRight aria-hidden="true" className="size-4 text-[var(--text-secondary)] group-open:rotate-90" />
                          <span className="min-w-0 font-medium">
                            {source ? <span translate="no">{source}</span> : source === null ? "Uses Test Data" : "Unlinked"}
                            {creator && (
                              <span className="block text-xs font-normal text-[var(--text-secondary)] sm:ml-2 sm:inline">
                                {creator.channelLabel}
                              </span>
                            )}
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
          <Button disabled={busy || !hasAnySaveTarget} onClick={() => void save()}>
            {busy ? "Saving…" : "Save and Prepare"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
