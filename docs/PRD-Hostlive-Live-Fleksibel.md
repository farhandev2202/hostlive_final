# PRD Hostlive — Live Fleksibel

Versi 1.0 · 23 Desember 2026 · Draf untuk tinjauan produk dan implementasi

**Hasil yang diinginkan**  
Frisya bisa membuka Furniture, memilih tipe live, lalu mulai tanpa menunggu Risa membuat jadwal. Saat Frisya libur, Risa cukup mengambil studio yang tersedia. Setelah impor TikTok, admin hanya perlu memeriksa kejadian yang memerlukan keputusan dan mengesahkan laporan.

Dokumen ini merevisi aturan penjadwalan dalam `PRD-AUDIT-2026.md`. Ketentuan keamanan, keuangan, pemulihan, dan audit yang tidak diubah tetap berlaku. Contoh impor merujuk pada `tests/fixtures/affiliate_orders_7712882932671153926.xlsx`. Dokumen ini menjelaskan perilaku yang dituju. Implementasi saat ini belum diuji.

## 1. Keputusan produk dan batas lingkup

| Status | Keputusan |
|---|---|
| Disepakati | Host memilih studio dan tipe live sendiri. Admin tidak wajib menyusun jadwal, pasangan shift, daftar libur, atau pengganti harian. |
| Disepakati | Per Sesi mengikuti batas jam bulat. Host yang sama boleh langsung mengambil sesi berikutnya jika tersedia. |
| Disepakati | Fulltime bebas mulai dan selesai dalam jam operasional, misalnya 08.13–11.47. Tidak dipecah setiap jam. |
| Disepakati | GMV mengikuti pelaksana dan waktu aktual. Admin dapat memperbaiki kelalaian pencatatan. |
| Warisan PRD | Satu host hanya memiliki satu sesi terbuka. Sesi utama harus dilengkapi viewers. Laporan final terkunci. |
| Usulan | Toleransi waktu, tombol lanjut, aturan pengingat, verifikasi massal dan perlakuan saat tutup mengikuti rancangan di bawah. Keputusan terbuka ada di bagian 13. |

**Di luar lingkup** — absensi shift, penjadwalan libur, reservasi slot masa depan, penggajian, formula insentif host, serta integrasi langsung API TikTok. GMV per host adalah nilai penjualan yang diatribusikan. Nilai ini tidak menentukan otomatis berapa uang yang dibayar kepada host.

**Ukuran keberhasilan**

- Hari normal dan hari dengan pengganti dapat berjalan dengan nol perubahan jadwal oleh admin.
- Host dapat mulai dari beranda dengan paling banyak tiga tindakan jika studio tersedia.
- Setiap order LIVE memiliki paling banyak satu pelaksana aktual pada satu waktu. Sisanya terlihat dalam antrean tinjauan.
- Ukur persentase order LIVE yang cocok otomatis, jumlah koreksi per hari, dan waktu admin menyelesaikan tinjauan. Ambil data minggu pertama sebelum menetapkan target peningkatan.

## 2. Studio, tim, dan hak akses

| Studio | Jam WIB | Host yang diizinkan | Slot nominal |
|---|---|---|---|
| Furniture | 08.00–18.00 | Frisya, Yuli, Risa | 10 per hari |
| Elektronik | 06.00–22.00 | Sofa, Zahra, Nayla, Safira, Risa | 16 per hari |

Elektronik biasanya memiliki shift 06.00–15.00 dan 13.00–22.00. Irisan 13.00–15.00 tetap menggunakan satu studio. Sistem tidak memaksa siapa yang harus live. Slot nominal hanya menunjukkan kapasitas. Slot kosong tidak otomatis menjadi masalah atau bukti host absen.

| Aktivitas | Host | Risa sebagai admin |
|---|---|---|
| Mulai, lanjut, stop, isi viewers | Sesi sendiri | Sesi sendiri lewat tampilan host |
| Menggantikan host libur | Sesuai akses studio | Kedua studio |
| Backup sementara | Jika diizinkan dan bebas | Sama dengan host |
| Melihat hasil | Milik sendiri, tanpa komisi perusahaan | Semua studio dan rincian keuangan |
| Koreksi, impor, verifikasi, finalisasi, pengaturan | Tidak | Ya, dengan audit |

Risa memakai satu akun. Hak admin tidak melewati validasi benturan waktu. Saat Risa mengoreksi sesinya sendiri, histori menandai bahwa pelaksana dan pengoreksi adalah orang yang sama.

