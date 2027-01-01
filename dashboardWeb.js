// VEBS Dashboard Web — Performance dashboard Regional Jawa Timur 5 (route /dashboard).
// Sumber data (semuanya sudah ada di VEBS, tidak ada input baru):
//   - Snapshot Kp Daily terakhir (/data/kpdaily-latest.json)  -> Disbursement, Area, Point, BP, Pipeline, NTB/ETB.
//   - Target bulanan dari Google Sheets tab "Target [Bulan]"     -> target Area & Point (sama dengan /disb).
//   - Snapshot repayment Current/DPD (/data/vebs-repayment-snapshots.json) -> Loan Paid (RR Current), bila ada.
// Aturan hitung disamakan dengan /disb: Sudah Cair + Menunggu Pencairan dihitung, Gagal Dicairkan dipisah,
// NOA = loan_id unik, periode = disbursement_date, NTB = New Loan, ETB = Subsequent Loan.
// Nilai yang belum punya sumber data (PQI, Revenue, Business Cost, Profit) TIDAK dikarang: dikirim sebagai null.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isValidQrPageToken } from "./qrAuth.js";
import { loadKpDailySnapshot, jakartaToday } from "./disbReport.js";

// Helpers lokal dashboard: tidak mengubah API/aturan modul /disb.
function norm(value) {
  return String(value ?? "").normalize("NFKC").trim().replace(/\\s+/g, " ").toLocaleLowerCase("id-ID");
}
function isJatim5(value) {
  const key = String(value ?? "").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  return ["jawatimur5", "jatim5", "regionaljawatimur5"].includes(key);
}
function targetToJuta(value) {
  const amount = typeof value === "number" ? value : Number(String(value ?? "").replace(/[^\\d]/g, ""));
  if (!Number.isFinite(amount)) return null;
  return amount > 1_000_000 ? amount / 1_000_000 : amount;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASSET_DIR = path.join(HERE, "dashboard");
const ASSETS = new Map([
  ["dashboard.css", "text/css; charset=utf-8"],
  ["dashboard.js", "application/javascript; charset=utf-8"]
]);
const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const COOKIE_NAME = "vebs_dash";

const newBucket = () => ({ n: 0, a: 0 });
const newStats = () => ({ paid: newBucket(), wait: newBucket(), fail: newBucket(), ntb: newBucket(), etb: newBucket(), unk: newBucket() });
const add = (bucket, amount) => { bucket.n++; bucket.a += amount; };
const byName = (a, b) => a.name.localeCompare(b.name, "id-ID", { numeric: true });
const round = (value, digits = 4) => Number.isFinite(value) ? Number(value.toFixed(digits)) : null;

function periodLabel(key) { return `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`; }
function daysInMonth(key) { return new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0)).getUTCDate(); }

export function listPeriods(snapshot) {
  const set = new Set();
  for (const row of snapshot?.rows || []) if (/^\d{4}-\d{2}/.test(row.disbDate || "")) set.add(row.disbDate.slice(0, 7));
  return [...set].sort().reverse();
}

// Ringkasan RR per bucket dari snapshot repayment (Current = "Loan Paid"). null jika belum ada.
export function readRepaymentSummary(filePath) {
  let store;
  try { store = JSON.parse(fs.readFileSync(filePath, "utf8")); } catch { return null; }
  const current = store?.buckets?.current;
  if (!current?.loans?.length) return null;
  const summarize = loans => {
    const byArea = new Map();
    let total = 0, paid = 0;
    for (const loan of loans) {
      total++; if (loan.paid) paid++;
      const key = norm(loan.area || "");
      if (!byArea.has(key)) byArea.set(key, { total: 0, paid: 0 });
      const item = byArea.get(key);
      item.total++; if (loan.paid) item.paid++;
    }
    return {
      total, paid, rr: total ? paid / total : null,
      areas: Object.fromEntries([...byArea].map(([key, v]) => [key, { total: v.total, paid: v.paid, rr: v.total ? v.paid / v.total : null }]))
    };
  };
  const buckets = {};
  for (const key of ["current", "dpd1_30", "dpd31_60", "dpd61_90"]) {
    const saved = store.buckets?.[key];
    if (saved?.loans?.length) buckets[key] = { cutoff: saved.cutoff || null, savedAt: saved.savedAt || null, ...summarize(saved.loans) };
  }
  return { cutoff: current.cutoff || null, savedAt: current.savedAt || null, buckets };
}

