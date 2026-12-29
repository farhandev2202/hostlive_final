import type { Pool, PoolConnection } from 'mysql2/promise';
import { badRequest, conflict, dbExecute, dbQuery, getPool, notFound, withTransaction } from '@/lib/db';
import { wibParts, wibToEpoch } from '@/lib/time';
import { writeAudit } from '@/modules/live/live-service';
import type { SessionUser } from '@/lib/auth';
import { z } from 'zod';

type Row = Record<string, any>;

export function financeRange(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw badRequest('INVALID_MONTH', 'Periode bulan tidak valid.');
  const [year, number] = month.split('-').map(Number);
  const next = number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, '0')}`;
  return { start: wibToEpoch(`${month}-01`, 0), end: wibToEpoch(`${next}-01`, 0), next };
}

function money(value: unknown) { return Number(value ?? 0); }
function monthOf(ms: number) { return wibParts(ms).monthStr; }

function mapFinanceOrder(o: Row, rangeStart: number): Row {
  return {
    ...o,
    source: 'excel' as const,
    carriedFromPreviousMonth: o.statusClass === 'pending' && Number(o.orderTimeMs) < rangeStart,
    estCommission: o.estCommission === null ? null : money(o.estCommission),
    estCommissionStandard: o.estCommissionStandard === null ? null : money(o.estCommissionStandard),
    estCommissionAds: o.estCommissionAds === null ? null : money(o.estCommissionAds),
    estBonus: o.estBonus === null ? null : money(o.estBonus),
    commissionStandard: o.commissionStandard === null ? null : money(o.commissionStandard),
    commissionAds: o.commissionAds === null ? null : money(o.commissionAds),
    totalIncome: o.totalIncome === null ? null : money(o.totalIncome),
    gmv: money(o.gmv),
    orderTimeMs: Number(o.orderTimeMs),
    settlementTimeMs: o.settlementTimeMs === null ? null : Number(o.settlementTimeMs),
  };
}

const FINANCE_ORDER_SELECT = `SELECT o.order_id AS orderId, o.sku_id AS skuId, o.studio_id AS studioId, s.name AS studioName,
      o.product_name AS productName, o.content_type AS contentType, o.status_class AS statusClass,
      o.est_commission AS estCommission, o.est_commission_standard AS estCommissionStandard, o.est_commission_ads AS estCommissionAds, o.est_bonus AS estBonus, o.commission_standard AS commissionStandard, o.commission_ads AS commissionAds, o.total_income AS totalIncome, o.gmv,
      o.order_time_ms AS orderTimeMs, o.settlement_time_ms AS settlementTimeMs, o.import_batch_id AS importBatchId, o.updated_at AS updatedAt
      FROM orders o LEFT JOIN studios s ON s.id = o.studio_id`;

export type FinanceOrderFilter = { studioId?: string | null; statusClass?: string | null; q?: string; page?: number; pageSize?: number };

export async function getFinanceOrders(month: string, filter: FinanceOrderFilter = {}, now = Date.now()) {
  const range = financeRange(month);
  const page = Math.max(1, filter.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 25));
  const studioId = filter.studioId || null;
  const statusClass = filter.statusClass || null;
  const q = (filter.q ?? '').trim().toLowerCase().slice(0, 120);
  const pool = getPool();

  const finalRows = await dbQuery<Row>(pool, 'SELECT status FROM monthly_reports WHERE month = ? LIMIT 1', [month]);
  if (finalRows[0]?.status === 'final') {
    const versions = await dbQuery<Row>(pool, 'SELECT snapshot_json FROM finance_close_versions WHERE month = ? ORDER BY version DESC LIMIT 1', [month]);
    if (versions[0]) {
      const snapshot = typeof versions[0].snapshot_json === 'string' ? JSON.parse(versions[0].snapshot_json) : versions[0].snapshot_json;
      const all: Row[] = Array.isArray(snapshot.orders) ? snapshot.orders : [];
      const matching = all.filter((o) =>
        (!studioId || o.studioId === studioId) &&
        (!statusClass || o.statusClass === statusClass) &&
        (!q || `${o.orderId} ${o.skuId} ${o.productName}`.toLowerCase().includes(q)),
      );
      return { orders: matching.slice((page - 1) * pageSize, page * pageSize), orderPage: page, orderPages: Math.max(1, Math.ceil(matching.length / pageSize)), orderTotal: matching.length };
    }
  }

  const where: string[] = [
    'o.order_time_ms < ?',
    'o.import_batch_id IS NOT NULL',
    `((o.status_class = 'paid' AND o.settlement_time_ms IS NOT NULL AND o.settlement_time_ms >= ? AND o.settlement_time_ms < ?)
      OR o.status_class = 'pending'
      OR (o.status_class IN ('review','tms') AND o.order_time_ms >= ?))`,
  ];
  const params: unknown[] = [range.end, range.start, range.end, range.start];
  if (studioId) { where.push('o.studio_id = ?'); params.push(studioId); }
  if (statusClass) { where.push('o.status_class = ?'); params.push(statusClass); }
  if (q) {
    const like = `%${q.replace(/[%_]/g, '\\$&')}%`;
    where.push('(LOWER(o.order_id) LIKE ? OR LOWER(o.sku_id) LIKE ? OR LOWER(o.product_name) LIKE ?)');
    params.push(like, like, like);
  }
  const whereSql = where.join(' AND ');
  const countRows = await dbQuery<Row>(pool, `SELECT COUNT(*) AS cnt FROM orders o WHERE ${whereSql}`, params);
  const orderTotal = Number(countRows[0]?.cnt ?? 0);
  const rows = await dbQuery<Row>(
    pool,
    `${FINANCE_ORDER_SELECT} WHERE ${whereSql} ORDER BY o.order_time_ms DESC, o.order_id DESC, o.sku_id DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize],
  );
  return {
    orders: rows.map((o) => mapFinanceOrder(o, range.start)),
    orderPage: page,
    orderPages: Math.max(1, Math.ceil(orderTotal / pageSize)),
    orderTotal,
  };
}

