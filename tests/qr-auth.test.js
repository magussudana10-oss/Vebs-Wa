import test from "node:test";
import assert from "node:assert/strict";
import { isValidQrPageToken } from "../qrAuth.js";

test("QR token accepts the exact configured token", () => {
  assert.equal(isValidQrPageToken("secret-token", "secret-token"), true);
});

test("QR token rejects mismatches and malformed values", () => {
  assert.equal(isValidQrPageToken("wrong-token", "secret-token"), false);
  assert.equal(isValidQrPageToken("", "secret-token"), false);
  assert.equal(isValidQrPageToken(undefined, "secret-token"), false);
  assert.equal(isValidQrPageToken(["secret-token"], "secret-token"), false);
  assert.equal(isValidQrPageToken("secret-token", ""), false);
});

test("QR token comparison handles UTF-8 tokens", () => {
  assert.equal(isValidQrPageToken("kunci-aman-🔐", "kunci-aman-🔐"), true);
  assert.equal(isValidQrPageToken("kunci-aman", "kunci-aman-🔐"), false);
});
