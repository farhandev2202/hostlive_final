import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dbExecute, dbQuery, getPool, resetPool } from '@/lib/db';
import { applyFinanceAction, getFinancePage } from '@/modules/finance/finance-service';
import { finalizeMonth, verifyAllValid } from '@/modules/reports/report-service';
import { startSession, stopSession, submitViewers } from '@/modules/live/live-service';
import { insertLiveOrder, resetAndSeed, setupTestDb, T, USERS } from './helpers';

const admin = USERS.u_risa;
const frisya = USERS.u_frisya;

beforeAll(setupTestDb);
beforeEach(resetAndSeed);
afterAll(resetPool);

async function seedFinanceForClose(months: string[]) {
  const pool = getPool();
  await dbExecute(pool, "INSERT INTO finance_bank_accounts (id, name, bank_name, opening_month, opening_balance, created_at, updated_at) VALUES (1, 'Usaha', 'Bank Uji', '2026-12', 0, 0, 0)");
  for (const month of months) {
    await dbExecute(pool, "INSERT INTO finance_bank_reconciliations (month, account_id, statement_balance, confirmed_at, confirmed_by) VALUES (?, 1, 0, ?, 'u_risa')", [month, T(`${month}-01`, 0, 0)]);
  }
  await dbExecute(pool, "INSERT INTO finance_assets (name, category, ownership, book_value, acquired_at, updated_at, updated_by) VALUES ('Peralatan Uji', 'fixed', 'owned', 0, ?, 0, 'u_risa')", [T('2026-12-01', 0, 0)]);
  for (const studio of ['st_furniture', 'st_elektronik']) {
    await dbExecute(pool, "INSERT INTO finance_commission_openings (studio_id, opening_month, pending_amount, available_amount, transfer_amount, confirmed_at, confirmed_by) VALUES (?, '2026-12', 0, 0, 0, 0, 'u_risa')", [studio]);
  }
}

