// VEBS /disb — Report pencapaian Disbursement Jatim 5 per Area & Point (gambar PNG).
// Sumber data: snapshot Kp Daily terakhir yang dikirim ke VEBS (disimpan di Volume /data).
// Aturan (disepakati 2026-12-08):
//   - Scope Regional Jawa Timur 5.
//   - Dihitung: status_cair "Sudah Cair" + "Menunggu Pencairan". "Gagal Dicairkan" dibuang.
//   - NOA = loan_id unik; Pencapaian = total plafond (ditampilkan dalam juta rupiah).
//   - /disb       : disbursement_date di bulan berjalan (WIB), dibandingkan target bulanan.
//   - /disb today : tanggal_approve_uk = hari ini (WIB), tanpa target/achievement/gap.
//   - Target Area diambil dari tabel Area, target Point dari tabel Point (angka sumber, satuan juta).
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { drawText, REGULAR, BOLD } from "./mitraMonthlyReport.js";

const TIME_ZONE = "Asia/Jakarta";
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const REQUIRED = ["regional", "area", "branch", "loan_id", "plafond", "status_cair", "disbursement_date", "tanggal_approve_uk"];
const COUNTED_STATUS = new Map([["sudah cair", "Sudah Cair"], ["menunggu pencairan", "Menunggu Pencairan"]]);

// Target resmi dibaca dari Google Sheets tab Target [Bulan].
// Sumber Google Sheets menyimpan Target branch dalam rupiah penuh.
// Untuk laporan gambar, target dinormalisasi ke juta rupiah agar sebanding
// dengan pencapaian yang dihitung dari plafond rupiah.
// Font bawaan belum punya glyph "%"; tambahkan outline sederhana (unit font 2000).
function ring(cx, cy, r, ri) {
  return `M${cx - r} ${cy}A${r} ${r} 0 1 0 ${cx + r} ${cy}A${r} ${r} 0 1 0 ${cx - r} ${cy}Z` +
    `M${cx - ri} ${cy}A${ri} ${ri} 0 1 1 ${cx + ri} ${cy}A${ri} ${ri} 0 1 1 ${cx - ri} ${cy}Z`;
}
if (!REGULAR.glyphs["%"]) REGULAR.glyphs["%"] = { a: 1480, d: ring(380, 1110, 290, 205) + ring(1100, 320, 290, 205) + "M1110 1433H1240L370 0H240Z" };
if (!BOLD.glyphs["%"]) BOLD.glyphs["%"] = { a: 1520, d: ring(390, 1110, 300, 185) + ring(1130, 320, 300, 185) + "M1080 1433H1270L400 0H210Z" };

function norm(value) {
  return String(value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("id-ID");
}
function normHeader(value) {
  return String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}
function isJatim5(value) {
  return ["jawatimur5", "jatim5", "regionaljawatimur5"].includes(normHeader(value).replace(/_/g, ""));
}
function pad(n) { return String(n).padStart(2, "0"); }
function toIsoDate(value, XLSX) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    // Serial tanggal Excel (sistem 1900): 25569 = 1970-01-01. Tidak bergantung pada XLSX.SSF,
    // karena SSF tidak tersedia pada import ESM `import * as XLSX from "xlsx"` di server.js.
    if (value < 61) return null;
    const d = new Date(Math.round((Math.floor(value) - 25569) * 86400000));
    return Number.isFinite(d.getTime()) ? `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` : null;
  }
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
  }
  const raw = String(value).trim();
  let m = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return null;
}
function toAmount(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const digits = String(value ?? "").replace(/[^\d]/g, "");
  return digits ? Number(digits) : null;
}

