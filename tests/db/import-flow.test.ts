import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dbExecute, dbQuery, getPool, resetPool } from '@/lib/db';
import { setupTestDb, resetAndSeed, USERS, T } from './helpers';
import { startSession, stopSession, submitViewers, startBackup } from '@/modules/live/live-service';
import { commitImport, listImports, previewImport } from '@/modules/imports/import-service';
import { setSessionVerified } from '@/modules/reports/report-service';
import { getFinancePage } from '@/modules/finance/finance-service';
import { makeXlsx, orderRow, TEST_HEADERS } from '../helpers/make-xlsx';

const { u_frisya: FRISYA, u_risa: RISA } = USERS;
const SAMPLE = path.resolve(process.cwd(), 'tests/fixtures/affiliate_orders_7712882932671153926.xlsx');

beforeAll(async () => {
  await setupTestDb();
});
beforeEach(async () => {
  await resetAndSeed();
});
afterAll(async () => {
  await resetPool();
});

async function doneSession(host: typeof FRISYA, studioId: string, type: 'per_session' | 'fulltime', startMs: number, endMs: number, viewers: number) {
  const s = await startSession(host, { studioId, type }, startMs);
  await stopSession(host, s.id, endMs);
  await submitViewers(host, s.id, viewers, endMs);
  return s;
}

