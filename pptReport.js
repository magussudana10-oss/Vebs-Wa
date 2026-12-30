import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import AdmZip from 'adm-zip';
import { replaceSlideTexts } from './patches/pptReport-template-fix.js';

const CONFIG = {
  currentUrl: process.env.PPT_CURRENT_API_URL || '',
  currentToken: process.env.PPT_CURRENT_API_TOKEN || '',
  pqUrl: process.env.PPT_PQ_API_URL || '',
  pqToken: process.env.PPT_PQ_API_TOKEN || '',
  disbUrl: process.env.PPT_DISB_API_URL || '',
  disbToken: process.env.PPT_DISB_API_TOKEN || '',
  templatePath: process.env.PPT_TEMPLATE_PATH || path.join(process.cwd(), 'templates', 'Performance_Review_Jatim5_Executive_Summary_Style.pptx'),
  // Dashboard snapshot APIs may process large regional datasets; allow a longer bounded window.
  timeoutMs: Math.max(15000, Number(process.env.PPT_API_TIMEOUT_MS || 90000)),
  maxAgeMs: Math.max(5 * 60 * 1000, Number(process.env.PPT_API_MAX_AGE_MS || 24 * 60 * 60 * 1000))
};

const TARGETS = { current: 98.6, '1-30': 59, '31-60': 25, '61-90': 7 };
const idr = value => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(value || 0));
const num = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const pct = value => `${num(value).toFixed(1).replace('.', ',')}%`;
const safe = value => String(value ?? '-').replace(/[\r\n]+/g, ' ').slice(0, 180);

