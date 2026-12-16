import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const TARGET_TAB = "Sheet1";
const CHUNK_SIZE = 500;
const REQUEST_TIMEOUT_MS = 120000;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const STAGING_DIR = process.env.DPD90_STAGING_DIR || "/data/dpd90-staging";
const chatQueues = new Map();

const BUCKETS = [
  { key: "dpd1_30", label: "DPD 1–30", min: 1, max: 30, order: 1 },
  { key: "dpd31_60", label: "DPD 31–60", min: 31, max: 60, order: 2 },
  { key: "dpd61_90", label: "DPD 61–90", min: 61, max: 90, order: 3 }
];

const REQUIRED_HEADERS = [
  "loan_id",
  "region_name",
  "area_name",
  "branch_name"
];

function normalizeHeader(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function normalizeText(value) {
  return normalizeHeader(value).replace(/_/g, "");
}

function normalizeRegion(value) {
  return ["jawatimur5", "jatim5", "regionaljawatimur5"].includes(normalizeText(value));
}

function isBlankRow(row) {
  return !row || row.every(value => value === null || value === undefined || value === "");
}

function toSheetValue(value) {
  if (value === null || value === undefined || value === "") return "";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    return value.getTime() / 86400000 + 25569;
  }
  if (typeof value === "number" && !Number.isFinite(value)) return "";
  return value;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function stableHash(value) {
  return sha256(JSON.stringify(value));
}

function getBucketFromName(fileName) {
  const name = normalizeText(fileName);
  if (/(dpd)?(1to30|130|1sampai30)/.test(name)) return BUCKETS[0];
  if (/(dpd)?(31to60|3160|31sampai60)/.test(name)) return BUCKETS[1];
  if (/(dpd)?(61to90|6190|61sampai90)/.test(name)) return BUCKETS[2];
  return null;
}

function getHeaderPositions(headers) {
  const positions = new Map();
  headers.forEach((value, index) => {
    const key = normalizeHeader(value);
    if (key && !positions.has(key)) positions.set(key, index);
  });
  return positions;
}

function getCell(row, positions, names) {
  for (const name of names) {
    const index = positions.get(name);
    if (index !== undefined) return row[index];
  }
  return undefined;
}

function getDpdValue(row, positions) {
  const value = getCell(row, positions, ["dpd_old", "dpd_new", "dpd"]);
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getCutoff(row, positions) {
  const value = getCell(row, positions, ["cutoff_bucket", "cutoff_date", "tanggal_cutoff", "cutoff"]);
  return value === undefined || value === null ? "" : String(value).trim();
}

function readWorkbook(XLSX, buffer, bucket, fileName) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw new Error("File DPD kosong atau tidak valid.");
  }
  if (buffer.length > MAX_FILE_BYTES) {
    throw new Error("Ukuran file melebihi batas 20 MB.");
  }

  let workbook;
  try {
    workbook = XLSX.read(buffer, { type: "buffer", cellDates: true, raw: true });
  } catch (error) {
    throw new Error(`File ${bucket.label} tidak dapat dibaca: ${error?.message || String(error)}`);
  }

  const sheetName = workbook.SheetNames.includes(TARGET_TAB)
    ? TARGET_TAB
    : workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) throw new Error(`Sheet sumber pada file ${bucket.label} tidak ditemukan.`);

  const matrix = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: null,
    raw: true,
    blankrows: false
  });

  if (matrix.length < 2) {
    throw new Error(`File ${bucket.label} tidak memiliki header dan data.`);
  }

  // Ketiga file memakai baris pertama sebagai header. Dengan demikian data
  // DPD 31–60 dan 61–90 dimulai dari Excel baris 2 (A2), bukan baris 1.
  const sourceHeaders = matrix[0].map(value => String(value ?? "").trim());
  if (sourceHeaders.length < 37 || sourceHeaders.length > 38) {
    throw new Error(`Jumlah kolom ${bucket.label} harus 37 (A:AK) atau 38 (A:AL).`);
  }
  const headers = sourceHeaders.slice(0, 37); // AL / partial_saldo sengaja diabaikan.
  const positions = getHeaderPositions(sourceHeaders);

  const missing = REQUIRED_HEADERS.filter(header => !positions.has(header));
  if (missing.length) {
    throw new Error(`Header wajib tidak ditemukan pada ${bucket.label}: ${missing.join(", ")}.`);
  }

  const regionIndex = positions.get("region_name");
  const loanIndex = positions.get("loan_id");
  const dpdIndex = ["dpd_old", "dpd_new", "dpd"].find(key => positions.has(key));
  if (dpdIndex === undefined) {
    throw new Error(`Kolom dpd_old, dpd_new, atau dpd tidak ditemukan pada ${bucket.label}.`);
  }

  const rows = [];
  const seenLoanIds = new Set();
  const duplicates = [];
  const cutoffs = new Set();
  let nonJatim5 = 0;

  for (let i = 1; i < matrix.length; i++) {
    const source = matrix[i];
    if (isBlankRow(source)) continue;

    if (!normalizeRegion(source[regionIndex])) {
      nonJatim5++;
      throw new Error(
        `File ${bucket.label} berisi baris non-Jawa Timur 5 pada Excel baris ${i + 1}. Upload dibatalkan.`
      );
    }

    const loanId = String(source[loanIndex] ?? "").trim();
    if (!loanId) {
      throw new Error(`loan_id kosong pada ${bucket.label}, Excel baris ${i + 1}.`);
    }
    if (seenLoanIds.has(loanId)) duplicates.push(loanId);
    else seenLoanIds.add(loanId);

    const dpd = getDpdValue(source, positions);
    if (dpd === null || dpd < bucket.min || dpd > bucket.max) {
      throw new Error(
        `Nilai DPD tidak sesuai pada ${bucket.label}, Excel baris ${i + 1}. ` +
        `Rentang yang diizinkan ${bucket.min}–${bucket.max}; nilai terbaca: ${dpd ?? "kosong"}.`
      );
    }

    const cutoff = getCutoff(source, positions);
    if (cutoff) cutoffs.add(cutoff);

    rows.push(source.slice(0, 37).map(toSheetValue));
  }

  if (!rows.length) throw new Error(`Tidak ada baris data valid pada file ${bucket.label}.`);
  if (duplicates.length) {
    throw new Error(
      `Ditemukan ${duplicates.length} loan_id duplikat di dalam file ${bucket.label}. ` +
      `Tidak ada data yang diunggah. Contoh: ${duplicates.slice(0, 5).join(", ")}.`
    );
  }
  if (cutoffs.size !== 1) {
    throw new Error(
      cutoffs.size === 0
        ? `cutoff_bucket kosong pada seluruh data ${bucket.label}.`
        : `File ${bucket.label} memiliki lebih dari satu cutoff_bucket: ${[...cutoffs].join(", ")}.`
    );
  }

  return {
    bucket: bucket.key,
    bucketLabel: bucket.label,
    fileName: String(fileName || `${bucket.key}.xlsx`).slice(0, 180),
    headers,
    rows,
    totalRows: rows.length,
    cutoff: [...cutoffs][0],
    loanIds: [...seenLoanIds],
    contentHash: stableHash({ headers, rows })
  };
}

