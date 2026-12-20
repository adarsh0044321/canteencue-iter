/**
 * ============================================================================
 * CanteenCue Database Protocol (Supabase Cloud + Local Catalog Layer)
 * ============================================================================
 * 
 * Architecture Protocol:
 * 1. Client Initialization: Configured with Supabase project URL & Anon Key.
 * 2. Food Outlets & Menus: Fetches live menu data from PostgreSQL tables `outlets`
 *    and `menu_items`. If offline or unseeded, transparently falls back to the
 *    local bundled catalog in `src/data/menu.json`.
 * 3. Chat Session Persistence: Syncs conversation turns to `chat_sessions` and
 *    `chat_messages` tables with user ID association.
 * 4. Resilient Fallbacks: Designed for zero downtime — users can always browse food
 *    and make decisions even during network outages.
 * ============================================================================
 */

import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { MenuItem, ChatMessage } from "../data/types";
import { ALL_MENU_ITEMS } from "../data/menuService";

export interface SupabaseConfig {
  url: string;
  anonKey: string;
  isConnected?: boolean;
}

const STORAGE_KEY = "canteen_cue_supabase_config";

/**
 * Validates that a Supabase URL uses HTTPS and points to a genuine Supabase project or localhost
 */
export function isValidSupabaseUrl(urlStr: string): boolean {
  if (!urlStr || typeof urlStr !== "string") return false;
  try {
    const parsed = new URL(urlStr.trim());
    if (parsed.protocol !== "https:") {
      // Allow http only on local development hosts
      if (parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
        return true;
      }
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return host.endsWith(".supabase.co") || host === "localhost" || host === "127.0.0.1";
  } catch {
    return false;
  }
}

export function getStoredSupabaseConfig(): SupabaseConfig {
  const currentHost =
    typeof window !== "undefined" ? String(window.location?.hostname || "").toLowerCase() : "";
  const isHostedProduction =
    currentHost === "canteencue.xyz" ||
    currentHost === "www.canteencue.xyz" ||
    currentHost === "canteencue-iter.pages.dev" ||
    currentHost.endsWith(".canteencue-iter.pages.dev");

  if (!isHostedProduction) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.url && parsed.anonKey && isValidSupabaseUrl(parsed.url)) {
          return parsed;
        }
      }
    } catch (e) {
      console.error("Failed to parse stored Supabase config:", e);
    }
  }

  // Verified project credentials with fallback to env variables
  const envUrl =
    (import.meta as any).env?.VITE_SUPABASE_URL ||
    "https://onemcemddewbcazkyogm.supabase.co";
  const envKey =
    (import.meta as any).env?.VITE_SUPABASE_ANON_KEY ||
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9uZW1jZW1kZGV3YmNhemt5b2dtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTA0MzgzNjIsImV4cCI6MjEwNjAxNDM2Mn0.cKI8We-rMUWKwHybQkUlX5otnVhNFaSFTbmzgL7WQgU";

  return {
    url: envUrl,
    anonKey: envKey,
    isConnected: true,
  };
}

