function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function applyShrinkToFit(shapeXml) {
  // Preserve the template typography and geometry; shrink text only when needed.
  if (/<a:normAutofit\b/.test(shapeXml)) return shapeXml;
  if (/<a:spAutoFit\b/.test(shapeXml)) {
    return shapeXml.replace(/<a:spAutoFit\b[^>]*\/>/, '<a:normAutofit/>');
  }
  if (/<a:bodyPr\b[^>]*\/>/.test(shapeXml)) {
    return shapeXml.replace(/<a:bodyPr\b([^>]*)\/>/, '<a:bodyPr$1><a:normAutofit/></a:bodyPr>');
  }
  return shapeXml.replace(/(<a:bodyPr\b[^>]*>)/, '$1<a:normAutofit/>');
}

function capMetricFontSize(shapeXml, value) {
  const text = String(value ?? '').trim();
  // Cap only KPI value boxes; keep headings and explanatory copy unchanged.
  const isMetric = /(?:Rp\s*)?[0-9][0-9.,]*(?:\s*(?:%|NOA|baris|at risk))?/i.test(text)
    && !/[A-Za-z]{4,}/.test(text.replace(/NOA|baris|at risk/gi, ''));
  if (!isMetric) return shapeXml;
  const maxSize = text.length > 28 ? 1400 : text.length > 18 ? 1600 : 1800;
  return shapeXml.replace(/<(a:rPr|a:defRPr|a:endParaRPr)\b([^>]*?)\bsz="(\d+)"/g,
    (match, tag, attrs, size) => Number(size) > maxSize ? '<' + tag + attrs + 'sz="' + maxSize + '"' : match);
}
function textLength(value) { return String(value ?? '').replace(/\\s+/g, ' ').trim().length; }\n\nfunction replaceShapeText(xml, shapeName, value) {
  const escapedName = String(shapeName).replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&');
  const shapeRe = new RegExp('(<p:sp>(?:(?!<p:sp>).)*?<p:cNvPr[^>]*name="' + escapedName + '"[^>]*/>(?:(?!<p:sp>).)*?</p:sp>)', 's');
  const match = xml.match(shapeRe);
  if (!match) return xml;
  const lines = String(value ?? '').replace(/\r\n?/g, '\n').split('\n');
  let firstText = true;
  let replaced = false;
  let shape = match[1].replace(/<a:t>[\s\S]*?<\/a:t>/g, () => {
    if (!firstText) return '';
    firstText = false;
    replaced = true;
    const breaks = lines.slice(1).map(line =>
      '<a:br/><a:r><a:rPr lang="id-ID"/><a:t>' + xmlEscape(line) + '</a:t></a:r>'
    ).join('');
    return '<a:t>' + xmlEscape(lines[0] ?? '') + '</a:t>' + breaks;
  });
  if (!replaced) return xml;
  shape = applyShrinkToFit(shape);
  shape = capMetricFontSize(shape, value);
  // Long management copy must never inherit oversized template typography.
  const lineCount = lines.length;
  const charCount = textLength(value);
  const copyCap = lineCount >= 5 || charCount > 260 ? 950 : lineCount >= 3 || charCount > 150 ? 1100 : charCount > 90 ? 1300 : 1800;
  if (copyCap < 1800) {
    shape = shape.replace(/<(a:rPr|a:defRPr|a:endParaRPr)\\b([^>]*?)\\bsz=\"(\\d+)\"/g,
      (match, tag, attrs, size) => Number(size) > copyCap ? '<' + tag + attrs + 'sz=\"' + copyCap + '\"' : match);
  }
  return xml.replace(match[1], shape);
}

function replaceSlideTexts(zip, slideNo, mapping) {
  const entry = 'ppt/slides/slide' + slideNo + '.xml';
  let xml = zip.readAsText(entry);
  if (!xml) throw new Error('Template PPT: ' + entry + ' tidak ditemukan.');
  for (const [shape, value] of Object.entries(mapping)) {
    const before = xml;
    xml = replaceShapeText(xml, shape, value);
    if (xml === before && !before.includes('name="' + shape + '"')) {
      throw new Error('Template PPT: shape "' + shape + '" tidak ditemukan pada slide ' + slideNo + '.');
    }
  }
  zip.updateFile(entry, Buffer.from(xml, 'utf8'));
}

export { applyShrinkToFit, replaceShapeText, replaceSlideTexts };
