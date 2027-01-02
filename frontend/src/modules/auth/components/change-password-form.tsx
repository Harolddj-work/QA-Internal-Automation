"use client";

import { useState, type FormEvent } from "react";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Button, IconButton } from "@/shared/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/components/ui/card";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { validatePasswordSetup } from "@/modules/auth/services/auth-validation";
import { getSupabaseBrowserClientSafe } from "@/modules/auth/services/supabase-auth";

const passwordFields = [
  { name: "currentPassword", id: "current-account-password", label: "Current password", autoComplete: "current-password" },
  { name: "password", id: "new-account-password", label: "New password", autoComplete: "new-password" },
  { name: "confirmation", id: "confirm-account-password", label: "Confirm new password", autoComplete: "new-password" },
] as const;

type PasswordFieldName = (typeof passwordFields)[number]["name"];

export function ChangePasswordForm() {
  const [feedback, setFeedback] = useState<{ error: boolean; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [visibleFields, setVisibleFields] = useState<Partial<Record<PasswordFieldName, boolean>>>({});

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const currentPassword = String(data.get("currentPassword") ?? "");
    const password = String(data.get("password") ?? "");
    const result = validatePasswordSetup({ password, confirmPassword: String(data.get("confirmation") ?? "") });
    if (!result.valid || !currentPassword || currentPassword === password) {
      setFeedback({ error: true, message: !currentPassword ? "Enter your current password."
        : !result.valid ? result.errors.password ?? result.errors.confirmPassword ?? "Check your new password."
          : "Choose a password different from your current password." });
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
      const { error } = await client.client.auth.updateUser({ current_password: currentPassword, password });
      if (error) {
        setFeedback({ error: true, message: error.message });
        return;
      }
      form.reset();
      setVisibleFields({});
      setFeedback({ error: false, message: "Your password has been changed." });
    } catch {
      setFeedback({ error: true, message: "Unable to change your password. Try again." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Change Password</CardTitle>
        <CardDescription>Enter your current password to update your workbench sign-in.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={changePassword} className="max-w-md space-y-4">
          {passwordFields.map(({ name, id, label, autoComplete }) => {
            const isVisible = visibleFields[name] === true;
            const fieldName = name === "confirmation" ? "password confirmation" : label.toLowerCase();
            return (
              <div key={name} className="space-y-1.5">
                <Label htmlFor={id}>{label}</Label>
                <div className="relative">
                  <Input id={id} name={name} type={isVisible ? "text" : "password"} autoComplete={autoComplete}
                    spellCheck={false} autoCapitalize="none" required disabled={saving} className="pr-11" />
                  <IconButton
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${isVisible ? "Hide" : "Show"} ${fieldName}`}
                    aria-controls={id}
                    className="absolute right-1 top-1/2 -translate-y-1/2"
                    onClick={() => setVisibleFields((fields) => ({ ...fields, [name]: !fields[name] }))}
                  >
                    {isVisible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  </IconButton>
                </div>
              </div>
            );
          })}
          <div aria-live="polite">{feedback ? (
            <Alert variant={feedback.error ? "destructive" : "emerald"}><AlertDescription>{feedback.message}</AlertDescription></Alert>
          ) : null}</div>
          <Button type="submit" disabled={saving}><KeyRound className="h-4 w-4" aria-hidden="true" />{saving ? "Saving…" : "Change Password"}</Button>
        </form>
      </CardContent>
    </Card>
  );
}