## 3. Pengalaman host

### 3.1 Beranda dan mulai

1. **Pilih studio.** Tampilkan hanya studio yang diizinkan dengan status Tersedia, Sedang live, Sedang dibackup atau Tutup. Jika hanya satu, pilih otomatis dan tetap tampilkan namanya.
2. **Pilih tipe.** Per Sesi menampilkan jam slot dan target selesai. Fulltime menampilkan “Sampai Anda menekan Selesai” beserta waktu tutup studio. Opsi yang tidak tersedia menampilkan penyebab.
3. **Mulai Live.** Server memeriksa ulang akses, waktu, studio, slot dan sesi host. Tampilkan penghitung durasi hanya setelah server mengonfirmasi. Jika slot berubah sejak pratinjau, minta host memilih ulang.

Saat sesi berjalan, tampilkan studio, tipe, jam mulai aktual, durasi, target jika ada, status backup dan tombol Selesai. Muat ulang halaman atau pindah perangkat mengembalikan sesi yang sama. Jika koneksi terputus, tampilkan “Status belum terkonfirmasi” dan cek ulang sebelum mengulang tindakan.

### 3.2 Selesai, berganti host, atau lanjut

| Tindakan | Hasil yang diharapkan |
|---|---|
| Selesai Live | Catat waktu berhenti, lepaskan studio segera, lalu minta viewers. Host berikutnya boleh masuk meski host lama belum mengisi viewers. |
| Isi viewers | Terima bilangan bulat ≥ 0. Kosong berbeda dari nol. Setelah tersimpan, status menjadi selesai. Jika ditunda, tampilkan formulir kembali saat login. |
| Lanjut Sesi Berikutnya | Usulan untuk Per Sesi. Isi viewers sesi lama sebelum konfirmasi. Pada batas jam atau dalam toleransi terlambat, tutup sesi lama dan mulai slot tepat berikutnya dalam satu transaksi. |
| Gagal lanjut | Jika slot tidak sah, studio tutup atau backup masih aktif, batalkan seluruh perubahan. Sesi lama tetap terlihat dan tombol Selesai tetap tersedia setelah backup berakhir. |
| Fulltime berlanjut melewati jam bulat | Tetap satu sesi. Tidak meminta viewers setiap jam. |

Lanjut memakai satu waktu transisi dari server untuk akhir sesi lama dan awal sesi baru. Contoh klik pukul 13.02 menghasilkan akhir 13.02 dan awal 13.02 dengan target baru 14.00. Tidak ada pemunduran ke 13.00. Host juga boleh memakai alur selesai biasa, isi viewers, lalu mulai kembali.

## 4. Mesin slot dan ketersediaan

### 4.1 Per Sesi

Untuk setiap jam mulai nominal S, slot berlaku dari S hingga S + 60 menit. **Usulan awal** menerima klik dari S − 10 menit sampai S + 15 menit, termasuk kedua batas. Batasi pada jam operasional. Waktu sekarang ditentukan server dalam WIB. Jumlah kedua toleransi harus kurang dari 60 menit agar tidak ada dua kandidat.

| Klik mulai di Furniture | Hasil jika studio dan slot tersedia |
|---|---|
| 07.55 | Belum buka. Tampilkan jam buka 08.00. |
| 08.00 | Slot 08.00–09.00. |
| 11.50 | Slot 12.00–13.00. Durasi bisa mencapai 70 menit. |
| 12.07 | Slot 12.00–13.00. Durasi sampai target 53 menit. |
| 12.15.00 | Batas terakhir slot 12.00. |
| 12.15.01 atau 12.30 | Tawarkan Fulltime atau tunggu hingga 12.50 untuk slot 13.00. |
| 17.50 | Tidak ada slot 18.00. Fulltime masih dapat dimulai sampai sebelum tutup. |
| 18.00 | Tolak semua permintaan mulai baru. |

Satu studio hanya boleh menggunakan satu kali kombinasi tanggal bisnis dan awal slot Per Sesi. Jika sesi selesai lebih awal, slot tersebut tetap terpakai. Fulltime dapat dimulai ketika studio bebas. Slot berikutnya tetap mengikuti jam nominal. Perubahan slot melalui koreksi harus memeriksa keunikan kembali.

### 4.2 Fulltime dan benturan

Fulltime tidak memesan slot nominal. Contoh 08.13–11.47 menghasilkan 214 menit dalam satu sesi. Pada 11.47 host berikutnya bisa memulai Fulltime atau menunggu tiga menit untuk membuka pilihan slot 12.00. Selama studio dipakai, seluruh permintaan sesi utama lain ditolak termasuk saat awal slot baru.

