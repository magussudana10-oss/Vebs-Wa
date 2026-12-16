import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const BUCKETS = [
  { key: 'current', label: 'CURRENT / DPD 0', target: 0.985 },
  { key: 'dpd1_30', label: 'DPD 1–30', target: 0.58 },
  { key: 'dpd31_60', label: 'DPD 31–60', target: 0.24 },
  { key: 'dpd61_90', label: 'DPD 61–90', target: 0.07 }
];
const AREAS = ['Banyuwangi','Banyuwangi 2','Bondowoso','Bondowoso 2','Jember','Jember 2','Lumajang','Probolinggo','Probolinggo 2','Situbondo'];
const STORE = process.env.VEBS_REPAYMENT_SNAPSHOT_PATH || '/data/vebs-repayment-snapshots.json';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const pct = n => `${(n*100).toFixed(2).replace('.', ',')}%`;
const num = n => Number(n || 0).toLocaleString('id-ID');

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
  const width=1600, rowH=42, headerY=320, maxRows=Math.min(stats.length,22), height=headerY+maxRows*rowH+100;
  const rows=stats.slice(0,maxRows).map((s,i)=>`<rect x="50" y="${headerY+i*rowH}" width="1500" height="${rowH-2}" rx="7" fill="${i%2?'#f3f6fb':'#ffffff'}"/><text x="75" y="${headerY+i*rowH+27}" class="body">${i+1}. ${esc(s.point)}</text><text x="850" y="${headerY+i*rowH+27}" class="body" text-anchor="end">${num(s.paid)} / ${num(s.noa)}</text><text x="1110" y="${headerY+i*rowH+27}" class="body" text-anchor="end">${pct(s.rr)}</text><text x="1320" y="${headerY+i*rowH+27}" class="body" text-anchor="end">${num(s.gap)}</text><text x="1500" y="${headerY+i*rowH+27}" class="small" text-anchor="end" fill="${s.gap?'#c62828':'#16834a'}">${s.gap?'KURANG':'TERCAPAI'}</text>`).join('');
  return `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#eef3f9"/><rect x="35" y="25" width="1530" height="${height-50}" rx="24" fill="#fff"/><rect x="35" y="25" width="1530" height="145" rx="24" fill="#123b66"/><text x="75" y="83" class="title">PORTFOLIO QUALITY — ${esc(title)}</text><text x="75" y="128" class="sub">JAWA TIMUR 5  •  ${esc(bucket.label)}  •  Cutoff: ${esc(cutoff || '-')}</text><rect x="65" y="195" width="350" height="100" rx="15" fill="#f0f5fb"/><rect x="435" y="195" width="350" height="100" rx="15" fill="#f0f5fb"/><rect x="805" y="195" width="350" height="100" rx="15" fill="#f0f5fb"/><rect x="1175" y="195" width="350" height="100" rx="15" fill="#f0f5fb"/><text x="90" y="232" class="small">TOTAL LOAN</text><text x="90" y="275" class="kpi">${num(noa)}</text><text x="460" y="232" class="small">PAID / RR</text><text x="460" y="275" class="kpi">${num(paid)} / ${pct(rr)}</text><text x="830" y="232" class="small">TARGET KPI</text><text x="830" y="275" class="kpi">${pct(target)}</text><text x="1200" y="232" class="small">GAP LOAN</text><text x="1200" y="275" class="kpi" fill="${gap?'#c62828':'#16834a'}">${num(gap)}</text><text x="75" y="${headerY-18}" class="head">POINT</text><text x="850" y="${headerY-18}" class="head" text-anchor="end">PAID / NOA</text><text x="1110" y="${headerY-18}" class="head" text-anchor="end">REALISASI</text><text x="1320" y="${headerY-18}" class="head" text-anchor="end">GAP</text><text x="1500" y="${headerY-18}" class="head" text-anchor="end">STATUS</text>${rows}<text x="75" y="${height-30}" class="foot">${esc(scope)} • ${stats.length} Point • ${stats.length>maxRows?`Menampilkan ${maxRows} Point prioritas terendah`:'Seluruh Point ditampilkan'} • Sumber: ${esc(cutoff || 'snapshot tersimpan')}</text><style>.title{font:700 34px Arial;fill:#fff}.sub{font:20px Arial;fill:#dbe8f5}.kpi{font:700 34px Arial;fill:#123b66}.small{font:16px Arial;fill:#60758b}.body{font:20px Arial;fill:#20364d}.head{font:700 16px Arial;fill:#60758b}.foot{font:16px Arial;fill:#60758b}</style></svg>`;
}

export async function createRepaymentImages(scopeArea = null) {
  const store = readStore();
  const results=[];
  for (const bucket of BUCKETS) {
    const saved=store.buckets[bucket.key];
    if (!saved?.loans?.length) throw new Error(`Data ${bucket.label} belum tersedia. Upload snapshot bucket tersebut terlebih dahulu.`);
    if (scopeArea) {
      const matches=saved.loans.filter(x=>String(x.area).trim().toLowerCase()===scopeArea.toLowerCase());
      if (!matches.length) throw new Error(`Data Area ${scopeArea} tidak ditemukan pada snapshot ${bucket.label}.`);
      results.push({ bucket:bucket.key, buffer:await sharp(Buffer.from(renderSvg(scopeArea,bucket,`AREA ${scopeArea}`,saved.cutoff,matches))).png().toBuffer(), caption:`PORTFOLIO QUALITY ${scopeArea} — ${bucket.label}\nCutoff: ${saved.cutoff || '-'} | Target: ${pct(bucket.target)}` });
    } else {
      results.push({ bucket:bucket.key, buffer:await sharp(Buffer.from(renderSvg('REGIONAL JAWA TIMUR 5',bucket,'REGIONAL JAWA TIMUR 5',saved.cutoff,saved.loans))).png().toBuffer(), caption:`PORTFOLIO QUALITY REGIONAL JAWA TIMUR 5 — ${bucket.label}\nCutoff: ${saved.cutoff || '-'} | Target: ${pct(bucket.target)}` });
    }
  }
  const cutoffs = [...new Set(results.map((_,i)=>store.buckets[BUCKETS[i].key].cutoff || ''))];
  if (cutoffs.length > 1) throw new Error('Cutoff Current dan DPD belum seragam. Upload snapshot dengan periode yang sama sebelum meminta laporan gambar.');
  return results;
}
export const repaymentAreaAliases = new Map([
  ['banyuwangi','Banyuwangi'],['banyuwangi2','Banyuwangi 2'],['bondowoso','Bondowoso'],['bondowoso2','Bondowoso 2'],['jember','Jember'],['jember2','Jember 2'],['lumajang','Lumajang'],['probolinggo','Probolinggo'],['probolinggo2','Probolinggo 2'],['situbondo','Situbondo']
]);
