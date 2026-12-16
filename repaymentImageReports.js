import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const FONT_DIR = path.join(MODULE_DIR, 'fonts');
const FONTCONFIG_PATH = path.join(FONT_DIR, 'fonts.conf');
const FONT_PATH = path.join(FONT_DIR, 'DejaVuSans.ttf');

// Configure Fontconfig before Sharp/librsvg is loaded. The bundled font makes
// rendering independent from whichever fonts happen to be installed on Railway.
if (fs.existsSync(FONTCONFIG_PATH)) {
  process.env.FONTCONFIG_FILE = FONTCONFIG_PATH;
  process.env.FONTCONFIG_PATH = FONT_DIR;
}
const { default: sharp } = await import('sharp');

const BUCKETS = [
  { key: 'current', label: 'CURRENT (DPD 0)', short: 'CURRENT', loanLabel: 'LOAN CURRENT', pctLabel: 'CURRENT (%)', target: 0.986 },
  { key: 'dpd1_30', label: 'DPD 1–30', short: 'DPD 1–30', loanLabel: 'LOAN DPD 1–30', pctLabel: 'DPD 1–30 (%)', target: 0.59 },
  { key: 'dpd31_60', label: 'DPD 31–60', short: 'DPD 31–60', loanLabel: 'LOAN DPD 31–60', pctLabel: 'DPD 31–60 (%)', target: 0.25 },
  { key: 'dpd61_90', label: 'DPD 61–90', short: 'DPD 61–90', loanLabel: 'LOAN DPD 61–90', pctLabel: 'DPD 61–90 (%)', target: 0.07 }
];

const AREAS = ['Banyuwangi','Banyuwangi 2','Bondowoso','Bondowoso 2','Jember','Jember 2','Lumajang','Probolinggo','Probolinggo 2','Situbondo'];
const STORE = process.env.VEBS_REPAYMENT_SNAPSHOT_PATH || '/data/vebs-repayment-snapshots.json';
const FONT_FAMILY = fs.existsSync(FONT_PATH) ? 'DejaVu Sans' : 'Arial, sans-serif';
let fontWarningLogged = false;

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;' }[c]));
const norm = value => String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase('id-ID').replace(/\s+/g, ' ');
const num = value => Number(value || 0).toLocaleString('id-ID');
const pct = value => `${(Number(value || 0) * 100).toFixed(2).replace('.', ',')}%`;
const signedGap = value => value > 0 ? `+${num(value)}` : value < 0 ? `(${num(Math.abs(value))})` : '0';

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
    `<rect x="28" y="24" width="${width - 56}" height="172" rx="28" fill="#12395f"/>` +
    `<text x="72" y="78" class="brand">VEBS  |  PORTFOLIO QUALITY</text>` +
    `<text x="72" y="145" class="mainTitle">${esc(title)}</text>` +
    `<text x="${width - 72}" y="132" text-anchor="end" class="date">JAWA TIMUR 5  •  ${esc(displayDate(cutoff))}</text>` +
    `<text x="72" y="180" class="subTitle">${esc(subtitle)}  •  ${esc(bucket.label)}  •  TARGET ${pct(bucket.target)}</text>`;
}

