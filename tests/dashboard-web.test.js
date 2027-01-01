import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import { buildDashboardData, registerDashboardRoutes, readRepaymentSummary } from "../dashboardWeb.js";
import { buildDisbSummary, saveKpDailySnapshot } from "../disbReport.js";

const row = (loanId, area, point, plafond, status, disbDate, cycle, bp) => ({ loanId, area, point, plafond, status, disbDate, approveDate: "2026-12-01", cycle, bp });
const snapshot = {
  version: 1, fileName: "kp.xlsx", savedAt: "2026-12-08T03:00:00.000Z", rowCount: 6,
  rows: [
    row("1", "Jember", "Ajung", 5_000_000, "Sudah Cair", "2026-12-02", "New Loan", "Ani"),
    row("2", "Jember", "Ajung", 3_000_000, "Menunggu Pencairan", "2026-12-03", "Subsequent Loan", "Ani"),
    row("3", "Jember", "Balung", 2_000_000, "Menunggu Pencairan", "2026-12-03", "Subsequent Loan", "Budi"),
    row("4", "Jember", "Balung", 9_000_000, "Gagal Dicairkan", "2026-12-04", "New Loan", "Budi"),
    row("5", "Lumajang", "Senduro", 4_000_000, "Sudah Cair", "2026-12-05", "Subsequent Loan", ""),
    row("6", "Lumajang", "Senduro", 1_000_000, "Sudah Cair", "2026-11-30", "New Loan", "Cici")
  ]
};
const targets = [
  { regional: "Jawa Timur 5", area: "Jember", branch: "Ajung", target_branch: 20_000_000 },
  { regional: "Jawa Timur 5", area: "Jember", branch: "Balung", target_branch: 10_000_000 },
  { regional: "Jawa Timur 5", area: "Lumajang", branch: "Senduro", target_branch: 10_000_000 },
  { regional: "Jawa Timur 4", area: "Gresik", branch: "Menganti", target_branch: 99_000_000 }
];

test("dashboard memakai aturan hitung yang sama dengan /disb", () => {
  const now = new Date("2026-12-08T03:00:00.000Z");
  const dash = buildDashboardData({ snapshot, targetRows: targets, period: "2026-12", now });
  const disb = buildDisbSummary(snapshot, "all", now, targets);
  assert.equal(dash.total.noa, disb.total.noa);
  assert.equal(dash.total.amount, disb.total.amount);
  assert.equal(dash.total.target, disb.total.target * 1e6);
  for (const area of dash.areas) {
    const ref = disb.areas.find(a => a.name === area.name);
    assert.equal(area.noa, ref.noa); assert.equal(area.amount, ref.amount); assert.equal(area.target, ref.target * 1e6);
    assert.equal(area.st.ntb.n, ref.st.ntb.n); assert.equal(area.st.etb.n, ref.st.etb.n);
    for (const point of area.points) assert.equal(point.amount, ref.points.find(p => p.name === point.name).amount);
  }
});

test("dashboard: angka, Gagal terpisah, periode, BP, dan indikator tanpa sumber", () => {
  const dash = buildDashboardData({ snapshot, targetRows: targets, period: "2026-12", now: new Date("2026-12-08T03:00:00.000Z") });
  assert.equal(dash.total.noa, 4); assert.equal(dash.total.amount, 14_000_000);
  assert.equal(dash.total.st.fail.n, 1); assert.equal(dash.total.st.fail.a, 9_000_000);
  assert.equal(dash.total.target, 40_000_000); assert.equal(dash.areas.find(a => a.name === "Jember").target, 30_000_000);
  assert.equal(dash.meta.rowsInPeriod, 5); assert.equal(dash.meta.elapsedDays, 8);
  assert.equal(Math.round(dash.total.forecast), 14_000_000 / 8 * 31);
  assert.equal(dash.areas.some(a => a.name === "Gresik"), false);
  assert.equal(dash.bps.find(b => b.name === "Ani").noa, 2);
  assert.ok(dash.bps.some(b => b.name === "Tanpa BP"));
  assert.equal(dash.unavailable.pqi, true); assert.equal(dash.total.st.ntb.n + dash.total.st.etb.n, 4);
  assert.deepEqual(dash.meta.periods.map(p => p.key), ["2026-12", "2026-11"]);
});

