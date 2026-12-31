import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
const start = source.indexOf("function splitForWhatsApp(");
const end = source.indexOf("\nasync function sendLongText(", start);
assert.ok(start >= 0 && end > start, "splitForWhatsApp function must exist");
const sandbox = {};
vm.runInNewContext(source.slice(start, end) + "\nglobalThis.splitForWhatsApp = splitForWhatsApp;", sandbox);
const splitForWhatsApp = sandbox.splitForWhatsApp;

test("WhatsApp long-message splitter keeps every chunk within limit", () => {
  const input = Array.from({ length: 2500 }, (_, i) => "word" + i).join(" ");
  const chunks = splitForWhatsApp(input, 500);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every(chunk => chunk.length <= 500));
});

test("WhatsApp long-message splitter keeps all tokens in order", () => {
  const input = Array.from({ length: 1200 }, (_, i) => "token" + i).join(" ");
  const chunks = splitForWhatsApp(input, 350);
  const output = chunks.join(" ");
  assert.deepEqual(output.split(/\s+/), input.split(/\s+/));
});

test("WhatsApp long-message delivery awaits chunks sequentially", () => {
  const start = source.indexOf("async function sendLongText(");
  const end = source.indexOf("\nfunction runFfmpeg(", start);
  const body = source.slice(start, end);
  assert.match(body, /await sendText\(jid, prefix \+ chunks\[i\]\)/);
  assert.match(body, /await sleep\(450\)/);
  assert.doesNotMatch(body, /Promise\.all/);
});