export async function assertMonthOpen(conn: PoolConnection, month: string) {
  financeRange(month);
  const rows = await dbQuery<Row>(conn, 'SELECT status FROM monthly_reports WHERE month = ? FOR UPDATE', [month]);
  if (rows[0]?.status === 'final') throw conflict('MONTH_FINAL', `Bulan ${month} sudah final. Buka kembali periode sebelum mengubah data.`);
}

function movementForAccount(row: Row, accountId: number) {
  const amount = money(row.amount);
  if (row.kind === 'transfer') return (Number(row.to_account_id) === accountId ? amount : 0) - (Number(row.from_account_id) === accountId ? amount : 0);
  if (['capital_in', 'other_in'].includes(row.kind)) return Number(row.to_account_id) === accountId ? amount : 0;
  return Number(row.from_account_id) === accountId ? -amount : 0;
}

export async function getFinancePage(month: string, now: number, db: Pool | PoolConnection = getPool(), useSnapshot = true) {
  const range = financeRange(month);
  if (useSnapshot) {
    const finalRows = await dbQuery<Row>(db, "SELECT status FROM monthly_reports WHERE month = ? LIMIT 1", [month]);
    if (finalRows[0]?.status === 'final') {
      const versions = await dbQuery<Row>(db, 'SELECT snapshot_json FROM finance_close_versions WHERE month = ? ORDER BY version DESC LIMIT 1', [month]);
      if (versions[0]) return typeof versions[0].snapshot_json === 'string' ? JSON.parse(versions[0].snapshot_json) : versions[0].snapshot_json;
    }
  }
  const pool = db;
  const [accounts, withdrawals, expenses, assets, movements, reconciliations, openings, orders, reportRows, updateRows, studios] = await Promise.all([
    dbQuery<Row>(pool, 'SELECT * FROM finance_bank_accounts ORDER BY name'),
    dbQuery<Row>(pool, 'SELECT w.*, s.name AS studioName, a.name AS accountName FROM finance_withdrawals w JOIN studios s ON s.id = w.studio_id JOIN finance_bank_accounts a ON a.id = w.account_id ORDER BY w.requested_at DESC, w.id DESC'),
    dbQuery<Row>(pool, 'SELECT e.*, s.name AS studioName, a.name AS accountName FROM finance_expenses e LEFT JOIN studios s ON s.id = e.studio_id JOIN finance_bank_accounts a ON a.id = e.account_id ORDER BY e.paid_at DESC, e.id DESC'),
    dbQuery<Row>(pool, 'SELECT a.*, s.name AS supplierName FROM finance_assets a LEFT JOIN suppliers s ON s.id = a.supplier_id ORDER BY a.category, a.name'),
    dbQuery<Row>(pool, 'SELECT * FROM finance_bank_movements ORDER BY occurred_at DESC, id DESC'),
    dbQuery<Row>(pool, 'SELECT * FROM finance_bank_reconciliations WHERE month = ?', [month]),
    dbQuery<Row>(pool, 'SELECT * FROM finance_commission_openings'),
    dbQuery<Row>(pool, `${FINANCE_ORDER_SELECT} WHERE o.order_time_ms < ? ORDER BY o.order_time_ms DESC`, [range.end]),
    dbQuery<Row>(pool, 'SELECT * FROM monthly_reports WHERE month = ? LIMIT 1', [month]),
    dbQuery<Row>(pool, `SELECT MAX(updated_at) AS updatedAt FROM (
      SELECT MAX(updated_at) AS updated_at FROM orders UNION ALL SELECT MAX(updated_at) FROM finance_bank_accounts
      UNION ALL SELECT MAX(updated_at) FROM finance_withdrawals UNION ALL SELECT MAX(updated_at) FROM finance_expenses
      UNION ALL SELECT MAX(updated_at) FROM finance_assets) x`),
    dbQuery<Row>(pool, 'SELECT id, name FROM studios ORDER BY sort_order, name'),
  ]);

  const accountViews = accounts.filter((a) => a.opening_month <= month).map((account) => {
    const id = Number(account.id);
    const accountStart = financeRange(account.opening_month).start;
    const deposits = withdrawals.filter((w) => w.status === 'received' && Number(w.account_id) === id && w.received_at !== null && Number(w.received_at) >= accountStart);
    const paid = expenses.filter((e) => Number(e.account_id) === id && Number(e.paid_at) >= accountStart);
    const other = movements.filter((m) => Number(m.occurred_at) >= accountStart);
    const balanceAt = (cutoff: number) => money(account.opening_balance)
      + deposits.filter((w) => Number(w.received_at) < cutoff).reduce((sum, w) => sum + money(w.gross_amount) - money(w.fee_amount), 0)
      - paid.filter((e) => Number(e.paid_at) < cutoff).reduce((sum, e) => sum + money(e.amount), 0)
      + other.filter((m) => Number(m.occurred_at) < cutoff).reduce((sum, m) => sum + movementForAccount(m, id), 0);
    const reconciliation = reconciliations.find((r) => Number(r.account_id) === id);
    const endBalance = balanceAt(range.end);
    return {
      id, name: account.name as string, bankName: account.bank_name as string, accountHint: account.account_hint as string | null,
      openingMonth: account.opening_month as string, active: Boolean(account.active),
      openingBalance: balanceAt(range.start), endBalance,
      statementBalance: reconciliation ? money(reconciliation.statement_balance) : null,
      difference: reconciliation ? endBalance - money(reconciliation.statement_balance) : null,
      confirmedAt: reconciliation?.confirmed_at ? Number(reconciliation.confirmed_at) : null,
    };
  });
  const received = withdrawals.filter((w) => w.status === 'received' && w.received_at !== null && Number(w.received_at) >= range.start && Number(w.received_at) < range.end);
  const paidExpenses = expenses.filter((e) => Number(e.paid_at) >= range.start && Number(e.paid_at) < range.end);
  const receivedTotal = received.reduce((sum, w) => sum + money(w.gross_amount) - money(w.fee_amount), 0);
  const expenseTotal = paidExpenses.reduce((sum, e) => sum + money(e.amount), 0);
  const bankKnown = accountViews.length > 0;
  const bankOpening = bankKnown ? accountViews.reduce((sum, a) => sum + a.openingBalance, 0) : null;
  const bankEnd = bankKnown ? accountViews.reduce((sum, a) => sum + a.endBalance, 0) : null;

  const commissionStudios = studios.map((studio) => {
    const opening = openings.find((o) => o.studio_id === studio.id && o.opening_month <= month);
    const baseline = opening ? financeRange(opening.opening_month).start : Number.NEGATIVE_INFINITY;
    const studioOrders = orders.filter((o) => o.importBatchId !== null && o.studioId === studio.id);
    const lines = studioOrders.filter((o) => Number(o.orderTimeMs) >= baseline);
    const settledByEnd = (o: Row) => o.statusClass === 'paid' && o.settlementTimeMs !== null && Number(o.settlementTimeMs) >= baseline && Number(o.settlementTimeMs) < range.end;
    const commissionAmount = (o: Row) => o.totalIncome !== null ? money(o.totalIncome) : o.commissionStandard !== null || o.commissionAds !== null ? money(o.commissionStandard) + money(o.commissionAds) : o.estCommissionStandard !== null || o.estCommissionAds !== null || o.estBonus !== null ? money(o.estCommissionStandard) + money(o.estCommissionAds) + money(o.estBonus) : null;
    const pendingLines = lines.filter((o) => o.statusClass === 'pending' || (o.statusClass === 'paid' && !settledByEnd(o)));
    // Pre-opening pending orders that settle later move from the opening pending balance into paid.
    const preBaselineSettled = opening ? studioOrders.filter((o) => Number(o.orderTimeMs) < baseline && settledByEnd(o)) : [];
    const pending = money(opening?.pending_amount) + pendingLines.reduce((sum, o) => sum + (commissionAmount(o) ?? 0), 0) - preBaselineSettled.reduce((sum, o) => sum + money(o.totalIncome), 0);
    const paid = money(opening?.available_amount) + studioOrders.filter(settledByEnd).reduce((sum, o) => sum + money(o.totalIncome), 0);
    const studioWithdrawals = withdrawals.filter((w) => w.studio_id === studio.id && Number(w.requested_at) < range.end);
    const inTransfer = money(opening?.transfer_amount) + studioWithdrawals.filter((w) => (w.status === 'requested' || w.status === 'transferring' || (w.status === 'received' && Number(w.received_at) >= range.end) || (w.status === 'failed' && Number(w.updated_at) >= range.end))).reduce((sum, w) => sum + money(w.gross_amount), 0);
    const withdrawn = studioWithdrawals.filter((w) => w.status === 'received' && w.received_at !== null && Number(w.received_at) >= baseline && Number(w.received_at) < range.end).reduce((sum, w) => sum + money(w.gross_amount), 0);
    const available = paid - (inTransfer - money(opening?.transfer_amount)) - withdrawn;
    const review = lines.filter((o) => o.statusClass === 'review').reduce((sum, o) => sum + (commissionAmount(o) ?? 0), 0);
    const incompleteLines = lines.filter((o) => (settledByEnd(o) && o.totalIncome === null) || (pendingLines.includes(o) && commissionAmount(o) === null) || (o.statusClass === 'paid' && o.settlementTimeMs === null)).length
      + preBaselineSettled.filter((o) => o.totalIncome === null).length;
    return { studioId: studio.id as string, studioName: studio.name as string, pending, available, transferring: inTransfer, total: pending + available + inTransfer, review, confirmedOpening: Boolean(opening), incompleteLines };
  });
  const commissionTotal = commissionStudios.reduce((sum, s) => sum + s.total, 0);
  const assetsInPeriod = assets.filter((a) => Number(a.acquired_at) < range.end && (a.disposed_at === null || Number(a.disposed_at) >= range.end) && a.ownership === 'owned');
  const missingAssetValues = assetsInPeriod.filter((a) => a.book_value === null);
  const fixedValue = assetsInPeriod.filter((a) => a.category === 'fixed').reduce((sum, a) => sum + money(a.book_value), 0);
  const sampleValue = assetsInPeriod.filter((a) => a.category === 'sample').reduce((sum, a) => sum + money(a.book_value), 0);
  const assetsKnown = assets.length > 0 && missingAssetValues.length === 0 && bankEnd !== null;
  const issues: string[] = [];
  if (!bankKnown) issues.push('Saldo awal bank belum dikonfirmasi.');
  if (accountViews.some((a) => a.statementBalance === null)) issues.push('Mutasi bank belum dicocokkan untuk semua rekening.');
  if (accountViews.some((a) => a.difference !== null && a.difference !== 0)) issues.push('Ada selisih antara saldo sistem dan mutasi bank.');
  if (commissionStudios.some((s) => !s.confirmedOpening)) issues.push('Saldo awal TikTok per studio belum dikonfirmasi; komisi belum cair masih estimasi.');
  if (commissionStudios.some((s) => s.available < 0 || s.incompleteLines > 0)) issues.push('Rincian komisi perlu dicocokkan dengan impor dan penarikan.');
  if (commissionStudios.some((s) => s.review > 0) || orders.some((o) => !o.studioId && ['paid', 'pending', 'review'].includes(o.statusClass))) issues.push('Ada komisi yang perlu ditinjau atau belum memiliki studio.');
  if (assets.length === 0 || missingAssetValues.length > 0) issues.push('Data aset belum lengkap.');
  const report = reportRows[0];
  const status = report?.status === 'final' ? 'final' : report?.reopened_at ? 'reopened' : month >= monthOf(now) ? 'running' : 'awaiting_finalization';

  return {
    month, generatedAt: now, lastUpdatedAt: updateRows[0]?.updatedAt ? Number(updateRows[0].updatedAt) : null,
    status, finalizedAt: report?.finalized_at ? Number(report.finalized_at) : null,
    bank: { accounts: accountViews, opening: bankOpening, received: receivedTotal, expenses: expenseTotal, end: bankEnd },
    profit: bankKnown ? receivedTotal - expenseTotal : null,
    commissions: { studios: commissionStudios, total: commissionTotal, estimated: commissionStudios.some((s) => !s.confirmedOpening || s.incompleteLines > 0) },
    assets: { rows: assets.map((a) => ({ id: Number(a.id), name: a.name as string, category: a.category as string, ownership: a.ownership as string, supplierId: a.supplier_id === null || a.supplier_id === undefined ? null : Number(a.supplier_id), supplierName: (a.supplierName as string | null) ?? null, inventoryRef: a.inventory_ref as string | null, bookValue: a.book_value === null ? null : money(a.book_value), isRented: Boolean(a.is_rented), acquiredAt: Number(a.acquired_at), disposedAt: a.disposed_at === null ? null : Number(a.disposed_at), note: a.note as string | null })), fixedValue, sampleValue, missingValues: missingAssetValues.length, withoutCommission: assetsKnown ? bankEnd + fixedValue + sampleValue : null, estimatedTotal: assetsKnown ? bankEnd + fixedValue + sampleValue + commissionTotal : null },
    withdrawals: withdrawals.filter((w) => Number(w.requested_at) < range.end).map((w) => {
      const receivedInPeriod = w.status === 'received' && w.received_at !== null && Number(w.received_at) < range.end;
      const failedInPeriod = w.status === 'failed' && Number(w.updated_at) < range.end;
      return { id: Number(w.id), reference: w.reference as string, studioId: w.studio_id as string, studioName: w.studioName as string, accountId: Number(w.account_id), accountName: w.accountName as string, gross: money(w.gross_amount), fee: money(w.fee_amount), net: money(w.gross_amount) - money(w.fee_amount), status: receivedInPeriod ? 'received' : failedInPeriod ? 'failed' : w.status === 'requested' ? 'requested' : 'transferring', requestedAt: Number(w.requested_at), receivedAt: receivedInPeriod ? Number(w.received_at) : null, note: w.note as string | null };
    }),
    expenses: paidExpenses.map((e) => ({ id: Number(e.id), paidAt: Number(e.paid_at), category: e.category as string, studioId: e.studio_id as string | null, studioName: e.studioName as string | null, accountId: Number(e.account_id), accountName: e.accountName as string, amount: money(e.amount), note: e.note as string | null })),
    movements: movements.filter((m) => Number(m.occurred_at) >= range.start && Number(m.occurred_at) < range.end).map((m) => ({ id: Number(m.id), kind: m.kind as string, amount: money(m.amount), occurredAt: Number(m.occurred_at), note: m.note as string })),
    orders: orders.filter((o) => o.importBatchId !== null && (o.statusClass === 'paid' ? o.settlementTimeMs !== null && Number(o.settlementTimeMs) >= range.start && Number(o.settlementTimeMs) < range.end : o.statusClass === 'pending' ? true : Number(o.orderTimeMs) >= range.start)).map((o) => mapFinanceOrder(o, range.start)),
    studios: studios.map((s) => ({ id: s.id as string, name: s.name as string })), issues,
  };
}

