/* =========================================================
   PINJAM-PAKAI FASILITAS ACARA (tampilan)
   ---------------------------------------------------------
   Pesan sarpras untuk acara pesantren. Setiap barang
   disetujui bagian pemiliknya (atau Admin), lalu ditandai
   Diambil dan dicatat pengembaliannya (Baik/Rusak/Hilang).
   Memakai fungsi & data dari script.js (api, serverData, ...).
   ========================================================= */

"use strict";

const EVENT_TYPES = [
  "Pengajian Akbar",
  "Imtihan",
  "Kunjungan Wali Santri",
  "Lainnya"
];

const EVENT_STATUS_CLASS = {
  "Diajukan": "ev-diajukan",
  "Disetujui": "ev-disetujui",
  "Diambil": "ev-diambil",
  "Selesai": "ev-selesai",
  "Ditolak": "ev-ditolak",
  "Dibatalkan": "ev-batal",
  "Menunggu": "ev-diajukan",
  "Kembali": "ev-selesai"
};

/* Katalog barang semua bagian untuk tanggal acara yang dipilih */
let eventCatalog = [];

/* Jumlah yang dipilih per barang (id → jumlah) */
const eventQty = new Map();

/* Acara yang sedang dibuka di jendela detail */
let eventDetailId = null;

/* Barang yang sedang diisi form pengembaliannya */
let eventReturnOpen = null;

function events() {
  return serverData.acara || [];
}

/* Yang dipesan acara mulai hari ini (untuk sisa stok pinjaman biasa) */
function eventReservedFromToday(itemId) {
  const today =
    todayLocal();

  return events()
    .filter(ev => ev.status !== "Dibatalkan")
    .flatMap(ev =>
      ev.items
        .filter(item => item.itemId === itemId)
        .filter(item =>
          item.status === "Diambil" ||
          (item.status === "Disetujui" && ev.end >= today)
        )
    )
    .reduce((sum, item) => sum + item.quantity, 0);
}

/* Bagian pemilik barang (atau Admin) yang memproses barang */
function canManageEventItem(item) {
  return isAdmin() || item.department === getUserDept();
}

/* Pemesan (akun / bagiannya) atau Admin */
function canManageEvent(ev) {
  return (
    isAdmin() ||
    ev.createdById === currentUser?.id ||
    (ev.departmentId !== null && ev.department === getUserDept())
  );
}

function eventBadge(status) {
  return `<span class="status-badge ${EVENT_STATUS_CLASS[status] || ""}">${escapeHTML(status)}</span>`;
}

function formatDateRange(start, end) {
  return start === end
    ? formatDate(start)
    : `${formatDate(start)} – ${formatDate(end)}`;
}

/* Barang yang menunggu tindakan akun ini */
function eventItemsNeedingMe(ev) {
  if (ev.status === "Dibatalkan") {
    return [];
  }

  return ev.items.filter(item =>
    canManageEventItem(item) &&
    ["Menunggu", "Disetujui", "Diambil"].includes(item.status)
  );
}


/* =========================
   DAFTAR ACARA
========================= */

function updateEventsBadge() {
  const badge =
    $("eventsBadge");

  if (!badge) {
    return;
  }

  /* Hitung yang perlu persetujuan saja (paling mendesak) */
  const count =
    events()
      .flatMap(eventItemsNeedingMe)
      .filter(item => item.status === "Menunggu")
      .length;

  badge.textContent = count;
  badge.classList.toggle("hidden", count === 0);
}

