/**
 * Shared Security Middleware Helpers for Cloudflare Pages Functions
 * Note: Underscore prefix ensures Cloudflare Pages never exposes this file as a public route.
 */

const ipRateMap = new Map();
const MAX_RATE_ENTRIES = 5000;

// Global isolate circuit breaker counters (anti-Denial-of-Wallet fail-safe)
const globalWindow = { start: Date.now(), count: 0 };
const GLOBAL_WINDOW_MS = 60 * 1000;
const GLOBAL_MAX_REQUESTS_PER_MIN = 600;

/**
 * Validates whether the incoming Origin or Referer host is authorized.
 * Blocks cross-site proxy abuse and quota/wallet exhaustion from third-party websites.
 */
export function isOriginAllowed(originOrUrl) {
  if (!originOrUrl) return true;
  try {
    const url = new URL(originOrUrl);
    const host = url.hostname.toLowerCase();

    if (
      url.protocol === "https:" &&
      (host === "canteencue-iter.pages.dev" ||
        host.endsWith(".canteencue-iter.pages.dev") ||
        host.endsWith(".pages.dev"))
    ) {
      return true;
    }

    if (
      (url.protocol === "http:" || url.protocol === "https:") &&
      (host === "localhost" || host === "127.0.0.1")
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function buildCorsHeaders(origin) {
  const allowed = isOriginAllowed(origin);
  const allowOrigin = allowed && origin ? origin : "https://canteencue-iter.pages.dev";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, x-gemini-api-key, x-canteencue-client",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
    "Content-Type": "application/json",
    "Cache-Control": "no-store, no-cache, must-revalidate",
  };
}

/**
 * Validates request origin, referer, and non-empty User-Agent to block third-party sites and naive scripts.
 */
export function validateRequestOriginAndHeaders(request) {
  const origin = request.headers.get("origin");
  if (origin && !isOriginAllowed(origin)) {
    return {
      ok: false,
      status: 403,
      message: "Forbidden: Cross-origin request not authorized.",
    };
  }

  const referer = request.headers.get("referer");
  if (!origin && referer && !isOriginAllowed(referer)) {
    return {
      ok: false,
      status: 403,
      message: "Forbidden: Referer origin not authorized.",
    };
  }

  const userAgent = (request.headers.get("user-agent") || "").trim();
  if (!userAgent) {
    return {
      ok: false,
      status: 403,
      message: "Forbidden: Valid client User-Agent header is required.",
    };
  }

  return { ok: true, origin };
}

/**
 * Dual-window per-IP rate limiter + isolate-level circuit breaker against Denial-of-Wallet (DoW) attacks.
 */
export function checkRateLimits(ip, { bucket = "default", perMinute = 20, perHour = 120 } = {}) {
  const now = Date.now();

  // Global isolate circuit breaker
  if (now - globalWindow.start > GLOBAL_WINDOW_MS) {
    globalWindow.start = now;
    globalWindow.count = 1;
  } else {
    globalWindow.count += 1;
    if (globalWindow.count > GLOBAL_MAX_REQUESTS_PER_MIN) {
      return {
        allowed: false,
        retryAfterSec: Math.max(5, Math.ceil((GLOBAL_WINDOW_MS - (now - globalWindow.start)) / 1000)),
        reason: "AI gateway temporarily busy due to high campus traffic. Please retry in a few seconds.",
      };
    }
  }

  const key = `${bucket}:${ip || "unknown"}`;

  // Prune expired records if map grows large
  if (ipRateMap.size > MAX_RATE_ENTRIES) {
    for (const [k, rec] of ipRateMap.entries()) {
      if (now - rec.hourStart > 60 * 60 * 1000) {
        ipRateMap.delete(k);
      }
    }
  }

  const record = ipRateMap.get(key) || {
    minStart: now,
    minCount: 0,
    hourStart: now,
    hourCount: 0,
  };

  if (now - record.minStart > 60 * 1000) {
    record.minStart = now;
    record.minCount = 0;
  }
  if (now - record.hourStart > 60 * 60 * 1000) {
    record.hourStart = now;
    record.hourCount = 0;
  }

  record.minCount += 1;
  record.hourCount += 1;
  ipRateMap.set(key, record);

  if (record.minCount > perMinute) {
    return {
      allowed: false,
      retryAfterSec: Math.max(5, Math.ceil((60 * 1000 - (now - record.minStart)) / 1000)),
      reason: "Rate limit exceeded (per-minute cap). Please wait a moment before sending another request.",
    };
  }

  if (record.hourCount > perHour) {
    return {
      allowed: false,
      retryAfterSec: Math.max(30, Math.ceil((60 * 60 * 1000 - (now - record.hourStart)) / 1000)),
      reason: "Hourly request limit reached for this IP to protect campus AI credits. Please use the Built-in Offline Engine or retry later.",
    };
  }

  return { allowed: true };
}

/**
 * Safely reads & parses JSON request body while strictly preventing chunked-encoding payload size bypasses.
 */
export async function readValidatedJsonBody(request, maxBytes = 51200) {
  const contentLength = parseInt(request.headers.get("content-length") || "0", 10);
  if (contentLength > maxBytes) {
    return {
      ok: false,
      status: 413,
      message: `Payload Too Large: Maximum request size is ${Math.floor(maxBytes / 1024)}KB.`,
    };
  }

  let rawText = "";
  try {
    rawText = await request.text();
  } catch {
    return { ok: false, status: 400, message: "Failed to read request body." };
  }

  const byteLen = new TextEncoder().encode(rawText).length;
  if (byteLen > maxBytes) {
    return {
      ok: false,
      status: 413,
      message: `Payload Too Large: Maximum request size is ${Math.floor(maxBytes / 1024)}KB.`,
    };
  }

  try {
    const body = rawText ? JSON.parse(rawText) : {};
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { ok: false, status: 400, message: "Request body must be a JSON object." };
    }
    return { ok: true, body };
  } catch {
    return { ok: false, status: 400, message: "Invalid JSON request body." };
  }
}

/**
 * Redacts API keys, tokens, and internal URLs before returning upstream errors to browsers.
 */
export function sanitizeServerError(msg) {
  if (!msg || typeof msg !== "string") return "Upstream AI service failed.";
  let sanitized = msg;
  sanitized = sanitized.replace(/Bearer\s+[a-zA-Z0-9_.-]+/gi, "Bearer [REDACTED]");
  sanitized = sanitized.replace(/key=[a-zA-Z0-9._-]+/gi, "key=[REDACTED]");
  sanitized = sanitized.replace(/(?:AIza[0-9A-Za-z-_]{20,}|AQ\.[0-9A-Za-z._-]{15,}|pt_live_[0-9A-Za-z_-]{16,}|sk-[a-zA-Z0-9_-]{20,})/g, "[REDACTED_API_KEY]");
  sanitized = sanitized.replace(/https?:\/\/[^\s"'<>]+/gi, "[API_ENDPOINT]");
  if (sanitized.length > 260) {
    sanitized = sanitized.slice(0, 257) + "...";
  }
  return sanitized.trim();
}

export function createMethodNotAllowedResponse(context) {
  const origin = context?.request?.headers?.get("origin");
  const headers = buildCorsHeaders(origin);
  headers["Allow"] = "POST, OPTIONS";
  return new Response(
    JSON.stringify({ error: { message: "Method Not Allowed. This endpoint only accepts POST requests." } }),
    { status: 405, headers }
  );
}

export function createOptionsResponse(context) {
  const origin = context?.request?.headers?.get("origin");
  if (origin && !isOriginAllowed(origin)) {
    return new Response(
      JSON.stringify({ error: { message: "Forbidden: Origin not authorized." } }),
      { status: 403, headers: { "Content-Type": "application/json" } }
    );
  }
  return new Response(null, {
    status: 204,
    headers: buildCorsHeaders(origin),
  });
}

/**
 * Parses a pool of API keys from environment variables (comma, newline, semicolon, or space separated).
 */
export function parseApiKeyPool(envValues) {
  const rawJoined = envValues.filter(Boolean).join(",");
  return Array.from(
    new Set(
      rawJoined
        .replace(/[\u200B-\u200D\uFEFF]/g, "")
        .split(/[\s,;\r\n]+/)
        .map((k) =>
          k
            .trim()
            .replace(/^(?:key|api_key|adaption_api_key|adaption_api_keys|gemini_api_key|google_api_key)\s*[:=]\s*/i, "")
            .replace(/^["']|["']$/g, "")
            .trim()
        )
        .filter((k) => k && k.length >= 16)
    )
  );
}
