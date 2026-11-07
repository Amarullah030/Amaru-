/* =========================================================
   HISADA INVENTARIS — CLOUDFLARE WORKER
   ---------------------------------------------------------
   /api/?aksi=...  → API (data di D1)
   selain itu      → file tampilan di folder public/

   GET  : status, data, file
   POST : setup_admin, login, logout, daftar,
          barang_simpan, barang_hapus,
          pinjam_simpan, pinjam_kembali, pinjam_hapus,
          akun_status, akun_email, google_lepas,
          dok_tambah, dok_hapus

   Login Google (lihat bagian LOGIN GOOGLE di bawah):
   /api/google/mulai?mode=login|hubungkan → ke halaman Google
   /api/google/kembali                    → kembali dari Google
   ========================================================= */

import { siapkanSkema } from "./skema.js";
import { buatAksiAcara } from "./acara.js";

const NAMA_COOKIE = "hisada_sesi";
const UMUR_SESI_HARI = 30;
const MAKS_UKURAN_BUKTI = 1.5 * 1024 * 1024;   // 1,5 MB (batas baris D1 2 MB)
/* Kekuatan hash password, diatur lewat PBKDF2_ITERASI di wrangler.jsonc.
   10.000 ≈ 5 ms CPU (aman untuk batas 10 ms Workers gratis);
   paket berbayar boleh sampai 100.000 (maksimum Workers). */
const ITERASI_BAWAAN = 10000;
const ITERASI_MIN = 1000;
const ITERASI_MAKS = 100000;

const NAMA_COOKIE_OAUTH = "hisada_oauth";
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

let skemaSiap = null;


/* =========================================================
   PINTU MASUK
   ========================================================= */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/google/mulai" || url.pathname === "/api/google/kembali") {
      return tanganiGoogle(request, env, url);
    }

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return tanganiApi(request, env, url);
    }

    return env.ASSETS.fetch(request);
  }
};

/* Kesalahan yang pesannya boleh ditampilkan ke pengguna */
class Gagal extends Error {
  constructor(pesan, status = 400) {
    super(pesan);
    this.status = status;
  }
}

function gagal(pesan, status = 400) {
  throw new Gagal(pesan, status);
}

/* Pesan dari trigger D1 yang boleh diteruskan apa adanya */
const PESAN_TRIGGER = [
  "Stok tidak cukup untuk dipinjam.",
  "Barang masih dipinjam, kembalikan dulu sebelum pindah bagian.",
  "Jumlah Baik tidak boleh kurang dari jumlah yang dipinjam.",
  "Barang masih dipinjam, kembalikan dulu sebelum dihapus."
];

const AKSI_GET = ["status", "data", "file", "katalog_acara"];
const AKSI_POST = [
  "setup_admin", "login", "logout", "daftar",
  "barang_simpan", "barang_hapus",
  "pinjam_simpan", "pinjam_kembali", "pinjam_hapus",
  "akun_status", "akun_email", "google_lepas",
  "dok_tambah", "dok_hapus",
  "acara_simpan", "acara_item", "acara_kembali", "acara_batal", "acara_hapus"
];

async function pastikanSkema(env) {
  if (!skemaSiap) {
    skemaSiap = siapkanSkema(env.DB).catch(error => {
      skemaSiap = null;
      throw error;
    });
  }

  await skemaSiap;
}

/* Konteks satu permintaan (dipakai API & login Google) */
function buatKonteks(request, env, url) {
  return {
    db: env.DB,
    env,
    request,
    url,
    cookieKeluar: null,
    akun: undefined,
    input: {},
    form: null,
    iterasi: Math.min(
      ITERASI_MAKS,
      Math.max(ITERASI_MIN, Math.floor(Number(env.PBKDF2_ITERASI)) || ITERASI_BAWAAN)
    )
  };
}

async function tanganiApi(request, env, url) {
  const ctx = buatKonteks(request, env, url);

  try {
    if (!env.DB) {
      gagal("Database D1 belum dihubungkan (binding DB). Cek wrangler.jsonc.", 500);
    }

    await pastikanSkema(env);

    const aksi = url.searchParams.get("aksi") || "";
    const metode = request.method;

    if (AKSI_GET.includes(aksi)) {
      if (metode !== "GET") {
        gagal("Metode tidak diizinkan.", 405);
      }
    } else if (AKSI_POST.includes(aksi)) {
      /* Header khusus ini hanya bisa dikirim script.js dari website
         sendiri, jadi situs lain tidak bisa memalsukan permintaan */
      if (metode !== "POST" || request.headers.get("X-HISADA") !== "1") {
        gagal("Permintaan ditolak.", 403);
      }

      const jenis = request.headers.get("Content-Type") || "";

      if (jenis.includes("multipart/form-data")) {
        ctx.form = await request.formData();
      } else {
        ctx.input = await request.json().catch(() => ({}));

        if (!ctx.input || typeof ctx.input !== "object") {
          ctx.input = {};
        }
      }
    } else {
      gagal("Aksi tidak dikenal.", 404);
    }

    const hasil = await AKSI[aksi](ctx);

    /* aksi "file" mengembalikan Response sendiri */
    if (hasil instanceof Response) {
      return hasil;
    }

    return jawab(ctx, { ok: true, ...(hasil || {}) });
  } catch (error) {
    if (error instanceof Gagal) {
      return jawab(ctx, { ok: false, pesan: error.message }, error.status);
    }

    const pesan = String(error?.message || error);
    const dariTrigger = PESAN_TRIGGER.find(teks => pesan.includes(teks));

    if (dariTrigger) {
      return jawab(ctx, { ok: false, pesan: dariTrigger }, 400);
    }

    if (/UNIQUE|CHECK|FOREIGN KEY|constraint/i.test(pesan)) {
      return jawab(ctx, { ok: false, pesan: "Data tidak valid atau sudah ada." }, 400);
    }

    console.error("[HISADA]", error);
    return jawab(ctx, { ok: false, pesan: "Terjadi kesalahan di server." }, 500);
  }
}

