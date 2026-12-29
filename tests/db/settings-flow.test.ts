import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import bcrypt from 'bcryptjs';
import { dbQuery, getPool, resetPool } from '@/lib/db';
import { setupTestDb, resetAndSeed, USERS, T, insertLiveOrder } from './helpers';
import { createStudio, createUser, deleteUser, getSettingsData, saveHostTargets, updateStudio, updateStudioAccess, updateUser } from '@/modules/settings/settings-service';
import { startSession, stopSession, submitViewers } from '@/modules/live/live-service';
import { getReportView } from '@/modules/reports/report-view-service';
import { getHostSessions } from '@/modules/live/host-history-service';
import { getHostHome } from '@/modules/live/live-service';

const { u_frisya: FRISYA, u_yuli: YULI, u_risa: RISA } = USERS;

beforeAll(async () => {
  await setupTestDb();
});
beforeEach(async () => {
  await resetAndSeed();
});
afterAll(async () => {
  await resetPool();
});

describe('settings: users, studios, access, and host GMV targets', () => {
  it('creates a user with role and hashed password, then rejects duplicate usernames', async () => {
    const created = await createUser(
      RISA,
      { name: 'Dinda Putri', username: 'Dinda', password: 'rahasia123', role: 'host', studioIds: ['st_furniture'] },
      T('2026-12-10', 9, 0),
    );
    expect(created.username).toBe('dinda');
    expect(created.role).toBe('host');
    expect(created.initials).toBe('DP');
    const rows = await dbQuery<{ password_hash: string; role: string }>(getPool(), 'SELECT password_hash, role FROM users WHERE id = ?', [created.id]);
    expect(rows[0].role).toBe('host');
    expect(await bcrypt.compare('rahasia123', rows[0].password_hash)).toBe(true);
    const access = await dbQuery<{ studio_id: string }>(getPool(), 'SELECT studio_id FROM studio_hosts WHERE user_id = ?', [created.id]);
    expect(access.map((a) => a.studio_id)).toEqual(['st_furniture']);
    await expect(
      createUser(RISA, { name: 'Dinda Lain', username: 'dinda', password: 'rahasia123', role: 'admin', studioIds: [] }, T('2026-12-10', 9, 1)),
    ).rejects.toMatchObject({ code: 'USERNAME_TAKEN' });
  });

  it('creates a studio with rules and access, and updates studio access', async () => {
    const studio = await createStudio(
      RISA,
      {
        name: 'Gaming',
        openMinute: 600,
        closeMinute: 1320,
        perSessionMinutes: 90,
        earlyToleranceMin: 10,
        lateToleranceMin: 10,
        allowPerSession: true,
        allowFulltime: true,
        hostIds: ['u_frisya'],
      },
      T('2026-12-10', 9, 0),
    );
    expect(studio.id).toMatch(/^st_/);
    const home = await getHostHome(FRISYA, T('2026-12-10', 10, 0));
    const gaming = home.studios.find((s) => s.id === studio.id);
    expect(gaming).toBeTruthy();
    expect(gaming?.openMinute).toBe(600);
    expect(gaming?.perSessionMinutes).toBe(90);

    const yuliHomeBefore = await getHostHome(YULI, T('2026-12-10', 10, 0));
    expect(yuliHomeBefore.studios.some((s) => s.id === studio.id)).toBe(false);
    await updateStudioAccess(RISA, studio.id, ['u_frisya', 'u_yuli'], T('2026-12-10', 9, 2));
    const yuliHomeAfter = await getHostHome(YULI, T('2026-12-10', 10, 0));
    expect(yuliHomeAfter.studios.some((s) => s.id === studio.id)).toBe(true);

    await expect(
      createStudio(
        RISA,
        { name: 'Gaming', openMinute: 600, closeMinute: 1320, perSessionMinutes: 60, earlyToleranceMin: 10, lateToleranceMin: 15, allowPerSession: true, allowFulltime: true, hostIds: [] },
        T('2026-12-10', 9, 3),
      ),
    ).rejects.toMatchObject({ code: 'STUDIO_NAME_TAKEN' });
    await expect(
      createStudio(
        RISA,
        { name: 'Rusak', openMinute: 600, closeMinute: 500, perSessionMinutes: 60, earlyToleranceMin: 10, lateToleranceMin: 15, allowPerSession: true, allowFulltime: true, hostIds: [] },
        T('2026-12-10', 9, 4),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_HOURS' });
  });

  it('saves per-host monthly GMV targets and measures them against actual GMV (TMS excluded)', async () => {
    const day = '2026-12-10';
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T(day, 8, 0));
    await insertLiveOrder({ orderId: 'P1', studioId: 'st_furniture', timeMs: T(day, 8, 30), gmv: 1000000, statusClass: 'paid' });
    await insertLiveOrder({ orderId: 'T1', studioId: 'st_furniture', timeMs: T(day, 8, 40), gmv: 700000, statusClass: 'tms' });
    await stopSession(FRISYA, s.id, T(day, 9, 0));
    await submitViewers(FRISYA, s.id, 12, T(day, 9, 0));

    const saved = await saveHostTargets(RISA, '2026-12', [{ hostId: 'u_frisya', targetGmv: 2000000 }, { hostId: 'u_sofa', targetGmv: null }], T(day, 10, 0));
    expect(saved.count).toBe(1);

    const report = await getReportView('2026-12', null, null, T(day, 10, 1));
    const host = report.hosts.find((h) => h.hostId === 'u_frisya');
    expect(host).toMatchObject({ gmv: 1000000, targetGmv: 2000000, achievementPct: 50, tmsGmv: 700000, cancellations: 1 });

    const hostHistory = await getHostSessions(FRISYA, T(day, 10, 2));
    expect(hostHistory.monthTarget).toMatchObject({ month: '2026-12', targetGmv: 2000000, achievedGmv: 1000000, achievementPct: 50, orderCount: 1 });

    const settings = await getSettingsData('2026-12', T(day, 10, 3));
    expect(settings.targets).toEqual([{ hostId: 'u_frisya', targetGmv: 2000000 }]);
    expect(settings.achievedByHost.u_frisya).toBe(1000000);
    expect(settings.targetMonthFinal).toBe(false);

    await expect(saveHostTargets(RISA, '2026-12', [{ hostId: 'u_frisya', targetGmv: -1 }], T(day, 10, 4))).rejects.toMatchObject({ code: 'INVALID_TARGET' });
    await expect(saveHostTargets(RISA, '2026-13', [{ hostId: 'u_frisya', targetGmv: 1 }], T(day, 10, 5))).rejects.toMatchObject({ code: 'INVALID_MONTH' });
  });


  it('edits an existing studio (name, hours, rules, access) and blocks archiving while a session is running', async () => {
    const studio = await createStudio(
      RISA,
      { name: 'Gaming', openMinute: 600, closeMinute: 1320, perSessionMinutes: 90, earlyToleranceMin: 10, lateToleranceMin: 10, allowPerSession: true, allowFulltime: true, hostIds: ['u_frisya'] },
      T('2026-12-10', 9, 0),
    );
    await updateStudio(
      RISA,
      studio.id,
      { name: 'Gaming Pro', openMinute: 540, closeMinute: 1380, perSessionMinutes: 120, earlyToleranceMin: 15, lateToleranceMin: 15, allowFulltime: true, hostIds: ['u_frisya', 'u_yuli'] },
      T('2026-12-10', 9, 1),
    );
    const settings = await getSettingsData('2026-12', T('2026-12-10', 9, 2));
    const updated = settings.studios.find((st) => st.id === studio.id);
    expect(updated).toMatchObject({ name: 'Gaming Pro', openMinute: 540, closeMinute: 1380, perSessionMinutes: 120, allowPerSession: true, allowFulltime: true, hostIds: ['u_frisya', 'u_yuli'] });
    const home = await getHostHome(FRISYA, T('2026-12-10', 9, 30));
    expect(home.studios.find((st) => st.id === studio.id)?.perSessionMinutes).toBe(120);

    // a running session prevents archiving the studio
    const s = await startSession(FRISYA, { studioId: studio.id, type: 'fulltime' }, T('2026-12-10', 10, 0));
    await expect(updateStudio(RISA, studio.id, { active: false }, T('2026-12-10', 10, 5))).rejects.toMatchObject({ code: 'STUDIO_IN_USE' });
    await stopSession(FRISYA, s.id, T('2026-12-10', 10, 30));
    await submitViewers(FRISYA, s.id, 5, T('2026-12-10', 10, 30));
    const archived = await updateStudio(RISA, studio.id, { active: false }, T('2026-12-10', 10, 31));
    expect(archived.active).toBe(false);
    const homeAfter = await getHostHome(FRISYA, T('2026-12-10', 10, 32));
    expect(homeAfter.studios.some((st) => st.id === studio.id)).toBe(false);
    await expect(updateStudio(RISA, studio.id, { name: 'Furniture' }, T('2026-12-10', 10, 33))).rejects.toMatchObject({ code: 'STUDIO_NAME_TAKEN' });
  });

  it('edits a user (identity, role, access, password with session revocation) and guards the last admin', async () => {
    const created = await createUser(RISA, { name: 'Dinda', username: 'dinda', password: 'rahasia123', role: 'host', studioIds: ['st_furniture'] }, T('2026-12-10', 9, 0));
    await getPool().query('INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (SHA2(?, 256), ?, ?, ?)', ['tok-dinda', created.id, 1, 9_999_999_999_999]);
    await updateUser(
      RISA,
      created.id,
      { name: 'Dinda Putri', username: 'dinda.p', role: 'admin', studioIds: ['st_furniture', 'st_elektronik'], password: 'sandiBaru123' },
      T('2026-12-10', 9, 1),
    );
    const rows = await dbQuery(getPool(), 'SELECT username, name, initials, role, active, password_hash FROM users WHERE id = ?', [created.id]);
    expect(rows[0]).toMatchObject({ username: 'dinda.p', name: 'Dinda Putri', initials: 'DP', role: 'admin' });
    expect(Number(rows[0].active)).toBe(1);
    expect(await bcrypt.compare('sandiBaru123', rows[0].password_hash)).toBe(true);
    const access = await dbQuery<{ studio_id: string }>(getPool(), 'SELECT studio_id FROM studio_hosts WHERE user_id = ? ORDER BY studio_id', [created.id]);
    expect(access.map((a) => a.studio_id)).toEqual(['st_elektronik', 'st_furniture']);
    const sessions = await dbQuery(getPool(), 'SELECT COUNT(*) AS c FROM auth_sessions WHERE user_id = ?', [created.id]);
    expect(Number(sessions[0].c)).toBe(0);

    await expect(updateUser(RISA, 'u_risa', { role: 'host' }, T('2026-12-10', 9, 2))).rejects.toMatchObject({ code: 'CANNOT_DEMOTE_SELF' });
    await expect(updateUser(RISA, 'u_risa', { active: false }, T('2026-12-10', 9, 3))).rejects.toMatchObject({ code: 'CANNOT_ARCHIVE_SELF' });
    await expect(updateUser(RISA, 'u_risa', { name: 'Risa Admin', username: 'risa' }, T('2026-12-10', 9, 4))).resolves.toMatchObject({ name: 'Risa Admin' });
  });


  it('drops archived studios when a user is edited instead of failing the save', async () => {
    const dinda = await createUser(RISA, { name: 'Dinda', username: 'dinda', password: 'rahasia123', role: 'host', studioIds: ['st_furniture'] }, T('2026-12-10', 9, 0));
    const studio = await createStudio(
      RISA,
      { name: 'Gaming', openMinute: 600, closeMinute: 1200, perSessionMinutes: 60, earlyToleranceMin: 10, lateToleranceMin: 15, allowPerSession: true, allowFulltime: true, hostIds: [dinda.id] },
      T('2026-12-10', 9, 1),
    );
    await updateStudio(RISA, studio.id, { active: false }, T('2026-12-10', 9, 2));
    const updated = await updateUser(RISA, dinda.id, { name: 'Dinda Putri', studioIds: ['st_furniture', studio.id] }, T('2026-12-10', 9, 3));
    expect(updated.studios).toEqual(['st_furniture']);
    const access = await dbQuery<{ studio_id: string }>(getPool(), 'SELECT studio_id FROM studio_hosts WHERE user_id = ?', [dinda.id]);
    expect(access.map((a) => a.studio_id)).toEqual(['st_furniture']);
  });

  it('deletes users without transactions, archives users with transactions, and refuses permanent delete for them', async () => {
    const fresh = await createUser(RISA, { name: 'Baru', username: 'baru', password: 'rahasia123', role: 'host', studioIds: ['st_furniture'] }, T('2026-12-10', 9, 0));
    await deleteUser(RISA, fresh.id, T('2026-12-10', 9, 1));
    const gone = await dbQuery(getPool(), 'SELECT COUNT(*) AS c FROM users WHERE id = ?', [fresh.id]);
    expect(Number(gone[0].c)).toBe(0);

    // Frisya has a session -> cannot be archived while the session is open
    const s = await startSession(FRISYA, { studioId: 'st_furniture', type: 'fulltime' }, T('2026-12-10', 10, 0));
    await expect(updateUser(RISA, 'u_frisya', { active: false }, T('2026-12-10', 10, 5))).rejects.toMatchObject({ code: 'HOST_HAS_OPEN_SESSION' });
    await stopSession(FRISYA, s.id, T('2026-12-10', 10, 30));
    await expect(updateUser(RISA, 'u_frisya', { active: false }, T('2026-12-10', 10, 31))).rejects.toMatchObject({ code: 'HOST_HAS_OPEN_SESSION' });
    await submitViewers(FRISYA, s.id, 5, T('2026-12-10', 10, 30));
    await expect(deleteUser(RISA, 'u_frisya', T('2026-12-10', 10, 31))).rejects.toMatchObject({ status: 409, code: 'USER_HAS_TRANSACTIONS' });
    const archived = await updateUser(RISA, 'u_frisya', { active: false }, T('2026-12-10', 10, 32));
    expect(archived.active).toBe(false);
    const still = await dbQuery(getPool(), 'SELECT active FROM users WHERE id = ?', ['u_frisya']);
    expect(Number(still[0].active)).toBe(0);
    const settings = await getSettingsData('2026-12', T('2026-12-10', 10, 33));
    expect(settings.users.find((u) => u.id === 'u_frisya')?.hasTransactions).toBe(true);
    await expect(deleteUser(RISA, 'u_risa', T('2026-12-10', 10, 34))).rejects.toMatchObject({ code: 'CANNOT_DELETE_SELF' });
  });

  it('blocks target changes on a finalized month until reopened; clearing removes the target', async () => {
    await saveHostTargets(RISA, '2026-12', [{ hostId: 'u_frisya', targetGmv: 1000000 }], T('2026-12-11', 9, 0));
    await getPool().query(`INSERT INTO monthly_reports (month, status) VALUES ('2026-12', 'final') ON DUPLICATE KEY UPDATE status = 'final'`);
    await expect(saveHostTargets(RISA, '2026-12', [{ hostId: 'u_frisya', targetGmv: 2000000 }], T('2026-12-11', 9, 1))).rejects.toMatchObject({ code: 'MONTH_FINAL' });
    await getPool().query(`UPDATE monthly_reports SET status = 'draft' WHERE month = '2026-12'`);
    await saveHostTargets(RISA, '2026-12', [{ hostId: 'u_frisya', targetGmv: null }], T('2026-12-11', 9, 2));
    const rows = await dbQuery(getPool(), 'SELECT COUNT(*) AS c FROM host_targets WHERE month = ?', ['2026-12']);
    expect(Number(rows[0].c)).toBe(0);
  });
});
