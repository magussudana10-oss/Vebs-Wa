import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import AdmZip from 'adm-zip';

test('createPptReport generates a readable eight-slide PPTX from validated snapshots', async () => {
  const current = {
    success: true, regional: 'Jawa Timur 5', generatedAt: new Date().toISOString(),
    dataValidation: { totalRows: 120 },
    summary: { targetPaidRate: 0.986, totalLoan: 1000, paid: 700, notPaid: 300, paidRate: 0.70 }
  };
  const pq = {
    success: true, regional: 'Jawa Timur 5', generatedAt: new Date().toISOString(),
    dataValidation: { totalData: 120 },
    targets: { '1-30': 0.59, '31-60': 0.25, '61-90': 0.07 },
    summary: [{ '1-30': { rr: 0.52, gap: 12, noa: 50 }, '31-60': { rr: 0.20, gap: 8, noa: 30 }, '61-90': { rr: 0.05, gap: 4, noa: 10 } }],
    areas: []
  };
  const disb = {
    success: true, regional: 'Jawa Timur 5', generatedAt: new Date().toISOString(),
    monthKey: '2026-12', sourceStatus: { actualRows: 120 },
    summary: { target: 1000000000, realization: 700000000, achievementPct: 70, remaining: 300000000 },
    areas: [{ name: 'Area Contoh', achievementPct: 70, remaining: 300000000 }]
  };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const action = JSON.parse(body).action;
    const payload = action === 'getCurrentSnapshot' ? current : action === 'getPortfolioQualitySnapshot' ? pq : disb;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(payload));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const keys = ['PPT_CURRENT_API_URL','PPT_PQ_API_URL','PPT_DISB_API_URL'];
  const tokens = ['PPT_CURRENT_API_TOKEN','PPT_PQ_API_TOKEN','PPT_DISB_API_TOKEN'];
  const old = Object.fromEntries([...keys, ...tokens].map(k => [k, process.env[k]]));
  try {
    for (const k of keys) process.env[k] = url;
    for (const k of tokens) process.env[k] = 'ci-fixture-token';
    const { createPptReport } = await import(`../pptReport.js?integration=${Date.now()}`);
    const result = await createPptReport();
    const zip = new AdmZip(result.buffer);
    const presentation = zip.readAsText('ppt/presentation.xml');
    assert.equal([...presentation.matchAll(/<p:sldId\\b/g)].length, 8);
    for (let n = 1; n <= 8; n++) assert.ok(zip.getEntry(`ppt/slides/slide${n}.xml`), `slide ${n} exists`);
    assert.equal(result.monthKey, '2026-12');
    assert.ok((await fs.stat(result.outputPath)).size > 0);
    await fs.rm(result.outputPath, { force: true });
  } finally {
    for (const k of [...keys, ...tokens]) {
      if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k];
    }
    await new Promise(resolve => server.close(resolve));
  }
});
