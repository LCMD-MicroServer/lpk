#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { resolve } from 'node:path';

export function buildSite(output = 'dist', base = process.env.LPK_SITE_URL || 'https://lcmd-microserver.github.io/lpk/') {
  const url = new URL(base);
  if (!['https:', 'http:'].includes(url.protocol)) throw Error('LPK_SITE_URL must be an HTTP URL');
  base = url.href.replace(/\/?$/, '/');
  mkdirSync(output, { recursive: true });
  cpSync('web', output, { recursive: true });
  const data = JSON.parse(readFileSync('web/catalog.json', 'utf8'));
  const escape = text => String(text ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
  const summary = [];
  mkdirSync(`${output}/entries`, { recursive: true });
  for (const [index, entry] of data.entries.entries()) {
    writeFileSync(`${output}/entries/${index}.json`, JSON.stringify(entry));
    const { contentFiles, composeOverrideYaml, deployParamsUrl, packageUrl, manifestUrl, ...metadata } = entry;
    summary.push({ ...metadata, detailsUrl: `./entries/${index}.json` });
  }
  writeFileSync(`${output}/catalog.json`, JSON.stringify({ ...data, entries: summary }));
  let template = readFileSync('web/index.html', 'utf8');
  const cards = entries => entries.map(entry => `<article class="app-card"><h3>${escape(entry.name)}</h3><span class="package-id">${escape(entry.id)} · LPK v${entry.sourceVersion || 2}</span><p class="app-description">${escape(entry.description || '暂无描述')}</p><a href="https://github.com/${escape(entry.repo)}/tree/${escape(entry.rev)}">${escape(entry.repo)}</a></article>`).join('\n');
  const total = Math.max(1, Math.ceil(data.entries.length / 36));
  const urls = [base];
  mkdirSync(`${output}/browse`, { recursive: true });
  for (let page = 1; page <= total; page++) {
    const href = `browse/${page}.html`;
    urls.push(new URL(href, base).href);
    const nav = Array.from({ length: total }, (_, index) => `<a href="${index + 1}.html"${page === index + 1 ? ' aria-current="page"' : ''}>${index + 1}</a>`).join(' ');
    writeFileSync(`${output}/${href}`, `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="公开 LPK v1/v2 应用目录，第 ${page} 页"><title>LPK 应用目录 · 第 ${page} 页</title><link rel="canonical" href="${escape(new URL(href, base).href)}"><link rel="stylesheet" href="../style.css"></head><body><main class="page"><h1>LPK 应用目录 · 第 ${page} 页</h1><p><a href="../index.html">搜索与下载应用</a></p><div class="app-grid">${cards(data.entries.slice((page-1)*36, page*36))}</div><nav aria-label="目录分页">${nav}</nav></main></body></html>`);
  }
  const structured = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'LPK 应用索引', url: base, description: '搜索公开 LPK v1/v2 项目，在浏览器中打包下载。' };
  template = template.replace('</head>', `<link rel="canonical" href="${escape(base)}"><meta property="og:title" content="LPK 应用索引"><meta property="og:description" content="搜索公开 LPK v1/v2 项目，在浏览器中打包下载。"><meta property="og:url" content="${escape(base)}"><script type="application/ld+json">${JSON.stringify(structured).replace(/</g, '\\u003c')}</script></head>`)
    .replace('<div id="results" class="app-grid"></div>', `<div id="results" class="app-grid">${cards(data.entries.slice(0,36))}</div>`);
  writeFileSync(`${output}/index.html`, template);
  writeFileSync(`${output}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(href => `<url><loc>${escape(href)}</loc></url>`).join('')}</urlset>`);
  writeFileSync(`${output}/robots.txt`, `User-agent: *\nAllow: /\nSitemap: ${new URL('sitemap.xml', base).href}\n`);
  console.log(`Built ${data.entries.length} applications and ${total} crawlable directory pages`);
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) buildSite(process.argv[2]);
