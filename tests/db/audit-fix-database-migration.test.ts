import mysql from 'mysql2/promise';
import { describe, expect, it } from 'vitest';
import { ensureSchema } from '../../db/schema-migrate.mjs';

const DB = `hostlive_audit_mig_${process.pid}`;

describe('audit fix: shared schema migration', () => {
  it('migrates legacy tables idempotently and preserves data', async () => {
    const conn = await mysql.createConnection({
      host: process.env.DB_HOST || '127.0.0.1',
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      multipleStatements: true,
    });
    try {
      await conn.query(`DROP DATABASE IF EXISTS \`${DB}\``);
      await conn.query(`CREATE DATABASE \`${DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
      await conn.query(`USE \`${DB}\``);
      await conn.query(`
        CREATE TABLE users (
          id VARCHAR(40) PRIMARY KEY,
          username VARCHAR(64) NOT NULL UNIQUE,
          password_hash VARCHAR(100) NOT NULL,
          name VARCHAR(60) NOT NULL,
          initials VARCHAR(4) NOT NULL,
          role ENUM('host','admin') NOT NULL DEFAULT 'host',
          active TINYINT(1) NOT NULL DEFAULT 1,
          created_at BIGINT NOT NULL
        ) ENGINE=InnoDB;
        CREATE TABLE orders (
          order_id VARCHAR(64) NOT NULL,
          sku_id VARCHAR(64) NOT NULL,
          PRIMARY KEY (order_id, sku_id)
        ) ENGINE=InnoDB;
        CREATE TABLE finance_assets (
          id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          name VARCHAR(160) NOT NULL
        ) ENGINE=InnoDB;
        CREATE TABLE finance_withdrawals (
          id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          reference VARCHAR(120) NOT NULL UNIQUE,
          received_at BIGINT NULL
        ) ENGINE=InnoDB;
        INSERT INTO users (id, username, password_hash, name, initials, role, active, created_at)
        VALUES ('legacy', 'legacy', 'x', 'Legacy', 'LG', 'admin', 1, 1);
        INSERT INTO orders (order_id, sku_id) VALUES ('OLD-1', 'S1');
        INSERT INTO finance_assets (name) VALUES ('Old Asset');
      `);

      await ensureSchema(conn);
      await ensureSchema(conn);

      const columnNames = async (table: string) => {
        const [rows] = await conn.query<any[]>(`SHOW COLUMNS FROM \`${table}\``);
        return rows.map((row) => row.Field);
      };
      expect(await columnNames('users')).toEqual(expect.arrayContaining(['avatar_mime', 'avatar_data']));
      expect(await columnNames('orders')).toEqual(expect.arrayContaining(['est_commission_standard', 'est_commission_ads', 'est_bonus']));
      expect(await columnNames('finance_assets')).toEqual(expect.arrayContaining(['supplier_id']));
      expect(await columnNames('finance_withdrawals')).toEqual(expect.arrayContaining(['failed_at', 'proof_mime', 'proof_data', 'proof_uploaded_at']));

      const [indexes] = await conn.query<any[]>('SHOW INDEX FROM finance_assets');
      expect(indexes.some((row) => row.Key_name === 'idx_fin_asset_supplier')).toBe(true);
      const [constraints] = await conn.query<any[]>(
        `SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'finance_assets' AND CONSTRAINT_TYPE = 'FOREIGN KEY'`,
      );
      expect(constraints.some((row) => row.CONSTRAINT_NAME === 'fk_fin_asset_supplier')).toBe(true);

      const [users] = await conn.query<any[]>(`SELECT id FROM users`);
      const [orders] = await conn.query<any[]>(`SELECT order_id FROM orders`);
      const [assets] = await conn.query<any[]>(`SELECT name FROM finance_assets`);
      expect(users.map((row) => row.id)).toEqual(['legacy']);
      expect(orders.map((row) => row.order_id)).toEqual(['OLD-1']);
      expect(assets.map((row) => row.name)).toEqual(['Old Asset']);
    } finally {
      await conn.query(`DROP DATABASE IF EXISTS \`${DB}\``).catch(() => undefined);
      await conn.end();
    }
  }, 30000);
});
