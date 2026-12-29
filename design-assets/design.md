# Larkon Design Assets — Aturan Pakai

Paket design system hasil ekstraksi template **Larkon** (Bootstrap 5.3.3) untuk referensi & bahan baku design template.

## Isi Paket

```
design-assets/
├── design.md        # aturan ini: kapan dan bagaimana dipakai
├── design.html      # katalog visual 38 halaman (offline, 1 file mandiri)
├── tokens.css       # token --lk-*: warna, font, spacing, radius, shadow, layout
└── assets/
    ├── logo/        # logo-dark.png, logo-light.png, logo-sm.png, favicon.ico
    ├── icons/       # font boxicons & tabler + svg/{solar,iconamoon}/*.svg
    └── images/      # seluruh gambar sumber template (129 file)
```

- **Lihat tampilan & markup**: buka `design.html` di browser (tanpa server/internet). Klik item sidebar untuk pindah halaman; tombol bulan di topbar mengganti mode terang/gelap.
- **Ambil token**: `<link rel="stylesheet" href="tokens.css">` lalu pakai `var(--lk-*)`. Untuk mode gelap set `<html data-bs-theme="dark">`.
- **Ambil komponen**: salin markup dari katalog; kelas mengikuti Bootstrap 5.3.3 + kelas tambahan Larkon (`btn-soft-*`, `card`, `avatar`, `highlight`, dll).
- `design.html` berdiri sendiri: CSS, JS, font, ikon, dan gambar sudah di-inline. `tokens.css` dan `assets/` adalah salinan terpisah untuk dipakai di proyek.

## Sumber & Versi

- Bootstrap **5.3.3**, CSS diambil dari `Larkon/public/source/scss` (dikompilasi saat build).
- **Inter** untuk teks, navigasi, dan angka. **Hanken Grotesk** untuk judul. Kedua font tertanam di `design.html` agar katalog bisa dibuka offline. Jika hanya menyalin `tokens.css`, muat kedua font secara terpisah di proyek baru.
- Mode gelap memakai atribut `data-bs-theme="dark"` pada `<html>` (bukan `data-theme`).
- Cakupan katalog: 22 komponen UI, 11 halaman form, 2 tabel, 2 ikon, plus Overview. Halaman aplikasi (dashboard, app-*, auth-*, charts-*, maps-*, pages-*) **tidak** termasuk.

## Token (`tokens.css`)

### Warna

| Kelompok | Token | Nilai |
|---|---|---|
| Primary | `--lk-primary` / `--lk-primary-rgb` | `#ff6c2f` / `255, 108, 47` |
| Secondary | `--lk-secondary` | `#5d7186` |
| Success / Info / Warning / Danger | `--lk-success` / `--lk-info` / `--lk-warning` / `--lk-danger` | `#22c55e` / `#4ecac2` / `#f9b931` / `#ef5f5f` |
| Light / Dark | `--lk-light` / `--lk-dark` | `#eef2f7` / `#323a46` |
| Brand palette | `--lk-blue` `--lk-indigo` `--lk-purple` `--lk-pink` `--lk-red` `--lk-orange` `--lk-yellow` `--lk-green` `--lk-teal` `--lk-cyan` | lihat `tokens.css` |
| Grayscale | `--lk-gray-100` … `--lk-gray-900` | `#f8f9fa` … `#323a46` |
| Surface terang | `--lk-body-bg` / `--lk-body-color` / `--lk-border-color` / `--lk-heading-color` | `#f9f7f7` / `#5d7186` / `#eaedf1` / `#313b5e` |
| Surface gelap | `--lk-body-bg` / `--lk-body-color` / `--lk-border-color` | `#22282e` / `#aab8c5` / `#2f3944` |
| Link | `--lk-link-color` / `--lk-link-hover-color` | `#8486a7` / `#d95c28` (gelap: `#ffa782` / `#ffb495`) |
| Navigasi | `--lk-nav-bg` / `--lk-nav-item-color` / `--lk-nav-item-hover-color` | `#262d34` / `#9097a7` / `#ffffff` |
| Topbar | `--lk-topbar-bg` / `--lk-topbar-item-color` | `#f9f7f7` / `#707793` (gelap: `#22282e` / `#dee2e6`) |

Kapan pakai: `primary` untuk satu aksi utama per area; `success/info/warning/danger` hanya untuk status; `secondary` untuk aksi netral dan teks pendukung; warna `*-subtle` (contoh `bg-primary-subtle text-primary`) untuk badge/alert lembut. Jangan pakai warna brand mentah (`--lk-blue` dsb.) untuk tombol utama — pakai token semantic.

