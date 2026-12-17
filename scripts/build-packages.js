#!/usr/bin/env node
/**
 * Builds Chrome/Brave/Edge (.zip) and Firefox/LibreWolf (dist/firefox/ + .xpi) packages
 * from the shared `src/` codebase.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

function copyRecursiveSync(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursiveSync(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function createArchiveFromDir(sourceDir, outFilePath) {
  if (fs.existsSync(outFilePath)) {
    fs.unlinkSync(outFilePath);
  }
  if (process.platform === 'win32') {
    const psSrc = sourceDir.replace(/'/g, "''");
    const psOut = outFilePath.replace(/'/g, "''");
    const psScript = `
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$src = '${psSrc}'
$out = '${psOut}'
$baseLen = $src.TrimEnd('\\').Length + 1
$zip = [System.IO.Compression.ZipFile]::Open($out, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  $files = Get-ChildItem -Path $src -Recurse -File
  foreach ($f in $files) {
    $rel = $f.FullName.Substring($baseLen).Replace('\\', '/')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally {
  $zip.Dispose()
}
`;
    execFileSync('powershell.exe', ['-NoProfile', '-Command', psScript], { stdio: 'inherit' });
  } else {
    execFileSync('zip', ['-r', '-q', outFilePath, '.'], { cwd: sourceDir, stdio: 'inherit' });
  }
}

function buildAll() {
  const chromeManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const firefoxManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.firefox.json'), 'utf8'));
  const version = chromeManifest.version;
  assert.strictEqual(
    firefoxManifest.version,
    version,
    `Version mismatch: manifest.json (${version}) vs manifest.firefox.json (${firefoxManifest.version})`
  );

  // 1. Build unpacked dist/firefox + .xpi
  const distFirefoxDir = path.join(ROOT, 'dist', 'firefox');
  fs.rmSync(distFirefoxDir, { recursive: true, force: true });
  fs.mkdirSync(distFirefoxDir, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'manifest.firefox.json'), path.join(distFirefoxDir, 'manifest.json'));
  fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(distFirefoxDir, 'LICENSE'));
  copyRecursiveSync(path.join(ROOT, 'icons'), path.join(distFirefoxDir, 'icons'));
  copyRecursiveSync(path.join(ROOT, 'src'), path.join(distFirefoxDir, 'src'));

  const xpiPath = path.join(ROOT, `chesscom-local-review-v${version}-firefox.xpi`);
  createArchiveFromDir(distFirefoxDir, xpiPath);

  // 2. Build unpacked staging dir for Chrome/Brave/Edge -> .zip
  const distChromeDir = path.join(ROOT, 'dist', 'chrome');
  fs.rmSync(distChromeDir, { recursive: true, force: true });
  fs.mkdirSync(distChromeDir, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'manifest.json'), path.join(distChromeDir, 'manifest.json'));
  fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(distChromeDir, 'LICENSE'));
  copyRecursiveSync(path.join(ROOT, 'icons'), path.join(distChromeDir, 'icons'));
  copyRecursiveSync(path.join(ROOT, 'src'), path.join(distChromeDir, 'src'));

  const zipPath = path.join(ROOT, `chesscom-local-review-v${version}.zip`);
  createArchiveFromDir(distChromeDir, zipPath);

  const xpiSize = fs.statSync(xpiPath).size;
  const zipSize = fs.statSync(zipPath).size;
  console.log(`Built Firefox unpacked: ${distFirefoxDir}`);
  console.log(`Built Firefox XPI:      ${xpiPath} (${xpiSize} bytes)`);
  console.log(`Built Chrome ZIP:       ${zipPath} (${zipSize} bytes)`);
  return { version, distFirefoxDir, xpiPath, zipPath };
}

if (require.main === module) {
  buildAll();
}

module.exports = { buildAll };
