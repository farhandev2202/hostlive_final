# Hostlive — Rekomendasi stack dan panduan teknis

23 Desember 2026 · Versi 1.0 · Rancangan untuk pengembang

Pendamping `PRD-Hostlive-Live-Fleksibel.md` dan `PRD-AUDIT-2026.md`. Dokumen ini mengusulkan teknologi, pembagian modul dan urutan implementasi. Versi aplikasi yang terpasang, dependensi dan skema aktual perlu diperiksa di repositori sebelum perubahan.

## 1. Keputusan arsitektur

Gunakan **modular monolith**. Satu repositori TypeScript memuat aplikasi web, logika bisnis dan proses latar belakang. Web dan worker menggunakan satu database MySQL. Logika durasi, atribusi GMV dan status pesanan dipakai bersama agar hasil dashboard, ekspor dan Telegram konsisten.

Skala awal mencakup enam host, Risa sebagai admin sekaligus pengganti, serta dua studio yang dapat live bersamaan. Pengguna memilih studio dan tipe live sendiri. Sistem tidak membutuhkan jadwal host harian.

| Komponen | Target | Alasan |
|---|---|---|
| Aplikasi web | Next.js 16 App Router, React 19 | Antarmuka host dan admin serta API internal dalam satu proyek |
| Bahasa | TypeScript dengan strict mode | Model status sesi dan hasil validasi yang eksplisit |
| Runtime | Node.js 26 LTS | Runtime bersama untuk web, impor dan worker |
| Database | MySQL 8.4 LTS, InnoDB | Transaksi, penguncian, indeks dan rekonsiliasi |
| Akses data | mysql2/promise, SQL berparameter | Mempertahankan pola akses data dari PRD audit |
| Antarmuka | Tailwind CSS v4 dan komponen shadcn/ui terpilih | Desain khusus host dan admin |
| Paket | pnpm untuk proyek baru | Jika repositori lama memakai npm, pertahankan lockfile selama upgrade awal |
| Uji | Vitest, Playwright, MySQL terisolasi | Uji aturan bisnis, browser dan transaksi nyata |

PRD audit mencatat Next.js 15. Target upgrade adalah Next.js 16. Pisahkan upgrade runtime, framework, package manager dan migrasi database ke perubahan yang dapat diuji dan dibatalkan sendiri-sendiri. Pilih rilis patch yang didukung dan kunci versi setelah pengujian kompatibilitas. Jangan menghapus kode lama sebelum jalur pengganti lolos uji.

## 2. Bahan coding dan prioritas pemasangan

Periksa paket yang sudah ada terlebih dahulu. Tambahkan pustaka ketika modul pertama yang memerlukannya mulai dikerjakan.

| Waktu penggunaan | Paket atau alat | Tanggung jawab |
|---|---|---|
| Fondasi | next, react, react-dom, typescript, mysql2, zod | Web, API, akses data dan validasi batas input |
| Fondasi UI | tailwindcss, shadcn/ui, Radix UI, lucide-react | Komponen, dialog, navigasi keyboard dan ikon |
| Utilitas UI | clsx, tailwind-merge, sonner | Kelas CSS dan notifikasi singkat |
| Form koreksi | react-hook-form, @hookform/resolvers, zod | Form terstruktur dan validasi ulang di server |
| Monitoring | @tanstack/react-query | Refresh status, invalidasi data setelah mutasi |
| Pesanan | @tanstack/react-table | Filter, pengurutan, paginasi dan kolom tabel |
| Tanggal | date-fns, @date-fns/tz | Konversi zona waktu dan tampilan WIB |
| Grafik | recharts | Tren performa dan keuangan dengan tabel alternatif |
| Impor | exceljs, yauzl | Kandidat pembaca XLSX dan pemeriksaan arsip ZIP |
| Autentikasi | node:crypto, bcrypt, otplib | Token acak, kompatibilitas hash sandi lama dan TOTP |
| Logging | pino, pino-pretty untuk lokal | Log terstruktur dengan penyamaran data sensitif |
| Telegram | grammy | Perintah bot dan pengiriman notifikasi |
| Pekerjaan berkala | node-cron atau scheduler sistem | Pilih satu pemicu per pekerjaan |
| Backup | mysqldump, node:zlib, node:crypto, googleapis bila perlu | Dump konsisten, kompresi, enkripsi dan salinan Drive |
| Pengujian | vitest, @testing-library/react, @playwright/test, @axe-core/playwright | Uji unit, komponen, alur pengguna dan aksesibilitas |
| Kualitas kode | ESLint, Prettier | Pemeriksaan dan format konsisten |

