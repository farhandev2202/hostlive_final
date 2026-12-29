# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Host** (utama di ponsel): memilih studio yang diizinkan, memulai live Per Sesi atau Fulltime, menghentikan live, mengisi viewers, menjadi backup host lain, serta melihat riwayat dan performa pribadi.
- **Admin** (utama di desktop): memantau studio secara real-time, meninjau pesanan belum terhubung dan sesi bermasalah, mengoreksi sesi, mengimpor Excel pesanan TikTok, memverifikasi dan memfinalisasi laporan bulanan, mengelola keuangan, pengguna, studio, dan target GMV.

## Product Purpose

Hostlive mengelola operasi studio live TikTok affiliate: host memilih studio dan tipe live, admin memantau dan mengoreksi realisasi, pesanan diimpor dan diatribusikan ke pelaksana aktual, lalu laporan dan keuangan bulanan diverifikasi dan difinalisasi. Sukses berarti host bisa mulai/selesai live dengan cepat tanpa salah slot, dan admin bisa menemukan masalah data serta menutup bulan tanpa hitungan ganda.

## Positioning

Satu aplikasi internal yang menyatukan aturan slot studio, atribusi pesanan per pelaksana (termasuk backup), pemisahan TMS dari GMV aktual, serta finalisasi laporan dan keuangan dalam satu alur kerja berbahasa Indonesia dengan waktu WIB.

## Operating Context

- Semua waktu memakai WIB (Asia/Jakarta); periode laporan dan keuangan bulanan memakai `YYYY-MM`.
- Studio memiliki jam operasional, durasi slot Per Sesi, toleransi awal/terlambat, dan tipe live yang diizinkan.
- Impor Excel TikTok memilih studio sumber sekali per unggahan; file dapat mencapai 20.000 baris.
- Peran: `host` dan `admin`; satu akun admin juga dapat mengambil sesi/backup.
- Data dan angka harus jujur: TMS ditampilkan terpisah dan tidak masuk GMV aktual/komisi aktual.
- Bahasa antarmuka: Indonesia, istilah domain dipertahankan (GMV, TMS, closing, viewers, backup, Per Sesi, Fulltime).

## Capabilities and Constraints

- Rute admin: Dashboard, Live Studio, Pesanan, Laporan, Keuangan, Pengaturan, Profil.
- Rute host: Beranda, Riwayat Live, Performa Saya, Profil.
- Rute auth: Login.
- Next.js 16 App Router, React 19, TypeScript strict, MySQL 8.4, validasi zod; API dan logika bisnis yang ada tidak diubah oleh redesign frontend.
- `design-assets/` adalah paket Larkon (Bootstrap 5.3.3) berisi `tokens.css`, katalog `design.html`, logo, ikon Boxicons/Tabler/Solar/Iconamoon, dan gambar sumber. Redesign memakai pendekatan Full Larkon dan tema terang/gelap.
- Batasan yang diketahui: tanpa 2FA, tanpa rate limit lintas proses, tanpa worker backup, dan snapshot laporan final belum dibekukan untuk tampilan.

## Brand Commitments

- Identitas produk: **Hostlive** — operasional studio live.
- Sumber visual yang disepakati: `design-assets/` (Larkon), termasuk token warna, Inter/Hanken Grotesk, logo, ikon, dan komponen Bootstrap/Larkon.
- Tema: terang sebagai default, dengan pilihan gelap memakai `data-bs-theme="dark"`.
- Aksesibilitas: target WCAG 2.2 AA, fokus keyboard terlihat, label form eksplisit, status tidak hanya bergantung pada warna.

## Evidence on Hand

- `docs/PRD-Hostlive-Live-Fleksibel.md`, `docs/Hostlive-Tech-Stack.md`, `docs/Hostlive-Halaman-Laporan.md`, `docs/Hostlive-Halaman-Keuangan.md`.
- `design-assets/design.md`, `design-assets/tokens.css`, `design-assets/design.html`, `design-assets/assets/`.
- Screenshot/verifikasi browser lama di `.taste-skill/shots/`; skrip `scripts/visual-check.mjs`, `scripts/check-host-responsive.mjs`, `scripts/e2e-smoke.mjs`.
- Tidak ada data pelanggan atau konten pemasaran yang boleh dikarang untuk tampilan operasional.

## Product Principles

1. **Angka jelas, tidak menyesatkan:** GMV aktual, TMS, closing, dan durasi harus terbaca dengan label yang tepat.
2. **Cepat untuk host di lapangan:** aksi mulai, selesai, viewers, dan backup harus dalam jangkauan jempol dan langsung jelas statusnya.
3. **Admin bisa memindai lalu bertindak:** antrean tinjauan, status studio, dan kelengkapan laporan terlihat sebelum detail.
4. **Satu bahasa visual:** seluruh layar memakai token, komponen, ikon, dan logo dari Larkon `design-assets/`.
5. **Aman dan dapat diakses:** kontras, fokus, status error, dan konfirmasi aksi penting tidak dikorbankan demi tampilan.

## Accessibility & Inclusion

Target WCAG 2.2 AA: kontras teks memadai, navigasi keyboard dan focus ring terlihat, modal memerangkap fokus dan dapat ditutup dengan Escape, form memiliki label, status memakai teks, dukungan `prefers-reduced-motion`, dan target sentuh nyaman di ponsel.
