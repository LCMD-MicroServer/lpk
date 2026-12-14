import { computeStats } from './stats.js';

const $ = id => document.getElementById(id);
const DAY = 86_400_000;
const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'hot', label: '热门' },
  { id: 'new', label: '最近创建' },
  { id: 'recent', label: '最近更新' },
];
let activeFilter = 'all';
let catalogPromise;
let historyPromise;

const status = (message, error = false) => {
  const node = $('status');
  node.textContent = message;
  node.className = error ? 'error' : '';
};

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function sourceLink(href, className, text) {
  const link = el('a', className, text);
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

export function formatNumber(value) {
  return (Number(value) || 0).toLocaleString('zh-CN');
}

function formatDate(value) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : '未知';
}

function relativeDate(value) {
  const time = Date.parse(value || '');
  if (!Number.isFinite(time)) return '未知';
  const days = Math.max(0, Math.floor((Date.now() - time) / DAY));
  if (days === 0) return '今天';
  if (days === 1) return '昨天';
  if (days < 30) return `${days} 天前`;
  if (days < 365) return `${Math.floor(days / 30)} 个月前`;
  return `${Math.floor(days / 365)} 年前`;
}

async function catalog() {
  if (!catalogPromise) catalogPromise = fetch('./catalog.json').then(response => {
    if (!response.ok) throw Error(`索引加载失败：HTTP ${response.status}`);
    return response.json();
  }).then(data => {
    if (!Array.isArray(data.entries)) throw Error('索引格式无效');
    return data;
  });
  return catalogPromise;
}

async function history() {
  if (!historyPromise) historyPromise = fetch('./history.jsonl')
    .then(response => response.ok ? response.text() : '')
    .then(text => text.split('\n').filter(line => line.trim()).map(line => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean))
    .catch(() => []);
  return historyPromise;
}

const searchFields = new WeakMap();
function rank(entry, query) {
  let fields = searchFields.get(entry);
  if (!fields) {
    fields = [entry.name, entry.id, entry.repo, entry.author, entry.owner, entry.description]
      .filter(Boolean).map(value => String(value).normalize('NFKC').toLocaleLowerCase());
    searchFields.set(entry, fields);
  }
  const terms = query.split(/\s+/);
  let score = 0;
  for (const term of terms) {
    const match = fields.reduce((best, field) => Math.max(best,
      field === term ? 100 : field.split(/[./\s-]/).includes(term) ? 80 : field.includes(term) ? 40 : 0), 0);
    if (!match) return 0;
    score += match;
  }
  return score;
}

function withinDays(value, days) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) && Date.now() - time < days * DAY;
}

function passesFilter(entry) {
  if (activeFilter === 'hot') return (entry.stars || 0) > 0;
  if (activeFilter === 'new') return withinDays(entry.createdAt, 30);
  if (activeFilter === 'recent') return withinDays(entry.pushedAt, 30);
  return true;
}

function sortEntries(entries, query) {
  const sorted = [...entries];
  if (query) {
    return sorted.map(entry => ({ entry, score: rank(entry, query) })).filter(item => item.score)
      .sort((a, b) => b.score - a.score || (b.entry.stars || 0) - (a.entry.stars || 0))
      .map(item => item.entry);
  }
  if (activeFilter === 'recent') return sorted.sort((a, b) => (Date.parse(b.pushedAt || '') || 0) - (Date.parse(a.pushedAt || '') || 0));
  if (activeFilter === 'new') return sorted.sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0));
  if (activeFilter === 'hot') return sorted.sort((a, b) => (b.stars || 0) - (a.stars || 0) || a.name.localeCompare(b.name));
  return sorted.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function appIcon(entry) {
  const box = el('span', 'app-icon');
  box.textContent = entry.name?.[0]?.toLocaleUpperCase() || 'L';
  if (entry.iconUrl) {
    const image = el('img');
    image.src = entry.iconUrl;
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.width = 54; image.height = 54;
    image.onerror = () => { image.style.display = 'none'; };
    box.append(image);
  }
  return box;
}

