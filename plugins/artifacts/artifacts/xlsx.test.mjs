// xlsx.js: a workbook built here with writeZip and hand-written XML is read back.
import assert from 'node:assert/strict';
import test from 'node:test';
import {cellStyles, colLetters, readXlsx, sharedStrings, sheetLayout, writeXlsx, xmlText} from './xlsx.js';
import {readZip, writeZip} from './zip.js';

const WORKBOOK = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
  + '<sheet name="Budget &amp; plan" sheetId="1" r:id="rId1"/><sheet name="Second" sheetId="2" r:id="rId2"/></sheets></workbook>';
const RELS = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
  + '<Relationship Id="rId2" Type="x/worksheet" Target="worksheets/other.xml"/><Relationship Id="rId1" Type="x/worksheet" Target="/xl/worksheets/sheet1.xml"/></Relationships>';
const STRINGS = '<sst xmlns="x" count="3"><si><t>Item</t></si><si><r><rPr><b/></rPr><t>Pri</t></r><r><t xml:space="preserve">ce </t></r><rPh><t>skip</t></rPh></si><si><t>Tea &lt;green&gt;</t></si></sst>';
const SHEET1 = '<worksheet xmlns="x"><sheetData>'
  + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s" s="2"><v>1</v></c></row>'
  + '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>3.5</v></c><c r="C2" t="b"><v>1</v></c><c r="D2" t="inlineStr"><is><t>inline</t></is></c></row>'
  + '<row r="4"><c r="A4" t="str"><f>A2&amp;"!"</f><v>Tea!</v></c><c r="B4"><f>SUM(B2:B3)</f><v>3.5</v></c><c r="E4" t="e"><v>#N/A</v></c><c r="F4"/></row>'
  + '</sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells></worksheet>';
const SHEET2 = '<x:worksheet xmlns:x="x"><x:sheetData><x:row><x:c><x:v>1</x:v></x:c><x:c><x:v>2</x:v></x:c></x:row></x:sheetData></x:worksheet>';

const book = (extra = []) => writeZip([
  {name: '[Content_Types].xml', data: '<Types/>'},
  {name: 'xl/workbook.xml', data: WORKBOOK},
  {name: 'xl/_rels/workbook.xml.rels', data: RELS},
  {name: 'xl/sharedStrings.xml', data: STRINGS},
  {name: 'xl/worksheets/sheet1.xml', data: SHEET1},
  {name: 'xl/worksheets/other.xml', data: SHEET2},
  ...extra,
]);

test('an xlsx workbook reads as tabs of rows', () => {
  const tabs = readXlsx(book());
  assert.deepEqual(tabs.map((t) => t.name), ['Budget & plan', 'Second']);
  assert.deepEqual(tabs[0].rows, [
    ['Item', 'Price '],
    ['Tea <green>', 3.5, true, 'inline'],
    [],
    ['=A2&"!"', '=SUM(B2:B3)', '', '', '#N/A'],
  ]);
  assert.deepEqual(tabs[1].rows, [[1, 2]]);
  // Dashboards cannot compute formulas: they take what Excel last computed.
  assert.deepEqual(readXlsx(book(), {values: true})[0].rows[3], ['Tea!', 3.5, '', '', '#N/A']);
});

test('the XML helpers and the limits', () => {
  assert.equal(xmlText('a &amp; b &#65;&#x42; _x000D_'), 'a & b AB \r');
  assert.deepEqual(sharedStrings('<sst><si/><si><t>x</t></si></sst>'), ['', 'x']);
  assert.throws(() => readXlsx(book(), {maxCells: 5}), /more than/);
  assert.throws(() => readXlsx(Buffer.from('not a zip at all, just text')), /not an Excel/);
  assert.throws(() => readXlsx(writeZip([{name: 'a.txt', data: 'x'}])), /no workbook/);
});

