/**
 * Cloudflare Pages Function: /account
 * Account Privacy, Data Export & 7-Day Soft-Delete Endpoint.
 *
 * Actions (POST JSON { action: ... }):
 *   - "status"             -> { status: "active"|"pending", requestedAt, scheduledPurgeAt }
 *   - "request-deletion"   -> schedules 7-day soft deletion (Bearer JWT OR public portal + Turnstile)
 *   - "cancel-deletion"    -> restores account during 7-day grace period
 *   - "export-data"        -> exports profile metadata, 7-day chats (text, decision, timestamp), tickets & consents
 *   - "record-consent"     -> inserts audit entry in public.user_consent_logs
 */

import {
  buildCorsHeaders,
  validateRequestOriginAndHeaders,
  extractClientIp,
  verifyTurnstileToken,
  checkRateLimits,
  readValidatedJsonBody,
  sanitizeServerError,
  createMethodNotAllowedResponse,
  createOptionsResponse,
} from "./_shared/security.js";

const ALLOWED_ACTIONS = new Set([
  "status",
  "request-deletion",
  "cancel-deletion",
  "export-data",
  "record-consent",
]);

function getSupabaseServerConfig(env) {
  const url = (env?.SUPABASE_URL || env?.VITE_SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const serviceKey = (env?.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const anonKey = (env?.SUPABASE_ANON_KEY || env?.VITE_SUPABASE_ANON_KEY || "").trim();
  return { url, serviceKey, anonKey };
}

function buildServiceHeaders(serviceKey, prefer = "return=representation") {
  return {
    "Content-Type": "application/json",
    apikey: serviceKey,
    ...(prefer ? { Prefer: prefer } : {}),
    ...(!serviceKey.startsWith("sb_secret_") ? { Authorization: `Bearer ${serviceKey}` } : {}),
  };
}

async function resolveAuthenticatedUser(request, supabaseUrl, anonKey) {
  const authHeader = (request.headers.get("authorization") || "").trim();
  if (!authHeader.toLowerCase().startsWith("bearer ")) return null;
  const jwt = authHeader.slice(7).trim();
  if (!jwt || jwt.length < 20 || jwt.length > 4096) return null;

  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: "GET",
      headers: { apikey: anonKey || serviceKeyFallback(anonKey), Authorization: `Bearer ${jwt}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const user = await res.json().catch(() => null);
    return user?.id ? user : null;
  } catch {
    return null;
  }
}

function serviceKeyFallback(k) {
  return k || "";
}

async function updateAuthDeletionMetadata(supabaseUrl, serviceKey, user, pendingUntilIso) {
  try {
    const existingMeta =
      user?.user_metadata && typeof user.user_metadata === "object" ? { ...user.user_metadata } : {};
    if (pendingUntilIso) {
      existingMeta.pending_deletion_until = pendingUntilIso;
    } else {
      delete existingMeta.pending_deletion_until;
    }
    await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(user.id)}`, {
      method: "PUT",
      headers: buildServiceHeaders(serviceKey, ""),
      body: JSON.stringify({ user_metadata: existingMeta }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Non-fatal
  }
}

async function notifyTelegramDeletionEvent(env, { email, action, scheduledPurgeAt }) {
  const token = (env?.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = (env?.TELEGRAM_CHAT_ID || "").trim();
  if (!token || !chatId) return;
  try {
    const label = action === "request-deletion" ? "Scheduled (7-day grace)" : "Cancelled / Restored";
    const safeEmail = String(email || "").replace(/[<>&]/g, "");
    const safeDate = String(scheduledPurgeAt || "").replace(/[<>&]/g, "");
    const text =
      `<b>CanteenCue Account Deletion Update</b>\n` +
      `<b>Status:</b> ${label}\n` +
      `<b>User:</b> ${safeEmail}\n` +
      (safeDate ? `<b>Scheduled Purge:</b> ${safeDate}` : "");
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // Never fail account request if Telegram alert fails
  }
}

export const onRequestOptions = createOptionsResponse;
export const onRequestGet = createMethodNotAllowedResponse;
export const onRequestPut = createMethodNotAllowedResponse;
export const onRequestDelete = createMethodNotAllowedResponse;
export const onRequestPatch = createMethodNotAllowedResponse;

export async function onRequestPost(context) {
  const { request, env } = context;

  const accessCheck = validateRequestOriginAndHeaders(request);
  const corsHeaders = buildCorsHeaders(request.headers.get("origin"));

  if (!accessCheck.ok) {
    return new Response(JSON.stringify({ error: { message: accessCheck.message } }), {
      status: accessCheck.status,
      headers: { "Content-Type": "application/json" },
    });
  }

  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return new Response(
      JSON.stringify({ error: { message: "Unsupported Media Type: Content-Type must be application/json." } }),
      { status: 415, headers: corsHeaders }
    );
  }

  const clientIp = extractClientIp(request);
  const rateCheck = checkRateLimits(clientIp, { bucket: "account", perMinute: 12, perHour: 60 });
  if (!rateCheck.allowed) {
    return new Response(JSON.stringify({ error: { message: rateCheck.reason } }), {
      status: 429,
      headers: { ...corsHeaders, "Retry-After": String(rateCheck.retryAfterSec || 60) },
    });
  }

  const bodyResult = await readValidatedJsonBody(request, 16384);
  if (!bodyResult.ok) {
    return new Response(JSON.stringify({ error: { message: bodyResult.message } }), {
      status: bodyResult.status,
      headers: corsHeaders,
    });
  }

  const body = bodyResult.body;
  const action = typeof body.action === "string" ? body.action.trim() : "";
  if (!ALLOWED_ACTIONS.has(action)) {
    return new Response(JSON.stringify({ error: { message: "Unsupported account action." } }), {
      status: 400,
      headers: corsHeaders,
    });
  }

  const { url: supabaseUrl, serviceKey, anonKey } = getSupabaseServerConfig(env);
  if (!supabaseUrl || !supabaseUrl.startsWith("https://") || !serviceKey) {
    return new Response(
      JSON.stringify({
        error: {
          message: "Account management service is temporarily unavailable.",
        },
      }),
      { status: 503, headers: corsHeaders }
    );
  }

  try {
    const authUser = await resolveAuthenticatedUser(request, supabaseUrl, anonKey || serviceKey);

    if (!authUser) {
      if (action === "request-deletion") {
        const portalEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const portalPassword = typeof body.password === "string" ? body.password : "";
        if (!portalEmail.endsWith("@gmail.com") || portalPassword.length < 6) {
          return new Response(
            JSON.stringify({ error: { message: "Sign in or verify your registered email and password." } }),
            { status: 401, headers: corsHeaders }
          );
        }
        const turnstileCheck = await verifyTurnstileToken(request, body, env, {
          required: Boolean(typeof env?.TURNSTILE_SECRET_KEY === "string" && env.TURNSTILE_SECRET_KEY.trim()),
        });
        if (!turnstileCheck.ok) {
          return new Response(JSON.stringify({ error: { message: turnstileCheck.message } }), {
            status: turnstileCheck.status || 403,
            headers: corsHeaders,
          });
        }
        const loginRes = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: anonKey || serviceKey },
          body: JSON.stringify({
            email: portalEmail,
            password: portalPassword,
            ...(turnstileCheck.skipped && body.turnstileToken
              ? { gotrue_meta_security: { captcha_token: body.turnstileToken } }
              : {}),
          }),
          signal: AbortSignal.timeout(6000),
        });
        const loginData = await loginRes.json().catch(() => ({}));
        if (!loginRes.ok || !loginData?.user?.id) {
          return new Response(
            JSON.stringify({
              error: {
                message: sanitizeServerError(loginData?.msg || loginData?.error_description || "Invalid credentials."),
              },
            }),
            { status: 401, headers: corsHeaders }
          );
        }
        const verifiedUser = loginData.user;
        const requestedAt = new Date();
        const purgeAt = new Date(requestedAt.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
        const writeRes = await fetch(`${supabaseUrl}/rest/v1/account_deletion_requests`, {
          method: "POST",
          headers: { ...buildServiceHeaders(serviceKey), Prefer: "resolution=merge-duplicates" },
          body: JSON.stringify({
            user_id: verifiedUser.id,
            email: verifiedUser.email || portalEmail,
            requested_at: requestedAt.toISOString(),
            scheduled_purge_at: purgeAt,
            cancelled_at: null,
            status: "pending",
            reason: typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : null,
            source_channel: "web_portal",
            updated_at: requestedAt.toISOString(),
          }),
          signal: AbortSignal.timeout(6000),
        });
        if (!writeRes.ok) {
          return new Response(
            JSON.stringify({ error: { message: "Could not save deletion request right now. Please retry." } }),
            { status: 502, headers: corsHeaders }
          );
        }
        await updateAuthDeletionMetadata(supabaseUrl, serviceKey, verifiedUser, purgeAt);
        await notifyTelegramDeletionEvent(env, { email: verifiedUser.email || portalEmail, action, scheduledPurgeAt: purgeAt });
        return new Response(
          JSON.stringify({
            ok: true,
            status: "pending",
            requestedAt: requestedAt.toISOString(),
            scheduledPurgeAt: purgeAt,
            message: `Account scheduled for deletion on ${purgeAt.slice(0, 10)}.`,
          }),
          { status: 200, headers: corsHeaders }
        );
      }

      return new Response(JSON.stringify({ error: { message: "Authentication required." } }), {
        status: 401,
        headers: corsHeaders,
      });
    }

    const userId = authUser.id;
    const userEmail = (authUser.email || "").toLowerCase();

    if (action === "status") {
      const q = `${supabaseUrl}/rest/v1/account_deletion_requests?user_id=eq.${encodeURIComponent(userId)}&select=status,requested_at,scheduled_purge_at,cancelled_at&limit=1`;
      const res = await fetch(q, {
        method: "GET",
        headers: buildServiceHeaders(serviceKey, ""),
        signal: AbortSignal.timeout(5000),
      });
      const rows = res.ok ? await res.json().catch(() => []) : [];
      const row = Array.isArray(rows) ? rows[0] : null;
      if (row && row.status === "pending") {
        return new Response(
          JSON.stringify({
            ok: true,
            status: "pending",
            requestedAt: row.requested_at,
            scheduledPurgeAt: row.scheduled_purge_at,
          }),
          { status: 200, headers: corsHeaders }
        );
      }
      return new Response(JSON.stringify({ ok: true, status: "active" }), {
        status: 200,
        headers: corsHeaders,
      });
    }

    if (action === "record-consent") {
      const channel = body.channel === "android" ? "android" : "web";
      const version = typeof body.consentVersion === "string" ? body.consentVersion.slice(0, 32) : "dpdp-v1";
      const consentRes = await fetch(`${supabaseUrl}/rest/v1/user_consent_logs`, {
        method: "POST",
        headers: buildServiceHeaders(serviceKey, "return=minimal"),
        body: JSON.stringify({
          user_id: userId,
          consent_version: version,
          channel,
          scopes: ["account_auth", "chat_sync_7d"],
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!consentRes.ok) {
        return new Response(
          JSON.stringify({ error: { message: "Could not record consent right now." } }),
          { status: 502, headers: corsHeaders }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: corsHeaders });
    }

    if (action === "export-data") {
      const [sessionsRes, ticketsRes, consentsRes, deletionRes] = await Promise.all([
        fetch(
          `${supabaseUrl}/rest/v1/chat_sessions?user_id=eq.${encodeURIComponent(userId)}&select=id,session_name,last_interaction,preferences,created_at`,
          { method: "GET", headers: buildServiceHeaders(serviceKey, ""), signal: AbortSignal.timeout(6000) }
        ),
        fetch(
          `${supabaseUrl}/rest/v1/support_tickets?email=eq.${encodeURIComponent(userEmail)}&select=id,created_at,category,message,source_origin`,
          { method: "GET", headers: buildServiceHeaders(serviceKey, ""), signal: AbortSignal.timeout(6000) }
        ),
        fetch(
          `${supabaseUrl}/rest/v1/user_consent_logs?user_id=eq.${encodeURIComponent(userId)}&select=consent_version,accepted_at,channel,scopes`,
          { method: "GET", headers: buildServiceHeaders(serviceKey, ""), signal: AbortSignal.timeout(6000) }
        ),
        fetch(
          `${supabaseUrl}/rest/v1/account_deletion_requests?user_id=eq.${encodeURIComponent(userId)}&select=status,requested_at,scheduled_purge_at,cancelled_at`,
          { method: "GET", headers: buildServiceHeaders(serviceKey, ""), signal: AbortSignal.timeout(6000) }
        ),
      ]);

      const sessions = sessionsRes.ok ? await sessionsRes.json().catch(() => []) : [];
      const sessionIds = Array.isArray(sessions)
        ? sessions.map((s) => s.id).filter((id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,120}$/.test(id))
        : [];

      let userMessages = [];
      if (sessionIds.length > 0) {
        const quotedIds = sessionIds.slice(0, 100).map((id) => `"${id}"`).join(",");
        const messagesRes = await fetch(
          `${supabaseUrl}/rest/v1/chat_messages?session_id=in.(${encodeURIComponent(quotedIds)})&select=id,session_id,sender,text,decision,timestamp,created_at&order=timestamp.asc`,
          { method: "GET", headers: buildServiceHeaders(serviceKey, ""), signal: AbortSignal.timeout(6000) }
        );
        userMessages = messagesRes.ok ? await messagesRes.json().catch(() => []) : [];
      }

      const tickets = ticketsRes.ok ? await ticketsRes.json().catch(() => []) : [];
      const consents = consentsRes.ok ? await consentsRes.json().catch(() => []) : [];
      const deletionRows = deletionRes.ok ? await deletionRes.json().catch(() => []) : [];

      return new Response(
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            account: {
              id: userId,
              email: authUser.email,
              fullName: authUser.user_metadata?.full_name || authUser.user_metadata?.name || null,
              createdAt: authUser.created_at,
            },
            chatSessions: sessions,
            chatMessages: userMessages,
            supportTickets: tickets,
            consentRecords: consents,
            deletionStatus: Array.isArray(deletionRows) ? deletionRows[0] || { status: "active" } : { status: "active" },
          },
          null,
          2
        ),
        {
          status: 200,
          headers: {
            ...corsHeaders,
            "Content-Disposition": 'attachment; filename="canteencue-personal-data.json"',
          },
        }
      );
    }

    if (action === "request-deletion") {
      const requestedAt = new Date();
      const purgeAt = new Date(requestedAt.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const channel = body.channel === "android" ? "android" : "web";
      const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : null;

      const writeRes = await fetch(`${supabaseUrl}/rest/v1/account_deletion_requests`, {
        method: "POST",
        headers: { ...buildServiceHeaders(serviceKey), Prefer: "resolution=merge-duplicates" },
        body: JSON.stringify({
          user_id: userId,
          email: userEmail,
          requested_at: requestedAt.toISOString(),
          scheduled_purge_at: purgeAt,
          cancelled_at: null,
          status: "pending",
          reason,
          source_channel: channel,
          updated_at: requestedAt.toISOString(),
        }),
        signal: AbortSignal.timeout(6000),
      });
      if (!writeRes.ok) {
        return new Response(
          JSON.stringify({ error: { message: "Could not schedule deletion right now. Please retry." } }),
          { status: 502, headers: corsHeaders }
        );
      }

      await updateAuthDeletionMetadata(supabaseUrl, serviceKey, authUser, purgeAt);
      await notifyTelegramDeletionEvent(env, { email: userEmail, action, scheduledPurgeAt: purgeAt });

      return new Response(
        JSON.stringify({
          ok: true,
          status: "pending",
          requestedAt: requestedAt.toISOString(),
          scheduledPurgeAt: purgeAt,
        }),
        { status: 200, headers: corsHeaders }
      );
    }

    if (action === "cancel-deletion") {
      const nowIso = new Date().toISOString();
      const cancelRes = await fetch(`${supabaseUrl}/rest/v1/account_deletion_requests?user_id=eq.${encodeURIComponent(userId)}`, {
        method: "PATCH",
        headers: buildServiceHeaders(serviceKey, "return=minimal"),
        body: JSON.stringify({ status: "cancelled", cancelled_at: nowIso, updated_at: nowIso }),
        signal: AbortSignal.timeout(6000),
      });
      if (!cancelRes.ok) {
        return new Response(
          JSON.stringify({ error: { message: "Could not cancel deletion right now. Please retry." } }),
          { status: 502, headers: corsHeaders }
        );
      }
      await updateAuthDeletionMetadata(supabaseUrl, serviceKey, authUser, null);
      await notifyTelegramDeletionEvent(env, { email: userEmail, action });
      return new Response(JSON.stringify({ ok: true, status: "active" }), {
        status: 200,
        headers: corsHeaders,
      });
    }

    return new Response(JSON.stringify({ error: { message: "Unhandled action." } }), {
      status: 400,
      headers: corsHeaders,
    });
  } catch (err) {
    console.warn("Account endpoint error:", sanitizeServerError(err?.message));
    return new Response(
      JSON.stringify({ error: { message: "Could not complete account request. Please retry." } }),
      { status: 500, headers: corsHeaders }
    );
  }
}
