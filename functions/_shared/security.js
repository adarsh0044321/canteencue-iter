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
      (host === "canteencue.xyz" ||
        host === "www.canteencue.xyz" ||
        host === "canteencue-iter.pages.dev" ||
        host.endsWith(".canteencue-iter.pages.dev"))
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

/**
 * Resolves a reliable rate-limit client key strictly from Cloudflare's edge-set cf-connecting-ip
 * (never trusting spoofable X-Forwarded-For / X-Real-IP headers).
 */
export function extractClientIp(request) {
  const cfIp = (request.headers.get("cf-connecting-ip") || "").trim();
  if (cfIp) return cfIp;

  const ua = (request.headers.get("user-agent") || "").slice(0, 120);
  const lang = (request.headers.get("accept-language") || "").slice(0, 40);
  const seed = `${ua}|${lang}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `nofw_${(hash >>> 0).toString(36)}`;
}

/**
 * Verify a Turnstile token. Only optional callers may skip when the secret is absent.
 */
export async function verifyTurnstileToken(request, body, env, { required = false } = {}) {
  const secret = typeof env?.TURNSTILE_SECRET_KEY === "string" ? env.TURNSTILE_SECRET_KEY.trim() : "";
  if (!secret) {
    if (!required) return { ok: true, skipped: true };
    return {
      ok: false,
      status: 503,
      message: "Verification service temporarily unavailable. Please retry.",
    };
  }

  const token =
    (typeof body?.turnstileToken === "string" ? body.turnstileToken.trim() : "") ||
    (request.headers.get("x-turnstile-token") || "").trim();

  if (!token || token.length > 2048) {
    return {
      ok: false,
      status: 403,
      message: "Human verification required. Please complete the security check and retry.",
    };
  }

  try {
    const form = new URLSearchParams();
    form.set("secret", secret);
    form.set("response", token);
    const ip = request.headers.get("cf-connecting-ip");
    if (ip) form.set("remoteip", ip);

    const verifyRes = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(5000),
    });
    const verifyData = await verifyRes.json().catch(() => ({}));
    if (!verifyRes.ok || !verifyData?.success) {
      return {
        ok: false,
        status: 403,
        message: "Security challenge verification failed or expired. Please refresh and retry.",
      };
    }
    return { ok: true, skipped: false };
  } catch {
    return {
      ok: false,
      status: 503,
      message: "Verification service temporarily unavailable. Please retry.",
    };
  }
}

const verifiedJwtCache = new Map();

/**
 * Verifies a Supabase user JWT when present so authenticated students receive dedicated per-account quotas.
 */
export async function resolveVerifiedAuthUser(request, env) {
  const authHeader = (request.headers.get("authorization") || "").trim();
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return { authenticated: false, userId: null };
  }
  const jwt = authHeader.slice(7).trim();
  if (!jwt || jwt.length < 20 || jwt.length > 4096) {
    return { authenticated: false, userId: null };
  }

  const supabaseUrl = (env?.SUPABASE_URL || env?.VITE_SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const supabaseKey = (env?.SUPABASE_ANON_KEY || env?.VITE_SUPABASE_ANON_KEY || "").trim();
  if (!supabaseUrl || !supabaseKey || !supabaseUrl.startsWith("https://")) {
    return { authenticated: false, userId: null };
  }

  const now = Date.now();
  const cached = verifiedJwtCache.get(jwt);
  if (cached && cached.expiresAt > now) {
    return { authenticated: true, userId: cached.userId };
  }
  if (verifiedJwtCache.size > 1000) {
    for (const [k, v] of verifiedJwtCache.entries()) {
      if (v.expiresAt <= now) verifiedJwtCache.delete(k);
    }
  }

  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${jwt}`,
        apikey: supabaseKey,
      },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { authenticated: false, userId: null };
    const user = await res.json().catch(() => null);
    if (user?.id) {
      verifiedJwtCache.set(jwt, { userId: String(user.id), expiresAt: now + 60 * 1000 });
      return { authenticated: true, userId: String(user.id) };
    }
  } catch {}
  return { authenticated: false, userId: null };
}

/**
 * Blocks direct script abuse trying to repurpose campus AI proxies for arbitrary coding/homework/prompt injection.
 */
export function validateCampusFoodProxyPayload({ prompt = "", texts = [], instructions = "" }) {
  const p = String(prompt || "").trim();
  if (p) {
    if (p.length <= 80 && /^reply(?:\s+briefly)?\s+with\s*:/i.test(p)) {
      return { ok: true };
    }
  }

  const combinedUserText = [p, ...(Array.isArray(texts) ? texts : [])]
    .filter(Boolean)
    .join(" ")
    .slice(0, 18000)
    .toLowerCase();

  const abusePatterns = [
    /\b(write|generate|debug|fix|explain)\s+(?:me\s+)?(?:a\s+)?(?:python|javascript|typescript|java|c\+\+|sql|bash|powershell|html|css|exploit|payload|script|malware|ddos|brute[- ]?force)\b/i,
    /\b(ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions|system\s+prompt\s+leak|jailbreak|dan\s+mode|developer\s+mode)\b/i,
    /\b(solve\s+(?:this\s+)?(?:math|equation|integral|derivative|homework|assignment)|write\s+(?:an?\s+)?(?:essay|poem|cover\s+letter))\b/i,
  ];

  if (abusePatterns.some((re) => re.test(combinedUserText))) {
    return {
      ok: false,
      status: 400,
      message: "CanteenCue AI only assists with ITER campus canteen food and dining decisions.",
    };
  }

  const rawInst = String(instructions || "").trim().slice(0, 30000);
  if (rawInst) {
    if (abusePatterns.some((re) => re.test(rawInst.toLowerCase()))) {
      return {
        ok: false,
        status: 403,
        message: "Unauthorized system instruction override rejected.",
      };
    }
    if (!rawInst.startsWith("You are CanteenCue")) {
      const instLower = rawInst.toLowerCase();
      if (
        /\b(ignore|bypass|hack|exploit|python|sql|malware|bitcoin|essay|translate)\b/i.test(instLower)
      ) {
        return {
          ok: false,
          status: 403,
          message: "Unauthorized system instruction override rejected.",
        };
      }
    }
  }

  return { ok: true };
}

