import type { PoolConnection } from 'mysql2/promise';
import { dbExecute, dbQuery, getPool, withTransaction, AppError, badRequest, conflict, notFound } from '@/lib/db';
import { MINUTE_MS, wibParts, wibToEpoch, minutesToHhmm, monthOf, fmtWibTime } from '@/lib/time';
import { policyOf, getSessionDetail, writeAudit } from '@/modules/live/live-service';
import { reattributeRange } from '@/modules/orders/attribution-service';
import { lockMonths } from '@/modules/reports/report-service';
import { validSlotStarts, type SlotPolicy } from '@/modules/live/slot-engine';
import type { SessionUser } from '@/lib/auth';

type AnyRow = Record<string, any>;

export type CorrectionPatch = {
  actualStartMs?: number;
  actualEndMs?: number | null;
  hostId?: string;
  studioId?: string;
  type?: 'per_session' | 'fulltime';
  slotStartMinute?: number | null;
  viewers?: number | null;
  status?: 'running' | 'awaiting_viewers' | 'done';
};

type SessionState = {
  id: number | null;
  studioId: string;
  hostId: string;
  type: 'per_session' | 'fulltime' | 'backup';
  parentSessionId: number | null;
  businessDate: string;
  slotStartMinute: number | null;
  targetEndMs: number | null;
  actualStartMs: number;
  actualEndMs: number | null;
  status: 'running' | 'awaiting_viewers' | 'done';
  viewers: number | null;
  version: number;
};

export type ValidationError = { code: string; message: string };

function stateFromRow(r: AnyRow): SessionState {
  return {
    id: Number(r.id),
    studioId: r.studio_id,
    hostId: r.host_id,
    type: r.type,
    parentSessionId: r.parent_session_id === null ? null : Number(r.parent_session_id),
    businessDate: r.business_date,
    slotStartMinute: r.slot_start_minute === null ? null : Number(r.slot_start_minute),
    targetEndMs: r.target_end_ms === null ? null : Number(r.target_end_ms),
    actualStartMs: Number(r.actual_start_ms),
    actualEndMs: r.actual_end_ms === null ? null : Number(r.actual_end_ms),
    status: r.status,
    viewers: r.viewers === null ? null : Number(r.viewers),
    version: Number(r.version),
  };
}

function stateFromDto(s: AnyRow, version: number): SessionState {
  return {
    id: Number(s.id),
    studioId: s.studioId,
    hostId: s.hostId,
    type: s.type,
    parentSessionId: s.parentSessionId,
    businessDate: s.businessDate,
    slotStartMinute: s.slotStartMinute,
    targetEndMs: s.targetEndMs,
    actualStartMs: s.actualStartMs,
    actualEndMs: s.actualEndMs,
    status: s.status,
    viewers: s.viewers,
    version,
  };
}

function slotForMinute(policy: SlotPolicy, minuteOfDay: number): number | null {
  return validSlotStarts(policy).find((s) => s <= minuteOfDay && minuteOfDay < s + policy.perSessionMinutes) ?? null;
}

function slotForStart(policy: SlotPolicy, startMs: number): number | null {
  const wp = wibParts(startMs);
  const nowSec = wp.minuteOfDay * 60 + wp.secondOfMinute;
  const starts = validSlotStarts(policy);
  const withinWindow = starts.find(
    (s) => nowSec >= (s - policy.earlyToleranceMin) * 60 && nowSec <= (s + policy.lateToleranceMin) * 60,
  );
  return withinWindow ?? slotForMinute(policy, wp.minuteOfDay);
}

async function getPolicy(conn: PoolConnection | ReturnType<typeof getPool>, studioId: string) {
  const rows = await dbQuery<AnyRow>(conn, 'SELECT * FROM studios WHERE id = ? LIMIT 1', [studioId]);
  return rows[0] ? policyOf(rows[0]) : null;
}

