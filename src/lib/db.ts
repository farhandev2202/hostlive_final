import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';

let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    pool = mysql.createPool({
      host: process.env.DB_HOST || '127.0.0.1',
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME || 'hostlive_final',
      waitForConnections: true,
      connectionLimit: 10,
      dateStrings: true,
      timezone: 'Z',
    });
  }
  return pool;
}

export async function resetPool(): Promise<void> {
  if (pool) {
    const old = pool;
    pool = null;
    await old.end();
  }
}

export async function dbQuery<T = RowDataPacket>(conn: Pool | PoolConnection, sql: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await conn.query<RowDataPacket[]>(sql, params);
  return rows as T[];
}

export async function dbExecute(conn: Pool | PoolConnection, sql: string, params: unknown[] = []): Promise<ResultSetHeader> {
  const [res] = await conn.query<ResultSetHeader>(sql, params);
  return res;
}

export async function query<T = RowDataPacket>(sql: string, params: unknown[] = []): Promise<T[]> {
  return dbQuery<T>(getPool(), sql, params);
}

export async function execute(sql: string, params: unknown[] = []): Promise<ResultSetHeader> {
  return dbExecute(getPool(), sql, params);
}

export async function withTransaction<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      /* connection already broken; rollback failure must not mask the original error */
    }
    throw err;
  } finally {
    conn.release();
  }
}

export class AppError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function conflict(code: string, message: string, details?: unknown): AppError {
  return new AppError(409, code, message, details);
}

export function badRequest(code: string, message: string, details?: unknown): AppError {
  return new AppError(400, code, message, details);
}

export function notFound(message: string): AppError {
  return new AppError(404, 'NOT_FOUND', message);
}

export function forbidden(message: string): AppError {
  return new AppError(403, 'FORBIDDEN', message);
}

// shortcut: rupiah BIGINT columns are read as JS numbers; safe below 9e15. Switch to bigNumberStrings if amounts ever exceed Number.MAX_SAFE_INTEGER.
