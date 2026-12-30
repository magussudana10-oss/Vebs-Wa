import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import AdmZip from 'adm-zip';
import { ensureEightSlides, createPptReport } from '../pptReport.js';
import { replaceShapeText } from '../patches/pptReport-template-fix.js';

const templatePath = new URL('../templates/Performance_Review_Jatim5_Executive_Summary_Style.pptx', import.meta.url);


test('long management copy receives a readable capped font size and slide breaks', () => {
  const xml = '<p:sp><p:nvSpPr><p:cNvPr id="1" name="TextBox 9"/></p:nvSpPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="2400"/><a:t>Old text</a:t></a:r></a:p></p:txBody></p:sp>';
  const updated = replaceShapeText(xml, 'TextBox 9', '01  First management action with enough detail.\n02  Second action with owner and measurable target.\n03  Third action with review cadence and escalation.');
  assert.match(updated, /sz="1100"/, 'long copy font must be capped');
  assert.equal((updated.match(/<a:br\/>/g) || []).length, 2, 'each new paragraph is separated');
  assert.match(updated, /<a:normAutofit\/>/, 'text box must use shrink-to-fit');
});

test('template expands to eight structurally linked slides', () => {
  assert.equal(fs.existsSync(templatePath), true, 'PPTX template must exist');
  const zip = new AdmZip(fs.readFileSync(templatePath));
  ensureEightSlides(zip);

  const presentation = zip.readAsText('ppt/presentation.xml');
  const rels = zip.readAsText('ppt/_rels/presentation.xml.rels');
  const types = zip.readAsText('[Content_Types].xml');
  const slideIds = [...presentation.matchAll(/<p:sldId\b/g)];

  assert.equal(slideIds.length, 8, 'presentation must contain exactly eight slide entries');
  for (const n of [7, 8]) {
    assert.ok(zip.getEntry(`ppt/slides/slide${n}.xml`), `slide ${n} XML exists`);
    assert.ok(zip.getEntry(`ppt/slides/_rels/slide${n}.xml.rels`), `slide ${n} relationships exist`);
    assert.ok(types.includes(`PartName="/ppt/slides/slide${n}.xml"`), `slide ${n} content type exists`);
    assert.ok(rels.includes(`Target="slides/slide${n}.xml"`), `slide ${n} presentation relationship exists`);
    const slideRels = zip.readAsText(`ppt/slides/_rels/slide${n}.xml.rels`);
    assert.doesNotMatch(slideRels, /notesSlide/, `slide ${n} must not reuse source notes`);
  }

  const output = zip.toBuffer();
  const reopened = new AdmZip(output);
  assert.ok(reopened.getEntry('ppt/presentation.xml'), 'generated PPTX can be reopened');
  assert.ok(reopened.getEntry('ppt/slides/slide8.xml'), 'generated PPTX retains slide 8');
});

test('full report generator writes a readable eight-slide PPTX from snapshots', async () => {
  const snapshots = {
    current: {
      dataValidation: { totalRows: 100 },
      summary: { targetPaidRate: 0.986, totalLoan: 1000, paid: 800, notPaid: 200, paidRate: 0.8 }
    },
    pq: {
      dataValidation: { totalData: 100 },
      targets: { '1-30': 0.59, '31-60': 0.25, '61-90': 0.07 },
      summary: [{
        '1-30': { rr: 0.5, gap: 9, noa: 100 },
        '31-60': { rr: 0.2, gap: 5, noa: 50 },
        '61-90': { rr: 0.04, gap: 3, noa: 20 }
      }],
      areas: []
    },
    disb: {
      monthKey: '2026-12',
      sourceStatus: { actualRows: 100 },
      summary: { target: 100000000, realization: 75000000, achievementPct: 75, remaining: 25000000 },
      areas: [
        { name: 'Area Alpha', achievementPct: 80, remaining: 10000000 },
        { name: 'Area Beta', achievementPct: 60, remaining: 15000000 }
      ]
    }
  };
  const report = await createPptReport({ snapshots });
  try {
    assert.ok(fs.existsSync(report.outputPath), 'generator writes output file');
    const generated = new AdmZip(fs.readFileSync(report.outputPath));
    const presentation = generated.readAsText('ppt/presentation.xml');
    assert.equal([...presentation.matchAll(/<p:sldId\b/g)].length, 8);
    for (let n = 1; n <= 8; n++) {
      const xml = generated.readAsText(`ppt/slides/slide${n}.xml`);
      assert.ok(xml && /<a:t>/.test(xml), `slide ${n} has readable text content`);
    }
    assert.equal(report.monthKey, '2026-12');
  } finally {
    fs.rmSync(report.outputPath, { force: true });
  }
});