test("dashboard tetap jalan tanpa target dan tanpa kolom BP (snapshot lama)", () => {
  const old = { ...snapshot, rows: snapshot.rows.map(({ bp, ...rest }) => rest) };
  const dash = buildDashboardData({ snapshot: old, targetRows: [], targetError: "tab kosong", period: "2026-12", now: new Date("2026-12-08T03:00:00.000Z") });
  assert.equal(dash.meta.hasTarget, false); assert.equal(dash.total.target, null); assert.equal(dash.total.ach, null);
  assert.equal(dash.bps, null); assert.equal(dash.meta.targetError, "tab kosong"); assert.equal(dash.total.amount, 14_000_000);
});

test("Loan Paid dibaca dari snapshot repayment Current", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dash-rr-"));
  const file = path.join(dir, "rr.json");
  fs.writeFileSync(file, JSON.stringify({ buckets: { current: { cutoff: "2026-12-06", savedAt: "2026-12-07T01:00:00Z", loans: [
    { loanId: "a", area: "Jember", paid: true }, { loanId: "b", area: "Jember", paid: false }, { loanId: "c", area: "Lumajang", paid: true }] } } }));
  const rep = readRepaymentSummary(file);
  assert.equal(rep.buckets.current.paid, 2); assert.equal(rep.buckets.current.areas.jember.rr, 0.5);
  const dash = buildDashboardData({ snapshot, targetRows: targets, repayment: rep, period: "2026-12", now: new Date("2026-12-08T03:00:00.000Z") });
  assert.equal(dash.areas.find(a => a.name === "Jember").loanPaid.rr, 0.5);
  assert.equal(readRepaymentSummary(path.join(dir, "tidak-ada.json")), null);
});

test("route dashboard: wajib token, cookie HttpOnly, data JSON", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dash-web-"));
  const snapshotPath = path.join(dir, "kp.json");
  saveKpDailySnapshot(snapshot, snapshotPath);
  const app = express();
  registerDashboardRoutes(app, { token: "rahasia-123", snapshotPath, repaymentPath: path.join(dir, "none.json"), getTargetRows: async () => targets });
  const off = express();
  registerDashboardRoutes(off, { token: "", snapshotPath, getTargetRows: async () => [] });
  const server = await new Promise(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  const offServer = await new Promise(resolve => { const s = off.listen(0, "127.0.0.1", () => resolve(s)); });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(`${base}/dashboard`)).status, 401);
    assert.equal((await fetch(`${base}/dashboard/data`)).status, 401);
    assert.equal((await fetch(`${base}/dashboard?token=salah`, { redirect: "manual" })).status, 401);
    const login = await fetch(`${base}/dashboard?token=rahasia-123`, { redirect: "manual" });
    assert.equal(login.status, 302);
    const cookie = login.headers.get("set-cookie");
    assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/);
    const sid = cookie.split(";")[0];
    const page = await fetch(`${base}/dashboard`, { headers: { cookie: sid } });
    assert.equal(page.status, 200); assert.match(await page.text(), /Dashboard Performance Jatim 5/);
    const data = await (await fetch(`${base}/dashboard/data`, { headers: { cookie: sid } })).json();
    assert.equal(data.total.noa, 4); assert.equal(data.meta.hasTarget, true);
    assert.equal((await fetch(`${base}/dashboard/assets/dashboard.js`)).status, 200);
    assert.equal((await fetch(`${base}/dashboard/assets/..%2Fserver.js`)).status, 404);
    assert.equal((await fetch(`http://127.0.0.1:${offServer.address().port}/dashboard`)).status, 503);
  } finally { server.close(); offServer.close(); }
});