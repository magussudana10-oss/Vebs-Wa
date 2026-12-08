import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

// Railway/Nixpacks may not provide a system fontconfig file. Bundle Lato with
// this module and point fontconfig at the bundled fonts before SVG rasterizing.
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const FONT_DIR = path.join(MODULE_DIR, "fonts");
// Create all runtime directories before writing configuration. Railway can omit
// nested folders during a file upload; never let a missing folder crash VEBS.
fs.mkdirSync(FONT_DIR, { recursive: true });
const FONTCONFIG_RUNTIME_DIR = path.join(os.tmpdir(), "vebs-fontconfig");
const FONTCONFIG_CACHE_DIR = path.join(os.tmpdir(), "vebs-fontconfig-cache");
const FONTCONFIG_FILE = path.join(FONTCONFIG_RUNTIME_DIR, "fonts.conf");
fs.mkdirSync(FONTCONFIG_RUNTIME_DIR, { recursive: true });
fs.mkdirSync(FONTCONFIG_CACHE_DIR, { recursive: true });
if (!process.env.FONTCONFIG_FILE || !fs.existsSync(process.env.FONTCONFIG_FILE)) {
  const xmlSafeFontDir = FONT_DIR.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  fs.writeFileSync(FONTCONFIG_FILE, `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <dir>${xmlSafeFontDir}</dir>
  <cachedir>${FONTCONFIG_CACHE_DIR}</cachedir>
  <match target="pattern">
    <edit name="family" mode="prepend" binding="strong"><string>Lato</string></edit>
  </match>
</fontconfig>`);
  process.env.FONTCONFIG_FILE = FONTCONFIG_FILE;
  process.env.FONTCONFIG_PATH = FONTCONFIG_RUNTIME_DIR;
}
const missingFonts = ["Lato-Regular.ttf", "Lato-Bold.ttf"].filter(name => !fs.existsSync(path.join(FONT_DIR, name)));
if (missingFonts.length) {
  console.warn(`[MITRA MONTHLY] Font Lato tidak lengkap: ${missingFonts.join(", ")}. Pastikan folder fonts ikut di-upload.`);
}

const REQUIRED_HEADERS = ["region_name", "area_name", "dpd", "last_invest_date"];
const TIME_ZONE = "Asia/Jakarta";

function normalize(value) {
  return String(value ?? "").normalize("NFKC").trim().toLocaleLowerCase("id-ID");
}

function currentPeriod(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit"
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return { year: Number(values.year), month: Number(values.month) };
}

function excelDateParts(value, XLSX) {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return { year: value.getUTCFullYear(), month: value.getUTCMonth() + 1, day: value.getUTCDate() };
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value);
    return parsed ? { year: parsed.y, month: parsed.m, day: parsed.d } : null;
  }
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  let match = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (match) return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  match = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (match) return { year: Number(match[3]), month: Number(match[2]), day: Number(match[1]) };
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime())
    ? { year: parsed.getUTCFullYear(), month: parsed.getUTCMonth() + 1, day: parsed.getUTCDate() }
    : null;
}

function formatMonth(month) {
  return new Intl.DateTimeFormat("id-ID", { month: "long", timeZone: TIME_ZONE })
    .format(new Date(Date.UTC(2026, month - 1, 1)));
}

function formatNumber(value) {
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(value);
}

function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
  })[char]);
}