export function buildDashboardData({ snapshot, targetRows = [], targetError = null, repayment = null, period = null, now = new Date() }) {
  const periods = listPeriods(snapshot);
  const currentMonth = jakartaToday(now).slice(0, 7);
  const key = /^\d{4}-\d{2}$/.test(period || "") && periods.includes(period) ? period : (periods.includes(currentMonth) ? currentMonth : periods[0] || currentMonth);
  const days = daysInMonth(key);
  const savedDate = snapshot?.savedAt ? jakartaToday(new Date(snapshot.savedAt)) : null;
  const elapsed = !savedDate ? 0 : savedDate.slice(0, 7) === key ? Number(savedDate.slice(8, 10)) : savedDate > `${key}-31` ? days : 0;
  const hasBp = (snapshot?.rows || []).some(row => Object.prototype.hasOwnProperty.call(row, "bp"));

  // Target (juta -> rupiah). Area = penjumlahan target seluruh Point-nya (sama dengan /disb).
  const areas = new Map();
  const getArea = name => {
    const k = norm(name);
    if (!areas.has(k)) areas.set(k, { name, target: null, noa: 0, amount: 0, st: newStats(), points: new Map() });
    return areas.get(k);
  };
  const getPoint = (area, name) => {
    const k = norm(name);
    if (!area.points.has(k)) area.points.set(k, { name, target: null, noa: 0, amount: 0, st: newStats(), bps: new Map() });
    return area.points.get(k);
  };
  let hasTarget = false;
  for (const row of targetRows || []) {
    if (!isJatim5(row.regional)) continue;
    const areaName = String(row.area ?? "").trim(), pointName = String(row.branch ?? "").trim();
    const juta = targetToJuta(row.target_branch);
    if (!areaName || !pointName || !Number.isFinite(juta) || juta <= 0) continue;
    const area = getArea(areaName), point = getPoint(area, pointName);
    point.target = juta * 1e6;
    area.target = (area.target ?? 0) + juta * 1e6;
    hasTarget = true;
  }

  const daily = new Map();
  const bpMap = new Map();
  const total = { target: null, noa: 0, amount: 0, st: newStats() };
  let approveMin = null, approveMax = null, rowsInPeriod = 0, rowsWithoutBp = 0;
  for (const r of snapshot?.rows || []) {
    if ((r.disbDate || "").slice(0, 7) !== key) continue;
    rowsInPeriod++;
    const status = norm(r.status);
    const amount = Number.isFinite(r.plafond) ? r.plafond : 0;
    const area = getArea(r.area || "Tanpa Area"), point = getPoint(area, r.point || "Tanpa Point");
    if (r.approveDate) { if (!approveMin || r.approveDate < approveMin) approveMin = r.approveDate; if (!approveMax || r.approveDate > approveMax) approveMax = r.approveDate; }
    const bpName = hasBp ? (String(r.bp || "").trim() || "Tanpa BP") : null;
    if (hasBp && bpName === "Tanpa BP") rowsWithoutBp++;
    let bp = null;
    if (hasBp) {
      const bpKey = `${norm(area.name)}|${norm(point.name)}|${norm(bpName)}`;
      if (!bpMap.has(bpKey)) bpMap.set(bpKey, { name: bpName, area: area.name, point: point.name, noa: 0, amount: 0, st: newStats() });
      bp = bpMap.get(bpKey);
    }
    const targets = [area.st, point.st, total.st, ...(bp ? [bp.st] : [])];
    if (status === "gagal dicairkan") { for (const st of targets) add(st.fail, amount); continue; }
    if (status !== "sudah cair" && status !== "menunggu pencairan") continue;
    if (!Number.isFinite(r.plafond)) continue;
    area.noa++; area.amount += amount; point.noa++; point.amount += amount; total.noa++; total.amount += amount;
    if (bp) { bp.noa++; bp.amount += amount; }
    const statusKey = status === "sudah cair" ? "paid" : "wait";
    const cycle = norm(r.cycle);
    const cycleKey = cycle === "new loan" ? "ntb" : cycle === "subsequent loan" ? "etb" : "unk";
    for (const st of targets) { add(st[statusKey], amount); add(st[cycleKey], amount); }
    const day = daily.get(r.disbDate) || { date: r.disbDate, noa: 0, amount: 0 };
    day.noa++; day.amount += amount; daily.set(r.disbDate, day);
  }
  if (hasTarget) total.target = [...areas.values()].reduce((s, a) => s + (a.target || 0), 0);

  const finish = (unit, extra = {}) => ({
    name: unit.name, target: unit.target, noa: unit.noa, amount: unit.amount, st: unit.st,
    ach: unit.target ? unit.amount / unit.target : null,
    gap: unit.target !== null ? unit.target - unit.amount : null,
    ...extra
  });
  const repAreas = repayment?.buckets?.current?.areas || {};
  const areaList = [...areas.values()].sort(byName).map(area => {
    const bpsOfArea = [...bpMap.values()].filter(bp => norm(bp.area) === norm(area.name));
    return finish(area, {
      loanPaid: repAreas[norm(area.name)] || null,
      points: [...area.points.values()].sort(byName).map(point => finish(point, {
        bpCount: bpsOfArea.filter(bp => norm(bp.point) === norm(point.name) && bp.noa > 0).length
      }))
    });
  });
  const bpList = [...bpMap.values()].filter(bp => bp.noa > 0 || bp.st.fail.n > 0).sort((a, b) => b.amount - a.amount || byName(a, b))
    .map(bp => ({ name: bp.name, area: bp.area, point: bp.point, noa: bp.noa, amount: bp.amount, st: bp.st }));

  const dailyList = [...daily.values()].sort((a, b) => a.date.localeCompare(b.date));
  const paceTarget = total.target !== null && elapsed > 0 ? total.target * elapsed / days : null;
  const forecast = elapsed > 0 ? total.amount / elapsed * days : null;

  return {
    meta: {
      region: "Jawa Timur 5", regionShort: "Jatim 5", period: key, periodLabel: periodLabel(key), periods: periods.map(p => ({ key: p, label: periodLabel(p) })),
      daysInMonth: days, elapsedDays: elapsed, asOfDate: savedDate,
      source: { fileName: snapshot?.fileName || "", savedAt: snapshot?.savedAt || null, rowCount: snapshot?.rowCount ?? (snapshot?.rows || []).length },
      rowsInPeriod, rowsWithoutBp, hasBp, hasTarget, targetError: hasTarget ? null : (targetError || null),
      approveRange: approveMin ? { from: approveMin, to: approveMax } : null,
      generatedAt: now.toISOString()
    },
    total: { target: total.target, noa: total.noa, amount: total.amount, st: total.st,
      ach: total.target ? total.amount / total.target : null, gap: total.target !== null ? total.target - total.amount : null,
      paceTarget, paceAch: paceTarget ? total.amount / paceTarget : null,
      forecast, forecastAch: forecast !== null && total.target ? forecast / total.target : null },
    areas: areaList,
    bps: hasBp ? bpList : null,
    daily: dailyList,
    loanPaid: repayment ? {
      cutoff: repayment.cutoff, savedAt: repayment.savedAt,
      regional: repayment.buckets.current ? { total: repayment.buckets.current.total, paid: repayment.buckets.current.paid, rr: round(repayment.buckets.current.rr, 6) } : null,
      buckets: Object.fromEntries(Object.entries(repayment.buckets).map(([k, v]) => [k, { total: v.total, paid: v.paid, rr: round(v.rr, 6), cutoff: v.cutoff }]))
    } : null,
    // Belum ada sumber data di VEBS untuk indikator ini -> tidak dikarang.
    unavailable: { pqi: true, revenue: true, businessCost: true, profit: true, pipelineInput: true, bpTarget: true }
  };
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* cookie rusak diabaikan */ } }
  }
  return out;
}