**Usulan saat melewati target atau waktu tutup** — ingatkan host dan tandai lewat waktu. Jangan membuat waktu selesai fiktif. Izinkan stop dan input viewers setelah tutup, larang mulai baru di luar jam operasional. Jika melewati tengah malam, tandai untuk ditinjau sebelum finalisasi dan bagi durasi per tanggal WIB tanpa menggandakan sesi.

### 4.3 Aturan bersama

- Satu sesi utama berjalan per studio. Satu host tidak bisa membuka sesi lain selama berstatus berjalan atau menunggu hasil, termasuk sebagai backup.
- Waktu memakai interval [mulai, selesai). Pesanan tepat pukul 13.00 masuk sesi kedua jika sesi pertama selesai dan sesi kedua mulai tepat 13.00.
- Simpan waktu kejadian asli dalam epoch milidetik. Tampilkan detik saat koreksi. Jangan membulatkan ke jam slot. Jika ketelitian detik Excel membuat batas antarhost ambigu, arahkan ke tinjauan.
- Perubahan jam buka, akses, tipe dan toleransi memiliki tanggal efektif. Pratinjau dampak sebelum simpan. Jangan mengubah sesi yang sudah dimulai atau membuat host kehilangan kemampuan menghentikan sesi sendiri.

## 5. Dua cara menggantikan host

**Mengganti host libur.** Risa memilih Furniture dan memulai sesi utama. Semua hasil selama Risa bertugas masuk ke Risa. Tidak perlu membuat sesi atas nama Frisya atau mencatat izin libur.

**Backup sementara.** Risa memilih studio yang sedang live, melihat nama pelaksana, lalu menekan Mulai Backup. Sesi utama tetap berjalan. Nama pelaksana aktif berubah menjadi Risa hingga Risa menekan Selesai Backup. Pelaksana kembali ke host utama tanpa sesi baru.

- Backup hanya untuk sesi utama berjalan, tidak boleh berantai, tumpang tindih, dilakukan sendiri, atau lintas studio. Maksimal satu backup aktif per sesi utama.
- Backup berakhir langsung dengan status selesai. Tidak ada viewers, verifikasi atau GMV sesi utama tambahan. Tolak stop atau lanjut sesi induk jika backup belum berhenti.
- Bila backup lupa berhenti, admin menyelesaikan backup dengan waktu terkonfirmasi terlebih dahulu. Seluruh rentang backup harus berada di dalam sesi induk.
- Durasi efektif utama = durasi bruto dikurangi total irisan interval backup selesai, minimal nol. Hitung dengan presisi asli sebelum pembulatan tampilan.

| Contoh Furniture | Pelaksana | Durasi | GMV ilustrasi |
|---|---|---:|---:|
| 08.00–08.25 | Frisya | 25 menit | Rp400.000 |
| 08.25–08.35 | Risa | 10 menit | Rp200.000 |
| 08.35–09.00 | Frisya | 25 menit | Rp400.000 |
| Total studio | | 60 menit | Rp1.000.000 |

Frisya memperoleh atribusi Rp800.000 selama 50 menit dan Risa Rp200.000 selama 10 menit. Pesanan backup tetap terhubung ke sesi induk. Laporan tidak menjumlahkan GMV induk dan GMV backup dua kali.

## 6. Ruang kerja admin

| Halaman | Informasi dan tindakan utama |
|---|---|
| Dashboard | Status kedua studio, hasil hari ini, waktu impor terakhir per studio, jumlah masalah dan nominal belum terhubung. Klik untuk membuka data terfilter. |
| Live Studio | Tab Monitoring, Riwayat Sesi, Perlu Ditinjau. Pilihan tanggal dan studio dipertahankan saat kembali dari detail. |
| Pesanan | Satu tombol Impor Excel, daftar order, riwayat impor, tautan ke antrean yang sama. |
| Laporan | Performa host, studio, produk, toko, target, kualitas data, verifikasi dan finalisasi. |
| Keuangan dan Inventaris | Komisi, pencairan, pengeluaran, buku kas, laba rugi, neraca, aset, supplier dan sampel. |
| Pengaturan | Host, akses studio, aturan slot, sumber TikTok, Telegram, keamanan, backup database dan audit. |

