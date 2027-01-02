import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dbExecute, getPool, resetPool } from '@/lib/db';
import { applyFinanceAction, getFinancePage } from '@/modules/finance/finance-service';
import { finalizeMonth } from '@/modules/reports/report-service';
import { insertLiveOrder, resetAndSeed, setupTestDb, T, USERS } from './helpers';

const admin = USERS.u_risa;
const now = T('2027-01-10', 12, 0);

beforeAll(setupTestDb);
beforeEach(resetAndSeed);
afterAll(resetPool);

describe('audit fix: finance database loading and asset locks', () => {
  it('allows asset disposal in a later open month while the acquisition month is final', async () => {
    await applyFinanceAction(admin, {
      action: 'asset.create',
      name: 'Meja',
      category: 'fixed',
      ownership: 'owned',
      inventoryRef: null,
      bookValue: 50000,
      isRented: false,
      acquiredAt: T('2026-12-05', 9, 0),
      note: null,
    }, now);
    await dbExecute(getPool(), "INSERT INTO monthly_reports (month, status) VALUES ('2026-12', 'final')");
    const before = (await getFinancePage('2026-12', now)) as any;
    const asset = before.assets.rows.find((row: any) => row.name === 'Meja');
    expect(asset).toBeTruthy();

    await applyFinanceAction(admin, {
      action: 'asset.correct',
      id: asset.id,
      name: 'Meja',
      category: 'fixed',
      ownership: 'owned',
      inventoryRef: null,
      bookValue: 50000,
      isRented: false,
      disposedAt: T('2027-01-15', 10, 0),
      note: null,
      reason: 'Dijual',
    }, now);

    const december = (await getFinancePage('2026-12', now)) as any;
    expect(december.assets.fixedValue).toBe(50000);
    const january = (await getFinancePage('2027-01', now)) as any;
    expect(january.assets.fixedValue).toBe(0);

    await expect(applyFinanceAction(admin, {
      action: 'asset.correct',
      id: asset.id,
      name: 'Meja',
      category: 'fixed',
      ownership: 'owned',
      inventoryRef: null,
      bookValue: 60000,
      isRented: false,
      disposedAt: T('2027-01-15', 10, 0),
      note: null,
      reason: 'Koreksi nilai',
    }, now)).rejects.toMatchObject({ code: 'MONTH_FINAL' });

    await expect(applyFinanceAction(admin, {
      action: 'asset.correct',
      id: asset.id,
      name: 'Meja',
      category: 'fixed',
      ownership: 'owned',
      inventoryRef: null,
      bookValue: 50000,
      isRented: false,
      disposedAt: T('2026-12-20', 10, 0),
      note: null,
      reason: 'Koreksi tanggal',
    }, now)).rejects.toMatchObject({ code: 'MONTH_FINAL' });
  });

  it('ignores old unrelated settled orders while keeping prior pending and opening carryover', async () => {
    await applyFinanceAction(admin, {
      action: 'commissionOpening.save',
      studioId: 'st_furniture',
      openingMonth: '2026-11',
      pending: 100000,
      available: 500000,
      transferring: 0,
      note: null,
    }, now);
    await insertLiveOrder({ orderId: 'OLD-PAID', studioId: 'st_furniture', timeMs: T('2026-10-10', 8, 0), gmv: 100000, statusClass: 'paid', totalIncome: 7000, settlementMs: T('2026-10-15', 9, 0) });
    await insertLiveOrder({ orderId: 'PRIOR-PENDING', studioId: 'st_furniture', timeMs: T('2026-11-20', 8, 0), gmv: 50000, statusClass: 'pending', totalIncome: 2000 });
    await insertLiveOrder({ orderId: 'CURRENT-PAID', studioId: 'st_furniture', timeMs: T('2026-12-05', 8, 0), gmv: 80000, statusClass: 'paid', totalIncome: 3000, settlementMs: T('2026-12-10', 9, 0) });
    await dbExecute(getPool(), 'UPDATE orders SET import_batch_id = 1');

    const pool = getPool();
    const fetchedOrderIds: string[][] = [];
    const spyDb = {
      query: async (sql: string, params?: unknown[]) => {
        const result = await (pool as any).query(sql, params);
        if (typeof sql === 'string' && sql.includes('FROM orders o LEFT JOIN studios s')) {
          fetchedOrderIds.push((result[0] as Array<{ orderId: string }>).map((row) => row.orderId));
        }
        return result;
      },
    } as any;
    const page = (await getFinancePage('2026-12', T('2026-12-20', 12, 0), spyDb)) as any;
    expect(fetchedOrderIds).toHaveLength(1);
    expect(fetchedOrderIds[0]).toEqual(expect.arrayContaining(['CURRENT-PAID', 'PRIOR-PENDING']));
    expect(fetchedOrderIds[0]).not.toContain('OLD-PAID');
    const studio = page.commissions.studios.find((s: any) => s.studioId === 'st_furniture');
    expect(studio.available).toBe(503000);
    expect(studio.pending).toBe(102000);
    expect(page.commissions.settled).toMatchObject({ total: 3000, count: 1 });
    expect(page.profit).toBe(3000);
    expect(page.orders.find((o: any) => o.orderId === 'OLD-PAID')).toBeUndefined();
    expect(page.orders.find((o: any) => o.orderId === 'PRIOR-PENDING')).toMatchObject({ carriedFromPreviousMonth: true });
    expect(page.orders.find((o: any) => o.orderId === 'CURRENT-PAID')).toMatchObject({ totalIncome: 3000 });
  });

  it('marks prior-baseline settled orders with missing total income as incomplete when viewed later', async () => {
    await applyFinanceAction(admin, {
      action: 'commissionOpening.save',
      studioId: 'st_furniture',
      openingMonth: '2026-10',
      pending: 0,
      available: 100000,
      transferring: 0,
      note: null,
    }, now);
    await insertLiveOrder({
      orderId: 'NOV-NULL-INCOME',
      studioId: 'st_furniture',
      timeMs: T('2026-11-10', 8, 0),
      gmv: 50000,
      statusClass: 'paid',
      totalIncome: null,
      commissionStandard: 2500,
      settlementMs: T('2026-11-15', 9, 0),
    });
    await dbExecute(getPool(), 'UPDATE orders SET import_batch_id = 1');

    const page = (await getFinancePage('2026-12', T('2026-12-20', 12, 0))) as any;
    const studio = page.commissions.studios.find((s: any) => s.studioId === 'st_furniture');
    expect(studio.incompleteLines).toBe(1);
    expect(page.commissions.estimated).toBe(true);
    expect(page.issues).toContain('Rincian komisi perlu dicocokkan dengan impor dan penarikan.');
  });

  it('does not block on legacy reconciliation or commission opening when finalizing in the new finance model', async () => {
    await applyFinanceAction(admin, {
      action: 'account.create',
      name: 'Usaha',
      bankName: 'Bank Uji',
      accountHint: null,
      openingMonth: '2026-12',
      openingBalance: 1000000,
    }, now);
    await applyFinanceAction(admin, {
      action: 'asset.create',
      name: 'Peralatan Uji',
      category: 'fixed',
      ownership: 'owned',
      inventoryRef: null,
      bookValue: 0,
      isRented: false,
      acquiredAt: T('2026-12-01', 9, 0),
      note: null,
    }, now);

    const page = (await getFinancePage('2026-12', T('2026-12-20', 12, 0))) as any;
    expect(page.issues).not.toContain('Mutasi bank belum dicocokkan untuk semua rekening.');
    expect(page.issues).not.toContain('Ada selisih antara saldo sistem dan mutasi bank.');
    expect(page.issues).not.toContain('Saldo awal TikTok per studio belum dikonfirmasi; komisi belum cair masih estimasi.');
    expect(page.issues).toEqual([]);

    const finalized = await finalizeMonth(USERS.u_risa, '2026-12', T('2027-01-01', 9, 0));
    expect(finalized.final.status).toBe('final');
  });
});
