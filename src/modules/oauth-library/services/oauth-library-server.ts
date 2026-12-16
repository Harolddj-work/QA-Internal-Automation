import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/infrastructure/supabase/admin";
import {
  decryptOAuthSecret,
  encryptOAuthSecret,
} from "@/modules/oauth-library/services/oauth-crypto";
import {
  DEFAULT_ZENDESK_OAUTH_SCOPES,
  type OAuthLibraryConfig,
  type OAuthLibraryPerson,
  type OAuthProvider,
  type ValidatedOAuthConfigCreate,
  type ValidatedOAuthConfigUpdate,
} from "@/modules/oauth-library/services/oauth-library-core";

interface OAuthConfigRow {
  id: string;
  user_id: string;
  name: string;
  provider: string;
  subdomain: string;
  brand_subdomains: string[] | null;
  client_id: string;
  scopes: string;
  redirect_uri: string | null;
  has_client_secret: boolean;
  secret_masked_preview: string | null;
  created_at: string;
  updated_at: string;
}

interface OAuthPersonRow {
  user_id: string;
  email: string;
  display_name: string | null;
  access_role: string;
}

export interface DecryptedOAuthConfigForExecution {
  id: string;
  name: string;
  provider: OAuthProvider;
  subdomain: string;
  clientId: string;
  clientSecret: string | null;
  scopes: string;
  redirectUri: string | null;
}

const OAUTH_CONFIG_SELECT =
  "id, user_id, name, provider, subdomain, brand_subdomains, client_id, scopes, redirect_uri, has_client_secret, secret_masked_preview, created_at, updated_at";