**Perlu Ditinjau** mengelompokkan masalah berdasarkan studio, rentang waktu dan penyebab. Tampilkan jumlah order, nilai GMV, sesi terdekat dan satu tindakan utama. Contoh pesan “Furniture · 08.01–08.04 · 2 pesanan senilai Rp1.250.000 belum terhubung. Sesi Frisya mulai 08.07.” Tombol utama membuka detail sesi.

Jangan membuat tiket untuk setiap slot kosong. Buat tinjauan bila ada bukti seperti pesanan tanpa sesi, sesi melewati batas, konflik atribusi, atau laporan host bahwa klik terlewat. Bedakan masalah sementara saat live masih berjalan dari masalah yang membutuhkan keputusan admin.

### 6.1 Koreksi realisasi

1. Admin membuka baris sesi atau kelompok masalah. Panel kanan menampilkan waktu klik asli, waktu efektif, studio, host, tipe, backup, viewers, pesanan dan histori.
2. Admin memilih koreksi waktu, host, studio, tipe, rentang backup, tambah sesi terlewat, tutup paksa atau tetapkan pesanan secara manual. Tidak perlu mengisi ulang data yang tidak berubah.
3. Untuk sesi terlewat, konfirmasi pelaksana, studio, tipe, mulai, selesai dan alasan. Jangan menebak nama host dari jam kerja. Jika viewers belum diketahui, tandai menunggu hasil dan peringatkan jika host sedang memiliki sesi terbuka.
4. Validasi waktu selesai lebih besar dari mulai, benturan host dan studio, akses, slot, backup serta bulan final. Koreksi historis boleh melampaui toleransi klik dengan alasan. Sesi manual harus mencerminkan fakta yang dikonfirmasi.
5. Tampilkan pratinjau sebelum dan sesudah untuk durasi, jumlah order, GMV per host, pesanan belum terhubung dan sesi yang perlu diverifikasi ulang. Periksa rentang lama dan baru termasuk kedua studio bila berpindah.
6. Setelah konfirmasi, hitung ulang atribusi terdampak, simpan perubahan, alasan, pengoreksi, waktu dan audit dalam satu transaksi. Bila data berubah sejak pratinjau, minta muat ulang. Penetapan manual terdahulu yang bertentangan masuk tinjauan.
7. Batalkan verifikasi semua sesi yang hasilnya berubah. Perbarui antrean dan laporan draf. Mengubah atribusi tidak boleh menciptakan transaksi keuangan kedua.

**Contoh penerimaan** — Frisya baru menekan mulai 08.07. Dua order pukul 08.01 dan 08.04 bernilai Rp500.000 dan Rp750.000. Setelah konfirmasi bahwa Frisya sudah bekerja pukul 08.00, satu koreksi mengubah GMV dari Rp2.450.000 menjadi Rp3.700.000. Jika ternyata memang belum live, jangan memaksakan atribusi. Simpan alasan dan biarkan nilai belum teratribusi terlihat.

## 7. Impor Excel TikTok

### 7.1 Sumber studio dan pratinjau

**Keputusan penting sebelum otomatisasi** — kedua studio dapat berjalan bersamaan. Excel contoh tidak memiliki kolom studio. Nama toko penjual, kategori produk dan jam saja tidak cukup untuk menentukan studio.

- Jika setiap file berasal dari satu akun khusus studio, tautkan sumber ke studio di pengaturan. Bila identitas akun tidak dapat dibuktikan dari file, minta admin memilih studio sekali per unggahan dan tampilkan kembali saat konfirmasi.
- Jika satu file memuat dua studio, gunakan pemetaan sumber yang sudah diverifikasi per baris. Jangan menetapkan seluruh file ke satu studio. Jika belum ada penanda andal, tahan atribusi LIVE terkait dan sediakan penetapan studio dengan alasan. ID Konten tidak digunakan sebagai pengganti rentang waktu sesi.
- Jika satu order sudah dikenal tetapi studio atau waktu berubah, hentikan perubahan terkait untuk pemeriksaan admin sesuai PRD audit. Jangan memindahkan performa secara diam-diam.

Alur normal adalah pilih file → validasi → pratinjau perubahan → Proses Impor → ringkasan hasil. Tampilkan periode tanggal pesanan, sumber studio, jumlah baru, berubah, tetap, masalah dan dampak sesi terverifikasi. Pisahkan jumlah masalah dari jumlah perubahan agar subtotal tidak membingungkan. Mode keuangan saja tersedia sebagai opsi lanjutan dan tidak mengubah sesi.

