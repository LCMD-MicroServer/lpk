import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const bytes = readFileSync('target/wasm32-unknown-unknown/release/browser_lpk.wasm');
const { instance } = await WebAssembly.instantiate(bytes);
const wasm = instance.exports;
const encoder = new TextEncoder();
const compose = 'services:\n  demo:\n    cap_add:\n      - NET_ADMIN\n';
const pieces = [
  encoder.encode('package: cloud.lazycat.app.demo\nversion: 1.0.0\n'),
  encoder.encode('application:\n  subdomain: demo\n  image: docker.io/library/nginx:stable\n'),
  new Uint8Array(),
  encoder.encode('dist/index.html'),
  encoder.encode('<h1>Hello</h1>'),
  encoder.encode('compose.override.yml'),
  encoder.encode(compose),
];
const total = pieces.reduce((sum, part) => sum + 4 + part.length, 8);
const input = new Uint8Array(total);
const view = new DataView(input.buffer);
let offset = 0;
for (let index = 0; index < 3; index++) {
  view.setUint32(offset, pieces[index].length, true); offset += 4;
  input.set(pieces[index], offset); offset += pieces[index].length;
}
view.setUint32(offset, 1, true); offset += 4;
for (let index = 3; index < 5; index++) {
  view.setUint32(offset, pieces[index].length, true); offset += 4;
  input.set(pieces[index], offset); offset += pieces[index].length;
}
view.setUint32(offset, 1, true); offset += 4;
for (let index = 5; index < pieces.length; index++) {
  view.setUint32(offset, pieces[index].length, true); offset += 4;
  input.set(pieces[index], offset); offset += pieces[index].length;
}
const ptr = wasm.allocate(input.length);
assert.ok(ptr);
new Uint8Array(wasm.memory.buffer, ptr, input.length).set(input);
assert.equal(wasm.build(ptr, input.length), 0);
wasm.deallocate(ptr, input.length);
const archive = Buffer.from(new Uint8Array(wasm.memory.buffer, wasm.result_ptr(), wasm.result_len()));
const directory = mkdtempSync(join(tmpdir(), 'browser-lpk-'));
try {
  const path = join(directory, 'demo.lpk');
  writeFileSync(path, archive);
  const outer = spawnSync('tar', ['tf', path], { encoding: 'utf8' });
  assert.equal(outer.status, 0, outer.stderr);
  assert.deepEqual(outer.stdout.trim().split('\n'), ['package.yml', 'manifest.yml', 'compose.override.yml', 'content.tar']);
  const override = spawnSync('tar', ['xOf', path, 'compose.override.yml'], { encoding: 'utf8' });
  assert.equal(override.status, 0, override.stderr);
  assert.equal(override.stdout, compose);
  const nested = spawnSync('tar', ['xOf', path, 'content.tar']);
  assert.equal(nested.status, 0, nested.stderr?.toString());
  const contentPath = join(directory, 'content.tar');
  writeFileSync(contentPath, nested.stdout);
  const content = spawnSync('tar', ['tf', contentPath], { encoding: 'utf8' });
  assert.equal(content.status, 0, content.stderr);
  assert.ok(content.stdout.includes('./dist/index.html'));
  console.log('Wasm LPK v2 tar smoke test passed');
} finally { rmSync(directory, { recursive: true, force: true }); }

// Exercise v1 through the same Wasm ABI and verify ZIP checksums independently.
const legacyParts = [new Uint8Array(), encoder.encode('package: cloud.lazycat.app.demo\nversion: 1.0.0\nname: Demo\n' + 'application:\n  subdomain: demo\nservices:\n  web:\n    image: nginx:stable\n'), new Uint8Array()];
legacyParts.push(encoder.encode('dist/index.html'), encoder.encode('<h1>Legacy</h1>'), encoder.encode('compose.override.yml'), encoder.encode(compose));
const legacyInput = new Uint8Array(legacyParts.reduce((n, part) => n + 4 + part.length, 8));
const legacyView = new DataView(legacyInput.buffer);
let legacyOffset = 0;
for (const part of legacyParts.slice(0, 3)) {
  legacyView.setUint32(legacyOffset, part.length, true); legacyOffset += 4;
  legacyInput.set(part, legacyOffset); legacyOffset += part.length;
}
legacyView.setUint32(legacyOffset, 1, true); legacyOffset += 4;
for (const part of legacyParts.slice(3, 5)) {
  legacyView.setUint32(legacyOffset, part.length, true); legacyOffset += 4;
  legacyInput.set(part, legacyOffset); legacyOffset += part.length;
}
legacyView.setUint32(legacyOffset, 1, true); legacyOffset += 4;
for (const part of legacyParts.slice(5)) {
  legacyView.setUint32(legacyOffset, part.length, true); legacyOffset += 4;
  legacyInput.set(part, legacyOffset); legacyOffset += part.length;
}
const legacyPtr = wasm.allocate(legacyInput.length);
new Uint8Array(wasm.memory.buffer, legacyPtr, legacyInput.length).set(legacyInput);
assert.equal(wasm.build(legacyPtr, legacyInput.length), 0);
wasm.deallocate(legacyPtr, legacyInput.length);
const legacyArchive = Buffer.from(new Uint8Array(wasm.memory.buffer, wasm.result_ptr(), wasm.result_len()));
assert.equal(legacyArchive.readUInt32LE(), 0x04034b50);
const legacyDirectory = mkdtempSync(join(tmpdir(), 'browser-lpk-v1-'));
try {
  const path = join(legacyDirectory, 'demo.lpk');
  writeFileSync(path, legacyArchive);
  const check = spawnSync('python3', ['-c', 'import zipfile,sys,tarfile,io; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; assert z.namelist()==["manifest.yml","compose.override.yml","content.tar"]; assert b"cloud.lazycat.app.demo" in z.read("manifest.yml"); t=tarfile.open(fileobj=io.BytesIO(z.read("content.tar"))); assert t.extractfile("./dist/index.html").read()==b"<h1>Legacy</h1>"', path], { encoding: 'utf8' });
  assert.ifError(check.error);
  assert.equal(check.status, 0, check.stderr);
  const cli = spawnSync('which', ['lzc-cli'], { encoding: 'utf8' });
  assert.equal(cli.status, 0, 'lzc-cli must be installed for format verification');
  const coreUrl = pathToFileURL(join(dirname(realpathSync(cli.stdout.trim())), '../lib/lpk/core.js')).href;
  const info = spawnSync(process.execPath, ['--input-type=module', '-e', 'const {inspectLpkPackage} = await import(process.argv[1]); console.log(JSON.stringify(await inspectLpkPackage(process.argv[2])))', coreUrl, path], { encoding: 'utf8', timeout: 15000 });
  assert.ifError(info.error);
  assert.equal(info.status, 0, info.stderr);
  const inspected = JSON.parse(info.stdout);
  assert.equal(inspected.lpkVersion, 'v1');
  assert.equal(inspected.packageID, 'cloud.lazycat.app.demo');
  assert.equal(inspected.appVersion, '1.0.0');
  console.log('Wasm LPK v1 ZIP checksums and official CLI recognition passed');
} finally { rmSync(legacyDirectory, { recursive: true, force: true }); }
