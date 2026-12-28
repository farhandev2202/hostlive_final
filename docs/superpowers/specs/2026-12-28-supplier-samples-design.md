# Data Supplier & Sample — Design

**Status:** disetujui (2026-12-28)

## Intent

Admin bisa mendata supplier (nama, nomor HP, alamat) dan mencatat sample yang didapat dari supplier (nama barang, harga, tipe hak milik atau sewa). Data supplier murni pendataan kontak — **tidak terikat studio**. Setiap sample otomatis menjadi aset di Keuangan → Aset tanpa input ulang.

## Goals

- Halaman admin `/admin/supplier` untuk CRUD supplier dan CRUD sample per supplier.
- Sample tersimpan sebagai baris `finance_assets` (`category='sample'`) dengan relasi `supplier_id`.
- Sample milik (owned) ikut dihitung sebagai "Sampel milik Hostlive"; sample sewa (`supplier_rental`) tercatat di daftar tetapi tidak menambah nilai aset milik.
- Keuangan → Aset menampilkan nama supplier pada baris sample; koreksi dari halaman Aset tetap sinkron karena memakai baris yang sama.

## Non-goals

- Tidak ada relasi supplier ke studio, jadwal, atau kontrak sewa.
- Tidak ada upload dokumen/foto, pembayaran supplier, atau histori harga.
- Tidak ada halaman supplier untuk role host.

## Approaches

- **A. Tabel `supplier_samples` terpisah lalu disinkronkan ke aset.** Fleksibel, tetapi butuh sinkronisasi dua arah dan rawan data ganda. Ditolak.
- **B. `finance_assets` sebagai sumber kebenaran + `supplier_id` (dipilih).** Satu baris untuk sample dan aset; otomatis muncul di Keuangan → Aset, kunci bulan final dan laporan aset langsung berlaku.
- **C. Nama supplier sebagai teks bebas di aset.** Paling kecil, tetapi tidak memenuhi kebutuhan daftar supplier dengan nomor HP/alamat. Ditolak.

## Model Data

```sql
CREATE TABLE suppliers (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  phone VARCHAR(30) NOT NULL,
  address VARCHAR(500) NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  updated_by VARCHAR(40) NOT NULL
) ENGINE=InnoDB;

ALTER TABLE finance_assets
  ADD COLUMN supplier_id BIGINT UNSIGNED NULL,
  ADD KEY idx_fin_asset_supplier (supplier_id),
  ADD CONSTRAINT fk_fin_asset_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id);
```

`migrate.mjs` dan `tests/db/helpers.ts` menambahkan kolom/constraint jika belum ada pada database lama.

## Perilaku

- **Supplier**: nama (2–120), nomor HP (3–30), alamat (1–500). Urutan daftar terbaru dulu.
- **Sample** (`POST /api/suppliers/:id/samples`): nama barang (1–160), harga `bookValue` (integer ≥ 0), tipe `owned` | `supplier_rental`. Nilai tersimpan: `category='sample'`, `is_rented=0`, `acquired_at=waktu input`, `inventory_ref=null`, `note=null`.
- **Edit sample** (`PATCH .../samples/:sampleId`): hanya nama, harga, tipe. `acquired_at` dan `supplier_id` tetap.
- **Hapus sample** (`DELETE .../samples/:sampleId`): menghapus baris aset terkait dengan konfirmasi.
- **Hapus supplier** (`DELETE /api/suppliers/:id`): ditolak `SUPPLIER_HAS_SAMPLES` jika masih punya sample.
- **Kunci bulan**: buat/edit/hapus sample memakai `assertMonthOpen` untuk bulan `acquired_at` (bulan berjalan saat input). Bulan final → `MONTH_FINAL`.
- **Keuangan**: `assets.rows` mendapat `supplierId` dan `supplierName`; label kepemilikan di tabel Aset memakai istilah Indonesia. Nilai sample only `ownership='owned'` seperti perilaku laporan saat ini.
- **Audit**: `supplier.create`, `supplier.update`, `supplier.delete`, `supplier.sample_create`, `supplier.sample_update`, `supplier.sample_delete`.
- **Auth**: seluruh API memakai `requireAdmin`; halaman berada di bawah layout `/admin`.

## UI

- Menu admin baru **Supplier** (ikon paket, setelah Pesanan).
- Halaman: header "Data Supplier" + tombol "Tambah supplier"; setiap supplier berupa kartu berisi nama, nomor HP, alamat, tombol Edit/Hapus, tabel sample (Nama barang, Harga, Tipe, Tindakan) dan tombol "Tambah sample".
- Modal supplier: Nama supplier, Nomor HP, Alamat. Modal sample: Nama barang, Harga (Rp), Tipe (Hak milik / Sewa dari supplier).
- Konfirmasi hapus memakai modal; error tampil di modal; sukses menampilkan notice dan memuat ulang daftar.
- Memakai kelas Larkon/Bootstrap yang sudah ada (`card`, `table`, `Modal`, `Alert`, `formatRupiah`), responsif dengan `table-responsive-wrap`.

## Pengujian

- Tes DB `tests/db/supplier-flow.test.ts`: CRUD supplier, validasi hapus supplier bersample, sample owned dihitung di `sampleValue` dan muncul di `getFinancePage` dengan `supplierName`, sample `supplier_rental` tidak dihitung, edit sample sinkron ke aset dan mempertahankan `supplier_id` saat koreksi aset, hapus sample menghapus aset, bulan final menolak buat/edit/hapus, validasi input.
- Verifikasi browser dengan `playwright-cli`: tambah/edit supplier, tambah/edit/hapus sample, cek muncul di Keuangan → Aset, cek kunci/error, mobile 390px tanpa overflow, mode gelap.
