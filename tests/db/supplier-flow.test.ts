import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dbExecute, getPool } from '@/lib/db';
import { applyFinanceAction, getFinancePage } from '@/modules/finance/finance-service';
import {
  createSupplier,
  createSupplierSample,
  deleteSupplier,
  deleteSupplierSample,
  getSuppliersPage,
  updateSupplier,
  updateSupplierSample,
} from '@/modules/suppliers/supplier-service';
import { resetAndSeed, setupTestDb, T, USERS } from './helpers';

beforeAll(setupTestDb);
beforeEach(resetAndSeed);
afterAll(async () => {
  const { resetPool } = await import('@/lib/db');
  await resetPool();
});

const admin = USERS.u_risa;
const now = T('2026-12-28', 12, 0);
const supplierInput = { name: 'Toko Mesin Jaya', phone: '0812-3456-7890', address: 'Jl. Merdeka No. 1' };

describe('data supplier & sample', () => {
  it('mencatat, mengubah, dan menghapus supplier tanpa sample', async () => {
    const created = await createSupplier(admin, supplierInput, now);
    let page = await getSuppliersPage();
    expect(page.suppliers).toHaveLength(1);
    expect(page.suppliers[0]).toMatchObject({ id: Number(created.id), ...supplierInput, samples: [] });

    await updateSupplier(admin, Number(created.id), { ...supplierInput, phone: '0813-0000-1111', address: 'Jl. Baru No. 2' }, now + 1000);
    page = await getSuppliersPage();
    expect(page.suppliers[0]).toMatchObject({ phone: '0813-0000-1111', address: 'Jl. Baru No. 2' });

    await deleteSupplier(admin, Number(created.id), now + 2000);
    expect((await getSuppliersPage()).suppliers).toHaveLength(0);
  });

  it('membuat sample sebagai aset dan hanya menghitung sample milik ke nilai sampel', async () => {
    const supplier = await createSupplier(admin, supplierInput, now);
    const supplierId = Number(supplier.id);
    const owned = await createSupplierSample(admin, supplierId, { name: 'Mesin Cuci LG', bookValue: 1500000, ownership: 'owned' }, now);
    const rented = await createSupplierSample(admin, supplierId, { name: 'Kulkas Sewa', bookValue: 900000, ownership: 'supplier_rental' }, now + 1000);

    const page = await getSuppliersPage();
    expect(page.suppliers[0].samples).toHaveLength(2);
    expect(page.suppliers[0].samples.map((s) => s.name)).toEqual(['Kulkas Sewa', 'Mesin Cuci LG']);

    const finance = await getFinancePage('2026-12', now + 2000);
    const rows = finance.assets.rows.filter((r: any) => r.supplierId === supplierId);
    expect(rows).toHaveLength(2);
    expect(rows.find((r: any) => r.id === Number(owned.id))).toMatchObject({
      name: 'Mesin Cuci LG',
      category: 'sample',
      ownership: 'owned',
      bookValue: 1500000,
      supplierName: supplierInput.name,
      isRented: false,
      acquiredAt: now,
    });
    expect(rows.find((r: any) => r.id === Number(rented.id))).toMatchObject({ ownership: 'supplier_rental', supplierName: supplierInput.name });
    expect(finance.assets.sampleValue).toBe(1500000);
  });

  it('mengubah sample secara sinkron dan koreksi aset mempertahankan supplier', async () => {
    const supplier = await createSupplier(admin, supplierInput, now);
    const supplierId = Number(supplier.id);
    const sample = await createSupplierSample(admin, supplierId, { name: 'Mesin Cuci', bookValue: 1000000, ownership: 'owned' }, now);
    const sampleId = Number(sample.id);

    await updateSupplierSample(admin, supplierId, sampleId, { name: 'Mesin Cuci 2 Tabung', bookValue: 1200000, ownership: 'supplier_rental' }, now + 1000);
    let finance = await getFinancePage('2026-12', now + 2000);
    expect(finance.assets.sampleValue).toBe(0);
    expect(finance.assets.rows.find((r: any) => r.id === sampleId)).toMatchObject({
      name: 'Mesin Cuci 2 Tabung',
      ownership: 'supplier_rental',
      bookValue: 1200000,
      supplierId,
      supplierName: supplierInput.name,
    });

    await applyFinanceAction(admin, {
      action: 'asset.correct',
      id: sampleId,
      name: 'Mesin Cuci 3 Tabung',
      category: 'sample',
      ownership: 'owned',
      inventoryRef: null,
      bookValue: 1100000,
      isRented: false,
      disposedAt: null,
      note: null,
      reason: 'Koreksi uji',
    }, now + 3000);

    const page = await getSuppliersPage();
    expect(page.suppliers[0].samples).toHaveLength(1);
    expect(page.suppliers[0].samples[0]).toMatchObject({ id: sampleId, name: 'Mesin Cuci 3 Tabung', bookValue: 1100000, ownership: 'owned' });
    finance = await getFinancePage('2026-12', now + 3000);
    expect(finance.assets.rows.find((r: any) => r.id === sampleId)).toMatchObject({ supplierId, supplierName: supplierInput.name });
    expect(finance.assets.sampleValue).toBe(1100000);
  });

  it('menolak hapus supplier bersample dan sample milik supplier lain, lalu menghapus sample dan asetnya', async () => {
    const a = await createSupplier(admin, supplierInput, now);
    const b = await createSupplier(admin, { name: 'Supplier Lain', phone: '0811', address: 'Jl. Lain' }, now);
    const sample = await createSupplierSample(admin, Number(a.id), { name: 'TV', bookValue: 500000, ownership: 'owned' }, now);
    const sampleId = Number(sample.id);

    await expect(deleteSupplier(admin, Number(a.id), now)).rejects.toMatchObject({ code: 'SUPPLIER_HAS_SAMPLES' });
    await expect(updateSupplierSample(admin, Number(b.id), sampleId, { name: 'X', bookValue: 1, ownership: 'owned' }, now)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(deleteSupplierSample(admin, Number(b.id), sampleId, now)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(createSupplierSample(admin, Number(a.id), { name: 'Rusak', bookValue: -1, ownership: 'owned' }, now)).rejects.toMatchObject({ code: 'INVALID_BOOK_VALUE' });

    await deleteSupplierSample(admin, Number(a.id), sampleId, now + 1000);
    const finance = await getFinancePage('2026-12', now + 1000);
    expect(finance.assets.rows.some((r: any) => r.id === sampleId)).toBe(false);
    await deleteSupplier(admin, Number(a.id), now + 2000);
    expect((await getSuppliersPage()).suppliers.map((s) => s.name)).toEqual(['Supplier Lain']);
  });

  it('mengunci sample pada bulan yang sudah final', async () => {
    const supplier = await createSupplier(admin, supplierInput, now);
    const supplierId = Number(supplier.id);
    const sample = await createSupplierSample(admin, supplierId, { name: 'Kipas', bookValue: 100000, ownership: 'owned' }, now);
    const sampleId = Number(sample.id);
    await dbExecute(getPool(), "INSERT INTO monthly_reports (month, status) VALUES ('2026-12', 'final') ON DUPLICATE KEY UPDATE status = 'final'");

    await expect(createSupplierSample(admin, supplierId, { name: 'Baru', bookValue: 50000, ownership: 'owned' }, now)).rejects.toMatchObject({ code: 'MONTH_FINAL' });
    await expect(updateSupplierSample(admin, supplierId, sampleId, { name: 'Ubah', bookValue: 50000, ownership: 'owned' }, now)).rejects.toMatchObject({ code: 'MONTH_FINAL' });
    await expect(deleteSupplierSample(admin, supplierId, sampleId, now)).rejects.toMatchObject({ code: 'MONTH_FINAL' });
  });
});