function inferBucketFromWorkbook(XLSX, buffer) {
  let workbook;
  try { workbook = XLSX.read(buffer, { type: "buffer", cellDates: true, raw: true }); }
  catch { return null; }
  for (const sheetName of workbook.SheetNames) {
    const matrix = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
      header: 1, defval: null, raw: true, blankrows: false
    });
    if (matrix.length < 2) continue;
    const headers = matrix[0].map(value => String(value ?? "").trim());
    const positions = getHeaderPositions(headers);
    if (!["loan_id", "region_name", "area_name", "branch_name"].every(key => positions.has(key))) continue;
    const dpdKey = ["dpd_old", "dpd_new", "dpd"].find(key => positions.has(key));
    if (!dpdKey) continue;
    const dpdIndex = positions.get(dpdKey);
    const regionIndex = positions.get("region_name");
    const observed = new Set();
    for (let i = 1; i < matrix.length; i++) {
      const row = matrix[i];
      if (isBlankRow(row)) continue;
      if (!normalizeRegion(row[regionIndex])) return null;
      const dpd = Number(row[dpdIndex]);
      if (!Number.isFinite(dpd)) return null;
      if (dpd >= 1 && dpd <= 30) observed.add("dpd1_30");
      else if (dpd >= 31 && dpd <= 60) observed.add("dpd31_60");
      else if (dpd >= 61 && dpd <= 90) observed.add("dpd61_90");
      else return null;
    }
    if (observed.size === 1) return BUCKETS.find(item => item.key === [...observed][0]) || null;
  }
  return null;
}

function ensureStagingDir() {
  fs.mkdirSync(STAGING_DIR, { recursive: true, mode: 0o700 });
}

function safeChatKey(chatId) {
  return sha256(String(chatId || "unknown")).slice(0, 32);
}

function batchPaths(chatId) {
  const key = safeChatKey(chatId);
  return {
    dir: path.join(STAGING_DIR, key),
    state: path.join(STAGING_DIR, key, "state.json")
  };
}

