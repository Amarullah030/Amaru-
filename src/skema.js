/* =========================================================
   SKEMA DATABASE D1 (SQLite)
   ---------------------------------------------------------
   Dijalankan otomatis oleh worker.js pada permintaan pertama.
   Setiap migrasi hanya jalan sekali (dicatat di _versi_skema).
   Menambah perubahan? Tambahkan migrasi BARU di bawah,
   jangan mengubah migrasi yang sudah ada.
   ========================================================= */

/* Waktu sekarang dalam WIB, format "YYYY-MM-DD HH:MM:SS" */
const SEKARANG_WIB = "(datetime('now', '+7 hours'))";

/* Kolom yang menunjuk ke akun (dicadangkan saat tabel akun dibangun ulang) */
const REF_AKUN = [
  ["barang", "dibuat_oleh"],
  ["barang", "diubah_oleh"],
  ["peminjaman", "dicatat_oleh"],
  ["dokumentasi", "diunggah_oleh"],
  ["acara", "dibuat_oleh"],
  ["acara_barang", "diputus_oleh"],
  ["log_aktivitas", "akun_id"]
];

export const MIGRASI = [
  {
    versi: 1,
    nama: "skema awal",
    sql: [
      /* ---------- Bagian ---------- */
      `CREATE TABLE IF NOT EXISTS bagian (
        id   INTEGER PRIMARY KEY,
        kode TEXT NOT NULL UNIQUE,      -- awalan nomor barang, mis. LOG
        nama TEXT NOT NULL UNIQUE
      )`,

      `INSERT OR IGNORE INTO bagian (id, kode, nama) VALUES
        (1, 'LOG', 'Logistik'),
        (2, 'BHS', 'Bahasa'),
        (3, 'KES', 'Kesehatan'),
        (4, 'TMR', 'Ta''mir Masjid'),
        (5, 'KAM', 'Keamanan'),
        (6, 'PRM', 'Pramuka'),
        (7, 'OLR', 'Olahraga'),
        (8, 'DWH', 'Dewan Harian'),
        (9, 'DAP', 'Dapur'),
        (10, 'KSN', 'Kesenian')`,

      /* ---------- Akun ---------- */
      `CREATE TABLE IF NOT EXISTS akun (
        id            INTEGER PRIMARY KEY,
        username      TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,          -- PBKDF2-SHA256
        nama          TEXT NOT NULL,
        role          TEXT NOT NULL DEFAULT 'bagian'
                      CHECK (role IN ('admin', 'bagian')),
        bagian_id     INTEGER REFERENCES bagian (id),
        status        TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'approved', 'rejected')),
        created_at    TEXT NOT NULL DEFAULT ${SEKARANG_WIB},
        updated_at    TEXT NOT NULL DEFAULT ${SEKARANG_WIB},

        -- Akun bagian wajib punya bagian, Admin tidak
        CHECK (
          (role = 'admin'  AND bagian_id IS NULL) OR
          (role = 'bagian' AND bagian_id IS NOT NULL)
        )
      )`,

      /* ---------- Sesi login ---------- */
      `CREATE TABLE IF NOT EXISTS sesi (
        token_hash  TEXT PRIMARY KEY,         -- SHA-256 dari token cookie
        akun_id     INTEGER NOT NULL REFERENCES akun (id) ON DELETE CASCADE,
        kadaluarsa  TEXT NOT NULL,
        created_at  TEXT NOT NULL DEFAULT ${SEKARANG_WIB}
      )`,

      `CREATE INDEX IF NOT EXISTS idx_sesi_akun ON sesi (akun_id)`,

      /* ---------- Barang ---------- */
      `CREATE TABLE IF NOT EXISTS barang (
        id                  INTEGER PRIMARY KEY,
        kode                TEXT NOT NULL UNIQUE,     -- mis. LOG-001
        bagian_id           INTEGER NOT NULL REFERENCES bagian (id),
        nama                TEXT NOT NULL CHECK (length(trim(nama)) > 0),
        jumlah_baik         INTEGER NOT NULL DEFAULT 0 CHECK (jumlah_baik >= 0),
        jumlah_kurang_baik  INTEGER NOT NULL DEFAULT 0 CHECK (jumlah_kurang_baik >= 0),
        jumlah_rusak_berat  INTEGER NOT NULL DEFAULT 0 CHECK (jumlah_rusak_berat >= 0),
        jumlah_hilang       INTEGER NOT NULL DEFAULT 0 CHECK (jumlah_hilang >= 0),
        keterangan          TEXT,
        dibuat_oleh         INTEGER REFERENCES akun (id) ON DELETE SET NULL,
        diubah_oleh         INTEGER REFERENCES akun (id) ON DELETE SET NULL,
        created_at          TEXT NOT NULL DEFAULT ${SEKARANG_WIB},
        updated_at          TEXT NOT NULL DEFAULT ${SEKARANG_WIB}
      )`,

      `CREATE INDEX IF NOT EXISTS idx_barang_bagian ON barang (bagian_id)`,

      /* ---------- Peminjaman ---------- */
      `CREATE TABLE IF NOT EXISTS peminjaman (
        id               INTEGER PRIMARY KEY,
        kode             TEXT NOT NULL UNIQUE,        -- mis. PJM-001
        barang_id        INTEGER REFERENCES barang (id) ON DELETE SET NULL,
        kode_barang      TEXT,                        -- salinan saat dipinjam
        nama_barang      TEXT NOT NULL,
        bagian_id        INTEGER NOT NULL REFERENCES bagian (id),
        jumlah           INTEGER NOT NULL CHECK (jumlah > 0),
        peminjam         TEXT NOT NULL,
        waktu_pinjam     TEXT NOT NULL,               -- "YYYY-MM-DD HH:MM:SS" WIB
        rencana_kembali  TEXT,                        -- "YYYY-MM-DD"
        status           TEXT NOT NULL DEFAULT 'Dipinjam'
                         CHECK (status IN ('Dipinjam', 'Dikembalikan')),
        waktu_kembali    TEXT,
        keterangan       TEXT,
        dicatat_oleh     INTEGER REFERENCES akun (id) ON DELETE SET NULL,
        created_at       TEXT NOT NULL DEFAULT ${SEKARANG_WIB},
        updated_at       TEXT NOT NULL DEFAULT ${SEKARANG_WIB},

        CHECK (
          rencana_kembali IS NULL OR
          rencana_kembali >= substr(waktu_pinjam, 1, 10)
        ),

        CHECK (
          (status = 'Dipinjam'     AND waktu_kembali IS NULL) OR
          (status = 'Dikembalikan' AND waktu_kembali IS NOT NULL
                                   AND waktu_kembali >= waktu_pinjam)
        )
      )`,

      `CREATE INDEX IF NOT EXISTS idx_peminjaman_barang ON peminjaman (barang_id, status)`,
      `CREATE INDEX IF NOT EXISTS idx_peminjaman_bagian ON peminjaman (bagian_id)`,

      /* ---------- Dokumentasi / bukti ---------- */
      `CREATE TABLE IF NOT EXISTS dokumentasi (
        id             INTEGER PRIMARY KEY,
        barang_id      INTEGER REFERENCES barang (id) ON DELETE CASCADE,
        peminjaman_id  INTEGER REFERENCES peminjaman (id) ON DELETE CASCADE,
        tipe           TEXT NOT NULL CHECK (tipe IN ('gambar', 'file', 'link')),
        nama_asli      TEXT,
        mime           TEXT,
        ukuran         INTEGER,
        url            TEXT,
        tanggal        TEXT NOT NULL,                 -- tanggal dokumentasi
        keterangan     TEXT,
        diunggah_oleh  INTEGER REFERENCES akun (id) ON DELETE SET NULL,
        created_at     TEXT NOT NULL DEFAULT ${SEKARANG_WIB},

        -- Milik barang ATAU peminjaman (tepat satu)
        CHECK ((barang_id IS NULL) <> (peminjaman_id IS NULL)),

        -- Link wajib punya url, upload tidak
        CHECK (
          (tipe = 'link' AND url IS NOT NULL) OR
          (tipe IN ('gambar', 'file') AND url IS NULL)
        )
      )`,

      `CREATE INDEX IF NOT EXISTS idx_dok_barang ON dokumentasi (barang_id)`,
      `CREATE INDEX IF NOT EXISTS idx_dok_peminjaman ON dokumentasi (peminjaman_id)`,

      /* Isi file disimpan terpisah supaya daftar bukti tetap ringan */
      `CREATE TABLE IF NOT EXISTS dokumentasi_file (
        dokumentasi_id  INTEGER PRIMARY KEY
                        REFERENCES dokumentasi (id) ON DELETE CASCADE,
        isi             BLOB NOT NULL
      )`,

      /* ---------- Penjaga stok (sama dengan aturan di worker.js) ----------
         Hanya barang kondisi Baik yang bisa dipinjam. */
      `CREATE TRIGGER IF NOT EXISTS trg_peminjaman_cek_stok_tambah
       BEFORE INSERT ON peminjaman
       FOR EACH ROW
       WHEN NEW.barang_id IS NOT NULL AND NEW.status = 'Dipinjam'
         AND NEW.jumlah > (
           SELECT jumlah_baik FROM barang WHERE id = NEW.barang_id
         ) - (
           SELECT COALESCE(SUM(jumlah), 0) FROM peminjaman
            WHERE barang_id = NEW.barang_id AND status = 'Dipinjam'
         )
       BEGIN
         SELECT RAISE(ABORT, 'Stok tidak cukup untuk dipinjam.');
       END`,

      `CREATE TRIGGER IF NOT EXISTS trg_peminjaman_cek_stok_ubah
       BEFORE UPDATE OF barang_id, jumlah, status ON peminjaman
       FOR EACH ROW
       WHEN NEW.barang_id IS NOT NULL AND NEW.status = 'Dipinjam'
         AND NEW.jumlah > (
           SELECT jumlah_baik FROM barang WHERE id = NEW.barang_id
         ) - (
           SELECT COALESCE(SUM(jumlah), 0) FROM peminjaman
            WHERE barang_id = NEW.barang_id AND status = 'Dipinjam'
              AND id <> OLD.id
         )
       BEGIN
         SELECT RAISE(ABORT, 'Stok tidak cukup untuk dipinjam.');
       END`,

      `CREATE TRIGGER IF NOT EXISTS trg_barang_pindah_saat_dipinjam
       BEFORE UPDATE OF bagian_id ON barang
       FOR EACH ROW
       WHEN NEW.bagian_id <> OLD.bagian_id AND EXISTS (
         SELECT 1 FROM peminjaman
          WHERE barang_id = OLD.id AND status = 'Dipinjam'
       )
       BEGIN
         SELECT RAISE(ABORT, 'Barang masih dipinjam, kembalikan dulu sebelum pindah bagian.');
       END`,

      `CREATE TRIGGER IF NOT EXISTS trg_barang_baik_kurang_dari_dipinjam
       BEFORE UPDATE OF jumlah_baik ON barang
       FOR EACH ROW
       WHEN NEW.jumlah_baik < (
         SELECT COALESCE(SUM(jumlah), 0) FROM peminjaman
          WHERE barang_id = OLD.id AND status = 'Dipinjam'
       )
       BEGIN
         SELECT RAISE(ABORT, 'Jumlah Baik tidak boleh kurang dari jumlah yang dipinjam.');
       END`,

      `CREATE TRIGGER IF NOT EXISTS trg_barang_hapus_saat_dipinjam
       BEFORE DELETE ON barang
       FOR EACH ROW
       WHEN EXISTS (
         SELECT 1 FROM peminjaman
          WHERE barang_id = OLD.id AND status = 'Dipinjam'
       )
       BEGIN
         SELECT RAISE(ABORT, 'Barang masih dipinjam, kembalikan dulu sebelum dihapus.');
       END`,

      /* ---------- View untuk dicek di dashboard D1 ---------- */
      `CREATE VIEW IF NOT EXISTS v_stok_barang AS
       SELECT
         b.id, b.kode, b.nama, bg.nama AS nama_bagian,
         b.jumlah_baik, b.jumlah_kurang_baik,
         b.jumlah_rusak_berat, b.jumlah_hilang,
         b.jumlah_baik + b.jumlah_kurang_baik
           + b.jumlah_rusak_berat + b.jumlah_hilang AS total,
         COALESCE(p.dipinjam, 0) AS dipinjam,
         MAX(b.jumlah_baik - COALESCE(p.dipinjam, 0), 0) AS tersedia
       FROM barang b
       JOIN bagian bg ON bg.id = b.bagian_id
       LEFT JOIN (
         SELECT barang_id, SUM(jumlah) AS dipinjam
           FROM peminjaman
          WHERE status = 'Dipinjam'
          GROUP BY barang_id
       ) p ON p.barang_id = b.id`
    ]
  },
  {
    versi: 2,
    nama: "login Google",
    sql: [
      /* Email Google yang terhubung ke akun (huruf kecil semua).
         Satu email hanya boleh terhubung ke satu akun. */
      `ALTER TABLE akun ADD COLUMN email TEXT`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_akun_email ON akun (email)`
    ]
  },
  {
    versi: 3,
    nama: "pinjam-pakai fasilitas acara",
    sql: [
      /* Acara (pengajian akbar, imtihan, kunjungan wali santri, ...) */
      `CREATE TABLE IF NOT EXISTS acara (
        id                INTEGER PRIMARY KEY,
        kode              TEXT NOT NULL UNIQUE,            -- mis. ACR-001
        nama              TEXT NOT NULL CHECK (length(trim(nama)) > 0),
        jenis             TEXT NOT NULL,
        tanggal_mulai     TEXT NOT NULL,                   -- "YYYY-MM-DD"
        tanggal_selesai   TEXT NOT NULL,
        lokasi            TEXT,
        penanggung_jawab  TEXT NOT NULL,
        bagian_id         INTEGER REFERENCES bagian (id),  -- bagian pemesan (kosong = Admin)
        catatan           TEXT,
        dibatalkan        INTEGER NOT NULL DEFAULT 0 CHECK (dibatalkan IN (0, 1)),
        dibuat_oleh       INTEGER REFERENCES akun (id) ON DELETE SET NULL,
        created_at        TEXT NOT NULL DEFAULT ${SEKARANG_WIB},
        updated_at        TEXT NOT NULL DEFAULT ${SEKARANG_WIB},

        CHECK (tanggal_selesai >= tanggal_mulai)
      )`,

      `CREATE INDEX IF NOT EXISTS idx_acara_tanggal ON acara (tanggal_mulai, tanggal_selesai)`,

      /* Barang yang dipesan untuk satu acara. Disetujui per barang
         oleh bagian pemiliknya (atau Admin). */
      `CREATE TABLE IF NOT EXISTS acara_barang (
        id               INTEGER PRIMARY KEY,
        acara_id         INTEGER NOT NULL REFERENCES acara (id) ON DELETE CASCADE,
        barang_id        INTEGER REFERENCES barang (id) ON DELETE SET NULL,
        kode_barang      TEXT,                              -- salinan saat dipesan
        nama_barang      TEXT NOT NULL,
        bagian_id        INTEGER NOT NULL REFERENCES bagian (id),  -- pemilik barang
        jumlah           INTEGER NOT NULL CHECK (jumlah > 0),
        status           TEXT NOT NULL DEFAULT 'Menunggu'
                         CHECK (status IN ('Menunggu', 'Disetujui', 'Ditolak', 'Diambil', 'Kembali')),
        alasan_tolak     TEXT,
        diputus_oleh     INTEGER REFERENCES akun (id) ON DELETE SET NULL,
        waktu_putus      TEXT,
        waktu_ambil      TEXT,
        waktu_kembali    TEXT,
        kembali_baik     INTEGER,
        kembali_rusak    INTEGER,
        kembali_hilang   INTEGER,
        catatan_kembali  TEXT,

        -- Pengembalian wajib lengkap: Baik + Rusak + Hilang = jumlah
        CHECK (
          status <> 'Kembali' OR (
            kembali_baik >= 0 AND kembali_rusak >= 0 AND kembali_hilang >= 0
            AND kembali_baik + kembali_rusak + kembali_hilang = jumlah
          )
        )
      )`,

      `CREATE INDEX IF NOT EXISTS idx_acara_barang_acara ON acara_barang (acara_id)`,
      `CREATE INDEX IF NOT EXISTS idx_acara_barang_barang ON acara_barang (barang_id, status)`
    ]
  },
  {
    versi: 4,
    nama: "keamanan login, riwayat, penjaga stok acara",
    sql: [
      /* Percobaan login yang salah (untuk membatasi tebak password).
         kunci = "u:<username>" atau "ip:<alamat IP>" */
      `CREATE TABLE IF NOT EXISTS login_gagal (
        id     INTEGER PRIMARY KEY,
        kunci  TEXT NOT NULL,
        waktu  TEXT NOT NULL
      )`,

      `CREATE INDEX IF NOT EXISTS idx_login_gagal ON login_gagal (kunci, waktu)`,

      /* Riwayat aktivitas: siapa mengubah apa, kapan.
         bagian_id = bagian pemilik data (untuk menyaring tampilan).
         data = salinan data (JSON) saat dihapus. */
      `CREATE TABLE IF NOT EXISTS log_aktivitas (
        id          INTEGER PRIMARY KEY,
        waktu       TEXT NOT NULL DEFAULT ${SEKARANG_WIB},
        akun_id     INTEGER REFERENCES akun (id) ON DELETE SET NULL,
        nama_akun   TEXT,
        bagian_id   INTEGER REFERENCES bagian (id),
        aksi        TEXT NOT NULL,
        objek       TEXT,
        keterangan  TEXT,
        data        TEXT
      )`,

      `CREATE INDEX IF NOT EXISTS idx_log_bagian ON log_aktivitas (bagian_id, id)`,

      /* ---------- Penjaga stok: barang acara yang Diambil ikut dihitung ----------
         "Keluar" = pinjaman biasa Dipinjam + barang acara Diambil */
      `DROP TRIGGER IF EXISTS trg_peminjaman_cek_stok_tambah`,
      `DROP TRIGGER IF EXISTS trg_peminjaman_cek_stok_ubah`,
      `DROP TRIGGER IF EXISTS trg_barang_pindah_saat_dipinjam`,
      `DROP TRIGGER IF EXISTS trg_barang_baik_kurang_dari_dipinjam`,
      `DROP TRIGGER IF EXISTS trg_barang_hapus_saat_dipinjam`,

      `CREATE TRIGGER trg_peminjaman_cek_stok_tambah
       BEFORE INSERT ON peminjaman
       FOR EACH ROW
       WHEN NEW.barang_id IS NOT NULL AND NEW.status = 'Dipinjam'
         AND NEW.jumlah > (
           SELECT jumlah_baik FROM barang WHERE id = NEW.barang_id
         ) - ${keluar("NEW.barang_id")}
       BEGIN
         SELECT RAISE(ABORT, 'Stok tidak cukup untuk dipinjam.');
       END`,

      `CREATE TRIGGER trg_peminjaman_cek_stok_ubah
       BEFORE UPDATE OF barang_id, jumlah, status ON peminjaman
       FOR EACH ROW
       WHEN NEW.barang_id IS NOT NULL AND NEW.status = 'Dipinjam'
         AND NEW.jumlah > (
           SELECT jumlah_baik FROM barang WHERE id = NEW.barang_id
         ) - ${keluar("NEW.barang_id", "OLD.id")}
       BEGIN
         SELECT RAISE(ABORT, 'Stok tidak cukup untuk dipinjam.');
       END`,

      `CREATE TRIGGER trg_barang_pindah_saat_dipinjam
       BEFORE UPDATE OF bagian_id ON barang
       FOR EACH ROW
       WHEN NEW.bagian_id <> OLD.bagian_id AND ${keluar("OLD.id")} > 0
       BEGIN
         SELECT RAISE(ABORT, 'Barang masih dipinjam, kembalikan dulu sebelum pindah bagian.');
       END`,

      `CREATE TRIGGER trg_barang_baik_kurang_dari_dipinjam
       BEFORE UPDATE OF jumlah_baik ON barang
       FOR EACH ROW
       WHEN NEW.jumlah_baik < ${keluar("OLD.id")}
       BEGIN
         SELECT RAISE(ABORT, 'Jumlah Baik tidak boleh kurang dari jumlah yang dipinjam.');
       END`,

      `CREATE TRIGGER trg_barang_hapus_saat_dipinjam
       BEFORE DELETE ON barang
       FOR EACH ROW
       WHEN ${keluar("OLD.id")} > 0
       BEGIN
         SELECT RAISE(ABORT, 'Barang masih dipinjam, kembalikan dulu sebelum dihapus.');
       END`,

      /* Barang acara hanya boleh berpindah status sesuai alur:
         Menunggu → Disetujui/Ditolak, Disetujui → Diambil/Ditolak,
         Diambil → Kembali. Mencegah dua klik bersamaan saling menimpa. */
      `CREATE TRIGGER IF NOT EXISTS trg_acara_barang_alur
       BEFORE UPDATE OF status ON acara_barang
       FOR EACH ROW
       WHEN NEW.status <> OLD.status AND NOT (
         (OLD.status = 'Menunggu'  AND NEW.status IN ('Disetujui', 'Ditolak')) OR
         (OLD.status = 'Disetujui' AND NEW.status IN ('Diambil', 'Ditolak')) OR
         (OLD.status = 'Diambil'   AND NEW.status = 'Kembali')
       )
       BEGIN
         SELECT RAISE(ABORT, 'Status barang acara sudah berubah. Muat ulang halaman.');
       END`,

      /* Barang acara hanya bisa diambil kalau memang ada di gudang */
      `CREATE TRIGGER IF NOT EXISTS trg_acara_barang_ambil
       BEFORE UPDATE OF status ON acara_barang
       FOR EACH ROW
       WHEN NEW.status = 'Diambil' AND OLD.status <> 'Diambil'
         AND NEW.barang_id IS NOT NULL
         AND NEW.jumlah > (
           SELECT jumlah_baik FROM barang WHERE id = NEW.barang_id
         ) - ${keluar("NEW.barang_id")}
       BEGIN
         SELECT RAISE(ABORT, 'Barang di gudang tidak cukup untuk diambil.');
       END`,

      `DROP VIEW IF EXISTS v_stok_barang`,

      `CREATE VIEW v_stok_barang AS
       SELECT
         b.id, b.kode, b.nama, bg.nama AS nama_bagian,
         b.jumlah_baik, b.jumlah_kurang_baik,
         b.jumlah_rusak_berat, b.jumlah_hilang,
         b.jumlah_baik + b.jumlah_kurang_baik
           + b.jumlah_rusak_berat + b.jumlah_hilang AS total,
         ${keluar("b.id")} AS keluar,
         MAX(b.jumlah_baik - ${keluar("b.id")}, 0) AS di_gudang
       FROM barang b
       JOIN bagian bg ON bg.id = b.bagian_id`
    ]
  },
  {
    versi: 5,
    nama: "peran pelapor/teknisi/pimpinan, laporan kerusakan",
    sql: [
      /* ---------- Tabel akun dibangun ulang ----------
         SQLite tidak bisa mengubah CHECK peran, jadi tabelnya dibuat
         ulang. Menghapus tabel lama ikut menghapus sesi (CASCADE) dan
         mengosongkan kolom "oleh" (SET NULL), maka semuanya dicadangkan
         dulu lalu dikembalikan. */
      `DROP TABLE IF EXISTS _cadangan_sesi`,
      `CREATE TABLE _cadangan_sesi AS SELECT * FROM sesi`,
      `DROP TABLE IF EXISTS _cadangan_ref`,
      `CREATE TABLE _cadangan_ref (tabel TEXT, baris INTEGER, kolom TEXT, nilai INTEGER)`,
      ...REF_AKUN.map(([tabel, kolom]) =>
        `INSERT INTO _cadangan_ref (tabel, baris, kolom, nilai)
         SELECT '${tabel}', id, '${kolom}', ${kolom} FROM ${tabel} WHERE ${kolom} IS NOT NULL`
      ),

      `CREATE TABLE akun_baru (
        id            INTEGER PRIMARY KEY,
        username      TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,          -- PBKDF2-SHA256
        nama          TEXT NOT NULL,
        role          TEXT NOT NULL DEFAULT 'bagian'
                      CHECK (role IN ('admin', 'bagian', 'pelapor', 'teknisi', 'pimpinan')),
        bagian_id     INTEGER REFERENCES bagian (id),
        status        TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'approved', 'rejected')),
        created_at    TEXT NOT NULL DEFAULT ${SEKARANG_WIB},
        updated_at    TEXT NOT NULL DEFAULT ${SEKARANG_WIB},
        email         TEXT,
        keterangan    TEXT,                   -- kamar/kelas (pelapor) atau jabatan

        -- Hanya akun bagian yang punya bagian
        CHECK (
          (role = 'bagian'  AND bagian_id IS NOT NULL) OR
          (role <> 'bagian' AND bagian_id IS NULL)
        )
      )`,

      `INSERT INTO akun_baru
         (id, username, password_hash, nama, role, bagian_id, status, created_at, updated_at, email)
       SELECT id, username, password_hash, nama, role, bagian_id, status, created_at, updated_at, email
         FROM akun`,

      `DROP TABLE akun`,
      `ALTER TABLE akun_baru RENAME TO akun`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_akun_email ON akun (email)`,

      `INSERT INTO sesi SELECT * FROM _cadangan_sesi`,
      ...REF_AKUN.map(([tabel, kolom]) =>
        `UPDATE ${tabel}
            SET ${kolom} = (SELECT c.nilai FROM _cadangan_ref c
                             WHERE c.tabel = '${tabel}' AND c.kolom = '${kolom}' AND c.baris = ${tabel}.id)
          WHERE id IN (SELECT c.baris FROM _cadangan_ref c
                        WHERE c.tabel = '${tabel}' AND c.kolom = '${kolom}')`
      ),
      `DROP TABLE _cadangan_sesi`,
      `DROP TABLE _cadangan_ref`,

      /* ---------- Laporan kerusakan ----------
         jenis "barang"    = barang di inventaris (stok ikut berubah)
         jenis "fasilitas" = di luar inventaris (WC, pintu, atap, ...)
         Alur: Menunggu → Diverifikasi → (Diproses) → Selesai,
               atau Menunggu → Ditolak. */
      `CREATE TABLE IF NOT EXISTS laporan_kerusakan (
        id               INTEGER PRIMARY KEY,
        kode             TEXT NOT NULL UNIQUE,            -- mis. LPR-2026-001
        jenis            TEXT NOT NULL CHECK (jenis IN ('barang', 'fasilitas')),
        barang_id        INTEGER REFERENCES barang (id) ON DELETE SET NULL,
        kode_barang      TEXT,                            -- salinan saat dilapor
        nama_objek       TEXT NOT NULL CHECK (length(trim(nama_objek)) > 0),
        bagian_id        INTEGER REFERENCES bagian (id),  -- pemilik barang (fasilitas: kosong)
        lokasi           TEXT,
        jumlah           INTEGER NOT NULL DEFAULT 1 CHECK (jumlah > 0),
        tingkat          TEXT NOT NULL CHECK (tingkat IN ('Ringan', 'Berat')),
        deskripsi        TEXT NOT NULL CHECK (length(trim(deskripsi)) > 0),
        foto_url         TEXT,
        status           TEXT NOT NULL DEFAULT 'Menunggu'
                         CHECK (status IN ('Menunggu', 'Diverifikasi', 'Diproses', 'Selesai', 'Ditolak')),
        hasil            TEXT CHECK (hasil IS NULL OR hasil IN ('Diperbaiki', 'Tidak bisa diperbaiki', 'Hilang')),
        stok_dipindah    INTEGER NOT NULL DEFAULT 0 CHECK (stok_dipindah IN (0, 1)),
        alasan_tolak     TEXT,
        catatan_petugas  TEXT,
        pelapor_id       INTEGER REFERENCES akun (id) ON DELETE SET NULL,
        nama_pelapor     TEXT NOT NULL,
        petugas_id       INTEGER REFERENCES akun (id) ON DELETE SET NULL,
        nama_petugas     TEXT,
        waktu_lapor      TEXT NOT NULL DEFAULT ${SEKARANG_WIB},
        waktu_verifikasi TEXT,
        waktu_proses     TEXT,
        waktu_selesai    TEXT,
        waktu_tolak      TEXT,
        updated_at       TEXT NOT NULL DEFAULT ${SEKARANG_WIB},

        CHECK (jenis = 'fasilitas' OR kode_barang IS NOT NULL),
        CHECK (status <> 'Selesai' OR hasil IS NOT NULL),
        CHECK (status <> 'Ditolak' OR length(trim(alasan_tolak)) > 0)
      )`,

      `CREATE INDEX IF NOT EXISTS idx_laporan_status ON laporan_kerusakan (status, id)`,
      `CREATE INDEX IF NOT EXISTS idx_laporan_bagian ON laporan_kerusakan (bagian_id, id)`,
      `CREATE INDEX IF NOT EXISTS idx_laporan_pelapor ON laporan_kerusakan (pelapor_id, id)`,

      /* Status hanya boleh maju sesuai alur (dua klik bersamaan
         tidak bisa saling menimpa) */
      `CREATE TRIGGER IF NOT EXISTS trg_laporan_alur
       BEFORE UPDATE OF status ON laporan_kerusakan
       FOR EACH ROW
       WHEN NEW.status <> OLD.status AND NOT (
         (OLD.status = 'Menunggu'     AND NEW.status IN ('Diverifikasi', 'Ditolak')) OR
         (OLD.status = 'Diverifikasi' AND NEW.status IN ('Diproses', 'Selesai')) OR
         (OLD.status = 'Diproses'     AND NEW.status = 'Selesai')
       )
       BEGIN
         SELECT RAISE(ABORT, 'Status laporan sudah berubah. Muat ulang halaman.');
       END`
    ]
  }
];

