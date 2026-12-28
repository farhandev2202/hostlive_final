import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { dbExecute, dbQuery, getPool, withTransaction, badRequest, conflict, notFound } from '@/lib/db';
import { wibParts, wibToEpoch } from '@/lib/time';
import { writeAudit } from '@/modules/live/live-service';
import type { SessionUser } from '@/lib/auth';

type AnyRow = Record<string, any>;

export type CreateStudioInput = {
  name: string;
  openMinute: number;
  closeMinute: number;
  perSessionMinutes: number;
  earlyToleranceMin: number;
  lateToleranceMin: number;
  allowPerSession: boolean;
  allowFulltime: boolean;
  hostIds: string[];
};

export type CreateUserInput = {
  name: string;
  username: string;
  password: string;
  role: 'host' | 'admin';
  studioIds: string[];
};

export type TargetInput = { hostId: string; targetGmv: number | null };

export type UpdateStudioInput = Partial<CreateStudioInput> & { active?: boolean };

export type UpdateUserInput = {
  name?: string;
  username?: string;
  role?: 'host' | 'admin';
  active?: boolean;
  password?: string;
  studioIds?: string[];
};

function assertMonth(month: string): void {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw badRequest('INVALID_MONTH', 'Format bulan harus YYYY-MM.');
}

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length >= 2 ? `${words[0][0]}${words[1][0]}` : name.trim().slice(0, 2);
  return letters.toUpperCase().replace(/[^A-Z0-9]/g, '').padEnd(1, 'H').slice(0, 4);
}

export const AUDIT_PAGE_SIZE = 20;