Modul dengan awalan `node:` tersedia dalam runtime Node.js. Gunakan komponen shadcn/ui sesuai kebutuhan dan periksa dependensi yang ditambahkan generator. Hindari dua pustaka yang menangani tanggung jawab sama tanpa alasan terukur.

**Belum diperlukan pada skala awal** — Redis, WebSocket, Kafka, Kubernetes, GraphQL, Redux, backend Express terpisah, database tambahan dan microservices. Evaluasi kembali jika ada beberapa instance, antrean lambat atau kebutuhan latensi yang terukur.

## 3. Pembagian kode

Struktur berikut adalah usulan untuk pengembangan baru. Jika proyek memakai `app/` dan `lib/` di root, pertahankan lokasi tersebut selama refactor bertahap.

| Lokasi usulan | Isi |
|---|---|
| `src/app/(auth)/` | Login, 2FA dan pemulihan akun |
| `src/app/(admin)/dashboard/` | Dashboard, studio, pesanan, laporan, keuangan dan inventaris |
| `src/app/(host)/host/` | Beranda live, riwayat dan performa pribadi |
| `src/app/api/` | Route Handlers untuk autentikasi, validasi, pemanggilan layanan dan respons |
| `src/components/` | UI, layout, tabel dan grafik lintas modul |
| `src/modules/` | auth, hosts, studios, live, orders, imports, attribution, reports, finance, inventory, telegram, backup, audit |
| `src/database/` | Pool koneksi, transaksi, penguncian dan pemeriksaan kesiapan skema |
| `src/lib/` | Utilitas umum untuk waktu, nominal, logging dan kesalahan |
| `workers/` | Proses Telegram, antrean notifikasi dan backup terjadwal |
| `database/migrations/` | Migrasi aditif dan idempoten dengan riwayat versi |
| `tests/` | unit, integration, e2e dan fixtures anonim |
| `scripts/`, `docs/` | Perintah operasional dan panduan pengembang |

### Contoh pembagian modul live

| Berkas di `src/modules/live/` | Fungsi |
|---|---|
| `live.types.ts` | Status sesi, tipe live dan kontrak hasil operasi |
| `live.schema.ts` | Validasi permintaan mulai, lanjut, stop dan koreksi |
| `live.permissions.ts` | Pemeriksaan peran, kepemilikan dan izin studio |
| `live.repository.ts` | SQL berparameter dengan koneksi transaksi dari pemanggil |
| `live.service.ts` | Alur kerja, transaksi, penguncian dan audit |
| `slot-engine.ts` | Kandidat slot menurut jam server dan kebijakan studio |
| `duration-engine.ts` | Durasi bruto, irisan backup dan durasi efektif |
| `backup-engine.ts` | Validasi induk, rentang waktu dan pelaksana pengganti |

Letakkan kalkulasi murni di fungsi yang menerima waktu sebagai parameter sehingga pengujian dapat memakai waktu tetap. Route Handler dan komponen UI tidak menduplikasi rumus GMV atau durasi.

## 4. Data dan transaksi

Nama tabel berikut adalah kandidat. Petakan ke tabel yang sudah ada sebelum membuat migrasi.

