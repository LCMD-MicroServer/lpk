import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { lintEntries } from '../tools/catalog.mjs';

const packageYaml = 'package: cloud.lazycat.app.demo\nversion: 1.0.0\n';
const manifestYaml = 'application:\n  subdomain: demo\n';
const template = readFileSync('tests/fixtures/nowledge-template.yml', 'utf8');
const samples = [
  { packageYaml, manifestYaml },
  { packageYaml, manifestYaml: template },
  { packageYaml: null, manifestYaml: packageYaml + manifestYaml },
  { packageYaml: 'package: cloud.demo\n', manifestYaml },
  { packageYaml, manifestYaml: 'application: {}\n' },
  { packageYaml, manifestYaml: 'application:\n  subdomain: demo\nbroken: [\n' },
  { packageYaml, manifestYaml: 'application:\n  subdomain: demo\n  image: embed:demo\n' },
  { packageYaml, manifestYaml: 'application:\n  subdomain: {{ .U.domain\n' },
].map((entry, index) => ({ ...entry, repo: `fixture/repo-${index}` }));
const spawn = childProcess.spawnSync;
let calls = 0;
childProcess.spawnSync = (...args) => {
  calls++;
  assert.match(args[0], /catalog-lint$/);
  assert.deepEqual(args[1], ['--batch']);
  return spawn(...args);
};
syncBuiltinESMExports();
try {
  assert.deepEqual(lintEntries(samples), [true, true, true, true, false, true, true, true]);
  assert.equal(calls, 1, 'one Rust process validates the whole batch');
  assert.deepEqual(lintEntries([]), []);
  assert.equal(calls, 1);
  for (const response of [
    { error: Error('ENOENT') },
    { error: Error('ETIMEDOUT') },
    { status: 2, stderr: 'truncated batch' },
    { status: 0, stdout: '' },
    { status: 0, stdout: 'unknown\n' },
  ]) {
    childProcess.spawnSync = () => response;
    syncBuiltinESMExports();
    assert.throws(() => lintEntries([samples[0]]), /Rust catalog validator|batch response/);
  }
} finally {
  childProcess.spawnSync = spawn;
  syncBuiltinESMExports();
}
console.log('Rust batch integration, legacy/template manifests, and fatal failure handling passed');

const oracleCases = JSON.parse(readFileSync('tests/fixtures/lzc-lint-cases.json', 'utf8'));
assert.ok(oracleCases.every(entry => typeof entry.accepted === 'boolean'));
const actual = [];
const reportRejection = console.error;
try {
  console.error = () => {};
  for (let index = 0; index < oracleCases.length; index += 30) {
    actual.push(...lintEntries(oracleCases.slice(index, index + 30).map(entry => ({ ...entry, repo: entry.name }))));
  }
} finally { console.error = reportRejection; }
assert.deepEqual(actual, oracleCases.map(entry => entry.accepted));
console.log(`${oracleCases.length} saved lzc-cli 2.0.8 judgments match without installing lzc-cli`);