export function registerDashboardRoutes(app, { token, snapshotPath, getTargetRows, getKpDailySnapshot, repaymentPath, botName = "VEBS" }) {
  const targetCache = new Map();
  const targetsFor = async period => {
    const cached = targetCache.get(period);
    if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached;
    let entry;
    try { entry = { at: Date.now(), rows: await getTargetRows(period), error: null }; }
    catch (error) { entry = { at: Date.now() - 4 * 60 * 1000, rows: [], error: String(error?.message || error).slice(0, 200) }; }
    targetCache.set(period, entry);
    return entry;
  };
  const authorized = req => isValidQrPageToken(parseCookies(req.headers.cookie)[COOKIE_NAME], token);
  const deny = (res, code, text) => res.status(code).set("Cache-Control", "no-store").type("text").send(text);

  app.get("/dashboard", (req, res) => {
    if (!token) return deny(res, 503, "Dashboard belum aktif. Isi variable DASHBOARD_TOKEN (atau QR_PAGE_TOKEN) di Railway.");
    res.set("Referrer-Policy", "no-referrer");
    if (typeof req.query.token === "string" && isValidQrPageToken(req.query.token, token)) {
      const secure = req.secure || String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";
      res.append("Set-Cookie", `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/dashboard; HttpOnly; SameSite=Strict; Max-Age=${7 * 24 * 3600}${secure ? "; Secure" : ""}`);
      return res.redirect(302, "/dashboard");
    }
    if (!authorized(req)) return deny(res, 401, "Unauthorized. Buka /dashboard?token=<token> sekali untuk masuk.");
    res.set("Cache-Control", "no-store").type("html").send(fs.readFileSync(path.join(ASSET_DIR, "index.html"), "utf8").replace("{{BOT_NAME}}", String(botName).replace(/[<>&"]/g, "")));
  });

  app.get("/dashboard/assets/:file", (req, res) => {
    const type = ASSETS.get(req.params.file);
    if (!type) return deny(res, 404, "Not found");
    res.set("Cache-Control", "no-cache").type(type).send(fs.readFileSync(path.join(ASSET_DIR, req.params.file)));
  });

  app.get("/dashboard/data", async (req, res) => {
    if (!token) return deny(res, 503, "Dashboard belum aktif.");
    if (!authorized(req)) return deny(res, 401, "Unauthorized");
    res.set("Cache-Control", "no-store").set("Referrer-Policy", "no-referrer");
    try {
      const savedSnapshot = loadKpDailySnapshot(snapshotPath);
      const now = new Date();
      const wanted = typeof req.query.period === "string" ? req.query.period : null;
      const savedPeriods = listPeriods(savedSnapshot);
      const requestedPeriod = wanted || savedPeriods[0] || jakartaToday(now).slice(0, 7);
      let snapshot = savedSnapshot;
      let sheetSourceError = null;
      if (typeof getKpDailySnapshot === "function") {
        try {
          const liveSnapshot = await getKpDailySnapshot(requestedPeriod);
          if (liveSnapshot && liveSnapshot.rows && liveSnapshot.rows.length) snapshot = liveSnapshot;
        } catch (error) {
          sheetSourceError = String(error && (error.message || error) || error).slice(0, 220);
          console.warn("[DASHBOARD] Google Sheets Kp Daily tidak terbaca; memakai snapshot lokal bila tersedia:", sheetSourceError);
        }
      }
      if (!snapshot) return res.status(200).json({ empty: true, message: sheetSourceError || "Belum ada data Kp Daily dari Google Sheets maupun snapshot lokal." });
      const probe = buildDashboardData({ snapshot, period: requestedPeriod, now });
      const targets = await targetsFor(probe.meta.period);
      const data = buildDashboardData({ snapshot, targetRows: targets.rows, targetError: targets.error, repayment: repaymentPath ? readRepaymentSummary(repaymentPath) : null, period: probe.meta.period, now });
      if (sheetSourceError) data.meta.sourceFallbackWarning = sheetSourceError;
      res.json(data);
    } catch (error) {
      console.error("[DASHBOARD] Gagal membuat data:", error?.message || String(error));
      res.status(500).json({ error: "Data dashboard gagal dibuat. Periksa Railway Logs." });
    }
  });
}