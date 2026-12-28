import { describe, expect, it } from 'vitest';
import { parseTikTokWorkbook } from '@/modules/orders/tiktok-parser';
import { MAX_AVATAR_BYTES, readPhotoUpload } from '@/lib/upload';
import { clientIpFromHeaders } from '@/lib/login-rate-limit';
import { isFullSlot } from '@/components/admin/StudioSlotBoard';
import { makeXlsx, orderRow, TEST_HEADERS } from '../helpers/make-xlsx';

describe('parser field limits', () => {
  it('rejects fields beyond schema limits', async () => {
    const wb = makeXlsx([
      TEST_HEADERS,
      orderRow({
        'ID pesanan': 'LONG1',
        'ID SKU': 'S1',
        'Nama produk': 'x'.repeat(501),
        'Produk terjual': '3000000000',
      }),
    ]);
    const result = await parseTikTokWorkbook(wb);
    expect(result.hasErrors).toBe(true);
    const codes = result.issues.map((i) => i.code);
    expect(codes).toContain('FIELD_TOO_LONG');
    expect(codes).toContain('OUT_OF_RANGE');
  });
});

describe('parser partial summary', () => {
  it('counts all rows of the file when some rows have errors', async () => {
    const wb = makeXlsx([
      TEST_HEADERS,
      orderRow({ 'ID pesanan': 'OK1', 'ID SKU': 'S1' }),
      orderRow({ 'ID pesanan': 'BAD1', 'ID SKU': 'S2', GMV: '' }),
    ]);
    const result = await parseTikTokWorkbook(wb);
    expect(result.hasErrors).toBe(true);
    expect(result.summary.totalRows).toBe(2);
    expect(result.summary.live).toBe(2);
    expect(result.summary.byStatusClass).toEqual({ paid: 2, pending: 0, review: 0, tms: 0 });
  });
});

describe('photo upload cap', () => {
  it('reads a valid photo and rejects an oversized body', async () => {
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]);
    const form = new FormData();
    form.append('photo', new File([png], 'a.png', { type: 'image/png' }));
    const req = new Request('http://localhost/api/profile/avatar', { method: 'PUT', body: form });
    const out = await readPhotoUpload(req);
    expect(out.mime).toBe('image/png');
    expect(out.bytes.length).toBe(png.length);

    const huge = new Uint8Array(MAX_AVATAR_BYTES + 1);
    const form2 = new FormData();
    form2.append('photo', new File([huge], 'big.png', { type: 'image/png' }));
    const req2 = new Request('http://localhost/api/profile/avatar', { method: 'PUT', body: form2 });
    await expect(readPhotoUpload(req2)).rejects.toMatchObject({ status: 400 });
  });
});

describe('login client ip', () => {
  it('ignores forwarded headers unless a trusted proxy is configured', () => {
    const headers = new Headers({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8' });
    expect(clientIpFromHeaders(headers, false)).toBe('direct');
    expect(clientIpFromHeaders(headers, true)).toBe('1.2.3.4');
    expect(clientIpFromHeaders(new Headers(), true)).toBe('unknown');
  });
});

describe('slot board full slots', () => {
  it('marks the partial tail slot as not addable', () => {
    const studio = { openMinute: 480, closeMinute: 1080, perSessionMinutes: 90 };
    expect(isFullSlot(studio, 930)).toBe(true);
    expect(isFullSlot(studio, 1020)).toBe(false);
  });
});