test('a workbook written here reads back: values, formulas, looks, widths, panes, rules and lists', () => {
  assert.deepEqual([colLetters(0), colLetters(25), colLetters(26), colLetters(701), colLetters(702)], ['A', 'Z', 'AA', 'ZZ', 'AAA']);
  const bytes = writeXlsx({title: 'Plan <&>', sheets: [
    {name: 'Q1 & Q2', widths: {0: 180, 1: 100}, freeze: {rows: 1, cols: 1}, grid: false, cells: [
      {c: 0, r: 0, v: 'Item <b>', s: {b: true, fill: '#f2f1ee', borders: 'b'}},
      {c: 1, r: 0, v: 'Amount', s: {i: true, u: true, s: true, color: '#c0392b', align: 'right', wrap: true}},
      {c: 0, r: 1, v: 'Tea'}, {c: 1, r: 1, v: 3.5, s: {numFmt: '#,##0.00;[Red](#,##0.00)'}},
      {c: 0, r: 2, v: true}, {c: 1, r: 2, v: {error: '#DIV/0!'}, f: 'B2/0'},
      {c: 1, r: 3, v: 3.5, f: 'SUM(B2:B3)', s: {numFmt: '#,##0.00'}},
      {c: 2, r: 3, v: null, f: '_xlfn.IFS(B4>0,"ok",TRUE,"no")'},
      {c: 3, r: 3, v: {error: '#CYCLE!'}},
    ],
    cf: [{sqref: 'B2:B4', rule: {attrs: 'type="cellIs" operator="lessThan"', body: '<formula>0</formula>'}, dxf: {fill: '#fde2e1', color: '#9b1c1c', b: true}}],
    lists: [{sqref: 'C2:C9', options: ['Yes', 'No, never']}]},
    {name: 'Empty', cells: []},
  ]});
  const files = new Map(readZip(bytes).map((f) => [f.name, f.data.toString('utf8')]));
  for (const name of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'docProps/core.xml']) assert.ok(files.has(name), name);
  assert.match(files.get('docProps/core.xml'), /<dc:title>Plan &lt;&amp;&gt;<\/dc:title>/);
  assert.match(files.get('xl/workbook.xml'), /name="Q1 &amp; Q2"[\s\S]*fullCalcOnLoad="1"/);
  const sheet1 = files.get('xl/worksheets/sheet1.xml');
  assert.match(sheet1, /<conditionalFormatting sqref="B2:B4"><cfRule type="cellIs" operator="lessThan" dxfId="0" priority="1"><formula>0<\/formula><\/cfRule><\/conditionalFormatting>/);
  assert.match(sheet1, /<dataValidation type="list"[^>]*sqref="C2:C9"><formula1>&quot;Yes,No  never&quot;<\/formula1>/, 'a comma inside an option would split it');
  assert.match(files.get('xl/styles.xml'), /<dxfs count="1"><dxf><font><b\/><color rgb="FF9B1C1C"\/><\/font><fill><patternFill patternType="solid"><fgColor rgb="FFFDE2E1"\/><bgColor rgb="FFFDE2E1"\/>/);
  const [one, two] = readXlsx(bytes, {looks: true});
  assert.equal(one.name, 'Q1 & Q2');
  assert.deepEqual(one.rows, [['Item <b>', 'Amount'], ['Tea', 3.5], [true, '=B2/0'], ['', '=SUM(B2:B3)', '=_xlfn.IFS(B4>0,"ok",TRUE,"no")', '#VALUE!']], 'an error Excel does not know is written as #VALUE!');
  assert.deepEqual(readXlsx(bytes, {values: true})[0].rows[3].slice(0, 2), ['', 3.5], 'formulas carry their computed values');
  assert.deepEqual(one.looks.A1, {b: true, fill: '#f2f1ee', borders: 'b'});
  assert.deepEqual(one.looks.B1, {i: true, u: true, s: true, color: '#c0392b', align: 'right', wrap: true});
  assert.deepEqual(one.looks.B2, {numFmt: '#,##0.00;[Red](#,##0.00)'});
  assert.deepEqual(one.looks.B4, {numFmt: '#,##0.00'});
  assert.deepEqual(one.widths, {0: 180, 1: 100});
  assert.deepEqual(one.freeze, {rows: 1, cols: 1});
  assert.equal(one.grid, false);
  assert.deepEqual(one.lists, [{sqref: 'C2:C9', options: ['Yes', 'No  never']}]);
  assert.equal(two.name, 'Empty');
  assert.deepEqual(two.rows, []);
});

test('reading styles and layout: built-in number formats, theme-less colours, list rules', () => {
  const styles = cellStyles('<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="0.0%"/></numFmts>'
    + '<fonts count="2"><font><sz val="10"/></font><font><b/><i val="0"/><color rgb="FF2A62D1"/></font></fonts>'
    + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9F2DF"/></patternFill></fill></fills>'
    + '<borders count="2"><border><left/><right/><top/><bottom/></border><border><left style="thin"/><right/><top style="thin"/><bottom style="none"/></border></borders>'
    + '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="164" fontId="1" fillId="2" borderId="1"><alignment horizontal="center" wrapText="1"/></xf><xf numFmtId="14"/><xf numFmtId="38"/></cellXfs></styleSheet>');
  assert.deepEqual(styles, [{}, {b: true, color: '#2a62d1', fill: '#d9f2df', align: 'center', wrap: true, borders: 'tl', numFmt: '0.0%'}, {numFmt: 'yyyy-mm-dd'}, {numFmt: '#,##0;[Red](#,##0)'}]);
  const layout = sheetLayout('<worksheet><sheetViews><sheetView showGridLines="0"><pane xSplit="2" ySplit="3" state="frozen"/></sheetView></sheetViews>'
    + '<cols><col min="1" max="2" width="20" customWidth="1"/><col min="3" max="3" width="9"/></cols>'
    + '<sheetData><row r="1"><c r="a1" s="1"/><c r="B1" s="0"/></row></sheetData>'
    + '<dataValidations><dataValidation type="list" sqref="D2:D5 F2"><formula1>"Low,Mid,High"</formula1></dataValidation><dataValidation type="list" sqref="E2"><formula1>$H$1:$H$3</formula1></dataValidation><dataValidation type="whole" sqref="G2"><formula1>1</formula1></dataValidation></dataValidations></worksheet>');
  assert.deepEqual(layout, {looks: {A1: 1}, widths: {0: 145, 1: 145}, freeze: {rows: 3, cols: 2}, grid: false, lists: [{sqref: 'D2:D5 F2', options: ['Low', 'Mid', 'High']}]});
});
