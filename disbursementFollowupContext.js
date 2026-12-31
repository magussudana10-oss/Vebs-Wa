// Build grounded, compact business context from the exact Disbursement report summary.
function fmtAmount(value) {
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format((Number(value) || 0) / 1_000_000);
}
function fmtPct(value) {
  return value === null || value === undefined || !Number.isFinite(value)
    ? "belum tersedia"
    : new Intl.NumberFormat("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value * 100) + "%";
}
function ratio(row) {
  if (!(Number(row?.target) > 0)) return null;
  return (Number(row.amount) || 0) / 1_000_000 / Number(row.target);
}
function sortLow(a, b) {
  const ar = ratio(a), br = ratio(b);
  if (ar !== null && br !== null) return ar - br || (a.amount || 0) - (b.amount || 0);
  if (ar !== null) return -1;
  if (br !== null) return 1;
  return (a.amount || 0) - (b.amount || 0);
}

/**
 * This is stored as the assistant's factual response immediately after the
 * image report. It lets the next natural-language question analyze the same
 * report data, rather than asking the user to upload the workbook again.
 */
export function formatDisbursementFollowupContext(summary) {
  if (!summary || !Array.isArray(summary.areas)) return "Laporan Disbursement berhasil dibuat, tetapi rincian terstruktur tidak tersedia.";
  const daily = summary.mode !== "all";
  const total = summary.total || {};
  const points = summary.areas.flatMap(area => (area.points || []).map(point => ({
    ...point, area: area.name
  })));
  const areaLow = [...summary.areas].sort(sortLow);
  const pointLow = [...points].sort(sortLow);
  const lines = [
    "[KONTEKS DATA LAPORAN DISBURSEMENT TERAKHIR — SUMBER INTERNAL VEBS]",
    "Gunakan data terstruktur ini untuk menjawab pertanyaan lanjutan pengguna pada chat yang sama. Jangan meminta workbook ulang selama konteks ini tersedia.",
    `Periode: ${daily ? (summary.reportDate || summary.today) : summary.monthLabel}`,
    `Jenis laporan: ${daily ? "Approve UK harian berdasarkan tanggal_approve_uk" : "Disbursement bulanan berdasarkan disbursement_date"}`,
    `Sumber file: ${summary.source?.fileName || "Kp Daily terakhir"}`,
    `Waktu sumber diterima: ${summary.source?.savedAt || "tidak tersedia"}`,
    `Total NOA: ${total.noa || 0}`,
    `Total pencapaian/plafond: Rp ${fmtAmount(total.amount)} juta`,
    `Target: ${summary.hasTarget && total.target != null ? "Rp " + new Intl.NumberFormat("id-ID", {maximumFractionDigits:1}).format(total.target) + " juta" : "tidak berlaku/tidak tersedia"}`,
    `Achievement: ${summary.hasTarget ? fmtPct(ratio(total)) : "tidak berlaku"}`,
    "",
    "RINCIAN AREA (semua area dari laporan):"
  ];
  for (const area of summary.areas) {
    lines.push(`- ${area.name}: Rp ${fmtAmount(area.amount)} juta; NOA ${area.noa || 0}; target ${area.target == null ? "n/a" : new Intl.NumberFormat("id-ID",{maximumFractionDigits:1}).format(area.target) + " juta"}; achievement ${fmtPct(ratio(area))}; gap ${area.target == null ? "n/a" : "Rp " + new Intl.NumberFormat("id-ID",{maximumFractionDigits:1}).format(area.target - (area.amount || 0)/1_000_000) + " juta"}.`);
  }
  lines.push("", "RINCIAN POINT (semua point dari laporan):");
  for (const point of points) {
    lines.push(`- ${point.area} / ${point.name}: Rp ${fmtAmount(point.amount)} juta; NOA ${point.noa || 0}; target ${point.target == null ? "n/a" : new Intl.NumberFormat("id-ID",{maximumFractionDigits:1}).format(point.target) + " juta"}; achievement ${fmtPct(ratio(point))}; gap ${point.target == null ? "n/a" : "Rp " + new Intl.NumberFormat("id-ID",{maximumFractionDigits:1}).format(point.target - (point.amount || 0)/1_000_000) + " juta"}.`);
  }
  lines.push("", "RANKING TERENDAH BERDASARKAN ACHIEVEMENT (bila target tersedia):");
  for (const area of areaLow.slice(0, 5)) lines.push(`- AREA ${area.name}: ${fmtPct(ratio(area))}; Rp ${fmtAmount(area.amount)} juta; NOA ${area.noa || 0}.`);
  for (const point of pointLow.slice(0, 10)) lines.push(`- POINT ${point.name} (${point.area}): ${fmtPct(ratio(point))}; Rp ${fmtAmount(point.amount)} juta; NOA ${point.noa || 0}.`);
  if (daily) lines.push("", "CATATAN: Laporan harian ini menggunakan tanggal_approve_uk dan tidak mempunyai target/achievement bulanan. Ranking harian hanya boleh berdasarkan nominal dan NOA; jangan menyebutnya sebagai pencapaian target.");
  lines.push("", "ATURAN ANALISIS: Saat ditanya area/point terendah, gunakan ranking achievement bila target tersedia. Tampilkan nominal, target, persentase, gap, lalu rekomendasi. Untuk laporan harian, gunakan nominal/NOA saja dan jelaskan bahwa itu ranking volume harian. Jangan mengarang penyebab tanpa data pendukung.");
  return lines.join("\n");
}
