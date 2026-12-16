/**
 * Cloudflare Pages Function: /support
 * Secure Support & Contact Form Proxy (Supabase Ticket Storage + Telegram Bot Alert).
 *
 * Security & Reliability:
 * 1. Reuses strict origin/referer/User-Agent checks & CORS headers.
 * 2. Enforces tight per-IP anti-spam rate limits (4/min, 20/hour) + 12KB body limit.
 * 3. Includes silent honeypot verification and strict field/length validation.
 * 4. Keeps TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, and Supabase credentials strictly server-side.
 * 5. Never leaks tokens or upstream URLs in responses or logs.
 */

import {
  buildCorsHeaders,
  validateRequestOriginAndHeaders,
  extractClientIp,
  resolveVerifiedAuthUser,
  verifyTurnstileToken,
  checkRateLimits,
  readValidatedJsonBody,
  sanitizeServerError,
  createMethodNotAllowedResponse,
  createOptionsResponse,
} from "./_shared/security.js";

const ALLOWED_CATEGORIES = new Set([
  "General Contact",
  "Bug / Technical Issue",
  "Menu / Price Fix",
  "Feature Suggestion",
]);

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function redactTelegramSecret(msg) {
  return String(msg || "").replace(/bot\d+:[A-Za-z0-9_-]+/gi, "bot[REDACTED]");
}

