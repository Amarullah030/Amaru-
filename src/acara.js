/* =========================================================
   PINJAM-PAKAI FASILITAS ACARA
   ---------------------------------------------------------
   Pesan sarpras (tenda, sound system, karpet, kursi, ...)
   untuk acara pesantren: pengajian akbar, imtihan,
   kunjungan wali santri, dan lainnya.

   Alur per barang (disetujui bagian pemilik barang / Admin):
     Menunggu → Disetujui → Diambil → Kembali
              ↘ Ditolak
   Status acara dihitung dari status barang-barangnya,
   kecuali Dibatalkan (oleh pemesan / Admin, sebelum diambil).

   Stok dikunci per tanggal: barang yang Disetujui/Diambil
   untuk acara lain di tanggal yang bertabrakan ikut mengurangi
   jumlah yang bisa dipesan / dipinjam.
   ========================================================= */

export const JENIS_ACARA = [
  "Pengajian Akbar",
  "Imtihan",
  "Kunjungan Wali Santri",
  "Lainnya"
];

const STATUS_AKTIF = ["Menunggu", "Disetujui", "Diambil"];

/* Status acara dari status barang-barangnya */
export function statusAcara(acara, items) {
  if (acara.dibatalkan) {
    return "Dibatalkan";
  }

  const aktif = items.filter(item => item.status !== "Ditolak");

  if (items.length > 0 && aktif.length === 0) {
    return "Ditolak";
  }

  if (aktif.some(item => item.status === "Menunggu")) {
    return "Diajukan";
  }

  if (aktif.length > 0 && aktif.every(item => item.status === "Kembali")) {
    return "Selesai";
  }

  if (aktif.some(item => item.status === "Diambil" || item.status === "Kembali")) {
    return "Diambil";
  }

  return "Disetujui";
}

/* SQL jumlah yang sudah terpakai satu barang (b.id) pada rentang tanggal.
   Parameter bernomor: ?1 hari ini, ?2 dari, ?3 sampai,
   ?4 id peminjaman yang diabaikan, ?5 id barang-acara yang diabaikan.

   - Pinjaman biasa yang masih keluar dihitung, kecuali yang
     dijadwalkan kembali sebelum rentang dimulai (dan belum terlambat).
   - Barang acara Disetujui/Diambil di tanggal yang bertabrakan dihitung.
     Barang acara yang terlambat kembali dihitung terus sampai kembali. */
export const SQL_TERPAKAI = `(
  COALESCE((
    SELECT SUM(p.jumlah) FROM peminjaman p
     WHERE p.barang_id = b.id AND p.status = 'Dipinjam' AND p.id <> ?4
       AND NOT (COALESCE(p.rencana_kembali, '9999-12-31') >= ?1
                AND COALESCE(p.rencana_kembali, '9999-12-31') < ?2)
  ), 0)
  +
  COALESCE((
    SELECT SUM(ab.jumlah) FROM acara_barang ab
      JOIN acara a ON a.id = ab.acara_id
     WHERE ab.barang_id = b.id AND ab.id <> ?5 AND a.dibatalkan = 0
       AND (
         (ab.status = 'Disetujui'
           AND a.tanggal_mulai <= ?3 AND a.tanggal_selesai >= ?2)
         OR
         -- Sudah di luar gudang (walau diambil sebelum tanggal acara):
         -- dihitung terus, kecuali dijadwalkan kembali sebelum rentang
         -- dimulai dan belum terlambat (sama seperti pinjaman biasa)
         (ab.status = 'Diambil'
           AND NOT (a.tanggal_selesai >= ?1 AND a.tanggal_selesai < ?2))
       )
  ), 0)
)`;

