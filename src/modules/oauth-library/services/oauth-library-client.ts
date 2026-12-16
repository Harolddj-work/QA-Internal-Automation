import type {
  OAuthConfigCreateInput,
  OAuthConfigUpdateInput,
  OAuthLibraryConfig,
  OAuthLibraryPerson,
} from "@/modules/oauth-library/services/oauth-library-core";

async function parseJsonError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (typeof body?.error === "string" && body.error.trim()) {
      return body.error.trim();
    }
  } catch {
    // Ignore non-JSON error payloads.
  }
  return fallback;
}

export async function fetchOAuthLibraryConfigs(): Promise<OAuthLibraryConfig[]> {
  const response = await fetch("/api/oauth-library", {
    method: "GET",
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(await parseJsonError(response, "Unable to load OAuth Library."));
  }
  const data = (await response.json()) as { configs?: OAuthLibraryConfig[] };
  return Array.isArray(data.configs) ? data.configs : [];
}

export async function createOAuthLibraryConfig(
  input: OAuthConfigCreateInput,
): Promise<OAuthLibraryConfig> {
  const response = await fetch("/api/oauth-library", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new Error(await parseJsonError(response, "Unable to save OAuth configuration."));
  }
  const data = (await response.json()) as { config: OAuthLibraryConfig };
  return data.config;
}

export async function updateOAuthLibraryConfig(
  configId: string,
  input: OAuthConfigUpdateInput,
): Promise<OAuthLibraryConfig> {
  const response = await fetch(`/api/oauth-library/${encodeURIComponent(configId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new Error(await parseJsonError(response, "Unable to update OAuth configuration."));
  }
  const data = (await response.json()) as { config: OAuthLibraryConfig };
  return data.config;
}

export async function deleteOAuthLibraryConfig(configId: string): Promise<void> {
  const response = await fetch(`/api/oauth-library/${encodeURIComponent(configId)}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new Error(await parseJsonError(response, "Unable to delete OAuth configuration."));
  }
}

export async function updateOAuthLibraryMembers(
  configId: string,
  members: string[],
): Promise<OAuthLibraryConfig> {
  const response = await fetch(
    `/api/oauth-library/${encodeURIComponent(configId)}/members`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ members }),
    },
  );
  if (!response.ok) {
    throw new Error(await parseJsonError(response, "Unable to update shared access."));
  }
  const data = (await response.json()) as { config: OAuthLibraryConfig };
  return data.config;
}

export async function searchOAuthLibraryPeople(
  query: string,
  configId?: string,
  signal?: AbortSignal,
): Promise<OAuthLibraryPerson[]> {
  const params = new URLSearchParams({ q: query });
  if (configId) params.set("configId", configId);

  const response = await fetch(`/api/oauth-library/people?${params.toString()}`, {
    method: "GET",
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    throw new Error(await parseJsonError(response, "Unable to search for people."));
  }
  const data = (await response.json()) as {
    people?: Array<{ id?: string; email: string; display_name?: string | null }>;
  };
  return (data.people ?? []).map((person) => ({
    userId: person.id,
    email: person.email,
    displayName: person.display_name ?? null,
  }));
}
