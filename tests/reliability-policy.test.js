import test from "node:test";
import assert from "node:assert/strict";
import { getGeminiModelOrder, getNextReconnectDelay } from "../reliabilityPolicy.js";
test("preserves deep Gemini primary and fallback order",()=>assert.deepEqual(getGeminiModelOrder("p","f"),["p","f","gemini-3.6-flash","gemini-3.5-flash-lite"]));
test("prioritizes lite fallback for lightning mode",()=>assert.deepEqual(getGeminiModelOrder("p","p",{lightningMode:true}),["p","gemini-3.5-flash-lite","gemini-3.6-flash"]));
test("uses bounded reconnect backoff and stable reset",()=>{
 assert.deepEqual(getNextReconnectDelay(5000,0),{delay:5000,nextDelay:8500});
 assert.deepEqual(getNextReconnectDelay(100000,0),{delay:100000,nextDelay:120000});
 assert.deepEqual(getNextReconnectDelay(60000,300000),{delay:5000,nextDelay:8500});
});
