import crypto from 'node:crypto';
import type { PoolConnection } from 'mysql2/promise';
import { dbExecute, dbQuery, getPool, withTransaction, AppError, badRequest, conflict } from '@/lib/db';
import { fmtWibDateTime, fmtWibTime, wibToEpoch } from '@/lib/time';
import { parseTikTokWorkbook, type ParseIssue, type ParsedOrder, type ParseResult } from '@/modules/orders/tiktok-parser';
import { XlsxReadError } from '@/modules/orders/xlsx-reader';
import { reattributeRange } from '@/modules/orders/attribution-service';
import { writeAudit } from '@/modules/live/live-service';
import type { SessionUser } from '@/lib/auth';

type AnyRow = Record<string, any>;

const COMPARE_FIELDS = [
  'product_id',
  'product_name',
  'shop_name',
  'shop_code',
  'order_type',
  'content_type',
  'status_raw',
  'status_class',
  'price',
  'gmv',
  'units',
  'returned',
  'est_commission',
  'est_commission_standard',
  'est_commission_ads',
  'est_bonus',
  'commission_standard',
  'commission_ads',
  'total_income',
  'order_time_ms',
  'settlement_time_ms',
  'settlement_raw',
  'content_id',
] as const;

export type RowDiff = {
  row: ParsedOrder;
  status: 'new' | 'changed' | 'unchanged';
  existing: AnyRow | null;
  changedFields: string[];
  financeOnly?: boolean;
};

const FINANCE_ONLY_FIELDS = new Set([
  'status_raw', 'status_class', 'est_commission', 'est_commission_standard', 'est_commission_ads', 'est_bonus',
  'commission_standard', 'commission_ads', 'total_income', 'settlement_time_ms', 'settlement_raw',
]);
function isFinanceOnlyUpdate(existing: AnyRow, row: ParsedOrder, changedFields: string[]): boolean {
  if (!changedFields.every((field) => FINANCE_ONLY_FIELDS.has(field))) return false;
  const reportStatuses = ['paid', 'pending', 'review'];
  return reportStatuses.includes(String(existing.status_class)) && reportStatuses.includes(row.statusClass);
}

export type VerifiedImpact = { id: number; hostId: string; hostName: string; startMs: number };

export type ImportAnalysis = {
  filename: string;
  fileHash: string;
  studio: { id: string; name: string };
  parsed: ParseResult;
  issues: ParseIssue[];
  diffs: RowDiff[];
  newCount: number;
  changedCount: number;
  unchangedCount: number;
  errorCount: number;
  warningCount: number;
  verifiedAffected: VerifiedImpact[];
  changedMonths: string[];
  blocking: boolean;
};

function looseEqual(a: unknown, b: unknown): boolean {
  const an = a === null || a === undefined;
  const bn = b === null || b === undefined;
  if (an || bn) return an && bn;
  if (typeof a === 'number' || typeof b === 'number') {
    return Number(a) === Number(b);
  }
  return String(a) === String(b);
}

function toDbRow(row: ParsedOrder, studioId: string) {
  return {
    order_id: row.orderId,
    sku_id: row.skuId,
    product_id: row.productId,
    product_name: row.productName,
    shop_name: row.shopName,
    shop_code: row.shopCode,
    order_type: row.orderType,
    content_type: row.contentType,
    status_raw: row.statusRaw,
    status_class: row.statusClass,
    price: row.price,
    gmv: row.gmv,
    units: row.units,
    returned: row.returned,
    est_commission: row.estCommission,
    est_commission_standard: row.estCommissionStandard,
    est_commission_ads: row.estCommissionAds,
    est_bonus: row.estBonus,
    commission_standard: row.commissionStandard,
    commission_ads: row.commissionAds,
    total_income: row.totalIncome,
    order_time_ms: row.orderTimeMs,
    order_time_raw: row.orderTimeRaw,
    settlement_time_ms: row.settlementTimeMs,
    settlement_raw: row.settlementRaw,
    content_id: row.contentId,
    studio_id: studioId,
  };
}

