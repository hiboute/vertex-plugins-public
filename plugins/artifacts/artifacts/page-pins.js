/**
 * artifacts: the part of the page runtime (render.js PAGE_RUNTIME) that pins comments to a page
 * (page-comments.js). The viewer talks to it with `{vxPage: 1, op}` messages:
 *
 *   {op: 'pick', on, multi}             pick mode: a crosshair, the element under the pointer outlined; a click
 *                                       answers {type: 'picked', anchor, add} (add: Shift was held, or multi)
 *                                       and Escape {type: 'pick-cancel'}; nothing on the page reacts meanwhile
 *   {op: 'pins', pins: [...], active}   draws numbered pins {id, n, anchors, request, resolved, text, draft} where
 *                                       their elements are; a click answers {type: 'pin', id}; anchors that
 *                                       match no element come back as {type: 'pins-missing', ids}
 *   {op: 'focus', id}                   scrolls to that comment's first pin and lights it
 *
 * An anchor is {selector, text, tag, label, x, y, route}: a CSS selector made from ids and
 * :nth-of-type steps, the element's first words (to find it again when the selector no longer
 * matches), a label for people ("Heading "Q3 revenue""), and where in the element the click was
 * (0 to 1). Pins live in a shadow root on <html>, so the page's styles do not reach them.
 */