export async function getSettingsData(monthArg?: string | null, now = Date.now(), auditPageArg = 1) {
  const month = monthArg && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthArg) ? monthArg : wibParts(now).monthStr;
  const [y, m] = month.split('-').map(Number);
  const startMs = wibToEpoch(`${month}-01`, 0);
  const nextMonth = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  const endMs = wibToEpoch(nextMonth, 0);
  const pool = getPool();
  const auditCountRows = await dbQuery<AnyRow>(pool, 'SELECT COUNT(*) AS c FROM audit_logs');
  const auditTotal = Number(auditCountRows[0]?.c ?? 0);
  const auditPages = Math.max(1, Math.ceil(auditTotal / AUDIT_PAGE_SIZE));
  const auditPage = Math.min(Number.isInteger(auditPageArg) && auditPageArg > 0 ? auditPageArg : 1, auditPages);
  const auditOffset = (auditPage - 1) * AUDIT_PAGE_SIZE;

  const [users, studios, access, audits, targets, reportRows, achievedRows] = await Promise.all([
    dbQuery<AnyRow>(
      pool,
      `SELECT u.id, u.username, u.name, u.initials, u.role, u.active,
              EXISTS(SELECT 1 FROM live_sessions s WHERE s.host_id = u.id) AS hasSessions,
              EXISTS(SELECT 1 FROM orders o WHERE o.actual_host_id = u.id) AS hasOrders,
              EXISTS(SELECT 1 FROM import_batches b WHERE b.created_by = u.id) AS hasImports,
              EXISTS(SELECT 1 FROM session_corrections c WHERE c.admin_id = u.id) AS hasCorrections,
              EXISTS(SELECT 1 FROM monthly_reports m WHERE m.finalized_by = u.id) AS hasFinalized
         FROM users u ORDER BY u.role DESC, u.name`,
    ),
    dbQuery<AnyRow>(
      pool,
      'SELECT id, name, open_minute AS openMinute, close_minute AS closeMinute, early_tolerance_min AS earlyToleranceMin, late_tolerance_min AS lateToleranceMin, per_session_minutes AS perSessionMinutes, allow_per_session AS allowPerSession, allow_fulltime AS allowFulltime, active FROM studios ORDER BY sort_order, name',
    ),
    dbQuery<AnyRow>(pool, 'SELECT sh.studio_id AS studioId, u.name AS hostName, u.id AS hostId FROM studio_hosts sh JOIN users u ON u.id = sh.user_id'),
    dbQuery<AnyRow>(
      pool,
      'SELECT id, actor_name AS actorName, action, entity, entity_id AS entityId, detail_json AS detailJson, created_at AS createdAt FROM audit_logs ORDER BY id DESC LIMIT ? OFFSET ?',
      [AUDIT_PAGE_SIZE, auditOffset],
    ),
    dbQuery<AnyRow>(pool, 'SELECT host_id AS hostId, target_gmv AS targetGmv FROM host_targets WHERE month = ? ORDER BY host_id', [month]),
    dbQuery<AnyRow>(pool, 'SELECT status FROM monthly_reports WHERE month = ? LIMIT 1', [month]),
    dbQuery<AnyRow>(
      pool,
      `SELECT actual_host_id AS hostId, COALESCE(SUM(gmv), 0) AS gmv FROM orders
        WHERE content_type = 'LIVE' AND status_class <> 'tms' AND session_id IS NOT NULL AND actual_host_id IS NOT NULL
          AND order_time_ms >= ? AND order_time_ms < ?
        GROUP BY actual_host_id`,
      [startMs, endMs],
    ),
  ]);

  const usersOut = users.map((u) => ({
    id: u.id,
    username: u.username,
    name: u.name,
    initials: u.initials,
    role: u.role,
    active: Boolean(u.active),
    hasTransactions: Boolean(u.hasSessions || u.hasOrders || u.hasImports || u.hasCorrections || u.hasFinalized),
    studios: access.filter((a) => a.hostId === u.id).map((a) => a.studioId),
  }));
  return {
    users: usersOut,
    studios: studios.map((s) => ({
      id: s.id as string,
      name: s.name as string,
      openMinute: Number(s.openMinute),
      closeMinute: Number(s.closeMinute),
      earlyToleranceMin: Number(s.earlyToleranceMin),
      lateToleranceMin: Number(s.lateToleranceMin),
      perSessionMinutes: Number(s.perSessionMinutes),
      allowPerSession: Boolean(s.allowPerSession),
      allowFulltime: Boolean(s.allowFulltime),
      active: Boolean(s.active),
      hosts: access.filter((a) => a.studioId === s.id).map((a) => a.hostName),
      hostIds: access.filter((a) => a.studioId === s.id).map((a) => a.hostId),
    })),
    audits: audits.map((a) => ({
      id: Number(a.id),
      actorName: (a.actorName ?? null) as string | null,
      action: String(a.action),
      entity: String(a.entity),
      entityId: (a.entityId ?? null) as string | null,
      detailJson: safeParse(a.detailJson),
      createdAt: Number(a.createdAt),
    })),
    auditTotal,
    auditPage,
    auditPageSize: AUDIT_PAGE_SIZE,
    auditPages,
    targetMonth: month,
    targetMonthFinal: reportRows[0]?.status === 'final',
    targets: targets.map((t) => ({ hostId: t.hostId, targetGmv: Number(t.targetGmv) })),
    achievedByHost: Object.fromEntries(achievedRows.map((r) => [r.hostId, Number(r.gmv)])),
  };
}

function safeParse(v: unknown) {
  if (typeof v !== 'string') return v ?? null;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
}

async function validateHostIds(conn: Parameters<typeof dbQuery>[0], hostIds: string[]): Promise<string[]> {
  const unique = [...new Set(hostIds)];
  if (unique.length === 0) return unique;
  const rows = await dbQuery<AnyRow>(conn, 'SELECT id FROM users WHERE active = 1 AND id IN (?)', [unique]);
  const found = new Set(rows.map((r) => r.id));
  const missing = unique.filter((id) => !found.has(id));
  if (missing.length > 0) throw badRequest('INVALID_HOSTS', 'Ada host yang tidak ditemukan atau tidak aktif.');
  return unique;
}

