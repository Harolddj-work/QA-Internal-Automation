"use client";

import { useEffect, useId, useState } from "react";
import { Search, X } from "lucide-react";
import { Button, IconButton } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";

export interface ProjectMember {
  email: string;
  display_name: string | null;
}

export function ProjectMemberPicker({ projectId, selected, onChange, disabled }: {
  projectId?: string;
  selected: ProjectMember[];
  onChange: (people: ProjectMember[]) => void;
  disabled: boolean;
}) {
  const id = useId();
  const [search, setSearch] = useState("");
  const [response, setResponse] = useState<{ search: string; people: ProjectMember[]; error?: string } | null>(null);
  const query = search.trim();

  useEffect(() => {
    if (query.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const params = new URLSearchParams({ q: query });
      if (projectId) params.set("projectId", projectId);
      try {
        const result = await fetch(`/api/projects/people?${params}`, { signal: controller.signal });
        if (!result.ok) throw new Error("Unable to search for people.");
        const { people } = await result.json() as { people: ProjectMember[] };
        if (!controller.signal.aborted) setResponse({ search: query, people });
      } catch {
        if (!controller.signal.aborted) setResponse({ search: query, people: [], error: "Unable to search for people." });
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, projectId]);

  const currentResponse = response?.search === query ? response : null;
  const matches = currentResponse?.people.filter((person) => !selected.some((member) => member.email === person.email)) ?? [];

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Project members</Label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-3 size-4 text-[var(--text-muted)]" aria-hidden="true" />
        <Input id={id} type="search" className="pl-9" autoComplete="off" maxLength={120} disabled={disabled}
          placeholder="Search by name or email" value={search} onChange={(event) => setSearch(event.target.value)} />
      </div>
      {query.length >= 2 ? (
        <div className="space-y-1 rounded-lg border border-[var(--border-subtle)] p-2">
          {matches.length === 0 ? <p role="status" className="p-2 text-xs text-[var(--text-muted)]">
            {currentResponse?.error ?? (currentResponse ? "No matching people to add." : "Searching…")}
          </p> : matches.map((person) => (
            <Button type="button" variant="ghost" key={person.email} disabled={disabled}
              className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal py-2 text-left"
              onClick={() => { onChange([...selected, person]); setSearch(""); }}>
              {person.display_name || person.email}
              {person.display_name ? <span className="text-xs text-[var(--text-muted)]">{person.email}</span> : null}
            </Button>
          ))}
        </div>
      ) : null}
      {selected.length ? <ul aria-label="Selected members" className="flex flex-wrap gap-2">
        {selected.map((person) => <li key={person.email} className="inline-flex max-w-full items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 text-sm">
          <span className="truncate" title={person.email}>{person.display_name || person.email}</span>
          <IconButton type="button" variant="ghost" size="icon-sm" disabled={disabled}
            aria-label={`Remove ${person.display_name || person.email}`} onClick={() => onChange(selected.filter((member) => member.email !== person.email))}>
            <X aria-hidden="true" />
          </IconButton>
        </li>)}
      </ul> : null}
    </div>
  );
}