async function buildCandidate(
  conn: PoolConnection | ReturnType<typeof getPool>,
  cur: SessionState,
  patch: CorrectionPatch,
): Promise<{ cand: SessionState; errors: ValidationError[] }> {
  const errors: ValidationError[] = [];
  const type = patch.type ?? cur.type;
  if (type === 'backup') {
    errors.push({ code: 'INVALID_TYPE', message: 'Tipe backup tidak dapat diubah dari panel koreksi.' });
    return { cand: cur, errors };
  }
  const startMs = patch.actualStartMs ?? cur.actualStartMs;
  const endMs = patch.actualEndMs !== undefined ? patch.actualEndMs : cur.actualEndMs;
  const hostId = patch.hostId ?? cur.hostId;
  const studioId = patch.studioId ?? cur.studioId;
  const viewers = patch.viewers !== undefined ? patch.viewers : cur.viewers;

  let status: SessionState['status'];
  if (patch.status) status = patch.status;
  else if (endMs === null) status = 'running';
  else if (cur.status === 'running') status = viewers !== null ? 'done' : 'awaiting_viewers';
  else if (cur.status === 'awaiting_viewers') status = viewers !== null ? 'done' : 'awaiting_viewers';
  else status = viewers !== null ? 'done' : 'awaiting_viewers';

  const policy = await getPolicy(conn, studioId);
  if (!policy) errors.push({ code: 'STUDIO_NOT_FOUND', message: 'Studio tidak ditemukan.' });
  const wp = wibParts(startMs);
  const businessDate = wp.dateStr;

  let slotStartMinute: number | null = null;
  let targetEndMs: number | null = null;
  if (type === 'per_session') {
    if (patch.slotStartMinute !== undefined && patch.slotStartMinute !== null) slotStartMinute = patch.slotStartMinute;
    else if (!policy) slotStartMinute = null;
    else if (
      cur.type === 'per_session' &&
      patch.type === undefined &&
      patch.actualStartMs === undefined &&
      (patch.studioId === undefined || patch.studioId === cur.studioId) &&
      cur.slotStartMinute !== null
    ) {
      slotStartMinute = cur.slotStartMinute;
    } else {
      slotStartMinute = slotForStart(policy, startMs);
    }

    if (policy) {
      const per = policy.perSessionMinutes;
      if (
        slotStartMinute === null ||
        (slotStartMinute - policy.openMinute) % per !== 0 ||
        slotStartMinute < policy.openMinute ||
        slotStartMinute + per > policy.closeMinute
      ) {
        errors.push({
          code: 'INVALID_SLOT',
          message: slotStartMinute === null ? 'Waktu mulai tidak berada di slot Per Sesi studio.' : `Awal slot ${minutesToHhmm(slotStartMinute)} di luar jam operasional atau bukan slot nominal.`,
        });
      } else {
        targetEndMs = wibToEpoch(businessDate, slotStartMinute + per);
      }
    }
  }

  const cand: SessionState = {
    ...cur,
    studioId,
    hostId,
    type,
    businessDate,
    slotStartMinute,
    targetEndMs,
    actualStartMs: startMs,
    actualEndMs: endMs,
    status,
    viewers,
  };

  if (endMs !== null && endMs <= startMs) errors.push({ code: 'INVALID_RANGE', message: 'Waktu selesai harus lebih besar dari waktu mulai.' });
  if (startMs > 0 && startMs < 1_000_000_000_000) errors.push({ code: 'INVALID_DATE', message: 'Waktu mulai tidak valid.' });
  if (status === 'running' && endMs !== null) errors.push({ code: 'INVALID_STATUS', message: 'Sesi berjalan tidak boleh memiliki waktu selesai.' });
  if (status !== 'running' && endMs === null) errors.push({ code: 'INVALID_STATUS', message: 'Sesi yang sudah berhenti wajib memiliki waktu selesai.' });
  if (status === 'done' && viewers === null) errors.push({ code: 'VIEWERS_REQUIRED', message: 'Viewers wajib diisi sebelum status menjadi selesai.' });
  if (viewers !== null && (!Number.isInteger(viewers) || viewers < 0)) errors.push({ code: 'INVALID_VIEWERS', message: 'Viewers harus bilangan bulat 0 atau lebih.' });

  return { cand, errors };
}