function jawab(ctx, data, status = 200) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });

  if (ctx.cookieKeluar) {
    headers.append("Set-Cookie", ctx.cookieKeluar);
  }

  return new Response(JSON.stringify(data), { status, headers });
}


/* =========================================================
   ALAT BANTU
   ========================================================= */

/* Waktu WIB "YYYY-MM-DD HH:MM:SS" */
function sekarangWib(tambahDetik = 0) {
  return new Date(Date.now() + 7 * 3600 * 1000 + tambahDetik * 1000)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");
}

function hariIniWib() {
  return sekarangWib().slice(0, 10);
}

/* "2026-10-30 19:45:00" → "2026-10-30T19:45" */
function waktuJs(waktu) {
  return waktu ? String(waktu).replace(" ", "T").slice(0, 16) : null;
}

/* "2026-10-30T19:45" → "2026-10-30 19:45:00" (null kalau tidak valid) */
function waktuDb(nilai) {
  const m = String(nilai || "").trim()
    .match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(:\d{2})?$/);

  if (!m || !tanggalDb(m[1]) || Number(m[2]) > 23 || Number(m[3]) > 59) {
    return null;
  }

  return `${m[1]} ${m[2]}:${m[3]}:00`;
}

function tanggalDb(nilai) {
  const teks = String(nilai || "").trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(teks)) {
    return null;
  }

  const d = new Date(teks + "T00:00:00Z");

  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === teks
    ? teks
    : null;
}

function teks(ctx, kunci, maks = 255) {
  return String(ctx.input[kunci] ?? "").trim().slice(0, maks);
}

function angka(ctx, kunci) {
  const nilai = Number(ctx.input[kunci] ?? 0);

  return Number.isFinite(nilai) ? Math.max(0, Math.floor(nilai)) : 0;
}

function formTeks(ctx, kunci, maks = 255) {
  const nilai = ctx.form?.get(kunci);

  return typeof nilai === "string" ? nilai.trim().slice(0, maks) : "";
}

async function satu(ctx, sql, ...param) {
  return ctx.db.prepare(sql).bind(...param).first();
}

async function semua(ctx, sql, ...param) {
  return (await ctx.db.prepare(sql).bind(...param).all()).results;
}

async function jalankan(ctx, sql, ...param) {
  return ctx.db.prepare(sql).bind(...param).run();
}

function keHex(buffer) {
  return [...new Uint8Array(buffer)]
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

function keBase64(buffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)));
}

function dariBase64(teks) {
  return Uint8Array.from(atob(teks), c => c.charCodeAt(0));
}

async function sha256(teks) {
  return keHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(teks)));
}

function samaPersis(a, b) {
  if (a.length !== b.length) {
    return false;
  }

  let beda = 0;

  for (let i = 0; i < a.length; i++) {
    beda |= a[i] ^ b[i];
  }

  return beda === 0;
}


/* =========================================================
   PASSWORD (PBKDF2-SHA256)
   ========================================================= */

async function turunkanKunci(password, salt, iterasi) {
  const kunci = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations: iterasi },
      kunci,
      256
    )
  );
}

async function hashPassword(password, iterasi) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hasil = await turunkanKunci(password, salt, iterasi);

  return `pbkdf2$${iterasi}$${keBase64(salt)}$${keBase64(hasil)}`;
}

/* Iterasi yang dipakai hash tersimpan */
function iterasiHash(tersimpan) {
  return Number(String(tersimpan).split("$")[1]) || 0;
}

async function cocokPassword(password, tersimpan) {
  const [jenis, iterasi, salt, hash] = String(tersimpan).split("$");

  if (jenis !== "pbkdf2" || !salt || !hash) {
    return false;
  }

  const jumlah = Number(iterasi);

  if (!Number.isInteger(jumlah) || jumlah < ITERASI_MIN || jumlah > ITERASI_MAKS) {
    return false;
  }

  const hasil = await turunkanKunci(password, dariBase64(salt), jumlah);

  return samaPersis(hasil, dariBase64(hash));
}


/* =========================================================
   SESI LOGIN
   ========================================================= */

function bacaCookie(ctx, nama) {
  const semuaCookie = ctx.request.headers.get("Cookie") || "";

  for (const bagian of semuaCookie.split(";")) {
    const [kunci, ...nilai] = bagian.trim().split("=");

    if (kunci === nama) {
      return nilai.join("=");
    }
  }

  return "";
}

/* Buat sesi login baru untuk akun ini + pasang cookie */
async function mulaiSesi(ctx, akunId) {
  /* Token acak di cookie, yang disimpan hanya hash-nya */
  const token = keHex(crypto.getRandomValues(new Uint8Array(32)));
  const umur = UMUR_SESI_HARI * 24 * 3600;

  await ctx.db.batch([
    ctx.db
      .prepare("DELETE FROM sesi WHERE kadaluarsa <= ?")
      .bind(sekarangWib()),
    ctx.db
      .prepare("INSERT INTO sesi (token_hash, akun_id, kadaluarsa) VALUES (?, ?, ?)")
      .bind(await sha256(token), akunId, sekarangWib(umur))
  ]);

  buatCookie(ctx, token, umur);

  ctx.akun = undefined;
  ctx.request = new Request(ctx.request.url, {
    headers: { Cookie: `${NAMA_COOKIE}=${token}` }
  });
}

function buatCookie(ctx, nilai, umurDetik) {
  /* Secure hanya kalau https (di laptop/wrangler dev memakai http) */
  const aman = ctx.url.protocol === "https:" ? "; Secure" : "";

  ctx.cookieKeluar =
    `${NAMA_COOKIE}=${nilai}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${umurDetik}${aman}`;
}

/* Akun yang sedang login, selalu dicek ulang ke database
   (akun yang dinonaktifkan Admin langsung keluar) */
