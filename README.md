# Hostlive — Live Fleksibel

Implementasi aplikasi web dari `docs/PRD-Hostlive-Live-Fleksibel.md` dan `docs/Hostlive-Tech-Stack.md`.

Host memilih studio dan tipe live sendiri (Per Sesi atau Fulltime), admin memantau studio, mengambil backup, mengoreksi realisasi, mengimpor Excel TikTok, serta memverifikasi dan memfinalisasi laporan bulanan. Semua waktu memakai WIB (Asia/Jakarta).

## Menjalankan

Prasyarat: Node.js 24+, MySQL 8.4 yang sedang berjalan (proyek ini diuji dengan MySQL 8.4.3 Laragon di `127.0.0.1:3306`, user `root` tanpa sandi).

```bash
npm install
# Set SEED_PASSWORD (minimal 8 karakter) sebelum seed, mis. di bash: SEED_PASSWORD=sandiAnda123 npm run db:seed
npm run db:migrate     # membuat database hostlive_final + tabel
npm run db:seed        # akun, studio, dan akses studio
npm run build
npm run start          # http://localhost:3000
```

Untuk mode pengembangan: `npm run dev`.

Data demo opsional (butuh server sedang berjalan):

```bash
node scripts/seed-demo.mjs   # dua sesi selesai hari ini + impor 2 file contoh kecil
```

Database yang dipakai adalah **`hostlive_final`** (terpisah dari database lama `hostlive` yang tidak diubah). Konfigurasi ada di `.env.local` (lihat `.env.example`).

### Akun demo

Semua akun memakai kata sandi yang diberikan lewat `SEED_PASSWORD` saat menjalankan seed. Skrip demo (`seed-demo`, `visual-check`, `e2e-smoke`) membaca `DEMO_PASSWORD` (default lokal `hostlive2026`):

| Username | Nama | Peran |
|---|---|---|
| `frisya`, `yuli` | Frisya, Yuli | Host · Furniture |
| `sofa`, `zahra`, `nayla`, `safira` | Sofa, Zahra, Nayla, Safira | Host · Elektronik |
| `risa` | Risa | Admin · juga host di kedua studio (satu akun) |

## Yang sudah diimplementasikan

- **Ruang host (ponsel, bottom nav 3 tujuan)**
  - Pilih studio (hanya studio yang diizinkan) dan tipe live; opsi yang tidak tersedia menampilkan penyebab.
  - Mesin slot Per Sesi: jendela `[S − 10, S + 15]` menit, dibatasi jam operasional, satu kandidat slot; Fulltime bebas dalam jam operasional.
  - Timer berjalan dari waktu server, `Selesai Live` langsung melepas studio, form viewers (kosong ≠ nol), `Lanjut Sesi Berikutnya` dalam satu transaksi (satu waktu transisi), backup sementara, riwayat, dan performa pribadi tanpa komisi perusahaan.
  - Idempotency key pada mulai/lanjut sehingga klik ulang setelah koneksi hilang tidak membuat sesi ganda.