### Tipografi

| Peran | Token | Nilai |
|---|---|---|
| Font body/UI | `--lk-font-body` | `"Inter", sans-serif` |
| Font heading | `--lk-font-display` | `"Hanken Grotesk", sans-serif` |
| Mono | `--lk-font-mono` | stack monospace |
| Ukuran dasar | `--lk-font-size-base` | `0.875rem` (14px) |
| Kecil / besar / xs | `--lk-font-size-sm` / `-lg` / `-xs` | `0.7875rem` / `1rem` / `0.75rem` |
| Heading h1..h6 | `--lk-font-size-h1`…`h6` | `2.25` / `1.875` / `1.5` / `1.125` / `0.9375` / `0.75` rem |
| Display 1..6 | `--lk-font-size-display1`…`6` | `5` / `4.5` / `4` / `3.5` / `3` / `2.5` rem (weight 300) |
| Weight | `--lk-font-weight-light` … `-bold` | `300` `400` `500` `600` `700` |
| Line-height | `--lk-line-height-base` / `-heading` | `1.5` / `1.1` |

Gunakan Hanken Grotesk dengan bobot 600 untuk heading standar. Pertahankan ukuran teks minimal `0.75rem` dan gunakan dua keluarga font di atas untuk antarmuka.

| Elemen | Token ukuran | Ukuran | Bobot |
|---|---|---|---|
| Judul halaman | `--lk-font-size-h3` | 24px | 700 |
| Judul kartu | `--lk-font-size-lg` | 16px | 600 |
| Sidebar | `--lk-nav-item-font-size` | 14px | 500 |
| Kepala tabel | `--lk-font-size-table-header` | 13px | 600 |
| Isi tabel | `--lk-font-size-base` | 14px | 400 |
| Nominal transaksi | `--lk-font-size-base` | 14px | 500 |
| Saldo akhir | `--lk-font-size-balance` | 28px | 700 |

