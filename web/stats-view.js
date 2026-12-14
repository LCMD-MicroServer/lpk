import { el, sourceLink, formatNumber, ensureStats } from './app.js';

const $ = id => document.getElementById(id);

function rankingRow(row, max, total, hrefFor) {
  const item = el('div', 'rank-row');
  const name = hrefFor ? sourceLink(hrefFor(row.name), 'rank-name', row.name) : el('span', 'rank-name', row.name);
  const track = el('span', 'rank-track');
  const fill = el('span', 'rank-fill');
  fill.style.width = `${Math.max(2, (100 * row.count) / max)}%`;
  track.append(fill);
  const value = el('span', 'rank-value');
  value.append(el('strong', '', formatNumber(row.count)));
  value.append(el('span', '', `${Math.round((100 * row.count) / Math.max(1, total))}%`));
  item.append(name, track, value);
  return item;
}

function rankingPanel(title, rows, total, hrefFor, note = `${formatNumber(rows.length)} 个`) {
  const panel = el('section', 'panel ranking-panel');
  const head = el('div', 'panel-head');
  head.append(el('h2', '', title), el('span', 'panel-note', note));
  const list = el('div', 'rank-list');
  const max = Math.max(1, ...rows.map(row => row.count));
  let shown = 15;
  const draw = () => {
    list.replaceChildren();
    for (const row of rows.slice(0, shown)) list.append(rankingRow(row, max, total, hrefFor));
  };
  draw();
  panel.append(head, list);
  if (rows.length > shown) {
    const more = el('button', 'more', `显示更多 · 还剩 ${rows.length - shown} 个`);
    more.type = 'button';
    more.onclick = () => {
      shown += 15;
      draw();
      if (shown >= rows.length) more.remove(); else more.textContent = `显示更多 · 还剩 ${rows.length - shown} 个`;
    };
    panel.append(more);
  }
  return panel;
}

function barSection(title, rows) {
  const section = el('section', 'panel');
  section.append(el('h2', '', title));
  const list = el('div', 'bar-list');
  const max = Math.max(1, ...rows.map(([, value]) => value));
  for (const [label, value] of rows) {
    const item = el('div', 'bar-row');
    const track = el('span', 'bar-track');
    const fill = el('span', 'bar-fill');
    fill.style.width = `${Math.max(1, (100 * value) / max)}%`;
    track.append(fill);
    item.append(el('span', 'bar-name', label), track, el('span', 'bar-value', formatNumber(value)));
    list.append(item);
  }
  section.append(list);
  return section;
}

function svgEl(tag, attributes = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

function trendChart(title, rows, pick, format) {
  const values = rows.map(pick).filter(value => Number.isFinite(value));
  if (values.length < 2) return null;
  const card = el('section', 'trend-card');
  const first = values[0];
  const last = values.at(-1);
  const delta = last - first;
  card.append(el('h3', '', title));
  card.append(el('p', 'trend-delta', delta === 0 ? '与首日持平' : `${delta > 0 ? '+' : '−'}${format(Math.abs(delta))}（较首日）`));
  const W = 640, H = 150, PAD = { left: 54, right: 14, top: 14, bottom: 24 };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = index => PAD.left + (index / (values.length - 1)) * (W - PAD.left - PAD.right);
  const y = value => PAD.top + (1 - (value - min) / span) * (H - PAD.top - PAD.bottom);
  const path = values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join('');
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': title });
  svg.append(svgEl('path', { d: path, class: 'trend-line' }));
  for (const [index, value] of [[0, first], [values.length - 1, last]]) {
    const label = svgEl('text', { x: x(index), y: H - 4, 'text-anchor': index ? 'end' : 'start' });
    label.textContent = format(value);
    svg.append(label);
  }
  card.append(svg);
  return card;
}

export function renderStats(data, rows) {
  const stats = ensureStats(data);
  const root = $('stats');
  root.replaceChildren();

  const kpis = el('div', 'kpi-grid');
  for (const [value, label] of [
    [stats.kpis.count, '应用'],
    [stats.kpis.sources, '来源 / 组织'],
    [stats.kpis.authors, '作者'],
    [stats.kpis.stars, '总星标'],
  ]) {
    const card = el('div', 'kpi');
    card.append(el('strong', '', formatNumber(value)), el('span', '', label));
    kpis.append(card);
  }
  root.append(kpis);

  const columns = el('div', 'stats-columns');
  columns.append(rankingPanel('来源 / 组织', stats.sources, stats.kpis.count, owner => `https://github.com/${owner}`, `${formatNumber(stats.kpis.sources)} 个`));
  columns.append(rankingPanel('作者', stats.authors, stats.kpis.count, null, `${formatNumber(stats.kpis.authors)} 位`));
  root.append(columns);

  const distributions = el('div', 'stats-columns');
  distributions.append(barSection('最近更新', [
    ['7 天内', stats.freshness.d7],
    ['30 天内', stats.freshness.d30],
    ['90 天内', stats.freshness.d90],
    ['更早', stats.freshness.older],
    ['未知', stats.freshness.unknown],
  ]));
  distributions.append(barSection('星标分布', [
    ['0 星', stats.stars.zero],
    ['1–9 星', stats.stars.under10],
    ['10–99 星', stats.stars.under100],
    ['100+ 星', stats.stars.atLeast100],
  ]));
  root.append(distributions);

  const bottom = el('div', 'stats-columns');
  bottom.append(barSection('创建年份', stats.years.map(([year, count]) => [String(year), count])));
  const popular = el('section', 'panel');
  popular.append(el('h2', '', '最受欢迎仓库'));
  const list = el('div', 'popular-list');
  for (const row of stats.topStars) {
    const item = el('div', 'popular-row');
    item.append(sourceLink(`https://github.com/${row.repo}`, 'rank-name', row.repo));
    item.append(el('span', 'popular-stars', `${formatNumber(row.stars)} 星`));
    list.append(item);
  }
  popular.append(list);
  bottom.append(popular);
  root.append(bottom);

  const trends = el('section', 'trends');
  trends.append(el('h2', '', '每日趋势'));
  if (rows.length < 2) {
    trends.append(el('p', 'muted', '历史数据积累中。索引每天自动记录一次，至少两天后开始显示趋势。'));
  } else {
    const grid = el('div', 'trend-grid');
    for (const chart of [
      trendChart('应用总数', rows, row => row.count, formatNumber),
      trendChart('来源 / 组织', rows, row => row.sources, formatNumber),
      trendChart('作者', rows, row => row.authors, formatNumber),
      trendChart('总星标', rows, row => row.stars, formatNumber),
    ]) if (chart) grid.append(chart);
    trends.append(grid);
  }
  root.append(trends);
}

