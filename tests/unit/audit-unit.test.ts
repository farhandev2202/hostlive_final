import { describe, expect, it } from 'vitest';
import { LoginRateLimiter, LOGIN_WINDOW_MS } from '@/lib/login-rate-limit';
import { readStreamWithLimit, readXlsxUpload } from '@/lib/upload';
import { decodeXml } from '@/modules/orders/xlsx-reader';

describe('xlsx XML decoding', () => {
  it('replaces out-of-range and surrogate numeric character references instead of throwing', () => {
    expect(decodeXml('&#x110000;')).toBe('\uFFFD');
    expect(decodeXml('&#xD800;')).toBe('\uFFFD');
    expect(decodeXml('&#65;&#x42;')).toBe('AB');
  });
});

describe('login rate limiter', () => {
  it('blocks a key after the limit and frees it after the window', () => {
    const limiter = new LoginRateLimiter(100);
    const now = 1_000_000;
    for (let i = 0; i < 8; i += 1) limiter.recordFailure('u:risa', now);
    expect(limiter.isBlocked('u:risa', 8, now)).toBe(true);
    expect(limiter.isBlocked('u:risa', 8, now + LOGIN_WINDOW_MS)).toBe(false);
    limiter.reset('u:risa');
    expect(limiter.isBlocked('u:risa', 8, now)).toBe(false);
  });

  it('keeps memory bounded when many random usernames fail', () => {
    const limiter = new LoginRateLimiter(50);
    for (let i = 0; i < 500; i += 1) limiter.recordFailure(`u:random-${i}`, 1000);
    expect(limiter.size).toBeLessThanOrEqual(50);
  });
});

describe('upload body limit', () => {
  it('stops reading a stream as soon as it passes the byte limit', async () => {
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(1024));
      },
    });
    await expect(readStreamWithLimit(stream, 10 * 1024)).rejects.toMatchObject({ status: 400, code: 'FILE_TOO_LARGE' });
    expect(pulls).toBeLessThanOrEqual(12);
  });

  it('still parses a normal multipart upload after the byte-limited read', async () => {
    const form = new FormData();
    form.append('file', new File([new Uint8Array([1, 2, 3])], 'contoh.xlsx'));
    form.append('studioId', 'st_furniture');
    const req = new Request('http://localhost/api/imports/preview', { method: 'POST', body: form });
    const parsed = await readXlsxUpload(req);
    expect(parsed.filename).toBe('contoh.xlsx');
    expect(parsed.studioId).toBe('st_furniture');
    expect([...parsed.buffer]).toEqual([1, 2, 3]);
  });
});