/* SQL jumlah barang yang sedang keluar (pinjaman biasa + barang acara
   yang Diambil). abaikanPinjam = id peminjaman yang tidak dihitung. */
function keluar(barang, abaikanPinjam = null) {
  return `(
    (SELECT COALESCE(SUM(p.jumlah), 0) FROM peminjaman p
      WHERE p.barang_id = ${barang} AND p.status = 'Dipinjam'
        ${abaikanPinjam ? `AND p.id <> ${abaikanPinjam}` : ""})
    +
    (SELECT COALESCE(SUM(ab.jumlah), 0) FROM acara_barang ab
       JOIN acara a ON a.id = ab.acara_id
      WHERE ab.barang_id = ${barang} AND ab.status = 'Diambil'
        AND a.dibatalkan = 0)
  )`;
}

/* Jalankan migrasi yang belum pernah dijalankan */
export async function siapkanSkema(db) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS _versi_skema (
        versi      INTEGER PRIMARY KEY,
        nama       TEXT NOT NULL,
        dijalankan TEXT NOT NULL DEFAULT ${SEKARANG_WIB}
      )`
    )
    .run();

  const sudah = await db
    .prepare("SELECT versi FROM _versi_skema")
    .all();

  const versiSudah = new Set(
    sudah.results.map(baris => baris.versi)
  );

  for (const migrasi of MIGRASI) {
    if (versiSudah.has(migrasi.versi)) {
      continue;
    }

    /* Satu batch = satu transaksi: semua berhasil atau batal semua */
    await db.batch([
      ...migrasi.sql.map(sql => db.prepare(sql)),
      db
        .prepare("INSERT OR IGNORE INTO _versi_skema (versi, nama) VALUES (?, ?)")
        .bind(migrasi.versi, migrasi.nama)
    ]);
  }
}
