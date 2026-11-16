# Cara Pasang — HISADA Inventaris (Cloudflare Workers + D1)

Aplikasi ini berjalan di **Cloudflare Workers**: tampilan (folder `public/`) dan API (`src/worker.js`) ada di satu Worker, dan semua data disimpan di database **D1**. Foto/dokumen bukti **tidak** disimpan di D1; yang disimpan hanya link-nya (misalnya Google Drive). Tidak perlu hosting PHP atau MySQL.

Paket **gratis** Cloudflare sudah cukup: 100.000 permintaan/hari, dan D1 sampai 500 MB per database.

## Isi repo

```
public/            ← tampilan: index.html, style.css, script.js, acara.js, fitur.js, laporan.js, animasi.js, image1.png
public/_headers    ← header keamanan halaman (anti-iframe, CSP)
src/worker.js      ← API (login, barang, peminjaman, akun, bukti)
src/acara.js       ← fitur pinjam-pakai fasilitas acara
src/laporan.js     ← fitur laporan kerusakan barang & fasilitas
src/skema.js       ← tabel D1, dibuat otomatis saat pertama dibuka
wrangler.jsonc     ← pengaturan Worker (nama, database D1, keamanan password)
package.json       ← alat wrangler untuk deploy
```

## 1. Siapkan database D1