- **Periode global di header admin**: pemilih bulan (‹ › atau input bulan) di topbar admin. Pilihan tersimpan di URL (`?month=YYYY-MM`) dan localStorage, dan dipakai bersama oleh Dashboard (KPI & hasil per studio), Live Studio → Riwayat Sesi, Pesanan + riwayat impor, Laporan, Keuangan, dan Target GMV di Pengaturan. Monitoring studio, antrean Perlu Ditinjau, dan sesi berjalan tetap real-time.
- **ID internal**: ID pesanan dan ID SKU tetap dipakai sebagai kunci unik (mencegah duplikat saat impor ulang/update Excel) tetapi ID pesanan/SKU tidak ditampilkan di tabel Pesanan maupun riwayat pesanan pada drawer; tampilan memakai nama produk, toko, waktu, status, GMV.
- **Ruang admin (desktop, sidebar)**
  - **Dashboard**: status kedua studio, sesi berjalan + backup, GMV/pesanan hari ini, antrean tinjauan, impor terakhir per studio.
  - **Live Studio**: Monitoring (polling 5 detik) menampilkan status studio dan papan slot per tanggal bisnis; setiap slot memperlihatkan sesi selesai, sesi live, host, dan backup serta membuka detail sesi. Riwayat Sesi memiliki filter tanggal/studio. Perlu Ditinjau dikelompokkan per studio/tanggal/rentang dan penyebab; masalah sementara dipisah dari keputusan admin. Tersedia panel detail sesi, koreksi dengan pratinjau sebelum/sesudah, tambah sesi terlewat, akhir backup admin dengan waktu terkonfirmasi, dan verifikasi per sesi.
  - **Pesanan**: impor Excel (.xlsx) alur pilih file → pilih studio → validasi → pratinjau → proses; riwayat impor; filter/pencarian/paginasi; penetapan manual ke sesi selesai belum terverifikasi dengan alasan.
  - **Laporan** (sesuai `docs/Hostlive-Halaman-Laporan.md`): filter Periode, Studio, dan Host; 6 sub-tab horizontal — **Ringkasan** (4 indikator: Total GMV, Total Closing, Durasi Live, GMV/Jam; grafik GMV harian; grafik perbandingan studio; tabel ringkasan performa host + target), **Performa Host** (utama, backup, total durasi, viewers, closing, GMV, GMV/jam; klik host membuka drawer kanan berisi pencapaian target, sesi reguler/Fulltime, durasi, closing, GMV valid & bruto, pembatalan TMS, rata-rata GMV/closing per jam, grafik harian, riwayat sesi & pesanan), **Performa Studio** (tabel indikator per studio: durasi, closing, GMV, GMV/jam, jam paling produktif, host terbaik; heatmap hari × jam), **Produk & Toko** (dua tampilan: produk dengan terjual/refund/GMV dan toko dengan jumlah produk/closing/refund/GMV), **Produk per Host** (pilih host lewat tombol nama host, lalu tampil satu tabel produk host itu: Toko, Terjual, Refund, Closing, GMV + total host; default 10 produk teratas dengan tombol “Tampilkan semua”; ikut filter Periode/Studio/Host), **Rekap Harian** (host aktif, sesi, durasi, viewers, closing, GMV; klik tanggal membuka rincian semua host). Tombol kanan atas: **Export Excel** (.xlsx 6 sheet, termasuk Produk per Host), **Cetak PDF** (print CSS), **Finalisasi Bulan** / **Buka Kembali**, plus indikator kelengkapan data (pesanan belum terhubung, sesi belum diverifikasi, sesi belum selesai) dan verifikasi massal.
  - **Pemisahan TMS (Tidak memenuhi syarat)**: GMV aktual (Dashboard, Laporan, Performa host, GMV per host/studio/produk/toko) hanya memuat pesanan memenuhi syarat (paid + pending + review). Pesanan TMS tetap diatribusikan ke pelaksana aktual dan ditampilkan terpisah sebagai **data evaluasi host** (jumlah order + GMV TMS) di Laporan per host, panel detail sesi, Performa Saya, Riwayat Live, dashboard, monitoring, dan Keuangan; TMS tidak menambah komisi aktual dan tidak memblokir finalisasi. GMV bruto = aktual + TMS ditampilkan sebagai info rekonsiliasi.
  - **Keuangan**: lima tab Laba Rugi, Pencairan, Operasional, Aset, Buku Kas. Laba Rugi memuat pendapatan komisi cair per studio, komisi pending (info, tidak dihitung laba), biaya operasional per kategori (Uang Makan, Perlengkapan, Operasional, Penarikan, Iklan), dan total laba bersih. Pencairan mencatat tanggal, studio, bruto, biaya, diterima, rekening, status, serta bukti screenshot. Operasional mencatat pengeluaran dan mutasi bank lain. Aset tetap menampilkan inventaris aset dan sampel. Buku Kas menampilkan saldo awal, mutasi masuk/keluar, dan saldo berjalan per rekening atau gabungan. Rekonsiliasi Bank belum disertakan.
  - **Pengaturan**: input **target GMV per host per bulan** (dihitung dari GMV aktual tanpa TMS; terkunci pada bulan final), **tambah & edit studio** (nama, jam buka/tutup, durasi slot, toleransi, tipe live, host yang diizinkan, aktif/arsip; studio tidak bisa dinonaktifkan saat masih ada sesi berjalan), **tambah & edit pengguna** (nama, username, peran host/admin, status aktif/arsip, sandi baru opsional yang mencabut sesi login, akses studio), **pengguna tidak dapat diarsipkan selama masih punya sesi berjalan/menunggu viewers**, **hapus pengguna permanen hanya bila belum punya transaksi** (sesi, pesanan, koreksi, impor, finalisasi); pengguna yang sudah punya transaksi ditolak untuk dihapus dan diarahkan ke arsip (tidak bisa masuk, riwayat tetap tersimpan), serta jejak audit. Target tampil di Laporan (kolom Target & Capaian per host) dan di Performa Saya host (progres target bulan berjalan).
