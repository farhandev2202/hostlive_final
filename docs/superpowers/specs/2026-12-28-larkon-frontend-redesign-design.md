# Design — Full Larkon Frontend Redesign Hostlive

Tanggal: 2026-12-28
Status: menunggu persetujuan

## Intent dan alasan

Host memakai aplikasi di ponsel saat live; admin memakai desktop untuk memantau, meninjau, dan menutup bulan. Frontend saat ini mencampur Dashtrap, Tailwind utility, ikon MDI, dan dua shell React yang gayanya berbeda. Tujuannya mengganti seluruh tampilan, arsitektur CSS, aset, dan kerangka shell ke sistem **Larkon** dari `design-assets/` agar:

- host lebih cepat membaca status dan menekan aksi utama di ponsel;
- admin lebih mudah memindai angka, antrean tinjauan, dan tabel;
- satu sumber visual dan komponen untuk semua halaman (login, host, admin);
- tersedia mode terang dan gelap dengan token Larkon.

Logika bisnis, API, database, dan alur data tidak diubah. Salinan UI Indonesia yang sudah ada dipertahankan; hanya struktur, gaya, ikon, dan penataan ulang sesuai kebutuhan.

## Tujuan

1. Seluruh halaman memakai token, komponen Bootstrap/Larkon, logo, ikon, dan aset dari `design-assets/`.
2. Shell admin dan host memakai kerangka Larkon `.wrapper` / `.topbar` / `.main-nav` / `.page-content` / `.footer`, responsif di 390–1440px.
3. Tema terang default + tombol ganti tema gelap yang tersimpan di browser.
4. Tampilan data padat namun lapang untuk admin; tampilan host ramah sentuh dengan aksi utama menonjol.
5. Tidak ada sisa ketergantungan visual ke Dashtrap, Tailwind, atau ikon MDI.
6. Aksesibilitas WCAG 2.2 AA dan perilaku keyboard/print tetap berfungsi.

## Non-tujuan

- Tidak mengubah endpoint API, skema database, aturan atribusi/laporan/keuangan, atau teks istilah domain.
- Tidak menambah fitur baru (misalnya ekspor baru, filter baru, atau halaman baru).
- Tidak mengarang data bisnis atau memakai gambar produk/seller contoh sebagai data operasional.
- Tidak mengubah skrip seed/import/legacy di luar penyesuaian selector tes browser bila diperlukan.
- Tidak mengganti font di luar Play dan Hanken Grotesk dari sumber yang ditetapkan Larkon.

## Constraints dan sumber visual

- Sumber otoritatif: `design-assets/design.md`, `design-assets/tokens.css`, `design-assets/design.html`, `design-assets/assets/`.
- Primary Larkon `#ff6c2f`, secondary `#5d7186`, semantic success/info/warning/danger, surface terang `#f9f7f7`, gelap `#22282e`, radius card 12px, font body **Play**, heading **Hanken Grotesk**.
- Breakpoint shell Larkon: sidebar 280px (condensed 75px), topbar 100px, footer 60px; perilaku mobile memakai drawer.
- Bootstrap 5.3.3 + kelas tambahan Larkon (`btn-soft-*`, `card`, `avatar`, `badge`, `form-control`, `table`, `modal`, `nav-tabs`, dll.).
- Ikon hanya dari `design-assets`: Boxicons/Tabler font dan/atau SVG Solar/Iconamoon; tidak ada MDI.
- Font: ambil Play & Hanken Grotesk dari Google Fonts lewat `next/font/google` sesuai instruksi `design-assets/design.md`; ikon Boxicons memakai file `boxicons.woff2` dari `design-assets/assets/icons/`.
- Semua gambar/ilustrasi yang dipakai berasal dari `design-assets/assets/`; data produksi tetap data asli aplikasi.

## Pendekatan yang dipertimbangkan

| Pendekatan | Isi | Trade-off |
|---|---|---|
| **A — Full Larkon (dipilih)** | Ekstrak CSS Bootstrap+Larkon dari `design.html`, salin token & aset ke `public/design-assets`, tulis ulang markup semua komponen ke kelas Bootstrap/Larkon, ganti shells, hapus Dashtrap & Tailwind. | Paling sesuai permintaan “semua dari design-assets”; diff paling besar dan perlu verifikasi visual menyeluruh. |
| **B — Hybrid** | Tailwind tetap, hanya token/font/ikon/logo/shell disesuaikan Larkon. | Lebih aman dan cepat, tetapi arsitektur CSS masih campuran dan tidak sepenuhnya memakai kerangka Larkon. |
| **C — Token reskin** | Hanya ganti warna/font/logo/ikon. | Perubahan terkecil, tetapi tidak mengganti arsitektur dan kerangka frontend. |

Keputusan pengguna: **A — Full Larkon**, dengan **mode terang + gelap**.

## Arsitektur frontend yang dituju

### 1. Pipeline aset dan CSS