export async function createStudio(admin: SessionUser, input: CreateStudioInput, now: number) {
  const name = input.name.trim();
  validateStudioFields(input);

  return withTransaction(async (conn) => {
    const dup = await dbQuery<AnyRow>(conn, 'SELECT id FROM studios WHERE name = ? LIMIT 1', [name]);
    if (dup[0]) throw conflict('STUDIO_NAME_TAKEN', `Studio "${name}" sudah ada.`);
    const hostIds = await validateHostIds(conn, input.hostIds);
    const id = `st_${crypto.randomBytes(6).toString('hex')}`;
    const maxSort = await dbQuery<AnyRow>(conn, 'SELECT COALESCE(MAX(sort_order), 0) AS m FROM studios');
    const sortOrder = Number(maxSort[0]?.m ?? 0) + 1;
    await dbExecute(
      conn,
      `INSERT INTO studios (id, name, sort_order, open_minute, close_minute, early_tolerance_min, late_tolerance_min, per_session_minutes, allow_per_session, allow_fulltime, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        id,
        name,
        sortOrder,
        input.openMinute,
        input.closeMinute,
        input.earlyToleranceMin,
        input.lateToleranceMin,
        input.perSessionMinutes,
        input.allowPerSession ? 1 : 0,
        input.allowFulltime ? 1 : 0,
      ],
    );
    for (const hostId of hostIds) {
      await dbExecute(conn, 'INSERT INTO studio_hosts (studio_id, user_id) VALUES (?, ?)', [id, hostId]);
    }
    await writeAudit(
      conn,
      admin,
      'settings.studio_create',
      'studio',
      id,
      { name, openMinute: input.openMinute, closeMinute: input.closeMinute, perSessionMinutes: input.perSessionMinutes, hostIds },
      now,
    );
    return { id, name, hostIds, sortOrder };
  });
}

export async function updateStudioAccess(admin: SessionUser, studioId: string, hostIds: string[], now: number) {
  return withTransaction(async (conn) => {
    const studioRows = await dbQuery<AnyRow>(conn, 'SELECT id, name FROM studios WHERE id = ? FOR UPDATE', [studioId]);
    if (!studioRows[0]) throw notFound('Studio tidak ditemukan.');
    const valid = await validateHostIds(conn, hostIds);
    const before = await dbQuery<AnyRow>(conn, 'SELECT user_id AS userId FROM studio_hosts WHERE studio_id = ?', [studioId]);
    await dbExecute(conn, 'DELETE FROM studio_hosts WHERE studio_id = ?', [studioId]);
    for (const userId of valid) {
      await dbExecute(conn, 'INSERT INTO studio_hosts (studio_id, user_id) VALUES (?, ?)', [studioId, userId]);
    }
    await writeAudit(
      conn,
      admin,
      'settings.studio_access',
      'studio',
      studioId,
      { before: before.map((b) => b.userId), after: valid },
      now,
    );
    return { id: studioId, hostIds: valid };
  });
}

export async function createUser(admin: SessionUser, input: CreateUserInput, now: number) {
  const name = input.name.trim();
  const username = input.username.trim().toLowerCase();
  if (name.length < 2 || name.length > 60) throw badRequest('INVALID_NAME', 'Nama harus 2–60 karakter.');
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw badRequest('INVALID_USERNAME', 'Username 3–32 karakter: huruf kecil, angka, titik, minus, atau garis bawah.');
  if (input.password.length < 8 || input.password.length > 100) throw badRequest('WEAK_PASSWORD', 'Kata sandi minimal 8 karakter.');
  if (input.role !== 'host' && input.role !== 'admin') throw badRequest('INVALID_ROLE', 'Peran harus host atau admin.');

  return withTransaction(async (conn) => {
    const dup = await dbQuery<AnyRow>(conn, 'SELECT id FROM users WHERE username = ? LIMIT 1', [username]);
    if (dup[0]) throw conflict('USERNAME_TAKEN', `Username "${username}" sudah dipakai.`);
    const studioIds = [...new Set(input.studioIds)];
    if (studioIds.length > 0) {
      const found = await dbQuery<AnyRow>(conn, 'SELECT id FROM studios WHERE active = 1 AND id IN (?)', [studioIds]);
      if (found.length !== studioIds.length) throw badRequest('INVALID_STUDIOS', 'Ada studio yang tidak ditemukan atau tidak aktif.');
    }
    const id = `u_${crypto.randomBytes(6).toString('hex')}`;
    const hash = await bcrypt.hash(input.password, 10);
    const initials = initialsOf(name);
    await dbExecute(conn, 'INSERT INTO users (id, username, password_hash, name, initials, role, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)', [
      id,
      username,
      hash,
      name,
      initials,
      input.role,
      now,
    ]);
    for (const studioId of studioIds) {
      await dbExecute(conn, 'INSERT INTO studio_hosts (studio_id, user_id) VALUES (?, ?)', [studioId, id]);
    }
    await writeAudit(conn, admin, 'settings.user_create', 'user', id, { username, name, role: input.role, studioIds }, now);
    return { id, username, name, initials, role: input.role, studios: studioIds };
  });
}

export async function saveHostTargets(admin: SessionUser, month: string, targets: TargetInput[], now: number) {
  assertMonth(month);
  if (targets.length === 0) throw badRequest('EMPTY_TARGETS', 'Tidak ada target yang dikirim.');
  const seen = new Set<string>();
  for (const t of targets) {
    if (seen.has(t.hostId)) throw badRequest('DUPLICATE_HOST', 'Host yang sama dikirim lebih dari sekali.');
    seen.add(t.hostId);
    if (t.targetGmv !== null && (!Number.isSafeInteger(t.targetGmv) || t.targetGmv < 0)) {
      throw badRequest('INVALID_TARGET', 'Target GMV harus bilangan bulat rupiah 0 atau lebih, atau kosong.');
    }
  }

  await withTransaction(async (conn) => {
    await dbExecute(conn, `INSERT INTO monthly_reports (month, status) VALUES (?, 'draft') ON DUPLICATE KEY UPDATE month = month`, [month]);
    const rep = await dbQuery<AnyRow>(conn, 'SELECT status FROM monthly_reports WHERE month = ? FOR UPDATE', [month]);
    if (rep[0]?.status === 'final') throw conflict('MONTH_FINAL', `Bulan ${month} sudah final. Buka kembali bulan tersebut sebelum mengubah target.`);
    const hostIds = targets.map((t) => t.hostId);
    const existing = await dbQuery<AnyRow>(conn, 'SELECT id FROM users WHERE active = 1 AND id IN (?)', [hostIds]);
    if (existing.length !== hostIds.length) throw badRequest('INVALID_HOSTS', 'Ada host yang tidak ditemukan atau tidak aktif.');
    for (const t of targets) {
      if (t.targetGmv === null) {
        await dbExecute(conn, 'DELETE FROM host_targets WHERE month = ? AND host_id = ?', [month, t.hostId]);
      } else {
        await dbExecute(
          conn,
          `INSERT INTO host_targets (month, host_id, target_gmv, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE target_gmv = VALUES(target_gmv), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
          [month, t.hostId, t.targetGmv, admin.id, now],
        );
      }
    }
    await writeAudit(conn, admin, 'report.targets', 'report', month, { month, targets }, now);
  });
  return { month, count: targets.filter((t) => t.targetGmv !== null).length };
}


