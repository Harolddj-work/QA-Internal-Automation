"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/components/ui/card";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { SelectField } from "@/shared/components/ui/select-field";
import { Textarea } from "@/shared/components/ui/textarea";
import { qaRequest } from "@/modules/reviews/services/qa-workflow";
import { MAX_PROJECT_NAME_LENGTH } from "../services/validation";
import { ProjectPoliciesPanel } from "./project-policies-panel";
import type { EnvironmentAuthMode, ProjectEnvironment } from "../../../../apps/worker/src/qa/project-environment.ts";

const authLabels: Record<EnvironmentAuthMode, string> = {
  none: "None",
  login: "Browser login",
  zendesk_oauth: "Zendesk OAuth access token (API)",
};

function EnvironmentForm({ projectId, environment, sourceBaseUrl, onSaved, onCancel }: {
  projectId: string;
  environment?: ProjectEnvironment | undefined;
  sourceBaseUrl: string | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [mode, setMode] = useState<EnvironmentAuthMode>(environment?.auth_mode ?? "none");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const mappings = Object.entries(environment?.ticket_forms ?? {}).map(([key, form]) => `${key}=${form.value}${form.original ? `,${form.original}` : ""}`).join("\n");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setError("");
    setSaving(true);
    try {
      await qaRequest(`/api/projects/${projectId}/environments`, { ...values, ...(environment ? { id: environment.id } : {}) });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save the environment.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4 rounded-lg border p-4">
      <fieldset disabled={saving} className="space-y-4">
        <legend className="mb-3 text-sm font-semibold">{environment ? `Edit ${environment.name}` : "Add environment"}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="environment-name">Environment name</Label><Input id="environment-name" name="name" maxLength={100} defaultValue={environment?.name} placeholder="Sandbox" required /></div>
          <div className="space-y-2"><Label htmlFor="environment-url">Base URL</Label><Input id="environment-url" name="baseUrl" type="url" defaultValue={environment?.base_url} placeholder="https://sandbox.example.com" required /></div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="original-case-url">Original Base URL in existing cases (optional)</Label>
            <Input id="original-case-url" name="sourceBaseUrl" type="url" placeholder={sourceBaseUrl ?? undefined} />
            <p className="text-sm text-[var(--text-secondary)]">{sourceBaseUrl
              ? "Enter a value only if you need to change which original address is replaced across this project."
              : "Enter the original address if it differs from this environment. Otherwise the first Base URL becomes the reference for existing cases."}</p>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="environment-auth">Authentication</Label>
          <SelectField
            id="environment-auth"
            name="authMode"
            aria-label="Authentication mode"
            value={mode}
            onValueChange={(next) => setMode(next as EnvironmentAuthMode)}
            options={Object.entries(authLabels).map(([key, label]) => ({
              value: key,
              label,
            }))}
          />
          {environment && mode !== "none" && <p className="text-xs text-[var(--text-secondary)]">Leave credentials blank to keep them for the same Base URL and authentication mode.</p>}
        </div>
        {mode === "login" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="environment-username">Test account username</Label><Input id="environment-username" name="username" autoComplete="off" maxLength={320} required={environment?.auth_mode !== "login"} /></div>
            <div className="space-y-2"><Label htmlFor="environment-password">Test account password</Label><Input id="environment-password" name="password" type="password" autoComplete="new-password" maxLength={2048} required={environment?.auth_mode !== "login"} /></div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="original-environment-username">Original username in existing cases (optional)</Label>
              <Input id="original-environment-username" name="originalUsername" autoComplete="off" maxLength={320} />
              <p className="text-sm text-[var(--text-secondary)]">Matches the saved username or email in standard login steps or Test Data.</p>
            </div>
          </div>
        )}
        {mode === "zendesk_oauth" && (
          <div className="space-y-2">
            <Label htmlFor="environment-oauth">Zendesk OAuth access token</Label>
            <Input id="environment-oauth" name="oauthToken" type="password" autoComplete="new-password" maxLength={4096} required={environment?.auth_mode !== "zendesk_oauth"} aria-describedby="environment-oauth-help" />
            <p id="environment-oauth-help" className="text-sm text-[var(--text-secondary)]">Paste an OAuth access token issued for this Zendesk site. When a test opens a Zendesk URL under <code>/api/</code>, the workbench sends the token with the request. For tests that sign in on a web page, choose Browser login.</p>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="environment-forms">Ticket forms (optional)</Label>
          <Textarea id="environment-forms" name="ticketForms" rows={3} maxLength={4000} defaultValue={mappings} aria-describedby="environment-form-format" />
          <p id="environment-form-format" className="text-xs text-[var(--text-secondary)]">Enter one mapping per line, such as <code>SUPPORT=456</code>. Use <code>SUPPORT=456,123</code> to also replace the original <code>ticket_form_id=123</code> in older case URLs.</p>
        </div>
      </fieldset>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save environment"}</Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
      </div>
    </form>
  );
}

export function ProjectEnvironments({ projectId, projectName, sourceBaseUrl, environments, canManage, canDuplicate }: {
  projectId: string;
  projectName: string;
  sourceBaseUrl: string | null;
  environments: ProjectEnvironment[];
  canManage: boolean;
  canDuplicate: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [copying, setCopying] = useState(false);
  const [copyError, setCopyError] = useState("");

  async function duplicate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setCopyError("");
    setCopying(true);
    try {
      const result = await qaRequest<{ projectId: string }>(`/api/projects/${projectId}/duplicate`, values);
      router.push(`/projects/${result.projectId}/environments`);
    } catch (cause) {
      setCopyError(cause instanceof Error ? cause.message : "Unable to duplicate this project.");
      setCopying(false);
    }
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Project environments</CardTitle>
          <CardDescription>Set the target address, authentication, and ticket forms for runs using the same saved test cases.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {sourceBaseUrl && <p className="break-all text-sm text-[var(--text-secondary)]">Original case Base URL <code>{sourceBaseUrl}</code></p>}
          <p className="text-sm text-[var(--text-secondary)]">
            Use <code>{"{{BASE_URL}}"}</code> in case URLs, <code>{"{{TICKET_FORM_NAME}}"}</code> for a mapped form, and <code>{"{{ENV_USERNAME}}"}</code> or <code>{"{{ENV_PASSWORD}}"}</code> for browser login fields.
          </p>
          {environments.length === 0 && <p className="text-sm text-[var(--text-secondary)]">No environments have been configured.</p>}
          {environments.length > 0 && (
            <ul className="divide-y rounded-lg border">
              {environments.map((environment) => (
                <li key={environment.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 text-sm"><p className="font-semibold">{environment.name}</p><p className="break-all text-[var(--text-secondary)]">{environment.base_url} · {authLabels[environment.auth_mode]}</p></div>
                  {canManage && <Button variant="outline" size="sm" onClick={() => setEditing(environment.id)} aria-label={`Edit ${environment.name}`}>Edit</Button>}
                </li>
              ))}
            </ul>
          )}
          {canManage && editing === null && <Button onClick={() => setEditing("new")}>Add environment</Button>}
          {canManage && editing !== null && (
            <EnvironmentForm
              key={editing}
              projectId={projectId}
              environment={environments.find((item) => item.id === editing)}
              sourceBaseUrl={sourceBaseUrl}
              onCancel={() => setEditing(null)}
              onSaved={() => { setEditing(null); setStatus("Environment saved."); router.refresh(); }}
            />
          )}
          {status && <p role="status" className="text-sm">{status}</p>}
        </CardContent>
      </Card>
      <ProjectPoliciesPanel projectId={projectId} />
      {canDuplicate && (
        <Card>
          <CardHeader>
            <CardTitle>Duplicate project</CardTitle>
            <CardDescription>Create a project with the current test cases and configure its target environments separately.</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="space-y-4" onSubmit={duplicate}>
              <div className="space-y-2"><Label htmlFor="duplicate-project-name">New project name</Label><Input id="duplicate-project-name" name="name" defaultValue={`${projectName.slice(0, MAX_PROJECT_NAME_LENGTH - 7)} (copy)`} maxLength={MAX_PROJECT_NAME_LENGTH} required disabled={copying} /></div>
              {!sourceBaseUrl && <div className="space-y-2"><Label htmlFor="duplicate-source-url">Original Base URL in the saved cases</Label><Input id="duplicate-source-url" name="sourceBaseUrl" type="url" required disabled={copying} /></div>}
              {copyError && <Alert variant="destructive"><AlertDescription>{copyError}</AlertDescription></Alert>}
              <Button type="submit" variant="outline" disabled={copying}>{copying ? "Duplicating…" : "Duplicate project"}</Button>
            </form>
          </CardContent>
        </Card>
      )}
    </>
  );
}