async function hydrateOAuthConfigRow(
  supabase: SupabaseClient,
  row: OAuthConfigRow,
  currentUserId: string,
): Promise<OAuthLibraryConfig> {
  const { data: peopleData } = await supabase.rpc("oauth_config_people", {
    target_config: row.id,
  });

  const people = (Array.isArray(peopleData) ? peopleData : []) as OAuthPersonRow[];
  let owner: OAuthLibraryPerson | null = null;
  const members: OAuthLibraryPerson[] = [];

  for (const person of people) {
    const mapped: OAuthLibraryPerson = {
      userId: person.user_id,
      email: person.email,
      displayName: person.display_name,
    };
    if (person.access_role === "owner") {
      owner = mapped;
    } else {
      members.push(mapped);
    }
  }

  return {
    id: row.id,
    name: row.name,
    provider: row.provider === "zendesk" ? "zendesk" : "zendesk",
    subdomain: row.subdomain,
    brandSubdomains: Array.isArray(row.brand_subdomains) ? row.brand_subdomains : [],
    clientId: row.client_id,
    scopes: row.scopes || DEFAULT_ZENDESK_OAUTH_SCOPES,
    redirectUri: row.redirect_uri,
    hasClientSecret: row.has_client_secret === true,
    secretMaskedPreview: row.has_client_secret ? row.secret_masked_preview : null,
    isOwner: row.user_id === currentUserId,
    owner,
    members,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listAccessibleOAuthConfigs(
  supabase: SupabaseClient,
  currentUserId: string,
): Promise<{ ok: true; configs: OAuthLibraryConfig[] } | { ok: false; error: string; code?: string }> {
  const { data, error } = await supabase
    .from("oauth_configs")
    .select(OAUTH_CONFIG_SELECT)
    .order("updated_at", { ascending: false });

  if (error) {
    return { ok: false, error: error.message, code: error.code };
  }

  const rows = (data ?? []) as OAuthConfigRow[];
  const configs = await Promise.all(
    rows.map((row) => hydrateOAuthConfigRow(supabase, row, currentUserId)),
  );

  return { ok: true, configs };
}

export async function getAccessibleOAuthConfig(
  supabase: SupabaseClient,
  configId: string,
  currentUserId: string,
): Promise<{ ok: true; config: OAuthLibraryConfig | null } | { ok: false; error: string; code?: string }> {
  const { data, error } = await supabase
    .from("oauth_configs")
    .select(OAUTH_CONFIG_SELECT)
    .eq("id", configId)
    .maybeSingle();

  if (error) {
    return { ok: false, error: error.message, code: error.code };
  }

  if (!data) {
    return { ok: true, config: null };
  }

  const config = await hydrateOAuthConfigRow(supabase, data as OAuthConfigRow, currentUserId);
  return { ok: true, config };
}

export async function createOAuthConfig(
  supabase: SupabaseClient,
  currentUserId: string,
  input: ValidatedOAuthConfigCreate,
): Promise<{ ok: true; config: OAuthLibraryConfig } | { ok: false; error: string; status: number }> {
  let encryptedSecret: string | null = null;
  let maskedPreview: string | null = null;

  if (input.clientSecret) {
    try {
      const sealed = encryptOAuthSecret(input.clientSecret);
      encryptedSecret = sealed.encrypted;
      maskedPreview = sealed.maskedPreview;
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Failed to encrypt OAuth client secret.",
        status: 500,
      };
    }
  }

  const { data: inserted, error: insertError } = await supabase
    .from("oauth_configs")
    .insert({
      user_id: currentUserId,
      name: input.name,
      provider: input.provider,
      subdomain: input.subdomain,
      brand_subdomains: input.brandSubdomains,
      client_id: input.clientId,
      scopes: input.scopes,
      redirect_uri: input.redirectUri,
      has_client_secret: Boolean(encryptedSecret),
      secret_masked_preview: maskedPreview,
    })
    .select(OAUTH_CONFIG_SELECT)
    .single();

  if (insertError || !inserted) {
    return {
      ok: false,
      error: insertError?.message || "Unable to save OAuth configuration.",
      status: 500,
    };
  }

  const row = inserted as OAuthConfigRow;

  if (encryptedSecret) {
    const admin = createSupabaseAdminClient();
    const { error: secretError } = await admin.from("oauth_config_secrets").upsert(
      {
        config_id: row.id,
        client_secret_encrypted: encryptedSecret,
      },
      { onConflict: "config_id" },
    );

    if (secretError) {
      // Roll back metadata row so we never store a config claiming to have an encrypted secret without one.
      await supabase.from("oauth_configs").delete().eq("id", row.id);
      return {
        ok: false,
        error: "Unable to store encrypted OAuth secret. Please try again.",
        status: 500,
      };
    }
  }

  if (input.memberEmails.length > 0) {
    const { error: memberError } = await supabase.rpc("set_oauth_config_members", {
      target_config: row.id,
      member_emails: input.memberEmails,
    });
    if (memberError) {
      await supabase.from("oauth_configs").delete().eq("id", row.id);
      return {
        ok: false,
        error:
          memberError.code === "22023"
            ? memberError.message
            : "Unable to assign shared members to this OAuth configuration.",
        status: memberError.code === "22023" ? 400 : 500,
      };
    }
  }

  const config = await hydrateOAuthConfigRow(supabase, row, currentUserId);
  return { ok: true, config };
}

export async function updateOAuthConfig(
  supabase: SupabaseClient,
  configId: string,
  currentUserId: string,
  input: ValidatedOAuthConfigUpdate,
): Promise<{ ok: true; config: OAuthLibraryConfig } | { ok: false; error: string; status: number }> {
  // Verify access and ownership first under caller RLS.
  const { data: existing, error: fetchError } = await supabase
    .from("oauth_configs")
    .select(OAUTH_CONFIG_SELECT)
    .eq("id", configId)
    .maybeSingle();

  if (fetchError) {
    return { ok: false, error: "Unable to load OAuth configuration.", status: 500 };
  }
  if (!existing) {
    return { ok: false, error: "OAuth configuration not found.", status: 404 };
  }

  const existingRow = existing as OAuthConfigRow;
  if (existingRow.user_id !== currentUserId) {
    return {
      ok: false,
      error: "Only the owner of this OAuth configuration can edit it.",
      status: 403,
    };
  }

  const updatePayload: Record<string, unknown> = {};
  if (input.name !== undefined) updatePayload.name = input.name;
  if (input.subdomain !== undefined) updatePayload.subdomain = input.subdomain;
  if (input.brandSubdomains !== undefined) {
    const primary = input.subdomain ?? existingRow.subdomain;
    updatePayload.brand_subdomains = input.brandSubdomains.filter((b) => b !== primary);
  }
  if (input.clientId !== undefined) updatePayload.client_id = input.clientId;
  if (input.scopes !== undefined) updatePayload.scopes = input.scopes;
  if (input.redirectUri !== undefined) updatePayload.redirect_uri = input.redirectUri;

  let nextEncryptedSecret: string | null = null;
  if (input.secretAction === "replace" && input.clientSecret) {
    try {
      const sealed = encryptOAuthSecret(input.clientSecret);
      nextEncryptedSecret = sealed.encrypted;
      updatePayload.has_client_secret = true;
      updatePayload.secret_masked_preview = sealed.maskedPreview;
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Failed to encrypt OAuth client secret.",
        status: 500,
      };
    }
  } else if (input.secretAction === "clear") {
    updatePayload.has_client_secret = false;
    updatePayload.secret_masked_preview = null;
  }

  const admin = createSupabaseAdminClient();
  if (input.secretAction === "replace" && nextEncryptedSecret) {
    const { error: secretUpsertError } = await admin.from("oauth_config_secrets").upsert(
      {
        config_id: configId,
        client_secret_encrypted: nextEncryptedSecret,
      },
      { onConflict: "config_id" },
    );
    if (secretUpsertError) {
      return { ok: false, error: "Unable to update encrypted OAuth secret.", status: 500 };
    }
  } else if (input.secretAction === "clear") {
    const { error: secretDeleteError } = await admin
      .from("oauth_config_secrets")
      .delete()
      .eq("config_id", configId);
    if (secretDeleteError) {
      return { ok: false, error: "Unable to clear stored OAuth secret.", status: 500 };
    }
  }

  let updatedRow = existingRow;
  if (Object.keys(updatePayload).length > 0) {
    const { data: updated, error: updateError } = await supabase
      .from("oauth_configs")
      .update(updatePayload)
      .eq("id", configId)
      .select(OAUTH_CONFIG_SELECT)
      .single();

    if (updateError || !updated) {
      return { ok: false, error: "Unable to update OAuth configuration.", status: 500 };
    }
    updatedRow = updated as OAuthConfigRow;
  }

  const config = await hydrateOAuthConfigRow(supabase, updatedRow, currentUserId);
  return { ok: true, config };
}

