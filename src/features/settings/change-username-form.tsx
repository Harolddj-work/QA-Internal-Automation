"use client";

import { useId, useState, type FormEvent } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuthSession } from "@/features/auth/auth-context";
import { getSupabaseBrowserClientSafe } from "@/services/auth/supabase-auth";

const MAX_DISPLAY_NAME_LENGTH = 120;

export function ChangeUsernameForm({ userId, displayName }: { userId: string; displayName: string | null }) {
  const inputId = useId();
  const { refreshSession } = useAuthSession();
  const [name, setName] = useState(displayName ?? "");
  const [savedName, setSavedName] = useState(displayName ?? "");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string } | null>(null);

  async function saveUsername(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextName = name.trim();
    if (saving || nextName === savedName) return;
    if (nextName.length === 0 || nextName.length > MAX_DISPLAY_NAME_LENGTH) {
      setFeedback({ error: true, message: `Enter a display name of 1–${MAX_DISPLAY_NAME_LENGTH} characters.` });
      return;
    }

    const client = getSupabaseBrowserClientSafe();
    if (!client.ok) {
      setFeedback({ error: true, message: client.message });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const { data, error } = await client.client.from("profiles")
        .update({ display_name: nextName })
        .eq("id", userId)
        .select("display_name")
        .single();
      if (error || typeof data?.display_name !== "string") {
        setFeedback({ error: true, message: "Unable to save your name. Try again." });
        return;
      }

      setName(data.display_name);
      setSavedName(data.display_name);
      await refreshSession();
      setFeedback({ error: false, message: "Your display name has been updated." });
    } catch {
      setFeedback({ error: true, message: "Unable to save your name. Try again." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Change Username</CardTitle>
        <CardDescription>Choose the name shown in the workbench. You’ll still sign in with your email.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={saveUsername} className="max-w-md space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor={inputId}>Display name</Label>
            <Input
              id={inputId}
              name="displayName"
              autoComplete="name"
              value={name}
              maxLength={Math.max(MAX_DISPLAY_NAME_LENGTH, savedName.length)}
              onChange={(event) => {
                setName(event.target.value);
                setFeedback(null);
              }}
              required
              disabled={saving}
            />
          </div>
          <div aria-live="polite">{feedback ? (
            <Alert variant={feedback.error ? "destructive" : "emerald"}>
              <AlertDescription>{feedback.message}</AlertDescription>
            </Alert>
          ) : null}</div>
          <Button type="submit" disabled={saving || name.trim() === savedName}>
            {saving ? "Saving…" : "Save Name"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