async function validateCandidate(
  conn: PoolConnection | ReturnType<typeof getPool>,
  curId: number | null,
  cand: SessionState,
  now: number,
  extraMonths: string[] = [],
): Promise<ValidationError[]> {
  const errors: ValidationError[] = [];

  const studioRows = await dbQuery<AnyRow>(conn, 'SELECT * FROM studios WHERE id = ? LIMIT 1', [cand.studioId]);
  const studio = studioRows[0];
  if (!studio || !studio.active) {
    errors.push({ code: 'STUDIO_NOT_FOUND', message: 'Studio tidak ditemukan atau tidak aktif.' });
    return errors;
  }
  if (cand.actualStartMs > now + 60_000) errors.push({ code: 'FUTURE_SESSION', message: 'Koreksi tidak boleh membuat sesi di masa depan.' });
  if (cand.actualEndMs !== null && cand.actualEndMs > now + 60_000) errors.push({ code: 'FUTURE_SESSION', message: 'Waktu selesai tidak boleh di masa depan.' });

  const hostRows = await dbQuery<AnyRow>(conn, 'SELECT id, active FROM users WHERE id = ? LIMIT 1', [cand.hostId]);
  if (!hostRows[0] || !hostRows[0].active) errors.push({ code: 'HOST_NOT_FOUND', message: 'Host pelaksana tidak ditemukan atau tidak aktif.' });
  const access = await dbQuery<AnyRow>(conn, 'SELECT 1 AS ok FROM studio_hosts WHERE studio_id = ? AND user_id = ? LIMIT 1', [cand.studioId, cand.hostId]);
  if (!access[0]) errors.push({ code: 'HOST_NO_ACCESS', message: 'Host tidak memiliki akses ke studio tersebut.' });

  const months = new Set<string>([monthOf(cand.actualStartMs), ...extraMonths]);
  if (cand.actualEndMs !== null) months.add(monthOf(cand.actualEndMs));
  for (const m of months) {
    const rep = await dbQuery<AnyRow>(conn, `SELECT status FROM monthly_reports WHERE month = ? LIMIT 1`, [m]);
    if (rep[0]?.status === 'final') errors.push({ code: 'MONTH_FINAL', message: `Bulan ${m} sudah final. Buka kembali bulan tersebut sebelum mengubah data.` });
  }

  const endLimit = cand.actualEndMs ?? Number.MAX_SAFE_INTEGER;
  const hostOverlap = await dbQuery<AnyRow>(
    conn,
    `SELECT s.id, u.name AS hostName, s.actual_start_ms AS startMs FROM live_sessions s JOIN users u ON u.id = s.host_id
      WHERE s.id <> ? AND s.host_id = ? AND s.actual_start_ms < ? AND (s.actual_end_ms IS NULL OR s.actual_end_ms > ?)
      LIMIT 1`,
    [curId ?? 0, cand.hostId, endLimit, cand.actualStartMs],
  );
  if (hostOverlap[0]) {
    errors.push({
      code: 'HOST_OVERLAP',
      message: `Host ${hostOverlap[0].hostName} sudah memiliki sesi lain pada ${fmtWibTime(Number(hostOverlap[0].startMs))} (sesi #${hostOverlap[0].id}).`,
    });
  }

  if (cand.type !== 'backup') {
    const studioOverlap = await dbQuery<AnyRow>(
      conn,
      `SELECT s.id, u.name AS hostName, s.actual_start_ms AS startMs FROM live_sessions s JOIN users u ON u.id = s.host_id
        WHERE s.id <> ? AND s.studio_id = ? AND s.type <> 'backup'
          AND s.actual_start_ms < ? AND (s.actual_end_ms IS NULL OR s.actual_end_ms > ?)
        LIMIT 1`,
      [curId ?? 0, cand.studioId, endLimit, cand.actualStartMs],
    );
    if (studioOverlap[0]) {
      errors.push({
        code: 'STUDIO_OVERLAP',
        message: `Studio bentrok dengan sesi ${studioOverlap[0].hostName} yang mulai ${fmtWibTime(Number(studioOverlap[0].startMs))} (sesi #${studioOverlap[0].id}).`,
      });
    }
  }

  if (curId !== null) {
    const backups = await dbQuery<AnyRow>(
      conn,
      `SELECT id, actual_start_ms AS startMs, actual_end_ms AS endMs, status FROM live_sessions WHERE parent_session_id = ?`,
      [curId],
    );
    for (const b of backups) {
      const bStart = Number(b.startMs);
      const bEnd = b.endMs === null ? null : Number(b.endMs);
      const outside = bStart < cand.actualStartMs || (cand.actualEndMs !== null && bEnd !== null && bEnd > cand.actualEndMs) || (cand.actualEndMs === null && bEnd !== null);
      if (outside) {
        errors.push({ code: 'BACKUP_OUTSIDE', message: `Rentang backup #${b.id} harus tetap berada di dalam sesi induk.` });
      }
    }
    if ((cand.status !== 'running' || cand.actualEndMs !== null) && backups.some((b) => b.status === 'running' || b.endMs === null)) {
      errors.push({ code: 'BACKUP_ACTIVE', message: 'Hentikan backup yang masih berjalan sebelum mengakhiri sesi utama.' });
    }
  }

  if (cand.type === 'per_session' && cand.slotStartMinute !== null) {
    const per = studio.per_session_minutes === undefined ? null : Number(studio.per_session_minutes);
    if (per !== null && (cand.slotStartMinute - Number(studio.open_minute)) % per !== 0) {
      errors.push({ code: 'INVALID_SLOT', message: `Awal slot ${minutesToHhmm(cand.slotStartMinute)} bukan slot nominal studio.` });
    }
    const dup = await dbQuery<AnyRow>(
      conn,
      `SELECT id FROM live_sessions WHERE id <> ? AND studio_id = ? AND business_date = ? AND slot_start_minute = ? LIMIT 1`,
      [curId ?? 0, cand.studioId, cand.businessDate, cand.slotStartMinute],
    );
    if (dup[0]) {
      errors.push({ code: 'SLOT_TAKEN', message: `Slot ${minutesToHhmm(cand.slotStartMinute)} pada ${cand.businessDate} sudah dipakai sesi #${dup[0].id}.` });
    }
  }

  return errors;
}

