/**
 * Exact-origin CORS allowlist helper for opt-in cross-origin API clients.
 *
 * Defaults to empty (same-origin only). Never emits wildcard `*`.
 * Set `ALLOWED_CORS_ORIGINS` to a comma-separated list of exact origins
 * (e.g. "https://portal.example.com,https://kiosk.example.com").
 */

export function parseAllowedOrigins(raw: string | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim().replace(/\/+$/, "");
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        seen.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries
    }
  }
  return [...seen];
}

export function parseAllowedDevHosts(raw: string | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    // Accept either bare hostnames ("demo.ngrok-free.app") or full URLs ("https://demo.ngrok-free.app").
    if (trimmed.includes("://")) {
      try {
        seen.add(new URL(trimmed).hostname);
      } catch {
        // Ignore malformed entries
      }
    } else {
      seen.add(trimmed.replace(/\/+$/, ""));
    }
  }
  return [...seen];
}

function getCorsAllowlist(): string[] {
  return parseAllowedOrigins(process.env.ALLOWED_CORS_ORIGINS);
}

export function isApprovedCorsOrigin(origin: string | null): boolean {
  if (!origin) return false;
  const allowlist = getCorsAllowlist();
  return allowlist.includes(origin);
}

/**
 * Applies exact-origin CORS headers onto a Response when the request carries
 * an approved Origin header. Always sets `Vary: Origin`.
 */
export function withCorsHeaders(request: Request, response: Response): Response {
  const origin = request.headers.get("origin");
  if (!origin) return response;

  const headers = new Headers(response.headers);
  headers.append("Vary", "Origin");

  if (isApprovedCorsOrigin(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    );
    headers.set(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-Correlation-Id",
    );
    headers.set("Access-Control-Max-Age", "600");
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Handles CORS preflight OPTIONS requests strictly against the exact-origin allowlist.
 * Unapproved cross-origin preflights receive HTTP 403.
 */
export function handleCorsPreflight(request: Request): Response {
  const origin = request.headers.get("origin");
  if (!origin || !isApprovedCorsOrigin(origin)) {
    return new Response(
      JSON.stringify({
        error: {
          code: "FORBIDDEN",
          message: "Origin is not in the approved CORS allowlist.",
        },
      }),
      {
        status: 403,
        headers: {
          "content-type": "application/json",
          Vary: "Origin",
        },
      },
    );
  }

  return new Response(null, {
    status: 204,
    headers: {
      Vary: "Origin",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers":
        "Content-Type, Authorization, X-Correlation-Id",
      "Access-Control-Max-Age": "600",
    },
  });
}