/* Daftarkan aksi acara. "alat" = fungsi bantu dari worker.js */
export function buatAksiAcara(alat) {
  const {
    gagal, satu, semua, jalankan, teks, angka, tanggalDb,
    sekarangWib, hariIniWib, wajibLogin, wajibAdmin, isAdmin,
    bolehAkses, waktuJs, catat
  } = alat;

  /* Pemakaian tertinggi satu barang dari hari ini ke depan
     (pinjaman + barang acara Disetujui/Diambil), beserta tanggalnya.
     Dicek pada hari ini dan pada setiap tanggal mulai acara. */
  async function pemakaianPuncak(ctx, barangId) {
    const hariIni = hariIniWib();

    const tanggal = await semua(
      ctx,
      `SELECT DISTINCT MAX(a.tanggal_mulai, ?2) AS tgl
         FROM acara_barang ab
         JOIN acara a ON a.id = ab.acara_id
        WHERE ab.barang_id = ?1 AND a.dibatalkan = 0
          AND ab.status IN ('Disetujui', 'Diambil')
          AND a.tanggal_selesai >= ?2`,
      barangId,
      hariIni
    );

    let puncak = { jumlah: 0, tanggal: hariIni };

    for (const tgl of [hariIni, ...tanggal.map(baris => baris.tgl)]) {
      const jumlah = await stokTerpakai(ctx, barangId, tgl, tgl);

      if (jumlah > puncak.jumlah) {
        puncak = { jumlah, tanggal: tgl };
      }
    }

    return puncak;
  }

  function tanggalIndo(tgl) {
    const [y, m, d] = String(tgl).split("-");
    return `${d}/${m}/${y}`;
  }

  /* Jumlah terpakai satu barang pada rentang tanggal */
  async function stokTerpakai(ctx, barangId, dari, sampai, abaikan = {}) {
    const baris = await satu(
      ctx,
      `SELECT ${SQL_TERPAKAI} AS terpakai FROM barang b WHERE b.id = ?6`,
      hariIniWib(), dari, sampai,
      abaikan.pinjam || 0, abaikan.item || 0, barangId
    );

    return Number(baris?.terpakai || 0);
  }

  /* Yang sedang keluar secara fisik: pinjaman biasa + barang acara Diambil */
  async function barangKeluar(ctx, barangId) {
    const baris = await satu(
      ctx,
      `SELECT
         COALESCE((SELECT SUM(jumlah) FROM peminjaman
                    WHERE barang_id = ?1 AND status = 'Dipinjam'), 0)
       + COALESCE((SELECT SUM(ab.jumlah) FROM acara_barang ab
                     JOIN acara a ON a.id = ab.acara_id
                    WHERE ab.barang_id = ?1 AND ab.status = 'Diambil'
                      AND a.dibatalkan = 0), 0) AS keluar`,
      barangId
    );

    return Number(baris?.keluar || 0);
  }

  /* Barang sedang dipesan untuk acara yang belum selesai? */
  async function adaPesananAcara(ctx, barangId) {
    const baris = await satu(
      ctx,
      `SELECT COUNT(*) AS jumlah FROM acara_barang ab
         JOIN acara a ON a.id = ab.acara_id
        WHERE ab.barang_id = ? AND a.dibatalkan = 0
          AND ab.status IN ('Menunggu', 'Disetujui', 'Diambil')`,
      barangId
    );

    return Number(baris?.jumlah || 0) > 0;
  }

  async function ambilAcara(ctx, id) {
    const acara = await satu(ctx, "SELECT * FROM acara WHERE id = ?", id);

    if (!acara) {
      gagal("Acara tidak ditemukan.");
    }

    return acara;
  }

  async function itemsAcara(ctx, acaraId) {
    return semua(ctx, "SELECT * FROM acara_barang WHERE acara_id = ? ORDER BY id", acaraId);
  }

  /* Pemesan (akun pembuat / bagiannya) atau Admin */
  function bolehUrusAcara(akun, acara) {
    return (
      isAdmin(akun) ||
      Number(acara.dibuat_oleh) === Number(akun.id) ||
      (acara.bagian_id !== null && Number(acara.bagian_id) === Number(akun.bagian_id))
    );
  }

  /* Untuk data(): semua acara + barangnya (dilihat semua akun) */
  async function daftarAcara(ctx) {
    const acara = await semua(
      ctx,
      `SELECT a.*, bg.nama AS bagian, ak.nama AS pembuat
         FROM acara a
    LEFT JOIN bagian bg ON bg.id = a.bagian_id
    LEFT JOIN akun ak   ON ak.id = a.dibuat_oleh
     ORDER BY a.tanggal_mulai DESC, a.id DESC`
    );

    const items = await semua(
      ctx,
      `SELECT ab.*, bg.nama AS bagian, ak.nama AS pemutus
         FROM acara_barang ab
         JOIN bagian bg ON bg.id = ab.bagian_id
    LEFT JOIN akun ak   ON ak.id = ab.diputus_oleh
     ORDER BY ab.id`
    );

    const perAcara = new Map();

    items.forEach(item => {
      if (!perAcara.has(item.acara_id)) {
        perAcara.set(item.acara_id, []);
      }

      perAcara.get(item.acara_id).push(item);
    });

    return acara.map(a => {
      const daftar = perAcara.get(a.id) || [];

      return {
        id: String(a.id),
        code: a.kode,
        name: a.nama,
        type: a.jenis,
        start: a.tanggal_mulai,
        end: a.tanggal_selesai,
        location: a.lokasi || "",
        organizer: a.penanggung_jawab,
        department: a.bagian || "Admin",
        departmentId: a.bagian_id === null ? null : String(a.bagian_id),
        createdById: a.dibuat_oleh === null ? null : String(a.dibuat_oleh),
        createdBy: a.pembuat || "-",
        note: a.catatan || "",
        status: statusAcara(a, daftar),
        createdAt: waktuJs(a.created_at),
        items: daftar.map(item => ({
          id: String(item.id),
          itemId: item.barang_id === null ? null : String(item.barang_id),
          itemCode: item.kode_barang || "",
          itemName: item.nama_barang,
          department: item.bagian,
          departmentId: String(item.bagian_id),
          quantity: item.jumlah,
          status: item.status,
          reason: item.alasan_tolak || "",
          decidedBy: item.pemutus || "",
          decidedAt: waktuJs(item.waktu_putus),
          takenAt: waktuJs(item.waktu_ambil),
          returnedAt: waktuJs(item.waktu_kembali),
          returnGood: item.kembali_baik,
          returnDamaged: item.kembali_rusak,
          returnLost: item.kembali_hilang,
          returnNote: item.catatan_kembali || ""
        }))
      };
    });
  }

  const aksi = {
    /* Katalog semua bagian + sisa stok Baik untuk rentang tanggal */
    async katalog_acara(ctx) {
      await wajibLogin(ctx);

      const dari = tanggalDb(ctx.url.searchParams.get("mulai"));
      const sampai = tanggalDb(ctx.url.searchParams.get("selesai"));

      if (!dari || !sampai || sampai < dari) {
        gagal("Isi tanggal mulai dan selesai acara dengan benar.");
      }

      const barang = await semua(
        ctx,
        `SELECT b.id, b.kode, b.nama, bg.nama AS bagian, b.jumlah_baik,
                b.jumlah_baik - ${SQL_TERPAKAI} AS tersedia
           FROM barang b
           JOIN bagian bg ON bg.id = b.bagian_id
       ORDER BY bg.id, b.kode`,
        hariIniWib(), dari, sampai, 0, 0
      );

      return {
        barang: barang.map(b => ({
          id: String(b.id),
          code: b.kode,
          name: b.nama,
          department: b.bagian,
          good: b.jumlah_baik,
          available: Math.max(0, Number(b.tersedia))
        }))
      };
    },

    /* Ajukan pesanan fasilitas acara */
    async acara_simpan(ctx) {
      const akun = await wajibLogin(ctx);

      const nama = teks(ctx, "name", 150);
      const jenis = teks(ctx, "type", 50);
      const mulai = tanggalDb(teks(ctx, "start", 10));
      const selesai = tanggalDb(teks(ctx, "end", 10));
      const lokasi = teks(ctx, "location", 150);
      const pj = teks(ctx, "organizer", 100);
      const catatan = teks(ctx, "note", 2000);
      const daftar = Array.isArray(ctx.input.items) ? ctx.input.items : [];

      if (!nama || !pj) {
        gagal("Nama acara dan penanggung jawab wajib diisi.");
      }

      if (!JENIS_ACARA.includes(jenis)) {
        gagal("Jenis acara tidak valid.");
      }

      if (!mulai || !selesai) {
        gagal("Tanggal acara tidak valid.");
      }

      if (selesai < mulai) {
        gagal("Tanggal selesai tidak boleh sebelum tanggal mulai.");
      }

      /* Rapikan daftar barang: gabung yang dobel, buang jumlah 0 */
      const jumlahPer = new Map();

      daftar.forEach(baris => {
        const id = Math.floor(Number(baris?.itemId));
        const jumlah = Math.floor(Number(baris?.quantity));

        if (id > 0 && jumlah > 0) {
          jumlahPer.set(id, (jumlahPer.get(id) || 0) + jumlah);
        }
      });

      if (jumlahPer.size === 0) {
        gagal("Pilih minimal satu barang beserta jumlahnya.");
      }

      if (jumlahPer.size > 50) {
        gagal("Terlalu banyak jenis barang dalam satu pesanan (maks. 50).");
      }

      /* Cek setiap barang + sisa stok di tanggal acara */
      const baris = [];

      for (const [barangId, jumlah] of jumlahPer) {
        const barang = await satu(ctx, "SELECT * FROM barang WHERE id = ?", barangId);

        if (!barang) {
          gagal("Ada barang yang tidak ditemukan. Muat ulang daftar barang.");
        }

        const tersedia = Math.max(
          0,
          barang.jumlah_baik - (await stokTerpakai(ctx, barangId, mulai, selesai))
        );

        if (jumlah > tersedia) {
          gagal(`Stok ${barang.nama} (${barang.kode}) tidak cukup untuk tanggal acara. Tersedia: ${tersedia} unit.`);
        }

        baris.push({ barang, jumlah });
      }

      const waktu = sekarangWib();

      const hasil = await jalankan(
        ctx,
        `INSERT INTO acara
           (kode, nama, jenis, tanggal_mulai, tanggal_selesai, lokasi,
            penanggung_jawab, bagian_id, catatan, dibuat_oleh, created_at, updated_at)
         VALUES (
           (SELECT 'ACR-' || printf('%03d', COALESCE(MAX(CAST(substr(kode, 5) AS INTEGER)), 0) + 1)
              FROM acara WHERE kode LIKE 'ACR-%'),
           ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         )`,
        nama, jenis, mulai, selesai, lokasi, pj,
        isAdmin(akun) ? null : akun.bagian_id,
        catatan, akun.id, waktu, waktu
      );

      const acaraId = hasil.meta.last_row_id;

      try {
        await ctx.db.batch(
          baris.map(({ barang, jumlah }) =>
            ctx.db
              .prepare(
                `INSERT INTO acara_barang
                   (acara_id, barang_id, kode_barang, nama_barang, bagian_id, jumlah)
                 VALUES (?, ?, ?, ?, ?, ?)`
              )
              .bind(acaraId, barang.id, barang.kode, barang.nama, barang.bagian_id, jumlah)
          )
        );
      } catch (error) {
        /* Jangan tinggalkan acara tanpa barang */
        await jalankan(ctx, "DELETE FROM acara WHERE id = ?", acaraId);
        throw error;
      }

      const kode = (await satu(ctx, "SELECT kode FROM acara WHERE id = ?", acaraId))?.kode;

      catat(ctx, "Pesan fasilitas acara", kode,
        `${nama} (${mulai}${selesai !== mulai ? ` s.d. ${selesai}` : ""}): ` +
          baris.map(({ barang, jumlah }) => `${jumlah} ${barang.nama}`).join(", "),
        isAdmin(akun) ? null : akun.bagian_id);

      return { id: String(acaraId) };
    },

    /* Setujui / tolak / ambil satu barang acara (bagian pemilik / Admin) */
    async acara_item(ctx) {
      const akun = await wajibLogin(ctx);

      const id = angka(ctx, "id");
      const tindakan = teks(ctx, "action", 20);
      const alasan = teks(ctx, "reason", 255);

      const item = await satu(ctx, "SELECT * FROM acara_barang WHERE id = ?", id);

      if (!item) {
        gagal("Barang pesanan tidak ditemukan.");
      }

      if (!bolehAkses(akun, item.bagian_id)) {
        gagal("Hanya bagian pemilik barang atau Admin yang boleh memproses.", 403);
      }

      const acara = await ambilAcara(ctx, item.acara_id);

      if (acara.dibatalkan) {
        gagal("Acara ini sudah dibatalkan.");
      }

      const waktu = sekarangWib();

      if (tindakan === "setujui") {
        if (item.status !== "Menunggu") {
          gagal("Barang ini sudah diproses.");
        }

        if (!item.barang_id) {
          gagal("Barang sudah dihapus dari inventaris.");
        }

        const barang = await satu(ctx, "SELECT jumlah_baik FROM barang WHERE id = ?", item.barang_id);
        const tersedia = Math.max(
          0,
          barang.jumlah_baik -
            (await stokTerpakai(ctx, item.barang_id, acara.tanggal_mulai, acara.tanggal_selesai, { item: id }))
        );

        if (item.jumlah > tersedia) {
          gagal(`Stok tidak cukup untuk tanggal acara. Tersedia: ${tersedia} unit.`);
        }

        /* Cek stok & simpan dalam SATU perintah: dua persetujuan
           bersamaan tidak bisa melebihi stok */
        const hasil = await jalankan(
          ctx,
          `UPDATE acara_barang SET status = 'Disetujui', alasan_tolak = NULL,
                  diputus_oleh = ?7, waktu_putus = ?8
            WHERE id = ?5 AND status = 'Menunggu'
              AND jumlah <= (SELECT b.jumlah_baik - ${SQL_TERPAKAI}
                               FROM barang b WHERE b.id = ?6)`,
          hariIniWib(), acara.tanggal_mulai, acara.tanggal_selesai, 0, id,
          item.barang_id, akun.id, waktu
        );

        if (!hasil.meta.changes) {
          gagal("Stok sudah terpakai pesanan lain atau barang ini sudah diproses. Muat ulang halaman.");
        }

        catat(ctx, "Setujui barang acara", acara.kode, `${item.jumlah} ${item.nama_barang}`, item.bagian_id);
      } else if (tindakan === "tolak") {
        if (!["Menunggu", "Disetujui"].includes(item.status)) {
          gagal("Barang yang sudah diambil tidak bisa ditolak.");
        }

        const hasil = await jalankan(
          ctx,
          `UPDATE acara_barang SET status = 'Ditolak', alasan_tolak = ?,
                  diputus_oleh = ?, waktu_putus = ?
            WHERE id = ? AND status IN ('Menunggu', 'Disetujui')`,
          alasan || null, akun.id, waktu, id
        );

        if (!hasil.meta.changes) {
          gagal("Barang ini sudah diproses. Muat ulang halaman.");
        }

        catat(ctx, "Tolak barang acara", acara.kode,
          `${item.jumlah} ${item.nama_barang}${alasan ? ` — ${alasan}` : ""}`, item.bagian_id);
      } else if (tindakan === "ambil") {
        if (item.status !== "Disetujui") {
          gagal("Hanya barang yang sudah disetujui yang bisa diambil.");
        }

        /* Pastikan barangnya memang ada di gudang sekarang */
        const barang = await satu(ctx, "SELECT jumlah_baik FROM barang WHERE id = ?", item.barang_id);
        const sisa = barang ? barang.jumlah_baik - (await barangKeluar(ctx, item.barang_id)) : 0;

        if (item.jumlah > sisa) {
          gagal(`Barang di gudang belum cukup (ada ${Math.max(0, sisa)} unit). Tunggu pinjaman lain kembali.`);
        }

        /* Trigger trg_acara_barang_ambil menjaga lagi kalau bersamaan */
        const hasil = await jalankan(
          ctx,
          "UPDATE acara_barang SET status = 'Diambil', waktu_ambil = ? WHERE id = ? AND status = 'Disetujui'",
          waktu, id
        );

        if (!hasil.meta.changes) {
          gagal("Barang ini sudah diproses. Muat ulang halaman.");
        }

        catat(ctx, "Barang acara diambil", acara.kode, `${item.jumlah} ${item.nama_barang}`, item.bagian_id);
      } else {
        gagal("Tindakan tidak dikenal.");
      }
    },

    /* Catat pengembalian + ubah inventaris untuk yang rusak / hilang */
    async acara_kembali(ctx) {
      const akun = await wajibLogin(ctx);

      const id = angka(ctx, "id");
      const baik = angka(ctx, "good");
      const rusak = angka(ctx, "damaged");
      const hilang = angka(ctx, "lost");
      const catatan = teks(ctx, "note", 255);

      const item = await satu(ctx, "SELECT * FROM acara_barang WHERE id = ?", id);

      if (!item) {
        gagal("Barang pesanan tidak ditemukan.");
      }

      if (!bolehAkses(akun, item.bagian_id)) {
        gagal("Hanya bagian pemilik barang atau Admin yang boleh mencatat pengembalian.", 403);
      }

      if (item.status !== "Diambil") {
        gagal("Barang ini belum diambil atau sudah dikembalikan.");
      }

      if (baik + rusak + hilang !== item.jumlah) {
        gagal(`Jumlah Baik + Rusak + Hilang harus sama dengan jumlah dipinjam (${item.jumlah}).`);
      }

      const acara = await ambilAcara(ctx, item.acara_id);
      const waktu = sekarangWib();

      const perintah = [
        ctx.db
          .prepare(
            `UPDATE acara_barang
                SET status = 'Kembali', waktu_kembali = ?,
                    kembali_baik = ?, kembali_rusak = ?, kembali_hilang = ?,
                    catatan_kembali = ?
              WHERE id = ? AND status = 'Diambil'`
          )
          .bind(waktu, baik, rusak, hilang, catatan || null, id)
      ];

      /* Yang rusak / hilang pindah dari Baik di inventaris.
         changes() = 1 hanya kalau perintah sebelumnya benar-benar
         mengubah status (mencegah inventaris berkurang dua kali
         kalau "Simpan" ditekan dua kali bersamaan). */
      if ((rusak > 0 || hilang > 0) && item.barang_id) {
        const tambahan = `Acara ${acara.kode} (${acara.nama}): ${rusak} rusak, ${hilang} hilang saat kembali ${waktu.slice(0, 10)}.`;

        perintah.push(
          ctx.db
            .prepare(
              `UPDATE barang
                  SET jumlah_baik = jumlah_baik - ?,
                      jumlah_rusak_berat = jumlah_rusak_berat + ?,
                      jumlah_hilang = jumlah_hilang + ?,
                      keterangan = TRIM(COALESCE(keterangan, '') || char(10) || ?),
                      diubah_oleh = ?, updated_at = ?
                WHERE id = ? AND changes() = 1`
            )
            .bind(rusak + hilang, rusak, hilang, tambahan, akun.id, waktu, item.barang_id)
        );
      }

      /* Satu transaksi: status kembali & inventaris berubah bersamaan */
      const hasil = await ctx.db.batch(perintah);

      if (!hasil[0].meta.changes) {
        gagal("Pengembalian barang ini sudah dicatat. Muat ulang halaman.");
      }

      catat(ctx, "Barang acara kembali", acara.kode,
        `${item.nama_barang}: ${baik} baik, ${rusak} rusak, ${hilang} hilang`, item.bagian_id);

      /* Stok Baik berkurang → pesanan acara lain yang sudah disetujui
         mungkin tidak lagi tercukupi. Beri tahu pengguna. */
      if ((rusak > 0 || hilang > 0) && item.barang_id) {
        const barang = await satu(ctx, "SELECT nama, jumlah_baik FROM barang WHERE id = ?", item.barang_id);
        const puncak = await pemakaianPuncak(ctx, item.barang_id);

        if (barang && puncak.jumlah > barang.jumlah_baik) {
          return {
            peringatan:
              `Perhatian: stok Baik ${barang.nama} sekarang ${barang.jumlah_baik} unit, ` +
              `padahal sudah dipakai/dipesan ${puncak.jumlah} unit pada ${tanggalIndo(puncak.tanggal)}. ` +
              "Tolak sebagian pesanan acara yang bertabrakan atau tambah stok."
          };
        }
      }
    },

    /* Batalkan acara (pemesan / Admin), selama belum ada yang diambil */
    async acara_batal(ctx) {
      const akun = await wajibLogin(ctx);
      const acara = await ambilAcara(ctx, angka(ctx, "id"));

      if (!bolehUrusAcara(akun, acara)) {
        gagal("Hanya pemesan atau Admin yang boleh membatalkan.", 403);
      }

      if (acara.dibatalkan) {
        gagal("Acara ini sudah dibatalkan.");
      }

      const items = await itemsAcara(ctx, acara.id);

      if (items.some(item => item.status === "Diambil" || item.status === "Kembali")) {
        gagal("Barang sudah ada yang diambil, acara tidak bisa dibatalkan.");
      }

      await jalankan(
        ctx,
        "UPDATE acara SET dibatalkan = 1, updated_at = ? WHERE id = ?",
        sekarangWib(),
        acara.id
      );

      catat(ctx, "Batalkan acara", acara.kode, acara.nama, acara.bagian_id);
    },

    /* Hapus acara (Admin), selama tidak ada barang yang masih di luar */
    async acara_hapus(ctx) {
      await wajibAdmin(ctx);
      const acara = await ambilAcara(ctx, angka(ctx, "id"));
      const items = await itemsAcara(ctx, acara.id);

      if (items.some(item => item.status === "Diambil")) {
        gagal("Masih ada barang acara ini yang belum kembali.");
      }

      await jalankan(ctx, "DELETE FROM acara WHERE id = ?", acara.id);

      catat(ctx, "Hapus acara", acara.kode, acara.nama, acara.bagian_id, { acara, barang: items });
    }
  };

  return { aksi, daftarAcara, stokTerpakai, barangKeluar, adaPesananAcara, pemakaianPuncak, tanggalIndo };
}
