import test from "node:test";
import assert from "node:assert/strict";
import { normalizeJid, getOwnerIdentityCandidates, hasExactOwnerIdentity } from "../ownerAuth.js";

test("normalizes phone, legacy c.us, and device-suffixed PN JIDs", () => {
  assert.equal(normalizeJid("628123456789"), "628123456789@s.whatsapp.net");
  assert.equal(normalizeJid("628123456789@c.us"), "628123456789@s.whatsapp.net");
  assert.equal(normalizeJid("628123456789:12@s.whatsapp.net"), "628123456789@s.whatsapp.net");
});

test("does not rewrite LID identifiers or infer identity from names", () => {
  assert.equal(normalizeJid("12345@lid"), "12345@lid");
  assert.equal(normalizeJid("Magus Sudana"), "magus sudana");
  assert.equal(hasExactOwnerIdentity("628123456789@s.whatsapp.net", { key: { participant: "12345@lid" } }, "12345@lid"), false);
});

test("accepts exact owner identity from supported authenticated message fields", () => {
  const message = { key: { participant: "628123456789:2@s.whatsapp.net" } };
  assert.equal(hasExactOwnerIdentity("628123456789@s.whatsapp.net", message, ""), true);
  assert.equal(hasExactOwnerIdentity("628123456789", { key: { remoteJid: "628123456789@c.us" } }, ""), true);
});

test("rejects non-owner and malformed identities", () => {
  assert.equal(hasExactOwnerIdentity("628123456789", { key: { participant: "628999999999@s.whatsapp.net" } }, ""), false);
  assert.equal(hasExactOwnerIdentity("", { key: { participant: "628123456789@s.whatsapp.net" } }, ""), false);
  assert.deepEqual(getOwnerIdentityCandidates({}, ""), []);
});