async function getStudioForImport(conn: PoolConnection | ReturnType<typeof getPool>, studioId: string | null | undefined) {
  if (!studioId) throw badRequest('STUDIO_REQUIRED', 'Pilih studio sumber file sebelum mempratinjau impor.');
  const rows = await dbQuery<AnyRow>(conn, 'SELECT id, name FROM studios WHERE id = ? AND active = 1 LIMIT 1', [studioId]);
  if (!rows[0]) throw badRequest('STUDIO_NOT_FOUND', 'Studio sumber tidak ditemukan atau tidak aktif.');
  return rows[0] as { id: string; name: string };
}

async function analyze(
  conn: PoolConnection | ReturnType<typeof getPool>,
  buffer: Buffer,
  filename: string,
  studioId: string | null | undefined,
): Promise<ImportAnalysis> {
  if (!/\.xlsx$/i.test(filename)) throw badRequest('INVALID_FILE_TYPE', 'Format file harus .xlsx.');
  const studio = await getStudioForImport(conn, studioId);
  let parsed: ParseResult;
  try {
    parsed = await parseTikTokWorkbook(buffer);
  } catch (err) {
    if (err instanceof XlsxReadError) throw badRequest(err.code, err.message);
    throw err;
  }
  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const issues: ParseIssue[] = [...parsed.issues];

  const orderIds = [...new Set(parsed.rows.map((r) => r.orderId))];
  const existingRows = orderIds.length
    ? await dbQuery<AnyRow>(conn, 'SELECT * FROM orders WHERE order_id IN (?)', [orderIds])
    : [];
  const existingMap = new Map<string, AnyRow>();
  const existingByOrder = new Map<string, AnyRow[]>();
  for (const e of existingRows) {
    existingMap.set(`${e.order_id}::${e.sku_id}`, e);
    const list = existingByOrder.get(String(e.order_id)) ?? [];
    list.push(e);
    existingByOrder.set(String(e.order_id), list);
  }

  const verifiedSessions = await dbQuery<AnyRow>(
    conn,
    `SELECT s.id, s.host_id AS hostId, u.name AS hostName, s.actual_start_ms AS startMs, s.actual_end_ms AS endMs
       FROM live_sessions s JOIN users u ON u.id = s.host_id
      WHERE s.studio_id = ? AND s.type <> 'backup' AND s.status = 'done' AND s.verified = 1`,
    [studio.id],
  );

  const changedMonths = new Set<string>();
  const affectedVerified = new Map<number, VerifiedImpact>();
  const diffs: RowDiff[] = [];
  for (const row of parsed.rows) {
    const key = `${row.orderId}::${row.skuId}`;
    const existing = existingMap.get(key) ?? null;
    if (!existing) {
      // A new SKU line for an existing order is allowed only when it matches the order's known studio and time.
      const conflict = (existingByOrder.get(row.orderId) ?? []).find(
        (e) => (e.studio_id !== null && e.studio_id !== studio.id) || Number(e.order_time_ms) !== row.orderTimeMs,
      );
      if (conflict) {
        issues.push({
          rowNumber: row.rowNumber,
          code: 'ORDER_IDENTITY_CHANGED',
          severity: 'error',
          message: 'Pesanan ini sudah dikenal dengan studio atau waktu berbeda. Perubahan dihentikan untuk tinjauan admin.',
        });
        diffs.push({ row, status: 'unchanged', existing: conflict, changedFields: [] });
        continue;
      }
      diffs.push({ row, status: 'new', existing: null, changedFields: [] });
      if (row.contentType === 'LIVE') {
        const v = verifiedSessions.find((s) => Number(s.startMs) <= row.orderTimeMs && row.orderTimeMs < Number(s.endMs));
        if (v) affectedVerified.set(Number(v.id), { id: Number(v.id), hostId: v.hostId, hostName: v.hostName, startMs: Number(v.startMs) });
      }
      continue;
    }
    const studioUnassigned = existing.studio_id === null;
    if ((existing.studio_id !== studio.id && !studioUnassigned) || Number(existing.order_time_ms) !== row.orderTimeMs) {
      issues.push({
        rowNumber: row.rowNumber,
        code: 'ORDER_IDENTITY_CHANGED',
        severity: 'error',
        message: 'Pesanan ini sudah dikenal dengan studio atau waktu berbeda. Perubahan dihentikan untuk tinjauan admin.',
      });
      diffs.push({ row, status: 'unchanged', existing, changedFields: [] });
      continue;
    }
    if (studioUnassigned) {
      issues.push({
        rowNumber: row.rowNumber,
        code: 'LEGACY_STUDIO_ASSIGNED',
        severity: 'warning',
        message: `Studio pesanan lama belum tercatat. Saat impor disetujui, pesanan ini akan dikaitkan ke ${studio.name}.`,
      });
    }
    const dbRow = toDbRow(row, studio.id);
    const changedFields: string[] = COMPARE_FIELDS.filter((f) => !looseEqual(existing[f], dbRow[f]));
    if (studioUnassigned) changedFields.push('studio_id');
    if (changedFields.length > 0) {
      const financeOnly = !studioUnassigned && isFinanceOnlyUpdate(existing, row, changedFields);
      diffs.push({ row, status: 'changed', existing, changedFields, financeOnly });
      if (!financeOnly && (row.contentType === 'LIVE' || existing.content_type === 'LIVE')) {
        const v = verifiedSessions.find((s) => Number(s.startMs) <= row.orderTimeMs && row.orderTimeMs < Number(s.endMs));
        if (v) affectedVerified.set(Number(v.id), { id: Number(v.id), hostId: v.hostId, hostName: v.hostName, startMs: Number(v.startMs) });
      }
    } else {
      diffs.push({ row, status: 'unchanged', existing, changedFields: [] });
    }
  }

  const newCount = diffs.filter((d) => d.status === 'new').length;
  const changedCount = diffs.filter((d) => d.status === 'changed').length;
  const unchangedCount = diffs.filter((d) => d.status === 'unchanged').length;

  // Final months lock events dated in them. A payment/settlement update on an existing old order
  // belongs to the open settlement month, so the old order month is not locked for that case.
  const { monthOf } = await import('@/lib/time');
  for (const d of diffs) {
    if (d.status !== 'new' && d.status !== 'changed') continue;
    const orderMonth = monthOf(d.row.orderTimeMs);
    const settlementMonth = d.row.settlementTimeMs === null ? null : monthOf(d.row.settlementTimeMs);
    const oldSettlementMonth = d.status === 'changed' && d.existing?.settlement_time_ms !== null && d.existing?.settlement_time_ms !== undefined
      ? monthOf(Number(d.existing.settlement_time_ms))
      : null;
    if (d.status === 'new' || !d.financeOnly || !settlementMonth) changedMonths.add(orderMonth);
    if (settlementMonth) changedMonths.add(settlementMonth);
    if (oldSettlementMonth) changedMonths.add(oldSettlementMonth);
  }
  if (changedMonths.size > 0) {
    const finals = await dbQuery<AnyRow>(conn, `SELECT month FROM monthly_reports WHERE status = 'final' AND month IN (?)`, [[...changedMonths]]);
    for (const f of finals) {
      issues.push({
        rowNumber: 0,
        code: 'MONTH_FINAL',
        severity: 'error',
        message: `Perubahan menyentuh bulan final ${f.month}. Buka kembali bulan tersebut sebelum impor operasional.`,
      });
    }
  }

  // Verified sessions already linked to changed rows must also be invalidated.
  for (const d of diffs) {
    if (d.status === 'unchanged' || d.financeOnly || d.row.contentType !== 'LIVE') continue;
    if (d.existing?.session_id) {
      const v = verifiedSessions.find((s) => Number(s.id) === Number(d.existing!.session_id));
      if (v) affectedVerified.set(Number(v.id), { id: Number(v.id), hostId: v.hostId, hostName: v.hostName, startMs: Number(v.startMs) });
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  return {
    filename,
    fileHash,
    studio,
    parsed,
    issues,
    diffs,
    newCount,
    changedCount,
    unchangedCount,
    errorCount,
    warningCount,
    verifiedAffected: [...affectedVerified.values()],
    changedMonths: [...changedMonths].sort(),
    blocking: errorCount > 0,
  };
}

function publicSummary(a: ImportAnalysis) {
  return {
    filename: a.filename,
    fileHash: a.fileHash,
    studioId: a.studio.id,
    studioName: a.studio.name,
    totalRows: a.parsed.summary.totalRows,
    columns: a.parsed.summary.columns,
    live: a.parsed.summary.live,
    video: a.parsed.summary.video,
    showcase: a.parsed.summary.showcase,
    otherContent: a.parsed.summary.otherContent,
    byContent: a.parsed.summary.byContent,
    byStatusRaw: a.parsed.summary.byStatusRaw,
    byStatusClass: a.parsed.summary.byStatusClass,
    newCount: a.newCount,
    changedCount: a.changedCount,
    unchangedCount: a.unchangedCount,
    errorCount: a.errorCount,
    warningCount: a.warningCount,
    verifiedAffected: a.verifiedAffected,
    requiresApproval: a.verifiedAffected.length > 0 && (a.newCount > 0 || a.changedCount > 0),
    blocking: a.blocking,
    canCommit: !a.blocking,
    issues: a.issues.slice(0, 300),
  };
}

export async function previewImport(buffer: Buffer, filename: string, studioId: string | null | undefined, now: number) {
  const a = await analyze(getPool(), buffer, filename, studioId);
  return publicSummary(a);
}

export async function commitImport(
  admin: SessionUser,
  buffer: Buffer,
  filename: string,
  studioId: string | null | undefined,
  approveVerified: boolean,
  now: number,
) {
  // Parse + analyze before opening the write transaction; only revalidation, locks and writes stay inside.
  if (!/\.xlsx$/i.test(filename)) throw badRequest('INVALID_FILE_TYPE', 'Format file harus .xlsx.');
  if (buffer.length > 5 * 1024 * 1024) throw badRequest('FILE_TOO_LARGE', 'Ukuran file melebihi 5 MB.');
  const a = await analyze(getPool(), buffer, filename, studioId);
  if (a.blocking) {
    throw new AppError(409, 'IMPORT_INVALID', 'File memiliki masalah validasi. Tidak ada data yang disimpan.', { issues: a.issues.slice(0, 100), errorCount: a.errorCount });
  }
  if (a.verifiedAffected.length > 0 && !approveVerified && (a.newCount > 0 || a.changedCount > 0)) {
    throw new AppError(
      409,
      'VERIFIED_APPROVAL_REQUIRED',
      `Perubahan menyentuh ${a.verifiedAffected.length} sesi terverifikasi. Setujui perubahan di pratinjau untuk membatalkan verifikasinya.`,
      { verifiedAffected: a.verifiedAffected },
    );
  }
  const { lockMonths } = await import('@/modules/reports/report-service');

  const result = await withTransaction(async (conn) => {
    // Lock all changed months before any plain read or write; lockMonths re-reads the latest
    // monthly_reports rows, so finalization/corrections that commit during analysis are seen.
    await lockMonths(conn, a.changedMonths);
    await getStudioForImport(conn, studioId);

    const summary = publicSummary(a);
    const isNoop = a.newCount === 0 && a.changedCount === 0;
    const batchRes = await dbExecute(
      conn,
      `INSERT INTO import_batches (filename, file_hash, studio_id, total_rows, new_count, changed_count, unchanged_count, issue_count, warning_count, status, summary_json, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        filename,
        a.fileHash,
        a.studio.id,
        a.parsed.summary.totalRows,
        a.newCount,
        a.changedCount,
        a.unchangedCount,
        a.errorCount,
        a.warningCount,
        isNoop ? 'noop' : 'committed',
        JSON.stringify(summary),
        admin.id,
        now,
      ],
    );
    const batchId = Number(batchRes.insertId);
    for (const issue of a.issues) {
      await dbExecute(conn, 'INSERT INTO import_issues (batch_id, row_no, code, severity, message) VALUES (?, ?, ?, ?, ?)', [
        batchId,
        issue.rowNumber,
        issue.code,
        issue.severity,
        issue.message.slice(0, 500),
      ]);
    }

    if (isNoop) {
      await writeAudit(conn, admin, 'import.noop', 'import', String(batchId), { fileHash: a.fileHash, totalRows: a.parsed.summary.totalRows }, now);
      return { batchId, noop: true, summary };
    }

    let liveMin = Number.MAX_SAFE_INTEGER;
    let liveMax = 0;
    let touchedLive = false;
    const touchedRows = a.diffs.filter((d) => d.status === 'new' || d.status === 'changed');
    const clearedLive: RowDiff[] = [];
    const liveKeys: Array<[string, string]> = [];
    for (const d of touchedRows) {
      const r = d.row;
      if (d.existing && d.existing.content_type === 'LIVE' && r.contentType !== 'LIVE') clearedLive.push(d);
      if (r.contentType === 'LIVE' && !d.financeOnly) {
        touchedLive = true;
        liveMin = Math.min(liveMin, r.orderTimeMs);
        liveMax = Math.max(liveMax, r.orderTimeMs);
        liveKeys.push([r.orderId, r.skuId]);
      }
    }
    const rowPlaceholder = `(${Array.from({ length: 27 }, () => '?').join(', ')}, NULL, NULL, NULL, NULL, NULL, ?, ?, ?)`;
    const insertPrefix = `INSERT INTO orders
       (order_id, sku_id, product_id, product_name, shop_name, shop_code, order_type, content_type, status_raw, status_class,
        price, gmv, units, returned, est_commission, est_commission_standard, est_commission_ads, est_bonus, commission_standard, commission_ads, total_income,
        order_time_ms, order_time_raw, settlement_time_ms, settlement_raw, content_id, studio_id,
        session_id, actual_host_id, attribution_method, attribution_reason, attributed_at, import_batch_id, created_at, updated_at)
       VALUES `;
    const insertSuffix = ` ON DUPLICATE KEY UPDATE
       product_id = VALUES(product_id), product_name = VALUES(product_name), shop_name = VALUES(shop_name), shop_code = VALUES(shop_code),
       order_type = VALUES(order_type), content_type = VALUES(content_type), status_raw = VALUES(status_raw), status_class = VALUES(status_class),
       price = VALUES(price), gmv = VALUES(gmv), units = VALUES(units), returned = VALUES(returned),
       est_commission = VALUES(est_commission), est_commission_standard = VALUES(est_commission_standard), est_commission_ads = VALUES(est_commission_ads), est_bonus = VALUES(est_bonus), commission_standard = VALUES(commission_standard), commission_ads = VALUES(commission_ads),
       total_income = VALUES(total_income), order_time_ms = VALUES(order_time_ms), order_time_raw = VALUES(order_time_raw),
       settlement_time_ms = VALUES(settlement_time_ms), settlement_raw = VALUES(settlement_raw), content_id = VALUES(content_id),
       studio_id = VALUES(studio_id), import_batch_id = VALUES(import_batch_id), updated_at = VALUES(updated_at)`;
    for (let i = 0; i < touchedRows.length; i += 200) {
      const chunk = touchedRows.slice(i, i + 200);
      const params = chunk.flatMap(({ row: r }) => [
        r.orderId,
        r.skuId,
        r.productId,
        r.productName,
        r.shopName,
        r.shopCode,
        r.orderType,
        r.contentType,
        r.statusRaw,
        r.statusClass,
        r.price,
        r.gmv,
        r.units,
        r.returned,
        r.estCommission,
        r.estCommissionStandard,
        r.estCommissionAds,
        r.estBonus,
        r.commissionStandard,
        r.commissionAds,
        r.totalIncome,
        r.orderTimeMs,
        r.orderTimeRaw,
        r.settlementTimeMs,
        r.settlementRaw,
        r.contentId,
        a.studio.id,
        batchId,
        now,
        now,
      ]);
      await dbExecute(conn, `${insertPrefix}${chunk.map(() => rowPlaceholder).join(', ')}${insertSuffix}`, params);
    }
    // Content that stopped being LIVE must leave attribution behind.
    for (const d of clearedLive) {
      await dbExecute(
        conn,
        `UPDATE orders SET session_id = NULL, actual_host_id = NULL, attribution_method = NULL, attribution_reason = 'CONTENT_NOT_LIVE',
                attributed_at = NULL, updated_at = ? WHERE order_id = ? AND sku_id = ?`,
        [now, d.row.orderId, d.row.skuId],
      );
    }

    if (a.verifiedAffected.length > 0) {
      await dbExecute(conn, 'UPDATE live_sessions SET verified = 0, updated_at = ? WHERE id IN (?) AND verified = 1', [now, a.verifiedAffected.map((v) => v.id)]);
    }
    if (touchedLive) {
      // Only the imported LIVE rows need re-attribution; unrelated rows in the min..max span stay unlocked.
      await reattributeRange(conn, a.studio.id, liveMin, liveMax + 1, now, liveKeys);
    }
    await writeAudit(
      conn,
      admin,
      'import.commit',
      'import',
      String(batchId),
      {
        fileHash: a.fileHash,
        studioId: a.studio.id,
        newCount: a.newCount,
        changedCount: a.changedCount,
        unchangedCount: a.unchangedCount,
        warningCount: a.warningCount,
        approveVerified,
        verifiedAffected: a.verifiedAffected.map((v) => v.id),
      },
      now,
    );

    return { batchId, noop: false, summary };
  });

  return result;
}

export async function listImports(limit = 50, month?: string | null) {
  const params: unknown[] = [];
  let where = '';
  if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    const [y, m] = month.split('-').map(Number);
    const startMs = wibToEpoch(`${month}-01`, 0);
    const nextMonth = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    where = 'WHERE b.created_at >= ? AND b.created_at < ?';
    params.push(startMs, wibToEpoch(nextMonth, 0));
  }
  const rows = await dbQuery<AnyRow>(
    getPool(),
    `SELECT b.id, b.filename, b.file_hash AS fileHash, b.studio_id AS studioId, st.name AS studioName, b.total_rows AS totalRows,
            b.new_count AS newCount, b.changed_count AS changedCount, b.unchanged_count AS unchangedCount, b.issue_count AS issueCount,
            b.warning_count AS warningCount, b.status, b.created_by AS createdBy, u.name AS createdByName, b.created_at AS createdAt
       FROM import_batches b LEFT JOIN studios st ON st.id = b.studio_id LEFT JOIN users u ON u.id = b.created_by
      ${where}
      ORDER BY b.id DESC LIMIT ?`,
    [...params, limit],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    filename: r.filename as string,
    fileHash: r.fileHash as string,
    studioId: (r.studioId ?? null) as string | null,
    studioName: (r.studioName ?? null) as string | null,
    totalRows: Number(r.totalRows),
    newCount: Number(r.newCount),
    changedCount: Number(r.changedCount),
    unchangedCount: Number(r.unchangedCount),
    issueCount: Number(r.issueCount),
    warningCount: Number(r.warningCount),
    status: r.status as 'committed' | 'noop' | 'failed',
    createdBy: r.createdBy as string,
    createdByName: (r.createdByName ?? null) as string | null,
    createdAt: Number(r.createdAt),
  }));
}

export type OrderFilter = {
  studioId?: string;
  contentType?: string;
  statusClass?: string;
  attributed?: 'yes' | 'no' | 'manual' | '';
  q?: string;
  month?: string;
  page?: number;
  pageSize?: number;
};

export async function listOrders(filter: OrderFilter) {
  const page = Math.max(1, filter.page ?? 1);
  const pageSize = Math.min(100, Math.max(10, filter.pageSize ?? 25));
  const where: string[] = ['1=1'];
  const params: unknown[] = [];
  if (filter.studioId) {
    where.push('o.studio_id = ?');
    params.push(filter.studioId);
  }
  if (filter.contentType) {
    where.push('o.content_type = ?');
    params.push(filter.contentType);
  }
  if (filter.statusClass) {
    where.push('o.status_class = ?');
    params.push(filter.statusClass);
  }
  if (filter.attributed === 'yes') where.push('o.session_id IS NOT NULL');
  else if (filter.attributed === 'no') where.push('o.session_id IS NULL');
  else if (filter.attributed === 'manual') where.push(`o.attribution_method = 'manual'`);
  if (filter.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(filter.month)) {
    const { wibToEpoch } = await import('@/lib/time');
    const [y, m] = filter.month.split('-').map(Number);
    const start = wibToEpoch(`${y}-${String(m).padStart(2, '0')}-01`, 0);
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    where.push('o.order_time_ms >= ? AND o.order_time_ms < ?');
    params.push(start, wibToEpoch(next, 0));
  }
  if (filter.q?.trim()) {
    const like = `%${filter.q.trim().replace(/[%_]/g, '\\$&')}%`;
    where.push('(o.order_id LIKE ? OR o.sku_id LIKE ? OR o.product_name LIKE ? OR o.shop_name LIKE ?)');
    params.push(like, like, like, like);
  }
  const whereSql = where.join(' AND ');
  const countRows = await dbQuery<AnyRow>(getPool(), `SELECT COUNT(*) AS cnt FROM orders o WHERE ${whereSql}`, params);
  const total = Number(countRows[0]?.cnt ?? 0);
  const rows = await dbQuery<AnyRow>(
    getPool(),
    `SELECT o.order_id AS orderId, o.sku_id AS skuId, o.product_name AS productName, o.shop_name AS shopName, o.content_type AS contentType,
            o.status_raw AS statusRaw, o.status_class AS statusClass, o.gmv, o.total_income AS totalIncome, o.est_commission AS estCommission,
            o.order_time_ms AS orderTimeMs, o.settlement_time_ms AS settlementTimeMs, o.studio_id AS studioId, st.name AS studioName,
            o.session_id AS sessionId, o.actual_host_id AS actualHostId, u.name AS actualHostName, o.attribution_method AS attributionMethod,
            o.attribution_reason AS attributionReason, o.import_batch_id AS importBatchId
       FROM orders o LEFT JOIN studios st ON st.id = o.studio_id LEFT JOIN users u ON u.id = o.actual_host_id
      WHERE ${whereSql}
      ORDER BY o.order_time_ms DESC, o.order_id DESC
      LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize],
  );
  return {
    orders: rows.map((r) => ({
      ...r,
      gmv: Number(r.gmv),
      totalIncome: r.totalIncome === null ? null : Number(r.totalIncome),
      estCommission: r.estCommission === null ? null : Number(r.estCommission),
      orderTimeMs: Number(r.orderTimeMs),
      settlementTimeMs: r.settlementTimeMs === null ? null : Number(r.settlementTimeMs),
      sessionId: r.sessionId === null ? null : Number(r.sessionId),
    })),
    total,
    page,
    pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export { fmtWibDateTime, fmtWibTime };
