"use client";

import * as React from "react";
import { Search, X } from "lucide-react";
import { Button, IconButton } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import type { OAuthLibraryPerson } from "@/modules/oauth-library/services/oauth-library-core";
import { searchOAuthLibraryPeople } from "@/modules/oauth-library/services/oauth-library-client";

export interface OAuthMemberPickerProps {
  configId?: string;
  selected: OAuthLibraryPerson[];
  onChange: (people: OAuthLibraryPerson[]) => void;
  disabled?: boolean;
  label?: string;
}

export function OAuthMemberPicker({
  configId,
  selected,
  onChange,
  disabled = false,
  label = "Share with members (optional)",
}: OAuthMemberPickerProps) {
  const inputId = React.useId();
  const [search, setSearch] = React.useState("");
  const [response, setResponse] = React.useState<{
    search: string;
    people: OAuthLibraryPerson[];
    error?: string;
  } | null>(null);

  const query = search.trim();

  React.useEffect(() => {
    if (query.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const people = await searchOAuthLibraryPeople(
          query,
          configId,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setResponse({ search: query, people });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setResponse({
            search: query,
            people: [],
            error:
              error instanceof Error
                ? error.message
                : "Unable to search for people.",
          });
        }
      }
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, configId]);

  const currentResponse = response?.search === query ? response : null;
  const matches =
    currentResponse?.people.filter(
      (person) =>
        !selected.some(
          (member) => member.email.toLowerCase() === person.email.toLowerCase(),
        ),
    ) ?? [];

  return (
    <div className="space-y-2">
      <Label htmlFor={inputId}>{label}</Label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-3 size-4 text-[var(--text-muted)]"
          aria-hidden="true"
        />
        <Input
          id={inputId}
          type="search"
          className="pl-9"
          autoComplete="off"
          maxLength={120}
          disabled={disabled}
          placeholder="Search active users by name or email"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      {query.length >= 2 ? (
        <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-[var(--border-subtle)] p-2">
          {matches.length === 0 ? (
            <p role="status" className="p-2 text-xs text-[var(--text-muted)]">
              {currentResponse?.error ??
                (currentResponse ? "No matching people to add." : "Searching…")}
            </p>
          ) : (
            matches.map((person) => (
              <Button
                type="button"
                variant="ghost"
                key={person.email}
                disabled={disabled}
                className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal py-2 text-left"
                onClick={() => {
                  onChange([...selected, person]);
                  setSearch("");
                }}
              >
                <span>{person.displayName || person.email}</span>
                {person.displayName ? (
                  <span className="text-xs text-[var(--text-muted)]">
                    {person.email}
                  </span>
                ) : null}
              </Button>
            ))
          )}
        </div>
      ) : null}

      {selected.length > 0 ? (
        <ul aria-label="Shared members" className="flex flex-wrap gap-2">
          {selected.map((person) => (
            <li
              key={person.email}
              className="inline-flex max-w-full items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/60 px-2 py-0.5 text-xs"
            >
              <span className="truncate" title={person.email}>
                {person.displayName || person.email}
              </span>
              <IconButton
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={disabled}
                aria-label={`Remove ${person.displayName || person.email}`}
                onClick={() =>
                  onChange(
                    selected.filter(
                      (member) =>
                        member.email.toLowerCase() !== person.email.toLowerCase(),
                    ),
                  )
                }
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
