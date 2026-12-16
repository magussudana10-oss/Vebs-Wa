// VEBS font bootstrap. Imported before Sharp/librsvg.
// This intentionally does NOT call fc-match: Railway images may not include
// the Fontconfig CLI even when the native Fontconfig library is available.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FONT_DIR = path.join(ROOT, 'fonts');
const FONT_FILE = path.join(FONT_DIR, 'DejaVuSans.ttf');
const TMP = process.env.TMPDIR || '/tmp';

if (fs.existsSync(FONT_FILE)) {
  const cacheDir = path.join(TMP, 'vebs-fontconfig-cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const configPath = path.join(TMP, 'vebs-fontconfig.xml');
  const xmlPath = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const config = `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig>\n  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>\n  <dir>${xmlPath(FONT_DIR)}</dir>\n  <cachedir>${xmlPath(cacheDir)}</cachedir>\n</fontconfig>\n`;
  fs.writeFileSync(configPath, config);
  process.env.FONTCONFIG_FILE = configPath;
  delete process.env.FONTCONFIG_PATH;
  console.log(`[FONTCONFIG] Bundled DejaVu Sans configured without fc-match; font=${FONT_FILE}`);
} else {
  console.error(`[FONTCONFIG] Bundled font missing: ${FONT_FILE}. VEBS remains running; /rr will report this when requested.`);
}
