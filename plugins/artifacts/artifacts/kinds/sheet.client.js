    // kinds/sheet.client.js: the Sheets editor, as Claude's Sheets (Beta): the title, the formula
    // bar with the cell's address and raw input, the grid (column letters, row numbers, widths you
    // drag, charts on it), the floating toolbar at the bottom (bold, italic, underline, align,
    // colours, borders, chart, number formats, dropdown, person, date, checkbox, more, comment,
    // Ask), the import bar of an empty sheet (CSV, Excel, a Google Sheets link, or a file dropped
    // on the grid), the tab strip with +, comments on cells where an @mention calls the agent,
    // versions and Share. Values are computed on the server (kinds/sheet.js); edits are sent cell by
    // cell (/api/artifacts/sheet/ops) and the sheet is read again every 2.5 s.
    const SHEET_CSS = '.vxsh-wrap{flex:1;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);font:13px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}'
      + '.vxsh-tools{display:flex;align-items:center;gap:2px;padding:6px 10px;border-bottom:1px solid rgba(128,128,128,.2);overflow-x:auto;flex:none}.vxsh-tools button,.vxsh-tools select{height:28px;min-width:28px;padding:0 7px;border:0;border-radius:6px;background:transparent;color:inherit;font:13px/1 -apple-system,sans-serif;cursor:pointer;display:inline-flex;align-items:center;gap:4px;white-space:nowrap}.vxsh-tools select{border:1px solid rgba(128,128,128,.3)}'
      + '.vxsh-tools button:hover,.vxsh-tools button[aria-pressed="true"]{background:rgba(128,128,128,.14)}.vxsh-tools button:disabled{opacity:.4;cursor:default}.vxsh-sep{width:1px;height:18px;background:rgba(128,128,128,.25);margin:0 4px;flex:none}'
      + '.vxsh-title{height:28px;min-width:120px;max-width:260px;border:1px solid transparent;border-radius:6px;background:transparent;color:inherit;font:600 14px/1 -apple-system,sans-serif;padding:0 6px;margin-right:6px}.vxsh-title:hover,.vxsh-title:focus{border-color:rgba(128,128,128,.35);outline:none}'
      + '.vxsh-fbar{display:flex;align-items:center;gap:6px;padding:4px 10px;border-bottom:1px solid rgba(128,128,128,.2);flex:none}.vxsh-name{width:86px;height:26px;border:1px solid rgba(128,128,128,.3);border-radius:6px;background:transparent;color:inherit;font:12.5px ui-monospace,Menlo,monospace;padding:0 6px;text-align:center}.vxsh-fx{color:#8a8f98;font:italic 600 13px Georgia,serif;padding:0 2px}'
      + '.vxsh-formula{flex:1;min-width:0;height:26px;border:1px solid rgba(128,128,128,.3);border-radius:6px;background:transparent;color:inherit;font:12.5px ui-monospace,Menlo,monospace;padding:0 8px}.vxsh-formula:focus,.vxsh-name:focus{outline:2px solid #1e8449;outline-offset:-1px}'
      + '.vxsh-main{flex:1;min-height:0;display:flex}.vxsh-grid{flex:1;min-width:0;overflow:auto;position:relative;outline:none;user-select:none;-webkit-user-select:none}'
      + '.vxsh-t{border-collapse:separate;border-spacing:0;table-layout:fixed;font-variant-numeric:tabular-nums}.vxsh-t th,.vxsh-t td{height:23px;padding:0 6px;border-right:1px solid rgba(128,128,128,.2);border-bottom:1px solid rgba(128,128,128,.2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-sizing:border-box}'
      + '.vxsh-t thead th{position:sticky;top:0;z-index:3;background:var(--dsw-alias-card-fill,#f6f5f2);color:#6b6b6b;font-weight:500;font-size:12px;text-align:center;cursor:pointer}.vxsh-t thead th.on{background:#d9f2df;color:#1e5631}.vxsh-t tbody th{position:sticky;left:0;z-index:2;background:var(--dsw-alias-card-fill,#f6f5f2);color:#6b6b6b;font-weight:400;font-size:11.5px;text-align:center;cursor:pointer}.vxsh-t tbody th.on{background:#d9f2df;color:#1e5631}.vxsh-t thead th.vxsh-corner{left:0;z-index:4}'
      + '.vxsh-t td{position:relative;background:var(--dsw-alias-bg-base,#fff);cursor:cell}.vxsh-t td.n{text-align:right}.vxsh-t td.b{text-align:center}.vxsh-t td.e{color:#c0392b;text-align:center}.vxsh-t td.in{background-image:linear-gradient(rgba(30,132,73,.12),rgba(30,132,73,.12))}.vxsh-t td.act{outline:2px solid #1e8449;outline-offset:-2px;z-index:1}'
      + '.vxsh-t td.cm:after{content:"";position:absolute;top:0;right:0;border-style:solid;border-width:0 7px 7px 0;border-color:transparent #e0a43a transparent transparent}'
      + '.vxsh-in{position:absolute;inset:0;width:100%;height:100%;box-sizing:border-box;border:2px solid #1e8449;background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;padding:0 4px;outline:none;z-index:5}'
      + '.vxsh-rz{position:absolute;top:0;right:-3px;width:7px;height:100%;cursor:col-resize;z-index:4}.vxsh-more{margin:8px 0 24px 52px}'
      + '.vxsh-tabs{display:flex;align-items:center;gap:2px;padding:4px 8px;border-top:1px solid rgba(128,128,128,.2);background:var(--dsw-alias-card-fill,#f6f5f2);overflow-x:auto;flex:none;position:relative}.vxsh-tabs button{height:28px;padding:0 12px;border:0;border-radius:6px;background:transparent;color:inherit;font:13px -apple-system,sans-serif;cursor:pointer;white-space:nowrap}.vxsh-tabs button[aria-selected="true"]{background:var(--dsw-alias-bg-base,#fff);box-shadow:0 1px 3px rgba(0,0,0,.12);font-weight:600;color:#1e8449}.vxsh-tabs button:hover{background:rgba(128,128,128,.12)}'
      + '.vxsh-pop{position:absolute;z-index:30;padding:6px;border-radius:10px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 8px 26px rgba(0,0,0,.16);display:flex;flex-direction:column;min-width:150px}.vxsh-pop button{justify-content:flex-start;height:30px;width:100%;border:0;background:none;color:inherit;font:13px -apple-system,sans-serif;text-align:left;padding:0 8px;border-radius:6px;cursor:pointer}.vxsh-pop button:hover{background:rgba(128,128,128,.12)}'
      + '.vxsh-sw{display:grid;grid-template-columns:repeat(6,22px);gap:6px;padding:4px}.vxsh-sw button{min-width:22px;width:22px;height:22px;border-radius:50%;border:1px solid rgba(0,0,0,.12);padding:0}'
      + '.vxsh-side{width:280px;flex:none;border-left:1px solid rgba(128,128,128,.2);overflow:auto;padding:10px;box-sizing:border-box;display:flex;flex-direction:column;gap:10px}@media (max-width:860px){.vxsh-side{width:220px}}@media (max-width:640px){.vxsh-main{flex-direction:column}.vxsh-side{width:auto;max-height:40%;border-left:0;border-top:1px solid rgba(128,128,128,.2)}}'
      + '.vxsh-side h4{margin:0;font-size:13px;font-weight:600;display:flex;align-items:center;justify-content:space-between}.vxsh-side .vxd-card{position:static}.vxsh-cell{font:600 11.5px ui-monospace,Menlo,monospace;color:#1e8449;margin-bottom:4px}'
      + '.vxsh-stage{flex:1;min-width:0;min-height:0;position:relative;display:flex;flex-direction:column}.vxsh-stage .vxsh-grid{flex:1}.vxsh-more{padding-bottom:84px}'
      + '.vxsh-pill{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:15;display:flex;align-items:center;gap:1px;padding:4px 6px;border-radius:14px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 6px 22px rgba(0,0,0,.13);max-width:calc(100% - 24px);overflow-x:auto;box-sizing:border-box}'
      + '.vxsh-pill>button{height:32px;min-width:32px;padding:0 7px;border:0;border-radius:8px;background:transparent;color:inherit;font:13px/1 -apple-system,sans-serif;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:3px;white-space:nowrap;flex:none}.vxsh-pill>button:hover,.vxsh-pill>button[aria-pressed="true"]{background:rgba(128,128,128,.14)}.vxsh-pill>button:disabled{opacity:.4;cursor:default}.vxsh-pill .vxsh-sep{margin:0 3px}'
      + '.vxsh-imp{position:absolute;top:34px;left:50%;transform:translateX(-50%);z-index:12;width:max-content;display:flex;gap:6px;flex-wrap:wrap;justify-content:center;padding:6px;border-radius:12px;border:1px solid rgba(128,128,128,.25);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 4px 16px rgba(0,0,0,.08);max-width:calc(100% - 24px);box-sizing:border-box}'
      + '.vxsh-chart{position:absolute;z-index:3;background:#fff;border:1px solid rgba(128,128,128,.3);border-radius:8px;box-shadow:0 2px 10px rgba(0,0,0,.08);cursor:move;overflow:hidden}.vxsh-chart.on{outline:2px solid #1e8449}.vxsh-chart img{display:block;width:100%;height:100%;pointer-events:none}'
      + '.vxsh-chart .x{position:absolute;top:5px;right:5px;width:24px;height:24px;border-radius:6px;border:1px solid rgba(128,128,128,.3);background:#fff;color:#1f1f1f;cursor:pointer;opacity:0;display:grid;place-items:center}.vxsh-chart:hover .x,.vxsh-chart .x:focus{opacity:1}'
      + '.vxsh-cb{display:inline-block;width:14px;height:14px;border:1.5px solid #8a8f98;border-radius:3px;vertical-align:middle;box-sizing:border-box;cursor:pointer;position:relative}.vxsh-cb.on{background:#1e8449;border-color:#1e8449}.vxsh-cb.on:after{content:"";position:absolute;left:3.5px;top:.5px;width:3px;height:7px;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}'
      + '.vxsh-chip{display:inline-flex;align-items:center;gap:5px;height:18px;padding:0 8px 0 2px;border-radius:999px;background:rgba(42,98,209,.12);max-width:100%;overflow:hidden;vertical-align:middle}.vxsh-chip i{width:14px;height:14px;border-radius:50%;background:#2a62d1;color:#fff;font:600 9px/14px sans-serif;text-align:center;font-style:normal;flex:none}'
      + '.vxsh-dd{display:flex;align-items:center;justify-content:space-between;gap:4px}.vxsh-dd b{font-weight:inherit;padding:0 7px;border-radius:999px;background:rgba(42,98,209,.1);overflow:hidden;text-overflow:ellipsis}.vxsh-dd button{border:0;background:none;color:#8a8f98;cursor:pointer;padding:0 2px;font-size:10px;margin-left:auto}'
      + '.vxsh-drop{position:absolute;inset:0;z-index:25;border:2px dashed #1e8449;background:rgba(30,132,73,.06);display:grid;place-items:center;font-weight:600;color:#1e8449;pointer-events:none}'
      + '.vxsh-dlg{position:absolute;top:22%;left:50%;transform:translateX(-50%);z-index:30;width:min(420px,calc(100% - 32px));box-sizing:border-box;padding:16px;border-radius:14px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 12px 36px rgba(0,0,0,.18)}.vxsh-dlg h3{margin:0 0 6px;font-size:15px;font-weight:600}.vxsh-dlg p{margin:0 0 10px;font-size:12.5px;color:#6b6b6b}'
      + '.vxsh-dlg input,.vxsh-pop input{width:100%;box-sizing:border-box;height:32px;border:1px solid rgba(128,128,128,.35);border-radius:8px;background:transparent;color:inherit;font:inherit;padding:0 9px}.vxsh-dlg .row,.vxsh-pop .row{display:flex;justify-content:flex-end;gap:6px;margin-top:10px}.vxsh-pop .row button{width:auto}'
      + '.vxsh-t.nogrid td{border-color:transparent}.vxsh-t td.wr{white-space:normal;word-break:break-word;line-height:1.3;vertical-align:top;padding-top:3px}.vxsh-t td.fz{position:sticky;z-index:2}.vxsh-t tr.fzr td,.vxsh-t tr.fzr th{position:sticky;z-index:2}.vxsh-t tr.fzr td.fz{z-index:3}.vxsh-t tr.fzr th{z-index:3}'
      + '.vxsh-t .fzb{box-shadow:inset 0 -2px 0 rgba(128,128,128,.45)}.vxsh-t .fzrt{box-shadow:inset -2px 0 0 rgba(128,128,128,.45)}.vxsh-t td.lit{background-image:linear-gradient(rgba(42,98,209,.16),rgba(42,98,209,.16));box-shadow:inset 0 0 0 1px rgba(42,98,209,.55)}.vxsh-t td.ref{box-shadow:inset 0 0 0 2px var(--ref)}'
      + '.vxsh-t td.e{cursor:help}.vxsh-err{display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid rgba(128,128,128,.2);background:rgba(192,57,43,.07);font-size:12.5px;flex:none}.vxsh-err b{color:#c0392b;font:600 12px ui-monospace,Menlo,monospace}.vxsh-err span{flex:1;min-width:0}.vxsh-err button{flex:none}'
      + '.vxsh-hint{display:flex;flex-wrap:wrap;align-items:center;gap:4px;padding:4px 10px 5px 112px;border-bottom:1px solid rgba(128,128,128,.2);font-size:12px;color:#6b6b6b;flex:none}.vxsh-hint code{font:12px ui-monospace,Menlo,monospace;color:inherit}.vxsh-hint button{border:1px solid rgba(128,128,128,.3);background:transparent;color:inherit;border-radius:6px;font:11.5px ui-monospace,Menlo,monospace;padding:1px 6px;cursor:pointer}.vxsh-hint button:hover{background:rgba(128,128,128,.12)}'
      + '.vxsh-filt{display:flex;align-items:center;gap:8px;padding:5px 10px;border-bottom:1px solid rgba(128,128,128,.2);font-size:12.5px;background:rgba(42,98,209,.06);flex:none}'
      + '.vxsh-ex{display:flex;flex-direction:column;gap:8px;font-size:12.5px}.vxsh-ex .big{font:600 18px/1.2 -apple-system,sans-serif}.vxsh-ex code{font:12px/1.4 ui-monospace,Menlo,monospace;word-break:break-all;background:rgba(128,128,128,.1);border-radius:6px;padding:4px 6px;display:block}'
      + '.vxsh-ex .ref{display:flex;flex-direction:column;gap:2px;border:1px solid rgba(128,128,128,.25);border-left:4px solid var(--ref);border-radius:8px;padding:6px 8px;cursor:pointer;background:none;color:inherit;font:inherit;text-align:left}.vxsh-ex .ref:hover{background:rgba(128,128,128,.08)}.vxsh-ex .ref small{color:#6b6b6b}.vxsh-ex .fn{color:#6b6b6b}.vxsh-ex .fn b{color:inherit;font-family:ui-monospace,Menlo,monospace}'
      + '.vxsh-guide{position:absolute;right:14px;top:12px;z-index:20;width:min(320px,calc(100% - 28px));box-sizing:border-box;padding:12px 14px;border-radius:12px;border:1px solid rgba(42,98,209,.45);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 10px 30px rgba(0,0,0,.16);font-size:13px}.vxsh-guide .n{font-size:11.5px;color:#2a62d1;font-weight:600;margin-bottom:4px}.vxsh-guide p{margin:0 0 10px;line-height:1.4}.vxsh-guide .row{display:flex;gap:6px;justify-content:flex-end}'
      + '.vxsh-cf{position:absolute;top:10%;left:50%;transform:translateX(-50%);z-index:30;width:min(400px,calc(100% - 32px));max-height:80%;overflow:auto;box-sizing:border-box;padding:14px 16px;border-radius:14px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 12px 36px rgba(0,0,0,.18);font-size:13px;display:flex;flex-direction:column;gap:8px}.vxsh-cf h3{margin:0;font-size:15px}'
      + '.vxsh-cf label{display:flex;flex-direction:column;gap:3px;font-size:12px;color:#6b6b6b}.vxsh-cf input,.vxsh-cf select{height:30px;border:1px solid rgba(128,128,128,.35);border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary,#1f1f1f);font:13px -apple-system,sans-serif;padding:0 8px}.vxsh-cf .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.vxsh-cf .rule{display:flex;align-items:center;gap:8px;padding:6px 8px;border:1px solid rgba(128,128,128,.25);border-radius:8px}.vxsh-cf .rule i{width:16px;height:16px;border-radius:4px;flex:none;border:1px solid rgba(0,0,0,.1)}.vxsh-cf .rule span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
      + '.vxsh-pop .vxsh-check{display:flex;align-items:center;gap:8px;height:26px;padding:0 6px;font-size:12.5px;cursor:pointer;white-space:nowrap;border-radius:6px}.vxsh-pop .vxsh-check:hover{background:rgba(128,128,128,.1)}.vxsh-pop .vxsh-check input{width:14px;height:14px;margin:0;padding:0;flex:none;accent-color:#1e8449}.vxsh-pop .vxsh-list{max-height:220px;overflow:auto}'
      + '.vxsh-pop a.vxsh-dl{display:flex;align-items:center;height:30px;padding:0 8px;border-radius:6px;color:inherit;text-decoration:none;font:13px -apple-system,sans-serif;white-space:nowrap}.vxsh-pop a.vxsh-dl:hover{background:rgba(128,128,128,.12)}.vxsh-pop button:disabled{opacity:.45;cursor:default}.vxsh-pop button:disabled:hover{background:none}'
      + '@media (prefers-color-scheme:dark){.vxsh-t td.e,.vxsh-err b{color:#ff8a7a}.vxsh-chart{background:#fff}.vxsh-t thead th.on,.vxsh-t tbody th.on{background:#1f3b2a;color:#bfe8cb}}';
    const SHEET_SWATCHES = ['', '#1f1f1f', '#8a8f98', '#c0392b', '#d35400', '#b7950b', '#1e8449', '#2a62d1', '#7d3c98', '#c2417a', '#ffffff', '#000000'];
    const SHEET_FILLS = ['', '#fde2e1', '#fdebd3', '#fff3a3', '#d9f2df', '#d6eaff', '#e9e2ff', '#f2f1ee', '#d8d6cf', '#c0392b', '#1e8449', '#2a62d1'];
    const SHEET_NUMBERS = [['general', 'Automatic'], ['number', 'Number 1,000.12'], ['percent', 'Percent 10.12%'], ['currency', 'Currency $1,000.12'], ['date', 'Date 2026-12-31'], ['text', 'Text']];
    // Patterns offered under the presets (a custom number format, as Excel writes them).
    const SHEET_PATTERNS = [['#,##0', 'Whole number 1,235'], ['#,##0.0', 'One decimal 1,234.6'], ['0.0%', 'Percent 10.1%'], ['#,##0;(#,##0)', 'Accounting (1,235)'], ['#,##0.0,"K"', 'Thousands 1.2K'], ['#,##0.0,,"M"', 'Millions 1.2M'], ['#,##0.00 "\u20ac"', 'Euro 1,234.56 \u20ac'], ['d mmm yyyy', 'Date 31 Dec 2026'], ['mmm yyyy', 'Month Dec 2026'], ['yyyy-mm-dd hh:mm', 'Date and time']];
    const SHEET_RULES = [['gt', 'Greater than'], ['gte', 'Greater than or equal to'], ['lt', 'Less than'], ['lte', 'Less than or equal to'], ['eq', 'Equal to'], ['ne', 'Not equal to'], ['between', 'Between'], ['not_between', 'Not between'], ['contains', 'Text contains'], ['not_contains', 'Text does not contain'], ['empty', 'Is empty'], ['not_empty', 'Is not empty'], ['error', 'Shows an error'], ['top', 'Top values'], ['bottom', 'Bottom values'], ['duplicate', 'Duplicate values'], ['formula', 'Custom formula is'], ['scale', 'Colour scale']];
    const SHEET_LOOKS = [['#fde2e1', '#9b1c1c', 'Red'], ['#fff3a3', '#7a5c00', 'Yellow'], ['#d9f2df', '#1e5631', 'Green'], ['#d6eaff', '#1d4e89', 'Blue'], ['#e9e2ff', '#4b2a8a', 'Purple'], ['#f2f1ee', '#1f1f1f', 'Grey']];
    // A dropdown's options each get a pill colour, by their place in the list.
    const SHEET_PILLS = ['rgba(42,98,209,.14)', 'rgba(30,132,73,.16)', 'rgba(211,84,0,.16)', 'rgba(125,60,152,.15)', 'rgba(183,149,11,.2)', 'rgba(192,57,43,.14)', 'rgba(22,160,133,.16)', 'rgba(128,128,128,.18)'];
    const SHEET_REFS = ['#2a62d1', '#d35400', '#1e8449', '#7d3c98', '#c2417a', '#16a085', '#b7950b', '#c0392b'];
    const SHEET_BORDERS = [['all', 'All borders'], ['outer', 'Outer border'], ['bottom', 'Bottom border'], ['none', 'No borders']];
    const SHEET_CHARTS = [['bar', 'Column chart'], ['hbar', 'Bar chart'], ['stacked', 'Stacked columns'], ['line', 'Line chart'], ['area', 'Area chart'], ['scatter', 'Scatter chart'], ['pie', 'Pie chart'], ['donut', 'Donut chart']];
    const SHEET_MAX_IMPORT = 20 * 1024 * 1024;
    const sToday = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    // A filled cell with no text colour of its own: dark text on a light fill, white on a dark one,
    // whatever the theme's text colour (a light header fill in dark mode was unreadable).
    function inkOn(fill) {
      const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(fill ?? '').trim());
      if (!m) return undefined;
      const hex = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b > 140 ? '#1f1f1f' : '#ffffff';
    }
    const sIcon = (d, extra) => h('svg', {width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true'}, h('path', {d}), extra || null);
    const SIDE_CSS = {t: 'borderTop', r: 'borderRight', b: 'borderBottom', l: 'borderLeft'};
    // A file as base64 (the import route takes JSON).
    const sFileBase64 = (file) => new Promise((done, fail) => { const fr = new FileReader(); fr.onload = () => done(String(fr.result).split(',')[1] || ''); fr.onerror = () => fail(new Error('Could not read the file.')); fr.readAsDataURL(file); });
    const ROW_H = 23;
    const HEAD_W = 46;
    function ensureSheetStyle() {
      ensureDocStyle();
      if (document.getElementById('vxsh-style')) return;
      const style = document.createElement('style'); style.id = 'vxsh-style'; style.textContent = SHEET_CSS; document.head.appendChild(style);
    }
    const sColName = (i) => { let n = i + 1, s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
    const sColIndex = (name) => { const s = String(name || '').toUpperCase(); if (!/^[A-Z]{1,3}$/.test(s)) return -1; let n = 0; for (const ch of s) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
    const sAddr = (c, r) => sColName(c) + (r + 1);
    const sParse = (text) => { const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,6})$/.exec(String(text || '').trim()); return m ? {c: sColIndex(m[1]), r: Number(m[2]) - 1} : null; };
    const sBox = (sel) => ({c1: Math.min(sel.c, sel.c2), r1: Math.min(sel.r, sel.r2), c2: Math.max(sel.c, sel.c2), r2: Math.max(sel.r, sel.r2)});
    const sRangeText = (sel) => { const b = sBox(sel); return b.c1 === b.c2 && b.r1 === b.r2 ? sAddr(b.c1, b.r1) : sAddr(b.c1, b.r1) + ':' + sAddr(b.c2, b.r2); };
    // TSV as the clipboard carries it: quoted fields may hold tabs, newlines and doubled quotes.
    function parseTsv(text) {
      const rows = []; let row = [], cell = '', i = 0, quoted = false;
      const s = String(text || '').replace(/\r\n?/g, '\n');
      while (i < s.length) {
        const ch = s[i];
        if (quoted) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i += 2; continue; } quoted = false; i++; continue; } cell += ch; i++; continue; }
        if (ch === '"' && cell === '') { quoted = true; i++; continue; }
        if (ch === '\t') { row.push(cell); cell = ''; i++; continue; }
        if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; continue; }
        cell += ch; i++;
      }
      if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
      return rows;
    }
    const tsvCell = (v) => /[\t\n"]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;

    function SheetEditor({id, onClose, embedded = false}) {
      ensureSheetStyle();
      const [state, setState] = useState(null); // {artifact, sheet, computed, comments, stamp, sessionId}
      const [error, setError] = useState('');
      const [tabId, setTabId] = useState(null);
      const [sel, setSel] = useState({c: 0, r: 0, c2: 0, r2: 0});
      const [edit, setEdit] = useState(null); // {c, r, text, mode: enter|edit, bar, orig}
      const [saving, setSaving] = useState('');
      const [me, setMe] = useState('You');
      const [pop, setPop] = useState(null); // {kind, x, y}
      const [side, setSide] = useState(false);
      const [draft, setDraft] = useState(null); // {tab, cell, quote}
      const [active, setActive] = useState(null);
      const [showResolved, setShowResolved] = useState(false);
      const [asking, setAsking] = useState(false);
      const [gdlg, setGdlg] = useState(null); // {url}: the Google Sheets link dialog
      const [importing, setImporting] = useState('');
      const [dropping, setDropping] = useState(false);
      const [chartSel, setChartSel] = useState(null);
      const fileRef = useRef(null);
      const [waiting, setWaiting] = useState(null);
      const [sharing, setSharing] = useState(false);
      const [history, setHistory] = useState(false);
      const [preview, setPreview] = useState(null); // {number, sheet, computed}
      const [view, setView] = useState({top: 0, height: 600});
      const [title, setTitle] = useState(null);
      const [nameBox, setNameBox] = useState(null);
      const [filter, setFilter] = useState(null); // {tab, c, head, hide: [shown texts]}: this person's view only
      const [explain, setExplain] = useState(null); // {tid, cell, data, error}
      const [guideAt, setGuideAt] = useState(null); // {seq, i}: the walkthrough's stop on show
      const [fnList, setFnList] = useState(null);
      const [cfDlg, setCfDlg] = useState(null); // the conditional formatting dialog's form
      const layoutRef = useRef(null);
      const seenGuide = useRef(null);
      const pending = useRef([]);
      const inflight = useRef(false);
      const timer = useRef(null);
      const stampRef = useRef(null);
      const gridRef = useRef(null);
      const dragRef = useRef(null);
      const sheetRef = useRef(null);
      const [, force] = useState(0);
      const rerender = () => force((n) => n + 1);

      const adopt = (data) => {
        stampRef.current = data.stamp;
        sheetRef.current = structuredClone(data.sheet);
        setState((s) => ({...(s || {}), ...data}));
      };
      useEffect(() => { myName().then(setMe); }, []);
      useEffect(() => {
        let live = true;
        setState(null); setError(''); pending.current = [];
        get('/sheet?id=' + encodeURIComponent(id)).then((d) => { if (live) adopt(d); }, (e) => { if (live) setError(e.message); });
        return () => { live = false; };
      }, [id]);
      useEffect(() => {
        let live = true;
        const tick = async () => {
          if (!live || document.hidden || inflight.current || pending.current.length || !stampRef.current) return;
          try {
            const d = await get('/sheet?id=' + encodeURIComponent(id) + '&stamp=' + encodeURIComponent(stampRef.current));
            if (!live || d.same || inflight.current || pending.current.length) return;
            adopt(d);
          } catch { /* next tick */ }
        };
        const t = setInterval(tick, 2500);
        return () => { live = false; clearInterval(t); };
      }, [id]);

      // ------------------------------------------------------------ saving, cell by cell
      const flush = async () => {
        clearTimeout(timer.current); timer.current = null;
        if (inflight.current || !pending.current.length) return;
        const ops = pending.current; pending.current = [];
        inflight.current = true; setSaving('Saving\u2026');
        try {
          const d = await post('/sheet/ops', {id, ops});
          stampRef.current = d.stamp;
          if (!pending.current.length) { sheetRef.current = structuredClone(d.sheet); setState((s) => ({...s, artifact: d.artifact, sheet: d.sheet, computed: d.computed, stamp: d.stamp})); }
          else setState((s) => ({...s, artifact: d.artifact, stamp: d.stamp}));
          setSaving('Saved');
        } catch (e) { setSaving(''); setError(e.message); stampRef.current = null; }
        inflight.current = false;
        if (pending.current.length) schedule();
      };
      const schedule = (ms = 500) => { clearTimeout(timer.current); timer.current = setTimeout(flush, ms); };
      const queue = (op, now = false) => {
        if (op.op === 'set' && op.cell) pending.current = pending.current.filter((o) => !(o.op === 'set' && o.tab === op.tab && o.cell === op.cell));
        pending.current.push(op); setSaving('Editing\u2026'); schedule(now ? 0 : 500);
      };
      useEffect(() => () => { if (pending.current.length) { post('/sheet/ops', {id, ops: pending.current}).catch(() => {}); pending.current = []; } }, [id]);
      useEffect(() => {
        const away = () => { if (pending.current.length) void flush(); };
        window.addEventListener('beforeunload', away); document.addEventListener('visibilitychange', away);
        return () => { window.removeEventListener('beforeunload', away); document.removeEventListener('visibilitychange', away); };
      }, [id]);

      const sheet = preview ? preview.sheet : sheetRef.current;
      const computed = preview ? preview.computed : state?.computed;
      const tab = sheet ? (sheet.tabs.find((t) => t.id === tabId) || sheet.tabs[0]) : null;
      const canEdit = !preview && Boolean(state);
      const cellOf = (c, r) => tab?.cells[sAddr(c, r)] || null;
      const rawOf = (c, r) => cellOf(c, r)?.v || '';

      // Local changes show at once; the server's computed values follow.
      const localSet = (cells) => {
        const t = sheetRef.current?.tabs.find((x) => x.id === tab.id); if (!t) return;
        const comp = {...(state.computed?.[t.id] || {})};
        for (const [key, v] of Object.entries(cells)) {
          const p = sParse(key); if (!p) continue;
          const cur = {...(t.cells[key] || {})};
          if (v) cur.v = v; else delete cur.v;
          if (Object.keys(cur).length) t.cells[key] = cur; else delete t.cells[key];
          if (!v) delete comp[key]; else comp[key] = {t: v[0] === '=' ? '\u2026' : v, k: /^[-+]?\d[\d,]*(\.\d+)?%?$/.test(v.trim()) ? 'n' : 's'};
          t.rows = Math.max(t.rows, p.r + 1); t.cols = Math.max(t.cols, p.c + 1);
        }
        setState((s) => ({...s, computed: {...s.computed, [t.id]: comp}}));
      };
      const setCells = (cells) => { if (!canEdit) return; localSet(cells); queue({op: 'set', tab: tab.id, cells}); };
      const setStyle = (s) => {
        if (!canEdit) return;
        const b = sBox(sel);
        const t = sheetRef.current.tabs.find((x) => x.id === tab.id);
        for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) {
          const key = sAddr(c, r); const cur = {...(t.cells[key] || {})};
          for (const [k, v] of Object.entries(s)) { if (v === null || v === false) delete cur[k]; else cur[k] = v; }
          if (Object.keys(cur).length) t.cells[key] = cur; else delete t.cells[key];
        }
        rerender();
        queue({op: 'style', tab: tab.id, range: sRangeText(sel), s});
      };
      const structural = (op) => { if (!canEdit) return; queue({tab: tab.id, ...op}, true); };

      // ------------------------------------------------------------------ editing a cell
      const startEdit = (text, mode = 'edit', bar = false) => {
        if (!canEdit) return;
        setEdit({c: sel.c, r: sel.r, text: text ?? rawOf(sel.c, sel.r), mode, bar, orig: rawOf(sel.c, sel.r)});
      };
      // The edit in progress, read by commit so a blur after Enter does not commit twice.
      const editRef = useRef(null); editRef.current = edit;
      const commit = (dc = 0, dr = 0) => {
        const ed = editRef.current;
        if (ed) { editRef.current = null; if (ed.text !== ed.orig) setCells({[sAddr(ed.c, ed.r)]: ed.text}); setEdit(null); }
        if (dc || dr) move(dc, dr, false);
        setTimeout(() => gridRef.current?.focus({preventScroll: true}), 0);
      };
      const cancel = () => { editRef.current = null; setEdit(null); setTimeout(() => gridRef.current?.focus({preventScroll: true}), 0); };
      const maxR = () => Math.max(1, tab?.rows || 1), maxC = () => Math.max(1, tab?.cols || 1);
      const move = (dc, dr, extend) => setSel((s) => {
        if (extend) return {...s, c2: Math.max(0, Math.min(maxC() - 1, s.c2 + dc)), r2: Math.max(0, Math.min(maxR() - 1, s.r2 + dr))};
        const c = Math.max(0, Math.min(maxC() - 1, s.c + dc)), r = Math.max(0, Math.min(maxR() - 1, s.r + dr));
        return {c, r, c2: c, r2: r};
      });
      // Keeps the active cell in view.
      useEffect(() => {
        const g = gridRef.current, L = layoutRef.current; if (!g || !tab || !L) return;
        const c = sel.c2, r = sel.r2;
        let x = HEAD_W; for (let k = 0; k < c; k++) x += tab.widths[sColName(k)] || 100;
        const w = tab.widths[sColName(c)] || 100, y = ROW_H + L.posOf(r) * ROW_H;
        // Frozen rows and columns stay put: a cell scrolls in below and right of them.
        const top = ROW_H * (1 + L.FR), left = HEAD_W + L.FCW;
        if (r >= L.FR) {
          if (y < g.scrollTop + top) g.scrollTop = y - top;
          // 64 px: the floating toolbar covers the bottom of the grid.
          else if (y + ROW_H > g.scrollTop + g.clientHeight - 64) g.scrollTop = y + ROW_H - g.clientHeight + 64;
        }
        if (c >= L.FC) {
          if (x < g.scrollLeft + left) g.scrollLeft = x - left;
          else if (x + w > g.scrollLeft + g.clientWidth) g.scrollLeft = x + w - g.clientWidth;
        }
      }, [sel.c2, sel.r2, tab?.id]);
      // A walkthrough the agent sends shows once, from its first stop; each stop selects its cells.
      useEffect(() => {
        const gd = state?.guide; if (!gd?.seq) return;
        if (seenGuide.current === null && Date.now() - Date.parse(gd.at) > 10 * 60_000) { seenGuide.current = gd.seq; return; }
        if (seenGuide.current === gd.seq) return;
        seenGuide.current = gd.seq; setGuideAt({seq: gd.seq, i: 0});
      }, [state?.guide?.seq]);
      const guideStop = guideAt && state?.guide?.seq === guideAt.seq ? state.guide.stops[guideAt.i] || null : null;
      useEffect(() => {
        if (!guideStop) return;
        const [p, q] = guideStop.range.split(':').map(sParse); if (!p) return;
        setTabId(guideStop.tab); setSel({c: p.c, r: p.r, c2: (q || p).c, r2: (q || p).r});
        // The stop's first row in view, under the frozen rows (keeping the active cell in view shows its last).
        const t = setTimeout(() => {
          const g = gridRef.current, L = layoutRef.current; if (!g || !L || p.r < L.FR) return;
          const y = ROW_H * (1 + L.posOf(p.r)), top = ROW_H * (1 + L.FR);
          if (y < g.scrollTop + top || y > g.scrollTop + g.clientHeight - 64) g.scrollTop = Math.max(0, y - top - ROW_H);
        }, 60);
        return () => clearTimeout(t);
      }, [guideAt?.seq, guideAt?.i]);
      // The explain panel follows the sheet: it is read again when the sheet changes.
      useEffect(() => {
        if (!explain) return undefined;
        let live = true;
        get('/sheet/explain?id=' + encodeURIComponent(id) + '&tab=' + encodeURIComponent(explain.tid) + '&cell=' + encodeURIComponent(explain.cell) + (preview ? '&version=' + preview.number : ''))
          .then((data) => { if (live) setExplain((x) => x && x.tid === explain.tid && x.cell === explain.cell ? {...x, data, error: ''} : x); }, (e) => { if (live) setExplain((x) => x ? {...x, error: e.message} : x); });
        return () => { live = false; };
      }, [explain?.tid, explain?.cell, state?.stamp, preview?.number]);
      useEffect(() => {
        if (fnList || !edit || !String(edit.text).startsWith('=')) return;
        get('/sheet/functions').then((d) => setFnList(d.functions || []), () => setFnList([]));
      }, [edit?.text?.[0]]);
      useEffect(() => {
        const g = gridRef.current; if (!g) return undefined;
        const on = () => setView({top: g.scrollTop, height: g.clientHeight});
        on();
        const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(on) : null; ro?.observe(g);
        return () => ro?.disconnect();
      }, [Boolean(state), tab?.id]);

      const onGridKey = (e) => {
        if (!tab || edit) return;
        const k = e.key; const mod = e.metaKey || e.ctrlKey;
        if (mod && (k === 'b' || k === 'B')) { e.preventDefault(); setStyle({b: cellOf(sel.c, sel.r)?.b ? null : true}); return; }
        if (mod && (k === 'i' || k === 'I')) { e.preventDefault(); setStyle({i: cellOf(sel.c, sel.r)?.i ? null : true}); return; }
        if (mod && (k === 'a' || k === 'A')) { e.preventDefault(); setSel({c: 0, r: 0, c2: maxC() - 1, r2: maxR() - 1}); return; }
        if (mod && (k === 'd' || k === 'D')) { e.preventDefault(); fill('down'); return; }
        if (mod && (k === 'r' || k === 'R') && !e.shiftKey) { e.preventDefault(); fill('right'); return; }
        if (mod) return;
        const arrows = {ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0]};
        if (arrows[k]) { e.preventDefault(); move(arrows[k][0], arrows[k][1], e.shiftKey); return; }
        if (k === 'Tab') { e.preventDefault(); move(e.shiftKey ? -1 : 1, 0, false); return; }
        const ty = cellOf(sel.c, sel.r)?.ty;
        if (ty === 'checkbox' && (k === ' ' || k === 'Enter')) { e.preventDefault(); toggleCheck(sel.c, sel.r); return; }
        if (ty === 'dropdown' && k === 'Enter' && !e.shiftKey) { e.preventDefault(); const td = gridRef.current?.querySelector('td[data-c="' + sel.c + '"][data-r="' + sel.r + '"]'); if (td && canEdit) openPick(sel.c, sel.r, td); return; }
        if (ty === 'date' && (k === 'Enter' || (k.length === 1 && !e.altKey))) { e.preventDefault(); startEdit(null, 'edit'); return; }
        if (k === 'Enter') { e.preventDefault(); if (e.shiftKey) move(0, -1, false); else startEdit(null, 'edit'); return; }
        if (k === 'F2') { e.preventDefault(); startEdit(null, 'edit'); return; }
        if (k === 'Escape') { if (pop || chartSel || cfDlg) { e.stopPropagation(); setPop(null); setChartSel(null); setCfDlg(null); return; } setSel((s) => ({...s, c2: s.c, r2: s.r})); return; }
        if (k === 'Delete' || k === 'Backspace') {
          e.preventDefault(); if (!canEdit) return;
          const b = sBox(sel); const cells = {};
          for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) if (rawOf(c, r)) cells[sAddr(c, r)] = '';
          if (Object.keys(cells).length) setCells(cells);
          return;
        }
        if (k.length === 1 && !e.altKey) { e.preventDefault(); startEdit(k, 'enter'); }
      };
      const onEditKey = (e) => {
        const k = e.key;
        if (k === 'Enter') { e.preventDefault(); commit(0, e.shiftKey ? -1 : 1); return; }
        if (k === 'Tab') { e.preventDefault(); commit(e.shiftKey ? -1 : 1, 0); return; }
        if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); return; }
        if (edit?.mode === 'enter' && !edit.bar) {
          const arrows = {ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0]};
          if (arrows[k]) { e.preventDefault(); commit(arrows[k][0], arrows[k][1]); }
        }
      };

      // ----------------------------------------------------------------- mouse selection
      const cellAt = (e) => { const td = e.target.closest?.('td[data-c]'); return td ? {c: Number(td.getAttribute('data-c')), r: Number(td.getAttribute('data-r'))} : null; };
      const onMouseDown = (e) => {
        if (e.button !== 0) return;
        const th = e.target.closest?.('th[data-col],th[data-row]');
        if (th && !e.target.classList.contains('vxsh-rz')) {
          if (edit) commit();
          if (th.hasAttribute('data-col')) { const c = Number(th.getAttribute('data-col')); setSel((s) => e.shiftKey ? {...s, c2: c, r: 0, r2: maxR() - 1} : {c, r: 0, c2: c, r2: maxR() - 1}); }
          else { const r = Number(th.getAttribute('data-row')); setSel((s) => e.shiftKey ? {...s, r2: r, c: 0, c2: maxC() - 1} : {c: 0, r, c2: maxC() - 1, r2: r}); }
          gridRef.current?.focus({preventScroll: true});
          return;
        }
        const p = cellAt(e); if (!p) return;
        if (edit && edit.c === p.c && edit.r === p.r) return;
        if (edit) commit();
        e.preventDefault();
        gridRef.current?.focus({preventScroll: true});
        setSel((s) => e.shiftKey ? {...s, c2: p.c, r2: p.r} : {c: p.c, r: p.r, c2: p.c, r2: p.r});
        dragRef.current = {selecting: true};
      };
      const onMouseOver = (e) => {
        if (!dragRef.current?.selecting || !(e.buttons & 1)) return;
        const p = cellAt(e); if (p) setSel((s) => (s.c2 === p.c && s.r2 === p.r ? s : {...s, c2: p.c, r2: p.r}));
      };
      useEffect(() => { const up = () => { if (dragRef.current?.selecting) dragRef.current = null; }; window.addEventListener('mouseup', up); return () => window.removeEventListener('mouseup', up); }, []);
      // Column widths: drag the header's right edge.
      const startResize = (c) => (e) => {
        e.preventDefault(); e.stopPropagation();
        if (!canEdit) return;
        const startX = e.clientX; const start = tab.widths[sColName(c)] || 100;
        const t = sheetRef.current.tabs.find((x) => x.id === tab.id);
        const moveH = (ev) => { t.widths[sColName(c)] = Math.max(30, Math.min(600, Math.round(start + ev.clientX - startX))); rerender(); };
        const upH = () => { window.removeEventListener('mousemove', moveH); window.removeEventListener('mouseup', upH); queue({op: 'width', tab: tab.id, col: sColName(c), w: t.widths[sColName(c)]}); };
        window.addEventListener('mousemove', moveH); window.addEventListener('mouseup', upH);
      };

      // ---------------------------------------------------------------- copy and paste
      useEffect(() => {
        const g = gridRef.current; if (!g) return undefined;
        const copy = (e, cut) => {
          if (document.activeElement !== g || !tab) return;
          const b = sBox(sel); const shown = []; const raw = [];
          for (let r = b.r1; r <= b.r2; r++) {
            const sr = [], rr = [];
            for (let c = b.c1; c <= b.c2; c++) { sr.push(tsvCell(computed?.[tab.id]?.[sAddr(c, r)]?.t ?? '')); rr.push(rawOf(c, r)); }
            shown.push(sr.join('\t')); raw.push(rr);
          }
          e.clipboardData.setData('text/plain', shown.join('\n'));
          const own = JSON.stringify({from: sAddr(b.c1, b.r1), rows: raw});
          try { e.clipboardData.setData('web application/x-vx-sheet', own); } catch { /* text only */ }
          try { e.clipboardData.setData('application/x-vx-sheet', own); } catch { /* text only */ }
          e.preventDefault();
          if (cut && canEdit) { const cells = {}; for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) if (rawOf(c, r)) cells[sAddr(c, r)] = ''; if (Object.keys(cells).length) setCells(cells); }
        };
        const paste = (e) => {
          if (document.activeElement !== g || !tab || !canEdit || edit) return;
          let rows = null, from = null;
          try {
            const own = e.clipboardData.getData('application/x-vx-sheet') || e.clipboardData.getData('web application/x-vx-sheet');
            const data = own ? JSON.parse(own) : null;
            if (Array.isArray(data)) rows = data;
            else if (data && Array.isArray(data.rows) && sParse(data.from)) { rows = data.rows; from = data.from; }
          } catch { rows = null; }
          if (!Array.isArray(rows)) rows = parseTsv(e.clipboardData.getData('text/plain'));
          if (!rows.length) return;
          e.preventDefault();
          const b = sBox(sel); const cells = {};
          rows = rows.slice(0, 2000).map((row) => (Array.isArray(row) ? row : []).slice(0, 200).map((v) => String(v ?? '')));
          rows.forEach((row, i) => row.forEach((v, j) => { cells[sAddr(b.c1 + j, b.r1 + i)] = v; }));
          // Cells copied from a sheet keep their formulas, whose references move with them (the server offsets them).
          if (from) { localSet(cells); queue({op: 'paste', tab: tab.id, at: sAddr(b.c1, b.r1), from, rows}, true); }
          else setCells(cells);
          setSel({c: b.c1, r: b.r1, c2: b.c1 + Math.max(...rows.map((r) => r.length)) - 1, r2: b.r1 + rows.length - 1});
        };
        const onCopy = (e) => copy(e, false), onCut = (e) => copy(e, true);
        document.addEventListener('copy', onCopy); document.addEventListener('cut', onCut); document.addEventListener('paste', paste);
        return () => { document.removeEventListener('copy', onCopy); document.removeEventListener('cut', onCut); document.removeEventListener('paste', paste); };
      });

      // ---------------------------------------------------------------------- comments
      const commentAct = async (input) => {
        try {
          const d = await post('/sheet/comment', {id, name: me, ...input});
          setState((s) => ({...s, comments: d.comments}));
          stampRef.current = null;
          if (d.asked) { setWaiting({at: Date.now(), commentId: input.comment || d.comments.at(-1)?.id}); setState((s) => ({...s, sessionId: d.sessionId})); }
          return true;
        } catch (e) { setError(e.message); return false; }
      };
      useEffect(() => {
        if (!waiting || !state?.comments) return;
        const c = state.comments.find((x) => x.id === waiting.commentId);
        const answered = c && c.messages.some((m) => m.author === 'agent' && Date.parse(m.at) >= waiting.at - 1000);
        if (answered || Date.now() - waiting.at > 10 * 60_000) setWaiting(null);
      }, [state?.comments, waiting]);
      useEffect(() => { if (!waiting || waiting.commentId) return undefined; const t = setTimeout(() => setWaiting(null), 90_000); return () => clearTimeout(t); }, [waiting]);
      // The Ask bar's request: the existing /sheet/ask with the selected range.
      const askAgent = async (text) => {
        await flush();
        const d = await post('/sheet/ask', {id, text, tab: tab?.id, range: sRangeText(sel)});
        setState((s) => ({...s, sessionId: d.sessionId}));
        stampRef.current = null;
      };

      // ------------------------------------------------------------------------ import
      const importNow = async (input, label) => {
        if (!canEdit || importing) return;
        setImporting(label); setError('');
        try {
          await flush();
          const d = await post('/sheet/import', {id, ...input});
          adopt(d);
          if (d.tab) { setTabId(d.tab); setSel({c: 0, r: 0, c2: 0, r2: 0}); }
          if (d.truncated) setError('The file was larger than a sheet holds: the rows, columns or cells past the limits were left out.');
        } catch (e) { setError(e.message); }
        setImporting('');
      };
      const importFile = async (file) => {
        if (!file) return;
        if (file.size > SHEET_MAX_IMPORT) { setError('The file is larger than 20 MB.'); return; }
        if (!/\.(csv|tsv|txt|xlsx|xlsm)$/i.test(file.name)) { setError('Import a CSV, TSV or Excel (.xlsx) file.'); return; }
        try { await importNow({filename: file.name, base64: await sFileBase64(file)}, 'Importing ' + file.name + '\u2026'); } catch (e) { setError(e.message); }
      };
      const pickFile = (accept) => { const f = fileRef.current; if (!f) return; f.accept = accept; f.value = ''; f.click(); };
      const importGoogle = async () => {
        const url = (gdlg?.url || '').trim(); if (!url) return;
        setGdlg(null);
        await importNow({url}, 'Importing the Google Sheet\u2026');
      };
      const newComment = () => { if (!tab) return; setExplain(null); setSide(true); setDraft({tab: tab.id, cell: sAddr(sel.c, sel.r), quote: computed?.[tab.id]?.[sAddr(sel.c, sel.r)]?.t || ''}); };

      // -------------------------------------------------------------- versions, restore
      const showVersion = async (number) => {
        if (!number || number === state.artifact.version) { setPreview(null); setHistory(false); return; }
        try { const d = await get('/sheet?id=' + encodeURIComponent(id) + '&version=' + number); setPreview({number, sheet: d.sheet, computed: d.computed}); setHistory(false); setEdit(null); } catch (e) { setError(e.message); }
      };
      const restore = async () => {
        if (!preview) return;
        try { await flush(); await post('/sheet/restore', {id, version: preview.number}); setPreview(null); stampRef.current = null; adopt(await get('/sheet?id=' + encodeURIComponent(id))); } catch (e) { setError(e.message); }
      };
      const saveTitle = async () => {
        const t = (title ?? '').trim(); setTitle(null);
        if (!t || t === state.artifact.title) return;
        try { const d = await post('/sheet/ops', {id, title: t, ops: []}); setState((s) => ({...s, artifact: d.artifact})); } catch (e) { setError(e.message); }
      };

      if (error && !state) return h(ArtifactShell, {onClose, embedded, title: 'Sheet', type: 'sheet', label: 'Sheets'}, h('div', {className: 'vxa-note', role: 'alert'}, error));
      if (!state?.sheet || !tab) return h(ArtifactShell, {onClose, embedded, title: 'Sheet', type: 'sheet', label: 'Sheets'}, h('div', {className: 'vxa-note'}, 'Loading\u2026'));
      const a = state.artifact;
      const comp = computed?.[tab.id] || {};
      const box = sBox(sel);
      const act = cellOf(sel.c, sel.r) || {};
      const openThreads = (state.comments || []).filter((c) => showResolved || !c.resolved);
      const marked = new Set((state.comments || []).filter((c) => !c.resolved && c.blockId.startsWith(tab.id + '!')).map((c) => c.blockId.slice(tab.id.length + 1)));
      const anchorText = (blockId) => { const [tid, cell] = String(blockId).split('!'); const t = sheet.tabs.find((x) => x.id === tid); return (t && sheet.tabs.length > 1 ? t.name + '!' : '') + (cell || ''); };
      const goTo = (blockId) => { const [tid, cell] = String(blockId).split('!'); const p = sParse(cell); if (sheet.tabs.some((x) => x.id === tid)) setTabId(tid); if (p) setSel({c: p.c, r: p.r, c2: p.c, r2: p.r}); };
      const actShown = comp[sAddr(sel.c, sel.r)];
      // A reference as an error names it ('Tab'!B2 or B2): its tab shown and its cell selected.
      const goToRef = (text) => {
        const m = /^(?:'((?:[^']|'')+)'!|([^!']+)!)?([A-Z]{1,3}\d+)$/.exec(String(text || '')); if (!m) return;
        const name = m[1] ? m[1].replace(/''/g, "'") : m[2];
        const t = name ? sheet.tabs.find((x) => x.name.toLowerCase() === name.toLowerCase()) : tab;
        const p = sParse(m[3]); if (!t || !p) return;
        setTabId(t.id); setSel({c: p.c, r: p.r, c2: p.c, r2: p.r});
      };

      // A filter hides, for this person only, the rows under the header whose value in a column is unticked.
      const activeFilter = filter && filter.tab === tab.id ? filter : null;
      let hiddenRows = null;
      if (activeFilter && activeFilter.hide.length) {
        const hide = new Set(activeFilter.hide);
        hiddenRows = new Set();
        for (let r = Math.max(activeFilter.head + 1, tab.freeze?.rows || 0); r < tab.rows; r++) if (hide.has(comp[sAddr(activeFilter.c, r)]?.t ?? '')) hiddenRows.add(r);
      }
      const filterValues = (c, head) => {
        const seen = new Map();
        for (let r = head + 1; r < tab.rows && seen.size < 300; r++) { const t = comp[sAddr(c, r)]?.t ?? ''; seen.set(t, (seen.get(t) || 0) + 1); }
        return [...seen.entries()].sort((x, y) => (x[0] === '' ? 1 : y[0] === '' ? -1 : x[0].localeCompare(y[0], undefined, {numeric: true})));
      };
      const filterHead = () => Math.max(0, (tab.freeze?.rows || 0) - 1);

      // Fill down (Ctrl+D) or right (Ctrl+R): the first row or column of the selection over the rest.
      const fill = (way) => {
        if (!canEdit) return;
        const b = sBox(sel);
        if (way === 'down' && b.r2 > b.r1) structural({op: 'copy', from: sAddr(b.c1, b.r1) + ':' + sAddr(b.c2, b.r1), to: sAddr(b.c1, b.r1 + 1) + ':' + sAddr(b.c2, b.r2)});
        if (way === 'right' && b.c2 > b.c1) structural({op: 'copy', from: sAddr(b.c1, b.r1) + ':' + sAddr(b.c1, b.r2), to: sAddr(b.c1 + 1, b.r1) + ':' + sAddr(b.c2, b.r2)});
      };
      // Sorting the selection, or the whole table when one cell is selected; a text first row stays as the header.
      const sortBy = (desc) => {
        if (!canEdit) return;
        const b = sBox(sel);
        let range = b;
        if (b.r1 === b.r2) {
          let lastC = 0, lastR = 0;
          for (const k of Object.keys(tab.cells)) { const p = sParse(k); if (p && tab.cells[k].v) { lastC = Math.max(lastC, p.c); lastR = Math.max(lastR, p.r); } }
          range = {c1: 0, r1: 0, c2: Math.max(lastC, b.c1), r2: lastR};
        }
        let header = (tab.freeze?.rows || 0) > range.r1;
        if (!header && range.r2 > range.r1) {
          const first = []; for (let c = range.c1; c <= range.c2; c++) first.push(comp[sAddr(c, range.r1)]);
          header = first.some((x) => x?.t) && first.every((x) => !x?.t || x.k === 's') && comp[sAddr(sel.c, range.r1 + 1)]?.k === 'n';
        }
        structural({op: 'sort', range: sAddr(range.c1, range.r1) + ':' + sAddr(range.c2, range.r2), by: [{column: sColName(sel.c), desc}], header});
      };
      const explainCell = (tid, cell) => { setSide(false); setExplain({tid, cell, data: null, error: ''}); };
      const fixErrors = async () => {
        try { await flush(); const d = await post('/sheet/ask', {id, fix: true, tab: tab.id, range: sRangeText(sel)}); setState((s) => ({...s, sessionId: d.sessionId})); setSaving('Vertex is looking at the error'); setTimeout(() => setSaving((x) => (x === 'Vertex is looking at the error' ? '' : x)), 8000); }
        catch (e) { setError(e.message); }
      };
      const download = (format) => API + '/sheet/export?id=' + encodeURIComponent(id) + '&format=' + format + (format === 'csv' ? '&tab=' + encodeURIComponent(tab.id) : '') + (preview ? '&version=' + preview.number : '');

      // A cell drawn by its type: a checkbox, a person chip, a dropdown with its caret, or its text.
      const toggleCheck = (c, r) => { if (!canEdit) return; const on = comp[sAddr(c, r)]?.t === 'TRUE'; setCells({[sAddr(c, r)]: on ? 'FALSE' : 'TRUE'}); };
      const openPick = (c, r, target) => {
        const host = target.closest('.vxsh-wrap').getBoundingClientRect(); const b = target.closest('td').getBoundingClientRect();
        setSel({c, r, c2: c, r2: r}); setPop({kind: 'pick', c, r, x: b.left - host.left, y: b.bottom - host.top + 2});
      };
      const cellContent = (c, r, cell, shown) => {
        const t = shown?.t ?? '';
        if (cell?.ty === 'checkbox') {
          const on = t === 'TRUE';
          return h('span', {className: 'vxsh-cb' + (on ? ' on' : ''), role: 'checkbox', 'aria-checked': on, 'aria-label': 'Checkbox ' + sAddr(c, r), 'data-testid': 'sheet-checkbox',
            onMouseDown: (e) => e.stopPropagation(), onClick: (e) => { e.stopPropagation(); setSel({c, r, c2: c, r2: r}); toggleCheck(c, r); }});
        }
        if (cell?.ty === 'person' && t) return h('span', {className: 'vxsh-chip', 'data-testid': 'sheet-person'}, h('i', null, t.trim().charAt(0).toUpperCase()), t);
        if (cell?.ty === 'dropdown') return h('span', {className: 'vxsh-dd'}, t ? h('b', {style: {background: SHEET_PILLS[Math.max(0, (cell.opts || []).indexOf(t)) % SHEET_PILLS.length]}}, t) : null,
          canEdit ? h('button', {type: 'button', 'aria-label': 'Choose a value', tabIndex: -1, onMouseDown: (e) => e.stopPropagation(), onClick: (e) => { e.stopPropagation(); openPick(c, r, e.currentTarget); }}, '\u25be') : null);
        return t;
      };

      // ----------------------------------------------------------------------- the grid
      const cols = tab.cols, rows = tab.rows;
      const widths = Array.from({length: cols}, (_x, c) => tab.widths[sColName(c)] || 100);
      const FR = Math.min(tab.freeze?.rows || 0, rows), FC = Math.min(tab.freeze?.cols || 0, cols);
      const vis = hiddenRows ? Array.from({length: rows}, (_x, r) => r).filter((r) => !hiddenRows.has(r)) : null;
      const visAt = vis ? new Map(vis.map((r, i) => [r, i])) : null;
      const posOf = (r) => { if (!visAt) return r; if (visAt.has(r)) return visAt.get(r); let i = 0; while (i < vis.length && vis[i] < r) i++; return i; };
      const rowAtPos = (i) => vis ? vis[Math.max(0, Math.min(vis.length - 1, i))] ?? 0 : i;
      const count = vis ? vis.length : rows;
      const firstPos = Math.max(FR, Math.floor(view.top / ROW_H) - 15);
      const lastPos = Math.min(count - 1, Math.ceil((view.top + view.height) / ROW_H) + 15);
      const leftOf = (c) => { let x = HEAD_W; for (let k = 0; k < c && k < widths.length; k++) x += widths[k]; return x; };
      layoutRef.current = {posOf, FR, FC, FCW: leftOf(FC) - HEAD_W};
      // Cells lit by the walkthrough or the explain panel, and the coloured outlines of a formula's references.
      const lit = new Set(), refs = new Map();
      const light = (set, tid, range, value) => {
        if (tid !== tab.id) return;
        const [a1, b1] = String(range || '').split(':'); const p = sParse(a1), q = sParse(b1 || a1); if (!p || !q) return;
        for (let r = Math.min(p.r, q.r); r <= Math.min(Math.max(p.r, q.r), Math.min(p.r, q.r) + 500); r++) for (let c = Math.min(p.c, q.c); c <= Math.max(p.c, q.c); c++) { if (set === lit) lit.add(sAddr(c, r)); else if (!refs.has(sAddr(c, r))) refs.set(sAddr(c, r), value); }
      };
      if (guideStop) light(lit, guideStop.tab, guideStop.range);
      if (explain?.data) explain.data.refs.forEach((x, k) => { if (!x.missing) light(refs, x.tab, x.range || x.cell, SHEET_REFS[k % SHEET_REFS.length]); });
      const body = [];
      const drawRow = (r, frozenAt) => {
        const tds = [h('th', {key: 'h', 'data-row': r, className: (r >= box.r1 && r <= box.r2 ? 'on' : '') + (frozenAt !== null && r === FR - 1 ? ' fzb' : ''), style: frozenAt !== null ? {top: ROW_H * (1 + frozenAt)} : undefined}, r + 1)];
        for (let c = 0; c < cols; c++) {
          const key = sAddr(c, r);
          const cell = tab.cells[key];
          const shown = comp[key];
          const look = shown?.x;
          const inBox = r >= box.r1 && r <= box.r2 && c >= box.c1 && c <= box.c2;
          const isAct = r === sel.r && c === sel.c;
          const cls = [shown && shown.k !== 's' && !cell?.a ? shown.k : '', inBox && (box.r1 !== box.r2 || box.c1 !== box.c2) ? 'in' : '', isAct ? 'act' : '', marked.has(key) ? 'cm' : '', cell?.w ? 'wr' : '', c < FC ? 'fz' : '', c === FC - 1 ? 'fzrt' : '', frozenAt !== null && r === FR - 1 ? 'fzb' : '', lit.has(key) ? 'lit' : '', refs.has(key) ? 'ref' : ''].filter(Boolean).join(' ');
          const fill = look?.f || cell?.f;
          const deco = [cell?.u ? 'underline' : '', cell?.s || look?.s ? 'line-through' : ''].filter(Boolean).join(' ');
          const style = cell || look || shown?.c || c < FC || frozenAt !== null || refs.has(key) ? {fontWeight: cell?.b || look?.b ? 600 : undefined, fontStyle: cell?.i || look?.i ? 'italic' : undefined, textDecoration: deco || undefined,
            color: look?.c || cell?.c || shown?.c || inkOn(fill), background: fill, textAlign: cell?.a, left: c < FC ? leftOf(c) : undefined, top: frozenAt !== null ? ROW_H * (1 + frozenAt) : undefined, '--ref': refs.get(key)} : null;
          if (cell?.bd) for (const k of cell.bd) style[SIDE_CSS[k]] = '1px solid #1f1f1f';
          const editing = edit && !edit.bar && edit.c === c && edit.r === r;
          const isDate = cell?.ty === 'date';
          const input = editing ? h('input', {className: 'vxsh-in', autoFocus: true, type: isDate ? 'date' : 'text', value: edit.text, 'aria-label': 'Cell ' + key, 'data-testid': 'sheet-cell-input',
            onFocus: (e) => { if (isDate) { try { e.target.showPicker?.(); } catch { /* typed instead */ } return; } const n = e.target.value.length; e.target.setSelectionRange(n, n); },
            onChange: (e) => setEdit({...edit, text: e.target.value}), onKeyDown: onEditKey, onBlur: () => commit()}) : null;
          tds.push(h('td', {key, 'data-c': c, 'data-r': r, className: (cell?.ty ? cls.replace(/\b[nbe]\b/g, '').trim() : cls) || undefined, style, title: shown?.k === 'e' ? shown.t + ': ' + (shown.why || 'an error') : undefined,
            onDoubleClick: canEdit && cell?.ty !== 'checkbox' ? () => { setSel({c, r, c2: c, r2: r}); setEdit({c, r, text: rawOf(c, r), mode: 'edit', bar: false, orig: rawOf(c, r)}); } : undefined},
            input || cellContent(c, r, cell, shown)));
        }
        return h('tr', {key: r, className: frozenAt !== null ? 'fzr' : undefined, style: {height: ROW_H}}, tds);
      };
      for (let r = 0; r < FR; r++) body.push(drawRow(r, r));
      if (firstPos > FR) body.push(h('tr', {key: 'top', style: {height: (firstPos - FR) * ROW_H}}, h('td', {colSpan: cols + 1, style: {padding: 0, border: 0}})));
      for (let i = firstPos; i <= lastPos; i++) body.push(drawRow(rowAtPos(i), null));
      if (lastPos < count - 1) body.push(h('tr', {key: 'bottom', style: {height: (count - 1 - lastPos) * ROW_H}}, h('td', {colSpan: cols + 1, style: {padding: 0, border: 0}})));
      const total = HEAD_W + widths.reduce((s, w) => s + w, 0);
      const colLeft = leftOf;

      // --------------------------------------------------------- charts on the grid
      const liveTab = () => sheetRef.current?.tabs.find((x) => x.id === tab.id);
      const addChart = (type) => {
        if (!canEdit) return;
        const t = liveTab(); if (!t) return;
        const cid = 'c' + Math.random().toString(16).slice(2, 8).padEnd(6, '0');
        const ch = {id: cid, type, range: sAddr(box.c1, box.r1) + ':' + sAddr(box.c2, box.r2), title: '', at: sAddr(Math.min(cols - 1, box.c2 + 2), box.r1), w: 480, h: 300};
        t.charts = [...(t.charts || []), ch];
        setChartSel(cid); rerender();
        queue({tab: tab.id, ...ch, op: 'add_chart'}, true);
      };
      const removeChart = (cid) => {
        const t = liveTab(); if (!t) return;
        t.charts = (t.charts || []).filter((x) => x.id !== cid);
        setChartSel(null); rerender();
        queue({op: 'delete_chart', tab: tab.id, chart: cid}, true);
      };
      // Drag a chart by its body: it snaps to the cell under its top-left corner.
      const startChartDrag = (ch) => (e) => {
        if (e.button !== 0) return;
        e.stopPropagation(); e.preventDefault();
        setChartSel(ch.id);
        if (!canEdit) return;
        const live = (liveTab()?.charts || []).find((x) => x.id === ch.id); if (!live) return;
        const p0 = sParse(live.at) || {c: 0, r: 0};
        const x0 = colLeft(p0.c), y0 = ROW_H * (posOf(p0.r) + 1), sx = e.clientX, sy = e.clientY;
        let moved = false;
        const mv = (ev) => {
          const x = Math.max(HEAD_W, x0 + ev.clientX - sx), y = Math.max(ROW_H, y0 + ev.clientY - sy);
          let c = 0, acc = HEAD_W;
          while (c < widths.length - 1 && acc + widths[c] <= x) { acc += widths[c]; c++; }
          const r = rowAtPos(Math.max(0, Math.min(count - 1, Math.floor(y / ROW_H) - 1)));
          const next = sAddr(c, r);
          if (next !== live.at) { live.at = next; moved = true; rerender(); }
        };
        const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); if (moved) queue({op: 'update_chart', tab: tab.id, chart: ch.id, at: live.at}, true); };
        window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
      };
      const chartEls = (tab.charts || []).map((ch) => {
        const p = sParse(ch.at) || {c: 0, r: 0};
        const src = API + '/sheet/chart?id=' + encodeURIComponent(id) + '&tab=' + encodeURIComponent(tab.id) + '&chart=' + encodeURIComponent(ch.id)
          + (preview ? '&version=' + preview.number : '&s=' + encodeURIComponent(String(state.stamp || '') + ch.range + ch.type + ch.w + ch.h));
        return h('div', {key: ch.id, className: 'vxsh-chart' + (chartSel === ch.id ? ' on' : ''), style: {left: colLeft(p.c), top: ROW_H * (posOf(p.r) + 1), width: ch.w, height: ch.h}, 'data-testid': 'sheet-chart', onMouseDown: startChartDrag(ch)},
          h('img', {src, alt: (ch.title || ch.type + ' chart') + ' of ' + ch.range, draggable: false}),
          canEdit ? h('button', {type: 'button', className: 'x', 'aria-label': 'Delete chart', title: 'Delete chart', onMouseDown: (e) => e.stopPropagation(), onClick: () => removeChart(ch.id)}, h(Close)) : null);
      });

      const grid = h('div', {className: 'vxsh-grid', ref: gridRef, tabIndex: 0, role: 'grid', 'aria-label': tab.name, 'aria-rowcount': rows, 'aria-colcount': cols, 'data-testid': 'sheet-grid',
        onKeyDown: onGridKey, onMouseDown: (e) => { if (chartSel) setChartSel(null); onMouseDown(e); }, onMouseOver, onScroll: (e) => { const g = e.currentTarget; if (Math.abs(g.scrollTop - view.top) > ROW_H * 5 || g.clientHeight !== view.height) setView({top: g.scrollTop, height: g.clientHeight}); }},
        h('table', {className: 'vxsh-t' + (tab.grid === false ? ' nogrid' : ''), style: {width: total}, 'data-testid': 'sheet-table'},
          h('colgroup', null, h('col', {style: {width: HEAD_W}}), widths.map((w, c) => h('col', {key: c, style: {width: w}}))),
          h('thead', null, h('tr', {style: {height: ROW_H}}, h('th', {className: 'vxsh-corner', onClick: () => setSel({c: 0, r: 0, c2: cols - 1, r2: rows - 1})}),
            widths.map((_w, c) => h('th', {key: c, 'data-col': c, className: (c >= box.c1 && c <= box.c2 ? 'on' : '') + (c === FC - 1 ? ' fzrt' : ''), style: c < FC ? {left: leftOf(c), zIndex: 5} : undefined}, sColName(c), filter && filter.c === c ? ' \u25bf' : '', canEdit ? h('span', {className: 'vxsh-rz', onMouseDown: startResize(c), 'aria-hidden': 'true'}) : null)))),
          h('tbody', null, body)),
        canEdit ? h('div', {className: 'vxsh-more', style: {width: 'max-content'}},
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => structural({op: 'extent', rows: rows + 100})}, '+ 100 rows'), ' ',
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => structural({op: 'extent', cols: cols + 5})}, '+ 5 columns')) : null,
        chartEls);

      // ----------------------------------------------------------- the top bar
      const below = (e) => { const host = e.currentTarget.closest('.vxsh-wrap').getBoundingClientRect(); const r = e.currentTarget.getBoundingClientRect(); return {x: Math.max(4, Math.min(r.left - host.left, host.width - 240)), y: r.bottom - host.top + 4}; };
      const above = (e) => { const host = e.currentTarget.closest('.vxsh-wrap').getBoundingClientRect(); const r = e.currentTarget.getBoundingClientRect(); return {x: Math.max(4, Math.min(r.left - host.left, host.width - 240)), bottom: host.bottom - r.top + 6}; };
      const tools = h('div', {className: 'vxsh-tools', role: 'toolbar', 'aria-label': 'Sheet', onMouseDown: (e) => { if (!/^(INPUT|SELECT)$/.test(e.target.tagName)) e.preventDefault(); }},
        h('input', {key: 'title', className: 'vxsh-title', value: title ?? a.title, disabled: !canEdit, 'aria-label': 'Title', 'data-testid': 'sheet-title', onChange: (e) => setTitle(e.target.value), onBlur: saveTitle, onKeyDown: (e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setTitle(null); e.currentTarget.blur(); } }}),
        h('span', {key: 'sp', style: {flex: 1}}),
        h('button', {key: 'dl', type: 'button', title: 'Download', 'aria-haspopup': 'menu', 'data-testid': 'sheet-download', onClick: (e) => setPop({kind: 'download', ...below(e)})}, sIcon('M12 4v11M7 10l5 5 5-5M5 20h14'), 'Download'),
        h('button', {key: 'side', type: 'button', title: 'Comments', 'aria-pressed': side, onClick: () => { setExplain(null); setSide((v) => !v); }}, 'Comments' + (marked.size ? ' (' + (state.comments || []).filter((c) => !c.resolved).length + ')' : '')));

      // ------------------------------------------ the floating toolbar at the bottom
      const setType = (ty) => {
        if (!canEdit) return;
        if (act.ty === ty) { setStyle({ty: null, opts: null}); return; }
        setStyle(ty === 'dropdown' ? {ty} : {ty, opts: null});
        if (ty === 'date') {
          const cells = {};
          for (let r = box.r1; r <= box.r2; r++) for (let c = box.c1; c <= box.c2; c++) if (!rawOf(c, r)) cells[sAddr(c, r)] = sToday();
          if (Object.keys(cells).length && Object.keys(cells).length <= 500) setCells(cells);
        }
        if (ty === 'person' && !rawOf(sel.c, sel.r)) startEdit('', 'enter');
      };
      const pb = (key, label, title, onClick, opts = {}) => h('button', {key, type: 'button', title, 'aria-label': title, disabled: !canEdit || opts.disabled, 'aria-pressed': opts.pressed === undefined ? undefined : Boolean(opts.pressed), 'aria-haspopup': opts.menu ? 'menu' : undefined, 'data-testid': opts.testid, onClick}, label);
      const alignIcon = {left: 'M4 6h16M4 10h10M4 14h16M4 18h10', center: 'M4 6h16M7 10h10M4 14h16M7 18h10', right: 'M4 6h16M10 10h10M4 14h16M10 18h10'};
      const pill = h('div', {className: 'vxsh-pill', role: 'toolbar', 'aria-label': 'Format', 'data-testid': 'sheet-toolbar', onMouseDown: (e) => { if (!/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) e.preventDefault(); }},
        pb('b', h('b', null, 'B'), 'Bold', () => setStyle({b: act.b ? null : true}), {pressed: act.b}),
        pb('i', h('i', {style: {fontFamily: 'serif'}}, 'I'), 'Italic', () => setStyle({i: act.i ? null : true}), {pressed: act.i}),
        pb('u', h('span', {style: {textDecoration: 'underline'}}, 'U'), 'Underline', () => setStyle({u: act.u ? null : true}), {pressed: act.u}),
        pb('s', h('span', {style: {textDecoration: 'line-through'}}, 'S'), 'Strikethrough', () => setStyle({s: act.s ? null : true}), {pressed: act.s}),
        pb('al', sIcon(alignIcon[act.a || 'left']), 'Align', (e) => setPop({kind: 'align', ...above(e)}), {menu: true}),
        pb('c', h('span', {style: {borderBottom: '3px solid ' + (act.c || '#c0392b'), lineHeight: '14px', fontWeight: 600}}, 'A'), 'Text colour', (e) => setPop({kind: 'color', ...above(e)}), {menu: true}),
        pb('f', h('span', {style: {display: 'inline-block', width: 14, height: 14, borderRadius: 3, border: '1px solid rgba(128,128,128,.5)', background: act.f || 'linear-gradient(135deg,#fff 45%,#c0392b 50%,#fff 55%)'}}), 'Fill colour', (e) => setPop({kind: 'fill', ...above(e)}), {menu: true}),
        pb('bd', sIcon('M4 4h16v16H4zM4 12h16M12 4v16'), 'Borders', (e) => setPop({kind: 'borders', ...above(e)}), {menu: true}),
        pb('ch', sIcon('M4 20V10M10 20V4M16 20v-8M3 20h18'), 'Insert a chart from the selection', (e) => setPop({kind: 'chart', ...above(e)}), {menu: true, testid: 'sheet-chart-button'}),
        pb('n', h('span', {style: {fontSize: 11.5, fontWeight: 600, letterSpacing: '-.02em'}}, '123'), 'Number format', (e) => setPop({kind: 'number', ...above(e)}), {menu: true}),
        h('span', {key: 's1', className: 'vxsh-sep'}),
        pb('cfm', sIcon('M4 4h16v16H4zM4 12h16M12 4v16', h('path', {d: 'M15 15h3v3h-3z', fill: 'currentColor'})), 'Conditional formatting', () => openCf(), {pressed: Boolean(cfDlg), testid: 'sheet-cf-button'}),
        pb('flt', sIcon('M4 5h16l-6 8v6l-4-2v-4z'), 'Filter by this column', (e) => setPop({kind: 'filter', c: sel.c, ...above(e)}), {menu: true, pressed: Boolean(activeFilter), testid: 'sheet-filter-button'}),
        h('span', {key: 's0', className: 'vxsh-sep'}),
        pb('dd', sIcon('M4 6h16v12H4zM14 11l2 2 2-2'), 'Dropdown', (e) => setPop({kind: 'dd', text: (act.opts || []).join(', '), ...above(e)}), {pressed: act.ty === 'dropdown', menu: true}),
        pb('pe', sIcon('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-4 4.5-6 8-6s6.5 2 8 6'), 'Person', () => setType('person'), {pressed: act.ty === 'person'}),
        pb('da', sIcon('M4 6h16v14H4zM4 10h16M8 3v4M16 3v4'), 'Date', () => setType('date'), {pressed: act.ty === 'date'}),
        pb('cb', sIcon('M4 4h16v16H4zM8 12l3 3 5-6'), 'Checkbox', () => setType('checkbox'), {pressed: act.ty === 'checkbox', testid: 'sheet-checkbox-button'}),
        pb('more', '\u22ef', 'More', (e) => setPop({kind: 'more', ...above(e)}), {menu: true}),
        h('span', {key: 's2', className: 'vxsh-sep'}),
        pb('cm', sIcon('M4 5h16v11H9l-5 4z'), 'Comment on this cell', newComment),
        canEdit ? h(AskButton, {key: 'ask', onClick: () => setAsking((v) => !v)}) : null);

      let popEl = null;
      if (pop && (canEdit || pop.kind === 'download' || pop.kind === 'filter')) {
        const close = () => setPop(null);
        const style = pop.bottom !== undefined ? {left: pop.x, bottom: pop.bottom} : {left: pop.x, top: pop.y};
        const n = box.r2 - box.r1 + 1, m = box.c2 - box.c1 + 1;
        const item = (key, label, onClick, opts = {}) => h('button', {key, type: 'button', role: 'menuitem', disabled: opts.disabled, 'aria-checked': opts.on === undefined ? undefined : Boolean(opts.on), style: opts.danger ? {color: '#c0392b'} : undefined, onClick: () => { onClick(); close(); }}, (opts.on ? '\u2713 ' : opts.on === false ? '\u2003 ' : '') + label);
        const menu = (items, label) => h('div', {className: 'vxsh-pop', style, role: 'menu', 'aria-label': label, onMouseDown: (e) => e.preventDefault()}, items);
        if (pop.kind === 'color' || pop.kind === 'fill') popEl = h('div', {className: 'vxsh-pop', style, onMouseDown: (e) => e.preventDefault()}, h('div', {className: 'vxsh-sw'}, (pop.kind === 'color' ? SHEET_SWATCHES : SHEET_FILLS).map((c) => h('button', {key: c || 'none', type: 'button', title: c || 'None', style: {background: c || 'linear-gradient(135deg,#fff 45%,#c0392b 50%,#fff 55%)'}, onClick: () => { setStyle({[pop.kind === 'color' ? 'c' : 'f']: c || null}); close(); }}))));
        else if (pop.kind === 'align') popEl = menu([['left', 'Left'], ['center', 'Centre'], ['right', 'Right']].map(([v, l]) => item(v, l, () => setStyle({a: act.a === v ? null : v}), {on: act.a === v})), 'Align');
        else if (pop.kind === 'borders') popEl = menu(SHEET_BORDERS.map(([v, l]) => item(v, l, () => queue({op: 'borders', tab: tab.id, range: sRangeText(sel), mode: v}, true))), 'Borders');
        else if (pop.kind === 'chart') popEl = menu(SHEET_CHARTS.map(([v, l]) => item(v, l + ' of ' + sRangeText(sel), () => addChart(v))), 'Chart');
        else if (pop.kind === 'number') popEl = menu([
          ...SHEET_NUMBERS.map(([v, l]) => item(v, l, () => setStyle({n: v === 'general' ? null : v, p: null}), {on: (act.n || 'general') === v})),
          h('div', {key: 'sep', className: 'vxsh-sep', style: {width: 'auto', height: 1, margin: '4px 2px'}}),
          ...SHEET_PATTERNS.map(([v, l]) => item('p' + v, l, () => setStyle({n: 'custom', p: v}), {on: act.n === 'custom' && act.p === v})),
          h('button', {key: 'custom', type: 'button', role: 'menuitem', onClick: () => setPop({...pop, kind: 'pattern', text: act.p || '#,##0.00'})}, '\u2003 Custom format\u2026'),
        ], 'Number format');
        else if (pop.kind === 'pattern') {
          const apply = () => { const v = String(pop.text || '').trim(); if (!v) return; setStyle({n: 'custom', p: v.slice(0, 80)}); close(); };
          popEl = h('div', {className: 'vxsh-pop', style: {...style, width: 280}, role: 'dialog', 'aria-label': 'Custom number format'},
            h('div', {style: {fontSize: 12.5, fontWeight: 600, margin: '2px 2px 6px'}}, 'Custom number format'),
            h('input', {autoFocus: true, value: pop.text || '', 'aria-label': 'Format', 'data-testid': 'sheet-pattern', style: {fontFamily: 'ui-monospace,Menlo,monospace'},
              onChange: (e) => setPop({...pop, text: e.target.value}), onKeyDown: (e) => { if (e.key === 'Enter') apply(); if (e.key === 'Escape') { e.stopPropagation(); close(); } }}),
            h('div', {style: {fontSize: 11.5, color: '#6b6b6b', margin: '6px 2px 0', lineHeight: 1.4}}, 'As in Excel: 0 and # for digits, a comma for thousands, % for percent, [Red] for a colour, ";" between positive, negative and zero.'),
            h('div', {className: 'row'}, h('button', {type: 'button', className: 'vxa-btn primary', onClick: apply}, 'Apply')));
        } else if (pop.kind === 'download') popEl = h('div', {className: 'vxsh-pop', style, role: 'menu', 'aria-label': 'Download'},
          h('a', {role: 'menuitem', href: download('xlsx'), download: '', className: 'vxsh-dl', 'data-testid': 'sheet-download-xlsx', onClick: close}, 'Excel workbook (.xlsx)'),
          h('a', {role: 'menuitem', href: download('csv'), download: '', className: 'vxsh-dl', 'data-testid': 'sheet-download-csv', onClick: close}, 'This tab as CSV (.csv)'));
        else if (pop.kind === 'filter') {
          const head = activeFilter ? activeFilter.head : filterHead();
          const c = activeFilter ? activeFilter.c : pop.c;
          const hide = new Set(activeFilter?.hide || []);
          const vals = filterValues(c, head);
          const setHide = (next) => setFilter(next.size ? {tab: tab.id, c, head, hide: [...next]} : null);
          popEl = h('div', {className: 'vxsh-pop', style: {...style, width: 240}, role: 'dialog', 'aria-label': 'Filter', 'data-testid': 'sheet-filter'},
            h('div', {style: {fontSize: 12.5, fontWeight: 600, margin: '2px 2px 2px'}}, 'Filter by column ' + sColName(c)),
            h('div', {style: {fontSize: 11.5, color: '#6b6b6b', margin: '0 2px 6px'}}, 'Rows under row ' + (head + 1) + '. Only you see the filter.'),
            h('div', {className: 'vxsh-list'}, vals.map(([v, k]) => h('label', {key: v || '(empty)', className: 'vxsh-check'},
              h('input', {type: 'checkbox', checked: !hide.has(v), onChange: (e) => { const next = new Set(hide); if (e.target.checked) next.delete(v); else next.add(v); setHide(next); }}),
              h('span', {style: {overflow: 'hidden', textOverflow: 'ellipsis'}}, v || '(empty)'), h('small', {style: {color: '#8a8f98', marginLeft: 'auto'}}, k)))),
            h('div', {className: 'row'},
              h('button', {type: 'button', className: 'vxa-btn', onClick: () => setHide(new Set(vals.map(([v]) => v)))}, 'None'),
              h('button', {type: 'button', className: 'vxa-btn', onClick: () => { setFilter(null); close(); }}, 'Clear'),
              h('button', {type: 'button', className: 'vxa-btn primary', onClick: close}, 'Done')));
        }
        else if (pop.kind === 'dd') {
          const apply = () => { const opts = String(pop.text || '').split(',').map((x) => x.trim()).filter(Boolean); if (!opts.length) return; setStyle({ty: 'dropdown', opts}); close(); };
          popEl = h('div', {className: 'vxsh-pop', style: {...style, width: 260}, role: 'dialog', 'aria-label': 'Dropdown options'},
            h('div', {style: {fontSize: 12.5, fontWeight: 600, margin: '2px 2px 6px'}}, 'Dropdown options for ' + sRangeText(sel)),
            h('input', {autoFocus: true, value: pop.text || '', placeholder: 'To do, Doing, Done', 'aria-label': 'Options, separated by commas', 'data-testid': 'sheet-dropdown-options',
              onChange: (e) => setPop({...pop, text: e.target.value}), onKeyDown: (e) => { if (e.key === 'Enter') apply(); if (e.key === 'Escape') { e.stopPropagation(); close(); } }}),
            h('div', {className: 'row'},
              act.ty === 'dropdown' ? h('button', {type: 'button', className: 'vxa-btn', onClick: () => { setStyle({ty: null, opts: null}); close(); }}, 'Remove') : null,
              h('button', {type: 'button', className: 'vxa-btn primary', onClick: apply}, 'Apply')));
        } else if (pop.kind === 'pick') {
          const cell = cellOf(pop.c, pop.r) || {};
          const cur = rawOf(pop.c, pop.r);
          popEl = menu([...(cell.opts || []).map((o, k) => item('o' + k, o, () => setCells({[sAddr(pop.c, pop.r)]: o}), {on: cur === o})),
            cur ? item('clear', 'Clear', () => setCells({[sAddr(pop.c, pop.r)]: ''})) : null], 'Choose a value');
        } else if (pop.kind === 'more') popEl = menu([
          item('ra', 'Insert ' + n + ' row' + (n > 1 ? 's' : '') + ' above', () => structural({op: 'insert_rows', at: box.r1 + 1, count: n})),
          item('rb', 'Insert ' + n + ' row' + (n > 1 ? 's' : '') + ' below', () => structural({op: 'insert_rows', at: box.r2 + 2, count: n})),
          item('cl', 'Insert ' + m + ' column' + (m > 1 ? 's' : '') + ' left', () => structural({op: 'insert_cols', at: sColName(box.c1), count: m})),
          item('cr', 'Insert ' + m + ' column' + (m > 1 ? 's' : '') + ' right', () => structural({op: 'insert_cols', at: sColName(box.c2 + 1), count: m})),
          item('d-', 'Fewer decimals', () => setStyle({d: Math.max(0, (act.d ?? 2) - 1)})),
          item('d+', 'More decimals', () => setStyle({d: Math.min(8, (act.d ?? 2) + 1)})),
          item('wr', 'Wrap text', () => setStyle({w: act.w ? null : true}), {on: Boolean(act.w)}),
          item('cf', 'Clear formatting', () => setStyle({b: null, i: null, u: null, s: null, w: null, c: null, f: null, a: null, bd: null, n: null, p: null, d: null, cur: null})),
          item('az', 'Sort A to Z by column ' + sColName(sel.c), () => sortBy(false)),
          item('za', 'Sort Z to A by column ' + sColName(sel.c), () => sortBy(true)),
          item('fd', 'Fill down (Ctrl+D)', () => fill('down'), {disabled: box.r2 === box.r1}),
          item('fr', 'Fill right (Ctrl+R)', () => fill('right'), {disabled: box.c2 === box.c1}),
          item('fzr', (tab.freeze?.rows || 0) === box.r2 + 1 ? 'Unfreeze rows' : 'Freeze rows 1 to ' + (box.r2 + 1), () => structural({op: 'freeze', rows: (tab.freeze?.rows || 0) === box.r2 + 1 ? 0 : box.r2 + 1})),
          item('fzc', (tab.freeze?.cols || 0) === box.c2 + 1 ? 'Unfreeze columns' : 'Freeze columns A to ' + sColName(box.c2), () => structural({op: 'freeze', cols: (tab.freeze?.cols || 0) === box.c2 + 1 ? 0 : box.c2 + 1})),
          item('gl', tab.grid === false ? 'Show gridlines' : 'Hide gridlines', () => structural({op: 'grid', show: tab.grid === false})),
          item('ex', 'How is this computed?', () => explainCell(tab.id, sAddr(sel.c, sel.r))),
          item('dr', 'Delete row' + (n > 1 ? 's ' + (box.r1 + 1) + '-' + (box.r2 + 1) : ' ' + (box.r1 + 1)), () => structural({op: 'delete_rows', at: box.r1 + 1, count: n}), {danger: true}),
          item('dc', 'Delete column' + (m > 1 ? 's ' + sColName(box.c1) + '-' + sColName(box.c2) : ' ' + sColName(box.c1)), () => structural({op: 'delete_cols', at: sColName(box.c1), count: m}), {danger: true}),
        ], 'More');
        else if (pop.kind === 'tab') {
          const t = sheet.tabs.find((x) => x.id === pop.tab); const i = sheet.tabs.indexOf(t);
          popEl = h('div', {className: 'vxsh-pop', style: {left: pop.x, bottom: 40}, role: 'menu'},
            h('button', {type: 'button', role: 'menuitem', onClick: () => { const name = window.prompt('Tab name', t.name); if (name && name.trim()) queue({op: 'rename_tab', tab: t.id, name: name.trim()}, true); close(); }}, 'Rename'),
            i > 0 ? h('button', {type: 'button', role: 'menuitem', onClick: () => { queue({op: 'move_tab', tab: t.id, to: i - 1}, true); close(); }}, 'Move left') : null,
            i < sheet.tabs.length - 1 ? h('button', {type: 'button', role: 'menuitem', onClick: () => { queue({op: 'move_tab', tab: t.id, to: i + 1}, true); close(); }}, 'Move right') : null,
            sheet.tabs.length > 1 ? h('button', {type: 'button', role: 'menuitem', style: {color: '#c0392b'}, onClick: () => { if (window.confirm('Delete the tab "' + t.name + '"?')) { queue({op: 'delete_tab', tab: t.id}, true); setTabId(sheet.tabs.find((x) => x.id !== t.id)?.id); } close(); }}, 'Delete') : null);
        }
      }

      // ------------------------------------------------------- conditional formatting
      const openCf = () => { if (cfDlg) { setCfDlg(null); return; } setPop(null); setCfDlg({range: sRangeText(sel), type: 'gt', value: '', value2: '', formula: '', count: '3', look: 0, low: '#ffffff', high: '#57bb8a'}); };
      const ruleWords = (r) => {
        const name = (SHEET_RULES.find(([v]) => v === r.type) || [r.type, r.type])[1];
        const what = r.type === 'between' || r.type === 'not_between' ? ' ' + r.value + ' and ' + r.value2 : r.type === 'formula' ? ' ' + r.formula : r.type === 'top' || r.type === 'bottom' ? ' ' + r.count : r.value !== undefined ? ' ' + r.value : '';
        return r.range + ': ' + name.toLowerCase() + what;
      };
      const addRuleNow = () => {
        const f = cfDlg; const [p, q] = String(f.range || '').toUpperCase().split(':').map(sParse);
        if (!p) { setCfDlg({...f, problem: 'Give a range, as B2:B20.'}); return; }
        const rule = {range: sAddr(p.c, p.r) + ':' + sAddr((q || p).c, (q || p).r), type: f.type};
        if (['gt', 'gte', 'lt', 'lte', 'eq', 'ne', 'between', 'not_between', 'contains', 'not_contains'].includes(f.type)) {
          if (!String(f.value).trim()) { setCfDlg({...f, problem: 'Give a value.'}); return; }
          rule.value = String(f.value).trim();
          if (f.type === 'between' || f.type === 'not_between') { if (!String(f.value2).trim()) { setCfDlg({...f, problem: 'Give the second value.'}); return; } rule.value2 = String(f.value2).trim(); }
        }
        if (f.type === 'formula') { if (!String(f.formula).trim()) { setCfDlg({...f, problem: 'Give a formula, as =C2>D2.'}); return; } rule.formula = String(f.formula).trim(); }
        if (f.type === 'top' || f.type === 'bottom') rule.count = Math.max(1, Math.min(1000, Number(f.count) || 3));
        if (f.type === 'scale') rule.colors = [f.low, f.high];
        else { const lk = SHEET_LOOKS[f.look] || SHEET_LOOKS[0]; rule.s = {f: lk[0], c: lk[1]}; }
        rule.id = 'r' + Math.random().toString(16).slice(2, 8).padEnd(6, '0');
        const t = liveTab(); if (t) { t.cf = [...(t.cf || []), rule]; rerender(); }
        queue({op: 'add_rule', tab: tab.id, rule}, true);
        setCfDlg({...f, value: '', value2: '', formula: '', problem: ''});
      };
      const deleteRule = (rid) => { const t = liveTab(); if (t) { t.cf = (t.cf || []).filter((r) => r.id !== rid); rerender(); } queue({op: 'delete_rule', tab: tab.id, rule: rid}, true); };
      const cfEl = cfDlg && canEdit ? (() => {
        const f = cfDlg; const set = (patch) => setCfDlg({...f, ...patch, problem: ''});
        const needs = ['gt', 'gte', 'lt', 'lte', 'eq', 'ne', 'between', 'not_between', 'contains', 'not_contains'].includes(f.type);
        return h('div', {className: 'vxsh-cf', tabIndex: -1, role: 'dialog', 'aria-label': 'Conditional formatting', 'data-testid': 'sheet-cf', onKeyDown: (e) => { if (e.key === 'Escape') { e.stopPropagation(); setCfDlg(null); } }},
          h('div', {style: {display: 'flex', alignItems: 'center', justifyContent: 'space-between'}}, h('h3', null, 'Conditional formatting'), h('button', {type: 'button', className: 'vxa-btn icon', 'aria-label': 'Close', onClick: () => setCfDlg(null)}, h(Close))),
          (tab.cf || []).length ? (tab.cf || []).map((r) => h('div', {key: r.id, className: 'rule', 'data-testid': 'sheet-cf-rule'},
            h('i', {style: {background: r.type === 'scale' ? 'linear-gradient(90deg,' + (r.colors || ['#fff', '#57bb8a']).join(',') + ')' : r.s?.f || '#d9f2df'}}),
            h('span', {title: ruleWords(r)}, ruleWords(r)),
            h('button', {type: 'button', className: 'vxa-btn', onClick: (e) => { e.currentTarget.closest('.vxsh-cf')?.focus(); deleteRule(r.id); }}, 'Delete'))) : h('div', {style: {fontSize: 12.5, color: '#6b6b6b'}}, 'No rules on this tab. A rule colours the cells of a range that meet it; the first rule a cell meets wins.'),
          h('div', {className: 'row'},
            h('label', {style: {flex: '1 1 110px'}}, 'Range', h('input', {value: f.range, 'data-testid': 'sheet-cf-range', onChange: (e) => set({range: e.target.value})})),
            h('label', {style: {flex: '2 1 160px'}}, 'Format cells if', h('select', {value: f.type, 'data-testid': 'sheet-cf-type', onChange: (e) => set({type: e.target.value})}, SHEET_RULES.map(([v, l]) => h('option', {key: v, value: v}, l))))),
          needs ? h('div', {className: 'row'},
            h('label', {style: {flex: 1}}, f.type === 'between' || f.type === 'not_between' ? 'From' : 'Value', h('input', {value: f.value, 'data-testid': 'sheet-cf-value', onChange: (e) => set({value: e.target.value}), onKeyDown: (e) => { if (e.key === 'Enter') addRuleNow(); }})),
            f.type === 'between' || f.type === 'not_between' ? h('label', {style: {flex: 1}}, 'To', h('input', {value: f.value2, onChange: (e) => set({value2: e.target.value})})) : null) : null,
          f.type === 'formula' ? h('label', null, 'Formula, written for the first cell of the range (as =$D2>1000)', h('input', {value: f.formula, placeholder: '=$D2>1000', style: {fontFamily: 'ui-monospace,Menlo,monospace'}, onChange: (e) => set({formula: e.target.value})})) : null,
          f.type === 'top' || f.type === 'bottom' ? h('label', null, 'How many', h('input', {type: 'number', min: 1, max: 1000, value: f.count, onChange: (e) => set({count: e.target.value})})) : null,
          f.type === 'scale' ? h('div', {className: 'row'},
            h('label', null, 'Lowest', h('input', {type: 'color', value: f.low, style: {width: 60, padding: 2}, onChange: (e) => set({low: e.target.value})})),
            h('label', null, 'Highest', h('input', {type: 'color', value: f.high, style: {width: 60, padding: 2}, onChange: (e) => set({high: e.target.value})})))
            : h('div', {className: 'row', role: 'radiogroup', 'aria-label': 'Look'}, SHEET_LOOKS.map(([fill, ink, name], k) => h('button', {key: name, type: 'button', role: 'radio', 'aria-checked': f.look === k, title: name, onClick: () => set({look: k}),
              style: {height: 26, padding: '0 10px', borderRadius: 6, border: f.look === k ? '2px solid #1e8449' : '1px solid rgba(128,128,128,.3)', background: fill, color: ink, font: '12px -apple-system,sans-serif', cursor: 'pointer'}}, name))),
          f.problem ? h('div', {role: 'alert', style: {color: '#c0392b', fontSize: 12.5}}, f.problem) : null,
          h('div', {className: 'row', style: {justifyContent: 'flex-end'}}, h('button', {type: 'button', className: 'vxa-btn', onClick: () => setCfDlg(null)}, 'Done'), h('button', {type: 'button', className: 'vxa-btn primary', 'data-testid': 'sheet-cf-add', onClick: addRuleNow}, 'Add rule')));
      })() : null;

      // ------------------------------------------------- strips under the formula bar
      // An error in the active cell: what it means, and two ways on.
      const errStrip = actShown?.k === 'e' && !edit ? h('div', {className: 'vxsh-err', role: 'status', 'data-testid': 'sheet-error'},
        h('b', null, actShown.t), h('span', null, actShown.why || 'This formula does not give a value.'),
        actShown.src ? h('button', {type: 'button', className: 'vxa-btn', 'data-testid': 'sheet-error-source', onClick: () => goToRef(actShown.src)}, 'Go to ' + actShown.src) : null,
        h('button', {type: 'button', className: 'vxa-btn', 'data-testid': 'sheet-explain', onClick: () => explainCell(tab.id, sAddr(sel.c, sel.r))}, 'How is this computed?'),
        canEdit ? h('button', {type: 'button', className: 'vxa-btn primary', 'data-testid': 'sheet-fix', onClick: fixErrors}, 'Ask Vertex to fix') : null) : null;
      // While a formula is typed: the functions that match the name being typed, or the help of the one it is in.
      let hintEl = null;
      if (edit && String(edit.text).startsWith('=') && fnList?.length) {
        const text = String(edit.text);
        const word = /([A-Za-z][A-Za-z0-9.]*)$/.exec(text)?.[1] || '';
        const matches = word && !/^[A-Za-z]{1,3}\d+$/.test(word) ? fnList.filter((f) => f.name.startsWith(word.toUpperCase())).slice(0, 6) : [];
        let inside = null, depth = 0;
        for (let i = text.length - 1; i >= 0; i--) {
          const ch = text[i];
          if (ch === ')') depth++;
          else if (ch === '(') { if (depth) depth--; else { inside = /([A-Za-z][A-Za-z0-9.]*)$/.exec(text.slice(0, i))?.[1]?.toUpperCase() || null; break; } }
        }
        const help = inside ? fnList.find((f) => f.name === inside) : null;
        const pick = (name) => setEdit({...edit, text: text.slice(0, text.length - word.length) + name + '('});
        if (matches.length && !(matches.length === 1 && matches[0].name === word.toUpperCase())) hintEl = h('div', {className: 'vxsh-hint', 'data-testid': 'sheet-hint', onMouseDown: (e) => e.preventDefault()}, matches.map((f) => h('button', {key: f.name, type: 'button', title: f.help, onClick: () => pick(f.name)}, f.name)), h('span', null, matches[0].help));
        else if (help) hintEl = h('div', {className: 'vxsh-hint', 'data-testid': 'sheet-hint'}, h('code', null, help.name), h('span', null, help.help));
      }
      const filterStrip = activeFilter ? h('div', {className: 'vxsh-filt', role: 'status', 'data-testid': 'sheet-filter-bar'},
        h('span', {style: {flex: 1}}, 'Filtered by column ' + sColName(activeFilter.c) + ': ' + (hiddenRows?.size || 0) + ' row' + (hiddenRows?.size === 1 ? '' : 's') + ' hidden. Only you see this filter.'),
        h('button', {type: 'button', className: 'vxa-btn', onClick: () => setFilter(null)}, 'Clear filter')) : null;

      // ----------------------------------------------------- the walkthrough's card
      const guideEl = guideStop ? h('div', {className: 'vxsh-guide', role: 'dialog', 'aria-label': 'Walkthrough', 'data-testid': 'sheet-guide'},
        h('div', {className: 'n'}, 'Step ' + (guideAt.i + 1) + ' of ' + state.guide.stops.length + ' \u00b7 ' + (sheet.tabs.length > 1 ? (sheet.tabs.find((t) => t.id === guideStop.tab)?.name || '') + '!' : '') + guideStop.range),
        h('p', null, guideStop.say),
        h('div', {className: 'row'},
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => setGuideAt(null)}, 'Close'),
          guideAt.i > 0 ? h('button', {type: 'button', className: 'vxa-btn', onClick: () => setGuideAt({...guideAt, i: guideAt.i - 1})}, 'Back') : null,
          guideAt.i < state.guide.stops.length - 1 ? h('button', {type: 'button', className: 'vxa-btn primary', 'data-testid': 'sheet-guide-next', onClick: () => setGuideAt({...guideAt, i: guideAt.i + 1})}, 'Next')
            : h('button', {type: 'button', className: 'vxa-btn primary', onClick: () => setGuideAt(null)}, 'Done'))) : null;

      // ------------------------------------------------------ how a figure is computed
      const exData = explain?.data;
      const explainPanel = explain ? h('div', {className: 'vxsh-side', 'aria-label': 'How it is computed', 'data-testid': 'sheet-explain-panel'},
        h('h4', null, 'How it is computed', h('button', {type: 'button', className: 'vxa-btn icon', 'aria-label': 'Close', onClick: () => setExplain(null)}, h(Close))),
        explain.error ? h('div', {className: 'vxa-note', role: 'alert'}, explain.error) : !exData ? h('div', {className: 'vxa-row'}, 'Reading\u2026') : h('div', {className: 'vxsh-ex'},
          h('div', {className: 'vxsh-cell'}, (sheet.tabs.length > 1 ? exData.tab + '!' : '') + exData.cell + (exData.label ? '  ' + exData.label : '')),
          h('div', {className: 'big'}, exData.shown || '(empty)'),
          exData.kind === 'input' ? h('div', null, 'Typed in: an input, not computed. Change it and the cells that use it follow.')
            : exData.kind === 'empty' ? h('div', null, 'This cell is empty.') : h('code', null, exData.raw),
          exData.error ? h('div', {className: 'vxsh-err', style: {borderRadius: 8, border: 0}}, h('b', null, exData.error.code), h('span', null, exData.error.why)) : null,
          exData.refs.length ? h('div', {style: {fontWeight: 600, marginTop: 2}}, 'It reads') : null,
          exData.refs.map((x, k) => h('button', {key: x.ref + k, type: 'button', className: 'ref', style: {'--ref': SHEET_REFS[k % SHEET_REFS.length]}, disabled: x.missing,
            onClick: () => { if (x.missing) return; if (x.tab !== tab.id) setTabId(x.tab); const [p, q] = String(x.range || x.cell).split(':').map(sParse); if (p) setSel({c: p.c, r: p.r, c2: (q || p).c, r2: (q || p).r}); if (x.cell && x.formula) explainCell(x.tab, x.cell); }},
            h('span', null, h('b', null, x.ref), x.label ? '  ' + x.label : ''),
            h('small', null, x.missing ? 'A tab that is not there.' : x.range ? x.cells + ' cells, ' + x.numbers + ' number' + (x.numbers === 1 ? '' : 's') + (x.total !== undefined ? ', adding up to ' + x.total : '') : (x.shown || '(empty)') + (x.formula ? ', from ' + x.formula : ', typed in')))),
          exData.functions.length ? h('div', {style: {fontWeight: 600, marginTop: 2}}, 'Functions') : null,
          exData.functions.map((f) => h('div', {key: f.name, className: 'fn'}, h('b', null, f.name), ': ' + f.help)))) : null;

      const fbar = h('div', {className: 'vxsh-fbar'},
        h('input', {className: 'vxsh-name', value: nameBox ?? sRangeText(sel), 'aria-label': 'Cell', 'data-testid': 'sheet-name-box', onFocus: (e) => { setNameBox(sRangeText(sel)); e.target.select(); }, onChange: (e) => setNameBox(e.target.value),
          onBlur: () => setNameBox(null), onKeyDown: (e) => {
            if (e.key === 'Escape') { e.currentTarget.blur(); gridRef.current?.focus(); }
            if (e.key !== 'Enter') return;
            const [x, y] = String(nameBox || '').split(':').map(sParse);
            if (x) { setSel({c: x.c, r: x.r, c2: (y || x).c, r2: (y || x).r}); setNameBox(null); gridRef.current?.focus(); }
          }}),
        h('span', {className: 'vxsh-fx'}, 'fx'),
        h('input', {className: 'vxsh-formula', 'aria-label': 'Formula', 'data-testid': 'sheet-formula', readOnly: !canEdit, value: edit ? edit.text : rawOf(sel.c, sel.r),
          onFocus: () => { if (canEdit && !edit) setEdit({c: sel.c, r: sel.r, text: rawOf(sel.c, sel.r), mode: 'edit', bar: true, orig: rawOf(sel.c, sel.r)}); },
          onChange: (e) => { if (edit) setEdit({...edit, text: e.target.value}); },
          onBlur: () => { if (edit?.bar) commit(); }, onKeyDown: onEditKey}));

      const tabs = h('div', {className: 'vxsh-tabs', role: 'tablist', 'aria-label': 'Tabs'},
        canEdit ? h('button', {type: 'button', title: 'Add a tab', 'aria-label': 'Add a tab', 'data-testid': 'sheet-add-tab', onClick: () => { const tid = 't' + Math.random().toString(16).slice(2, 10).padEnd(8, '0'); queue({op: 'add_tab', id: tid, name: 'Sheet' + (sheet.tabs.length + 1)}, true); setTabId(tid); }}, '+') : null,
        sheet.tabs.map((t) => h('button', {key: t.id, type: 'button', role: 'tab', 'aria-selected': t.id === tab.id,
          onClick: (e) => { if (edit) commit(); if (t.id === tab.id && canEdit) { const r = e.currentTarget.getBoundingClientRect(); const host = e.currentTarget.closest('.vxsh-wrap').getBoundingClientRect(); setPop({kind: 'tab', tab: t.id, x: r.left - host.left}); } else { setTabId(t.id); setSel({c: 0, r: 0, c2: 0, r2: 0}); } },
          onDoubleClick: () => { if (!canEdit) return; const name = window.prompt('Tab name', t.name); if (name && name.trim()) queue({op: 'rename_tab', tab: t.id, name: name.trim()}, true); }}, t.name + (t.id === tab.id && canEdit ? ' \u25be' : ''))));

      const threadCard = (c) => h('div', {key: c.id, className: 'vxd-card' + (active === c.id ? ' on' : ''), onClick: () => { setActive(c.id); goTo(c.blockId); }, 'data-testid': 'sheet-comment'},
        h('div', {className: 'vxsh-cell'}, anchorText(c.blockId) + (c.quote ? '  ' + c.quote.slice(0, 40) : '')),
        c.messages.map((m) => h('div', {key: m.id, className: 'vxd-msg'},
          h('div', {className: 'who'}, h('i', {className: m.author === 'agent' ? 'agent' : ''}, m.author === 'agent' ? '\u2726' : initial(m.name)), m.name || (m.author === 'agent' ? 'Vertex' : 'You'), h('span', null, ago(m.at))),
          h('p', null, m.text))),
        waiting?.commentId === c.id ? h('div', {className: 'vxd-working'}, h('i'), 'Vertex is working on it\u2026') : null,
        c.resolved ? h('div', {className: 'row'}, h('span', null, 'Resolved'), h('button', {type: 'button', className: 'vxa-btn', onClick: () => commentAct({action: 'reopen', comment: c.id})}, 'Reopen'))
          : active === c.id ? h(ReplyBox, {onSend: (text) => commentAct({action: 'reply', comment: c.id, text}), onResolve: () => commentAct({action: 'resolve', comment: c.id}), onDelete: () => { if (window.confirm('Delete this comment thread?')) commentAct({action: 'delete', comment: c.id}); }}) : null);
      const sidePanel = side ? h('div', {className: 'vxsh-side', 'aria-label': 'Comments'},
        h('h4', null, 'Comments', h('button', {type: 'button', className: 'vxa-btn icon', 'aria-label': 'Close comments', onClick: () => setSide(false)}, h(Close))),
        draft ? h('div', {className: 'vxd-card on', 'data-testid': 'sheet-comment-draft'}, h('div', {className: 'vxsh-cell'}, anchorText(draft.tab + '!' + draft.cell)),
          h(ReplyBox, {first: true, onSend: async (text) => { if (await commentAct({action: 'add', tab: draft.tab, cell: draft.cell, quote: draft.quote, text})) setDraft(null); }, onCancel: () => setDraft(null)})) : null,
        openThreads.map(threadCard),
        !openThreads.length && !draft ? h('div', {className: 'vxa-row'}, 'No comments. Select a cell and press Comment in the toolbar; @Vertex asks the agent.') : null,
        (state.comments || []).some((c) => c.resolved) ? h('button', {type: 'button', className: 'vxa-btn', style: {fontSize: 12, height: 26}, onClick: () => setShowResolved((v) => !v)}, showResolved ? 'Hide resolved' : 'Show resolved') : null) : null;

      // ---------------------------------------------------- an empty sheet: import bar
      const empty = canEdit && Boolean(sheetRef.current) && sheetRef.current.tabs.every((t) => !Object.values(t.cells).some((c) => c.v) && !(t.charts || []).length);
      const importBar = importing ? h('div', {className: 'vxsh-imp', role: 'status'}, h('span', {style: {padding: '6px 10px'}}, importing))
        : empty ? h('div', {className: 'vxsh-imp', role: 'toolbar', 'aria-label': 'Start the sheet', 'data-testid': 'sheet-import-bar'},
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => setAsking(true)}, sIcon('M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z'), 'Ask Vertex'),
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => pickFile('.csv,.tsv,.txt,text/csv,text/tab-separated-values')}, sIcon('M6 3h9l4 4v14H6zM14 3v5h5'), 'Import CSV'),
          h('button', {type: 'button', className: 'vxa-btn', onClick: () => pickFile('.xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}, sIcon('M4 4h16v16H4zM4 9h16M4 14h16M10 4v16'), 'Import from Excel'),
          h('button', {type: 'button', className: 'vxa-btn', 'data-testid': 'sheet-import-google', onClick: () => setGdlg({url: ''})}, sIcon('M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'), 'Import from Google Sheets')) : null;
      const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
      const onDragOver = (e) => { if (!canEdit || !hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (!dropping) setDropping(true); };
      const onDragLeave = (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDropping(false); };
      const onDrop = (e) => { if (!canEdit || !hasFiles(e)) return; e.preventDefault(); setDropping(false); importFile(e.dataTransfer.files?.[0]); };

      const versionsLabel = (v) => (v.author === 'agent' ? 'Vertex' : v.author === 'person' ? 'You' : '') + (v.label ? (v.author ? ' \u00b7 ' : '') + v.label : '');
      return h(ArtifactShell, {onClose, embedded, title: a.title, type: 'sheet', label: 'Sheets', wide: true,
        meta: [preview ? 'Version ' + preview.number + ' of ' + a.version : null, a.projectName || null].filter(Boolean).join(' \u00b7 '),
        right: [
          h(WorkingPill, {key: 'work', id}),
          h('span', {key: 'st', className: 'vxd-status vxa-wide', 'aria-live': 'polite'}, importing || saving),
          state.sessionId && openChat ? h('button', {key: 'chat', type: 'button', className: 'vxa-btn vxa-wide', title: 'Open the chat that works on this sheet', onClick: () => openChat(state.sessionId)}, 'Chat') : null,
          h('button', {key: 'hist', type: 'button', className: 'vxa-btn', 'aria-expanded': history, title: 'Version history', 'data-testid': 'sheet-history', onClick: () => setHistory((v) => !v)}, '\u21ba ' + a.version),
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
        h('div', {className: 'vxsh-wrap', style: {position: 'relative'}, onClick: (e) => { if (pop && !e.target.closest('.vxsh-pop') && !e.target.closest('.vxsh-tools button') && !e.target.closest('.vxsh-pill button') && !e.target.closest('.vxsh-dd button') && !e.target.closest('.vxsh-tabs button')) setPop(null); }},
          tools, fbar, hintEl, errStrip, filterStrip,
          h('div', {className: 'vxsh-main'},
            h('div', {className: 'vxsh-stage', 'data-testid': 'sheet-stage', onDragOver, onDragLeave, onDrop},
              grid,
              empty && !importing ? h(TipStage, {type: 'sheet'}) : null,
              importBar,
              pill,
              asking && canEdit ? h(AskBar, {id, onAsk: askAgent, onClose: () => setAsking(false), placeholder: 'Describe a change to ' + sRangeText(sel)}) : null,
              gdlg ? h('div', {className: 'vxsh-dlg', role: 'dialog', 'aria-label': 'Import from Google Sheets', 'data-testid': 'sheet-google-dialog'},
                h('h3', null, 'Import from Google Sheets'),
                h('p', null, 'Paste the link of a sheet shared as "Anyone with the link". The tab in the link is imported.'),
                h('input', {autoFocus: true, value: gdlg.url, placeholder: 'https://docs.google.com/spreadsheets/d/...', 'aria-label': 'Google Sheets link', onChange: (e) => setGdlg({url: e.target.value}),
                  onKeyDown: (e) => { if (e.key === 'Enter') importGoogle(); if (e.key === 'Escape') { e.stopPropagation(); setGdlg(null); } }}),
                h('div', {className: 'row'},
                  h('button', {type: 'button', className: 'vxa-btn', onClick: () => setGdlg(null)}, 'Cancel'),
                  h('button', {type: 'button', className: 'vxa-btn primary', disabled: !gdlg.url.trim(), onClick: importGoogle}, 'Import'))) : null,
              guideEl, cfEl,
              dropping ? h('div', {className: 'vxsh-drop'}, 'Drop a CSV, TSV or Excel file to import it') : null),
            explainPanel || sidePanel),
          tabs, popEl,
          h('input', {ref: fileRef, type: 'file', hidden: true, 'data-testid': 'sheet-file', onChange: (e) => { importFile(e.target.files?.[0]); }})));
    }
    // The card's picture: the first cells of the first tab, as a small grid.
    function SheetThumb({item}) {
      const p = item.preview;
      if (!p?.rows) return h('div', {className: 'vxa-thumb page'}, item.title);
      return h('div', {style: {position: 'absolute', inset: '14px 10px 0', background: '#fff', borderRadius: '4px 4px 0 0', boxShadow: '0 1px 6px rgba(0,0,0,.12)', overflow: 'hidden'}},
        h('table', {style: {borderCollapse: 'collapse', width: '100%', tableLayout: 'fixed', font: '8px/1.2 -apple-system,sans-serif', color: '#1f1f1f'}},
          h('tbody', null, p.rows.map((row, r) => h('tr', {key: r}, row.map((c, k) => h('td', {key: k, style: {border: '1px solid #e2e0da', padding: '3px 4px', height: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: c.b ? 600 : 400, background: c.f || (r === 0 ? '#f6f5f2' : undefined), textAlign: c.k === 'n' ? 'right' : 'left', color: c.k === 'e' ? '#c0392b' : inkOn(c.f || (r === 0 ? '#f6f5f2' : undefined))}}, c.t)))))),
        p.tabs > 1 ? h('div', {style: {position: 'absolute', left: 6, bottom: 4, font: '8px sans-serif', color: '#1e8449'}}, p.tab + ' +' + (p.tabs - 1)) : null);
    }
    KINDS.sheet = {label: 'Sheets', order: 3, beta: true, Editor: ({id, onClose, embedded}) => h(SheetEditor, {id, onClose, embedded}), Thumb: SheetThumb};
    KIND_TOOLS.push(['sheet', 'sheet']);