const positiveMoney = z.number().int().safe().positive();
const nonnegativeMoney = z.number().int().safe().min(0);
const timestamp = z.number().int().positive();
const text = z.string().trim().min(1).max(500);
const optionalText = z.string().trim().max(500).nullable();

export const financeActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('account.create'), name: z.string().trim().min(1).max(100), bankName: z.string().trim().min(1).max(100), accountHint: z.string().trim().max(40).nullable(), openingMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), openingBalance: nonnegativeMoney }),
  z.object({ action: z.literal('account.correct'), id: z.number().int().positive(), openingBalance: nonnegativeMoney, reason: text }),
  z.object({ action: z.literal('withdrawal.create'), reference: z.string().trim().min(1).max(120), studioId: z.string().min(1).max(40), accountId: z.number().int().positive(), gross: positiveMoney, fee: nonnegativeMoney, requestedAt: timestamp, note: optionalText }),
  z.object({ action: z.literal('withdrawal.status'), id: z.number().int().positive(), status: z.enum(['transferring','received','failed']), receivedAt: timestamp.nullable(), note: optionalText }),
  z.object({ action: z.literal('expense.create'), paidAt: timestamp, category: z.string().trim().min(1).max(80), studioId: z.string().max(40).nullable(), accountId: z.number().int().positive(), amount: positiveMoney, note: optionalText }),
  z.object({ action: z.literal('expense.correct'), id: z.number().int().positive(), paidAt: timestamp, category: z.string().trim().min(1).max(80), studioId: z.string().max(40).nullable(), accountId: z.number().int().positive(), amount: positiveMoney, note: optionalText, reason: text }),
  z.object({ action: z.literal('asset.create'), name: z.string().trim().min(1).max(160), category: z.enum(['fixed','sample']), ownership: z.enum(['owned','borrowed','supplier_rental']), inventoryRef: z.string().trim().max(120).nullable(), bookValue: nonnegativeMoney.nullable(), isRented: z.boolean(), acquiredAt: timestamp, note: optionalText }),
  z.object({ action: z.literal('asset.correct'), id: z.number().int().positive(), name: z.string().trim().min(1).max(160), category: z.enum(['fixed','sample']), ownership: z.enum(['owned','borrowed','supplier_rental']), inventoryRef: z.string().trim().max(120).nullable(), bookValue: nonnegativeMoney.nullable(), isRented: z.boolean(), disposedAt: timestamp.nullable(), note: optionalText, reason: text }),
  z.object({ action: z.literal('movement.create'), kind: z.enum(['capital_in','asset_purchase','owner_draw','other_in','other_out','transfer']), fromAccountId: z.number().int().positive().nullable(), toAccountId: z.number().int().positive().nullable(), amount: positiveMoney, occurredAt: timestamp, note: text }),
  z.object({ action: z.literal('reconciliation.save'), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), accountId: z.number().int().positive(), statementBalance: z.number().int().safe() }),
  z.object({ action: z.literal('commissionOpening.save'), studioId: z.string().min(1).max(40), openingMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), pending: nonnegativeMoney, available: nonnegativeMoney, transferring: nonnegativeMoney, note: optionalText }),
]);