// Normalisasi target ke juta rupiah.
// Angka target besar (> 1 juta) dianggap rupiah penuh; angka kecil dianggap
// sudah dalam juta untuk kompatibilitas dengan sheet lama.
function targetToJuta(value) {
  const amount = toAmount(value);
  if (!Number.isFinite(amount)) return null;
  return amount > 1_000_000 ? amount / 1_000_000 : amount;
}
export function jakartaToday(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(now).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

// Mode tanggal khusus: "date:YYYY-MM-DD". Tanggal kalender divalidasi ketat.
function parseReportDate(mode) {
  if (typeof mode !== "string" || !mode.startsWith("date:")) return null;
  const iso = mode.slice(5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new Error("Format tanggal laporan tidak valid.");
  const [year, month, day] = iso.split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) {
    throw new Error("Tanggal tidak valid. Gunakan format DD-MM-YYYY, contoh /disb01-12-2026.");
  }
  return iso;
}
function labelDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
function labelDateTime(isoTs) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(isoTs)).map(x => [x.type, x.value]));
  return `${Number(p.day)} ${MONTHS[Number(p.month) - 1]} ${p.year} ${p.hour}:${p.minute} WIB`;
}
function fmtInt(n) { return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(n); }
function fmtJuta(rupiah) { return new Intl.NumberFormat("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(rupiah / 1e6); }
function fmtTarget(juta) { return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format(juta); }
function fmtGap(juta) { return new Intl.NumberFormat("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(juta); }
function fmtPct(v) { return `${new Intl.NumberFormat("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v * 100)}%`; }

// Ambil baris Jatim 5 dari workbook Kp Daily. Mengembalikan null jika header tidak lengkap.
export function extractKpDailySnapshot(XLSX, buffer, fileName = "") {
  const wb = XLSX.read(buffer, { type: "buffer", raw: true });
  for (const sheetName of wb.SheetNames) {
    const matrix = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: null, raw: true, blankrows: false });
    for (let h = 0; h < Math.min(matrix.length, 30); h++) {
      const pos = new Map();
      (matrix[h] || []).forEach((v, i) => { const k = normHeader(v); if (k && !pos.has(k)) pos.set(k, i); });
      if (!REQUIRED.every(k => pos.has(k))) continue;
      const byLoan = new Map();
      let jatim5Rows = 0;
      for (let i = h + 1; i < matrix.length; i++) {
        const r = matrix[i];
        if (!r || !isJatim5(r[pos.get("regional")])) continue;
        jatim5Rows++;
        const loanId = String(r[pos.get("loan_id")] ?? "").trim();
        if (!loanId) continue;
        const row = {
          loanId,
          area: String(r[pos.get("area")] ?? "").trim(),
          point: String(r[pos.get("branch")] ?? "").trim(),
          plafond: toAmount(r[pos.get("plafond")]),
          status: String(r[pos.get("status_cair")] ?? "").trim(),
          disbDate: toIsoDate(r[pos.get("disbursement_date")], XLSX),
          approveDate: toIsoDate(r[pos.get("tanggal_approve_uk")], XLSX),
          cycle: pos.has("kategori_cycle") ? String(r[pos.get("kategori_cycle")] ?? "").trim() : "",
          bp: pos.has("bp") ? String(r[pos.get("bp")] ?? "").trim() : ""
        };
        const prev = byLoan.get(loanId);
        // Jika loan_id dobel, prioritaskan status Sudah Cair.
        if (!prev || (norm(row.status) === "sudah cair" && norm(prev.status) !== "sudah cair")) byLoan.set(loanId, row);
      }
      if (!jatim5Rows) return null;
      return { version: 1, fileName, sheetName, savedAt: new Date().toISOString(), rowCount: byLoan.size, rows: [...byLoan.values()] };
    }
  }
  return null;
}

export function saveKpDailySnapshot(snapshot, filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(snapshot));
  fs.renameSync(tmp, filePath);
}
export function loadKpDailySnapshot(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
  return Array.isArray(data?.rows) ? data : null;
}

function newStats() { return { paid: { n: 0, a: 0 }, wait: { n: 0, a: 0 }, fail: { n: 0, a: 0 }, ntb: { n: 0, a: 0 }, etb: { n: 0, a: 0 }, unk: { n: 0, a: 0 } }; }
function addStat(bucket, amount) { bucket.n++; bucket.a += amount; }

// mode: "all" (bulan berjalan vs target), "today", atau "date:YYYY-MM-DD".
export function buildDisbSummary(snapshot, mode = "all", now = new Date(), targetRows = []) {
  const today = jakartaToday(now);
  const requestedDate = mode === "today" ? today : parseReportDate(mode);
  const reportDate = requestedDate;
  if (mode !== "all" && mode !== "today" && !requestedDate) throw new Error(`Mode laporan Disbursement tidak dikenal: ${mode}`);
  const reportMonthKey = (reportDate || today).slice(0, 7);
  const targetMap = new Map();
  for (const row of (targetRows || [])) {
    if (!isJatim5(row.regional)) continue;
    const area = String(row.area ?? "").trim();
    const point = String(row.branch ?? "").trim();
    const raw = row.target_branch;
    const targetValue = targetToJuta(raw);
    if (!area || !point || !Number.isFinite(targetValue) || targetValue <= 0) continue;
    targetMap.set(`${norm(area)}|${norm(point)}`, { area, point, target: targetValue });
  }
  const target = mode === "all" && targetMap.size ? targetMap : null;
  if (mode === "all" && !target) throw new Error("Target Jatim 5 tidak ditemukan pada Google Sheets. Pastikan tab Target bulan berjalan berisi kolom Regional, Area, branch, dan Target branch.");
  const areas = new Map();
  const getArea = name => {
    const key = norm(name);
    if (!areas.has(key)) areas.set(key, { name, target: null, noa: 0, amount: 0, st: newStats(), points: new Map() });
    return areas.get(key);
  };
  const getPoint = (area, name) => {
    const key = norm(name);
    if (!area.points.has(key)) area.points.set(key, { name, target: null, noa: 0, amount: 0, st: newStats() });
    return area.points.get(key);
  };
  // Daftar Area/Point dan target bersumber dari tab Google Sheets bulan berjalan.
  // Target Area dihitung dari penjumlahan target seluruh Point di bawahnya.
  for (const item of targetMap.values()) {
    const area = getArea(item.area);
    const point = getPoint(area, item.point);
    if (mode === "all") {
      area.target = (area.target ?? 0) + item.target;
      point.target = item.target;
    }
  }
  let paid = 0, waiting = 0, failed = 0;
  for (const r of snapshot.rows) {
    const status = norm(r.status);
    const inScope = mode === "all" ? (r.disbDate || "").slice(0, 7) === reportMonthKey : r.approveDate === reportDate;
    if (!inScope) continue;
    const amt = Number.isFinite(r.plafond) ? r.plafond : 0;
    if (status === "gagal dicairkan") {
      failed++;
      const fa = getArea(r.area || "Tanpa Area"), fp = getPoint(fa, r.point || "Tanpa Point");
      addStat(fa.st.fail, amt); addStat(fp.st.fail, amt);
      continue;
    }
    if (!COUNTED_STATUS.has(status) || !Number.isFinite(r.plafond)) continue;
    if (status === "sudah cair") paid++; else waiting++;
    const area = getArea(r.area || "Tanpa Area");
    const point = getPoint(area, r.point || "Tanpa Point");
    area.noa++; area.amount += r.plafond;
    point.noa++; point.amount += r.plafond;
    const statusKey = status === "sudah cair" ? "paid" : "wait";
    const cycle = norm(r.cycle);
    const cycleKey = cycle === "new loan" ? "ntb" : cycle === "subsequent loan" ? "etb" : "unk";
    for (const st of [area.st, point.st]) { addStat(st[statusKey], amt); addStat(st[cycleKey], amt); }
  }
  const byName = (a, b) => a.name.localeCompare(b.name, "id-ID", { numeric: true });
  const areaList = [...areas.values()].sort(byName).map(a => ({ ...a, points: [...a.points.values()].sort(byName) }));
  const totalSt = newStats();
  for (const a of areaList) for (const k of Object.keys(totalSt)) { totalSt[k].n += a.st[k].n; totalSt[k].a += a.st[k].a; }
  const total = {
    target: target ? areaList.reduce((sum, area) => sum + (area.target || 0), 0) : null,
    noa: areaList.reduce((s, a) => s + a.noa, 0),
    amount: areaList.reduce((s, a) => s + a.amount, 0),
    st: totalSt
  };
  return {
    mode, today, reportDate: reportDate || today, weekdayLabel: null,
    monthKey: reportMonthKey, monthLabel: `${MONTHS[Number(reportMonthKey.slice(5)) - 1]} ${reportMonthKey.slice(0, 4)}`,
    hasTarget: Boolean(target), areas: areaList, total, paid, waiting, failed,
    source: { fileName: snapshot.fileName, savedAt: snapshot.savedAt }
  };
}

function achievement(row) {
  if (row.target === null || row.target === undefined) return { pct: "-", gap: "-", ratio: null };
  const realJuta = row.amount / 1e6;
  const ratio = row.target > 0 ? realJuta / row.target : null;
  const gap = Math.round((row.target - realJuta) * 10) / 10;
  return { pct: ratio === null ? "-" : fmtPct(ratio), gap: fmtGap(gap), ratio };
}

// Desain /disb (bulanan) landscape: header, 2 baris kartu (pencapaian & status/NTB-ETB),
// detail Point 2 kolom (Target, Pencapaian, ACH, NTB, ETB), rekap Area dengan bar ACH + status.
function buildSvg(s) {
  const pad = 48, gap = 28, W = 2420;
  const dark = "#0B1F3A", ink = "#14233C", muted = "#64748B", line = "#E2E8F0", soft = "#F8FAFC";
  const green = "#059669", amber = "#D97706", red = "#DC2626", blue = "#2563EB", teal = "#0891B2", violet = "#7C3AED";
  const palette = ["#2563EB", "#0891B2", "#059669", "#65A30D", "#D97706", "#DC2626", "#DB2777", "#7C3AED", "#4F46E5", "#0D9488"];
  const colorOf = new Map(s.areas.map((a, i) => [a.name, palette[i % palette.length]]));
  const out = [];
  const rect = (x, y, w, h, fill, r = 0, extra = "") => out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${extra}/>`);
  const card = (x, y, w, h) => { rect(x + 2, y + 4, w, h, "#0F172A", 18, 'opacity="0.06"'); rect(x, y, w, h, "#FFFFFF", 18, `stroke="${line}" stroke-width="1.5"`); };
  const jt = v => fmtJuta(v);
  const T = s.total, ach = achievement(T);

  // Header
  const headH = 210;
  out.push(`<defs><linearGradient id="hg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0B1F3A"/><stop offset="0.6" stop-color="#1E3A8A"/><stop offset="1" stop-color="#0E7490"/></linearGradient></defs>`);
  rect(0, 0, W, headH, "url(#hg)");
  out.push(`<circle cx="${W - 120}" cy="40" r="160" fill="#FFFFFF" opacity="0.05"/><circle cx="${W - 40}" cy="190" r="110" fill="#FFFFFF" opacity="0.05"/>`);
  rect(pad, 40, 96, 34, "#FFFFFF", 17, 'opacity="0.15"');
  out.push(drawText("VEBS", pad + 48, 64, 18, "#FFFFFF", true, "middle"));
  out.push(drawText("PENCAPAIAN DISBURSEMENT", pad, 128, 46, "#FFFFFF", true));
  out.push(drawText(`Regional Jawa Timur 5  |  ${s.monthLabel}  |  disbursement date bulan berjalan`, pad, 172, 26, "#BFDBFE", true));
  if (!s.hasTarget) out.push(drawText(`Target ${s.monthLabel} belum diisi di VEBS`, W - pad, 172, 24, "#FCA5A5", true, "end"));

  // Kartu baris 1 & 2
  const cardsRow = (y, items) => {
    const n = items.length, cw = (W - pad * 2 - gap * (n - 1)) / n, ch = 136;
    items.forEach(([label, value, sub, color, progress], i) => {
      const x = pad + i * (cw + gap);
      card(x, y, cw, ch);
      rect(x, y, 8, ch, color, 4);
      out.push(drawText(label, x + 30, y + 38, 17, muted, true));
      out.push(drawText(value, x + 30, y + 86, 36, ink, true));
      if (progress !== undefined && progress !== null) {
        const bw = cw - 60;
        rect(x + 30, y + 104, bw, 10, "#EEF2F7", 5);
        rect(x + 30, y + 104, Math.max(10, Math.min(1, progress) * bw), 10, color, 5);
      } else out.push(drawText(sub, x + 30, y + 116, 17, muted));
    });
    return y + ch;
  };
  let y = cardsRow(headH + 32, [
    ["TARGET", s.hasTarget ? `Rp ${fmtTarget(T.target)} jt` : "-", "target bulanan", dark],
    ["PENCAPAIAN", `Rp ${jt(T.amount)} jt`, "Sudah Cair + Menunggu Pencairan", blue],
    ["ACHIEVEMENT", ach.pct, "", teal, ach.ratio ?? 0],
    ["GAP", s.hasTarget ? `Rp ${ach.gap} jt` : "-", "target - pencapaian", violet],
    ["NOA", fmtInt(T.noa), "loan_id unik", "#0D9488"]
  ]);
  y = cardsRow(y + 24, [
    ["SUDAH CAIR", `${fmtInt(T.st.paid.n)} loan`, `Rp ${jt(T.st.paid.a)} jt`, green],
    ["MENUNGGU PENCAIRAN", `${fmtInt(T.st.wait.n)} loan`, `Rp ${jt(T.st.wait.a)} jt`, amber],
    ["GAGAL DICAIRKAN", `${fmtInt(T.st.fail.n)} loan`, `Rp ${jt(T.st.fail.a)} jt  |  tidak dihitung`, red],
    ["NTB (NEW LOAN)", `${fmtInt(T.st.ntb.n)} loan`, `Rp ${jt(T.st.ntb.a)} jt`, blue],
    ["ETB (SUBSEQUENT LOAN)", `${fmtInt(T.st.etb.n)} loan`, `Rp ${jt(T.st.etb.a)} jt`, violet]
  ]);

  // Detail per Point: 2 kolom
  const sectionTop = y + 56;
  const rightW = 560, detailW = (W - pad * 2 - gap * 2 - rightW) / 2;
  const dX = i => pad + i * (detailW + gap);
  const rX = pad + 2 * (detailW + gap);
  out.push(drawText("DETAIL PER POINT", pad, sectionTop, 22, "#1E3A8A", true));
  out.push(drawText("Target, Pencapaian, NTB/ETB nominal dalam juta rupiah", dX(1) + detailW, sectionTop, 17, muted, false, "end"));
  const pts = s.areas.flatMap(a => a.points.map(p => ({ ...p, area: a.name, color: colorOf.get(a.name) })));
  const perCol = Math.ceil(pts.length / 2), rowH = 50, tHead = 52;
  // Posisi kolom (relatif): area, point, target(end), real(end), ach(end), ntb(end), etb(end)
  const cx = { area: 24, point: 160, target: 358, real: 482, ach: 560, ntbN: 616, ntbA: 704, etbN: 756, etbA: detailW - 20 };
  let detailBottom = sectionTop;
  for (let c = 0; c < 2; c++) {
    const rows = pts.slice(c * perCol, (c + 1) * perCol);
    if (!rows.length) continue;
    const x = dX(c), top = sectionTop + 22, h = tHead + rows.length * rowH + 8;
    card(x, top, detailW, h);
    out.push(`<path d="M${x} ${top + tHead}V${top + 18}Q${x} ${top} ${x + 18} ${top}H${x + detailW - 18}Q${x + detailW} ${top} ${x + detailW} ${top + 18}V${top + tHead}Z" fill="${dark}"/>`);
    const hy = top + 33;
    out.push(drawText("AREA", x + cx.area, hy, 15, "#FFFFFF", true));
    out.push(drawText("POINT", x + cx.point, hy, 15, "#FFFFFF", true));
    out.push(drawText("TARGET", x + cx.target, hy, 15, "#FFFFFF", true, "end"));
    out.push(drawText("PENCAPAIAN", x + cx.real, hy, 15, "#FFFFFF", true, "end"));
    out.push(drawText("ACH", x + cx.ach, hy, 15, "#FFFFFF", true, "end"));
    out.push(drawText("NTB", (x + cx.ntbN - 36 + x + cx.ntbA) / 2, top + 24, 15, "#BFDBFE", true, "middle"));
    out.push(drawText("loan    jt", (x + cx.ntbN - 36 + x + cx.ntbA) / 2, top + 44, 13, "#BFDBFE", false, "middle"));
    out.push(drawText("ETB", (x + cx.etbN - 36 + x + cx.etbA) / 2, top + 24, 15, "#DDD6FE", true, "middle"));
    out.push(drawText("loan    jt", (x + cx.etbN - 36 + x + cx.etbA) / 2, top + 44, 13, "#DDD6FE", false, "middle"));
    rows.forEach((p, i) => {
      const ry = top + tHead + i * rowH, base = ry + 32;
      if (i % 2) rect(x + 1, ry, detailW - 2, rowH, soft);
      rect(x + 1, ry + 10, 6, rowH - 20, p.color, 3);
      const a = achievement(p);
      out.push(drawText(p.area, x + cx.area, base, 17, p.color, true));
      out.push(drawText(p.name, x + cx.point, base, 19, ink, true));
      out.push(drawText(p.target === null ? "-" : fmtTarget(p.target), x + cx.target, base, 18, muted, false, "end"));
      out.push(drawText(jt(p.amount), x + cx.real, base, 19, ink, true, "end"));
      out.push(drawText(a.pct, x + cx.ach, base, 19, a.ratio === null ? muted : teal, true, "end"));
      out.push(drawText(fmtInt(p.st.ntb.n), x + cx.ntbN, base, 18, blue, true, "end"));
      out.push(drawText(jt(p.st.ntb.a), x + cx.ntbA, base, 17, ink, false, "end"));
      out.push(drawText(fmtInt(p.st.etb.n), x + cx.etbN, base, 18, violet, true, "end"));
      out.push(drawText(jt(p.st.etb.a), x + cx.etbA, base, 17, ink, false, "end"));
    });
    for (const sx of [cx.ntbN - 46, cx.etbN - 46]) out.push(`<line x1="${x + sx}" y1="${top + tHead}" x2="${x + sx}" y2="${top + h - 4}" stroke="${line}" stroke-width="1.5"/>`);
    detailBottom = Math.max(detailBottom, top + h);
  }

  // Rekap per Area (kanan)
  out.push(drawText("REKAP PER AREA", rX, sectionTop, 22, "#1E3A8A", true));
  const itemH = 120, rTop = sectionTop + 22;
  const rH = 16 + s.areas.length * itemH + 150;
  card(rX, rTop, rightW, rH);
  s.areas.forEach((a, i) => {
    const yy = rTop + 16 + i * itemH, color = colorOf.get(a.name), r = achievement(a);
    if (i % 2) rect(rX + 1, yy - 6, rightW - 2, itemH, soft);
    rect(rX + 18, yy + 6, 6, 98, color, 3);
    out.push(drawText(a.name, rX + 40, yy + 26, 21, ink, true));
    out.push(drawText(r.pct, rX + rightW - 22, yy + 26, 22, teal, true, "end"));
    const bw = rightW - 62;
    rect(rX + 40, yy + 38, bw, 10, "#EEF2F7", 5);
    rect(rX + 40, yy + 38, Math.max(10, Math.min(1, r.ratio ?? 0) * bw), 10, color, 5);
    out.push(drawText(`Pencapaian ${jt(a.amount)} / Target ${a.target === null ? "-" : fmtTarget(a.target)} jt  |  ${fmtInt(a.noa)} loan`, rX + 40, yy + 72, 16, ink));
    out.push(drawText(`Cair ${fmtInt(a.st.paid.n)}  |  Menunggu ${fmtInt(a.st.wait.n)}  |  Gagal ${fmtInt(a.st.fail.n)}  |  NTB ${fmtInt(a.st.ntb.n)}  |  ETB ${fmtInt(a.st.etb.n)}`, rX + 40, yy + 98, 15, muted));
  });
  const ty = rTop + 16 + s.areas.length * itemH + 4;
  rect(rX + 12, ty, rightW - 24, 124, dark, 14);
  out.push(drawText("TOTAL JATIM 5", rX + 34, ty + 40, 21, "#FFFFFF", true));
  out.push(drawText(ach.pct, rX + rightW - 34, ty + 40, 24, "#67E8F9", true, "end"));
  out.push(drawText(`Pencapaian ${jt(T.amount)} / Target ${s.hasTarget ? fmtTarget(T.target) : "-"} jt  |  ${fmtInt(T.noa)} loan`, rX + 34, ty + 76, 17, "#E2E8F0"));
  out.push(drawText(`Gap ${s.hasTarget ? ach.gap : "-"} jt  |  NTB ${fmtInt(T.st.ntb.n)}  |  ETB ${fmtInt(T.st.etb.n)}`, rX + 34, ty + 106, 17, "#BFDBFE"));

  const H = Math.max(detailBottom, rTop + rH) + 100;
  rect(0, H - 70, W, 70, soft);
  const unk = T.st.unk.n ? `  |  Kategori cycle tidak terbaca: ${fmtInt(T.st.unk.n)} loan` : "";
  out.push(drawText(`Pencapaian/ACH: Sudah Cair + Menunggu Pencairan  |  Gagal Dicairkan tidak dihitung  |  NTB: New Loan, ETB: Subsequent Loan${unk}  |  Sumber: Kp Daily diterima ${labelDateTime(s.source.savedAt)}`, pad, H - 28, 17, muted));
  return [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`, `<rect width="${W}" height="${H}" fill="#F1F5F9"/>`, ...out, "</svg>"].join("");
}