### 7.2 Kontrak file

File contoh berisi 545 baris data, 48 kolom, 545 ID pesanan unik, periode 1–28 November 2026. Metadata rentang hanya menyatakan A1. Parser harus membaca baris aktual secara terbatas dan memetakan berdasarkan nama header. Jangan bergantung pada posisi atau jumlah kolom contoh.

| Kolom sumber | Aturan |
|---|---|
| ID pesanan, ID SKU, ID produk, ID Konten | Baca sebagai teks tanpa konversi angka. Identitas keuangan menggunakan pasangan ID pesanan dan ID SKU. |
| Nama produk, Nama toko, Kode toko, Jenis pesanan | Simpan untuk rincian laporan dan penelusuran. |
| Jenis Konten | LIVE mengikuti atribusi sesi. Video dan Showcase masuk keuangan tanpa sesi. Simpan jenis lain untuk klasifikasi. |
| Tanggal pesanan | Baca DD/MM/YYYY HH:mm:ss. Konfirmasi zona waktu ekspor sebelum aktivasi. Gunakan WIB untuk laporan bisnis. |
| Harga, GMV, Perkiraan acuan komisi | Simpan terpisah sebagai rupiah utuh. Teks 1.509.850 menjadi 1509850. |
| Produk terjual, Produk yang dikembalikan dananya | Simpan terpisah. Jangan menghitung baris sebagai unit produk. |
| Perkiraan komisi standar, Perkiraan komisi Iklan Toko, bonus | Rincian estimasi. Jangan menggantikan nilai aktual dengan estimasi. |
| Komisi standar, Komisi Iklan Toko, Total penghasilan akhir | Gunakan total akhir untuk pendapatan aktual yang memenuhi syarat. Jangan menambah lagi komponennya. |
| Tanggal penyelesaian pembayaran komisi | Tanda / berarti belum tersedia. Jika status dibayar tetapi tanggal atau nilai aktual hilang, arahkan ke tinjauan. |

Validasi hanya .xlsx, maksimal 5 MB, 64 MB setelah ekstraksi, 512 entri ZIP dan 20.000 baris data. Tolak header wajib hilang atau ambigu, identitas rusak, tanggal tidak sah dan nominal tidak valid dengan nomor baris serta penyebab. Jangan memperlakukan kolom kosong sebagai nol. File yang memuat lebih dari satu SKU LIVE untuk satu ID pesanan harus dihentikan untuk impor operasional. Jangan menyimpan sebagian hasil ketika validasi wajib gagal.

### 7.3 Status dari contoh dan usulan pemetaan

| Status TikTok | LIVE | Video | Showcase | Total | Perlakuan usulan |
|---|---:|---:|---:|---:|---|
| Sudah dibayar | 261 | 22 | 2 | 285 | paid jika nilai dan tanggal settlement valid |
| Dalam proses | 41 | 2 | 0 | 43 | pending, potensi komisi |
| AwaitingPayment | 53 | 1 | 1 | 55 | review, pisahkan dari pendapatan aktual |
| Tidak memenuhi syarat | 154 | 8 | 0 | 162 | tms, tidak menambah komisi terealisasi |
| Total | 509 | 33 | 3 | 545 | Semua baris harus dapat direkonsiliasi |

Status baru yang belum dikenali masuk review. Kelompokkan status yang sama agar admin tidak perlu meninjau 55 baris satu per satu. Status pembayaran dan keberhasilan menentukan host merupakan dua hal terpisah. Angka contoh bukan target tetap untuk file lain.

## 8. Atribusi pesanan dan impor ulang

