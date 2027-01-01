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

const dbName = process.env.DB_NAME || 'hostlive_final';
if (!/^[a-zA-Z0-9_]+$/.test(dbName)) throw new Error('DB_NAME must be alphanumeric/underscore');

const conn = await mysql.createConnection({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  multipleStatements: true,
});
await conn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
await conn.query(`USE \`${dbName}\``);
const schema = fs.readFileSync(path.join(root, 'db', 'schema.sql'), 'utf8');
await conn.query(schema);
const [userColumns] = await conn.query('SHOW COLUMNS FROM users');
for (const [name, definition] of [['avatar_mime', 'VARCHAR(16) NULL'], ['avatar_data', 'MEDIUMBLOB NULL']]) {
  if (!userColumns.some((column) => column.Field === name)) await conn.query(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
}
const [orderColumns] = await conn.query('SHOW COLUMNS FROM orders');
for (const [name, definition] of [['est_commission_standard', 'BIGINT NULL'], ['est_commission_ads', 'BIGINT NULL'], ['est_bonus', 'BIGINT NULL']]) {
  if (!orderColumns.some((column) => column.Field === name)) await conn.query(`ALTER TABLE orders ADD COLUMN ${name} ${definition}`);
}
const [assetColumns] = await conn.query('SHOW COLUMNS FROM finance_assets');
if (!assetColumns.some((column) => column.Field === 'supplier_id')) {
  await conn.query('ALTER TABLE finance_assets ADD COLUMN supplier_id BIGINT UNSIGNED NULL, ADD KEY idx_fin_asset_supplier (supplier_id), ADD CONSTRAINT fk_fin_asset_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id)');
}
const [withdrawalColumns] = await conn.query('SHOW COLUMNS FROM finance_withdrawals');
if (!withdrawalColumns.some((column) => column.Field === 'failed_at')) {
  await conn.query('ALTER TABLE finance_withdrawals ADD COLUMN failed_at BIGINT NULL AFTER received_at');
}
for (const [name, definition] of [['proof_mime', 'VARCHAR(32) NULL'], ['proof_data', 'MEDIUMBLOB NULL'], ['proof_uploaded_at', 'BIGINT NULL']]) {
  if (!withdrawalColumns.some((column) => column.Field === name)) await conn.query(`ALTER TABLE finance_withdrawals ADD COLUMN ${name} ${definition} AFTER failed_at`);
}
console.log(`schema applied to ${dbName}`);
await conn.end();
