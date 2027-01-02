import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dbQuery, getPool, resetPool } from '@/lib/db';
import { startSession, stopSession, submitViewers } from '@/modules/live/live-service';
import { commitImport } from '@/modules/imports/import-service';
import { makeXlsx, orderRow, TEST_HEADERS } from '../helpers/make-xlsx';
import { resetAndSeed, setupTestDb, T, USERS } from './helpers';

const { u_frisya: FRISYA, u_risa: RISA } = USERS;

async function doneSession(host: typeof FRISYA, startMs: number, endMs: number) {
  const session = await startSession(host, { studioId: 'st_furniture', type: 'fulltime' }, startMs);
  await stopSession(host, session.id, endMs);
  await submitViewers(host, session.id, 5, endMs);
  return session;
}

beforeAll(setupTestDb);
beforeEach(resetAndSeed);
afterAll(resetPool);

describe('audit fix: import transaction scope and attribution', () => {
  it('still serializes an import against a finalization committing during analysis', async () => {
    const month = '2027-08';
    const conn = await getPool().getConnection();
    await conn.beginTransaction();
    await conn.query(`INSERT INTO monthly_reports (month, status) VALUES (?, 'final')`, [month]);
    const file = makeXlsx([TEST_HEADERS, orderRow({
      'ID pesanan': 'RACE-DB',
      'ID SKU': 'S1',
      'Tanggal pesanan': '10/08/2027 08:30:00',
      'Tanggal penyelesaian pembayaran komisi': '17/08/2027 10:00:00',
    })]);
    const pending = commitImport(RISA, file, 'race-db.xlsx', 'st_furniture', false, T('2027-08-11', 12, 0));
    await new Promise((resolve) => setTimeout(resolve, 250));
    await conn.commit();
    conn.release();
    await expect(pending).rejects.toMatchObject({ code: expect.stringMatching(/MONTH_FINAL|IMPORT_INVALID/) });
    const orders = await dbQuery<{ c: number }>(getPool(), `SELECT COUNT(*) AS c FROM orders WHERE order_id = 'RACE-DB'`);
    expect(Number(orders[0].c)).toBe(0);
    const batches = await dbQuery<{ c: number }>(getPool(), `SELECT COUNT(*) AS c FROM import_batches WHERE filename = 'race-db.xlsx'`);
    expect(Number(batches[0].c)).toBe(0);
  });

  it('re-attributes touched LIVE rows across multiple separated sessions', async () => {
    const may = await doneSession(FRISYA, T('2027-05-10', 8, 0), T('2027-05-10', 9, 0));
    const july = await doneSession(FRISYA, T('2027-07-10', 8, 0), T('2027-07-10', 9, 0));
    const file = makeXlsx([
      TEST_HEADERS,
      orderRow({
        'ID pesanan': 'MULTI-MAY',
        'ID SKU': 'S1',
        'Tanggal pesanan': '10/05/2027 08:30:00',
        'Tanggal penyelesaian pembayaran komisi': '17/05/2027 10:00:00',
      }),
      orderRow({
        'ID pesanan': 'MULTI-JUL',
        'ID SKU': 'S1',
        'Tanggal pesanan': '10/07/2027 08:30:00',
        'Tanggal penyelesaian pembayaran komisi': '17/07/2027 10:00:00',
      }),
    ]);
    const result = await commitImport(RISA, file, 'multi-range.xlsx', 'st_furniture', false, T('2027-07-11', 12, 0));
    expect(result.summary.newCount).toBe(2);
    const rows = await dbQuery<{ order_id: string; session_id: number; actual_host_id: string }>(
      getPool(),
      `SELECT order_id, session_id, actual_host_id FROM orders WHERE order_id IN ('MULTI-MAY', 'MULTI-JUL') ORDER BY order_id`,
    );
    expect(rows.map((row) => ({ order_id: row.order_id, session_id: Number(row.session_id), actual_host_id: row.actual_host_id }))).toEqual([
      { order_id: 'MULTI-JUL', session_id: july.id, actual_host_id: FRISYA.id },
      { order_id: 'MULTI-MAY', session_id: may.id, actual_host_id: FRISYA.id },
    ]);
  });
});
