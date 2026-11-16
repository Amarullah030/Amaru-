/* =========================================================
   KEAMANAN AKUN · RIWAYAT AKTIVITAS · EKSPOR EXCEL
   (memakai fungsi bantu dari script.js)
   ========================================================= */

/* SheetJS dimuat hanya saat tombol Ekspor ditekan */
const XLSX_URL = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
const XLSX_SRI = "sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw";

let historyRows = [];
let historyMore = false;


/* =========================
   GANTI PASSWORD (akun sendiri)
========================= */

function openPasswordModal() {
  $("passwordForm")?.reset();

  const modal = $("passwordModal");

  if (modal) {
    modal.classList.remove("hidden");
    runAnimation("modal", modal);
  }
}

function closePasswordModal() {
  $("passwordForm")?.reset();
  $("passwordModal")?.classList.add("hidden");
}

async function savePasswordFromForm() {
  const newPassword = getValue("newPassword");

  if (newPassword.length < 8) {
    alert("Password baru minimal 8 karakter.");
    return;
  }

  if (newPassword !== getValue("newPasswordConfirm")) {
    alert("Ulangi password baru tidak sama.");
    return;
  }

  try {
    const result = await api("ganti_password", {
      oldPassword: getValue("oldPassword"),
      newPassword,
      confirm: getValue("newPasswordConfirm")
    });

    closePasswordModal();
    alert(result.pesan || "Password berhasil diganti.");
  } catch (error) {
    alert(error.message);
  }
}


/* =========================
   RESET PASSWORD (Admin → akun bagian)
========================= */

async function resetUserPassword(id) {
  if (!isAdmin()) {
    return;
  }

  const user = users().find(item => item.id === id);

  if (!user) {
    return;
  }

  const password = prompt(
    `Password baru untuk ${user.name} (${user.username}), minimal 8 karakter.\n` +
    "Sampaikan ke pemilik akun dan minta ia menggantinya setelah login."
  );

  if (password === null) {
    return;
  }

  if (password.length < 8) {
    alert("Password minimal 8 karakter.");
    return;
  }

  try {
    const result = await api("akun_reset_password", { id, password });
    alert(result.pesan);
  } catch (error) {
    alert(error.message);
  }
}


/* =========================
   RIWAYAT AKTIVITAS
========================= */

async function loadHistory(more = false) {
  const body = $("historyTableBody");

  if (!more && body) {
    body.innerHTML = `<tr><td colspan="6">Memuat riwayat…</td></tr>`;
  }

  const last = historyRows[historyRows.length - 1];

  try {
    const result = await api(
      "riwayat",
      null,
      more && last ? { sebelum: last.id } : null
    );

    historyRows = more
      ? historyRows.concat(result.riwayat || [])
      : (result.riwayat || []);

    historyMore = !!result.lagi;
  } catch (error) {
    if (body) {
      body.innerHTML = `<tr><td colspan="6">${escapeHTML(error.message)}</td></tr>`;
    }

    return;
  }

  renderHistory();
}

function renderHistory() {
  const body = $("historyTableBody");

  if (!body) {
    return;
  }

  const terms =
    String(getValue("historySearch") || "")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

  const rows = historyRows.filter(row => {
    const text =
      `${row.by} ${row.action} ${row.object} ${row.detail} ${row.department}`.toLowerCase();

    return terms.every(term => text.includes(term));
  });

  $("historyMoreButton")?.classList.toggle("hidden", !historyMore);

  if (rows.length === 0) {
    body.innerHTML = `
      <tr>
        <td colspan="6">
          ${historyRows.length ? "Tidak ada riwayat yang cocok." : "Belum ada riwayat aktivitas."}
        </td>
      </tr>
    `;

    return;
  }

  body.innerHTML = rows.map(row => `
    <tr>
      <td>${formatDateTime(row.time)}</td>
      <td>${escapeHTML(row.by)}</td>
      <td>
        ${escapeHTML(row.action)}
        ${row.hasCopy ? `<br><small class="history-copy" title="Salinan data yang dihapus tersimpan di database">💾 salinan tersimpan</small>` : ""}
      </td>
      <td>${escapeHTML(row.object || "-")}</td>
      <td>${escapeHTML(row.detail || "-")}</td>
      <td>${escapeHTML(row.department || "-")}</td>
    </tr>
  `).join("");

  runAnimation("rows", body);
}


/* =========================
   EKSPOR EXCEL
========================= */