| Kelompok | Tabel logis |
|---|---|
| Akses | users, auth_sessions, auth_challenges, recovery_codes |
| Studio | studios, studio_hosts, studio_policies |
| Live | live_sessions, session_corrections, session_events |
| Pesanan | orders, order_items, order_history |
| Impor | import_batches, import_rows, import_issues |
| Atribusi | order_attributions, order_adjustments |
| Laporan | monthly_reports, report_snapshots, host_targets |
| Keuangan | commissions, withdrawals, expenses, expense_categories |
| Kas | cash_transactions, bank_balances |
| Inventaris | assets, suppliers, samples |
| Telegram | telegram_accounts, notification_jobs |
| Sistem | audit_logs, app_settings, backup_history |

- Simpan ID TikTok sebagai teks. Gunakan kunci unik pasangan ID pesanan dan ID SKU untuk data keuangan.
- Simpan rupiah sebagai BIGINT. Gunakan BigInt atau representasi string aman di batas driver dan API. Hindari konversi melalui Number untuk nilai besar.
- Simpan waktu kejadian dalam epoch milidetik dan tanggal bisnis dalam DATE menurut Asia/Jakarta. Pisahkan waktu klik asli, waktu efektif terkoreksi dan slot nominal.
- Simpan riwayat koreksi beserta alasan, identitas admin, nilai sebelum dan sesudah. Batalkan mutasi bila pencatatan audit gagal.
- Gunakan satu koneksi untuk seluruh transaksi. Kunci host dan studio dalam urutan konsisten, validasi ulang sebelum commit, dan gunakan kunci idempotensi saat pengulangan permintaan.
- Dua permintaan mulai bersamaan hanya boleh menghasilkan satu sesi utama per studio. Kembalikan HTTP 409 pada konflik dan muat ulang status terkini.
- Indeks kandidat mencakup studio dan waktu sesi, host dan status, serta studio dan waktu pesanan. Periksa rencana query dan volume aktual sebelum menambah indeks.

## 5. Aturan bisnis yang menentukan desain

| Kasus | Implementasi yang dituju |
|---|---|
| Furniture dan Elektronik | Jam operasional 08.00–18.00 dan 06.00–22.00 WIB. Akses studio diperiksa di server. |
| Per Sesi | Target akhir tetap mengikuti jam bulat. Mulai 12.07 menargetkan 13.00. Toleransi 10 menit awal dan 15 menit terlambat masih usulan. |
| Fulltime | Bebas mulai dan selesai dalam jam operasional. 08.13–11.47 menghasilkan satu sesi 214 menit. |
| Lanjut sesi | Host sama boleh mengambil slot berikutnya. Usulan tombol lanjut menyimpan viewers dan pergantian sesi dalam satu transaksi. |
| Risa mengganti host libur | Buat sesi utama atas nama Risa tanpa mengedit roster. |
| Backup sementara | Pertahankan sesi induk, catat sesi dan host aktual. Kurangi durasi utama sesuai irisan backup selesai. |
| Koreksi | Tampilkan pratinjau perubahan, periksa benturan, hitung ulang rentang lama dan baru, batalkan verifikasi yang terdampak. |
| Laporan final | Tampilkan snapshot dan kunci perubahan sampai admin membuka kembali dengan audit. |

### Impor XLSX

1. Batasi unggahan 5 MB, hasil dekompresi 64 MB, 512 entri ZIP dan 20.000 baris data. Terapkan batas selama pembacaan aktual, termasuk saat ukuran tidak tercantum.
2. Uji parser dengan contoh TikTok yang rentang metadatanya hanya A1. Hasil yang diharapkan adalah 48 kolom dan 545 baris, terdiri dari 509 LIVE, 33 Video dan 3 Showcase. Jangan menjadikan angka contoh sebagai batas format semua file.
3. Petakan header, ID, nominal bertitik, tanggal dan nilai kosong. Pisahkan harga, GMV, estimasi komisi dan total penghasilan akhir. Tolak impor operasional jika satu ID memuat beberapa SKU LIVE.
4. Pastikan sumber studio dan zona waktu ekspor. Saat kedua studio aktif, waktu saja tidak cukup untuk memilih studio. Tahan atribusi yang ambigu.
5. Tampilkan data baru, berubah, tetap dan bermasalah. Validasi ulang saat komit. Impor identik tidak boleh menggandakan transaksi, notifikasi atau perubahan verifikasi.
6. Gunakan interval waktu mulai inklusif dan selesai eksklusif. Atribusi otomatis dan manual memakai fungsi yang sama untuk menentukan host backup. Simpan order yang belum cocok dalam antrean tinjauan.
7. Rekonsiliasi GMV sumber dengan GMV seluruh pelaksana ditambah GMV belum teratribusi untuk cakupan yang sama. Pisahkan tanggal pesanan dari tanggal settlement.

