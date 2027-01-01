import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, '.env.local');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const source = 'hostlive-backup-20261225-084558.sql.gz';
const archiveDb = 'hostlive_legacy_20261225';
const targetDb = 'hostlive_final';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const conn = await mysql.createConnection({ host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', multipleStatements: true });
try {
  const [tables] = await conn.query('SELECT TABLE_NAME AS name FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME', [targetDb]);
  const snapshot = { database: targetDb, createdAt: stamp, tables: {} };
  for (const table of tables) {
    const [ddl] = await conn.query(`SHOW CREATE TABLE \`${targetDb}\`.\`${table.name}\``);
    const [rows] = await conn.query(`SELECT * FROM \`${targetDb}\`.\`${table.name}\``);
    snapshot.tables[table.name] = { ddl: ddl[0]['Create Table'], rows };
  }
  fs.mkdirSync('.hostlive-backups', { recursive: true });
  const snapshotPath = `.hostlive-backups/hostlive-final-before-legacy-${stamp}.json.gz`;
  fs.writeFileSync(snapshotPath, zlib.gzipSync(Buffer.from(JSON.stringify(snapshot))));
  const input = fs.readFileSync(source);
  const sql = zlib.gunzipSync(input).toString('utf8');
  if (!sql.includes('USE `hostlive`;') || !sql.includes('CREATE DATABASE /*!32312 IF NOT EXISTS*/ `hostlive`')) throw new Error('Format database dalam backup tidak sesuai; impor dihentikan.');
  const safeSql = sql.replaceAll('`hostlive`', `\`${archiveDb}\``);
  if (safeSql.includes('`hostlive`')) throw new Error('Masih ada nama database asal.');
  await conn.query(safeSql);
  const [archiveTables] = await conn.query('SELECT TABLE_NAME AS name FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME', [archiveDb]);
  const counts = {};
  for (const table of archiveTables) {
    const [rows] = await conn.query(`SELECT COUNT(*) AS n FROM \`${archiveDb}\`.\`${table.name}\``);
    counts[table.name] = Number(rows[0].n);
  }
  const report = { source, sourceSha256: crypto.createHash('sha256').update(input).digest('hex'), snapshotPath, archiveDb, tableCounts: counts };
  fs.writeFileSync(`.hostlive-backups/legacy-restore-report-${stamp}.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await conn.end();
}
