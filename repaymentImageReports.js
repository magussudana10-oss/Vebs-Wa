import fs from 'node:fs';
import path from 'node:path';

// Resolve bundled font assets robustly across Railway/GitHub working-directory layouts.
// Use fileURLToPath instead of URL.pathname so encoded paths are decoded correctly.
import { fileURLToPath } from 'node:url';

const MODULE_FILE = fileURLToPath(import.meta.url);
const MODULE_DIR = path.dirname(MODULE_FILE);
const ROOT_DIR = process.cwd();

const FONT_CANDIDATES = [
  path.join(MODULE_DIR, 'fonts', 'DejaVuSans.ttf'),
  path.join(ROOT_DIR, 'fonts', 'DejaVuSans.ttf'),
  path.join(MODULE_DIR, 'DejaVuSans.ttf'),
  path.join(ROOT_DIR, 'DejaVuSans.ttf'),
  '/app/fonts/DejaVuSans.ttf',
  '/app/DejaVuSans.ttf'
];

const FONT_PATH = FONT_CANDIDATES.find(candidate => {
  try { return fs.statSync(candidate).isFile(); } catch { return false; }
}) || FONT_CANDIDATES[0];

const FONTCONFIG_CANDIDATES = [
  path.join(path.dirname(FONT_PATH), 'fonts.conf'),
  path.join(MODULE_DIR, 'fonts', 'fonts.conf'),
  path.join(ROOT_DIR, 'fonts', 'fonts.conf'),
  path.join(MODULE_DIR, 'fonts.conf'),
  path.join(ROOT_DIR, 'fonts.conf')
];
const FONTCONFIG_PATH = FONTCONFIG_CANDIDATES.find(candidate => {
  try { return fs.statSync(candidate).isFile(); } catch { return false; }
});
if (FONTCONFIG_PATH) process.env.FONTCONFIG_FILE = FONTCONFIG_PATH;

console.log(`[RR IMAGE] Module directory: ${MODULE_DIR}`);
console.log(`[RR IMAGE] Working directory: ${ROOT_DIR}`);
console.log(`[RR IMAGE] Font file: ${fs.existsSync(FONT_PATH) ? FONT_PATH : 'NOT FOUND; checked: ' + FONT_CANDIDATES.join(' | ')}`);
console.log(`[RR IMAGE] Fontconfig: ${FONTCONFIG_PATH || 'system default'}`);

const { default: sharp } = await import('sharp');

// Locked Portfolio Quality targets for VEBS RM Jawa Timur 5.
const BUCKETS = [
  { key: 'current', label: 'CURRENT / DPD 0', target: 0.986 },
  { key: 'dpd1_30', label: 'DPD 1–30', target: 0.59 },
  { key: 'dpd31_60', label: 'DPD 31–60', target: 0.25 },
  { key: 'dpd61_90', label: 'DPD 61–90', target: 0.07 }
];
const AREAS = ['Banyuwangi','Banyuwangi 2','Bondowoso','Bondowoso 2','Jember','Jember 2','Lumajang','Probolinggo','Probolinggo 2','Situbondo'];
const STORE = process.env.VEBS_REPAYMENT_SNAPSHOT_PATH || '/data/vebs-repayment-snapshots.json';
let fontCssCache;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const pct = n => `${(n*100).toFixed(2).replace('.', ',')}%`;
const num = n => Number(n || 0).toLocaleString('id-ID');
const norm = s => String(s ?? '').trim().toLocaleLowerCase('id-ID');

function verifyBundledFont() {
  try {
    if (fs.statSync(FONT_PATH).isFile()) return FONT_PATH;
  } catch {}
  throw new Error(
    `Font laporan tidak ditemukan. Lokasi yang diperiksa: ${FONT_CANDIDATES.join(' | ')}. ` +
    `Pastikan DejaVuSans.ttf masuk ke folder fonts pada root aplikasi Railway.`
  );
}

