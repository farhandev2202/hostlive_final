# Hostlive — Halaman Keuangan

*Pantau saldo bank, hasil usaha bulan ini, komisi yang belum cair, dan nilai aset kedua studio.*

**Periode contoh** — Desember 2026 · Semua studio · Rupiah  
**Sumber** — `Laporan keuangan bulanan Desember 2026.xlsx`, lembar `Desember`  
**Pengguna** — Admin Hostlive  
**Revisi 24 Desember 2026** — Spesifikasi pergantian bulan dan tutup buku lintas modul.  
**Revisi 29 Desember 2026** — Logika keuangan terbaru menggantikan rumus contoh lama di bawah:
- **Komisi cair bulanan** = penghasilan akhir order `paid` dengan tanggal settlement TikTok di bulan itu, mencakup LIVE, Video, dan Showcase, termasuk order dari bulan sebelumnya. Rincian per studio menurut jenis konten.
- **Komisi pending** = estimasi/potensi order `pending` per studio dan jenis konten, dikelompokkan menurut bulan order dan umur; bukan aset.
- **Laba bulanan** = komisi cair − biaya penarikan yang diterima − operasional dibayar. Pokok penarikan, pembelian aset, dan prive bukan beban.
- **Kas bank** = saldo awal + pencairan diterima net − operasional dibayar ± mutasi bank lain.
- **Aset** = kas bank + saldo TikTok tersedia + dana sedang ditransfer + aset tetap + sampel milik Hostlive. Estimasi total menambahkan komisi pending.
- **Saldo awal TikTok** dikunci sekali per studio; order pending lama tetap terbawa sesuai bulan ordernya.
- **Revisi 30 Desember 2026 — perombakan halaman Keuangan**: lima tab baru: **Laba Rugi** (A. Pendapatan komisi cair per studio, B. Komisi pending per studio sebagai info, C. Biaya Operasional per kategori, Total Laba Bersih), **Pencairan** (dengan bukti screenshot), **Operasional** (pengeluaran dan mutasi bank lain), **Aset** (tetap), dan **Buku Kas** (saldo awal, mutasi, saldo berjalan per rekening/gabungan). Rekonsiliasi Bank belum disertakan. Data transaksi keuangan lama dibersihkan dan seluruh aturan penutupan berbasis Ringkasan/Neraca lama tidak berlaku.