export function saveSupabaseConfig(config: SupabaseConfig): void {
  try {
    if (!isValidSupabaseUrl(config.url)) {
      console.warn("Rejected invalid Supabase URL. Must be HTTPS and end with .supabase.co");
      return;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    connection = null; // Reset cached client
  } catch (e) {
    console.error("Failed to save Supabase config:", e);
  }
}

let connection: {
  client: SupabaseClient;
  userUrl: URL;
  anonKey: string;
} | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (connection) return connection.client;

  const config = getStoredSupabaseConfig();
  if (!config.url || !config.anonKey) return null;

  try {
    const url = config.url.trim();
    const anonKey = config.anonKey.trim();
    const client = createClient(url, anonKey, {
      auth: {
        flowType: "pkce",
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
    const userUrl = new URL("auth/v1/user", url.endsWith("/") ? url : url + "/");
    connection = { client, userUrl, anonKey };
    return client;
  } catch (err) {
    console.error("Failed to create Supabase client:", err);
    return null;
  }
}

/**
 * Safely updates Supabase user_metadata only if the active session and token belong to `ownerId`,
 * pinning the verified bearer token for the PUT call against cross-tab account switches.
 */
async function updateVerifiedUserMetadata(
  ownerId: string,
  metadataPatch: Record<string, unknown>
): Promise<boolean> {
  if (!ownerId || !getSupabaseClient() || !connection) return false;
  const { client, userUrl, anonKey } = connection;

  try {
    const { data: { session }, error: sessionError } = await client.auth.getSession();
    if (sessionError || !session?.access_token || session.user?.id !== ownerId) return false;

    const token = session.access_token;
    const { data: { user }, error: userError } = await client.auth.getUser(token);
    if (userError || user?.id !== ownerId) return false;

    // auth.updateUser would read shared session storage again and could use a different token.
    const response = await fetch(userUrl, {
      method: "PUT",
      redirect: "error",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ data: metadataPatch }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Save AI preferences (provider/model/memory) to the account that supplied the draft,
 * strictly scrubbing any plaintext personal API key before syncing to account metadata.
 */
export async function syncCustomAiConfigToProfile(
  config: {
    provider: string;
    apiKey: string;
    hasStoredSecret?: boolean;
    model: string;
    enableMemory: boolean;
  },
  ownerId: string
): Promise<boolean> {
  const metadataSafeConfig = {
    provider: config.provider,
    apiKey: "",
    hasStoredSecret: Boolean(config.apiKey || config.hasStoredSecret),
    model: config.model,
    enableMemory: config.enableMemory,
  };
  return updateVerifiedUserMetadata(ownerId, { custom_ai_config: metadataSafeConfig });
}

/**
 * Save mascot avatar preference pinned to the exact account ownerId.
 */
export async function syncAvatarPreferenceToProfile(
  avatarId: string,
  manualOverride: boolean,
  ownerId: string
): Promise<boolean> {
  return updateVerifiedUserMetadata(ownerId, {
    preferred_avatar: { avatarId, manualOverride },
  });
}

/**
 * Live connection test that verifies credentials by querying the 'outlets' or 'menu_items' table.
 */
export async function testSupabaseConnection(
  url?: string,
  anonKey?: string
): Promise<{ success: boolean; message: string; outletCount?: number; menuItemCount?: number }> {
  const targetUrl = (url ?? getStoredSupabaseConfig().url).trim();
  const targetKey = (anonKey ?? getStoredSupabaseConfig().anonKey).trim();

  if (!targetUrl || !targetKey || !isValidSupabaseUrl(targetUrl)) {
    return {
      success: false,
      message: "Please enter a valid Supabase HTTPS URL and Anon/Public Key.",
    };
  }

  try {
    const isCurrentConfig = !url && !anonKey;
    const client = isCurrentConfig && getSupabaseClient() 
      ? getSupabaseClient()! 
      : createClient(targetUrl, targetKey, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        });

    const [outletsRes, menuRes] = await Promise.all([
      client.from("outlets").select("id", { count: "exact" }),
      client.from("menu_items").select("id", { count: "exact" }),
    ]);

    if (outletsRes.error) {
      // Table might not be seeded yet
      if (outletsRes.error.message.includes("relation \"public.outlets\" does not exist")) {
        return {
          success: false,
          message:
            "Connection reached Supabase, but the tables do not exist yet! Please run the 'schema_and_menus.sql' script in your Supabase SQL Editor.",
        };
      }
      return {
        success: false,
        message: `Supabase Error: ${outletsRes.error.message}`,
      };
    }

    const outletCount = outletsRes.count ?? 0;
    const menuCount = menuRes.count ?? 0;

    return {
      success: true,
      message: `Successfully connected to Supabase! Found ${outletCount} food outlets and ${menuCount} verified menu items.`,
      outletCount,
      menuItemCount: menuCount,
    };
  } catch (err: any) {
    return {
      success: false,
      message: `Failed to connect: ${err.message || String(err)}`,
    };
  }
}

/**
 * Fetch all verified menu items from Supabase cloud database.
 * Falls back to local bundled catalog if Supabase is offline or not configured.
 */
export async function fetchLiveMenuItems(): Promise<MenuItem[]> {
  const client = getSupabaseClient();
  if (!client) {
    return ALL_MENU_ITEMS;
  }

  try {
    const { data, error } = await client
      .from("menu_items")
      .select("*")
      .eq("availability", true);

    if (error || !data || data.length === 0) {
      console.warn("Could not fetch from Supabase, using local catalog:", error);
      return ALL_MENU_ITEMS;
    }

    // Map database fields to MenuItem structure
    return data.map((row: any) => ({
      id: row.id,
      shop: row.shop,
      floor: row.floor || undefined,
      name: row.name,
      category: row.category,
      price: Number(row.price),
      portionOptions: row.portion_options || undefined,
      dietary: row.dietary,
      tags: row.tags || [],
      ingredients: row.ingredients || [],
      estimatedPreparationTime: row.estimated_prep_time || 10,
      availability: row.availability,
      spiceLevel: row.spice_level,
      fillingLevel: row.filling_level,
      foodType: row.food_type,
    }));
  } catch (err) {
    console.error("Error reading Supabase menu items:", err);
    return ALL_MENU_ITEMS;
  }
}

/**
 * Persist a chat message to Supabase cloud.
 * Strictly requires an active authenticated Supabase session so Guest / anonymous chats
 * stay local (IndexedDB) and never trigger 42501 RLS rejections in Postgres.
 */
export async function syncChatMessageToSupabase(
  sessionId: string,
  message: ChatMessage,
  userEmail?: string | null,
  sessionTitle?: string | null,
  expectedUserId?: string | null
): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !sessionId || !message?.id) return;

  try {
    const { data: sessionData, error: sessionAuthError } = await client.auth.getSession();
    const activeSession = sessionData?.session;
    const currentUser = activeSession?.user;

    // Guests or unauthenticated clients must never attempt RLS-protected cloud writes
    if (sessionAuthError || !activeSession?.access_token || !currentUser?.id) {
      return;
    }

    // Prevent cross-account message leakage if another tab switched accounts mid-flight
    if (expectedUserId && currentUser.id !== expectedUserId) {
      return;
    }

    const displayName =
      currentUser.user_metadata?.full_name ||
      currentUser.user_metadata?.name ||
      userEmail ||
      currentUser.email ||
      "Student";

    // Ensure session exists with strict auth.uid() ownership
    const { error: sessionError } = await client.from("chat_sessions").upsert({
      id: sessionId,
      user_id: currentUser.id,
      user_name: String(displayName).slice(0, 80),
      session_name: String(sessionTitle || "Campus Food Decision").slice(0, 120),
      last_interaction: new Date().toISOString(),
    });

    if (sessionError) {
      console.warn("Skipped cloud message sync due to session RLS/DB notice:", sessionError.code || sessionError.message);
      return;
    }

    // Insert message with ignoreDuplicates so no UPDATE RLS policy is ever required on chat_messages
    const { error: msgError } = await client
      .from("chat_messages")
      .upsert(
        {
          id: message.id,
          session_id: sessionId,
          sender: message.sender,
          text: String(message.text || "").slice(0, 6000),
          decision: message.decision ? JSON.parse(JSON.stringify(message.decision)) : null,
          timestamp: message.timestamp,
        },
        { onConflict: "id", ignoreDuplicates: true }
      );

    if (msgError) {
      console.warn("Failed to sync message to Supabase:", msgError.code || msgError.message);
    }
  } catch (err) {
    console.warn("Failed to sync message to Supabase:", err);
  }
}

/**
 * Load cloud chat history for a session.
 */
export async function loadCloudChatHistory(sessionId: string): Promise<ChatMessage[] | null> {
  const client = getSupabaseClient();
  if (!client || !sessionId) return null;

  try {
    const { data, error } = await client
      .from("chat_messages")
      .select("*")
      .eq("session_id", sessionId)
      .order("timestamp", { ascending: true });

    if (error || !data) return null;

    return data.map((row: any) => ({
      id: row.id,
      sender: row.sender,
      text: row.text,
      decision: row.decision,
      timestamp: Number(row.timestamp),
    }));
  } catch (err) {
    console.warn("Failed to load cloud messages:", err);
    return null;
  }
}

/**
 * Fetch all past chat sessions from Supabase cloud database.
 * Strictly checks user ownership to prevent unauthenticated data leaks (IDOR protection).
 */
export async function fetchAllCloudSessions(
  userEmail?: string | null
): Promise<
  Array<{
    id: string;
    userId: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    messages: ChatMessage[];
    preferenceState: any;
  }>
> {
  const client = getSupabaseClient();
  if (!client) return [];

  try {
    const { data: sessionData } = await client.auth.getSession();
    const activeSession = sessionData?.session;
    const currentUser = activeSession?.user;

    // Guests or unauthenticated callers cannot access owner-scoped cloud sessions
    if (!activeSession?.access_token || !currentUser?.id) {
      return [];
    }

    const effectiveEmail = currentUser.email || (userEmail && userEmail !== "all" && userEmail !== "guest" ? userEmail : null);

    const sevenDaysAgoIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    // Opportunistically purge the signed-in user's own expired cloud sessions beyond 7 days
    if (currentUser?.id) {
      void client
        .from("chat_sessions")
        .delete()
        .eq("user_id", currentUser.id)
        .lt("last_interaction", sevenDaysAgoIso)
        .then(
          ({ error: purgeErr }) => {
            if (purgeErr) {
              console.warn("Expired cloud chat cleanup notice:", purgeErr.message);
            }
          },
          () => {}
        );
    }

    let query = client
      .from("chat_sessions")
      .select("*")
      .gte("last_interaction", sevenDaysAgoIso)
      .order("last_interaction", { ascending: false })
      .limit(50);

    const rawFilterEmail = currentUser.email || effectiveEmail || "";
    const quotedFilterEmail = `"${rawFilterEmail.replace(/["\\]/g, "")}"`;

    if (currentUser?.id && rawFilterEmail) {
      query = query.or(`user_id.eq.${currentUser.id},user_name.eq.${quotedFilterEmail}`);
    } else if (currentUser?.id) {
      query = query.eq("user_id", currentUser.id);
    } else if (effectiveEmail) {
      query = query.eq("user_name", effectiveEmail);
    }

    const { data: sessionRows, error } = await query;

    if (error || !sessionRows || sessionRows.length === 0) return [];

    const sessionIds = sessionRows.map((s: any) => s.id);
    const { data: messageRows } = await client
      .from("chat_messages")
      .select("*")
      .in("session_id", sessionIds)
      .order("timestamp", { ascending: true });

    const allMsgs = messageRows || [];

    const sessions = sessionRows
      .map((sRow: any) => {
        const msgs: ChatMessage[] = allMsgs
          .filter((m: any) => m.session_id === sRow.id)
          .map((m: any) => ({
            id: m.id,
            sender: m.sender,
            text: m.text,
            decision: m.decision,
            timestamp: Number(m.timestamp),
          }));

        if (msgs.length === 0) return null;

        const firstUserMsg = msgs.find((m) => m.sender === "user" && m.text);
        const title =
          (firstUserMsg?.text && firstUserMsg.text.length > 34
            ? `${firstUserMsg.text.slice(0, 34)}...`
            : firstUserMsg?.text) ||
          sRow.session_name ||
          "Campus Food Decision";

        const canonicalOwnerId =
          currentUser.email?.toLowerCase() ||
          sRow.user_id ||
          currentUser.id ||
          "guest";

        return {
          id: sRow.id,
          userId: canonicalOwnerId,
          title,
          createdAt: new Date(sRow.created_at).getTime() || Date.now(),
          updatedAt: new Date(sRow.last_interaction).getTime() || Date.now(),
          messages: msgs,
          preferenceState: sRow.preferences || {},
        };
      })
      .filter(Boolean) as any[];

    return sessions;
  } catch (err) {
    console.warn("Failed to fetch all cloud sessions:", err);
    return [];
  }
}

export interface DeleteCloudSessionResult {
  ok: boolean;
  error?: string;
  retriesAttempted: number;
}

/**
 * Delete a chat session and its messages from Supabase cloud database with retries.
 * Reports actual Supabase errors instead of failing silently so stale sessions cannot resurrect.
 */
export async function deleteCloudChatSession(
  sessionId: string,
  maxRetries: number = 3
): Promise<DeleteCloudSessionResult> {
  const client = getSupabaseClient();
  if (!client || !sessionId) {
    return { ok: true, retriesAttempted: 0 };
  }

  let sessionUserId: string | null = null;
  try {
    const { data: sessionData, error: authErr } = await client.auth.getSession();
    if (authErr) {
      return {
        ok: false,
        error: authErr.message || "Unable to verify session before deleting from cloud.",
        retriesAttempted: 0,
      };
    }
    sessionUserId = sessionData?.session?.user?.id || null;
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || "Unable to verify session before deleting from cloud.",
      retriesAttempted: 0,
    };
  }

  // Only authenticated users delete cloud sessions
  if (!sessionUserId) {
    return { ok: true, retriesAttempted: 0 };
  }

  let lastError = "Failed to delete decision from cloud database.";
  const attempts = Math.max(1, maxRetries);

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const { error: msgErr } = await client
        .from("chat_messages")
        .delete()
        .eq("session_id", sessionId);

      const { error: sessionErr } = await client
        .from("chat_sessions")
        .delete()
        .eq("id", sessionId);

      if (!sessionErr && !msgErr) {
        return { ok: true, retriesAttempted: attempt - 1 };
      }

      // If chat_messages lacked a direct DELETE policy on legacy DBs but chat_sessions deleted (cascading), treat as success
      if (!sessionErr) {
        return { ok: true, retriesAttempted: attempt - 1 };
      }

      lastError = sessionErr.message || msgErr?.message || lastError;
    } catch (err: any) {
      lastError = err?.message || lastError;
    }

    if (attempt < attempts) {
      await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
    }
  }

  console.warn("Failed to delete cloud session from Supabase after retries:", lastError);
  return { ok: false, error: lastError, retriesAttempted: attempts };
}