export type FinanceAction = z.infer<typeof financeActionSchema>;

async function accountFor(conn: PoolConnection, id: number) {
  const rows = await dbQuery<Row>(conn, 'SELECT * FROM finance_bank_accounts WHERE id = ? FOR UPDATE', [id]);
  if (!rows[0]) throw notFound('Rekening bank tidak ditemukan.');
  return rows[0];
}

export async function applyFinanceAction(admin: SessionUser, input: FinanceAction, now: number) {
  return withTransaction(async (conn) => {
    let entity = 'finance';
    let entityId: string | null = null;
    if (input.action === 'account.create') {
      await assertMonthOpen(conn, input.openingMonth);
      const result = await dbExecute(conn, 'INSERT INTO finance_bank_accounts (name, bank_name, account_hint, opening_month, opening_balance, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [input.name, input.bankName, input.accountHint, input.openingMonth, input.openingBalance, now, now]);
      entity = 'finance_account'; entityId = String(result.insertId);
    } else if (input.action === 'account.correct') {
      const old = await accountFor(conn, input.id);
      await assertMonthOpen(conn, old.opening_month);
      await dbExecute(conn, 'UPDATE finance_bank_accounts SET opening_balance = ?, updated_at = ? WHERE id = ?', [input.openingBalance, now, input.id]);
      entity = 'finance_account'; entityId = String(input.id);
      await writeAudit(conn, admin, 'finance.account.correct', entity, entityId, { before: money(old.opening_balance), after: input.openingBalance, reason: input.reason }, now);
      return { id: input.id };
    } else if (input.action === 'withdrawal.create') {
      await assertMonthOpen(conn, monthOf(input.requestedAt));
      const account = await accountFor(conn, input.accountId);
      if (account.opening_month > monthOf(input.requestedAt)) throw conflict('ACCOUNT_NOT_OPEN', 'Rekening belum dibuka pada tanggal pengajuan.');
      if (input.fee > input.gross) throw badRequest('INVALID_FEE', 'Biaya pencairan tidak boleh melebihi bruto.');
      const duplicate = await dbQuery<Row>(conn, 'SELECT id FROM finance_withdrawals WHERE reference = ? LIMIT 1', [input.reference]);
      if (duplicate.length) throw conflict('DUPLICATE_REFERENCE', 'Referensi pencairan sudah tercatat.');
      const result = await dbExecute(conn, `INSERT INTO finance_withdrawals (reference, studio_id, account_id, gross_amount, fee_amount, requested_at, note, updated_at, updated_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [input.reference, input.studioId, input.accountId, input.gross, input.fee, input.requestedAt, input.note, now, admin.id]);
      entity = 'finance_withdrawal'; entityId = String(result.insertId);
    } else if (input.action === 'withdrawal.status') {
      const rows = await dbQuery<Row>(conn, 'SELECT * FROM finance_withdrawals WHERE id = ? FOR UPDATE', [input.id]);
      const old = rows[0];
      if (!old) throw notFound('Pencairan tidak ditemukan.');
      if (old.status === 'received' || old.status === 'failed') throw conflict('WITHDRAWAL_CLOSED', 'Status pencairan ini sudah selesai.');
      if (input.status === 'received' && !input.receivedAt) throw badRequest('RECEIVED_DATE_REQUIRED', 'Tanggal dana diterima wajib diisi.');
      if (input.status !== 'received' && input.receivedAt) throw badRequest('INVALID_RECEIVED_DATE', 'Tanggal diterima hanya untuk status diterima.');
      await assertMonthOpen(conn, monthOf(input.receivedAt ?? now));
      await dbExecute(conn, 'UPDATE finance_withdrawals SET status = ?, received_at = ?, note = ?, updated_at = ?, updated_by = ? WHERE id = ?', [input.status, input.receivedAt, input.note, now, admin.id, input.id]);
      entity = 'finance_withdrawal'; entityId = String(input.id);
    } else if (input.action === 'expense.create' || input.action === 'expense.correct') {
      await assertMonthOpen(conn, monthOf(input.paidAt));
      await accountFor(conn, input.accountId);
      if (input.action === 'expense.create') {
        const result = await dbExecute(conn, 'INSERT INTO finance_expenses (paid_at, category, studio_id, account_id, amount, note, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [input.paidAt, input.category, input.studioId, input.accountId, input.amount, input.note, now, admin.id]);
        entityId = String(result.insertId);
      } else {
        const rows = await dbQuery<Row>(conn, 'SELECT * FROM finance_expenses WHERE id = ? FOR UPDATE', [input.id]);
        if (!rows[0]) throw notFound('Pengeluaran tidak ditemukan.');
        await assertMonthOpen(conn, monthOf(Number(rows[0].paid_at)));
        await dbExecute(conn, 'UPDATE finance_expenses SET paid_at = ?, category = ?, studio_id = ?, account_id = ?, amount = ?, note = ?, correction_reason = ?, updated_at = ?, updated_by = ? WHERE id = ?', [input.paidAt, input.category, input.studioId, input.accountId, input.amount, input.note, input.reason, now, admin.id, input.id]);
        entityId = String(input.id);
      }
      entity = 'finance_expense';
    } else if (input.action === 'asset.create' || input.action === 'asset.correct') {
      if (input.action === 'asset.create') {
        await assertMonthOpen(conn, monthOf(input.acquiredAt));
        const result = await dbExecute(conn, 'INSERT INTO finance_assets (name, category, ownership, inventory_ref, book_value, is_rented, acquired_at, note, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [input.name, input.category, input.ownership, input.inventoryRef, input.bookValue, input.isRented ? 1 : 0, input.acquiredAt, input.note, now, admin.id]);
        entityId = String(result.insertId);
      } else {
        const rows = await dbQuery<Row>(conn, 'SELECT * FROM finance_assets WHERE id = ? FOR UPDATE', [input.id]);
        if (!rows[0]) throw notFound('Aset tidak ditemukan.');
        await assertMonthOpen(conn, monthOf(Number(rows[0].acquired_at)));
        await dbExecute(conn, 'UPDATE finance_assets SET name = ?, category = ?, ownership = ?, inventory_ref = ?, book_value = ?, is_rented = ?, disposed_at = ?, note = ?, correction_reason = ?, updated_at = ?, updated_by = ? WHERE id = ?', [input.name, input.category, input.ownership, input.inventoryRef, input.bookValue, input.isRented ? 1 : 0, input.disposedAt, input.note, input.reason, now, admin.id, input.id]);
        entityId = String(input.id);
      }
      entity = 'finance_asset';
    } else if (input.action === 'movement.create') {
      await assertMonthOpen(conn, monthOf(input.occurredAt));
      if (input.kind === 'transfer') {
        if (!input.fromAccountId || !input.toAccountId || input.fromAccountId === input.toAccountId) throw badRequest('INVALID_TRANSFER', 'Transfer memerlukan dua rekening yang berbeda.');
      } else if (['capital_in','other_in'].includes(input.kind)) {
        if (!input.toAccountId || input.fromAccountId) throw badRequest('INVALID_MOVEMENT', 'Mutasi masuk memerlukan rekening tujuan saja.');
      } else if (!input.fromAccountId || input.toAccountId) throw badRequest('INVALID_MOVEMENT', 'Mutasi keluar memerlukan rekening asal saja.');
      if (input.fromAccountId) await accountFor(conn, input.fromAccountId);
      if (input.toAccountId) await accountFor(conn, input.toAccountId);
      const result = await dbExecute(conn, 'INSERT INTO finance_bank_movements (kind, from_account_id, to_account_id, amount, occurred_at, note, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [input.kind, input.fromAccountId, input.toAccountId, input.amount, input.occurredAt, input.note, admin.id]);
      entity = 'finance_movement'; entityId = String(result.insertId);
    } else if (input.action === 'reconciliation.save') {
      await assertMonthOpen(conn, input.month);
      await accountFor(conn, input.accountId);
      await dbExecute(conn, `INSERT INTO finance_bank_reconciliations (month, account_id, statement_balance, confirmed_at, confirmed_by) VALUES (?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE statement_balance = VALUES(statement_balance), confirmed_at = VALUES(confirmed_at), confirmed_by = VALUES(confirmed_by)`, [input.month, input.accountId, input.statementBalance, now, admin.id]);
      entity = 'finance_reconciliation'; entityId = `${input.month}:${input.accountId}`;
    } else if (input.action === 'commissionOpening.save') {
      await assertMonthOpen(conn, input.openingMonth);
      await dbExecute(conn, `INSERT INTO finance_commission_openings (studio_id, opening_month, pending_amount, available_amount, transfer_amount, confirmed_at, confirmed_by, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE opening_month = VALUES(opening_month), pending_amount = VALUES(pending_amount), available_amount = VALUES(available_amount), transfer_amount = VALUES(transfer_amount), confirmed_at = VALUES(confirmed_at), confirmed_by = VALUES(confirmed_by), note = VALUES(note)`, [input.studioId, input.openingMonth, input.pending, input.available, input.transferring, now, admin.id, input.note]);
      entity = 'finance_commission_opening'; entityId = input.studioId;
    }
    await writeAudit(conn, admin, `finance.${input.action}`, entity, entityId, input, now);
    return { id: entityId };
  });
}
