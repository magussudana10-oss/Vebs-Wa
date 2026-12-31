import test from "node:test";
import assert from "node:assert/strict";
import { prepareCollectionReports } from "../amcollPayload.js";

test("creates deterministic per-message per-row idempotency keys", () => {
  const input = {
    jid: "628111111111@s.whatsapp.net",
    messageId: "MSG-001",
    receivedAt: "2026-12-31T10:00:00.000Z",
    senderName: "RM",
    reports: [{ loan_id: "L1", nominal_bayar_value: 50000 }, { loan_id: "L2", nominal_bayar_value: 75000 }]
  };
  const first = prepareCollectionReports(input);
  const retry = prepareCollectionReports(input);
  assert.deepEqual(first, retry);
  assert.equal(first[0].whatsapp_message_id, "628111111111@s.whatsapp.net:MSG-001:1");
  assert.equal(first[1].whatsapp_message_id, "628111111111@s.whatsapp.net:MSG-001:2");
  assert.notEqual(first[0].whatsapp_message_id, first[1].whatsapp_message_id);
});

test("preserves numeric amount and source report fields", () => {
  const prepared = prepareCollectionReports({
    jid: "chat@g.us", messageId: "M2", receivedAt: "2026-12-31T10:00:00.000Z", senderName: "Sender",
    reports: [{ loan_id: "LN-9", nominal_bayar: "50.000", nominal_bayar_value: 50000, customer_name: "A" }]
  });
  assert.equal(prepared[0].nominal_bayar, 50000);
  assert.equal(prepared[0].loan_id, "LN-9");
  assert.equal(prepared[0].customer_name, "A");
  assert.equal(prepared[0].sender_name, "Sender");
});
