import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");

test("video media download uses the existing retry helper", () => {
  const start = source.indexOf("async function processVideoAttachment(");
  const end = source.indexOf("\nasync function processGenericDocument(", start);
  const body = source.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(body, /downloadWhatsAppMediaWithRetry\(message,\s*\{\s*label:\s*"video"/);
});

test("video analysis tries configured Gemini models in order", () => {
  const start = source.indexOf("async function processVideoAttachment(");
  const end = source.indexOf("\nasync function processGenericDocument(", start);
  const body = source.slice(start, end);
  assert.match(body, /const models = getGeminiModels\(\)/);
  assert.match(body, /for \(let modelIndex = 0; modelIndex < models\.length; modelIndex\+\+\)/);
  assert.match(body, /timeoutMs:\s*Math\.max\(90000/);
});

test("video prompt sent separately is scoped and expires", () => {
  assert.match(source, /const pendingVideoPrompts = new Map\(\)/);
  assert.match(source, /Date\.now\(\) - pendingVideoPrompt\.timestamp <= 10 \* 60 \* 1000/);
  assert.match(source, /pendingVideoPrompts\.set\(jid, \{ text, timestamp: Date\.now\(\) \}\)/);
  assert.match(source, /pendingVideoPrompts\.delete\(jid\)/);
});

test("generic Gemini timeout remains unchanged unless a call opts in", () => {
  assert.match(source, /Number\(options\.timeoutMs\) > 0 \? Number\(options\.timeoutMs\) : GEMINI_REQUEST_TIMEOUT_MS/);
});


test("video analysis retries transient Gemini overload twice before fallback", () => {
  const start = source.indexOf("async function processVideoAttachment(");
  const end = source.indexOf("\nasync function processGenericDocument(", start);
  const body = source.slice(start, end);
  assert.match(body, /maxAttemptsPerModel:\s*2/);
  assert.match(source, /const maxAttempts = Math\.max\(1, Math\.min\(3, Number\(options\.maxAttemptsPerModel\) \|\| GEMINI_MAX_ATTEMPTS_PER_MODEL\)\)/);
  assert.match(source, /const retryDelayMs = Math\.min\(4000, 1500 \* \(2 \*\* \(attempt - 1\)\)\)/);
  assert.match(body, /for \(let modelIndex = 0; modelIndex < models\.length; modelIndex\+\+\)/);
});

test("Gemini retries remain opt-in so generic requests keep baseline behavior", () => {
  assert.match(source, /const GEMINI_MAX_ATTEMPTS_PER_MODEL = 1/);
  assert.match(source, /maxAttemptsPerModel:\s*2/);
});