function validateStudioFields(fields: CreateStudioInput): void {
  const name = fields.name.trim();
  if (name.length < 2 || name.length > 40) throw badRequest('INVALID_NAME', 'Nama studio harus 2–40 karakter.');
  if (!Number.isInteger(fields.openMinute) || !Number.isInteger(fields.closeMinute) || fields.openMinute < 0 || fields.closeMinute > 1440 || fields.openMinute >= fields.closeMinute) {
    throw badRequest('INVALID_HOURS', 'Jam buka harus lebih awal dari jam tutup (dalam menit 0–1440).');
  }
  if (!Number.isInteger(fields.perSessionMinutes) || fields.perSessionMinutes < 15 || fields.perSessionMinutes > 240) {
    throw badRequest('INVALID_DURATION', 'Durasi Per Sesi harus 15–240 menit.');
  }
  if (fields.earlyToleranceMin < 0 || fields.lateToleranceMin < 0 || fields.earlyToleranceMin + fields.lateToleranceMin >= fields.perSessionMinutes) {
    throw badRequest('INVALID_TOLERANCE', 'Toleransi awal + terlambat harus lebih kecil dari durasi slot.');
  }
  if (!fields.allowPerSession && !fields.allowFulltime) throw badRequest('INVALID_TYPES', 'Aktifkan minimal satu tipe live.');
}