function fmtRp(n) { return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(n); }

// Desain /disb today v2: header gradasi, kartu KPI, kartu per Area (kiri), rekap Area (kanan), Top 5 & Bottom 5 Point (bawah).
function buildSvgToday(s) {
  const pad = 48, colGap = 28, colW = 560, areaCols = 3;
  const W = pad * 2 + colW * (areaCols + 1) + colGap * areaCols;
  const leftW = colW, rightW = colW;
  const colX = i => pad + i * (colW + colGap);
  const rX = colX(areaCols);
  const dark = "#0B1F3A", ink = "#14233C", muted = "#64748B", line = "#E2E8F0", soft = "#F8FAFC";
  const palette = ["#2563EB", "#0891B2", "#059669", "#65A30D", "#D97706", "#DC2626", "#DB2777", "#7C3AED", "#4F46E5", "#0D9488"];
  const colorOf = new Map(s.areas.map((a, i) => [a.name, palette[i % palette.length]]));
  const areas = s.areas.filter(a => a.noa > 0).map(a => ({ ...a, color: colorOf.get(a.name), points: a.points.filter(p => p.noa > 0) }));
  const allPoints = areas.flatMap(a => a.points.map(p => ({ ...p, area: a.name, color: a.color })));
  // Semua Point acuan (termasuk 0 approve) untuk Bottom 5.
  const everyPoint = s.areas.flatMap(a => a.points.map(p => ({ ...p, area: a.name, color: colorOf.get(a.name) })));
  const out = [];
  const rect = (x, y, w, h, fill, r = 0, extra = "") => out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${extra}/>`);
  const card = (x, y, w, h) => { rect(x + 2, y + 4, w, h, "#0F172A", 18, 'opacity="0.06"'); rect(x, y, w, h, "#FFFFFF", 18, `stroke="${line}" stroke-width="1.5"`); };

  // Header
  const headH = 210;
  out.push(`<defs><linearGradient id="hg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0B1F3A"/><stop offset="0.6" stop-color="#1E3A8A"/><stop offset="1" stop-color="#0E7490"/></linearGradient>` +
    `<linearGradient id="bar" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2563EB"/><stop offset="1" stop-color="#06B6D4"/></linearGradient></defs>`);
  rect(0, 0, W, headH, "url(#hg)");
  out.push(`<circle cx="${W - 120}" cy="40" r="160" fill="#FFFFFF" opacity="0.05"/><circle cx="${W - 40}" cy="190" r="110" fill="#FFFFFF" opacity="0.05"/>`);
  rect(pad, 40, 96, 34, "#FFFFFF", 17, 'opacity="0.15"');
  out.push(drawText("VEBS", pad + 48, 64, 18, "#FFFFFF", true, "middle"));
  const reportTitle = s.mode === "today" ? "LOAN APPROVE UK HARI INI" : `LOAN APPROVE UK HARI ${s.weekdayLabel || "INI"}`;
  out.push(drawText(reportTitle, pad, 128, 46, "#FFFFFF", true));
  out.push(drawText(`Regional Jawa Timur 5  |  ${labelDate(s.reportDate || s.today)}`, pad, 172, 26, "#BFDBFE", true));

  // KPI cards
  const kpiY = headH + 32, kpiH = 128, kpiGap = 24, kpiW = (W - pad * 2 - kpiGap * 3) / 4;
  const kpis = [
    ["TOTAL LOAN", fmtInt(s.total.noa), "loan_id unik", "#2563EB"],
    ["TOTAL PLAFOND", `Rp ${fmtRp(s.total.amount)}`, "rupiah", "#0891B2"],
    ["AREA", fmtInt(areas.length), "area dengan approve UK", "#059669"],
    ["POINT", fmtInt(allPoints.length), "point dengan approve UK", "#D97706"]
  ];
  kpis.forEach(([label, value, sub, color], i) => {
    const x = pad + i * (kpiW + kpiGap);
    card(x, kpiY, kpiW, kpiH);
    rect(x, kpiY, 8, kpiH, color, 4);
    out.push(drawText(label, x + 30, kpiY + 38, 17, muted, true));
    out.push(drawText(value, x + 30, kpiY + 86, i === 1 ? 34 : 40, ink, true));
    out.push(drawText(sub, x + 30, kpiY + 114, 16, muted));
  });

  // Kolom 1-3: daftar Area | Point (urut Area A-Z lalu Point A-Z).
  let y = kpiY + kpiH + 56;
  const sectionTop = y;
  out.push(drawText("DETAIL PER POINT", colX(0), y, 22, "#1E3A8A", true));
  const rowH = 54, tHead = 52;
  const perCol = Math.ceil(allPoints.length / areaCols);
  let leftBottom = sectionTop;
  for (let c = 0; c < areaCols; c++) {
    const rows = allPoints.slice(c * perCol, (c + 1) * perCol);
    if (!rows.length) continue;
    const x = colX(c), top = sectionTop + 22, h = tHead + rows.length * rowH + 8;
    card(x, top, leftW, h);
    out.push(`<path d="M${x} ${top + tHead}V${top + 18}Q${x} ${top} ${x + 18} ${top}H${x + leftW - 18}Q${x + leftW} ${top} ${x + leftW} ${top + 18}V${top + tHead}Z" fill="${dark}"/>`);
    out.push(drawText("AREA", x + 28, top + 33, 16, "#FFFFFF", true));
    out.push(drawText("POINT", x + 196, top + 33, 16, "#FFFFFF", true));
    out.push(drawText("LOAN", x + 400, top + 33, 16, "#FFFFFF", true, "end"));
    out.push(drawText("PLAFOND", x + leftW - 24, top + 33, 16, "#FFFFFF", true, "end"));
    rows.forEach((p, i) => {
      const ry = top + tHead + i * rowH;
      if (i % 2) rect(x + 1, ry, leftW - 2, rowH, soft);
      rect(x + 1, ry + 10, 6, rowH - 20, p.color, 3);
      out.push(drawText(p.area, x + 28, ry + 34, 18, p.color, true));
      out.push(drawText(p.name, x + 196, ry + 34, 20, ink, true));
      out.push(drawText(fmtInt(p.noa), x + 400, ry + 34, 20, ink, true, "end"));
      out.push(drawText(fmtRp(p.amount), x + leftW - 24, ry + 34, 20, ink, false, "end"));
    });
    leftBottom = Math.max(leftBottom, top + h + 18);
  }

  // Kolom kanan: rekap Area dengan bar
  let ry = sectionTop;
  out.push(drawText("REKAP PER AREA", rX, ry, 22, "#1E3A8A", true));
  ry += 22;
  const areaRowH = 66;
  const byAmount = [...areas].sort((a, b) => b.amount - a.amount);
  const maxAmt = byAmount[0]?.amount || 1;
  const recapH = 20 + byAmount.length * areaRowH + 84;
  card(rX, ry, rightW, recapH);
  byAmount.forEach((a, i) => {
    const yy = ry + 20 + i * areaRowH;
    out.push(`<circle cx="${rX + 36}" cy="${yy + 22}" r="16" fill="${a.color}"/>`);
    out.push(drawText(String(i + 1), rX + 36, yy + 29, 17, "#FFFFFF", true, "middle"));
    out.push(drawText(a.name, rX + 64, yy + 29, 21, ink, true));
    out.push(drawText(fmtRp(a.amount), rX + rightW - 24, yy + 29, 20, ink, true, "end"));
    const bw = rightW - 64 - 24 - 110;
    rect(rX + 64, yy + 44, bw, 10, "#EEF2F7", 5);
    rect(rX + 64, yy + 44, Math.max(10, bw * a.amount / maxAmt), 10, a.color, 5);
    out.push(drawText(`${fmtInt(a.noa)} loan`, rX + rightW - 24, yy + 55, 17, muted, false, "end"));
  });
  const totY = ry + 20 + byAmount.length * areaRowH + 8;
  rect(rX + 12, totY, rightW - 24, 64, dark, 12);
  out.push(drawText("GRAND TOTAL", rX + 34, totY + 40, 21, "#FFFFFF", true));
  out.push(drawText(`${fmtInt(s.total.noa)} loan`, rX + rightW - 230, totY + 40, 19, "#BFDBFE", true, "end"));
  out.push(drawText(fmtRp(s.total.amount), rX + rightW - 34, totY + 40, 21, "#FFFFFF", true, "end"));
  ry += recapH + 48;

  // Bawah detail (kolom 1-3): Top 5 dan Bottom 5 Point berdasarkan plafond, berdampingan.
  const spanW = colW * areaCols + colGap * (areaCols - 1);
  const halfW = (spanW - colGap) / 2;
  const rankCard = (x, y0, title, list, badge, accentFirst, note = "") => {
    out.push(drawText(title, x, y0, 22, "#1E3A8A", true));
    const yy0 = y0 + 22, itemH = 70, h = 16 + list.length * itemH + (note ? 48 : 0);
    card(x, yy0, halfW, h);
    list.forEach((p, i) => {
      const yy = yy0 + 16 + i * itemH;
      if (i % 2) rect(x + 1, yy - 6, halfW - 2, itemH, soft);
      rect(x + 20, yy + 2, 50, 50, i === 0 ? accentFirst : badge, 14);
      out.push(drawText(String(i + 1), x + 45, yy + 37, 23, i === 0 ? "#FFFFFF" : ink, true, "middle"));
      out.push(drawText(p.name, x + 88, yy + 24, 21, ink, true));
      out.push(drawText(p.area, x + 88, yy + 50, 17, p.color, true));
      out.push(drawText(`${fmtInt(p.noa)} loan`, x + halfW - 250, yy + 37, 19, muted, false, "end"));
      out.push(drawText(fmtRp(p.amount), x + halfW - 24, yy + 37, 21, p.noa === 0 ? "#DC2626" : ink, true, "end"));
    });
    if (note) out.push(drawText(note, x + 24, yy0 + h - 20, 18, "#DC2626", true));
    return yy0 + h;
  };
  const top = [...allPoints].sort((a, b) => b.amount - a.amount || b.noa - a.noa).slice(0, 5);
  const bottom = [...everyPoint].sort((a, b) => a.amount - b.amount || a.noa - b.noa || a.name.localeCompare(b.name, "id-ID")).slice(0, 5);
  const zeroCount = everyPoint.filter(p => p.noa === 0).length;
  let rankBottom = leftBottom;
  if (top.length) {
    const y0 = leftBottom + 34;
    rankBottom = Math.max(
      rankCard(colX(0), y0, "TOP 5 POINT (PLAFOND TERBESAR)", top, "#E2E8F0", "#F59E0B"),
      rankCard(colX(0) + halfW + colGap, y0, "BOTTOM 5 POINT (PLAFOND TERKECIL)", bottom, "#FEE2E2", "#DC2626",
        zeroCount > bottom.length ? `Total point 0 approve UK: ${fmtInt(zeroCount)} dari ${fmtInt(everyPoint.length)} point` : "")
    ) + 18;
  }

  const H = Math.max(rankBottom, ry + 30) + 90;
  rect(0, H - 70, W, 70, soft);
  out.push(drawText(`Sumber: Kp Daily diterima ${labelDateTime(s.source.savedAt)}`, pad, H - 28, 17, muted));
  return [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`, `<rect width="${W}" height="${H}" fill="#F1F5F9"/>`, ...out, "</svg>"].join("");
}

export function renderDisbSvg(summary) { return summary.mode !== "all" ? buildSvgToday(summary) : buildSvg(summary); }

// Hasil: { ok:true, image, caption, fileName } atau { ok:false, text }.
export async function createDisbReport({ snapshotPath, mode = "all", now = new Date(), targetRows = [] }) {
  let snapshot;
  try { snapshot = loadKpDailySnapshot(snapshotPath); }
  catch (error) { return { ok: false, text: `⚠️ Data Kp Daily tersimpan tidak bisa dibaca: ${String(error?.message || error).slice(0, 200)}` }; }
  if (!snapshot) return { ok: false, text: "⚠️ Belum ada data Kp Daily yang tersimpan. Kirim file Kp Daily ke VEBS dulu, lalu ketik /disb lagi." };
  const s = buildDisbSummary(snapshot, mode, now, targetRows);
  if (!s.total.noa) {
    const why = mode !== "all"
      ? `Belum ada approve UK tanggal ${labelDate(s.reportDate || s.today)} (Sudah Cair/Menunggu Pencairan) di Kp Daily terakhir.`
      : `Belum ada disbursement ${s.monthLabel} (Sudah Cair/Menunggu Pencairan) di Kp Daily terakhir.`;
    return { ok: false, text: `ℹ️ ${why}\nSumber: Kp Daily diterima ${labelDateTime(snapshot.savedAt)}.` };
  }
  const image = await sharp(Buffer.from(renderDisbSvg(s))).png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
  const lines = mode !== "all"
    ? [`📊 *LOAN APPROVE UK ${mode === "today" ? "HARI INI" : "JATIM 5"}*`, `Tanggal: ${labelDate(s.reportDate || s.today)}`, `Jumlah loan: ${fmtInt(s.total.noa)} | Plafond: Rp ${fmtRp(s.total.amount)}`]
    : [`📊 *PENCAPAIAN DISBURSEMENT JATIM 5*`, `Periode: ${s.monthLabel}`,
       `Pencapaian: Rp ${fmtJuta(s.total.amount)} jt${s.hasTarget ? ` dari target Rp ${fmtTarget(s.total.target)} jt (${achievement(s.total).pct})` : ""}`,
       `NOA: ${fmtInt(s.total.noa)}`];
  lines.push(`Sumber: Kp Daily diterima ${labelDateTime(snapshot.savedAt)}`);
  const stamp = mode === "all" ? s.monthKey : (s.reportDate || s.today);
  const prefix = mode === "all" ? "" : `${mode === "today" ? "Today" : "Tanggal"}_`;
  return { ok: true, image, caption: lines.join("\n"), fileName: `Disb_Jatim5_${prefix}${stamp}.png`, summary: s };
}