describe('finance audit fixes', () => {
  it('creates a draft monthly row on finance actions and blocks later finalization', async () => {
    await applyFinanceAction(admin, { action: 'account.create', name: 'Usaha', bankName: 'Bank Uji', accountHint: null, openingMonth: '2026-12', openingBalance: 0 }, T('2026-12-05', 9, 0));
    const rows = await dbQuery<{ status: string }>(getPool(), "SELECT status FROM monthly_reports WHERE month = '2026-12'");
    expect(rows[0]?.status).toBe('draft');
    await expect(finalizeMonth(admin, '2027-01', T('2027-02-01', 9, 0))).rejects.toMatchObject({
      code: 'PRIOR_MONTH_OPEN',
      message: expect.stringContaining('2026-12'),
    });
  });

  it('blocks finalization when an earlier month only has finance data and no monthly row', async () => {
    await dbExecute(getPool(), "INSERT INTO finance_bank_accounts (id, name, bank_name, opening_month, opening_balance, created_at, updated_at) VALUES (1, 'Usaha', 'Bank Uji', '2026-12', 0, 0, 0)");
    expect(await dbQuery(getPool(), 'SELECT month FROM monthly_reports')).toHaveLength(0);
    await expect(finalizeMonth(admin, '2027-01', T('2027-02-01', 9, 0))).rejects.toMatchObject({
      code: 'PRIOR_MONTH_OPEN',
      message: expect.stringContaining('2026-12'),
    });
  });

  it('blocks finalization when an earlier month only has a live session', async () => {
    const s = await startSession(frisya, { studioId: 'st_furniture', type: 'per_session' }, T('2026-12-10', 8, 0));
    await stopSession(frisya, s.id, T('2026-12-10', 9, 0));
    await submitViewers(frisya, s.id, 10, T('2026-12-10', 9, 0));
    expect(await dbQuery(getPool(), 'SELECT month FROM monthly_reports')).toHaveLength(0);
    await expect(finalizeMonth(admin, '2027-01', T('2027-02-01', 9, 0))).rejects.toMatchObject({
      code: 'PRIOR_MONTH_OPEN',
      message: expect.stringContaining('2026-12'),
    });
  });

  it('uses the WIB month for orders when checking earlier months', async () => {
    const now = T('2027-02-01', 9, 0);
    await insertLiveOrder({ orderId: 'JAN-EARLY', studioId: 'st_furniture', timeMs: T('2027-01-01', 0, 30), gmv: 100000 });
    await expect(finalizeMonth(admin, '2027-01', now)).rejects.toMatchObject({ code: 'FINALIZE_BLOCKED' });
    await insertLiveOrder({ orderId: 'DEC-LATE', studioId: 'st_furniture', timeMs: T('2026-12-31', 23, 30), gmv: 100000 });
    await expect(finalizeMonth(admin, '2027-01', now)).rejects.toMatchObject({
      code: 'PRIOR_MONTH_OPEN',
      message: expect.stringContaining('2026-12'),
    });
  });

  it('allows January finalization after December is finalized properly', async () => {
    const s = await startSession(frisya, { studioId: 'st_furniture', type: 'per_session' }, T('2026-12-10', 8, 0));
    await stopSession(frisya, s.id, T('2026-12-10', 9, 0));
    await submitViewers(frisya, s.id, 10, T('2026-12-10', 9, 0));
    await verifyAllValid(admin, '2026-12', T('2026-12-10', 9, 10));
    await seedFinanceForClose(['2026-12']);
    expect(await getFinancePage('2026-12', T('2027-01-01', 9, 0))).not.toHaveProperty('orders');
    const dec = await finalizeMonth(admin, '2026-12', T('2027-01-01', 9, 0));
    expect(dec.final.status).toBe('final');
    const snapshot = await dbQuery<{ snapshot_json: string | Record<string, unknown> }>(getPool(), "SELECT snapshot_json FROM finance_close_versions WHERE month = '2026-12' ORDER BY version DESC LIMIT 1");
    const raw = snapshot[0].snapshot_json;
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    expect(parsed).not.toHaveProperty('orders');
    await dbExecute(getPool(), "INSERT INTO finance_bank_reconciliations (month, account_id, statement_balance, confirmed_at, confirmed_by) VALUES ('2027-01', 1, 0, ?, 'u_risa')", [T('2027-01-31', 23, 0)]);
    const jan = await finalizeMonth(admin, '2027-01', T('2027-02-01', 9, 0));
    expect(jan.final.status).toBe('final');
  });

  it('rejects withdrawal received/failed dates before requested date or after now', async () => {
    const now = T('2027-01-02', 12, 0);
    const account = await applyFinanceAction(admin, { action: 'account.create', name: 'Usaha', bankName: 'Bank Uji', accountHint: null, openingMonth: '2026-12', openingBalance: 0 }, now);
    const accountId = Number(account.id);
    const withdrawal = await applyFinanceAction(admin, { action: 'withdrawal.create', reference: 'WD-DATE', studioId: 'st_elektronik', accountId, gross: 100000, fee: 0, requestedAt: T('2026-12-20', 10, 0), note: null }, now);
    const id = Number(withdrawal.id);
    await expect(applyFinanceAction(admin, { action: 'withdrawal.status', id, status: 'received', receivedAt: T('2026-12-15', 10, 0), note: null }, now)).rejects.toMatchObject({ code: 'INVALID_RECEIVED_DATE' });
    await expect(applyFinanceAction(admin, { action: 'withdrawal.status', id, status: 'received', receivedAt: T('2027-01-03', 10, 0), note: null }, now)).rejects.toMatchObject({ code: 'INVALID_RECEIVED_DATE' });
    await expect(applyFinanceAction(admin, { action: 'withdrawal.status', id, status: 'failed', receivedAt: null, failedAt: T('2026-12-15', 10, 0), note: null }, now)).rejects.toMatchObject({ code: 'INVALID_FAILED_DATE' });
    await applyFinanceAction(admin, { action: 'withdrawal.status', id, status: 'received', receivedAt: T('2026-12-21', 10, 0), note: null }, now);
    const rows = await dbQuery<{ status: string }>(getPool(), 'SELECT status FROM finance_withdrawals WHERE id = ?', [id]);
    expect(rows[0]?.status).toBe('received');
  });

  it('includes bank movements, reconciliations and commission openings in lastUpdatedAt', async () => {
    const base = T('2026-12-01', 0, 0);
    const account = await applyFinanceAction(admin, { action: 'account.create', name: 'Usaha', bankName: 'Bank Uji', accountHint: null, openingMonth: '2026-12', openingBalance: 0 }, base);
    const accountId = Number(account.id);
    const movedAt = T('2026-12-20', 9, 0);
    await applyFinanceAction(admin, { action: 'movement.create', kind: 'capital_in', fromAccountId: null, toAccountId: accountId, amount: 1000, occurredAt: movedAt, note: 'modal' }, base);
    expect((await getFinancePage('2026-12', base)).lastUpdatedAt).toBe(movedAt);
    const reconAt = T('2026-12-21', 9, 0);
    await applyFinanceAction(admin, { action: 'reconciliation.save', month: '2026-12', accountId, statementBalance: 0 }, reconAt);
    expect((await getFinancePage('2026-12', base)).lastUpdatedAt).toBe(reconAt);
    const openAt = T('2026-12-22', 9, 0);
    await applyFinanceAction(admin, { action: 'commissionOpening.save', studioId: 'st_furniture', openingMonth: '2026-12', pending: 0, available: 0, transferring: 0, note: null }, openAt);
    expect((await getFinancePage('2026-12', base)).lastUpdatedAt).toBe(openAt);
  });
});
