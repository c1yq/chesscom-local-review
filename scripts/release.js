#!/usr/bin/env node
// Run without flags to build and verify offline. Only --publish contacts GitHub.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const repo = 'c1yq/chesscom-local-review';
const tag = 'v' + require('../manifest.json').version;
const notes = 'docs/release-' + tag + '.md';

function run(bin, args, inherit = false) {
  return execFileSync(bin, args, {
    cwd: root, encoding: 'utf8', stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'inherit']
  })?.trim() || '';
}

function checkSource() {
  const sha = run('git', ['rev-parse', 'HEAD']);
  if (run('git', ['rev-parse', 'refs/heads/main']) !== sha ||
      run('git', ['rev-parse', 'refs/tags/' + tag + '^{commit}']) !== sha) {
    throw Error('HEAD, main and ' + tag + ' must point to the same commit.');
  }
  if (run('git', ['status', '--porcelain', '--untracked-files=all']) ||
      run('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '--', 'src', 'icons'])) {
    throw Error('Unexpected edits or untracked package files. Check git status and the src and icons folders.');
  }
  return sha;
}

function build() {
  const { zipPath, xpiPath } = require('./build-packages.js').buildAll();
  run(process.execPath, ['tests/verify-extension.js'], true);
  run(process.execPath, ['tests/verify-release.js'], true);
  const packages = [zipPath, xpiPath];
  const sums = packages.map(file => {
    const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    return hash + '  ' + path.basename(file);
  });
  const checksumFile = path.join(root, 'dist', 'SHA256SUMS.txt');
  fs.writeFileSync(checksumFile, sums.join('\n') + '\n');
  console.log(sums.join('\n'));
  return [...packages, checksumFile];
}

function publish(sha, assets, command = run) {
  const url = command('git', ['remote', 'get-url', '--push', '--all', 'origin']);
  const allowed = ['https://github.com/' + repo, 'git@github.com:' + repo];
  if (!allowed.includes(url.replace(/\.git$/, ''))) throw Error('Unexpected origin. Expected ' + repo);
  const releases = JSON.parse(command('gh', ['release', 'list', '--repo', repo,
    '--limit', '100', '--json', 'tagName,isDraft']));
  const found = releases.find(r => r.tagName === tag);
  if (found) throw Error((found.isDraft ? 'A draft' : 'A release') + ' already exists for ' + tag + '. It was left unchanged.');
  const ref = 'refs/tags/' + tag;
  const remote = command('git', ['ls-remote', 'origin', ref, ref + '^{}']);
  const refs = new Map(remote.split('\n').filter(Boolean).map(line => line.trim().split(/\s+/).reverse()));
  const existing = refs.get(ref + '^{}') || refs.get(ref);
  if (existing && existing !== sha) throw Error('Remote tag ' + tag + ' points to a different commit.');

  // Publish only this version. Never replace another release or force-update main.
  const push = ['-c', 'push.followTags=false', 'push', '--atomic', 'origin', sha + ':refs/heads/main'];
  if (!existing) push.push(ref + ':' + ref);
  command('git', push, true);
  command('gh', ['release', 'create', tag, '--repo', repo, '--verify-tag',
    '--title', 'Local Game Review ' + tag + ' for Chrome and Firefox',
    '--notes-file', notes, ...assets], true);
}

function main(args) {
  if (args.length > 1 || (args.length && args[0] !== '--publish')) {
    throw Error('Usage: node scripts/release.js [--publish]');
  }
  const upload = args[0] === '--publish';
  if (!fs.existsSync(path.join(root, notes))) throw Error('Missing ' + notes);
  const sha = upload && checkSource();
  const assets = build();
  if (!upload) return console.log('Offline verification complete. Nothing was published.');
  if (checkSource() !== sha) throw Error('The checkout changed during verification.');
  publish(sha, assets);
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { publish };
