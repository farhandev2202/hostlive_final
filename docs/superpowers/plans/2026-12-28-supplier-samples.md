# Data Supplier & Sample Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Halaman admin Data Supplier dengan daftar kontak supplier dan sample per supplier yang otomatis tercatat sebagai aset di Keuangan → Aset.

**Architecture:** `suppliers` menyimpan kontak; setiap sample adalah baris `finance_assets` (`category='sample'`) dengan `supplier_id`. Modul `supplier-service` mengurus CRUD dan memanggil `assertMonthOpen` dari `finance-service` agar kunci bulan final tetap berlaku. UI admin memakai Larkon/Bootstrap dan `Modal`/`Alert`/`usePolling` yang sudah ada.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Zod, MySQL (`mysql2`), Vitest, Playwright CLI.

**Spec:** `docs/superpowers/specs/2026-12-28-supplier-samples-design.md`

## Global Constraints

- Copy UI berbahasa Indonesia; tidak ada relasi supplier ke studio.
- Tipe sample hanya `owned` (Hak milik) dan `supplier_rental` (Sewa dari supplier).
- Sample = baris `finance_assets`; jangan membuat tabel sample terpisah.
- Semua API admin memakai `requireAdmin`; semua mutasi menulis audit log.
- Jangan commit ke git (belum diminta).

## Review Focus

- Bulan final harus menolak buat/edit/hapus sample milik bulan itu (`MONTH_FINAL`).
- Hapus supplier yang masih punya sample harus ditolak (`SUPPLIER_HAS_SAMPLES`).
- Edit aset dari Keuangan → Aset tidak boleh menghilangkan `supplier_id`.
- Sample `supplier_rental` tidak boleh ikut dihitung di `sampleValue`.
- Sample milik supplier lain tidak boleh bisa diedit/dihapus lewat `supplierId` lain (`404`).

---

### Task 1: Skema & migrasi

**Files:**
- Modify: `db/schema.sql` (tabel `suppliers` sebelum `finance_assets`; tambah `supplier_id` + index + FK di `finance_assets`)
- Modify: `scripts/migrate.mjs` (tambah `suppliers` otomatis via schema; tambah `supplier_id`, index, FK jika belum ada di `finance_assets`)
- Modify: `tests/db/helpers.ts` (tambah `'suppliers'` di `TABLES` sebelum `finance_assets`; tambah `supplier_id`/index/FK jika belum ada di `setupTestDb`)

**Interfaces:**
- Menghasilkan tabel `suppliers(id, name, phone, address, created_at, updated_at, updated_by)` dan kolom `finance_assets.supplier_id` nullable FK.

- [ ] **Step 1:** Ubah schema, migrasi, dan helper tes seperti di atas.
- [ ] **Step 2:** Jalankan `node scripts/migrate.mjs` pada `hostlive_final_ui` dan `npm run test:db` (tes lama harus tetap lulus).

### Task 2: Service supplier + integrasi keuangan

**Files:**
- Create: `src/modules/suppliers/supplier-service.ts`
- Modify: `src/modules/finance/finance-service.ts` (export `assertMonthOpen`; `assets` query LEFT JOIN `suppliers`; map `supplierId`, `supplierName`)
- Create: `tests/db/supplier-flow.test.ts`

**Interfaces:**
- `type SupplierInput = { name: string; phone: string; address: string }`
- `type SampleInput = { name: string; bookValue: number; ownership: 'owned' | 'supplier_rental' }`
- `getSuppliersPage(): Promise<{ suppliers: SupplierDto[] }>` dengan `SupplierDto = { id, name, phone, address, samples: SampleDto[] }`, `SampleDto = { id, name, bookValue, ownership, acquiredAt }` (urut `id DESC`).
- `createSupplier(admin, input, now)`, `updateSupplier(admin, id, input, now)`, `deleteSupplier(admin, id, now)`
- `createSupplierSample(admin, supplierId, input, now)`, `updateSupplierSample(admin, supplierId, sampleId, input, now)`, `deleteSupplierSample(admin, supplierId, sampleId, now)`

