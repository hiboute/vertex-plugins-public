// Data (kinds/data.js): the dashboard format, CSV and type inference, widget results computed by
// the server, the agent's and the person's ops, the tool, the routes with a real store, the page.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {apply as applyMemory} from '../../../projects/project-memory/index.js';
import {apply} from '../index.js';
import {createComments} from '../docs.js';
import {renderArtifact} from '../render.js';
import {applyOps, buildPrompt, checkData, cleanSource, cleanTheme, computeAll, computeWidget, createKind, dataPage, dataPreview, dataText, datasetCsv, dataXlsx, dateBucket, evalMeasure, evalRow, formatNumber, inferType, liveText, paletteOf, parseCsv, parseData, parseExpr, prettyLabel, query, rowsFromAnswer, sourcesHtml, tableFrom, tablesOfFile, toDate, toNumber, viewOf, widgetSvg} from './data.js';
import {readXlsx} from '../xlsx.js';

const CSV = 'month,region,revenue,units\n2024-01,North,"1,200",10\n2024-01,South,800,7\n2024-02,North,1500,12\n2024-02,South,900,9\n2024-03,North,1700,14\n';

function sample() {
  const d = parseData({});
  applyOps(d, [{op: 'add_dataset', name: 'Sales', csv: CSV}]);
  return d;
}

test('CSV, numbers, dates and column types', () => {
  assert.deepEqual(parseCsv('a;b\n"x;y";2\n\n'), [['a', 'b'], ['x;y', '2']]);
  assert.deepEqual(parseCsv('a\tb\n1\t"say ""hi"""'), [['a', 'b'], ['1', 'say "hi"']]);
  assert.equal(toNumber('$1,234.5'), 1234.5);
  assert.equal(toNumber('45%'), 45);
  assert.equal(toNumber('abc'), null);
  assert.equal(toDate('2024/3/5'), '2024-03-05');
  assert.equal(toDate('2024-13-01'), null);
  assert.equal(inferType(['1', '', '2.5']), 'number');
  assert.equal(inferType(['2024-01-01', '2024-02']), 'date');
  assert.equal(inferType(['a', '1']), 'text');
  const t = tableFrom({rows: [{name: 'A', n: '3'}, {name: 'B', n: 4}]});
  assert.deepEqual(t.columns, [{name: 'name', type: 'text'}, {name: 'n', type: 'number'}]);
  assert.deepEqual(t.rows, [['A', 3], ['B', 4]]);
  assert.throws(() => tableFrom({}), /csv text or rows/);
});

test('parse never trusts its input', () => {
  const d = parseData(JSON.stringify({datasets: [{id: 'd1', name: 'X', columns: [{name: 'a', type: 'number'}, {name: 'a'}, 'b'], rows: [['1', 2, 3], 'junk']}],
    widgets: [{id: 'w1', kind: 'evil', w: 9, h: -1, dataset: 'nope', limit: 'x'}, {id: 'w1', kind: 'kpi'}], filters: [{column: 'a', dataset: 'd1', values: ['1']}, {}]}));
  assert.deepEqual(d.datasets[0].columns.map((c) => c.name), ['a', 'a (2)', 'b']);
  assert.deepEqual(d.datasets[0].rows, [[1, '2', '3'], [null, '', '']]);
  assert.equal(d.widgets[0].kind, 'bar');
  assert.equal(d.widgets[0].w, 4);
  assert.equal(d.widgets[0].h, 1);
  assert.equal(d.widgets[0].dataset, 'd1');
  assert.notEqual(d.widgets[1].id, 'w1');
  assert.equal(d.filters.length, 1);
  assert.equal(parseData('not json').datasets.length, 0);
  assert.equal(JSON.parse(dataText(d)).format, 'vx-data');
});

test('the server computes every widget', () => {
  const d = sample();
  applyOps(d, [
    {op: 'add_widget', kind: 'kpi', title: 'Revenue', y: ['revenue'], x: 'month', format: 'currency'},
    {op: 'add_widget', kind: 'line', x: 'month', y: ['revenue'], groupBy: 'region'},
    {op: 'add_widget', kind: 'bar', x: 'region', y: ['revenue', 'units'], agg: 'avg'},
    {op: 'add_widget', kind: 'pie', x: 'month', y: ['revenue'], limit: 2},
    {op: 'add_widget', kind: 'table', x: 'region', y: ['revenue'], agg: 'sum'},
    {op: 'add_widget', kind: 'table', y: ['region', 'units'], sort: '-units', filter: [{column: 'units', op: 'gte', value: 9}]},
    {op: 'add_widget', kind: 'scatter', x: 'units', y: ['revenue']},
    {op: 'add_widget', kind: 'text', text: '## Notes\n- **up**'},
    {op: 'add_widget', kind: 'bar', x: 'nope', y: ['revenue']},
  ]);
  const [kpi, line, bar, pie, grouped, rows, scatter, text, broken] = d.widgets.map((w) => computeWidget(d, w));
  assert.equal(kpi.value, 6100);
  assert.equal(kpi.display, '$6,100');
  assert.deepEqual(kpi.spark, [2000, 2400, 1700]);
  assert.deepEqual(line.labels, ['2024-01', '2024-02', '2024-03']);
  assert.deepEqual(line.series, [{name: 'North', values: [1200, 1500, 1700]}, {name: 'South', values: [800, 900, null]}]);
  assert.deepEqual(bar.labels, ['North', 'South']);
  assert.deepEqual(bar.series.map((s) => s.values), [[1466.666667, 850], [12, 8]]);
  assert.deepEqual(pie.labels, ['2024-01', 'Other']);
  assert.deepEqual(pie.series[0].values, [2000, 4100]);
  assert.deepEqual(grouped.rows, [['North', 4400], ['South', 1700]]);
  assert.deepEqual(rows.rows, [['North', 14], ['North', 12], ['North', 10], ['South', 9]]);
  assert.equal(scatter.series[0].points.length, 5);
  assert.match(text.html, /<h2>Notes<\/h2>/);
  assert.match(broken.error, /No column "nope"/);
  assert.equal(line.title, 'Revenue by month and region');
  // The global chips filter the widgets of their dataset.
  applyOps(d, [{op: 'set_filters', filters: [{dataset: 'Sales', column: 'region', values: ['South']}]}]);
  assert.equal(computeAll(d)[d.widgets[0].id].value, 1700);
  assert.throws(() => applyOps(d, [{op: 'set_filters', filters: [{dataset: 'Sales', column: 'nope'}]}]), /No column/);
  assert.equal(formatNumber(1234567, 'compact'), '1.2M');
  assert.equal(formatNumber(0.256, 'percent'), '25.6%');
  assert.equal(formatNumber(1500, 'currency:EUR'), '\u20ac1,500');
});

