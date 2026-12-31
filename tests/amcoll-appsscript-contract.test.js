import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../Code.gs", import.meta.url), "utf8");

test("AMCOLL validates token before taking the script lock", () => {
  const tokenCheck = source.indexOf("constantTimeEqual_(String(body.token), String(expected))");
  const lock = source.indexOf("LockService.getScriptLock()");
  assert.ok(tokenCheck >= 0 && lock > tokenCheck);
});

test("AMCOLL serializes batch and single report writes under one script lock", () => {
  const lock = source.indexOf("lock.waitLock(30000)");
  const batch = source.indexOf("if (Array.isArray(body.reports))");
  const single = source.indexOf("const result = recordReport_(body)");
  const finallyRelease = source.indexOf("lock.releaseLock()");
  assert.ok(lock >= 0 && batch > lock && single > batch && finallyRelease > single);
});

test("AMCOLL checks WhatsApp message id and duplicate amount before append", () => {
  const idempotency = source.indexOf("const reportId = clean_(body.whatsapp_message_id)");
  const duplicateCheck = source.indexOf("return { ok: false, code: 'DUPLICATE'");
  const append = source.indexOf("dest.getRange(nextRow, 1, 1, AMOUNT_COLUMN).setValues([rowValues])");
  assert.ok(idempotency >= 0 && duplicateCheck > idempotency && append > duplicateCheck);
  assert.match(source, /VEBS_MESSAGE_ID=/);
});

test("AMCOLL verifies written amount after flush before returning success", () => {
  const append = source.indexOf("dest.getRange(nextRow, 1, 1, AMOUNT_COLUMN).setValues([rowValues])");
  const flush = source.indexOf("SpreadsheetApp.flush()", append);
  const verify = source.indexOf("const verify =", flush);
  const success = source.indexOf("code: 'SUCCESS'", verify);
  assert.ok(append >= 0 && flush > append && verify > flush && success > verify);
});