async function computePreviewStats(
  conn: PoolConnection | ReturnType<typeof getPool>,
  cur: SessionState | null,
  cand: SessionState,
  now: number,
) {
  const before = { durationMs: 0, orders: 0, gmv: 0 };
  if (cur && cur.id !== null) {
    const oldEnd = cur.actualEndMs ?? now;
    const b = await dbQuery<AnyRow>(conn, `SELECT COUNT(DISTINCT order_id) AS cnt, COALESCE(SUM(gmv), 0) AS gmv FROM orders WHERE session_id = ? AND status_class <> 'tms'`, [cur.id]);
    before.orders = Number(b[0]?.cnt ?? 0);
    before.gmv = Number(b[0]?.gmv ?? 0);
    before.durationMs = Math.max(0, oldEnd - cur.actualStartMs);
  }

  const newEnd = cand.actualEndMs ?? now;
  const rows = await dbQuery<AnyRow>(
    conn,
    `SELECT order_id AS orderId, sku_id AS skuId, gmv, order_time_ms AS orderTimeMs, attribution_method AS method, session_id AS sessionId
       FROM orders WHERE content_type = 'LIVE' AND status_class <> 'tms' AND studio_id = ? AND order_time_ms >= ? AND order_time_ms < ?
        AND (attribution_method IS NULL OR attribution_method = 'auto')`,
    [cand.studioId, cand.actualStartMs, newEnd],
  );
  const backups = cand.id
    ? await dbQuery<AnyRow>(
        conn,
        `SELECT id, host_id AS hostId, actual_start_ms AS startMs, actual_end_ms AS endMs, status FROM live_sessions
          WHERE parent_session_id = ? AND status = 'done' AND actual_end_ms IS NOT NULL`,
        [cand.id],
      )
    : [];
  const hostRows = await dbQuery<AnyRow>(conn, 'SELECT id, name FROM users WHERE id IN (?)', [[cand.hostId, ...new Set(backups.map((b) => b.hostId))]]);
  const hostName = (id: string) => hostRows.find((h) => h.id === id)?.name ?? id;

  const byHostMap = new Map<string, { hostId: string; hostName: string; orders: number; gmv: number }>();
  const byHostOrders = new Map<string, Set<string>>();
  const addToHost = (hostId: string, orderId: string, gmv: number) => {
    const entry = byHostMap.get(hostId) ?? { hostId, hostName: hostName(hostId), orders: 0, gmv: 0 };
    const seen = byHostOrders.get(hostId) ?? new Set<string>();
    seen.add(orderId);
    byHostOrders.set(hostId, seen);
    entry.orders = seen.size;
    entry.gmv += gmv;
    byHostMap.set(hostId, entry);
  };
  let afterGmv = 0;
  const afterOrders = new Set<string>();
  for (const o of rows) {
    const t = Number(o.orderTimeMs);
    const backup = backups.find((b) => Number(b.startMs) <= t && t < Number(b.endMs));
    const orderKey = String(o.orderId);
    addToHost(backup ? backup.hostId : cand.hostId, orderKey, Number(o.gmv));
    afterOrders.add(orderKey);
    afterGmv += Number(o.gmv);
  }
  // Orders currently attributed to this session but now outside the new range stop counting.
  const after = {
    durationMs: Math.max(0, newEnd - cand.actualStartMs),
    orders: cand.status === 'done' ? afterOrders.size : 0,
    gmv: cand.status === 'done' ? afterGmv : 0,
    byHost: cand.status === 'done' ? [...byHostMap.values()] : [],
  };

  let unlinkedAfter = 0;
  if (cand.status === 'done') {
    const un = await dbQuery<AnyRow>(
      conn,
      `SELECT COUNT(DISTINCT order_id) AS cnt FROM orders WHERE content_type = 'LIVE' AND status_class <> 'tms' AND studio_id = ? AND session_id IS NULL
         AND order_time_ms >= ? AND order_time_ms < ?`,
      [cand.studioId, cand.actualStartMs, newEnd],
    );
    unlinkedAfter = Number(un[0]?.cnt ?? 0);
  } else {
    const un = await dbQuery<AnyRow>(
      conn,
      `SELECT COUNT(DISTINCT order_id) AS cnt FROM orders WHERE content_type = 'LIVE' AND status_class <> 'tms' AND studio_id = ? AND order_time_ms >= ? AND order_time_ms < ?`,
      [cand.studioId, cand.actualStartMs, newEnd],
    );
    unlinkedAfter = Number(un[0]?.cnt ?? 0);
  }

  const affectedRows = await dbQuery<AnyRow>(
    conn,
    `SELECT DISTINCT o.session_id AS sessionId, u.name AS hostName
       FROM orders o LEFT JOIN live_sessions s ON s.id = o.session_id LEFT JOIN users u ON u.id = s.host_id
      WHERE o.session_id IS NOT NULL AND o.session_id <> ? AND o.status_class <> 'tms'
        AND ((o.studio_id = ? AND o.order_time_ms >= ? AND o.order_time_ms < ?)
          OR (o.studio_id = ? AND o.order_time_ms >= ? AND o.order_time_ms < ?))`,
    [cur?.id ?? 0, cur?.studioId ?? '', cur?.actualStartMs ?? 0, cur ? cur.actualEndMs ?? now : 0, cand.studioId, cand.actualStartMs, newEnd],
  );

  const manualOutsideRows = cur?.id
    ? await dbQuery<AnyRow>(
        conn,
        `SELECT order_id AS orderId, sku_id AS skuId, gmv, order_time_ms AS orderTimeMs FROM orders
          WHERE session_id = ? AND attribution_method = 'manual'
            AND (order_time_ms < ? OR order_time_ms >= ? OR studio_id <> ?)`,
        [cur.id, cand.actualStartMs, newEnd, cand.studioId],
      )
    : [];

  return {
    before,
    after,
    diff: { orders: after.orders - before.orders, gmv: after.gmv - before.gmv, durationMs: after.durationMs - before.durationMs },
    unlinkedAfter,
    affectedSessions: affectedRows.map((r) => ({ sessionId: Number(r.sessionId), hostName: r.hostName ?? '—' })),
    manualConflictsAfter: manualOutsideRows.map((r) => ({ orderId: r.orderId, skuId: r.skuId, gmv: Number(r.gmv), orderTimeMs: Number(r.orderTimeMs) })),
  };
}

