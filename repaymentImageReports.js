import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const FONT_DIR = path.join(MODULE_DIR, 'fonts');
const FONTCONFIG_PATH = path.join(FONT_DIR, 'fonts.conf');
const FONT_PATH = path.join(FONT_DIR, 'DejaVuSans.ttf');

// Self-initialize fontconfig before loading Sharp/librsvg. This makes the
// renderer safe even if the caller forgets to import the bootstrap first.
await import('./fontconfig-init.js');

// Confirm Fontconfig resolves the bundled font, rather than silently falling
// back to an unavailable system font. Never send a report with missing glyphs.
import { execFileSync } from 'node:child_process';
let FONT_RESOLVED_PATH = '';
try {
  FONT_RESOLVED_PATH = execFileSync('fc-match', ['-f', '%{file}', 'DejaVu Sans'], { encoding: 'utf8' }).trim();
} catch (error) {
  throw new Error(`Fontconfig tidak dapat memverifikasi DejaVu Sans: ${error.message}`);
}
if (!fs.existsSync(FONT_PATH) || path.resolve(FONT_RESOLVED_PATH) !== path.resolve(FONT_PATH)) {
  throw new Error(`Font laporan tidak siap. File=${FONT_PATH}; hasil Fontconfig=${FONT_RESOLVED_PATH || '(kosong)'}`);
}
const FONT_FAMILY = 'DejaVu Sans';
const { default: sharp } = await import('sharp');

const BUCKETS = [
  { key: 'current', label: 'CURRENT (DPD 0)', short: 'CURRENT', loanLabel: 'LOAN CURRENT', pctLabel: 'CURRENT (%)', target: 0.986 },
  { key: 'dpd1_30', label: 'DPD 1–30', short: 'DPD 1–30', loanLabel: 'LOAN DPD 1–30', pctLabel: 'DPD 1–30 (%)', target: 0.59 },
  { key: 'dpd31_60', label: 'DPD 31–60', short: 'DPD 31–60', loanLabel: 'LOAN DPD 31–60', pctLabel: 'DPD 31–60 (%)', target: 0.25 },
  { key: 'dpd61_90', label: 'DPD 61–90', short: 'DPD 61–90', loanLabel: 'LOAN DPD 61–90', pctLabel: 'DPD 61–90 (%)', target: 0.07 }
];