export const PIN_RUNTIME = `
var pin = {on: false, multi: false, pins: [], active: null, host: null, root: null, box: null, raf: 0, missing: ''};
function pinRoot() {
  if (pin.root) return pin.root;
  pin.host = document.createElement('vx-pins');
  pin.host.setAttribute('style', 'position:absolute;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none');
  pin.root = pin.host.attachShadow({mode: 'open'});
  pin.root.innerHTML = '<style>'
    + '.p{position:absolute;width:26px;height:26px;margin:-26px 0 0 -4px;border-radius:13px 13px 13px 3px;background:#d4572a;color:#fff;font:600 12px/26px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.35),0 0 0 2px #fff;cursor:pointer;pointer-events:auto;transition:transform .12s;user-select:none}'
    + '.p.req{background:#c62828}.p.done{background:#8a8a8a;opacity:.75}.p.draft{background:#2a62d1}.p.on{transform:scale(1.22);box-shadow:0 2px 8px rgba(0,0,0,.4),0 0 0 3px #fff,0 0 0 5px #d4572a}'
    + '.hl{position:absolute;pointer-events:none;border:2px solid #d4572a;border-radius:4px;background:rgba(212,87,42,.08)}.hl.pick{border-style:dashed}.hl.draft{border-color:#2a62d1;background:rgba(42,98,209,.08)}'
    + '<\\/style><div class="l"></div>';
  document.documentElement.appendChild(pin.host);
  return pin.root;
}
function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]; }); }
function cssId(id) { return window.CSS && CSS.escape ? CSS.escape(id) : String(id).replace(/[^A-Za-z0-9_-]/g, '\\\\$&'); }
function selectorOf(el) {
  var steps = [];
  for (var e = el; e && e.nodeType === 1 && e !== document.documentElement && steps.length < 14; e = e.parentElement) {
    if (e.id && document.querySelectorAll('#' + cssId(e.id)).length === 1) { steps.unshift('#' + cssId(e.id)); return steps.join(' > '); }
    var tag = e.tagName.toLowerCase();
    if (tag === 'body') { steps.unshift('body'); return steps.join(' > '); }
    var k = 1, same = 0;
    for (var s = e.parentElement ? e.parentElement.firstElementChild : null; s; s = s.nextElementSibling) if (s.tagName === e.tagName) { same++; if (s === e) k = same; }
    steps.unshift(same > 1 ? tag + ':nth-of-type(' + k + ')' : tag);
  }
  return steps.join(' > ');
}
function words(el) { return String(el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('placeholder')) || el.textContent || '').replace(/\\s+/g, ' ').trim(); }
var KIND = {h1: 'Heading', h2: 'Heading', h3: 'Heading', h4: 'Heading', h5: 'Heading', h6: 'Heading', p: 'Paragraph', a: 'Link', button: 'Button', img: 'Image', svg: 'Drawing', canvas: 'Chart', input: 'Field', textarea: 'Field', select: 'Menu', li: 'List item', td: 'Table cell', th: 'Table heading', tr: 'Table row', table: 'Table', nav: 'Navigation', header: 'Header', footer: 'Footer', section: 'Section', figure: 'Figure', label: 'Label', blockquote: 'Quote', video: 'Video', form: 'Form'};
function labelOf(el) {
  var tag = el.tagName.toLowerCase(), t = words(el);
  var kind = KIND[tag] || (el.closest && el.closest('svg') ? 'Drawing' : 'Box');
  return kind + (t ? ' "' + (t.length > 48 ? t.slice(0, 47) + '\\u2026' : t) + '"' : '');
}
function anchorOf(el, x, y) {
  var r = el.getBoundingClientRect();
  return {selector: selectorOf(el), text: words(el).slice(0, 160), tag: el.tagName.toLowerCase(), label: labelOf(el),
    x: r.width ? Math.min(1, Math.max(0, (x - r.left) / r.width)) : 0.5, y: r.height ? Math.min(1, Math.max(0, (y - r.top) / r.height)) : 0.5, route: location.hash.slice(0, 200)};
}
function find(a) {
  var el = null;
  try { el = document.querySelector(a.selector); } catch (e) { el = null; }
  var head = (a.text || '').slice(0, 40);
  if (el && head && words(el).slice(0, 40) !== head) {
    // The selector now points elsewhere: an element of that kind starting with the same words wins.
    var same = [].slice.call(document.getElementsByTagName(a.tag || '*')).filter(function (x) { return words(x).slice(0, 40) === head; });
    if (same.length) el = same[0];
  }
  if (!el && head) el = [].slice.call(document.getElementsByTagName(a.tag || '*')).filter(function (x) { return words(x).slice(0, 40) === head; })[0] || null;
  return el && el !== pin.host ? el : null;
}
function place() {
  pin.raf = 0;
  var root = pinRoot(), layer = root.querySelector('.l'), sx = window.scrollX, sy = window.scrollY, html = '', missing = [];
  pin.pins.forEach(function (p) {
    var found = false;
    (p.anchors || []).forEach(function (a, i) {
      var el = find(a);
      if (!el) return;
      found = true;
      var r = el.getBoundingClientRect();
      if (!r.width && !r.height) return;
      var on = p.id === pin.active;
      if (on || p.draft) html += '<div class="hl' + (p.draft ? ' draft' : '') + '" style="left:' + (r.left + sx - 2) + 'px;top:' + (r.top + sy - 2) + 'px;width:' + (r.width + 4) + 'px;height:' + (r.height + 4) + 'px"></div>';
      html += '<div class="p' + (p.draft ? ' draft' : p.resolved ? ' done' : p.request ? ' req' : '') + (on ? ' on' : '') + '" data-id="' + esc(p.id) + '" data-i="' + i + '" title="' + esc(p.text || '') + '" style="left:' + (r.left + sx + a.x * r.width) + 'px;top:' + (r.top + sy + a.y * r.height) + 'px">' + esc(p.draft ? '+' : p.n) + '</div>';
    });
    if (!found && (p.anchors || []).length) missing.push(p.id);
  });
  if (pin.box) html += pin.box;
  layer.innerHTML = html;
  var m = missing.join(',');
  if (m !== pin.missing) { pin.missing = m; send({type: 'pins-missing', ids: missing}); }
}
function schedule() { if (!pin.raf) pin.raf = requestAnimationFrame(place); }
function under(x, y) {
  var el = document.elementFromPoint(x, y);
  return el && el !== pin.host && el !== document.documentElement ? el : null;
}
function hover(e) {
  if (!pin.on) return;
  var el = under(e.clientX, e.clientY);
  if (!el) { pin.box = ''; schedule(); return; }
  var r = el.getBoundingClientRect();
  pin.box = '<div class="hl pick" style="left:' + (r.left + window.scrollX - 2) + 'px;top:' + (r.top + window.scrollY - 2) + 'px;width:' + (r.width + 4) + 'px;height:' + (r.height + 4) + 'px"></div>';
  schedule();
}
function swallow(e) { if (pin.on && e.target !== pin.host) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); } }
function pick(e) {
  if (!pin.on || e.target === pin.host) return;
  swallow(e);
  var el = under(e.clientX, e.clientY);
  if (!el) return;
  send({type: 'picked', anchor: anchorOf(el, e.clientX, e.clientY), add: Boolean(e.shiftKey || pin.multi)});
}
['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'contextmenu', 'submit'].forEach(function (t) { window.addEventListener(t, swallow, true); });
window.addEventListener('click', pick, true);
window.addEventListener('mousemove', hover, true);
window.addEventListener('keydown', function (e) { if (pin.on && e.key === 'Escape') { e.preventDefault(); send({type: 'pick-cancel'}); } }, true);
window.addEventListener('scroll', schedule, true);
window.addEventListener('resize', schedule);
setInterval(function () { if (pin.pins.length) schedule(); }, 1000);
function pinOp(m) {
  if (m.op === 'pick') {
    pin.on = Boolean(m.on); pin.multi = Boolean(m.multi); pin.box = '';
    var st = document.getElementById('vx-pick-style');
    if (pin.on && !st) { st = document.createElement('style'); st.id = 'vx-pick-style'; st.textContent = 'html,html *{cursor:crosshair!important}'; document.documentElement.appendChild(st); }
    if (!pin.on && st) st.remove();
    schedule();
    return true;
  }
  if (m.op === 'pins') {
    pin.pins = Array.isArray(m.pins) ? m.pins.slice(0, 600) : [];
    pin.active = m.active || null;
    pinRoot();
    if (!pin.clicks) {
      pin.clicks = true;
      pin.root.addEventListener('click', function (e) { var t = e.target.closest && e.target.closest('.p'); if (t && !t.classList.contains('draft')) send({type: 'pin', id: t.getAttribute('data-id')}); });
    }
    schedule();
    return true;
  }
  if (m.op === 'focus') {
    pin.active = m.id || null;
    var p = pin.pins.filter(function (x) { return x.id === m.id; })[0], el = p && p.anchors && p.anchors[0] ? find(p.anchors[0]) : null;
    if (el && el.scrollIntoView) el.scrollIntoView({block: 'center', behavior: 'smooth'});
    schedule();
    return true;
  }
  return false;
}
`;