function isValidContactEmail(email) {
  if (!email || typeof email !== "string" || email.length < 5 || email.length > 254) {
    return false;
  }
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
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
    return new Response(
      JSON.stringify({ error: { message: accessCheck.message } }),
      { status: accessCheck.status, headers: { "Content-Type": "application/json" } }
    );
  }

  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return new Response(
      JSON.stringify({
        error: { message: "Unsupported Media Type: Request Content-Type must be application/json." },
      }),
      { status: 415, headers: corsHeaders }
    );
  }

  const clientIp = extractClientIp(request);
  const rateCheck = checkRateLimits(clientIp, {
    bucket: "support",
    perMinute: 4,
    perHour: 20,
  });

  if (!rateCheck.allowed) {
    return new Response(
      JSON.stringify({ error: { message: rateCheck.reason } }),
      {
        status: 429,
        headers: {
          ...corsHeaders,
          "Retry-After": String(rateCheck.retryAfterSec || 60),
        },
      }
    );
  }

  const bodyResult = await readValidatedJsonBody(request, 12288);
  if (!bodyResult.ok) {
    return new Response(
      JSON.stringify({ error: { message: bodyResult.message } }),
      { status: bodyResult.status, headers: corsHeaders }
    );
  }

  const body = bodyResult.body;

  // In production (service role present or explicit enforcement), require verified Supabase auth
  let verifiedEmail = null;
  if (env?.SUPABASE_SERVICE_ROLE_KEY || env?.SUPPORT_REQUIRE_AUTH === "true") {
    const authContext = await resolveVerifiedAuthUser(request, env);
    if (!authContext.authenticated || !authContext.userId) {
      return new Response(
        JSON.stringify({ error: { message: "Please sign in with your account before submitting a support ticket." } }),
        { status: 401, headers: corsHeaders }
      );
    }
    verifiedEmail = authContext.email || null;
  }

  // Enforce Turnstile when secret key is configured
  const turnstileCheck = await verifyTurnstileToken(request, body, env, {
    required: Boolean(typeof env?.TURNSTILE_SECRET_KEY === "string" && env.TURNSTILE_SECRET_KEY.trim()),
  });
  if (!turnstileCheck.ok) {
    return new Response(
      JSON.stringify({ error: { message: turnstileCheck.message } }),
      { status: turnstileCheck.status || 403, headers: corsHeaders }
    );
  }

  // Silent honeypot trap for automated spam bots
  if (typeof body.website_hp === "string" && body.website_hp.trim().length > 0) {
    return new Response(
      JSON.stringify({ ok: true, message: "Thank you! Your message has been sent." }),
      { status: 200, headers: corsHeaders }
    );
  }

  const rawName = typeof body.name === "string" ? body.name.trim() : "";
  const name = (rawName || "Campus Student").slice(0, 80);
  const requestedEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const email = verifiedEmail || requestedEmail;
  const category = ALLOWED_CATEGORIES.has(body.category) ? body.category : "General Contact";
  const message = typeof body.message === "string" ? body.message.trim() : "";

  if (!isValidContactEmail(email)) {
    return new Response(
      JSON.stringify({ error: { message: "Please provide a valid email address so we can reply." } }),
      { status: 400, headers: corsHeaders }
    );
  }

  if (message.length < 10 || message.length > 2000) {
    return new Response(
      JSON.stringify({
        error: { message: "Please write a message between 10 and 2000 characters." },
      }),
      { status: 400, headers: corsHeaders }
    );
  }

  const telegramToken = (env?.TELEGRAM_BOT_TOKEN || "").trim();
  const telegramChatId = (env?.TELEGRAM_CHAT_ID || "").trim();
  const supabaseUrl = (env?.SUPABASE_URL || env?.VITE_SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const supabaseKey = (
    env?.SUPABASE_SERVICE_ROLE_KEY ||
    env?.SUPABASE_ANON_KEY ||
    env?.VITE_SUPABASE_ANON_KEY ||
    ""
  ).trim();

  let telegramSent = false;
  let ticketSaved = false;

  // 1. Send formatted notification to Telegram Bot if configured
  if (telegramToken && telegramChatId) {
    try {
      const telegramText =
        `<b>📩 New CanteenCue Support Ticket</b>\n` +
        `<b>Category:</b> ${escapeHtml(category)}\n` +
        `<b>From:</b> ${escapeHtml(name)}\n` +
        `<b>Reply Email:</b> ${escapeHtml(email)}\n\n` +
        `<b>Message:</b>\n${escapeHtml(message)}`;

      const tgRes = await fetch(`https://api.telegram.org/bot${telegramToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: telegramChatId,
          text: telegramText,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(6000),
      });

      if (tgRes.ok) {
        telegramSent = true;
      } else {
        const errBody = await tgRes.text().catch(() => "");
        console.warn(
          "Telegram support notification failed:",
          tgRes.status,
          sanitizeServerError(redactTelegramSecret(errBody))
        );
      }
    } catch (tgErr) {
      console.warn(
        "Telegram support dispatch exception:",
        sanitizeServerError(redactTelegramSecret(tgErr?.message))
      );
    }
  }

  // 2. Persist support ticket into Supabase table if URL & key are configured
  if (supabaseUrl && supabaseKey && supabaseUrl.startsWith("https://")) {
    try {
      const dbHeaders = {
        "Content-Type": "application/json",
        "apikey": supabaseKey,
        "Prefer": "return=minimal",
        ...(!supabaseKey.startsWith("sb_secret_") ? { Authorization: `Bearer ${supabaseKey}` } : {}),
      };
      const dbRes = await fetch(`${supabaseUrl}/rest/v1/support_tickets`, {
        method: "POST",
        headers: dbHeaders,
        body: JSON.stringify({
          name,
          email,
          category,
          message,
          source_origin: request.headers.get("origin") || "canteencue-web",
          delivered_telegram: telegramSent,
        }),
        signal: AbortSignal.timeout(6000),
      });

      if (dbRes.ok) {
        ticketSaved = true;
      } else {
        const errBody = await dbRes.text().catch(() => "");
        console.warn(
          "Supabase support_tickets insert skipped/failed:",
          dbRes.status,
          sanitizeServerError(errBody)
        );
      }
    } catch (dbErr) {
      console.warn("Supabase support insert error:", sanitizeServerError(dbErr?.message));
    }
  }

  if (telegramSent || ticketSaved) {
    return new Response(
      JSON.stringify({
        ok: true,
        telegramSent,
        ticketSaved,
        message: "Thank you! Your support message has been delivered.",
      }),
      { status: 200, headers: corsHeaders }
    );
  }

  return new Response(
    JSON.stringify({
      error: {
        message:
          "Support inbox delivery is being configured. Please use the direct LinkedIn or Email options above for now!",
      },
    }),
    { status: 503, headers: corsHeaders }
  );
}
