#!/usr/bin/env node
// Replay a pinned catalog through the previous native validator and Rust batches.
import { readFileSync, writeFileSync, mkdirSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { spawnSync } from 'node:child_process';
import { cpus, platform, arch, tmpdir } from 'node:os';

const [catalogPath, baselineBinary, cacheDir, reportPath] = process.argv.slice(2);
if (!reportPath) throw Error('Usage: node tools/benchmark-lint.mjs catalog.json baseline-binary cache-dir report.json');
const catalogBytes = readFileSync(catalogPath);
const catalog = JSON.parse(catalogBytes);
mkdirSync(cacheDir, { recursive: true });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const corpus = new Array(catalog.entries.length);
let cursor = 0, completed = 0;
async function source(url) {
  if (!url) return '';
  const path = join(cacheDir, `${hash(url)}.yml`);
  if (existsSync(path)) return readFileSync(path, 'utf8');
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw Error(`HTTP ${response.status}: ${url}`);
      const text = await response.text();
      writeFileSync(path, text);
      return text;
    } catch (error) { if (attempt === 2) throw error; }
  }
}
await Promise.all(Array.from({ length: 8 }, async () => {
  while (cursor < corpus.length) {
    const index = cursor++;
    const entry = catalog.entries[index];
    try {
      const root = `https://raw.githubusercontent.com/${entry.repo}/${entry.rev}`;
      const packageYaml = await source(entry.sourceVersion === 1 ? null : entry.packageUrl || `${root}/package.yml`);
      const manifestYaml = await source(entry.manifestUrl || `${root}/lzc-manifest.yml`);
      corpus[index] = { repo: entry.repo, rev: entry.rev, packageYaml, manifestYaml };
    } catch (error) {
      corpus[index] = { repo: entry.repo, rev: entry.rev, fetchError: error.message };
    }
    completed++;
    if (completed % 50 === 0 || completed === corpus.length) console.log(`Pinned source fetch: ${completed}/${corpus.length}`);
  }
}));
writeFileSync(join(cacheDir, 'corpus.json'), JSON.stringify(corpus));
const available = corpus.filter(entry => !entry.fetchError);
function previous() {
  return available.map(entry => {
    const input = Buffer.concat([Buffer.from(entry.packageYaml || entry.manifestYaml), Buffer.from([0]), Buffer.from(entry.manifestYaml)]);
    const result = spawnSync(resolve(baselineBinary), [], { input, encoding: 'utf8', timeout: 2000 });
    if (result.error || ![0,1,2].includes(result.status)) throw Error(`Old validator failed: ${result.error?.message || result.stderr}`);
    return { code: result.status, reason: result.stderr.trim() };
  });
}
function current() {
  const results = [];
  for (let index = 0; index < available.length; index += 30) {
    const pieces = [];
    for (const entry of available.slice(index, index + 30)) {
      for (const value of [entry.packageYaml || null, entry.manifestYaml]) {
        const bytes = Buffer.from(value ?? ''), length = Buffer.alloc(4);
        length.writeUInt32LE(value === null ? 0xffffffff : bytes.length); pieces.push(length, bytes);
      }
    }
    const result = spawnSync(resolve('target/release/catalog-lint'), ['--batch'], { input: Buffer.concat(pieces), encoding: 'utf8', timeout: 10000 });
    if (result.error || result.status !== 0) throw Error(`New validator failed: ${result.error?.message || result.stderr}`);
    for (const line of result.stdout.trimEnd().split('\n')) results.push({ code: Number(line[0]), reason: line.slice(2) });
  }
  if (results.length !== available.length) throw Error('Wrong result count');
  return results;
}
function measure(fn) {
  const times = [];
  let results;
  for (let i = 0; i < 3; i++) { const start = performance.now(); results = fn(); times.push(Math.round((performance.now() - start) * 100) / 100); }
  return { timesMs: times, medianMs: [...times].sort((a,b)=>a-b)[1], results };
}
const old = measure(previous), latest = measure(current);
const referenceRoot = process.argv[6];
let previousComplete;
if (referenceRoot) {
  const cli = resolve(referenceRoot, 'scripts/cli.js');
  const start = performance.now();
  let fallbacks = 0, accepted = 0;
  for (const entry of available) {
    const input = Buffer.concat([Buffer.from(entry.packageYaml || entry.manifestYaml), Buffer.from([0]), Buffer.from(entry.manifestYaml)]);
    const native = spawnSync(resolve(baselineBinary), [], { input, encoding: 'utf8', timeout: 2000 });
    if (native.error) throw native.error;
    if (native.status === 0) { accepted++; continue; }
    if (native.status === 1) continue;
    fallbacks++;
    const dir = mkdtempSync(join(tmpdir(), 'lpk-baseline-replay-'));
    try {
      if (entry.packageYaml) writeFileSync(join(dir, 'package.yml'), entry.packageYaml);
      writeFileSync(join(dir, 'lzc-manifest.yml'), entry.manifestYaml);
      writeFileSync(join(dir, 'lzc-build.yml'), 'manifest: ./lzc-manifest.yml\n');
      const fallback = spawnSync(process.execPath, [cli, 'project', 'lint', dir], { encoding: 'utf8', timeout: 15000 });
      if (fallback.error) throw fallback.error;
      if (fallback.status === 0) accepted++;
    } finally { rmSync(dir, { recursive: true, force: true }); }
    if (fallbacks % 10 === 0) console.log(`Old CLI replay: ${fallbacks} fallbacks`);
  }
  previousComplete = {elapsedMs:Math.round((performance.now()-start)*100)/100,iterations:1,fallbacks,accepted,rejected:available.length-accepted,referenceVersion:JSON.parse(readFileSync(join(referenceRoot,'package.json'),'utf8')).version};
}
const counts = values => ({ accepted: values.filter(v=>v.code===0).length, rejected: values.filter(v=>v.code===1).length, deferred: values.filter(v=>v.code===2).length });
const differences = available.flatMap((entry,index) => old.results[index].code !== latest.results[index].code ? [{repo:entry.repo,rev:entry.rev,previous:old.results[index],current:latest.results[index]}] : []);
const report = {
  recordedAt: new Date().toISOString(), catalog: {generatedAt:catalog.generatedAt,count:catalog.count,sha256:hash(catalogBytes)},
  machine: {platform:platform(),arch:arch(),cpu:cpus()[0]?.model,node:process.version},
  samples:available.length,fetchErrors:corpus.filter(entry=>entry.fetchError),
  corpusFingerprint:hash(available.map(e=>`${e.repo} ${e.rev} ${hash(e.packageYaml)} ${hash(e.manifestYaml)}`).join('\n')),
  previous:{binarySha256:hash(readFileSync(baselineBinary)),timesMs:old.timesMs,medianMs:old.medianMs,processesPerIteration:available.length,...counts(old.results)},
  current:{binarySha256:hash(readFileSync('target/release/catalog-lint')),timesMs:latest.timesMs,medianMs:latest.medianMs,processesPerIteration:Math.ceil(available.length/30),...counts(latest.results)},
  previousComplete,
  nativeSpeedup:Math.round(old.medianMs/latest.medianMs*100)/100,differences,
  limits:['Pinned corpus contains only previously indexed apps; it cannot measure recall or false positives among excluded candidates.','Previous timing includes native per-entry checks only, excluding lzc-cli fallback cost; deferred is not a rejection.','Agreement with an old tool is not an independently labeled accuracy score.','Both binaries run locally with the same Rust toolchain; durations cannot be directly compared with GitHub Actions network-inclusive refresh time.'],
};
writeFileSync(reportPath, JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({...report, differences:report.differences.length,fetchErrors:report.fetchErrors.length},null,2));
