import crypto from 'node:crypto';
import type { PoolConnection } from 'mysql2/promise';
import { dbExecute, dbQuery, getPool, withTransaction, badRequest, conflict, forbidden, notFound } from '@/lib/db';
import { DAY_MS, MINUTE_MS, wibParts, wibToEpoch, minutesToHhmm, fmtWibTime, fmtWibDate, monthOf } from '@/lib/time';
import { formatRupiah } from '@/lib/money';
import { resolveSlot, type SlotDecision, type SlotPolicy } from './slot-engine';
import { computeDurations } from './duration-engine';
import { lockMonths } from '@/modules/reports/report-service';
import type { SessionUser } from '@/lib/auth';

type AnyRow = Record<string, any>;

export type LiveType = 'per_session' | 'fulltime';

export type SessionDto = {
  id: number;
  studioId: string;
  studioName: string;
  hostId: string;
  hostName: string;
  hostInitials: string;
  type: 'per_session' | 'fulltime' | 'backup';
  parentSessionId: number | null;
  businessDate: string;
  slotStartMinute: number | null;
  targetEndMs: number | null;
  actualStartMs: number;
  actualEndMs: number | null;
  status: 'running' | 'awaiting_viewers' | 'done';
  viewers: number | null;
  verified: boolean;
  source: 'live' | 'manual';
  note: string | null;
  version: number;
};

const SESSION_SELECT = `
  SELECT s.id, s.studio_id AS studioId, st.name AS studioName, s.host_id AS hostId, u.name AS hostName, u.initials AS hostInitials,
         s.type, s.parent_session_id AS parentSessionId, s.business_date AS businessDate, s.slot_start_minute AS slotStartMinute,
         s.target_end_ms AS targetEndMs, s.actual_start_ms AS actualStartMs, s.actual_end_ms AS actualEndMs, s.status, s.viewers,
         s.verified, s.source, s.note, s.version
    FROM live_sessions s
    JOIN studios st ON st.id = s.studio_id
    JOIN users u ON u.id = s.host_id`;

const SESSION_LOCK_SELECT = `
  SELECT s.id, s.studio_id AS studioId, s.host_id AS hostId, s.type, s.parent_session_id AS parentSessionId,
         s.business_date AS businessDate, s.slot_start_minute AS slotStartMinute, s.target_end_ms AS targetEndMs,
         s.actual_start_ms AS actualStartMs, s.actual_end_ms AS actualEndMs, s.status, s.viewers, s.verified,
         s.source, s.note, s.version
    FROM live_sessions s`;

export function toSessionDto(row: AnyRow): SessionDto {
  return {
    id: Number(row.id),
    studioId: row.studioId,
    studioName: row.studioName,
    hostId: row.hostId,
    hostName: row.hostName,
    hostInitials: row.hostInitials,
    type: row.type,
    parentSessionId: row.parentSessionId === null ? null : Number(row.parentSessionId),
    businessDate: row.businessDate,
    slotStartMinute: row.slotStartMinute === null ? null : Number(row.slotStartMinute),
    targetEndMs: row.targetEndMs === null ? null : Number(row.targetEndMs),
    actualStartMs: Number(row.actualStartMs),
    actualEndMs: row.actualEndMs === null ? null : Number(row.actualEndMs),
    status: row.status,
    viewers: row.viewers === null ? null : Number(row.viewers),
    verified: Boolean(row.verified),
    source: row.source,
    note: row.note ?? null,
    version: Number(row.version),
  };
}

export async function getSessionDto(conn: PoolConnection | ReturnType<typeof getPool>, id: number): Promise<SessionDto> {
  const rows = await dbQuery<AnyRow>(conn, `${SESSION_SELECT} WHERE s.id = ? LIMIT 1`, [id]);
  if (!rows[0]) throw notFound('Sesi tidak ditemukan.');
  return toSessionDto(rows[0]);
}

export function policyOf(studio: AnyRow): SlotPolicy & { id: string; name: string } {
  return {
    id: studio.id,
    name: studio.name,
    openMinute: Number(studio.openMinute ?? studio.open_minute),
    closeMinute: Number(studio.closeMinute ?? studio.close_minute),
    earlyToleranceMin: Number(studio.earlyToleranceMin ?? studio.early_tolerance_min ?? 10),
    lateToleranceMin: Number(studio.lateToleranceMin ?? studio.late_tolerance_min ?? 15),
    perSessionMinutes: Number(studio.perSessionMinutes ?? studio.per_session_minutes ?? 60),
    allowPerSession: Boolean(studio.allowPerSession ?? studio.allow_per_session ?? 1),
    allowFulltime: Boolean(studio.allowFulltime ?? studio.allow_fulltime ?? 1),
  };
}

async function getStudio(conn: PoolConnection | ReturnType<typeof getPool>, studioId: string): Promise<AnyRow> {
  const rows = await dbQuery<AnyRow>(conn, 'SELECT * FROM studios WHERE id = ? LIMIT 1', [studioId]);
  if (!rows[0]) throw notFound('Studio tidak ditemukan.');
  return rows[0];
}

async function hasStudioAccess(conn: PoolConnection | ReturnType<typeof getPool>, userId: string, studioId: string): Promise<boolean> {
  const rows = await dbQuery<AnyRow>(conn, 'SELECT 1 AS ok FROM studio_hosts WHERE user_id = ? AND studio_id = ? LIMIT 1 FOR UPDATE', [userId, studioId]);
  return rows.length > 0;
}

