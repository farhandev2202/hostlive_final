import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, '.env.local');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const archive = 'hostlive_legacy_20261225';
const target = 'hostlive_final';
const conn = await mysql.createConnection({ host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', database: target });
const report = { usersCreatedInactive: 0, sessionsImported: 0, sessionsArchivedOnly: 0, financeOrdersImported: 0, tiktokOnlyOrdersImported: 0, targetsImported: 0, issues: [] };
const rows = async (sql, params = []) => (await conn.query(sql, params))[0];
const key = (value) => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 24);
const mapId = async (table, id) => {
  if (!id) return null;
  const found = await rows('SELECT target_id FROM legacy_import_map WHERE source_table = ? AND legacy_id = ?', [table, id]);
  return found[0]?.target_id ?? null;
};
const saveMap = async (table, oldId, newId) => conn.query('INSERT INTO legacy_import_map (source_table, legacy_id, target_id) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE target_id = target_id', [table, oldId, String(newId)]);
try {
  await conn.query('CREATE TABLE IF NOT EXISTS legacy_import_map (source_table VARCHAR(50) NOT NULL, legacy_id VARCHAR(120) NOT NULL, target_id VARCHAR(120) NOT NULL, PRIMARY KEY (source_table, legacy_id)) ENGINE=InnoDB');
  await conn.beginTransaction();
  const beforeOrders = Number((await rows('SELECT COUNT(*) AS n FROM orders'))[0].n);
  const beforeTargets = Number((await rows('SELECT COUNT(*) AS n FROM host_targets'))[0].n);
  const legacyHosts = await rows(`SELECT * FROM \`${archive}\`.hosts ORDER BY id`);
  const users = await rows('SELECT id, username FROM users');
  const userByName = new Map(users.map(u => [u.username.toLowerCase(), u.id]));
  for (const host of legacyHosts) {
    const username = host.username === 'firsya' ? 'frisya' : host.username;
    let userId = userByName.get(username.toLowerCase());
    if (!userId) {
      userId = `legacy_${key(host.id)}`;
      await conn.query('INSERT INTO users (id, username, password_hash, name, initials, role, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?) ON DUPLICATE KEY UPDATE id = id', [userId, host.username, '!legacy-disabled', host.name, host.initials, host.role, host.created_at]);
      userByName.set(username.toLowerCase(), userId);
      report.usersCreatedInactive++;
    }
    await saveMap('hosts', host.id, userId);
  }
  const oldStudios = await rows(`SELECT * FROM \`${archive}\`.studios`);
  const studios = await rows('SELECT id, name FROM studios');
  for (const old of oldStudios) {
    const match = studios.find(s => s.name.toLowerCase() === old.name.toLowerCase());
    if (!match) throw new Error(`Studio lama tidak memiliki pasangan: ${old.name}`);
    await saveMap('studios', old.id, match.id);
  }
  const oldSessions = await rows(`SELECT * FROM \`${archive}\`.sessions ORDER BY started_at, id`);
  const currentSessions = await rows('SELECT studio_id, host_id, actual_start_ms, actual_end_ms FROM live_sessions');
  for (const s of oldSessions) {
    if (s.status !== 'selesai' || !s.ended_at) { report.sessionsArchivedOnly++; continue; }
    const existingId = await mapId('sessions', s.id);
    const targetEnd = !s.cover_of && !s.flexible_session ? Date.parse(`${s.date}T00:00:00+07:00`) + Number(s.slot_end) * 60000 : null;
    if (existingId) {
      await conn.query('UPDATE live_sessions SET target_end_ms = ? WHERE id = ?', [targetEnd, Number(existingId)]);
      continue;
    }
    const studioId = await mapId('studios', s.studio_id);
    const hostId = await mapId('hosts', s.host_id);
    if (!studioId || !hostId) { report.issues.push(`Sesi ${s.id}: studio/host tidak ditemukan`); continue; }
    if (currentSessions.some(x => x.studio_id === studioId && x.host_id === hostId && Number(x.actual_start_ms) === Number(s.started_at))) { report.issues.push(`Sesi ${s.id}: kemungkinan duplikat`); continue; }
    const type = s.cover_of ? 'backup' : s.flexible_session ? 'fulltime' : 'per_session';
    const slot = type === 'per_session' ? s.slot_start : null;
    const [result] = await conn.query(`INSERT INTO live_sessions (studio_id, host_id, type, parent_session_id, business_date, slot_start_minute, target_end_ms, actual_start_ms, actual_end_ms, status, viewers, verified, source, note, version, created_by, created_at, updated_at)
      VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 'done', ?, ?, 'live', ?, 1, ?, ?, ?)`, [studioId, hostId, type, s.date, slot, targetEnd, s.started_at, s.ended_at, s.viewers === null ? null : Number(s.viewers), s.verified ? 1 : 0, s.note, hostId, s.started_at, s.ended_at]);
    await saveMap('sessions', s.id, result.insertId);
    report.sessionsImported++;
  }
  for (const s of oldSessions.filter(x => x.cover_of)) {
    const child = await mapId('sessions', s.id);
    const parent = await mapId('sessions', s.cover_of);
    if (child && parent) await conn.query('UPDATE live_sessions SET parent_session_id = ? WHERE id = ?', [Number(parent), Number(child)]);
  }
  const tiktok = await rows(`SELECT * FROM \`${archive}\`.tiktok_orders`);
  const tiktokByOrder = new Map(tiktok.map(o => [o.order_id, o]));
  const finance = await rows(`SELECT * FROM \`${archive}\`.affiliate_finance_orders`);
  const financeIds = new Set();
  for (const o of finance) {
    financeIds.add(o.order_id);
    const tik = o.source === 'live' ? tiktokByOrder.get(o.order_id) : null;
    const studioId = tik ? await mapId('studios', tik.studio_id) : null;
    const sessionId = tik ? await mapId('sessions', tik.actual_session_id || tik.session_id) : null;
    const hostId = tik ? await mapId('hosts', tik.actual_host_id) : null;
    const [result] = await conn.query(`INSERT INTO orders (order_id, sku_id, product_name, shop_name, content_type, status_raw, status_class, gmv, units, returned, est_commission, total_income, order_time_ms, order_time_raw, settlement_time_ms, settlement_raw, studio_id, session_id, actual_host_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE order_id = order_id`, [o.order_id, o.sku_id, o.product_name, o.store_name, o.source === 'live' ? 'LIVE' : o.source === 'video' ? 'Video' : 'Showcase', o.payment_status, o.finance_status, o.raw_gmv, o.qty, o.returned_qty, o.estimate, o.actual, o.order_at, o.order_date, o.settled_at, o.settled_date, studioId, sessionId ? Number(sessionId) : null, hostId, o.imported_at, o.imported_at]);
    if (result.affectedRows === 1) report.financeOrdersImported++;
  }
  for (const o of tiktok) {
    if (financeIds.has(o.order_id)) continue;
    const studioId = await mapId('studios', o.studio_id);
    const sessionId = await mapId('sessions', o.actual_session_id || o.session_id);
    const hostId = await mapId('hosts', o.actual_host_id);
    const status = o.gmv === 0 && o.raw_gmv > 0 ? 'tms' : o.payment_status === 'Sudah dibayar' ? 'paid' : o.payment_status === 'Dalam proses' ? 'pending' : 'review';
    const [result] = await conn.query(`INSERT INTO orders (order_id, sku_id, product_name, shop_name, content_type, status_raw, status_class, gmv, units, returned, est_commission, total_income, order_time_ms, order_time_raw, studio_id, session_id, actual_host_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'LIVE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE order_id = order_id`, [o.order_id, `legacy-${key(o.order_id)}`, o.product_name, o.store_name, o.payment_status, status, o.gmv, o.qty, o.returned_qty, o.commission, status === 'paid' ? o.commission : null, o.order_at, o.order_date, studioId, sessionId ? Number(sessionId) : null, hostId, o.imported_at, o.imported_at]);
    if (result.affectedRows === 1) report.tiktokOnlyOrdersImported++;
  }
  const targets = await rows(`SELECT * FROM \`${archive}\`.host_targets`);
  for (const t of targets) {
    const userId = await mapId('hosts', t.host_id);
    if (!userId) { report.issues.push(`Target ${t.month}: host tidak ditemukan`); continue; }
    const [result] = await conn.query('INSERT INTO host_targets (month, host_id, target_gmv, updated_by, updated_at) VALUES (?, ?, ?, NULL, ?) ON DUPLICATE KEY UPDATE month = month', [t.month, userId, t.target_gmv, t.updated_at]);
    if (result.affectedRows === 1) report.targetsImported++;
  }
  report.financeOrdersImported = Number((await rows('SELECT COUNT(*) AS n FROM orders'))[0].n) - beforeOrders;
  report.targetsImported = Number((await rows('SELECT COUNT(*) AS n FROM host_targets'))[0].n) - beforeTargets;
  await conn.commit();
  fs.mkdirSync('.hostlive-backups', { recursive: true });
  fs.writeFileSync('.hostlive-backups/legacy-import-report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  await conn.rollback();
  console.error('Impor dibatalkan:', error.message);
  process.exitCode = 1;
} finally {
  await conn.end();
}