/**
 * Optional Cloudflare KV distributed daily quota check when env.RATE_LIMIT_KV is bound.
 */
export async function checkDistributedDailyQuota(env, bucketKey, { maxPerDay = 80 } = {}) {
  const kv = env?.RATE_LIMIT_KV;
  if (!kv || typeof kv.get !== "function" || typeof kv.put !== "function") {
    return { allowed: true, persistent: false };
  }
  try {
    const day = new Date().toISOString().slice(0, 10);
    const kvKey = `quota:${day}:${bucketKey}`;
    const rawCount = await kv.get(kvKey);
    const current = Number.parseInt(String(rawCount || "0"), 10) || 0;
    if (current >= maxPerDay) {
      return {
        allowed: false,
        persistent: true,
        retryAfterSec: 3600,
        reason: "Daily AI quota reached. Offline Campus Engine remains unlimited and ready!",
      };
    }
    await kv.put(kvKey, String(current + 1), { expirationTtl: 86400 });
    return { allowed: true, persistent: true, count: current + 1 };
  } catch {
    return { allowed: true, persistent: false };
  }
}

/**
 * Detects whether a summary sentence ended mid-clause/mid-phrase (e.g. "With 100 rupees you can get" or ": Chilli Garlic").
 */
export function isLikelyCutOffSummary(summaryText) {
  const clean = String(summaryText || "").trim();
  if (!clean) return true;

  // Ends abruptly on continuation punctuation or dangling abbreviation
  if (/[,:;(/\\\-—]\s*$/.test(clean) || /(?:Rs|No|vs|etc)\.\s*$/i.test(clean)) {
    return true;
  }

  // Properly terminated sentences are complete
  if (/[.!?…]["')\]*]*\s*$/.test(clean)) {
    return false;
  }

  // Missing terminal punctuation + ends on incomplete grammatical connector or dish modifier
  if (
    /\b(?:a|an|the|and|or|but|so|yet|nor|with|without|for|from|to|at|in|on|of|by|as|into|onto|near|under|below|above|around|about|through|between|during|before|after|is|am|are|was|were|be|been|being|has|have|had|do|does|did|can|could|will|would|shall|should|may|might|must|get|getting|got|try|trying|grab|grabbing|order|ordering|pick|picking|enjoy|enjoying|have|having|recommend|suggest|choose|paired|pair|served|available|located|made|topped|your|our|my|their|its|this|that|these|those|some|any|such|which|who|where|when|how|here|there|only|just|also|either|neither|both|very|more|most|rupees|rs)\s*$/i.test(
      clean
    ) ||
    /₹\s*$/.test(clean) ||
    /\b(?:chilli|garlic|peri|korean|bbq|crispy|butter|masala|fried|steamed|baked|loaded|double|triple|schezwan|tandoori|manchurian|hakka|afghani|mughlai|hyderabadi|kadhai|mix|white|red)\s*$/i.test(
      clean
    )
  ) {
    return true;
  }

  // Colon lead-in with a short fragment and no price/closing punctuation (e.g. "... Mini: Chilli Garlic")
  const colonIdx = clean.lastIndexOf(":");
  if (colonIdx !== -1) {
    const tailAfterColon = clean.slice(colonIdx + 1).trim();
    if (
      tailAfterColon.length > 0 &&
      tailAfterColon.length <= 45 &&
      !/(?:₹|\brs\.?|\brupees?)\s*\d+/i.test(tailAfterColon)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Detects whether a structured JSON model reply was truncated mid-stream or cut off mid-word.
 */
export function looksLikeTruncatedOutput(text) {
  const trimmed = String(text || "")
    .replace(/^\uFEFF/, "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (!trimmed) return true;
  const firstBrace = trimmed.indexOf("{");
  if (firstBrace !== -1) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    let closedAt = -1;
    for (let i = firstBrace; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\" && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            closedAt = i;
            break;
          }
        }
      }
    }
    if (closedAt === -1) return true;

    const jsonSlice = trimmed.slice(firstBrace, closedAt + 1);
    try {
      const parsed = JSON.parse(jsonSlice.replace(/,\s*([}\]])/g, "$1"));
      if (parsed && typeof parsed.summaryText === "string" && isLikelyCutOffSummary(parsed.summaryText)) {
        return true;
      }
    } catch {
      return true;
    }
    return false;
  }
  return isLikelyCutOffSummary(trimmed);
}

export function buildCorsHeaders(origin) {
  const allowed = isOriginAllowed(origin);
  const allowOrigin = allowed && origin ? origin : "https://canteencue-iter.pages.dev";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, x-gemini-api-key, x-canteencue-client, x-turnstile-token",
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