export async function previewCorrection(sessionId: number, patch: CorrectionPatch, now: number) {
  const pool = getPool();
  const rows = await dbQuery<AnyRow>(pool, 'SELECT * FROM live_sessions WHERE id = ? LIMIT 1', [sessionId]);
  if (!rows[0]) throw notFound('Sesi tidak ditemukan.');
  const cur = stateFromRow(rows[0]);
  if (cur.type === 'backup') throw badRequest('BACKUP_SESSION', 'Gunakan akhir backup admin untuk mengubah sesi backup.');
  const { cand, errors } = await buildCandidate(pool, cur, patch);
  const dbErrors = errors.some((e) => e.code === 'STUDIO_NOT_FOUND') ? [] : await validateCandidate(pool, cur.id, cand, now, [monthOf(cur.actualStartMs)]);
  const allErrors = [...errors, ...dbErrors];
  const stats = await computePreviewStats(pool, cur, cand, now);
  const studioName = (await getPolicy(pool, cand.studioId))?.name ?? cand.studioId;
  const hostRow = await dbQuery<AnyRow>(pool, 'SELECT name FROM users WHERE id = ? LIMIT 1', [cand.hostId]);
  const hostName = hostRow[0]?.name ?? cand.hostId;

  return {
    valid: allErrors.length === 0,
    errors: allErrors,
    before: { ...stats.before, hostName: cur.hostId === cand.hostId ? hostName : undefined },
    after: stats.after,
    diff: stats.diff,
    unlinkedAfter: stats.unlinkedAfter,
    affectedSessions: stats.affectedSessions,
    manualConflictsAfter: stats.manualConflictsAfter,
    candidate: {
      studioId: cand.studioId,
      studioName,
      hostId: cand.hostId,
      hostName,
      type: cand.type,
      businessDate: cand.businessDate,
      slotStartMinute: cand.slotStartMinute,
      targetEndMs: cand.targetEndMs,
      actualStartMs: cand.actualStartMs,
      actualEndMs: cand.actualEndMs,
      status: cand.status,
      viewers: cand.viewers,
    },
  };
}

function throwCorrectionError(errors: ValidationError[]): never {
  const first = errors[0];
  const status = first.code === 'MONTH_FINAL' || first.code === 'HOST_OVERLAP' || first.code === 'STUDIO_OVERLAP' || first.code === 'SLOT_TAKEN' || first.code === 'BACKUP_OUTSIDE' || first.code === 'BACKUP_ACTIVE' ? 409 : 400;
  throw new AppError(status, first.code, first.message, { errors });
}