1. Tentukan identitas order, jenis konten, studio terkonfirmasi dan waktu pesanan. Simpan data keuangan satu kali per pasangan order dan SKU.
2. Untuk LIVE baru, cari sesi utama pada studio yang sama dengan waktu aktual terkoreksi jika tersedia, atau waktu klik asli. Jangan memakai batas nominal sebagai pengganti realisasi.
3. Jika tidak ada kandidat, lebih dari satu kandidat, atau sesi belum selesai, jangan membagi GMV. Coba ulang otomatis saat sesi selesai atau setelah koreksi. Kasus yang tetap ambigu masuk antrean.
4. Jika tepat satu sesi selesai cocok, simpan `session_id` induk. Isi `actual_session_id` dan `actual_host_id` dari backup selesai yang mencakup waktu pesanan atau dari sesi utama bila tidak ada backup.
5. Penetapan manual hanya ke sesi selesai, belum terverifikasi, studio sama dan bulan terbuka. Wajib alasan. Jika waktu di luar sesi, arahkan ke koreksi waktu lebih dahulu. Gunakan aturan pelaksana yang sama untuk penetapan manual dan otomatis.
6. Impor ulang identik tidak mengubah hasil, menggandakan catatan pendapatan, mereset verifikasi atau mengirim ulang pesan. Pertahankan penetapan lama yang sah. Pesanan yang tidak muncul di file berikutnya tidak dianggap batal.
7. Perubahan nilai pada sesi terverifikasi memerlukan persetujuan eksplisit di pratinjau. Setelah disetujui, sesi terdampak kembali belum terverifikasi. Jika perubahan hanya memengaruhi keuangan, jangan mengubah verifikasi performa.
8. Bila order bulan lalu menjadi tidak valid atau GMV turun, catat selisih lintas bulan sekali dalam `order_adjustments`. Jika menyentuh bulan final, tahan perubahan operasional sampai admin membuka kembali bulan terkait dengan audit. Impor keuangan saja tidak boleh mengubah snapshot.

**Rekonsiliasi** — untuk filter tanggal, studio dan status yang sama, GMV LIVE sumber harus sama dengan jumlah GMV pelaksana aktual ditambah GMV LIVE belum teratribusi. Tampilkan sumber belum diketahui secara terpisah pada tampilan semua studio. Jangan mencampurkan Video dan Showcase ke performa host.

## 9. Laporan, keuangan dan Telegram

- **Host** melihat sesi sendiri, durasi efektif utama, durasi backup, viewers, GMV, jumlah pesanan dan target. Bedakan “Belum diimpor” dari hasil nol. Jangan tampilkan komisi perusahaan.
- **Admin** melihat rincian per host, studio, produk, toko, tren, target, histori impor dan selisih rekonsiliasi. Ekspor CSV/XLSX mengikuti filter dan melindungi sel dari formula berbahaya.
- **Performa** memakai tanggal pesanan. Usulan tampilkan GMV bruto dan GMV memenuhi syarat secara terpisah. Tampilkan jumlah ID pesanan unik dan unit terjual terpisah sampai definisi closing disahkan.
- **Keuangan** mengakui komisi paid sesuai tanggal settlement. Komisi pending adalah potensi. Pencairan diterima menambah kas sebesar nominal dikurangi biaya. Pokok pencairan tidak mengurangi laba. Laba memakai komisi cair dikurangi biaya operasional dan biaya pencairan. Sampel milik tanpa harga membuat total aset dan kekayaan bersih belum lengkap.
- **Verifikasi** hanya untuk sesi utama selesai. Usulan tombol Verifikasi Semua yang Valid menampilkan cakupan dan mengecualikan sesi dengan konflik, data belum lengkap atau perubahan setelah pratinjau. Verifikasi ulang tetap eksplisit.
- **Finalisasi** hanya jika tidak ada sesi terbuka dalam bulan tersebut dan seluruh sesi utama terverifikasi. Usulan tambahan, selesaikan konflik atribusi atau catat pengecualian dengan alasan dan nominal yang tetap terlihat. Simpan snapshot untuk tampilan dan ekspor. Blokir koreksi, perubahan target, impor operasional dan penyesuaian yang menyentuh bulan final hingga dibuka ulang.
- **Telegram** mengikuti preferensi host. Usulan pengingat lima menit sebelum target Per Sesi atau tutup studio untuk Fulltime, saat batas tercapai dan lima menit setelahnya. Jangan kirim pengingat sesi utama selama backup atau ke sesi backup. Ingatkan viewers tertunda. Laporan harian setelah impor LIVE mengikuti durasi efektif dan atribusi aktual, tanpa data keuangan. Gunakan sidik data untuk mencegah pengiriman ganda.

## 10. Rancangan teknis untuk implementasi

Pertahankan Next.js 15 App Router, React 19, TypeScript strict, MySQL 8 dan mysql2/promise. Nama data berikut bersifat konseptual. Periksa skema aktual sebelum menambah kolom.

| Entitas | Data dan kendali minimum |
|---|---|
| Kebijakan studio | Studio, tanggal efektif, jam buka/tutup, tipe aktif, durasi, toleransi, daftar host dan izin backup. Simpan versi yang berlaku saat mulai. |
| Sesi | ID, studio, pelaksana, tipe, tanggal bisnis, slot nominal opsional, target, waktu klik asli, waktu efektif, sumber manual, status, viewers, induk backup, verifikasi, versi perubahan. |
| Impor dan order | Identitas sumber, sidik file, riwayat perubahan, status mentah, nilai, waktu, studio, atribusi induk dan aktual, cara penetapan, alasan tinjauan. |
| Koreksi dan laporan | Sebelum/sesudah, alasan, admin, waktu, identitas transaksi, penyesuaian lintas bulan dan snapshot final. |

