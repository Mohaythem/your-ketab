import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PLATFORMS = [
  {
    key: 'windows-x86_64',
    binaryName: 'your-ketab-windows-x86_64.exe',
    pickInstaller(files) {
      return (
        files.find((f) => /-setup\.exe$/i.test(path.basename(f))) ||
        files.find((f) => /\.msi$/i.test(path.basename(f))) ||
        files.find((f) => /\.exe$/i.test(path.basename(f)) && path.basename(f) !== 'your-ketab-windows-x86_64.exe') ||
        null
      );
    },
  },
  {
    key: 'linux-x86_64',
    binaryName: 'your-ketab-linux-x86_64',
    pickInstaller(files) {
      return (
        files.find((f) => /\.AppImage$/i.test(path.basename(f))) ||
        files.find((f) => /\.deb$/i.test(path.basename(f))) ||
        null
      );
    },
  },
];

export function sha256File(filePath) {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export function normalizeGitHubAssetName(filePath) {
  return path.basename(filePath).replace(/\s+/g, '.');
}

function collectFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildManifest({
  version,
  tag,
  repo,
  dir,
  notes,
  pubDate = new Date().toISOString(),
}) {
  if (!version) throw new Error('buildManifest requires --version');
  if (!repo) throw new Error('buildManifest requires --repo (owner/name)');
  if (!dir || !fs.existsSync(dir)) throw new Error(`Assets directory does not exist: ${dir}`);

  const cleanVersion = String(version).replace(/^v/i, '');
  const releaseTag = tag || `v${cleanVersion}`;
  const releaseUrl = `https://github.com/${repo}/releases/tag/${releaseTag}`;
  const downloadBase = `https://github.com/${repo}/releases/download/${releaseTag}`;
  const assetUrl = (filePath) => `${downloadBase}/${encodeURIComponent(normalizeGitHubAssetName(filePath))}`;

  const allFiles = collectFiles(dir).sort();
  const platforms = {};

  for (const spec of PLATFORMS) {
    const rawBinary = allFiles.find((f) => path.basename(f) === spec.binaryName);
    if (!rawBinary) continue;

    const installer = spec.pickInstaller(allFiles);
    const deltaRe = new RegExp(
      `^delta-${escapeRegExp(spec.key)}-([0-9]+\\.[0-9]+\\.[0-9]+(?:-[A-Za-z0-9.]+)?)-to-${escapeRegExp(cleanVersion)}\\.zst$`,
    );

    const deltaEntries = [];
    for (const file of allFiles) {
      const m = path.basename(file).match(deltaRe);
      if (m) deltaEntries.push([m[1], file]);
    }
    deltaEntries.sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));

    const deltas = {};
    for (const [prevVer, deltaPath] of deltaEntries) {
      deltas[prevVer] = {
        url: assetUrl(deltaPath),
        size: fs.statSync(deltaPath).size,
        sha256: sha256File(deltaPath),
      };
    }

    platforms[spec.key] = {
      sha256: sha256File(rawBinary),
      size: fs.statSync(rawBinary).size,
      binary_url: assetUrl(rawBinary),
      installer_url: installer ? assetUrl(installer) : '',
      deltas,
    };
  }

  return {
    version: cleanVersion,
    notes: notes ?? `Your Ketab ${releaseTag}`,
    pub_date: pubDate,
    release_url: releaseUrl,
    platforms,
  };
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const value = argv[i + 1];
    if (value == null || value.startsWith('--')) {
      throw new Error(`Missing value for --${key}`);
    }
    opts[key] = value;
    i += 1;
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const manifest = buildManifest({
    version: opts.version,
    tag: opts.tag,
    repo: opts.repo,
    dir: opts.dir,
    notes: opts.notes,
    pubDate: opts['pub-date'] || new Date().toISOString(),
  });
  const outPath = opts.out || path.join(opts.dir, 'latest.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`Wrote ${outPath} (v${manifest.version}, platforms: ${Object.keys(manifest.platforms).join(', ') || 'none'})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