- **Aturan bisnis**
  - Satu sesi utama berjalan per studio; satu host hanya satu sesi terbuka (berjalan/menunggu viewers); Risa memakai satu akun admin dan tetap tunduk pada validasi benturan waktu.
  - Interval `[mulai, selesai)`; waktu asli disimpan dalam epoch milidetik.
  - Durasi efektif utama = bruto − irisan gabungan backup selesai (minimal nol); atribusi pesanan LIVE mengikuti pelaksana aktual pada waktu pesanan (backup yang mencakup waktu tersebut, jika ada).
  - Koreksi memvalidasi benturan host/studio, akses, slot, rentang backup induk, dan bulan final; menghitung ulang atribusi di rentang lama dan baru; membatalkan verifikasi sesi terdampak; menyimpan sebelum/sesudah, alasan, admin, waktu, dan audit dalam satu transaksi.
  - Impor: batas 5 MB, 64 MB setelah ekstraksi, 512 entri ZIP, 20.000 baris; parser membaca baris nyata dan header menurut nama (tidak bergantung metadata `A1`); satu ID pesanan boleh memiliki beberapa baris SKU LIVE (unik per pasangan ID pesanan + SKU; closing dihitung per ID pesanan); status dipetakan ke paid/pending/review/tms; impor identik = no-op; perubahan pada sesi terverifikasi butuh persetujuan eksplisit; impor yang menyentuh bulan final ditolak; order dikenal dengan studio/waktu berbeda menghentikan impor untuk tinjauan.
  - Finalisasi bulan mensyaratkan tidak ada sesi terbuka, semua sesi selesai terverifikasi, tidak ada pesanan LIVE belum terhubung, dan tidak ada penetapan manual yang berada di luar rentang/studio sesinya.
- **Keamanan & akses**
  - Sesi login HttpOnly + SameSite (Secure di produksi), token acak di-hash SHA-256 di database, bcrypt untuk kata sandi, pengecekan peran/kepemilikan/akses studio di server, query berparameter, `Cache-Control: no-store` pada API, header keamanan dasar, audit log, batas percobaan login per proses.
- **Aksesibilitas**
  - Fokus keyboard terlihat, modal memindahkan fokus ke judul dan mengembalikannya saat ditutup, Escape menutup panel, label form eksplisit, status memakai teks (bukan warna saja), timer tidak diumumkan tiap detik, dukungan `prefers-reduced-motion`, target sentuh ≥ 44 px.

## Pengujian

```bash
npm run typecheck      # tsc --noEmit
npm run test:unit      # tes unit + route-level HTTP: mesin slot, durasi/backup, parser XLSX, atribusi, rate limit login, batas unggahan, batas keamanan route API (401/403/400, header no-store, cookie)
npm run test:db        # tes integrasi pada database terisolasi hostlive_final_test (butuh MySQL berjalan)
npm run build
node scripts/visual-check.mjs  # tangkapan layar browser (butuh server berjalan)
node scripts/e2e-smoke.mjs     # dua akun bersamaan: host mulai → admin backup → stop → host selesai + viewers
npm run e2e:full               # E2E lengkap via UI (butuh server + database ter-seed); set BASE_URL, DEMO_PASSWORD, CHROME_PATH, TMP_DIR bila perlu
```