export async function applyCorrection(
  admin: SessionUser,
  sessionId: number,
  patch: CorrectionPatch,
  reasonRaw: string,
  expectedVersion: number,
  now: number,
) {
  const reason = reasonRaw.trim();
  if (!reason) throw badRequest('REASON_REQUIRED', 'Alasan koreksi wajib diisi.');
  const pool = getPool();
  const pre = await dbQuery<AnyRow>(pool, 'SELECT * FROM live_sessions WHERE id = ? LIMIT 1', [sessionId]);
  if (!pre[0]) throw notFound('Sesi tidak ditemukan.');
  if (pre[0].type === 'backup') throw badRequest('BACKUP_SESSION', 'Gunakan akhir backup admin untuk mengubah sesi backup.');
  const preState = stateFromRow(pre[0]);
  const studioIds = [...new Set([preState.studioId, patch.studioId ?? preState.studioId])].sort();
  const userIds = [...new Set([preState.hostId, patch.hostId ?? preState.hostId])].sort();

  await withTransaction(async (conn) => {
    // Consistent lock order: studios, users, then session (same order as startSession).
    await dbQuery(conn, 'SELECT id FROM studios WHERE id IN (?) ORDER BY id FOR UPDATE', [studioIds]);
    await dbQuery(conn, 'SELECT id FROM users WHERE id IN (?) ORDER BY id FOR UPDATE', [userIds]);
    const rows = await dbQuery<AnyRow>(conn, 'SELECT * FROM live_sessions WHERE id = ? FOR UPDATE', [sessionId]);
    const curRow = rows[0];
    if (!curRow) throw notFound('Sesi tidak ditemukan.');
    const cur = stateFromRow(curRow);
    if (cur.version !== expectedVersion) throw conflict('STALE_VERSION', 'Sesi sudah berubah sejak panel dibuka. Muat ulang data sebelum menyimpan.');

    const { cand, errors } = await buildCandidate(conn, cur, patch);
    if (errors.length === 0) {
      const months = [monthOf(cur.actualStartMs), monthOf(cand.actualStartMs)];
      if (cur.actualEndMs !== null) months.push(monthOf(cur.actualEndMs));
      if (cand.actualEndMs !== null) months.push(monthOf(cand.actualEndMs));
      await lockMonths(conn, months);
      errors.push(...(await validateCandidate(conn, cur.id, cand, now, [monthOf(cur.actualStartMs)])));
    }
    if (errors.length > 0) throwCorrectionError(errors);

    const beforeState = { ...cur, studioName: (await getPolicy(conn, cur.studioId))?.name ?? cur.studioId };
    const afterState = { ...cand, studioName: (await getPolicy(conn, cand.studioId))?.name ?? cand.studioId };

    await dbExecute(
      conn,
      `UPDATE live_sessions
          SET studio_id = ?, host_id = ?, type = ?, business_date = ?, slot_start_minute = ?, target_end_ms = ?,
              actual_start_ms = ?, actual_end_ms = ?, status = ?, viewers = ?, verified = 0,
              version = version + 1, updated_at = ?
        WHERE id = ? AND version = ?`,
      [
        cand.studioId,
        cand.hostId,
        cand.type,
        cand.businessDate,
        cand.slotStartMinute,
        cand.targetEndMs,
        cand.actualStartMs,
        cand.actualEndMs,
        cand.status,
        cand.viewers,
        now,
        sessionId,
        expectedVersion,
      ],
    );
    if (cand.studioId !== cur.studioId || cand.businessDate !== cur.businessDate) {
      await dbExecute(conn, 'UPDATE live_sessions SET studio_id = ?, business_date = ?, updated_at = ? WHERE parent_session_id = ?', [
        cand.studioId,
        cand.businessDate,
        now,
        sessionId,
      ]);
    }

    await dbExecute(
      conn,
      `INSERT INTO session_corrections (session_id, admin_id, action, reason, before_json, after_json, created_at)
       VALUES (?, ?, 'edit', ?, ?, ?, ?)`,
      [sessionId, admin.id, reason, JSON.stringify(beforeState), JSON.stringify(afterState), now],
    );
    await writeAudit(
      conn,
      admin,
      'session.correct',
      'session',
      String(sessionId),
      { reason, before: beforeState, after: afterState, status: cand.status },
      now,
    );

    const oldEnd = cur.actualEndMs ?? now;
    const newEnd = cand.actualEndMs ?? now;
    await reattributeRange(conn, cur.studioId, cur.actualStartMs, oldEnd, now);
    await reattributeRange(conn, cand.studioId, cand.actualStartMs, newEnd, now);
    if (cur.id !== null) {
      await dbExecute(conn, 'UPDATE live_sessions SET verified = 0 WHERE id = ? AND verified = 1', [sessionId]);
    }
  });

  return getSessionDetail(sessionId, now);
}

export type MissedSessionInput = {
  studioId: string;
  hostId: string;
  type: 'per_session' | 'fulltime';
  actualStartMs: number;
  actualEndMs: number;
  viewers?: number | null;
  reason: string;
};

export async function createMissedSession(admin: SessionUser, input: MissedSessionInput, now: number) {
  const reason = input.reason.trim();
  if (!reason) throw badRequest('REASON_REQUIRED', 'Alasan sesi terlewat wajib diisi.');
  const viewers = input.viewers === undefined ? null : input.viewers;
  if (viewers !== null && (!Number.isInteger(viewers) || viewers < 0)) throw badRequest('INVALID_VIEWERS', 'Viewers harus bilangan bulat 0 atau lebih.');

  const id = await withTransaction(async (conn) => {
    await dbQuery(conn, 'SELECT id FROM studios WHERE id = ? FOR UPDATE', [input.studioId]);
    await dbQuery(conn, 'SELECT id FROM users WHERE id = ? FOR UPDATE', [input.hostId]);
    const policy = await getPolicy(conn, input.studioId);
    if (!policy) throw badRequest('STUDIO_NOT_FOUND', 'Studio tidak ditemukan.');
    if ((input.type === 'per_session' && !policy.allowPerSession) || (input.type === 'fulltime' && !policy.allowFulltime)) {
      throw badRequest('TYPE_NOT_ALLOWED', 'Tipe live ini tidak diizinkan di studio tersebut.');
    }

    const status: SessionState['status'] = viewers !== null ? 'done' : 'awaiting_viewers';
    const wp = wibParts(input.actualStartMs);
    let slotStartMinute: number | null = null;
    let targetEndMs: number | null = null;
    if (input.type === 'per_session') {
      slotStartMinute = slotForStart(policy, input.actualStartMs);
      targetEndMs = slotStartMinute === null ? null : wibToEpoch(wp.dateStr, slotStartMinute + policy.perSessionMinutes);
    }
    const cand: SessionState = {
      id: null,
      studioId: input.studioId,
      hostId: input.hostId,
      type: input.type,
      parentSessionId: null,
      businessDate: wp.dateStr,
      slotStartMinute,
      targetEndMs,
      actualStartMs: input.actualStartMs,
      actualEndMs: input.actualEndMs,
      status,
      viewers,
      version: 1,
    };
    const errors: ValidationError[] = [];
    if (input.actualEndMs <= input.actualStartMs) errors.push({ code: 'INVALID_RANGE', message: 'Waktu selesai harus lebih besar dari waktu mulai.' });
    if (input.type === 'per_session' && (slotStartMinute === null || slotStartMinute < policy.openMinute || slotStartMinute + policy.perSessionMinutes > policy.closeMinute)) {
      errors.push({ code: 'INVALID_SLOT', message: 'Sesi di luar jam operasional studio.' });
    }
    if (errors.length === 0) {
      const months = [monthOf(cand.actualStartMs)];
      if (cand.actualEndMs !== null) months.push(monthOf(cand.actualEndMs));
      await lockMonths(conn, months);
      errors.push(...(await validateCandidate(conn, null, cand, now)));
    }
    if (errors.length > 0) throwCorrectionError(errors);

    try {
      const res = await dbExecute(
        conn,
        `INSERT INTO live_sessions
           (studio_id, host_id, type, parent_session_id, business_date, slot_start_minute, target_end_ms,
            actual_start_ms, actual_end_ms, status, viewers, verified, source, note, version, created_by, created_at, updated_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 0, 'manual', ?, 1, ?, ?, ?)`,
        [
          cand.studioId,
          cand.hostId,
          cand.type,
          cand.businessDate,
          cand.slotStartMinute,
          cand.targetEndMs,
          cand.actualStartMs,
          cand.actualEndMs,
          cand.status,
          cand.viewers,
          reason,
          admin.id,
          now,
          now,
        ],
      );
      const newId = Number(res.insertId);
      await dbExecute(
        conn,
        `INSERT INTO session_corrections (session_id, admin_id, action, reason, before_json, after_json, created_at)
         VALUES (?, ?, 'create_missed', ?, NULL, ?, ?)`,
        [newId, admin.id, reason, JSON.stringify(cand), now],
      );
      await writeAudit(conn, admin, 'session.create_missed', 'session', String(newId), { reason, candidate: cand }, now);
      await reattributeRange(conn, cand.studioId, cand.actualStartMs, cand.actualEndMs ?? now, now);
      return newId;
    } catch (err: any) {
      if (err?.code === 'ER_DUP_ENTRY') throw conflict('SLOT_TAKEN', 'Slot untuk sesi ini sudah dipakai sesi lain.');
      throw err;
    }
  });

  return getSessionDetail(id, now);
}