/* Isi tiap sheet (hanya data yang boleh dilihat akun ini) */
function exportSheets() {
  const docCount = (type, id) => docsFor(type, id).length;

  const sheets = {
    "Barang": items().map(item => ({
      "Kode": item.code,
      "Nama Barang": item.name,
      "Bagian": item.department,
      "Baik": normalizeNumber(item.good),
      "Kurang Baik": normalizeNumber(item.fair),
      "Rusak Berat": normalizeNumber(item.bad),
      "Hilang": normalizeNumber(item.lost),
      "Total":
        normalizeNumber(item.good) + normalizeNumber(item.fair) +
        normalizeNumber(item.bad) + normalizeNumber(item.lost),
      "Sedang Dipinjam": borrowedCount(item.id),
      "Keterangan": item.description || "",
      "Jumlah Bukti": docCount("barang", item.id),
      "Diperbarui": formatDateTime(item.updatedAt)
    })),

    "Peminjaman": loans().map(loan => ({
      "Kode": loan.code,
      "Kode Barang": loan.itemCode,
      "Nama Barang": loan.itemName,
      "Bagian": loan.department,
      "Jumlah": normalizeNumber(loan.quantity),
      "Peminjam": loan.borrower,
      "Waktu Pinjam": formatDateTime(loan.borrowDate),
      "Rencana Kembali": loan.returnPlan ? formatDate(loan.returnPlan) : "",
      "Status": loan.status,
      "Waktu Kembali": loan.returnedAt ? formatDateTime(loan.returnedAt) : "",
      "Keterangan": loan.note || "",
      "Jumlah Bukti": docCount("peminjaman", loan.id)
    })),

    "Fasilitas Acara": events().flatMap(ev =>
      ev.items.map(item => ({
        "Kode Acara": ev.code,
        "Nama Acara": ev.name,
        "Jenis": ev.type,
        "Mulai": formatDate(ev.start),
        "Selesai": formatDate(ev.end),
        "Lokasi": ev.location,
        "Penanggung Jawab": ev.organizer,
        "Pemesan": `${ev.createdBy} (${ev.department})`,
        "Status Acara": ev.status,
        "Kode Barang": item.itemCode,
        "Nama Barang": item.itemName,
        "Bagian Pemilik": item.department,
        "Jumlah": item.quantity,
        "Status Barang": item.status,
        "Kembali Baik": item.returnGood ?? "",
        "Kembali Rusak": item.returnDamaged ?? "",
        "Kembali Hilang": item.returnLost ?? "",
        "Alasan Tolak": item.reason || ""
      }))
    ),

    "Bukti": serverData.dokumentasi.map(doc => {
      const parent =
        doc.parentType === "barang"
          ? items().find(item => item.id === doc.parentId)
          : loans().find(loan => loan.id === doc.parentId);

      return {
        "Untuk": doc.parentType === "barang" ? "Barang" : "Peminjaman",
        "Kode": parent?.code || "",
        "Tanggal": formatDate(doc.date),
        "Link": doc.type === "link" ? doc.url : `(file lama) ${doc.fileName}`,
        "Keterangan": doc.note || "",
        "Diunggah Oleh": doc.uploadedBy
      };
    })
  };

  sheets["Laporan Kerusakan"] = (serverData.laporan || []).map(report => ({
    "Kode": report.code,
    "Tanggal Lapor": formatDateTime(report.reportedAt),
    "Jenis": report.type === "barang" ? "Barang" : "Fasilitas",
    "Kode Barang": report.itemCode,
    "Barang / Fasilitas": report.objectName,
    "Bagian": report.department,
    "Lokasi": report.location,
    "Jumlah": report.quantity,
    "Tingkat": report.level,
    "Kerusakan": report.description,
    "Pelapor": report.reporter,
    "Status": report.status,
    "Hasil": report.result,
    "Petugas": report.staff,
    "Catatan Petugas": report.staffNote,
    "Alasan Ditolak": report.rejectReason,
    "Selesai": report.finishedAt ? formatDateTime(report.finishedAt) : "",
    "Link Foto": report.photoUrl
  }));

  if (isAdmin()) {
    sheets["Akun"] = users().map(user => ({
      "Nama": user.name,
      "Username": user.username,
      "Peran": user.roleLabel || user.role,
      "Bagian": user.department,
      "Keterangan": user.note || "",
      "Status": user.status,
      "Email Google": user.email || "",
      "Dibuat": formatDate(user.createdAt)
    }));
  }

  return sheets;
}

function loadXlsx() {
  if (window.XLSX) {
    return Promise.resolve(window.XLSX);
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = XLSX_URL;
    script.integrity = XLSX_SRI;
    script.crossOrigin = "anonymous";
    script.onload = () => resolve(window.XLSX);
    script.onerror = () => reject(new Error("Gagal memuat alat Excel. Cek koneksi internet."));
    document.head.appendChild(script);
  });
}

async function exportExcel() {
  let XLSX;

  try {
    XLSX = await loadXlsx();
  } catch (error) {
    alert(error.message);
    return;
  }

  const book = XLSX.utils.book_new();

  Object.entries(exportSheets()).forEach(([name, rows]) => {
    const sheet = rows.length
      ? XLSX.utils.json_to_sheet(rows)
      : XLSX.utils.aoa_to_sheet([["(kosong)"]]);

    /* Lebar kolom secukupnya */
    if (rows.length) {
      sheet["!cols"] = Object.keys(rows[0]).map(key => ({
        wch: Math.min(
          50,
          Math.max(key.length, ...rows.map(row => String(row[key] ?? "").length)) + 2
        )
      }));
    }

    XLSX.utils.book_append_sheet(book, sheet, name);
  });

  const who = (seesAllDepartments() ? "semua-bagian" : getUserDept() || userRole())
    .toLowerCase().replace(/[^a-z0-9]+/g, "-");

  XLSX.writeFile(book, `HISADA-inventaris-${who}-${todayLocal()}.xlsx`);
}


/* =========================
   PASANG TOMBOL & FORM
========================= */

function setupFeatures() {
  $("changePasswordButton")?.addEventListener("click", openPasswordModal);
  $("exportButton")?.addEventListener("click", exportExcel);

  $("passwordForm")?.addEventListener("submit", event => {
    event.preventDefault();
    savePasswordFromForm();
  });

  $("historySearch")?.addEventListener("input", renderHistory);
  $("historyRefreshButton")?.addEventListener("click", () => loadHistory());
  $("historyMoreButton")?.addEventListener("click", () => loadHistory(true));
}

window.closePasswordModal = closePasswordModal;
window.resetUserPassword = resetUserPassword;