async function akunLogin(ctx) {
  if (ctx.akun !== undefined) {
    return ctx.akun;
  }

  ctx.akun = null;

  const token = bacaCookie(ctx, NAMA_COOKIE);

  if (!/^[0-9a-f]{64}$/.test(token)) {
    return null;
  }

  ctx.akun = await satu(
    ctx,
    `SELECT a.id, a.username, a.nama, a.role, a.bagian_id, a.email,
            b.nama AS bagian
       FROM sesi s
       JOIN akun a ON a.id = s.akun_id
  LEFT JOIN bagian b ON b.id = a.bagian_id
      WHERE s.token_hash = ? AND s.kadaluarsa > ? AND a.status = 'approved'`,
    await sha256(token),
    sekarangWib()
  );

  return ctx.akun;
}

async function wajibLogin(ctx) {
  const akun = await akunLogin(ctx);

  if (!akun) {
    gagal("Sesi berakhir. Silakan login lagi.", 401);
  }

  return akun;
}

async function wajibAdmin(ctx) {
  const akun = await wajibLogin(ctx);

  if (akun.role !== "admin") {
    gagal("Hanya Admin yang boleh melakukan ini.", 403);
  }

  return akun;
}

const isAdmin = akun => akun.role === "admin";

/* Akun bagian hanya boleh menyentuh data bagiannya sendiri */
const bolehAkses = (akun, bagianId) =>
  isAdmin(akun) || Number(akun.bagian_id) === Number(bagianId);


/* =========================================================
   BENTUK DATA (sama dengan nama field di script.js)
   ========================================================= */

function akunPublik(a) {
  if (!a) {
    return null;
  }

  return {
    id: String(a.id),
    username: a.username,
    name: a.nama,
    role: a.role,
    department: a.bagian || "",
    email: a.email || ""
  };
}

function barangPublik(b) {
  return {
    id: String(b.id),
    code: b.kode,
    department: b.bagian,
    name: b.nama,
    good: b.jumlah_baik,
    fair: b.jumlah_kurang_baik,
    bad: b.jumlah_rusak_berat,
    lost: b.jumlah_hilang,
    description: b.keterangan || "",
    createdAt: waktuJs(b.created_at),
    updatedAt: waktuJs(b.updated_at)
  };
}

function pinjamPublik(p) {
  return {
    id: String(p.id),
    code: p.kode,
    itemId: p.barang_id === null ? null : String(p.barang_id),
    itemCode: p.kode_barang || "",
    itemName: p.nama_barang,
    quantity: p.jumlah,
    borrower: p.peminjam,
    borrowDate: waktuJs(p.waktu_pinjam),
    returnPlan: p.rencana_kembali || "",
    department: p.bagian,
    status: p.status,
    note: p.keterangan || "",
    returnedAt: waktuJs(p.waktu_kembali)
  };
}

function dokPublik(d) {
  return {
    id: String(d.id),
    parentType: d.barang_id !== null ? "barang" : "peminjaman",
    parentId: String(d.barang_id ?? d.peminjaman_id),
    type: d.tipe,
    fileName: d.nama_asli || "",
    size: d.ukuran,
    mime: d.mime || "",
    /* File dibuka lewat API (dicek login & bagian) */
    url: d.tipe === "link" ? d.url : `api/?aksi=file&id=${d.id}`,
    date: d.tanggal,
    note: d.keterangan || "",
    uploadedBy: d.pengunggah || "-",
    createdAt: waktuJs(d.created_at)
  };
}


/* =========================================================
   AKSI
   ========================================================= */

