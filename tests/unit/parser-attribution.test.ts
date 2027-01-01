import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mapStatusClass, normalizeContentType, parseTikTokWorkbook } from '@/modules/orders/tiktok-parser';
import { resolveAttribution, type AttributionSession } from '@/modules/orders/attribution-core';
import { makeXlsx, orderRow, TEST_HEADERS } from '../helpers/make-xlsx';

const SAMPLE = path.resolve(process.cwd(), 'tests/fixtures/affiliate_orders_7712882932671153926.xlsx');

describe('TikTok parser on the provided sample workbook', () => {
  it('reads 545 data rows and 48 columns despite dimension A1 metadata', async () => {
    const result = await parseTikTokWorkbook(fs.readFileSync(SAMPLE));
    expect(result.hasErrors).toBe(false);
    expect(result.summary.totalRows).toBe(545);
    expect(result.summary.columns).toBe(48);
    expect(result.rows).toHaveLength(545);
    expect(result.rows.every((r) => r.orderTimeMs > 0)).toBe(true);
  });

  it('classifies content and status counts from the PRD table', async () => {
    const result = await parseTikTokWorkbook(fs.readFileSync(SAMPLE));
    expect(result.summary.live).toBe(509);
    expect(result.summary.video).toBe(33);
    expect(result.summary.showcase).toBe(3);
    expect(result.summary.byStatusClass).toEqual({ paid: 285, pending: 98, review: 0, tms: 162 });
    expect(result.summary.byStatusRaw['Sudah dibayar']).toBe(285);
    expect(result.summary.byStatusRaw['Dalam proses']).toBe(43);
    expect(result.summary.byStatusRaw['AwaitingPayment']).toBe(55);
    expect(result.summary.byStatusRaw['Tidak memenuhi syarat']).toBe(162);
  });

  it('parses the U18 row: empty standard commission, actual income 19170 once', async () => {
    const result = await parseTikTokWorkbook(fs.readFileSync(SAMPLE));
    const row = result.rows.find((r) => r.orderId === '587263895309944314');
    expect(row).toBeTruthy();
    expect(row?.commissionStandard).toBeNull();
    expect(row?.totalIncome).toBe(19170);
    expect(row?.statusClass).toBe('paid');
    expect(row?.contentType).toBe('Video');
  });

  it('reads the first row identically to the source values', async () => {
    const result = await parseTikTokWorkbook(fs.readFileSync(SAMPLE));
    const first = result.rows[0];
    expect(first.orderId).toBe('587436292320691874');
    expect(first.skuId).toBe('1734441089341752827');
    expect(first.price).toBe(1494901);
    expect(first.gmv).toBe(1509850);
    expect(first.estCommission).toBe(1494901);
    expect(first.statusClass).toBe('pending');
    expect(first.contentType).toBe('LIVE');
  });
});