function renderRegional(bucket, cutoff, loans) {
  const data = summarize(loans, bucket.target);
  const width = 3000;
  const left = 40, top = 226;
  const cardGap = 18, cardW = (width - 2 * left - 4 * cardGap) / 5;
  const cardH = 124;
  const kpis = [
    ['TARGET', pct(bucket.target), 'target KPI'],
    ['REALISASI / PAID', pct(data.rr), 'paid ≥ 1x, sesuai bucket'],
    ['TOTAL LOAN', `${num(data.total)} loan`, 'seluruh loan pada bucket'],
    ['PAID (LOAN)', `${num(data.paid)} loan`, 'loan memenuhi kriteria paid'],
    ['GAP', signedGap(data.gap), data.gap >= 0 ? 'surplus terhadap target' : 'loan belum mencapai target'],
    ['AREA', `${data.areas.length} area`, 'cakupan Regional Jatim 5'],
    ['POINT', `${data.points.length} point`, 'seluruh Point ditampilkan'],
    ['LOAN BELUM PAID', `${num(data.total - data.paid)} loan`, 'belum memenuhi kriteria paid']
  ];
  const cards = kpis.map((item, i) => {
    const row = Math.floor(i / 4), col = i % 4;
    const w = (width - 2 * left - 3 * cardGap) / 4;
    const x = left + col * (w + cardGap), y = top + row * (cardH + 18);
    const accent = ['#1e65ad','#16835d','#1e65ad','#7c3aed','#16835d','#16835d','#e28b18','#d12d3d'][i];
    const valueColor = i === 4 ? (data.gap >= 0 ? '#16835d' : '#c73545') : '#15395d';
    return `<rect x="${x}" y="${y}" width="${w}" height="${cardH}" rx="18" fill="#ffffff" stroke="#d5e0eb" stroke-width="2"/>`+
      `<rect x="${x}" y="${y}" width="10" height="${cardH}" rx="5" fill="${accent}"/>`+
      `<text x="${x + 28}" y="${y + 38}" class="kpiLabel">${esc(item[0])}</text>`+
      `<text x="${x + 28}" y="${y + 83}" class="kpiValue" fill="${valueColor}">${esc(item[1])}</text>`+
      `<text x="${x + 28}" y="${y + 108}" class="kpiNote">${esc(item[2])}</text>`;
  }).join('');

  const contentY = top + 2 * (cardH + 18) + 20;
  const contentBottom = contentY + 1040;
  const tableX = 40, tableW = 1940, recapX = 2000, recapW = 960;
  const panelGap = 24, panelW = (tableW - panelGap) / 2;
  const rowH = 39, headerH = 54, rowsPerPanel = Math.ceil(data.points.length / 2);
  const tableHeight = headerH + rowsPerPanel * rowH + 26;

  function pointPanel(items, x, panelTitle) {
    const cols = [
      { label: 'AREA', x: x + 20, anchor: 'start' },
      { label: 'POINT', x: x + 165, anchor: 'start' },
      { label: 'TOTAL', x: x + 510, anchor: 'end' },
      { label: 'PAID', x: x + 625, anchor: 'end' },
      { label: 'REALISASI', x: x + 735, anchor: 'end' },
      { label: 'TARGET', x: x + 840, anchor: 'end' },
      { label: 'GAP', x: x + panelW - 20, anchor: 'end' }
    ];
    let out = `<rect x="${x}" y="${contentY}" width="${panelW}" height="${tableHeight}" rx="18" fill="#ffffff" stroke="#dce5ee" stroke-width="2"/>`+
      `<rect x="${x + 10}" y="${contentY + 10}" width="${panelW - 20}" height="${headerH - 8}" rx="10" fill="#12395f"/>`+
      `<text x="${x + 18}" y="${contentY - 8}" class="sectionTitle">${esc(panelTitle)}</text>`;
    for (const col of cols) out += `<text x="${col.x}" y="${contentY + 40}" text-anchor="${col.anchor}" class="tableHead">${col.label}</text>`;
    items.forEach((item, index) => {
      const y = contentY + headerH + index * rowH;
      const areaColor = ['#2876d4','#10a7aa','#15945f','#88ae1f','#ed8b12','#e34d62','#8b4ce3','#d33b35','#1597a5','#6e62c6'][Math.max(0, AREAS.findIndex(name => norm(name) === norm(item.area))) % 10];
      const gapColor = item.gap >= 0 ? '#16835d' : '#c73545';
      out += `<rect x="${x + 10}" y="${y}" width="${panelW - 20}" height="${rowH - 2}" rx="5" fill="${index % 2 ? '#f3f7fb' : '#ffffff'}"/>`+
        `<rect x="${x + 12}" y="${y + 7}" width="7" height="${rowH - 16}" rx="3" fill="${areaColor}"/>`+
        `<text x="${x + 28}" y="${y + 26}" class="tableArea" fill="${areaColor}">${esc(item.area)}</text>`+
        `<text x="${x + 165}" y="${y + 26}" class="tablePoint">${esc(item.point)}</text>`+
        `<text x="${x + 510}" y="${y + 26}" text-anchor="end" class="tableNum">${num(item.total)}</text>`+
        `<text x="${x + 625}" y="${y + 26}" text-anchor="end" class="tableNum">${num(item.paid)}</text>`+
        `<text x="${x + 735}" y="${y + 26}" text-anchor="end" class="tablePct">${pct(item.rr)}</text>`+
        `<text x="${x + 840}" y="${y + 26}" text-anchor="end" class="tableNum">${pct(bucket.target)}</text>`+
        `<text x="${x + panelW - 20}" y="${y + 26}" text-anchor="end" class="tableGap" fill="${gapColor}">${signedGap(item.gap)}</text>`;
    });
    return out;
  }

  const split = Math.ceil(data.points.length / 2);
  const first = data.points.slice(0, split), second = data.points.slice(split);
  let tables = pointPanel(first, tableX, `DETAIL PER POINT • ${data.points.length} POINT`);
  tables += pointPanel(second, tableX + panelW + panelGap, 'DETAIL PER POINT • LANJUTAN');

  const recapTitleY = contentY - 8;
  const recapRowH = 85;
  let recap = `<text x="${recapX + 16}" y="${recapTitleY}" class="sectionTitle">REKAP PER AREA</text>`+
    `<rect x="${recapX}" y="${contentY}" width="${recapW}" height="${Math.max(tableHeight, 150 + data.areas.length * recapRowH)}" rx="18" fill="#ffffff" stroke="#dce5ee" stroke-width="2"/>`;
  data.areas.forEach((area, i) => {
    const y = contentY + 18 + i * recapRowH;
    const color = area.gap >= 0 ? '#15945f' : '#d12d3d';
    const barW = Math.max(8, Math.min(recapW - 70, (recapW - 70) * area.rr / Math.max(bucket.target, 0.01)));
    recap += `<text x="${recapX + 28}" y="${y + 25}" class="areaName">${esc(area.area)}</text>`+
      `<text x="${recapX + recapW - 28}" y="${y + 25}" text-anchor="end" class="areaPct" fill="${color}">${pct(area.rr)}</text>`+
      `<rect x="${recapX + 28}" y="${y + 38}" width="${recapW - 56}" height="13" rx="6" fill="#e8eef5"/>`+
      `<rect x="${recapX + 28}" y="${y + 38}" width="${Math.min(recapW - 56, barW)}" height="13" rx="6" fill="${color}"/>`+
      `<text x="${recapX + 28}" y="${y + 72}" class="areaMeta">Paid ${num(area.paid)} / Total ${num(area.total)} loan  •  Gap ${signedGap(area.gap)}  •  ${area.pointCount} Point</text>`;
  });
  const totalY = contentY + Math.max(tableHeight, 150 + data.areas.length * recapRowH) + 20;
  const height = Math.max(contentBottom, totalY + 150) + 40;
  const totalBar = `<rect x="${recapX}" y="${totalY}" width="${recapW}" height="122" rx="18" fill="#12395f"/>`+
    `<text x="${recapX + 28}" y="${totalY + 40}" class="totalTitle">TOTAL JAWA TIMUR 5</text>`+
    `<text x="${recapX + 28}" y="${totalY + 82}" class="totalText">${num(data.paid)} Paid / ${num(data.total)} Loan   •   ${pct(data.rr)}   •   Gap ${signedGap(data.gap)}</text>`;
  const footer = `<text x="${width - 48}" y="${height - 22}" text-anchor="end" class="footer">Sumber: Snapshot VEBS • Cutoff ${esc(displayDate(cutoff))} • Paid = payment min. 1x • Restruktur dikecualikan saat snapshot dibuat</text>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${svgHeader(`PORTFOLIO QUALITY — ${bucket.label}`, bucket, cutoff, width)}${cards}${tables}${recap}${totalBar}${footer}${styles()}</svg>`;
  return Buffer.from(svg);
}

