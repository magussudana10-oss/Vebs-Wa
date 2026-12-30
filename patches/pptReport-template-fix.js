function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function replaceShapeText(xml, shapeName, value) {
  const escapedName = String(shapeName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const shapeRe = new RegExp('(<p:sp>(?:(?!<p:sp>).)*?<p:cNvPr[^>]*name="' + escapedName + '"[^>]*/>(?:(?!<p:sp>).)*?</p:sp>)', 's');
  const match = xml.match(shapeRe);
  if (!match) return xml;
  const lines = String(value ?? '').replace(/\r\n?/g, '\n').split('\n');
  let firstText = true;
  let replaced = false;
  const shape = match[1].replace(/<a:t>[\s\S]*?<\/a:t>/g, () => {
    if (!firstText) return '';
    firstText = false;
    replaced = true;
    const breaks = lines.slice(1).map(line =>
      '<a:br/><a:r><a:rPr lang="id-ID"/><a:t>' + xmlEscape(line) + '</a:t></a:r>'
    ).join('');
    return '<a:t>' + xmlEscape(lines[0] ?? '') + '</a:t>' + breaks;
  });
  return replaced ? xml.replace(match[1], shape) : xml;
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

export { replaceShapeText, replaceSlideTexts };