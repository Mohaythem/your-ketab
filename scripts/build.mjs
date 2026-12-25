import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const webDir = path.join(rootDir, 'web');
const distDir = path.join(rootDir, 'dist');

const REQUIRED_FILES = [
  'index.html',
  'manifest.webmanifest',
  'sw.js',
  'css/app.css',
  'js/main.js',
  'js/shelf.js',
  'js/reader.js',
  'js/library.js',
  'js/bookmats.js',
  'js/stamping.js',
  'js/papermaps.js',
  'js/type/pdf.js',
  'js/type/worker.js',
  'vendor/three/three.module.min.js',
  'vendor/pdf-lib/pdf-lib.esm.min.js',
  'vendor/pdfjs/pdf.min.mjs',
  'vendor/pdfjs/pdf.worker.min.mjs',
  'fonts/sparrr-serif.woff2',
  'fonts/sparrr-serif-italic.woff2',
  'fonts/sparrr-display.woff2',
  'fonts/sparrr-display-italic.woff2',
  'fonts/sparrr-caps.woff2',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'assets/oak.webp',
  'assets/paper/wove.webp',
  'assets/type/garamond-r.bin',
  'assets/type/arabic-r.bin',
  'assets/book/edges.webp',
  'assets/bindings/cloth.webp',
  'assets/bindings/leather.webp',
  'assets/light/candle-front.webp',
  'assets/light/candle-table.webp',
  'assets/light/desk-front.webp',
  'assets/light/oil-front.webp',
  'assets/light/oil-table.webp',
  'assets/light/rain.webp',
  'assets/light/sun.webp',
  'assets/ui/bindings.webp',
  'assets/ui/boards.webp',
  'assets/ui/faces.webp',
  'assets/ui/lights.webp',
  'assets/ui/papers.webp',
  'assets/ui/skins.webp',
  'assets/ui/tray.webp',
];

const REQUIRED_NONEMPTY_DIRS = [
  'assets/paper',
  'assets/type',
  'vendor/pdfjs/cmaps',
  'vendor/pdfjs/standard_fonts',
];

function collectFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

async function checkSyntaxAll(jsFiles) {
  const errors = [];
  const concurrency = 8;
  for (let i = 0; i < jsFiles.length; i += concurrency) {
    const batch = jsFiles.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (file) => {
        try {
          await execFileAsync(process.execPath, ['--check', file]);
        } catch (err) {
          errors.push({
            file: path.relative(rootDir, file),
            detail: (err.stderr || err.message || String(err)).trim(),
          });
        }
      }),
    );
  }
  return errors;
}

async function main() {
  if (!fs.existsSync(webDir)) {
    throw new Error(`Missing web/ directory at ${webDir}`);
  }

  // 1. Verify critical files and asset directories exist.
  const missing = [];
  for (const rel of REQUIRED_FILES) {
    if (!fs.existsSync(path.join(webDir, rel))) missing.push(rel);
  }
  for (const rel of REQUIRED_NONEMPTY_DIRS) {
    const full = path.join(webDir, rel);
    if (!fs.existsSync(full) || fs.readdirSync(full).length === 0) {
      missing.push(`${rel}/ (empty or missing)`);
    }
  }
  if (missing.length > 0) {
    throw new Error(`Missing required web/ files:\n  - ${missing.join('\n  - ')}`);
  }

  // 2. Validate syntax of every .js / .mjs file under web/js/.
  const jsDir = path.join(webDir, 'js');
  const jsFiles = collectFiles(jsDir).filter((f) => /\.(?:js|mjs)$/i.test(f));
  if (jsFiles.length === 0) {
    throw new Error('No .js/.mjs files found under web/js/');
  }
  const syntaxErrors = await checkSyntaxAll(jsFiles);
  if (syntaxErrors.length > 0) {
    const msg = syntaxErrors.map((e) => `${e.file}:\n${e.detail}`).join('\n\n');
    throw new Error(`Syntax check failed for ${syntaxErrors.length} file(s):\n${msg}`);
  }

  // 3. Wipe dist/ and recursively copy web/ -> dist/.
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.cpSync(webDir, distDir, { recursive: true });

  const totalCopied = collectFiles(distDir).length;
  console.log(`Build succeeded: verified ${jsFiles.length} JS modules and copied ${totalCopied} files from web/ to dist/.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