Tes unit dan route berjalan tanpa database (auth, layanan, dan query di-mock). Tes integrasi membutuhkan MySQL; jika MySQL tidak berjalan, `npm run test:db` akan gagal koneksi. Skrip browser memakai Chrome yang terpasang + `playwright-core` (override path Chrome lewat `CHROME_PATH`).

Cakupan tes integrasi antara lain: U01–U13, U15–U19, U21, U22, finalisasi/buka kembali bulan, persetujuan perubahan sesi terverifikasi, dan impor identik.

## Versi, rilis, dan pembaruan aplikasi

- Versi aplikasi dibaca dari `package.json` (`version`, saat ini `1.0.1`) dan ditampilkan di footer aplikasi serta kartu **Pengaturan → Pembaruan aplikasi** (khusus admin).
- Pemeriksaan pembaruan memanggil `GET /api/app-update` (admin), yang membaca rilis terbaru dari `https://github.com/farhandev2202/hostlive_final/releases/latest` dan di-cache 10 menit. Jika versi rilis lebih baru, halaman admin menampilkan banner notifikasi yang mengarah ke Pengaturan.
- **Perbarui langsung (lokal Windows, mode build)**: tombol **Perbarui ke vX** di kartu Pengaturan → Pembaruan aplikasi memanggil `POST /api/app-update` (khusus admin, hanya saat `NODE_ENV=production` di Windows). Server menjalankan `scripts/apply-update.mjs` di latar belakang: `git pull --ff-only origin main`, `npm install`, `npm run build`, lalu menghentikan server lama dan menjalankan `npm run start` di port yang sama. Progres dan hasil dibaca dari `.hostlive-backups/update-status.json`; log di `.hostlive-backups/update-log.txt` dan `.hostlive-backups/server.log`. Jika build gagal, server lama tetap berjalan. Mode dev dan OS selain Windows ditolak (untuk VPS Linux perlu penyesuaian service manager).
- Opsional: `GITHUB_TOKEN` untuk menaikkan batas API/private repo dan `APP_UPDATE_REPO=owner/repo` untuk mengganti repo sumber rilis.
- Alur rilis: ubah `version` di `package.json` (mis. `1.0.1`), commit, push ke `main`, lalu buat GitHub Release dengan tag `v1.0.1` (`gh release create v1.0.1 --title "v1.0.1" --notes "..."`).

## Aset desain Larkon

Tampilan memakai sistem desain Larkon dari `design-assets/` (Bootstrap 5.3.3): token `--lk-*`, katalog komponen, logo, ikon Boxicons, dan gambar sumber. Salinan runtime berada di `public/design-assets/`.
- **CSS**: `tokens.css`, `larkon.css` (CSS Bootstrap + Larkon yang diekstrak dari `design-assets/design.html`), dan `app.css` (token font, token aksesibilitas, dan penyesuaian aplikasi berbasis variabel Larkon) dimuat berurutan di root layout. Tailwind dan aset Dashtrap sudah dihapus.
- **Font & ikon**: Inter (body) dan Hanken Grotesk (heading) via `next/font/google`; seluruh ikon UI memakai Boxicons lewat `src/components/shared/icons.tsx`; nama file font Boxicons berasal dari `design-assets/assets/icons/`.
- **Logo & favicon**: `design-assets/assets/logo/logo-sm.png` dan `favicon.ico`; wordmark Hostlive memakai penanda tersebut lewat `src/components/shared/BrandMark.tsx`.
- **Tema & shell**: `src/app/layout.tsx` memasang atribut Larkon (`data-bs-theme`, `data-menu-color`, `data-topbar-color`); halaman admin memakai kerangka `wrapper`/`topbar`/`main-nav`/`page-content`/`footer` dengan sidebar gelap 280px, dan halaman host memakai kerangka yang sama dengan bottom nav mobile. Toggle tema terang/gelap tersimpan di `localStorage` (`hl_theme`).
- **Halaman login & profil**: kartu dan form memakai komponen Bootstrap/Larkon (`card`, `form-control`, `btn btn-primary`, alert, badge).