async function findOpenSession(conn: PoolConnection | ReturnType<typeof getPool>, userId: string, forUpdate = false): Promise<AnyRow | null> {
  const rows = await dbQuery<AnyRow>(
    conn,
    `SELECT id, type, studio_id AS studioId, host_id AS hostId, status FROM live_sessions
      WHERE host_id = ? AND status IN ('running','awaiting_viewers') ORDER BY id DESC LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
    [userId],
  );
  return rows[0] ?? null;
}

const IDEMPOTENCY_TTL_MS = 30 * DAY_MS;

/**
 * Idempotent transaction runner: the same (user, action, key) returns the first stored response
 * instead of creating a second session when a click is retried after a lost connection.
 */
async function runIdempotent<T>(
  userId: string,
  action: string,
  key: string | undefined,
  now: number,
  fn: (conn: PoolConnection) => Promise<T>,
): Promise<T> {
  const keyHash = key ? crypto.createHash('sha256').update(`${userId}|${action}|${key}`).digest('hex') : null;
  if (!keyHash) return withTransaction((conn) => fn(conn));
  // Cleanup runs outside the transaction: a range DELETE keeps gap locks that can deadlock with concurrent reservations.
  await dbExecute(getPool(), 'DELETE FROM idempotency_keys WHERE created_at < ?', [now - IDEMPOTENCY_TTL_MS]);
  return withTransaction(async (conn) => {
    // Reserve the key before running fn so a concurrent transaction with the same key waits on
    // the unique primary key instead of both running fn; the placeholder is replaced before commit
    // and disappears on rollback.
    let reserved = false;
    try {
      await dbExecute(conn, 'INSERT INTO idempotency_keys (key_hash, user_id, action, response_json, created_at) VALUES (?, ?, ?, ?, ?)', [
        keyHash,
        userId,
        action,
        '{}',
        now,
      ]);
      reserved = true;
    } catch (err: any) {
      if (err?.code !== 'ER_DUP_ENTRY') throw err;
    }
    if (!reserved) {
      const rows = await dbQuery<AnyRow>(conn, 'SELECT response_json FROM idempotency_keys WHERE key_hash = ? LIMIT 1 FOR UPDATE', [keyHash]);
      if (rows[0]) {
        const stored = rows[0].response_json;
        return (typeof stored === 'string' ? JSON.parse(stored) : stored) as T;
      }
      await dbExecute(conn, 'INSERT INTO idempotency_keys (key_hash, user_id, action, response_json, created_at) VALUES (?, ?, ?, ?, ?)', [
        keyHash,
        userId,
        action,
        '{}',
        now,
      ]);
    }
    const result = await fn(conn);
    await dbExecute(conn, 'UPDATE idempotency_keys SET response_json = ? WHERE key_hash = ?', [JSON.stringify(result), keyHash]);
    return result;
  });
}

// ---------------------------------------------------------------- host home

export type HostStudioState = 'available' | 'live' | 'backed_up' | 'closed';

export type HostStudioView = {
  id: string;
  name: string;
  openMinute: number;
  closeMinute: number;
  perSessionMinutes: number;
  earlyToleranceMin: number;
  lateToleranceMin: number;
  allowPerSession: boolean;
  allowFulltime: boolean;
  state: HostStudioState;
  decision: SlotDecision;
  activeMain: { id: number; hostId: string; hostName: string; type: string; startedAtMs: number; backupHostName: string | null } | null;
  coverEligible: boolean;
  coverReason: string | null;
};

export type ContinueInfo = {
  available: boolean;
  nextStartMinute: number | null;
  targetEndMinute: number | null;
  waitUntilMinute: number | null;
  message: string;
};

export type HostHome = {
  serverNow: number;
  studios: HostStudioView[];
  activeSession: (SessionDto & {
    activeBackup?: { id: number; hostId: string; hostName: string; actualStartMs: number } | null;
    parent?: SessionDto | null;
    continueInfo?: ContinueInfo | null;
  }) | null;
};

export function computeContinueInfo(session: SessionDto, policy: SlotPolicy, now: number, backupActive: boolean): ContinueInfo {
  if (session.type !== 'per_session' || session.slotStartMinute === null) {
    return { available: false, nextStartMinute: null, targetEndMinute: null, waitUntilMinute: null, message: 'Lanjut hanya tersedia untuk Per Sesi.' };
  }
  const nextStart = session.slotStartMinute + policy.perSessionMinutes;
  const nextEnd = nextStart + policy.perSessionMinutes;
  const waitUntil = nextStart - policy.earlyToleranceMin;
  if (nextEnd > policy.closeMinute) {
    return { available: false, nextStartMinute: null, targetEndMinute: null, waitUntilMinute: null, message: 'Sudah tidak ada slot berikutnya sebelum studio tutup.' };
  }
  const decision = resolveSlot(wibParts(now).minuteOfDay, wibParts(now).secondOfMinute, policy);
  if (decision.canStartPerSession && decision.slot?.startMinute === nextStart) {
    if (backupActive) {
      return { available: false, nextStartMinute: nextStart, targetEndMinute: nextEnd, waitUntilMinute: waitUntil, message: 'Backup sedang aktif. Hentikan backup sebelum lanjut.' };
    }
    return {
      available: true,
      nextStartMinute: nextStart,
      targetEndMinute: nextEnd,
      waitUntilMinute: waitUntil,
      message: `Lanjut ke slot ${minutesToHhmm(nextStart)}–${minutesToHhmm(nextEnd)}.`,
    };
  }
  if (wibParts(now).minuteOfDay * 60 + wibParts(now).secondOfMinute < waitUntil * 60) {
    return {
      available: false,
      nextStartMinute: nextStart,
      targetEndMinute: nextEnd,
      waitUntilMinute: waitUntil,
      message: `Lanjut tersedia mulai pukul ${minutesToHhmm(waitUntil)} untuk slot ${minutesToHhmm(nextStart)}.`,
    };
  }
  return {
    available: false,
    nextStartMinute: nextStart,
    targetEndMinute: nextEnd,
    waitUntilMinute: waitUntil,
    message: `Jendela lanjut ke slot ${minutesToHhmm(nextStart)} sudah lewat. Akhiri sesi lalu mulai slot yang berlaku.`,
  };
}

export async function getHostHome(user: SessionUser, now: number): Promise<HostHome> {
  const pool = getPool();
  const studioRows = await dbQuery<AnyRow>(
    pool,
    `SELECT st.* FROM studios st JOIN studio_hosts sh ON sh.studio_id = st.id
      WHERE sh.user_id = ? AND st.active = 1 ORDER BY st.sort_order, st.name`,
    [user.id],
  );
  const runningMains = await dbQuery<AnyRow>(
    pool,
    `${SESSION_SELECT} WHERE s.type <> 'backup' AND s.status = 'running' ORDER BY s.id DESC`,
  );
  const runningBackups = await dbQuery<AnyRow>(
    pool,
    `${SESSION_SELECT} WHERE s.type = 'backup' AND s.status = 'running' ORDER BY s.id DESC`,
  );
  const wp = wibParts(now);
  const open = await findOpenSession(pool, user.id);
  const studios: HostStudioView[] = studioRows.map((st) => {
    const policy = policyOf(st);
    const decision = resolveSlot(wp.minuteOfDay, wp.secondOfMinute, policy);
    const main = runningMains.find((m) => m.studioId === st.id) ?? null;
    const backup = main ? runningBackups.find((b) => Number(b.parentSessionId) === Number(main.id)) ?? null : null;
    let state: HostStudioState;
    if (main) state = backup ? 'backed_up' : 'live';
    else if (decision.mode === 'before_open' || decision.mode === 'closed') state = 'closed';
    else state = 'available';
    return {
      id: st.id,
      name: st.name,
      openMinute: policy.openMinute,
      closeMinute: policy.closeMinute,
      perSessionMinutes: policy.perSessionMinutes,
      earlyToleranceMin: policy.earlyToleranceMin,
      lateToleranceMin: policy.lateToleranceMin,
      allowPerSession: policy.allowPerSession,
      allowFulltime: policy.allowFulltime,
      state,
      decision,
      coverEligible: Boolean(main && main.hostId !== user.id && !backup && !open),
      coverReason: !main ? 'Tidak ada sesi utama yang berjalan.' : main.hostId === user.id ? 'Tidak bisa backup sesi sendiri.' : backup ? `Backup aktif oleh ${backup.hostName}.` : open ? 'Akun ini sedang memiliki sesi atau backup terbuka.' : null,
      activeMain: main
        ? {
            id: Number(main.id),
            hostId: main.hostId,
            hostName: main.hostName,
            type: main.type,
            startedAtMs: Number(main.actualStartMs),
            backupHostName: backup ? backup.hostName : null,
          }
        : null,
    };
  });

  let activeSession: HostHome['activeSession'] = null;
  if (open) {
    const session = await getSessionDto(pool, Number(open.id));
    if (session.type === 'backup') {
      const parent = session.parentSessionId ? await getSessionDto(pool, session.parentSessionId) : null;
      activeSession = { ...session, parent };
    } else {
      const backupRows = await dbQuery<AnyRow>(
        pool,
        `${SESSION_SELECT} WHERE s.type = 'backup' AND s.parent_session_id = ? AND s.status = 'running' ORDER BY s.id DESC LIMIT 1`,
        [session.id],
      );
      const activeBackup = backupRows[0]
        ? { id: Number(backupRows[0].id), hostId: backupRows[0].hostId, hostName: backupRows[0].hostName, actualStartMs: Number(backupRows[0].actualStartMs) }
        : null;
      const studio = studios.find((s) => s.id === session.studioId);
      const policy = studio ? policyOf(studio) : policyOf(await getStudio(pool, session.studioId));
      const continueInfo = session.status === 'running' ? computeContinueInfo(session, policy, now, Boolean(activeBackup)) : null;
      activeSession = { ...session, activeBackup, continueInfo };
    }
  }

  return { serverNow: now, studios, activeSession };
}

// ---------------------------------------------------------------- start / stop / viewers / continue

export type StartInput = { studioId: string; type: LiveType };

export async function startSession(user: SessionUser, input: StartInput, now: number, idempotencyKey?: string): Promise<SessionDto> {
  return runIdempotent(user.id, 'live.start', idempotencyKey, now, async (conn) => {
    const studio = await dbQuery<AnyRow>(conn, 'SELECT * FROM studios WHERE id = ? FOR UPDATE', [input.studioId]);
    if (!studio[0] || !studio[0].active) throw notFound('Studio tidak ditemukan atau tidak aktif.');
    const studioRow = studio[0];
    const [userRow] = await dbQuery<AnyRow>(conn, 'SELECT id FROM users WHERE id = ? FOR UPDATE', [user.id]);
    if (!userRow) throw forbidden('Akun tidak aktif.');

    if (!(await hasStudioAccess(conn, user.id, input.studioId))) {
      throw forbidden('Kamu tidak memiliki akses ke studio ini.');
    }

    const open = await findOpenSession(conn, user.id, true);
    if (open) {
      throw conflict(
        'HOST_HAS_OPEN_SESSION',
        open.status === 'awaiting_viewers'
          ? 'Lengkapi viewers sesi sebelumnya sebelum memulai lagi.'
          : open.type === 'backup'
            ? 'Kamu masih menjadi backup. Hentikan backup terlebih dahulu.'
            : 'Kamu masih memiliki sesi yang berjalan.',
        { sessionId: Number(open.id) },
      );
    }

    const activeMains = await dbQuery<AnyRow>(
      conn,
      `SELECT s.id, s.host_id AS hostId FROM live_sessions s
        WHERE s.studio_id = ? AND s.type <> 'backup' AND s.status = 'running' LIMIT 1 FOR UPDATE`,
      [input.studioId],
    );
    if (activeMains[0]) {
      const hostRows = await dbQuery<AnyRow>(conn, 'SELECT name FROM users WHERE id = ? LIMIT 1', [activeMains[0].hostId]);
      throw conflict('STUDIO_BUSY', `Studio ${studioRow.name} sedang dipakai ${hostRows[0]?.name ?? 'host lain'}.`, { sessionId: Number(activeMains[0].id) });
    }

    const policy = policyOf(studioRow);
    const wp = wibParts(now);
    const decision = resolveSlot(wp.minuteOfDay, wp.secondOfMinute, policy);
    let slotStartMinute: number | null = null;
    let targetEndMs: number | null = null;
    const businessDate = wp.dateStr;

    if (input.type === 'per_session') {
      if (!policy.allowPerSession || !decision.canStartPerSession || !decision.slot) {
        throw conflict('SLOT_UNAVAILABLE', decision.message);
      }
      slotStartMinute = decision.slot.startMinute;
      targetEndMs = wibToEpoch(businessDate, decision.slot.targetEndMinute);
      const dup = await dbQuery<AnyRow>(
        conn,
        'SELECT id FROM live_sessions WHERE studio_id = ? AND business_date = ? AND slot_start_minute = ? LIMIT 1',
        [input.studioId, businessDate, slotStartMinute],
      );
      if (dup[0]) throw conflict('SLOT_TAKEN', `Slot ${minutesToHhmm(slotStartMinute)}–${minutesToHhmm(slotStartMinute + policy.perSessionMinutes)} sudah terpakai.`);
    } else {
      if (!policy.allowFulltime || !decision.canStartFulltime) {
        throw conflict('SLOT_UNAVAILABLE', decision.message);
      }
    }

    try {
      const res = await dbExecute(
        conn,
        `INSERT INTO live_sessions
           (studio_id, host_id, type, parent_session_id, business_date, slot_start_minute, target_end_ms,
            actual_start_ms, actual_end_ms, status, viewers, verified, source, note, version, created_by, created_at, updated_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, NULL, 'running', NULL, 0, 'live', NULL, 1, ?, ?, ?)`,
        [input.studioId, user.id, input.type, businessDate, slotStartMinute, targetEndMs, now, user.id, now, now],
      );
      const id = Number(res.insertId);
      await writeAudit(conn, user, 'session.start', 'session', String(id), { studioId: input.studioId, type: input.type, slotStartMinute, at: now });
      return getSessionDto(conn, id);
    } catch (err: any) {
      if (err?.code === 'ER_DUP_ENTRY') throw conflict('SLOT_TAKEN', 'Slot atau sesi baru saja diambil. Muat ulang status studio.');
      throw err;
    }
  });
}

export async function stopSession(user: SessionUser, sessionId: number, now: number): Promise<SessionDto> {
  return withTransaction(async (conn) => {
    const rows = await dbQuery<AnyRow>(conn, `${SESSION_LOCK_SELECT} WHERE s.id = ? FOR UPDATE`, [sessionId]);
    const session = rows[0];
    if (!session) throw notFound('Sesi tidak ditemukan.');
    if (session.hostId !== user.id) throw forbidden('Hanya host pelaksana yang dapat menghentikan sesi ini.');
    if (session.status !== 'running') throw conflict('SESSION_NOT_RUNNING', 'Sesi ini tidak sedang berjalan.');

    if (session.type === 'backup') {
      await lockMonths(conn, [monthOf(Number(session.actualStartMs)), monthOf(now)]);
      await dbExecute(conn, `UPDATE live_sessions SET actual_end_ms = ?, status = 'done', version = version + 1, updated_at = ? WHERE id = ?`, [now, now, sessionId]);
      await writeAudit(conn, user, 'backup.stop', 'session', String(sessionId), { parentSessionId: session.parentSessionId, at: now });
      return getSessionDto(conn, sessionId);
    }

    const activeBackup = await dbQuery<AnyRow>(
      conn,
      `SELECT id, host_id AS hostId FROM live_sessions WHERE parent_session_id = ? AND type = 'backup' AND status = 'running' LIMIT 1`,
      [sessionId],
    );
    if (activeBackup[0]) throw conflict('BACKUP_ACTIVE', 'Hentikan backup terlebih dahulu sebelum mengakhiri sesi utama.');

    await dbExecute(
      conn,
      `UPDATE live_sessions SET actual_end_ms = ?, status = 'awaiting_viewers', verified = 0, version = version + 1, updated_at = ? WHERE id = ?`,
      [now, now, sessionId],
    );
    await writeAudit(conn, user, 'session.stop', 'session', String(sessionId), { at: now, studioId: session.studioId });
    return getSessionDto(conn, sessionId);
  });
}

export async function submitViewers(user: SessionUser, sessionId: number, viewers: number, now: number): Promise<SessionDto> {
  if (!Number.isInteger(viewers) || viewers < 0) throw badRequest('INVALID_VIEWERS', 'Viewers harus bilangan bulat 0 atau lebih.');
  return withTransaction(async (conn) => {
    const rows = await dbQuery<AnyRow>(conn, `${SESSION_LOCK_SELECT} WHERE s.id = ? FOR UPDATE`, [sessionId]);
    const session = rows[0];
    if (!session) throw notFound('Sesi tidak ditemukan.');
    if (session.hostId !== user.id) throw forbidden('Hanya host pelaksana yang dapat mengisi viewers sesi ini.');
    if (session.type === 'backup') throw conflict('BACKUP_NO_VIEWERS', 'Sesi backup tidak memerlukan viewers.');
    if (session.status === 'done') throw conflict('ALREADY_DONE', 'Viewers sesi ini sudah tersimpan.');
    if (session.status !== 'awaiting_viewers') throw conflict('SESSION_RUNNING', 'Sesi masih berjalan. Tekan Selesai Live terlebih dahulu.');

    await dbExecute(
      conn,
      `UPDATE live_sessions SET viewers = ?, status = 'done', version = version + 1, updated_at = ? WHERE id = ?`,
      [viewers, now, sessionId],
    );
    await writeAudit(conn, user, 'session.viewers', 'session', String(sessionId), { viewers, at: now });

    // Orders imported while this session was still open can now be attributed.
    const { reattributeRange } = await import('@/modules/orders/attribution-service');
    await reattributeRange(conn, session.studioId, Number(session.actualStartMs), Number(session.actualEndMs), now);
    return getSessionDto(conn, sessionId);
  });
}

export type ContinueResult = { ended: SessionDto; started: SessionDto };

export async function continueSession(
  user: SessionUser,
  sessionId: number,
  viewers: number,
  now: number,
  idempotencyKey?: string,
): Promise<ContinueResult> {
  if (!Number.isInteger(viewers) || viewers < 0) throw badRequest('INVALID_VIEWERS', 'Viewers harus bilangan bulat 0 atau lebih.');
  return runIdempotent(user.id, 'live.continue', idempotencyKey, now, async (conn) => {
    const previewRows = await dbQuery<AnyRow>(conn, `${SESSION_LOCK_SELECT} WHERE s.id = ? LIMIT 1`, [sessionId]);
    const preview = previewRows[0];
    if (!preview) throw notFound('Sesi tidak ditemukan.');
    const studioRows = await dbQuery<AnyRow>(conn, 'SELECT * FROM studios WHERE id = ? FOR UPDATE', [preview.studioId]);
    const studio = studioRows[0];
    if (!studio) throw notFound('Studio tidak ditemukan.');
    if (!(await hasStudioAccess(conn, user.id, preview.studioId))) {
      throw forbidden('Kamu tidak memiliki akses ke studio ini.');
    }
    const rows = await dbQuery<AnyRow>(conn, `${SESSION_LOCK_SELECT} WHERE s.id = ? FOR UPDATE`, [sessionId]);
    const session = rows[0];
    if (!session) throw notFound('Sesi tidak ditemukan.');
    if (session.hostId !== user.id) throw forbidden('Hanya host pelaksana yang dapat melanjutkan sesi ini.');
    if (session.studioId !== preview.studioId) throw conflict('STALE_VERSION', 'Sesi sudah berubah. Muat ulang data sebelum melanjutkan.');
    if (session.type !== 'per_session') throw conflict('NOT_PER_SESSION', 'Lanjut Sesi Berikutnya hanya untuk tipe Per Sesi.');
    if (session.status !== 'running') throw conflict('SESSION_NOT_RUNNING', 'Sesi ini tidak sedang berjalan.');
    const policy = policyOf(studio);

    const activeBackup = await dbQuery<AnyRow>(
      conn,
      `SELECT id FROM live_sessions WHERE parent_session_id = ? AND type = 'backup' AND status = 'running' LIMIT 1`,
      [sessionId],
    );
    if (activeBackup[0]) throw conflict('BACKUP_ACTIVE', 'Hentikan backup terlebih dahulu sebelum lanjut ke sesi berikutnya.');

    const nextStart = Number(session.slotStartMinute) + policy.perSessionMinutes;
    const nextEnd = nextStart + policy.perSessionMinutes;
    if (nextEnd > policy.closeMinute) throw conflict('SLOT_UNAVAILABLE', 'Tidak ada slot berikutnya sebelum studio tutup.');

    const wp = wibParts(now);
    const decision = resolveSlot(wp.minuteOfDay, wp.secondOfMinute, policy);
    if (!decision.canStartPerSession || decision.slot?.startMinute !== nextStart) {
      throw conflict('SLOT_UNAVAILABLE', `Lanjut ke slot ${minutesToHhmm(nextStart)} belum atau sudah tidak berlaku. Tunggu jendela ${minutesToHhmm(nextStart - policy.earlyToleranceMin)}–${minutesToHhmm(nextStart + policy.lateToleranceMin)}.`);
    }

    const businessDate = wp.dateStr;
    const dup = await dbQuery<AnyRow>(
      conn,
      'SELECT id FROM live_sessions WHERE studio_id = ? AND business_date = ? AND slot_start_minute = ? LIMIT 1',
      [session.studioId, businessDate, nextStart],
    );
    if (dup[0]) throw conflict('SLOT_TAKEN', `Slot ${minutesToHhmm(nextStart)}–${minutesToHhmm(nextEnd)} sudah terpakai.`);

    await dbExecute(
      conn,
      `UPDATE live_sessions SET actual_end_ms = ?, viewers = ?, status = 'done', verified = 0, version = version + 1, updated_at = ? WHERE id = ?`,
      [now, viewers, now, sessionId],
    );
    const inserted = await dbExecute(
      conn,
      `INSERT INTO live_sessions
         (studio_id, host_id, type, parent_session_id, business_date, slot_start_minute, target_end_ms,
          actual_start_ms, actual_end_ms, status, viewers, verified, source, note, version, created_by, created_at, updated_at)
       VALUES (?, ?, 'per_session', NULL, ?, ?, ?, ?, NULL, 'running', NULL, 0, 'live', NULL, 1, ?, ?, ?)`,
      [session.studioId, user.id, businessDate, nextStart, wibToEpoch(businessDate, nextEnd), now, user.id, now, now],
    );
    const newId = Number(inserted.insertId);
    await writeAudit(conn, user, 'session.continue', 'session', String(newId), { previousSessionId: sessionId, viewers, transitionMs: now, slotStartMinute: nextStart });

    const { reattributeRange } = await import('@/modules/orders/attribution-service');
    await reattributeRange(conn, session.studioId, Number(session.actualStartMs), now, now);

    const ended = await getSessionDto(conn, sessionId);
    const started = await getSessionDto(conn, newId);
    return { ended, started };
  });
}

// ---------------------------------------------------------------- backup

export async function startBackup(user: SessionUser, parentSessionId: number, now: number): Promise<SessionDto> {
  return withTransaction(async (conn) => {
    const previewRows = await dbQuery<AnyRow>(conn, `${SESSION_LOCK_SELECT} WHERE s.id = ? LIMIT 1`, [parentSessionId]);
    const preview = previewRows[0];
    if (!preview) throw notFound('Sesi utama tidak ditemukan.');
    await dbQuery<AnyRow>(conn, 'SELECT id FROM studios WHERE id = ? FOR UPDATE', [preview.studioId]);
    await dbQuery<AnyRow>(conn, 'SELECT id FROM users WHERE id = ? FOR UPDATE', [user.id]);
    const rows = await dbQuery<AnyRow>(conn, `${SESSION_LOCK_SELECT} WHERE s.id = ? FOR UPDATE`, [parentSessionId]);
    const parent = rows[0];
    if (!parent) throw notFound('Sesi utama tidak ditemukan.');
    if (parent.studioId !== preview.studioId) throw conflict('STALE_VERSION', 'Sesi sudah berubah. Muat ulang data sebelum backup.');
    if (parent.type === 'backup') throw conflict('BACKUP_NO_CHAIN', 'Backup tidak boleh berantai.');
    if (parent.status !== 'running') throw conflict('SESSION_NOT_RUNNING', 'Backup hanya untuk sesi utama yang sedang berjalan.');
    if (parent.hostId === user.id) throw conflict('CANNOT_BACKUP_SELF', 'Tidak bisa menjadi backup untuk sesi sendiri.');

    if (!(await hasStudioAccess(conn, user.id, parent.studioId))) {
      const studioRows = await dbQuery<AnyRow>(conn, 'SELECT name FROM studios WHERE id = ? LIMIT 1', [parent.studioId]);
      throw forbidden(`Kamu tidak memiliki akses ke studio ${studioRows[0]?.name ?? parent.studioId}.`);
    }
    const open = await findOpenSession(conn, user.id, true);
    if (open) throw conflict('HOST_HAS_OPEN_SESSION', 'Kamu masih memiliki sesi atau backup yang berjalan.');

    const active = await dbQuery<AnyRow>(
      conn,
      `SELECT id, host_id AS hostId FROM live_sessions WHERE parent_session_id = ? AND type = 'backup' AND status = 'running' LIMIT 1`,
      [parentSessionId],
    );
    if (active[0]) throw conflict('BACKUP_ALREADY_ACTIVE', 'Sesi ini sudah memiliki backup aktif. Maksimal satu backup aktif.');

    const res = await dbExecute(
      conn,
      `INSERT INTO live_sessions
         (studio_id, host_id, type, parent_session_id, business_date, slot_start_minute, target_end_ms,
          actual_start_ms, actual_end_ms, status, viewers, verified, source, note, version, created_by, created_at, updated_at)
       VALUES (?, ?, 'backup', ?, ?, NULL, NULL, ?, NULL, 'running', NULL, 0, 'live', NULL, 1, ?, ?, ?)`,
      [parent.studioId, user.id, parentSessionId, parent.businessDate, now, user.id, now, now],
    );
    const id = Number(res.insertId);
    await writeAudit(conn, user, 'backup.start', 'session', String(id), { parentSessionId, at: now });
    return getSessionDto(conn, id);
  });
}

/** Admin ends a backup, optionally with a confirmed end time (within the parent session). */
export async function endBackup(admin: SessionUser, backupId: number, endMs: number | null, reason: string, now: number): Promise<SessionDto> {
  if (endMs === null && !reason.trim()) throw badRequest('REASON_REQUIRED', 'Alasan wajib diisi.');
  return withTransaction(async (conn) => {
    const previewRows = await dbQuery<AnyRow>(conn, `${SESSION_LOCK_SELECT} WHERE s.id = ? LIMIT 1`, [backupId]);
    const preview = previewRows[0];
    if (!preview) throw notFound('Backup tidak ditemukan.');
    if (preview.type !== 'backup') throw badRequest('NOT_BACKUP', 'Sesi ini bukan backup.');
    if (preview.parentSessionId === null) throw notFound('Sesi induk tidak ditemukan.');
    const lockIds = [...new Set([backupId, preview.parentSessionId])].sort((a, b) => a - b);
    const rows = await dbQuery<AnyRow>(conn, `${SESSION_LOCK_SELECT} WHERE s.id IN (?) ORDER BY s.id FOR UPDATE`, [lockIds]);
    const backup = rows.find((r) => Number(r.id) === backupId);
    const parent = rows.find((r) => Number(r.id) === preview.parentSessionId);
    if (!backup) throw notFound('Backup tidak ditemukan.');
    if (backup.type !== 'backup') throw badRequest('NOT_BACKUP', 'Sesi ini bukan backup.');
    if (backup.status !== 'running') throw conflict('BACKUP_NOT_RUNNING', 'Backup ini sudah berakhir.');
    if (!parent) throw notFound('Sesi induk tidak ditemukan.');

    const effectiveEnd = endMs ?? now;
    if (effectiveEnd <= Number(backup.actualStartMs)) throw badRequest('INVALID_RANGE', 'Waktu selesai backup harus setelah waktu mulai.');
    const parentEnd = parent.actualEndMs === null ? now : Number(parent.actualEndMs);
    if (effectiveEnd > parentEnd) throw badRequest('OUTSIDE_PARENT', 'Waktu selesai backup harus berada di dalam rentang sesi induk.');

    const overlapping = await dbQuery<AnyRow>(
      conn,
      `SELECT id FROM live_sessions WHERE parent_session_id = ? AND type = 'backup' AND status = 'done' AND id <> ?
         AND actual_start_ms < ? AND actual_end_ms > ? LIMIT 1`,
      [backup.parentSessionId, backupId, effectiveEnd, Number(backup.actualStartMs)],
    );
    if (overlapping[0]) throw conflict('BACKUP_OVERLAP', 'Rentang backup bertabrakan dengan backup selesai lain di sesi ini.');

    await lockMonths(conn, [
      monthOf(Number(backup.actualStartMs)),
      monthOf(effectiveEnd),
      monthOf(Number(parent.actualStartMs)),
      monthOf(parentEnd),
    ]);
    await dbExecute(conn, `UPDATE live_sessions SET actual_end_ms = ?, status = 'done', version = version + 1, updated_at = ? WHERE id = ?`, [effectiveEnd, now, backupId]);
    await dbExecute(
      conn,
      `INSERT INTO session_corrections (session_id, admin_id, action, reason, before_json, after_json, created_at)
       VALUES (?, ?, 'backup_end', ?, ?, ?, ?)`,
      [backupId, admin.id, reason.trim() || 'Backup dihentikan admin', JSON.stringify({ actualEndMs: null }), JSON.stringify({ actualEndMs: effectiveEnd }), now],
    );
    await writeAudit(conn, admin, 'backup.admin_end', 'session', String(backupId), { endMs: effectiveEnd, reason: reason.trim(), at: now });

    const { reattributeRange } = await import('@/modules/orders/attribution-service');
    await reattributeRange(conn, parent.studioId, Number(parent.actualStartMs), parentEnd, now);
    return getSessionDto(conn, backupId);
  });
}

// ---------------------------------------------------------------- audit helper

export async function writeAudit(
  conn: PoolConnection | ReturnType<typeof getPool>,
  actor: { id: string; name: string } | null,
  action: string,
  entity: string,
  entityId: string | null,
  detail: unknown,
  now = Date.now(),
): Promise<void> {
  await dbExecute(
    conn,
    'INSERT INTO audit_logs (actor_id, actor_name, action, entity, entity_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [actor?.id ?? null, actor?.name ?? null, action, entity, entityId, detail === undefined ? null : JSON.stringify(detail), now],
  );
}

// ---------------------------------------------------------------- admin monitoring / lists

export type AdminStudioView = {
  id: string;
  name: string;
  openMinute: number;
  closeMinute: number;
  perSessionMinutes: number;
  state: HostStudioState;
  activeMain: (SessionDto & { activeBackup: SessionDto | null; elapsedMs: number }) | null;
  today: { sessionsDone: number; gmv: number; orders: number; tmsOrders: number; tmsGmv: number; unlinkedCount: number; unlinkedGmv: number };
  coverEligible: boolean;
  coverReason: string | null;
};

export async function getAdminMonitoring(
  user: SessionUser,
  now: number,
): Promise<{ serverNow: number; studios: AdminStudioView[]; unlinkedToday: { count: number; gmv: number } }> {
  const pool = getPool();
  const studioRows = await dbQuery<AnyRow>(pool, 'SELECT * FROM studios WHERE active = 1 ORDER BY sort_order, name');
  const runningMains = await dbQuery<AnyRow>(pool, `${SESSION_SELECT} WHERE s.type <> 'backup' AND s.status = 'running'`);
  const runningBackups = await dbQuery<AnyRow>(pool, `${SESSION_SELECT} WHERE s.type = 'backup' AND s.status = 'running'`);
  const allowedRows = await dbQuery<AnyRow>(pool, 'SELECT studio_id AS studioId FROM studio_hosts WHERE user_id = ?', [user.id]);
  const allowed = new Set(allowedRows.map((r) => r.studioId));
  const userOpen = await findOpenSession(pool, user.id);
  const todayDate = wibParts(now).dateStr;
  const dayStart = wibToEpoch(todayDate, 0);
  const dayEnd = dayStart + DAY_MS;
  const staffCountRows = await dbQuery<AnyRow>(
    pool,
    `SELECT s.studio_id AS studioId, COUNT(DISTINCT o.order_id) AS cnt, COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o JOIN live_sessions s ON s.id = o.session_id
      WHERE o.content_type = 'LIVE' AND o.status_class <> 'tms' AND o.order_time_ms >= ? AND o.order_time_ms < ? AND s.status = 'done'
      GROUP BY s.studio_id`,
    [dayStart, dayEnd],
  );
  const tmsRows = await dbQuery<AnyRow>(
    pool,
    `SELECT s.studio_id AS studioId, COUNT(DISTINCT o.order_id) AS cnt, COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o JOIN live_sessions s ON s.id = o.session_id
      WHERE o.content_type = 'LIVE' AND o.status_class = 'tms' AND o.order_time_ms >= ? AND o.order_time_ms < ? AND s.status = 'done'
      GROUP BY s.studio_id`,
    [dayStart, dayEnd],
  );
  const unlinkedRows = await dbQuery<AnyRow>(
    pool,
    `SELECT studio_id AS studioId, COUNT(DISTINCT order_id) AS cnt, COALESCE(SUM(gmv), 0) AS gmv
       FROM orders WHERE content_type = 'LIVE' AND status_class <> 'tms' AND session_id IS NULL AND order_time_ms >= ? AND order_time_ms < ? AND studio_id IS NOT NULL
      GROUP BY studio_id`,
    [dayStart, dayEnd],
  );
  const unlinkedTodayRows = await dbQuery<AnyRow>(
    pool,
    `SELECT COUNT(DISTINCT order_id) AS cnt, COALESCE(SUM(gmv), 0) AS gmv
       FROM orders WHERE content_type = 'LIVE' AND status_class <> 'tms' AND session_id IS NULL AND order_time_ms >= ? AND order_time_ms < ?`,
    [dayStart, dayEnd],
  );
  const sessionsDoneRows = await dbQuery<AnyRow>(
    pool,
    `SELECT studio_id AS studioId, COUNT(*) AS cnt FROM live_sessions
      WHERE type <> 'backup' AND status = 'done' AND business_date = ? GROUP BY studio_id`,
    [todayDate],
  );

  const studios: AdminStudioView[] = studioRows.map((st) => {
    const policy = policyOf(st);
    const mainRow = runningMains.find((m) => m.studioId === st.id) ?? null;
    const backupRow = mainRow ? runningBackups.find((b) => Number(b.parentSessionId) === Number(mainRow.id)) ?? null : null;
    const wp = wibParts(now);
    const decision = resolveSlot(wp.minuteOfDay, wp.secondOfMinute, policy);
    const state: HostStudioState = mainRow
      ? backupRow
        ? 'backed_up'
        : 'live'
      : decision.mode === 'before_open' || decision.mode === 'closed'
        ? 'closed'
        : 'available';
    const staffRow = staffCountRows.find((r) => r.studioId === st.id);
    const tmsRow = tmsRows.find((r) => r.studioId === st.id);
    const unlinkedRow = unlinkedRows.find((r) => r.studioId === st.id);
    const doneRow = sessionsDoneRows.find((r) => r.studioId === st.id);

    let coverEligible = false;
    let coverReason: string | null = 'Tidak ada sesi utama yang berjalan.';
    if (mainRow) {
      const mainDto = toSessionDto(mainRow);
      const backupDto = backupRow ? toSessionDto(backupRow) : null;
      if (!allowed.has(st.id)) coverReason = 'Akun ini tidak punya akses studio tersebut.';
      else if (mainDto.hostId === user.id) coverReason = 'Tidak bisa backup sesi sendiri.';
      else if (backupDto) coverReason = `Backup aktif oleh ${backupDto.hostName}.`;
      else if (userOpen) coverReason = 'Akun ini sedang memiliki sesi atau backup terbuka.';
      else {
        coverEligible = true;
        coverReason = null;
      }
      const todayOrders = staffRow ? Number(staffRow.cnt) : 0;
      return {
        id: st.id,
        name: st.name,
        openMinute: policy.openMinute,
        closeMinute: policy.closeMinute,
        perSessionMinutes: policy.perSessionMinutes,
        state,
        activeMain: { ...mainDto, activeBackup: backupDto, elapsedMs: Math.max(0, now - mainDto.actualStartMs) },
        today: {
          sessionsDone: doneRow ? Number(doneRow.cnt) : 0,
          gmv: staffRow ? Number(staffRow.gmv) : 0,
          orders: todayOrders,
          tmsOrders: tmsRow ? Number(tmsRow.cnt) : 0,
          tmsGmv: tmsRow ? Number(tmsRow.gmv) : 0,
          unlinkedCount: unlinkedRow ? Number(unlinkedRow.cnt) : 0,
          unlinkedGmv: unlinkedRow ? Number(unlinkedRow.gmv) : 0,
        },
        coverEligible,
        coverReason,
      };
    }
    return {
      id: st.id,
      name: st.name,
      openMinute: policy.openMinute,
      closeMinute: policy.closeMinute,
      perSessionMinutes: policy.perSessionMinutes,
      state,
      activeMain: null,
      today: {
        sessionsDone: doneRow ? Number(doneRow.cnt) : 0,
        gmv: staffRow ? Number(staffRow.gmv) : 0,
        orders: staffRow ? Number(staffRow.cnt) : 0,
        tmsOrders: tmsRow ? Number(tmsRow.cnt) : 0,
        tmsGmv: tmsRow ? Number(tmsRow.gmv) : 0,
        unlinkedCount: unlinkedRow ? Number(unlinkedRow.cnt) : 0,
        unlinkedGmv: unlinkedRow ? Number(unlinkedRow.gmv) : 0,
      },
      coverEligible: false,
      coverReason,
    };
  });

  return {
    serverNow: now,
    studios,
    unlinkedToday: { count: Number(unlinkedTodayRows[0]?.cnt ?? 0), gmv: Number(unlinkedTodayRows[0]?.gmv ?? 0) },
  };
}

export type SessionListRow = SessionDto & {
  backups: Array<SessionDto & { overlapMs: number }>;
  grossMs: number;
  effectiveMs: number;
  backupMs: number;
  activePerformerName: string;
  orderCount: number;
  orderGmv: number;
};

export async function listMainSessions(filter: { date?: string; studioId?: string; month?: string; page?: number }, now: number): Promise<SessionListRow[]> {
  const pool = getPool();
  const where: string[] = [`s.type <> 'backup'`];
  const params: unknown[] = [];
  if (filter.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(filter.month)) {
    const [y, m] = filter.month.split('-').map(Number);
    const startDate = `${filter.month}-01`;
    const endDate = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    where.push('s.business_date >= ? AND s.business_date < ?');
    params.push(startDate, endDate);
  }
  if (filter.date) {
    where.push('s.business_date = ?');
    params.push(filter.date);
  }
  if (filter.studioId) {
    where.push('s.studio_id = ?');
    params.push(filter.studioId);
  }
  const rows = await dbQuery<AnyRow>(pool, `${SESSION_SELECT} WHERE ${where.join(' AND ')} ORDER BY s.actual_start_ms DESC LIMIT ? OFFSET ?`, [...params, filter.page ? 25 : 200, filter.page ? (filter.page - 1) * 25 : 0]);
  const mains = rows.map(toSessionDto);
  if (mains.length === 0) return [];
  const ids = mains.map((m) => m.id);
  const backupRows = await dbQuery<AnyRow>(pool, `${SESSION_SELECT} WHERE s.type = 'backup' AND s.parent_session_id IN (?) ORDER BY s.actual_start_ms ASC`, [ids]);
  const backups = backupRows.map(toSessionDto);
  const orderRows = await dbQuery<AnyRow>(
    pool,
    `SELECT session_id AS sessionId, COUNT(DISTINCT order_id) AS cnt, COALESCE(SUM(gmv), 0) AS gmv FROM orders WHERE content_type = 'LIVE' AND status_class <> 'tms' AND session_id IN (?) GROUP BY session_id`,
    [ids],
  );
  return mains.map((m) => {
    const ownBackups = backups.filter((b) => b.parentSessionId === m.id);
    const completedBackups = ownBackups.filter((b) => b.status === 'done' && b.actualEndMs !== null);
    const endMs = m.actualEndMs ?? now;
    const breakdown = computeDurations(
      { startMs: m.actualStartMs, endMs, hostId: m.hostId, hostName: m.hostName },
      completedBackups.map((b) => ({ id: b.id, hostId: b.hostId, hostName: b.hostName, startMs: b.actualStartMs, endMs: b.actualEndMs! })),
    );
    const runningBackup = ownBackups.find((b) => b.status === 'running');
    const activePerformerName = runningBackup ? runningBackup.hostName : m.hostName;
    const ord = orderRows.find((o) => Number(o.sessionId) === m.id);
    return {
      ...m,
      backups: ownBackups.map((b) => {
        const overlapMs = Math.max(0, Math.min(endMs, b.actualEndMs ?? now) - Math.max(m.actualStartMs, b.actualStartMs));
        return { ...b, overlapMs };
      }),
      grossMs: breakdown.grossMs,
      effectiveMs: breakdown.effectiveMainMs,
      backupMs: breakdown.backupCoveredMs,
      activePerformerName,
      orderCount: ord ? Number(ord.cnt) : 0,
      orderGmv: ord ? Number(ord.gmv) : 0,
    };
  });
}

export async function getSessionDetail(sessionId: number, now: number) {
  const pool = getPool();
  const rows = await dbQuery<AnyRow>(pool, `${SESSION_SELECT} WHERE s.id = ? LIMIT 1`, [sessionId]);
  if (!rows[0]) throw notFound('Sesi tidak ditemukan.');
  const session = toSessionDto(rows[0]);
  const backupRows = await dbQuery<AnyRow>(pool, `${SESSION_SELECT} WHERE s.type = 'backup' AND s.parent_session_id = ? ORDER BY s.actual_start_ms ASC`, [sessionId]);
  const backups = backupRows.map(toSessionDto);
  const completed = backups.filter((b) => b.status === 'done' && b.actualEndMs !== null);
  const endMs = session.actualEndMs ?? now;
  const duration = computeDurations(
    { startMs: session.actualStartMs, endMs, hostId: session.hostId, hostName: session.hostName },
    completed.map((b) => ({ id: b.id, hostId: b.hostId, hostName: b.hostName, startMs: b.actualStartMs, endMs: b.actualEndMs! })),
  );
  const corrections = await dbQuery<AnyRow>(
    pool,
    `SELECT c.id, c.action, c.reason, c.before_json AS beforeJson, c.after_json AS afterJson, c.created_at AS createdAt, u.name AS adminName
       FROM session_corrections c LEFT JOIN users u ON u.id = c.admin_id
      WHERE c.session_id = ? ORDER BY c.id DESC LIMIT 50`,
    [sessionId],
  );
  const byHost = await dbQuery<AnyRow>(
    pool,
    `SELECT o.actual_host_id AS hostId, COALESCE(u.name, 'Belum terhubung') AS hostName, COUNT(DISTINCT o.order_id) AS cnt, COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o LEFT JOIN users u ON u.id = o.actual_host_id
      WHERE o.session_id = ? AND o.status_class <> 'tms' GROUP BY o.actual_host_id, u.name ORDER BY gmv DESC`,
    [sessionId],
  );
  const nonTmsSum = await dbQuery<AnyRow>(
    pool,
    `SELECT COUNT(DISTINCT order_id) AS cnt, COALESCE(SUM(gmv), 0) AS gmv FROM orders WHERE session_id = ? AND status_class <> 'tms'`,
    [sessionId],
  );
  const tmsSum = await dbQuery<AnyRow>(
    pool,
    `SELECT COUNT(DISTINCT order_id) AS cnt, COALESCE(SUM(gmv), 0) AS gmv FROM orders WHERE session_id = ? AND status_class = 'tms'`,
    [sessionId],
  );
  const unlinked = await dbQuery<AnyRow>(
    pool,
    `SELECT COUNT(DISTINCT order_id) AS cnt, COALESCE(SUM(gmv), 0) AS gmv FROM orders
      WHERE content_type = 'LIVE' AND status_class <> 'tms' AND studio_id = ? AND session_id IS NULL AND order_time_ms >= ? AND order_time_ms < ?`,
    [session.studioId, session.actualStartMs, endMs],
  );
  const monthRows = await dbQuery<AnyRow>(pool, 'SELECT status FROM monthly_reports WHERE month = ? LIMIT 1', [monthOf(session.actualStartMs)]);
  const monthFinal = monthRows[0]?.status === 'final';
  const liveOrders = await dbQuery<AnyRow>(
    pool,
    `SELECT order_id AS orderId, sku_id AS skuId, product_name AS productName, gmv, order_time_ms AS orderTimeMs, status_raw AS statusRaw,
            status_class AS statusClass, actual_host_id AS actualHostId, attribution_method AS attributionMethod, attribution_reason AS attributionReason,
            studio_id AS studioId, import_batch_id AS importBatchId
       FROM orders WHERE content_type = 'LIVE' AND studio_id = ? AND order_time_ms >= ? AND order_time_ms < ?
      ORDER BY order_time_ms ASC LIMIT 50`,
    [session.studioId, session.actualStartMs, endMs],
  );

  return {
    serverNow: now,
    session,
    backups: backups.map((b) => ({ ...b, overlapMs: Math.max(0, Math.min(endMs, b.actualEndMs ?? now) - Math.max(session.actualStartMs, b.actualStartMs)) })),
    duration,
    corrections: corrections.map((c) => ({ ...c, id: Number(c.id), beforeJson: parseJson(c.beforeJson), afterJson: parseJson(c.afterJson) })),
    orders: {
      byHost: byHost.map((r) => ({ hostId: r.hostId, hostName: r.hostName, count: Number(r.cnt), gmv: Number(r.gmv) })),
      totalCount: Number(nonTmsSum[0]?.cnt ?? 0),
      totalGmv: Number(nonTmsSum[0]?.gmv ?? 0),
      tmsCount: Number(tmsSum[0]?.cnt ?? 0),
      tmsGmv: Number(tmsSum[0]?.gmv ?? 0),
      unlinkedInRange: { count: Number(unlinked[0]?.cnt ?? 0), gmv: Number(unlinked[0]?.gmv ?? 0) },
    },
    liveOrders: liveOrders.map((o) => ({ ...o, gmv: Number(o.gmv), orderTimeMs: Number(o.orderTimeMs) })),
    canCorrect: !monthFinal,
    monthFinal,
  };
}

function parseJson(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}

// ---------------------------------------------------------------- reviews

export type ReviewGroup = {
  id: string;
  cause: 'UNATTRIBUTED' | 'PENDING_SESSION' | 'AMBIGUOUS' | 'SESSION_NOT_DONE';
  severity: 'decision' | 'temporary';
  studioId: string | null;
  studioName: string;
  fromMs: number;
  toMs: number;
  count: number;
  gmv: number;
  message: string;
  suggestedSessionId: number | null;
  suggestedSessionHostName: string | null;
  suggestedSessionStartMs: number | null;
};

export async function getReviews(now: number) {
  const pool = getPool();
  const studioRows = await dbQuery<AnyRow>(pool, 'SELECT id, name, open_minute AS openMinute, close_minute AS closeMinute FROM studios');
  const studioName = (id: string | null) => studioRows.find((s) => s.id === id)?.name ?? 'Tanpa studio';

  const unlinked = await dbQuery<AnyRow>(
    pool,
    `SELECT order_id AS orderId, sku_id AS skuId, studio_id AS studioId, gmv, order_time_ms AS orderTimeMs, attribution_reason AS reason
       FROM orders WHERE content_type = 'LIVE' AND session_id IS NULL AND status_class <> 'tms' ORDER BY studio_id, order_time_ms`,
  );
  const allSessions = await dbQuery<AnyRow>(
    pool,
    `SELECT s.id, s.studio_id AS studioId, s.host_id AS hostId, u.name AS hostName, s.type, s.status, s.actual_start_ms AS startMs, s.actual_end_ms AS endMs,
            s.business_date AS businessDate
       FROM live_sessions s JOIN users u ON u.id = s.host_id WHERE s.type <> 'backup' ORDER BY s.actual_start_ms ASC`,
  );
  const studioDaysWithSessions = new Set(allSessions.map((s) => `${s.studioId}|${s.businessDate}`));
  const buckets = new Map<string, { studioId: string; orders: AnyRow[] }>();
  for (const o of unlinked) {
    const wp = wibParts(Number(o.orderTimeMs));
    // Orders with nearby sessions are grouped per hour (so one suggested session serves the group);
    // orders on days without any session merge into one daily group instead of dozens of tiny ones.
    const hasSessionThatDay = studioDaysWithSessions.has(`${o.studioId}|${wp.dateStr}`);
    const bucketKey = hasSessionThatDay ? `${wp.dateStr}|${wp.hour}` : `${wp.dateStr}|day`;
    const key = `${o.studioId ?? 'none'}|${bucketKey}`;
    const b = buckets.get(key) ?? { studioId: o.studioId ?? 'none', orders: [] as AnyRow[] };
    b.orders.push(o);
    buckets.set(key, b);
  }

  const unlinkedGroups: ReviewGroup[] = [];
  for (const [key, bucket] of buckets) {
    const first = bucket.orders[0];
    const last = bucket.orders[bucket.orders.length - 1];
    const gmv = bucket.orders.reduce((sum, o) => sum + Number(o.gmv), 0);
    const orderCount = new Set(bucket.orders.map((o) => o.orderId)).size;
    const fromMs = Number(first.orderTimeMs);
    const toMs = Number(last.orderTimeMs);
    const sId = bucket.studioId === 'none' ? null : bucket.studioId;
    const covering = sId
      ? allSessions.filter((s) => s.studioId === sId && Number(s.startMs) <= fromMs && (s.endMs === null || fromMs < Number(s.endMs)))
      : [];
    const coveringOpen = covering.find((s) => s.status !== 'done');
    let suggested: AnyRow | null = null;
    if (covering.length === 1) suggested = covering[0];
    else if (covering.length === 0 && sId) {
      const after = allSessions.filter((s) => s.studioId === sId && Number(s.startMs) >= fromMs && Number(s.startMs) - fromMs <= 3 * 60 * MINUTE_MS);
      const before = allSessions.filter((s) => s.studioId === sId && s.endMs !== null && Number(s.endMs) <= fromMs && fromMs - Number(s.endMs) <= 30 * MINUTE_MS);
      suggested = [...after].sort((a, b) => Number(a.startMs) - Number(b.startMs))[0] ?? [...before].sort((a, b) => Number(b.endMs) - Number(a.endMs))[0] ?? null;
    }

    let cause: ReviewGroup['cause'] = 'UNATTRIBUTED';
    let severity: ReviewGroup['severity'] = 'decision';
    let message = '';
    const range = `${fmtWibDate(fromMs)} · ${fmtWibTime(fromMs)}–${fmtWibTime(toMs)}`;
    if (coveringOpen) {
      cause = 'PENDING_SESSION';
      severity = 'temporary';
      message = `${studioName(sId)} · ${range} · ${orderCount} pesanan ${formatRupiah(gmv)} menunggu sesi ${coveringOpen.hostName} selesai.`;
    } else if (covering.length > 1) {
      cause = 'AMBIGUOUS';
      message = `${studioName(sId)} · ${range} · ${orderCount} pesanan ${formatRupiah(gmv)} cocok dengan >1 sesi.`;
    } else if (suggested) {
      const start = Number(suggested.startMs);
      message = `${studioName(sId)} · ${range} · ${orderCount} pesanan ${formatRupiah(gmv)} belum terhubung. Sesi ${suggested.hostName} mulai ${fmtWibTime(start)}.`;
    } else {
      message = `${studioName(sId)} · ${range} · ${orderCount} pesanan ${formatRupiah(gmv)} belum terhubung · belum ada sesi.`;
    }
    unlinkedGroups.push({
      id: key,
      cause,
      severity,
      studioId: sId,
      studioName: studioName(sId),
      fromMs,
      toMs,
      count: orderCount,
      gmv,
      message,
      suggestedSessionId: suggested ? Number(suggested.id) : null,
      suggestedSessionHostName: suggested ? suggested.hostName : null,
      suggestedSessionStartMs: suggested ? Number(suggested.startMs) : null,
    });
  }
  unlinkedGroups.sort((a, b) => (a.severity === b.severity ? a.fromMs - b.fromMs : a.severity === 'decision' ? -1 : 1));

  const awaitingRows = await dbQuery<AnyRow>(
    pool,
    `${SESSION_SELECT} WHERE s.type <> 'backup' AND s.status = 'awaiting_viewers' ORDER BY s.actual_end_ms ASC`,
  );
  const awaitingViewers = awaitingRows.map(toSessionDto);

  const runningRows = await dbQuery<AnyRow>(
    pool,
    `${SESSION_SELECT} WHERE s.type <> 'backup' AND s.status = 'running' ORDER BY s.actual_start_ms ASC`,
  );
  const overdue = runningRows
    .map(toSessionDto)
    .map((s) => {
      const st = studioRows.find((x) => x.id === s.studioId);
      const dueMs = s.type === 'per_session' && s.targetEndMs !== null
        ? s.targetEndMs
        : st
          ? wibToEpoch(s.businessDate, Number(st.closeMinute))
          : null;
      return { session: s, dueMs, overdueMs: dueMs !== null && now > dueMs ? now - dueMs : 0 };
    })
    .filter((x) => x.overdueMs > 0);

  const manualConflictRows = await dbQuery<AnyRow>(
    pool,
    `SELECT o.order_id AS orderId, o.sku_id AS skuId, o.gmv, o.order_time_ms AS orderTimeMs, o.studio_id AS studioId,
            o.session_id AS sessionId, s.actual_start_ms AS startMs, s.actual_end_ms AS endMs, s.studio_id AS sessionStudioId,
            u.name AS hostName
       FROM orders o JOIN live_sessions s ON s.id = o.session_id LEFT JOIN users u ON u.id = o.actual_host_id
      WHERE o.attribution_method = 'manual'
        AND (o.order_time_ms < s.actual_start_ms OR (s.actual_end_ms IS NOT NULL AND o.order_time_ms >= s.actual_end_ms) OR NOT (o.studio_id <=> s.studio_id))
      LIMIT 100`,
  );

  const pendingCount = unlinkedGroups.filter((g) => g.severity === 'temporary').length + awaitingViewers.length;
  const decisionCount =
    unlinkedGroups.filter((g) => g.severity === 'decision').length + overdue.length + manualConflictRows.length;

  return {
    serverNow: now,
    unlinkedGroups,
    awaitingViewers,
    overdue: overdue.map((o) => ({ session: o.session, dueMs: o.dueMs, overdueMs: o.overdueMs })),
    manualConflicts: manualConflictRows.map((r) => ({ ...r, gmv: Number(r.gmv), orderTimeMs: Number(r.orderTimeMs) })),
    decisionCount,
    pendingCount,
  };
}

// ---------------------------------------------------------------- admin period stats

export type PeriodStudioStats = {
  sessionsDone: number;
  gmv: number;
  orders: number;
  tmsOrders: number;
  tmsGmv: number;
  unlinkedCount: number;
  unlinkedGmv: number;
};

export async function getAdminPeriodStats(month: string): Promise<{ byStudio: Record<string, PeriodStudioStats>; totals: PeriodStudioStats }> {
  const [y, m] = month.split('-').map(Number);
  const startDate = `${month}-01`;
  const endDate = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  const startMs = wibToEpoch(startDate, 0);
  const endMs = wibToEpoch(endDate, 0);
  const pool = getPool();
  const empty = (): PeriodStudioStats => ({ sessionsDone: 0, gmv: 0, orders: 0, tmsOrders: 0, tmsGmv: 0, unlinkedCount: 0, unlinkedGmv: 0 });
  const byStudio: Record<string, PeriodStudioStats> = {};

  const sessionsRows = await dbQuery<AnyRow>(pool, `SELECT studio_id AS studioId, COUNT(*) AS cnt FROM live_sessions WHERE type <> 'backup' AND status = 'done' AND business_date >= ? AND business_date < ? GROUP BY studio_id`, [startDate, endDate]);
  const attrRows = await dbQuery<AnyRow>(
    pool,
    `SELECT s.studio_id AS studioId, COUNT(DISTINCT o.order_id) AS orders, COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o JOIN live_sessions s ON s.id = o.session_id
      WHERE o.content_type = 'LIVE' AND o.status_class <> 'tms' AND o.order_time_ms >= ? AND o.order_time_ms < ? AND s.status = 'done'
      GROUP BY s.studio_id`,
    [startMs, endMs],
  );
  const tmsRows = await dbQuery<AnyRow>(
    pool,
    `SELECT s.studio_id AS studioId, COUNT(DISTINCT o.order_id) AS orders, COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o JOIN live_sessions s ON s.id = o.session_id
      WHERE o.content_type = 'LIVE' AND o.status_class = 'tms' AND o.order_time_ms >= ? AND o.order_time_ms < ? AND s.status = 'done'
      GROUP BY s.studio_id`,
    [startMs, endMs],
  );
  const unlinkedRows = await dbQuery<AnyRow>(
    pool,
    `SELECT studio_id AS studioId, COUNT(DISTINCT order_id) AS orders, COALESCE(SUM(gmv), 0) AS gmv
       FROM orders WHERE content_type = 'LIVE' AND status_class <> 'tms' AND session_id IS NULL
         AND order_time_ms >= ? AND order_time_ms < ?
      GROUP BY studio_id`,
    [startMs, endMs],
  );

  for (const r of sessionsRows) (byStudio[r.studioId] ??= empty()).sessionsDone = Number(r.cnt);
  for (const r of attrRows) {
    const st = (byStudio[r.studioId] ??= empty());
    st.orders = Number(r.orders);
    st.gmv = Number(r.gmv);
  }
  for (const r of tmsRows) {
    const st = (byStudio[r.studioId] ??= empty());
    st.tmsOrders = Number(r.orders);
    st.tmsGmv = Number(r.gmv);
  }
  let unattributedUnlinkedCount = 0;
  let unattributedUnlinkedGmv = 0;
  for (const r of unlinkedRows) {
    if (r.studioId === null || r.studioId === undefined) {
      unattributedUnlinkedCount = Number(r.orders);
      unattributedUnlinkedGmv = Number(r.gmv);
      continue;
    }
    const st = (byStudio[r.studioId] ??= empty());
    st.unlinkedCount = Number(r.orders);
    st.unlinkedGmv = Number(r.gmv);
  }

  const totals = empty();
  for (const st of Object.values(byStudio)) {
    totals.sessionsDone += st.sessionsDone;
    totals.gmv += st.gmv;
    totals.orders += st.orders;
    totals.tmsOrders += st.tmsOrders;
    totals.tmsGmv += st.tmsGmv;
    totals.unlinkedCount += st.unlinkedCount;
    totals.unlinkedGmv += st.unlinkedGmv;
  }
  totals.unlinkedCount += unattributedUnlinkedCount;
  totals.unlinkedGmv += unattributedUnlinkedGmv;
  return { byStudio, totals };
}