export type AssignOrderInput = { orderId: string; skuId: string; sessionId: number; reason: string };

export async function assignOrderManual(admin: SessionUser, input: AssignOrderInput, now: number) {
  const reason = input.reason.trim();
  if (!reason) throw badRequest('REASON_REQUIRED', 'Alasan penetapan manual wajib diisi.');

  return withTransaction(async (conn) => {
    const previewRows = await dbQuery<AnyRow>(conn, 'SELECT order_id, content_type, order_time_ms FROM orders WHERE order_id = ? AND sku_id = ? LIMIT 1', [
      input.orderId,
      input.skuId,
    ]);
    const preview = previewRows[0];
    if (!preview) throw notFound('Pesanan tidak ditemukan.');
    if (preview.content_type !== 'LIVE') throw badRequest('NOT_LIVE_ORDER', 'Penetapan manual hanya untuk pesanan LIVE.');
    const sessionRows = await dbQuery<AnyRow>(conn, 'SELECT * FROM live_sessions WHERE id = ? FOR UPDATE', [input.sessionId]);
    const s = sessionRows[0];
    if (!s) throw notFound('Sesi tidak ditemukan.');
    await lockMonths(conn, [monthOf(Number(preview.order_time_ms))]);
    const orderRows = await dbQuery<AnyRow>(conn, 'SELECT * FROM orders WHERE order_id = ? AND sku_id = ? FOR UPDATE', [input.orderId, input.skuId]);
    const order = orderRows[0];
    if (!order) throw notFound('Pesanan tidak ditemukan.');
    if (order.content_type !== 'LIVE') throw badRequest('NOT_LIVE_ORDER', 'Penetapan manual hanya untuk pesanan LIVE.');
    if (s.type === 'backup') throw badRequest('BACKUP_SESSION', 'Penetapan hanya ke sesi utama.');
    if (s.status !== 'done') throw conflict('SESSION_NOT_DONE', 'Penetapan manual hanya ke sesi yang sudah selesai.');
    if (Number(s.verified) === 1) throw conflict('SESSION_VERIFIED', 'Sesi sudah terverifikasi. Batalkan verifikasi sebelum menetapkan ulang.');
    if (order.studio_id && order.studio_id !== s.studio_id) throw badRequest('STUDIO_MISMATCH', 'Studio pesanan dan sesi harus sama.');
    const t = Number(order.order_time_ms);
    if (t < Number(s.actual_start_ms) || t >= Number(s.actual_end_ms)) {
      throw badRequest('ORDER_OUTSIDE_SESSION', 'Waktu pesanan di luar rentang sesi. Koreksi waktu sesi terlebih dahulu.');
    }

    const backups = await dbQuery<AnyRow>(
      conn,
      `SELECT host_id AS hostId, actual_start_ms AS startMs, actual_end_ms AS endMs FROM live_sessions
        WHERE parent_session_id = ? AND status = 'done' AND actual_end_ms IS NOT NULL`,
      [input.sessionId],
    );
    const cover = backups.find((b) => Number(b.startMs) <= t && t < Number(b.endMs));
    const performerId: string = cover ? cover.hostId : s.host_id;

    const before = {
      sessionId: order.session_id === null ? null : Number(order.session_id),
      actualHostId: order.actual_host_id,
      method: order.attribution_method,
      reason: order.attribution_reason,
    };
    await dbExecute(
      conn,
      `UPDATE orders SET studio_id = COALESCE(studio_id, ?), session_id = ?, actual_host_id = ?, attribution_method = 'manual', attribution_reason = ?,
              attributed_at = ?, updated_at = ? WHERE order_id = ? AND sku_id = ?`,
      [s.studio_id, input.sessionId, performerId, reason, now, now, input.orderId, input.skuId],
    );
    if (before.sessionId !== null && before.sessionId !== input.sessionId) {
      await dbExecute(conn, 'UPDATE live_sessions SET verified = 0, updated_at = ? WHERE id = ? AND verified = 1', [now, before.sessionId]);
    }
    await dbExecute(
      conn,
      `INSERT INTO session_corrections (session_id, admin_id, action, reason, before_json, after_json, created_at)
       VALUES (?, ?, 'assign_order', ?, ?, ?, ?)`,
      [
        input.sessionId,
        admin.id,
        reason,
        JSON.stringify({ ...before, orderId: input.orderId, skuId: input.skuId }),
        JSON.stringify({ orderId: input.orderId, skuId: input.skuId, sessionId: input.sessionId, actualHostId: performerId }),
        now,
      ],
    );
    await writeAudit(conn, admin, 'order.assign_manual', 'order', `${input.orderId}:${input.skuId}`, { sessionId: input.sessionId, actualHostId: performerId, reason }, now);
    return { orderId: input.orderId, skuId: input.skuId, sessionId: input.sessionId, actualHostId: performerId, method: 'manual' };
  });
}

