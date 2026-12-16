export const DEFAULT_SUPABASE_URL = "https://onemcemddewbcazkyogm.supabase.co";

/**
 * Resolves a validated Supabase HTTP + WebSocket origin pair from trusted build configuration.
 * Prevents CSP injection (semicolons/whitespace/wildcards) and falls back safely to DEFAULT_SUPABASE_URL.
 */
export function resolveTrustedSupabaseConnectOrigins(rawUrl?: string): {
  httpOrigin: string;
  wsOrigin: string;
} {
  const candidate = (rawUrl || "").trim();
  const buildPair = (parsed: URL) => {
    const httpOrigin = parsed.origin;
    const wsProtocol = parsed.protocol === "http:" ? "ws:" : "wss:";
    const wsOrigin = `${wsProtocol}//${parsed.host}`;
    return { httpOrigin, wsOrigin };
  };

  if (candidate && !/[\s;,'"<>]/.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      const host = parsed.hostname.toLowerCase();
      const isHttps = parsed.protocol === "https:";
      const isLocalDev =
        parsed.protocol === "http:" && (host === "localhost" || host === "127.0.0.1");

      if ((isHttps || isLocalDev) && !host.includes("*")) {
        return buildPair(parsed);
      }
    } catch {
      // Fall back to default verified Supabase URL
    }
  }

  return buildPair(new URL(DEFAULT_SUPABASE_URL));
}

/**
 * Generates Cloudflare Pages `_headers` content using the active build-time Supabase URL
 * so custom deployments (via VITE_SUPABASE_URL / SUPABASE_URL) are never blocked by CSP.
 */
export function buildSecurityHeadersContent(
  env: Record<string, string | undefined> = {}
): string {
  const configuredSupabaseUrl = env.VITE_SUPABASE_URL || env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const { httpOrigin, wsOrigin } = resolveTrustedSupabaseConnectOrigins(configuredSupabaseUrl);

  const cspDirectives = [
    "default-src 'self'",
    "script-src 'self' https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: https:",
    `connect-src 'self' ${httpOrigin} ${wsOrigin} https://challenges.cloudflare.com`,
    "frame-src https://challenges.cloudflare.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");

  return `/*
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(self), geolocation=(), interest-cohort=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains; preload
  Cross-Origin-Opener-Policy: same-origin-allow-popups
  Cross-Origin-Resource-Policy: same-origin
  X-Permitted-Cross-Domain-Policies: none
  Content-Security-Policy: ${cspDirectives};

# Ensure HTML entrypoints always check for fresh hashed JS bundles after deploys
/
  Cache-Control: no-cache, must-revalidate
/index.html
  Cache-Control: no-cache, must-revalidate

# Cache immutable assets safely & allow cross-origin embed for media/icons
/assets/*
  Cache-Control: public, max-age=31536000, immutable
  Cross-Origin-Resource-Policy: cross-origin

/favicon*
  Cross-Origin-Resource-Policy: cross-origin

# Prevent indexing and caching of configuration or data files
/.env*
  X-Robots-Tag: noindex, nofollow
  Cache-Control: no-store

# Prevent caching and credential leakage for backend AI proxy endpoints
/adaption*
  Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate
  Pragma: no-cache
  Expires: 0

/gemini*
  Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate
  Pragma: no-cache
  Expires: 0

/support*
  Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate
  Pragma: no-cache
  Expires: 0

/account*
  Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate
  Pragma: no-cache
  Expires: 0
`;
}