function renderArea(bucket, cutoff, areaName, loans) {
  const data = summarize(loans, bucket.target);
  const width = 2200, left = 42, headerY = 224, cardGap = 18;
  const cardW = (width - 2 * left - 4 * cardGap) / 5, cardH = 158;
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
    return `<rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="20" fill="#ffffff" stroke="#d5e0eb" stroke-width="2"/>`+
      `<text x="${x + 28}" y="${y + 43}" class="kpiLabel">${esc(item[0])}</text>`+
      `<text x="${x + 28}" y="${y + 108}" class="areaKpiValue" fill="${valueColor}">${esc(item[1])}</text>`+
      `<text x="${x + 28}" y="${y + 139}" class="kpiNote">${esc(item[2])}</text>`;
  }).join('');

  const tableY = headerY + cardH + 48;
  const rowH = 76, headerH = 68, tableH = headerH + data.points.length * rowH + 26;
  const tableX = 42, tableW = width - 84;
  const col = { no: tableX + 40, point: tableX + 115, total: tableX + 900, paid: tableX + 1240, rr: tableX + 1580, gap: tableX + tableW - 45 };
  let table = `<rect x="${tableX}" y="${tableY}" width="${tableW}" height="${tableH}" rx="18" fill="#ffffff" stroke="#dce5ee" stroke-width="2"/>`+
    `<rect x="${tableX + 12}" y="${tableY + 12}" width="${tableW - 24}" height="${headerH - 10}" rx="12" fill="#dceaf7"/>`+
    `<text x="${col.no}" y="${tableY + 54}" class="areaHead">NO</text>`+
    `<text x="${col.point}" y="${tableY + 54}" class="areaHead">NAMA POINT</text>`+
    `<text x="${col.total}" y="${tableY + 54}" text-anchor="end" class="areaHead">TOTAL LOAN</text>`+
    `<text x="${col.paid}" y="${tableY + 54}" text-anchor="end" class="areaHead">${esc(bucket.loanLabel)}</text>`+
    `<text x="${col.rr}" y="${tableY + 54}" text-anchor="end" class="areaHead">${esc(bucket.pctLabel)}</text>`+
    `<text x="${col.gap}" y="${tableY + 54}" text-anchor="end" class="areaHead">GAP LOAN</text>`;
  data.points.forEach((item, i) => {
    const y = tableY + headerH + i * rowH;
    const gapColor = item.gap >= 0 ? '#16835d' : '#c73545';
    table += `<rect x="${tableX + 12}" y="${y}" width="${tableW - 24}" height="${rowH - 6}" rx="10" fill="${i % 2 ? '#f3f7fb' : '#ffffff'}" stroke="#e0e7ef" stroke-width="1"/>`+
      `<text x="${col.no}" y="${y + 48}" class="areaCell">${i + 1}</text>`+
      `<text x="${col.point}" y="${y + 48}" class="areaPoint">${esc(item.point)}</text>`+
      `<text x="${col.total}" y="${y + 48}" text-anchor="end" class="areaCell">${num(item.total)}</text>`+
      `<text x="${col.paid}" y="${y + 48}" text-anchor="end" class="areaCell">${num(item.paid)}</text>`+
      `<text x="${col.rr}" y="${y + 48}" text-anchor="end" class="areaPct" fill="${item.rr >= bucket.target ? '#16835d' : '#c73545'}">${pct(item.rr)}</text>`+
      `<text x="${col.gap}" y="${y + 48}" text-anchor="end" class="areaGap" fill="${gapColor}">${num(Math.abs(item.gap))}</text>`;
  });
  const totalY = tableY + tableH + 32;
  const totalH = 140;
  const total = `<rect x="${tableX}" y="${totalY}" width="${tableW}" height="${totalH}" rx="22" fill="#12395f"/>`+
    `<text x="${tableX + 36}" y="${totalY + 52}" class="totalTitle">TOTAL AREA ${esc(areaName.toUpperCase())}</text>`+
    `<text x="${tableX + 36}" y="${totalY + 105}" class="totalText">${data.points.length} Point   |   Total Loan ${num(data.total)}   |   ${esc(bucket.loanLabel)} ${num(data.paid)}   |   ${esc(bucket.pctLabel)} ${pct(data.rr)}   |   Gap ${num(Math.max(0, -data.gap))}</text>`;
  const height = totalY + totalH + 58;
  const footer = `<text x="${width - 48}" y="${height - 18}" text-anchor="end" class="footer">Sumber: Snapshot VEBS • Cutoff ${esc(displayDate(cutoff))} • Paid = payment min. 1x • Restruktur dikecualikan saat snapshot dibuat</text>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${svgHeader(`${bucket.label} — AREA ${areaName.toUpperCase()}`, bucket, cutoff, width, `AREA ${areaName.toUpperCase()}`)}${cards}${table}${total}${footer}${styles()}</svg>`;
  return Buffer.from(svg);
}

