import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dbExecute, getPool, resetPool } from '@/lib/db';
import { applyFinanceAction, getFinancePage, saveWithdrawalProof, getWithdrawalProof } from '@/modules/finance/finance-service';
import { resetAndSeed, setupTestDb, T, USERS, insertLiveOrder } from './helpers';

beforeAll(setupTestDb);
beforeEach(resetAndSeed);
afterAll(resetPool);

const admin = USERS.u_risa;
const now = T('2027-01-02', 12, 0);

describe('keuangan basis kas', () => {
  it('meneruskan saldo rekening dan membedakan pengajuan dari penerimaan', async () => {
    const account = await applyFinanceAction(admin, { action: 'account.create', name: 'Usaha', bankName: 'Bank Uji', accountHint: null, openingMonth: '2026-12', openingBalance: 750000 }, now);
    const accountId = Number(account.id);
    const withdrawal = await applyFinanceAction(admin, { action: 'withdrawal.create', reference: 'WD-001', studioId: 'st_elektronik', accountId, gross: 2500000, fee: 50000, requestedAt: T('2026-12-20', 10, 0), note: null }, now);
    const pending = await getFinancePage('2026-12', now);
    expect(pending.bank.end).toBe(750000);
    expect(pending.bank.received).toBe(0);
    await applyFinanceAction(admin, { action: 'withdrawal.status', id: Number(withdrawal.id), status: 'received', receivedAt: T('2026-12-21', 10, 0), note: null }, now);
    await applyFinanceAction(admin, { action: 'expense.create', paidAt: T('2026-12-22', 11, 0), category: 'Sewa', studioId: null, accountId, amount: 2100000, note: null }, now);
    await insertLiveOrder({ orderId: 'INC-1', studioId: 'st_elektronik', timeMs: T('2026-12-10', 8, 0), gmv: 1000000, statusClass: 'paid', totalIncome: 2500000, settlementMs: T('2026-12-15', 9, 0) });
    await dbExecute(getPool(), 'UPDATE orders SET import_batch_id = 1');
    const december = await getFinancePage('2026-12', now);
    expect(december.bank).toMatchObject({ opening: 750000, received: 2450000, fees: 50000, expenses: 2100000, end: 1100000 });
    expect(december.profit).toBe(350000);
    const january = await getFinancePage('2027-01', now);
    expect(january.bank).toMatchObject({ opening: 1100000, received: 0, expenses: 0, end: 1100000 });
    expect(january.profit).toBe(0);
    await applyFinanceAction(admin, { action: 'reconciliation.save', month: '2026-12', accountId, statementBalance: 1100000 }, now);
    expect((await getFinancePage('2026-12', now)).bank.accounts[0].difference).toBe(0);
  });

  it('mencatat mutasi/aset dan menolak perubahan pada bulan final', async () => {
    const account = await applyFinanceAction(admin, { action: 'account.create', name: 'Usaha', bankName: 'Bank Uji', accountHint: null, openingMonth: '2026-12', openingBalance: 0 }, now);
    const accountId = Number(account.id);
    await applyFinanceAction(admin, { action: 'movement.create', kind: 'capital_in', fromAccountId: null, toAccountId: accountId, amount: 100000, occurredAt: T('2026-12-05', 9, 0), note: 'modal' }, now);
    await applyFinanceAction(admin, { action: 'asset.create', name: 'Meja', category: 'fixed', ownership: 'owned', inventoryRef: null, bookValue: 50000, isRented: false, acquiredAt: T('2026-12-01', 9, 0), note: null }, now);
    await applyFinanceAction(admin, { action: 'commissionOpening.save', studioId: 'st_furniture', openingMonth: '2026-12', pending: 0, available: 0, transferring: 0, note: null }, now);
    const expense = await applyFinanceAction(admin, { action: 'expense.create', paidAt: T('2026-12-10', 9, 0), category: 'Listrik', studioId: null, accountId, amount: 25000, note: null }, now);
    const page = await getFinancePage('2026-12', now);
    expect(page.bank.end).toBe(75000);
    expect(page.assets.fixedValue).toBe(50000);

    await dbExecute(getPool(), "INSERT INTO monthly_reports (month, status) VALUES ('2026-12', 'final') ON DUPLICATE KEY UPDATE status = 'final'");
    await expect(applyFinanceAction(admin, { action: 'expense.create', paidAt: T('2026-12-11', 9, 0), category: 'Air', studioId: null, accountId, amount: 10000, note: null }, now)).rejects.toMatchObject({ code: 'MONTH_FINAL' });
    await expect(applyFinanceAction(admin, { action: 'expense.correct', id: Number(expense.id), paidAt: T('2026-12-12', 9, 0), category: 'Listrik', studioId: null, accountId, amount: 30000, note: null, reason: 'koreksi' }, now)).rejects.toMatchObject({ code: 'MONTH_FINAL' });
  });

  it('does not subtract withdrawals received before the confirmed opening month', async () => {
    const account = await applyFinanceAction(admin, { action: 'account.create', name: 'Usaha', bankName: 'Bank Uji', accountHint: null, openingMonth: '2026-11', openingBalance: 0 }, now);
    const accountId = Number(account.id);
    const withdrawal = await applyFinanceAction(admin, { action: 'withdrawal.create', reference: 'WD-PRIOR', studioId: 'st_elektronik', accountId, gross: 300000, fee: 0, requestedAt: T('2026-12-20', 10, 0), note: null }, now);
    await applyFinanceAction(admin, { action: 'withdrawal.status', id: Number(withdrawal.id), status: 'received', receivedAt: T('2026-12-21', 10, 0), note: null }, now);
    await applyFinanceAction(admin, { action: 'commissionOpening.save', studioId: 'st_elektronik', openingMonth: '2027-01', pending: 0, available: 1000000, transferring: 0, note: null }, now);
    const page = (await getFinancePage('2027-01', now)) as { commissions: { studios: Array<{ studioId: string; available: number }> } };
    expect(page.commissions.studios.find((s) => s.studioId === 'st_elektronik')?.available).toBe(1000000);
  });

  it('moves a pre-opening pending order that settles in the month from pending to paid', async () => {
    await insertLiveOrder({ orderId: 'PRE-1', studioId: 'st_elektronik', timeMs: T('2026-12-28', 8, 0), gmv: 100000, statusClass: 'paid', totalIncome: 20000, settlementMs: T('2027-01-05', 9, 0) });
    await dbExecute(getPool(), 'UPDATE orders SET import_batch_id = 1');
    await applyFinanceAction(admin, { action: 'commissionOpening.save', studioId: 'st_elektronik', openingMonth: '2027-01', pending: 50000, available: 100000, transferring: 0, note: null }, now);
    const page = (await getFinancePage('2027-01', now)) as { commissions: { studios: Array<{ studioId: string; pending: number; available: number }> } };
    const studio = page.commissions.studios.find((s) => s.studioId === 'st_elektronik');
    expect(studio).toMatchObject({ pending: 30000, available: 120000 });
  });

  it('merinci komisi cair dan belum cair per studio serta jenis konten lintas bulan', async () => {
    await insertLiveOrder({ orderId: 'LIVE-E', studioId: 'st_elektronik', timeMs: T('2026-11-20', 8, 0), gmv: 100000, contentType: 'LIVE', statusClass: 'paid', totalIncome: 10000, settlementMs: T('2026-12-05', 9, 0) });
    await insertLiveOrder({ orderId: 'VIDEO-E', studioId: 'st_elektronik', timeMs: T('2026-12-02', 8, 0), gmv: 50000, contentType: 'Video', statusClass: 'paid', totalIncome: 4000, settlementMs: T('2026-12-06', 9, 0) });
    await insertLiveOrder({ orderId: 'SHOW-E', studioId: 'st_elektronik', timeMs: T('2026-12-03', 8, 0), gmv: 40000, contentType: 'Showcase', statusClass: 'paid', totalIncome: 3000, settlementMs: T('2026-12-07', 9, 0) });
    await insertLiveOrder({ orderId: 'LIVE-F', studioId: 'st_furniture', timeMs: T('2026-12-04', 8, 0), gmv: 60000, contentType: 'LIVE', statusClass: 'paid', totalIncome: 5000, settlementMs: T('2026-12-08', 9, 0) });
    await insertLiveOrder({ orderId: 'PENDING-E', studioId: 'st_elektronik', timeMs: T('2026-09-10', 8, 0), gmv: 30000, contentType: 'Video', statusClass: 'pending', commissionStandard: 1000 });
    await insertLiveOrder({ orderId: 'PENDING-F', studioId: 'st_furniture', timeMs: T('2026-12-12', 8, 0), gmv: 20000, contentType: 'Showcase', statusClass: 'pending', commissionStandard: 1500 });
    await dbExecute(getPool(), 'UPDATE orders SET import_batch_id = 1');

    const page = (await getFinancePage('2026-12', T('2026-12-20', 12, 0))) as any;
    expect(page.commissions.settled).toMatchObject({ live: 15000, video: 4000, showcase: 3000, total: 22000, count: 4 });
    expect(page.profit).toBe(22000);
    const elektronik = page.commissions.studios.find((s: any) => s.studioId === 'st_elektronik');
    const furniture = page.commissions.studios.find((s: any) => s.studioId === 'st_furniture');
    expect(elektronik.settled).toMatchObject({ live: 10000, video: 4000, showcase: 3000, total: 17000 });
    expect(elektronik.pendingBreakdown).toMatchObject({ live: 0, video: 1000, showcase: 0, total: 1000 });
    expect(elektronik.available).toBe(17000);
    expect(furniture.settled).toMatchObject({ live: 5000, video: 0, showcase: 0, total: 5000 });
    expect(furniture.pendingBreakdown).toMatchObject({ live: 0, video: 0, showcase: 1500, total: 1500 });
    expect(page.commissions.settledByOrigin).toEqual(expect.arrayContaining([
      expect.objectContaining({ month: '2026-11', studioId: 'st_elektronik', live: 10000, total: 10000 }),
    ]));
    expect(page.commissions.pendingAging).toEqual(expect.arrayContaining([
      expect.objectContaining({ month: '2026-09', studioId: 'st_elektronik', ageMonths: 3, video: 1000, total: 1000 }),
      expect.objectContaining({ month: '2026-12', studioId: 'st_furniture', ageMonths: 0, showcase: 1500, total: 1500 }),
    ]));
  });

  it('menghitung laba dari settlement dikurangi biaya penarikan dan operasional, serta memasukkan saldo TikTok ke aset', async () => {
    const account = await applyFinanceAction(admin, { action: 'account.create', name: 'Usaha', bankName: 'Bank Uji', accountHint: null, openingMonth: '2026-12', openingBalance: 1000000 }, now);
    const accountId = Number(account.id);
    await insertLiveOrder({ orderId: 'SETTLE-1', studioId: 'st_elektronik', timeMs: T('2026-11-25', 8, 0), gmv: 100000, statusClass: 'paid', totalIncome: 100000, settlementMs: T('2026-12-10', 9, 0) });
    await dbExecute(getPool(), 'UPDATE orders SET import_batch_id = 1');
    const withdrawal = await applyFinanceAction(admin, { action: 'withdrawal.create', reference: 'WD-ASSET', studioId: 'st_elektronik', accountId, gross: 100000, fee: 2000, requestedAt: T('2026-12-20', 10, 0), note: null }, now);
    await applyFinanceAction(admin, { action: 'withdrawal.status', id: Number(withdrawal.id), status: 'received', receivedAt: T('2026-12-21', 10, 0), note: null }, now);
    await applyFinanceAction(admin, { action: 'expense.create', paidAt: T('2026-12-22', 11, 0), category: 'Listrik', studioId: null, accountId, amount: 30000, note: null }, now);
    await applyFinanceAction(admin, { action: 'asset.create', name: 'Meja', category: 'fixed', ownership: 'owned', inventoryRef: null, bookValue: 200000, isRented: false, acquiredAt: T('2026-12-05', 9, 0), note: null }, now);
    await applyFinanceAction(admin, { action: 'movement.create', kind: 'asset_purchase', fromAccountId: accountId, toAccountId: null, amount: 200000, occurredAt: T('2026-12-05', 9, 0), note: 'Beli meja' }, now);

    const page = (await getFinancePage('2026-12', now)) as any;
    expect(page.profit).toBe(68000);
    expect(page.bank).toMatchObject({ opening: 1000000, received: 98000, fees: 2000, expenses: 30000, end: 868000 });
    expect(page.commissions.studios.find((s: any) => s.studioId === 'st_elektronik')).toMatchObject({ available: 0, transferring: 0, pending: 0, total: 0 });
    expect(page.assets).toMatchObject({ tiktokAvailable: 0, tiktokTransferring: 0, pendingCommission: 0, fixedValue: 200000, withoutCommission: 1068000, estimatedTotal: 1068000 });
  });

  it('mengembalikan saldo tersedia saat penarikan gagal dan mengunci bulan saldo awal TikTok', async () => {
    await applyFinanceAction(admin, { action: 'commissionOpening.save', studioId: 'st_elektronik', openingMonth: '2026-12', pending: 0, available: 1000000, transferring: 0, note: null }, now);
    await expect(applyFinanceAction(admin, { action: 'commissionOpening.save', studioId: 'st_elektronik', openingMonth: '2027-01', pending: 0, available: 0, transferring: 0, note: null }, now)).rejects.toMatchObject({ code: 'COMMISSION_OPENING_LOCKED' });
    const account = await applyFinanceAction(admin, { action: 'account.create', name: 'Usaha', bankName: 'Bank Uji', accountHint: null, openingMonth: '2026-12', openingBalance: 0 }, now);
    const withdrawal = await applyFinanceAction(admin, { action: 'withdrawal.create', reference: 'WD-FAIL', studioId: 'st_elektronik', accountId: Number(account.id), gross: 300000, fee: 0, requestedAt: T('2026-12-10', 10, 0), note: null }, now);
    let studio = ((await getFinancePage('2026-12', now)) as any).commissions.studios.find((s: any) => s.studioId === 'st_elektronik');
    expect(studio).toMatchObject({ available: 700000, transferring: 300000, total: 1000000 });
    await expect(applyFinanceAction(admin, { action: 'withdrawal.status', id: Number(withdrawal.id), status: 'failed', receivedAt: null, note: null }, now)).rejects.toMatchObject({ code: 'FAILED_DATE_REQUIRED' });
    await applyFinanceAction(admin, { action: 'withdrawal.status', id: Number(withdrawal.id), status: 'failed', receivedAt: null, failedAt: T('2026-12-15', 10, 0), note: null }, now);
    studio = ((await getFinancePage('2026-12', now)) as any).commissions.studios.find((s: any) => s.studioId === 'st_elektronik');
    expect(studio).toMatchObject({ available: 1000000, transferring: 0, total: 1000000 });
  });

  it('menyusun laba rugi: pendapatan per studio, pending info, dan biaya per kategori', async () => {
    const account = await applyFinanceAction(admin, { action: 'account.create', name: 'Usaha', bankName: 'Bank Uji', accountHint: null, openingMonth: '2026-12', openingBalance: 0 }, now);
    const accountId = Number(account.id);
    await insertLiveOrder({ orderId: 'LIVE-E', studioId: 'st_elektronik', timeMs: T('2026-12-02', 8, 0), gmv: 100000, statusClass: 'paid', totalIncome: 10000, settlementMs: T('2026-12-05', 9, 0) });
    await insertLiveOrder({ orderId: 'LIVE-F', studioId: 'st_furniture', timeMs: T('2026-12-03', 8, 0), gmv: 50000, statusClass: 'paid', totalIncome: 5000, settlementMs: T('2026-12-06', 9, 0) });
    await insertLiveOrder({ orderId: 'PEND-E', studioId: 'st_elektronik', timeMs: T('2026-12-04', 8, 0), gmv: 30000, statusClass: 'pending', commissionStandard: 2000 });
    await dbExecute(getPool(), 'UPDATE orders SET import_batch_id = 1');
    const withdrawal = await applyFinanceAction(admin, { action: 'withdrawal.create', studioId: 'st_elektronik', accountId, gross: 1000, fee: 150, requestedAt: T('2026-12-10', 10, 0), note: null }, now);
    await applyFinanceAction(admin, { action: 'withdrawal.status', id: Number(withdrawal.id), status: 'received', receivedAt: T('2026-12-11', 10, 0), note: null }, now);
    for (const [category, amount] of [['Uang Makan', 1000], ['Perlengkapan', 200], ['Operasional', 300], ['Iklan', 400]] as const) {
      await applyFinanceAction(admin, { action: 'expense.create', paidAt: T('2026-12-12', 10, 0), category, studioId: null, accountId, amount, note: null }, now);
    }
    const page = (await getFinancePage('2026-12', now)) as any;
    expect(page.profitLoss.revenue.total).toBe(15000);
    expect(page.profitLoss.revenue.studios).toEqual(expect.arrayContaining([
      expect.objectContaining({ studioId: 'st_elektronik', amount: 10000 }),
      expect.objectContaining({ studioId: 'st_furniture', amount: 5000 }),
    ]));
    expect(page.profitLoss.pending.total).toBe(2000);
    expect(page.profitLoss.expenses.rows.map((r: any) => [r.key, r.amount])).toEqual([
      ['uang_makan', 1000], ['perlengkapan', 200], ['operasional', 300], ['penarikan', 150], ['iklan', 400],
    ]);
    expect(page.profitLoss.expenses.total).toBe(2050);
    expect(page.profitLoss.netProfit).toBe(12950);
    expect(page.withdrawals[0].reference).toMatch(/^WD-/);
  });

  it('menyusun buku kas per rekening dan gabungan, serta menyimpan bukti screenshot pencairan', async () => {
    const a = await applyFinanceAction(admin, { action: 'account.create', name: 'Utama', bankName: 'Bank Uji', accountHint: null, openingMonth: '2026-12', openingBalance: 1000000 }, now);
    const b = await applyFinanceAction(admin, { action: 'account.create', name: 'Cadangan', bankName: 'Bank Uji', accountHint: null, openingMonth: '2026-12', openingBalance: 0 }, now);
    const accountA = Number(a.id);
    const accountB = Number(b.id);
    const withdrawal = await applyFinanceAction(admin, { action: 'withdrawal.create', studioId: 'st_elektronik', accountId: accountA, gross: 200000, fee: 5000, requestedAt: T('2026-12-10', 10, 0), note: null }, now);
    await applyFinanceAction(admin, { action: 'withdrawal.status', id: Number(withdrawal.id), status: 'received', receivedAt: T('2026-12-11', 10, 0), note: null }, now);
    await saveWithdrawalProof(admin, Number(withdrawal.id), Buffer.from([137, 80, 78, 71]), 'image/png', now);
    await applyFinanceAction(admin, { action: 'expense.create', paidAt: T('2026-12-12', 10, 0), category: 'Operasional', studioId: null, accountId: accountA, amount: 50000, note: null }, now);
    await applyFinanceAction(admin, { action: 'movement.create', kind: 'capital_in', fromAccountId: null, toAccountId: accountA, amount: 100000, occurredAt: T('2026-12-05', 9, 0), note: 'Modal' }, now);
    await applyFinanceAction(admin, { action: 'movement.create', kind: 'transfer', fromAccountId: accountA, toAccountId: accountB, amount: 25000, occurredAt: T('2026-12-15', 9, 0), note: 'Pindah dana' }, now);

    const page = (await getFinancePage('2026-12', now)) as any;
    expect(page.withdrawals[0].hasProof).toBe(true);
    expect(await getWithdrawalProof(Number(withdrawal.id))).toEqual({ mime: 'image/png', data: Buffer.from([137, 80, 78, 71]) });
    expect(page.cashBook.combined).toMatchObject({ opening: 1000000, totalIn: 295000, totalOut: 50000, closing: 1245000 });
    const utama = page.cashBook.accounts.find((x: any) => x.accountId === accountA);
    const cadangan = page.cashBook.accounts.find((x: any) => x.accountId === accountB);
    expect(utama).toMatchObject({ opening: 1000000, totalIn: 295000, totalOut: 75000, closing: 1220000 });
    expect(cadangan).toMatchObject({ opening: 0, totalIn: 25000, totalOut: 0, closing: 25000 });
    expect(utama.entries.some((e: any) => e.kind === 'transfer_out')).toBe(true);
    expect(cadangan.entries.some((e: any) => e.kind === 'transfer_in')).toBe(true);
    expect(page.cashBook.combined.entries.some((e: any) => e.transfer)).toBe(false);
  });
});