function renderEvents() {
  updateEventsBadge();

  const tbody =
    $("eventTableBody");

  if (!tbody) {
    return;
  }

  const filter =
    getValue("eventFilter");

  let data =
    events();

  if (filter === "perlu") {
    data =
      data.filter(ev => eventItemsNeedingMe(ev).length > 0);
  } else if (filter) {
    data =
      data.filter(ev => ev.status === filter);
  }

  if (data.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8">
          ${
            filter
              ? "Tidak ada acara untuk filter ini."
              : "Belum ada pesanan fasilitas acara."
          }
        </td>
      </tr>
    `;

    return;
  }

  tbody.innerHTML =
    data.map(ev => {
      const units =
        ev.items
          .filter(item => item.status !== "Ditolak")
          .reduce((sum, item) => sum + item.quantity, 0);

      const needMe =
        eventItemsNeedingMe(ev).length;

      return `
        <tr>
          <td>${escapeHTML(ev.code)}</td>

          <td>
            <strong>${escapeHTML(ev.name)}</strong>
            <br><small>${escapeHTML(ev.type)}</small>
          </td>

          <td>${formatDateRange(ev.start, ev.end)}</td>

          <td>${escapeHTML(ev.location || "-")}</td>

          <td>
            ${escapeHTML(ev.organizer)}
            <br><small>${escapeHTML(ev.department)}</small>
          </td>

          <td>${ev.items.length} jenis · ${units} unit</td>

          <td>${eventBadge(ev.status)}</td>

          <td>
            <button
              class="btn btn-small ${needMe ? "btn-proof" : ""}"
              onclick="openEventDetail('${ev.id}')"
            >
              ${needMe ? `Proses (${needMe})` : "Detail"}
            </button>
          </td>
        </tr>
      `;
    }).join("");

  runAnimation("rows", tbody);
}


/* =========================
   PESAN FASILITAS (FORM)
========================= */

function openEventModal() {
  const form =
    $("eventForm");

  if (form) {
    form.reset();
  }

  eventCatalog = [];
  eventQty.clear();

  setValue("eventStart", todayLocal());
  setValue("eventEnd", todayLocal());

  renderEventCatalog();
  loadEventCatalog();

  const modal =
    $("eventModal");

  if (modal) {
    modal.classList.remove("hidden");
    runAnimation("modal", modal);
  }
}

function closeEventModal() {
  $("eventModal")?.classList.add("hidden");
}

/* Ambil katalog + sisa stok untuk tanggal acara */
async function loadEventCatalog() {
  const start =
    getValue("eventStart");

  const end =
    getValue("eventEnd");

  if (!start || !end || end < start) {
    eventCatalog = [];
    renderEventCatalog("Isi tanggal mulai dan selesai acara dengan benar.");
    return;
  }

  renderEventCatalog("Memuat barang yang tersedia…");

  try {
    const result =
      await api("katalog_acara", null, {
        mulai: start,
        selesai: end
      });

    eventCatalog =
      result.barang || [];

    /* Jumlah yang sudah dipilih tidak boleh melebihi sisa baru */
    eventCatalog.forEach(item => {
      if (eventQty.has(item.id)) {
        eventQty.set(item.id, Math.min(eventQty.get(item.id), item.available));
      }
    });

    renderEventCatalog();
  } catch (error) {
    eventCatalog = [];
    renderEventCatalog(error.message);
  }
}

function renderEventCatalog(message = "") {
  const box =
    $("eventCatalog");

  if (!box) {
    return;
  }

  const terms =
    String(getValue("eventItemSearch"))
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

  const list =
    eventCatalog.filter(item =>
      terms.every(term =>
        `${item.code} ${item.name} ${item.department}`
          .toLowerCase()
          .includes(term)
      )
    );

  if (message || eventCatalog.length === 0) {
    box.innerHTML = `<p class="doc-empty">${escapeHTML(message || "Belum ada barang di inventaris.")}</p>`;
  } else if (list.length === 0) {
    box.innerHTML = `<p class="doc-empty">Tidak ada barang yang cocok.</p>`;
  } else {
    box.innerHTML = `
      <table class="catalog-table">
        <thead>
          <tr>
            <th>Barang</th>
            <th>Bagian</th>
            <th>Tersedia</th>
            <th>Jumlah</th>
          </tr>
        </thead>
        <tbody>
          ${list.map(item => `
            <tr class="${eventQty.get(item.id) ? "picked" : ""}">
              <td>
                <strong>${escapeHTML(item.name)}</strong>
                <br><small>${escapeHTML(item.code)}</small>
              </td>
              <td>${escapeHTML(item.department)}</td>
              <td>${item.available > 0 ? item.available : '<span class="status-badge ev-ditolak">Habis</span>'}</td>
              <td>
                <input
                  type="number"
                  class="qty-input"
                  data-item-id="${escapeHTML(item.id)}"
                  min="0"
                  max="${item.available}"
                  value="${eventQty.get(item.id) || ""}"
                  placeholder="0"
                  ${item.available > 0 ? "" : "disabled"}
                  aria-label="Jumlah ${escapeHTML(item.name)}"
                >
              </td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    `;
  }

  updateEventSummary();
}

function updateEventSummary() {
  const picked =
    [...eventQty.entries()].filter(([, qty]) => qty > 0);

  const units =
    picked.reduce((sum, [, qty]) => sum + qty, 0);

  setText(
    "eventPickedInfo",
    picked.length
      ? `Dipilih: ${picked.length} jenis barang, ${units} unit`
      : "Belum ada barang dipilih"
  );
}

async function saveEventFromForm() {
  const items =
    [...eventQty.entries()]
      .filter(([, qty]) => qty > 0)
      .map(([itemId, quantity]) => ({ itemId, quantity }));

  if (items.length === 0) {
    alert("Pilih minimal satu barang beserta jumlahnya.");
    return;
  }

  const saved =
    await saveToServer("acara_simpan", {
      name: getValue("eventName"),
      type: getValue("eventType"),
      start: getValue("eventStart"),
      end: getValue("eventEnd"),
      location: getValue("eventLocation"),
      organizer: getValue("eventOrganizer"),
      note: getValue("eventNote"),
      items
    });

  if (saved) {
    closeEventModal();
    alert("Pesanan diajukan. Menunggu persetujuan bagian pemilik barang.");
  }
}


/* =========================
   DETAIL ACARA
========================= */

function openEventDetail(id) {
  eventDetailId = id;
  eventReturnOpen = null;

  renderEventDetail();

  const modal =
    $("eventDetailModal");

  if (modal) {
    modal.classList.remove("hidden");
    runAnimation("modal", modal);
  }
}

function closeEventDetail() {
  eventDetailId = null;
  eventReturnOpen = null;

  $("eventDetailModal")?.classList.add("hidden");
}

function eventItemInfo(item) {
  if (item.status === "Ditolak") {
    return item.reason ? `Alasan: ${escapeHTML(item.reason)}` : "";
  }

  if (item.status === "Kembali") {
    return `Kembali ${formatDateTime(item.returnedAt)}: ${item.returnGood} baik, ${item.returnDamaged} rusak, ${item.returnLost} hilang${item.returnNote ? ` · ${escapeHTML(item.returnNote)}` : ""}`;
  }

  if (item.status === "Diambil") {
    return `Diambil ${formatDateTime(item.takenAt)}`;
  }

  if (item.status === "Disetujui") {
    return `Disetujui ${escapeHTML(item.decidedBy)}`;
  }

  return "";
}

function eventItemActions(ev, item) {
  if (ev.status === "Dibatalkan" || !canManageEventItem(item)) {
    return "";
  }

  if (item.status === "Menunggu") {
    return `
      <button class="btn btn-small" onclick="eventItemAction('${item.id}', 'setujui')">Setujui</button>
      <button class="btn btn-small btn-danger" onclick="eventItemAction('${item.id}', 'tolak')">Tolak</button>
    `;
  }

  if (item.status === "Disetujui") {
    return `
      <button class="btn btn-small" onclick="eventItemAction('${item.id}', 'ambil')">Tandai Diambil</button>
      <button class="btn btn-small btn-danger" onclick="eventItemAction('${item.id}', 'tolak')">Tolak</button>
    `;
  }

  if (item.status === "Diambil") {
    return `<button class="btn btn-small btn-proof" onclick="showReturnForm('${item.id}')">Catat Kembali</button>`;
  }

  return "";
}

function eventReturnForm(item) {
  return `
    <tr class="return-row">
      <td colspan="5">
        <div class="return-form">
          <strong>Pengembalian ${escapeHTML(item.itemName)} (${item.quantity} unit)</strong>
          <div class="return-grid">
            <label>Baik <input type="number" id="returnGood" min="0" max="${item.quantity}" value="${item.quantity}"></label>
            <label>Rusak <input type="number" id="returnDamaged" min="0" max="${item.quantity}" value="0"></label>
            <label>Hilang <input type="number" id="returnLost" min="0" max="${item.quantity}" value="0"></label>
          </div>
          <input type="text" id="returnNote" maxlength="255" placeholder="Catatan (mis. 2 kursi patah kaki)">
          <small>Yang rusak/hilang otomatis dipindah dari Baik di inventaris.</small>
          <div class="return-actions">
            <button class="btn btn-small" onclick="showReturnForm(null)">Batal</button>
            <button class="btn btn-small btn-proof" onclick="saveEventReturn('${item.id}')">Simpan Pengembalian</button>
          </div>
        </div>
      </td>
    </tr>
  `;
}

function renderEventDetail() {
  const ev =
    events().find(item => item.id === eventDetailId);

  const body =
    $("eventDetailBody");

  if (!ev || !body) {
    closeEventDetail();
    return;
  }

  setText("eventDetailTitle", `🎪 ${ev.code} · ${ev.name}`);
  setText("eventDetailSubtitle", `${ev.type} · ${formatDateRange(ev.start, ev.end)}`);

  body.innerHTML = `
    <div class="event-info">
      <div><span>Status</span>${eventBadge(ev.status)}</div>
      <div><span>Lokasi</span>${escapeHTML(ev.location || "-")}</div>
      <div><span>Penanggung jawab</span>${escapeHTML(ev.organizer)}</div>
      <div><span>Pemesan</span>${escapeHTML(ev.department)} · ${escapeHTML(ev.createdBy)}</div>
      ${ev.note ? `<div class="full"><span>Catatan</span>${escapeHTML(ev.note)}</div>` : ""}
    </div>

    <div class="table-wrapper">
      <table>
        <thead>
          <tr>
            <th>Barang</th>
            <th>Bagian</th>
            <th>Jumlah</th>
            <th>Status</th>
            <th>Aksi</th>
          </tr>
        </thead>
        <tbody>
          ${ev.items.map(item => `
            <tr>
              <td>
                <strong>${escapeHTML(item.itemName)}</strong>
                <br><small>${escapeHTML(item.itemCode)}</small>
              </td>
              <td>${escapeHTML(item.department)}</td>
              <td>${item.quantity}</td>
              <td>
                ${eventBadge(item.status)}
                <br><small>${eventItemInfo(item)}</small>
              </td>
              <td>${eventItemActions(ev, item)}</td>
            </tr>
            ${eventReturnOpen === item.id ? eventReturnForm(item) : ""}
          `).join("")}
        </tbody>
      </table>
    </div>
  `;

  /* Tombol tingkat acara */
  const taken =
    ev.items.some(item => item.status === "Diambil" || item.status === "Kembali");

  const out =
    ev.items.some(item => item.status === "Diambil");

  const actions = [];

  if (canManageEvent(ev) && ev.status !== "Dibatalkan" && !taken && ev.status !== "Ditolak") {
    actions.push(`<button type="button" class="secondary-btn danger-text" onclick="cancelEvent('${ev.id}')">Batalkan Acara</button>`);
  }

  if (isAdmin() && !out) {
    actions.push(`<button type="button" class="secondary-btn danger-text" onclick="deleteEvent('${ev.id}')">Hapus</button>`);
  }

  actions.push(`<button type="button" class="primary-btn" onclick="closeEventDetail()">Tutup</button>`);

  $("eventDetailActions").innerHTML =
    actions.join("");
}

/* Muat ulang data lalu gambar ulang daftar & detail */
async function refreshEvents() {
  try {
    await refreshData();
  } catch (error) {
    alert(error.message);
  }

  renderAll();
  renderEventDetail();
}

async function eventItemAction(itemId, action) {
  let reason = "";

  if (action === "tolak") {
    reason =
      prompt("Alasan menolak (opsional):", "");

    /* Dibatalkan */
    if (reason === null) {
      return;
    }
  }

  try {
    await api("acara_item", {
      id: itemId,
      action,
      reason
    });
  } catch (error) {
    alert(error.message);
  }

  await refreshEvents();
}

function showReturnForm(itemId) {
  eventReturnOpen = itemId;
  renderEventDetail();
}

async function saveEventReturn(itemId) {
  let result;

  try {
    result = await api("acara_kembali", {
      id: itemId,
      good: getValue("returnGood"),
      damaged: getValue("returnDamaged"),
      lost: getValue("returnLost"),
      note: getValue("returnNote")
    });
  } catch (error) {
    alert(error.message);
    return;
  }

  eventReturnOpen = null;
  await refreshEvents();

  /* Stok berkurang sampai pesanan acara lain tidak tercukupi */
  if (result?.peringatan) {
    alert(result.peringatan);
  }
}

async function cancelEvent(id) {
  if (!confirm("Batalkan acara ini? Semua pesanan barangnya ikut dibatalkan.")) {
    return;
  }

  try {
    await api("acara_batal", { id });
  } catch (error) {
    alert(error.message);
  }

  await refreshEvents();
}

async function deleteEvent(id) {
  if (!confirm("Hapus acara ini beserta riwayat pesanannya?")) {
    return;
  }

  try {
    await api("acara_hapus", { id });
  } catch (error) {
    alert(error.message);
    return;
  }

  closeEventDetail();
  await refreshEvents();
}


/* =========================
   PASANG TOMBOL & FORM
========================= */

function setupEvents() {
  const type =
    $("eventType");

  if (type) {
    type.innerHTML =
      EVENT_TYPES
        .map(name => `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`)
        .join("");
  }

  $("addEventButton")?.addEventListener("click", openEventModal);

  $("eventForm")?.addEventListener("submit", event => {
    event.preventDefault();
    saveEventFromForm();
  });

  ["eventStart", "eventEnd"].forEach(id =>
    $(id)?.addEventListener("change", loadEventCatalog)
  );

  $("eventItemSearch")?.addEventListener("input", () => renderEventCatalog());

  $("eventFilter")?.addEventListener("change", renderEvents);

  /* Jumlah per barang (input di dalam tabel katalog) */
  $("eventCatalog")?.addEventListener("input", event => {
    const input =
      event.target.closest("input[data-item-id]");

    if (!input) {
      return;
    }

    const item =
      eventCatalog.find(value => value.id === input.dataset.itemId);

    const qty =
      Math.min(
        normalizeNumber(input.value),
        item ? item.available : 0
      );

    if (qty > 0) {
      eventQty.set(input.dataset.itemId, qty);
    } else {
      eventQty.delete(input.dataset.itemId);
    }

    input.closest("tr")?.classList.toggle("picked", qty > 0);
    updateEventSummary();
  });

  /* Klik di luar jendela = tutup */
  document.addEventListener("click", event => {
    if (event.target === $("eventModal")) {
      closeEventModal();
    }

    if (event.target === $("eventDetailModal")) {
      closeEventDetail();
    }
  });
}

window.openEventDetail = openEventDetail;
window.closeEventDetail = closeEventDetail;
window.closeEventModal = closeEventModal;
window.eventItemAction = eventItemAction;
window.showReturnForm = showReturnForm;
window.saveEventReturn = saveEventReturn;
window.cancelEvent = cancelEvent;
window.deleteEvent = deleteEvent;