function readState(chatId) {
  const paths = batchPaths(chatId);
  if (!fs.existsSync(paths.state)) return null;
  try {
    return JSON.parse(fs.readFileSync(paths.state, "utf8"));
  } catch {
    throw new Error("Data staging DPD 1–90 rusak/tidak dapat dibaca. Tidak ada upload yang dijalankan.");
  }
}

function writeJsonAtomic(filePath, value) {
  const tempPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(tempPath, filePath);
}

function saveBucket(chatId, parsed) {
  ensureStagingDir();
  const paths = batchPaths(chatId);
  fs.mkdirSync(paths.dir, { recursive: true, mode: 0o700 });

  let state = readState(chatId);
  if (!state) {
    state = {
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      cutoff: parsed.cutoff,
      files: {},
      status: "collecting"
    };
  }

  if (state.status === "completed") {
    state = {
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      cutoff: parsed.cutoff,
      files: {},
      status: "collecting"
    };
  }

  if (state.cutoff !== parsed.cutoff) {
    throw new Error(
      `Cutoff tidak sama. Batch tersimpan: ${state.cutoff}; file baru: ${parsed.cutoff}. ` +
      "File ditolak dan snapshot lama tidak disentuh."
    );
  }

  // Urutan penerimaan bebas. Bucket ditentukan dari nilai DPD di isi workbook,
  // sedangkan urutan gabungan tetap ditentukan oleh BUCKETS di loadAndCombine().
  const previous = state.files[parsed.bucket];
  if (previous && previous.contentHash !== parsed.contentHash) {
    throw new Error(
      `${parsed.bucketLabel} sudah pernah diterima dengan isi berbeda. ` +
      "Batch tidak ditimpa otomatis. Minta ulang ketiga file dalam satu batch baru."
    );
  }

  const bucketPath = path.join(paths.dir, `${parsed.bucket}.json`);
  writeJsonAtomic(bucketPath, parsed);
  state.files[parsed.bucket] = {
    fileName: parsed.fileName,
    totalRows: parsed.totalRows,
    contentHash: parsed.contentHash,
    filePath: bucketPath
  };
  state.updatedAt = new Date().toISOString();
  state.status = BUCKETS.every(item => state.files[item.key]) ? "ready" : "collecting";
  writeJsonAtomic(paths.state, state);
  return state;
}

function loadAndCombine(chatId) {
  const state = readState(chatId);
  if (!state || state.status !== "ready") {
    throw new Error("Ketiga file DPD 1–30, 31–60, dan 61–90 belum lengkap.");
  }

  const parsedFiles = BUCKETS.map(bucket => {
    const file = state.files[bucket.key];
    if (!file?.filePath || !fs.existsSync(file.filePath)) {
      throw new Error(`File staging ${bucket.label} tidak ditemukan. Upload dibatalkan.`);
    }
    const parsed = JSON.parse(fs.readFileSync(file.filePath, "utf8"));
    if (parsed.bucket !== bucket.key || parsed.cutoff !== state.cutoff || !Array.isArray(parsed.rows)) {
      throw new Error(`Validasi staging ${bucket.label} gagal. Upload dibatalkan.`);
    }
    return parsed;
  });

  const headers = parsedFiles[0].headers;
  const normalizedHeaders = headers.map(normalizeHeader);
  if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
    throw new Error("Header DPD 1–30 memiliki nama kolom duplikat. Upload dibatalkan.");
  }

  const headerMap = new Map(normalizedHeaders.map((header, index) => [header, index]));
  for (const parsed of parsedFiles.slice(1)) {
    const current = parsed.headers.map(normalizeHeader);
    if (current.length !== normalizedHeaders.length || current.some(header => !headerMap.has(header))) {
      throw new Error(
        `Struktur kolom ${parsed.bucketLabel} tidak sama dengan DPD 1–30. ` +
        "Tidak ada data yang dikirim ke Google Sheets."
      );
    }
  }

  const rows = [];
  const allLoanIds = new Set();
  const counts = {};
  for (const parsed of parsedFiles) {
    const sourceHeaders = parsed.headers.map(normalizeHeader);
    const sourcePositions = new Map(sourceHeaders.map((header, index) => [header, index]));
    for (const row of parsed.rows) {
      const loanId = String(row[sourcePositions.get("loan_id")] ?? "").trim();
      if (allLoanIds.has(loanId)) {
        throw new Error(`loan_id ${loanId} muncul di lebih dari satu bucket DPD. Upload dibatalkan, tidak dilakukan deduplikasi otomatis.`);
      }
      allLoanIds.add(loanId);
      rows.push(normalizedHeaders.map(header => row[sourcePositions.get(header)] ?? ""));
    }
    counts[parsed.bucket] = parsed.totalRows;
  }

  return {
    headers,
    rows,
    totalRows: rows.length,
    cutoff: state.cutoff,
    counts,
    batchHash: stableHash({ headers, rows, cutoff: state.cutoff })
  };
}