- [ ] **Step 1:** Tulis tes gagal `tests/db/supplier-flow.test.ts` yang mencakup: CRUD supplier; sample owned muncul di `getFinancePage('2026-12', now).assets.rows` dengan `supplierName` dan menambah `sampleValue`; sample `supplier_rental` tidak menambah `sampleValue`; edit sample memperbarui aset dan `asset.correct` mempertahankan `supplier_id`; hapus sample menghapus aset; hapus supplier bersample ditolak `SUPPLIER_HAS_SAMPLES`; sample supplier lain `404`; bulan final `MONTH_FINAL` untuk create/update/delete sample.
- [ ] **Step 2:** Jalankan `npx vitest run tests/db/supplier-flow.test.ts` → gagal karena modul belum ada.
- [ ] **Step 3:** Implementasi `supplier-service.ts` (`withTransaction`, `writeAudit`, cek kepemilikan sample, `assertMonthOpen(conn, wibParts(acquiredAt).monthStr)`) dan perubahan `finance-service.ts`.
- [ ] **Step 4:** Jalankan `npx vitest run tests/db/supplier-flow.test.ts` dan `npm run test:db` → lulus.

### Task 3: API routes

**Files:**
- Create: `src/app/api/suppliers/route.ts` (GET list, POST create)
- Create: `src/app/api/suppliers/[id]/route.ts` (PATCH, DELETE)
- Create: `src/app/api/suppliers/[id]/samples/route.ts` (POST)
- Create: `src/app/api/suppliers/[id]/samples/[sampleId]/route.ts` (PATCH, DELETE)

**Interfaces:**
- Semua handler: `requireAdmin()`, validasi ID numerik positif (`INVALID_ID`), Zod: supplier `{ name: min 2 max 120, phone: min 3 max 30, address: min 1 max 500 }` ter-trim; sample `{ name: min 1 max 160, bookValue: int >= 0, ownership: enum(['owned','supplier_rental']) }`; `fail(err)` untuk error.
- Route params Next 16: `ctx: { params: Promise<{ id: string; sampleId?: string }> }`.

- [ ] **Step 1:** Implementasi keempat route mengikuti pola `src/app/api/settings/...` dan `src/lib/http.ts`.
- [ ] **Step 2:** `npm run typecheck` → lulus.

### Task 4: UI Data Supplier, navigasi, dan kolom Supplier di Aset

**Files:**
- Create: `src/app/admin/supplier/page.tsx`
- Create: `src/components/admin/AdminSupplierClient.tsx`
- Modify: `src/components/shared/icons.tsx` (tambah `Package: 'bx-package'`)
- Modify: `src/components/admin/AdminShell.tsx` (nav `{ href: '/admin/supplier', label: 'Supplier', Icon: Package }` setelah Pesanan)
- Modify: `src/components/admin/AdminFinanceClient.tsx` (tipe aset tambah `supplierId`, `supplierName`; tabel Aset tambah kolom Supplier; label kepemilikan Indonesia `Milik Hostlive` / `Pinjaman` / `Sewa supplier`)

**Interfaces:**
- `AdminSupplierClient`: `usePolling<{ suppliers: Supplier[] }>('/api/suppliers', 0)`, modal supplier (Nama supplier, Nomor HP, Alamat), modal sample (Nama barang, Harga (Rp), Tipe), modal konfirmasi hapus; tombol "Tambah supplier", "Tambah sample", "Edit", "Hapus"; notice sukses + error di modal.

- [ ] **Step 1:** Implementasi halaman & komponen dengan pola `Field`/`Modal`/`Alert` seperti `AdminSettingsClient`/`AdminFinanceClient`; kelas Larkon (`card`, `table`, `btn-primary`, `table-responsive-wrap`).
- [ ] **Step 2:** Tambah ikon & item nav; ubah tabel Aset.
- [ ] **Step 3:** `npm run typecheck` dan `npm run build` → lulus.

### Task 5: Verifikasi browser

**Files:** tidak ada file produk baru.

- [ ] **Step 1:** Jalankan server dengan `DB_NAME=hostlive_final_ui`, login admin via `playwright-cli`.
- [ ] **Step 2:** Cek: tambah/edit supplier, hapus supplier kosong, tambah sample owned & sewaan, edit sample, hapus sample, hapus supplier bersample ditolak, sample muncul di Keuangan → Aset dengan kolom Supplier dan nilai sampel benar (hanya owned), mobile 390px tanpa overflow, mode gelap, konsol tanpa error.
- [ ] **Step 3:** Jalankan `npm run typecheck`, `npm run test:unit`, `npm run test:db`, `npm run build`.