**Integritas dan keamanan**

- Periksa peran, kepemilikan dan akses studio di server. Gunakan query berparameter, validasi input dan integer/BigInt untuk nominal. Jangan percaya waktu dari perangkat host.
- Serialkan mutasi terkait lewat mekanisme penguncian database yang sudah ada. Kunci data host dan studio terkait dalam urutan konsisten. Periksa ulang ketersediaan ketika menyimpan. Dua klik bersamaan hanya boleh menghasilkan satu sesi. Gunakan identitas permintaan untuk pengulangan setelah gangguan koneksi.
- Terapkan transaksi untuk lanjut sesi, koreksi, impor dan finalisasi beserta audit. Jika audit gagal, batalkan perubahan. Gunakan respons konflik 409 untuk versi usang atau studio yang baru diambil. Berikan pesan yang menunjukkan langkah berikutnya.
- Pertahankan 2FA admin, pembatasan login, pencabutan sesi setelah perubahan sandi, API tanpa cache dan penyamaran data sensitif. Jangan mencatat token, isi pesan atau data pribadi yang tidak diperlukan.
- Pratinjau impor tidak menulis hasil operasional. Jika kebijakan mewajibkan backup sebelum komit, hentikan saat backup atau unggahan wajib gagal. Restore hanya ke basis pemulihan terpisah.

**Aksesibilitas** — utamakan layar ponsel untuk host. Gunakan tombol besar, status dengan teks, fokus keyboard terlihat, kontras WCAG AA dan dukungan pengurangan animasi. Pada panel koreksi, pindahkan fokus ke judul, dukung Escape dan kembalikan fokus ke baris asal. Jangan membacakan penghitung setiap detik melalui pembaca layar.

## 11. Migrasi dan hubungan dengan audit

1. Inventarisasi skema, konfigurasi studio, sesi terbuka dan laporan final. Ambil backup terverifikasi sebelum migrasi. Jalankan migrasi aditif dan idempoten dalam mode maintenance.
2. Tambahkan kebijakan tipe live tanpa menghapus konfigurasi lama. Pertahankan slot historis, atribusi, waktu asli dan snapshot. Jangan menyimpulkan Fulltime hanya karena sesi lama melebihi 60 menit.
3. Uji data salinan, bandingkan jumlah sesi, order, GMV per host, durasi dan nilai keuangan sebelum/sesudah. Selisih harus dapat dijelaskan. Aktifkan per studio setelah uji. Jika gagal, nonaktifkan mode baru tanpa menghapus sesi yang sudah terbentuk dan pastikan sesi aktif masih bisa dihentikan.
4. Pertahankan seluruh temuan audit sebagai pekerjaan yang perlu diverifikasi. FIX-01 dan FIX-02 mencakup autentikasi. FIX-03 dan FIX-04 mencakup atribusi dan Telegram. FIX-05 sampai FIX-07 mencakup verifikasi, aset dan akses studio. FIX-08 dan FIX-09 mencakup avatar dan pembersihan kode. FIX-10 mencakup pengujian regresi.

## 12. Kriteria penerimaan dan pengujian

