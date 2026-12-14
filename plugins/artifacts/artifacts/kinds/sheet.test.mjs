// Sheets (kinds/sheet.js): the format, the formula evaluator, the person's and the agent's
// edits on one sheet, the routes with comments that call the agent, the page and the card.
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {apply as applyMemory} from '../../../projects/project-memory/index.js';
import {apply} from '../index.js';
import {renderArtifact} from '../render.js';
import {writeZip} from '../zip.js';
import {readXlsx} from '../xlsx.js';
import {applyAgentOps, applyEditorOps, chartData, chartSvg, cleanStops, colIndex, colName, computedView, createKind, display, ERROR_HELP, excelFormula, explainCell, fetchGoogleCsv, formatPattern, FUNCTION_HELP, FUNCTION_NAMES, googleCsvUrl, importIntoSheet, importTabs, offsetFormula, parseDelimited, parseSheet, readView, sheetCsv, sheetFromTabs, sheetPage, sheetPreview, sheetText, sheetXlsx} from './sheet.js';

const values = (sheet, tab = 0) => Object.fromEntries(Object.entries(computedView(sheet)[sheet.tabs[tab].id]).map(([k, v]) => [k, v.t]));

test('parse never trusts its input', () => {
  assert.equal(colName(0), 'A'); assert.equal(colName(27), 'AB'); assert.equal(colIndex('AB'), 27);
  const sheet = parseSheet(JSON.stringify({tabs: [
    {id: 'x', name: 'A/B*', cells: {A1: {v: 'ok', b: true, c: 'red', f: '#FFF', a: 'middle', n: 'percent', evil: 1}, ZZZZ1: {v: 'no'}, B2: {v: 12}, C3: {}}, widths: {A: 5000, '!': 3}},
    {id: 'x', name: 'a/b*'},
  ]}));
  assert.equal(sheet.tabs.length, 2);
  assert.notEqual(sheet.tabs[0].id, sheet.tabs[1].id);
  assert.equal(sheet.tabs[0].name, 'A B');
  assert.equal(sheet.tabs[1].name, 'a b (2)');
  assert.deepEqual(sheet.tabs[0].cells, {A1: {v: 'ok', b: true, f: '#ffffff', n: 'percent'}, B2: {v: '12'}});
  assert.deepEqual(sheet.tabs[0].widths, {A: 600});
  assert.equal(parseSheet('not json').tabs[0].name, 'Sheet1');
  assert.equal(JSON.parse(sheetText(sheet)).format, 'vx-sheet');
});

