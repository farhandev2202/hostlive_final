import { badRequest, conflict, dbExecute, dbQuery, getPool, notFound, withTransaction } from '@/lib/db';
import { wibParts } from '@/lib/time';
import { writeAudit } from '@/modules/live/live-service';
import { assertMonthOpen } from '@/modules/finance/finance-service';
import type { SessionUser } from '@/lib/auth';

type Row = Record<string, any>;

export type SupplierInput = { name: string; phone: string; address: string };
export type SampleOwnership = 'owned' | 'supplier_rental';
export type SampleInput = { name: string; bookValue: number; ownership: SampleOwnership };
export type SampleDto = { id: number; name: string; bookValue: number; ownership: SampleOwnership; acquiredAt: number };
export type SupplierDto = { id: number; name: string; phone: string; address: string; samples: SampleDto[] };

function supplierFields(input: SupplierInput): SupplierInput {
  return { name: input.name.trim(), phone: input.phone.trim(), address: input.address.trim() };
}

function sampleFields(input: SampleInput): SampleInput {
  const name = input.name.trim();
  if (!name) throw badRequest('INVALID_SAMPLE_NAME', 'Nama sample wajib diisi.');
  if (!Number.isSafeInteger(input.bookValue) || input.bookValue < 0) throw badRequest('INVALID_BOOK_VALUE', 'Harga sample harus bilangan bulat 0 atau lebih.');
  if (input.ownership !== 'owned' && input.ownership !== 'supplier_rental') throw badRequest('INVALID_OWNERSHIP', 'Tipe sample tidak valid.');
  return { name, bookValue: input.bookValue, ownership: input.ownership };
}

export async function getSuppliersPage(): Promise<{ suppliers: SupplierDto[] }> {
  const pool = getPool();
  const [suppliers, samples] = await Promise.all([
    dbQuery<Row>(pool, 'SELECT id, name, phone, address FROM suppliers ORDER BY id DESC'),
    dbQuery<Row>(pool, 'SELECT id, supplier_id AS supplierId, name, ownership, book_value AS bookValue, acquired_at AS acquiredAt FROM finance_assets WHERE supplier_id IS NOT NULL ORDER BY id DESC'),
  ]);
  const grouped = new Map<number, SampleDto[]>();
  for (const s of samples) {
    const supplierId = Number(s.supplierId);
    const list = grouped.get(supplierId) ?? [];
    list.push({ id: Number(s.id), name: s.name, bookValue: Number(s.bookValue), ownership: s.ownership, acquiredAt: Number(s.acquiredAt) });
    grouped.set(supplierId, list);
  }
  return {
    suppliers: suppliers.map((s) => ({
      id: Number(s.id),
      name: s.name,
      phone: s.phone,
      address: s.address,
      samples: grouped.get(Number(s.id)) ?? [],
    })),
  };
}

export async function createSupplier(admin: SessionUser, input: SupplierInput, now: number) {
  const data = supplierFields(input);
  return withTransaction(async (conn) => {
    const result = await dbExecute(conn, 'INSERT INTO suppliers (name, phone, address, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?)', [data.name, data.phone, data.address, now, now, admin.id]);
    const id = Number(result.insertId);
    await writeAudit(conn, admin, 'supplier.create', 'supplier', String(id), data, now);
    return { id };
  });
}

export async function updateSupplier(admin: SessionUser, id: number, input: SupplierInput, now: number) {
  const data = supplierFields(input);
  return withTransaction(async (conn) => {
    const rows = await dbQuery<Row>(conn, 'SELECT id FROM suppliers WHERE id = ? FOR UPDATE', [id]);
    if (!rows[0]) throw notFound('Supplier tidak ditemukan.');
    await dbExecute(conn, 'UPDATE suppliers SET name = ?, phone = ?, address = ?, updated_at = ?, updated_by = ? WHERE id = ?', [data.name, data.phone, data.address, now, admin.id, id]);
    await writeAudit(conn, admin, 'supplier.update', 'supplier', String(id), data, now);
    return { id };
  });
}