async function postJson(url, payload, token) {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ token, ...payload }),
        signal: controller.signal,
        redirect: "follow"
      });
      const bodyText = await response.text();
      let body;
      try {
        body = JSON.parse(bodyText);
      } catch {
        throw new Error(`Apps Script tidak mengembalikan JSON (HTTP ${response.status}).`);
      }
      if (response.status >= 500 && attempt < 3) {
        lastError = new Error(body?.message || `Apps Script HTTP ${response.status}.`);
        continue;
      }
      if (!response.ok || body?.success !== true) {
        const error = new Error(body?.message || body?.error || `Apps Script gagal (HTTP ${response.status}).`);
        error.noRetry = true;
        throw error;
      }
      return body.result || {};
    } catch (error) {
      lastError = error?.name === "AbortError"
        ? new Error("Koneksi Apps Script timeout setelah 120 detik.")
        : error;
      if (error?.noRetry || attempt >= 3) throw lastError;
    } finally {
      clearTimeout(timer);
    }
    await new Promise(resolve => setTimeout(resolve, attempt * 1500));
  }
  throw lastError || new Error("Apps Script gagal setelah percobaan ulang.");
}

async function uploadCombined({ url, token, combined, fileNames }) {
  if (!url || !token) {
    throw new Error("Integrasi DPD 1–90 belum dikonfigurasi. Periksa DPD90_WEBAPP_URL dan DPD90_API_TOKEN di Railway.");
  }

  const uploadId = combined.batchHash.slice(0, 40);
  const chunks = Math.ceil(combined.rows.length / CHUNK_SIZE);

  const begin = await postJson(url, {
    action: "dpd90_begin",
    uploadId,
    targetTab: TARGET_TAB,
    cutoff: combined.cutoff,
    fileNames,
    headers: combined.headers,
    expectedRows: combined.totalRows,
    expectedChunks: chunks,
    bucketCounts: combined.counts,
    batchHash: combined.batchHash
  }, token);

  if (begin.mode !== "FULL_REPLACE_STAGED" || begin.directWrite !== false ||
      begin.targetTab !== TARGET_TAB || begin.accepted !== true) {
    throw new Error("Apps Script belum mengonfirmasi staging FULL REPLACE yang aman. Upload dihentikan.");
  }

  let uploadedRows = 0;
  for (let chunkIndex = 0; chunkIndex < chunks; chunkIndex++) {
    const rows = combined.rows.slice(chunkIndex * CHUNK_SIZE, (chunkIndex + 1) * CHUNK_SIZE);
    const chunkHash = stableHash(rows);
    const result = await postJson(url, {
      action: "dpd90_chunk",
      uploadId,
      chunkIndex,
      chunkHash,
      rows
    }, token);
    uploadedRows += rows.length;
    if (result.receivedRows !== uploadedRows) {
      throw new Error(
        `Verifikasi penerimaan chunk ${chunkIndex + 1} tidak sesuai. ` +
        `Expected ${uploadedRows}, received ${result.receivedRows}.`
      );
    }
  }

  const committed = await postJson(url, {
    action: "dpd90_commit",
    uploadId,
    expectedRows: combined.totalRows,
    expectedChunks: chunks,
    batchHash: combined.batchHash,
    cutoff: combined.cutoff
  }, token);

  if (committed.mode !== "FULL_REPLACE_STAGED" || committed.directWrite !== false ||
      committed.verified !== true || committed.totalWritten !== combined.totalRows ||
      committed.targetTab !== TARGET_TAB || committed.cutoff !== combined.cutoff) {
    throw new Error("Commit DPD 1–90 belum terverifikasi lengkap. VEBS tidak mengirim status berhasil.");
  }

  return {
    ...committed,
    totalRows: combined.totalRows,
    bucketCounts: combined.counts,
    cutoff: combined.cutoff,
    targetTab: TARGET_TAB,
    fileNames
  };
}

/**
 * Detects whether an Excel attachment is one of the three DPD 1–90 source files.
 * Returns { isDpd90: false } for unrelated Excel workbooks.
 */
