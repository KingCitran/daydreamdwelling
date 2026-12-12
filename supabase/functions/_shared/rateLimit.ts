// Simple in-memory sliding-window rate limiter for edge functions.
// Each function invocation shares memory within its Deno isolate,
// so this works per-region. Not globally distributed, but stops
// the most common abuse pattern: a single IP hammering an endpoint.

const windows = new Map<string, { count: number; resetAt: number }>()

/**
 * Check if a request should be rate-limited.
 * @param key     – unique identifier (usually IP or user ID)
 * @param limit   – max requests per window
 * @param windowMs – window duration in milliseconds (default 60s)
 * @returns { allowed: boolean, remaining: number }
 */
export function checkRateLimit(
  key: string,
  limit: number,
  windowMs = 60_000,
): { allowed: boolean; remaining: number } {
  const now = Date.now()
  const entry = windows.get(key)

  if (!entry || now > entry.resetAt) {
    windows.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true, remaining: limit - 1 }
  }

  entry.count++
  if (entry.count > limit) {
    return { allowed: false, remaining: 0 }
  }
  return { allowed: true, remaining: limit - entry.count }
}

/** Extract client IP from request (Supabase edge functions set x-forwarded-for). */
export function clientIp(req: Request): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || req.headers.get('x-real-ip')
    || 'unknown'
}

/** Standard 429 response. */
export function rateLimitResponse(corsHeaders: Record<string, string>): Response {
  return new Response(
    JSON.stringify({ error: 'Too many requests. Please wait a moment and try again.' }),
    { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Retry-After': '60' } },
  )
}