function buildSvg(rows, period, totalMitra, totalLancar, totalInvest) {
  // Large canvas and typography keep the report readable in WhatsApp previews.
  const width = 1800;
  const rowHeight = 88;
  const tableTop = 285;
  const headerHeight = rowHeight;
  const footerHeight = 82;
  const tableHeight = rowHeight * (rows.length + 2);
  const height = tableTop + tableHeight + footerHeight;
  const left = 70;
  const tableWidth = 1660;
  const columns = [
    { x: left, w: 520, lines: ["AREA"], align: "middle" },
    { x: left + 520, w: 340, lines: ["TOTAL MITRA", "JATIM 5"], align: "middle" },
    { x: left + 860, w: 400, lines: ["MITRA LANCAR", "(DPD 0)"], align: "middle" },
    { x: left + 1260, w: 400, lines: ["SUDAH INVEST", `(${formatMonth(period.month).toUpperCase()} ${period.year})`], align: "middle" }
  ];

  const headerCells = columns.map(col => {
    const x = col.x + col.w / 2;
    const lines = col.lines.map((line, index) =>
      `<tspan x="${x}" dy="${index === 0 ? 0 : 30}">${escapeXml(line)}</tspan>`
    ).join("");
    return `<text x="${x}" y="${tableTop + (col.lines.length === 1 ? 56 : 38)}" text-anchor="middle" class="th">${lines}</text>`;
  }).join("");

  const bodyRows = rows.map((row, index) => {
    const y = tableTop + rowHeight * (index + 1);
    const fill = index % 2 === 0 ? "#F4F7FB" : "#FFFFFF";
    return `<rect x="${left}" y="${y}" width="${tableWidth}" height="${rowHeight}" fill="${fill}"/>` +
      `<text x="${left + 28}" y="${y + 57}" class="td area">${escapeXml(row.area)}</text>` +
      `<text x="${left + 690}" y="${y + 57}" text-anchor="middle" class="td">${formatNumber(row.total)}</text>` +
      `<text x="${left + 1060}" y="${y + 57}" text-anchor="middle" class="td">${formatNumber(row.lancar)}</text>` +
      `<text x="${left + 1460}" y="${y + 57}" text-anchor="middle" class="td">${formatNumber(row.invest)}</text>`;
  }).join("");

  const totalY = tableTop + rowHeight * (rows.length + 1);
  const totalRow =
    `<rect x="${left}" y="${totalY}" width="${tableWidth}" height="${rowHeight}" fill="#E6EEF8"/>` +
    `<text x="${left + 28}" y="${totalY + 57}" class="total">TOTAL JAWA TIMUR 5</text>` +
    `<text x="${left + 690}" y="${totalY + 57}" text-anchor="middle" class="total">${formatNumber(totalMitra)}</text>` +
    `<text x="${left + 1060}" y="${totalY + 57}" text-anchor="middle" class="total">${formatNumber(totalLancar)}</text>` +
    `<text x="${left + 1460}" y="${totalY + 57}" text-anchor="middle" class="total">${formatNumber(totalInvest)}</text>`;

  const gridLines = [left + 520, left + 860, left + 1260].map(x =>
    `<line x1="${x}" y1="${tableTop}" x2="${x}" y2="${totalY + rowHeight}" stroke="#C9D3E0" stroke-width="1.5"/>`
  ).join("") + Array.from({ length: rows.length + 1 }, (_, i) => {
    const y = tableTop + rowHeight * (i + 1);
    return `<line x1="${left}" y1="${y}" x2="${left + tableWidth}" y2="${y}" stroke="#C9D3E0" stroke-width="1.5"/>`;
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="100%" height="100%" fill="#FFFFFF"/>
    <text x="${left}" y="78" class="title">MONITORING MITRA JAWA TIMUR 5</text>
    <text x="${left}" y="132" class="subtitle">Periode: ${escapeXml(formatMonth(period.month))} ${period.year}</text>
    <text x="${left}" y="178" class="note">Cut-off investasi: 1–${new Date(Date.UTC(period.year, period.month, 0)).getUTCDate()} ${escapeXml(formatMonth(period.month))} ${period.year}</text>
    <text x="${left}" y="218" class="note">Mitra Lancar = DPD 0  |  Sudah Invest = last_invest_date pada bulan laporan</text>
    <rect x="${left}" y="${tableTop}" width="${tableWidth}" height="${headerHeight}" rx="10" fill="#17365D"/>
    ${headerCells}${bodyRows}${totalRow}${gridLines}
    <rect x="${left}" y="${tableTop}" width="${tableWidth}" height="${tableHeight}" fill="none" stroke="#D7DEE8" stroke-width="2" rx="10"/>
    <text x="${left}" y="${height - 32}" class="footer">Total area: ${rows.length}  •  Total mitra: ${formatNumber(totalMitra)}  •  Sumber: file Excel yang dikirim</text>
    <style>
      text { font-family: "Lato", sans-serif; }
      .title{font-size:40px;font-weight:700;fill:#172B4D}
      .subtitle{font-size:29px;font-weight:700;fill:#344563}
      .note{font-size:23px;fill:#5E6C84}
      .th{font-size:25px;font-weight:700;fill:#FFFFFF}
      .td{font-size:30px;fill:#243B53}
      .area{font-weight:600}
      .total{font-size:29px;font-weight:700;fill:#17365D}
      .footer{font-size:19px;fill:#6B778C}
    </style>
  </svg>`;
}

export async function createMitraMonthlyReport(XLSX, buffer, options = {}) {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true, raw: true });
  const sheetName = workbook.SheetNames?.[0];
  if (!sheetName) return null;
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true });
  if (!matrix.length) return null;
  const headers = matrix[0].map(value => String(value ?? "").trim());
  const headerSet = new Set(headers);
  if (!REQUIRED_HEADERS.every(header => headerSet.has(header))) return null;

  const rows = XLSX.utils.sheet_to_json(sheet, { defval: null, raw: true });
  const jatim5 = rows.filter(row => normalize(row.region_name) === "jawa timur 5");
  if (!jatim5.length) return null;

  const period = currentPeriod(options.now || new Date());
  const areas = new Map();
  for (const row of jatim5) {
    const area = String(row.area_name ?? "Tidak diketahui").trim() || "Tidak diketahui";
    if (!areas.has(area)) areas.set(area, { area, total: 0, lancar: 0, invest: 0 });
    const bucket = areas.get(area);
    bucket.total++;
    const dpd = Number(String(row.dpd ?? "").replace(/,/g, ".").trim());
    if (Number.isFinite(dpd) && dpd === 0) bucket.lancar++;
    const date = excelDateParts(row.last_invest_date, XLSX);
    if (date && date.year === period.year && date.month === period.month) bucket.invest++;
  }

  const areaRows = [...areas.values()].sort((a, b) => a.area.localeCompare(b.area, "id-ID"));
  const totalMitra = jatim5.length;
  const totalLancar = areaRows.reduce((sum, row) => sum + row.lancar, 0);
  const totalInvest = areaRows.reduce((sum, row) => sum + row.invest, 0);
  const svg = buildSvg(areaRows, period, totalMitra, totalLancar, totalInvest);
  const image = await sharp(Buffer.from(svg), { density: 96 })
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
  return {
    image,
    period,
    totalMitra,
    totalLancar,
    totalInvest,
    areaCount: areaRows.length,
    sheetName
  };
}
