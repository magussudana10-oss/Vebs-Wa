import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import AdmZip from 'adm-zip';
import { ensureEightSlides } from '../pptReport.js';

const templatePath = new URL('../templates/Performance_Review_Jatim5_Executive_Summary_Style.pptx', import.meta.url);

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
