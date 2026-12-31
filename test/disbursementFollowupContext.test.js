import test from "node:test";
import assert from "node:assert/strict";
import { formatDisbursementFollowupContext } from "../disbursementFollowupContext.js";

const sample = {
  mode: "all",
  monthLabel: "Desember 2026",
  hasTarget: true,
  source: { fileName: "KP Daily 31 Desember.xlsx", savedAt: "2026-12-31T08:51:00.000Z" },
  total: { noa: 6980, amount: 36942200000, target: 50105000000 },
  areas: [
    { name: "Area Alpha", amount: 1200000000, noa: 200, target: 5000, points: [
      { name: "Point A", amount: 100000000, noa: 10, target: 1000 },
      { name: "Point B", amount: 1100000000, noa: 190, target: 4000 }
    ] },
    { name: "Area Beta", amount: 2000000000, noa: 300, target: 10000, points: [
      { name: "Point C", amount: 2000000000, noa: 300, target: 10000 }
    ] }
  ]
};

test("includes source, complete area/point details and low-achievement rankings", () => {
  const context = formatDisbursementFollowupContext(sample);
  assert.match(context, /KP Daily 31 Desember\.xlsx/);
  assert.match(context, /Area Alpha/);
  assert.match(context, /Point A/);
  assert.match(context, /POINT Point A \(Area Alpha\)/);
  assert.match(context, /AREA Area Alpha/);
  assert.match(context, /achievement/);
  assert.match(context, /jangan mengarang penyebab/i);
});

test("daily report context does not claim monthly target achievement", () => {
  const daily = formatDisbursementFollowupContext({
    ...sample,
    mode: "today",
    reportDate: "2026-12-31",
    hasTarget: false
  });
  assert.match(daily, /tanggal_approve_uk/);
  assert.match(daily, /tidak mempunyai target\/achievement bulanan/);
  assert.match(daily, /ranking volume harian/);
});