**Panduan cepat** — [Pergantian bulan](#5-pergantian-bulan-dan-tutup-buku) · [Finalisasi](#6-prosedur-finalisasi-untuk-admin) · [Pesanan lama](#7-pesanan-lama-yang-berubah-setelah-tutup-buku) · [Koreksi periode final](#8-membuka-kembali-bulan-yang-salah)

## 1. Ringkasan bulanan

Buka tab **Ringkasan** secara otomatis. Tampilkan pemilih bulan dan tahun, status periode, kelengkapan data, tombol **Tutup Buku** dan **Cetak / PDF**. Gunakan satu periode yang sama di seluruh tab. Tampilkan tanggal pembaruan terakhir agar admin tahu sampai kapan data telah tercatat.

Di laptop, tempatkan Kas Bank dan Laba Bulan Ini di kiri, Komisi Belum Cair dan Total Aset di kanan. Di ponsel, susun keempat bagian secara vertikal. Ratakan nominal ke kanan dan tampilkan rupiah penuh. Klik baris untuk melihat rincian tanpa kehilangan periode yang dipilih.

### 1.1 Kas Bank

| Keterangan | Desember 2026 |
|---|---:|
| Saldo awal bank | Rp750.000 |
| Komisi cair Elektronik | Rp2.311.133 |
| Komisi cair Furniture | Rp133.233 |
| **Total komisi cair** | **Rp2.444.366** |
| Total operasional dibayar | (Rp2.100.000) |
| **Saldo bank akhir** | **Rp1.094.366** |

**Saldo bank akhir = saldo awal + total komisi masuk rekening − operasional dibayar.**

Rumus contoh mengasumsikan tidak ada mutasi bank lain. Bila ada setoran modal, pembelian peralatan, penarikan pribadi atau mutasi lain, tampilkan baris tambahan sesuai arah uang. Transfer antar rekening usaha tidak mengubah saldo bank gabungan.

### 1.2 Laba Bulan Ini

| Keterangan | Desember 2026 |
|---|---:|
| Total komisi cair | Rp2.444.366 |
| Total operasional dibayar | (Rp2.100.000) |
| **Laba bulan ini · basis kas** | **Rp344.366** |

**Laba bulan ini = total komisi masuk rekening − operasional dibayar.**

Gunakan rumus sederhana dari Excel untuk ringkasan kas. Saldo awal tidak menambah laba. Bila hasil negatif, ubah judul menjadi **Rugi bulan ini** dan tampilkan nilai negatif. Tampilkan keterangan “Basis kas” agar admin dapat membedakan angka ini dari laba rugi berdasarkan tanggal penyelesaian komisi TikTok.

### 1.3 Komisi Belum Cair

| Studio | Desember 2026 |
|---|---:|
| Elektronik | Rp5.600.033 |
| Furniture | Rp6.556.633 |
| **Total belum cair** | **Rp12.156.666** |

**Total belum cair = komisi belum cair Elektronik + Furniture.**

Tampilkan saldo yang masih belum diterima pada akhir periode, termasuk sisa bulan sebelumnya. Di rincian, pisahkan estimasi komisi pesanan yang masih diproses, saldo yang sudah tersedia di TikTok, dan penarikan yang sedang ditransfer. Setiap nominal hanya boleh berada di satu kelompok. Excel contoh hanya menyajikan total per studio.

### 1.4 Total Aset

Tampilkan dua nilai utama berdampingan dengan penjelasan singkat. Pada layar kecil, tampilkan keduanya berurutan.

| Aset tanpa komisi belum cair | Estimasi aset termasuk komisi belum cair |
|---:|---:|
| **Rp78.094.366** | **Rp90.251.032** |

Selisih **Rp12.156.666** berasal dari komisi yang belum diterima. Nilai estimasi dapat berubah jika terjadi pembatalan, refund atau penyesuaian komisi.

| Komponen | Desember 2026 |
|---|---:|
| Saldo bank akhir | Rp1.094.366 |
| Aset tetap | Rp65.000.000 |
| Sampel milik Hostlive yang disewakan | Rp12.000.000 |
| **Aset tanpa komisi belum cair** | **Rp78.094.366** |
| Tambahan potensi komisi belum cair | Rp12.156.666 |
| **Estimasi aset termasuk komisi belum cair** | **Rp90.251.032** |

- **Aset tanpa komisi belum cair** = saldo bank akhir + nilai buku aset tetap + nilai sampel yang belum masuk aset tetap.
- **Estimasi aset termasuk komisi belum cair** = aset tanpa komisi belum cair + total komisi belum cair.

Kedua angka menggambarkan aset sebelum dikurangi kewajiban. Untuk melihat uang yang tersedia di rekening, gunakan Saldo Bank Akhir. Nilai sampel adalah nilai barang milik Hostlive. Pendapatan sewanya dicatat terpisah.

## 2. Navigasi halaman

| Tab horizontal | Yang ditampilkan | Tindakan admin |
|---|---|---|
| **Ringkasan** | Empat bagian di atas dan kedua nilai aset | Pilih periode, buka rincian, cetak atau simpan PDF |
| **Komisi** | Studio, ID pesanan, SKU, status, estimasi, penghasilan akhir dan tanggal penyelesaian | Filter studio dan status, periksa hasil impor |
| **Pencairan** | Studio, rekening tujuan, referensi, nominal bruto, biaya, nilai diterima, tanggal dan status | Catat pengajuan, konfirmasi diterima atau tandai gagal |
| **Operasional** | Tanggal, kategori, studio atau biaya bersama, rekening, nominal dan catatan | Catat pembayaran, koreksi dengan alasan |
| **Aset** | Peralatan dan sampel, kepemilikan, nilai buku, status sewa dan keterkaitan dengan inventaris | Buka inventaris, lengkapi nilai dan periksa duplikasi |

Filter studio tersedia pada rincian yang punya identitas studio. Saldo rekening bersama dan aset gabungan tetap ditampilkan untuk seluruh usaha kecuali ada data pemisahan yang dapat diverifikasi.

## 3. Sumber data dan otomatisasi

| Data | Cara pengisian | Aturan |
|---|---|---|
| Saldo awal bank | Manual sekali per rekening, lalu otomatis | Ambil saldo akhir bulan sebelumnya. Minta konfirmasi bila belum tersedia. |
| Komisi cair | Pencairan berstatus diterima | Kelompokkan per studio menurut tanggal dana masuk bank dalam WIB. Gunakan nilai bersih yang benar-benar diterima. |
| Operasional | Transaksi yang telah dibayar | Jumlahkan pembayaran bulan terpilih satu kali. Pisahkan biaya bersama agar tidak dihitung di kedua studio. |
| Komisi belum cair | Impor TikTok dan histori pencairan | Cocokkan status pesanan, saldo awal TikTok dan pencairan. Tandai estimasi bila histori belum lengkap. |
| Aset tetap | Inventaris pada akhir periode | Gunakan nilai buku setelah penyusutan yang berlaku. Keluarkan aset yang sudah dilepas. |
| Sampel disewakan | Inventaris sampel | Hanya barang milik Hostlive yang belum tercakup dalam aset tetap. Kecualikan pinjaman dan barang sewaan dari supplier. |
| Laba dan dua nilai aset | Perhitungan otomatis | Hitung dari komponen di atas tanpa input nominal kedua kali. |

### Pencegahan hitung ganda

1. Saat TikTok menandai komisi sudah dibayar, perbarui saldo TikTok. Tambah saldo bank hanya setelah dana diterima di rekening.
2. Saat penarikan diajukan, pindahkan nilai dari saldo tersedia ke transfer berjalan. Jika gagal, kembalikan ke saldo tersedia. Jangan menambahkan uang ke bank pada kedua kejadian tersebut.
3. Saat transfer diterima, kurangi transfer berjalan sebesar nilai bruto dan tambah bank sebesar nilai bersih. Jika basis kas sudah memakai penerimaan bersih, jangan kurangi biaya penarikan lagi.
4. Impor ulang pesanan yang sama memperbarui data menurut ID pesanan dan SKU. Referensi pencairan yang sama tidak boleh menghasilkan penerimaan kedua.
5. Jika sampel terhubung ke aset tetap, hitung sekali lewat aset tetap. Bila nilai barang belum diketahui, tampilkan **Data aset belum lengkap** dan tahan kedua total sampai dilengkapi.

## 4. Alur kerja admin

1. **Awal penggunaan** — konfirmasi saldo awal rekening, saldo TikTok dan nilai inventaris.
2. **Saat impor Excel** — periksa perubahan komisi per studio. Nilai yang sumber studionya belum jelas masuk antrean tinjauan.
3. **Saat uang masuk atau keluar** — konfirmasi penerimaan pencairan atau catat pembayaran operasional.
4. **Akhir bulan** — cocokkan saldo bank dengan mutasi rekening, periksa saldo TikTok dan inventaris, lalu buka **Tutup Buku** untuk memeriksa dan mengunci laporan. Bila ada selisih, tampilkan nominal dan tautan ke rincian.

## 5. Pergantian bulan dan tutup buku

**Bulan baru berjalan otomatis. Admin melakukan finalisasi untuk mengunci bulan lama.** Pada 1 Januari 2027 pukul 00.00 WIB, host sudah bisa mulai live dan Risa bisa mencatat transaksi Januari meski Desember masih diperiksa. Memilih bulan di filter hanya mengubah tampilan.

| Status periode | Yang dapat dilakukan admin |
|---|---|
| Berjalan | Catat transaksi dan periksa laporan bulan aktif. |
| Menunggu finalisasi | Periksa bulan yang sudah berakhir. Perbaiki selisih sebelum mengunci. |
| Final | Lihat, cetak dan ekspor versi yang dikunci. Koreksi historis memerlukan pembukaan kembali. |
| Dibuka kembali | Koreksi dengan alasan, periksa dampak ke bulan berikutnya, lalu finalisasi ulang sebagai versi baru. |

Selama Desember belum final, tampilkan **Saldo awal Januari sementara** beserta tautan **Periksa Desember**. Setiap perubahan saldo akhir Desember memperbarui saldo awal Januari. Hitung ulang saldo berjalan dari nilai awal yang baru dan transaksi Januari yang sudah ada. Jangan menghapus transaksi Januari atau mencatat saldo awal sebagai pemasukan.

### 5.1 Apa yang dikunci, diteruskan dan mulai dari nol?

| Kelompok | Yang tetap tersimpan di Desember | Yang berlaku di Januari |
|---|---|---|
| Sesi dan performa | Waktu aktual, host utama dan backup, viewers, closing, GMV, durasi, peringkat dan pencapaian target | Hitungan bulan baru mulai nol. Riwayat lama tetap bisa dilihat. |
| Target | Target dan pencapaian final setiap host | Salin nominal target sebagai usulan yang dapat diedit. Pencapaian mulai 0% jika target tersedia. |
| Kas bank | Saldo awal, mutasi dan saldo akhir tiap rekening | Saldo akhir masing-masing rekening menjadi saldo awal. |
| Hasil bulan berjalan | Penerimaan komisi, pengeluaran dan laba atau rugi basis kas | Ketiganya mulai Rp0. Laba lama tidak ditambahkan lagi ke bank. |
| Komisi dan transfer | Nilai dan status tiap pesanan atau penarikan saat penutupan | Lanjutkan pemantauan sisa komisi dan transfer dengan identitas yang sama. |
| Kewajiban | Sisa utang, cicilan dan gaji terutang bila dicatat | Teruskan sisa yang belum dibayar. Pembayaran berikutnya mengurangi saldo terutang. |
| Inventaris | Nilai buku, penyusutan, kepemilikan dan status sampel pada akhir periode | Pertahankan barang yang masih ada. Lanjutkan penyusutan dan pemantauan jatuh tempo sesuai aturan. |
| Konfigurasi | Simpan acuan yang dipakai laporan final | Akun, izin, studio, jam operasional, rekening, kategori, supplier, Telegram dan backup tetap dapat digunakan. |

Sistem meneruskan **saldo dan status terbuka** satu kali. Jangan menggandakan pesanan, membuat transaksi bank baru, atau menjumlahkan total aset Desember ke aset Januari. Kedua total aset dihitung kembali dari komponennya.

### 5.2 Contoh pada malam pergantian tahun

Angka Desember mengikuti Excel. Januari merupakan simulasi sebelum ada transaksi, penyusutan atau penyesuaian baru.

| Keterangan | 31 Desember 2026 · final | 1 Januari 2027 · awal |
|---|---:|---:|
| Saldo awal bank | Rp750.000 | **Rp1.094.366** |
| Komisi cair Elektronik | Rp2.311.133 | Rp0 |
| Komisi cair Furniture | Rp133.233 | Rp0 |
| Operasional dibayar | Rp2.100.000 | Rp0 |
| Saldo bank akhir / berjalan | **Rp1.094.366** | **Rp1.094.366** |
| Laba bulan ini · basis kas | Rp344.366 | Rp0 |
| Komisi belum cair Elektronik | Rp5.600.033 | Rp5.600.033 |
| Komisi belum cair Furniture | Rp6.556.633 | Rp6.556.633 |
| Total belum cair | Rp12.156.666 | Rp12.156.666 |
| Aset tetap | Rp65.000.000 | Rp65.000.000 |
| Sampel disewakan | Rp12.000.000 | Rp12.000.000 |
| **Aset tanpa komisi belum cair** | **Rp78.094.366** | **Rp78.094.366** |
| **Estimasi aset termasuk komisi belum cair** | **Rp90.251.032** | **Rp90.251.032** |

Saldo awal Januari sudah mencakup hasil Desember. Menambahkan laba Rp344.366 sekali lagi akan membuat saldo bank terlalu tinggi.

## 6. Prosedur finalisasi untuk admin

Tombol **Tutup Buku** di halaman Keuangan dan **Finalisasi Bulan** di halaman Laporan membuka dialog yang sama. Satu konfirmasi berlaku untuk keseluruhan usaha, kedua studio, performa host, keuangan dan inventaris. Filter studio atau host tidak mempersempit cakupan penutupan.

1. Pilih bulan yang sudah berakhir. Sistem menampilkan tanggal batas, cakupan semua studio dan status periode sebelumnya. Tutup periode secara berurutan agar saldo awal sudah pasti.
2. Periksa daftar di bawah. Klik **Perbaiki** pada masalah untuk membuka data terkait. Setelah koreksi, perbarui pemeriksaan.
3. Cocokkan pratinjau saldo bank per rekening, laba basis kas, komisi belum cair per studio, kedua nilai aset dan saldo awal bulan berikutnya.
4. Tekan **Finalisasi & Tutup Buku**. Sistem memverifikasi ulang data dan keberhasilan backup, lalu menyimpan salinan tetap laporan, status final, saldo awal terkonfirmasi serta jejak audit dalam satu transaksi. Jika data berubah, tampilkan pratinjau terbaru untuk dikonfirmasi ulang.
5. Tampilkan periode, versi, waktu finalisasi WIB dan admin pelaksana. Sediakan tombol **Lihat laporan final** dan **Buka bulan berikutnya**.

| Pemeriksaan | Kapan boleh lanjut? |
|---|---|
| Sesi live dan backup | Semua sesi selesai, viewers sesi utama terisi dan seluruh sesi utama sudah diverifikasi. |
| Pesanan dan GMV | Konflik pelaksana selesai. Setiap pesanan belum terhubung sudah ditangani atau memiliki pengecualian terdokumentasi yang diizinkan. |
| Bank dan operasional | Saldo per rekening cocok dengan mutasi. Pengeluaran sudah dikonfirmasi dan selisih sudah dijelaskan serta diselesaikan. |
| Komisi dan penarikan | Nominal dan status dapat ditelusuri. Komisi pending dan transfer yang masih berjalan boleh diteruskan tanpa menunggu dana masuk. |
| Inventaris | Nilai aset dan sampel lengkap. Tidak ada barang yang dihitung dua kali. |
| Keamanan dan integritas | Admin berwenang, periode sebelumnya final jika ada, dan backup terverifikasi berhasil. |

Jika ada pemeriksaan wajib yang gagal, tampilkan penyebab dan pertahankan periode tetap terbuka. Jika transaksi finalisasi gagal, tidak ada modul yang boleh terkunci sebagian. Klik ganda tidak boleh menciptakan dua versi atau dua saldo awal.

**Setelah finalisasi**, layar, rincian historis, Excel dan PDF menggunakan versi tersimpan yang sama. Server menolak perubahan langsung pada sesi, target, atribusi, transaksi dan nilai inventaris periode final, termasuk melalui impor operasional. Tanggal finalisasi dicatat terpisah dari tanggal akhir periode. Jika admin menutup Desember pada 3 Januari, aktivitas tanggal 1–3 Januari tetap masuk Januari.

## 7. Pesanan lama yang berubah setelah tutup buku

Simpan dua informasi untuk setiap pesanan lama, yaitu **status saat tutup buku** dan **status terkini**. Tampilkan tanggal pesanan, tanggal perubahan, periode pencatatan, studio, ID pesanan, SKU, nominal sebelum dan sesudah, serta sumber perubahan di rincian **Penyesuaian Bulan Sebelumnya**.

| Kejadian pada Januari | Tindakan sistem |
|---|---|
| Komisi Desember tersedia di TikTok | Pindahkan dari estimasi ke saldo TikTok tersedia. Bank belum bertambah. Catat selisih jika nominal aktual berbeda. |
| Penarikan diproses atau gagal | Pindahkan ke transfer berjalan atau kembalikan ke saldo tersedia. Saldo bank tetap. |
| Dana diterima bank | Tambahkan nilai bersih ke bank dan penerimaan basis kas Januari. Kurangi transfer berjalan sebesar bruto. Jangan menghitung biaya dua kali. |
| Komisi yang belum diterima dibatalkan | Kurangi potensi komisi. Saldo bank dan laba basis kas tetap. |
| Komisi yang pernah diterima ditarik kembali | Catat pemotongan aktual sesuai tanggal dan sumber dana. Jangan mengurangi bank bila pemotongan hanya terjadi di saldo TikTok. |
| GMV pesanan lama turun | Catat selisih dengan referensi periode asal. Tampilkan terpisah dari penjualan baru Januari. |
| Pesanan Desember baru ditemukan atau host salah | Masukkan ke tinjauan admin. Jika laporan final harus dikoreksi, gunakan prosedur pembukaan kembali. |

Impor ulang boleh memperbarui status keuangan terkini dan mencatat selisih di periode terbuka. Jangan menimpa laporan Desember. Perubahan yang sama hanya diproses satu kali. Bila transaksi terlambat diimpor, periksa tanggal kejadian aslinya sebelum menentukan apakah perlu membuka kembali periode.

### Contoh berurutan pada Januari 2027

Pada 5 Januari, Rp3.000.000 dari komisi Desember masuk rekening tanpa biaya. Pada 8 Januari, komisi lain senilai Rp500.000 yang belum diterima dibatalkan. Tidak ada transaksi lain.

| Indikator | 1 Jan · awal | 5 Jan · dana masuk | 8 Jan · pembatalan |
|---|---:|---:|---:|
| Saldo bank | Rp1.094.366 | Rp4.094.366 | Rp4.094.366 |
| Laba Januari · basis kas | Rp0 | Rp3.000.000 | Rp3.000.000 |
| Komisi belum cair | Rp12.156.666 | Rp9.156.666 | Rp8.656.666 |
| Aset tanpa komisi belum cair | Rp78.094.366 | Rp81.094.366 | Rp81.094.366 |
| **Estimasi total aset** | **Rp90.251.032** | **Rp90.251.032** | **Rp89.751.032** |

Pencairan memindahkan nilai ke rekening. Pembatalan mengurangi estimasi aset. Angka pada laporan final Desember tetap sama dalam kedua kejadian.

## 8. Membuka kembali bulan yang salah

Gunakan **Buka Kembali Periode** untuk memperbaiki fakta yang memang salah saat penutupan, misalnya pengeluaran Desember yang terlewat. Pencairan normal bulan Januari cukup dicatat pada Januari.

1. Admin memilih periode, mengisi alasan dan melakukan autentikasi ulang.
2. Sistem menampilkan dampak ke saldo awal periode berikutnya. Jika ada bulan sesudahnya yang sudah final, blokir pembukaan langsung. Buka periode terkait dari yang terbaru ke yang terlama dengan persetujuan admin.
3. Pertahankan versi lama beserta waktu, pelaksana dan alasan. Tandai periode sebagai **Dibuka kembali** dan saldo bulan berikutnya sebagai **Sementara**.
4. Perbaiki data, verifikasi ulang sesi terdampak dan cocokkan penyesuaian yang sudah dicatat agar tidak terhitung dua kali.
5. Finalisasi kembali dari bulan paling awal ke bulan terbaru. Simpan versi baru, misalnya Desember V2. Arsip V1 tetap tersedia untuk audit. Perbarui saldo awal berikutnya tanpa menghapus transaksi yang sudah ada.

## 9. Kriteria penerimaan

| Pengujian | Hasil yang diharapkan |
|---|---|
| Muat data Desember 2026 | Saldo bank akhir Rp1.094.366 dan laba basis kas Rp344.366. |
| Cek rincian komisi | Dua studio menghasilkan total belum cair Rp12.156.666. |
| Cek dua nilai aset | Rp78.094.366 dan Rp90.251.032 tampil bersamaan di layar dan hasil cetak. |
| Tambah saldo awal bank Rp100.000 | Saldo bank dan kedua nilai aset naik Rp100.000. Laba tidak berubah. |
| Pencairan Rp1.000.000 diterima tanpa biaya dari saldo belum cair | Bank bertambah Rp1.000.000, saldo belum cair berkurang Rp1.000.000 dan estimasi total aset tetap. |
| Komisi belum cair Rp500.000 dibatalkan | Estimasi aset turun Rp500.000. Saldo bank dan laba basis kas tetap. |
| Pilih bulan tanpa data | Tampilkan “Belum ada data” dan bedakan dari saldo nol yang sudah dikonfirmasi. |
| Pengguna host membuka halaman atau API keuangan | Server menolak akses. |
| Ganti bulan saat Desember belum ditutup | Live dan transaksi Januari tetap berjalan dengan saldo awal sementara. |
| Finalisasi Desember setelah ada transaksi Januari | Saldo awal terkonfirmasi sekali dan transaksi Januari tetap utuh. |
| Ada sesi belum terverifikasi atau backup gagal | Finalisasi diblokir. Semua modul tetap pada status sebelumnya. |
| Impor ulang pencairan dan pembatalan contoh dua kali | Estimasi Januari tetap Rp89.751.032 dan laporan final Desember tetap Rp90.251.032. |
| Ubah sesi bulan final melalui API | Perubahan ditolak. Tampilan, Excel dan PDF tetap sama. |
| Buka kembali Desember dan koreksi biaya | Versi lama tersimpan. Versi baru memperbarui saldo awal Januari tanpa menduplikasi transaksi. |

## 10. Asumsi yang perlu dikonfirmasi sebelum implementasi

- Istilah **komisi cair** pada Excel diasumsikan sebagai dana yang sudah masuk rekening. Jika angka itu masih berada di saldo TikTok, gunakan data pencairan bank untuk menghitung Kas Bank.
- Angka **sampel disewakan Rp12.000.000** diasumsikan sebagai nilai barang milik Hostlive di luar aset tetap Rp65.000.000. Jika angka tersebut biaya sewa, pendapatan sewa atau nilai barang pinjaman, klasifikasinya perlu disesuaikan.
- Ringkasan ini mengikuti cara hitung kas dalam Excel. Jika modul laba rugi memakai tanggal settlement, pertahankan laporan itu secara terpisah dan beri label dasar perhitungannya.
