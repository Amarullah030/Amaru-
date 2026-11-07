# Cara Pasang — HISADA Inventaris (Cloudflare Workers + D1)

Aplikasi ini berjalan di **Cloudflare Workers**: tampilan (folder `public/`) dan API (`src/worker.js`) ada di satu Worker, dan semua data, termasuk foto/PDF bukti, disimpan di database **D1**. Tidak perlu hosting PHP atau MySQL.

Paket **gratis** Cloudflare sudah cukup: 100.000 permintaan/hari dan D1 5 GB.

## Isi repo

```
public/            ← tampilan: index.html, style.css, script.js, acara.js, animasi.js, image1.png
src/worker.js      ← API (login, barang, peminjaman, akun, bukti)
src/acara.js       ← fitur pinjam-pakai fasilitas acara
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

Buka alamat Worker-nya. Yang pertama muncul adalah layar **Buat Akun Admin**. Buat admin, lalu login. Akun bagian mendaftar lewat **Sign Up**, lalu disetujui Admin di menu **Manajemen Akun**.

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
- Pinjaman biasa juga memperhitungkan pesanan acara. Pinjaman tanpa rencana kembali dianggap keluar sampai dikembalikan, jadi tidak boleh memakai stok yang sudah dipesan acara mendatang.
- Barang yang sedang dipesan acara tidak bisa dihapus atau dipindah bagian.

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

## Bukti (foto / PDF / link)

- **Barang:** foto (JPG/PNG/WebP). **Peminjaman:** foto, PDF, atau link.
- Maksimal **1,5 MB per file** (batas baris D1 2 MB). Foto otomatis dikecilkan di browser, jadi biasanya jauh di bawah itu.
- File disimpan di D1 dan hanya bisa dibuka setelah login, oleh bagian pemiliknya atau Admin.

## Keamanan

- Password disimpan dengan PBKDF2-SHA256 + salt acak, tidak bisa dibaca siapa pun termasuk Admin.
- Login memakai cookie `HttpOnly` + `Secure` (tidak bisa dicuri lewat JavaScript), dan sesi berlaku 30 hari.
- Setiap aksi dicek di server: akun bagian hanya bisa melihat dan mengubah data bagiannya sendiri.
- Aturan stok dijaga dua kali, di `worker.js` dan oleh trigger D1: yang bisa dipinjam hanya kondisi **Baik**.
- Kode server (`src/`, `wrangler.jsonc`) tidak bisa diunduh dari website. Hanya isi `public/` yang tampil.

## Lupa password Admin

Dashboard Cloudflare → D1 → `db_amaru` → **Console**, lalu jalankan:

```sql
DELETE FROM akun WHERE role = 'admin';
```

Buka website lagi, maka layar **Buat Akun Admin** muncul kembali. Data barang dan peminjaman tidak ikut terhapus.

## Cek data langsung

Di **Console** D1 bisa dijalankan, misalnya:

```sql
SELECT * FROM v_stok_barang;          -- stok, dipinjam, tersedia per barang
SELECT kode, peminjam, status FROM peminjaman;
```

## Uji di laptop

```bash
npm install
npx wrangler dev        # buka http://localhost:8787 (database D1 lokal, terpisah dari yang online)
```

## Data lama

Data dari versi sebelumnya (MySQL di cPanel, atau localStorage di GitHub Pages) **tidak otomatis pindah** ke D1, sehingga barang perlu diinput ulang.