export async function deleteSupplier(admin: SessionUser, id: number, now: number) {
  return withTransaction(async (conn) => {
    const rows = await dbQuery<Row>(conn, 'SELECT id FROM suppliers WHERE id = ? FOR UPDATE', [id]);
    if (!rows[0]) throw notFound('Supplier tidak ditemukan.');
    const countRows = await dbQuery<Row>(conn, 'SELECT COUNT(*) AS cnt FROM finance_assets WHERE supplier_id = ?', [id]);
    if (Number(countRows[0]?.cnt ?? 0) > 0) throw conflict('SUPPLIER_HAS_SAMPLES', 'Supplier masih memiliki sample. Hapus sample terlebih dahulu.');
    await dbExecute(conn, 'DELETE FROM suppliers WHERE id = ?', [id]);
    await writeAudit(conn, admin, 'supplier.delete', 'supplier', String(id), { name: rows[0].name }, now);
    return { id };
  });
}

export async function createSupplierSample(admin: SessionUser, supplierId: number, input: SampleInput, now: number) {
  const data = sampleFields(input);
  return withTransaction(async (conn) => {
    const supplier = await dbQuery<Row>(conn, 'SELECT id FROM suppliers WHERE id = ? FOR UPDATE', [supplierId]);
    if (!supplier[0]) throw notFound('Supplier tidak ditemukan.');
    await assertMonthOpen(conn, wibParts(now).monthStr);
    const result = await dbExecute(
      conn,
      `INSERT INTO finance_assets (name, category, ownership, supplier_id, inventory_ref, book_value, is_rented, acquired_at, note, updated_at, updated_by)
       VALUES (?, 'sample', ?, ?, NULL, ?, 0, ?, NULL, ?, ?)`,
      [data.name, data.ownership, supplierId, data.bookValue, now, now, admin.id],
    );
    const id = Number(result.insertId);
    await writeAudit(conn, admin, 'supplier.sample_create', 'finance_asset', String(id), { ...data, supplierId }, now);
    return { id };
  });
}

export async function updateSupplierSample(admin: SessionUser, supplierId: number, sampleId: number, input: SampleInput, now: number) {
  const data = sampleFields(input);
  return withTransaction(async (conn) => {
    const rows = await dbQuery<Row>(conn, 'SELECT id, acquired_at FROM finance_assets WHERE id = ? AND supplier_id = ? FOR UPDATE', [sampleId, supplierId]);
    if (!rows[0]) throw notFound('Sample tidak ditemukan.');
    await assertMonthOpen(conn, wibParts(Number(rows[0].acquired_at)).monthStr);
    await dbExecute(conn, 'UPDATE finance_assets SET name = ?, ownership = ?, book_value = ?, updated_at = ?, updated_by = ? WHERE id = ? AND supplier_id = ?', [data.name, data.ownership, data.bookValue, now, admin.id, sampleId, supplierId]);
    await writeAudit(conn, admin, 'supplier.sample_update', 'finance_asset', String(sampleId), { ...data, supplierId }, now);
    return { id: sampleId };
  });
}

export async function deleteSupplierSample(admin: SessionUser, supplierId: number, sampleId: number, now: number) {
  return withTransaction(async (conn) => {
    const rows = await dbQuery<Row>(conn, 'SELECT id, name, acquired_at FROM finance_assets WHERE id = ? AND supplier_id = ? FOR UPDATE', [sampleId, supplierId]);
    if (!rows[0]) throw notFound('Sample tidak ditemukan.');
    await assertMonthOpen(conn, wibParts(Number(rows[0].acquired_at)).monthStr);
    await dbExecute(conn, 'DELETE FROM finance_assets WHERE id = ? AND supplier_id = ?', [sampleId, supplierId]);
    await writeAudit(conn, admin, 'supplier.sample_delete', 'finance_asset', String(sampleId), { supplierId, name: rows[0].name }, now);
    return { id: sampleId };
  });
}
