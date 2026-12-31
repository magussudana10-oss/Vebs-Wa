// Narrow natural-language intent routing for the existing Disbursement report handler.
const DISBURSEMENT_TERMS = /\b(disbursement|disb|pencairan|pencair|dicairkan|cair)\b/i;
const TODAY_TERMS = /\b(hari ini|hari\s+ini|today|sekarang|per\s*hari\s+ini|hari\s+ini\s+tadi)\b/i;
const MONTH_TERMS = /\b(bulan ini|bulan berjalan|bulan sekarang|month to date|mtd|bulanan|bulan ini)\b/i;

function normalizeText(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, " ")
    .toLocaleLowerCase("id-ID")
    .replace(/[，。！？]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function validIsoDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day;
}

/**
 * Returns {mode:"today"|"all"|"date:YYYY-MM-DD"} only for explicit
 * Disbursement/pencairan questions. Returns null for unrelated questions.
 */
export function classifyDisbursementIntent(input) {
  const text = normalizeText(input);
  if (!text || !DISBURSEMENT_TERMS.test(text)) return null;

  const dateMatch = text.match(/\b(0?[1-9]|[12]\d|3[01])[-/.](0?[1-9]|1[0-2])[-/.](\d{4})\b/);
  if (dateMatch) {
    const day = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const year = Number(dateMatch[3]);
    if (!validIsoDate(year, month, day)) return { mode: "invalid-date" };
    return { mode: `date:${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` };
  }

  if (TODAY_TERMS.test(text)) return { mode: "today" };
  if (MONTH_TERMS.test(text) || /\b(bulan|monthly|month)\b/.test(text)) return { mode: "all" };

  // A short, direct question about current disbursement without a stated period
  // uses the monthly report, never an assumed "today" figure.
  if (/\b(berapa|total|realisasi|pencapaian|laporan|report|analisa|analisis|kinerja|status|progress|progres)\b/.test(text)) {
    return { mode: "all" };
  }
  return null;
}
