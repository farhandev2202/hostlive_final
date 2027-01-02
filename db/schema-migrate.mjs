import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const schemaPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'schema.sql');

async function addMissingColumns(conn, table, columns) {
  const [rows] = await conn.query(`SHOW COLUMNS FROM \`${table}\``);
  const existing = new Set(rows.map((row) => row.Field));
  for (const [name, definition] of columns) {
    if (existing.has(name)) continue;
    await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${name}\` ${definition}`);
    existing.add(name);
  }
}

/** Apply db/schema.sql and bring older databases up to date without destructive changes. */
export async function ensureSchema(conn) {
  const schema = fs.readFileSync(schemaPath, 'utf8');
  await conn.query(schema);

  await addMissingColumns(conn, 'users', [
    ['avatar_mime', 'VARCHAR(16) NULL'],
    ['avatar_data', 'MEDIUMBLOB NULL'],
  ]);
  await addMissingColumns(conn, 'orders', [
    ['est_commission_standard', 'BIGINT NULL'],
    ['est_commission_ads', 'BIGINT NULL'],
    ['est_bonus', 'BIGINT NULL'],
  ]);
  await addMissingColumns(conn, 'finance_assets', [
    ['supplier_id', 'BIGINT UNSIGNED NULL'],
  ]);
  const [assetIndexes] = await conn.query('SHOW INDEX FROM `finance_assets`');
  if (!assetIndexes.some((row) => row.Key_name === 'idx_fin_asset_supplier')) {
    await conn.query('ALTER TABLE `finance_assets` ADD KEY idx_fin_asset_supplier (supplier_id)');
  }
  const [assetConstraints] = await conn.query(
    `SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'finance_assets'
        AND CONSTRAINT_NAME = 'fk_fin_asset_supplier' AND CONSTRAINT_TYPE = 'FOREIGN KEY'`,
  );
  if (assetConstraints.length === 0) {
    await conn.query('ALTER TABLE `finance_assets` ADD CONSTRAINT fk_fin_asset_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id)');
  }
  await addMissingColumns(conn, 'finance_withdrawals', [
    ['failed_at', 'BIGINT NULL AFTER received_at'],
    ['proof_mime', 'VARCHAR(32) NULL AFTER failed_at'],
    ['proof_data', 'MEDIUMBLOB NULL AFTER proof_mime'],
    ['proof_uploaded_at', 'BIGINT NULL AFTER proof_data'],
  ]);
}