Lihat contoh **Transaksi kas** di [Overview](design.html#page-overview). Kelas `.amount` pada sel nominal dan `.balance` pada saldo memakai `font-variant-numeric: tabular-nums` agar setiap digit sama lebar. Ratakan nominal ke kanan dan gunakan `white-space: nowrap` agar simbol mata uang dan angka tetap satu baris.

### Spacing, Radius, Shadow

- Spacing basis `1.5rem` (24px): `--lk-space-0..5` = `0`, `6px`, `12px`, `24px`, `36px`, `72px`. Gunakan skala ini untuk padding/margin/gap; campur dengan utilitas Bootstrap (`p-3`, `g-3`, `mb-2`).
- Radius: `--lk-radius-sm` `8px`, `--lk-radius` `12px`, `--lk-radius-lg` `16px`, `--lk-radius-xl` `20px`, `--lk-radius-xxl` `32px`, `--lk-radius-pill` `50rem`. Card/panel = `--lk-radius` (`.card`); input/tombol kecil = `sm`; badge/pill = `pill`.
- Shadow: `--lk-shadow-sm`, `--lk-shadow` (card default), `--lk-shadow-lg` (dropdown/modal/popover). Jangan bikin shadow manual di luar tiga level ini.

### Layout

`--lk-nav-width: 280px`, `--lk-nav-width-sm: 75px`, `--lk-topbar-height: 100px`, `--lk-footer-height: 60px`, `--lk-logo-height: 24px`, `--lk-logo-height-sm: 26px`, `--lk-nav-item-font-size: 14px`, `--lk-nav-item-icon-size: 22px`, padding item `25px`/`10px`, breakpoint `1140px` (di ≤1040px sidebar default tersembunyi).

## Shell & Layout

```html
<html lang="id" data-bs-theme="light" data-menu-color="dark" data-menu-size="default" data-topbar-color="light">
<body>
  <div class="wrapper">
    <header class="topbar">...</header>
    <div class="main-nav">...</div>
    <div class="page-content">
      <div class="container">...</div>
      <footer class="footer">...</footer>
    </div>
  </div>
</body>
```

Atribut konfigurasi di `<html>` (dibaca `config.js`):

| Atribut | Nilai | Efek |
|---|---|---|
| `data-bs-theme` | `light` \| `dark` | Tema terang/gelap (token + Bootstrap dark mode) |
| `data-menu-color` | `dark` \| `light` \| `brand` | Warna latar sidebar |
| `data-menu-size` | `default` \| `sm-hover-active` \| `sm-hover` \| `condensed` \| `full` \| `hidden` | Lebar/perilaku sidebar |
| `data-topbar-color` | `light` \| `dark` | Warna topbar |

Aturan kapan pakai: satu halaman = satu `.wrapper`, satu `.main-nav`, satu `.topbar`, satu `.page-content`. Konten utama selalu di dalam `.page-content > .container`. Tombol `#light-dark-mode` di topbar memanggil `layout.js` untuk ganti tema; `config.js` wajib dimuat di `<head>` sebelum body.

Urutan script di proyek baru (sama seperti template asli):
1. `<script src="js/config.js"></script>` di `<head>`.
2. `css/vendor.min.css`, `css/icons.min.css`, `css/app.min.css` (atau bundle `design.html` untuk referensi).
3. Di akhir body: `js/vendor.js` → `js/app.js` (berisi `app.js` + `layout.js`) → script khusus halaman.
4. Bootstrap 5.3.3 ada di `vendor.js`. Plugin lain yang tersedia di vendor: SimpleBar, Prism, Clipboard, Dropzone, Flatpickr, Choices, Quill, noUiSlider, Inputmask, vanilla-wizard, Grid.js, Swiper, SweetAlert2, Toastify, Dragula, Masonry.

## Katalog Komponen — Kapan & Bagaimana

Buka tautan untuk melihat contoh visual + kode salin. Semua kelas mengikuti Bootstrap 5.3.3; tambahan Larkon memakai prefix kelas yang sama.

### Komponen UI

| Komponen | Kapan dipakai | Kelas / atribut kunci | Katalog |
|---|---|---|---|
| Accordion | Grup konten yang bisa dilipat (FAQ, detail) | `.accordion`, `.accordion-item`, `.accordion-button`, `.accordion-collapse` | [design.html#page-ui-accordion](design.html#page-ui-accordion) |
| Alerts | Pesan status di dalam halaman (sukses/error/info) | `.alert`, `.alert-{semantic}`, `.alert-dismissible`, `.alert-link` | [design.html#page-ui-alerts](design.html#page-ui-alerts) |
| Avatars | Foto/inisial user, grup avatar, status | `.avatar`, `.avatar-sm/lg/xl/xxl`, `.rounded-circle`, `.avatar-title`, `.avatar-group` | [design.html#page-ui-avatar](design.html#page-ui-avatar) |
| Badge | Label status/angka kecil yang menempel pada item | `.badge`, `.bg-{semantic}`, `.bg-{semantic}-subtle`, `.rounded-pill` | [design.html#page-ui-badge](design.html#page-ui-badge) |
| Breadcrumb | Jejak navigasi hierarki di atas judul halaman | `.breadcrumb`, `.breadcrumb-item`, `.active` | [design.html#page-ui-breadcrumb](design.html#page-ui-breadcrumb) |
| Buttons | Aksi: primary untuk aksi utama, outline/soft untuk sekunder | `.btn`, `.btn-{semantic}`, `.btn-outline-{semantic}`, `.btn-soft-{semantic}`, `.btn-sm/lg`, `.btn-icon` | [design.html#page-ui-buttons](design.html#page-ui-buttons) |
| Cards | Wadah konten utama (judul + isi + aksi) | `.card`, `.card-body`, `.card-header`, `.card-footer`, `.card-title`, `.card-img-top` | [design.html#page-ui-card](design.html#page-ui-card) |
| Carousel | Slide banner/galeri; butuh `data-bs-ride="carousel"` agar auto | `.carousel`, `.carousel-inner`, `.carousel-item`, `.carousel-indicators`, `.carousel-control-prev/next` | [design.html#page-ui-carousel](design.html#page-ui-carousel) |
| Collapse | Buka/tutup satu area tanpa accordion | `.collapse`, `.collapsing`, `.show`, `data-bs-toggle="collapse"`, `data-bs-target` | [design.html#page-ui-collapse](design.html#page-ui-collapse) |
| Dropdown | Menu aksi kontekstual di tombol | `.dropdown`, `.dropdown-toggle`, `.dropdown-menu`, `.dropdown-item`, `data-bs-toggle="dropdown"` | [design.html#page-ui-dropdown](design.html#page-ui-dropdown) |
| List Group | Daftar item/tautan/menu samping | `.list-group`, `.list-group-item`, `.list-group-item-action`, `.list-group-flush`, `.list-group-horizontal` | [design.html#page-ui-list-group](design.html#page-ui-list-group) |
| Modal | Dialog blocking untuk konfirmasi/form penting | `.modal`, `.modal-dialog`, `.modal-content`, `.modal-header/body/footer`, `data-bs-toggle="modal"`, `data-bs-target` | [design.html#page-ui-modal](design.html#page-ui-modal) |
| Offcanvas | Panel samping (filter, menu, detail) | `.offcanvas`, `.offcanvas-start/end`, `.offcanvas-header/body`, `data-bs-toggle="offcanvas"` | [design.html#page-ui-offcanvas](design.html#page-ui-offcanvas) |
| Pagination | Navigasi halaman daftar panjang | `.pagination`, `.page-item`, `.page-link`, `.active`, `.disabled` | [design.html#page-ui-pagination](design.html#page-ui-pagination) |
| Placeholders | Skeleton loading saat data dimuat | `.placeholder`, `.placeholder-glow`, `.placeholder-wave`, `.placeholder-xl` | [design.html#page-ui-placeholders](design.html#page-ui-placeholders) |
| Popovers | Info tambahan saat klik (bukan hover) | `data-bs-toggle="popover"`, `data-bs-title`, `data-bs-content`, `data-bs-trigger` | [design.html#page-ui-popovers](design.html#page-ui-popovers) |
| Progress | Indikator kemajuan tugas | `.progress`, `.progress-bar`, `.progress-bar-striped`, `.progress-bar-animated`, `role="progressbar"` | [design.html#page-ui-progress](design.html#page-ui-progress) |
| Scrollspy | Highlight menu navigasi mengikuti posisi scroll | `data-bs-spy="scroll"`, `data-bs-target`, `.scrollspy-example` | [design.html#page-ui-scrollspy](design.html#page-ui-scrollspy) |
| Spinners | Indikator loading kecil di dalam tombol/kartu | `.spinner-border`, `.spinner-grow`, `.spinner-border-sm` | [design.html#page-ui-spinners](design.html#page-ui-spinners) |
| Nav Tabs | Konten bergantian dalam satu area | `.nav`, `.nav-tabs`, `.nav-pills`, `.nav-link`, `.tab-content`, `.tab-pane`, `data-bs-toggle="tab"` | [design.html#page-ui-tabs](design.html#page-ui-tabs) |
| Toasts | Notifikasi ringan non-blocking setelah aksi | `.toast`, `.toast-container`, `.toast-header`, `.toast-body`, `data-bs-dismiss="toast"` + `new bootstrap.Toast(el).show()` | [design.html#page-ui-toasts](design.html#page-ui-toasts) |
| Tooltips | Info singkat saat hover/focus ikon/tombol | `data-bs-toggle="tooltip"`, `data-bs-title`, `data-bs-placement` | [design.html#page-ui-tooltips](design.html#page-ui-tooltips) |

### Form

| Komponen | Kapan dipakai | Kelas / atribut kunci | Katalog |
|---|---|---|---|
| Form Basic | Input teks, select, textarea, layout form standar | `.form-label`, `.form-control`, `.form-select`, `.form-text`, `.input-group`, `.form-floating` | [design.html#page-forms-basic](design.html#page-forms-basic) |
| Checkbox & Radio | Pilihan banyak (checkbox) / tunggal (radio), switch | `.form-check`, `.form-check-input`, `.form-check-label`, `.form-switch`, `.form-check-inline` | [design.html#page-forms-checkbox-radio](design.html#page-forms-checkbox-radio) |
| Form Select (Choices) | Select dengan pencarian, multi-tag, grup | `data-choices`, `data-choices-search-true`, `data-choices-multiple-remove` (Choices.js) | [design.html#page-forms-choices](design.html#page-forms-choices) |
| Clipboard | Tombol "Copy" untuk kode/teks | `.highlight`, `.btn-copy-clipboard`, `data-clipboard-action` (Clipboard.js) | [design.html#page-forms-clipboard](design.html#page-forms-clipboard) |
| Editors | Rich text editor (Quill) | kontainer `#snow-editor` / `#bubble-editor` (Quill) | [design.html#page-forms-editors](design.html#page-forms-editors) |
| File Uploads | Upload drag & drop dengan preview | `.dropzone`, kontainer preview Dropzone | [design.html#page-forms-fileuploads](design.html#page-forms-fileuploads) |
| Flatpicker | Input tanggal/jam | input dengan id + `flatpickr()` (Flatpickr) | [design.html#page-forms-flatepicker](design.html#page-forms-flatepicker) |
| Input Mask | Format terstruktur (telepon, tanggal, angka) | `data-toggle="input-mask"`, `data-mask-format` (Inputmask) | [design.html#page-forms-input-mask](design.html#page-forms-input-mask) |
| Range Slider | Pilih nilai/rentang dengan slider | elemen `#rangeslider_*`, kelas `.noUi-*` (noUiSlider) | [design.html#page-forms-range-slider](design.html#page-forms-range-slider) |
| Form Validation | Cek input sebelum submit | `.needs-validation`, `required`, `.invalid-feedback`, `.was-validated` | [design.html#page-forms-validation](design.html#page-forms-validation) |
| Wizard | Form multi-langkah | `#horizontalwizard` / `#verticalwizard`, `.wizard` (vanilla-wizard) | [design.html#page-forms-wizard](design.html#page-forms-wizard) |

### Tabel

| Komponen | Kapan dipakai | Kelas / atribut kunci | Katalog |
|---|---|---|---|
| Basic Tables | Tabel data statis, ringkas, responsif | `.table`, `.table-responsive`, `.table-striped`, `.table-hover`, `.table-bordered`, `.table-sm`, `.align-middle` | [design.html#page-tables-basic](design.html#page-tables-basic) |
| Grid.js Table | Tabel data dinamis: sort, search, pagination | `#table-gridjs` + Grid.js + tema `mermaid` | [design.html#page-tables-gridjs](design.html#page-tables-gridjs) |

### Ikon

| Sumber | Cara pakai | Catatan | Katalog |
|---|---|---|---|
| Boxicons | `<i class="bx bx-nama-ikon"></i>` (96 pemakaian di katalog) | Font `assets/icons/boxicons.woff2` + CSS `@font-face` (sudah ada di `design.html`; ambil dari `Larkon/public/source/scss/icons/_boxicons.scss`) | [design.html#page-icons-boxicons](design.html#page-icons-boxicons) |
| Solar / Iconamoon | Di Larkon asli `<iconify-icon icon="solar:..."></iconify-icon>`; di katalog di-inline sebagai `<svg>` | File SVG per ikon ada di `assets/icons/svg/{solar,iconamoon}/`; tanpa dependensi eksternal/offline | [design.html#page-icons-solar](design.html#page-icons-solar) |
| Tabler Icons | `<i class="ti ti-nama"></i>` | Font & CSS ada di sumber Larkon (`assets/icons/tabler-icons.woff2`, `scss/icons/_tabler-icons.scss`); tidak dipakai halaman katalog | — |

Aturan: satu jenis ikon per area (jangan campur boxicons & solar dalam satu toolbar); ukuran ikon mengikuti `font-size` (`fs-16`, `fs-24`, `fs-36`) dengan `align-middle`; ikon dekoratif tanpa teks wajib beri `aria-label`/`aria-hidden`.

## Aturan Cepat (Do / Don't)

- **Do**: satu tombol `btn-primary` per area aksi; gunakan `btn-outline-*`/`btn-soft-*` untuk aksi sekunder; bungkus tabel lebar dengan `.table-responsive`; beri `label` pada setiap input dan `aria-label` pada tombol ikon; pakai token `--lk-*` (bukan hex mentah) untuk warna yang konsisten dengan tema gelap.
- **Do**: ganti tema lewat `data-bs-theme` di `<html>`; jangan menimpa warna background teks per elemen untuk mode gelap.
- **Don't**: memakai lebih dari satu `.main-nav`/`.topbar`; memakai ukuran font di luar skala; membuat radius/shadow baru di luar token; memakai warna semantic untuk dekorasi (hijau selalu = sukses, merah = bahaya).
- **Don't**: menyalin `vendor.js` + script halaman ke halaman yang tidak memakai pluginnya (katalog menjalankan script per halaman saat dibuka).

## Batas Cakupan

Tidak termasuk dalam paket: dashboard/app-*, auth-*, charts-*, maps-*, widgets, pages-* (404, pricing, timeline, profile, dll.). Untuk halaman tersebut, salin polanya dari `Larkon/app/Views` dan kompilasi asetnya dari sumber (`Larkon/public/source`, `gulpfile.js`).
