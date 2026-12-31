/** Normalize WhatsApp PN/LID identifiers without guessing across identity domains. */
export function normalizeJid(value) {
  let jid = String(value || "").trim().toLowerCase();
  jid = jid.replace(/:\d+(?=@)/, "");
  if (/^\d{7,20}$/.test(jid)) jid += "@s.whatsapp.net";
  if (/^\d{7,20}@c\.us$/.test(jid)) jid = jid.replace(/@c\.us$/, "@s.whatsapp.net");
  return jid;
}

export function getOwnerIdentityCandidates(message, sender) {
  const key = message?.key || {};
  return [
    sender, key.senderPn, message?.senderPn, key.participant,
    key.participantAlt, key.remoteJid, key.remoteJidAlt
  ].map(normalizeJid).filter(Boolean);
}

export function hasExactOwnerIdentity(configuredOwner, message, sender) {
  const owner = normalizeJid(configuredOwner);
  if (!owner) return false;
  return getOwnerIdentityCandidates(message, sender).includes(owner);
}