test('ops: datasets and widgets, by the agent and the person', () => {
  const d = sample();
  const ds = d.datasets[0];
  applyOps(d, [{op: 'append_rows', dataset: ds.id, csv: 'region,month,units,revenue\nSouth,2024-03,5,600'}]);
  assert.deepEqual(ds.rows.at(-1), ['2024-03', 'South', 600, 5]);
  applyOps(d, [{op: 'append_rows', dataset: 'sales', rows: [{month: '2024-04', region: 'North', revenue: 10, units: 1}]}]);
  assert.equal(ds.rows.length, 7);
  const [a] = applyOps(d, [{op: 'add_widget', kind: 'bar', x: 'region', y: ['units']}]);
  const [b] = applyOps(d, [{op: 'add_widget', kind: 'kpi', y: 'units', after: undefined}]);
  applyOps(d, [{op: 'update_widget', widget: a, kind: 'line', title: 'Units'}, {op: 'move_widget', widget: b, to: 0}]);
  assert.deepEqual(d.widgets.map((w) => w.id), [b, a]);
  assert.equal(d.widgets[1].kind, 'line');
  assert.equal(d.widgets[1].x, 'region');
  assert.throws(() => applyOps(d, [{op: 'delete_widget', widget: 'gone'}]), /Op 1: No widget "gone"/);
  applyOps(d, [{op: 'delete_widget', widget: 'gone'}, {op: 'update_widget', widget: 'gone', title: 'x'}], {person: true});
  applyOps(d, [{op: 'set_column_type', dataset: ds.id, column: 'units', type: 'text'}]);
  assert.equal(ds.rows[0][3], '10');
  applyOps(d, [{op: 'replace_rows', dataset: ds.id, csv: 'k,v\na,1'}, {op: 'rename_dataset', dataset: ds.id, name: 'Small'}]);
  assert.deepEqual(ds.columns.map((c) => c.type), ['text', 'number']);
  assert.equal(ds.name, 'Small');
  assert.match(computeWidget(d, d.widgets[1]).error, /No column "region"/);
  assert.throws(() => applyOps(d, [{op: 'add_dataset', name: 'Big', rows: [['n'], ...Array.from({length: 5001}, (_x, i) => [i])]}]), /at most 5000 rows/);
  assert.throws(() => applyOps(d, [{op: 'nope'}]), /op must be/);
  applyOps(d, [{op: 'delete_dataset', dataset: ds.id}]);
  assert.equal(d.datasets.length, 0);
  const q = query(sample(), {dataset: 'Sales', groupBy: 'region', y: ['units'], agg: 'avg'});
  assert.deepEqual(q.result.map((r) => r['avg(units)']), [12, 8]);
  assert.equal(query(sample(), {dataset: 'Sales'}).stats.revenue.sum, 6100);
});

test('the page and the card preview', () => {
  const d = sample();
  applyOps(d, [{op: 'add_widget', kind: 'kpi', title: 'Revenue <b>', y: ['revenue']}, {op: 'add_widget', kind: 'bar', x: 'region', y: ['revenue']}, {op: 'add_widget', kind: 'table'}]);
  const html = dataPage(d, {title: 'Sales & more', date: '2026-01-02T00:00:00Z'});
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /Sales &amp; more/);
  assert.match(html, /Revenue &lt;b&gt;/);
  assert.match(html, /<svg[^>]*role="img"/);
  assert.match(html, /<table data-source="/);
  // The only script is the page's own: tooltips and #print.
  assert.equal(html.match(/<script/g).length, 1);
  assert.match(html, /data-tip="North\n4,400"/);
  const p = dataPreview(d);
  assert.deepEqual(p.widgets.map((w) => w.kind), ['kpi', 'bar', 'table']);
  assert.ok(JSON.stringify(p).length < 4000);
  assert.equal(createKind({}).page('{"not":"data"}'), null);
});

async function world(t) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-data-'));
  t.after(() => rm(temp, {recursive: true, force: true}));
  const routes = new Map();
  const services = new Map();
  const cwd = join(temp, 'chats');
  await mkdir(cwd, {recursive: true});
  const prompts = [];
  const created = [];
  const sessionController = {
    list: async () => ({items: created.map((sessionId) => ({sessionId}))}),
    create: async ({sessionId}) => { created.push(sessionId); },
    rename: async () => {},
    prompt: async (input) => { prompts.push(input); },
  };
  const ctx = {
    connection: {fetch: {register: (route) => routes.set(route.path, route)}},
    on: () => {},
    provide: (name, value) => services.set(name, value),
    get: (name) => services.get(name) ?? (name === 'workingDirectory' ? {get: () => cwd} : name === 'workspaceRegistry' ? {list: () => [], create: async (path, title) => ({id: 'w1', path, title})} : name === 'sessionController' ? sessionController : undefined),
  };
  process.env.CHAT_MODE_DIR = join(temp, 'chats-space');
  process.env.DSH_HOME = join(temp, 'dsh');
  applyMemory(ctx, {home: join(temp, 'state'), projectsHome: join(temp, 'projects')});
  apply(ctx);
  const call = async (path, input) => {
    const url = new URL(path, 'http://localhost');
    const response = await routes.get(url.pathname).fetch(new Request(url, input ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(input)} : {}));
    return {status: response.status, body: (response.headers.get('content-type') ?? '').includes('json') ? await response.json() : await response.text()};
  };
  const service = () => services.get('projectKnowledge');
  return {call, prompts, service, home: join(temp, 'dsh')};
}

test('the agent tool: create, read, edit, query, reply', async (t) => {
  const w = await world(t);
  const comments = createComments({home: w.home});
  const kind = createKind({service: w.service, where: async () => ({}), comments, ask: async () => ({sessionId: 's'})});
  defineTool(kind.tool());
  const made = await kind.run({action: 'create', title: 'Sales', datasets: [{name: 'Sales', csv: CSV}], widgets: [{kind: 'kpi', title: 'Revenue', y: ['revenue']}], label: 'First'});
  assert.equal(made.artifact.type, 'data');
  assert.equal(made.artifact.label, 'First');
  assert.equal(made.widgets[0].result.value, 6100);
  const id = made.artifact.id;
  const read = await kind.run({action: 'read', id});
  assert.equal(read.datasets[0].rows, 5);
  assert.equal(read.datasets[0].first.length, 5);
  const edit = await kind.run({action: 'edit', id, ops: [{op: 'add_widget', kind: 'bar', x: 'region', y: ['revenue']}, {op: 'update_widget', widget: read.widgets[0].id, format: 'compact'}], label: 'Chart'});
  assert.equal(edit.artifact.versions, 2);
  assert.deepEqual(edit.widgets.map((x) => x.kind), ['kpi', 'bar']);
  await assert.rejects(kind.run({action: 'edit', id, ops: [{op: 'delete_widget', widget: 'nope'}]}), /No widget/);
  const q = await kind.run({action: 'query', id, dataset: 'Sales', groupBy: 'month'});
  assert.equal(q.artifact.id, id);
  assert.equal(q.query.groups, 3);
  const thread = await comments.add(id, {blockId: read.widgets[0].id, text: 'why?'});
  const reply = await kind.run({action: 'reply', id, comment: thread.id, text: 'Because.', resolve: true});
  assert.equal(reply.comment.resolved, true);
});

