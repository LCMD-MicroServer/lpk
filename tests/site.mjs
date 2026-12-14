import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSite } from '../tools/site.mjs';
const output = mkdtempSync(join(tmpdir(), 'lpk-site-'));
try {
  mkdirSync(join(output, 'browse'));
  writeFileSync(join(output, 'browse/1.html'), 'Old directory page');
  buildSite(output, 'https://example.com/apps/');
  const source = JSON.parse(readFileSync('web/catalog.json', 'utf8'));
  const summary = JSON.parse(readFileSync(join(output, 'catalog.json'), 'utf8'));
  assert.equal(summary.entries.length, source.entries.length);
  assert.equal(summary.entries[0].contentFiles, undefined);
  const detail = JSON.parse(readFileSync(join(output, summary.entries[0].detailsUrl), 'utf8'));
  assert.deepEqual(detail, source.entries[0]);
  const html = readFileSync(join(output, 'index.html'), 'utf8');
  assert.ok(html.includes('rel="canonical" href="https://example.com/apps/"'));
  assert.ok(html.includes('application/ld+json'));
  assert.ok(html.includes(source.entries[0].id));
  const sitemap = readFileSync(join(output, 'sitemap.xml'), 'utf8');
  assert.equal((sitemap.match(/<loc>/g) || []).length, 1);
  assert.ok(!sitemap.includes('/browse/'));
  assert.ok(!html.includes('./browse/'));
  assert.equal(existsSync(join(output, 'browse')), false);
  assert.match(readFileSync(join(output, 'robots.txt'), 'utf8'), /https:\/\/example.com\/apps\/sitemap.xml/);
  console.log('Static rendering, split details, directory removal, and SEO tests passed');
} finally { rmSync(output, { recursive: true, force: true }); }