function appCard(entry) {
  const card = el('article', 'app-card');
  const head = el('div', 'app-card-head');
  head.append(appIcon(entry));
  const title = el('div', 'app-card-title');
  const nameRow = el('div', 'app-name-row');
  nameRow.append(el('h3', '', entry.name), el('span', 'version', `v${entry.version}`));
  title.append(nameRow, el('span', 'package-id', entry.id));
  head.append(title);

  title.append(el('span', 'version', `LPK v${entry.sourceVersion || 2}`));
  const description = el('p', 'app-description', entry.description || '暂无描述');
  const meta = el('div', 'app-meta');
  meta.append(sourceLink(`https://github.com/${entry.repo}/tree/${entry.rev}`, 'source-link', entry.repo));
  meta.append(el('span', 'meta-dot', '·'));
  meta.append(el('span', 'meta-item', `${formatNumber(entry.stars)} 星`));
  meta.append(el('span', 'meta-dot', '·'));
  meta.append(el('span', 'meta-item', `更新于 ${relativeDate(entry.pushedAt)}`));
  if (entry.author) {
    meta.append(el('span', 'meta-dot', '·'));
    meta.append(el('span', 'meta-item', `作者 ${entry.author}`));
  }

  const actions = el('div', 'app-actions');
  const button = el('button', 'download', '下载 LPK');
  button.type = 'button';
  button.onclick = () => download(entry, button);
  actions.append(button);

  card.append(head, description, meta, actions);
  return card;
}

export async function search() {
  try {
    const data = await catalog();
    if (!$('heroStats').children.length) renderHero(data);
    const query = $('query').value.trim().normalize('NFKC').toLocaleLowerCase();
    const entries = sortEntries(data.entries.filter(entry => passesFilter(entry)), query);
    const results = $('results');
    results.replaceChildren();
    let shown = 0;
    const appendBatch = () => {
      for (const entry of entries.slice(shown, shown + 36)) results.append(appCard(entry));
      shown += 36;
      const more = $('loadMore');
      if (more) { more.hidden = shown >= entries.length; more.onclick = appendBatch; }
    };
    appendBatch();
    const filterLabel = FILTERS.find(filter => filter.id === activeFilter)?.label || '全部';
    $('listTitle').textContent = query ? '搜索结果' : filterLabel;
    $('resultCount').textContent = `${entries.length} 个应用`;
    status(query && !entries.length ? '没有找到匹配的 LPK 项目' : '');
  } catch (error) { status(error.message, true); }
}

export function ensureStats(data) {
  const stats = data.stats?.kpis ? data.stats : computeStats(data.entries);
  return {
    ...stats,
    sources: stats.sources || [],
    authors: stats.authors || [],
    freshness: stats.freshness || { d7: 0, d30: 0, d90: 0, older: 0, unknown: 0 },
    stars: stats.stars || { total: 0, zero: 0, under10: 0, under100: 0, atLeast100: 0 },
    years: stats.years || [],
    topStars: stats.topStars || [],
  };
}

function renderHero(data) {
  const stats = ensureStats(data);
  const box = $('heroStats');
  box.replaceChildren();
  for (const [value, label] of [
    [stats.kpis.count, '个应用'],
    [stats.kpis.sources, '个来源'],
    [stats.kpis.authors, '位作者'],
    [stats.kpis.stars, '颗星标'],
  ]) {
    const item = el('div', 'hero-stat');
    item.append(el('strong', '', formatNumber(value)), el('span', '', label));
    box.append(item);
  }
  $('generatedAt').textContent = `索引更新于 ${formatDate(data.generatedAt)}`;
}

function renderFilters() {
  const box = $('filters');
  box.replaceChildren();
  for (const filter of FILTERS) {
    const button = el('button', `filter${filter.id === activeFilter ? ' active' : ''}`, filter.label);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(filter.id === activeFilter));
    button.onclick = () => {
      activeFilter = filter.id;
      renderFilters();
      search();
    };
    box.append(button);
  }
}

export async function renderStatsRoute() {
  const root = $('stats');
  root.replaceChildren(el('p', 'muted', '正在加载统计…'));
  try {
    const [data, rows] = await Promise.all([catalog(), history()]);
    const { renderStats } = await import('./stats-view.js');
    renderStats(data, rows);
    renderHero(data);
  } catch (error) {
    root.replaceChildren(el('p', 'error', error.message));
  }
}

