/* =========================================================
   LAPORAN KERUSAKAN BARANG & FASILITAS
   ---------------------------------------------------------
   Siapa saja yang login (kecuali Pimpinan) bisa melapor:
   - jenis "barang"    : barang di inventaris (stok ikut berubah)
   - jenis "fasilitas" : di luar inventaris (WC, pintu, atap, ...)

   Alur:  Menunggu → Diverifikasi → (Diproses) → Selesai
                  ↘ Ditolak (wajib alasan)

   Yang memproses: Admin, Teknisi, dan bagian pemilik barang
   (khusus laporan barang).

   Stok otomatis:
   - Diverifikasi : unit pindah dari Baik ke Kurang Baik (Ringan)
                    atau Rusak Berat (Berat)
   - Selesai      : Diperbaiki → kembali ke Baik
                    Tidak bisa diperbaiki → Rusak Berat
                    Hilang → Hilang
   ========================================================= */

const KOLOM_TINGKAT = {
  Ringan: "jumlah_kurang_baik",
  Berat: "jumlah_rusak_berat"
};

const LABEL_KOLOM = {
  jumlah_baik: "Baik",
  jumlah_kurang_baik: "Kurang Baik",
  jumlah_rusak_berat: "Rusak Berat",
  jumlah_hilang: "Hilang"
};

/* Batas laporan per akun per 24 jam (mencegah banjir laporan) */
const BATAS_LAPORAN_HARIAN = 30;

