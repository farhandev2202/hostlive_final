import { describe, expect, it } from 'vitest';
import { clientIpFromHeaders, LOGIN_IP_LIMIT, LoginRateLimiter, loginIpKey } from '@/lib/login-rate-limit';

describe('login IP bucket', () => {
  it('uses the shared direct bucket when proxy headers are not trusted', () => {
    const headers = new Headers({ 'x-forwarded-for': '1.2.3.4' });
    expect(clientIpFromHeaders(headers, false)).toBe('direct');
    expect(loginIpKey(headers, false)).toBe('ip:direct');
    expect(loginIpKey(new Headers(), false)).toBe('ip:direct');

    const limiter = new LoginRateLimiter();
    const key = loginIpKey(new Headers(), false);
    for (let i = 0; i < LOGIN_IP_LIMIT; i += 1) limiter.recordFailure(key, 1000);
    expect(limiter.isBlocked(key, LOGIN_IP_LIMIT, 1000)).toBe(true);
  });

  it('uses the forwarded IP bucket when a trusted proxy is configured', () => {
    const headers = new Headers({ 'x-forwarded-for': '1.2.3.4, 10.0.0.1' });
    expect(clientIpFromHeaders(headers, true)).toBe('1.2.3.4');
    expect(loginIpKey(headers, true)).toBe('ip:1.2.3.4');
    expect(loginIpKey(new Headers(), true)).toBe('ip:unknown');
  });
});