## Arsitektur

- Next.js 16.5 App Router, React 19.3, TypeScript strict, Bootstrap 5.3.3 + Larkon CSS (tanpa Tailwind), MySQL 8.4 via `mysql2/promise`, validasi `zod`.
- Struktur tampilan: `src/components/admin/` untuk halaman dan shell admin, `src/components/host/` untuk host, `src/components/auth/` untuk login, dan `src/components/shared/` untuk komponen lintas halaman. Rute dan API tetap berada di `src/app/`.
- Dokumen produk dan rancangan berada di `docs/`, sedangkan file Excel contoh untuk pengujian berada di `tests/fixtures/`. Skrip operasional dan pemeriksaan tetap di `scripts/` karena semuanya digunakan oleh perintah proyek atau panduan pengujian.
- Modul domain murni: `src/modules/live/slot-engine.ts`, `duration-engine.ts`, `src/modules/orders/attribution-core.ts`.
- Layanan: `live-service.ts` (mulai/stop/viewers/lanjut/backup/monitoring/antrean), `correction-service.ts` (pratinjau/terapkan koreksi, sesi terlewat, penetapan manual), `host-history-service.ts`, `import-service.ts`, `report-service.ts`, `report-view-service.ts` (laporan 5 tab + drawer host), `attribution-service.ts`, `src/lib/xlsx-writer.ts`.
- Pembaca XLSX sendiri di `src/modules/orders/xlsx-reader.ts` (yauzl + parser XML minimal). **ExcelJS tidak dipakai** karena file contoh memiliki `<dimension ref="A1">` dan atribut `relationships:id` pada `xl/workbook.xml`; ExcelJS gagal memuat lembar kerja file asli. Parser kustom membaca `sheetData` aktual dan tetap menangani shared strings/inline strings.
- Tabel utama: `users`, `auth_sessions`, `studios`, `studio_hosts`, `live_sessions`, `session_corrections`, `orders`, `import_batches`, `import_issues`, `monthly_reports`, `host_targets`, `audit_logs`, `idempotency_keys` (`db/schema.sql`).

## Asumsi dan hal yang belum termasuk cakupan

- **Zona waktu ekspor** dianggap WIB dan **sumber studio** dipilih admin sekali per unggahan (file TikTok contoh tidak punya kolom studio). Impor contoh di demo dilakukan ke studio Furniture.
- **Batas cakupan versi ini** (belum dibuat): 2FA/TOTP, rate limit lintas proses, Telegram bot/pengingat, worker backup `mysqldump` + enkripsi/Drive, buku kas/pencairan/pengeluaran/neraca/laba rugi lengkap, aset/supplier/sampel, ekspor CSV/XLSX, histori versi kebijakan dengan tanggal efektif (edit studio langsung berlaku untuk sesi baru, sesi berjalan tidak diubah), hapus permanen studio (studio hanya bisa diarsipkan lewat status aktif), `order_adjustments` lintas bulan, pengecualian konflik saat finalisasi, dan snapshot final yang dibekukan sebagai sumber tampilan (laporan bulan final dihitung dari data yang sudah terkunci).
- **Waktu klik asli vs waktu efektif**: sesi menyimpan waktu efektif; waktu sebelum koreksi tersimpan di histori koreksi (`before_json`).
- **Backup lupa dihentikan** diselesaikan admin lewat panel detail (waktu selesai terkonfirmasi + alasan).
- **Nominal rupiah** disimpan BIGINT dan dibaca sebagai number JS (aman di bawah 9×10¹⁵); jika nilai melampaui itu, aktifkan `bigNumberStrings`.
- Uji browser otomatis belum dijadikan suite Playwright penuh; yang tersedia adalah skrip smoke dan tangkapan layar di atas.
