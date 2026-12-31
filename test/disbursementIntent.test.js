import test from "node:test";
import assert from "node:assert/strict";
import { classifyDisbursementIntent } from "../disbursementIntent.js";

test("routes explicit today disbursement questions to daily report", () => {
  assert.deepEqual(classifyDisbursementIntent("Berapa disbursement perhari ini VEBS"), { mode: "today" });
  assert.deepEqual(classifyDisbursementIntent("total pencairan hari ini berapa"), { mode: "today" });
});

test("routes explicit month-to-date questions to monthly report", () => {
  assert.deepEqual(classifyDisbursementIntent("Bagaimana pencapaian disbursement bulan ini?"), { mode: "all" });
  assert.deepEqual(classifyDisbursementIntent("Berapa total pencairan?"), { mode: "all" });
});

test("routes explicit calendar date to date report", () => {
  assert.deepEqual(classifyDisbursementIntent("disbursement tanggal 01-12-2026"), { mode: "date:2026-12-01" });
});

test("does not intercept unrelated performance questions", () => {
  assert.equal(classifyDisbursementIntent("Vebs analisa Jatim 5 saat ini seperti apa?"), null);
  assert.equal(classifyDisbursementIntent("Bagaimana produktivitas BP minggu ini?"), null);
});

test("does not silently reinterpret an invalid calendar date", () => {
  assert.deepEqual(classifyDisbursementIntent("disbursement tanggal 31-02-2026"), { mode: "invalid-date" });
});