test('the routes: made on the Artifacts page, CSV, live edits, comments call the agent, restore', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/data/create', {title: '', csv: CSV, name: 'Sales'});
  assert.equal(made.status, 200);
  const id = made.body.artifact.id;
  assert.equal(made.body.artifact.title, 'Untitled dashboard');
  const dsId = made.body.data.datasets[0].id;
  const e1 = await w.call('/api/artifacts/data/ops', {id, title: 'Sales', ops: [{op: 'add_widget', kind: 'bar', dataset: dsId, x: 'region', y: ['revenue']}]});
  const wid = e1.body.data.widgets[0].id;
  assert.deepEqual(e1.body.results[wid].labels, ['North', 'South']);
  assert.match(e1.body.svgs[wid], /<rect/);
  await w.call('/api/artifacts/data/ops', {id, ops: [{op: 'update_widget', widget: wid, kind: 'pie'}]});
  const got = await w.call('/api/artifacts/data?id=' + id);
  assert.equal(got.body.artifact.title, 'Sales');
  assert.equal(got.body.data.widgets[0].kind, 'pie');
  assert.equal(got.body.artifact.versions.length, 2, 'the person\'s edits in one stretch share a version');
  const same = await w.call('/api/artifacts/data?id=' + id + '&stamp=' + encodeURIComponent(got.body.stamp));
  assert.equal(same.body.same, true);
  const bad = await w.call('/api/artifacts/data/ops', {id, ops: [{op: 'add_widget', kind: 'bar', dataset: 'nope'}]});
  assert.equal(bad.status, 400);
  const c = await w.call('/api/artifacts/data/comment', {id, action: 'add', widgetId: wid, text: '@Vertex make it a bar chart', name: 'Ana'});
  assert.equal(c.body.asked, true);
  assert.equal(c.body.comments[0].blockId, wid);
  assert.match(w.prompts[0].content[0].text, /dashboard tool/);
  const asked = await w.call('/api/artifacts/data/ask', {id, text: 'Add a KPI', widgetId: wid});
  assert.equal(asked.body.asked, true);
  assert.match(w.prompts[1].content[0].text, /Add a KPI/);
  const list = await w.call('/api/artifacts/list');
  assert.equal(list.body.artifacts[0].preview.widgets[0].kind, 'pie');
  const page = await w.call('/api/artifacts/render?id=' + id);
  assert.equal(page.body.kind, 'html');
  assert.match(page.body.html, /<h1>Sales<\/h1>/);
  const v1 = await w.call('/api/artifacts/data/version?id=' + id + '&version=1');
  assert.equal(v1.body.data.widgets.length, 0);
  const restored = await w.call('/api/artifacts/data/restore', {id, version: 1});
  assert.equal(restored.body.artifact.versions.length, 3);
  assert.equal((await w.call('/api/artifacts/data?id=' + id)).body.data.widgets.length, 0);
  assert.equal(typeof renderArtifact, 'function');
});

test('formats: layout, sections, steps and the short, by ops', () => {
  const d = sample();
  applyOps(d, [
    {op: 'set_format', layout: 'analysis'},
    {op: 'set_intro', text: 'The year in **numbers**.'},
    {op: 'add_section', section: 's1', heading: 'North leads', text: 'North sold more.'},
    {op: 'add_widget', widget: 'wb', kind: 'bar', x: 'region', y: ['revenue'], section: 's1'},
    {op: 'add_widget', widget: 'wl', kind: 'line', x: 'month', y: ['revenue']},
    {op: 'add_section', heading: 'Over time', widgets: ['wl', 'nope'], after: 's1'},
    {op: 'add_step', step: 'p1', heading: 'First', text: 'It starts.', widget: 'wl'},
    {op: 'add_step', heading: 'Then', text: 'It grows.'},
    {op: 'add_widget', widget: 'wk', kind: 'kpi', y: ['revenue'], step: 'p1'},
  ]);
  assert.equal(d.layout, 'analysis');
  assert.deepEqual(d.sections.map((x) => x.widgets), [['wb'], ['wl']]);
  assert.equal(d.steps[0].widget, 'wk');
  applyOps(d, [{op: 'move_section', section: d.sections[1].id, to: 0}, {op: 'update_step', step: 'p1', heading: 'Start', widget: 'wb'}, {op: 'delete_widget', widget: 'wb'}]);
  assert.equal(d.sections[1].id, 's1');
  assert.deepEqual(d.sections[1].widgets, []);
  assert.equal(d.steps[0].heading, 'Start');
  assert.equal(d.steps[0].widget, '', 'a deleted widget leaves the steps');
  applyOps(d, [{op: 'set_format', layout: 'short'}]);
  assert.equal(d.short.widget, 'wl', 'the short picks the first chart');
  applyOps(d, [{op: 'set_short', headline: 'Up 40%', takeaway: 'North grew.', source: 'Sales log'}]);
  assert.equal(d.short.headline, 'Up 40%');
  assert.throws(() => applyOps(d, [{op: 'set_short', widget: 'gone'}]), /No widget "gone"/);
  assert.throws(() => applyOps(d, [{op: 'set_format', layout: 'poster'}]), /layout must be/);
  assert.throws(() => applyOps(d, [{op: 'update_section', section: 'gone'}]), /No section "gone"/);
  applyOps(d, [{op: 'update_section', section: 'gone', heading: 'x'}, {op: 'delete_step', step: 'gone'}], {person: true});
  // Kept as JSON and read back, never trusting the blocks.
  const back = parseData(dataText(d));
  assert.equal(back.layout, 'short');
  assert.equal(back.steps.length, 2);
  assert.equal(back.intro, 'The year in **numbers**.');
  const evil = parseData({layout: 'evil', sections: [{id: 'x', heading: 'h'.repeat(500), widgets: ['ghost']}], steps: 'no', short: {widget: 'ghost', headline: 7}, theme: {colors: {primary: 'red', accent: '#AABBCC'}, fonts: {body: 'Inter;}</style>'}}});
  assert.equal(evil.layout, '');
  assert.equal(evil.sections[0].heading.length, 160);
  assert.deepEqual(evil.sections[0].widgets, []);
  assert.equal(evil.short.widget, '');
  assert.deepEqual(evil.theme, {name: '', colors: {accent: '#aabbcc'}, fonts: {body: 'Inter/style'}});
  assert.equal(cleanTheme(null), null);
  for (const k of ['dashboard', 'analysis', 'scrolly', 'short']) assert.ok(buildPrompt(k).length > 20);
});