## 6. UI, desain dan refresh

Admin memakai ruang kerja desktop ringkas dengan sidebar, tab horizontal, tabel berheader tetap dan panel detail kanan. Host menggunakan navigasi bawah di ponsel dengan tiga tujuan utama, yaitu Beranda, Riwayat Live dan Performa Saya. Prioritaskan tombol mulai, status sesi dan tombol selesai.

**Tema usulan** — Soft Slate Blue, Plus Jakarta Sans untuk teks dan IBM Plex Sans dengan angka tabular untuk tabel nominal jika tersedia.

| Elemen | Warna |
|---|---|
| Latar dan permukaan | `#F4F6FA` dan `#FFFFFF` |
| Sidebar dan batas | `#E9EEF6` dan `#DCE3ED` |
| Aksi utama | `#365A91` |
| Teks utama dan sekunder | `#243247` dan `#52647C` |
| Berhasil, peringatan, kesalahan | `#237451`, `#946000`, `#B63C43` |

Uji kontras setiap pasangan warna sesuai WCAG AA. Gunakan teks pendamping status, navigasi keyboard, fokus terlihat, pengembalian fokus setelah dialog ditutup dan dukungan prefers-reduced-motion. Warna batas dekoratif tidak cukup sebagai satu-satunya indikator kontrol.

| Tampilan | Interval awal yang disarankan |
|---|---|
| Ketersediaan dan monitoring studio | 5 detik selama halaman aktif |
| Dashboard | 30 detik |
| Progres impor | 2 detik hanya selama pekerjaan berlangsung |
| Riwayat, laporan, keuangan | Setelah mutasi, saat dibuka atau dimuat ulang |
| Timer host | Per detik di perangkat berdasarkan waktu server |

Hentikan polling yang tidak dibutuhkan saat tab tersembunyi. Sinkronkan kembali saat fokus pulih. Server tetap memeriksa ketersediaan pada setiap tindakan.

## 7. Worker, keamanan dan pemulihan

- Jalankan satu proses polling Telegram dengan lock global. Simpan antrean pengiriman dan sidik data untuk mencegah laporan ganda. Host hanya menerima data sendiri tanpa komisi perusahaan.
- Pisahkan worker backup dari web. Gunakan mysqldump single-transaction untuk tabel InnoDB, gzip, AES-256-GCM dan checksum SHA-256. Verifikasi hasil sebelum menerapkan retensi. Uji restore ke database pemulihan terpisah dan hapus sesi login lama di hasil restore.
- Simpan rahasia di environment atau pengelola rahasia. Jangan menyimpan file ekspor produksi, kunci, cookie atau token di Git. Gunakan data anonim pada fixture.
- Periksa peran dan kepemilikan di server. Terapkan cookie HttpOnly dan Secure di produksi, 2FA admin, pencabutan sesi ketika sandi berubah, pembatasan login dan 2FA, proteksi CSRF, CSP dan respons API no-store.
- Catat ID permintaan, jenis operasi, durasi dan hasil. Redaksi token, Chat ID, isi pesan dan data pribadi. Pantau heartbeat worker serta kegagalan impor dan backup.

## 8. Lingkungan pengembangan dan dokumentasi

Untuk Windows gunakan VS Code, Git, Node.js LTS, pengelola paket sesuai lockfile dan MySQL lokal melalui Laragon bila versinya sesuai. DBeaver membantu memeriksa data, Bruno untuk API, Chrome DevTools dan Playwright untuk alur browser. Docker Desktop opsional untuk MySQL uji yang terisolasi. Gunakan GitHub untuk kolaborasi dan CI bila repositori disimpan di sana.

