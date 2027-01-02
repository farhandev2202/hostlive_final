export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_USER_LIMIT = 8;
export const LOGIN_IP_LIMIT = 30;

type Entry = { count: number; resetAt: number };

/** Per-process bounded failure counter keyed by username or IP. */
export class LoginRateLimiter {
  private attempts = new Map<string, Entry>();

  constructor(private maxEntries = 10_000) {}

  private current(key: string, now: number): Entry | null {
    const entry = this.attempts.get(key);
    if (!entry) return null;
    if (entry.resetAt <= now) {
      this.attempts.delete(key);
      return null;
    }
    return entry;
  }

  isBlocked(key: string, limit: number, now = Date.now()): boolean {
    const entry = this.current(key, now);
    return Boolean(entry && entry.count >= limit);
  }

  recordFailure(key: string, now = Date.now()): void {
    const entry = this.current(key, now);
    if (entry) {
      entry.count += 1;
      this.attempts.delete(key);
      this.attempts.set(key, entry);
      return;
    }
    if (this.attempts.size >= this.maxEntries) {
      for (const [k, e] of this.attempts) {
        if (e.resetAt <= now) this.attempts.delete(k);
      }
      while (this.attempts.size >= this.maxEntries) {
        const oldest = this.attempts.keys().next().value;
        if (oldest === undefined) break;
        this.attempts.delete(oldest);
      }
    }
    this.attempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }

  get size(): number {
    return this.attempts.size;
  }
}

export const loginRateLimiter = new LoginRateLimiter();

export function clientIpFromHeaders(headers: Headers, trustProxy: boolean): string {
  if (!trustProxy) return 'direct';
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || headers.get('x-real-ip')?.trim() || 'unknown';
}

/** Shared rate-limit bucket key: "direct" when no trusted proxy is configured. */
export function loginIpKey(headers: Headers, trustProxy: boolean): string {
  return `ip:${clientIpFromHeaders(headers, trustProxy)}`;
}
