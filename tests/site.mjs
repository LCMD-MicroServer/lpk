import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSite } from '../tools/site.mjs';
const output = mkdtempSync(join(tmpdir(), 'lpk-site-'));
try {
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
  const pages = Math.max(1, Math.ceil(source.entries.length / 36));
  assert.equal((sitemap.match(/<loc>/g) || []).length, pages + 1);
  const last = readFileSync(join(output, `browse/${pages}.html`), 'utf8');
  assert.ok(last.includes(source.entries.at(-1).id));
  assert.match(readFileSync(join(output, 'robots.txt'), 'utf8'), /https:\/\/example.com\/apps\/sitemap.xml/);
  console.log('Static rendering, split details, pagination, and SEO tests passed');
} finally { rmSync(output, { recursive: true, force: true }); }
