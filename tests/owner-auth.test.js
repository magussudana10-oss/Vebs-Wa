import test from "node:test";
import assert from "node:assert/strict";
import { normalizeJid, getOwnerIdentityCandidates, hasExactOwnerIdentity } from "../ownerAuth.js";
test("normalizes phone, c.us and device JIDs", () => {
 assert.equal(normalizeJid("628123456789"), "628123456789@s.whatsapp.net");
 assert.equal(normalizeJid("628123456789@c.us"), "628123456789@s.whatsapp.net");
 assert.equal(normalizeJid("628123456789:12@s.whatsapp.net"), "628123456789@s.whatsapp.net");
});
test("does not rewrite LID or infer names", () => {
 assert.equal(normalizeJid("12345@lid"), "12345@lid");
 assert.equal(hasExactOwnerIdentity("628123456789@s.whatsapp.net",{key:{participant:"12345@lid"}},"12345@lid"),false);
});
test("matches exact owner and rejects other identities", () => {
 assert.equal(hasExactOwnerIdentity("628123456789",{key:{participant:"628123456789:2@s.whatsapp.net"}},""),true);
 assert.equal(hasExactOwnerIdentity("628123456789",{key:{participant:"628999999999@s.whatsapp.net"}},""),false);
 assert.deepEqual(getOwnerIdentityCandidates({},""),[]);
});
