/* =========================================================
   LAPORAN KERUSAKAN (tampilan)
   ---------------------------------------------------------
   - Semua peran kecuali Pimpinan bisa melapor.
   - Admin, Teknisi, dan bagian pemilik barang memproses:
     Menunggu → Diverifikasi → (Diproses) → Selesai / Ditolak.
   - Pimpinan, Admin, Teknisi melihat statistik & grafik.
   - Admin juga membuat akun (Teknisi, Pimpinan, dll.) di sini.
   Hak akses tetap dicek server (src/laporan.js).
   ========================================================= */

const REPORT_STATUS_CLASS = {
  "Menunggu": "ev-diajukan",
  "Diverifikasi": "ev-disetujui",
  "Diproses": "ev-diambil",
  "Selesai": "ev-selesai",
  "Ditolak": "ev-ditolak"
};

let reportDetailId = null;
let reportMonthChartInstance = null;
let reportSaving = false;

function reports() {
  return serverData.laporan || [];
}

function reportBadge(status) {
  return `<span class="status-badge ${REPORT_STATUS_CLASS[status] || ""}">${escapeHTML(status)}</span>`;
}

/* Laporan yang menunggu tindakan akun ini */
function reportNeedsMe(report) {
  return report.canProcess && ["Menunggu", "Diverifikasi", "Diproses"].includes(report.status);
}

function updateReportsBadge() {
  const badge = $("reportsBadge");

  if (!badge) {
    return;
  }

  const count = reports().filter(
    report => report.canProcess && report.status === "Menunggu"
  ).length;

  badge.textContent = String(count);
  badge.classList.toggle("hidden", count === 0);
}

/* Jumlah hari (desimal) antara dua waktu "YYYY-MM-DDTHH:MM:SS" */
function daysBetween(from, to) {
  const a = Date.parse(from);
  const b = Date.parse(to);

  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, (b - a) / 86400000) : null;
}


/* =========================
   DAFTAR & STATISTIK
========================= */

function filteredReports() {
  const filter = getValue("reportFilter");
  const terms = String(getValue("reportSearch") || "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  return reports().filter(report => {
    if (filter === "perlu" && !reportNeedsMe(report)) {
      return false;
    }

    if (filter === "saya" && !report.mine) {
      return false;
    }

    if (!["", "perlu", "saya"].includes(filter) && report.status !== filter) {
      return false;
    }

    const text = [
      report.code, report.objectName, report.itemCode, report.department,
      report.location, report.reporter, report.description, report.status
    ].join(" ").toLowerCase();

    return terms.every(term => text.includes(term));
  });
}