describe('TikTok parser validation on crafted workbooks', () => {
  it('rejects a missing required header', async () => {
    const headers = TEST_HEADERS.filter((h) => h !== 'GMV');
    const idx = TEST_HEADERS.indexOf('GMV');
    const row = orderRow().filter((_, i) => i !== idx);
    const result = await parseTikTokWorkbook(makeXlsx([headers, row]));
    expect(result.hasErrors).toBe(true);
    expect(result.issues.some((i) => i.code === 'MISSING_HEADER' && i.message.includes('GMV'))).toBe(true);
  });

  it('allows one order ID carrying two LIVE SKU lines (U22)', async () => {
    const wb = makeXlsx([
      TEST_HEADERS,
      orderRow({ 'ID pesanan': '111', 'ID SKU': 'A1' }),
      orderRow({ 'ID pesanan': '111', 'ID SKU': 'A2' }),
    ]);
    const result = await parseTikTokWorkbook(wb);
    expect(result.hasErrors).toBe(false);
    expect(result.rows).toHaveLength(2);
    expect(result.issues.some((i) => i.code === 'MULTIPLE_LIVE_SKU')).toBe(false);
  });

  it('rejects invalid date, invalid nominal and empty GMV', async () => {
    const wb = makeXlsx([
      TEST_HEADERS,
      orderRow({ 'ID pesanan': '201', 'ID SKU': 'S1', 'Tanggal pesanan': '31/02/2026 08:00:00' }),
      orderRow({ 'ID pesanan': '202', 'ID SKU': 'S2', GMV: '12,5' }),
      orderRow({ 'ID pesanan': '203', 'ID SKU': 'S3', GMV: '' }),
    ]);
    const result = await parseTikTokWorkbook(wb);
    expect(result.hasErrors).toBe(true);
    const codes = result.issues.map((i) => i.code);
    expect(codes).toContain('INVALID_ORDER_DATE');
    expect(codes).toContain('INVALID_GMV');
    expect(codes).toContain('MISSING_GMV');
  });

  it('moves paid rows without settlement or actual income to review (warning)', async () => {
    const wb = makeXlsx([
      TEST_HEADERS,
      orderRow({ 'ID pesanan': '301', 'ID SKU': 'S1', 'Tanggal penyelesaian pembayaran komisi': '/' }),
      orderRow({ 'ID pesanan': '302', 'ID SKU': 'S2', 'Total penghasilan akhir': '' }),
    ]);
    const result = await parseTikTokWorkbook(wb);
    expect(result.hasErrors).toBe(false);
    expect(result.rows.map((r) => r.statusClass)).toEqual(['review', 'review']);
    expect(result.issues.filter((i) => i.code === 'PAID_INCOMPLETE' && i.severity === 'warning')).toHaveLength(2);
  });

  it('maps unknown status to review with warning and normalizes content types', async () => {
    expect(mapStatusClass('Sudah dibayar')).toEqual({ statusClass: 'paid', known: true });
    expect(mapStatusClass('AwaitingPayment')).toEqual({ statusClass: 'pending', known: true });
    expect(mapStatusClass('Baru')).toEqual({ statusClass: 'review', known: false });
    expect(normalizeContentType('live')).toBe('LIVE');
    expect(normalizeContentType('Showcase')).toBe('Showcase');
    expect(normalizeContentType('')).toBe('Lainnya');
  });

  it('rejects duplicate order+SKU rows inside one file', async () => {
    const wb = makeXlsx([TEST_HEADERS, orderRow({ 'ID pesanan': '401', 'ID SKU': 'S1' }), orderRow({ 'ID pesanan': '401', 'ID SKU': 'S1' })]);
    const result = await parseTikTokWorkbook(wb);
    expect(result.hasErrors).toBe(true);
    expect(result.issues.some((i) => i.code === 'DUPLICATE_ORDER_SKU')).toBe(true);
  });
});

describe('attribution core', () => {
  const base: AttributionSession = {
    id: 1,
    studioId: 'st_furniture',
    hostId: 'frisya',
    status: 'done',
    startMs: 1000,
    endMs: 5000,
    backups: [{ id: 9, hostId: 'risa', status: 'done', startMs: 2000, endMs: 3000 }],
  };

  it('attributes to the main host outside backup and to the backup host inside it', () => {
    expect(resolveAttribution(1500, true, [base])).toEqual({ kind: 'attributed', sessionId: 1, hostId: 'frisya' });
    expect(resolveAttribution(2500, true, [base])).toEqual({ kind: 'attributed', sessionId: 1, hostId: 'risa' });
    expect(resolveAttribution(3500, true, [base])).toEqual({ kind: 'attributed', sessionId: 1, hostId: 'frisya' });
  });

  it('uses [start, end): end time belongs to the next session or nobody', () => {
    expect(resolveAttribution(1000, true, [base])).toEqual({ kind: 'attributed', sessionId: 1, hostId: 'frisya' });
    expect(resolveAttribution(5000, true, [base])).toEqual({ kind: 'unattributed', reason: 'NO_SESSION' });
    expect(resolveAttribution(3000, true, [base])).toEqual({ kind: 'attributed', sessionId: 1, hostId: 'frisya' });
  });

  it('keeps orders pending while a covering session is still running', () => {
    const running = { ...base, status: 'running' as const, endMs: null };
    expect(resolveAttribution(2500, true, [running])).toEqual({ kind: 'pending', reason: 'SESSION_NOT_DONE' });
  });

  it('flags multiple covering sessions as ambiguous and non-LIVE as non-LIVE', () => {
    const second = { ...base, id: 2, startMs: 1200, endMs: 4000, backups: [] };
    expect(resolveAttribution(2500, true, [base, second])).toEqual({ kind: 'unattributed', reason: 'AMBIGUOUS' });
    expect(resolveAttribution(2500, false, [base])).toEqual({ kind: 'unattributed', reason: 'CONTENT_NOT_LIVE' });
  });
});