- Salin aset yang dirujuk dari `design-assets/assets/` ke `public/design-assets/assets/` (mempertahankan struktur `logo/`, `icons/`, `images/`). Sumber `design-assets/` tetap tidak diubah.
- Salin `design-assets/tokens.css` ke `public/design-assets/tokens.css`.
- Ekstrak CSS terkompilasi Bootstrap 5.3.3 + Larkon dari blok `<style>` `design-assets/design.html` menjadi `public/design-assets/larkon.css`. Pangkas blok plugin yang tidak dipakai aplikasi (Dropzone, Flatpickr, Choices, Quill, noUiSlider, Grid.js, Swiper, Toastify, ApexCharts, dsb.) bila dapat dipisahkan aman; sisakan token, reset, grid, komponen Bootstrap/Larkon, utilitas, dan font face Boxicons.
- `src/app/layout.tsx` memuat `tokens.css`, `larkon.css`, dan `globals.css` aplikasi; memuat Play + Hanken Grotesk via `next/font/google` dan memasang variabel font pada `<html>`.
- `src/app/globals.css` ditulis ulang: tanpa `@import "tailwindcss"`, hanya override kecil berbasis token Larkon untuk kebutuhan aplikasi (shell responsif host, print laporan, chart color, focus ring, host bottom nav, animasi reduced-motion). Semua warna memakai `var(--lk-*)`/`var(--bs-*)`; tidak ada hex mentah baru di luar token.
- Hapus `tailwindcss` dan `@tailwindcss/postcss` dari devDependencies serta `postcss.config.mjs`; hapus aset Dashtrap dari `public/dashtrap*` setelah tidak ada referensi.
- Font face Boxicons ditulis di `globals.css`/`larkon.css` memakai `url('/design-assets/assets/icons/boxicons.woff2')`; Tabler hanya bila dipakai.
- Favicon dan logo memakai `design-assets/assets/logo/favicon.ico` dan `logo-dark.png` / `logo-light.png` / `logo-sm.png`.

### 2. Ikon dan komponen bersama

- Ganti `src/components/shared/icons.tsx` dari MDI menjadi ikon Boxicons (kelas `bx bx-*` dengan nama glyph yang dipetakan per ikon) atau SVG dari `design-assets`; semua ikon dekoratif tetap `aria-hidden`, ikon tombol kecil berlabel/`aria-label`.
- `src/components/shared/BrandMark.tsx` memakai logo Hostlive dari `design-assets/assets/logo` (varian gelap/terang sesuai tema).
- `src/components/shared/ui.tsx`: `Modal` memakai struktur komponen `modal` Larkon (backdrop, panel `modal-dialog`, `modal-content`, `modal-header/body/footer`) dengan focus trap, Escape, restore focus; `Alert` memakai `alert alert-{tone}`; `Spinner` memakai `spinner-border`; tambah helper kelas tombol/input/badge aplikasi bila perlu di `globals.css` tanpa membuat design system baru.
- `admin-period.tsx` tetap mengelola state bulan + URL + localStorage; tampilan memakai kontrol form Larkon.

### 3. Shell admin dan host

**Admin shell** (`AdminShell.tsx`):

```text
wrapper
├── header.topbar        (mobile menu toggle, brand, MonthPicker, jam WIB, theme toggle, user + logout)
├── aside.main-nav       (logo, menu Dashboard/Live Studio/Pesanan/Laporan/Keuangan/Pengaturan/Profil, link Tampilan Host)
└── .page-content
    ├── .container-fluid (children)
    └── footer.footer
```

- Sidebar gelap Larkon 280px; tombol collapse ke condensed 75px di desktop; di ≤1040px menjadi drawer dengan backdrop + Escape.
- Item aktif memakai kelas menu aktif Larkon; ikon Boxicons.
- MonthPicker tetap di topbar; jam tetap berdetak dari waktu klien WIB.

**Host shell** (`HostShell.tsx`):

- Mobile-first: topbar ringkas (brand, tema, keluar) + bottom nav 4 tujuan (Beranda, Riwayat, Performa, Profil) memakai kelas/ token Larkon, area sentuh ≥ 44px; desktop memakai `.main-nav` Larkon yang sama dengan admin.
- Halaman host dalam `.container-fluid` dengan max-width nyaman ~1100px.
- Semua aksi utama host (`Mulai Live`, `Selesai Live`, `Selesai Backup`, `Simpan Viewers`, `Tutup & Lanjut`) tetap besar dan berada dalam jangkauan.

**Login**:

- Kartu login Larkon di tengah/latar token `body-bg`, logo Hostlive, input `form-control`, tombol `btn btn-primary`; tombol tema ikut tersedia.

### 4. Tema terang/gelap

- `data-bs-theme="light"` default pada `<html>`.
- `ThemeToggle` membaca/menulis localStorage (`hl_theme`), mengganti atribut pada `<html>`, ikon bulan/matahari Boxicons; skrip kecil di `<head>` menerapkan tema tersimpan sebelum paint agar tidak berkedip.
- Semua warna permukaan, teks, border, tabel, modal, dan chart mengikuti token sehingga tema gelap terbaca.

### 5. Pemetaan halaman

Semua komponen klien yang ada ditulis ulang markup-nya, perilaku/state/API tetap:

| Area | Komponen | Penataan Larkon |
|---|---|---|
| Admin Dashboard | `AdminDashboardClient` | 4 stat card dengan ikon `avatar`/tile, kartu status studio, daftar tinjauan, impor terakhir; grid responsif. |
| Live Studio | `AdminStudioClient`, `StudioSlotBoard`, `SessionDetailDrawer`, `AddMissedSessionModal` | Monitoring cards, papan slot grid, `nav-tabs` Monitoring/Riwayat/Perlu Ditinjau, drawer detail memakai modal side Larkon, tabel riwayat responsif. |
| Pesanan | `AdminOrdersClient` | Filter card, tabel `.table.table-hover`, modal impor dengan ringkasan `card` + daftar issue, modal penetapan memakai list pilihan radio. |
| Laporan | `AdminReportClient` | Filter bar, `nav-tabs` 6 bagian, KPI card, chart SVG memakai token warna, tabel, modal rekap harian, drawer host, modal finalisasi/reopen. |
| Keuangan | `AdminFinanceClient` | `nav-tabs` 5 bagian, kartu ringkasan, tabel, modal form; input angka/tanggal memakai `form-control`. |
| Pengaturan | `AdminSettingsClient` | Kartu target, form tambah studio/pengguna, daftar studio, tabel akun & audit, modal edit. |
| Host Beranda | `HostHomeClient` | Kartu pilih studio, pilihan tipe live sebagai kartu radio, kartu live aktif dengan timer besar, panel backup, modal viewers/lanjut. |
| Host Riwayat/Performa | `HostSessionsClient` | Kartu ringkasan, progress target Bootstrap, daftar per studio, kartu riwayat + pagination Larkon. |
| Profil | `ProfileClient` | Kartu upload avatar (fallback avatar dari `design-assets/assets/images/users`), form nama & sandi. |

- Tabel lebar selalu dalam `.table-responsive`.
- Status memakai badge semantic Larkon + teks (`badge bg-success-subtle text-success`, dst.), bukan warna saja.
- Tombol utama satu per area (`btn-primary`), sekunder `btn-soft-*`/`btn-outline-*`.

### 6. Aset gambar dari design-assets

- Wajib dipakai: logo & favicon, ikon Boxicons/Solar sesuai kebutuhan.
- Dipakai kontekstual: avatar fallback `assets/images/users/dummy-avatar.jpg`; ilustrasi/empty state hanya bila cocok dan tidak menyesatkan.
- Tidak memakai foto produk/seller/flags/card branding template sebagai data Hostlive.

### 7. Aksesibilitas dan kualitas

- Kontras diverifikasi; bila `#ff6c2f` dengan teks putih tidak mencapai 4.5:1 untuk teks normal, tombol teks memakai varian token yang lebih gelap atau teks `--lk-dark` sambil tetap memakai oranye sebagai warna brand/aksen. Tidak mengorbankan token sebagai identitas.
- Focus ring terlihat pada semua kontrol; modal memindahkan/mengembalikan fokus; Escape menutup modal/drawer; `prefers-reduced-motion` dihormati.
- Label form eksplisit; error memakai `invalid-feedback`/alert dengan teks; tombol busy menampilkan spinner dan teks.
- Print CSS laporan dipertahankan (`print-hidden`, layout cetak bersih).

## Verifikasi

1. `npm run typecheck`, `npm run test:unit`, `npm run test:db`, `npm run build`.
2. Jalankan server lalu Playwright: login, admin (semua halaman), host (semua halaman) pada 390 / 768 / 1440px, tema terang & gelap; cek error console, overflow horizontal, screenshot per halaman, keyboard/Escape modal, dan kontras token utama.
3. Perbarui `scripts/visual-check.mjs` dan `scripts/check-host-responsive.mjs` bila selector lama berubah; jangan ubah skenario bisnis.
4. Pastikan tidak ada referensi runtime ke `/dashtrap`, MDI, atau Tailwind di `src/`.

## Risiko dan mitigasi

- **Diff besar & regresi perilaku:** pertahankan semua `onClick`/state/API; uji ulang skenario utama (host live, backup, koreksi, impor, finalisasi) lewat tes yang ada dan smoke browser.
- **CSS Larkon inline 1.18MB:** ekstrak dan pangkas blok plugin yang tidak dipakai; verifikasi visual tiap halaman setelah ekstraksi.
- **Kontras oranye Larkon:** cek dengan alat kontras dan sesuaikan hanya warna teks/latar tombol bila gagal AA.
- **Dark mode:** cek semua permukaan (tabel, modal, drawer, chart, badge) di kedua tema.

## Yang diserahkan

- `public/design-assets/` (css, font/ikon, logo, gambar terpilih/all assets)
- `src/app/layout.tsx`, `src/app/globals.css` baru
- Seluruh komponen di `src/components/` diperbarui ke kelas Larkon
- `src/components/shared/icons.tsx`, `BrandMark.tsx`, `ui.tsx` diperbarui
- `package.json`/config tanpa Tailwind; aset Dashtrap dihapus dari runtime
- Skrip verifikasi browser disesuaikan bila perlu
- `DESIGN.md` diisi ringkasan sistem yang dipakai setelah build selesai