export function renderRoute() {
  const stats = globalThis.location?.hash === '#stats';
  $('appsView').hidden = stats;
  $('statsView').hidden = !stats;
  $('navApps').classList.toggle('active', !stats);
  $('navStats').classList.toggle('active', stats);
  if (stats) renderStatsRoute(); else search();
}

function encodeInput(packageYaml, manifestYaml, icon, files, extras) {
  const encoder = new TextEncoder();
  const pieces = [encoder.encode(packageYaml), encoder.encode(manifestYaml), icon];
  for (const file of files) pieces.push(encoder.encode(file.path), file.bytes);
  for (const file of extras) pieces.push(encoder.encode(file.path), file.bytes);
  const total = pieces.reduce((sum, piece) => sum + 4 + piece.length, 8);
  if (total > 64 * 1024 * 1024) throw Error('项目静态文件超过浏览器打包上限 64 MiB');
  const input = new Uint8Array(total), view = new DataView(input.buffer);
  let offset = 0;
  const append = piece => { view.setUint32(offset, piece.length, true); offset += 4; input.set(piece, offset); offset += piece.length; };
  pieces.slice(0, 3).forEach(append);
  view.setUint32(offset, files.length, true); offset += 4;
  pieces.slice(3, 3 + files.length * 2).forEach(append);
  view.setUint32(offset, extras.length, true); offset += 4;
  pieces.slice(3 + files.length * 2).forEach(append);
  return input;
}

async function asset(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error(`项目文件下载失败：HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function buildInWasm(input) {
  const worker = new Worker('./worker.js', { type: 'module' });
  return new Promise((resolve, reject) => {
    worker.onmessage = event => event.data.ok ? resolve(event.data.bytes) : reject(Error(event.data.error));
    worker.onerror = event => reject(Error(event.message));
    worker.postMessage(input.buffer, [input.buffer]);
  }).finally(() => worker.terminate());
}

export async function download(entry, button) {
  button.disabled = true;
  try {
    if (entry.detailsUrl) {
      const response = await fetch(entry.detailsUrl);
      if (!response.ok) throw Error(`应用详情加载失败：HTTP ${response.status}`);
      entry = await response.json();
    }
    status(`正在读取 ${entry.repo} 的清单和项目文件…`);
    const root = `https://raw.githubusercontent.com/${entry.repo}/${entry.rev}`;
    const [packageBytes, manifestBytes, icon, deployParams, ...content] = await Promise.all([
      entry.sourceVersion === 1 ? Promise.resolve(new Uint8Array()) : asset(entry.packageUrl || `${root}/package.yml`),
      asset(entry.manifestUrl || `${root}/lzc-manifest.yml`),
      entry.iconUrl ? asset(entry.iconUrl) : Promise.resolve(new Uint8Array()),
      entry.deployParamsUrl ? asset(entry.deployParamsUrl) : Promise.resolve(new Uint8Array()),
      ...(entry.contentFiles || []).map(file => asset(file.url)),
    ]);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const packageYaml = decoder.decode(packageBytes);
    const manifestYaml = decoder.decode(manifestBytes);
    const files = (entry.contentFiles || []).map((file, index) => ({ path: file.path, bytes: content[index] }));
    const extras = [];
    if (entry.deployParamsUrl) extras.push({ path: 'deploy_params.yml', bytes: deployParams });
    if (entry.composeOverrideYaml) extras.push({ path: 'compose.override.yml', bytes: new TextEncoder().encode(entry.composeOverrideYaml) });
    status(`正在用 Rust/Wasm 打包 ${entry.name}…`);
    const bytes = await buildInWasm(encodeInput(packageYaml, manifestYaml, icon, files, extras));
    const url = URL.createObjectURL(new Blob([bytes], { type: entry.sourceVersion === 1 ? 'application/zip' : 'application/x-tar' }));
    const link = document.createElement('a');
    link.href = url; link.download = `${entry.id}-v${entry.version}.lpk`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    status(`已下载 ${link.download}（${(bytes.byteLength / 1024).toFixed(1)} KiB）`);
  } catch (error) { status(error instanceof TypeError ? '项目文件无法在浏览器中读取（网络或跨域限制）' : error.message, true); }
  finally { button.disabled = false; }
}

let searchTimer;
$('query').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(search, 120); };
if (typeof window !== 'undefined') window.addEventListener('hashchange', renderRoute);
renderFilters();
status('正在加载应用索引…');
renderRoute();