export async function updateStudio(admin: SessionUser, studioId: string, input: UpdateStudioInput, now: number) {
  return withTransaction(async (conn) => {
    const rows = await dbQuery<AnyRow>(conn, 'SELECT * FROM studios WHERE id = ? FOR UPDATE', [studioId]);
    const cur = rows[0];
    if (!cur) throw notFound('Studio tidak ditemukan.');

    const merged: CreateStudioInput = {
      name: input.name !== undefined ? input.name.trim() : cur.name,
      openMinute: input.openMinute ?? Number(cur.open_minute),
      closeMinute: input.closeMinute ?? Number(cur.close_minute),
      perSessionMinutes: input.perSessionMinutes ?? Number(cur.per_session_minutes),
      earlyToleranceMin: input.earlyToleranceMin ?? Number(cur.early_tolerance_min),
      lateToleranceMin: input.lateToleranceMin ?? Number(cur.late_tolerance_min),
      allowPerSession: input.allowPerSession !== undefined ? input.allowPerSession : Boolean(cur.allow_per_session),
      allowFulltime: input.allowFulltime !== undefined ? input.allowFulltime : Boolean(cur.allow_fulltime),
      hostIds: input.hostIds ?? [],
    };
    validateStudioFields(merged);
    const nextActive = input.active !== undefined ? input.active : Boolean(cur.active);

    if (merged.name !== cur.name) {
      const dup = await dbQuery<AnyRow>(conn, 'SELECT id FROM studios WHERE name = ? AND id <> ? LIMIT 1', [merged.name, studioId]);
      if (dup[0]) throw conflict('STUDIO_NAME_TAKEN', `Studio "${merged.name}" sudah ada.`);
    }
    if (!nextActive && Boolean(cur.active)) {
      const running = await dbQuery<AnyRow>(conn, `SELECT COUNT(*) AS c FROM live_sessions WHERE studio_id = ? AND status = 'running'`, [studioId]);
      if (Number(running[0]?.c ?? 0) > 0) {
        throw conflict('STUDIO_IN_USE', 'Studio masih memiliki sesi berjalan. Hentikan sesi terlebih dahulu sebelum menonaktifkan studio.');
      }
    }

    let nextHostIds = input.hostIds;
    if (nextHostIds !== undefined) {
      const unique = [...new Set(nextHostIds)];
      const found = unique.length > 0 ? await dbQuery<AnyRow>(conn, 'SELECT id, active FROM users WHERE id IN (?)', [unique]) : [];
      if (found.length !== unique.length) throw badRequest('INVALID_HOSTS', 'Ada host yang tidak ditemukan.');
      // Archived users keep history but lose studio access on the next studio edit.
      nextHostIds = found.filter((u) => Boolean(u.active)).map((u) => u.id as string);
    }
    const beforeAccess = await dbQuery<AnyRow>(conn, 'SELECT user_id AS userId FROM studio_hosts WHERE studio_id = ?', [studioId]);

    await dbExecute(
      conn,
      `UPDATE studios
          SET name = ?, open_minute = ?, close_minute = ?, per_session_minutes = ?,
              early_tolerance_min = ?, late_tolerance_min = ?, allow_per_session = ?, allow_fulltime = ?, active = ?
        WHERE id = ?`,
      [
        merged.name,
        merged.openMinute,
        merged.closeMinute,
        merged.perSessionMinutes,
        merged.earlyToleranceMin,
        merged.lateToleranceMin,
        merged.allowPerSession ? 1 : 0,
        merged.allowFulltime ? 1 : 0,
        nextActive ? 1 : 0,
        studioId,
      ],
    );
    if (nextHostIds !== undefined) {
      await dbExecute(conn, 'DELETE FROM studio_hosts WHERE studio_id = ?', [studioId]);
      for (const userId of nextHostIds) {
        await dbExecute(conn, 'INSERT INTO studio_hosts (studio_id, user_id) VALUES (?, ?)', [studioId, userId]);
      }
    }
    await writeAudit(
      conn,
      admin,
      'settings.studio_update',
      'studio',
      studioId,
      {
        before: {
          name: cur.name,
          openMinute: Number(cur.open_minute),
          closeMinute: Number(cur.close_minute),
          perSessionMinutes: Number(cur.per_session_minutes),
          earlyToleranceMin: Number(cur.early_tolerance_min),
          lateToleranceMin: Number(cur.late_tolerance_min),
          allowPerSession: Boolean(cur.allow_per_session),
          allowFulltime: Boolean(cur.allow_fulltime),
          active: Boolean(cur.active),
          hostIds: beforeAccess.map((b) => b.userId),
        },
        after: { ...merged, hostIds: nextHostIds ?? beforeAccess.map((b) => b.userId), active: nextActive },
      },
      now,
    );
    return { id: studioId, ...merged, hostIds: nextHostIds ?? beforeAccess.map((b) => b.userId), active: nextActive };
  });
}

