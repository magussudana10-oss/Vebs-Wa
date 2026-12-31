export function prepareCollectionReports({ reports, jid, messageId, receivedAt, senderName }) {
  return reports.map((report, index) => ({
    ...report,
    // Preserve numeric Rupiah amount; do not coerce formatted text.
    nominal_bayar: report.nominal_bayar_value,
    whatsapp_message_id: `${jid}:${messageId}:${index + 1}`,
    received_at: receivedAt,
    sender_name: senderName
  }));
}