1. Login ke [dash.cloudflare.com](https://dash.cloudflare.com) → **Storage & Databases** → **D1 SQL Database** → **Create**.
2. Beri nama, mis. `db_amaru` → **Create**. Samakan dengan `database_name` di `wrangler.jsonc`.
3. Salin **Database ID**-nya, lalu pastikan sama dengan `database_id` di `wrangler.jsonc`. Kalau beda, ganti di file itu dan commit.

> Database ID **bukan** password. Tanpa login ke akun Cloudflare pemiliknya, ID ini tidak bisa dipakai siapa pun.
> Worker dan database D1 **harus berada di akun Cloudflare yang sama**.

Tabel tidak perlu dibuat manual. Semuanya dibuat otomatis saat website pertama kali dibuka.

## 2. Deploy Worker

### Cara A — otomatis dari GitHub (disarankan)

Setiap kali repo di-push, website langsung ikut terbarui.

1. Dashboard Cloudflare → **Workers & Pages** → **Create** → **Import a repository**.
2. Hubungkan akun GitHub, lalu pilih repo `Amaru`.
3. Isi pengaturannya:
   - **Project name:** `hisada-inventaris` (harus sama dengan `name` di `wrangler.jsonc`)
   - **Build command:** dikosongkan
   - **Deploy command:** `npx wrangler deploy`
4. Klik **Save and Deploy**. Setelah selesai, alamatnya muncul, misalnya `https://hisada-inventaris.<akun>.workers.dev`.

### Cara B — dari laptop

Butuh [Node.js](https://nodejs.org) versi LTS.

```bash
npm install
npx wrangler login      # buka browser, izinkan akses akun Cloudflare
npx wrangler deploy
```

## 3. Mulai pakai

Buka alamat Worker-nya. Yang pertama muncul adalah layar **Buat Akun Admin**. Buat admin, lalu login. Akun bagian dan pelapor mendaftar lewat **Sign Up**, lalu disetujui Admin di menu **Manajemen Akun**.

## Peran akun

| Peran | Cara dapat akun | Bisa apa |
|---|---|---|
| **Admin** | layar Buat Akun Admin (sekali) | Semua, termasuk mengelola akun |
| **Bagian** | Sign Up → disetujui Admin, atau dibuat Admin | Barang & peminjaman bagiannya, pesan fasilitas acara, melapor dan memproses laporan kerusakan barang bagiannya |
| **Pelapor** (santri/pengasuh) | Sign Up pilih "Pelapor" (wajib isi keterangan kelas/kamar) → disetujui Admin | Hanya membuat laporan kerusakan dan memantau laporannya sendiri |
| **Teknisi/Sarpras** | **hanya dibuat Admin** (Manajemen Akun → + Buat Akun) | Melihat inventaris semua bagian, memproses semua laporan kerusakan |
| **Pimpinan** | **hanya dibuat Admin** | Hanya melihat: dashboard, inventaris, peminjaman, acara, statistik laporan, riwayat semua bagian |

Teknisi dan Pimpinan tidak bisa dipilih saat Sign Up, jadi tidak ada yang bisa mengangkat dirinya sendiri. Akun yang dibuat Admin langsung aktif; berikan password awalnya ke pemilik akun dan minta ia menggantinya lewat **🔑 Ganti Password**.

## Laporan kerusakan

Menu **🛠️ Laporan Kerusakan**. Yang dilaporkan bisa:
- **Barang inventaris**: dipilih dari daftar barang semua bagian, beserta jumlah unit yang rusak.
- **Fasilitas** di luar inventaris (WC, pintu, atap, lampu, …): tulis nama dan lokasinya. Stok tidak berubah.

Alur dan pengaruhnya ke stok:

| Langkah | Siapa | Stok barang |
|---|---|---|
| **Menunggu** (baru dilapor) | pelapor | belum berubah |
| **Diverifikasi** | Admin, Teknisi, atau bagian pemilik barang | unit pindah dari **Baik** ke **Kurang Baik** (tingkat Ringan) atau **Rusak Berat** (tingkat Berat) |
| **Diproses** (opsional) | sama | — |
| **Selesai** | sama | *Diperbaiki* → kembali ke Baik · *Tidak bisa diperbaiki* → Rusak Berat · *Hilang* → Hilang |
| **Ditolak** (hanya dari Menunggu, wajib alasan) | sama | tidak berubah |

- Unit yang sedang dipinjam atau dipakai acara tidak bisa diverifikasi rusak. Verifikasi setelah barangnya kembali.
- Kalau stok Baik berkurang sampai pesanan acara yang sudah disetujui tidak tercukupi, muncul peringatan.
- Kalau jumlah barang diubah manual di tengah jalan sampai tidak cocok dengan laporan, penyelesaian ditolak dengan pesan yang jelas. Perbaiki data barangnya dulu.
- Pelapor bisa menghapus laporannya selama masih Menunggu. Admin bisa menghapus laporan Menunggu, Ditolak, atau Selesai (yang sedang berjalan harus diselesaikan dulu).
- Satu akun maksimal 30 laporan per 24 jam. Foto berupa **link** (Google Drive / Google Foto).
- Admin, Teknisi, dan Pimpinan melihat statistik: jumlah per status, rata-rata lama perbaikan, grafik per bulan, dan barang/fasilitas yang paling sering rusak.

## Pengaturan penting di `wrangler.jsonc`

| Pengaturan | Isi | Keterangan |
|---|---|---|
| `name` | `hisada-inventaris` | Nama Worker |
| `database_id` | ID database D1 | Dari langkah 1 |
| `GOOGLE_CLIENT_ID` | Client ID Google | Untuk tombol Masuk dengan Google. Pasangannya, `GOOGLE_CLIENT_SECRET`, disimpan sebagai secret. |
| `PBKDF2_ITERASI` | `10000` | Kekuatan hash password. 10.000 aman untuk paket **gratis** (batas CPU 10 ms). Di paket berbayar (Workers Paid) bisa dinaikkan sampai `100000`; password lama ikut diperkuat otomatis saat pemiliknya login. |

## Fasilitas Acara (pinjam-pakai sarpras)

Menu **🎪 Fasilitas Acara** dipakai untuk memesan tenda, sound system, karpet, kursi, dan barang lain untuk acara pesantren (pengajian akbar, imtihan, kunjungan wali santri, dan lainnya).

1. **Pesan:** semua akun bisa memesan barang dari **semua bagian**. Isi nama, jenis, tanggal mulai–selesai, lokasi, dan penanggung jawab acara. Katalog menampilkan sisa stok **kondisi Baik untuk tanggal itu**.
2. **Setujui:** setiap barang disetujui atau ditolak oleh **bagian pemilik barangnya** (atau Admin), misalnya tenda oleh Logistik dan karpet oleh Ta'mir. Angka kuning di menu menunjukkan barang yang menunggu persetujuan bagianmu.
3. **Diambil → Kembali:** bagian pemilik menandai barang diambil, lalu mencatat pengembaliannya: berapa yang Baik, Rusak, dan Hilang. Yang rusak atau hilang **otomatis dipindah** dari Baik di inventaris, dan keterangan barang mencatat acara penyebabnya.
4. **Status acara:** Diajukan → Disetujui → Diambil → Selesai (atau Ditolak / Dibatalkan), mengikuti status barang-barangnya.

**Aturan stok:**
- Barang yang sudah **disetujui** untuk suatu acara dicadangkan pada tanggal acara itu. Acara lain di tanggal yang bertabrakan tidak bisa memesan melebihi sisanya, sedangkan di tanggal lain stok tetap bebas.
- Barang yang sudah **diambil**, walaupun lebih awal dari tanggal acara, dihitung keluar sampai tanggal selesai acara. Kalau terlambat dikembalikan, tetap dihitung keluar sampai benar-benar kembali.
- Pinjaman biasa juga memperhitungkan pesanan acara. Pinjaman tanpa rencana kembali dianggap keluar sampai dikembalikan, jadi tidak boleh memakai stok yang sudah dipesan acara mendatang.
- Jumlah Baik sebuah barang tidak bisa diturunkan di bawah jumlah yang sudah dipinjam atau dipesan acara yang disetujui. Kalau pengembalian acara membuat stok kurang dari pesanan acara lain, muncul **peringatan**, dan bagian pemilik perlu menolak sebagian pesanan atau menambah stok.
- Barang yang sedang dipesan acara tidak bisa dihapus atau dipindah bagian.
- Klik ganda atau dua orang menekan tombol bersamaan tidak bisa membuat stok ganda: persetujuan, pengambilan, dan pengembalian dicek ulang di database.

**Batal & ubah:** pemesan atau Admin bisa membatalkan acara selama belum ada barang yang diambil. Pesanan yang sudah diajukan tidak bisa diubah, jadi batalkan lalu ajukan ulang. Admin bisa menghapus acara selama tidak ada barang yang masih di luar.

## Login Google (opsional)

Tombol **Masuk dengan Google** hanya muncul kalau dua hal ini sudah diatur. Login dengan password tetap selalu ada.

**1. Google Cloud Console** → *APIs & Services* → *Credentials* → buka OAuth Client `1063722689912-…`:
- **Authorized JavaScript origins:** `https://hisada-inventaris.216416.workers.dev`
- **Authorized redirect URIs:** `https://hisada-inventaris.216416.workers.dev/api/google/kembali`

  Kalau nanti memakai domain sendiri, tambahkan juga versi domain itu.
- **OAuth consent screen:** kalau statusnya *Testing*, hanya email yang dimasukkan ke *Test users* yang bisa login. Pilih **Publish app** supaya semua akun Google bisa.

**2. Client secret** disimpan sebagai **secret** Cloudflare, jangan ditulis di `wrangler.jsonc` atau di-commit:
- Lewat dashboard: Worker `hisada-inventaris` → **Settings** → **Variables and Secrets** → **Add** → tipe **Secret**, nama `GOOGLE_CLIENT_SECRET`, isi dengan client secret dari Google Console.
- Atau lewat laptop: `npx wrangler secret put GOOGLE_CLIENT_SECRET`, lalu tempel secret saat diminta.

**Cara pakai:**
- Login Google **hanya untuk akun yang sudah ada**. Orang baru tetap mendaftar lewat **Sign Up** dan disetujui Admin.
- Setelah login dengan password, klik **🔗 Hubungkan Google** di bawah nama (sidebar), lalu pilih akun Google. Mulai saat itu bisa langsung **Masuk dengan Google**.
- Admin juga bisa mengisi atau menghapus email Google akun bagian lewat tombol **✉ Email** di *Manajemen Akun*.
- Klik tombol Google di sidebar sekali lagi untuk **melepas** akun Google.
- Satu akun Google hanya bisa terhubung ke satu akun aplikasi. Akun yang dinonaktifkan tidak bisa masuk, baik lewat Google maupun password.

## Domain sendiri (opsional)

Supaya bisa dibuka lewat `amar.web-id.id`: domainnya harus dikelola DNS Cloudflare dulu. Setelah itu, buka Worker → **Settings** → **Domains & Routes** → **Add** → **Custom domain**.

## Bukti (link)

- Bukti barang dan peminjaman berupa **link**: simpan foto/dokumen di Google Drive atau Google Photos, lalu tempel link-nya. Setiap link diberi tanggal dokumentasi dan keterangan.
- Atur akses file di Drive menjadi **"Siapa saja yang memiliki link"** supaya Admin dan bagian bisa membukanya.
- Hanya link `http://` atau `https://` yang diterima, maksimal 500 karakter.
- File yang dulu sempat terunggah ke D1 (sebelum diganti link) tetap bisa dibuka dan dihapus.

## Riwayat aktivitas

Menu **🕘 Riwayat** mencatat siapa menambah, mengubah, menghapus, dan login, beserta waktunya.
- Admin dan Pimpinan melihat semua bagian. Akun bagian hanya melihat riwayat bagiannya sendiri. Pelapor dan Teknisi melihat aktivitasnya sendiri.
- Saat barang, peminjaman, bukti, atau acara dihapus, **salinan datanya** ikut disimpan di riwayat (kolom `data`, format JSON). Kalau ada yang terhapus tidak sengaja, datanya bisa dilihat di Console D1:

  ```sql
  SELECT waktu, nama_akun, aksi, objek, data FROM log_aktivitas
   WHERE data IS NOT NULL ORDER BY id DESC LIMIT 20;
  ```
- Akun bagian tidak bisa menghapus pinjaman yang masih berjalan. Tandai **Dikembalikan** dulu, atau minta Admin menghapusnya.

## Ekspor Excel

Tombol **⬇️ Ekspor Excel** di sidebar mengunduh file `.xlsx` berisi sheet Barang, Peminjaman, Fasilitas Acara, Bukti, dan Laporan Kerusakan (Admin mendapat sheet Akun juga). Isinya hanya data yang boleh dilihat akun tersebut.

## Cadangan (backup)

D1 menyimpan riwayat perubahan otomatis (**Time Travel**): di paket gratis 7 hari ke belakang, di paket berbayar 30 hari. Untuk cadangan jangka panjang, buat salinan rutin, misalnya **setiap Jumat**, dari laptop yang sudah `wrangler login`:

```bash
npx wrangler d1 export db_amaru --remote --output cadangan-2026-11-07.sql
```

Simpan file `.sql` itu di tempat aman, misalnya Google Drive milik pesantren. File ini berisi hash password, jadi **jangan dibagikan**.

**Mengembalikan data:**
- **Kurang dari 7 hari yang lalu** (Time Travel):

  ```bash
  npx wrangler d1 time-travel restore db_amaru --timestamp=2026-11-07T08:00:00+07:00
  ```
- **Dari file cadangan:** buat database D1 baru, jalankan `npx wrangler d1 execute <nama-db-baru> --remote --file cadangan-....sql`, lalu ganti `database_id` di `wrangler.jsonc`.

Ekspor Excel juga bisa menjadi arsip yang mudah dibaca, tapi tidak bisa dipakai untuk mengembalikan database.

## Keamanan

- Password disimpan dengan PBKDF2-SHA256 + salt acak, tidak bisa dibaca siapa pun termasuk Admin. Password minimal **8 karakter**.
- **Batas percobaan login:** setelah 5 kali salah untuk satu username (atau 20 kali dari satu alamat IP) dalam 15 menit, login ditolak sementara, walaupun password berikutnya benar. Pesan salahnya selalu "Username atau password salah", sehingga orang luar tidak bisa menebak username mana yang ada.
- **Ganti password:** tombol **🔑 Ganti Password** di sidebar. Setelah diganti, perangkat lain yang sedang login otomatis dikeluarkan.
- **Batas pendaftaran:** maksimal 30 pendaftaran per jam dari satu alamat IP (seluruh pondok biasanya satu IP). Username 3–50 karakter (huruf, angka, titik, garis bawah, strip) dan tidak boleh sama dengan akun lain walau beda huruf besar/kecil.
- **Lupa password (akun selain Admin):** Admin menekan **🔑 Reset** di *Manajemen Akun*, lalu mengisi password baru. Semua sesi akun itu berakhir dan blokir login-nya dibuka. Sampaikan password baru ke pemiliknya, lalu minta ia menggantinya sendiri.
- Login memakai cookie `HttpOnly` + `Secure` (tidak bisa dicuri lewat JavaScript), dan sesi berlaku 30 hari.
- Setiap aksi dicek di server: akun bagian hanya bisa melihat dan mengubah data bagiannya sendiri. Pelapor, Teknisi, dan Pimpinan hanya bisa memakai aksi yang diizinkan untuk perannya (daftar `AKSI_PERAN` di `worker.js`).
- Aturan stok dijaga dua kali, di `worker.js` dan oleh trigger D1. Yang bisa dipinjam hanya kondisi **Baik**, dan barang acara yang sedang diambil ikut dihitung.
- **Header keamanan** (`public/_headers`): halaman tidak bisa dibungkus iframe situs lain, dan script hanya boleh dari website sendiri, cdn.jsdelivr.net, dan cdnjs.cloudflare.com. Script dari CDN dicek keasliannya dengan `integrity` (SRI).
- Kode server (`src/`, `wrangler.jsonc`) tidak bisa diunduh dari website. Hanya isi `public/` yang tampil.

## Lupa password Admin

Dashboard Cloudflare → D1 → `db_amaru` → **Console**, lalu jalankan:

```sql
DELETE FROM akun WHERE role = 'admin';
```

**Segera** buka website lagi dan buat akun Admin baru di layar **Buat Akun Admin**. Selama Admin belum dibuat, siapa pun yang membuka website lebih dulu bisa menjadi Admin. Data barang, peminjaman, acara, dan riwayat tidak ikut terhapus.

## Cek data langsung

Di **Console** D1 bisa dijalankan, misalnya:

```sql
SELECT * FROM v_stok_barang;          -- stok, keluar (pinjam + acara), sisa di gudang
SELECT kode, peminjam, status FROM peminjaman;
```

## Uji di laptop

```bash
npm install
npx wrangler dev        # buka http://localhost:8787 (database D1 lokal, terpisah dari yang online)
```

## Data lama

Data dari versi sebelumnya (MySQL di cPanel, atau localStorage di GitHub Pages) **tidak otomatis pindah** ke D1, sehingga barang perlu diinput ulang.
