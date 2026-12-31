export function getGeminiModelOrder(primary, fallback, options = {}) {
  const candidates = options.lightningMode
    ? [primary, "gemini-3.5-flash-lite", fallback, "gemini-3.6-flash"]
    : [primary, fallback, "gemini-3.6-flash", "gemini-3.5-flash-lite"];
  return [...new Set(candidates.filter(Boolean))];
}

export function getNextReconnectDelay(currentDelayMs, stableForMs) {
  const current = Number.isFinite(Number(currentDelayMs)) && Number(currentDelayMs) > 0
    ? Number(currentDelayMs)
    : 5000;
  const stable = Number.isFinite(Number(stableForMs)) ? Number(stableForMs) : 0;
  const delay = stable >= 5 * 60 * 1000 ? 5000 : current;
  return { delay, nextDelay: Math.min(Math.round(delay * 1.7), 120000) };
}