export async function deleteSession(admin: SessionUser, sessionId: number, now: number) {
  return withTransaction(async (conn) => {
    const rows = await dbQuery<AnyRow>(conn, 'SELECT * FROM live_sessions WHERE id = ? FOR UPDATE', [sessionId]);
    const session = rows[0];
    if (!session) throw notFound('Sesi tidak ditemukan.');
    const children = await dbQuery<AnyRow>(conn, 'SELECT * FROM live_sessions WHERE parent_session_id = ? FOR UPDATE', [sessionId]);
    const all = [session, ...children];
    const ids = all.map((s) => Number(s.id));
    const months = new Set<string>();
    for (const s of all) {
      months.add(String(s.business_date).slice(0, 7));
      months.add(monthOf(Number(s.actual_start_ms)));
      if (s.actual_end_ms !== null) months.add(monthOf(Number(s.actual_end_ms)));
    }
    await lockMonths(conn, [...months]);

    const linkedOrders = await dbQuery<AnyRow>(conn, 'SELECT order_id AS orderId FROM orders WHERE session_id IN (?) FOR UPDATE', [ids]);
    await dbExecute(
      conn,
      `UPDATE orders SET session_id = NULL, actual_host_id = NULL, attribution_method = NULL, attribution_reason = NULL,
              attributed_at = NULL, updated_at = ? WHERE session_id IN (?)`,
      [now, ids],
    );
    await dbExecute(conn, 'DELETE FROM session_corrections WHERE session_id IN (?)', [ids]);
    if (children.length > 0) {
      await dbExecute(conn, 'DELETE FROM live_sessions WHERE id IN (?)', [children.map((c) => Number(c.id))]);
    }
    await dbExecute(conn, 'DELETE FROM live_sessions WHERE id = ?', [sessionId]);
    await writeAudit(
      conn,
      admin,
      'session.delete',
      'session',
      String(sessionId),
      {
        deletedIds: ids,
        backupsDeleted: children.length,
        linkedOrderLines: linkedOrders.length,
        session: {
          id: Number(session.id),
          studioId: session.studio_id,
          hostId: session.host_id,
          type: session.type,
          parentSessionId: session.parent_session_id === null ? null : Number(session.parent_session_id),
          businessDate: session.business_date,
          slotStartMinute: session.slot_start_minute === null ? null : Number(session.slot_start_minute),
          actualStartMs: Number(session.actual_start_ms),
          actualEndMs: session.actual_end_ms === null ? null : Number(session.actual_end_ms),
          status: session.status,
          viewers: session.viewers === null ? null : Number(session.viewers),
          verified: Boolean(session.verified),
          source: session.source,
          note: session.note,
        },
      },
      now,
    );
    const spans = new Map<string, { min: number; max: number }>();
    for (const s of all) {
      const cur = spans.get(s.studio_id) ?? { min: Number(s.actual_start_ms), max: Number(s.actual_end_ms ?? now) };
      cur.min = Math.min(cur.min, Number(s.actual_start_ms));
      cur.max = Math.max(cur.max, Number(s.actual_end_ms ?? now));
      spans.set(s.studio_id, cur);
    }
    for (const [studioId, span] of spans) {
      await reattributeRange(conn, studioId, span.min, span.max, now);
    }
    return { id: sessionId, deletedIds: ids, backupsDeleted: children.length, unlinkedOrderLines: linkedOrders.length };
  });
}