function styles() {
  return `<style>
    text{font-family:${FONT_FAMILY},Arial,sans-serif}
    .brand{font-size:30px;font-weight:700;fill:#b9d8f3;letter-spacing:1px}
    .mainTitle{font-size:51px;font-weight:800;fill:#ffffff}
    .date{font-size:27px;font-weight:700;fill:#d8e8f6}
    .subTitle{font-size:19px;font-weight:600;fill:#d8e8f6}
    .kpiLabel{font-size:21px;font-weight:800;fill:#667789;letter-spacing:.5px}
    .kpiValue{font-size:43px;font-weight:800}
    .areaKpiValue{font-size:49px;font-weight:800}
    .kpiNote{font-size:17px;font-weight:500;fill:#7a8998}
    .sectionTitle{font-size:24px;font-weight:800;fill:#12395f}
    .tableHead{font-size:17px;font-weight:800;fill:#e9f2fa}
    .tableArea{font-size:15px;font-weight:700}
    .tablePoint{font-size:17px;font-weight:700;fill:#1d344b}
    .tableNum{font-size:17px;font-weight:600;fill:#1d344b}
    .tablePct{font-size:17px;font-weight:800;fill:#16835d}
    .tableGap{font-size:17px;font-weight:800}
    .areaName{font-size:24px;font-weight:800;fill:#1c3045}
    .areaPct{font-size:25px;font-weight:800}
    .areaMeta{font-size:17px;font-weight:500;fill:#52677c}
    .totalTitle{font-size:27px;font-weight:800;fill:#b9d8f3}
    .totalText{font-size:24px;font-weight:700;fill:#ffffff}
    .footer{font-size:16px;font-weight:500;fill:#728092}
    .areaHead{font-size:22px;font-weight:800;fill:#12395f}
    .areaCell{font-size:25px;font-weight:600;fill:#20364d}
    .areaPoint{font-size:27px;font-weight:800;fill:#1d344b}
    .areaPct{font-size:26px;font-weight:800}
    .areaGap{font-size:25px;font-weight:800}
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

  if (!fs.existsSync(FONT_PATH) && !fontWarningLogged) {
    console.warn(`[RR IMAGE] Font bundled tidak ditemukan di ${FONT_PATH}; renderer memakai fallback font sistem.`);
    fontWarningLogged = true;
  } else if (fs.existsSync(FONT_PATH)) {
    console.log(`[RR IMAGE] Font file: ${FONT_PATH}`);
  }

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
    const buffer = await sharp(svg, { density: 180, limitInputPixels: false }).png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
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
