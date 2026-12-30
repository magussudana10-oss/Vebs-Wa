function xmlEscape(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Preserve first-run formatting and encode newlines as DrawingML breaks.
function replaceShapeText(xml, shapeName, text) {
  const escapedName = shapeName.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&');
  const shapeRe = new RegExp(`(<p:sp>(?:(?!<p:sp>).)*?<p:cNvPr[^>]*name="${escapedName}"[^>]*/>(?:(?!<p:sp>).)*?</p:sp>)`, 's');
  const match = xml.match(shapeRe);
  if (!match) return xml;
  let shape = match[1];
  const nodes = [...shape.matchAll(/<a:t>[\\s\\S]*?<\\/a:t>/g)];
  if (!nodes.length) return xml;
  const lines = String(text ?? '').replace(/\\r\\n?/g, '\\n').split('\\n');
  const firstRun = nodes[0][0];
  const firstText = firstRun.replace(/<a:t>[\\s\\S]*?<\\/a:t>/, `<a:t>${xmlEscape(lines[0] ?? '')}</a:t>`);
  let replacement = firstText;
  for (let i = 1; i < lines.length; i++) replacement += `<a:br/><a:r><a:rPr lang="id-ID"/><a:t>${xmlEscape(lines[i])}</a:t></a:r>`;
  let first = true;
  shape = shape.replace(/<a:t>[\\s\\S]*?<\\/a:t>/g, () => { if (first) { first = false; return replacement; } return ''; });
  return xml.replace(match[1], shape);
}

function replaceSlideTexts(zip, slideNo, mapping) {
  const entry = `ppt/slides/slide${slideNo}.xml`;
  let xml = zip.readAsText(entry);
  if (!xml) throw new Error(`Template PPT: ${entry} tidak ditemukan.`);
  for (const [shape, value] of Object.entries(mapping)) xml = replaceShapeText(xml, shape, value);
  zip.updateFile(entry, Buffer.from(xml, 'utf8'));
}

export { replaceShapeText, replaceSlideTexts };