function readStore() {
  try { return JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch { return { version: 1, updatedAt: null, buckets: {} }; }
}
function writeStore(data) {
  fs.mkdirSync(path.dirname(STORE), { recursive: true });
  const tmp = `${STORE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, STORE);
}
export function saveRepaymentBucketSnapshot(key, loans, cutoff, fileName) {
  if (!BUCKETS.some(x => x.key === key)) throw new Error(`Bucket tidak dikenal: ${key}`);
  const store = readStore();
  store.buckets[key] = { loans: loans.map(x => ({ loanId:x.loanId, dpdOld:x.dpdOld, paid:Boolean(x.paid), area:String(x.area||''), point:String(x.point||''), branch:String(x.branch||'') })), cutoff: cutoff || null, fileName: fileName || '', savedAt: new Date().toISOString() };
  store.updatedAt = new Date().toISOString();
  writeStore(store);
}

function renderSvg(title, bucket, scope, cutoff, loans) {
  verifyBundledFont();
  const target = bucket.target;
  const byPoint = new Map();
  for (const loan of loans) {
    const point = loan.branch || loan.point || 'Tidak diketahui';
    if (!byPoint.has(point)) byPoint.set(point, { noa:0, paid:0 });
    const x = byPoint.get(point); x.noa++; if (loan.paid) x.paid++;
  }
  const stats = [...byPoint.entries()].map(([point,x]) => ({ point, ...x, rr:x.noa ? x.paid/x.noa : 0, gap:Math.max(0,Math.ceil(x.noa*target)-x.paid) }))
    .sort((a,b)=>a.rr-b.rr || b.gap-a.gap || b.noa-a.noa || a.point.localeCompare(b.point,'id'));
  const noa = loans.length, paid = loans.filter(x=>x.paid).length, rr = noa ? paid/noa : 0;
  const gap = Math.max(0, Math.ceil(noa*target)-paid);

  // Render every Point. The canvas grows vertically instead of shrinking text to fit.
  const width = 1800, rowH = 54, headerY = 365, height = headerY + stats.length * rowH + 125;
  const rows = stats.map((s,i) => {
    const y = headerY + i*rowH;
    const status = s.gap ? 'BELUM' : 'TERCAPAI';
    const statusColor = s.gap ? '#b42318' : '#137547';
    return `<rect x="48" y="${y}" width="1704" height="${rowH-3}" rx="8" fill="${i%2?'#f1f5fa':'#ffffff'}"/>`+
      `<text x="76" y="${y+35}" class="body">${i+1}.</text>`+
      `<text x="125" y="${y+35}" class="body">${esc(s.point)}</text>`+
      `<text x="1040" y="${y+35}" class="body num" text-anchor="end">${num(s.paid)} / ${num(s.noa)}</text>`+
      `<text x="1280" y="${y+35}" class="body num" text-anchor="end">${pct(s.rr)}</text>`+
      `<text x="1480" y="${y+35}" class="body num" text-anchor="end">${num(s.gap)}</text>`+
      `<text x="1705" y="${y+35}" class="status" text-anchor="end" fill="${statusColor}">${status}</text>`;
  }).join('');

  return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">`+
    `<rect width="100%" height="100%" fill="#edf2f8"/><rect x="28" y="22" width="1744" height="${height-44}" rx="26" fill="#ffffff"/>`+
    `<rect x="28" y="22" width="1744" height="172" rx="26" fill="#123b66"/>`+
    `<text x="76" y="92" class="title">PORTFOLIO QUALITY — ${esc(title)}</text>`+
    `<text x="78" y="145" class="sub">JAWA TIMUR 5  •  ${esc(bucket.label)}  •  Cutoff: ${esc(cutoff || '-')}</text>`+
    `<rect x="55" y="220" width="405" height="112" rx="16" fill="#f0f5fb"/><rect x="485" y="220" width="405" height="112" rx="16" fill="#f0f5fb"/><rect x="915" y="220" width="405" height="112" rx="16" fill="#f0f5fb"/><rect x="1345" y="220" width="400" height="112" rx="16" fill="#f0f5fb"/>`+
    `<text x="82" y="260" class="small">TOTAL LOAN</text><text x="82" y="310" class="kpi">${num(noa)}</text>`+
    `<text x="512" y="260" class="small">PAID / RR</text><text x="512" y="310" class="kpi">${num(paid)} / ${pct(rr)}</text>`+
    `<text x="942" y="260" class="small">TARGET KPI</text><text x="942" y="310" class="kpi">${pct(target)}</text>`+
    `<text x="1372" y="260" class="small">GAP LOAN</text><text x="1372" y="310" class="kpi" fill="${gap?'#b42318':'#137547'}">${num(gap)}</text>`+
    `<text x="76" y="${headerY-20}" class="head">NO.</text><text x="125" y="${headerY-20}" class="head">POINT</text>`+
    `<text x="1040" y="${headerY-20}" class="head" text-anchor="end">PAID / NOA</text><text x="1280" y="${headerY-20}" class="head" text-anchor="end">REALISASI</text>`+
    `<text x="1480" y="${headerY-20}" class="head" text-anchor="end">GAP</text><text x="1705" y="${headerY-20}" class="head" text-anchor="end">STATUS</text>`+
    `${rows}<text x="76" y="${height-42}" class="foot">${esc(scope)} • ${stats.length} Point • Seluruh Point ditampilkan • Sumber: snapshot ${esc(cutoff || 'tersimpan')}</text>`+
    `<style>.title{font:700 38px DejaVu Sans,sans-serif;fill:#fff}.sub{font:400 23px DejaVu Sans,sans-serif;fill:#e3edf7}.kpi{font:700 39px DejaVu Sans,sans-serif;fill:#123b66}.small{font:500 19px DejaVu Sans,sans-serif;fill:#526b84}.body{font:500 23px DejaVu Sans,sans-serif;fill:#20364d}.num{font-variant-numeric:tabular-nums}.head{font:700 19px DejaVu Sans,sans-serif;fill:#526b84}.status{font:700 18px DejaVu Sans,sans-serif}.foot{font:400 17px DejaVu Sans,sans-serif;fill:#60758b}</style></svg>`;
}

export async function createRepaymentImages(scopeArea = null) {
  const store = readStore();
  const snapshots = BUCKETS.map(bucket => ({ bucket, saved:store.buckets[bucket.key] }));
  for (const {bucket,saved} of snapshots) {
    if (!saved?.loans?.length) throw new Error(`Data ${bucket.label} belum tersedia. Upload snapshot bucket tersebut terlebih dahulu.`);
  }
  const cutoffs = [...new Set(snapshots.map(({saved}) => saved.cutoff || ''))];
  if (cutoffs.length > 1) throw new Error('Cutoff Current dan DPD belum seragam. Upload snapshot dengan periode yang sama sebelum meminta laporan gambar.');

  const results = [];
  for (const {bucket,saved} of snapshots) {
    let loans = saved.loans;
    if (scopeArea) {
      loans = loans.filter(x => norm(x.area) === norm(scopeArea));
      if (!loans.length) throw new Error(`Data Area ${scopeArea} tidak ditemukan pada snapshot ${bucket.label}.`);
    }
    const title = scopeArea || 'REGIONAL JAWA TIMUR 5';
    const scope = scopeArea ? `AREA ${scopeArea}` : 'REGIONAL JAWA TIMUR 5';
    const svg = Buffer.from(renderSvg(title,bucket,scope,saved.cutoff,loans));
    const buffer = await sharp(svg, { density: 180 }).png().toBuffer();
    results.push({ bucket:bucket.key, buffer, caption:`PORTFOLIO QUALITY ${title} — ${bucket.label}\nCutoff: ${saved.cutoff || '-'} | Target: ${pct(bucket.target)}` });
  }
  return results;
}

export const repaymentAreaAliases = new Map([
  ['banyuwangi','Banyuwangi'],['banyuwangi2','Banyuwangi 2'],['bondowoso','Bondowoso'],['bondowoso2','Bondowoso 2'],['jember','Jember'],['jember2','Jember 2'],['lumajang','Lumajang'],['probolinggo','Probolinggo'],['probolinggo2','Probolinggo 2'],['situbondo','Situbondo']
]);
