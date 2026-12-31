import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import * as XLSX from "xlsx";

function makeWorkbook(bucket, dpd) {
  const headers = Array.from({ length: 37 }, (_, i) => "column_" + (i + 1));
  headers[0] = "region_name";
  headers[1] = "area_name";
  headers[2] = "branch_name";
  headers[3] = "loan_id";
  headers[4] = "dpd_old";
  headers[5] = "cutoff_bucket";
  const row = Array(37).fill("");
  row[0] = "Jawa Timur 5";
  row[1] = "Area Test";
  row[2] = "Point Test";
  row[3] = "LOAN-" + bucket;
  row[4] = dpd;
  row[5] = "2026-12-30";
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([headers, row]), "Sheet1");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }).toString("base64");
}

function runSeparateProcess(stagingDir, fileName, bucketHint, base64) {
  const script = `
    import * as XLSX from "xlsx";
    import { processDpd90Upload } from "./dpd90AutoUpload.js";
    const result = await processDpd90Upload({
      XLSX,
      buffer: Buffer.from(process.env.TEST_BUFFER, "base64"),
      fileName: process.env.TEST_FILE,
      chatId: "restart-recovery-chat",
      bucketHint: process.env.TEST_BUCKET
    });
    process.stdout.write(JSON.stringify(result));
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      ...process.env,
      DPD90_STAGING_DIR: stagingDir,
      TEST_BUFFER: base64,
      TEST_FILE: fileName,
      TEST_BUCKET: bucketHint
    }
  });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  return JSON.parse(child.stdout);
}

test("DPD bucket staging survives independent Node process restarts", () => {
  const stagingDir = mkdtempSync(path.join(tmpdir(), "vebs-dpd-restart-"));
  try {
    const first = runSeparateProcess(stagingDir, "DPD 1-30.xlsx", "dpd1_30", makeWorkbook("1-30", 15));
    assert.equal(first.completed, false);
    assert.deepEqual(first.received, ["DPD 1–30"]);
    assert.deepEqual(first.missing, ["DPD 31–60", "DPD 61–90"]);

    // A new Node process represents Railway restarting between uploads.
    const second = runSeparateProcess(stagingDir, "DPD 31-60.xlsx", "dpd31_60", makeWorkbook("31-60", 45));
    assert.equal(second.completed, false);
    assert.deepEqual(second.received, ["DPD 1–30", "DPD 31–60"]);
    assert.deepEqual(second.missing, ["DPD 61–90"]);
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
});