test('formulas: arithmetic, text, refs across tabs, functions and errors', () => {
  const sheet = sheetFromTabs([
    {name: 'Data', rows: [['Item', 'Price', 'Qty', 'Total'], ['Pen', 2, 10, '=B2*C2'], ['Book', '12.5', 3, '=B3*C3'], ['Sum', '', '', '=SUM(D2:D3)']]},
    {name: 'Report 1', rows: [
      ["='Data'!D4*2", '=Data!A1&" of "&COUNTA(Data!A:A)', '=1/0', '=ZZZ(1)', '=nope', '=A1+"x"'],
      ['=A2', '=IF(Data!D4>40,"big","small")', '=AND(TRUE,1>0)', '=OR(FALSE,NOT(TRUE))', '=ROUND(2.675,2)', '=ABS(-3)^2'],
      ['=CONCAT(Data!A2:A3)', '=LEN("abc")', '=UPPER("a")&LOWER("B")', '=IFERROR(1/0,"none")', '=SUMIF(Data!B2:B3,">5",Data!D2:D3)', '=COUNTIF(Data!A1:A4,"*o*")'],
      ['=VLOOKUP("book",Data!A2:D3,4,FALSE)', '=VLOOKUP("zz",Data!A2:D3,2,FALSE)', '=VLOOKUP("Pen",Data!A2:D3,9,FALSE)', '=AVERAGE(Data!B2:B3)', '=MIN(Data!D2:D3)&"-"&MAX(Data!D2:D3)', '=COUNT(Data!A1:D4)'],
      ['=Missing!A1', '=B5', '=A5', '=2+3*4-2^3', '=-2^2', '=10%*50'],
      ['=TODAY()', '12%', '$1,200', '2026-01-31', "'007", '=(1+2'],
    ]},
  ]);
  const v = values(sheet, 1);
  assert.equal(values(sheet).D4, '57.5');
  assert.deepEqual([v.A1, v.B1, v.C1, v.D1, v.E1, v.F1], ['115', 'Item of 4', '#DIV/0!', '#NAME?', '#NAME?', '#VALUE!']);
  assert.deepEqual([v.A2, v.B2, v.C2, v.D2, v.E2, v.F2], ['#CYCLE!', 'big', 'TRUE', 'FALSE', '2.68', '9']);
  assert.deepEqual([v.A3, v.B3, v.C3, v.D3, v.E3, v.F3], ['PenBook', '3', 'Ab', 'none', '37.5', '1']);
  assert.deepEqual([v.A4, v.B4, v.C4, v.D4, v.E4, v.F4], ['37.5', '#N/A', '#REF!', '7.25', '20-37.5', '7']);
  assert.deepEqual([v.A5, v.B5, v.C5, v.D5, v.E5, v.F5], ['#REF!', '#CYCLE!', '#REF!', '6', '4', '5']);
  assert.match(v.A6, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual([v.B6, v.C6, v.D6, v.E6, v.F6], ['12%', '$1,200.00', '2026-01-31', '007', '#ERROR!']);
  assert.deepEqual(display(-1234.5, {n: 'currency', cur: '\u20ac', d: 1}), {t: '-\u20ac1,234.5', k: 'n'});
  assert.deepEqual(display(0.125, {n: 'percent'}), {t: '12.50%', k: 'n'});
  assert.deepEqual(display(1234.567, {n: 'number'}), {t: '1,234.57', k: 'n'});
  assert.deepEqual(display(46053, {n: 'date'}), {t: '2026-01-31', k: 'n'});
});

test('conditional sums, SUMPRODUCT with conditions, lookups and text functions', () => {
  const sheet = sheetFromTabs([
    {name: 'Sales', rows: [['Region', 'Rep', 'Units', 'Price'], ['North', 'Ana', 10, 2], ['South', 'Bo', 4, 5], ['North', 'Bo', 6, 3], ['East', 'Ana', '', 7]]},
    {name: 'Calc', rows: [
      ['=SUMIFS(Sales!C2:C5,Sales!A2:A5,"North",Sales!B2:B5,"Bo")', '=COUNTIFS(Sales!A2:A5,"North",Sales!C2:C5,">5")', '=AVERAGEIF(Sales!A2:A5,"North",Sales!C2:C5)', '=AVERAGEIFS(Sales!C2:C5,Sales!B2:B5,"Zed")', '=MINIFS(Sales!C2:C5,Sales!B2:B5,"Bo")', '=MAXIFS(Sales!C2:C5,Sales!B2:B5,"Bo")'],
      ['=SUMPRODUCT(Sales!C2:C5,Sales!D2:D5)', '=SUMPRODUCT((Sales!A2:A5="North")*(Sales!C2:C5>5)*Sales!D2:D5)', '=SUMPRODUCT(Sales!C2:C3,Sales!D2:D5)', '=COUNTBLANK(Sales!C2:C5)', '=MEDIAN(Sales!C2:C5)', '=SUMIFS(Sales!C2:C5,Sales!A2:A3,"North")'],
      ['=INDEX(Sales!A2:D5,3,2)', '=MATCH("south",Sales!A2:A5,0)', '=INDEX(Sales!B2:B5,MATCH(6,Sales!C2:C5,0))', '=IFS(Sales!C2>20,"high",Sales!C2>5,"mid",TRUE,"low")', '=LEFT("Spreadsheet",6)&RIGHT("abc",2)&MID("abcdef",2,3)', '=TRIM("  a   b ")'],
      ['=INT(-2.5)', '=MOD(-7,3)', '=ROUNDUP(2.341,2)', '=ROUNDDOWN(-2.349,1)', '=MATCH(5,Sales!C2:C3)', '=MATCH("x",Sales!A2:A5,0)'],
    ]},
  ]);
  const v = values(sheet, 1);
  assert.deepEqual([v.A1, v.B1, v.C1, v.D1, v.E1, v.F1], ['6', '2', '8', '#DIV/0!', '4', '6']);
  assert.deepEqual([v.A2, v.B2, v.C2, v.D2, v.E2, v.F2], ['58', '5', '#VALUE!', '1', '6', '#VALUE!']);
  assert.deepEqual([v.A3, v.B3, v.C3, v.D3, v.E3, v.F3], ['Bo', '2', 'Bo', 'mid', 'Spreadbcbcd', 'a b']);
  assert.deepEqual([v.A4, v.B4, v.C4, v.D4, v.E4, v.F4], ['-3', '2', '2.35', '-2.3', '#N/A', '#N/A']);
  const edge = values(sheetFromTabs([{name: 'E', rows: [
    [1, 'x', '=SUMIFS(A1,B1,"x")', '=COUNTIF(B1,"x")', '=ROUNDUP(0.0000000001,0)', '=ROUNDDOWN(0.9999999999,0)'],
    ["'001", '>5', '=MATCH("001",A1:A2,0)', '=MATCH(">5",B1:B3,0)', '=MATCH("o*",B1:B3,0)', '=MATCH(1,A1:A2,0)'],
    [9, 'Over'],
  ]}]));
  assert.deepEqual([edge.C1, edge.D1, edge.E1, edge.F1], ['1', '1', '1', '0']);
  assert.deepEqual([edge.C2, edge.D2, edge.E2, edge.F2], ['2', '2', '3', '1']);
});

test('a chain deeper than the stack is computed, a long cycle is a cycle', () => {
  const chain = sheetFromTabs([{name: 'c', rows: Array.from({length: 4000}, (_x, i) => [i === 3999 ? '1' : '=A' + (i + 2) + '+1'])}]);
  assert.equal(values(chain).A1, '4000');
  const loop = sheetFromTabs([{name: 'c', rows: Array.from({length: 2500}, (_x, i) => ['=A' + ((i + 1) % 2500 + 1)])}]);
  assert.equal(values(loop).A1, '#CYCLE!');
});

test('the agent edits: cells, ranges, rows and columns move references, tabs, formats', () => {
  const sheet = sheetFromTabs([{name: 'Data', rows: [['a', 1], ['b', 2], ['c', 3], ['Total', '=SUM(B1:B3)']]}, {name: 'Sum', rows: [['=Data!B4', '=Data!B2']]}]);
  const touched = applyAgentOps(sheet, [
    {op: 'insert_rows', tab: 'Data', at: 2, count: 2},
    {op: 'set_cells', tab: 'Data', cells: {A2: 'x', B2: 10}},
    {op: 'format', tab: 'Data', range: 'B6', bold: true, number: 'currency', fill: '#fff3a3', width: 140},
    {op: 'rename_tab', tab: 'Data', name: 'My data'},
    {op: 'add_tab', name: 'Notes', rows: [['hello']]},
  ]);
  assert.deepEqual(touched.slice(0, 2), ["Data!2", 'Data!A2']);
  const data = sheet.tabs[0];
  assert.equal(data.cells.B6.v, '=SUM(B1:B5)');
  assert.deepEqual(sheet.tabs[1].cells.A1, {v: "='My data'!B6"});
  assert.equal(sheet.tabs[1].cells.B1.v, "='My data'!B4");
  assert.equal(values(sheet).B6, '$16.00');
  assert.equal(data.widths.B, 140);
  assert.equal(sheet.tabs[2].name, 'Notes');
  applyAgentOps(sheet, [{op: 'delete_rows', tab: 'My data', at: 4, count: 1}, {op: 'delete_cols', tab: 'My data', at: 'A'}]);
  assert.equal(data.cells.A5.v, '=SUM(A1:A4)');
  assert.equal(sheet.tabs[1].cells.B1.v, '=#REF!');
  assert.equal(values(sheet, 1).B1, '#REF!');
  applyAgentOps(sheet, [{op: 'set_range', tab: 'Notes', start: 'B2', rows: [[1, 2], [3, '=B2+C3']]}, {op: 'clear', tab: 'Notes', range: 'A1'}]);
  assert.equal(values(sheet, 2).C3, '#CYCLE!');
  assert.equal(sheet.tabs[2].cells.A1, undefined);
  assert.throws(() => applyAgentOps(sheet, [{op: 'set_cells', tab: 'Nope', cells: {A1: 1}}]), /Edit 1: no tab "Nope"/);
  assert.throws(() => applyAgentOps(sheet, [{op: 'set_cells', tab: 'Notes', cells: {'1A': 1}}]), /not a cell address/);
  assert.throws(() => applyAgentOps(sheet, [{op: 'format', tab: 'Notes', range: 'A1', number: 'money'}]), /number is/);
  const read = readView(sheet);
  assert.match(read[0].cells, /A5 =SUM\(A1:A4\) => \$14\.00 \{bold, fill #fff3a3, currency\}/);
});

test('the editor edits cell by cell and merges with the agent', () => {
  const sheet = parseSheet(null);
  const tab = sheet.tabs[0];
  applyEditorOps(sheet, [{op: 'set', tab: tab.id, cell: 'A1', v: '5'}, {op: 'set', tab: tab.id, cells: {A2: '=A1*2', A3: ''}}, {op: 'style', tab: tab.id, range: 'A1:A2', s: {b: true, a: 'center'}}]);
  applyAgentOps(sheet, [{op: 'set_cells', cells: {B1: '=A2+1'}}]);
  applyEditorOps(sheet, [{op: 'style', tab: tab.id, range: 'A2', s: {b: null}}, {op: 'width', tab: tab.id, col: 'B', w: 90}, {op: 'set', tab: 'gone', cell: 'A1', v: 'x'}, {op: 'extent', tab: tab.id, rows: 300}]);
  assert.deepEqual(tab.cells, {A1: {v: '5', b: true, a: 'center'}, A2: {v: '=A1*2', a: 'center'}, B1: {v: '=A2+1'}});
  assert.equal(values(sheet).B1, '11');
  assert.equal(tab.rows, 300);
  applyEditorOps(sheet, [{op: 'add_tab', id: 'tnew', name: 'Two'}, {op: 'rename_tab', tab: 'tnew', name: 'Second'}, {op: 'move_tab', tab: 'tnew', to: 0}, {op: 'insert_cols', tab: tab.id, at: 'A'}]);
  assert.deepEqual(sheet.tabs.map((t) => t.name), ['Second', 'Sheet1']);
  assert.equal(tab.cells.C1.v, '=B2+1');
  applyEditorOps(sheet, [{op: 'delete_tab', tab: 'tnew'}, {op: 'delete_tab', tab: tab.id}]);
  assert.equal(sheet.tabs.length, 1);
  assert.throws(() => applyEditorOps(sheet, [{op: 'explode'}]), /Unknown op/);
});

test('the page and the card draw computed values', () => {
  const sheet = sheetFromTabs([{name: 'One', rows: [['Name', 'N'], ['<b>', '=2*3']]}, {name: 'Two', rows: [['x']]}]);
  applyAgentOps(sheet, [{op: 'format', tab: 'One', range: 'A1:B1', bold: true, fill: '#d9f2df'}]);
  const page = sheetPage(sheet, {title: 'Plan', date: '2026-12-07T00:00:00Z'});
  assert.match(page, /<h1 class="title">Plan<\/h1>[\s\S]*7 Dec 2026[\s\S]*<h2>One<\/h2>/);
  assert.match(page, /<td style="font-weight:600;background:#d9f2df">Name<\/td>/);
  assert.match(page, /&lt;b&gt;<\/td><td class="n">6<\/td>/);
  assert.doesNotMatch(page, /<script/);
  const card = sheetPreview(sheet);
  assert.equal(card.rows.length, 5);
  assert.equal(card.rows[0].length, 6);
  assert.deepEqual(card.rows[1][1], {t: '6', k: 'n'});
  assert.deepEqual(card.rows[0][0], {t: 'Name', k: 's', b: true, f: '#d9f2df'});
  assert.ok(JSON.stringify(card).length < 3000);
  assert.equal(createKind({}).page('not a sheet'), null);
});

async function world(t) {
  const temp = await mkdtemp(join(tmpdir(), 'vertex-sheet-'));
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
  const raw = (path) => routes.get(new URL(path, 'http://localhost').pathname).fetch(new Request(new URL(path, 'http://localhost')));
  return {call, raw, prompts, created, services};
}

test('a sheet made on the Artifacts page: live edits, versions, comments on a cell call the agent', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/sheet/create', {title: ''});
  assert.equal(made.status, 200);
  assert.equal(made.body.artifact.title, 'Untitled spreadsheet');
  assert.equal(made.body.artifact.type, 'sheet');
  const id = made.body.artifact.id;
  const tab = made.body.sheet.tabs[0].id;
  const e1 = await w.call('/api/artifacts/sheet/ops', {id, title: 'Budget', ops: [{op: 'set', tab, cells: {A1: 'Rent', B1: '900', A2: 'Food', B2: '300', B3: '=SUM(B1:B2)'}}]});
  assert.equal(e1.body.artifact.title, 'Budget');
  assert.equal(e1.body.computed[tab].B3.t, '1200');
  assert.equal(e1.body.artifact.versions.length, 2);
  const e2 = await w.call('/api/artifacts/sheet/ops', {id, ops: [{op: 'style', tab, range: 'B3', s: {n: 'currency', b: true}}]});
  assert.equal(e2.body.artifact.versions.length, 2);
  assert.equal(e2.body.computed[tab].B3.t, '$1,200.00');
  const got = await w.call('/api/artifacts/sheet?id=' + id);
  assert.equal(got.body.sheet.tabs[0].cells.B3.v, '=SUM(B1:B2)');
  assert.equal((await w.call('/api/artifacts/sheet?id=' + id + '&stamp=' + encodeURIComponent(got.body.stamp))).body.same, true);
  const v1 = await w.call('/api/artifacts/sheet?id=' + id + '&version=1');
  assert.deepEqual(v1.body.sheet.tabs[0].cells, {});
  // The card and the page.
  const list = await w.call('/api/artifacts/list');
  assert.equal(list.body.artifacts[0].preview.rows[2][1].t, '$1,200.00');
  const page = await w.call('/api/artifacts/render?id=' + id);
  assert.match(page.body.html, /<h1 class="title">Budget<\/h1>[\s\S]*\$1,200\.00/);

  // A comment on a cell; an @mention asks the agent in a new chat.
  const c1 = await w.call('/api/artifacts/sheet/comment', {id, action: 'add', tab, cell: 'b3', quote: '$1,200.00', text: 'Is this right?', name: 'Ana'});
  assert.equal(c1.body.asked, undefined);
  const thread = c1.body.comments[0];
  assert.equal(thread.blockId, tab + '!B3');
  const c2 = await w.call('/api/artifacts/sheet/comment', {id, action: 'reply', comment: thread.id, text: '@Vertex add a 10% buffer', name: 'Ana'});
  assert.equal(c2.body.asked, true);
  assert.match(w.prompts[0].content[0].text, /\[Sheet comment\][\s\S]*at cell Sheet1!B3 \(which shows "\$1,200\.00"\)[\s\S]*Ana: @Vertex add a 10% buffer/);
  const asked = await w.call('/api/artifacts/sheet/ask', {id, text: 'Add a chart row', tab, range: 'a1:b3'});
  assert.equal(asked.body.sessionId, w.created[0]);
  assert.match(w.prompts[1].content[0].text, /with Sheet1!A1:B3 selected/);
  assert.equal((await w.call('/api/artifacts/sheet/comment', {id, action: 'add', tab: 'nope', cell: 'A1', text: 'x'})).status, 400);

  // Restore the first version, then delete it.
  const restored = await w.call('/api/artifacts/sheet/restore', {id, version: 1});
  assert.equal(restored.body.artifact.versions.at(-1).label, 'Restored version 1');
  assert.deepEqual((await w.call('/api/artifacts/sheet?id=' + id)).body.sheet.tabs[0].cells, {});
  await w.call('/api/artifacts/act', {action: 'remove', id});
  assert.equal((await w.call('/api/artifacts/sheet?id=' + id)).status, 404);
});

test('the sheet tool: create, read, edit, reply', async (t) => {
  const w = await world(t);
  const comments = {list: async () => [{id: 'c1', blockId: 'zz!A1', resolved: false, messages: [{author: 'person', name: 'Ana', text: 'hi'}]}], stamp: async () => '0', setSession: async () => {}, sessionOf: async () => null,
    reply: async (_id, c, input) => ({id: c, resolved: input.resolve === true, messages: [1, 2]})};
  const kind = createKind({service: () => w.services.get('projectKnowledge'), where: async () => ({sessionId: null, projectId: null}), ask: async () => ({}), comments});
  const tool = kind.tool();
  const exec = {agent: {session: {header: {id: 's1'}}}};
  const made = await tool.execute({action: 'create', title: 'Prices', tabs: [{name: 'Q1', rows: [['Item', 'Price'], ['Tea', 3], ['Sum', '=SUM(B2:B2)']]}]}, exec);
  assert.deepEqual(Object.keys(made.artifact).sort(), ['id', 'label', 'projectName', 'title', 'type', 'version', 'versions']);
  assert.equal(made.artifact.type, 'sheet');
  const read = await tool.execute({action: 'read', id: made.artifact.id}, exec);
  assert.equal(read.tabs[0].tab, 'Q1');
  assert.match(read.tabs[0].cells, /B3 =SUM\(B2:B2\) => 3/);
  assert.equal(read.openComments[0].from, undefined);
  assert.equal(read.openComments[0].messages[0].from, 'Ana');
  const edited = await tool.execute({action: 'edit', id: made.artifact.id, label: 'More', ops: [{op: 'set_cells', tab: 'Q1', cells: {C1: '=1/0'}}]}, exec);
  assert.equal(edited.artifact.version, 2);
  assert.equal(edited.artifact.label, 'More');
  assert.deepEqual(edited.errors, ["'Q1'!C1 =1/0 => #DIV/0!: It divides by zero: the divisor is 0 or an empty cell."]);
  await assert.rejects(tool.execute({action: 'edit', id: made.artifact.id, ops: [{op: 'bogus'}]}, exec), /Edit 1: op must be/);
  const replied = await tool.execute({action: 'reply', id: made.artifact.id, comment: 'c1', text: 'Done', resolve: true}, exec);
  assert.equal(replied.comment.resolved, true);
});

test('styles and cell types: format, borders, checkbox, date, person, dropdown, through the agent and the editor', () => {
  const sheet = sheetFromTabs([{name: 'T', rows: [['Task', 'Done', 'Due', 'Who', 'State'], ['Write', 'TRUE', '2026-01-31', 'Ana', 'Open'], ['Test', '', '2026-02-02', 'Bo', ''], ['=COUNTIF(B2:B3,TRUE)', '=AND(B2,NOT(B3))', '=C3-C2', '=IF(B3,"x","y")', '007']]}]);
  applyAgentOps(sheet, [
    {op: 'format', tab: 'T', range: 'A1:E1', underline: true, borders: 'bottom', bold: true},
    {op: 'format', tab: 'T', range: 'A2:B3', borders: 'outer'},
    {op: 'format', tab: 'T', range: 'E4', number: 'text'},
    {op: 'set_type', tab: 'T', range: 'B2:B3', type: 'checkbox'},
    {op: 'set_type', tab: 'T', range: 'C2:C3', type: 'date'},
    {op: 'set_type', tab: 'T', range: 'D2:D3', type: 'person'},
    {op: 'set_type', tab: 'T', range: 'E2:E3', type: 'dropdown', options: ['Open', 'Done', 'Open', '']},
  ]);
  const t = sheet.tabs[0];
  assert.deepEqual(t.cells.A1, {v: 'Task', b: true, u: true, bd: 'b'});
  assert.equal(t.cells.A2.bd, 'tl'); assert.equal(t.cells.B3.bd, 'rb');
  assert.deepEqual(t.cells.E2, {v: 'Open', ty: 'dropdown', opts: ['Open', 'Done']});
  assert.deepEqual(t.cells.B3, {bd: 'rb', ty: 'checkbox'});
  const v = values(sheet);
  assert.deepEqual([v.A4, v.B4, v.C4, v.D4, v.E4, v.B3, v.C2], ['1', 'TRUE', '2', 'y', '007', 'FALSE', '2026-01-31']);
  assert.throws(() => applyAgentOps(sheet, [{op: 'set_type', tab: 'T', range: 'A1', type: 'dropdown'}]), /needs options/);
  assert.throws(() => applyAgentOps(sheet, [{op: 'format', tab: 'T', range: 'A1', borders: 'thick'}]), /borders is/);
  // The editor: the same props cell by cell, borders, a type removed.
  applyEditorOps(sheet, [{op: 'style', tab: t.id, range: 'B2', s: {ty: null}}, {op: 'style', tab: t.id, range: 'F1', s: {ty: 'dropdown', opts: 'a, b'}}, {op: 'borders', tab: t.id, range: 'A1:B2', mode: 'none'}, {op: 'set', tab: t.id, cell: 'B3', v: 'TRUE'}]);
  assert.deepEqual(t.cells.F1, {ty: 'dropdown', opts: ['a', 'b']});
  assert.equal(t.cells.A1.bd, undefined);
  assert.equal(values(sheet).D4, 'x');
  assert.match(readView(sheet)[0].cells, /B3 TRUE \{borders rb, checkbox\}/);
  const page = sheetPage(sheet, {title: 'Tasks'});
  assert.match(page, /<td style="font-weight:600;text-decoration:underline">Task<\/td>/);
  assert.match(page, /class="cb on"/);
  assert.match(page, /<span class="chip"><i>A<\/i>Ana<\/span>/);
  assert.match(page, /<span class="dd">Open<\/span>/);
  assert.match(page, /border-right:1px solid #1f1f1f;border-bottom:1px solid #1f1f1f/);
  assert.equal(sheetPreview(sheet).rows[0][0].u, true);
});

test('charts: added by the agent and the editor, drawn as SVG on the page', () => {
  const sheet = sheetFromTabs([{name: 'Sales', rows: [['Month', 'North', 'South'], ['Jan', 10, 4], ['Feb', 12, -3], ['Mar', '=B3+1', 6]]}]);
  applyAgentOps(sheet, [{op: 'add_chart', tab: 'Sales', range: 'A1:C4', chart_type: 'line', title: 'By month <x>', anchor: 'E2'}]);
  const tab = sheet.tabs[0];
  const chart = tab.charts[0];
  assert.deepEqual({...chart, id: 'x'}, {id: 'x', type: 'line', range: 'A1:C4', title: 'By month <x>', at: 'E2', w: 480, h: 300});
  assert.deepEqual(chartData(sheet, tab, chart), {categories: ['Jan', 'Feb', 'Mar'], series: [{name: 'North', values: [10, 12, 13]}, {name: 'South', values: [4, -3, 6]}]});
  const svg = chartSvg(chartData(sheet, tab, chart), chart);
  assert.match(svg, /^<svg [^>]*width="480"/);
  assert.match(svg, /By month &lt;x&gt;/);
  assert.equal((svg.match(/<polyline/g) || []).length, 2);
  assert.match(chartSvg({categories: ['a', 'b'], series: [{name: 's', values: [1, 3]}]}, {type: 'pie'}), /<path d="M240/);
  assert.match(chartSvg({categories: [], series: []}, {}), /No numbers/);
  applyEditorOps(sheet, [{op: 'add_chart', tab: tab.id, id: 'cbar', range: 'B2:B4', type: 'bar'}, {op: 'update_chart', tab: tab.id, chart: 'cbar', at: 'H10', w: 9999}]);
  assert.equal(tab.charts[1].at, 'H10'); assert.equal(tab.charts[1].w, 1200);
  assert.equal((chartSvg(chartData(sheet, tab, tab.charts[1]), tab.charts[1]).match(/<rect [^>]*rx="1.5"/g) || []).length, 3);
  assert.match(readView(sheet)[0].charts[0], /line of A1:C4 at E2 "By month <x>"/);
  assert.equal((sheetPage(sheet, {title: 'S'}).match(/<figure class="chart"><svg/g) || []).length, 2);
  applyAgentOps(sheet, [{op: 'delete_chart', tab: 'Sales', chart: chart.id}]);
  applyEditorOps(sheet, [{op: 'delete_chart', tab: tab.id, chart: 'cbar'}]);
  assert.equal(tab.charts, undefined);
  assert.throws(() => applyAgentOps(sheet, [{op: 'add_chart', tab: 'Sales', range: 'nope'}]), /needs a range/);
});

test('charts follow inserted and deleted rows and columns', () => {
  const sheet = sheetFromTabs([{name: 'S', rows: [['Month', 'N'], ['Jan', 10], ['Feb', 20]]}]);
  applyAgentOps(sheet, [{op: 'add_chart', tab: 'S', range: 'A1:B3', chart_type: 'bar', anchor: 'D2'}]);
  const tab = sheet.tabs[0];
  applyAgentOps(sheet, [{op: 'insert_rows', tab: 'S', at: 2, count: 1}]);
  assert.equal(tab.charts[0].range, 'A1:B4');
  assert.equal(tab.charts[0].at, 'D3');
  assert.deepEqual(chartData(sheet, tab, tab.charts[0]).series[0].values.filter((v) => v !== null), [10, 20]);
  applyAgentOps(sheet, [{op: 'delete_cols', tab: 'S', at: 1, count: 1}]);
  assert.equal(tab.charts[0].range, 'A1:A4');
  assert.equal(tab.charts[0].at, 'C3');
  applyAgentOps(sheet, [{op: 'delete_cols', tab: 'S', at: 1, count: 1}]);
  assert.equal(tab.charts?.length ?? 0, 0);
});

test('import: CSV, TSV and xlsx files into a sheet', () => {
  assert.deepEqual(parseDelimited('\ufeffa,"b, c","d ""q"""\r\n1,2,"x\ny"\n\n'.replace('\ufeff', '')), [['a', 'b, c', 'd "q"'], ['1', '2', 'x\ny']]);
  assert.deepEqual(parseDelimited('a;b;c\n1;2;3'), [['a', 'b', 'c'], ['1', '2', '3']]);
  assert.deepEqual(importTabs({filename: 'list.tsv', bytes: Buffer.from('\ufeffn\tv\nx,y\t2\n')}), [{name: 'list', rows: [['n', 'v'], ['x,y', '2']]}]);
  assert.deepEqual(importTabs({filename: 'caf\u00e9.csv', bytes: Buffer.from('caf\u00e9,1', 'latin1')})[0].rows, [['caf\u00e9', '1']]);
  assert.throws(() => importTabs({filename: 'a.xls', bytes: Buffer.from('x')}), /\.xls/);
  assert.throws(() => importTabs({filename: 'a.pdf', bytes: Buffer.from('x')}), /CSV, TSV or Excel/);
  const xlsx = writeZip([
    {name: 'xl/workbook.xml', data: '<workbook><sheets><sheet name="Q1" r:id="rId1"/></sheets></workbook>'},
    {name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'},
    {name: 'xl/sharedStrings.xml', data: '<sst><si><t>007</t></si><si><t>Tea</t></si></sst>'},
    {name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>1</v></c><c r="B1"><v>3</v></c><c r="C1" t="s"><v>0</v></c><c r="D1" t="b"><v>0</v></c></row><row r="2"><c r="B2"><f>B1*2</f><v>6</v></c></row></sheetData></worksheet>'},
  ]);
  const tabs = importTabs({filename: 'book.xlsx', bytes: xlsx});
  assert.deepEqual(tabs.map((t) => ({name: t.name, rows: t.rows})), [{name: 'Q1', rows: [['Tea', '3', "'007", 'FALSE'], ['', '=B1*2']]}]);
  assert.deepEqual({looks: tabs[0].looks, freeze: tabs[0].freeze, grid: tabs[0].grid}, {looks: {}, freeze: null, grid: true});
  const sheet = sheetFromTabs([{name: 'Q1', rows: [['old']]}]);
  const r = importIntoSheet(sheet, tabs, 'new-tab');
  assert.equal(sheet.tabs[1].name, 'Q1 (2)');
  assert.equal(r.tab, sheet.tabs[1].id);
  assert.deepEqual(Object.fromEntries(Object.entries(computedView(sheet)[r.tab]).map(([k, v]) => [k, v.t])), {A1: 'Tea', B1: '3', C1: '007', D1: 'FALSE', B2: '6'});
  const wide = importIntoSheet(sheet, [{name: 'Wide', rows: [Array.from({length: 250}, () => 'x')]}], 'replace');
  assert.deepEqual(sheet.tabs.map((x) => x.name), ['Wide']);
  assert.equal(Object.keys(sheet.tabs[0].cells).length, 200);
  assert.equal(wide.truncated, true);
});

test('Google Sheets links: the CSV export link, public sheets only', async () => {
  assert.equal(googleCsvUrl('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn_-x/edit#gid=123'), 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn_-x/export?format=csv&gid=123');
  assert.equal(googleCsvUrl('https://docs.google.com/spreadsheets/u/0/d/1AbCdEfGhIjKlMn/edit?usp=sharing'), 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/export?format=csv');
  assert.equal(googleCsvUrl('http://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit'), null);
  assert.equal(googleCsvUrl('https://evil.example/spreadsheets/d/1AbCdEfGhIjKlMn/edit'), null);
  const asked = [];
  const ok = async (url, init) => {
    asked.push(url);
    assert.equal(init.redirect, 'manual');
    if (url.includes('docs.google.com')) return new Response(null, {status: 307, headers: {location: 'https://doc-0s-sheets.googleusercontent.com/export/x'}});
    return new Response('a,b\n1,2\n', {headers: {'content-type': 'text/csv'}});
  };
  assert.equal(await fetchGoogleCsv('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit#gid=0', ok), 'a,b\n1,2\n');
  assert.deepEqual(asked, ['https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/export?format=csv&gid=0', 'https://doc-0s-sheets.googleusercontent.com/export/x']);
  const login = async () => new Response(null, {status: 302, headers: {location: 'https://accounts.google.com/ServiceLogin?continue=x'}});
  await assert.rejects(fetchGoogleCsv('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit', login), /not public/);
  const elsewhere = async () => new Response(null, {status: 302, headers: {location: 'https://evil.example/x'}});
  await assert.rejects(fetchGoogleCsv('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit', elsewhere), /not public/);
  const html = async () => new Response('<!DOCTYPE html><html>', {headers: {'content-type': 'text/html'}});
  await assert.rejects(fetchGoogleCsv('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit', html), /not public/);
  const big = async () => new Response('x', {headers: {'content-type': 'text/csv', 'content-length': String(30 * 1024 * 1024)}});
  await assert.rejects(fetchGoogleCsv('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit', big), /20 MB/);
  await assert.rejects(fetchGoogleCsv('https://example.com/x', ok), /not a Google Sheets link/);
});

test('the import route: a file into an empty sheet, a Google link as a new tab, the chart route', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/sheet/create', {title: 'Imports'});
  const id = made.body.artifact.id;
  const csv = await w.call('/api/artifacts/sheet/import', {id, filename: 'prices.csv', base64: Buffer.from('Item,Price\nTea,3\nCake,4.5\n').toString('base64')});
  assert.equal(csv.status, 200);
  assert.equal(csv.body.mode, 'replace');
  assert.deepEqual(csv.body.sheet.tabs.map((x) => x.name), ['prices']);
  assert.equal(csv.body.tab, csv.body.sheet.tabs[0].id);
  assert.equal(csv.body.artifact.versions.at(-1).label, 'Imported prices.csv');
  assert.equal(csv.body.artifact.versions.at(-1).author, 'person');
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://docs.google.com/')) return new Response('x,y\n1,=1+1\n', {headers: {'content-type': 'text/csv'}});
    return real(url, init);
  };
  t.after(() => { globalThis.fetch = real; });
  const g = await w.call('/api/artifacts/sheet/import', {id, url: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMn/edit#gid=7'});
  assert.equal(g.status, 200);
  assert.equal(g.body.mode, 'new-tab');
  assert.deepEqual(g.body.sheet.tabs.map((x) => x.name), ['prices', 'Google Sheet']);
  assert.equal(g.body.computed[g.body.tab].B2.t, '2');
  assert.equal(g.body.artifact.versions.length, 3);
  assert.equal((await w.call('/api/artifacts/sheet/import', {id, url: 'https://example.com/x'})).status, 400);
  assert.equal((await w.call('/api/artifacts/sheet/import', {id, filename: 'e.csv', base64: Buffer.from('\n\n').toString('base64')})).status, 400);
  // A chart, by the person, read as SVG.
  const tab = csv.body.tab;
  await w.call('/api/artifacts/sheet/ops', {id, ops: [{op: 'add_chart', tab, id: 'c1', range: 'A1:B3', type: 'bar', title: 'Prices'}]});
  const svg = await w.call('/api/artifacts/sheet/chart?id=' + id + '&tab=' + tab + '&chart=c1');
  assert.match(svg.body, /^<svg[\s\S]*Prices[\s\S]*Cake/);
  assert.equal((await w.call('/api/artifacts/sheet/chart?id=' + id + '&tab=' + tab + '&chart=zz')).status, 404);
});

test('the sheet tool sets styles, types and charts', async (t) => {
  const w = await world(t);
  const kind = createKind({service: () => w.services.get('projectKnowledge'), where: async () => ({sessionId: null, projectId: null}), ask: async () => ({}), comments: null});
  const tool = kind.tool();
  const props = tool.parameters.ops.items.properties;
  assert.ok(props.borders && props.chart_type && props.options && props.underline);
  assert.match(tool.description, /set_type/);
  const exec = {agent: {session: {header: {id: 's1'}}}};
  const made = await tool.execute({action: 'create', title: 'Plan', tabs: [{name: 'P', rows: [['Step', 'Done'], ['One', true]]}]}, exec);
  await tool.execute({action: 'edit', id: made.artifact.id, ops: [
    {op: 'format', tab: 'P', range: 'A1:B1', underline: true, borders: 'all'},
    {op: 'set_type', tab: 'P', range: 'B2:B5', type: 'checkbox'},
    {op: 'add_chart', tab: 'P', range: 'A1:B2', chart_type: 'pie', anchor: 'D1'},
  ]}, exec);
  const read = await tool.execute({action: 'read', id: made.artifact.id}, exec);
  assert.match(read.tabs[0].cells, /A1 Step \{underline, borders trbl\}/);
  assert.match(read.tabs[0].cells, /B2 TRUE \{checkbox\}/);
  assert.match(read.tabs[0].charts[0], /pie of A1:B2 at D1/);
});

test('a chart leaves out date and checkbox columns', () => {
  const sheet = sheetFromTabs([{name: 'T', rows: [['Task', 'Done', 'Due', 'Hours'], ['A', 'TRUE', '2026-03-02', 3], ['B', 'FALSE', '2026-04-20', 5]]}]);
  applyAgentOps(sheet, [{op: 'set_type', tab: 'T', range: 'B2:B3', type: 'checkbox'}, {op: 'add_chart', tab: 'T', range: 'A1:D3'}]);
  assert.deepEqual(chartData(sheet, sheet.tabs[0], sheet.tabs[0].charts[0]).series, [{name: 'Hours', values: [3, 5]}]);
});

test('more functions: maths, statistics, logic, lookups, text, dates and finance', () => {
  const sheet = sheetFromTabs([{name: 'F', rows: [
    ['=PRODUCT(2,3,4)', '=POWER(2,10)', '=SQRT(81)', '=ROUND(EXP(1),4)', '=ROUND(LN(10),4)', '=LOG(1000)', '=LOG(8,2)', '=ROUND(PI(),5)'],
    ['=SIGN(-4)', '=CEILING(4.2,0.5)', '=FLOOR(4.7,2)', '=MROUND(7,3)', '=TRUNC(-4.7)', '=QUOTIENT(17,5)', '=MOD(-3,5)', '=INT(-2.5)'],
    ['=LARGE(A1:C1,2)', '=SMALL(A1:C1,1)', '=RANK(9,A1:C1)', '=ROUND(STDEV(2,4,4,4,5,5,7,9),4)', '=STDEV.P(2,4,4,4,5,5,7,9)', '=VAR.P(1,2,3,4)', '=COUNTUNIQUE(1,2,2,"a","a")', '=MEDIAN(5,1,3,2)'],
    ['=IFNA(NA(),"none")', '=XOR(TRUE,TRUE)', '=ISBLANK(Z99)', '=ISNUMBER("1")', '=ISTEXT("a")', '=ISERROR(1/0)', '=CHOOSE(2,"a","b","c")', '=SWITCH(3,1,"one",3,"three","other")'],
    ['=ROW()', '=COLUMN(C9)', '=ROWS(A1:B4)', '=COLUMNS(A1:D1)', '=XLOOKUP("Q2",A8:C8,A9:C9)', '=XLOOKUP("z",A8:C8,A9:C9,"missing")', '=HLOOKUP("Q2",A8:C9,2,FALSE)', '=FIND("c","abcabc",4)'],
    ['=SEARCH("B","abc")', '=SUBSTITUTE("a-b-c","-","+")', '=REPLACE("abcdef",2,3,"X")', '=PROPER("hello world")', '=REPT("ab",3)', '=EXACT("a","A")', '=TEXTJOIN(", ",TRUE,"a","","b")', '=VALUE("1,234.5")'],
    ['=TEXT(1234.567,"#,##0.0")', '=TEXT(DATE(2026,12,31),"d mmm yyyy")', '=YEAR(DATE(2026,2,3))&"-"&MONTH(DATE(2026,2,3))&"-"&DAY(DATE(2026,2,3))', '=WEEKDAY(DATE(2026,12,14))', '=TEXT(EDATE(DATE(2026,1,31),1),"yyyy-mm-dd")', '=TEXT(EOMONTH(DATE(2026,2,10),0),"yyyy-mm-dd")', '=DAYS(DATE(2026,3,1),DATE(2026,2,1))', '=DATEDIF(DATE(2020,5,1),DATE(2026,4,30),"Y")'],
    ['Q1', 'Q2', 'Q3', '=NETWORKDAYS(DATE(2026,12,14),DATE(2026,12,25))', '=ROUND(PMT(0.05/12,360,300000),2)', '=ROUND(FV(0.05,10,-100),2)', '=ROUND(NPV(0.1,100,100,100),2)', '=ROUND(IRR(A10:D10),4)'],
    [10, 20, 30, '=CONCATENATE("a","b")', '=RANK.EQ(10,A9:C9)', '=STDEV.S(1,3)', '=ROUND(PV(0.05,10,-100),2)', '=TEXT(DATEVALUE("2026-03-04"),"d/m/yyyy")'],
    [-1000, 300, 400, 500],
  ]}]);
  const v = values(sheet);
  const row = (r) => 'ABCDEFGH'.split('').map((c) => v[c + r]);
  assert.deepEqual(row(1), ['24', '1024', '9', '2.7183', '2.3026', '3', '3', '3.14159']);
  assert.deepEqual(row(2), ['-1', '4.5', '4', '6', '-4', '3', '2', '-3']);
  assert.deepEqual(row(3), ['24', '9', '3', '2.1381', '2', '1.25', '3', '2.5']);
  assert.deepEqual(row(4), ['none', 'FALSE', 'TRUE', 'FALSE', 'TRUE', 'TRUE', 'b', 'three']);
  assert.deepEqual(row(5), ['5', '3', '4', '4', '20', 'missing', '20', '6']);
  assert.deepEqual(row(6), ['2', 'a+b+c', 'aXef', 'Hello World', 'ababab', 'FALSE', 'a, b', '1234.5']);
  assert.deepEqual(row(7), ['1,234.6', '31 Dec 2026', '2026-2-3', '2', '2026-02-28', '2026-02-28', '28', '5']);
  assert.deepEqual(row(8).slice(3), ['10', '-1610.46', '1257.79', '248.69', '0.089']);
  assert.deepEqual(row(9).slice(3), ['ab', '3', '1.414213562', '772.17', '4/3/2026']);
  // Every function offered has a line of help, and each error code says what it means.
  for (const name of FUNCTION_NAMES) assert.ok(FUNCTION_HELP[name], name + ' has help');
  assert.ok(FUNCTION_NAMES.length >= 100);
  for (const code of ['#REF!', '#DIV/0!', '#NAME?', '#VALUE!', '#CYCLE!', '#N/A', '#NUM!', '#ERROR!']) assert.ok(ERROR_HELP[code], code);
});

test('errors say why, and where they began', () => {
  const sheet = sheetFromTabs([{name: 'E', rows: [
    ['=1/0', '=A1+1', '=SUMM(1)', '=Total', '=VLOOKUP("x",A5:B6,2,FALSE)', '=ROUND(1,2,3)', '=Nope!A1', '="a"*2'],
    ['=A2', '=1+', '=INDEX(A5:B6,9,1)', '=MATCH(9,A5:A6,0)', '=SQRT(-1)'],
    [], [],
    ['a', 1], ['b', 2],
  ]}]);
  const view = computedView(sheet)[sheet.tabs[0].id];
  assert.deepEqual(view.A1, {t: '#DIV/0!', k: 'e', why: 'It divides by zero: the divisor is 0 or an empty cell.'});
  assert.equal(view.B1.t, '#DIV/0!');
  assert.equal(view.B1.src, 'A1');
  assert.match(view.B1.why, /^It reads A1, which shows #DIV\/0!\. It divides by zero/);
  assert.match(view.C1.why, /SUMM/);
  assert.match(view.D1.why, /Total/);
  assert.equal(view.E1.t, '#N/A');
  assert.match(view.E1.why, /x/);
  assert.match(view.F1.why, /ROUND takes .* arguments, not 3\./);
  assert.equal(view.G1.t, '#REF!');
  assert.match(view.G1.why, /Nope/);
  assert.equal(view.H1.t, '#VALUE!');
  assert.equal(view.A2.t, '#CYCLE!');
  assert.equal(view.B2.t, '#ERROR!');
  assert.equal(view.C2.t, '#REF!');
  assert.equal(view.D2.t, '#N/A');
  assert.equal(view.E2.t, '#NUM!');
  for (const k of Object.keys(view)) if (view[k].k === 'e') assert.ok(view[k].why, k + ' says why');
  assert.match(readView(sheet)[0].cells, /A1 =1\/0 => #DIV\/0!/);
});

test('number patterns: sections, colours, scaling, text and dates, as Excel writes them', () => {
  assert.equal(formatPattern(1234.567, '#,##0.00').t, '1,234.57');
  assert.equal(formatPattern(-1234.5, '#,##0;(#,##0)').t, '(1,235)');
  assert.deepEqual(formatPattern(-5, '#,##0;[Red]-#,##0'), {t: '-5', c: '#c0392b'});
  assert.equal(formatPattern(0, '#,##0;-#,##0;"none"').t, 'none');
  assert.equal(formatPattern(0.1234, '0.0%').t, '12.3%');
  assert.equal(formatPattern(1234567, '#,##0.0,,"M"').t, '1.2M');
  assert.equal(formatPattern(12345, '#,##0.0,"K"').t, '12.3K');
  assert.equal(formatPattern(1234.5, '#,##0.00 "€"').t, '1,234.50 €');
  assert.equal(formatPattern(1234.5, '[$$]#,##0.00').t, '$1,234.50');
  assert.equal(formatPattern(46022, 'd mmm yyyy').t, '31 Dec 2025');
  assert.equal(formatPattern(46022.75, 'yyyy-mm-dd hh:mm').t, '2025-12-31 18:00');
  assert.equal(formatPattern(46022, 'dddd').t, 'Wednesday');
  assert.equal(formatPattern(12345, '0.00E+00').t, '1.23E+04');
  const sheet = sheetFromTabs([{name: 'P', rows: [[1234.5, -20, 'x']]}]);
  applyEditorOps(sheet, [{op: 'style', tab: sheet.tabs[0].id, range: 'A1:C1', s: {n: 'custom', p: '#,##0.0;[Red](#,##0.0)'}}]);
  const v = computedView(sheet)[sheet.tabs[0].id];
  assert.deepEqual([v.A1.t, v.B1.t, v.B1.c, v.C1.t], ['1,234.5', '(20.0)', '#c0392b', 'x']);
  assert.match(readView(sheet)[0].cells, /A1 1234\.5 \{pattern "#,##0\.0;\[Red\]\(#,##0\.0\)"\}/);
});

test('conditional formats: rules colour the cells they match, the first rule wins, and they follow edits', () => {
  const sheet = sheetFromTabs([{name: 'C', rows: [['Name', 'Score', 'Plan', 'Actual'], ['A', 90, 10, 12], ['B', 40, 10, 8], ['C', 70, 10, 10], ['D', 40, 10, ''], ['E', '=1/0', 10, 3]]}]);
  const t = sheet.tabs[0];
  applyAgentOps(sheet, [
    {op: 'add_rule', tab: 'C', range: 'B2:B6', rule: 'gte', value: '80', fill: '#d9f2df', color: '#1e5631', bold: true},
    {op: 'add_rule', tab: 'C', range: 'B2:B6', rule: 'duplicate', fill: '#fff3a3'},
    {op: 'add_rule', tab: 'C', range: 'B2:B6', rule: 'error', fill: '#fde2e1'},
    {op: 'add_rule', tab: 'C', range: 'A2:A6', rule: 'formula', formula: '=$D2<$C2', fill: '#fde2e1'},
    {op: 'add_rule', tab: 'C', range: 'D2:D6', rule: 'empty', fill: '#f2f1ee'},
    {op: 'add_rule', tab: 'C', range: 'C2:C6', rule: 'scale', colors: ['#ffffff', '#000000']},
  ]);
  assert.equal(t.cf.length, 6);
  const v = computedView(sheet)[t.id];
  assert.deepEqual(v.B2.x, {f: '#d9f2df', c: '#1e5631', b: true});
  assert.equal(v.B3.x.f, '#fff3a3');
  assert.equal(v.B5.x.f, '#fff3a3');
  assert.equal(v.B4.x, undefined);
  assert.equal(v.B6.x.f, '#fde2e1');
  assert.equal(v.A3.x.f, '#fde2e1', 'actual under plan');
  assert.equal(v.A2.x, undefined);
  assert.equal(v.A5.x.f, '#fde2e1', 'an empty actual counts as 0');
  assert.equal(v.D5.x.f, '#f2f1ee');
  assert.ok(v.C2.x.f, 'a scale colours every number');
  assert.match(sheetPage(sheet, {title: 'Scores'}), /background:#d9f2df/);
  assert.match(readView(sheet)[0].rules.join('\n'), /B2:B6 gte 80 \{fill #d9f2df, color #1e5631, bold\}[\s\S]*A2:A6 formula =\$D2<\$C2/);
  // A row inserted above moves the rules; a deleted rule is gone.
  applyAgentOps(sheet, [{op: 'insert_rows', tab: 'C', at: 1, count: 1}]);
  assert.equal(t.cf[0].range, 'B3:B7');
  assert.equal(t.cf[3].formula, '=$D3<$C3');
  applyAgentOps(sheet, [{op: 'delete_rule', tab: 'C', rule: t.cf[0].id}]);
  assert.equal(t.cf.length, 5);
  assert.throws(() => applyAgentOps(sheet, [{op: 'add_rule', tab: 'C', range: 'B2:B6', rule: 'between', value: '1'}]));
  // The editor adds, changes and deletes rules by id.
  applyEditorOps(sheet, [{op: 'add_rule', tab: t.id, rule: {id: 'mine', range: 'A1:A2', type: 'contains', value: 'Na', s: {f: '#d6eaff'}}}]);
  assert.equal(computedView(sheet)[t.id].A2.x.f, '#d6eaff');
  applyEditorOps(sheet, [{op: 'update_rule', tab: t.id, rule: {id: 'mine', range: 'A1:A2', type: 'not_contains', value: 'Na', s: {f: '#d6eaff'}}}]);
  assert.equal(computedView(sheet)[t.id].A2.x, undefined);
  applyEditorOps(sheet, [{op: 'delete_rule', tab: t.id, rule: 'mine'}]);
  assert.equal(t.cf.some((r) => r.id === 'mine'), false);
});

test('frozen panes and gridlines, through the agent and the editor', () => {
  const sheet = sheetFromTabs([{name: 'Z', rows: [['a', 'b'], [1, 2]]}]);
  const t = sheet.tabs[0];
  applyAgentOps(sheet, [{op: 'freeze', tab: 'Z', frozen_rows: 1, frozen_cols: 1}, {op: 'gridlines', tab: 'Z', show: false}]);
  assert.deepEqual(t.freeze, {rows: 1, cols: 1});
  assert.equal(t.grid, false);
  assert.deepEqual([readView(sheet)[0].frozen, readView(sheet)[0].gridlines], ['1 rows, 1 columns', 'hidden']);
  applyEditorOps(sheet, [{op: 'freeze', tab: t.id, cols: 0}, {op: 'grid', tab: t.id, show: true}]);
  assert.deepEqual(t.freeze, {rows: 1, cols: 0});
  assert.equal(t.grid, undefined);
  applyEditorOps(sheet, [{op: 'freeze', tab: t.id, rows: 0}]);
  assert.equal(t.freeze, undefined);
  applyEditorOps(sheet, [{op: 'freeze', tab: t.id, rows: 999}]);
  assert.equal(t.freeze.rows, 50);
  assert.deepEqual(parseSheet(sheetText(sheet)).tabs[0].freeze, {rows: 50, cols: 0});
});

test('sort, copy and paste move formulas with their references', () => {
  assert.equal(offsetFormula('=A1+$B$1+B$2+$C3+Data!D4+SUM(E1:E3)', 1, 2), '=B3+$B$1+C$2+$C5+Data!E6+SUM(F3:F5)');
  assert.equal(offsetFormula('=A1', -1, 0), '=#REF!');
  assert.equal(offsetFormula('="A1"&A1', 0, 1), '="A1"&A2');
  const sheet = sheetFromTabs([{name: 'S', rows: [['Item', 'Qty', 'Price', 'Total'], ['b', 2, 5, '=B2*C2'], ['a', 9, 1, '=B3*C3'], ['c', '', 2, '=B4*C4'], ['d', 4, 3, '=B5*C5']]}]);
  const t = sheet.tabs[0];
  applyAgentOps(sheet, [{op: 'sort', tab: 'S', range: 'A1:D5', by: [{column: 'B', desc: true}], header: true}]);
  let v = values(sheet);
  assert.deepEqual([v.A1, v.A2, v.A3, v.A4, v.A5], ['Item', 'a', 'd', 'b', 'c'], 'an empty key goes last');
  assert.deepEqual([t.cells.D2.v, v.D2, v.D3], ['=B2*C2', '9', '12']);
  applyEditorOps(sheet, [{op: 'sort', tab: t.id, range: 'A2:D5', by: [{column: 'A'}]}]);
  v = values(sheet);
  assert.deepEqual([v.A2, v.A3, v.A4, v.A5], ['a', 'b', 'c', 'd']);
  assert.throws(() => applyAgentOps(sheet, [{op: 'sort', tab: 'S', range: 'A2:B5', by: [{column: 'D'}]}]), /inside the range/);
  // Copy fills a formula down a column; looks come along.
  applyAgentOps(sheet, [{op: 'set_cells', tab: 'S', cells: {E2: '=D2*2'}}, {op: 'format', tab: 'S', range: 'E2', bold: true}, {op: 'copy', tab: 'S', from: 'E2', to: 'E3:E5'}]);
  assert.deepEqual([t.cells.E3.v, t.cells.E5.v, t.cells.E5.b], ['=D3*2', '=D5*2', true]);
  // The editor's copy (fill right) and paste with the cells' origin.
  applyEditorOps(sheet, [{op: 'copy', tab: t.id, from: 'E2:E5', to: 'F2:G5'}]);
  assert.equal(t.cells.G4.v, '=F4*2');
  applyEditorOps(sheet, [{op: 'paste', tab: t.id, at: 'B8', from: 'D2', rows: [['=B2*C2', 'x'], ['=B3*C3', 7]]}]);
  assert.deepEqual([t.cells.B8.v, t.cells.C8.v, t.cells.B9.v, t.cells.C9.v], ['=#REF!*A8', 'x', '=#REF!*A9', '7']);
  applyEditorOps(sheet, [{op: 'paste', tab: t.id, at: 'F8', from: 'D2', rows: [['=B2*C2']]}]);
  assert.equal(t.cells.F8.v, '=D8*E8');
  applyEditorOps(sheet, [{op: 'paste', tab: t.id, at: 'H8', rows: [['=B2*C2']]}]);
  assert.equal(t.cells.H8.v, '=B2*C2', 'without an origin, formulas are pasted as they are');
});

test('explaining a cell: its formula, the cells it reads with their labels, its error', () => {
  const sheet = sheetFromTabs([
    {name: 'Sales', rows: [['Month', 'Units', 'Price', 'Revenue'], ['Jan', 10, 5, '=B2*C2'], ['Feb', 20, 5, '=B3*C3'], ['Total', '=SUM(B2:B3)', '', '=SUM(D2:D3)'], ['Per unit', '', '', '=D4/B5']]},
    {name: 'Summary', rows: [['Revenue', '=Sales!D4'], ['Bad', '=Gone!A1']]},
  ]);
  const ex = explainCell(sheet, 'Sales', 'D4');
  assert.equal(ex.kind, 'formula');
  assert.equal(ex.shown, '150');
  assert.equal(ex.label, 'Total / Revenue');
  assert.deepEqual(ex.refs, [{ref: 'D2:D3', tab: sheet.tabs[0].id, range: 'D2:D3', label: 'Revenue', cells: 2, filled: 2, numbers: 2, total: '150'}]);
  assert.deepEqual(ex.functions.map((f) => f.name), ['SUM']);
  const err = explainCell(sheet, 'Sales', 'D5');
  assert.equal(err.error.code, '#DIV/0!');
  assert.deepEqual(err.refs.map((r) => [r.ref, r.shown, r.formula]), [['D4', '150', '=SUM(D2:D3)'], ['B5', '', undefined]]);
  const across = explainCell(sheet, 'Summary', 'B1');
  assert.equal(across.refs[0].label, 'Total / Revenue');
  assert.equal(across.refs[0].tab, sheet.tabs[0].id);
  assert.equal(explainCell(sheet, 'Summary', 'B2').refs[0].missing, true);
  assert.equal(explainCell(sheet, 'Sales', 'A1').kind, 'input');
  assert.equal(explainCell(sheet, 'Sales', 'H9').kind, 'empty');
  assert.equal(explainCell(sheet, 'Nope', 'A1'), null);
});

test('xlsx and csv out: formulas, looks, panes, rules and dropdowns that Excel reads back', () => {
  const sheet = sheetFromTabs([{name: 'A very long tab name that Excel would refuse', rows: [['Item', 'Paid', 'Amount'], ['Tea', 'Yes', 3.5], ['Cake, "big"', 'No', -2], ['Total', '', '=SUM(C2:C3)'], ['Check', '', '=IFS(C4>0,"ok",TRUE,"no")']]}, {name: 'Other', rows: [["='A very long tab name that Excel would refuse'!C4"]]}]);
  const t = sheet.tabs[0];
  applyEditorOps(sheet, [
    {op: 'style', tab: t.id, range: 'A1:C1', s: {b: true, f: '#f2f1ee'}},
    {op: 'style', tab: t.id, range: 'C2:C4', s: {n: 'custom', p: '#,##0.00;[Red](#,##0.00)'}},
    {op: 'style', tab: t.id, range: 'B2:B3', s: {ty: 'dropdown', opts: ['Yes', 'No']}},
    {op: 'freeze', tab: t.id, rows: 1}, {op: 'grid', tab: t.id, show: false},
    {op: 'add_rule', tab: t.id, rule: {range: 'C2:C3', type: 'lt', value: '0', s: {f: '#fde2e1'}}},
    {op: 'width', tab: t.id, col: 'A', w: 180},
  ]);
  assert.equal(excelFormula('=IFS(A1>0;1;TRUE;2)'), '_xlfn.IFS(A1>0,1,TRUE,2)');
  const book = readXlsx(sheetXlsx(sheet, {title: 'Shop'}), {looks: true});
  assert.equal(book[0].name.length, 31);
  assert.equal(book[1].rows[0][0], "='" + book[0].name + "'!C4");
  assert.deepEqual(book[0].rows[3], ['Total', '', '=SUM(C2:C3)']);
  assert.equal(book[0].rows[4][2], '=_xlfn.IFS(C4>0,"ok",TRUE,"no")', 'newer functions carry the prefix Excel wants');
  assert.deepEqual(book[0].freeze, {rows: 1, cols: 0});
  assert.equal(book[0].grid, false);
  assert.deepEqual(book[0].lists[0].options, ['Yes', 'No']);
  assert.equal(book[0].looks.A1.b, true);
  assert.equal(book[0].looks.A1.fill, '#f2f1ee');
  assert.equal(book[0].looks.C2.numFmt, '#,##0.00;[Red](#,##0.00)');
  // Imported again, the sheet looks the same.
  const back = sheetFromTabs([{name: 'x', rows: []}]);
  importIntoSheet(back, importTabs({filename: 'shop.xlsx', bytes: sheetXlsx(sheet)}), 'replace');
  const t2 = back.tabs[0];
  assert.deepEqual([t2.cells.A1.b, t2.cells.A1.f, t2.cells.C2.p, t2.cells.B2.opts, t2.freeze, t2.grid, t2.widths.A], [true, '#f2f1ee', '#,##0.00;[Red](#,##0.00)', ['Yes', 'No'], {rows: 1, cols: 0}, false, 180]);
  assert.equal(computedView(back)[t2.id].C3.t, '(2.00)');
  assert.equal(t2.cells.C5.v, '=IFS(C4>0,"ok",TRUE,"no")', 'and lose it on the way in');
  // CSV: what the cells show, quoted where needed.
  assert.equal(sheetCsv(sheet, t.id), 'Item,Paid,Amount\r\nTea,Yes,3.50\r\n"Cake, ""big""",No,(2.00)\r\nTotal,,1.50\r\nCheck,,ok\r\n');
  assert.equal(sheetCsv(sheetFromTabs([{name: 'e', rows: []}])), '');
});

test('routes: download, explain, the function list, Ask to fix, and the walkthrough', async (t) => {
  const w = await world(t);
  const made = await w.call('/api/artifacts/sheet/create', {title: 'Budget: 2026'});
  const id = made.body.artifact.id, tab = made.body.sheet.tabs[0].id;
  await w.call('/api/artifacts/sheet/ops', {id, ops: [{op: 'set', tab, cells: {A1: 'Rent', B1: '900', A2: 'Per day', B2: '=B1/B3'}}]});
  const xlsx = await w.raw('/api/artifacts/sheet/export?id=' + id);
  assert.equal(xlsx.status, 200);
  assert.equal(xlsx.headers.get('content-disposition'), "attachment; filename=\"Budget  2026.xlsx\"; filename*=UTF-8''Budget%20%202026.xlsx");
  assert.equal(readXlsx(Buffer.from(await xlsx.arrayBuffer()))[0].rows[1][1], '=B1/B3');
  const csv = await w.raw('/api/artifacts/sheet/export?id=' + id + '&format=csv&tab=' + tab);
  const csvBytes = Buffer.from(await csv.arrayBuffer());
  assert.deepEqual([...csvBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'a BOM, so Excel reads UTF-8');
  assert.equal(csvBytes.subarray(3).toString('utf8'), 'Rent,900\r\nPer day,#DIV/0!\r\n');
  assert.equal(csv.headers.get('content-type'), 'text/csv; charset=utf-8');
  const v1 = await w.raw('/api/artifacts/sheet/export?id=' + id + '&format=csv&version=1');
  assert.equal((await v1.arrayBuffer()).byteLength, 3, 'version 1 is empty: only the BOM');
  const ex = await w.call('/api/artifacts/sheet/explain?id=' + id + '&tab=' + tab + '&cell=B2');
  assert.equal(ex.body.error.code, '#DIV/0!');
  assert.deepEqual(ex.body.refs.map((r) => r.ref), ['B1', 'B3']);
  assert.equal((await w.call('/api/artifacts/sheet/explain?id=' + id + '&tab=zz&cell=B2')).status, 404);
  const fns = await w.call('/api/artifacts/sheet/functions');
  assert.ok(fns.body.functions.some((f) => f.name === 'XLOOKUP' && /XLOOKUP\(/.test(f.help)));
  // Ask to fix: the errors of the selection with why, and the way to go about it.
  const fix = await w.call('/api/artifacts/sheet/ask', {id, fix: true, tab, range: 'A1:B2'});
  assert.equal(fix.status, 200);
  assert.match(w.prompts.at(-1).content[0].text, /Fix the errors in these cells\.\n\nSheet1!B2 =B1\/B3 shows #DIV\/0!: It divides by zero[\s\S]*Do not hide an error behind IFERROR/);
  assert.equal((await w.call('/api/artifacts/sheet/ask', {id, fix: true, tab, range: 'A1'})).status, 400);
  assert.equal((await w.call('/api/artifacts/sheet/ask', {id, fix: true, tab})).status, 400);

  // The walkthrough: the tool stores it, the open editor reads it with the sheet.
  const kind = createKind({service: () => w.services.get('projectKnowledge'), where: async () => ({sessionId: null, projectId: null}), ask: async () => ({}), comments: null});
  const routes = new Map();
  kind.routes((path, _methods, fn) => routes.set(path, fn), async (r) => r.json());
  const sheetGet = (query) => routes.get('/api/artifacts/sheet')(null, new URL('http://x/api/artifacts/sheet?id=' + id + query));
  const tool = kind.tool();
  const exec = {agent: {session: {header: {id: 's1'}}}};
  const shown = await tool.execute({action: 'guide', id, stops: [{range: 'Sheet1!B1', say: 'The rent, typed in.'}, {range: "'Sheet1'!B2:B3", say: 'Per day divides it by the days in B3, which is empty.'}]}, exec);
  assert.equal(shown.shown, true);
  const got = await sheetGet('');
  assert.deepEqual(got.guide.stops, [{tab, range: 'B1', say: 'The rent, typed in.'}, {tab, range: 'B2:B3', say: 'Per day divides it by the days in B3, which is empty.'}]);
  assert.equal(got.guide.seq, 1);
  assert.equal((await sheetGet('&stamp=' + encodeURIComponent(got.stamp))).same, true);
  // A new guide changes the stamp, so open editors read it.
  await tool.execute({action: 'guide', id, stops: [{range: 'B1', say: 'Again.'}]}, exec);
  const next = await sheetGet('&stamp=' + encodeURIComponent(got.stamp));
  assert.equal(next.same, undefined);
  assert.equal(next.guide.seq, 2);
  await assert.rejects(tool.execute({action: 'guide', id, stops: [{range: 'Nope!A1', say: 'x'}]}, exec), /Stop 1: range/);
  await assert.rejects(tool.execute({action: 'guide', id, stops: [{range: 'A1', say: ''}]}, exec), /Stop 1: say/);
  await assert.rejects(tool.execute({action: 'guide', id, stops: []}, exec), /A guide needs stops/);
  assert.equal(cleanStops(made.body.sheet, Array.from({length: 40}, () => ({range: 'A1', say: 'x'}))).length, 30);
  assert.equal(cleanStops(made.body.sheet, [{range: 'A1', say: 'x'.repeat(900)}])[0].say.length, 600);
});
