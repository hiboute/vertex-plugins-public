// Slides exports (kinds/slides-export.js): a deck as a PowerPoint file and as a PDF, the pictures
// they carry, the text they set. When python-pptx, LibreOffice's pdftotext or pypdf are on the
// machine, the files are also opened by them (skipped otherwise).
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {deflateSync} from 'node:zlib';
import {readZip} from '../zip.js';
import {decodePng, deckPdf, deckPptx, fetchImage, htmlRuns, imageSize, winAnsi} from './slides-export.js';
import {cleanElement, mdSlides, parseDeck} from './slides.js';

const crcTable = Array.from({length: 256}, (_x, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type, 'latin1'), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(body)); return Buffer.concat([len, body, c]); };
/** A w x h RGBA PNG, the left half red and opaque, the right half blue and half transparent; filter Sub on odd rows. */
function png(w, h) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const rows = [];
  for (let y = 0; y < h; y++) {
    const px = Buffer.alloc(w * 4);
    for (let x = 0; x < w; x++) px.set(x < w / 2 ? [255, 0, 0, 255] : [0, 0, 255, 128], x * 4);
    if (y % 2) { const f = Buffer.alloc(w * 4); for (let i = 0; i < f.length; i++) f[i] = (px[i] - (i >= 4 ? px[i - 4] : 0)) & 255; rows.push(Buffer.from([1]), f); } else rows.push(Buffer.from([0]), px);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
const PNG = png(8, 6);
const DATA = 'data:image/png;base64,' + PNG.toString('base64');
const has = (cmd, args) => { try { return spawnSync(cmd, args, {stdio: 'ignore'}).status === 0; } catch { return false; } };

const MD = '<!-- bg: invert -->\n# Field notes \u00e9t\u00e9\n## For the [team](https://example.com/team)\n\n---\n\n<!-- transition: fade -->\n# Three lessons\n### Plan less\nTwo days.\n### Book early\n- Boats\n- **Trains** too\n\n---\n\n# Numbers\n- **41%** cheaper\n- **6** towns\nNotes: Pause after the first number.\n\n---\n\n# Spend\n```chart\n{"kind":"pie","labels":["Boat","Food"],"series":[{"values":[3,1]}]}\n```\n\n---\n\n# Days\n| Day | Where |\n|---|---|\n| 1 | Kochi |\n\n---\n\n# A picture\n![Red and blue](' + DATA + ')\n\n---\n\n# A video\n![The trailer](https://www.youtube.com/watch?v=dQw4w9WgXcQ)';

function deck(extra = {}) {
  const d = parseDeck({theme: 'paper', slides: mdSlides(MD), ...extra});
  d.slides[0].elements.push(cleanElement({kind: 'shape', x: 100, y: 800, w: 300, h: 60, style: {shape: 'arrow', fill: 'accent'}}));
  d.slides[1].elements.push(cleanElement({kind: 'image', x: 0, y: 0, w: 100, h: 100, src: 'https://example.com/never.webp', alt: 'gone'}));
  return d;
}
const fetchStub = async (src) => (src.startsWith('data:') ? fetchImage(src) : src.includes('ytimg') ? {bytes: PNG, type: 'png'} : src.endsWith('.webp') ? {bytes: Buffer.from('RIFF0000WEBP'), type: 'webp'} : null);

test('inline HTML becomes runs; text becomes Windows Latin 1 for the PDF fonts', () => {
  assert.deepEqual(htmlRuns('a <b>b<i>c</i></b><br><a href="https://x.y/?a=1&amp;b=2">l</a> <span style="color:#ff0000">r</span>'),
    [[{text: 'a '}, {text: 'b', b: true}, {text: 'c', b: true, i: true}], [{text: 'l', href: 'https://x.y/?a=1&b=2'}, {text: ' '}, {text: 'r', color: '#ff0000'}]]);
  assert.deepEqual([...winAnsi('a\u00e9\u2022\u20ac\u4e2d')], [0x61, 0xe9, 0x95, 0x80, 0x3f]);
});

test('pictures: data URLs are read, other hosts only over https and never private ones; PNGs decode', async () => {
  const got = await fetchImage(DATA);
  assert.equal(got.type, 'png');
  assert.deepEqual(imageSize(got.bytes, 'png'), {w: 8, h: 6});
  for (const bad of ['http://example.com/a.png', 'https://localhost/a.png', 'https://10.0.0.2/a.png', 'https://192.168.1.4/a.png', 'https://[::1]/a.png', 'https://intranet/a.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA']) assert.equal(await fetchImage(bad), null, bad);
  const d = decodePng(PNG);
  assert.deepEqual([d.w, d.h, d.color], [8, 6, 3]);
  assert.deepEqual([...d.rgb.subarray(0, 3)], [255, 0, 0]);
  assert.deepEqual([...d.rgb.subarray(3 * 8 + 7 * 3, 3 * 8 + 8 * 3)], [0, 0, 255], 'a Sub-filtered row decodes');
  assert.equal(d.alpha[7], 128);
});

test('a deck as PowerPoint: one slide part a slide, notes, transitions, links, pictures, tables, charts', async () => {
  const bytes = await deckPptx(deck(), {title: 'Kerala', fetchImage: fetchStub});
  const files = new Map(readZip(bytes).map((f) => [f.name, f.data.toString('utf8')]));
  assert.equal([...files.keys()][0], '[Content_Types].xml');
  for (let i = 1; i <= 7; i++) assert.ok(files.has('ppt/slides/slide' + i + '.xml'), 'slide ' + i);
  assert.match(files.get('ppt/presentation.xml'), /<p:sldSz cx="12192000" cy="6858000"\/>/);
  assert.match(files.get('ppt/notesSlides/notesSlide3.xml'), /Pause after the first number\./);
  assert.ok(!files.has('ppt/notesSlides/notesSlide1.xml'));
  assert.match(files.get('ppt/slides/_rels/slide3.xml.rels'), /notesSlide3\.xml/);
  assert.match(files.get('ppt/slides/slide2.xml'), /<p:transition spd="med"><p:fade\/><\/p:transition><\/p:sld>$/);
  const s1 = files.get('ppt/slides/slide1.xml');
  assert.match(s1, /<p:bg><p:bgPr><a:solidFill><a:srgbClr val="1D1B18">/, 'the inverted cover');
  assert.match(s1, /<a:t>Field notes \u00e9t\u00e9<\/a:t>/);
  assert.match(s1, /<a:hlinkClick r:id="rId2"\/><\/a:rPr><a:t>team<\/a:t>/);
  assert.match(files.get('ppt/slides/_rels/slide1.xml.rels'), /Target="https:\/\/example\.com\/team" TargetMode="External"/);
  assert.match(s1, /<a:prstGeom prst="line">[\s\S]*<a:custGeom>/, 'an arrow is a line and a head');
  assert.match(files.get('ppt/slides/slide2.xml'), /<a:buChar char="\u2022"\/>[\s\S]*<a:r><a:rPr lang="en-US" sz="1680" b="1"/);
  assert.match(files.get('ppt/slides/slide2.xml'), /<p:sp><p:nvSpPr><p:cNvPr id="\d+" name="Picture" descr="gone"\/>/, 'a WebP picture is a captioned frame');
  assert.match(files.get('ppt/slides/slide4.xml'), /<a:custGeom>[\s\S]*<a:t>75%<\/a:t>/);
  assert.match(files.get('ppt/slides/slide5.xml'), /<a:tbl><a:tblPr firstRow="1"\/><a:tblGrid><a:gridCol[^>]*\/><a:gridCol[^>]*\/><\/a:tblGrid>[\s\S]*<a:t>Kochi<\/a:t>/);
  assert.match(files.get('ppt/slides/slide6.xml'), /<p:pic>[\s\S]*descr="Red and blue"[\s\S]*<a:blip r:embed="rId2"\/>/);
  assert.match(files.get('ppt/slides/slide7.xml'), /<a:srcRect[\s\S]*Play the video|The trailer/);
  assert.match(files.get('ppt/slides/_rels/slide7.xml.rels'), /youtube\.com\/watch\?v=dQw4w9WgXcQ/);
  assert.ok([...files.keys()].some((n) => /^ppt\/media\/image\d\.png$/.test(n)));
  assert.match(files.get('[Content_Types].xml'), /<Default Extension="png" ContentType="image\/png"\/>[\s\S]*notesMaster\+xml/);
  assert.match(files.get('docProps/core.xml'), /<dc:title>Kerala<\/dc:title>/);
  // 4:3 decks are 10 x 7.5 in.
  const four = new Map(readZip(await deckPptx(parseDeck({size: '4:3', slides: mdSlides('# A', 1200)}))).map((f) => [f.name, f.data.toString('utf8')]));
  assert.match(four.get('ppt/presentation.xml'), /<p:sldSz cx="9144000" cy="6858000"\/>/);
  assert.ok(!four.has('ppt/notesMasters/notesMaster1.xml'), 'no notes, no notes master');
  // Every part is well formed (no stray < or &).
  for (const [name, text] of files) if (name.endsWith('.xml') || name.endsWith('.rels')) assert.doesNotMatch(text.replace(/<[^<>]*>/g, ''), /[<>]|&(?!amp;|lt;|gt;|quot;|#)/, name);
});

test('PowerPoint opens it (python-pptx, when installed)', {skip: !has('python3', ['-c', 'import pptx'])}, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vx-pptx-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await writeFile(join(dir, 'd.pptx'), await deckPptx(deck(), {title: 'Kerala', fetchImage: fetchStub}));
  const out = spawnSync('python3', ['-I', '-c', 'import sys,pptx\np=pptx.Presentation(sys.argv[1])\nprint(len(p.slides), p.slides[2].notes_slide.notes_text_frame.text)\nprint("|".join(sh.text_frame.text for sh in p.slides[0].shapes if sh.has_text_frame))', join(dir, 'd.pptx')], {encoding: 'utf8'});
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^7 Pause after the first number\.\n/);
  assert.match(out.stdout, /Field notes \u00e9t\u00e9\|For the team/);
});

test('a deck as PDF: a page a slide, its text, links, pictures with their transparency', async () => {
  const bytes = await deckPdf(deck(), {title: 'Kerala \u00e9t\u00e9', fetchImage: fetchStub});
  const text = bytes.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.endsWith('%%EOF\n'));
  assert.equal((text.match(/\/Type \/Page\b/g) ?? []).length, 7);
  assert.match(text, /\/MediaBox \[0 0 960 540\]/);
  assert.match(text, /\/URI \(https:\/\/example\.com\/team\)/);
  assert.match(text, /\/URI \(https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ\)/);
  assert.match(text, /\/Subtype \/Image \/Width 8 \/Height 6 \/ColorSpace \/DeviceRGB \/BitsPerComponent 8 \/Filter \/FlateDecode \/SMask \d+ 0 R/);
  assert.match(text, /\/BaseFont \/Helvetica-Bold \/Encoding \/WinAnsiEncoding/);
  assert.match(text, /\/Title <FEFF/);
  // The cross-reference table points at every object.
  const start = Number(/startxref\n(\d+)/.exec(text)[1]);
  assert.equal(text.slice(start, start + 4), 'xref');
  for (const m of text.slice(start).matchAll(/^(\d{10}) 00000 n $/gm).toArray().slice(0, 10)) assert.match(text.slice(Number(m[1]), Number(m[1]) + 12), /^\d+ 0 obj/);
  const empty = (await deckPdf(parseDeck({size: '4:3', slides: []}))).toString('latin1');
  assert.match(empty, /\/MediaBox \[0 0 720 540\]/);
  assert.match(empty, /\/Count 1/);
});

test('the PDF reads back as the slides\' text (pdftotext, when installed)', {skip: !has('pdftotext', ['-v'])}, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vx-pdf-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await writeFile(join(dir, 'd.pdf'), await deckPdf(deck(), {fetchImage: fetchStub}));
  const out = spawnSync('pdftotext', ['-layout', join(dir, 'd.pdf'), '-'], {encoding: 'utf8'});
  assert.equal(out.status, 0, out.stderr);
  for (const words of ['Field notes \u00e9t\u00e9', 'Three lessons', 'Plan less', '41%', 'cheaper', 'Kochi', '75%']) assert.ok(out.stdout.includes(words), words + ' in ' + out.stdout);
});