export async function deleteOAuthConfig(
  supabase: SupabaseClient,
  configId: string,
  currentUserId: string,
): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const { data: existing, error: fetchError } = await supabase
    .from("oauth_configs")
    .select("id, user_id")
    .eq("id", configId)
    .maybeSingle();

  if (fetchError) {
    return { ok: false, error: "Unable to load OAuth configuration.", status: 500 };
  }
  if (!existing) {
    return { ok: false, error: "OAuth configuration not found.", status: 404 };
  }
  if (existing.user_id !== currentUserId) {
    return {
      ok: false,
      error: "Only the owner of this OAuth configuration can delete it.",
      status: 403,
    };
  }

  const { error: deleteError } = await supabase
    .from("oauth_configs")
    .delete()
    .eq("id", configId);

  if (deleteError) {
    return { ok: false, error: "Unable to delete OAuth configuration.", status: 500 };
  }

  return { ok: true };
}

/**
 * Resolves an OAuth configuration and decrypts its stored client secret strictly
 * on the server after verifying caller access via RLS (`can_access_oauth_config`).
 */
export async function resolveDecryptedOAuthConfigForExecution(
  supabase: SupabaseClient,
  configId: string,
): Promise<
  | { ok: true; config: DecryptedOAuthConfigForExecution }
  | { ok: false; error: string; status: number }
> {
  const { data, error } = await supabase
    .from("oauth_configs")
    .select(OAUTH_CONFIG_SELECT)
    .eq("id", configId)
    .maybeSingle();

  if (error) {
    return { ok: false, error: "Unable to load OAuth configuration.", status: 500 };
  }
  if (!data) {
    return {
      ok: false,
      error: "OAuth configuration not found or you do not have access to it.",
      status: 404,
    };
  }

  const row = data as OAuthConfigRow;
  let clientSecret: string | null = null;

  if (row.has_client_secret) {
    const admin = createSupabaseAdminClient();
    const { data: secretRow, error: secretError } = await admin
      .from("oauth_config_secrets")
      .select("client_secret_encrypted")
      .eq("config_id", row.id)
      .maybeSingle();

    if (secretError || !secretRow?.client_secret_encrypted) {
      return {
        ok: false,
        error: "Encrypted OAuth secret is missing. Re-save the secret in OAuth Library.",
        status: 500,
      };
    }

    try {
      clientSecret = decryptOAuthSecret(secretRow.client_secret_encrypted);
    } catch {
      return {
        ok: false,
        error:
          "Unable to decrypt stored OAuth secret. Verify OAUTH_ENCRYPTION_KEY or re-save the secret.",
        status: 500,
      };
    }
  }

  return {
    ok: true,
    config: {
      id: row.id,
      name: row.name,
      provider: "zendesk",
      subdomain: row.subdomain,
      clientId: row.client_id,
      clientSecret,
      scopes: row.scopes || DEFAULT_ZENDESK_OAUTH_SCOPES,
      redirectUri: row.redirect_uri,
    },
  };
}