describe('Excel import and attribution', () => {
  it('U15: imports the real sample file: 545 rows, 48 columns, 509 LIVE / 33 Video / 3 Showcase', async () => {
    await doneSession(RISA, 'st_furniture', 'fulltime', T('2026-11-28', 14, 0), T('2026-11-28', 15, 0), 50);
    const buffer = fs.readFileSync(SAMPLE);
    const now = T('2026-12-01', 10, 0);
    const result = await commitImport(RISA, buffer, 'affiliate_orders_7712882932671153926.xlsx', 'st_furniture', false, now);
    expect(result.noop).toBe(false);
    expect(result.summary).toMatchObject({
      totalRows: 545,
      columns: 48,
      live: 509,
      video: 33,
      showcase: 3,
      newCount: 545,
      changedCount: 0,
      unchangedCount: 0,
      errorCount: 0,
      warningCount: 0,
    });
    expect(result.summary.byStatusClass).toEqual({ paid: 285, pending: 98, review: 0, tms: 162 });
    const count = await dbQuery<{ c: number }>(getPool(), 'SELECT COUNT(*) AS c FROM orders');
    expect(Number(count[0].c)).toBe(545);
    const live = await dbQuery<{ c: number }>(getPool(), `SELECT COUNT(*) AS c FROM orders WHERE content_type = 'LIVE'`);
    expect(Number(live[0].c)).toBe(509);
    // LIVE orders falling into the 14.00–15.00 session on 28 Nov belong to Risa
    const attributed = await dbQuery<{ c: number; gmv: number }>(
      getPool(),
      `SELECT COUNT(*) AS c, COALESCE(SUM(gmv),0) AS gmv FROM orders WHERE session_id = (SELECT id FROM live_sessions LIMIT 1)`,
    );
    expect(Number(attributed[0].c)).toBeGreaterThan(0);
    const sampleOrder = await dbQuery<{ actual_host_id: string; session_id: number }>(
      getPool(),
      `SELECT actual_host_id, session_id FROM orders WHERE order_id = '587436292320691874'`,
    );
    expect(sampleOrder[0].actual_host_id).toBe('u_risa');
  });

  it('U17: identical re-import is a no-op and changes neither orders nor verification', async () => {
    const buffer = fs.readFileSync(SAMPLE);
    const now = T('2026-12-01', 10, 0);
    const first = await commitImport(RISA, buffer, 'sample.xlsx', 'st_furniture', false, now);
    expect(first.summary.newCount).toBe(545);
    const second = await commitImport(RISA, buffer, 'sample.xlsx', 'st_furniture', false, now + 1000);
    expect(second.noop).toBe(true);
    expect(second.summary).toMatchObject({ newCount: 0, changedCount: 0, unchangedCount: 545 });
    const count = await dbQuery<{ c: number }>(getPool(), 'SELECT COUNT(*) AS c FROM orders');
    expect(Number(count[0].c)).toBe(545);
    const batches = await dbQuery<{ status: string }>(getPool(), 'SELECT status FROM import_batches ORDER BY id');
    expect(batches.map((b) => b.status)).toEqual(['committed', 'noop']);
    const audits = await dbQuery<{ action: string }>(getPool(), `SELECT action FROM audit_logs WHERE action LIKE 'import.%' ORDER BY id`);
    expect(audits.map((a) => a.action)).toEqual(['import.commit', 'import.noop']);
  });

  it('changed values on a verified session need explicit approval and reset verification', async () => {
    const day = '2026-12-10';
    const session = await doneSession(FRISYA, 'st_furniture', 'per_session', T(day, 8, 0), T(day, 9, 0), 10);
    await setSessionVerified(RISA, session.id, true, T(day, 9, 5));

    const file1 = makeXlsx([TEST_HEADERS, orderRow({ 'ID pesanan': '9001', 'ID SKU': 'S1', 'Tanggal pesanan': '10/12/2026 08:30:00', GMV: '150.000' })]);
    const p1 = await previewImport(file1, 'satu.xlsx', 'st_furniture', T(day, 12, 0));
    expect(p1).toMatchObject({ newCount: 1, changedCount: 0, blocking: false, requiresApproval: true, verifiedAffected: [{ id: session.id, hostName: 'Frisya' }] });
    const c1 = await commitImport(RISA, file1, 'satu.xlsx', 'st_furniture', true, T(day, 12, 1));
    expect(c1.summary.newCount).toBe(1);
    const attr = await dbQuery<{ session_id: number; actual_host_id: string; gmv: number }>(getPool(), `SELECT session_id, actual_host_id, gmv FROM orders WHERE order_id = '9001'`);
    expect(Number(attr[0].session_id)).toBe(session.id);
    expect(attr[0].actual_host_id).toBe('u_frisya');
    const verifiedAfter = await dbQuery<{ verified: number }>(getPool(), 'SELECT verified FROM live_sessions WHERE id = ?', [session.id]);
    expect(Number(verifiedAfter[0].verified)).toBe(0);

    // Verify again, then change the GMV in a new file
    await setSessionVerified(RISA, session.id, true, T(day, 12, 2));
    const file2 = makeXlsx([TEST_HEADERS, orderRow({ 'ID pesanan': '9001', 'ID SKU': 'S1', 'Tanggal pesanan': '10/12/2026 08:30:00', GMV: '200.000' })]);
    const p2 = await previewImport(file2, 'dua.xlsx', 'st_furniture', T(day, 12, 3));
    expect(p2).toMatchObject({ changedCount: 1, unchangedCount: 0, requiresApproval: true, blocking: false });
    await expect(commitImport(RISA, file2, 'dua.xlsx', 'st_furniture', false, T(day, 12, 4))).rejects.toMatchObject({ code: 'VERIFIED_APPROVAL_REQUIRED' });
    const c2 = await commitImport(RISA, file2, 'dua.xlsx', 'st_furniture', true, T(day, 12, 5));
    expect(c2.summary.changedCount).toBe(1);
    const after = await dbQuery<{ gmv: number; session_id: number }>(getPool(), `SELECT gmv, session_id FROM orders WHERE order_id = '9001'`);
    expect(Number(after[0].gmv)).toBe(200000);
    expect(Number(after[0].session_id)).toBe(session.id);
    const verifiedReset = await dbQuery<{ verified: number; version: number }>(getPool(), 'SELECT verified, version FROM live_sessions WHERE id = ?', [session.id]);
    expect(Number(verifiedReset[0].verified)).toBe(0);
    const count = await dbQuery<{ c: number }>(getPool(), 'SELECT COUNT(*) AS c FROM orders');
    expect(Number(count[0].c)).toBe(1);
  });

  it('U16: order inside a backup span stays attributed to the backup host on re-import', async () => {
    const main = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T('2026-12-11', 10, 0));
    const backup = await startBackup(RISA, main.id, T('2026-12-11', 10, 15));
    await stopSession(RISA, backup.id, T('2026-12-11', 10, 30));
    await stopSession(FRISYA, main.id, T('2026-12-11', 11, 0));
    await submitViewers(FRISYA, main.id, 20, T('2026-12-11', 11, 0));

    const rows = [
      TEST_HEADERS,
      orderRow({ 'ID pesanan': 'A100', 'ID SKU': 'S1', 'Tanggal pesanan': '11/12/2026 10:05:00', GMV: '100.000' }),
      orderRow({ 'ID pesanan': 'A101', 'ID SKU': 'S2', 'Tanggal pesanan': '11/12/2026 10:20:00', GMV: '300.000' }),
    ];
    const file = makeXlsx(rows);
    const now = T('2026-12-11', 12, 0);
    await commitImport(RISA, file, 'backup.xlsx', 'st_furniture', false, now);
    const again = await commitImport(RISA, file, 'backup.xlsx', 'st_furniture', false, now + 1000);
    expect(again.noop).toBe(true);
    const orders = await dbQuery<{ order_id: string; actual_host_id: string; session_id: number }>(getPool(), 'SELECT order_id, actual_host_id, session_id FROM orders ORDER BY order_id');
    expect(orders).toHaveLength(2);
    expect(orders[0]).toMatchObject({ order_id: 'A100', actual_host_id: 'u_frisya' });
    expect(orders[1]).toMatchObject({ order_id: 'A101', actual_host_id: 'u_risa' });
    expect(Number(orders[1].session_id)).toBe(main.id);
  });

  it('U22: a file with two LIVE SKU lines for one order ID imports both lines', async () => {
    const file = makeXlsx([
      TEST_HEADERS,
      orderRow({ 'ID pesanan': 'MULTI1', 'ID SKU': 'S1', 'Tanggal pesanan': '10/12/2026 08:30:00', GMV: '100.000' }),
      orderRow({ 'ID pesanan': 'MULTI1', 'ID SKU': 'S2', 'Tanggal pesanan': '10/12/2026 08:30:00', GMV: '150.000' }),
    ]);
    const preview = await previewImport(file, 'multi.xlsx', 'st_furniture', T('2026-12-10', 12, 0));
    expect(preview.blocking).toBe(false);
    expect(preview.newCount).toBe(2);
    const res = await commitImport(RISA, file, 'multi.xlsx', 'st_furniture', false, T('2026-12-10', 12, 0));
    expect(res.noop).toBe(false);
    const rows = await dbQuery<{ order_id: string; sku_id: string; gmv: number }>(getPool(), 'SELECT order_id, sku_id, gmv FROM orders ORDER BY sku_id');
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.order_id)).toEqual(['MULTI1', 'MULTI1']);
    expect(rows.reduce((sum, r) => sum + Number(r.gmv), 0)).toBe(250000);
  });

  it('blocks operational imports into a finalized month', async () => {
    const pool = getPool();
    await pool.query(`INSERT INTO monthly_reports (month, status) VALUES ('2026-12', 'final')`);
    const file = makeXlsx([TEST_HEADERS, orderRow({ 'ID pesanan': 'F1', 'ID SKU': 'S1', 'Tanggal pesanan': '10/12/2026 08:30:00' })]);
    const preview = await previewImport(file, 'final.xlsx', 'st_furniture', T('2026-12-11', 12, 0));
    expect(preview.blocking).toBe(true);
    expect(preview.issues.some((i) => i.code === 'MONTH_FINAL')).toBe(true);
    await expect(commitImport(RISA, file, 'final.xlsx', 'st_furniture', false, T('2026-12-11', 12, 0))).rejects.toMatchObject({ code: 'IMPORT_INVALID' });
  });


  it('filters import history by month using the batch creation time', async () => {
    const file = makeXlsx([TEST_HEADERS, orderRow({ 'ID pesanan': 'HIST1', 'ID SKU': 'S1', 'Tanggal pesanan': '10/12/2026 08:30:00' })]);
    await commitImport(RISA, file, 'hist.xlsx', 'st_furniture', false, T('2026-12-10', 12, 0));
    const dec = await listImports(50, '2026-12');
    expect(dec.map((b) => b.filename)).toEqual(['hist.xlsx']);
    expect(await listImports(50, '2026-11')).toEqual([]);
  });

  it('mengizinkan order pending bulan final cair di bulan terbuka tanpa mengubah laporan bulan final', async () => {
    const decFile = makeXlsx([TEST_HEADERS, orderRow({
      'ID pesanan': 'LATE1', 'ID SKU': 'S1',
      'Status penyelesaian pembayaran pesanan': 'Dalam proses',
      'Total penghasilan akhir': '', 'Tanggal penyelesaian pembayaran komisi': '',
      'Komisi standar': '2.000', 'Perkiraan acuan komisi': '2.000',
    })]);
    await commitImport(RISA, decFile, 'dec.xlsx', 'st_furniture', false, T('2026-12-11', 12, 0));
    await dbExecute(getPool(), "UPDATE monthly_reports SET status = 'final' WHERE month = '2026-12'");

    const janFile = makeXlsx([TEST_HEADERS, orderRow({
      'ID pesanan': 'LATE1', 'ID SKU': 'S1',
      'Status penyelesaian pembayaran pesanan': 'Sudah dibayar',
      'Total penghasilan akhir': '2.500', 'Tanggal penyelesaian pembayaran komisi': '05/01/2027 10:00:00',
      'Komisi standar': '2.000',
    })]);
    const preview = await previewImport(janFile, 'jan.xlsx', 'st_furniture', T('2027-01-06', 12, 0));
    expect(preview.blocking).toBe(false);
    expect(preview.changedCount).toBe(1);
    const committed = await commitImport(RISA, janFile, 'jan.xlsx', 'st_furniture', false, T('2027-01-06', 12, 0));
    expect(committed.noop).toBe(false);
    const finance = (await getFinancePage('2027-01', T('2027-01-06', 12, 1))) as any;
    expect(finance.commissions.settled).toMatchObject({ live: 2500, total: 2500 });
    expect(finance.commissions.studios.find((s: any) => s.studioId === 'st_furniture').settled).toMatchObject({ live: 2500, total: 2500 });

    const badFile = makeXlsx([TEST_HEADERS, orderRow({
      'ID pesanan': 'LATE1', 'ID SKU': 'S1', GMV: '200.000',
      'Status penyelesaian pembayaran pesanan': 'Sudah dibayar',
      'Total penghasilan akhir': '2.500', 'Tanggal penyelesaian pembayaran komisi': '05/01/2027 10:00:00',
      'Komisi standar': '2.000',
    })]);
    const badPreview = await previewImport(badFile, 'bad.xlsx', 'st_furniture', T('2027-01-06', 12, 0));
    expect(badPreview.blocking).toBe(true);
    expect(badPreview.issues.some((issue) => issue.code === 'MONTH_FINAL')).toBe(true);
  });

  it('U18: paid commission with empty standard commission counts actual income once', async () => {
    const file = makeXlsx([
      TEST_HEADERS,
      orderRow({
        'ID pesanan': 'C19170',
        'ID SKU': 'S1',
        'Tanggal pesanan': '01/12/2026 08:30:00',
        'Tanggal penyelesaian pembayaran komisi': '02/12/2026 12:00:00',
        'Status penyelesaian pembayaran pesanan': 'Sudah dibayar',
        'Komisi standar': '',
        'Komisi Iklan Toko': '19.170',
        'Total penghasilan akhir': '19.170',
        GMV: '656.000',
      }),
    ]);
    await commitImport(RISA, file, 'u18.xlsx', 'st_furniture', false, T('2026-12-11', 12, 0));
    const finance = (await getFinancePage('2026-12', T('2026-12-11', 12, 1))) as { commissions: { total: number } };
    const rows = await dbQuery<{ total_income: number | null; commission_standard: number | null; commission_ads: number | null }>(
      getPool(),
      "SELECT total_income, commission_standard, commission_ads FROM orders WHERE order_id = 'C19170' AND sku_id = 'S1'",
    );
    expect(rows[0]).toMatchObject({ total_income: 19170, commission_standard: null, commission_ads: 19170 });
    expect(finance.commissions.total).toBe(19170);
  });
});
