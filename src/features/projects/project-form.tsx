"use client";

import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { APP_ROUTES } from "@/lib/constants";
import { MAX_PROJECT_DESCRIPTION_LENGTH, MAX_PROJECT_NAME_LENGTH } from "@/services/projects/validation";

const textareaStyle = "min-h-24 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:opacity-50";

export function ProjectForm({ projectId, memberEmails = [] }: { projectId?: string; memberEmails?: string[] }) {
  const router = useRouter();
  const fieldId = useId();
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    setFeedback(null);
    try {
      const response = await fetch(projectId ? `/api/projects/${projectId}/members` : "/api/projects", {
        method: projectId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(fields)),
      });
      if (response.status === 204) {
        setFeedback({ error: false, message: "Project access updated." });
        router.refresh();
        return;
      }
      const result = await response.json();
      if (!response.ok || typeof result.projectId !== "string") {
        setFeedback({ error: true, message: typeof result.error === "string" ? result.error : "Unable to save the project." });
        return;
      }
      router.push(`${APP_ROUTES.projects}/${result.projectId}`);
    } catch {
      setFeedback({ error: true, message: "Unable to save the project. Try again." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{projectId ? "Manage Project Access" : "Project Details"}</CardTitle>
        <CardDescription>Members can upload workbooks and view project activity, results, and token usage.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="max-w-xl space-y-4">
          {!projectId ? (
            <>
              <div className="space-y-1.5">
                <Label htmlFor={`${fieldId}-name`}>Project name</Label>
                <Input id={`${fieldId}-name`} name="name" maxLength={MAX_PROJECT_NAME_LENGTH} required disabled={saving} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${fieldId}-description`}>Description (optional)</Label>
                <textarea id={`${fieldId}-description`} name="description" className={textareaStyle}
                  maxLength={MAX_PROJECT_DESCRIPTION_LENGTH} disabled={saving} />
              </div>
            </>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor={`${fieldId}-members`}>{projectId ? "Member emails" : "Member emails (optional)"}</Label>
            <p id={`${fieldId}-members-help`} className="text-xs text-[var(--text-muted)]">
              Enter existing workbench email addresses, one per line. {projectId ? "Remove an address and save to revoke its access." : "You can add members later."}
            </p>
            <textarea id={`${fieldId}-members`} aria-describedby={`${fieldId}-members-help`} name="members" className={textareaStyle}
              defaultValue={memberEmails.join("\n")} maxLength={25_500} disabled={saving} spellCheck={false} />
          </div>
          {feedback ? <Alert variant={feedback.error ? "destructive" : "emerald"} role={feedback.error ? "alert" : "status"}>
            <AlertDescription>{feedback.message}</AlertDescription>
          </Alert> : null}
          <Button type="submit" disabled={saving}>{saving ? "Saving…" : projectId ? "Save Access" : "Create Project"}</Button>
        </form>
      </CardContent>
    </Card>
  );
}