const AREAS = ['Banyuwangi','Banyuwangi 2','Bondowoso','Bondowoso 2','Jember','Jember 2','Lumajang','Probolinggo','Probolinggo 2','Situbondo'];
const STORE = process.env.VEBS_REPAYMENT_SNAPSHOT_PATH || '/data/vebs-repayment-snapshots.json';
// Bundled font is verified above; no Arial/system-font fallback is permitted.

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;' }[c]));
const norm = value => String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase('id-ID').replace(/\s+/g, ' ');
const num = value => Number(value || 0).toLocaleString('id-ID');
const pct = value => `${(Number(value || 0) * 100).toFixed(2).replace('.', ',')}%`;
const signedGap = value => value > 0 ? `+${num(value)}` : value < 0 ? `(${num(Math.abs(value))})` : '0';
const fitTextAttrs = (value, maxWidth, fontSize) => {
  const text = String(value ?? '');
  const estimatedWidth = [...text].reduce((sum, ch) => sum + (/[MW@#%]/.test(ch) ? 0.82 : /[il1.,' ]/.test(ch) ? 0.32 : 0.58) * fontSize, 0);
  return estimatedWidth > maxWidth ? ` textLength="${maxWidth}" lengthAdjust="spacingAndGlyphs"` : '';
};

function readStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : { version: 1, updatedAt: null, buckets: {} };
  } catch {
    return { version: 1, updatedAt: null, buckets: {} };
  }
}

function writeStore(data) {
  fs.mkdirSync(path.dirname(STORE), { recursive: true });
  const tmp = `${STORE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, STORE);
}

export function saveRepaymentBucketSnapshot(key, loans, cutoff, fileName) {
  if (!BUCKETS.some(item => item.key === key)) throw new Error(`Bucket tidak dikenal: ${key}`);
  const store = readStore();
  store.buckets ||= {};
  store.buckets[key] = {
    loans: (loans || []).map(item => ({
      loanId: item.loanId,
      dpdOld: item.dpdOld,
      paid: Boolean(item.paid),
      area: String(item.area || ''),
      point: String(item.point || ''),
      branch: String(item.branch || '')
    })),
    cutoff: cutoff || null,
    fileName: fileName || '',
    savedAt: new Date().toISOString()
  };
  store.updatedAt = new Date().toISOString();
  writeStore(store);
}

function displayDate(value) {
  if (!value) return '-';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).replace(/\s+00:00:00.*$/, '');
  return new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric' }).format(date).replace(/\./g, '').toUpperCase();
}

function summarize(loans, target) {
  const byPoint = new Map();
  const byArea = new Map();
  for (const loan of loans) {
    const area = String(loan.area || 'Area Tidak Diketahui').trim();
    const point = String(loan.branch || loan.point || 'Point Tidak Diketahui').trim();
    if (!byPoint.has(`${norm(area)}|${norm(point)}`)) byPoint.set(`${norm(area)}|${norm(point)}`, { area, point, total: 0, paid: 0 });
    if (!byArea.has(norm(area))) byArea.set(norm(area), { area, total: 0, paid: 0, points: new Set() });
    const p = byPoint.get(`${norm(area)}|${norm(point)}`);
    const a = byArea.get(norm(area));
    p.total++; a.total++; a.points.add(norm(point));
    if (loan.paid) { p.paid++; a.paid++; }
  }
  const points = [...byPoint.values()].map(item => ({
    ...item,
    rr: item.total ? item.paid / item.total : 0,
    gap: item.paid - Math.ceil(item.total * target)
  })).sort((a, b) => norm(a.area).localeCompare(norm(b.area), 'id') || norm(a.point).localeCompare(norm(b.point), 'id'));
  const areas = [...byArea.values()].map(item => ({
    ...item,
    pointCount: item.points.size,
    rr: item.total ? item.paid / item.total : 0,
    gap: item.paid - Math.ceil(item.total * target)
  })).sort((a, b) => {
    const ai = AREAS.findIndex(name => norm(name) === norm(a.area));
    const bi = AREAS.findIndex(name => norm(name) === norm(b.area));
    return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi) || norm(a.area).localeCompare(norm(b.area), 'id');
  });
  const total = loans.length;
  const paid = loans.reduce((sum, loan) => sum + (loan.paid ? 1 : 0), 0);
  return { points, areas, total, paid, rr: total ? paid / total : 0, gap: paid - Math.ceil(total * target) };
}

function svgHeader(title, bucket, cutoff, width, subtitle = 'REGIONAL JAWA TIMUR 5') {
  return `<rect width="${width}" height="100%" fill="#f2f6fb"/>` +
    `<rect x="18" y="14" width="${width - 36}" height="122" rx="22" fill="#12395f"/>` +
    `<text x="48" y="48" class="brand">VEBS  |  PORTFOLIO QUALITY</text>` +
    `<text x="48" y="91" class="mainTitle">${esc(title)}</text>` +
    `<text x="${width - 48}" y="83" text-anchor="end" class="date">JAWA TIMUR 5  •  ${esc(displayDate(cutoff))}</text>` +
    `<text x="48" y="119" class="subTitle">${esc(subtitle)}  •  ${esc(bucket.label)}  •  TARGET ${pct(bucket.target)}</text>`;
}

function renderRegional(bucket, cutoff, loans) {
  const data = summarize(loans, bucket.target);
  const width = 1800;
  const left = 24, top = 154, cardGap = 12, cardH = 100;
  const cardW = (width - 2 * left - 3 * cardGap) / 4;
  const kpis = [
    ['TARGET', pct(bucket.target), 'target KPI'],
    ['REALISASI / PAID', pct(data.rr), 'paid ≥ 1x'],
    ['TOTAL LOAN', `${num(data.total)} loan`, 'seluruh loan pada bucket'],
    ['PAID (LOAN)', `${num(data.paid)} loan`, 'memenuhi kriteria paid'],
    ['GAP', signedGap(data.gap), data.gap >= 0 ? 'surplus terhadap target' : 'loan belum mencapai target'],
    ['AREA', `${data.areas.length} area`, 'cakupan Regional Jatim 5'],
    ['POINT', `${data.points.length} point`, 'seluruh Point ditampilkan'],
    ['LOAN BELUM PAID', `${num(data.total - data.paid)} loan`, 'belum memenuhi kriteria paid']
  ];
  const cards = kpis.map((item, i) => {
    const row = Math.floor(i / 4), col = i % 4;
    const x = left + col * (cardW + cardGap), y = top + row * (cardH + 12);
    const accent = ['#1e65ad','#16835d','#1e65ad','#7c3aed','#16835d','#16835d','#e28b18','#d12d3d'][i];
    const valueColor = i === 4 ? (data.gap >= 0 ? '#16835d' : '#c73545') : '#15395d';
    return `<rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="13" fill="#ffffff" stroke="#d5e0eb" stroke-width="2"/>`+
      `<rect x="${x}" y="${y}" width="7" height="${cardH}" rx="4" fill="${accent}"/>`+
      `<text x="${x + 20}" y="${y + 27}" class="kpiLabel">${esc(item[0])}</text>`+
      `<text x="${x + 20}" y="${y + 65}" class="kpiValue" fill="${valueColor}">${esc(item[1])}</text>`+
      `<text x="${x + 20}" y="${y + 87}" class="kpiNote">${esc(item[2])}</text>`;
  }).join('');

  const contentY = top + 2 * (cardH + 12) + 38;
  const tableX = 24, tableW = 1220, recapX = 1260, recapW = 516;
  const panelGap = 14, panelW = (tableW - panelGap) / 2;
  const rowH = 34, headerH = 46, split = Math.ceil(data.points.length / 2);
  const rowsPerPanel = Math.max(split, data.points.length - split);
  const tableHeight = headerH + rowsPerPanel * rowH + 14;

  function pointPanel(items, x, panelTitle) {
    const inner = panelW - 22;
    // Column positions are calculated inside EACH half-width panel. The old
    // renderer used offsets from the full 1,220px table, causing text overlap.
    const col = {
      area: x + 18,
      point: x + 132,
      total: x + 365,
      paid: x + 435,
      rr: x + 505,
      gap: x + panelW - 18
    };
    let out = `<rect x="${x}" y="${contentY}" width="${panelW}" height="${tableHeight}" rx="12" fill="#ffffff" stroke="#dce5ee" stroke-width="1.5"/>`+
      `<rect x="${x + 7}" y="${contentY + 7}" width="${inner}" height="${headerH - 7}" rx="7" fill="#12395f"/>`+
      `<text x="${x + 14}" y="${contentY - 8}" class="sectionTitle">${esc(panelTitle)}</text>`+
      `<text x="${col.area}" y="${contentY + 34}" class="tableHead">AREA</text>`+
      `<text x="${col.point}" y="${contentY + 34}" class="tableHead">POINT</text>`+
      `<text x="${col.total}" y="${contentY + 34}" text-anchor="end" class="tableHead">TOTAL</text>`+
      `<text x="${col.paid}" y="${contentY + 34}" text-anchor="end" class="tableHead">PAID</text>`+
      `<text x="${col.rr}" y="${contentY + 34}" text-anchor="end" class="tableHead">RR</text>`+
      `<text x="${col.gap}" y="${contentY + 34}" text-anchor="end" class="tableHead">GAP</text>`;
    items.forEach((item, index) => {
      const y = contentY + headerH + index * rowH;
      const areaColor = ['#2876d4','#10a7aa','#15945f','#88ae1f','#ed8b12','#e34d62','#8b4ce3','#d33b35','#1597a5','#6e62c6'][Math.max(0, AREAS.findIndex(name => norm(name) === norm(item.area))) % 10];
      const gapColor = item.gap >= 0 ? '#16835d' : '#c73545';
      out += `<rect x="${x + 7}" y="${y}" width="${inner}" height="${rowH - 1}" rx="4" fill="${index % 2 ? '#f3f7fb' : '#ffffff'}"/>`+
        `<rect x="${x + 9}" y="${y + 6}" width="4" height="${rowH - 13}" rx="2" fill="${areaColor}"/>`+
        `<text x="${col.area}" y="${y + 23}" class="tableArea" fill="${areaColor}"${fitTextAttrs(item.area, 100, 13)}>${esc(item.area)}</text>`+
        `<text x="${col.point}" y="${y + 23}" class="tablePoint"${fitTextAttrs(item.point, 135, 15)}>${esc(item.point)}</text>`+
        `<text x="${col.total}" y="${y + 23}" text-anchor="end" class="tableNum">${num(item.total)}</text>`+
        `<text x="${col.paid}" y="${y + 23}" text-anchor="end" class="tableNum">${num(item.paid)}</text>`+
        `<text x="${col.rr}" y="${y + 23}" text-anchor="end" class="tablePct">${pct(item.rr)}</text>`+
        `<text x="${col.gap}" y="${y + 23}" text-anchor="end" class="tableGap" fill="${gapColor}">${signedGap(item.gap)}</text>`;
    });
    return out;
  }

  const first = data.points.slice(0, split), second = data.points.slice(split);
  let tables = pointPanel(first, tableX, `DETAIL POINT 1 • TARGET ${pct(bucket.target)}`);
  tables += pointPanel(second, tableX + panelW + panelGap, `DETAIL POINT 2 • TARGET ${pct(bucket.target)}`);

  const recapRowH = 65;
  const recapHeight = 58 + data.areas.length * recapRowH + 12;
  let recap = `<rect x="${recapX}" y="${contentY}" width="${recapW}" height="${recapHeight}" rx="12" fill="#ffffff" stroke="#dce5ee" stroke-width="1.5"/>`+
    `<text x="${recapX + 18}" y="${contentY + 29}" class="sectionTitle">REKAP PER AREA</text>`;
  data.areas.forEach((area, i) => {
    const y = contentY + 48 + i * recapRowH;
    const color = area.gap >= 0 ? '#15945f' : '#d12d3d';
    const barW = Math.max(6, Math.min(recapW - 44, (recapW - 44) * area.rr / Math.max(bucket.target, 0.01)));
    recap += `<text x="${recapX + 18}" y="${y + 19}" class="areaName">${esc(area.area)}</text>`+
      `<text x="${recapX + recapW - 18}" y="${y + 19}" text-anchor="end" class="areaPct" fill="${color}">${pct(area.rr)}</text>`+
      `<rect x="${recapX + 18}" y="${y + 27}" width="${recapW - 36}" height="8" rx="4" fill="#e8eef5"/>`+
      `<rect x="${recapX + 18}" y="${y + 27}" width="${Math.min(recapW - 36, barW)}" height="8" rx="4" fill="${color}"/>`+
      `<text x="${recapX + 18}" y="${y + 53}" class="areaMeta">Paid ${num(area.paid)} / ${num(area.total)} loan  •  Gap ${signedGap(area.gap)}</text>`;
  });
  const totalY = contentY + Math.max(tableHeight, recapHeight) + 16;
  const totalBar = `<rect x="${recapX}" y="${totalY}" width="${recapW}" height="104" rx="14" fill="#12395f"/>`+
    `<text x="${recapX + 20}" y="${totalY + 35}" class="totalTitle">TOTAL JAWA TIMUR 5</text>`+
    `<text x="${recapX + 20}" y="${totalY + 76}" class="totalText"${fitTextAttrs(`${num(data.paid)} Paid / ${num(data.total)} Loan  •  ${pct(data.rr)}  •  Gap ${signedGap(data.gap)}`, 465, 20)}>${num(data.paid)} Paid / ${num(data.total)} Loan  •  ${pct(data.rr)}  •  Gap ${signedGap(data.gap)}</text>`;
  const height = Math.max(totalY + 128, contentY + tableHeight + 40) + 32;
  const footer = `<text x="${width - 28}" y="${height - 16}" text-anchor="end" class="footer">Sumber: Snapshot VEBS • Cutoff ${esc(displayDate(cutoff))} • Paid = payment min. 1x</text>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${svgHeader(`PORTFOLIO QUALITY — ${bucket.label}`, bucket, cutoff, width)}${cards}${tables}${recap}${totalBar}${footer}${styles()}</svg>`;
  return Buffer.from(svg);
}

function renderArea(bucket, cutoff, areaName, loans) {
  const data = summarize(loans, bucket.target);
  const width = 1800, left = 30, headerY = 164, cardGap = 12;
  const cardW = (width - 2 * left - 4 * cardGap) / 5, cardH = 126;
  const cardsData = [
    ['JUMLAH POINT', `${data.points.length}`, 'Point dalam Area'],
    ['TOTAL LOAN', num(data.total), 'seluruh loan pada bucket'],
    [bucket.loanLabel, num(data.paid), 'loan memenuhi kriteria paid'],
    [bucket.pctLabel, pct(data.rr), `Target ${pct(bucket.target)}`],
    ['GAP LOAN', num(Math.max(0, -data.gap)), data.gap >= 0 ? `Surplus ${num(data.gap)} loan` : 'loan menuju target']
  ];
  const cards = cardsData.map((item, i) => {
    const x = left + i * (cardW + cardGap), y = headerY;
    const valueColor = i === 3 ? (data.rr >= bucket.target ? '#16835d' : '#c73545') : '#15395d';
    return `<rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="15" fill="#ffffff" stroke="#d5e0eb" stroke-width="2"/>`+
      `<text x="${x + 20}" y="${y + 34}" class="kpiLabel">${esc(item[0])}</text>`+
      `<text x="${x + 20}" y="${y + 83}" class="areaKpiValue" fill="${valueColor}">${esc(item[1])}</text>`+
      `<text x="${x + 20}" y="${y + 110}" class="kpiNote">${esc(item[2])}</text>`;
  }).join('');

  const tableY = headerY + cardH + 34;
  const rowH = 58, headerH = 54, tableH = headerH + data.points.length * rowH + 18;
  const tableX = 30, tableW = width - 60;
  const col = { no: tableX + 36, point: tableX + 118, total: tableX + 920, paid: tableX + 1190, rr: tableX + 1450, gap: tableX + tableW - 34 };
  let table = `<rect x="${tableX}" y="${tableY}" width="${tableW}" height="${tableH}" rx="15" fill="#ffffff" stroke="#dce5ee" stroke-width="2"/>`+
    `<rect x="${tableX + 10}" y="${tableY + 10}" width="${tableW - 20}" height="${headerH - 8}" rx="9" fill="#dceaf7"/>`+
    `<text x="${col.no}" y="${tableY + 39}" class="areaHead">NO</text>`+
    `<text x="${col.point}" y="${tableY + 39}" class="areaHead">NAMA POINT</text>`+
    `<text x="${col.total}" y="${tableY + 39}" text-anchor="end" class="areaHead">TOTAL LOAN</text>`+
    `<text x="${col.paid}" y="${tableY + 39}" text-anchor="end" class="areaHead">${esc(bucket.loanLabel)}</text>`+
    `<text x="${col.rr}" y="${tableY + 39}" text-anchor="end" class="areaHead">${esc(bucket.pctLabel)}</text>`+
    `<text x="${col.gap}" y="${tableY + 39}" text-anchor="end" class="areaHead">GAP LOAN</text>`;
  data.points.forEach((item, i) => {
    const y = tableY + headerH + i * rowH;
    const gapColor = item.gap >= 0 ? '#16835d' : '#c73545';
    table += `<rect x="${tableX + 10}" y="${y}" width="${tableW - 20}" height="${rowH - 4}" rx="8" fill="${i % 2 ? '#f3f7fb' : '#ffffff'}" stroke="#e0e7ef" stroke-width="1"/>`+
      `<text x="${col.no}" y="${y + 37}" class="areaCell">${i + 1}</text>`+
      `<text x="${col.point}" y="${y + 37}" class="areaPoint">${esc(item.point)}</text>`+
      `<text x="${col.total}" y="${y + 37}" text-anchor="end" class="areaCell">${num(item.total)}</text>`+
      `<text x="${col.paid}" y="${y + 37}" text-anchor="end" class="areaCell">${num(item.paid)}</text>`+
      `<text x="${col.rr}" y="${y + 37}" text-anchor="end" class="areaPct" fill="${item.rr >= bucket.target ? '#16835d' : '#c73545'}">${pct(item.rr)}</text>`+
      `<text x="${col.gap}" y="${y + 37}" text-anchor="end" class="areaGap" fill="${gapColor}">${num(Math.abs(item.gap))}</text>`;
  });
  const totalY = tableY + tableH + 22;
  const totalH = 112;
  const total = `<rect x="${tableX}" y="${totalY}" width="${tableW}" height="${totalH}" rx="16" fill="#12395f"/>`+
    `<text x="${tableX + 28}" y="${totalY + 39}" class="totalTitle">TOTAL AREA ${esc(areaName.toUpperCase())}</text>`+
    `<text x="${tableX + 28}" y="${totalY + 82}" class="totalText">${data.points.length} Point   |   Total Loan ${num(data.total)}   |   ${esc(bucket.loanLabel)} ${num(data.paid)}   |   ${esc(bucket.pctLabel)} ${pct(data.rr)}   |   Gap ${num(Math.max(0, -data.gap))}</text>`;
  const height = totalY + totalH + 42;
  const footer = `<text x="${width - 30}" y="${height - 12}" text-anchor="end" class="footer">Sumber: Snapshot VEBS • Cutoff ${esc(displayDate(cutoff))} • Paid = payment min. 1x</text>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${svgHeader(`${bucket.label} — AREA ${areaName.toUpperCase()}`, bucket, cutoff, width, `AREA ${areaName.toUpperCase()}`)}${cards}${table}${total}${footer}${styles()}</svg>`;
  return Buffer.from(svg);
}

function styles() {
  return `<style>
    text{font-family:${FONT_FAMILY},sans-serif}
    .brand{font-size:27px;font-weight:700;fill:#b9d8f3;letter-spacing:.8px}
    .mainTitle{font-size:43px;font-weight:800;fill:#ffffff}
    .date{font-size:24px;font-weight:700;fill:#d8e8f6}
    .subTitle{font-size:20px;font-weight:600;fill:#d8e8f6}
    .kpiLabel{font-size:21px;font-weight:800;fill:#667789;letter-spacing:.3px}
    .kpiValue{font-size:39px;font-weight:800}
    .areaKpiValue{font-size:44px;font-weight:800}
    .kpiNote{font-size:16px;font-weight:500;fill:#7a8998}
    .sectionTitle{font-size:23px;font-weight:800;fill:#12395f}
    .tableHead{font-size:15px;font-weight:800;fill:#e9f2fa}
    .tableArea{font-size:13px;font-weight:700}
    .tablePoint{font-size:15px;font-weight:700;fill:#1d344b}
    .tableNum{font-size:16px;font-weight:600;fill:#1d344b}
    .tablePct{font-size:16px;font-weight:800;fill:#16835d}
    .tableGap{font-size:16px;font-weight:800}
    .areaName{font-size:22px;font-weight:800;fill:#1c3045}
    .areaPct{font-size:23px;font-weight:800}
    .areaMeta{font-size:16px;font-weight:500;fill:#52677c}
    .totalTitle{font-size:25px;font-weight:800;fill:#b9d8f3}
    .totalText{font-size:20px;font-weight:700;fill:#ffffff}
    .footer{font-size:14px;font-weight:500;fill:#728092}
    .areaHead{font-size:20px;font-weight:800;fill:#12395f}
    .areaCell{font-size:23px;font-weight:600;fill:#20364d}
    .areaPoint{font-size:24px;font-weight:800;fill:#1d344b}
    .areaPct{font-size:21px;font-weight:800}
    .areaGap{font-size:23px;font-weight:800}
  </style>`;
}

export async function createRepaymentImages(scopeArea = null) {
  const store = readStore();
  const snapshots = BUCKETS.map(bucket => ({ bucket, saved: store.buckets?.[bucket.key] }));
  for (const { bucket, saved } of snapshots) {
    if (!saved?.loans?.length) throw new Error(`Data ${bucket.label} belum tersedia. Upload snapshot bucket tersebut terlebih dahulu.`);
  }
  const cutoffs = [...new Set(snapshots.map(({ saved }) => saved.cutoff || ''))];
  if (cutoffs.length > 1) throw new Error('Cutoff Current dan DPD belum seragam. Upload snapshot dengan periode yang sama sebelum meminta laporan gambar.');

  console.log(`[RR IMAGE] Verified font: ${FONT_RESOLVED_PATH}; output density=96; canvas width=1800px.`);

  const results = [];
  for (const { bucket, saved } of snapshots) {
    let loans = saved.loans;
    if (scopeArea) {
      loans = loans.filter(item => norm(item.area) === norm(scopeArea));
      if (!loans.length) throw new Error(`Data Area ${scopeArea} tidak ditemukan pada snapshot ${bucket.label}.`);
    }
    const cutoff = saved.cutoff || null;
    const svg = scopeArea
      ? renderArea(bucket, cutoff, scopeArea, loans)
      : renderRegional(bucket, cutoff, loans);
    const buffer = await sharp(svg, { density: 96, limitInputPixels: false }).png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
    results.push({
      bucket: bucket.key,
      buffer,
      caption: `PORTFOLIO QUALITY ${scopeArea ? `AREA ${scopeArea}` : 'REGIONAL JAWA TIMUR 5'} — ${bucket.label}\nCutoff: ${displayDate(cutoff)} | Target: ${pct(bucket.target)}`
    });
  }
  return results;
}

export const repaymentAreaAliases = new Map([
  ['banyuwangi','Banyuwangi'],['banyuwangi2','Banyuwangi 2'],['bondowoso','Bondowoso'],['bondowoso2','Bondowoso 2'],['jember','Jember'],['jember2','Jember 2'],['lumajang','Lumajang'],['probolinggo','Probolinggo'],['probolinggo2','Probolinggo 2'],['situbondo','Situbondo']
]);