export async function updateUser(admin: SessionUser, userId: string, input: UpdateUserInput, now: number) {
  return withTransaction(async (conn) => {
    const rows = await dbQuery<AnyRow>(conn, 'SELECT * FROM users WHERE id = ? FOR UPDATE', [userId]);
    const cur = rows[0];
    if (!cur) throw notFound('Pengguna tidak ditemukan.');

    const nextName = input.name !== undefined ? input.name.trim() : cur.name;
    const nextUsername = input.username !== undefined ? input.username.trim().toLowerCase() : cur.username;
    const nextRole: 'host' | 'admin' = input.role ?? cur.role;
    const nextActive = input.active !== undefined ? input.active : Boolean(cur.active);
    const newPassword = input.password ? input.password : null;

    if (nextName.length < 2 || nextName.length > 60) throw badRequest('INVALID_NAME', 'Nama harus 2–60 karakter.');
    if (!/^[a-z0-9._-]{3,32}$/.test(nextUsername)) throw badRequest('INVALID_USERNAME', 'Username 3–32 karakter: huruf kecil, angka, titik, minus, atau garis bawah.');
    if (newPassword !== null && (newPassword.length < 8 || newPassword.length > 100)) throw badRequest('WEAK_PASSWORD', 'Kata sandi minimal 8 karakter.');
    if (nextRole !== 'host' && nextRole !== 'admin') throw badRequest('INVALID_ROLE', 'Peran harus host atau admin.');

    const self = userId === admin.id;
    if (self && nextRole !== 'admin') throw conflict('CANNOT_DEMOTE_SELF', 'Tidak dapat menurunkan peran akun sendiri dari admin.');
    if (self && !nextActive) throw conflict('CANNOT_ARCHIVE_SELF', 'Tidak dapat mengarsipkan akun sendiri.');
    const wasActiveAdmin = cur.role === 'admin' && Boolean(cur.active);
    if (wasActiveAdmin && (nextRole !== 'admin' || !nextActive)) {
      const others = await dbQuery<AnyRow>(conn, `SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1 AND id <> ?`, [userId]);
      if (Number(others[0]?.c ?? 0) === 0) throw conflict('LAST_ADMIN', 'Minimal harus ada satu admin aktif.');
    }

    if (nextUsername !== cur.username) {
      const dup = await dbQuery<AnyRow>(conn, 'SELECT id FROM users WHERE username = ? AND id <> ? LIMIT 1', [nextUsername, userId]);
      if (dup[0]) throw conflict('USERNAME_TAKEN', `Username "${nextUsername}" sudah dipakai.`);
    }

    if (Boolean(cur.active) && !nextActive) {
      const open = await dbQuery<AnyRow>(conn, `SELECT COUNT(*) AS c FROM live_sessions WHERE host_id = ? AND status IN ('running','awaiting_viewers')`, [userId]);
      if (Number(open[0]?.c ?? 0) > 0) {
        throw conflict('HOST_HAS_OPEN_SESSION', `${cur.name} masih memiliki sesi berjalan atau menunggu viewers. Minta host menyelesaikan sesinya sebelum diarsipkan.`);
      }
    }

    let nextStudioIds: string[] | undefined;
    if (input.studioIds !== undefined) {
      const unique = [...new Set(input.studioIds)];
      const found = unique.length > 0 ? await dbQuery<AnyRow>(conn, 'SELECT id, active FROM studios WHERE id IN (?)', [unique]) : [];
      if (found.length !== unique.length) throw badRequest('INVALID_STUDIOS', 'Ada studio yang tidak ditemukan.');
      // Archived studios are dropped on save; they cannot be newly assigned.
      nextStudioIds = found.filter((st) => Boolean(st.active)).map((st) => st.id as string);
    }
    const beforeAccess = await dbQuery<AnyRow>(conn, 'SELECT studio_id AS studioId FROM studio_hosts WHERE user_id = ?', [userId]);

    let passwordHash = cur.password_hash;
    let sessionsRevoked = false;
    if (newPassword !== null) {
      passwordHash = await bcrypt.hash(newPassword, 10);
      await dbExecute(conn, 'DELETE FROM auth_sessions WHERE user_id = ?', [userId]);
      sessionsRevoked = true;
    }

    await dbExecute(conn, 'UPDATE users SET username = ?, password_hash = ?, name = ?, initials = ?, role = ?, active = ? WHERE id = ?', [
      nextUsername,
      passwordHash,
      nextName,
      initialsOf(nextName),
      nextRole,
      nextActive ? 1 : 0,
      userId,
    ]);

    if (nextStudioIds !== undefined) {
      await dbExecute(conn, 'DELETE FROM studio_hosts WHERE user_id = ?', [userId]);
      for (const studioId of nextStudioIds) {
        await dbExecute(conn, 'INSERT INTO studio_hosts (studio_id, user_id) VALUES (?, ?)', [studioId, userId]);
      }
    }

    await writeAudit(
      conn,
      admin,
      'settings.user_update',
      'user',
      userId,
      {
        before: { username: cur.username, name: cur.name, role: cur.role, active: Boolean(cur.active), studios: beforeAccess.map((b) => b.studioId) },
        after: { username: nextUsername, name: nextName, role: nextRole, active: nextActive, studios: nextStudioIds ?? beforeAccess.map((b) => b.studioId), passwordChanged: newPassword !== null, sessionsRevoked },
      },
      now,
    );
    return {
      id: userId,
      username: nextUsername,
      name: nextName,
      initials: initialsOf(nextName),
      role: nextRole,
      active: nextActive,
      studios: nextStudioIds ?? beforeAccess.map((b) => b.studioId),
      sessionsRevoked,
    };
  });
}

