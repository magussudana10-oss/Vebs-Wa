// VEBS font bootstrap: this module must be the FIRST import in server.js.
// Fontconfig is process-global and must be configured before any dependency loads Sharp/librsvg.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const FONT_DIR = path.join(ROOT, 'fonts');
const FONT_FILE = path.join(FONT_DIR, 'DejaVuSans.ttf');

if (fs.existsSync(FONT_FILE)) {
  const cacheDir = path.join(process.env.TMPDIR || '/tmp', 'vebs-fontconfig-cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const configPath = path.join(process.env.TMPDIR || '/tmp', 'vebs-fontconfig.xml');
  const xmlPath = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const config = `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig>\n  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>\n  <dir>${xmlPath(FONT_DIR)}</dir>\n  <cachedir>${xmlPath(cacheDir)}</cachedir>\n</fontconfig>\n`;
  fs.writeFileSync(configPath, config);
  process.env.FONTCONFIG_FILE = configPath;
  // FONTCONFIG_PATH is a config search path, not the font directory. Avoid the
  // previous incorrect override; the exact config file is supplied above.
  delete process.env.FONTCONFIG_PATH;
  console.log(`[FONTCONFIG] Initialized before Sharp; font=${FONT_FILE}; config=${configPath}`);
} else {
  console.error(`[FONTCONFIG] Bundled font missing at ${FONT_FILE}; report text may not render correctly.`);
}