export function detectDpd90Workbook(XLSX, buffer, fileName = "") {
  const named = getBucketFromName(fileName);
  const inferred = inferBucketFromWorkbook(XLSX, buffer);
  const bucket = inferred || named;
  if (!bucket) return { isDpd90: false };
  if (named && inferred && named.key !== inferred.key) {
    throw new Error(`Nama file menunjukkan ${named.label}, tetapi isi workbook menunjukkan ${inferred.label}. Upload ditolak.`);
  }
  return { isDpd90: true, bucket: bucket.key, bucketLabel: bucket.label, order: bucket.order };
}

/**
 * Stages one DPD workbook per WhatsApp chat. Arrival order is unrestricted;
 * content determines the bucket. The existing Google Sheet is not contacted
 * until all three buckets are present, valid, same-cutoff and unique.
 *
 * Call this for each Excel attachment before the existing Excel handlers.
 */
export async function processDpd90Upload(options) {
  const chatId = options?.chatId;
  if (!chatId) throw new Error("Identitas chat tidak tersedia; file tidak disimpan ke staging.");

  // Baileys dapat menyerahkan beberapa attachment dari satu batch secara paralel.
  // Serialisasi per chat mencegah dua file menimpa state.json pada saat bersamaan.
  const previous = chatQueues.get(chatId) || Promise.resolve();
  const current = previous.catch(() => {}).then(() => processDpd90UploadSerial(options));
  chatQueues.set(chatId, current);
  try {
    return await current;
  } finally {
    if (chatQueues.get(chatId) === current) chatQueues.delete(chatId);
  }
}

async function processDpd90UploadSerial({
  XLSX,
  buffer,
  fileName,
  chatId,
  url = process.env.DPD90_WEBAPP_URL,
  token = process.env.DPD90_API_TOKEN
}) {
  // Klasifikasi memakai isi workbook, bukan urutan pesan atau nama timestamp.
  const detected = detectDpd90Workbook(XLSX, buffer, fileName);
  if (!detected.isDpd90) return { handled: false };

  if (!chatId) throw new Error("Identitas chat tidak tersedia; file tidak disimpan ke staging.");
  const bucket = BUCKETS.find(item => item.key === detected.bucket);
  const parsed = readWorkbook(XLSX, buffer, bucket, fileName);
  const state = saveBucket(chatId, parsed);

  const received = BUCKETS
    .filter(item => state.files[item.key])
    .map(item => item.label);
  const missing = BUCKETS
    .filter(item => !state.files[item.key])
    .map(item => item.label);

  if (state.status !== "ready") {
    return {
      handled: true,
      completed: false,
      staged: true,
      bucket: bucket.key,
      bucketLabel: bucket.label,
      rowCount: parsed.totalRows,
      cutoff: parsed.cutoff,
      received,
      missing,
      message: `File ${bucket.label} valid dan disimpan. Menunggu: ${missing.join(", ")}.`
    };
  }

  // Semua file lengkap. Lakukan validasi gabungan sekali lagi sebelum memulai
  // request ke Apps Script. Tidak ada aksi clear sheet dari modul ini.
  const combined = loadAndCombine(chatId);
  const fileNames = BUCKETS.map(item => state.files[item.key].fileName);
  const result = await uploadCombined({ url, token, combined, fileNames });

  const paths = batchPaths(chatId);
  state.status = "completed";
  state.completedAt = new Date().toISOString();
  state.result = {
    totalRows: result.totalRows,
    cutoff: result.cutoff,
    bucketCounts: result.bucketCounts,
    uploadId: result.uploadId || combined.batchHash.slice(0, 40)
  };
  writeJsonAtomic(paths.state, state);

  return {
    handled: true,
    completed: true,
    staged: false,
    ...result,
    message:
      `Upload DPD 1–90 berhasil diverifikasi. ` +
      `Total ${result.totalRows.toLocaleString("id-ID")} baris; ` +
      `DPD 1–30 ${result.bucketCounts.dpd1_30.toLocaleString("id-ID")}; ` +
      `DPD 31–60 ${result.bucketCounts.dpd31_60.toLocaleString("id-ID")}; ` +
      `DPD 61–90 ${result.bucketCounts.dpd61_90.toLocaleString("id-ID")}; ` +
      `cutoff ${result.cutoff}.`
  };
}

/**
 * Clears only VEBS temporary staging files for one chat. It never touches
 * WhatsApp authentication, memory, or the Google Sheets destination.
 */
export function clearDpd90Staging(chatId) {
  if (!chatId) return false;
  const paths = batchPaths(chatId);
  if (!fs.existsSync(paths.dir)) return false;
  fs.rmSync(paths.dir, { recursive: true, force: true });
  return true;
}
