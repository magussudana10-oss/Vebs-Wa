import sharp from "sharp";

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
  const width = 1500;
  const rowHeight = 66;
  const headerHeight = 104;
  const footerHeight = 90;
  const tableTop = 230;
  const tableHeight = rowHeight * (rows.length + 2);
  const height = tableTop + tableHeight + footerHeight;
  const columns = [
    { x: 72, w: 420, title: "AREA", align: "start" },
    { x: 492, w: 280, title: "TOTAL MITRA", align: "middle" },
    { x: 772, w: 300, title: "MITRA LANCAR (DPD 0)", align: "middle" },
    { x: 1072, w: 356, title: `SUDAH INVEST (${formatMonth(period.month).toUpperCase()} ${period.year})`, align: "middle" }
  ];
  const headerCells = columns.map(col => `<text x="${col.align === "start" ? col.x + 22 : col.x + col.w / 2}" y="${tableTop + 41}" text-anchor="${col.align === "start" ? "start" : "middle"}" class="th">${escapeXml(col.title)}</text>`).join("");
  const bodyRows = rows.map((row, index) => {
    const y = tableTop + rowHeight * (index + 1);
    const fill = index % 2 === 0 ? "#F7F9FC" : "#FFFFFF";
    return `<rect x="72" y="${y}" width="1356" height="${rowHeight}" fill="${fill}"/>` +
      `<text x="94" y="${y + 42}" class="td area">${escapeXml(row.area)}</text>` +
      `<text x="632" y="${y + 42}" text-anchor="middle" class="td">${formatNumber(row.total)}</text>` +
      `<text x="922" y="${y + 42}" text-anchor="middle" class="td">${formatNumber(row.lancar)}</text>` +
      `<text x="1250" y="${y + 42}" text-anchor="middle" class="td">${formatNumber(row.invest)}</text>`;
  }).join("");
  const totalY = tableTop + rowHeight * (rows.length + 1);
  const totalRow = `<rect x="72" y="${totalY}" width="1356" height="${rowHeight}" fill="#E8EFF7"/>` +
    `<text x="94" y="${totalY + 42}" class="total">TOTAL JAWA TIMUR 5</text>` +
    `<text x="632" y="${totalY + 42}" text-anchor="middle" class="total">${formatNumber(totalMitra)}</text>` +
    `<text x="922" y="${totalY + 42}" text-anchor="middle" class="total">${formatNumber(totalLancar)}</text>` +
    `<text x="1250" y="${totalY + 42}" text-anchor="middle" class="total">${formatNumber(totalInvest)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="100%" height="100%" fill="#FFFFFF"/>
    <text x="72" y="76" class="title">MONITORING MITRA JAWA TIMUR 5</text>
    <text x="72" y="124" class="subtitle">Cut-off investasi: 1–${new Date(Date.UTC(period.year, period.month, 0)).getUTCDate()} ${formatMonth(period.month)} ${period.year}</text>
    <text x="72" y="166" class="note">Mitra Lancar = DPD 0  |  Sudah Invest = last_invest_date pada bulan laporan</text>
    <rect x="72" y="${tableTop}" width="1356" height="${rowHeight}" rx="8" fill="#17365D"/>
    ${headerCells}${bodyRows}${totalRow}
    <rect x="72" y="${tableTop}" width="1356" height="${tableHeight}" fill="none" stroke="#D7DEE8" stroke-width="2" rx="8"/>
    <text x="72" y="${height - 48}" class="footer">Total area: ${rows.length}  •  Total mitra: ${formatNumber(totalMitra)}  •  Sumber: file Excel yang dikirim</text>
    <style>
      .title{font:700 34px Arial,sans-serif;fill:#172B4D}.subtitle{font:600 22px Arial,sans-serif;fill:#344563}.note{font:16px Arial,sans-serif;fill:#5E6C84}
      .th{font:700 16px Arial,sans-serif;fill:#FFFFFF}.td{font:20px Arial,sans-serif;fill:#243B53}.area{font-weight:600}.total{font:700 20px Arial,sans-serif;fill:#17365D}.footer{font:14px Arial,sans-serif;fill:#6B778C}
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
  const image = await sharp(Buffer.from(svg)).png().toBuffer();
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