| ID | Skenario | Hasil wajib |
|---|---|---|
| U01 | Risa mengganti Frisya yang libur | Mulai sesi utama tanpa perubahan jadwal. GMV masuk Risa. |
| U02 | Sofa mencoba Furniture tanpa akses | Server menolak meskipun permintaan dikirim langsung. |
| U03 | Dua host mengambil studio yang sama bersamaan | Satu berhasil, satu mendapat konflik. Tidak ada sesi ganda. |
| U04 | Risa mencoba dua studio bersamaan | Hanya satu sesi terbuka. |
| U05 | Mulai 12.07, stop 13.02 | Target 13.00, durasi aktual 55 menit, tidak dibulatkan. |
| U06 | Batas 11.50, 12.15 dan 12.15.01 | Dua waktu pertama memenuhi slot 12.00, waktu ketiga ditolak sesuai konfigurasi usulan. |
| U07 | Fulltime 08.13–11.47 | Satu sesi 214 menit dan satu input viewers. |
| U08 | Host sama lanjut pukul 13.00 | Dua sesi berurutan tanpa celah atau waktu ganda. Order 13.00 hanya masuk sesi kedua. |
| U09 | Host lama stop tanpa viewers | Host lain dapat mulai. Host lama diminta melengkapi viewers sebelum mulai lagi. |
| U10 | Backup 15 menit dari sesi 60 menit | Laporan dan Telegram menunjukkan 45 menit utama dan 15 menit backup. |
| U11 | Stop induk saat backup aktif | Ditolak. Setelah backup selesai, induk dapat dihentikan. |
| U12 | Koreksi 08.07 ke 08.00 | Dua order contoh berpindah sekali, GMV naik Rp1.250.000, histori tetap lengkap. |
| U13 | Admin menambah sesi terlewat yang bertabrakan | Tolak dan tampilkan sesi yang bentrok tanpa perubahan parsial. |
| U14 | Dua studio live, sumber belum diketahui | Tidak memilih host berdasarkan jam saja. |
| U15 | Impor file contoh dengan metadata A1 | Terbaca 545 baris dan 48 kolom. 509 LIVE, 33 Video, 3 Showcase. |
| U16 | Tetapkan order dalam rentang backup lalu impor ulang | Pelaksana backup tetap benar, tidak ada duplikasi. |
| U17 | Impor ulang identik lalu impor berisi perubahan hasil | Impor identik tidak berubah. Perubahan yang disetujui membatalkan verifikasi terkait. |
| U18 | Komisi standar kosong, total akhir Rp19.170 dari iklan | Nilai aktual Rp19.170 dihitung satu kali bila settlement valid. |
| U19 | Koreksi menyentuh bulan final atau audit gagal | Perubahan dibatalkan, snapshot tetap sama. |
| U20 | Fulltime melampaui jam tutup | Pengingat muncul, stop tetap berfungsi, sesi baru ditolak. |
| U21 | Klik ulang setelah koneksi hilang | Sesi yang sudah berhasil dipulihkan, tidak dibuat ulang. |
| U22 | Satu ID dengan dua SKU LIVE | Impor operasional berhenti sebelum komit dan menunjukkan baris bermasalah. |

**Definisi selesai** — keputusan terbuka yang memengaruhi angka sudah disahkan. Pengujian regresi bug gagal pada versi lama lalu lulus setelah perbaikan. Jalankan `npx tsc --noEmit`, `npm run test:unit` dan `npm run test:db` di database uji terisolasi. Pastikan skrip terakhir tersedia dan mencakup regresi MySQL/HTTP sesuai FIX-10. Uji ponsel host dan desktop admin, termasuk dua akun bersamaan. Perbarui dokumentasi penggunaan, deployment, keamanan dan backup yang terdampak. Seluruh skenario di atas adalah target uji, belum merupakan hasil pengujian aplikasi.

## 13. Keputusan yang perlu dikunci sebelum rilis

| Urutan | Pertanyaan | Rekomendasi sementara |
|---|---|---|
| 1 | Apakah ekspor TikTok terpisah per studio atau gabungan? Zona waktu ekspor apa yang dipakai? | Konfirmasi sumber dan zona waktu dengan satu pesanan yang diketahui per studio sebelum mengaktifkan atribusi otomatis. |
| 2 | Status mana yang masuk GMV target dan apa definisi closing? | Pisahkan bruto, memenuhi syarat, jumlah pesanan unik dan unit. Jangan gunakan angka untuk insentif hingga disetujui. |
| 3 | Apakah toleransi mulai 10 menit awal dan 15 menit terlambat cocok? | Simpan per studio dan evaluasi setelah satu minggu. |
| 4 | Apakah host boleh lanjut dengan satu tombol dan tetap live melewati target? | Izinkan lanjut setelah viewers diisi. Ingatkan saat lewat target tanpa stop otomatis. |
| 5 | Apakah verifikasi massal dan pengecualian order belum terhubung saat tutup bulan diizinkan? | Verifikasi massal hanya untuk sesi valid. Tahan konflik tanpa keputusan admin yang terdokumentasi. |

**Prioritas implementasi** — mulai dari aturan studio, sesi dan backup. Lanjutkan dengan penentuan sumber Excel, koreksi serta atribusi pesanan. Setelah hasil rekonsiliasi konsisten, aktifkan laporan, Telegram dan finalisasi. Jangan menghitung ulang bulan final sebagai bagian dari peluncuran.

