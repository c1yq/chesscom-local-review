'use strict';
// Mock every external command, including both Git and GitHub writes.
const assert = require('node:assert/strict');
const { publish } = require('../scripts/release.js');
const tag = 'v' + require('../manifest.json').version;
const ref = 'refs/tags/' + tag;
const sha = 'a'.repeat(40);
const assets = ['chrome.zip', 'firefox.xpi', 'SHA256SUMS.txt'];
function simulate({ origin = 'https://github.com/c1yq/chesscom-local-review.git',
  remote = '', releases = [], pushFailure = false } = {}) {
  const writes = [];
  function command(bin, args) {
    if (bin === 'git' && args[0] === 'remote') return origin;
    if (bin === 'git' && args[0] === 'ls-remote') return remote;
    if (bin === 'gh' && args[1] === 'list') return JSON.stringify(releases);
    writes.push([bin, ...args]);
    if (bin === 'git' && pushFailure) throw Error('rejected');
  }
  return { writes, run: () => publish(sha, assets, command) };
}
for (const options of [{origin:'https://github.com/example/other.git'},
  {remote:'b'.repeat(40) + '\t' + ref},
  {releases:[{tagName:tag,isDraft:true}]}, {releases:[{tagName:tag,isDraft:false}]}]) {
  const test = simulate(options);
  assert.throws(test.run);
  assert.deepEqual(test.writes, []);
}
const first = simulate();
first.run();
assert.deepEqual(first.writes[0], ['git','-c','push.followTags=false','push','--atomic',
  'origin',sha + ':refs/heads/main',ref + ':' + ref]);
assert.deepEqual(first.writes[1].slice(0,4), ['gh','release','create',tag]);
assert.ok(first.writes[1].includes('--verify-tag'));
assert.deepEqual(first.writes[1].slice(-3), assets);
const retry = simulate({remote:'c'.repeat(40) + '\t' + ref + '\n' + sha + '\t' + ref + '^{}'});
retry.run();
assert.equal(retry.writes[0].at(-1), sha + ':refs/heads/main');
const rejected = simulate({pushFailure:true});
assert.throws(rejected.run, /rejected/);
assert.equal(rejected.writes.length, 1);
console.log('PASS: release targets, existing drafts, tag conflicts and rejected pushes');