const AKSI = {
  /* ---------- Status & akun ---------- */

  async status(ctx) {
    const admin = await satu(ctx, "SELECT 1 AS ada FROM akun WHERE role = 'admin' LIMIT 1");

    return {
      adaAdmin: !!admin,
      /* Tombol "Masuk dengan Google" hanya tampil kalau sudah diatur */
      google: googleSiap(ctx.env),
      akun: akunPublik(await akunLogin(ctx))
    };
  },

  async setup_admin(ctx) {
    const username = teks(ctx, "username", 50);
    const password = String(ctx.input.password ?? "");

    if (!username) {
      gagal("Username wajib diisi.");
    }

    if (password.length < 8) {
      gagal("Password minimal 8 karakter.");
    }

    if (password !== String(ctx.input.confirm ?? "")) {
      gagal("Ulangi password tidak sama.");
    }

    if (await satu(ctx, "SELECT 1 AS ada FROM akun WHERE role = 'admin' LIMIT 1")) {
      gagal("Akun Admin sudah ada.");
    }

    if (await satu(ctx, "SELECT 1 AS ada FROM akun WHERE username = ?", username)) {
      gagal("Username sudah dipakai akun bagian.");
    }

    /* Satu perintah: tidak mungkin ada dua admin walau dikirim bersamaan */
    const hasil = await jalankan(
      ctx,
      `INSERT INTO akun (username, password_hash, nama, role, status)
       SELECT ?, ?, 'Admin HISADA', 'admin', 'approved'
        WHERE NOT EXISTS (SELECT 1 FROM akun WHERE role = 'admin')`,
      username,
      await hashPassword(password, ctx.iterasi)
    );

    if (!hasil.meta.changes) {
      gagal("Akun Admin sudah ada.");
    }

    return { pesan: "Akun Admin berhasil dibuat. Silakan login." };
  },

  async login(ctx) {
    const username = teks(ctx, "username", 50);
    const password = String(ctx.input.password ?? "");

    const akun = await satu(ctx, "SELECT * FROM akun WHERE username = ?", username);

    if (!akun) {
      gagal("Username tidak ditemukan.");
    }

    if (!(await cocokPassword(password, akun.password_hash))) {
      gagal("Password salah.");
    }

    if (akun.status !== "approved") {
      gagal(
        akun.status === "pending"
          ? "Akun masih menunggu persetujuan Admin."
          : "Akun tidak disetujui."
      );
    }

    /* PBKDF2_ITERASI diubah? Perbarui hash password saat login */
    if (iterasiHash(akun.password_hash) !== ctx.iterasi) {
      await jalankan(
        ctx,
        "UPDATE akun SET password_hash = ? WHERE id = ?",
        await hashPassword(password, ctx.iterasi),
        akun.id
      );
    }

    await mulaiSesi(ctx, akun.id);

    return { akun: akunPublik(await akunLogin(ctx)) };
  },

  async logout(ctx) {
    const token = bacaCookie(ctx, NAMA_COOKIE);

    if (/^[0-9a-f]{64}$/.test(token)) {
      await jalankan(ctx, "DELETE FROM sesi WHERE token_hash = ?", await sha256(token));
    }

    buatCookie(ctx, "", 0);
  },

  async daftar(ctx) {
    const nama = teks(ctx, "name", 100);
    const username = teks(ctx, "username", 50);
    const password = String(ctx.input.password ?? "");
    const bagian = teks(ctx, "department", 50);

    if (!nama || !username || !password || !bagian) {
      gagal("Semua data harus diisi.");
    }

    const baris = await satu(ctx, "SELECT id FROM bagian WHERE nama = ?", bagian);

    if (!baris) {
      gagal("Bagian tidak valid.");
    }

    const lama = await satu(ctx, "SELECT role FROM akun WHERE username = ?", username);

    if (lama) {
      gagal(
        lama.role === "admin"
          ? "Username tersebut khusus Admin."
          : "Username sudah digunakan."
      );
    }

    await jalankan(
      ctx,
      `INSERT INTO akun (username, password_hash, nama, role, bagian_id, status)
       VALUES (?, ?, ?, 'bagian', ?, 'pending')`,
      username,
      await hashPassword(password, ctx.iterasi),
      nama,
      baris.id
    );

    return { pesan: "Pendaftaran berhasil. Tunggu persetujuan Admin." };
  },

  async akun_status(ctx) {
    await wajibAdmin(ctx);

    const id = angka(ctx, "id");
    const status = teks(ctx, "status", 20);

    if (!["approved", "rejected"].includes(status)) {
      gagal("Status tidak valid.");
    }

    const hasil = await jalankan(
      ctx,
      `UPDATE akun SET status = ?, updated_at = ?
        WHERE id = ? AND role = 'bagian'`,
      status,
      sekarangWib(),
      id
    );

    if (!hasil.meta.changes) {
      gagal("Akun tidak ditemukan.");
    }

    /* Akun dinonaktifkan → semua sesinya ikut berakhir */
    if (status === "rejected") {
      await jalankan(ctx, "DELETE FROM sesi WHERE akun_id = ?", id);
    }
  },

  /* Admin mengisi / menghapus email Google akun bagian */
  async akun_email(ctx) {
    await wajibAdmin(ctx);

    const id = angka(ctx, "id");
    const email = normalEmail(teks(ctx, "email", 254));

    if (teks(ctx, "email", 254) && !email) {
      gagal("Format email tidak valid.");
    }

    const akun = await satu(ctx, "SELECT id FROM akun WHERE id = ? AND role = 'bagian'", id);

    if (!akun) {
      gagal("Akun tidak ditemukan.");
    }

    if (email && await satu(ctx, "SELECT 1 AS ada FROM akun WHERE email = ? AND id <> ?", email, id)) {
      gagal("Email ini sudah terhubung ke akun lain.");
    }

    await jalankan(
      ctx,
      "UPDATE akun SET email = ?, updated_at = ? WHERE id = ?",
      email || null,
      sekarangWib(),
      id
    );
  },

  /* Lepas Google dari akun sendiri */
  async google_lepas(ctx) {
    const akun = await wajibLogin(ctx);

    await jalankan(
      ctx,
      "UPDATE akun SET email = NULL, updated_at = ? WHERE id = ?",
      sekarangWib(),
      akun.id
    );
  },

  /* ---------- Data ---------- */

  async data(ctx) {
    const akun = await wajibLogin(ctx);
    const admin = isAdmin(akun);

    const filter = admin ? "" : "WHERE x.bagian_id = ?";
    const param = admin ? [] : [akun.bagian_id];

    const barang = await semua(
      ctx,
      `SELECT x.*, bg.nama AS bagian
         FROM barang x
         JOIN bagian bg ON bg.id = x.bagian_id
         ${filter}
     ORDER BY x.kode`,
      ...param
    );

    const pinjam = await semua(
      ctx,
      `SELECT x.*, bg.nama AS bagian
         FROM peminjaman x
         JOIN bagian bg ON bg.id = x.bagian_id
         ${filter}
     ORDER BY x.waktu_pinjam DESC, x.id DESC`,
      ...param
    );

    const dokumentasi = await semua(
      ctx,
      `SELECT d.id, d.barang_id, d.peminjaman_id, d.tipe, d.nama_asli,
              d.mime, d.ukuran, d.url, d.tanggal, d.keterangan,
              d.created_at, a.nama AS pengunggah
         FROM dokumentasi d
    LEFT JOIN barang b     ON b.id = d.barang_id
    LEFT JOIN peminjaman p ON p.id = d.peminjaman_id
    LEFT JOIN akun a       ON a.id = d.diunggah_oleh
        ${admin ? "" : "WHERE COALESCE(b.bagian_id, p.bagian_id) = ?"}
     ORDER BY d.tanggal DESC, d.id DESC`,
      ...param
    );

    let akunBagian = [];

    if (admin) {
      akunBagian = (
        await semua(
          ctx,
          `SELECT a.*, bg.nama AS bagian
             FROM akun a
             JOIN bagian bg ON bg.id = a.bagian_id
            WHERE a.role = 'bagian'
         ORDER BY a.created_at`
        )
      ).map(a => ({
        id: String(a.id),
        username: a.username,
        name: a.nama,
        department: a.bagian,
        role: a.role,
        status: a.status,
        email: a.email || "",
        createdAt: waktuJs(a.created_at)
      }));
    }

    return {
      akun: akunPublik(akun),
      bagian: (await semua(ctx, "SELECT nama FROM bagian ORDER BY id")).map(b => b.nama),
      barang: barang.map(barangPublik),
      peminjaman: pinjam.map(pinjamPublik),
      akunBagian,
      dokumentasi: dokumentasi.map(dokPublik),
      /* Acara dilihat semua akun (jadwal bersama) */
      acara: await ACARA.daftarAcara(ctx)
    };
  },

  /* ---------- Barang ---------- */

  async barang_simpan(ctx) {
    const akun = await wajibLogin(ctx);

    const id = angka(ctx, "id");
    const nama = teks(ctx, "name", 150);
    const baik = angka(ctx, "good");
    const kurang = angka(ctx, "fair");
    const rusak = angka(ctx, "bad");
    const hilang = angka(ctx, "lost");
    const ket = teks(ctx, "description", 2000);

    if (!nama) {
      gagal("Nama barang wajib diisi.");
    }

    /* Akun bagian selalu ke bagiannya sendiri */
    let bagianId;

    if (isAdmin(akun)) {
      const baris = await satu(ctx, "SELECT id FROM bagian WHERE nama = ?", teks(ctx, "department", 50));

      if (!baris) {
        gagal("Bagian tidak valid.");
      }

      bagianId = baris.id;
    } else {
      bagianId = akun.bagian_id;
    }

    const waktu = sekarangWib();

    /* Nomor barang berikutnya untuk bagian (mis. LOG-004), dihitung
       di dalam perintah yang sama supaya tidak dobel */
    const kodeBaru = `(
      SELECT bg.kode || '-' || printf('%03d', COALESCE((
        SELECT MAX(CAST(substr(x.kode, 5) AS INTEGER))
          FROM barang x
         WHERE x.kode LIKE bg.kode || '-%' AND x.id <> ?
      ), 0) + 1)
      FROM bagian bg WHERE bg.id = ?
    )`;

    if (id === 0) {
      const hasil = await jalankan(
        ctx,
        `INSERT INTO barang
           (kode, bagian_id, nama, jumlah_baik, jumlah_kurang_baik,
            jumlah_rusak_berat, jumlah_hilang, keterangan,
            dibuat_oleh, diubah_oleh, created_at, updated_at)
         VALUES (${kodeBaru}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        0, bagianId,
        bagianId, nama, baik, kurang, rusak, hilang, ket,
        akun.id, akun.id, waktu, waktu
      );

      return { id: String(hasil.meta.last_row_id) };
    }

    const lama = await satu(ctx, "SELECT * FROM barang WHERE id = ?", id);

    if (!lama) {
      gagal("Data tidak ditemukan.");
    }

    if (!bolehAkses(akun, lama.bagian_id)) {
      gagal("Akses ditolak.", 403);
    }

    /* Yang keluar = pinjaman biasa + barang acara yang sudah diambil */
    const dipinjam = await ACARA.barangKeluar(ctx, id);
    const pindah = Number(lama.bagian_id) !== Number(bagianId);

    if (dipinjam > 0 && pindah) {
      gagal(`Barang ini masih dipinjam ${dipinjam} unit. Kembalikan dulu sebelum pindah bagian.`);
    }

    if (pindah && await ACARA.adaPesananAcara(ctx, id)) {
      gagal("Barang ini sedang dipesan untuk acara. Selesaikan atau tolak pesanannya dulu sebelum pindah bagian.");
    }

    /* Yang dipinjam selalu diambil dari stok Baik */
    if (baik < dipinjam) {
      gagal(`Masih ada ${dipinjam} unit yang dipinjam. Jumlah Baik tidak boleh kurang dari itu.`);
    }

    await jalankan(
      ctx,
      `UPDATE barang
          SET kode = ${pindah ? kodeBaru : "kode"},
              bagian_id = ?, nama = ?,
              jumlah_baik = ?, jumlah_kurang_baik = ?,
              jumlah_rusak_berat = ?, jumlah_hilang = ?,
              keterangan = ?, diubah_oleh = ?, updated_at = ?
        WHERE id = ?`,
      ...(pindah ? [id, bagianId] : []),
      bagianId, nama, baik, kurang, rusak, hilang, ket,
      akun.id, waktu, id
    );

    return { id: String(id) };
  },

  async barang_hapus(ctx) {
    const akun = await wajibLogin(ctx);
    const id = angka(ctx, "id");

    const barang = await satu(ctx, "SELECT bagian_id FROM barang WHERE id = ?", id);

    if (!barang) {
      gagal("Data tidak ditemukan.");
    }

    if (!bolehAkses(akun, barang.bagian_id)) {
      gagal("Akses ditolak.", 403);
    }

    const dipinjam = await ACARA.barangKeluar(ctx, id);

    if (dipinjam > 0) {
      gagal(`Barang ini masih dipinjam ${dipinjam} unit. Kembalikan dulu sebelum dihapus.`);
    }

    if (await ACARA.adaPesananAcara(ctx, id)) {
      gagal("Barang ini sedang dipesan untuk acara. Selesaikan atau tolak pesanannya dulu sebelum dihapus.");
    }

    /* Bukti + isi file ikut terhapus (ON DELETE CASCADE) */
    await jalankan(ctx, "DELETE FROM barang WHERE id = ?", id);
  },

  /* ---------- Peminjaman ---------- */

  async pinjam_simpan(ctx) {
    const akun = await wajibLogin(ctx);

    const id = angka(ctx, "id");
    const barangId = angka(ctx, "itemId");
    const jumlah = angka(ctx, "quantity");
    const peminjam = teks(ctx, "borrower", 100);
    const waktu = waktuDb(teks(ctx, "borrowDate", 20));
    const rencanaIsi = teks(ctx, "returnPlan", 10);
    const rencana = tanggalDb(rencanaIsi);
    const ket = teks(ctx, "note", 2000);

    if (!barangId || jumlah <= 0 || !peminjam || !waktu) {
      gagal("Lengkapi data peminjaman.");
    }

    if (rencanaIsi && !rencana) {
      gagal("Tanggal rencana kembali tidak valid.");
    }

    if (rencana && rencana < waktu.slice(0, 10)) {
      gagal("Rencana kembali tidak boleh sebelum tanggal pinjam.");
    }

    const lama = id ? await ambilPinjaman(ctx, akun, id) : null;

    const barang = await satu(ctx, "SELECT * FROM barang WHERE id = ?", barangId);

    if (!barang || !bolehAkses(akun, barang.bagian_id)) {
      gagal("Barang tidak ditemukan.");
    }

    /* Cek stok (hanya kondisi Baik), kecuali pinjaman yang sudah
       dikembalikan. Trigger di D1 menjaga lagi kalau bersamaan. */
    if (!lama || lama.status !== "Dikembalikan") {
      /* Dihitung untuk rentang pinjam: tanggal pinjam s.d. rencana kembali
         (tanpa rencana = sampai kapan pun), termasuk pesanan acara */
      const tersedia = Math.max(
        0,
        barang.jumlah_baik -
          (await ACARA.stokTerpakai(ctx, barangId, waktu.slice(0, 10), rencana || "9999-12-31", { pinjam: id }))
      );

      if (jumlah > tersedia) {
        gagal(`Stok tidak cukup. Yang bisa dipinjam: ${tersedia} unit.`);
      }
    }

    const sekarang = sekarangWib();

    if (lama) {
      await jalankan(
        ctx,
        `UPDATE peminjaman
            SET barang_id = ?, kode_barang = ?, nama_barang = ?,
                bagian_id = ?, jumlah = ?, peminjam = ?,
                waktu_pinjam = ?, rencana_kembali = ?, keterangan = ?,
                updated_at = ?
          WHERE id = ?`,
        barangId, barang.kode, barang.nama, barang.bagian_id,
        jumlah, peminjam, waktu, rencana, ket, sekarang, id
      );

      return { id: String(id) };
    }

    const hasil = await jalankan(
      ctx,
      `INSERT INTO peminjaman
         (kode, barang_id, kode_barang, nama_barang, bagian_id, jumlah,
          peminjam, waktu_pinjam, rencana_kembali, keterangan,
          dicatat_oleh, created_at, updated_at)
       VALUES (
         (SELECT 'PJM-' || printf('%03d', COALESCE(MAX(CAST(substr(kode, 5) AS INTEGER)), 0) + 1)
            FROM peminjaman WHERE kode LIKE 'PJM-%'),
         ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       )`,
      barangId, barang.kode, barang.nama, barang.bagian_id, jumlah,
      peminjam, waktu, rencana, ket, akun.id, sekarang, sekarang
    );

    return { id: String(hasil.meta.last_row_id) };
  },

  async pinjam_kembali(ctx) {
    const akun = await wajibLogin(ctx);
    const id = angka(ctx, "id");

    await ambilPinjaman(ctx, akun, id);

    /* Waktu kembali tidak boleh sebelum waktu pinjam */
    await jalankan(
      ctx,
      `UPDATE peminjaman
          SET status = 'Dikembalikan',
              waktu_kembali = MAX(?, waktu_pinjam),
              updated_at = ?
        WHERE id = ? AND status = 'Dipinjam'`,
      sekarangWib(),
      sekarangWib(),
      id
    );
  },

  async pinjam_hapus(ctx) {
    const akun = await wajibLogin(ctx);
    const id = angka(ctx, "id");

    await ambilPinjaman(ctx, akun, id);

    await jalankan(ctx, "DELETE FROM peminjaman WHERE id = ?", id);
  },

  /* ---------- Dokumentasi / bukti ---------- */

  async dok_tambah(ctx) {
    const akun = await wajibLogin(ctx);

    if (!ctx.form) {
      gagal("Format kiriman tidak valid.");
    }

    const jenis = formTeks(ctx, "parentType", 20);
    const id = Number(formTeks(ctx, "parentId", 20)) || 0;
    const cara = formTeks(ctx, "kind", 10) || "upload";
    const ket = formTeks(ctx, "note", 255);
    const tgl = tanggalDb(formTeks(ctx, "date", 10));

    await indukBukti(ctx, akun, jenis, id);

    if (!tgl) {
      gagal("Tanggal dokumentasi wajib diisi.");
    }

    if (tgl > hariIniWib()) {
      gagal("Tanggal dokumentasi tidak boleh setelah hari ini.");
    }

    const kolom = jenis === "barang" ? "barang_id" : "peminjaman_id";

    /* ---------- Link (hanya untuk peminjaman) ---------- */
    if (cara === "link") {
      if (jenis !== "peminjaman") {
        gagal("Bukti barang harus berupa foto.");
      }

      const url = formTeks(ctx, "url", 600);
      let valid = false;

      try {
        const u = new URL(url);
        valid = ["http:", "https:"].includes(u.protocol) && url.length <= 500;
      } catch (error) {
        valid = false;
      }

      if (!valid) {
        gagal("Link tidak valid. Harus diawali http:// atau https://");
      }

      await jalankan(
        ctx,
        `INSERT INTO dokumentasi
           (${kolom}, tipe, url, tanggal, keterangan, diunggah_oleh, created_at)
         VALUES (?, 'link', ?, ?, ?, ?, ?)`,
        id, url, tgl, ket, akun.id, sekarangWib()
      );

      return;
    }

    /* ---------- Upload file ---------- */
    const file = ctx.form.get("file");

    if (!file || typeof file === "string" || file.size === 0) {
      gagal("Pilih file bukti dulu.");
    }

    if (file.size > MAKS_UKURAN_BUKTI) {
      gagal("File terlalu besar. Maksimal 1,5 MB.");
    }

    const isi = new Uint8Array(await file.arrayBuffer());
    const info = jenisFile(isi);

    if (!info) {
      gagal("Jenis file tidak didukung. Gunakan JPG, PNG, WebP, atau PDF.");
    }

    if (jenis === "barang" && info.tipe !== "gambar") {
      gagal("Bukti barang harus berupa foto (JPG, PNG, atau WebP).");
    }

    /* Bukti + isi file disimpan bersamaan (satu transaksi) */
    await ctx.db.batch([
      ctx.db
        .prepare(
          `INSERT INTO dokumentasi
             (${kolom}, tipe, nama_asli, mime, ukuran,
              tanggal, keterangan, diunggah_oleh, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          id, info.tipe, String(file.name || "bukti").slice(0, 255),
          info.mime, isi.byteLength, tgl, ket, akun.id, sekarangWib()
        ),
      ctx.db
        .prepare("INSERT INTO dokumentasi_file (dokumentasi_id, isi) VALUES (last_insert_rowid(), ?)")
        .bind(isi)
    ]);
  },

  async dok_hapus(ctx) {
    const akun = await wajibLogin(ctx);
    const dok = await ambilBukti(ctx, akun, angka(ctx, "id"));

    /* Isi file ikut terhapus (ON DELETE CASCADE) */
    await jalankan(ctx, "DELETE FROM dokumentasi WHERE id = ?", dok.id);
  },

  /* Tampilkan file bukti (gambar / PDF) */
  async file(ctx) {
    const akun = await wajibLogin(ctx);
    const dok = await ambilBukti(ctx, akun, Number(ctx.url.searchParams.get("id")) || 0);

    const baris = await satu(
      ctx,
      "SELECT isi FROM dokumentasi_file WHERE dokumentasi_id = ?",
      dok.id
    );

    if (!baris || dok.tipe === "link") {
      gagal("File tidak ditemukan.", 404);
    }

    const isi = baris.isi instanceof ArrayBuffer
      ? new Uint8Array(baris.isi)
      : Uint8Array.from(baris.isi);

    const nama = encodeURIComponent(String(dok.nama_asli || "bukti"));

    return new Response(isi, {
      headers: {
        "Content-Type": dok.mime,
        "Content-Length": String(isi.byteLength),
        "Content-Disposition": `inline; filename*=UTF-8''${nama}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=86400"
      }
    });
  }
};


/* Fitur Pinjam-Pakai Fasilitas Acara (src/acara.js) */
const ACARA = buatAksiAcara({
  gagal, satu, semua, jalankan, teks, angka, tanggalDb,
  sekarangWib, hariIniWib, wajibLogin, wajibAdmin, isAdmin,
  bolehAkses, waktuJs
});

Object.assign(AKSI, ACARA.aksi);


/* =========================================================
   FUNGSI PEMBANTU AKSI
   ========================================================= */

/* Pinjaman + cek boleh diakses akun ini */
async function ambilPinjaman(ctx, akun, id) {
  const pinjam = await satu(ctx, "SELECT * FROM peminjaman WHERE id = ?", id);

  if (!pinjam) {
    gagal("Data tidak ditemukan.");
  }

  if (!bolehAkses(akun, pinjam.bagian_id)) {
    gagal("Akses ditolak.", 403);
  }

  return pinjam;
}

/* Barang / peminjaman yang akan diberi bukti + cek akses */
async function indukBukti(ctx, akun, jenis, id) {
  let induk = null;

  if (jenis === "barang") {
    induk = await satu(ctx, "SELECT id, bagian_id FROM barang WHERE id = ?", id);
  } else if (jenis === "peminjaman") {
    induk = await satu(ctx, "SELECT id, bagian_id FROM peminjaman WHERE id = ?", id);
  } else {
    gagal("Jenis bukti tidak valid.");
  }

  if (!induk) {
    gagal("Data tidak ditemukan.");
  }

  if (!bolehAkses(akun, induk.bagian_id)) {
    gagal("Akses ditolak.", 403);
  }

  return induk;
}

/* Bukti beserta cek akses lewat barang / peminjamannya */
async function ambilBukti(ctx, akun, id) {
  const dok = await satu(
    ctx,
    `SELECT d.id, d.tipe, d.nama_asli, d.mime,
            COALESCE(b.bagian_id, p.bagian_id) AS bagian_id
       FROM dokumentasi d
  LEFT JOIN barang b     ON b.id = d.barang_id
  LEFT JOIN peminjaman p ON p.id = d.peminjaman_id
      WHERE d.id = ?`,
    id
  );

  if (!dok) {
    gagal("Bukti tidak ditemukan.", 404);
  }

  if (!bolehAkses(akun, dok.bagian_id)) {
    gagal("Akses ditolak.", 403);
  }

  return dok;
}

/* =========================================================
   LOGIN GOOGLE (OAuth 2.0 / OpenID Connect)
   ---------------------------------------------------------
   Hanya untuk akun yang SUDAH ADA dan emailnya sudah
   terhubung (lewat "Hubungkan Google" atau diisi Admin).
   Butuh: GOOGLE_CLIENT_ID (vars) + GOOGLE_CLIENT_SECRET (secret).
   ========================================================= */

function googleSiap(env) {
  return !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function normalEmail(nilai) {
  const email = String(nilai || "").trim().toLowerCase();

  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254
    ? email
    : "";
}

/* Kembali ke halaman utama dengan kode hasil (?google=...) */
function keBeranda(ctx, hasil) {
  const headers = new Headers({
    Location: `/?google=${encodeURIComponent(hasil)}`,
    "Cache-Control": "no-store"
  });

  /* Hapus cookie state OAuth */
  headers.append(
    "Set-Cookie",
    `${NAMA_COOKIE_OAUTH}=; Path=/api/google; HttpOnly; SameSite=Lax; Max-Age=0`
  );

  if (ctx.cookieKeluar) {
    headers.append("Set-Cookie", ctx.cookieKeluar);
  }

  return new Response(null, { status: 302, headers });
}

/* Isi id_token (JWT) — aman dibaca tanpa cek tanda tangan karena
   diterima langsung dari server Google lewat HTTPS dengan client secret */
function isiJwt(jwt) {
  const bagian = String(jwt || "").split(".");

  if (bagian.length !== 3) {
    return null;
  }

  try {
    const base64 = bagian[1].replace(/-/g, "+").replace(/_/g, "/");
    const teksJson = new TextDecoder().decode(dariBase64(base64 + "===".slice((base64.length + 3) % 4)));

    return JSON.parse(teksJson);
  } catch (error) {
    return null;
  }
}

async function tanganiGoogle(request, env, url) {
  const ctx = buatKonteks(request, env, url);

  try {
    if (!env.DB) {
      return keBeranda(ctx, "gagal");
    }

    await pastikanSkema(env);

    if (!googleSiap(env)) {
      return keBeranda(ctx, "belum-diatur");
    }

    const redirectUri = `${url.origin}/api/google/kembali`;

    /* ---------- 1. Berangkat ke Google ---------- */
    if (url.pathname === "/api/google/mulai") {
      const mode = url.searchParams.get("mode") === "hubungkan" ? "hubungkan" : "login";

      if (mode === "hubungkan" && !(await akunLogin(ctx))) {
        return keBeranda(ctx, "sesi");
      }

      /* State acak: mencegah orang lain menyelipkan login palsu */
      const state = keHex(crypto.getRandomValues(new Uint8Array(24)));
      const aman = url.protocol === "https:" ? "; Secure" : "";

      const tujuan = new URL(GOOGLE_AUTH_URL);
      tujuan.search = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid email profile",
        state,
        prompt: "select_account"
      }).toString();

      return new Response(null, {
        status: 302,
        headers: {
          Location: tujuan.toString(),
          "Cache-Control": "no-store",
          "Set-Cookie": `${NAMA_COOKIE_OAUTH}=${state}.${mode}; Path=/api/google; HttpOnly; SameSite=Lax; Max-Age=600${aman}`
        }
      });
    }

    /* ---------- 2. Kembali dari Google ---------- */
    if (url.searchParams.get("error")) {
      return keBeranda(ctx, "batal");
    }

    const [stateCookie, mode] = bacaCookie(ctx, NAMA_COOKIE_OAUTH).split(".");
    const state = url.searchParams.get("state") || "";
    const code = url.searchParams.get("code") || "";

    if (!stateCookie || !code || !samaPersis(new TextEncoder().encode(stateCookie), new TextEncoder().encode(state))) {
      return keBeranda(ctx, "gagal");
    }

    const tokenRes = await fetch(env.GOOGLE_TOKEN_URL || GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: "authorization_code"
      })
    });

    const token = await tokenRes.json().catch(() => ({}));
    const info = tokenRes.ok ? isiJwt(token.id_token) : null;
    const sekarang = Math.floor(Date.now() / 1000);

    if (
      !info ||
      info.aud !== env.GOOGLE_CLIENT_ID ||
      !["accounts.google.com", "https://accounts.google.com"].includes(info.iss) ||
      !(info.email_verified === true || info.email_verified === "true") ||
      Number(info.exp) < sekarang
    ) {
      console.error("[HISADA] token Google tidak valid", tokenRes.status, token.error || "");
      return keBeranda(ctx, "gagal");
    }

    const email = normalEmail(info.email);

    if (!email) {
      return keBeranda(ctx, "gagal");
    }

    /* Hubungkan Google ke akun yang sedang login */
    if (mode === "hubungkan") {
      const akun = await akunLogin(ctx);

      if (!akun) {
        return keBeranda(ctx, "sesi");
      }

      if (await satu(ctx, "SELECT 1 AS ada FROM akun WHERE email = ? AND id <> ?", email, akun.id)) {
        return keBeranda(ctx, "dipakai");
      }

      await jalankan(
        ctx,
        "UPDATE akun SET email = ?, updated_at = ? WHERE id = ?",
        email,
        sekarangWib(),
        akun.id
      );

      return keBeranda(ctx, "terhubung");
    }

    /* Masuk dengan Google: hanya akun yang emailnya sudah terhubung */
    const akun = await satu(ctx, "SELECT id, status FROM akun WHERE email = ?", email);

    if (!akun) {
      return keBeranda(ctx, "tidak-terdaftar");
    }

    if (akun.status !== "approved") {
      return keBeranda(ctx, akun.status === "pending" ? "menunggu" : "ditolak");
    }

    await mulaiSesi(ctx, akun.id);

    return keBeranda(ctx, "masuk");
  } catch (error) {
    console.error("[HISADA] login Google", error);
    return keBeranda(ctx, "gagal");
  }
}

/* Jenis file dibaca dari isi file, bukan dari nama file */
function jenisFile(b) {
  const awal = (...angka) => angka.every((n, i) => b[i] === n);
  const teksDi = (posisi, kata) =>
    [...kata].every((c, i) => b[posisi + i] === c.charCodeAt(0));

  if (b.length > 3 && awal(0xff, 0xd8, 0xff)) {
    return { mime: "image/jpeg", tipe: "gambar" };
  }

  if (b.length > 24 && awal(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) && teksDi(12, "IHDR")) {
    return { mime: "image/png", tipe: "gambar" };
  }

  if (b.length > 12 && teksDi(0, "RIFF") && teksDi(8, "WEBP")) {
    return { mime: "image/webp", tipe: "gambar" };
  }

  if (b.length > 5 && teksDi(0, "%PDF-")) {
    return { mime: "application/pdf", tipe: "file" };
  }

  return null;
}
