# Design System — Hostlive (Larkon)

Sumber otoritatif: `design-assets/` (Larkon / Bootstrap 5.3.3). Runtime: `public/design-assets/tokens.css`, `public/design-assets/larkon.css`, `public/design-assets/app.css`, dan `public/design-assets/assets/`.

## Token

- **Primary:** `--lk-primary: #ff6c2f` (oranye aksen brand), secondary `#5d7186`. Untuk teks/tombol/tautan yang harus lolos AA dipakai turunan aksesibel `--lk-primary-accessible: #b23a0d` (terang) dan `#ffa782` (gelap) lewat override `--bs-primary`/`--bs-link-*` di `public/design-assets/app.css`.
- **Semantic:** success `#22c55e`, info `#4ecac2`, warning `#f9b931`, danger `#ef5f5f`.
- **Surface terang:** body background `#f9f7f7`, body text `#5d7186`, heading `#313b5e`, border `#eaedf1`, card `#ffffff`.
- **Surface gelap:** body background `#22282e`, body text `#aab8c5`, border `#2f3944`, card `#282f36`. Tema diganti lewat `<html data-bs-theme="dark">`.
- **Font:** body/UI `Inter`, heading `Hanken Grotesk` (keduanya via `next/font/google`). Ukuran dasar 14px.
- **Radius:** card/panel `12px` (`--lk-radius`), input/tombol kecil `8px` (`--lk-radius-sm`), badge `50rem` (`--lk-radius-pill`).
- **Shadow:** hanya `--lk-shadow-sm`, `--lk-shadow`, `--lk-shadow-lg`.
- **Spacing:** skala `--lk-space-0..5` (0, 6px, 12px, 24px, 36px, 72px) + utilitas Bootstrap.

## Shell dan navigasi

- Admin: `.wrapper` > `header.topbar` (100px) + `aside.main-nav` (280px gelap, condensed 75px) + `.page-content > .container-fluid` + `.footer`.
- Host: kerangka yang sama; di ≤1140px sidebar menjadi drawer dan navigasi utama memakai bottom nav (Beranda, Riwayat Live, Performa Saya, Profil Saya) dengan target sentuh ≥44px.
- Ikon: Boxicons dari `public/design-assets/assets/icons/boxicons.woff2`; dipetakan di `src/components/shared/icons.tsx`.
- Logo: `design-assets/assets/logo/logo-sm.png` + wordmark Hostlive di `src/components/shared/BrandMark.tsx`.

## Komponen

- Gunakan kelas Bootstrap 5.3.3 + Larkon: `.card`, `.btn`/`.btn-primary`/`.btn-soft-*`, `.badge` + `bg-*-subtle`, `.form-control`, `.form-select`, `.form-label`, `.form-text`, `.table`, `.table-responsive-wrap`, `.nav-tabs`, `.alert`, `.modal`, `.progress`, `.avatar`.
- Satu aksi utama (`btn-primary`) per area; aksi sekunder memakai `btn-light`/`btn-soft-*`; status memakai badge semantik + teks, bukan warna saja.
- Modal/drawer memakai komponen `Modal` di `src/components/shared/ui.tsx` dengan focus trap, Escape, restore focus, dan backdrop.
- Chart SVG memakai variabel token (`var(--lk-primary)`, `var(--lk-border-color)`, `var(--lk-body-color)`) agar mengikuti tema.
- Print laporan: kelas `.print-hidden` menyembunyikan navigasi/aksi; kartu tidak terpotong.

## Aksesibilitas

Target WCAG 2.2 AA: fokus keyboard terlihat (`:focus-visible`), label eksplisit, tombol ikon ber-`aria-label`, status memakai teks, `prefers-reduced-motion` dihormati. Kontras teks/tombol diperiksa sebelum rilis; jangan memakai oranye untuk teks kecil di atas putih tanpa pengujian kontras.

## Aturan

- Jangan menambah palet/shadow/radius baru di luar token Larkon.
- Jangan mencampur ikon dari library lain.
- Jangan memakai gambar produk/seller template sebagai data operasional; gunakan aset hanya untuk logo, ikon, avatar fallback, atau ilustrasi empty state yang relevan.