async function postSnapshot(url, token, action, label) {
  if (!url || !token) throw new Error(`${label}: URL atau token API belum dikonfigurasi di Railway.`);
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONFIG.timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'accept': 'application/json' },
      body: JSON.stringify({ action, token }),
      signal: controller.signal,
      redirect: 'follow'
    });
    if (!response.ok) throw new Error(`${label}: HTTP ${response.status} setelah ${Date.now() - startedAt} ms.`);
    const payload = await response.json();
    if (!payload || payload.success !== true) throw new Error(`${label}: ${safe(payload?.message || payload?.error || 'API tidak mengembalikan success=true')}`);
    if (String(payload.regional || '').trim().toLowerCase() !== 'jawa timur 5') throw new Error(`${label}: cakupan regional bukan Jawa Timur 5.`);
    const stamp = Date.parse(payload.generatedAt || '');
    if (!Number.isFinite(stamp)) throw new Error(`${label}: timestamp generatedAt tidak valid.`);
    const ageMs = Date.now() - stamp;
    if (ageMs > CONFIG.maxAgeMs) {
      const ageHours = Math.round(ageMs / 360000) / 10;
      throw new Error(`${label}: snapshot API berusia ${ageHours} jam; batas maksimum ${Math.round(CONFIG.maxAgeMs / 3600000)} jam. Perbarui snapshot pada sumber API lalu coba /ppt kembali.`);
    }
    if (ageMs < -5 * 60 * 1000) throw new Error(`${label}: generatedAt berada di masa depan; periksa jam atau timestamp pada sumber API.`);
    console.log(`[PPT API] ${label} berhasil dalam ${Date.now() - startedAt} ms; rows=${num(payload.dataValidation?.totalRows || payload.dataValidation?.totalData || payload.sourceStatus?.actualRows)}.`);
    return payload;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error(`${label}: timeout setelah ${CONFIG.timeoutMs} ms saat mengambil data.`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function validateCurrent(data) {
  const s = data.summary || {};
  if (!num(data.dataValidation?.totalRows)) throw new Error('Current: total baris sumber kosong.');
  if (Math.abs(num(s.targetPaidRate) * 100 - TARGETS.current) > 0.001) throw new Error('Current: target Loan Paid tidak sesuai 98,6%.');
  for (const key of ['totalLoan', 'paid', 'notPaid', 'paidRate']) if (!Number.isFinite(Number(s[key]))) throw new Error(`Current: field ${key} tidak valid.`);
}
function validatePQ(data) {
  if (!num(data.dataValidation?.totalData) || !Array.isArray(data.summary) || data.summary.length !== 1) throw new Error('Portfolio Quality: data regional kosong/tidak lengkap.');
  const t = data.targets || {};
  if (num(t['1-30']) !== .59 || num(t['31-60']) !== .25 || num(t['61-90']) !== .07) throw new Error('Portfolio Quality: target DPD tidak sesuai baseline.');
  const r = data.summary[0];
  for (const bucket of ['1-30', '31-60', '61-90']) if (!r[bucket] || !Number.isFinite(Number(r[bucket].rr))) throw new Error(`Portfolio Quality: bucket ${bucket} tidak valid.`);
}
function validateDisb(data) {
  const s = data.summary || {};
  if (!data.monthKey || !num(data.sourceStatus?.actualRows)) throw new Error('Disbursement: periode atau jumlah baris KP Daily tidak tersedia.');
  for (const key of ['target', 'realization', 'achievementPct', 'remaining']) if (!Number.isFinite(Number(s[key]))) throw new Error(`Disbursement: field ${key} tidak valid.`);
}
function pickExtreme(rows, field, mode) {
  const list = (Array.isArray(rows) ? rows : []).filter(x => Number.isFinite(Number(x?.[field])));
  if (!list.length) return null;
  return list.sort((a,b) => mode === 'min' ? num(a[field]) - num(b[field]) : num(b[field]) - num(a[field]))[0];
}
function makeInsights(disb, pq) {
  const areas = disb.areas || [];
  const best = pickExtreme(areas, 'achievementPct', 'max');
  const bottom = pickExtreme(areas, 'achievementPct', 'min');
  const buckets = pq.summary[0];
  const worstBucket = ['1-30','31-60','61-90'].map(k => ({ key:k, ...buckets[k], target: pq.targets[k] * 100 })).sort((a,b) => (num(a.rr)-a.target) - (num(b.rr)-b.target))[0];
  const riskArea = pickExtreme(pq.areas, worstBucket.key === '1-30' ? '1-30' : worstBucket.key, 'min');
  const focusArea = bottom?.name || riskArea?.name || 'Regional';
  const actions = [
    `Tutup gap ${idr(disb.summary.remaining)}; fokus ${safe(bottom?.name || 'Area dengan gap tertinggi')} bersama Area Head.`,
    `Replikasi praktik ${safe(best?.name || 'Area terbaik')} ke Area dengan achievement terendah.`,
    `Prioritaskan recovery DPD ${worstBucket.key} dan pantau gap ${num(worstBucket.gap).toLocaleString('id-ID')} NOA.`
  ];
  return { best, bottom, worstBucket, focusArea, actions };
}

function buildTextMap(current, pq, disb, insight, dateLabel) {
  const c = current.summary;
  const p = pq.summary[0];
  const d = disb.summary;
  const best = insight.best, bottom = insight.bottom, wb = insight.worstBucket;
  const areaRows = (disb.areas || []).slice().sort((a,b) => num(b.achievementPct)-num(a.achievementPct)).slice(0,5);
  const areaNames = areaRows.map(x => safe(x.name));
  const areaAch = areaRows.map(x => pct(x.achievementPct));
  const key = `BEST PERFORMANCE\n${safe(best?.name || 'Belum tersedia')} • ${pct(best?.achievementPct)}\nBOTTOM UP\n${safe(bottom?.name || 'Belum tersedia')} • ${pct(bottom?.achievementPct)}\nREGIONAL SIGNAL\nGap disbursement ${idr(d.remaining)}; fokus DPD ${wb.key}.`;
  const action = insight.actions.map((x,i)=>`${String(i+1).padStart(2,'0')}  ${x}`).join('\n');
  return {
    1: {
      'TextBox 6': key, 'TextBox 9': action, 'TextBox 10': `JAWA TIMUR 5  •  01/06  •  ${dateLabel}`,
      'TextBox 18': `${idr(d.realization)}  |  ${pct(d.achievementPct)}`,
      'TextBox 23': `Current ${pct(num(c.paidRate)*100)}  •  DPD 1–30 ${pct(p['1-30'].rr)}`,
      'TextBox 28': `Target ${idr(d.target)}  •  Gap ${idr(d.remaining)}  •  Forecast belum tersedia`,
      'TextBox 33': `${safe(insight.focusArea)}  •  DPD ${wb.key} menjadi fokus`,
      'TextBox 42': areaNames[0] || 'Area 1', 'TextBox 45': areaNames[1] || 'Area 2', 'TextBox 48': areaNames[2] || 'Area 3', 'TextBox 51': areaNames[3] || 'Area 4',
      'TextBox 57': safe(bottom?.name || 'Area prioritas'), 'TextBox 58': idr(bottom?.remaining || d.remaining),
      'TextBox 63': `DPD ${wb.key} • ${safe(insight.focusArea)}`, 'TextBox 64': pct(wb.rr)
    },
    2: {
      'TextBox 6': `BEST AREA\n${safe(best?.name || '-')} • ${pct(best?.achievementPct)}\nBOTTOM UP\n${safe(bottom?.name || '-')} • ${pct(bottom?.achievementPct)}\nGAP DRIVER\nSisa target regional ${idr(d.remaining)}.`,
      'TextBox 9': action, 'TextBox 10': `JAWA TIMUR 5  •  02/06  •  ${dateLabel}`,
      'TextBox 16': idr(d.target), 'TextBox 17': `Periode ${disb.monthKey}`,
      'TextBox 20': idr(d.realization), 'TextBox 21': `KP Daily • ${num(disb.sourceStatus.actualRows).toLocaleString('id-ID')} baris`,
      'TextBox 24': pct(d.achievementPct), 'TextBox 28': idr(d.remaining),
      'TextBox 38': areaNames[0] || 'Area 1', 'TextBox 41': areaNames[1] || 'Area 2', 'TextBox 44': areaNames[2] || 'Area 3', 'TextBox 47': areaNames[3] || 'Area 4', 'TextBox 50': areaNames[4] || 'Area 5',
      'TextBox 56': `Prioritas: ${safe(bottom?.name || '-')}`, 'TextBox 57': idr(d.remaining),
      'TextBox 62': 'Validasi pipeline dan conversion lanjutan', 'TextBox 63': 'Perlu data pipeline',
      'TextBox 68': `Achievement saat snapshot ${pct(d.achievementPct)}`, 'TextBox 69': pct(d.achievementPct),
      'TextBox 72': `KEY HIGHLIGHT: ${safe(best?.name || '-')} tertinggi; ${safe(bottom?.name || '-')} terendah. ACTION: ${insight.actions[0]}`
    },
    3: {
      'TextBox 6': `BEST AREA / POINT\n${safe(best?.name || '-')} • ${pct(best?.achievementPct)}\nBOTTOM UP\n${safe(bottom?.name || '-')} • ${pct(bottom?.achievementPct)}\nGAP CONTRIBUTOR\n${safe(bottom?.name || '-')} • ${idr(bottom?.remaining)}`,
      'TextBox 9': action, 'TextBox 10': `JAWA TIMUR 5  •  03/06  •  ${dateLabel}`,
      'TextBox 21': areaNames[0] || 'A1', 'TextBox 23': areaNames[1] || 'A2', 'TextBox 25': areaNames[2] || 'A3', 'TextBox 27': areaNames[3] || 'A4', 'TextBox 29': areaNames[4] || 'A5',
      'TextBox 37': safe(bottom?.name || 'Point prioritas'), 'TextBox 39': 'Detail Point perlu filter dashboard', 'TextBox 41': 'Data Point belum tersedia', 'TextBox 43': 'Lihat dashboard', 'TextBox 45': 'Regional',
      'TextBox 48': `BEST: ${safe(best?.name || '-')}\nBOTTOM UP: ${safe(bottom?.name || '-')}`,
      'TextBox 51': `Fokuskan coaching dan monitoring pada ${safe(bottom?.name || 'Area dengan achievement terendah')}.`
    },
    4: {
      'TextBox 6': `BEST QUALITY\nCurrent regional ${pct(num(c.paidRate)*100)}\nBOTTOM UP\nDPD 1–30 RR ${pct(p['1-30'].rr)}\nEARLY WARNING\nGap DPD 1–30 ${num(p['1-30'].gap).toLocaleString('id-ID')} NOA`,
      'TextBox 9': `01  Pantau Current terhadap target 98,6%.\n02  Prioritaskan ${safe(insight.focusArea)} untuk DPD 1–30.\n03  Monitor gap ${num(p['1-30'].gap).toLocaleString('id-ID')} NOA.`,
      'TextBox 10': `JAWA TIMUR 5  •  04/06  •  ${dateLabel}`,
      'TextBox 16': pct(num(c.paidRate)*100), 'TextBox 20': pct(p['1-30'].rr), 'TextBox 24': 'Trend 4 minggu tidak tersedia pada snapshot API',
      'TextBox 33': areaNames[0] || 'Area 1', 'TextBox 35': areaNames[1] || 'Area 2', 'TextBox 37': areaNames[2] || 'Area 3', 'TextBox 39': areaNames[3] || 'Area 4',
      'TextBox 55': `KEY HIGHLIGHT: Current ${pct(num(c.paidRate)*100)}; DPD 1–30 ${pct(p['1-30'].rr)}. ACTION: Pantau early collection dan pencegahan roll-forward.`
    },
    5: {
      'TextBox 6': `BEST RECOVERY\nDPD 31–60 RR ${pct(p['31-60'].rr)}\nBOTTOM UP\nDPD 61–90 RR ${pct(p['61-90'].rr)}\nRISK CONCENTRATION\nDPD ${wb.key} memiliki gap terbesar relatif target`,
      'TextBox 9': `01  Recovery plan untuk bucket DPD 31–60.\n02  Prioritaskan Area ${safe(insight.focusArea)}.\n03  Monitoring komitmen bayar DPD 61–90.`,
      'TextBox 10': `JAWA TIMUR 5  •  05/06  •  ${dateLabel}`,
      'TextBox 16': pct(p['31-60'].rr), 'TextBox 20': pct(p['61-90'].rr), 'TextBox 24': `${num(p['31-60'].noa + p['61-90'].noa).toLocaleString('id-ID')} NOA at risk`,
      'TextBox 33': areaNames[0] || 'Area 1', 'TextBox 35': areaNames[1] || 'Area 2', 'TextBox 37': areaNames[2] || 'Area 3', 'TextBox 39': areaNames[3] || 'Area 4',
      'TextBox 55': `KEY HIGHLIGHT: DPD 31–60 ${pct(p['31-60'].rr)}; DPD 61–90 ${pct(p['61-90'].rr)}. ACTION: Recovery intensif untuk bucket ${wb.key}.`
    },
    6: {
      'TextBox 6': `STRATEGIC READOUT\nDisbursement ${pct(d.achievementPct)}; Current ${pct(num(c.paidRate)*100)}\nPRIORITY GAP\n${safe(insight.focusArea)} • DPD ${wb.key}\nEXPECTED IMPACT\nPerkecil gap target dan perbaiki repayment`,
      'TextBox 9': action, 'TextBox 10': `JAWA TIMUR 5  •  06/06  •  ${dateLabel}`,
      'TextBox 18': `Achievement ${pct(d.achievementPct)}; gap ${idr(d.remaining)}`,
      'TextBox 23': `Current ${pct(num(c.paidRate)*100)}; target 98,6%`,
      'TextBox 28': `Sisa target ${idr(d.remaining)}`,
      'TextBox 33': `Fokus recovery DPD ${wb.key}`,
      'TextBox 49': 'P1: Tutup gap', 'TextBox 51': safe(bottom?.name || 'Area prioritas'), 'TextBox 53': 'Area Head', 'TextBox 55': idr(d.remaining), 'TextBox 57': 'Review mingguan', 'TextBox 59': 'Open',
      'TextBox 61': 'P2: Replikasi', 'TextBox 63': safe(best?.name || 'Area terbaik'), 'TextBox 65': 'Area Head', 'TextBox 67': 'Perbaikan achievement', 'TextBox 69': 'Review mingguan', 'TextBox 71': 'Open',
      'TextBox 73': 'P3: Recovery', 'TextBox 75': safe(insight.focusArea), 'TextBox 77': 'Collection', 'TextBox 79': `DPD ${wb.key} membaik`, 'TextBox 81': 'Review mingguan', 'TextBox 83': 'Open'
    }
  };
}


function appendPresentationSlide(zip, sourceSlide, newSlide, relId, slideId) {
  const sourceXml = zip.readAsText(`ppt/slides/slide${sourceSlide}.xml`);
  let sourceRels = zip.readAsText(`ppt/slides/_rels/slide${sourceSlide}.xml.rels`);
  if (!sourceXml || !sourceRels) throw new Error(`Template PPT: sumber slide ${sourceSlide} atau relasinya tidak ditemukan.`);
  // A duplicated slide must not point at the source slide's notes part.
  sourceRels = sourceRels.replace(/<Relationship\b(?=[^>]*Type="[^"]*\/notesSlide")[^>]*\/>/g, '');
  const slidePath = `ppt/slides/slide${newSlide}.xml`;
  const relPath = `ppt/slides/_rels/slide${newSlide}.xml.rels`;
  if (zip.getEntry(slidePath)) throw new Error(`Template PPT: ${slidePath} sudah ada; proses dihentikan untuk mencegah duplikasi.`);
  zip.addFile(slidePath, Buffer.from(sourceXml, 'utf8'));
  zip.addFile(relPath, Buffer.from(sourceRels, 'utf8'));

  let presentation = zip.readAsText('ppt/presentation.xml');
  let presentationRels = zip.readAsText('ppt/_rels/presentation.xml.rels');
  let contentTypes = zip.readAsText('[Content_Types].xml');
  if (!presentation || !presentationRels || !contentTypes) throw new Error('Template PPT: struktur utama presentasi tidak lengkap.');
  if (presentation.includes(`r:id="${relId}"`) || presentationRels.includes(`Id="${relId}"`)) throw new Error('Template PPT: relationship ID slide baru sudah digunakan.');
  const ids = [...presentation.matchAll(/<p:sldId\b[^>]*\bid="(\d+)"/g)].map(x => Number(x[1]));
  const nextId = Math.max(255, ...ids) + 1;
  const finalSlideId = slideId || nextId;
  if (ids.includes(Number(finalSlideId))) throw new Error('Template PPT: slide ID baru sudah digunakan.');
  const sldListEnd = presentation.indexOf('</p:sldIdLst>');
  if (sldListEnd < 0) throw new Error('Template PPT: p:sldIdLst tidak ditemukan.');
  presentation = presentation.slice(0, sldListEnd) + `<p:sldId id="${finalSlideId}" r:id="${relId}"/>` + presentation.slice(sldListEnd);
  const relEnd = presentationRels.indexOf('</Relationships>');
  if (relEnd < 0) throw new Error('Template PPT: Relationships tidak ditemukan.');
  presentationRels = presentationRels.slice(0, relEnd) + `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${newSlide}.xml"/>` + presentationRels.slice(relEnd);
  const override = `<Override PartName="/ppt/slides/slide${newSlide}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`;
  if (!contentTypes.includes(`PartName="/ppt/slides/slide${newSlide}.xml"`)) contentTypes = contentTypes.replace('</Types>', override + '</Types>');
  zip.updateFile('ppt/presentation.xml', Buffer.from(presentation, 'utf8'));
  zip.updateFile('ppt/_rels/presentation.xml.rels', Buffer.from(presentationRels, 'utf8'));
  zip.updateFile('[Content_Types].xml', Buffer.from(contentTypes, 'utf8'));
}

export function ensureEightSlides(zip) {
  appendPresentationSlide(zip, 5, 7, 'rIdPpt7', 300);
  appendPresentationSlide(zip, 6, 8, 'rIdPpt8', 301);
}

export async function createPptReport({ snapshots } = {}) {
  const [current, pq, disb] = snapshots
    ? [snapshots.current, snapshots.pq, snapshots.disb]
    : await Promise.all([
        postSnapshot(CONFIG.currentUrl, CONFIG.currentToken, 'getCurrentSnapshot', 'Current / Loan Paid'),
        postSnapshot(CONFIG.pqUrl, CONFIG.pqToken, 'getPortfolioQualitySnapshot', 'Portfolio Quality'),
        postSnapshot(CONFIG.disbUrl, CONFIG.disbToken, 'getDashboardSnapshot', 'Disbursement')
      ]);
  if (!current || !pq || !disb) throw new Error('PPT: ketiga snapshot wajib tersedia.');
  validateCurrent(current); validatePQ(pq); validateDisb(disb);
  const insight = makeInsights(disb, pq);
  await fs.access(CONFIG.templatePath);
  const zip = new AdmZip(CONFIG.templatePath);
  const dateLabel = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'Asia/Jakarta' }).format(new Date());
  const maps = buildTextMap(current, pq, disb, insight, dateLabel);
  ensureEightSlides(zip);
  maps[7] = {
    'TextBox 6': `ROOT CAUSE & RISK DEEP DIVE
DISBURSEMENT ${pct(disb.summary.achievementPct)} • GAP ${idr(disb.summary.remaining)}
CURRENT GAP
${pct(TARGETS.current - num(current.summary.paidRate)*100)} di bawah target 98,6%
BUCKET PRIORITAS
DPD ${insight.worstBucket.key} • RR ${pct(insight.worstBucket.rr)} vs target ${pct(insight.worstBucket.target)}`,
    'TextBox 9': `01  Kesenjangan pertumbuhan: realisasi masih menyisakan ${idr(disb.summary.remaining)} dari target regional. Area dengan achievement terendah adalah ${safe(insight.bottom?.name || 'belum teridentifikasi')}; validasi penyebab terhadap pipeline dan kapasitas eksekusi sebelum menetapkan koreksi.
02  Kesenjangan kualitas: Current ${pct(num(current.summary.paidRate)*100)} dibanding target 98,6%, selisih ${pct(TARGETS.current - num(current.summary.paidRate)*100)}. Perlu pemilahan overdue dan follow-up berdasarkan aging.
03  Risiko roll-forward: bucket DPD ${insight.worstBucket.key} memiliki posisi RR ${pct(insight.worstBucket.rr)} terhadap target ${pct(insight.worstBucket.target)}. Prioritaskan daftar NOA dan komitmen bayar; data historis belum tersedia untuk memastikan tren.`,
    'TextBox 10': `JAWA TIMUR 5  •  07/08  •  ${dateLabel}`,
    'TextBox 21': `DISBURSEMENT ${pct(disb.summary.achievementPct)}`,
    'TextBox 23': `CURRENT ${pct(num(current.summary.paidRate)*100)} / 98,6%`,
    'TextBox 25': `DPD 1–30 ${pct(pq.summary[0]['1-30'].rr)} / 59%`,
    'TextBox 27': `DPD 31–60 ${pct(pq.summary[0]['31-60'].rr)} / 25%`,
    'TextBox 29': `DPD 61–90 ${pct(pq.summary[0]['61-90'].rr)} / 7%`,
    'TextBox 37': 'IMPLIKASI BISNIS',
    'TextBox 39': 'Pertumbuhan penyaluran harus diimbangi kualitas pembayaran. Gap Current memperbesar risiko perpindahan account ke bucket berikutnya bila early collection terlambat.',
    'TextBox 41': 'Batas analisis: snapshot tidak menyediakan tren 4 minggu, pipeline per point, maupun rincian penyebab keterlambatan. Hindari menyimpulkan tren atau akar penyebab tanpa data pendukung.',
    'TextBox 43': 'FOKUS TERPADU',
    'TextBox 45': `Prioritas validasi: ${safe(insight.focusArea)}`,
    'TextBox 48': `Regional mencatat achievement disbursement ${pct(disb.summary.achievementPct)} dan Current ${pct(num(current.summary.paidRate)*100)}. Kedua gap harus ditangani paralel, dengan pengawasan bucket DPD ${insight.worstBucket.key}.`,
    'TextBox 51': 'Review mingguan lintas Business dan Collection: ukur tambahan pencairan, perbaikan Current, dan NOA yang berhasil dicegah roll-forward.'
  };
  maps[8] = {
    'TextBox 6': `MANAGEMENT DECISION
GROWTH: ${pct(disb.summary.achievementPct)} • GAP ${idr(disb.summary.remaining)}
QUALITY: CURRENT ${pct(num(current.summary.paidRate)*100)} / 98,6%
RECOVERY: DPD ${insight.worstBucket.key} • RR ${pct(insight.worstBucket.rr)}
KEPUTUSAN: RECOVERY + GAP CLOSURE`,
    'TextBox 9': `01  Area Head: tetapkan target mingguan per area untuk menutup gap pencairan ${idr(disb.summary.remaining)}; review realisasi dan pipeline tervalidasi.
02  Collection: susun daftar prioritas NOA untuk perbaikan Current dan bucket DPD ${insight.worstBucket.key}; setiap account memiliki PIC, nominal komitmen, dan tanggal janji bayar.
03  Regional: lakukan review lintas fungsi setiap minggu. Eskalasi jika target mingguan meleset; ukur hasil dari pencairan aktual, Current, serta NOA yang tidak roll-forward.`,
    'TextBox 10': `JAWA TIMUR 5  •  08/08  •  ${dateLabel}`,
    'TextBox 18': `Achievement disbursement ${pct(disb.summary.achievementPct)}`,
    'TextBox 23': `Current ${pct(num(current.summary.paidRate)*100)} • target 98,6%`,
    'TextBox 28': `Gap disbursement ${idr(disb.summary.remaining)}`,
    'TextBox 33': `Recovery prioritas DPD ${insight.worstBucket.key}`,
    'TextBox 49': 'P1: Tutup gap pencairan',
    'TextBox 51': safe(insight.bottom?.name || 'Area achievement terendah'),
    'TextBox 53': 'Area Head + Business',
    'TextBox 55': idr(disb.summary.remaining),
    'TextBox 57': 'Target mingguan',
    'TextBox 59': 'Prioritas',
    'TextBox 61': 'P2: Perbaiki Current',
    'TextBox 63': safe(insight.focusArea),
    'TextBox 65': 'Area Head + Collection',
    'TextBox 67': `Gap ${pct(TARGETS.current - num(current.summary.paidRate)*100)}`,
    'TextBox 69': 'Review mingguan',
    'TextBox 71': 'Prioritas',
    'TextBox 73': `P3: Recovery DPD ${insight.worstBucket.key}`,
    'TextBox 75': safe(insight.focusArea),
    'TextBox 77': 'Collection',
    'TextBox 79': `RR ${pct(insight.worstBucket.rr)} vs target ${pct(insight.worstBucket.target)}`,
    'TextBox 81': 'Monitoring mingguan',
    'TextBox 83': 'Prioritas'
  };
  for (let slide = 1; slide <= 8; slide++) replaceSlideTexts(zip, slide, maps[slide] || {});
  const buffer = zip.toBuffer();
  const fileName = `Executive_Summary_Jatim5_${disb.monthKey}_${Date.now()}.pptx`;
  const outputPath = path.join(os.tmpdir(), fileName);
  await fs.writeFile(outputPath, buffer);
  return { buffer, fileName, outputPath, monthKey: disb.monthKey, generatedAt: new Date().toISOString(), summary: { disbursementAchievement: disb.summary.achievementPct, currentPaidRate: current.summary.paidRate, dpd1_30: pq.summary[0]['1-30'].rr, dpd31_60: pq.summary[0]['31-60'].rr, dpd61_90: pq.summary[0]['61-90'].rr } };
}
