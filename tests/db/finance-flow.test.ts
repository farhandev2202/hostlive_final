import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dbExecute, getPool, resetPool } from '@/lib/db';
import { applyFinanceAction, getFinancePage } from '@/modules/finance/finance-service';
import { resetAndSeed, setupTestDb, T, USERS } from './helpers';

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
    const december = await getFinancePage('2026-12', now);
    expect(december.bank).toMatchObject({ opening: 750000, received: 2450000, expenses: 2100000, end: 1100000 });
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

    await dbExecute(getPool(), "INSERT INTO monthly_reports (month, status) VALUES ('2026-12', 'final')");
    await expect(applyFinanceAction(admin, { action: 'expense.create', paidAt: T('2026-12-11', 9, 0), category: 'Air', studioId: null, accountId, amount: 10000, note: null }, now)).rejects.toMatchObject({ code: 'MONTH_FINAL' });
    await expect(applyFinanceAction(admin, { action: 'expense.correct', id: Number(expense.id), paidAt: T('2026-12-12', 9, 0), category: 'Listrik', studioId: null, accountId, amount: 30000, note: null, reason: 'koreksi' }, now)).rejects.toMatchObject({ code: 'MONTH_FINAL' });
  });
});
