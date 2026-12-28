import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(root, '.env.local');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const conn = await mysql.createConnection({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'hostlive_final',
});

const now = Date.now();
const password = process.env.SEED_PASSWORD;
if (!password || password.length < 8) throw new Error('Set SEED_PASSWORD (minimal 8 karakter) sebelum menjalankan seed.');
const hash = await bcrypt.hash(password, 10);
const users = [
  ['u_frisya', 'frisya', 'Frisya', 'FR', 'host', 1],
  ['u_yuli', 'yuli', 'Yuli', 'YL', 'host', 1],
  ['u_risa', 'risa', 'Risa', 'RS', 'admin', 2],
  ['u_sofa', 'sofa', 'Sofa', 'SF', 'host', 3],
  ['u_zahra', 'zahra', 'Zahra', 'ZH', 'host', 4],
  ['u_nayla', 'nayla', 'Nayla', 'NY', 'host', 5],
  ['u_safira', 'safira', 'Safira', 'SA', 'host', 6],
];
for (const [id, username, name, initials, role] of users) {
  await conn.query(
    `INSERT INTO users (id, username, password_hash, name, initials, role, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)
     ON DUPLICATE KEY UPDATE name=VALUES(name), initials=VALUES(initials), role=VALUES(role), password_hash=VALUES(password_hash), active=1`,
    [id, username, hash, name, initials, role, now],
  );
}

const studios = [
  ['st_furniture', 'Furniture', 1, 480, 1080, 1],
  ['st_elektronik', 'Elektronik', 2, 360, 1320, 12],
];
for (const [id, name, sort, open, close] of studios) {
  await conn.query(
    `INSERT INTO studios (id, name, sort_order, open_minute, close_minute, active) VALUES (?, ?, ?, ?, ?, 1)
     ON DUPLICATE KEY UPDATE name=VALUES(name), sort_order=VALUES(sort_order), open_minute=VALUES(open_minute), close_minute=VALUES(close_minute), active=1`,
    [id, name, sort, open, close],
  );
}

const access = [
  ['st_furniture', 'u_frisya'],
  ['st_furniture', 'u_yuli'],
  ['st_furniture', 'u_risa'],
  ['st_elektronik', 'u_sofa'],
  ['st_elektronik', 'u_zahra'],
  ['st_elektronik', 'u_nayla'],
  ['st_elektronik', 'u_safira'],
  ['st_elektronik', 'u_risa'],
];
for (const [studioId, userId] of access) {
  await conn.query('INSERT IGNORE INTO studio_hosts (studio_id, user_id) VALUES (?, ?)', [studioId, userId]);
}
console.log('seed complete: users, studios, studio_hosts');
await conn.end();