test('the page in each format, and the design system colours', () => {
  const d = sample();
  applyOps(d, [{op: 'add_widget', widget: 'wb', kind: 'bar', title: 'By region', x: 'region', y: ['revenue']}, {op: 'add_widget', widget: 'wk', kind: 'kpi', title: 'Total', y: ['revenue']},
    {op: 'add_section', heading: 'Regions <now>', text: 'North **leads**.', widgets: ['wb']}, {op: 'add_step', heading: 'One', text: 'A.', widget: 'wb'}, {op: 'add_step', heading: 'Two', text: 'B.', widget: 'wk'}, {op: 'add_step', heading: 'Three', text: 'C.'},
    {op: 'set_short', headline: 'North <leads>', takeaway: 'By far.', widget: 'wb', source: 'Log'}]);
  const dash = dataPage(d, {title: 'T'});
  assert.match(dash, /class="grid"/);
  assert.equal(dash.match(/<script/g).length, 1);
  d.layout = 'analysis';
  const an = dataPage(d, {title: 'T'});
  assert.match(an, /<article class="doc">/);
  assert.match(an, /<h2>Regions &lt;now&gt;<\/h2>/);
  assert.match(an, /<b>leads<\/b>/);
  assert.match(an, /<figure class="fig" id="w-wb"><figcaption>By region/);
  assert.equal(an.match(/<script/g).length, 1);
  d.layout = 'scrolly';
  const sc = dataPage(d, {title: 'T'});
  assert.match(sc, /IntersectionObserver/);
  assert.match(sc, /class="sticky|class="stick"/);
  assert.equal((sc.match(/class="sfig/g) ?? []).length, 2);
  assert.equal((sc.match(/<section class="step/g) ?? []).length, 3);
  assert.match(sc, /<section class="step" data-w="wk">.*Three/s, 'a step without a chart keeps the one before');
  d.layout = 'short';
  const sh = dataPage(d, {title: 'T', date: '2026-01-02T00:00:00Z'});
  assert.match(sh, /aspect-ratio:1080\/1350/);
  assert.match(sh, /<h1>North &lt;leads&gt;<\/h1>/);
  assert.match(sh, /By far\./);
  assert.match(sh, /Log · \d{1,2} \w{3} \d{4}/);
  // A design system: its colours draw the charts and style the page.
  d.theme = cleanTheme({name: 'Brand', colors: {background: '#fffaf0', text: '#222222', primary: '#123456', secondary: '#abcdef', accent: '#fffaf1'}, fonts: {heading: '"Serif X", serif'}});
  assert.deepEqual(paletteOf(d.theme).slice(0, 3), ['#123456', '#abcdef', '#3b6fd8'], 'a colour too close to the background is skipped');
  const themed = dataPage(d, {title: 'T'});
  assert.match(themed, /fill="#123456"/);
  assert.match(themed, /background:#fffaf0/);
  assert.match(themed, /font-family:"Serif X", serif/);
  assert.match(widgetSvg(computeWidget(d, d.widgets[0]), {palette: ['#000001']}), /#000001/);
  assert.equal(dataPreview(d).layout, 'short');
});

test('files the person imports: CSV, TSV, JSON; Excel waits for xlsx.js', async () => {
  const [csv] = await tablesOfFile('Sales 2024.csv', Buffer.from(CSV));
  assert.equal(csv.name, 'Sales 2024');
  const [tsv] = await tablesOfFile('a.tsv', Buffer.from('k\tv\na\t1\n'));
  assert.equal(tsv.csv, 'k\tv\na\t1\n');
  const [js] = await tablesOfFile('rows.json', Buffer.from(JSON.stringify([{k: 'a', v: 1}])));
  assert.deepEqual(js.rows, [{k: 'a', v: 1}]);
  assert.deepEqual(await tablesOfFile('empty.csv', Buffer.from('only,header\n')), []);
  await assert.rejects(tablesOfFile('bin.csv', Buffer.from([0, 1, 2, 3, 65])), /not text/);
  let hasXlsx = true;
  try { await import('../xlsx.js'); } catch { hasXlsx = false; }
  if (!hasXlsx) await assert.rejects(tablesOfFile('book.xlsx', Buffer.from('PK\u0003\u0004')), /Excel import is not available yet, export as CSV/);
});

test('the routes: import a file, pick a format (the agent builds it), the theme from the design system', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/data/create', {title: 'New'});
  const id = made.body.artifact.id;
  assert.equal(made.body.data.layout, '');
  const imported = await w.call('/api/artifacts/data/source', {id, filename: 'sales.csv', base64: Buffer.from(CSV).toString('base64')});
  assert.equal(imported.status, 200);
  assert.equal(imported.body.data.datasets[0].name, 'sales');
  assert.equal(imported.body.data.datasets[0].rows.length, 5);
  assert.deepEqual(imported.body.added, [imported.body.data.datasets[0].id]);
  assert.equal(imported.body.data.widgets.length, 0, 'the format comes next');
  assert.equal((await w.call('/api/artifacts/data/source', {id, filename: 'x.csv', base64: ''})).status, 400);
  assert.equal((await w.call('/api/artifacts/data/format', {id, format: 'poster'})).status, 400);
  const picked = await w.call('/api/artifacts/data/format', {id, format: 'scrolly', build: true});
  assert.equal(picked.body.data.layout, 'scrolly');
  assert.equal(picked.body.asked, true);
  const prompt = w.prompts.at(-1).content[0].text;
  assert.match(prompt, /Scrollyteller/);
  assert.match(prompt, /add_step/);
  assert.match(prompt, /sales \(5 rows; month, region, revenue, units\)/);
  const quiet = await w.call('/api/artifacts/data/format', {id, format: 'analysis'});
  assert.equal(quiet.body.asked, undefined);
  const page = await w.call('/api/artifacts/render?id=' + id);
  assert.match(page.body.html, /<article class="doc">/);
  const asked = await w.call('/api/artifacts/data/ask', {id, text: 'Read the sales from my connectors'});
  assert.equal(asked.body.asked, true);
  assert.match(w.prompts.at(-1).content[0].text, /connector tools.*add_dataset/s);

  // A kind with a design system: the person's edits keep its colours for the shared page.
  const kind = createKind({service: w.service, where: async () => ({}), comments: createComments({home: w.home}), ask: async () => ({sessionId: 's'}), designSystemOf: async () => ({name: 'Brand', colors: {primary: '#aa3311', background: '#ffffff'}, fonts: {}})});
  const routes = new Map();
  kind.routes((path, _m, fn) => routes.set(path, fn), async (r) => r.json());
  const post = (path, input) => routes.get(path)(new Request('http://x' + path, {method: 'POST', body: JSON.stringify(input)}), new URL('http://x' + path));
  const out = await post('/api/artifacts/data/ops', {id, ops: [{op: 'add_widget', kind: 'bar', x: 'region', y: ['revenue']}]});
  assert.equal(out.palette[0], '#aa3311');
  assert.match(Object.values(out.svgs)[0], /#aa3311/);
  assert.equal(out.data.theme.colors.primary, '#aa3311');
});

test('the tool lets the agent set the format, add sections and steps, and add data it read', async (t) => {
  const w = await world(t);
  const kind = createKind({service: w.service, where: async () => ({}), comments: createComments({home: w.home}), ask: async () => ({sessionId: 's'})});
  const tool = kind.tool();
  defineTool(tool);
  const ops = tool.parameters.ops.items.properties;
  for (const op of ['set_format', 'add_section', 'add_step', 'set_short', 'add_dataset']) assert.ok(ops.op.enum.includes(op), op);
  for (const field of ['layout', 'section', 'step', 'heading', 'widgets', 'headline', 'takeaway', 'source']) assert.ok(ops[field], field);
  assert.match(tool.description, /kind: connector/);
  assert.match(tool.description, /load the skill artifact-dashboard/);
  assert.match(tool.description, /scrollyteller/);
  const made = await kind.run({action: 'create', title: 'Story', layout: 'scrolly', datasets: [{name: 'Read from a connector', rows: [{region: 'North', revenue: 3}, {region: 'South', revenue: 5}]}],
    ops: [{op: 'add_widget', widget: 'w1', kind: 'bar', x: 'region', y: ['revenue']}, {op: 'add_step', heading: 'South wins', text: 'By two.', widget: 'w1'}]});
  assert.equal(made.layout, 'scrolly');
  assert.equal(made.steps[0].widget, 'w1');
  const id = made.artifact.id;
  const edit = await kind.run({action: 'edit', id, ops: [{op: 'add_dataset', name: 'More', rows: [['k', 'v'], ['a', 1]]}, {op: 'set_format', layout: 'analysis'}, {op: 'add_section', heading: 'Why', widgets: ['w1']}]});
  assert.equal(edit.layout, 'analysis');
  const read = await kind.run({action: 'read', id});
  assert.equal(read.layout, 'analysis');
  assert.equal(read.datasets.length, 2);
  assert.deepEqual(read.sections[0].widgets, ['w1']);
});

// ---------------------------------------------------------------- calculations, sources, check

test('formulas: calculated columns row by row, measures over groups', () => {
  const cols = [{name: 'revenue', type: 'number'}, {name: 'cost', type: 'number'}, {name: 'Deal size', type: 'number'}, {name: 'day', type: 'date'}, {name: 'region', type: 'text'}];
  const row = [120, 80, 5, '2024-03-05', 'North'];
  assert.equal(evalRow('revenue - cost', cols, row), 40);
  assert.equal(evalRow('(revenue - cost) / revenue', cols, row), 0.333333);
  assert.equal(evalRow('revenue / 0', cols, row), null, 'a division by zero is empty');
  assert.equal(evalRow('[Deal size] * 2', cols, row), 10);
  assert.equal(evalRow('if(revenue > 100 and region = "north", "big", "small")', cols, row), 'big');
  assert.equal(evalRow('monthof(day)', cols, row), '2024-03');
  assert.equal(evalRow('quarterof(day)', cols, row), '2024-Q1');
  assert.equal(evalRow('weekof(day)', cols, row), '2024-03-04');
  assert.equal(evalRow('round(revenue / 7, 1)', cols, row), 17.1);
  assert.equal(evalRow('concat(region, "-", year(day))', cols, row), 'North-2024');
  assert.equal(evalRow('revenue - null', cols, row), null);
  assert.equal(evalMeasure('sum(revenue) / count()', cols, [row, [60, 10, 1, '2024-03-06', 'South']]), 90);
  assert.equal(evalMeasure('countd(region)', cols, [row, row]), 1);
  assert.equal(evalMeasure('median(revenue)', cols, [row, [60], [10]]), 60);
  assert.throws(() => evalRow('sum(revenue)', cols, row), /measure/);
  assert.throws(() => evalMeasure('revenue + 1', cols, [row]), /inside sum/);
  assert.throws(() => evalRow('nope + 1', cols, row), /No column "nope"/);
  assert.throws(() => parseExpr('1 +'), /ends too early/);
  assert.throws(() => parseExpr('foo(1)'), /No function "foo"/);
  assert.throws(() => parseExpr('"open'), /not closed/);
  assert.throws(() => parseExpr('x'.repeat(500)), /at most/);
  assert.equal(dateBucket('2024-11-17', 'year'), '2024');
  assert.equal(dateBucket('2024-02', 'week'), '2024-01-29');
});

test('calculated columns: ops, widgets, filters and the query read them', () => {
  const d = sample();
  applyOps(d, [{op: 'add_calc', dataset: 'Sales', name: 'Price', expr: 'revenue / units'}, {op: 'add_calc', dataset: 'Sales', name: 'Quarter', expr: 'quarterof(month)'}]);
  const v = viewOf(d.datasets[0]);
  assert.deepEqual(v.columns.slice(-2).map((c) => [c.name, c.type]), [['Price', 'number'], ['Quarter', 'text']]);
  assert.equal(v.rows[0].at(-2), 120);
  assert.throws(() => applyOps(d, [{op: 'add_calc', dataset: 'Sales', name: 'Bad', expr: 'revenue / nope'}]), /fails: No column "nope"/);
  assert.throws(() => applyOps(d, [{op: 'add_calc', dataset: 'Sales', name: 'revenue', expr: '1'}]), /already a column/);
  applyOps(d, [{op: 'add_widget', widget: 'wp', kind: 'bar', x: 'region', y: ['Price'], agg: 'avg'}, {op: 'set_filters', filters: [{dataset: 'Sales', column: 'Quarter', values: ['2024-Q1']}]}]);
  const r = computeWidget(d, d.widgets[0]);
  assert.deepEqual(r.labels, ['North', 'South']);
  assert.match(r.how, /calculated: Price = revenue \/ units/);
  assert.equal(query(d, {dataset: 'Sales', groupBy: 'Quarter', y: ['revenue']}).result[0]['sum(revenue)'], 6100);
  applyOps(d, [{op: 'update_calc', dataset: 'Sales', name: 'Price', expr: 'round(revenue / units)', rename: 'Unit price'}, {op: 'delete_calc', dataset: 'Sales', name: 'Quarter'}]);
  assert.deepEqual(d.datasets[0].calcs.map((c) => c.name), ['Unit price']);
  const again = parseData(dataText(d));
  assert.equal(again.datasets[0].calcs[0].expr, 'round(revenue / units)');
  assert.match(datasetCsv(d.datasets[0]), /^month,region,revenue,units,Unit price\r\n2024-01,North,1200,10,120\r\n/);
});

test('date grain, measures and the KPI change, target and direction', () => {
  const d = parseData({});
  applyOps(d, [{op: 'add_dataset', name: 'Deals', csv: 'day,stage,amount,won\n2024-01-03,A,100,1\n2024-01-20,B,50,0\n2024-02-02,A,80,1\n2024-02-10,B,40,1\n2024-03-15,A,200,0\n'}]);
  applyOps(d, [
    {op: 'add_widget', widget: 'line', kind: 'line', x: 'day', y: ['amount'], grain: 'month'},
    {op: 'add_widget', widget: 'rate', kind: 'kpi', x: 'day', grain: 'month', measures: [{name: 'Win rate', expr: 'sum(won) / count()'}], format: 'percent', target: 0.6},
    {op: 'add_widget', widget: 'cost', kind: 'kpi', x: 'day', grain: 'month', y: ['amount'], good: 'down', latest: true},
    {op: 'add_widget', widget: 'tab', kind: 'table', x: 'day', grain: 'quarter', measures: [{name: 'Deals', expr: 'count()'}, {name: 'Avg', expr: 'avg(amount)'}]},
    {op: 'add_widget', widget: 'bad', kind: 'bar', x: 'stage', measures: [{name: 'X', expr: 'sum(nope)'}]},
  ]);
  const res = computeAll(d);
  assert.deepEqual(res.line.labels, ['2024-01', '2024-02', '2024-03']);
  assert.deepEqual(res.line.series[0].values, [150, 120, 200]);
  assert.equal(res.line.grain, 'month');
  assert.equal(res.rate.value, 0.6);
  assert.equal(res.rate.display, '60%');
  assert.equal(res.rate.label, 'Win rate');
  assert.deepEqual([res.rate.period, res.rate.vs], ['2024-03', '2024-02']);
  assert.equal(res.rate.change, -1);
  assert.equal(res.rate.good, false);
  assert.equal(res.rate.onTarget, true);
  assert.equal(res.cost.value, 200, 'latest: the last month');
  assert.equal(res.cost.good, false, 'a cost that rises is bad');
  assert.deepEqual(res.tab.rows, [['2024-Q1', 5, 94]]);
  assert.deepEqual(res.tab.columns.map((c) => c.name), ['day', 'Deals', 'Avg']);
  assert.match(res.bad.error, /No column "nope"/);
  assert.match(res.rate.how, /Win rate = sum\(won\) \/ count\(\) \(trend by month of day\), from Deals \(5 rows\)/);
  const q = query(d, {dataset: 'Deals', groupBy: 'day', grain: 'month', measures: [{name: 'rate', expr: 'sum(won) / count()'}]});
  assert.deepEqual(q.result.map((x) => [x.day, x.rate]), [['2024-01', 0.5], ['2024-02', 1], ['2024-03', 0]]);
  assert.equal(query(d, {dataset: 'Deals', measures: ['sum(amount) / 5']}).measures.measure1, 94);
  const page = dataPage(d, {title: 'Deals'});
  assert.match(page, /class="chg bad">▼ -100% <span>Mar 2024 vs Feb 2024/);
  assert.match(page, /Target 60% · 100%/);
});

test('sources: where the rows come from, freshness, and the person\'s paste', () => {
  assert.deepEqual(cleanSource({kind: 'connector', connector: 'github', tool: 'list_issues', args: {owner: 'a'}, fields: ['number', 'user.login as author'], extra: 1}),
    {kind: 'connector', connector: 'github', tool: 'list_issues', args: {owner: 'a'}, fields: ['number', 'user.login as author'], refresh: 'open'});
  assert.equal(cleanSource({kind: 'connector', connector: 'bad name!', tool: 'x'}), null);
  assert.equal(cleanSource({kind: 'web'}), null);
  assert.deepEqual(cleanSource({kind: 'sample', note: 'Made up for the layout'}), {kind: 'sample', note: 'Made up for the layout'});
  const d = parseData({});
  applyOps(d, [{op: 'add_dataset', name: 'Pasted', csv: 'a,b\nx,1\n'}], {person: true});
  assert.equal(d.datasets[0].source.kind, 'paste');
  assert.equal(d.datasets[0].updated.by, 'person');
  applyOps(d, [{op: 'add_dataset', name: 'Issues', rows: [{n: 1}], source: {kind: 'connector', connector: 'github', tool: 'list_issues', args: {}}, link: 'javascript:alert(1)', description: 'Open issues', staleAfterHours: 24}]);
  const ds = d.datasets[1];
  assert.equal(ds.updated.by, 'agent');
  assert.equal(ds.link, undefined, 'only http(s) links');
  assert.equal(ds.description, 'Open issues');
  assert.throws(() => applyOps(d, [{op: 'add_dataset', name: 'X', rows: [{n: 1}], source: {kind: 'web'}}]), /source must be/);
  applyOps(d, [{op: 'set_source', dataset: 'Pasted', source: {kind: 'file', file: 'q3.csv'}, link: 'https://example.com/q3'}]);
  assert.deepEqual(d.datasets[0].source, {kind: 'file', file: 'q3.csv'});
  assert.equal(d.datasets[0].link, 'https://example.com/q3');
  const kept = parseData(dataText(d));
  assert.equal(kept.datasets[1].source.tool, 'list_issues');
  assert.equal(kept.datasets[1].staleAfterHours, 24);
  ds.updated.at = new Date(Date.now() - 30 * 3600_000).toISOString();
  const html = sourcesHtml(d);
  assert.match(html, /Live from github \(list_issues\)/);
  assert.match(html, /class="stale">stale/);
  assert.match(html, /href="https:\/\/example.com\/q3"/);
});

test('live numbers in text follow the data', () => {
  const d = sample();
  applyOps(d, [{op: 'add_widget', widget: 'tot', kind: 'kpi', y: ['revenue'], x: 'month'}, {op: 'add_widget', widget: 'reg', kind: 'bar', x: 'region', y: ['revenue']},
    {op: 'add_widget', widget: 'txt', kind: 'text', text: 'Revenue is **{{tot}}** ({{tot.change}}); {{reg.top}} leads with {{reg}}. {{nope}}'}, {op: 'set_summary', text: 'Total {{tot}} <b>'}]);
  const res = computeAll(d);
  assert.match(res.txt.html, /<span class="vx-live" data-widget="tot" data-source="d[0-9a-f]+" title="[^"]*">6,100<\/span>/);
  assert.match(res.txt.html, />-29.2%</, 'March against February');
  assert.match(res.txt.html, />North<\/span> leads with <span[^>]*>4,400</);
  assert.match(res.txt.html, /\{\{nope\}\}/, 'an unknown token stays as written');
  const page = dataPage(d, {title: 'T'});
  assert.match(page, /<div class="summary"><p>Total <span class="vx-live"[^>]*>6,100<\/span>/);
  assert.doesNotMatch(page.match(/<div class="summary">.*?<\/div>/)[0], /<b>/, 'raw HTML in the summary is not passed through');
  applyOps(d, [{op: 'append_rows', dataset: 'Sales', csv: '2024-03,South,1000,5'}]);
  assert.match(computeAll(d).txt.html, />7,100</);
  assert.equal(liveText('<p>{{tot}}</p>', d, null), '<p>{{tot}}</p>');
});

test('the check tells the agent what is wrong or misleading', () => {
  const d = parseData({});
  applyOps(d, [{op: 'add_dataset', name: 'Cities', csv: 'city,pop,day\nA,1,2024-01-01\nB,2,2024-01-02\nC,3,2024-01-03\nD,4,2024-01-04\nE,5,2024-01-05\nF,6,2024-01-06\nG,7,2024-01-07\n'},
    {op: 'add_dataset', name: 'Fake', rows: [{x: 1}], source: {kind: 'sample', note: 'illustrative'}},
    {op: 'add_widget', widget: 'pie', kind: 'pie', dataset: 'Cities', x: 'city', y: ['pop']},
    {op: 'add_widget', widget: 'ln', kind: 'line', dataset: 'Cities', x: 'city', y: ['pop']},
    {op: 'add_widget', widget: 'rev', kind: 'kpi', dataset: 'Cities', title: 'Revenue', y: ['pop']},
    {op: 'add_widget', widget: 'none', kind: 'bar', dataset: 'Cities', x: 'city', y: ['pop'], filter: [{column: 'city', op: 'eq', value: 'Z'}]},
    {op: 'add_widget', widget: 'err', kind: 'bar', dataset: 'Cities', x: 'nope'},
    {op: 'add_widget', widget: 'txt', kind: 'text', text: 'We grew 45% to 1,200 users in 2024. {{ghost}}'}]);
  const c = checkData(d);
  const by = (where) => c.problems.filter((p) => p.where === where).map((p) => p.level + ': ' + p.message).join('\n');
  assert.equal(c.passed, false);
  assert.match(by('err'), /^error: .*No column "nope"/);
  assert.match(by('pie'), /donut with 7 slices/);
  assert.match(by('ln'), /line across categories/);
  assert.match(by('rev'), /looks like money/);
  assert.match(by('none'), /No data/);
  assert.match(by('txt'), /\{\{ghost\}\} names no widget/);
  assert.match(by('txt'), /Writes 45%, 1,200 by hand/);
  assert.doesNotMatch(by('txt'), /2024 by hand/, 'a year is not a figure');
  assert.match(by(d.datasets[0].id), /does not say where its rows come from/);
  assert.match(by(d.datasets[1].id), /^note: .*sample data/);
  assert.match(by('summary'), /No summary/);
  const clean = sample();
  applyOps(clean, [{op: 'set_source', dataset: 'Sales', source: {kind: 'file', file: 'sales.csv'}}, {op: 'add_widget', kind: 'bar', x: 'region', y: ['revenue']}]);
  assert.equal(checkData(clean).passed, true);
});

test('rows from a connector answer', () => {
  const issues = [{number: 1, title: 'A', user: {login: 'ana', id: 7}, labels: [{name: 'bug'}, {name: 'p1'}]}, {number: 2, title: 'B', user: {login: 'bo'}, labels: []}];
  assert.deepEqual(rowsFromAnswer(issues)[0], {number: 1, title: 'A', 'user.login': 'ana', 'user.id': 7, labels: 'bug, p1'});
  assert.deepEqual(rowsFromAnswer({total: 2, items: issues}, {fields: ['number', 'user.login as author']}), [{number: 1, author: 'ana'}, {number: 2, author: 'bo'}]);
  assert.deepEqual(rowsFromAnswer(JSON.stringify({data: {repo: {issues: {nodes: [{n: 1}]}}}}), {path: 'data.repo.issues.nodes'}), [{n: 1}]);
  assert.deepEqual(rowsFromAnswer({weird: [{a: 1}]}), [{a: 1}]);
  assert.throws(() => rowsFromAnswer('plain text'), /text, not rows/);
  assert.throws(() => rowsFromAnswer({a: {b: 1}}, {path: 'a.b'}), /No list of rows/);
});

test('charts: tooltips on every mark, a label for screen readers, horizontal and stacked bars, readable dates', () => {
  const d = parseData({});
  applyOps(d, [{op: 'add_dataset', name: 'S', csv: 'month,team,n\n2024-01,Alpha squadron north,3\n2024-01,Beta,2\n2024-02,Alpha squadron north,4\n2024-02,Beta,-1\n'}]);
  applyOps(d, [{op: 'add_widget', widget: 'h', kind: 'bar', x: 'team', y: ['n'], horizontal: true}, {op: 'add_widget', widget: 's', kind: 'bar', x: 'month', y: ['n'], groupBy: 'team', stacked: true},
    {op: 'add_widget', widget: 'l', kind: 'line', x: 'month', y: ['n'], groupBy: 'team'}]);
  const res = computeAll(d);
  const h = widgetSvg(res.h, {width: 360, height: 200});
  assert.match(h, /aria-label="Bar chart: N by team\. Alpha squadron north 7; Beta 1\."/);
  assert.match(h, /data-tip="Alpha squadron north\n7"/);
  assert.match(h, />7<\/text>/, 'values printed at the end of the bars');
  const st = widgetSvg(res.s, {width: 500, height: 260});
  assert.match(st, /data-tip="Feb 2024\nAlpha squadron north: 4\nBeta: -1\nTotal: 3"/);
  assert.match(st, />Jan &#39;24</);
  const ln = widgetSvg(res.l, {width: 500, height: 260});
  assert.equal((ln.match(/class="vx-hit"/g) ?? []).length, 2, 'one hit column per month');
  assert.doesNotMatch(ln, /<title>/);
  assert.equal(prettyLabel('2024-03-05'), '5 Mar 2024');
  assert.equal(prettyLabel('2024-Q2'), 'Q2 2024');
  assert.equal(prettyLabel('North'), 'North');
  const narrow = widgetSvg({...computeWidget(d, {...d.widgets[0], kind: 'pie', horizontal: false}), kind: 'pie'}, {width: 300, height: 260});
  assert.match(narrow, /Donut chart/);
});

test('the routes: refresh a live source through the connector, exports, one chart alone, charts at the drawn size', async (t) => {
  const w = await world(t);
  let answer = {payload: [{number: 1, title: 'One', state: 'open'}, {number: 2, title: 'Two', state: 'closed'}]};
  const calls = [];
  const connectors = {handle: async (input) => { calls.push(input); return typeof answer === 'function' ? answer() : {result: answer}; }};
  const kind = createKind({service: w.service, where: async () => ({}), comments: createComments({home: w.home}), ask: async () => ({sessionId: 's'}), connectors});
  const routes = new Map();
  kind.routes((path, _m, fn) => routes.set(path, fn), async (r) => JSON.parse(await r.text()));
  const call = async (path, input) => {
    const url = new URL(path, 'http://localhost');
    try {
      const out = await routes.get(url.pathname)(new Request(url, input ? {method: 'POST', body: JSON.stringify(input)} : {}), url);
      return out instanceof Response ? out : {status: 200, body: out};
    } catch (e) { return {status: e.status ?? 500, body: {error: e.message}}; }
  };
  const made = await kind.run({action: 'create', title: 'Issues', datasets: [{name: 'Issues', rows: [{number: 1, title: 'One', state: 'open'}], source: {kind: 'connector', connector: 'github', tool: 'list_issues', args: {owner: 'acme', repo: 'infra'}}}],
    widgets: [{widget: 'k', kind: 'kpi', title: 'Open issues', filter: [{column: 'state', op: 'eq', value: 'open'}]}, {kind: 'bar', x: 'state'}]});
  const id = made.artifact.id;
  assert.equal(made.datasets[0].source.kind, 'connector');
  const r1 = await call('/api/artifacts/data/refresh', {id});
  assert.equal(r1.status, 200);
  assert.deepEqual(calls[0], {id, op: 'callTool', data: {server: 'github', tool: 'list_issues', args: {owner: 'acme', repo: 'infra'}}});
  const dsId = r1.body.data.datasets[0].id;
  assert.equal(r1.body.refreshed[dsId].ok, true);
  assert.equal(r1.body.refreshed[dsId].changed, true);
  assert.equal(r1.body.data.datasets[0].rows.length, 2);
  assert.equal(r1.body.data.datasets[0].updated.by, 'refresh');
  assert.equal(r1.body.artifact.versions.at(-1).label, 'Refreshed Issues');
  const versions = r1.body.artifact.versions.length;
  const r2 = await call('/api/artifacts/data/refresh', {id, dataset: dsId});
  assert.equal(r2.body.refreshed[dsId].changed, false);
  assert.equal(r2.body.artifact.versions.length, versions, 'the same rows make no version');
  answer = () => ({error: {code: 'approval_required', message: 'This page needs your OK to use github.'}});
  const r3 = await call('/api/artifacts/data/refresh', {id});
  assert.equal(r3.body.refreshed[dsId].code, 'approval_required');
  assert.equal(r3.body.refreshes[dsId].code, 'approval_required');
  const read = await kind.run({action: 'read', id});
  assert.equal(read.refreshes[dsId].code, 'approval_required');
  assert.equal(read.datasets[0].updated.by, 'refresh');
  const none = await kind.run({action: 'create', title: 'Static', datasets: [{name: 'S', csv: CSV}]});
  assert.equal((await call('/api/artifacts/data/refresh', {id: none.artifact.id})).status, 400);

  const csv = await call('/api/artifacts/data/export?id=' + id + '&format=csv&dataset=' + dsId);
  assert.match(csv.headers.get('content-disposition'), /attachment; filename="issues.csv"/);
  assert.equal(Buffer.from(await csv.arrayBuffer()).toString('utf8'), '﻿number,title,state\r\n1,One,open\r\n2,Two,closed\r\n');
  const xlsx = await call('/api/artifacts/data/export?id=' + id + '&format=xlsx');
  const sheets = await readXlsx(Buffer.from(await xlsx.arrayBuffer()), {values: true});
  assert.deepEqual(sheets.map((x) => x.name), ['Issues', 'Sources']);
  assert.deepEqual(sheets[0].rows[1], [1, 'One', 'open']);
  assert.match(String(sheets[1].rows[1][1]), /Live from github \(list_issues\)/);
  const html = await call('/api/artifacts/data/export?id=' + id + '&format=html');
  assert.match(await html.text(), /<h1>Issues<\/h1>/);
  assert.equal((await call('/api/artifacts/data/export?id=' + id + '&format=pdf')).status, 400);
  const part = await call('/api/artifacts/data/part?id=' + id + '&widget=k');
  assert.match(part.headers.get('content-security-policy'), /^sandbox allow-scripts/);
  const partHtml = await part.text();
  assert.match(partHtml, /id="w-k"/);
  assert.doesNotMatch(partHtml, /<h1>/);
  assert.equal((await call('/api/artifacts/data/part?id=' + id + '&widget=nope')).status, 404);
  const bar = r1.body.data.widgets[1].id;
  const sized = await call('/api/artifacts/data/svgs', {id, sizes: {[bar]: [380, 220], k: [100, 100]}});
  assert.deepEqual(Object.keys(sized.body.svgs), [bar]);
  assert.match(sized.body.svgs[bar], /viewBox="0 0 380 220"/);
});

test('an edit reports the headline numbers it moved, and the check', async (t) => {
  const w = await world(t);
  const kind = createKind({service: w.service, where: async () => ({}), comments: createComments({home: w.home}), ask: async () => ({sessionId: 's'})});
  const made = await kind.run({action: 'create', title: 'Sales', datasets: [{name: 'Sales', csv: CSV, source: {kind: 'file', file: 'sales.csv'}}], widgets: [{widget: 'k', kind: 'kpi', title: 'Revenue', y: ['revenue'], format: 'currency'}]});
  assert.equal(made.check.passed, true);
  const edit = await kind.run({action: 'edit', id: made.artifact.id, ops: [{op: 'append_rows', dataset: 'Sales', csv: '2024-04,North,900,3'}, {op: 'add_widget', kind: 'pie', x: 'month', y: ['revenue'], agg: 'avg'}]});
  assert.deepEqual(edit.moved, [{widget: 'k', title: 'Revenue', before: '$6,100', after: '$7,000'}]);
  assert.equal(edit.check.passed, false);
  assert.match(JSON.stringify(edit.check.problems), /must add up to a whole/);
});