| Bahan proyek | Isi |
|---|---|
| `AGENTS.md` | Aturan coding, batas perubahan, pengujian dan review |
| `PRD.md`, `WORKFLOW.md`, `BUSINESS-RULES.md` | Keputusan produk, alur pengguna, aturan status dan hitungan |
| `ARCHITECTURE.md`, `DATABASE.md`, `API.md` | Batas modul, skema, migrasi dan kontrak API |
| `DESIGN.md` | Komponen, warna, tata letak dan aksesibilitas |
| `EXCEL-MAPPING.md` | Header TikTok, status, validasi, atribusi dan rekonsiliasi |
| `TEST-PLAN.md`, `ROADMAP.md` | Skenario penerimaan, prioritas dan dependensi pekerjaan |
| `SECURITY.md`, `DEPLOYMENT.md`, `BACKUP.md` | Keamanan, operasi web dan worker, rollback dan pemulihan |

Gunakan dokumen lama yang masih berlaku. Daftar di atas merupakan rencana dokumentasi. Context7 dapat membantu memeriksa API pustaka saat coding, sedangkan Superpowers dapat dipakai untuk merencanakan perubahan dan menguji regresi.

## 9. Urutan implementasi dan verifikasi

1. Audit repositori, package.json, lockfile, versi runtime, skema dan kondisi pengujian awal. Konfirmasi sumber studio, zona waktu ekspor, aturan closing dan status GMV yang dihitung.
2. Buat baseline pengujian dan cadangan terverifikasi. Reproduksi setiap bug dengan tes yang gagal sebelum memperbaikinya. Prioritaskan perbaikan keamanan dari PRD audit.
3. Uji upgrade runtime dan framework secara terpisah. Pertahankan perilaku lama sampai regresi utama lulus.
4. Bangun fondasi UI, hak akses, aturan slot, Fulltime, backup dan koreksi. Uji dua sesi bersamaan menggunakan MySQL nyata.
5. Uji parser Excel, impor ulang, atribusi manual dan otomatis, perubahan lintas bulan dan rekonsiliasi.
6. Hubungkan laporan, keuangan, inventaris dan Telegram dengan hasil perhitungan yang sama. Periksa snapshot final dan akses per host.
7. Jalankan seluruh 22 skenario PRD fleksibel, pengujian aksesibilitas, build produksi dan simulasi pemulihan sebelum rilis.

### Pemeriksaan awal dari root repositori

| Perintah | Tujuan |
|---|---|
| `node --version` | Periksa runtime aktif |
| `git status --short` | Identifikasi perubahan lokal sebelum refactor |
| `node -p "require('./package.json').packageManager"` | Periksa deklarasi package manager dan cocokkan dengan lockfile |
| `node -p "require('./package.json').scripts"` | Pastikan nama script tersedia |

Untuk target pnpm, perintah penerimaan yang diusulkan adalah `pnpm exec tsc --noEmit`, `pnpm run lint`, `pnpm run test:unit`, `pnpm run test:db`, `pnpm run test:e2e` dan `pnpm run build`. Jalankan setelah dependensi dan script dikonfirmasi. Gunakan database khusus pengujian untuk tes yang menulis data. Jika proyek lama memakai npm, ikuti script yang terdaftar melalui `npm run`.

**Status verifikasi** — perintah di atas belum dijalankan pada aplikasi. Kompatibilitas ExcelJS dengan file asli, dependensi native dengan runtime target, dan dampak migrasi perlu dibuktikan sebelum menetapkan versi produksi.

## 10. Referensi teknis

- [Next.js Support Policy](https://nextjs.org/support-policy)
- [Node.js 26 LTS](https://nodejs.org/en/blog/release/v26.13.0/)
- [MySQL 8.4 Storage Engines](https://dev.mysql.com/doc/refman/8.4/en/storage-engines.html)
- [ExcelJS](https://github.com/exceljs/exceljs)
- [Playwright](https://playwright.dev/docs/intro)
- [Vitest](https://vitest.dev/guide/)