export function buatAksiLaporan(alat) {
  const {
    gagal, satu, semua, jalankan, teks, angka,
    sekarangWib, wajibLogin, isAdmin, waktuJs, catat, cekLink,
    barangKeluar, pemakaianPuncak, tanggalIndo
  } = alat;

  const bolehMelapor = akun => ["admin", "bagian", "pelapor", "teknisi"].includes(akun.role);
  const lihatSemua = akun => ["admin", "teknisi", "pimpinan"].includes(akun.role);

  /* Admin & Teknisi: semua laporan. Bagian: laporan barang miliknya. */
  function bolehProses(akun, lap) {
    if (isAdmin(akun) || akun.role === "teknisi") {
      return true;
    }

    return (
      akun.role === "bagian" &&
      lap.jenis === "barang" &&
      Number(lap.bagian_sekarang ?? lap.bagian_id) === Number(akun.bagian_id)
    );
  }

  function bolehHapus(akun, lap) {
    if (isAdmin(akun)) {
      return ["Menunggu", "Ditolak", "Selesai"].includes(lap.status);
    }

    return lap.status === "Menunggu" && Number(lap.pelapor_id) === Number(akun.id);
  }

  async function ambilLaporan(ctx, id) {
    const lap = await satu(
      ctx,
      `SELECT l.*, b.bagian_id AS bagian_sekarang
         FROM laporan_kerusakan l
    LEFT JOIN barang b ON b.id = l.barang_id
        WHERE l.id = ?`,
      id
    );

    if (!lap) {
      gagal("Laporan tidak ditemukan.");
    }

    return lap;
  }

  /* Untuk data(): laporan yang boleh dilihat akun ini */
  async function daftarLaporan(ctx, akun) {
    let filter = "";
    let param = [];

    if (!lihatSemua(akun)) {
      if (akun.role === "bagian") {
        filter = "WHERE l.pelapor_id = ?1 OR COALESCE(b.bagian_id, l.bagian_id) = ?2";
        param = [akun.id, akun.bagian_id];
      } else {
        filter = "WHERE l.pelapor_id = ?1";
        param = [akun.id];
      }
    }

    const baris = await semua(
      ctx,
      `SELECT l.*, b.bagian_id AS bagian_sekarang, bg.nama AS bagian
         FROM laporan_kerusakan l
    LEFT JOIN barang b  ON b.id = l.barang_id
    LEFT JOIN bagian bg ON bg.id = COALESCE(b.bagian_id, l.bagian_id)
        ${filter}
     ORDER BY l.id DESC`,
      ...param
    );

    return baris.map(l => ({
      id: String(l.id),
      code: l.kode,
      type: l.jenis,
      itemId: l.barang_id === null ? null : String(l.barang_id),
      itemCode: l.kode_barang || "",
      objectName: l.nama_objek,
      department: l.bagian || "",
      location: l.lokasi || "",
      quantity: l.jumlah,
      level: l.tingkat,
      description: l.deskripsi,
      photoUrl: l.foto_url || "",
      status: l.status,
      result: l.hasil || "",
      stockMoved: !!l.stok_dipindah,
      rejectReason: l.alasan_tolak || "",
      staffNote: l.catatan_petugas || "",
      reporter: l.nama_pelapor,
      mine: Number(l.pelapor_id) === Number(akun.id),
      staff: l.nama_petugas || "",
      reportedAt: waktuJs(l.waktu_lapor),
      verifiedAt: waktuJs(l.waktu_verifikasi),
      processedAt: waktuJs(l.waktu_proses),
      finishedAt: waktuJs(l.waktu_selesai),
      rejectedAt: waktuJs(l.waktu_tolak),
      canProcess: !["Selesai", "Ditolak"].includes(l.status) && bolehProses(akun, l),
      canDelete: bolehHapus(akun, l)
    }));
  }

  /* Daftar barang untuk formulir lapor (tanpa data pinjaman) */
  async function katalogLapor(ctx) {
    const baris = await semua(
      ctx,
      `SELECT b.id, b.kode, b.nama, b.jumlah_baik, bg.nama AS bagian
         FROM barang b
         JOIN bagian bg ON bg.id = b.bagian_id
     ORDER BY bg.id, b.nama`
    );

    return baris.map(b => ({
      id: String(b.id),
      code: b.kode,
      name: b.nama,
      department: b.bagian,
      good: b.jumlah_baik
    }));
  }

  const aksi = {
    /* Buat laporan kerusakan baru */
    async lapor_simpan(ctx) {
      const akun = await wajibLogin(ctx);

      if (!bolehMelapor(akun)) {
        gagal("Akun Anda tidak bisa membuat laporan.", 403);
      }

      const jenis = teks(ctx, "type", 20);
      const tingkat = teks(ctx, "level", 20);
      const deskripsi = teks(ctx, "description", 1000);
      const lokasi = teks(ctx, "location", 100);
      const foto = teks(ctx, "photoUrl", 600);

      if (!["barang", "fasilitas"].includes(jenis)) {
        gagal("Pilih jenis laporan: barang atau fasilitas.");
      }

      if (!KOLOM_TINGKAT[tingkat]) {
        gagal("Pilih tingkat kerusakan: Ringan atau Berat.");
      }

      if (!deskripsi) {
        gagal("Jelaskan kerusakannya.");
      }

      if (foto && !cekLink(foto)) {
        gagal("Link foto tidak valid. Harus diawali http:// atau https:// (maks. 500 karakter).");
      }

      const kemarin = sekarangWib(-24 * 3600);
      const hitung = await satu(
        ctx,
        "SELECT COUNT(*) AS n FROM laporan_kerusakan WHERE pelapor_id = ? AND waktu_lapor > ?",
        akun.id,
        kemarin
      );

      if (Number(hitung.n) >= BATAS_LAPORAN_HARIAN) {
        gagal(`Batas ${BATAS_LAPORAN_HARIAN} laporan per hari sudah tercapai. Coba lagi besok.`, 429);
      }

      let barang = null;
      let namaObjek;
      let jumlah = 1;

      if (jenis === "barang") {
        barang = await satu(ctx, "SELECT * FROM barang WHERE id = ?", angka(ctx, "itemId"));

        if (!barang) {
          gagal("Barang tidak ditemukan.");
        }

        jumlah = angka(ctx, "quantity");

        if (jumlah < 1) {
          gagal("Jumlah unit rusak minimal 1.");
        }

        if (jumlah > barang.jumlah_baik) {
          gagal(`Jumlah unit Baik ${barang.nama} hanya ${barang.jumlah_baik}. Laporkan sesuai jumlah yang rusak.`);
        }

        namaObjek = barang.nama;
      } else {
        namaObjek = teks(ctx, "objectName", 100);

        if (!namaObjek) {
          gagal("Tulis nama fasilitas yang rusak (mis. Pintu WC lantai 2).");
        }

        if (!lokasi) {
          gagal("Tulis lokasi fasilitas yang rusak.");
        }
      }

      const waktu = sekarangWib();
      const awalan = `LPR-${waktu.slice(0, 4)}-`;

      const simpan = await jalankan(
        ctx,
        `INSERT INTO laporan_kerusakan
           (kode, jenis, barang_id, kode_barang, nama_objek, bagian_id, lokasi,
            jumlah, tingkat, deskripsi, foto_url, pelapor_id, nama_pelapor,
            waktu_lapor, updated_at)
         VALUES (
           (SELECT ?1 || printf('%03d', COALESCE(MAX(CAST(substr(kode, 10) AS INTEGER)), 0) + 1)
              FROM laporan_kerusakan WHERE kode LIKE ?1 || '%'),
           ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14
         )`,
        awalan,
        jenis,
        barang ? barang.id : null,
        barang ? barang.kode : null,
        namaObjek,
        barang ? barang.bagian_id : null,
        lokasi || null,
        jumlah,
        tingkat,
        deskripsi,
        foto || null,
        akun.id,
        akun.nama,
        waktu
      );

      const baru = await satu(
        ctx,
        "SELECT kode FROM laporan_kerusakan WHERE id = ?",
        simpan.meta.last_row_id
      );

      catat(ctx, "Lapor kerusakan", baru.kode,
        `${namaObjek}${barang ? ` (${barang.kode}) ${jumlah} unit` : ""}, ${tingkat}`,
        barang ? barang.bagian_id : null);

      return { pesan: `Laporan ${baru.kode} terkirim. Pantau statusnya di menu Laporan Kerusakan.` };
    },

    /* Verifikasi / tolak / proses / selesai */
    async lapor_proses(ctx) {
      const akun = await wajibLogin(ctx);
      const lap = await ambilLaporan(ctx, angka(ctx, "id"));
      const langkah = teks(ctx, "step", 20);
      const catatan = teks(ctx, "note", 1000);

      if (!bolehProses(akun, lap)) {
        gagal("Anda tidak berhak memproses laporan ini.", 403);
      }

      const waktu = sekarangWib();
      const bagianLog = lap.bagian_sekarang ?? lap.bagian_id;
      const catatanBaru = catatan || lap.catatan_petugas || null;
      const adaBarang = lap.jenis === "barang" && lap.barang_id !== null;

      if (langkah === "verifikasi") {
        if (lap.status !== "Menunggu") {
          gagal("Laporan ini sudah diproses. Muat ulang halaman.");
        }

        if (!adaBarang) {
          const hasil = await jalankan(
            ctx,
            `UPDATE laporan_kerusakan
                SET status = 'Diverifikasi', waktu_verifikasi = ?, petugas_id = ?,
                    nama_petugas = ?, catatan_petugas = ?, updated_at = ?
              WHERE id = ? AND status = 'Menunggu'`,
            waktu, akun.id, akun.nama, catatanBaru, waktu, lap.id
          );

          if (!hasil.meta.changes) {
            gagal("Laporan ini sudah diproses. Muat ulang halaman.");
          }

          catat(ctx, "Verifikasi laporan", lap.kode, lap.nama_objek, bagianLog);
          return;
        }

        /* Unit yang rusak harus ada di gudang (bukan sedang dipinjam) */
        const barang = await satu(ctx, "SELECT nama, jumlah_baik FROM barang WHERE id = ?", lap.barang_id);
        const diGudang = barang.jumlah_baik - await barangKeluar(ctx, lap.barang_id);

        if (diGudang < lap.jumlah) {
          gagal(
            `Unit Baik ${barang.nama} di gudang hanya ${Math.max(diGudang, 0)} ` +
            "(sisanya sedang dipinjam / dipakai acara). Verifikasi setelah barangnya kembali."
          );
        }

        const kolom = KOLOM_TINGKAT[lap.tingkat];

        /* Satu transaksi: status laporan & stok berubah bersamaan */
        const hasil = await ctx.db.batch([
          ctx.db
            .prepare(
              `UPDATE laporan_kerusakan
                  SET status = 'Diverifikasi', stok_dipindah = 1, waktu_verifikasi = ?1,
                      petugas_id = ?2, nama_petugas = ?3, catatan_petugas = ?4, updated_at = ?1
                WHERE id = ?5 AND status = 'Menunggu'
                  AND (SELECT jumlah_baik FROM barang WHERE id = ?6) >= ?7`
            )
            .bind(waktu, akun.id, akun.nama, catatanBaru, lap.id, lap.barang_id, lap.jumlah),
          ctx.db
            .prepare(
              `UPDATE barang
                  SET jumlah_baik = jumlah_baik - ?1, ${kolom} = ${kolom} + ?1,
                      diubah_oleh = ?2, updated_at = ?3
                WHERE id = ?4 AND changes() = 1`
            )
            .bind(lap.jumlah, akun.id, waktu, lap.barang_id)
        ]);

        if (!hasil[0].meta.changes) {
          gagal("Laporan sudah diproses atau stok barang berubah. Muat ulang halaman.");
        }

        catat(ctx, "Verifikasi laporan", lap.kode,
          `${lap.nama_objek}: ${lap.jumlah} unit Baik → ${LABEL_KOLOM[kolom]}`, bagianLog);

        /* Stok Baik berkurang → pesanan acara yang sudah disetujui
           mungkin tidak tercukupi lagi */
        const sesudah = await satu(ctx, "SELECT nama, jumlah_baik FROM barang WHERE id = ?", lap.barang_id);
        const puncak = await pemakaianPuncak(ctx, lap.barang_id);

        if (sesudah && puncak.jumlah > sesudah.jumlah_baik) {
          return {
            peringatan:
              `Perhatian: stok Baik ${sesudah.nama} sekarang ${sesudah.jumlah_baik} unit, ` +
              `padahal sudah dipakai/dipesan ${puncak.jumlah} unit pada ${tanggalIndo(puncak.tanggal)}. ` +
              "Tolak sebagian pesanan acara yang bertabrakan atau tambah stok."
          };
        }

        return;
      }

      if (langkah === "tolak") {
        const alasan = teks(ctx, "reason", 500);

        if (!alasan) {
          gagal("Tulis alasan penolakan.");
        }

        if (lap.status !== "Menunggu") {
          gagal("Hanya laporan yang masih Menunggu yang bisa ditolak.");
        }

        const hasil = await jalankan(
          ctx,
          `UPDATE laporan_kerusakan
              SET status = 'Ditolak', alasan_tolak = ?, waktu_tolak = ?, petugas_id = ?,
                  nama_petugas = ?, updated_at = ?
            WHERE id = ? AND status = 'Menunggu'`,
          alasan, waktu, akun.id, akun.nama, waktu, lap.id
        );

        if (!hasil.meta.changes) {
          gagal("Laporan ini sudah diproses. Muat ulang halaman.");
        }

        catat(ctx, "Tolak laporan", lap.kode, `${lap.nama_objek}: ${alasan}`, bagianLog);
        return;
      }

      if (langkah === "proses") {
        const hasil = await jalankan(
          ctx,
          `UPDATE laporan_kerusakan
              SET status = 'Diproses', waktu_proses = ?, petugas_id = ?, nama_petugas = ?,
                  catatan_petugas = ?, updated_at = ?
            WHERE id = ? AND status = 'Diverifikasi'`,
          waktu, akun.id, akun.nama, catatanBaru, waktu, lap.id
        );

        if (!hasil.meta.changes) {
          gagal("Hanya laporan yang sudah Diverifikasi yang bisa mulai diproses.");
        }

        catat(ctx, "Proses perbaikan", lap.kode, lap.nama_objek, bagianLog);
        return;
      }

      if (langkah === "selesai") {
        const hasilAkhir = teks(ctx, "result", 30);
        const pilihan = lap.jenis === "barang"
          ? ["Diperbaiki", "Tidak bisa diperbaiki", "Hilang"]
          : ["Diperbaiki", "Tidak bisa diperbaiki"];

        if (!pilihan.includes(hasilAkhir)) {
          gagal(`Pilih hasil: ${pilihan.join(" / ")}.`);
        }

        if (!["Diverifikasi", "Diproses"].includes(lap.status)) {
          gagal("Laporan harus diverifikasi dulu sebelum diselesaikan.");
        }

        const ubahLaporan = ctx.db
          .prepare(
            `UPDATE laporan_kerusakan
                SET status = 'Selesai', hasil = ?1, waktu_selesai = ?2, petugas_id = ?3,
                    nama_petugas = ?4, catatan_petugas = ?5, updated_at = ?2
              WHERE id = ?6 AND status IN ('Diverifikasi', 'Diproses')`
          )
          .bind(hasilAkhir, waktu, akun.id, akun.nama, catatanBaru, lap.id);

        /* Pindah stok kembali sesuai hasil (hanya kalau saat verifikasi
           stoknya memang dipindah dan barangnya masih ada) */
        const asal = KOLOM_TINGKAT[lap.tingkat];
        const tujuan = {
          "Diperbaiki": "jumlah_baik",
          "Tidak bisa diperbaiki": "jumlah_rusak_berat",
          "Hilang": "jumlah_hilang"
        }[hasilAkhir];

        const pindah = lap.stok_dipindah && lap.barang_id !== null && asal !== tujuan;

        if (!pindah) {
          const hasil = await ctx.db.batch([ubahLaporan]);

          if (!hasil[0].meta.changes) {
            gagal("Laporan ini sudah berubah. Muat ulang halaman.");
          }
        } else {
          const barang = await satu(ctx, `SELECT nama, ${asal} AS asal FROM barang WHERE id = ?`, lap.barang_id);

          if (!barang || barang.asal < lap.jumlah) {
            gagal(
              `Jumlah ${LABEL_KOLOM[asal]} ${barang?.nama || "barang"} sekarang ${barang?.asal ?? 0}, ` +
              `kurang dari ${lap.jumlah} unit di laporan (data barang sudah diubah manual). ` +
              "Perbaiki data barangnya dulu."
            );
          }

          const hasil = await ctx.db.batch([
            ctx.db
              .prepare(
                `UPDATE laporan_kerusakan
                    SET status = 'Selesai', hasil = ?1, waktu_selesai = ?2, petugas_id = ?3,
                        nama_petugas = ?4, catatan_petugas = ?5, updated_at = ?2
                  WHERE id = ?6 AND status IN ('Diverifikasi', 'Diproses')
                    AND (SELECT ${asal} FROM barang WHERE id = ?7) >= ?8`
              )
              .bind(hasilAkhir, waktu, akun.id, akun.nama, catatanBaru, lap.id, lap.barang_id, lap.jumlah),
            ctx.db
              .prepare(
                `UPDATE barang
                    SET ${asal} = ${asal} - ?1, ${tujuan} = ${tujuan} + ?1,
                        diubah_oleh = ?2, updated_at = ?3
                  WHERE id = ?4 AND changes() = 1`
              )
              .bind(lap.jumlah, akun.id, waktu, lap.barang_id)
          ]);

          if (!hasil[0].meta.changes) {
            gagal("Laporan sudah berubah atau stok barang berubah. Muat ulang halaman.");
          }
        }

        catat(ctx, "Selesaikan laporan", lap.kode,
          `${lap.nama_objek}: ${hasilAkhir}` +
          (pindah ? ` (${lap.jumlah} unit ${LABEL_KOLOM[asal]} → ${LABEL_KOLOM[tujuan]})` : ""),
          bagianLog);
        return;
      }

      gagal("Langkah tidak dikenal.");
    },

    /* Hapus laporan: pelapor (masih Menunggu) atau Admin
       (Menunggu / Ditolak / Selesai — yang sedang berjalan tidak) */
    async lapor_hapus(ctx) {
      const akun = await wajibLogin(ctx);
      const lap = await ambilLaporan(ctx, angka(ctx, "id"));

      if (!bolehHapus(akun, lap)) {
        gagal(
          ["Diverifikasi", "Diproses"].includes(lap.status)
            ? "Laporan yang sedang berjalan tidak bisa dihapus. Selesaikan dulu."
            : "Anda tidak berhak menghapus laporan ini.",
          403
        );
      }

      const hasil = await jalankan(
        ctx,
        "DELETE FROM laporan_kerusakan WHERE id = ? AND status = ?",
        lap.id,
        lap.status
      );

      if (!hasil.meta.changes) {
        gagal("Laporan ini sudah berubah. Muat ulang halaman.");
      }

      const { bagian_sekarang, ...salinan } = lap;
      catat(ctx, "Hapus laporan", lap.kode, lap.nama_objek, bagian_sekarang ?? lap.bagian_id, { laporan: salinan });
    }
  };

  return { aksi, daftarLaporan, katalogLapor };
}
