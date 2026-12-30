function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Replace text in the named shape while retaining the first run's formatting.
// Additional lines use DrawingML line breaks and inherit a safe language style.
function replaceShapeText(xml, shapeName, value) {
  const escapedName = String(shapeName).replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&');
  const shapeRe = new RegExp(
    `(<p:sp>(?:(?!<p:sp>).)*?<p:cNvPr[^>]*name="${escapedName}"[^>]*/>(?:(?!<p:sp>).)*?</p:sp>)`,
    's'
  );
  const match = xml.match(shapeRe);
  if (!match) return xml;

  const lines = String(value ?? '').replace(/\\r\\n?/g, '\\n').split('\\n');
  let shape = match[1];
  let firstText = true;
  let replaced = false;

  shape = shape.replace(/<a:t>[\\s\\S]*?<\\/a:t>/g, () => {
    if (firstText) {
      firstText = false;
      replaced = true;
      const first = xmlEscape(lines[0] ?? '');
      const breaks = lines.slice(1).map(line =>
        `<a:br/><a:r><a:rPr lang="id-ID"/><a:t>${xmlEscape(line)}</a:t></a:r>`
      ).join('');
      return `<a:t>${first}</a:t>${breaks}`;
    }
    return '';
  });

  return replaced ? xml.replace(match[1], shape) : xml;
}

function replaceSlideTexts(zip, slideNo, mapping) {
  const entry = `ppt/slides/slide${slideNo}.xml`;
  let xml = zip.readAsText(entry);
  if (!xml) throw new Error(`Template PPT: ${entry} tidak ditemukan.`);
  for (const [shape, value] of Object.entries(mapping)) {
    const before = xml;
    xml = replaceShapeText(xml, shape, value);
    if (xml === before && !before.includes(`name="${shape}"`)) {
      throw new Error(`Template PPT: shape "${shape}" tidak ditemukan pada slide ${slideNo}.`);
    }
  }
  zip.updateFile(entry, Buffer.from(xml, 'utf8'));
}

export { replaceShapeText, replaceSlideTexts };