function renderReports() {
  updateReportsBadge();

  const tbody = $("reportTableBody");

  if (!tbody) {
    return;
  }

  const role = userRole();

  setText(
    "reportsSubtitle",
    role === "pimpinan"
      ? "Pantau laporan kerusakan barang dan fasilitas di seluruh pesantren"
      : role === "pelapor"
        ? "Laporkan barang atau fasilitas yang rusak, lalu pantau perbaikannya"
        : "Laporan kerusakan barang dan fasilitas, beserta tindak lanjutnya"
  );

  renderReportStats();

  const data = filteredReports();

  if (data.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9">
          ${reports().length ? "Tidak ada laporan yang cocok." : "Belum ada laporan kerusakan."}
        </td>
      </tr>
    `;
  } else {
    tbody.innerHTML = data.map(report => `
      <tr>
        <td><strong>${escapeHTML(report.code)}</strong></td>
        <td>${formatDateTime(report.reportedAt)}</td>
        <td>
          ${escapeHTML(report.objectName)}
          ${report.itemCode ? `<br><small>${escapeHTML(report.itemCode)}</small>` : ""}
        </td>
        <td>
          ${escapeHTML(report.department || "-")}
          ${report.location ? `<br><small>${escapeHTML(report.location)}</small>` : ""}
        </td>
        <td>${escapeHTML(String(report.quantity))}</td>
        <td>${escapeHTML(report.level)}</td>
        <td>${escapeHTML(report.reporter)}</td>
        <td>${reportBadge(report.status)}${report.result ? `<br><small>${escapeHTML(report.result)}</small>` : ""}</td>
        <td>
          <button class="btn btn-small" onclick="openReportDetail('${report.id}')">
            ${reportNeedsMe(report) ? "Tindak lanjut" : "Detail"}
          </button>
        </td>
      </tr>
    `).join("");
  }

  runAnimation("rows", tbody);

  if (reportDetailId) {
    renderReportDetail();
  }
}

function renderReportStats() {
  const data = reports();
  const count = status => data.filter(report => report.status === status).length;

  setText("reportStatWaiting", count("Menunggu"));
  setText("reportStatRunning", count("Diverifikasi") + count("Diproses"));
  setText("reportStatDone", count("Selesai"));
  setText("reportStatRejected", count("Ditolak"));

  const durations = data
    .filter(report => report.status === "Selesai")
    .map(report => daysBetween(report.reportedAt, report.finishedAt))
    .filter(days => days !== null);

  setText(
    "reportStatAvg",
    durations.length
      ? (durations.reduce((sum, days) => sum + days, 0) / durations.length).toFixed(1)
      : "-"
  );

  if (!["admin", "teknisi", "pimpinan"].includes(userRole())) {
    return;
  }

  renderReportTopList(data);
  renderReportMonthChart(data);
}

function renderReportTopList(data) {
  const box = $("reportTopList");

  if (!box) {
    return;
  }

  const counts = new Map();

  data
    .filter(report => report.status !== "Ditolak")
    .forEach(report => {
      const key = report.type === "barang"
        ? `${report.objectName} (${report.department || report.itemCode})`
        : `${report.objectName} — ${report.location}`;

      counts.set(key, (counts.get(key) || 0) + 1);
    });

  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 7);

  box.innerHTML = top.length
    ? `<ol>${top.map(([name, total]) => `<li><span>${escapeHTML(name)}</span><strong>${total}×</strong></li>`).join("")}</ol>`
    : `<p class="proof-hint">Belum ada data.</p>`;
}

function renderReportMonthChart(data) {
  const canvas = $("reportMonthChart");

  if (!canvas || typeof Chart === "undefined") {
    return;
  }

  /* 6 bulan terakhir (WIB), format "YYYY-MM" */
  const [year, month] = todayLocal().split("-").map(Number);
  const months = [];

  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }

  const monthOf = value => String(value || "").slice(0, 7);
  const label = key => {
    const [y, m] = key.split("-");
    return `${["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"][Number(m) - 1]} ${y.slice(2)}`;
  };

  if (reportMonthChartInstance) {
    reportMonthChartInstance.destroy();
  }

  reportMonthChartInstance = new Chart(canvas, {
    type: "bar",
    data: {
      labels: months.map(label),
      datasets: [
        {
          label: "Masuk",
          data: months.map(key => data.filter(report => monthOf(report.reportedAt) === key).length),
          backgroundColor: "#f4c542"
        },
        {
          label: "Selesai",
          data: months.map(key => data.filter(report => monthOf(report.finishedAt) === key).length),
          backgroundColor: "#22a06b"
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
      plugins: { legend: { position: "bottom" } }
    }
  });
}


/* =========================
   FORMULIR LAPOR
========================= */

function populateReportItems() {
  const select = $("reportItem");

  if (!select) {
    return;
  }

  const selected = select.value;
  const terms = String(getValue("reportItemSearch") || "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const list = (serverData.katalogLapor || []).filter(item => {
    const text = `${item.name} ${item.code} ${item.department}`.toLowerCase();
    return terms.every(term => text.includes(term));
  });

  select.innerHTML = list.length
    ? list.map(item => `
        <option value="${escapeHTML(item.id)}" ${item.good < 1 ? "disabled" : ""}>
          ${escapeHTML(item.name)} (${escapeHTML(item.code)}) — ${escapeHTML(item.department)} · Baik: ${item.good}
        </option>
      `).join("")
    : `<option value="" disabled>Barang tidak ditemukan</option>`;

  if (list.some(item => item.id === selected)) {
    select.value = selected;
  }

  updateReportQuantityHint();
}

function updateReportQuantityHint() {
  const item = (serverData.katalogLapor || []).find(entry => entry.id === getValue("reportItem"));
  const quantity = $("reportQuantity");

  if (quantity) {
    quantity.max = item ? String(Math.max(1, item.good)) : "";
  }

  setText(
    "reportQuantityHint",
    item ? `Maksimal ${item.good} unit (jumlah Baik saat ini)` : "Pilih barangnya dulu"
  );
}

function toggleReportType() {
  const isItem = getValue("reportType") !== "fasilitas";

  $("reportItemGroup")?.classList.toggle("hidden", !isItem);
  $("reportQuantityGroup")?.classList.toggle("hidden", !isItem);
  $("reportObjectGroup")?.classList.toggle("hidden", isItem);

  const object = $("reportObject");
  const location = $("reportLocation");

  if (object) {
    object.required = !isItem;
  }

  if (location) {
    location.required = !isItem;
  }
}

function openReportModal() {
  if (userRole() === "pimpinan") {
    return;
  }

  $("reportForm")?.reset();
  setValue("reportItemSearch", "");
  toggleReportType();
  populateReportItems();

  const modal = $("reportModal");

  if (modal) {
    modal.classList.remove("hidden");
    runAnimation("modal", modal);
  }
}

function closeReportModal() {
  $("reportModal")?.classList.add("hidden");
}

async function saveReportFromForm(event) {
  event.preventDefault();

  if (reportSaving) {
    return;
  }

  const type = getValue("reportType");
  const data = {
    type,
    level: getValue("reportLevel"),
    description: getValue("reportDescription"),
    location: getValue("reportLocation"),
    photoUrl: getValue("reportPhoto")
  };

  if (type === "barang") {
    data.itemId = getValue("reportItem");
    data.quantity = normalizeNumber(getValue("reportQuantity"));

    if (!data.itemId) {
      alert("Pilih barang yang rusak.");
      return;
    }
  } else {
    data.objectName = getValue("reportObject");
  }

  reportSaving = true;
  const button = event.submitter || $("reportForm")?.querySelector("[type=submit]");

  if (button) {
    button.disabled = true;
  }

  try {
    const result = await api("lapor_simpan", data);
    await refreshData();
    closeReportModal();
    renderAll();
    alert(result.pesan);
  } catch (error) {
    alert(error.message);
  } finally {
    reportSaving = false;

    if (button) {
      button.disabled = false;
    }
  }
}


/* =========================
   DETAIL & TINDAK LANJUT
========================= */

function openReportDetail(id) {
  reportDetailId = id;
  renderReportDetail();

  const modal = $("reportDetailModal");

  if (modal) {
    modal.classList.remove("hidden");
    runAnimation("modal", modal);
  }
}

function closeReportDetail() {
  reportDetailId = null;
  $("reportDetailModal")?.classList.add("hidden");
}

function reportTimeline(report) {
  const steps = [
    ["Dilaporkan", report.reportedAt, report.reporter],
    ["Diverifikasi", report.verifiedAt, ""],
    ["Mulai diproses", report.processedAt, ""],
    ["Selesai", report.finishedAt, report.result],
    ["Ditolak", report.rejectedAt, report.rejectReason]
  ].filter(([, time]) => time);

  return `
    <ol class="report-timeline">
      ${steps.map(([name, time, info]) => `
        <li>
          <strong>${escapeHTML(name)}</strong>
          <span>${formatDateTime(time)}</span>
          ${info ? `<small>${escapeHTML(info)}</small>` : ""}
        </li>
      `).join("")}
    </ol>
  `;
}

function stockEffectText(report) {
  if (report.type !== "barang") {
    return "Fasilitas di luar inventaris: stok tidak berubah.";
  }

  const target = report.level === "Ringan" ? "Kurang Baik" : "Rusak Berat";

  if (report.status === "Menunggu") {
    return `Saat diverifikasi, ${report.quantity} unit pindah dari Baik ke ${target}.`;
  }

  if (report.stockMoved && ["Diverifikasi", "Diproses"].includes(report.status)) {
    return `${report.quantity} unit sudah dipindah ke ${target}. Saat selesai: Diperbaiki → kembali ke Baik, Tidak bisa diperbaiki → Rusak Berat, Hilang → Hilang.`;
  }

  return "";
}

function renderReportDetail() {
  const report = reports().find(entry => entry.id === reportDetailId);
  const body = $("reportDetailBody");
  const actions = $("reportDetailActions");

  if (!report || !body || !actions) {
    closeReportDetail();
    return;
  }

  setText("reportDetailTitle", `🛠️ ${report.code} · ${report.objectName}`);
  setText(
    "reportDetailSubtitle",
    `${report.type === "barang" ? "Barang inventaris" : "Fasilitas"} · dilaporkan ${formatDateTime(report.reportedAt)}`
  );

  const effect = stockEffectText(report);

  body.innerHTML = `
    <div class="event-info">
      <div><span>Status</span>${reportBadge(report.status)}${report.result ? ` · ${escapeHTML(report.result)}` : ""}</div>
      <div><span>Tingkat</span>${escapeHTML(report.level)}</div>
      <div><span>${report.type === "barang" ? "Barang" : "Fasilitas"}</span>${escapeHTML(report.objectName)}${report.itemCode ? ` (${escapeHTML(report.itemCode)})` : ""}</div>
      <div><span>${report.type === "barang" ? "Bagian · Jumlah" : "Lokasi"}</span>${
        report.type === "barang"
          ? `${escapeHTML(report.department || "-")} · ${escapeHTML(String(report.quantity))} unit`
          : escapeHTML(report.location || "-")
      }</div>
      ${report.type === "barang" && report.location ? `<div><span>Lokasi</span>${escapeHTML(report.location)}</div>` : ""}
      <div><span>Pelapor</span>${escapeHTML(report.reporter)}</div>
      ${report.staff ? `<div><span>Petugas</span>${escapeHTML(report.staff)}</div>` : ""}
      <div class="full"><span>Kerusakan</span>${escapeHTML(report.description)}</div>
      ${report.photoUrl ? `<div class="full"><span>Foto</span><a href="${escapeHTML(report.photoUrl)}" target="_blank" rel="noopener noreferrer">Buka foto ↗</a></div>` : ""}
      ${report.staffNote ? `<div class="full"><span>Catatan petugas</span>${escapeHTML(report.staffNote)}</div>` : ""}
      ${report.rejectReason ? `<div class="full"><span>Alasan ditolak</span>${escapeHTML(report.rejectReason)}</div>` : ""}
      ${effect ? `<div class="full"><span>Pengaruh ke stok</span>${escapeHTML(effect)}</div>` : ""}
    </div>

    ${reportTimeline(report)}

    ${report.canProcess ? reportActionForm(report) : ""}
  `;

  const buttons = [];

  if (report.canDelete) {
    buttons.push(`<button type="button" class="secondary-btn danger-text" onclick="deleteReport('${report.id}')">Hapus Laporan</button>`);
  }

  buttons.push(`<button type="button" class="primary-btn" onclick="closeReportDetail()">Tutup</button>`);
  actions.innerHTML = buttons.join("");
}

/* Formulir tindak lanjut sesuai status */
function reportActionForm(report) {
  const note = `
    <label for="reportStaffNote">Catatan petugas (opsional)</label>
    <textarea id="reportStaffNote" rows="2" maxlength="1000" placeholder="mis. Dibawa ke bengkel, ganti kapasitor">${escapeHTML(report.staffNote || "")}</textarea>
  `;

  if (report.status === "Menunggu") {
    return `
      <div class="return-form">
        <strong>Tindak lanjut</strong>
        ${note}
        <div class="return-actions">
          <button type="button" class="secondary-btn danger-text" onclick="processReport('${report.id}', 'tolak')">Tolak</button>
          <button type="button" class="primary-btn" onclick="processReport('${report.id}', 'verifikasi')">Verifikasi</button>
        </div>
      </div>
    `;
  }

  const results = report.type === "barang"
    ? ["Diperbaiki", "Tidak bisa diperbaiki", "Hilang"]
    : ["Diperbaiki", "Tidak bisa diperbaiki"];

  return `
    <div class="return-form">
      <strong>Tindak lanjut</strong>
      ${note}
      <label for="reportResult">Hasil (untuk menyelesaikan)</label>
      <select id="reportResult">
        ${results.map(result => `<option value="${result}">${result}</option>`).join("")}
      </select>
      <div class="return-actions">
        ${report.status === "Diverifikasi"
          ? `<button type="button" class="secondary-btn" onclick="processReport('${report.id}', 'proses')">Mulai Perbaikan</button>`
          : ""}
        <button type="button" class="primary-btn" onclick="processReport('${report.id}', 'selesai')">Selesai</button>
      </div>
    </div>
  `;
}

async function processReport(id, step) {
  if (reportSaving) {
    return;
  }

  const data = { id, step, note: getValue("reportStaffNote") };

  if (step === "tolak") {
    const reason = prompt("Alasan laporan ditolak (wajib):");

    if (reason === null) {
      return;
    }

    if (!reason.trim()) {
      alert("Alasan penolakan wajib diisi.");
      return;
    }

    data.reason = reason.trim();
  }

  if (step === "verifikasi") {
    const report = reports().find(entry => entry.id === id);
    const effect = report ? stockEffectText(report) : "";

    if (effect && report.type === "barang" && !confirm(`Verifikasi laporan ini?\n${effect}`)) {
      return;
    }
  }

  if (step === "selesai") {
    data.result = getValue("reportResult");

    if (!confirm(`Selesaikan laporan dengan hasil "${data.result}"?`)) {
      return;
    }
  }

  reportSaving = true;

  try {
    const result = await api("lapor_proses", data);
    await refreshData();
    renderAll();

    if (result.peringatan) {
      alert(result.peringatan);
    }
  } catch (error) {
    alert(error.message);
  } finally {
    reportSaving = false;
  }
}

async function deleteReport(id) {
  if (!confirm("Hapus laporan ini? Tindakan ini tercatat di Riwayat.")) {
    return;
  }

  closeReportDetail();
  await saveToServer("lapor_hapus", { id });
}


/* =========================
   BUAT AKUN (ADMIN)
========================= */

function toggleAccountRole() {
  const isSection = getValue("accountRole") === "bagian";
  const department = $("accountDepartment");

  $("accountDepartmentGroup")?.classList.toggle("hidden", !isSection);

  if (department) {
    department.required = isSection;
  }

  const note = $("accountNote");

  if (note) {
    note.required = getValue("accountRole") === "pelapor";
  }
}

function openAccountModal() {
  if (!isAdmin()) {
    return;
  }

  $("accountForm")?.reset();
  toggleAccountRole();

  const modal = $("accountModal");

  if (modal) {
    modal.classList.remove("hidden");
    runAnimation("modal", modal);
  }
}

function closeAccountModal() {
  $("accountModal")?.classList.add("hidden");
}

async function saveAccountFromForm(event) {
  event.preventDefault();

  if (reportSaving) {
    return;
  }

  reportSaving = true;

  try {
    const result = await api("akun_buat", {
      role: getValue("accountRole"),
      name: getValue("accountName"),
      username: getValue("accountUsername"),
      password: getValue("accountPassword"),
      department: getValue("accountRole") === "bagian" ? getValue("accountDepartment") : "",
      note: getValue("accountNote")
    });

    await refreshData();
    closeAccountModal();
    renderAll();
    alert(`${result.pesan}\nBerikan username & password awal ke pemiliknya, lalu minta ia menggantinya lewat "Ganti Password".`);
  } catch (error) {
    alert(error.message);
  } finally {
    reportSaving = false;
  }
}


/* =========================
   PASANG
========================= */

function setupReports() {
  $("addReportButton")?.addEventListener("click", openReportModal);
  $("reportForm")?.addEventListener("submit", saveReportFromForm);
  $("reportType")?.addEventListener("change", toggleReportType);
  $("reportItemSearch")?.addEventListener("input", populateReportItems);
  $("reportItem")?.addEventListener("change", updateReportQuantityHint);
  $("reportFilter")?.addEventListener("change", renderReports);
  $("reportSearch")?.addEventListener("input", renderReports);

  $("addAccountButton")?.addEventListener("click", openAccountModal);
  $("accountForm")?.addEventListener("submit", saveAccountFromForm);
  $("accountRole")?.addEventListener("change", toggleAccountRole);
}

window.openReportDetail = openReportDetail;
window.closeReportDetail = closeReportDetail;
window.closeReportModal = closeReportModal;
window.processReport = processReport;
window.deleteReport = deleteReport;
window.closeAccountModal = closeAccountModal;