export async function deleteUser(admin: SessionUser, userId: string, now: number) {
  return withTransaction(async (conn) => {
    const rows = await dbQuery<AnyRow>(conn, 'SELECT id, username, name, role, active FROM users WHERE id = ? FOR UPDATE', [userId]);
    const cur = rows[0];
    if (!cur) throw notFound('Pengguna tidak ditemukan.');
    if (userId === admin.id) throw conflict('CANNOT_DELETE_SELF', 'Tidak dapat menghapus akun sendiri.');
    if (cur.role === 'admin' && Boolean(cur.active)) {
      const others = await dbQuery<AnyRow>(conn, `SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1 AND id <> ?`, [userId]);
      if (Number(others[0]?.c ?? 0) === 0) throw conflict('LAST_ADMIN', 'Minimal harus ada satu admin aktif.');
    }
    const counts = await dbQuery<AnyRow>(
      conn,
      `SELECT
         (SELECT COUNT(*) FROM live_sessions WHERE host_id = ?) AS sessions,
         (SELECT COUNT(*) FROM orders WHERE actual_host_id = ?) AS orders,
         (SELECT COUNT(*) FROM session_corrections WHERE admin_id = ?) AS corrections,
         (SELECT COUNT(*) FROM import_batches WHERE created_by = ?) AS imports,
         (SELECT COUNT(*) FROM monthly_reports WHERE finalized_by = ?) AS finalized`,
      [userId, userId, userId, userId, userId],
    );
    const c = counts[0] ?? {};
    const total = Number(c.sessions ?? 0) + Number(c.orders ?? 0) + Number(c.corrections ?? 0) + Number(c.imports ?? 0) + Number(c.finalized ?? 0);
    if (total > 0) {
      throw conflict(
        'USER_HAS_TRANSACTIONS',
        `Pengguna "${cur.name}" sudah memiliki riwayat (${c.sessions} sesi, ${c.orders} pesanan, ${c.corrections} koreksi, ${c.imports} impor, ${c.finalized} finalisasi) dan tidak dapat dihapus. Arsipkan pengguna agar tidak dapat masuk.`,
        { sessions: Number(c.sessions ?? 0), orders: Number(c.orders ?? 0), corrections: Number(c.corrections ?? 0), imports: Number(c.imports ?? 0), finalized: Number(c.finalized ?? 0) },
      );
    }
    await dbExecute(conn, 'DELETE FROM host_targets WHERE host_id = ?', [userId]);
    await dbExecute(conn, 'DELETE FROM studio_hosts WHERE user_id = ?', [userId]);
    await dbExecute(conn, 'DELETE FROM auth_sessions WHERE user_id = ?', [userId]);
    await dbExecute(conn, 'DELETE FROM users WHERE id = ?', [userId]);
    await writeAudit(conn, admin, 'settings.user_delete', 'user', userId, { username: cur.username, name: cur.name, role: cur.role }, now);
    return { id: userId, deleted: true };
  });
}
