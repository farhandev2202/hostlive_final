import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { dbExecute, getPool, resetPool } from '@/lib/db';
import type { SessionUser } from '@/lib/auth';

export const TEST_DB = process.env.TEST_DB_NAME || 'hostlive_final_test';
process.env.DB_NAME = TEST_DB;

const TABLES = [
  'finance_close_versions',
  'finance_commission_openings',
  'finance_bank_reconciliations',
  'finance_bank_movements',
  'suppliers',
  'finance_assets',
  'finance_expenses',
  'finance_withdrawals',
  'finance_bank_accounts',
  'host_targets',
  'idempotency_keys',
  'audit_logs',
  'monthly_reports',
  'orders',
  'import_issues',
  'import_batches',
  'session_corrections',
  'live_sessions',
  'studio_hosts',
  'studios',
  'auth_sessions',
  'users',
];

export async function setupTestDb(): Promise<void> {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    multipleStatements: true,
  });
  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${TEST_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  await conn.query(`USE \`${TEST_DB}\``);
  const schema = fs.readFileSync(path.resolve(process.cwd(), 'db/schema.sql'), 'utf8');
  await conn.query(schema);
  const [columns] = await conn.query<any[]>('SHOW COLUMNS FROM orders');
  for (const name of ['est_commission_standard', 'est_commission_ads', 'est_bonus']) {
    if (!columns.some((column: any) => column.Field === name)) await conn.query(`ALTER TABLE orders ADD COLUMN ${name} BIGINT NULL`);
  }
  const [assetColumns] = await conn.query<any[]>('SHOW COLUMNS FROM finance_assets');
  if (!assetColumns.some((column: any) => column.Field === 'supplier_id')) {
    await conn.query('ALTER TABLE finance_assets ADD COLUMN supplier_id BIGINT UNSIGNED NULL, ADD KEY idx_fin_asset_supplier (supplier_id), ADD CONSTRAINT fk_fin_asset_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id)');
  }
  const [withdrawalColumns] = await conn.query<any[]>('SHOW COLUMNS FROM finance_withdrawals');
  if (!withdrawalColumns.some((column: any) => column.Field === 'failed_at')) {
    await conn.query('ALTER TABLE finance_withdrawals ADD COLUMN failed_at BIGINT NULL AFTER received_at');
  }
  for (const [name, definition] of [['proof_mime', 'VARCHAR(32) NULL'], ['proof_data', 'MEDIUMBLOB NULL'], ['proof_uploaded_at', 'BIGINT NULL']]) {
    if (!withdrawalColumns.some((column: any) => column.Field === name)) await conn.query(`ALTER TABLE finance_withdrawals ADD COLUMN ${name} ${definition} AFTER failed_at`);
  }
  await conn.end();
}

export async function resetAndSeed(): Promise<void> {
  await resetPool();
  process.env.DB_NAME = TEST_DB;
  const pool = getPool();
  await dbExecute(pool, 'SET FOREIGN_KEY_CHECKS = 0');
  for (const t of TABLES) await dbExecute(pool, `TRUNCATE TABLE ${t}`);
  await dbExecute(pool, 'SET FOREIGN_KEY_CHECKS = 1');

  const users = [
    ['u_frisya', 'frisya', 'Frisya', 'FR', 'host'],
    ['u_yuli', 'yuli', 'Yuli', 'YL', 'host'],
    ['u_risa', 'risa', 'Risa', 'RS', 'admin'],
    ['u_sofa', 'sofa', 'Sofa', 'SF', 'host'],
    ['u_zahra', 'zahra', 'Zahra', 'ZH', 'host'],
  ];
  for (const [id, username, name, initials, role] of users) {
    await dbExecute(pool, 'INSERT INTO users (id, username, password_hash, name, initials, role, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, 0)', [
      id,
      username,
      'x',
      name,
      initials,
      role,
    ]);
  }
  await dbExecute(pool, `INSERT INTO studios (id, name, sort_order, open_minute, close_minute, active) VALUES ('st_furniture', 'Furniture', 1, 480, 1080, 1), ('st_elektronik', 'Elektronik', 2, 360, 1320, 1)`);
  const access = [
    ['st_furniture', 'u_frisya'],
    ['st_furniture', 'u_yuli'],
    ['st_furniture', 'u_risa'],
    ['st_elektronik', 'u_sofa'],
    ['st_elektronik', 'u_zahra'],
    ['st_elektronik', 'u_risa'],
  ];
  for (const [studioId, userId] of access) {
    await dbExecute(pool, 'INSERT INTO studio_hosts (studio_id, user_id) VALUES (?, ?)', [studioId, userId]);
  }
}

const USER_MAP: Record<string, SessionUser> = {
  u_frisya: { id: 'u_frisya', username: 'frisya', name: 'Frisya', initials: 'FR', role: 'host' },
  u_yuli: { id: 'u_yuli', username: 'yuli', name: 'Yuli', initials: 'YL', role: 'host' },
  u_risa: { id: 'u_risa', username: 'risa', name: 'Risa', initials: 'RS', role: 'admin' },
  u_sofa: { id: 'u_sofa', username: 'sofa', name: 'Sofa', initials: 'SF', role: 'host' },
  u_zahra: { id: 'u_zahra', username: 'zahra', name: 'Zahra', initials: 'ZH', role: 'host' },
};
export const USERS = USER_MAP;

/** Epoch ms for a WIB wall clock time. */
export function T(date: string, hour: number, minute: number, second = 0): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d) + (hour * 60 + minute) * 60000 + second * 1000 - 7 * 3600000;
}

export async function insertLiveOrder(input: {
  orderId: string;
  skuId?: string;
  studioId?: string | null;
  timeMs: number;
  gmv: number;
  contentType?: string;
  statusClass?: 'paid' | 'pending' | 'review' | 'tms';
  totalIncome?: number | null;
  settlementMs?: number | null;
  estCommission?: number | null;
  commissionStandard?: number | null;
}): Promise<void> {
  const pool = getPool();
  await dbExecute(
    pool,
    `INSERT INTO orders (order_id, sku_id, product_id, product_name, shop_name, content_type, status_raw, status_class, price, gmv, units, returned,
       est_commission, commission_standard, total_income, order_time_ms, order_time_raw, settlement_time_ms, settlement_raw, studio_id, created_at, updated_at)
     VALUES (?, ?, 'p1', 'Produk Uji', 'toko uji', ?, 'Sudah dibayar', ?, ?, ?, 1, 0, ?, ?, ?, ?, 'raw', ?, 'raw', ?, 0, 0)`,
    [
      input.orderId,
      input.skuId ?? 's1',
      input.contentType ?? 'LIVE',
      input.statusClass ?? 'paid',
      input.gmv,
      input.gmv,
      input.estCommission ?? null,
      input.commissionStandard ?? null,
      input.totalIncome ?? null,
      input.timeMs,
      input.settlementMs ?? null,
      input.studioId ?? null,
    ],
  );
}
