import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { detectCurrentWorkbook } from "../currentAutoUpload.js";
import { detectKpDailyWorkbook } from "../kpDailyUpload.js";
import { detectNtbRejectWorkbook } from "../ntbRejectUpload.js";
import { detectDpd90Workbook } from "../dpd90AutoUpload.js";

function workbookBuffer(sheetName, matrix) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(matrix), sheetName);
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}

const currentHeaders = Array.from({ length: 37 }, (_, i) => "column_" + (i + 1));
Object.assign(currentHeaders, {});
currentHeaders[0] = "region_name";
currentHeaders[1] = "area_name";
currentHeaders[2] = "branch_name";
currentHeaders[3] = "loan_id";
currentHeaders[4] = "customer_number";
currentHeaders[5] = "dpd_old";
currentHeaders[6] = "is_loan_restructured";
currentHeaders[7] = "payment_min_1x";
currentHeaders[8] = "cutoff_bucket";
currentHeaders[9] = "loan_state";

test("Current parser enforces Jatim 5, DPD 0 and fixed A:AK output", () => {
  const valid = workbookBuffer("Sheet1", [
    currentHeaders,
    ["Jawa Timur 5", "Area A", "Point A", "LN-1", "C-1", 0, false, true, "2026-12-30", "active"]
  ]);
  const parsed = detectCurrentWorkbook(XLSX, valid);
  assert.equal(parsed.totalRows, 1);
  assert.equal(parsed.rows[0].length, 37);
  assert.equal(parsed.rows[0][3], "LN-1");

  const invalidDpd = workbookBuffer("Sheet1", [
    currentHeaders,
    ["Jawa Timur 5", "Area A", "Point A", "LN-2", "C-2", 1, false, true, "2026-12-30", "active"]
  ]);
  assert.throws(() => detectCurrentWorkbook(XLSX, invalidDpd), /dpd_old kosong atau bukan 0/);

  const invalidRegion = workbookBuffer("Sheet1", [
    currentHeaders,
    ["Jawa Timur 1", "Area A", "Point A", "LN-3", "C-3", 0, false, true, "2026-12-30", "active"]
  ]);
  assert.throws(() => detectCurrentWorkbook(XLSX, invalidRegion), /bukan Regional Jawa Timur 5/);
});

test("KP Daily parser filters to Jatim 5 and rejects duplicate loan IDs", () => {
  const headers = ["regional","area","branch","customer_number","customer_name","loan_id","ketua_majelis","majelis_id","majelis","hari_pelayanan","plafond","disbursement_date","month","loan_cycle","tanggal_approve_uk","nik_bp","bp","status_cair","product_type","phone_no","tenor","kecamatan","kategori_cycle","sudah_top_up","sudah_apply","sudah_approve","mitra_score","mitra_score_bin","flag_mitra_score","bank_name"];
  const valid = workbookBuffer("Data", [
    headers,
    ["Jawa Timur 5","Area A","Point A","C-1","Mitra 1","LN-1","","","","",1000000,"2026-12-01","Dec",1,"2026-11-30","","BP A","Cair","","",12,"","","","","","","","",""],
    ["Jawa Timur 1","Area B","Point B","C-2","Mitra 2","LN-2","","","","",1000000,"2026-12-01","Dec",1,"2026-11-30","","BP B","Cair","","",12,"","","","","","","","",""]
  ]);
  const parsed = detectKpDailyWorkbook(XLSX, valid);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0][5], "LN-1");

  const duplicate = workbookBuffer("Data", [
    headers,
    ["Jawa Timur 5","Area A","Point A","C-1","Mitra 1","LN-1"],
    ["Jawa Timur 5","Area A","Point A","C-2","Mitra 2","LN-1"]
  ]);
  assert.throws(() => detectKpDailyWorkbook(XLSX, duplicate), /Loan ID duplikat/);
});

test("NTB Reject parser requires the 18-column schema and preserves row count", () => {
  const headers = ["created_date","created_date_weekly","created_date_monthly","region_name","area_name","branch_name","customer_number","reject_type","reject_reason","principal_amount","col_k","col_l","col_m","col_n","col_o","col_p","col_q","col_r"];
  const buffer = workbookBuffer("Sheet1", [headers, ["2026-12-01","W49","Dec","Jawa Timur 5","Area A","Point A","C-1","Dokumen","Tidak lengkap",1000000,"","","","","","","",""]]);
  const parsed = detectNtbRejectWorkbook(XLSX, buffer);
  assert.equal(parsed.totalRows, 1);
  assert.equal(parsed.rows[0].length, 18);
  assert.equal(parsed.rows[0][6], "C-1");
  assert.equal(detectNtbRejectWorkbook(XLSX, buffer, { detectOnly: true }).isNtbReject, true);
});

test("DPD filename detection maps each bucket and ignores unrelated workbooks", () => {
  assert.equal(detectDpd90Workbook("DPD 1-30.xlsx").bucket, "dpd1_30");
  assert.equal(detectDpd90Workbook("DPD 31-60.xlsx").bucket, "dpd31_60");
  assert.equal(detectDpd90Workbook("DPD 61-90.xlsx").bucket, "dpd61_90");
  assert.equal(detectDpd90Workbook("KP Daily.xlsx").isDpd90, false);
});
