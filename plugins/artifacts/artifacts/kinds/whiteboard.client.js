    // kinds/whiteboard.client.js: the Whiteboard editor, as Claude's Whiteboard: an infinite SVG
    // canvas (pan with a drag on the empty board, the hand tool, the wheel or two fingers; zoom with
    // ctrl/cmd + wheel, a pinch or the buttons; Fit), pages (top left), a toolbar (select, pan,
    // sticky note, shapes of many kinds, text, section, table, arrow, line, pen, image upload or
    // link, comment), select and multi-select (shift, a marquee), move, resize, double-click to
    // write (a table: its cell), arrows that hold on to items and route straight, at right angles
    // or curved, colours (the palette or any colour), text size and alignment, votes, lock,
    // front and back, copy and paste, undo and redo of the person's own steps, embeds (small
    // working pages in a sandbox, which keep what people enter), the frame where the agent is
    // working (its claim), comments pinned to an item or a point, Ask, versions, Share and
    // Export (PNG, SVG). Edits go item by item to /api/artifacts/whiteboard/ops; the board is read
    // again every 2.5 s (1 s while the agent works) so its changes show while the person draws.
    // Registers KINDS.whiteboard.
    const WB_COLORS = {
      yellow: {fill: '#fff1a8', line: '#d4a800', text: '#7a5c00'}, orange: {fill: '#ffdcbf', line: '#e07a2e', text: '#a4501a'},
      red: {fill: '#ffcdc8', line: '#d64541', text: '#a12a26'}, pink: {fill: '#ffd3e8', line: '#c2417a', text: '#8f2a5a'},
      purple: {fill: '#e4d9ff', line: '#7a5af5', text: '#5638c4'}, blue: {fill: '#d5e5ff', line: '#3b6fd8', text: '#2a52a8'},
      teal: {fill: '#ccefea', line: '#1f9c8f', text: '#16736a'}, green: {fill: '#d6f2d3', line: '#2f9e44', text: '#22743a'},
      gray: {fill: '#eceae4', line: '#7b7f87', text: '#4a4d52'}, white: {fill: '#ffffff', line: '#c9c6be', text: '#1f1f1f'},
      black: {fill: '#ffffff', line: '#1f1f1f', text: '#1f1f1f'},
    };
    const WB_DEFAULT = {sticky: 'yellow', rect: 'blue', ellipse: 'blue', diamond: 'blue', text: 'black', arrow: 'black', line: 'black', pen: 'black', frame: 'gray', image: 'gray', table: 'gray', embed: 'gray'};
    const WB_SIZE = {sticky: [200, 200], rect: [220, 120], ellipse: [200, 130], diamond: [200, 140], text: [260, 48], frame: [640, 420], image: [320, 220], embed: [420, 320]};
    const WB_FONT = {sticky: 16, rect: 15, ellipse: 15, diamond: 14, text: 20, frame: 15, table: 14};
    const WB_SHAPES = [['rect', 'Rectangle'], ['rounded', 'Rounded'], ['pill', 'Pill'], ['ellipse', 'Ellipse'], ['diamond', 'Diamond'], ['hexagon', 'Hexagon'], ['parallelogram', 'Parallelogram'], ['triangle', 'Triangle'], ['cylinder', 'Database'], ['document', 'Document'], ['cloud', 'Cloud']];
    const WB_TOOLS = [['select', 'Select (V)', 'v'], ['hand', 'Pan (H)', 'h'], ['sticky', 'Sticky note (S)', 's'], ['shape', 'Shapes (R)', 'r'], ['text', 'Text (T)', 't'], ['frame', 'Section (F)', 'f'], ['table', 'Table (B)', 'b'], ['arrow', 'Arrow (A)', 'a'], ['line', 'Line (L)', 'l'], ['pen', 'Pen (P)', 'p'], ['image', 'Image', 'i'], ['comment', 'Comment (C)', 'c']];
    const WB_ICON = {
      select: 'M5 3l13 8-6 1.5L9 19z', hand: 'M8 12V6a1.5 1.5 0 0 1 3 0v5M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6 7-2.5 0-4-1.2-5.5-3.5L4 13.5a1.5 1.5 0 0 1 2.5-1.5L8 14',
      sticky: 'M5 4h14v10l-6 6H5zM13 20v-6h6', shape: 'M3 12h8v8H3zM17 3l4.5 8h-9zM17 13a4 4 0 1 1 0 8 4 4 0 0 1 0-8z', rect: 'M4 6h16v12H4z', ellipse: 'M12 5c4.4 0 8 3.1 8 7s-3.6 7-8 7-8-3.1-8-7 3.6-7 8-7z', diamond: 'M12 3l9 9-9 9-9-9z',
      text: 'M5 6V4h14v2M12 4v16M9 20h6', arrow: 'M5 19L19 5M10 5h9v9', line: 'M5 19L19 5', pen: 'M4 20c3-1 4-4 7-8s6-6 8-6M15 6l3 3', frame: 'M4 8h16M4 4h16v16H4z',
      table: 'M3 5h18v14H3zM3 10h18M3 15h18M9 5v14', image: 'M4 5h16v14H4zM8.5 10a1.5 1.5 0 1 0 0-.01M20 16l-5-5-9 8', comment: 'M5 5h14v10H10l-5 4z',
      undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11', redo: 'M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13', vote: 'M7 11v9H4v-9zM7 11l4-8a2 2 0 0 1 2 2v4h5.5a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.3 20H7',
      lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3', unlock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 6.8-1.2',
      front: 'M8 8h12v12H8zM4 4h12v2M4 4v12h2', back: 'M4 4h12v12H4zM8 18v2h12V8h-2', dup: 'M8 8h12v12H8zM4 16V4h12', del: 'M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3',
      left: 'M4 6h16M4 10h10M4 14h16M4 18h10', center: 'M4 6h16M7 10h10M4 14h16M7 18h10', right: 'M4 6h16M10 10h10M4 14h16M10 18h10',
    };
    const WB_CSS = '.vxw-wrap{flex:1;min-height:0;position:relative;overflow:hidden;background:#fbfaf7;touch-action:none;user-select:none;-webkit-user-select:none;container-type:inline-size}'
      + '.vxw-wrap svg.vxw-svg{position:absolute;inset:0;width:100%;height:100%;display:block}.vxw-wrap.pan{cursor:grab}.vxw-wrap.panning{cursor:grabbing}.vxw-wrap.draw{cursor:crosshair}'
      + '.vxw-fo{width:100%;height:100%;display:flex;flex-direction:column;justify-content:center;text-align:center;box-sizing:border-box;padding:10px 12px;overflow:hidden;word-break:break-word;white-space:pre-wrap;font:15px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1f1f1f}'
      + '.vxw-fo.left{display:block;text-align:left;padding:4px}.vxw-fo code{font:.92em ui-monospace,Menlo,monospace;background:rgba(0,0,0,.06);border-radius:4px;padding:0 3px}.vxw-fo a{color:#2a62d1}.vxw-fo .li{padding-left:1.1em;text-indent:-1.1em}'
      + '.vxw-cell{width:100%;height:100%;box-sizing:border-box;padding:9px 10px;overflow:hidden;word-break:break-word;white-space:pre-wrap;font:14px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1f1f1f}'
      + '.vxb-panel{position:absolute;z-index:6;display:flex;gap:2px;align-items:center;padding:4px;border-radius:12px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);box-shadow:0 6px 22px rgba(0,0,0,.12)}'
      + '.vxb-tools{left:12px;top:50%;transform:translateY(-50%);flex-direction:column;max-height:calc(100% - 140px);overflow-y:auto}'
      + '.vxb-bottom{left:50%;bottom:14px;transform:translateX(-50%)}'
      + '.vxb-panel button,.vxb-panel select{height:32px;min-width:32px;padding:0 6px;border:0;border-radius:8px;background:transparent;color:inherit;font:13px/1 -apple-system,sans-serif;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;flex:none}'
      + '.vxb-panel select{padding:0 4px;border:1px solid rgba(128,128,128,.25)}.vxb-panel button:hover{background:rgba(128,128,128,.14)}.vxb-panel button[aria-pressed="true"]{background:rgba(42,98,209,.14);color:#2a62d1}.vxb-panel button:disabled{opacity:.35;cursor:default}'
      + '.vxb-sep{width:1px;height:20px;background:rgba(128,128,128,.3);margin:0 3px;flex:none}.vxb-tools .vxb-sep{width:20px;height:1px;margin:3px 0}'
      + '.vxb-fly{position:absolute;z-index:9;left:60px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px;padding:6px;border-radius:12px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);box-shadow:0 10px 30px rgba(0,0,0,.16)}'
      + '.vxb-fly button{height:34px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:inherit;font:13px/1 -apple-system,sans-serif;cursor:pointer;display:flex;align-items:center;gap:8px;text-align:left;white-space:nowrap}.vxb-fly button:hover,.vxb-fly button[aria-pressed="true"]{background:rgba(128,128,128,.14)}.vxb-fly.one{grid-template-columns:1fr}'
      + '.vxw-sel{left:50%;top:12px;transform:translateX(-50%);max-width:calc(100% - 24px);overflow-x:auto}'
      + '@container (max-width:1100px){.vxw-sel{top:58px}}'
      + '.vxw-sel .sw{min-width:20px;width:20px;height:20px;padding:0;border-radius:50%;border:1px solid rgba(0,0,0,.15)}.vxw-sel .sw[aria-pressed="true"]{box-shadow:0 0 0 2px #2a62d1}.vxw-sel input[type=color]{width:24px;height:24px;padding:0;border:0;background:none;cursor:pointer}'
      + '.vxw-zoom{right:12px;bottom:14px;padding:3px}.vxw-zoom span{min-width:44px;text-align:center;font-size:12px}'
      + '.vxb-pages{left:12px;top:12px;padding:3px}.vxb-pages>button{font-weight:600;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
      + '.vxb-pagelist{position:absolute;z-index:9;left:12px;top:54px;width:250px;padding:6px;border-radius:12px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);box-shadow:0 10px 30px rgba(0,0,0,.16)}'
      + '.vxb-pagelist .pg{display:flex;align-items:center;gap:2px;border-radius:8px}.vxb-pagelist .pg[aria-current="true"]{background:rgba(42,98,209,.1)}.vxb-pagelist button{height:30px;border:0;background:none;color:inherit;font:13px/1 -apple-system,sans-serif;cursor:pointer;border-radius:8px;padding:0 8px}.vxb-pagelist .pg .nm{flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vxb-pagelist button:hover{background:rgba(128,128,128,.14)}'
      + '.vxw-working{position:absolute;left:50%;bottom:64px;transform:translateX(-50%);z-index:6;pointer-events:none}'
      + '.vxw-edit{position:absolute;z-index:7;margin:0;border:2px solid #2a62d1;border-radius:4px;background:rgba(255,255,255,.96);color:#1f1f1f;resize:none;outline:none;box-sizing:border-box;padding:8px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.35;text-align:center}'
      + '.vxw-pin{position:absolute;z-index:5;width:26px;height:26px;margin:-26px 0 0 0;border-radius:13px 13px 13px 2px;border:2px solid #fff;background:#e0a43a;color:#fff;font:600 11px/22px sans-serif;text-align:center;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.2);padding:0}.vxw-pin.agent{background:#d97757}.vxw-pin.done{background:#8a8f98}'
      + '.vxw-card{position:absolute;z-index:8;width:280px;max-width:calc(100% - 24px);border:1px solid rgba(128,128,128,.25);border-radius:12px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);box-shadow:0 8px 28px rgba(0,0,0,.16);padding:10px 12px;font-size:13px;line-height:1.45;box-sizing:border-box;user-select:text;-webkit-user-select:text}'
      + '.vxw-card .q{font-size:11.5px;color:#8a8f98;margin-bottom:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.vxw-card textarea{width:100%;box-sizing:border-box;min-height:34px;resize:vertical;border:1px solid rgba(128,128,128,.3);border-radius:8px;background:transparent;color:inherit;font:inherit;padding:6px 8px;margin-top:6px}.vxw-card .row{display:flex;gap:6px;justify-content:flex-end;margin-top:6px;align-items:center}.vxw-card .row span{flex:1;font-size:11.5px;color:#8a8f98}.vxw-card .vxa-btn{height:26px;font-size:12px}'
      + '.vxw-list{position:absolute;right:12px;top:12px;z-index:9;width:300px;max-height:70%;overflow:auto;padding:8px;border-radius:14px;border:1px solid rgba(128,128,128,.3);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 12px 36px rgba(0,0,0,.18)}.vxw-list button.th{display:block;width:100%;text-align:left;padding:8px 10px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;cursor:pointer}.vxw-list button.th:hover{background:rgba(128,128,128,.12)}.vxw-list b{font-size:12.5px}.vxw-list span{display:block;font-size:12px;color:#8a8f98;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
      + '.vxb-menu{position:absolute;right:12px;top:6px;z-index:30;min-width:180px;padding:6px;border-radius:12px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);box-shadow:0 10px 30px rgba(0,0,0,.16)}.vxb-menu button{display:block;width:100%;text-align:left;height:32px;padding:0 10px;border:0;border-radius:8px;background:none;color:inherit;font:13px/1 -apple-system,sans-serif;cursor:pointer}.vxb-menu button:hover{background:rgba(128,128,128,.14)}'
      + '.vxb-claim{position:absolute;z-index:5;pointer-events:none;transform:translateY(-100%);margin-top:-6px;display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:999px;background:#d97757;color:#fff;font:600 12px/1 -apple-system,sans-serif;white-space:nowrap;box-shadow:0 2px 10px rgba(217,119,87,.35)}.vxb-claim i{width:7px;height:7px;border-radius:50%;background:#fff;animation:vxw-pulse 1.2s ease-in-out infinite}'
      + '@keyframes vxb-claim{0%,100%{stroke-opacity:.45}50%{stroke-opacity:1}}.vxb-claimrect{animation:vxb-claim 1.6s ease-in-out infinite}'
      + '.vxb-drop{position:absolute;inset:0;z-index:20;border:3px dashed #2a62d1;background:rgba(42,98,209,.06);pointer-events:none}'
      + '.vxw-thumb{width:100%;height:100%;display:block;background:#f7f6f2}'
      + '@media (max-width:640px){.vxb-tools{top:auto;bottom:62px;transform:none;max-height:calc(100% - 200px)}.vxb-pages>button{max-width:120px}}'
      + '@media (prefers-color-scheme:dark){.vxw-wrap{background:#f4f2ec}}';
    function ensureWbStyle() {
      ensureDocStyle();
      ensureWorkspaceStyle();
      if (document.getElementById('vxwb-style')) return;
      const style = document.createElement('style'); style.id = 'vxwb-style'; style.textContent = WB_CSS; document.head.appendChild(style);
    }
    const wbId = () => 'i' + Math.random().toString(16).slice(2, 12).padEnd(10, '0');
    const wbRound = (n) => Math.round(n * 10) / 10;
    const wbHex = /^#[0-9a-f]{6}$/i;
    const wbMix = (hex, to, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - t) + to * t).toString(16).padStart(2, '0')).join('');
    const wbLum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    // The same colours as the server's colorOf: a palette name or #rrggbb, with the ink for words on the fill.
    function wbColorOf(name) {
      if (typeof name === 'string' && wbHex.test(name)) { const hex = name.toLowerCase(); const dark = wbLum(hex) < 0.45; return {fill: hex, line: dark ? hex : wbMix(hex, 0, 0.35), text: dark ? hex : wbMix(hex, 0, 0.55), ink: dark ? '#ffffff' : '#1f1f1f'}; }
      return {...(WB_COLORS[name] || WB_COLORS.gray), ink: '#1f1f1f'};
    }
    const wbColor = (it) => wbColorOf(it.color);
    const wbHasText = (it) => !['pen', 'line', 'image', 'table', 'embed'].includes(it.kind);
    const wbFont = (it) => it.size || WB_FONT[it.kind] || 15;
    // Text sizes, as the server estimates them (kinds/whiteboard.js textLines).
    const wbStrip = (s) => String(s || '').replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1').replace(/\*\*\*([^*]+)\*\*\*/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1$2').replace(/`([^`]+)`/g, '$1');
    function wbLines(text, width, fs) {
      const per = Math.max(1, Math.floor(Math.max(20, width) / (fs * 0.55)));
      return String(text || '').split('\n').reduce((n, line) => {
        const plain = wbStrip(line);
        if (!plain) return n + 1;
        let lines = 1, at = 0;
        for (const word of plain.split(/\s+/)) {
          const len = word.length;
          if (at && at + 1 + len > per) { lines += 1 + Math.floor(Math.max(0, len - 1) / per); at = len % per || per; }
          else if (!at && len > per) { lines += Math.floor((len - 1) / per); at = len % per || per; }
          else at += (at ? 1 : 0) + len;
        }
        return n + lines;
      }, 0);
    }
    const wbRowHeights = (rows, cols, fs) => rows.map((r, ri) => Math.round(Math.max(...r.map((c, ci) => wbLines(c, (cols[ci] || 120) - 20, fs * (ri === 0 ? 1.05 : 1)))) * fs * 1.35 + 18));
    // A table with its box from its cells (as the server's cleanItem).
    const wbTableSized = (it) => ({...it, w: it.cols.reduce((a, b) => a + b, 0), h: wbRowHeights(it.rows, it.cols, it.size || WB_FONT.table).reduce((a, b) => a + b, 0)});
    // Inline marks (**bold**, *italic*, `code`, [label](https://...)) and list lines as elements.
    function wbInline(s, key) {
      const out = [];
      const re = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|\*\*\*([^*]+)\*\*\*|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|`([^`]+)`/g;
      let at = 0, m, n = 0;
      while ((m = re.exec(s))) {
        if (m.index > at) out.push(s.slice(at, m.index));
        const k = key + '-' + (n++);
        if (m[1]) out.push(h('a', {key: k, href: m[2], target: '_blank', rel: 'noopener noreferrer', style: {pointerEvents: 'auto'}, onPointerDown: (e) => e.stopPropagation()}, m[1]));
        else if (m[3]) out.push(h('b', {key: k}, h('i', null, m[3])));
        else if (m[4]) out.push(h('b', {key: k}, m[4]));
        else if (m[5]) out.push(h('i', {key: k}, m[5]));
        else out.push(h('code', {key: k}, m[6]));
        at = m.index + m[0].length;
      }
      if (at < s.length) out.push(s.slice(at));
      return out;
    }
    function wbMarks(text) {
      if (!/[*`\[]|^\s*(?:[-*]|\d+\.)\s/m.test(text)) return text;
      return String(text).split('\n').map((line, i) => {
        const li = /^(\s*)(?:[-*]\s+|(\d+)\.\s+)(.*)$/.exec(line);
        if (li) return h('div', {key: i, className: 'li'}, (li[2] ? li[2] + '. ' : '\u2022 '), wbInline(li[3], 'l' + i));
        return h('div', {key: i}, line ? wbInline(line, 'l' + i) : '\u00a0');
      });
    }

    // ---------------------------------------------------------------- geometry
    // The same geometry as the server's (kinds/whiteboard.js): shapes, text areas, arrow routes.
    function wbEdge(it, tx, ty) {
      const hw = Math.max(1, it.w / 2), hh = Math.max(1, it.h / 2), cx = it.x + hw, cy = it.y + hh, dx = tx - cx, dy = ty - cy;
      if (!dx && !dy) return {x: cx, y: cy};
      let t;
      if (it.kind === 'ellipse') t = 1 / Math.sqrt((dx / hw) ** 2 + (dy / hh) ** 2);
      else if (it.kind === 'diamond') t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
      else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
      t = Math.min(1, t);
      return {x: cx + dx * t, y: cy + dy * t};
    }
    const WB_DIR = {top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0]};
    const wbSide = (b, side) => (side === 'top' ? {x: b.x + b.w / 2, y: b.y} : side === 'bottom' ? {x: b.x + b.w / 2, y: b.y + b.h} : side === 'left' ? {x: b.x, y: b.y + b.h / 2} : {x: b.x + b.w, y: b.y + b.h / 2});
    function wbFacing(a, b) {
      const gx = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w)), gy = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
      const ca = {x: a.x + a.w / 2, y: a.y + a.h / 2}, cb = {x: b.x + b.w / 2, y: b.y + b.h / 2};
      if (gx >= gy) return cb.x >= ca.x ? ['right', 'left'] : ['left', 'right'];
      return cb.y >= ca.y ? ['bottom', 'top'] : ['top', 'bottom'];
    }
    const wbHoriz = (s) => s === 'left' || s === 'right';
    function wbSimplify(pts) {
      const out = [];
      for (const p of pts) {
        const q = [wbRound(p[0]), wbRound(p[1])];
        const last = out[out.length - 1];
        if (last && Math.abs(last[0] - q[0]) < 0.05 && Math.abs(last[1] - q[1]) < 0.05) continue;
        const prev = out[out.length - 2];
        if (prev && last && ((Math.abs(prev[0] - last[0]) < 0.05 && Math.abs(last[0] - q[0]) < 0.05) || (Math.abs(prev[1] - last[1]) < 0.05 && Math.abs(last[1] - q[1]) < 0.05))) out[out.length - 1] = q;
        else out.push(q);
      }
      return out;
    }
    function wbElbow(s, sd, e, ed) {
      const out = 24, [sx, sy] = WB_DIR[sd], [ex, ey] = WB_DIR[ed];
      if (wbHoriz(sd) && wbHoriz(ed)) {
        if (sd !== ed && (e.x - s.x) * sx > 0) { const mx = (s.x + e.x) / 2; return wbSimplify([[s.x, s.y], [mx, s.y], [mx, e.y], [e.x, e.y]]); }
        if (sd === ed) { const x = sx > 0 ? Math.max(s.x, e.x) + out : Math.min(s.x, e.x) - out; return wbSimplify([[s.x, s.y], [x, s.y], [x, e.y], [e.x, e.y]]); }
        const my = (s.y + e.y) / 2;
        return wbSimplify([[s.x, s.y], [s.x + sx * out, s.y], [s.x + sx * out, my], [e.x + ex * out, my], [e.x + ex * out, e.y], [e.x, e.y]]);
      }
      if (!wbHoriz(sd) && !wbHoriz(ed)) {
        if (sd !== ed && (e.y - s.y) * sy > 0) { const my = (s.y + e.y) / 2; return wbSimplify([[s.x, s.y], [s.x, my], [e.x, my], [e.x, e.y]]); }
        if (sd === ed) { const y = sy > 0 ? Math.max(s.y, e.y) + out : Math.min(s.y, e.y) - out; return wbSimplify([[s.x, s.y], [s.x, y], [e.x, y], [e.x, e.y]]); }
        const mx = (s.x + e.x) / 2;
        return wbSimplify([[s.x, s.y], [s.x, s.y + sy * out], [mx, s.y + sy * out], [mx, e.y + ey * out], [e.x, e.y + ey * out], [e.x, e.y]]);
      }
      if (wbHoriz(sd)) {
        if ((e.x - s.x) * sx > 0 && (s.y - e.y) * ey > 0) return wbSimplify([[s.x, s.y], [e.x, s.y], [e.x, e.y]]);
        const a = [s.x + sx * out, s.y], b = [e.x, e.y + ey * out];
        return wbSimplify([[s.x, s.y], a, [a[0], b[1]], b, [e.x, e.y]]);
      }
      if ((e.y - s.y) * sy > 0 && (s.x - e.x) * ex > 0) return wbSimplify([[s.x, s.y], [s.x, e.y], [e.x, e.y]]);
      const a = [s.x, s.y + sy * out], b = [e.x + ex * out, e.y];
      return wbSimplify([[s.x, s.y], a, [b[0], a[1]], b, [e.x, e.y]]);
    }
    function wbRoute(a, byId) {
      const A = typeof a.from === 'string' ? byId.get(a.from) : null, B = typeof a.to === 'string' ? byId.get(a.to) : null;
      const pa = A ? {x: A.x + A.w / 2, y: A.y + A.h / 2} : (a.from && typeof a.from === 'object' ? a.from : {x: 0, y: 0});
      const pb = B ? {x: B.x + B.w / 2, y: B.y + B.h / 2} : (a.to && typeof a.to === 'object' ? a.to : {x: 0, y: 0});
      const route = a.route || 'straight';
      const boxA = A || {x: pa.x, y: pa.y, w: 0, h: 0}, boxB = B || {x: pb.x, y: pb.y, w: 0, h: 0};
      const [fs, ts] = wbFacing(boxA, boxB);
      const sd = a.fromSide || fs, ed = a.toSide || ts;
      if (route === 'straight') {
        const tgt = a.toSide && B ? wbSide(B, ed) : pb;
        const s = A ? (a.fromSide ? wbSide(A, sd) : wbEdge(A, tgt.x, tgt.y)) : pa;
        const e = B ? (a.toSide ? wbSide(B, ed) : wbEdge(B, s.x, s.y)) : pb;
        return {pts: [[s.x, s.y], [e.x, e.y]]};
      }
      const s = A ? wbSide(A, sd) : pa, e = B ? wbSide(B, ed) : pb;
      if (route === 'curve') {
        const d = Math.max(40, Math.hypot(e.x - s.x, e.y - s.y) / 2.5);
        return {pts: [[s.x, s.y], [e.x, e.y]], curve: [[s.x + WB_DIR[sd][0] * d, s.y + WB_DIR[sd][1] * d], [e.x + WB_DIR[ed][0] * d, e.y + WB_DIR[ed][1] * d]]};
      }
      return {pts: wbElbow(s, sd, e, ed)};
    }
    const wbBez = (p0, c1, c2, p1, t) => { const u = 1 - t; return [u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p1[0], u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p1[1]]; };
    function wbMiddle(r) {
      if (r.curve) return wbBez(r.pts[0], r.curve[0], r.curve[1], r.pts[1], 0.5);
      const lens = r.pts.slice(1).map((p, i) => Math.hypot(p[0] - r.pts[i][0], p[1] - r.pts[i][1]));
      let half = lens.reduce((a, b) => a + b, 0) / 2;
      for (let i = 0; i < lens.length; i++) {
        if (half <= lens[i] || i === lens.length - 1) { const t = lens[i] ? half / lens[i] : 0; const a = r.pts[i], b = r.pts[i + 1]; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
        half -= lens[i];
      }
      return r.pts[0];
    }
    const wbPath = (r) => (r.curve ? 'M' + r.pts[0].join(',') + ' C' + r.curve[0].join(',') + ' ' + r.curve[1].join(',') + ' ' + r.pts[1].join(',') : 'M' + r.pts.map((p) => p.join(',')).join(' L'));
    function wbHeads(r, head) {
      const p = r.pts, out = [], hd = head || 'end';
      const before = r.curve ? r.curve[1] : p[p.length - 2], after = r.curve ? r.curve[0] : p[1];
      if (hd === 'end' || hd === 'both') out.push([p[p.length - 1][0], p[p.length - 1][1], before[0], before[1]]);
      if (hd === 'start' || hd === 'both') out.push([p[0][0], p[0][1], after[0], after[1]]);
      return out;
    }
    const wbHead = (x1, y1, x2, y2, s) => {
      const a = Math.atan2(y2 - y1, x2 - x1), l = 10 + s * 2;
      const p = (da) => (x2 - l * Math.cos(a + da)) + ',' + (y2 - l * Math.sin(a + da));
      return p(0.42) + ' ' + x2 + ',' + y2 + ' ' + p(-0.42);
    };
    function wbEnds(a, byId) { const r = wbRoute(a, byId); const s = r.pts[0], e = r.pts[r.pts.length - 1]; return {x1: s[0], y1: s[1], x2: e[0], y2: e[1]}; }
    function wbBox(it, byId) {
      if (it.kind !== 'arrow') return {x: it.x, y: it.y, w: it.w, h: it.h};
      const r = wbRoute(it, byId), pts = [...r.pts, ...(r.curve || [])];
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      return {x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys)};
    }
    function wbBounds(items, byId) {
      let b = null;
      for (const it of items) {
        const x = wbBox(it, byId);
        if (!b) { b = {...x}; continue; }
        const x2 = Math.max(b.x + b.w, x.x + x.w), y2 = Math.max(b.y + b.h, x.y + x.h);
        b.x = Math.min(b.x, x.x); b.y = Math.min(b.y, x.y); b.w = x2 - b.x; b.h = y2 - b.y;
      }
      return b;
    }
    const wbInside = (a, f) => a.x >= f.x && a.y >= f.y && a.x + a.w <= f.x + f.w && a.y + a.h <= f.y + f.h;
    const wbSorted = (items) => [...items].sort((a, b) => (a.kind === 'frame' ? 0 : 1) - (b.kind === 'frame' ? 0 : 1) || (a.z || 0) - (b.z || 0));
    // A shape's outline in its box: [[tag, attrs, role]] (as the server's shapeParts).
    function wbShape(shape, x, y, w, h) {
      const P = (pts) => pts.map(([a, b]) => (x + a) + ',' + (y + b)).join(' ');
      switch (shape) {
        case 'rounded': return [['rect', {x, y, width: w, height: h, rx: Math.min(20, w / 4, h / 4)}, 'body']];
        case 'pill': return [['rect', {x, y, width: w, height: h, rx: Math.min(w, h) / 2}, 'body']];
        case 'hexagon': { const i = Math.min(w / 4, h * 0.3); return [['polygon', {points: P([[i, 0], [w - i, 0], [w, h / 2], [w - i, h], [i, h], [0, h / 2]])}, 'body']]; }
        case 'parallelogram': { const s = Math.min(w * 0.25, h * 0.5); return [['polygon', {points: P([[s, 0], [w, 0], [w - s, h], [0, h]])}, 'body']]; }
        case 'triangle': return [['polygon', {points: P([[w / 2, 0], [w, h], [0, h]])}, 'body']];
        case 'cylinder': {
          const ry = Math.min(h * 0.15, w * 0.25, 18), rx = w / 2;
          return [['path', {d: 'M' + x + ',' + (y + ry) + ' A' + rx + ',' + ry + ' 0 0 1 ' + (x + w) + ',' + (y + ry) + ' V' + (y + h - ry) + ' A' + rx + ',' + ry + ' 0 0 1 ' + x + ',' + (y + h - ry) + ' Z'}, 'body'],
            ['path', {d: 'M' + x + ',' + (y + ry) + ' A' + rx + ',' + ry + ' 0 0 0 ' + (x + w) + ',' + (y + ry)}, 'line']];
        }
        case 'document': { const wv = Math.min(h * 0.12, 14); return [['path', {d: 'M' + x + ',' + y + ' H' + (x + w) + ' V' + (y + h - wv) + ' Q' + (x + w * 0.75) + ',' + (y + h - wv * 3) + ' ' + (x + w / 2) + ',' + (y + h - wv) + ' T' + x + ',' + (y + h - wv) + ' Z'}, 'body']]; }
        case 'cloud': {
          const sx = w / 100, sy = h / 60;
          const A = (rx, ry, px, py) => ' A' + rx * sx + ',' + ry * sy + ' 0 0 1 ' + (x + px * sx) + ',' + (y + py * sy);
          return [['path', {d: 'M' + (x + 22 * sx) + ',' + (y + 58 * sy) + A(14, 14, 14, 32) + A(18, 18, 40, 12) + A(22, 22, 76, 14) + A(16, 16, 90, 40) + A(13, 13, 80, 58) + ' Z'}, 'body']];
        }
        default: return [['rect', {x, y, width: w, height: h, rx: 4}, 'body']];
      }
    }
    function wbTextArea(it) {
      const {x, y, w} = it, hh = it.h;
      if (it.kind === 'diamond') return {x: x + w / 4, y: y + hh / 4, w: w / 2, h: hh / 2};
      if (it.kind === 'ellipse') return {x: x + w * 0.12, y: y + hh * 0.1, w: w * 0.76, h: hh * 0.8};
      switch (it.shape) {
        case 'hexagon': { const i = Math.min(w / 4, hh * 0.3); return {x: x + i * 0.6, y, w: w - i * 1.2, h: hh}; }
        case 'parallelogram': { const s = Math.min(w * 0.25, hh * 0.5); return {x: x + s * 0.7, y, w: w - s * 1.4, h: hh}; }
        case 'triangle': return {x: x + w * 0.22, y: y + hh * 0.4, w: w * 0.56, h: hh * 0.58};
        case 'cylinder': { const ry = Math.min(hh * 0.15, w * 0.25, 18); return {x, y: y + ry * 2, w, h: hh - ry * 2.5}; }
        case 'document': return {x, y, w, h: hh - Math.min(hh * 0.12, 14) * 1.5};
        case 'cloud': return {x: x + w * 0.16, y: y + hh * 0.22, w: w * 0.68, h: hh * 0.66};
        default: return {x, y, w, h: hh};
      }
    }
    // The cell of a table under a board point: {r, c, x, y, w, h}, or null.
    function wbCellAt(it, p) {
      const hs = wbRowHeights(it.rows, it.cols, it.size || WB_FONT.table);
      let y = it.y;
      for (let r = 0; r < hs.length; r++) {
        if (p.y >= y && p.y < y + hs[r]) {
          let x = it.x;
          for (let c = 0; c < it.cols.length; c++) { if (p.x >= x && p.x < x + it.cols[c]) return {r, c, x, y, w: it.cols[c], h: hs[r]}; x += it.cols[c]; }
        }
        y += hs[r];
      }
      return null;
    }
    function wbCellBox(it, r, c) {
      const hs = wbRowHeights(it.rows, it.cols, it.size || WB_FONT.table);
      return {x: it.x + it.cols.slice(0, c).reduce((a, b) => a + b, 0), y: it.y + hs.slice(0, r).reduce((a, b) => a + b, 0), w: it.cols[c], h: hs[r]};
    }

    // ------------------------------------------------------------------ embeds
    // An embed is a small page in a sandbox (scripts, no same origin, no network). Its script
    // keeps what people enter with vertexEmbed.save(object) (appifactEmbed too, for embeds written
    // for Claude's boards); the editor stores it as the item's state and sends other people's
    // saves back (onLoad).
    const WB_EMBED_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:";
    const WB_EMBED_RT = "(function(){var st=__STATE__;var ls=[];var copy=function(v){return v==null?null:JSON.parse(JSON.stringify(v));};var api={load:function(){return copy(st);},save:function(o){try{var t=JSON.stringify(o);if(!o||typeof o!=='object'||t.length>16000)return false;st=JSON.parse(t);parent.postMessage({vxEmbed:'save',state:st},'*');return true;}catch(e){return false;}},onLoad:function(f){if(typeof f==='function')ls.push(f);}};window.vertexEmbed=api;window.appifactEmbed=api;addEventListener('message',function(e){if(e.source!==parent)return;var d=e.data;if(d&&d.vxEmbed==='load'){st=d.state;for(var i=0;i<ls.length;i++){try{ls[i](copy(st));}catch(x){}}}});})();";
    function wbEmbedDoc(html, state) {
      const rt = WB_EMBED_RT.replace('__STATE__', JSON.stringify(state === undefined ? null : state).replace(/</g, '\\u003c'));
      const head = '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + WB_EMBED_CSP + '"><script>' + rt + '</script><style>html,body{margin:0;min-height:100%;font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1f1f1f;background:#fff}</style>';
      const src = String(html || '');
      if (/<head[^>]*>/i.test(src)) return src.replace(/<head[^>]*>/i, (m) => m + head);
      if (/<html[^>]*>/i.test(src)) return src.replace(/<html[^>]*>/i, (m) => m + '<head>' + head + '</head>');
      return '<!DOCTYPE html><html><head>' + head + '</head><body>' + src + '</body></html>';
    }
    const wbEmbedSaves = new Map(); // contentWindow -> (state) => void
    let wbEmbedListening = false;
    function WbEmbed({it, live, active, onSave}) {
      const ref = useRef(null);
      const sent = useRef(JSON.stringify(it.state ?? null));
      // The document is made from the html and the state when the embed is first drawn; later
      // states reach the page as onLoad.
      const doc = React.useMemo(() => wbEmbedDoc(it.html, it.state), [it.html]);
      useEffect(() => {
        if (!wbEmbedListening) {
          wbEmbedListening = true;
          window.addEventListener('message', (e) => { const fn = wbEmbedSaves.get(e.source); if (fn && e.data && e.data.vxEmbed === 'save') fn(e.data.state); });
        }
        const win = ref.current?.contentWindow;
        if (!win || !live) return undefined;
        wbEmbedSaves.set(win, (state) => { const text = JSON.stringify(state ?? null); if (text.length > 16000) return; sent.current = text; onSave?.(state); });
        return () => { wbEmbedSaves.delete(win); };
      });
      useEffect(() => {
        const text = JSON.stringify(it.state ?? null);
        if (text === sent.current) return;
        sent.current = text;
        try { ref.current?.contentWindow?.postMessage({vxEmbed: 'load', state: it.state ?? null}, '*'); } catch (e) { console.warn('[whiteboard] embed', e?.message); }
      }, [JSON.stringify(it.state ?? null)]);
      if (!live) return h('div', {style: {width: '100%', height: '100%', display: 'grid', placeItems: 'center', color: '#8a8f98', font: '13px -apple-system,sans-serif', background: '#fff'}}, 'A small working page');
      return h('iframe', {ref, title: it.text || 'Embed', sandbox: 'allow-scripts', srcDoc: doc, 'data-testid': 'whiteboard-embed-frame', style: {width: '100%', height: '100%', border: 0, display: 'block', background: '#fff', pointerEvents: active ? 'auto' : 'none'}});
    }

    // One item as SVG elements (the editor's board and its version previews). opts: {live, active, onEmbedSave}.
    function wbItem(it, byId, opts = {}) {
      const c = wbColor(it);
      const rot = it.rot ? 'rotate(' + it.rot + ' ' + (it.x + it.w / 2) + ' ' + (it.y + it.h / 2) + ')' : undefined;
      const fill = it.hollow ? 'none' : c.fill, ink = it.hollow ? '#1f1f1f' : c.ink;
      const fo = (box, cls, style) => it.text ? h('foreignObject', {x: box.x, y: box.y, width: Math.max(1, box.w), height: Math.max(1, box.h), style: {pointerEvents: 'none'}}, h('div', {className: 'vxw-fo' + (cls ? ' ' + cls : ''), style}, wbMarks(it.text))) : null;
      const align = (a) => ({textAlign: a, alignItems: 'stretch'});
      const votes = it.votes?.length ? h('g', {key: 'v', 'data-testid': 'whiteboard-votes'}, h('circle', {cx: it.x + it.w - 4, cy: it.y + 4, r: 12, fill: '#7a5af5', stroke: '#fff', strokeWidth: 2}), h('text', {x: it.x + it.w - 4, y: it.y + 8.5, fontSize: 12, fontWeight: 600, fill: '#fff', textAnchor: 'middle', style: {fontFamily: '-apple-system,sans-serif'}}, String(it.votes.length)), h('title', null, it.votes.join(', '))) : null;
      const lock = it.locked ? h('path', {key: 'l', d: 'M' + (it.x + 6) + ' ' + (it.y + 13) + 'h10v8h-10zM' + (it.x + 8) + ' ' + (it.y + 13) + 'v-3a3 3 0 0 1 6 0v3', fill: 'none', stroke: '#8a8f98', strokeWidth: 1.4}) : null;
      const g = (...children) => h('g', {key: it.id, 'data-wb': it.id, transform: rot}, ...children, votes, lock);
      const pts = (it.points || []).map(([x, y]) => (it.x + x) + ',' + (it.y + y)).join(' ');
      const body = (parts) => parts.map(([tag, a, role], i) => h(tag, {key: 'p' + i, ...a, fill: role === 'line' ? 'none' : fill, stroke: c.line, strokeWidth: it.stroke || 2}));
      switch (it.kind) {
        case 'sticky': return g(h('rect', {x: it.x + 2, y: it.y + 3, width: it.w, height: it.h, rx: 4, fill: '#000', fillOpacity: 0.08}), h('rect', {x: it.x, y: it.y, width: it.w, height: it.h, rx: 4, fill: c.fill}), fo(it, '', {fontSize: wbFont(it), color: c.ink, ...align(it.align || 'center')}));
        case 'rect': return g(...body(wbShape(it.shape, it.x, it.y, it.w, it.h)), fo(wbTextArea(it), '', {fontSize: wbFont(it), color: ink, ...align(it.align || 'center')}));
        case 'ellipse': return g(h('ellipse', {cx: it.x + it.w / 2, cy: it.y + it.h / 2, rx: it.w / 2, ry: it.h / 2, fill, stroke: c.line, strokeWidth: it.stroke || 2}), fo(wbTextArea(it), '', {fontSize: wbFont(it), color: ink, ...align(it.align || 'center')}));
        case 'diamond': return g(h('polygon', {points: [[it.w / 2, 0], [it.w, it.h / 2], [it.w / 2, it.h], [0, it.h / 2]].map(([x, y]) => (it.x + x) + ',' + (it.y + y)).join(' '), fill, stroke: c.line, strokeWidth: it.stroke || 2}), fo(wbTextArea(it), '', {fontSize: wbFont(it), color: ink, ...align(it.align || 'center')}));
        case 'text': return g(h('rect', {x: it.x, y: it.y, width: it.w, height: it.h, fill: '#fff', fillOpacity: 0.001}), it.text ? fo(it, 'left', {fontSize: wbFont(it), color: c.text, textAlign: it.align || 'left'}) : h('text', {x: it.x + 4, y: it.y + wbFont(it), fontSize: wbFont(it), fill: '#b4b4b4'}, 'Text'));
        case 'frame': return g(h('rect', {x: it.x, y: it.y, width: it.w, height: it.h, rx: 10, fill: '#fff', stroke: c.line, strokeOpacity: 0.55, strokeWidth: it.stroke || 2}),
          h('text', {x: it.x + 4, y: it.y - 10, fontSize: 15, fontWeight: 600, fill: c.text, style: {fontFamily: '-apple-system,sans-serif'}}, wbStrip(it.text) || 'Section'));
        case 'image': return g(it.src ? h('image', {x: it.x, y: it.y, width: it.w, height: it.h, href: it.src, preserveAspectRatio: 'xMidYMid meet'}, it.text ? h('title', null, it.text) : null) : h('rect', {x: it.x, y: it.y, width: it.w, height: it.h, fill: '#eceae4'}),
          h('rect', {x: it.x, y: it.y, width: it.w, height: it.h, fill: '#fff', fillOpacity: 0.001, stroke: String(it.src || '').startsWith('data:image/svg') ? 'none' : '#c9c6be'}));
        case 'line': case 'pen': return g(h('polyline', {points: pts, fill: 'none', stroke: 'transparent', strokeWidth: Math.max(14, (it.stroke || 2) + 10), strokeLinecap: 'round'}),
          h('polyline', {points: pts, fill: 'none', stroke: c.line, strokeWidth: it.stroke || 2, strokeLinecap: 'round', strokeLinejoin: 'round'}));
        case 'table': {
          const fs = it.size || WB_FONT.table, hs = wbRowHeights(it.rows, it.cols, fs);
          const cells = [];
          let y = it.y;
          it.rows.forEach((row, ri) => {
            let x = it.x;
            row.forEach((cell, ci) => {
              const w = it.cols[ci], f = it.fills?.[ri + ',' + ci];
              if (f || ri === 0) cells.push(h('rect', {key: 'f' + ri + '-' + ci, x: x + 0.5, y: y + 0.5, width: w - 1, height: hs[ri] - 1, fill: f ? wbColorOf(f).fill : '#f2f0ea'}));
              const num = ri > 0 && /^[-+$\u20ac\u00a3]?\s?\d[\d,.\s]*%?$/.test(cell.trim());
              if (cell) cells.push(h('foreignObject', {key: 't' + ri + '-' + ci, x, y, width: w, height: hs[ri], style: {pointerEvents: 'none'}}, h('div', {className: 'vxw-cell', style: {fontSize: fs, fontWeight: ri === 0 ? 600 : 400, textAlign: num ? 'right' : 'left', color: f ? wbColorOf(f).ink : '#1f1f1f'}}, wbMarks(cell))));
              x += w;
            });
            y += hs[ri];
            if (ri < it.rows.length - 1) cells.push(h('line', {key: 'r' + ri, x1: it.x, y1: y, x2: it.x + it.w, y2: y, stroke: '#e2dfd7'}));
          });
          let x = it.x;
          it.cols.slice(0, -1).forEach((w, ci) => { x += w; cells.push(h('line', {key: 'c' + ci, x1: x, y1: it.y, x2: x, y2: it.y + it.h, stroke: '#e2dfd7'})); });
          return g(h('rect', {x: it.x, y: it.y, width: it.w, height: it.h, rx: 6, fill: '#fff', stroke: '#d8d5cc'}), ...cells, h('rect', {x: it.x, y: it.y, width: it.w, height: it.h, rx: 6, fill: 'none', stroke: '#d8d5cc'}));
        }
        case 'embed': return g(h('rect', {x: it.x, y: it.y, width: it.w, height: it.h, rx: 8, fill: '#fff', stroke: '#c9c6be'}),
          h('rect', {x: it.x, y: it.y, width: it.w, height: 26, rx: 8, fill: '#f2f0ea', style: {cursor: 'move'}}),
          h('text', {x: it.x + 10, y: it.y + 17, fontSize: 12.5, fontWeight: 600, fill: '#4a4d52', style: {fontFamily: '-apple-system,sans-serif', pointerEvents: 'none'}}, (it.text || 'Embed').slice(0, 60)),
          h('foreignObject', {x: it.x + 1, y: it.y + 26, width: Math.max(1, it.w - 2), height: Math.max(1, it.h - 27)}, h(WbEmbed, {it, live: opts.live, active: opts.active === it.id, onSave: (state) => opts.onEmbedSave?.(it.id, state)})));
        case 'arrow': {
          const r = wbRoute(it, byId), s = it.stroke || 2, d = wbPath(r);
          const t = wbStrip(it.text).replace(/\s+/g, ' ').slice(0, 80), [mx, my] = wbMiddle(r), tw = t.length * 7 + 14;
          return g(h('path', {d, fill: 'none', stroke: 'transparent', strokeWidth: 14}),
            h('path', {d, fill: 'none', stroke: c.line, strokeWidth: s, strokeLinecap: 'round', strokeLinejoin: 'round', strokeDasharray: it.dash ? (s * 3) + ' ' + (s * 2.5) : undefined}),
            ...wbHeads(r, it.head).map((hd, i) => h('polyline', {key: 'h' + i, points: wbHead(hd[2], hd[3], hd[0], hd[1], s), fill: 'none', stroke: c.line, strokeWidth: s, strokeLinecap: 'round', strokeLinejoin: 'round'})),
            t ? h('rect', {x: mx - tw / 2, y: my - 11, width: tw, height: 22, rx: 5, fill: '#fff'}) : null,
            t ? h('text', {x: mx, y: my + 4.5, textAnchor: 'middle', fontSize: 13, fill: c.text, style: {fontFamily: '-apple-system,sans-serif'}}, t) : null);
        }
        default: return null;
      }
    }
    const wbSave = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
    // A picture file as a data: URL small enough for the board (at most 1600 px a side, under 2 MB).
    async function wbImageData(file) {
      const url = await new Promise((done, fail) => { const fr = new FileReader(); fr.onload = () => done(String(fr.result)); fr.onerror = () => fail(new Error('Could not read the image.')); fr.readAsDataURL(file); });
      const img = await new Promise((done, fail) => { const i = new Image(); i.onload = () => done(i); i.onerror = () => fail(new Error('This file is not an image the board can show.')); i.src = url; });
      let scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight, 1));
      for (let tries = 0; tries < 6; tries++) {
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(img.naturalWidth * scale)); cv.height = Math.max(1, Math.round(img.naturalHeight * scale));
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        let out = cv.toDataURL('image/webp', 0.86);
        if (!out.startsWith('data:image/webp')) out = cv.toDataURL('image/jpeg', 0.86);
        if (out.length <= 1_900_000) return {src: out, w: cv.width, h: cv.height};
        scale *= 0.7;
      }
      throw new Error('This image is too large for the board.');
    }

    function WhiteboardEditor({id, onClose, embedded = false}) {
      ensureWbStyle();
      const [state, setState] = useState(null); // {artifact, comments, stamp, sessionId, claim}
      const [error, setError] = useState('');
      const [editing, setEditing] = useState(true);
      const [saving, setSaving] = useState('');
      const [me, setMe] = useState('You');
      const [view, setViewState] = useState({x: 0, y: 0, k: 1});
      const [tool, setTool] = useState('select');
      const [shapeKind, setShapeKind] = useState('rect');
      const [fly, setFly] = useState(null); // an open toolbar flyout: 'shape' | 'image'
      const [sel, setSel] = useState([]);
      const [cellSel, setCellSel] = useState(null); // {id, r, c}: the table cell picked
      const [textEdit, setTextEdit] = useState(null); // {id, value, cell?: {r, c}}
      const [draft, setDraft] = useState(null); // a shape being drawn: {kind, ...}
      const [asking, setAsking] = useState(false); // the Ask bar is open
      const [waiting, setWaiting] = useState(null);
      const [sharing, setSharing] = useState(false);
      const [exporting, setExporting] = useState(false);
      const [history, setHistory] = useState(false);
      const [preview, setPreview] = useState(null); // {number, items, pages}
      const [thread, setThread] = useState(null); // an open comment id
      const [newComment, setNewComment] = useState(null); // {item} | {x, y}
      const [listOpen, setListOpen] = useState(false);
      const [pagesOpen, setPagesOpen] = useState(false);
      const [pageId, setPageId] = useState(null);
      const [panning, setPanning] = useState(false);
      const [dropping, setDropping] = useState(false);
      const boardRef = useRef(null);
      const viewRef = useRef(view);
      const wrapRef = useRef(null);
      const svgRef = useRef(null);
      const fileRef = useRef(null);
      const pending = useRef(new Map());
      const inflight = useRef(false);
      const timer = useRef(null);
      const stampRef = useRef(null);
      const gesture = useRef(null);
      const pointers = useRef(new Map());
      const spaceDown = useRef(false);
      const fitted = useRef(false);
      const moved = useRef(false); // the person moved the view: no refit on resize
      const snap = useRef(new Map()); // id -> JSON at the last step, for undo
      const undoStack = useRef([]);
      const redoStack = useRef([]);
      const stepTimer = useRef(null);
      const claimRef = useRef(null);
      const [, force] = useState(0);
      const rerender = () => force((n) => n + 1);
      const setView = (v) => { viewRef.current = v; setViewState(v); };
      const items = () => boardRef.current?.items ?? [];
      const canEdit = editing && !preview;
      const pagesList = () => { const p = (preview ? preview.pages : boardRef.current?.pages) || []; return p.length ? p : [{id: 'p1', name: 'Page 1'}]; };
      const firstPage = () => pagesList()[0].id;
      const pageRef = useRef(null);
      pageRef.current = pageId;
      const curPage = () => (pagesList().some((p) => p.id === pageRef.current) ? pageRef.current : firstPage());
      const onPage = (it) => (it.page || firstPage()) === curPage();
      const pageItems = () => items().filter(onPage);

      const remember = () => { snap.current = new Map(items().map((x) => [x.id, JSON.stringify(x)])); };
      const adopt = (d) => {
        stampRef.current = d.stamp;
        if (d.board) { boardRef.current = {items: structuredClone(d.board.items), pages: d.board.pages ? structuredClone(d.board.pages) : undefined}; remember(); }
        if ('claim' in d) claimRef.current = d.claim;
        setState((s) => ({...(s || {}), artifact: d.artifact ?? s?.artifact, comments: d.comments ?? s?.comments ?? [], stamp: d.stamp, sessionId: d.sessionId ?? s?.sessionId ?? null, claim: 'claim' in d ? d.claim : s?.claim ?? null}));
        const ids = new Set(items().map((x) => x.id));
        setSel((list) => list.filter((x) => ids.has(x)));
      };
      useEffect(() => { myName().then(setMe); }, []);
      useEffect(() => {
        let live = true;
        setState(null); setError(''); pending.current.clear(); fitted.current = false; moved.current = false; undoStack.current = []; redoStack.current = [];
        get('/whiteboard?id=' + encodeURIComponent(id)).then((d) => { if (live) adopt(d); }, (e) => { if (live) setError(e.message); });
        return () => { live = false; };
      }, [id]);
      useEffect(() => {
        let live = true, t = null;
        const tick = async () => {
          if (live && !document.hidden && !inflight.current && !pending.current.size && !gesture.current && stampRef.current) {
            try {
              const d = await get('/whiteboard?id=' + encodeURIComponent(id) + '&stamp=' + encodeURIComponent(stampRef.current));
              if (live && !d.same && !inflight.current && !pending.current.size && !gesture.current) adopt(d);
            } catch { /* next tick */ }
          }
          if (live) t = setTimeout(tick, claimRef.current ? 1000 : 2500);
        };
        t = setTimeout(tick, 2500);
        return () => { live = false; clearTimeout(t); };
      }, [id]);

      // ------------------------------------------------------------ saving, item by item
      const flush = async () => {
        clearTimeout(timer.current); timer.current = null;
        if (inflight.current || !pending.current.size) return;
        const ops = [...pending.current.values()];
        pending.current.clear();
        inflight.current = true; setSaving('Saving\u2026');
        try {
          const d = await post('/whiteboard/ops', {id, ops});
          stampRef.current = d.stamp;
          if (!pending.current.size && !gesture.current && !textEdit) adopt(d); else setState((s) => ({...s, artifact: d.artifact, stamp: d.stamp}));
          setSaving('Saved');
        } catch (e) { setSaving(''); setError(e.message); }
        inflight.current = false;
        if (pending.current.size) schedule();
      };
      const schedule = () => { clearTimeout(timer.current); timer.current = setTimeout(flush, 500); };
      // Every change the person makes is one step to undo, taken once the event is over.
      const step = () => {
        stepTimer.current = null;
        const now = new Map(items().map((x) => [x.id, x]));
        const entries = [];
        for (const [iid, it] of now) { const s = JSON.stringify(it); if (snap.current.get(iid) !== s) entries.push({id: iid, before: snap.current.has(iid) ? JSON.parse(snap.current.get(iid)) : null, after: structuredClone(it)}); }
        for (const [iid, s] of snap.current) if (!now.has(iid)) entries.push({id: iid, before: JSON.parse(s), after: null});
        remember();
        if (!entries.length) return;
        undoStack.current.push(entries); if (undoStack.current.length > 100) undoStack.current.shift();
        redoStack.current = [];
        rerender();
      };
      const queue = (op, {undoable = true} = {}) => {
        const key = op.op === 'delete' ? op.id : op.item.id;
        const prev = pending.current.get(key);
        pending.current.delete(key);
        if (op.op === 'set' && prev?.op === 'add') pending.current.set(key, {op: 'add', item: op.item});
        else if (!(op.op === 'delete' && prev?.op === 'add')) pending.current.set(key, op.op === 'set' ? {...op, full: true} : op);
        setSaving('Editing\u2026'); schedule();
        if (undoable) { if (!stepTimer.current) stepTimer.current = setTimeout(step, 0); }
        else { const it = op.op === 'delete' ? null : op.item; if (it) snap.current.set(it.id, JSON.stringify(it)); else snap.current.delete(key); }
      };
      const undoRedo = (back) => {
        if (stepTimer.current) { clearTimeout(stepTimer.current); step(); }
        const from = back ? undoStack.current : redoStack.current, to = back ? redoStack.current : undoStack.current;
        const entries = from.pop(); if (!entries) return;
        const list = items();
        for (const e of (back ? [...entries].reverse() : entries)) {
          const want = back ? e.before : e.after;
          const at = list.findIndex((x) => x.id === e.id);
          if (!want) { if (at >= 0) { list.splice(at, 1); queue({op: 'delete', id: e.id}, {undoable: false}); } continue; }
          if (at >= 0) { list[at] = structuredClone(want); queue({op: 'set', item: list[at]}, {undoable: false}); }
          else { list.push(structuredClone(want)); queue({op: 'add', item: list[list.length - 1]}, {undoable: false}); }
        }
        to.push(entries);
        remember();
        setSel((s) => s.filter((x) => list.some((it) => it.id === x)));
        rerender();
      };
      useEffect(() => () => { if (pending.current.size) { const ops = [...pending.current.values()]; pending.current.clear(); post('/whiteboard/ops', {id, ops}).catch(() => {}); } }, [id]);
      const setItem = (it, opts) => { const list = items(); const i = list.findIndex((x) => x.id === it.id); if (i < 0) return; list[i] = it; queue({op: 'set', item: it}, opts); rerender(); };
      const topZ = () => items().reduce((m, x) => Math.max(m, x.z || 0), 0);
      const lowZ = () => items().reduce((m, x) => Math.min(m, x.z || 0), 0);
      const addItem = (raw) => {
        const it = {id: wbId(), text: '', color: WB_DEFAULT[raw.kind], z: raw.kind === 'frame' ? lowZ() - 1 : topZ() + 1, ...raw};
        if (['rect', 'ellipse', 'diamond', 'arrow', 'line', 'pen', 'frame'].includes(it.kind) && !it.stroke) it.stroke = it.kind === 'pen' ? 3 : 2;
        if (it.kind === 'text' && !it.size) it.size = 20;
        if (curPage() !== firstPage()) it.page = curPage(); else delete it.page;
        items().push(it); queue({op: 'add', item: it}); rerender();
        return it;
      };
      const removeItems = (ids) => {
        const gone = new Set(ids.filter((x) => !items().find((it) => it.id === x)?.locked));
        for (const a of items()) if (a.kind === 'arrow' && (gone.has(a.from) || gone.has(a.to))) gone.add(a.id);
        boardRef.current.items = items().filter((x) => !gone.has(x.id));
        for (const g of gone) queue({op: 'delete', id: g});
        setSel(ids.filter((x) => !gone.has(x))); setCellSel(null); rerender();
      };

      // ---------------------------------------------------------------------- the view
      const sizeOf = () => { const r = wrapRef.current?.getBoundingClientRect(); return {w: r?.width || 800, h: r?.height || 600}; };
      const fit = (list = pageItems()) => {
        const byId = new Map(items().map((x) => [x.id, x]));
        const b = wbBounds(list, byId);
        const {w, h: hh} = sizeOf();
        if (!b) { setView({x: w / 2, y: hh / 2, k: 1}); return; }
        const k = Math.max(0.1, Math.min(1.5, (w - 140) / Math.max(1, b.w), (hh - 170) / Math.max(1, b.h + 40)));
        setView({x: w / 2 - (b.x + b.w / 2) * k, y: hh / 2 - (b.y + b.h / 2 - 20) * k, k});
      };
      React.useLayoutEffect(() => { if (state && boardRef.current && !fitted.current && wrapRef.current) { fitted.current = true; fit(); } });
      // The pane settles its size after the board is drawn: fit again until the person moves the view.
      useEffect(() => {
        const el = wrapRef.current; if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(() => { if (fitted.current && !moved.current) fit(); });
        ro.observe(el);
        return () => ro.disconnect();
      }, [Boolean(state)]);
      const zoomAt = (factor, sx, sy) => {
        moved.current = true;
        const v = viewRef.current;
        const k = Math.max(0.1, Math.min(4, v.k * factor));
        setView({x: sx - (sx - v.x) * (k / v.k), y: sy - (sy - v.y) * (k / v.k), k});
      };
      const zoomBy = (factor) => { const {w, h: hh} = sizeOf(); zoomAt(factor, w / 2, hh / 2); };
      const local = (e) => { const r = wrapRef.current.getBoundingClientRect(); return {x: e.clientX - r.left, y: e.clientY - r.top}; };
      const toBoard = (s) => { const v = viewRef.current; return {x: (s.x - v.x) / v.k, y: (s.y - v.y) / v.k}; };
      const toScreen = (p) => { const v = viewRef.current; return {x: p.x * v.k + v.x, y: p.y * v.k + v.y}; };
      useEffect(() => {
        const el = wrapRef.current; if (!el) return undefined;
        const onWheel = (e) => {
          if (e.target.closest?.('.vxw-card,.vxw-list,.vxb-panel,.vxb-fly,.vxb-pagelist,.vxb-menu,textarea')) return;
          e.preventDefault();
          const s = local(e);
          if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), s.x, s.y);
          else { moved.current = true; const v = viewRef.current; setView({...v, x: v.x - e.deltaX, y: v.y - e.deltaY}); }
        };
        el.addEventListener('wheel', onWheel, {passive: false});
        return () => el.removeEventListener('wheel', onWheel);
      });
      // What the person looks at, for the agent (read gives it): the page, the view, the selection.
      useEffect(() => {
        if (!state) return undefined;
        const t = setTimeout(() => {
          const {w, h: hh} = sizeOf(), v = viewRef.current;
          post('/whiteboard/presence', {id, page: curPage(), view: {x: Math.round(-v.x / v.k), y: Math.round(-v.y / v.k), w: Math.round(w / v.k), h: Math.round(hh / v.k)}, selected: sel}).catch(() => {});
        }, 1200);
        return () => clearTimeout(t);
      }, [Boolean(state), pageId, view, sel.join(',')]);

      // ---------------------------------------------------------------- hit testing
      const hitAt = (p, skip) => {
        const list = wbSorted(pageItems()).reverse();
        return list.find((it) => it.id !== skip && !['arrow', 'pen', 'line'].includes(it.kind) && p.x >= it.x && p.y >= it.y && p.x <= it.x + it.w && p.y <= it.y + it.h) || null;
      };

      // ------------------------------------------------------------------- pointers
      const onPointerDown = (e) => {
        if (e.target.closest('.vxw-pin,.vxw-card,.vxw-edit,.vxb-panel,.vxb-fly,.vxb-pagelist,.vxb-menu')) return;
        if (fly) setFly(null);
        if (pagesOpen) setPagesOpen(false);
        if (textEdit) commitText();
        const s = local(e);
        pointers.current.set(e.pointerId, s);
        try { wrapRef.current.setPointerCapture(e.pointerId); } catch { /* fine */ }
        if (pointers.current.size === 2) {
          // Two fingers: pinch to zoom, move to pan.
          const [a, b] = [...pointers.current.values()];
          gesture.current = {type: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), m: {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2}, v: viewRef.current};
          setDraft(null);
          return;
        }
        const p = toBoard(s);
        const hitEl = e.target.closest('[data-wb]');
        const hit = hitEl ? items().find((x) => x.id === hitEl.getAttribute('data-wb')) : null;
        const handle = e.target.closest('[data-handle]')?.getAttribute('data-handle');
        if (e.button === 1 || tool === 'hand' || spaceDown.current || (!canEdit && !hit)) { gesture.current = {type: 'pan', s, v: viewRef.current}; moved.current = true; setPanning(true); return; }
        if (!canEdit) { setSel(hit ? [hit.id] : []); return; }
        if (handle && sel.length === 1) {
          const it = items().find((x) => x.id === sel[0]);
          if (it && !it.locked) { gesture.current = {type: 'resize', corner: handle, orig: structuredClone(it), p}; return; }
        }
        if (tool === 'select') {
          if (hit) {
            let ids = sel;
            if (e.shiftKey) { ids = sel.includes(hit.id) ? sel.filter((x) => x !== hit.id) : [...sel, hit.id]; setSel(ids); return; }
            if (!sel.includes(hit.id)) { ids = [hit.id]; setSel(ids); }
            if (hit.kind === 'table') { const cell = wbCellAt(hit, p); setCellSel(cell ? {id: hit.id, r: cell.r, c: cell.c} : null); } else setCellSel(null);
            // A frame takes along what is in it; locked items stay.
            const moving = new Set(ids.filter((x) => !items().find((it) => it.id === x)?.locked));
            for (const fid of [...moving]) { const f = items().find((x) => x.id === fid); if (f?.kind === 'frame') for (const o of pageItems()) if (o.kind !== 'arrow' && o.id !== f.id && !o.locked && wbInside(o, f)) moving.add(o.id); }
            gesture.current = {type: 'move', p, moved: false, orig: new Map([...moving].map((mid) => [mid, structuredClone(items().find((x) => x.id === mid))]).filter(([, v]) => v))};
          } else {
            if (!e.shiftKey) { setSel([]); setCellSel(null); }
            gesture.current = {type: 'marquee', p, add: e.shiftKey ? sel : []};
            setDraft({kind: 'marquee', x0: p.x, y0: p.y, x1: p.x, y1: p.y});
          }
          return;
        }
        if (tool === 'comment') { setNewComment(hit && hit.kind !== 'arrow' ? {item: hit.id} : {x: Math.round(p.x), y: Math.round(p.y)}); setThread(null); setTool('select'); return; }
        if (tool === 'pen') { gesture.current = {type: 'pen', points: [[p.x, p.y]]}; setDraft({kind: 'pen', points: [[p.x, p.y]]}); return; }
        if (tool === 'arrow' || tool === 'line') {
          const from = tool === 'arrow' && hit && !['arrow', 'pen', 'line'].includes(hit.kind) ? hit.id : null;
          gesture.current = {type: 'connect', kind: tool, from, p};
          setDraft({kind: tool, from, x0: p.x, y0: p.y, x1: p.x, y1: p.y});
          return;
        }
        if (tool === 'table') {
          const it = addItem(wbTableSized({kind: 'table', x: wbRound(p.x - 180), y: wbRound(p.y - 50), rows: [['Column 1', 'Column 2', 'Column 3'], ['', '', ''], ['', '', '']], cols: [140, 140, 140]}));
          setSel([it.id]); setCellSel({id: it.id, r: 0, c: 0}); setTool('select');
          return;
        }
        gesture.current = {type: 'create', kind: tool === 'shape' ? shapeKind : tool, p};
        setDraft({kind: 'box', shape: tool === 'shape' ? shapeKind : tool, x0: p.x, y0: p.y, x1: p.x, y1: p.y});
      };
      const onPointerMove = (e) => {
        if (!pointers.current.has(e.pointerId)) return;
        const s = local(e);
        pointers.current.set(e.pointerId, s);
        const g = gesture.current; if (!g) return;
        if (g.type === 'pinch') {
          const [a, b] = [...pointers.current.values()]; if (!b) return;
          moved.current = true;
          const d = Math.hypot(a.x - b.x, a.y - b.y), m = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
          const k = Math.max(0.1, Math.min(4, g.v.k * d / Math.max(1, g.d)));
          setView({x: m.x - (g.m.x - g.v.x) * (k / g.v.k), y: m.y - (g.m.y - g.v.y) * (k / g.v.k), k});
          return;
        }
        if (g.type === 'pan') { setView({...g.v, x: g.v.x + s.x - g.s.x, y: g.v.y + s.y - g.s.y}); return; }
        const p = toBoard(s);
        if (g.type === 'move') {
          const dx = p.x - g.p.x, dy = p.y - g.p.y;
          if (!g.moved && Math.hypot(dx, dy) * viewRef.current.k < 3) return;
          g.moved = true;
          const list = items();
          for (const [mid, o] of g.orig) {
            const i = list.findIndex((x) => x.id === mid); if (i < 0) continue;
            if (o.kind === 'arrow') list[i] = {...o, from: typeof o.from === 'object' ? {x: wbRound(o.from.x + dx), y: wbRound(o.from.y + dy)} : o.from, to: typeof o.to === 'object' ? {x: wbRound(o.to.x + dx), y: wbRound(o.to.y + dy)} : o.to};
            else list[i] = {...o, x: wbRound(o.x + dx), y: wbRound(o.y + dy)};
          }
          rerender();
        } else if (g.type === 'resize') {
          const o = g.orig, c = g.corner;
          let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
          if (c.includes('w')) x1 = Math.min(p.x, x2 - 8); else x2 = Math.max(p.x, x1 + 8);
          if (c.includes('n')) y1 = Math.min(p.y, y2 - 8); else y2 = Math.max(p.y, y1 + 8);
          let it = {...o, x: wbRound(x1), y: wbRound(y1), w: wbRound(x2 - x1), h: wbRound(y2 - y1)};
          if (o.points) { const sx = it.w / Math.max(1, o.w), sy = o.h ? it.h / o.h : 1; it.points = o.points.map(([x, y]) => [wbRound(x * sx), wbRound(y * sy)]); }
          // A table: its columns take the new width; its height follows its cells.
          if (o.kind === 'table') { const sx = it.w / Math.max(1, o.w); it = wbTableSized({...it, cols: o.cols.map((w) => Math.max(40, Math.round(w * sx)))}); if (c.includes('n')) it.y = wbRound(o.y + o.h - it.h); }
          const list = items(); const i = list.findIndex((x) => x.id === o.id); if (i >= 0) list[i] = it;
          rerender();
        } else if (g.type === 'pen') {
          const last = g.points[g.points.length - 1];
          if (Math.hypot(p.x - last[0], p.y - last[1]) * viewRef.current.k < 2) return;
          g.points.push([p.x, p.y]); setDraft({kind: 'pen', points: g.points.slice()});
        } else if (g.type === 'connect' || g.type === 'create' || g.type === 'marquee') {
          setDraft((d) => (d ? {...d, x1: p.x, y1: p.y} : d));
        }
      };
      const onPointerUp = (e) => {
        if (!pointers.current.has(e.pointerId)) return;
        const s = local(e);
        pointers.current.delete(e.pointerId);
        const g = gesture.current;
        if (g?.type === 'pinch') { if (!pointers.current.size) gesture.current = null; return; }
        gesture.current = null; setPanning(false);
        if (!g) return;
        const p = toBoard(s);
        if (g.type === 'move' && g.moved) for (const mid of g.orig.keys()) { const it = items().find((x) => x.id === mid); if (it) queue({op: 'set', item: it}); }
        if (g.type === 'resize') { const it = items().find((x) => x.id === g.orig.id); if (it) queue({op: 'set', item: it}); }
        if (g.type === 'marquee') {
          setDraft(null);
          const x0 = Math.min(g.p.x, p.x), y0 = Math.min(g.p.y, p.y), x1 = Math.max(g.p.x, p.x), y1 = Math.max(g.p.y, p.y);
          if ((x1 - x0) * viewRef.current.k < 4 && (y1 - y0) * viewRef.current.k < 4) return;
          const byId = new Map(items().map((x) => [x.id, x]));
          const hits = pageItems().filter((it) => { const b = wbBox(it, byId); return b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0 && !(it.kind === 'frame' && !wbInside(b, {x: x0, y: y0, w: x1 - x0, h: y1 - y0})); }).map((x) => x.id);
          setSel([...new Set([...g.add, ...hits])]);
        }
        if (g.type === 'pen') {
          setDraft(null); setTool('pen');
          const pts = g.points; if (pts.length < 2) return;
          const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
          const x = Math.min(...xs), y = Math.min(...ys);
          addItem({kind: 'pen', x: wbRound(x), y: wbRound(y), w: wbRound(Math.max(1, Math.max(...xs) - x)), h: wbRound(Math.max(1, Math.max(...ys) - y)), points: pts.map(([a, b]) => [wbRound(a - x), wbRound(b - y)])});
        }
        if (g.type === 'connect') {
          setDraft(null);
          const far = Math.hypot(p.x - g.p.x, p.y - g.p.y) * viewRef.current.k > 8;
          if (g.kind === 'arrow') {
            const target = hitAt(p, g.from);
            const to = target ? target.id : {x: wbRound(p.x), y: wbRound(p.y)};
            if (!far && !(target && g.from)) return;
            const it = addItem({kind: 'arrow', from: g.from || {x: wbRound(g.p.x), y: wbRound(g.p.y)}, to, ...(g.from && target ? {route: 'elbow'} : {})});
            setSel([it.id]);
          } else if (far) {
            const x = Math.min(g.p.x, p.x), y = Math.min(g.p.y, p.y);
            const it = addItem({kind: 'line', x: wbRound(x), y: wbRound(y), w: wbRound(Math.max(1, Math.abs(p.x - g.p.x))), h: wbRound(Math.abs(p.y - g.p.y)), points: [[wbRound(g.p.x - x), wbRound(g.p.y - y)], [wbRound(p.x - x), wbRound(p.y - y)]]});
            setSel([it.id]);
          }
          setTool('select');
        }
        if (g.type === 'create') {
          setDraft(null);
          const kind = ['ellipse', 'diamond', 'sticky', 'text', 'frame'].includes(g.kind) ? g.kind : 'rect';
          const [dw, dh] = WB_SIZE[kind] || [200, 120];
          const big = Math.abs(p.x - g.p.x) * viewRef.current.k > 8 && Math.abs(p.y - g.p.y) * viewRef.current.k > 8;
          const box = big ? {x: Math.min(g.p.x, p.x), y: Math.min(g.p.y, p.y), w: Math.abs(p.x - g.p.x), h: Math.abs(p.y - g.p.y)} : {x: g.p.x - dw / 2, y: g.p.y - dh / 2, w: dw, h: dh};
          const it = addItem({kind, x: wbRound(box.x), y: wbRound(box.y), w: wbRound(box.w), h: wbRound(box.h), ...(kind === 'rect' && g.kind !== 'rect' ? {shape: g.kind} : {}), ...(kind === 'frame' ? {text: 'Section'} : {})});
          setSel([it.id]); setTool('select');
          if (kind === 'sticky' || kind === 'text') setTextEdit({id: it.id, value: ''});
        }
      };
      const onDoubleClick = (e) => {
        if (!canEdit || e.target.closest('.vxw-pin,.vxw-card,.vxw-edit,.vxb-panel,.vxb-fly,.vxb-pagelist,.vxb-menu')) return;
        // The canvas holds the pointer while pressed, so the double click's target is often the
        // canvas itself: find the item under the point on the board.
        const hitEl = e.target.closest('[data-wb]');
        const at = toBoard(local(e));
        let hit = hitEl ? items().find((x) => x.id === hitEl.getAttribute('data-wb')) : hitAt(at);
        if (hit?.kind === 'frame' && at.y > hit.y + 48) hit = null; // inside a section, away from its title
        if (hit?.kind === 'table') { const cell = wbCellAt(hit, toBoard(local(e))); if (cell) { setSel([hit.id]); setCellSel({id: hit.id, r: cell.r, c: cell.c}); setTextEdit({id: hit.id, cell: {r: cell.r, c: cell.c}, value: hit.rows[cell.r][cell.c]}); } return; }
        if (hit && wbHasText(hit)) { setSel([hit.id]); setTextEdit({id: hit.id, value: hit.text || ''}); return; }
        if (!hit && tool === 'select') {
          const p = toBoard(local(e));
          const it = addItem({kind: 'sticky', x: wbRound(p.x - 100), y: wbRound(p.y - 100), w: 200, h: 200});
          setSel([it.id]); setTextEdit({id: it.id, value: ''});
        }
      };
      const commitText = () => {
        const t = textEdit; if (!t) return;
        setTextEdit(null);
        const it = items().find((x) => x.id === t.id);
        if (!it) return;
        if (t.cell) {
          if (it.rows[t.cell.r]?.[t.cell.c] === t.value) return;
          const rows = it.rows.map((r) => [...r]); rows[t.cell.r][t.cell.c] = t.value;
          setItem(wbTableSized({...it, rows}));
          return;
        }
        if (it.text === t.value) return;
        let next = {...it, text: t.value};
        if (['text', 'sticky', 'rect', 'ellipse', 'diamond'].includes(it.kind)) {
          const a = wbTextArea({...it, h: 1000}), fs = wbFont(it), k = (a.h / 1000) || 1;
          const need = Math.ceil((wbLines(t.value, a.w - (it.kind === 'text' ? 8 : 24), fs) * fs * 1.35 + (it.kind === 'text' ? 8 : 22)) / k);
          next = {...next, h: Math.max(it.h, need)};
        }
        setItem(next);
      };

      // ---------------------------------------------------------------- pictures in
      const addImageFile = async (file, at) => {
        try {
          const img = await wbImageData(file);
          const k = Math.min(1, 480 / Math.max(img.w, img.h));
          const w = Math.round(img.w * k), hh = Math.round(img.h * k);
          const {w: vw, h: vh} = sizeOf();
          const c = at || toBoard({x: vw / 2, y: vh / 2});
          const it = addItem({kind: 'image', src: img.src, text: file.name ? file.name.replace(/\.[a-z0-9]+$/i, '') : '', x: wbRound(c.x - w / 2), y: wbRound(c.y - hh / 2), w, h: hh});
          setSel([it.id]);
        } catch (err) { setError(err.message); }
      };
      const addImageLink = () => {
        setFly(null); setTool('select');
        const url = window.prompt('Image link (https)', 'https://');
        if (!url || !/^https:\/\/\S+$/i.test(url.trim())) return;
        const [w, hh] = WB_SIZE.image;
        const {w: vw, h: vh} = sizeOf();
        const c = toBoard({x: vw / 2, y: vh / 2});
        const it = addItem({kind: 'image', src: url.trim(), x: wbRound(c.x - w / 2), y: wbRound(c.y - hh / 2), w, h: hh});
        setSel([it.id]);
      };
      const onDrop = (e) => {
        setDropping(false);
        const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith('image/'));
        if (!files.length || !canEdit) return;
        e.preventDefault();
        const p = toBoard(local(e));
        files.slice(0, 8).forEach((f, i) => addImageFile(f, {x: p.x + i * 40, y: p.y + i * 40}));
      };

      // ---------------------------------------------------------------- the keyboard
      const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') || e.target?.isContentEditable;
      useEffect(() => {
        const down = (e) => {
          if (typing(e) || !boardRef.current) return;
          if (e.key === ' ') { spaceDown.current = true; return; }
          if (!canEdit) return;
          const mod = e.metaKey || e.ctrlKey;
          if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); undoRedo(!e.shiftKey); return; }
          if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); undoRedo(false); return; }
          if ((e.key === 'Delete' || e.key === 'Backspace') && sel.length) { e.preventDefault(); removeItems(sel); return; }
          if (e.key === 'Escape') {
            // Something to put down first (a selection, a tool, a menu): Escape does that and the
            // editor stays open; with nothing, it reaches ArtifactShell, which closes the editor.
            if (!(sel.length || tool !== 'select' || draft || fly || pagesOpen || exporting || listOpen || thread || newComment)) return;
            e.stopPropagation();
            setSel([]); setCellSel(null); setTool('select'); setDraft(null); setFly(null); setPagesOpen(false); setExporting(false); setListOpen(false); setThread(null); setNewComment(null);
            return;
          }
          if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); setSel(pageItems().map((x) => x.id)); return; }
          if (mod && e.key.toLowerCase() === 'd' && sel.length) { e.preventDefault(); duplicate(); return; }
          if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomBy(1.2); return; }
          if (mod && e.key === '-') { e.preventDefault(); zoomBy(1 / 1.2); return; }
          if (mod && e.key === '0') { e.preventDefault(); moved.current = false; fit(); return; }
          if (e.key === 'Enter' && sel.length === 1) {
            const it = items().find((x) => x.id === sel[0]);
            if (it?.kind === 'table' && cellSel?.id === it.id) { e.preventDefault(); setTextEdit({id: it.id, cell: {r: cellSel.r, c: cellSel.c}, value: it.rows[cellSel.r][cellSel.c]}); }
            else if (it && wbHasText(it)) { e.preventDefault(); setTextEdit({id: it.id, value: it.text || ''}); }
            return;
          }
          if (!mod && !e.altKey && e.key.length === 1) {
            const k = e.key.toLowerCase();
            if (k === 'o' || k === 'd') { setShapeKind(k === 'o' ? 'ellipse' : 'diamond'); setTool('shape'); return; }
            const t = WB_TOOLS.find((x) => x[2] && x[2] === k);
            if (t) { if (t[0] === 'image') { fileRef.current?.click(); return; } if (t[0] === 'shape' && k === 'r') setShapeKind('rect'); setTool(t[0]); }
          }
        };
        const up = (e) => { if (e.key === ' ') spaceDown.current = false; };
        // Copy and paste: items as text (vx-board:...), pictures from the clipboard, or words as a note.
        const copy = (e) => {
          if (typing(e) || !sel.length || !boardRef.current) return;
          const ids = new Set(sel);
          const list = items().filter((x) => ids.has(x.id) || (x.kind === 'arrow' && ids.has(x.from) && ids.has(x.to)));
          e.clipboardData?.setData('text/plain', 'vx-board:' + JSON.stringify(list));
          e.preventDefault();
        };
        const paste = (e) => {
          if (typing(e) || !canEdit || !boardRef.current) return;
          const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
          if (files.length) { e.preventDefault(); files.slice(0, 8).forEach((f) => addImageFile(f)); return; }
          const text = e.clipboardData?.getData('text/plain') || '';
          if (!text.trim()) return;
          e.preventDefault();
          if (text.startsWith('vx-board:')) {
            let list = [];
            try { list = JSON.parse(text.slice(9)); } catch { return; }
            const map = new Map(), made = [];
            for (const it of list) if (it && it.kind !== 'arrow' && typeof it.id === 'string') { const c = addItem({...it, id: wbId(), x: (it.x || 0) + 32, y: (it.y || 0) + 32, z: undefined, page: undefined, votes: undefined, locked: undefined}); map.set(it.id, c.id); made.push(c.id); }
            for (const it of list) if (it?.kind === 'arrow') { const end = (v) => (typeof v === 'string' ? map.get(v) : v && {x: v.x + 32, y: v.y + 32}); const f = end(it.from), t2 = end(it.to); if (f && t2) made.push(addItem({...it, id: wbId(), from: f, to: t2, z: undefined, page: undefined}).id); }
            setSel(made);
            return;
          }
          const {w: vw, h: vh} = sizeOf(); const c = toBoard({x: vw / 2, y: vh / 2});
          const it = addItem({kind: 'sticky', x: wbRound(c.x - 100), y: wbRound(c.y - 100), w: 200, h: 200, text: text.slice(0, 4000)});
          setSel([it.id]);
        };
        window.addEventListener('keydown', down, true); window.addEventListener('keyup', up);
        document.addEventListener('copy', copy); document.addEventListener('paste', paste);
        return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up); document.removeEventListener('copy', copy); document.removeEventListener('paste', paste); };
      });

      // --------------------------------------------------------- selection actions
      const selected = () => sel.map((x) => items().find((it) => it.id === x)).filter(Boolean);
      const patchAll = (fn) => { for (const it of selected()) { const next = fn(it); if (next && next !== it) setItem(next); } };
      const recolor = (color) => {
        const one = selected()[0];
        // A table cell picked: the colour fills that cell (again: clears it).
        if (sel.length === 1 && one?.kind === 'table' && cellSel?.id === one.id) {
          const key = cellSel.r + ',' + cellSel.c, fills = {...(one.fills || {})};
          if (fills[key] === color) delete fills[key]; else fills[key] = color;
          setItem({...one, fills});
          return;
        }
        patchAll((it) => ({...it, color}));
      };
      const toFront = (front) => { let z = front ? topZ() : lowZ(); for (const it of selected()) { z = front ? z + 1 : z - 1; setItem({...it, z}); } };
      const duplicate = () => {
        const map = new Map();
        const made = [];
        for (const it of selected()) if (it.kind !== 'arrow') { const c = addItem({...structuredClone(it), id: wbId(), x: it.x + 24, y: it.y + 24, z: undefined, votes: undefined, locked: undefined}); map.set(it.id, c.id); made.push(c.id); }
        for (const it of selected()) if (it.kind === 'arrow') { const end = (v) => (typeof v === 'string' ? map.get(v) || v : {x: v.x + 24, y: v.y + 24}); const c = addItem({...structuredClone(it), id: wbId(), from: end(it.from), to: end(it.to), z: undefined}); made.push(c.id); }
        setSel(made);
      };
      const vote = () => {
        const list = selected().filter((it) => !['arrow', 'line', 'pen'].includes(it.kind));
        const all = list.every((it) => (it.votes || []).includes(me));
        for (const it of list) { const v = (it.votes || []).filter((x) => x !== me); setItem({...it, votes: all ? v : [...v, me]}); }
      };
      const tableEdit = (what) => {
        const it = selected()[0]; if (!it || it.kind !== 'table') return;
        const r = cellSel?.id === it.id ? cellSel.r : it.rows.length - 1, c = cellSel?.id === it.id ? cellSel.c : it.cols.length - 1;
        let rows = it.rows.map((x) => [...x]), cols = [...it.cols];
        const fills = {};
        const shift = (fr, fc) => { for (const [k, v] of Object.entries(it.fills || {})) { const [a, b] = k.split(',').map(Number); const nk = fr(a) + ',' + fc(b); if (!nk.includes('-1')) fills[nk] = v; } };
        if (what === 'row+') { rows.splice(r + 1, 0, Array(cols.length).fill('')); shift((a) => (a > r ? a + 1 : a), (b) => b); }
        else if (what === 'col+') { rows = rows.map((x) => { const y = [...x]; y.splice(c + 1, 0, ''); return y; }); cols.splice(c + 1, 0, 140); shift((a) => a, (b) => (b > c ? b + 1 : b)); }
        else if (what === 'row-' && rows.length > 1) { rows.splice(r, 1); shift((a) => (a === r ? -1 : a > r ? a - 1 : a), (b) => b); }
        else if (what === 'col-' && cols.length > 1) { rows = rows.map((x) => x.filter((_v, i) => i !== c)); cols.splice(c, 1); shift((a) => a, (b) => (b === c ? -1 : b > c ? b - 1 : b)); }
        else return;
        setItem(wbTableSized({...it, rows, cols, fills}));
        if (what === 'row-' || what === 'col-') setCellSel({id: it.id, r: Math.min(r, rows.length - 1), c: Math.min(c, cols.length - 1)});
      };

      // ------------------------------------------------------------------ pages
      const pagesAct = async (ops) => {
        try { await flush(); const d = await post('/whiteboard/ops', {id, ops}); adopt(d); } catch (e) { setError(e.message); }
      };
      const goPage = (pid) => { pageRef.current = pid; setPageId(pid); setSel([]); setCellSel(null); setPagesOpen(false); setTextEdit(null); moved.current = false; setTimeout(() => fit(items().filter((it) => (it.page || firstPage()) === pid)), 0); };
      const addPage = async () => {
        const list = pagesList();
        let n = list.length + 1; while (list.some((p) => p.id === 'p' + n)) n++;
        const name = window.prompt('New page name', 'Page ' + (list.length + 1));
        if (name === null) return;
        await pagesAct([{op: 'pages', pages: [...list, {id: 'p' + n, name: name.trim() || 'Page ' + (list.length + 1)}]}]);
        goPage('p' + n);
      };
      const renamePage = async (pid) => {
        const list = pagesList(), p = list.find((x) => x.id === pid);
        const name = window.prompt('Rename page', p?.name || '');
        if (!name || !name.trim()) return;
        await pagesAct([{op: 'pages', pages: list.map((x) => (x.id === pid ? {...x, name: name.trim()} : x))}]);
      };
      const deletePage = async (pid) => {
        const list = pagesList(); if (list.length < 2) return;
        const n = items().filter((it) => (it.page || firstPage()) === pid).length;
        if (!window.confirm('Delete the page "' + (list.find((x) => x.id === pid)?.name || pid) + '"' + (n ? ' and the ' + n + ' item' + (n === 1 ? '' : 's') + ' on it' : '') + '?')) return;
        await pagesAct([{op: 'deletePage', id: pid}]);
        if (curPage() === pid) goPage(list.find((x) => x.id !== pid).id);
      };

      // ------------------------------------------------------------------ export
      const exportAs = async (format) => {
        setExporting(false);
        try {
          await flush();
          const r = await fetch(API + '/whiteboard/export?id=' + encodeURIComponent(id) + '&page=' + encodeURIComponent(curPage()) + (preview ? '&version=' + preview.number : '') + '&download=0', {credentials: 'same-origin', cache: 'no-store'});
          if (!r.ok) throw new Error('The board could not be exported.');
          const svg = await r.text();
          const name = (state.artifact.title || 'Whiteboard').replace(/[\\/:*?"<>|]+/g, '-') + (pagesList().length > 1 ? ' - ' + (pagesList().find((p) => p.id === curPage())?.name || '') : '');
          if (format === 'svg') { wbSave(new Blob([svg], {type: 'image/svg+xml'}), name + '.svg'); return; }
          const url = URL.createObjectURL(new Blob([svg], {type: 'image/svg+xml'}));
          const img = await new Promise((done, fail) => { const i = new Image(); i.onload = () => done(i); i.onerror = () => fail(new Error('The board could not be drawn.')); i.src = url; });
          const scale = Math.max(0.25, Math.min(2, 8000 / Math.max(img.naturalWidth, img.naturalHeight, 1)));
          const cv = document.createElement('canvas');
          cv.width = Math.round(img.naturalWidth * scale); cv.height = Math.round(img.naturalHeight * scale);
          const cx = cv.getContext('2d'); cx.fillStyle = '#fbfaf7'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height);
          URL.revokeObjectURL(url);
          const blob = await new Promise((done) => cv.toBlob(done, 'image/png'));
          if (!blob) throw new Error('The PNG could not be made.');
          wbSave(blob, name + '.png');
        } catch (e) { setError(e.message); }
      };

      // ------------------------------------------------------------------ comments
      const commentAct = async (input) => {
        try {
          const d = await post('/whiteboard/comment', {id, name: me, page: curPage(), ...input});
          setState((s) => ({...s, comments: d.comments, stamp: d.stamp}));
          stampRef.current = null;
          if (d.asked) { setWaiting({at: Date.now(), commentId: input.comment || d.comments.at(-1)?.id}); setState((s) => ({...s, sessionId: d.sessionId})); }
          return d;
        } catch (e) { setError(e.message); return null; }
      };
      useEffect(() => {
        if (!waiting || !state?.comments) return;
        const c = state.comments.find((x) => x.id === waiting.commentId);
        const answered = c && c.messages.some((m) => m.author === 'agent' && Date.parse(m.at) >= waiting.at - 1000);
        if (answered || Date.now() - waiting.at > 10 * 60_000) setWaiting(null);
      }, [state?.comments, waiting]);
      useEffect(() => { if (!waiting || waiting.commentId) return undefined; const t = setTimeout(() => setWaiting(null), 90_000); return () => clearTimeout(t); }, [waiting]);
      // The Ask bar's send: the agent gets the selected items and the page as context. Errors show in the bar.
      const askAgent = async (text) => {
        await flush();
        const d = await post('/whiteboard/ask', {id, text, items: sel, page: curPage()});
        setWaiting({at: Date.now()}); setState((s) => ({...s, sessionId: d.sessionId}));
        stampRef.current = null;
      };
      // Where a thread sits: the top right corner of its item, or its point.
      const anchorPoint = (anchor, byId) => {
        const m = /^pt:(-?\d+),(-?\d+)$/.exec(anchor || '');
        if (m) return {x: Number(m[1]), y: Number(m[2])};
        const it = byId.get(anchor);
        if (!it) return null;
        const b = wbBox(it, byId);
        return {x: b.x + b.w, y: b.y};
      };
      const goTo = (pt) => { const {w, h: hh} = sizeOf(); const v = viewRef.current; moved.current = true; setView({...v, x: w / 2 - pt.x * v.k, y: hh / 2 - pt.y * v.k}); };

      // ----------------------------------------------------------- versions, restore
      const showVersion = async (number) => {
        if (!number || number === state.artifact.version) { setPreview(null); setHistory(false); return; }
        try { const r = await fetch(API + '/raw?id=' + encodeURIComponent(id) + '&version=' + number, {credentials: 'same-origin', cache: 'no-store'}); const v = JSON.parse(await r.text()); setPreview({number, items: Array.isArray(v?.items) ? v.items : [], pages: Array.isArray(v?.pages) ? v.pages : undefined}); setHistory(false); setSel([]); } catch (e) { setError(e.message); }
      };
      const restore = async () => {
        if (!preview) return;
        try { await flush(); await post('/whiteboard/restore', {id, version: preview.number}); setPreview(null); stampRef.current = null; adopt(await get('/whiteboard?id=' + encodeURIComponent(id))); } catch (e) { setError(e.message); }
      };

      if (error && !state) return h(ArtifactShell, {onClose, embedded, title: 'Whiteboard', type: 'whiteboard', label: 'Whiteboard'}, h('div', {className: 'vxa-note', role: 'alert'}, error));
      if (!state?.artifact || !boardRef.current) return h(ArtifactShell, {onClose, embedded, title: 'Whiteboard', type: 'whiteboard', label: 'Whiteboard'}, h('div', {className: 'vxa-note'}, 'Loading\u2026'));
      const a = state.artifact;
      const all = preview ? preview.items : items();
      const shown = all.filter(onPage);
      const byId = new Map(all.map((x) => [x.id, x]));
      const k = view.k;

      // Selection marks, handles and what is being drawn, on the board.
      const marks = [];
      if (!preview) for (const sid of sel) {
        const it = byId.get(sid); if (!it) continue;
        if (it.kind === 'arrow') { marks.push(h('path', {key: 'm' + sid, d: wbPath(wbRoute(it, byId)), fill: 'none', stroke: '#2a62d1', strokeOpacity: 0.35, strokeWidth: (it.stroke || 2) + 6 / k, pointerEvents: 'none'})); continue; }
        marks.push(h('rect', {key: 'm' + sid, x: it.x - 4 / k, y: it.y - 4 / k, width: it.w + 8 / k, height: it.h + 8 / k, fill: 'none', stroke: it.locked ? '#8a8f98' : '#2a62d1', strokeWidth: 1.5 / k, strokeDasharray: sel.length > 1 || it.locked ? 4 / k + ' ' + 3 / k : undefined, pointerEvents: 'none', transform: it.rot ? 'rotate(' + it.rot + ' ' + (it.x + it.w / 2) + ' ' + (it.y + it.h / 2) + ')' : undefined}));
        if (it.kind === 'table' && cellSel?.id === it.id && it.rows[cellSel.r]) { const cb = wbCellBox(it, cellSel.r, cellSel.c); marks.push(h('rect', {key: 'cell', x: cb.x + 1, y: cb.y + 1, width: cb.w - 2, height: cb.h - 2, fill: 'none', stroke: '#2a62d1', strokeWidth: 2 / k, pointerEvents: 'none', 'data-testid': 'whiteboard-cell-mark'})); }
        if (sel.length === 1 && canEdit && !it.rot && !it.locked) for (const c of ['nw', 'ne', 'sw', 'se']) {
          const hx = c.includes('w') ? it.x - 4 / k : it.x + it.w + 4 / k, hy = c.includes('n') ? it.y - 4 / k : it.y + it.h + 4 / k;
          marks.push(h('rect', {key: c, 'data-handle': c, x: hx - 5 / k, y: hy - 5 / k, width: 10 / k, height: 10 / k, fill: '#fff', stroke: '#2a62d1', strokeWidth: 1.5 / k, style: {cursor: c === 'nw' || c === 'se' ? 'nwse-resize' : 'nesw-resize'}}));
        }
      }
      let ghost = null;
      if (draft?.kind === 'marquee') ghost = h('rect', {x: Math.min(draft.x0, draft.x1), y: Math.min(draft.y0, draft.y1), width: Math.abs(draft.x1 - draft.x0), height: Math.abs(draft.y1 - draft.y0), fill: '#2a62d1', fillOpacity: 0.06, stroke: '#2a62d1', strokeWidth: 1 / k, pointerEvents: 'none'});
      else if (draft?.kind === 'box') {
        const bx = Math.min(draft.x0, draft.x1), by = Math.min(draft.y0, draft.y1), bw = Math.abs(draft.x1 - draft.x0), bh = Math.abs(draft.y1 - draft.y0);
        const st = {fill: 'none', stroke: '#2a62d1', strokeWidth: 1.5 / k, strokeDasharray: 4 / k + ' ' + 3 / k, pointerEvents: 'none'};
        ghost = draft.shape === 'ellipse' ? h('ellipse', {cx: bx + bw / 2, cy: by + bh / 2, rx: bw / 2, ry: bh / 2, ...st})
          : draft.shape === 'diamond' ? h('polygon', {points: [[bw / 2, 0], [bw, bh / 2], [bw / 2, bh], [0, bh / 2]].map(([x, y]) => (bx + x) + ',' + (by + y)).join(' '), ...st})
          : h('g', null, ...wbShape(WB_SHAPES.some((s) => s[0] === draft.shape) ? draft.shape : 'rect', bx, by, bw, bh).map(([tag, at], i) => h(tag, {key: i, ...at, ...st})));
      }
      else if (draft?.kind === 'pen') ghost = h('polyline', {points: draft.points.map((q) => q.join(',')).join(' '), fill: 'none', stroke: '#1f1f1f', strokeWidth: 3, strokeLinecap: 'round', strokeLinejoin: 'round', pointerEvents: 'none'});
      else if (draft?.kind === 'arrow' || draft?.kind === 'line') {
        const tgt = draft.kind === 'arrow' ? hitAt({x: draft.x1, y: draft.y1}, draft.from) : null;
        const fake = {kind: 'arrow', from: draft.from || {x: draft.x0, y: draft.y0}, to: tgt ? tgt.id : {x: draft.x1, y: draft.y1}, route: draft.from && tgt ? 'elbow' : 'straight'};
        const r = wbRoute(fake, byId);
        ghost = h('g', {pointerEvents: 'none'}, tgt ? h('rect', {x: tgt.x - 3 / k, y: tgt.y - 3 / k, width: tgt.w + 6 / k, height: tgt.h + 6 / k, fill: 'none', stroke: '#2a62d1', strokeWidth: 2 / k, rx: 6 / k}) : null,
          h('path', {d: wbPath(r), fill: 'none', stroke: '#2a62d1', strokeWidth: 2}), draft.kind === 'arrow' ? wbHeads(r, 'end').map((hd, i) => h('polyline', {key: i, points: wbHead(hd[2], hd[3], hd[0], hd[1], 2), fill: 'none', stroke: '#2a62d1', strokeWidth: 2})) : null);
      }
      // Where the agent is working: its claim, on this page.
      const claim = !preview && state.claim && (state.claim.page || firstPage()) === curPage() ? state.claim : null;
      let claimBox = null;
      if (claim) {
        const b = claim.box || wbBounds((claim.ids || []).map((x) => byId.get(x)).filter(Boolean), byId);
        if (b) claimBox = {x: b.x - 12, y: b.y - 12, w: b.w + 24, h: b.h + 24};
      }
      const claimRect = claimBox ? h('rect', {className: 'vxb-claimrect', x: claimBox.x, y: claimBox.y, width: claimBox.w, height: claimBox.h, rx: 14 / k, fill: 'rgba(217,119,87,.05)', stroke: '#d97757', strokeWidth: 2 / k, strokeDasharray: 8 / k + ' ' + 6 / k, pointerEvents: 'none', 'data-testid': 'whiteboard-claim'}) : null;
      const claimLabel = claimBox ? (() => { const sp = toScreen(claimBox); return h('div', {className: 'vxb-claim', style: {left: Math.max(8, sp.x), top: Math.max(30, sp.y)}}, h('i'), claim.text ? 'Vertex: ' + claim.text : 'Vertex is working here'); })() : null;

      // The text being written, over its item.
      let textBox = null;
      const editingItem = textEdit ? byId.get(textEdit.id) : null;
      if (editingItem) {
        const it = editingItem;
        let box = {x: it.x, y: it.y, w: it.w, h: it.h};
        if (it.kind === 'arrow') { const [mx, my] = wbMiddle(wbRoute(it, byId)); box = {x: mx - 90, y: my - 18, w: 180, h: 36}; }
        if (it.kind === 'frame') box = {x: it.x, y: it.y - 34, w: Math.min(it.w, 360), h: 30};
        if (textEdit.cell) box = wbCellBox(it, textEdit.cell.r, textEdit.cell.c);
        const sp = toScreen(box);
        const fs = (textEdit.cell ? it.size || WB_FONT.table : it.kind === 'arrow' ? 13 : wbFont(it)) * k;
        const left = textEdit.cell || it.kind === 'text' || it.kind === 'frame' || it.align === 'left';
        textBox = h('textarea', {className: 'vxw-edit', autoFocus: true, value: textEdit.value, 'aria-label': textEdit.cell ? 'Cell' : 'Text', 'data-testid': 'whiteboard-text',
          style: {left: sp.x, top: sp.y, width: Math.max(60, box.w * k), height: Math.max(28, box.h * k), fontSize: fs, textAlign: left ? 'left' : it.align || 'center', background: it.kind === 'sticky' ? wbColor(it).fill : undefined},
          onChange: (e) => setTextEdit({...textEdit, value: e.target.value}), onBlur: commitText,
          onKeyDown: (e) => {
            e.stopPropagation();
            // Escape ends the writing, not the editor around it (ArtifactShell listens on window).
            if (e.key === 'Escape') e.nativeEvent.stopPropagation();
            if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey || it.kind === 'frame' || it.kind === 'arrow'))) { e.preventDefault(); commitText(); return; }
            // In a table, Tab and Enter go on to the next cell.
            if (textEdit.cell && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey))) {
              e.preventDefault(); commitText();
              let {r, c} = textEdit.cell;
              if (e.key === 'Tab') { c += e.shiftKey ? -1 : 1; if (c >= it.cols.length) { c = 0; r += 1; } if (c < 0) { c = it.cols.length - 1; r -= 1; } } else r += 1;
              const fresh = items().find((x) => x.id === it.id);
              if (fresh && r >= 0 && r < fresh.rows.length) setTimeout(() => { setCellSel({id: it.id, r, c}); setTextEdit({id: it.id, cell: {r, c}, value: fresh.rows[r][c]}); }, 0);
            }
          }});
      }

      // Comment pins, and the open thread or the new comment.
      const comments = state.comments || [];
      const pins = [];
      let card = null;
      // A comment on a point shows on the first page (an anchor names no page).
      const onThisPage = (c) => { const it = byId.get(c.blockId); return it ? onPage(it) : curPage() === firstPage(); };
      if (!preview) for (const c of comments) {
        if (c.resolved && thread !== c.id) continue;
        if (!onThisPage(c)) continue;
        const pt = anchorPoint(c.blockId, byId); if (!pt) continue;
        const sp = toScreen(pt);
        const last = c.messages[c.messages.length - 1];
        pins.push(h('button', {key: c.id, type: 'button', className: 'vxw-pin' + (last?.author === 'agent' ? ' agent' : '') + (c.resolved ? ' done' : ''), style: {left: sp.x, top: sp.y}, title: last?.text || '', 'aria-label': 'Comment thread', 'data-testid': 'whiteboard-pin',
          onClick: () => { setThread(thread === c.id ? null : c.id); setNewComment(null); }}, String(c.messages.length)));
        if (thread === c.id) {
          card = h('div', {key: 'card', className: 'vxw-card', style: {left: Math.max(8, sp.x + 8), top: Math.max(8, sp.y - 8)}, 'data-testid': 'whiteboard-thread', onPointerDown: (e) => e.stopPropagation()},
            c.quote ? h('div', {className: 'q', title: c.quote}, 're: ' + c.quote) : null,
            c.messages.map((m) => h('div', {key: m.id, className: 'vxd-msg'},
              h('div', {className: 'who'}, h('i', {className: m.author === 'agent' ? 'agent' : ''}, m.author === 'agent' ? '\u2726' : initial(m.name)), m.name || (m.author === 'agent' ? 'Vertex' : 'You'), h('span', null, ago(m.at))),
              h('p', null, m.text))),
            waiting?.commentId === c.id ? h('div', {className: 'vxd-working'}, h('i'), 'Vertex is working on it\u2026') : null,
            c.resolved ? h('div', {className: 'row'}, h('span', null, 'Resolved'), h('button', {type: 'button', className: 'vxa-btn', onClick: () => commentAct({action: 'reopen', comment: c.id})}, 'Reopen'))
              : h(ReplyBox, {onSend: (text) => commentAct({action: 'reply', comment: c.id, text}), onResolve: async () => { await commentAct({action: 'resolve', comment: c.id}); setThread(null); }, onCancel: () => setThread(null),
                onDelete: async () => { if (window.confirm('Delete this comment thread?')) { await commentAct({action: 'delete', comment: c.id}); setThread(null); } }}));
        }
      }
      if (newComment && !preview) {
        const pt = newComment.item ? anchorPoint(newComment.item, byId) : newComment;
        const sp = pt ? toScreen(pt) : {x: 40, y: 40};
        card = h('div', {key: 'new', className: 'vxw-card', style: {left: Math.max(8, sp.x + 8), top: Math.max(8, sp.y - 8)}, 'data-testid': 'whiteboard-comment-draft', onPointerDown: (e) => e.stopPropagation()},
          newComment.item ? h('div', {className: 'q'}, 'On ' + (byId.get(newComment.item)?.text?.slice(0, 60) || 'this ' + (byId.get(newComment.item)?.kind || 'item'))) : h('div', {className: 'q'}, 'On this spot'),
          h(ReplyBox, {first: true, onCancel: () => setNewComment(null), onSend: async (text) => { const d = await commentAct({action: 'add', ...newComment, text}); if (d) { setNewComment(null); setThread(d.comments.at(-1)?.id ?? null); } }}));
      }

      const icon = (name, size = 18) => h('svg', {width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round'}, h('path', {d: WB_ICON[name] || WB_ICON.rect}));
      const shapeIcon = (s) => h('svg', {width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6}, ...(s === 'ellipse' ? [h('ellipse', {key: 0, cx: 12, cy: 12, rx: 9, ry: 6.5})] : s === 'diamond' ? [h('polygon', {key: 0, points: '12,3 21,12 12,21 3,12'})] : wbShape(s, 3, 5, 18, 14).map(([tag, at], i) => h(tag, {key: i, ...at}))));
      const stop = (e) => e.stopPropagation();
      const tools = canEdit ? h('div', {className: 'vxb-panel vxb-tools', role: 'toolbar', 'aria-label': 'Tools', 'aria-orientation': 'vertical', 'data-testid': 'whiteboard-tools', onPointerDown: stop},
        ...WB_TOOLS.map(([t, label]) => h('button', {key: t, type: 'button', title: label, 'aria-label': label, 'aria-pressed': tool === t, 'data-testid': 'whiteboard-tool-' + t,
          onClick: (e) => {
            if (t === 'shape') { setTool('shape'); setFly(fly === 'shape' ? null : {kind: 'shape', top: e.currentTarget.offsetTop}); return; }
            if (t === 'image') { setFly(fly?.kind === 'image' ? null : {kind: 'image', top: e.currentTarget.offsetTop}); return; }
            setFly(null); setTool(t);
          }}, t === 'shape' ? shapeIcon(shapeKind) : icon(t)))) : null;
      const flyout = fly && canEdit ? (() => {
        const bar = wrapRef.current?.querySelector('.vxb-tools');
        const top = (bar ? bar.offsetTop - bar.offsetHeight / 2 : 100) + (fly.top || 0) - 6;
        if (fly.kind === 'shape') return h('div', {className: 'vxb-fly', role: 'menu', 'aria-label': 'Shapes', 'data-testid': 'whiteboard-shapes', style: {top: Math.max(8, top - 60)}, onPointerDown: stop},
          WB_SHAPES.map(([s, label]) => h('button', {key: s, type: 'button', role: 'menuitem', 'aria-pressed': shapeKind === s, 'data-testid': 'whiteboard-shape-' + s, onClick: () => { setShapeKind(s); setTool('shape'); setFly(null); }}, shapeIcon(s), label)));
        return h('div', {className: 'vxb-fly one', role: 'menu', 'aria-label': 'Image', style: {top: Math.max(8, top)}, onPointerDown: stop},
          h('button', {type: 'button', role: 'menuitem', 'data-testid': 'whiteboard-upload', onClick: () => { setFly(null); fileRef.current?.click(); }}, icon('image'), 'Upload an image'),
          h('button', {type: 'button', role: 'menuitem', onClick: addImageLink}, icon('arrow'), 'From a link'));
      })() : null;
      const bottom = canEdit && !asking ? h('div', {className: 'vxb-panel vxb-bottom', onPointerDown: stop},
        h('button', {type: 'button', title: 'Undo (Cmd+Z)', 'aria-label': 'Undo', 'data-testid': 'whiteboard-undo', disabled: !undoStack.current.length, onClick: () => undoRedo(true)}, icon('undo')),
        h('button', {type: 'button', title: 'Redo (Shift+Cmd+Z)', 'aria-label': 'Redo', 'data-testid': 'whiteboard-redo', disabled: !redoStack.current.length, onClick: () => undoRedo(false)}, icon('redo')),
        h('span', {className: 'vxb-sep'}),
        h(AskButton, {onClick: () => setAsking((v) => !v)})) : null;
      const askBar = canEdit && asking ? h('div', {onPointerDown: stop, onDoubleClick: stop},
        h(AskBar, {id, onAsk: askAgent, onClose: () => setAsking(false), placeholder: sel.length ? 'Describe a change to the ' + sel.length + ' selected item' + (sel.length === 1 ? '' : 's') : 'Describe a change'})) : null;
      const working = canEdit && !asking ? h('div', {className: 'vxw-working', style: {bottom: 66}}, h(WorkingPill, {id})) : null;
      const list1 = selected();
      const one = list1.length === 1 ? list1[0] : null;
      const kinds = new Set(list1.map((x) => x.kind));
      const blocks = list1.filter((x) => ['rect', 'ellipse', 'diamond'].includes(x.kind));
      const texty = list1.filter((x) => ['sticky', 'rect', 'ellipse', 'diamond', 'text', 'table'].includes(x.kind));
      const arrows = list1.filter((x) => x.kind === 'arrow');
      const votable = list1.filter((x) => !['arrow', 'line', 'pen'].includes(x.kind));
      const allLocked = list1.length && list1.every((x) => x.locked);
      const sizeNow = texty.length ? wbFont(texty[0]) : 15;
      const cellPicked = one?.kind === 'table' && cellSel?.id === one.id;
      const colorNow = cellPicked ? one.fills?.[cellSel.r + ',' + cellSel.c] : null;
      const selBar = canEdit && sel.length && !asking ? h('div', {className: 'vxb-panel vxw-sel', role: 'toolbar', 'aria-label': 'Selection', 'data-testid': 'whiteboard-selection', onPointerDown: stop},
        Object.keys(WB_COLORS).map((c) => h('button', {key: c, type: 'button', className: 'sw', title: (cellPicked ? 'Cell ' : '') + c, 'aria-label': (cellPicked ? 'Cell colour ' : 'Colour ') + c, 'aria-pressed': cellPicked ? colorNow === c : list1.every((it) => it.color === c), style: {background: ['black', 'white'].includes(c) ? WB_COLORS[c].line : WB_COLORS[c].fill, borderColor: WB_COLORS[c].line}, onClick: () => recolor(c)})),
        h('input', {key: 'custom', type: 'color', title: 'Any colour', 'aria-label': 'Any colour', value: wbHex.test(colorNow || one?.color || '') ? (colorNow || one.color) : '#3b6fd8', onChange: (e) => recolor(e.target.value)}),
        h('span', {className: 'vxb-sep'}),
        blocks.length ? h('select', {key: 'shape', 'aria-label': 'Shape', title: 'Shape', value: blocks[0].kind === 'rect' ? blocks[0].shape || 'rect' : blocks[0].kind, onChange: (e) => { const s = e.target.value; patchAll((it) => (['rect', 'ellipse', 'diamond'].includes(it.kind) ? {...it, kind: ['ellipse', 'diamond'].includes(s) ? s : 'rect', shape: ['ellipse', 'diamond', 'rect'].includes(s) ? undefined : s} : it)); }},
          WB_SHAPES.map(([s, label]) => h('option', {key: s, value: s}, label))) : null,
        blocks.length ? h('button', {key: 'hollow', type: 'button', title: 'Outline only', 'aria-pressed': blocks.every((x) => x.hollow), onClick: () => { const on = !blocks.every((x) => x.hollow); patchAll((it) => (['rect', 'ellipse', 'diamond'].includes(it.kind) ? {...it, hollow: on || undefined} : it)); }}, 'Outline') : null,
        texty.length ? h('select', {key: 'size', 'aria-label': 'Text size', title: 'Text size', value: String(sizeNow), onChange: (e) => { const n = Number(e.target.value); patchAll((it) => (['sticky', 'rect', 'ellipse', 'diamond', 'text', 'table'].includes(it.kind) ? (it.kind === 'table' ? wbTableSized({...it, size: n}) : {...it, size: n}) : it)); }},
          [...new Set([12, 14, 15, 16, 20, 24, 32, 48, 64, 96, sizeNow])].sort((x, y) => x - y).map((n) => h('option', {key: n, value: String(n)}, n + ' px'))) : null,
        texty.some((x) => x.kind !== 'table') ? h('button', {key: 'align', type: 'button', title: 'Align', 'aria-label': 'Align', onClick: () => { const order = ['left', 'center', 'right']; const now = texty[0].align || (texty[0].kind === 'text' ? 'left' : 'center'); const next = order[(order.indexOf(now) + 1) % 3]; patchAll((it) => (['sticky', 'rect', 'ellipse', 'diamond', 'text'].includes(it.kind) ? {...it, align: next} : it)); }}, icon(texty[0].align || (texty[0].kind === 'text' ? 'left' : 'center'))) : null,
        arrows.length ? h('select', {key: 'route', 'aria-label': 'Route', title: 'Route', value: arrows[0].route || 'straight', onChange: (e) => patchAll((it) => (it.kind === 'arrow' ? {...it, route: e.target.value} : it))}, h('option', {value: 'straight'}, 'Straight'), h('option', {value: 'elbow'}, 'Elbow'), h('option', {value: 'curve'}, 'Curve')) : null,
        arrows.length ? h('select', {key: 'head', 'aria-label': 'Arrowheads', title: 'Arrowheads', value: arrows[0].head || 'end', onChange: (e) => patchAll((it) => (it.kind === 'arrow' ? {...it, head: e.target.value} : it))}, h('option', {value: 'end'}, 'Head: end'), h('option', {value: 'both'}, 'Both'), h('option', {value: 'start'}, 'Start'), h('option', {value: 'none'}, 'None')) : null,
        arrows.length ? h('button', {key: 'dash', type: 'button', title: 'Dashed', 'aria-pressed': arrows.every((x) => x.dash), onClick: () => { const on = !arrows.every((x) => x.dash); patchAll((it) => (it.kind === 'arrow' ? {...it, dash: on || undefined} : it)); }}, 'Dashed') : null,
        one?.kind === 'table' ? h(React.Fragment, {key: 'tbl'},
          h('button', {type: 'button', title: 'Add a row under the cell', 'data-testid': 'whiteboard-row-add', onClick: () => tableEdit('row+')}, '+ Row'),
          h('button', {type: 'button', title: 'Add a column after the cell', 'data-testid': 'whiteboard-col-add', onClick: () => tableEdit('col+')}, '+ Column'),
          h('button', {type: 'button', title: 'Delete the row', disabled: one.rows.length < 2, onClick: () => tableEdit('row-')}, '\u2212 Row'),
          h('button', {type: 'button', title: 'Delete the column', disabled: one.cols.length < 2, onClick: () => tableEdit('col-')}, '\u2212 Column')) : null,
        kinds.size ? h('span', {className: 'vxb-sep'}) : null,
        one && wbHasText(one) ? h('button', {type: 'button', title: 'Edit text', onClick: () => setTextEdit({id: one.id, value: one.text || ''})}, 'Text') : null,
        votable.length ? h('button', {type: 'button', title: 'Vote', 'aria-label': 'Vote', 'data-testid': 'whiteboard-vote', 'aria-pressed': votable.every((it) => (it.votes || []).includes(me)), onClick: vote}, icon('vote', 16), String(votable.reduce((n, it) => n + (it.votes?.length || 0), 0))) : null,
        h('button', {type: 'button', title: allLocked ? 'Unlock' : 'Lock (it cannot be moved or deleted)', 'aria-label': allLocked ? 'Unlock' : 'Lock', 'data-testid': 'whiteboard-lock', 'aria-pressed': Boolean(allLocked), onClick: () => patchAll((it) => ({...it, locked: allLocked ? undefined : true}))}, icon(allLocked ? 'lock' : 'unlock', 16)),
        h('button', {type: 'button', title: 'Bring to front', 'aria-label': 'Bring to front', onClick: () => toFront(true)}, icon('front', 16)),
        h('button', {type: 'button', title: 'Send to back', 'aria-label': 'Send to back', onClick: () => toFront(false)}, icon('back', 16)),
        h('button', {type: 'button', title: 'Duplicate (Cmd+D)', 'aria-label': 'Duplicate', onClick: duplicate}, icon('dup', 16)),
        one && one.kind !== 'arrow' ? h('button', {type: 'button', title: 'Comment', 'aria-label': 'Comment', onClick: () => { setNewComment({item: one.id}); setThread(null); }}, icon('comment', 16)) : null,
        h('button', {type: 'button', title: 'Ask the agent about this', 'aria-label': 'Ask the agent about this', onClick: () => setAsking(true)}, '\u2726'),
        h('button', {type: 'button', title: 'Delete', 'aria-label': 'Delete', disabled: Boolean(allLocked), style: {color: '#c0392b'}, onClick: () => removeItems(sel)}, icon('del', 16))) : null;
      const zoom = h('div', {className: 'vxb-panel vxw-zoom', onPointerDown: stop},
        h('button', {type: 'button', 'aria-label': 'Zoom out', title: 'Zoom out', onClick: () => zoomBy(1 / 1.25)}, '\u2212'),
        h('span', null, Math.round(k * 100) + '%'),
        h('button', {type: 'button', 'aria-label': 'Zoom in', title: 'Zoom in', onClick: () => zoomBy(1.25)}, '+'),
        h('button', {type: 'button', title: 'Fit the board', 'data-testid': 'whiteboard-fit', onClick: () => { moved.current = false; fit(shown); }}, 'Fit'));
      const pageNow = pagesList().find((p) => p.id === curPage());
      const pagesBtn = h('div', {className: 'vxb-panel vxb-pages', onPointerDown: stop},
        h('button', {type: 'button', 'aria-expanded': pagesOpen, 'aria-label': 'Pages', title: 'Pages', 'data-testid': 'whiteboard-pages', onClick: () => setPagesOpen((v) => !v)}, pageNow?.name || 'Page 1', ' \u25be'));
      const pageList = pagesOpen ? h('div', {className: 'vxb-pagelist', role: 'dialog', 'aria-label': 'Pages', onPointerDown: stop},
        pagesList().map((p) => h('div', {key: p.id, className: 'pg', 'aria-current': p.id === curPage()},
          h('button', {type: 'button', className: 'nm', 'data-testid': 'whiteboard-page', onClick: () => goPage(p.id), onDoubleClick: () => canEdit && renamePage(p.id)}, p.name, h('span', {style: {color: '#8a8f98', marginLeft: 6, fontSize: 12}}, String(all.filter((it) => (it.page || firstPage()) === p.id).length))),
          canEdit ? h('button', {type: 'button', title: 'Rename', 'aria-label': 'Rename ' + p.name, onClick: () => renamePage(p.id)}, '\u270e') : null,
          canEdit && pagesList().length > 1 ? h('button', {type: 'button', title: 'Delete page', 'aria-label': 'Delete ' + p.name, onClick: () => deletePage(p.id)}, '\u00d7') : null)),
        canEdit ? h('button', {type: 'button', 'data-testid': 'whiteboard-page-add', style: {width: '100%', textAlign: 'left', marginTop: 4}, onClick: addPage}, '+ New page') : null) : null;
      const open = comments.filter((c) => !c.resolved);
      const clist = listOpen ? h('div', {className: 'vxw-list', role: 'dialog', 'aria-label': 'Comments', onPointerDown: stop},
        comments.length ? comments.map((c) => h('button', {key: c.id, type: 'button', className: 'th', onClick: () => { const it = byId.get(c.blockId); if (it && !onPage(it)) goPage(it.page || firstPage()); const pt = anchorPoint(c.blockId, byId); if (pt) goTo(pt); setThread(c.id); setListOpen(false); }},
          h('b', null, (c.messages[0]?.name || 'You') + (c.resolved ? ' \u00b7 resolved' : '')), h('span', null, c.messages[c.messages.length - 1]?.text || ''))) : h('div', {className: 'vxa-note'}, 'No comments yet. Pick the comment tool and click an item or a spot.')) : null;
      const exportMenu = exporting ? h('div', {className: 'vxb-menu', role: 'menu', 'aria-label': 'Export', 'data-testid': 'whiteboard-export-menu', onPointerDown: stop},
        h('button', {type: 'button', role: 'menuitem', 'data-testid': 'whiteboard-export-png', onClick: () => exportAs('png')}, 'PNG image (this page)'),
        h('button', {type: 'button', role: 'menuitem', 'data-testid': 'whiteboard-export-svg', onClick: () => exportAs('svg')}, 'SVG image (this page)')) : null;

      const versionsLabel = (v) => (v.author === 'agent' ? 'Vertex' : v.author === 'person' ? 'You' : '') + (v.label ? (v.author ? ' \u00b7 ' : '') + v.label : '');
      const cursor = panning ? ' panning' : tool === 'hand' ? ' pan' : ['select', 'comment', 'image'].includes(tool) ? '' : ' draw';
      const itemOpts = {live: !preview, active: tool === 'select' && sel.length === 1 ? sel[0] : null, onEmbedSave: (iid, st) => { if (!canEdit) return; const it = items().find((x) => x.id === iid); if (it) setItem({...it, state: st}, {undoable: false}); }};
      return h(ArtifactShell, {onClose, embedded, title: a.title, type: 'whiteboard', label: 'Whiteboard', wide: true,
        meta: [preview ? 'Version ' + preview.number + ' of ' + a.version : null, pagesList().length > 1 ? pageNow?.name : null, a.projectName || null].filter(Boolean).join(' \u00b7 '),
        right: [
          h('span', {key: 'st', className: 'vxd-status vxa-wide', 'aria-live': 'polite'}, claim ? 'Vertex is drawing\u2026' : waiting && !waiting.commentId ? 'Vertex is drawing\u2026' : saving),
          state.sessionId && openChat ? h('button', {key: 'chat', type: 'button', className: 'vxa-btn vxa-wide', title: 'Open the chat that works on this whiteboard', onClick: () => openChat(state.sessionId)}, 'Chat') : null,
          h('button', {key: 'title', type: 'button', className: 'vxa-btn vxa-wide', title: 'Rename', onClick: async () => { const t = window.prompt('Rename whiteboard', a.title); if (t && t.trim() && t !== a.title) { try { const d = await post('/whiteboard/ops', {id, title: t.trim(), ops: []}); setState((s) => ({...s, artifact: d.artifact})); } catch (e) { setError(e.message); } } }}, 'Rename'),
          h('button', {key: 'com', type: 'button', className: 'vxa-btn', 'aria-expanded': listOpen, title: 'Comments', 'data-testid': 'whiteboard-comments', onClick: () => setListOpen((v) => !v)}, '\ud83d\udcac ' + open.length),
          h('button', {key: 'hist', type: 'button', className: 'vxa-btn', 'aria-expanded': history, title: 'Version history', 'data-testid': 'whiteboard-history', onClick: () => setHistory((v) => !v)}, '\u21ba ' + a.version),
          h('select', {key: 'mode', className: 'vxa-select', value: editing ? 'edit' : 'view', 'aria-label': 'Mode', onChange: (e) => { setEditing(e.target.value === 'edit'); setSel([]); }}, h('option', {value: 'edit'}, '\u270e Editing'), h('option', {value: 'view'}, 'Viewing')),
          h('button', {key: 'export', type: 'button', className: 'vxa-btn', 'aria-expanded': exporting, title: 'Export this page as a picture', 'data-testid': 'whiteboard-export', onClick: () => setExporting((v) => !v)}, 'Export'),
          h('button', {key: 'share', type: 'button', className: 'vxa-btn', 'aria-expanded': sharing, onClick: () => setSharing((v) => !v)}, 'Share'),
        ]},
        sharing ? h(SharePanel, {item: a, onClose: () => setSharing(false)}) : null,
        history ? h('div', {className: 'vxd-hist', role: 'dialog', 'aria-label': 'Version history'},
          [...a.versions].reverse().map((v) => h('button', {key: v.id, type: 'button', 'aria-current': (preview?.number ?? a.version) === v.number, onClick: () => showVersion(v.number)},
            h('b', null, 'Version ' + v.number + (v.number === a.version ? ' (current)' : '')), h('span', null, [ago(v.createdAt), versionsLabel(v)].filter(Boolean).join(' \u00b7 '))))) : null,
        preview ? h('div', {className: 'vxa-ask', style: {position: 'relative', top: 0, left: 0, right: 0, margin: '8px 12px'}},
          h('p', null, h('b', null, 'Version ' + preview.number), h('span', null, 'You are looking at an earlier version. Restoring it makes it the newest; nothing is lost.')),
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => setPreview(null)}, 'Back to current'),
          h('button', {type: 'button', className: 'vxa-btn primary', onClick: restore}, 'Restore')) : null,
        error ? h('div', {className: 'vxa-ask', role: 'alert', style: {position: 'relative', top: 0, left: 0, right: 0, margin: '8px 12px'}}, h('p', null, error), h('button', {type: 'button', className: 'vxa-btn', onClick: () => setError('')}, 'Dismiss')) : null,
        h('div', {className: 'vxw-wrap' + cursor, ref: wrapRef, 'data-testid': 'whiteboard-canvas', style: {backgroundImage: 'radial-gradient(#d6d3ca ' + Math.max(0.6, k) + 'px, transparent ' + Math.max(0.6, k) + 'px)', backgroundSize: 24 * k + 'px ' + 24 * k + 'px', backgroundPosition: view.x + 'px ' + view.y + 'px'},
          onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onDoubleClick,
          onDragOver: (e) => { if (canEdit && [...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); if (!dropping) setDropping(true); } }, onDragLeave: () => setDropping(false), onDrop},
          h('svg', {ref: svgRef, className: 'vxw-svg', xmlns: 'http://www.w3.org/2000/svg'},
            h('g', {transform: 'translate(' + view.x + ' ' + view.y + ') scale(' + k + ')'},
              wbSorted(shown).map((it) => wbItem(it, byId, itemOpts)), claimRect, marks, ghost)),
          !shown.length && !draft && !preview && !claim ? h(TipStage, {type: 'whiteboard'}) : null,
          h('input', {ref: fileRef, type: 'file', accept: 'image/*', hidden: true, 'data-testid': 'whiteboard-file', onChange: (e) => { const f = e.target.files?.[0]; e.target.value = ''; setTool('select'); if (f) addImageFile(f); }}),
          claimLabel, pins, card, textBox, selBar, working, askBar, tools, flyout, bottom, zoom, pagesBtn, pageList, clist, exportMenu, dropping ? h('div', {className: 'vxb-drop'}) : null));
    }

    // The card's picture: the board drawn small from its preview (kinds/whiteboard.js boardPreview).
    function WhiteboardThumb({item}) {
      const p = item?.preview;
      if (!p || (!p.s?.length && !p.p?.length && !p.a?.length)) return h('div', {className: 'vxa-thumb page', style: {background: '#f7f6f2'}}, item?.title || 'Whiteboard');
      const pad = 40;
      const fill = (c) => wbColorOf(c).fill, line = (c) => wbColorOf(c).line;
      return h('svg', {className: 'vxw-thumb', viewBox: (-pad) + ' ' + (-pad) + ' ' + (p.w + pad * 2) + ' ' + (p.h + pad * 2), preserveAspectRatio: 'xMidYMid meet', 'aria-hidden': 'true'},
        (p.s || []).map(([kd, x, y, w, hh, c, t], i) => {
          const shape = kd === 'e' ? h('ellipse', {cx: x + w / 2, cy: y + hh / 2, rx: w / 2, ry: hh / 2, fill: fill(c), stroke: line(c), strokeWidth: 3})
            : kd === 'd' ? h('polygon', {points: (x + w / 2) + ',' + y + ' ' + (x + w) + ',' + (y + hh / 2) + ' ' + (x + w / 2) + ',' + (y + hh) + ' ' + x + ',' + (y + hh / 2), fill: fill(c), stroke: line(c), strokeWidth: 3})
            : kd === 't' ? null
            : kd === 'b' || kd === 'm' ? h('rect', {x, y, width: w, height: hh, rx: 4, fill: '#fff', stroke: '#c9c6be', strokeWidth: 3})
            : h('rect', {x, y, width: w, height: hh, rx: kd === 'f' ? 10 : 4, fill: kd === 'f' ? '#fff' : kd === 'i' ? '#e3e1da' : fill(c), stroke: kd === 's' ? 'none' : line(c), strokeWidth: kd === 'f' ? 2 : 3, strokeOpacity: kd === 'f' ? 0.5 : 1});
          const fs = Math.max(10, Math.min(40, w / 8));
          const label = t && kd !== 'i' ? h('text', {x: kd === 't' || kd === 'f' || kd === 'b' ? x + 4 : x + w / 2, y: kd === 'f' ? y - 8 : kd === 'b' ? y + fs : y + hh / 2 + fs / 3, fontSize: fs, textAnchor: kd === 't' || kd === 'f' || kd === 'b' ? 'start' : 'middle', fill: '#333', style: {fontFamily: '-apple-system,sans-serif'}}, t.length > 18 ? t.slice(0, 17) + '\u2026' : t) : null;
          return h('g', {key: 's' + i}, shape, label);
        }),
        (p.p || []).map(([c, ...xy], i) => h('polyline', {key: 'p' + i, points: xy.reduce((acc, v, j) => acc + (j % 2 ? ',' : ' ') + v, '').trim(), fill: 'none', stroke: line(c), strokeWidth: 4, strokeLinecap: 'round', strokeLinejoin: 'round'})),
        (p.a || []).map((xy, i) => {
          const n = xy.length;
          return h('g', {key: 'a' + i}, h('polyline', {points: xy.reduce((acc, v, j) => acc + (j % 2 ? ',' : ' ') + v, '').trim(), fill: 'none', stroke: '#555', strokeWidth: 3}), n >= 4 ? h('polyline', {points: wbHead(xy[n - 4], xy[n - 3], xy[n - 2], xy[n - 1], 3), fill: 'none', stroke: '#555', strokeWidth: 3}) : null);
        }));
    }

    KINDS.whiteboard = {label: 'Whiteboard', order: 6, beta: true, Editor: ({id, onClose, embedded}) => h(WhiteboardEditor, {id, onClose, embedded}), Thumb: WhiteboardThumb};
    KIND_TOOLS.push(['whiteboard', 'whiteboard']);
