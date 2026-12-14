    // kinds/slides.client.js: the Slides editor, as Claude's Slides (artifacts/kinds/slides.js). A
    // filmstrip of thumbnails at the left (drag to reorder, + for a new slide of a layout), the slide
    // (16:9 or 4:3) on a stage scaled to fit, its elements selectable, draggable, resizable and edited
    // in place (double click), a toolbar for the selection (size, bold, colour, align, fill) or, with
    // nothing selected, for the slide (background, transition, step by step), the theme and size menu,
    // speaker notes, version history, Download (PowerPoint, PDF) and Present: full screen, arrow keys,
    // transitions, click steps, N for the notes, and a presenter view (notes, next slide, timer) in a
    // window of its own. A floating bar at the bottom inserts text, images, videos, tables and shapes,
    // comments and Asks the agent (AskBar).
    // A deck without slides shows the tips, "Add slide" and the design system picker. When the deck
    // has a design system, its colours, fonts and radius draw the slides (slides.js deckLook).
    // Edits go to /api/artifacts/slides/ops; the deck is read again every 2.5 s.
    const SLIDES_CSS = '.vxs-wrap{flex:1;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-card-fill,#f3f2ef)}'
      + '.vxs-tools{display:flex;align-items:center;gap:4px;flex-wrap:wrap;padding:6px 10px;border-bottom:1px solid rgba(128,128,128,.2);background:var(--dsw-alias-bg-base,#fff)}'
      + '.vxs-tools button,.vxs-tools select{height:30px;min-width:30px;padding:0 8px;border:0;border-radius:7px;background:transparent;color:inherit;font:13px/1 -apple-system,sans-serif;cursor:pointer;display:inline-flex;align-items:center;gap:5px}.vxs-tools button:hover,.vxs-tools button[aria-pressed="true"]{background:rgba(128,128,128,.14)}.vxs-tools button:disabled{opacity:.4;cursor:default}'
      + '.vxs-tools select{border:1px solid rgba(128,128,128,.3)}.vxs-tools input[type=color]{width:28px;height:26px;padding:0;border:1px solid rgba(128,128,128,.3);border-radius:6px;background:none;cursor:pointer}.vxs-tools .vxs-title{height:30px;width:180px;border:1px solid transparent;border-radius:7px;background:transparent;color:inherit;font:600 13.5px/1 -apple-system,sans-serif;padding:0 8px}.vxs-tools .vxs-title:hover,.vxs-tools .vxs-title:focus{border-color:rgba(128,128,128,.3);outline:none}'
      + '.vxs-main{flex:1;min-height:0;display:flex}.vxs-strip{width:170px;flex:none;overflow:auto;padding:10px 10px 60px 6px;box-sizing:border-box;border-right:1px solid rgba(128,128,128,.18);background:var(--dsw-alias-bg-base,#fff)}'
      + '.vxs-th{position:relative;display:flex;gap:4px;margin:0 0 10px;cursor:pointer}.vxs-th>span{width:16px;flex:none;font-size:11px;color:#8a8f98;text-align:right;padding-top:2px}.vxs-th .vxs-mini{flex:1;border-radius:5px;outline:2px solid transparent;outline-offset:1px;box-shadow:0 0 0 1px rgba(128,128,128,.3)}.vxs-th.on .vxs-mini{outline-color:#e0a43a}.vxs-th.drop .vxs-mini{box-shadow:0 -3px 0 #2a62d1}'
      + '.vxs-th .vxs-act{position:absolute;right:2px;top:2px;display:none;gap:2px}.vxs-th:hover .vxs-act{display:flex}.vxs-act button{width:20px;height:20px;border:0;border-radius:5px;background:rgba(255,255,255,.92);color:#333;font:12px/20px sans-serif;cursor:pointer;padding:0;box-shadow:0 1px 3px rgba(0,0,0,.2)}.vxs-th i{position:absolute;left:24px;bottom:4px;font:600 9px/14px sans-serif;font-style:normal;background:#e0a43a;color:#fff;border-radius:7px;padding:0 5px}'
      + '.vxs-new{width:100%;height:30px;border:1px dashed rgba(128,128,128,.45);border-radius:7px;background:none;color:inherit;font:13px -apple-system,sans-serif;cursor:pointer}'
      + '.vxs-center{flex:1;min-width:0;display:flex;flex-direction:column}.vxs-stage{flex:1;min-height:0;position:relative;display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box;overflow:hidden}'
      + '.vxs-frame{position:relative;flex:none;box-shadow:0 4px 24px rgba(0,0,0,.16);border-radius:4px;overflow:hidden}.vxs-slide{position:absolute;left:0;top:0;width:1600px;height:900px;transform-origin:0 0;overflow:hidden}'
      + '.vxs-show .vxs-el,.vxs-show li,.vxp .vxs-el,.vxp li{transition:opacity .35s ease,visibility .35s}.vxs-el.hid,.vxs-el li.hid{opacity:0;visibility:hidden}'
      + '.vxs-t-fade{animation:vxs-fade .5s ease both}.vxs-t-push{animation:vxs-push .55s cubic-bezier(.2,.7,.2,1) both}.vxs-t-push.back{animation-name:vxs-pushb}@keyframes vxs-fade{from{opacity:0}}@keyframes vxs-push{from{transform:translateX(100vw)}}@keyframes vxs-pushb{from{transform:translateX(-100vw)}}@media (prefers-reduced-motion:reduce){.vxs-t-fade,.vxs-t-push{animation:none}}'
      + '.vxs-el{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;line-height:1.25;word-break:break-word;overflow:hidden}.vxs-el.t{padding:6px 10px}.vxs-el ul,.vxs-el ol{margin:0;padding-left:1.3em}.vxs-el li{margin:.25em 0}.vxs-el li::marker{color:var(--vxs-accent)}.vxs-el a{color:var(--vxs-accent)}.vxs-el img{width:100%;height:100%;object-fit:contain;pointer-events:none}.vxs-el svg{width:100%;height:100%;display:block}'
      + '.vxs-el .ph{opacity:.38}.vxs-ed .vxs-el{cursor:move}.vxs-el.sel{outline:3px solid #2a62d1;outline-offset:2px;overflow:visible}.vxs-el.hot{outline:3px dashed #e0a43a;outline-offset:2px}.vxs-el [contenteditable]{outline:none;min-height:1em;cursor:text}'
      + '.vxs-h{position:absolute;width:22px;height:22px;background:#fff;border:3px solid #2a62d1;border-radius:4px;box-sizing:border-box;z-index:5}.vxs-h.nw{left:-14px;top:-14px;cursor:nwse-resize}.vxs-h.ne{right:-14px;top:-14px;cursor:nesw-resize}.vxs-h.sw{left:-14px;bottom:-14px;cursor:nesw-resize}.vxs-h.se{right:-14px;bottom:-14px;cursor:nwse-resize}'
      + '.vxs-notes{flex:none;border-top:1px solid rgba(128,128,128,.2);background:var(--dsw-alias-bg-base,#fff);padding:6px 12px}.vxs-notes textarea{width:100%;box-sizing:border-box;height:64px;resize:vertical;border:0;background:transparent;color:inherit;font:13px/1.45 -apple-system,sans-serif;outline:none}.vxs-notes label{font-size:11px;color:#8a8f98}'
      + '.vxs-side{width:280px;flex:none;overflow:auto;padding:10px;box-sizing:border-box;border-left:1px solid rgba(128,128,128,.18);background:var(--dsw-alias-bg-base,#fff)}.vxs-side .vxd-card{position:static;margin-bottom:10px;cursor:pointer}.vxs-side h4{margin:4px 0 10px;font-size:13px}'
      + '.vxs-stage.bar{padding-bottom:76px}.vxs-bar{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);z-index:15;display:flex;align-items:center;gap:2px;padding:4px;border-radius:999px;border:1px solid rgba(128,128,128,.26);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);box-shadow:0 6px 24px rgba(0,0,0,.12);max-width:calc(100% - 24px);overflow-x:auto}'
      + '.vxs-bar>button{height:34px;min-width:34px;padding:0 8px;border:0;border-radius:999px;background:transparent;color:inherit;display:inline-flex;align-items:center;justify-content:center;gap:4px;cursor:pointer;font:13px -apple-system,sans-serif}.vxs-bar>button:hover,.vxs-bar>button[aria-expanded="true"],.vxs-bar>button[aria-pressed="true"]{background:rgba(128,128,128,.14)}.vxs-bar>button:disabled{opacity:.35;cursor:default}.vxs-bar .vxw-askbtn{border-radius:999px;height:34px}.vxs-bar i{width:1px;height:20px;background:rgba(128,128,128,.3);margin:0 4px;flex:none}'
      + '.vxs-pill{position:absolute;left:50%;bottom:66px;transform:translateX(-50%);z-index:14}'
      + '.vxs-empty{display:flex;flex-direction:column;align-items:center;gap:14px;text-align:center;max-width:460px;color:var(--dsw-alias-label-secondary,#6b6b6b);font-size:14px;line-height:1.5}.vxs-empty .tips{position:relative;width:360px;max-width:90vw}.vxs-empty .tips .vxw-tips{position:static}.vxs-pager{display:inline-flex;align-items:center;gap:2px;font-size:12px;color:var(--dsw-alias-label-secondary,#6b6b6b);font-variant-numeric:tabular-nums}.vxs-pager>span{padding:0 4px}.vxs-empty p{margin:0;font-size:13px}.vxs-empty-icon{color:var(--dsw-alias-label-tertiary,#9a9a9a);opacity:.8}.vxs-empty-icon svg{width:40px;height:40px;stroke-width:1.3}.vxs-empty .vxa-btn{font-size:13px}'
      + '.vxs-play{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none}.vxs-play span{width:120px;height:120px;border-radius:50%;background:rgba(0,0,0,.55);display:grid;place-items:center}.vxs-vid{width:100%;height:100%;background:#111 center/cover no-repeat;position:relative}.vxs-vid video{width:100%;height:100%;object-fit:cover;pointer-events:none}'
      + '.vxs-el table{width:100%;height:100%;border-collapse:collapse}.vxs-el th,.vxs-el td{border:2px solid color-mix(in srgb,var(--vxs-accent) 45%,transparent);padding:.3em .5em;text-align:inherit;vertical-align:top}.vxs-el th{background:color-mix(in srgb,var(--vxs-accent) 16%,transparent);font-weight:700}.vxs-el td [contenteditable],.vxs-el th [contenteditable]{min-width:1em}'
      + '.vxs-pop{position:absolute;z-index:40;padding:6px;border-radius:10px;border:1px solid rgba(128,128,128,.28);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);box-shadow:0 8px 26px rgba(0,0,0,.16);display:flex;flex-direction:column;min-width:180px}.vxs-pop button{justify-content:flex-start;height:30px;width:100%;border:0;border-radius:6px;background:none;color:inherit;font:13px -apple-system,sans-serif;text-align:left;padding:0 8px;cursor:pointer;display:flex;align-items:center;gap:8px}.vxs-pop button:hover,.vxs-pop a:hover{background:rgba(128,128,128,.14)}.vxs-pop a{height:30px;border-radius:6px;color:inherit;font:13px -apple-system,sans-serif;padding:0 8px;display:flex;align-items:center;gap:8px;text-decoration:none}.vxs-pop hr{width:100%;border:0;border-top:1px solid rgba(128,128,128,.22);margin:4px 0}.vxs-pop small{font-size:11.5px;color:#8a8f98;padding:2px 8px}.vxs-pop textarea{width:340px;height:160px;font:12px/1.4 ui-monospace,Menlo,monospace;border:1px solid rgba(128,128,128,.3);border-radius:6px;background:transparent;color:inherit;padding:6px}'
      + '.vxs-sw{display:inline-block;width:14px;height:14px;border-radius:3px;border:1px solid rgba(0,0,0,.15)}'
      + '.vxs-show{position:fixed;inset:0;z-index:2000;background:#000;display:flex;align-items:center;justify-content:center;cursor:pointer}.vxs-show .vxs-frame{box-shadow:none;border-radius:0}.vxs-count{position:absolute;right:14px;bottom:10px;color:rgba(255,255,255,.5);font:12px -apple-system,sans-serif}.vxs-x{position:absolute;right:12px;top:10px;color:#fff;background:rgba(255,255,255,.12);border:0;border-radius:8px;height:30px;padding:0 10px;font:13px -apple-system,sans-serif;cursor:pointer;opacity:.6}.vxs-x.fs{right:72px}'
      + '.vxs-shownotes{position:absolute;left:50%;bottom:34px;transform:translateX(-50%);width:min(900px,86vw);max-height:32vh;overflow:auto;padding:14px 18px;border-radius:12px;background:rgba(20,20,22,.88);color:#f2f2f2;font:20px/1.45 -apple-system,sans-serif;white-space:pre-wrap;cursor:default}'
      + '.vxs-tools .vxs-sl{font-size:12px;color:#8a8f98;padding:0 2px 0 6px}'
      + '.vxs-card{position:absolute;inset:14px 14% auto;aspect-ratio:16/9;container-type:inline-size;overflow:hidden;border-radius:4px;box-shadow:0 1px 6px rgba(0,0,0,.14)}.vxs-card div{position:absolute;overflow:hidden;line-height:1.2;white-space:pre-wrap;word-break:break-word}'
      + '@media (max-width:760px){.vxd-panel.vxd-wide{width:100vw}.vxs-main{flex-direction:column}.vxs-center{order:1}.vxs-strip{order:2;width:auto;height:66px;flex:none;display:flex;gap:6px;overflow-x:auto;overflow-y:hidden;padding:6px;border-right:0;border-top:1px solid rgba(128,128,128,.18)}.vxs-th{margin:0;flex:none}.vxs-th>span{display:none}.vxs-new{width:auto;height:44px;padding:0 10px;flex:none}.vxs-side{display:none}.vxs-stage{padding:10px}.vxs-notes textarea{height:44px}}';
    // The presenter view's window: the slide now, the next one, the notes and the time.
    const PRESENTER_CSS = 'html,body{margin:0;height:100%;background:#16171a}.vxp{position:fixed;inset:0;display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);grid-template-rows:auto minmax(0,1fr) auto;gap:14px 18px;padding:16px 18px;box-sizing:border-box;background:#16171a;color:#eceef2;font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}'
      + '.vxp header{grid-column:1/3;display:flex;align-items:center;gap:18px}.vxp header b{font:600 30px/1 ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}.vxp header span{color:#a3a7b0}.vxp header i{flex:1}'
      + '.vxp button{height:34px;padding:0 14px;border:1px solid rgba(255,255,255,.18);border-radius:8px;background:rgba(255,255,255,.06);color:inherit;font:inherit;cursor:pointer}.vxp button:hover{background:rgba(255,255,255,.14)}.vxp button:disabled{opacity:.35;cursor:default}'
      + '.vxp .now{display:flex;align-items:center;justify-content:center;min-height:0}.vxp .side{display:flex;flex-direction:column;gap:12px;min-height:0}.vxp h3{margin:0;font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:#a3a7b0}'
      + '.vxp .next{flex:none}.vxp .next .vxs-frame{box-shadow:none;outline:1px solid rgba(255,255,255,.16)}.vxp .notes{flex:1;min-height:0;overflow:auto;font-size:22px;line-height:1.5;white-space:pre-wrap;color:#f4f5f7}.vxp .notes.none{color:#80848d;font-size:15px}'
      + '.vxp footer{grid-column:1/3;display:flex;gap:8px;align-items:center}.vxp footer span{flex:1;color:#a3a7b0}.vxp .end{color:#ff9b8f}';
    function ensureSlidesStyle() {
      ensureDocStyle();
      if (document.getElementById('vxs-style')) return;
      const style = document.createElement('style'); style.id = 'vxs-style'; style.textContent = SLIDES_CSS; document.head.appendChild(style);
    }
    const SFONTS = {sans: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif', serif: 'ui-serif,Georgia,"Times New Roman",serif', mono: 'ui-monospace,SFMono-Regular,Menlo,monospace',
      grotesk: '"Helvetica Neue",Helvetica,Arial,-apple-system,"Segoe UI",sans-serif', rounded: 'ui-rounded,"SF Pro Rounded","Nunito","Segoe UI",-apple-system,sans-serif'};
    const LAYOUT_NAMES = [['title', 'Title'], ['title_body', 'Title and body'], ['two_column', 'Two columns'], ['section', 'Section'], ['quote', 'Quote'], ['stats', 'Big numbers'], ['cards', 'Cards'], ['image', 'Image'], ['chart', 'Chart'], ['blank', 'Blank']];
    const BG_NAMES = [['default', 'Theme background'], ['invert', 'Inverted'], ['accent', 'Accent'], ['muted', 'Muted']];
    const TRANSITION_NAMES = [['none', 'No transition'], ['fade', 'Fade'], ['push', 'Push']];
    const HEADING_ROLES = ['title', 'subtitle', 'quote', 'stat', 'card'];
    // The width of a deck's slides: 1600 (16:9) or 1200 (4:3); the height is always 900 (slides.js deckW).
    const deckWOf = (d) => (d?.size === '4:3' ? 1200 : 1600);
    const SIZES = [14, 18, 20, 24, 28, 32, 36, 40, 48, 56, 60, 72, 80, 96, 120, 144];
    const sid = (p) => p + Math.random().toString(16).slice(2, 12).padEnd(10, '0');
    const fillOf = (v, look) => (v === 'accent' ? look.accent : v === 'primary' ? look.primary : v === 'muted' ? look.muted : v);
    // Colours as slides.js computes them: mixes and WCAG contrast.
    const rgbOf = (hex) => { let v = String(hex || '#000000').slice(1); if (v.length === 3) v = v.split('').map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) || 0); };
    const mixOf = (a, b, t) => { const x = rgbOf(a), y = rgbOf(b); return '#' + x.map((v, i) => Math.round(Math.max(0, Math.min(255, v + (y[i] - v) * t))).toString(16).padStart(2, '0')).join(''); };
    const lumOf = (hex) => { const c = rgbOf(hex).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
    const contrastOf = (a, b) => { const x = lumOf(a), y = lumOf(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const inkOf = (bg) => (contrastOf(bg, '#ffffff') >= contrastOf(bg, '#161616') ? '#ffffff' : '#161616');
    // How the deck looks: its theme, or its design system over it (as slides.js deckLook).
    const lookOf = (theme, system) => {
      const t = theme || {bg: '#ffffff', fg: '#1f1f1f', accent: '#2a62d1', font: 'sans'};
      if (!system?.colors) return {name: t.name, bg: t.bg, fg: t.fg, accent: t.accent, primary: t.fg, muted: mixOf(t.bg, t.fg, 0.07), soft: mixOf(t.fg, t.bg, 0.32), body: SFONTS[t.font] || SFONTS.sans, heading: SFONTS[t.heading || t.font] || SFONTS.sans, radius: 24, system: null};
      const c = system.colors; const fam = (n) => (n ? n + ',' + SFONTS.sans : SFONTS.sans);
      const bg = c.background || t.bg, fg = c.text || t.fg;
      return {name: t.name, bg, fg, accent: c.accent || t.accent, primary: c.primary || c.text || t.fg, muted: c.muted || mixOf(bg, fg, 0.07), soft: mixOf(fg, bg, 0.32), body: fam(system.fonts?.body), heading: fam(system.fonts?.heading || system.fonts?.body), radius: (Number(system.radius) || 0) * 2, system: system.name};
    };
    // One slide's look: the deck's, or its own background (invert, accent, muted, #hex) with colours that read on it (slides.js slideLook).
    const slideLookOf = (look, slide) => {
      const bg = slide?.bg;
      if (!bg || bg === 'default') return look;
      if (bg === 'muted') return {...look, bg: look.muted, muted: mixOf(look.muted, look.fg, 0.08)};
      const b = bg === 'invert' ? look.fg : bg === 'accent' ? look.accent : bg;
      const f = bg === 'invert' ? look.bg : contrastOf(look.fg, b) >= 4.5 ? look.fg : contrastOf(look.bg, b) >= 4.5 ? look.bg : inkOf(b);
      const accent = bg !== 'accent' && contrastOf(look.accent, b) >= 3 ? look.accent : f;
      return {...look, bg: b, fg: f, primary: contrastOf(look.primary, b) >= 4.5 ? look.primary : f, accent, muted: mixOf(b, f, 0.1), soft: mixOf(f, b, 0.3)};
    };
    // The colour of an element's text: its own, or its role's (slides.js textColor).
    const textColorOf = (e, look) => {
      const c = e.style?.color;
      if (c) return fillOf(c, look);
      if (e.role === 'stat') return look.accent;
      if (e.role === 'caption') return look.soft;
      if ((e.role === 'title' || e.role === 'card') && look.system) return look.primary;
      return undefined;
    };
    // The click steps of a slide built step by step (slide.build). The title and subtitle, and lines,
    // show at once; every other element is a step, each line of a list its own step; what sits on a
    // shape shows with the shape, and a caption with the big number above it. {map: {id: step or
    // [step per list line]}, count}; step 0 shows only what shows at once.
    function buildSteps(slide) {
      const map = {}; let n = 0;
      if (!slide?.build) return {map, count: 0};
      const boxes = []; let prev = null;
      for (const e of slide.elements) {
        const st = e.style || {};
        if (e.role === 'title' || e.role === 'subtitle' || (e.kind === 'shape' && st.shape === 'line')) { prev = e; continue; }
        const host = boxes.find((b) => e.x >= b.x - 2 && e.y >= b.y - 2 && e.x + e.w <= b.x + b.w + 2 && e.y + e.h <= b.y + b.h + 2);
        if (host) map[e.id] = host.step;
        else if (e.role === 'caption' && prev?.role === 'stat' && typeof map[prev.id] === 'number') map[e.id] = map[prev.id];
        else if (e.kind === 'text' && st.list) { const lines = String(e.text || '').split('<br>').filter((l) => plainOf(l).trim()); map[e.id] = lines.length ? lines.map(() => ++n) : ++n; }
        else { map[e.id] = ++n; if (e.kind === 'shape' && st.shape !== 'arrow') boxes.push({x: e.x, y: e.y, w: e.w, h: e.h, step: n}); }
        prev = e;
      }
      return {map, count: n};
    }
    // Which video a link plays, and its player and poster (as slides.js videoInfo).
    const videoOf = (src) => {
      let u; try { u = new URL(String(src || '')); } catch { return null; }
      if (u.protocol !== 'https:') return null;
      const host = u.hostname.replace(/^www\.|^m\./, '');
      const yt = host === 'youtu.be' ? u.pathname.slice(1) : /(^|\.)youtube(-nocookie)?\.com$/.test(host) ? (u.searchParams.get('v') || (/^\/(?:embed|shorts|live)\/([^/?]+)/.exec(u.pathname) || [])[1] || '') : '';
      if (yt && /^[A-Za-z0-9_-]{6,20}$/.test(yt)) return {provider: 'youtube', embed: 'https://www.youtube-nocookie.com/embed/' + yt, poster: 'https://i.ytimg.com/vi/' + yt + '/hqdefault.jpg'};
      const vm = /(^|\.)vimeo\.com$/.test(host) ? (/^\/(?:video\/)?(\d{4,12})/.exec(u.pathname) || [])[1] : null;
      if (vm) return {provider: 'vimeo', embed: 'https://player.vimeo.com/video/' + vm, poster: ''};
      if (/\.(mp4|webm|m4v|mov)$/i.test(u.pathname)) return {provider: 'file', embed: u.href, poster: ''};
      return null;
    };
    const ICON = (d, extra) => h('svg', {width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true'}, h('path', {d}), extra || null);
    const SICONS = {
      text: 'M5 6V4h14v2M12 4v16M9 20h6',
      image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9.5a1.5 1.5 0 1 0 0-.01',
      video: 'M3 6h13v12H3zM16 10l5-3v10l-5-3',
      table: 'M3 5h18v14H3zM3 10h18M3 15h18M9 5v14M15 5v14',
      rail: 'M4 4h5v16H4zM12 5h8M12 9h8M12 13h8M12 17h5',
      deck: 'M4 5h16v11H4zM12 16v4M8 20h8',
      shape: 'M4 13h7v7H4zM17.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM14 20l3.5-6 3.5 6z',
      comment: 'M4 5h16v11H9l-5 4z',
    };
    const hex6 = (c) => (/^#[0-9a-f]{3}$/i.test(c) ? '#' + c.slice(1).split('').map((x) => x + x).join('') : c);
    const plainOf = (html) => { const d = document.createElement('div'); d.innerHTML = String(html || '').replace(/<br>/g, '\n'); return d.textContent || ''; };
    const reid = (slide) => ({...structuredClone(slide), id: sid('s'), elements: slide.elements.map((e) => ({...structuredClone(e), id: sid('e')}))});

    // One element, drawn in the 1600 x 900 space (live: a video plays, as in Present).
    // reveal (presenting a slide built step by step): the element's step, or its list lines' steps, against the step shown.
    function SlideEl({e, look, charts, editable, selected, hot, editing, live, reveal, onDown, onEdit, onText, onRows}) {
      const st = e.style || {};
      const color = textColorOf(e, look);
      const box = {left: e.x, top: e.y, width: e.w, height: e.h, fontSize: st.size || 32, fontWeight: st.bold ? 700 : undefined, fontStyle: st.italic ? 'italic' : undefined, color, textAlign: st.align || 'left',
        fontFamily: HEADING_ROLES.includes(e.role) ? look.heading : undefined, ...(e.role === 'stat' ? {lineHeight: 1.05, letterSpacing: '-.02em'} : {}),
        justifyContent: ({top: 'flex-start', middle: 'center', bottom: 'flex-end'})[st.valign || (e.kind === 'shape' ? 'middle' : 'top')]};
      const hidden = reveal && typeof reveal.at === 'number' && reveal.at > reveal.step;
      if (e.kind === 'text' && st.fill) box.background = fillOf(st.fill, look);
      if (e.kind === 'shape' && st.shape !== 'arrow') {
        const bg = fillOf(st.fill, look) || look.accent;
        if (st.shape === 'line') { box.borderTop = Math.max(2, Math.round(e.h / 8)) + 'px solid ' + bg; box.height = Math.max(4, e.h); }
        else { box.background = bg; if (st.shape === 'ellipse') box.borderRadius = '50%'; if (st.shape === 'round') box.borderRadius = look.radius; }
      }
      if (e.kind === 'video') box.borderRadius = look.radius / 2;
      const cls = 'vxs-el' + (e.kind === 'text' || (e.kind === 'shape' && st.shape !== 'arrow') ? ' t' : '') + (selected ? ' sel' : '') + (hot ? ' hot' : '') + (hidden ? ' hid' : '');
      const handles = selected && editable && !editing ? ['nw', 'ne', 'sw', 'se'].map((k) => h('span', {key: k, className: 'vxs-h ' + k, onPointerDown: (ev) => onDown(ev, e, k)})) : null;
      let body = null;
      if (e.kind === 'image') body = e.src ? h('img', {src: e.src, alt: e.alt || ''}) : h('div', {className: 'ph', style: {margin: 'auto', fontSize: 28}}, 'Image');
      else if (e.kind === 'chart') body = charts?.[e.id] ? h('div', {style: {width: '100%', height: '100%', color: look.fg}, dangerouslySetInnerHTML: {__html: charts[e.id]}}) : h('div', {className: 'ph', style: {margin: 'auto', fontSize: 28}}, 'Chart');
      else if (e.kind === 'video') {
        const v = videoOf(e.src);
        if (!v) body = h('div', {className: 'ph', style: {margin: 'auto', fontSize: 28}}, 'Video');
        else if (live) body = v.provider === 'file' ? h('video', {src: e.src, controls: true, preload: 'metadata', playsInline: true, style: {width: '100%', height: '100%', background: '#000'}, onClick: (ev) => ev.stopPropagation()})
          : h('iframe', {src: v.embed, title: e.alt || 'Video', allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowFullScreen: true, style: {width: '100%', height: '100%', border: 0, background: '#000'}});
        else body = h('div', {className: 'vxs-vid', style: v.poster ? {backgroundImage: 'url("' + v.poster + '")'} : undefined},
          v.provider === 'file' ? h('video', {src: e.src + '#t=0.5', preload: 'metadata', muted: true, playsInline: true}) : null,
          h('div', {className: 'vxs-play'}, h('span', null, h('svg', {width: 54, height: 54, viewBox: '0 0 24 24', 'aria-hidden': 'true'}, h('path', {d: 'M8 5v14l11-7z', fill: '#fff'})))));
      } else if (e.kind === 'table') {
        body = editing ? h(EditTable, {rows: e.rows || [], header: Boolean(st.header), onDone: onRows})
          : h('table', null, h('tbody', null, (e.rows || []).map((r, i) => h('tr', {key: i}, r.map((c, j) => h(i === 0 && st.header ? 'th' : 'td', {key: j, dangerouslySetInnerHTML: {__html: c}}))))));
      } else if (e.kind === 'shape' && st.shape === 'arrow') {
        const stroke = fillOf(st.fill, look) || look.accent;
        // As slides.js arrowGeometry.
        const t = Math.max(3, Math.round(Math.min(e.h, 60) / 6)); const head = Math.min(e.w / 2, t * 4); const y = e.h / 2;
        body = h('svg', {viewBox: '0 0 ' + e.w + ' ' + e.h, preserveAspectRatio: 'none', style: {overflow: 'visible'}},
          h('path', {d: 'M0 ' + y + 'H' + (e.w - head * 0.8), stroke, strokeWidth: t, strokeLinecap: 'round', fill: 'none'}),
          h('path', {d: 'M' + (e.w - head) + ' ' + (y - head * 0.6) + 'L' + e.w + ' ' + y + 'L' + (e.w - head) + ' ' + (y + head * 0.6) + 'Z', fill: stroke}));
      }
      else if (editing) body = h(EditText, {html: e.text || '', onDone: onText});
      else if (!plainOf(e.text).trim()) body = editable && e.kind === 'text' ? h('div', {className: 'ph'}, e.role === 'title' ? 'Click to add title' : e.role === 'subtitle' ? 'Click to add subtitle' : 'Click to add text') : null;
      else if (st.list) {
        const items = String(e.text).split('<br>').filter((l) => plainOf(l).trim());
        const lineAt = Array.isArray(reveal?.at) ? reveal.at : null;
        body = h(st.list === 'number' ? 'ol' : 'ul', null, items.map((l, i) => h('li', {key: i, className: lineAt && lineAt[i] > reveal.step ? 'hid' : undefined, dangerouslySetInnerHTML: {__html: l}})));
      } else body = h('div', {dangerouslySetInnerHTML: {__html: e.text}});
      const editableKind = e.kind === 'text' || e.kind === 'table' || (e.kind === 'shape' && st.shape !== 'arrow' && st.shape !== 'line');
      return h('div', {className: cls, style: box, 'data-el': e.id, 'data-kind': e.kind,
        onPointerDown: editable && !editing ? (ev) => onDown(ev, e, null) : undefined,
        onDoubleClick: editable && editableKind ? (ev) => { ev.stopPropagation(); onEdit(e.id); } : undefined}, body, handles);
    }
    // A table edited in place, cell by cell; its rows go back when the focus leaves it.
    function EditTable({rows, header, onDone}) {
      const ref = useRef(null);
      useEffect(() => { const c = ref.current?.querySelector('[contenteditable]'); if (c) c.focus(); }, []);
      const collect = () => [...(ref.current?.querySelectorAll('tr') || [])].map((tr) => [...tr.children].map((td) => td.innerHTML.replace(/<div>/g, '<br>').replace(/<\/div>/g, '').replace(/^<br>/, '').replace(/&nbsp;/g, ' ')));
      return h('table', {ref, onPointerDown: (ev) => ev.stopPropagation(), onBlur: (ev) => { if (ref.current && ev.relatedTarget && ref.current.contains(ev.relatedTarget)) return; onDone(collect()); }},
        h('tbody', null, rows.map((r, i) => h('tr', {key: i}, r.map((c, j) => h(i === 0 && header ? 'th' : 'td', {key: j},
          h('div', {contentEditable: true, suppressContentEditableWarning: true, dangerouslySetInnerHTML: {__html: c}, onKeyDown: (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.currentTarget.blur(); } }})))))));
    }
    // Text edited in place: the DOM keeps what is typed; the HTML goes back on blur.
    function EditText({html, onDone}) {
      const ref = useRef(null);
      useEffect(() => {
        const el = ref.current; if (!el) return;
        el.innerHTML = html; el.focus();
        const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
        const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
      }, []);
      const done = () => onDone(String(ref.current?.innerHTML || '').replace(/<div>/g, '<br>').replace(/<\/div>/g, '').replace(/^<br>/, '').replace(/&nbsp;/g, ' '));
      return h('div', {ref, contentEditable: true, suppressContentEditableWarning: true, onBlur: done, onPointerDown: (ev) => ev.stopPropagation(),
        onKeyDown: (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.currentTarget.blur(); } if ((ev.metaKey || ev.ctrlKey) && ['b', 'i', 'u'].includes(ev.key.toLowerCase())) { ev.preventDefault(); document.execCommand({b: 'bold', i: 'italic', u: 'underline'}[ev.key.toLowerCase()]); } },
        onPaste: (ev) => { const t = ev.clipboardData?.getData('text/plain'); if (t == null) return; ev.preventDefault(); document.execCommand('insertText', false, t); }});
    }
    // A whole slide at a scale, in its own look (its background): the stage, the filmstrip, Present,
    // the presenter view and the history preview draw this. width: 1600 (16:9) or 1200 (4:3). step:
    // presenting a slide built step by step, the click step shown (undefined shows everything).
    function SlideView({slide, look: deckLook, charts, scale, width = 1600, step, editable = false, live = false, sel = null, hot = null, editing = null, onDown, onEdit, onText, onRows, onBack}) {
      if (slide.html) return h(HtmlSlide, {slide, ctx: deckLook.html, width: width * scale, height: 900 * scale, editable, editing: editing === slide.id, onEdit: () => onEdit?.(slide.id), onHtml: (html) => onText?.(slide.id, html)});
      const look = slideLookOf(deckLook, slide);
      const steps = step === undefined ? null : buildSteps(slide).map;
      return h('div', {className: 'vxs-frame', style: {width: width * scale, height: 900 * scale}},
        h('div', {className: 'vxs-slide' + (editable ? ' vxs-ed' : ''), style: {width, transform: 'scale(' + scale + ')', background: look.bg, color: look.fg, fontFamily: look.body, '--vxs-accent': look.accent}, onPointerDown: editable ? onBack : undefined},
          slide.elements.map((e) => h(SlideEl, {key: e.id, e, look, charts, editable, live, reveal: steps && steps[e.id] !== undefined ? {at: steps[e.id], step} : null, selected: sel === e.id, hot: hot === e.id, editing: editing === e.id, onDown, onEdit, onText: (html) => onText(e.id, html), onRows: (rows) => onRows?.(e.id, rows)}))));
    }
    // ------------------------------------------------ HTML slides (a deck drawn by its design system)
    // A slide with `html` is one <section> drawn by the browser with the design system's CSS and fonts
    // (kit.css), the deck's CSS and the frame around every slide (slides-html.js slideDocument, which
    // this mirrors). It sits in a frame without scripts (sandbox), at the system's canvas size, scaled.
    const HS_DS = /ds:([^\s'"()<>\\]+)/g;
    const hsResolve = (text, to) => String(text ?? '').replace(HS_DS, (m, p) => to(p) ?? m);
    const hsEsc = (v) => String(v).replace(/[&<>"]/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);
    const hsFramed = (frame, html, {n, count, title}) => (frame || '{{slide}}').replace(/\{\{nn\}\}/g, String(n).padStart(2, '0')).replace(/\{\{n\}\}/g, String(n)).replace(/\{\{count\}\}/g, String(count)).replace(/\{\{title\}\}/g, hsEsc(title || '')).replace('{{slide}}', () => html);
    const hsShown = (html) => String(html ?? '').replace(/^<section\b([^>]*)>/i, (m, attrs) => (/\sclass\s*=\s*"/i.test(attrs)
      ? '<section' + attrs.replace(/\sclass\s*=\s*"([^"]*)"/i, (_x, c) => ' class="' + [...new Set((c + ' active current').split(/\s+/).filter(Boolean))].join(' ') + '"') + '>'
      : '<section class="active current"' + attrs + '>'));
    const hsCanvas = (ctx) => ctx?.kit?.canvas || (ctx?.size === '4:3' ? {w: 1440, h: 1080} : {w: 1920, h: 1080});
    function htmlSlideDoc(ctx, slide, to, extraHead = '') {
      const {w, h: hh} = hsCanvas(ctx);
      const n = (ctx?.index?.get(slide.id) ?? 0) + 1;
      const body = hsFramed(ctx?.frame, hsShown(slide.html), {n, count: ctx?.count || 1, title: ctx?.title});
      return '<!DOCTYPE html><html><head><meta charset="utf-8">'
        + '<style>html,body{margin:0;padding:0;width:' + w + 'px;height:' + hh + 'px;overflow:hidden}body{position:relative;-webkit-font-smoothing:antialiased}[contenteditable]{outline:none}</style>'
        + (ctx?.kit?.css ? '<style data-vx-system>' + hsResolve(ctx.kit.css, to) + '</style>' : '')
        + (ctx?.css ? '<style data-vx-deck>' + hsResolve(ctx.css, to) + '</style>' : '')
        + extraHead + '</head><body>' + hsResolve(body, to) + '</body></html>';
    }
    const hsUrl = (ctx) => (p) => (ctx?.kit?.base ? ctx.kit.base + encodeURIComponent(p) : null);
    // What runs past the slide, or past the box that clips it: the agent's checks (POST /slides/measure).
    function hsMeasure(doc, w, hh) {
      const out = [];
      const sec = doc.querySelector('section'); if (!sec) return out;
      const text = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();
      const win = doc.defaultView;
      for (const el of [sec, ...sec.querySelectorAll('*')]) {
        if (out.length >= 6) break;
        const t = text(el); if (!t) continue;
        const own = [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
        const r = el.getBoundingClientRect();
        if (own && r.width && (r.right > w + 2 || r.bottom > hh + 2)) { out.push('text runs past the slide: "' + t.slice(0, 60) + '"'); continue; }
        const st = win.getComputedStyle(el);
        if (/hidden|clip/.test(st.overflow + st.overflowY + st.overflowX) && (el.scrollHeight > el.clientHeight + 4 || el.scrollWidth > el.clientWidth + 4) && el !== sec) out.push('text is cut off in its box: "' + t.slice(0, 60) + '"');
      }
      return out;
    }
    function HtmlSlide({slide, ctx, width, height, editable = false, editing = false, onEdit, onHtml}) {
      const canvas = hsCanvas(ctx);
      const k = Math.min(width / canvas.w, height / canvas.h);
      const ref = useRef(null);
      const before = useRef(null);
      const doc = useMemo(() => htmlSlideDoc(ctx, slide, hsUrl(ctx)), [slide.html, slide.id, ctx?.kit?.css, ctx?.kit?.base, ctx?.css, ctx?.frame, ctx?.count, ctx?.title, ctx?.index?.get(slide.id)]);
      const measure = () => {
        if (!ctx?.onMeasure) return;
        const d = ref.current?.contentDocument; if (!d) return;
        const run = () => { try { ctx.onMeasure(slide.id, hsMeasure(d, canvas.w, canvas.h)); } catch { /* the frame went away */ } };
        if (d.fonts?.ready) d.fonts.ready.then(run, run); else run();
      };
      // Text edited in place: the section becomes editable; when editing ends, its markup is saved.
      useEffect(() => {
        const d = ref.current?.contentDocument; const sec = d?.querySelector('section');
        if (!editing || !sec) return undefined;
        before.current = {cls: sec.getAttribute('class')};
        sec.setAttribute('contenteditable', 'true'); sec.focus();
        return () => {
          if (!sec.isConnected) return;
          sec.removeAttribute('contenteditable');
          const orig = String(slide.html).match(/^<section\b[^>]*\sclass\s*=\s*"([^"]*)"/i);
          if (orig) sec.setAttribute('class', orig[1]); else sec.removeAttribute('class');
          const html = sec.outerHTML;
          sec.setAttribute('class', before.current?.cls || '');
          onHtml?.(html);
        };
      }, [editing]);
      return h('div', {className: 'vxs-frame', style: {width, height, background: '#000'}, 'data-testid': 'slides-html', 'data-slide-id': slide.id, onDoubleClick: editable && !editing ? (ev) => { ev.stopPropagation(); onEdit?.(); } : undefined, onPointerDown: editing ? (ev) => ev.stopPropagation() : undefined},
        h('iframe', {ref, srcDoc: doc, sandbox: 'allow-same-origin', title: 'Slide ' + ((ctx?.index?.get(slide.id) ?? 0) + 1), tabIndex: -1, onLoad: measure,
          style: {position: 'absolute', left: (width - canvas.w * k) / 2, top: (height - canvas.h * k) / 2, width: canvas.w, height: canvas.h, border: 0, transform: 'scale(' + k + ')', transformOrigin: '0 0', pointerEvents: editing ? 'auto' : 'none', background: '#fff'}}),
        editable && !editing ? h('div', {style: {position: 'absolute', inset: 0}, title: 'Double click to edit the text'}) : null);
    }
    // The deck's look with what HTML slides need: the design system kit, the deck CSS and frame, numbering.
    const withHtml = (look, d, kit, title, onMeasure) => (d?.slides?.some((x) => x.html)
      ? {...look, html: {kit, css: d.css || '', frame: d.frame || '', size: d.size, count: d.slides.length, title, index: new Map(d.slides.map((x, i) => [x.id, i])), onMeasure}}
      : look);
    // Each HTML slide as a JPEG picture (the export): the document with its files inlined, drawn
    // through an SVG foreignObject on a canvas. Null where the browser will not (Safari taints it).
    const hsFiles = new Map();
    async function hsDataUrl(url) {
      if (!hsFiles.has(url)) hsFiles.set(url, (async () => {
        const r = await fetch(url, {credentials: 'same-origin'}); if (!r.ok) return null;
        const b = await r.blob();
        return await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result)); fr.onerror = () => ok(null); fr.readAsDataURL(b); });
      })().catch(() => null));
      return hsFiles.get(url);
    }
    async function htmlSlidePictures(d, ctx, outW) {
      const to = hsUrl(ctx);
      const paths = new Set();
      for (const t of [ctx?.kit?.css, d.css, d.frame, ...d.slides.map((x) => x.html)]) for (const m of String(t ?? '').matchAll(HS_DS)) paths.add(m[1]);
      const data = {};
      await Promise.all([...paths].map(async (p) => { const u = to(p); if (u) data[p] = await hsDataUrl(u); }));
      const {w, h: hh} = hsCanvas(ctx);
      const outH = Math.round(outW * hh / w);
      const out = {};
      for (const x of d.slides) {
        if (!x.html) continue;
        try {
          const html = htmlSlideDoc(ctx, x, (p) => data[p] ?? null);
          const dom = new DOMParser().parseFromString(html, 'text/html');
          const xml = new XMLSerializer().serializeToString(dom.documentElement);
          const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + hh + '"><foreignObject x="0" y="0" width="' + w + '" height="' + hh + '">' + xml + '</foreignObject></svg>';
          const img = new Image();
          await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
          await new Promise((ok) => setTimeout(ok, 60));
          const c = document.createElement('canvas'); c.width = outW; c.height = outH;
          const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, outW, outH); g.drawImage(img, 0, 0, outW, outH);
          out[x.id] = c.toDataURL('image/jpeg', 0.9);
        } catch { return null; }
      }
      return out;
    }
    // Each HTML slide as PowerPoint shapes (the .pptx export, slides-export.js cleanShapes): the slide
    // is drawn in a hidden frame with its files inlined, then walked in painting order. Text becomes
    // runs with the font, size, weight, colour, spacing and capitals the browser used, placed where its
    // lines landed; boxes become shapes (solid or gradient fill, border, corners); pictures and CSS
    // backgrounds become pictures cropped as shown. What is left (shadows, pseudo elements, filters)
    // is drawn once more without the rest and comes as one transparent picture under it.
    async function hsInline(d, ctx) {
      const to = hsUrl(ctx);
      const paths = new Set();
      for (const t of [ctx?.kit?.css, d.css, d.frame, ...d.slides.map((x) => x.html)]) for (const m of String(t ?? '').matchAll(HS_DS)) paths.add(m[1]);
      const data = {};
      await Promise.all([...paths].map(async (p) => { const u = to(p); if (u) data[p] = await hsDataUrl(u); }));
      return data;
    }
    const hsSplit = (v) => { const out = []; let depth = 0, cur = ''; for (const ch of String(v ?? '')) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { out.push(cur.trim()); cur = ''; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; };
    function hsColorReader() {
      const c = document.createElement('canvas'); c.width = c.height = 1;
      const g = c.getContext('2d', {willReadFrequently: true});
      const seen = new Map();
      return (v) => {
        const key = String(v ?? '').trim();
        if (!key || key === 'transparent' || key === 'none') return null;
        if (!seen.has(key)) {
          g.clearRect(0, 0, 1, 1); g.fillStyle = '#000'; g.fillStyle = key;
          let out = null;
          if (g.fillStyle !== '#000000' || /^(#000|#000000|black|rgba?\(\s*0[\s,]+0[\s,]+0)/i.test(key)) {
            g.fillRect(0, 0, 1, 1);
            const [r, gg, b, a] = g.getImageData(0, 0, 1, 1).data;
            // A colour painted with little alpha loses its channels: read it from a solid copy.
            let rgb = [r, gg, b];
            if (a && a < 250) { g.clearRect(0, 0, 1, 1); g.globalAlpha = 1; g.fillStyle = key; g.globalCompositeOperation = 'copy'; g.fillRect(0, 0, 1, 1); g.globalCompositeOperation = 'source-over'; const p = g.getImageData(0, 0, 1, 1).data; if (p[3]) rgb = [p[0] * 255 / p[3], p[1] * 255 / p[3], p[2] * 255 / p[3]]; }
            const m = key.match(/(?:rgba?|hsla?)\([^)]*[,/]\s*([\d.]+%?)\s*\)$/i) || key.match(/\/\s*([\d.]+%?)\s*\)$/);
            const alpha = m ? (m[1].endsWith('%') ? parseFloat(m[1]) / 100 : parseFloat(m[1])) : a / 255;
            out = alpha > 0.004 ? {c: '#' + rgb.map((x) => Math.round(Math.min(255, x)).toString(16).padStart(2, '0')).join(''), a: Math.round(Math.min(1, alpha) * 1000) / 1000} : null;
          }
          seen.set(key, out);
        }
        return seen.get(key);
      };
    }
    function hsGradient(v, colorOf) {
      const m = String(v ?? '').match(/^(repeating-)?(linear|radial)-gradient\((.*)\)$/s);
      if (!m || m[1]) return null;
      const parts = hsSplit(m[3]);
      let ang = 180;
      if (m[2] === 'linear' && parts.length && !colorOf(parts[0].replace(/\s+-?[\d.]+(%|px)$/, ''))) {
        const p = parts.shift().trim();
        const deg = p.match(/^(-?[\d.]+)(deg|turn|rad|grad)$/);
        if (deg) ang = deg[2] === 'turn' ? deg[1] * 360 : deg[2] === 'rad' ? deg[1] * 180 / Math.PI : deg[2] === 'grad' ? deg[1] * 0.9 : Number(deg[1]);
        else { const to = p.replace(/^to\s+/, ''); ang = ({top: 0, right: 90, bottom: 180, left: 270, 'top right': 45, 'right top': 45, 'bottom right': 135, 'right bottom': 135, 'bottom left': 225, 'left bottom': 225, 'top left': 315, 'left top': 315})[to] ?? 180; }
      } else if (m[2] === 'radial' && parts.length && !colorOf(parts[0].replace(/\s+-?[\d.]+(%|px)$/, ''))) parts.shift();
      const stops = parts.map((p) => { const pos = p.match(/\s(-?[\d.]+)%$/); const c = colorOf(pos ? p.slice(0, pos.index) : p.replace(/\s+-?[\d.]+px$/, '')); return c ? {pos: pos ? Number(pos[1]) / 100 : null, ...c} : null; }).filter(Boolean);
      if (stops.length < 2) return null;
      stops.forEach((s, i) => { if (s.pos === null) s.pos = i === 0 ? 0 : i === stops.length - 1 ? 1 : null; });
      for (let i = 1; i < stops.length - 1; i++) if (stops[i].pos === null) { let j = i; while (stops[j].pos === null) j++; const a = stops[i - 1].pos, b = stops[j].pos; for (let t = i; t < j; t++) stops[t].pos = a + (b - a) * (t - i + 1) / (j - i + 1); }
      return {kind: m[2], ang, stops: stops.map((s) => [Math.min(1, Math.max(0, s.pos)), s.c, s.a])};
    }
    const hsImages = new Map();
    const hsImageSize = (src) => {
      if (!hsImages.has(src)) hsImages.set(src, new Promise((ok) => { const i = new Image(); i.onload = () => ok({w: i.naturalWidth, h: i.naturalHeight, img: i}); i.onerror = () => ok(null); i.src = src; }));
      return hsImages.get(src);
    };
    // Where an image is drawn for its box: CSS background-size/position or object-fit/position.
    function hsPlace(box, iw, ih, size, posX, posY) {
      let w, h;
      const s = String(size || 'auto').trim();
      if (s === 'cover' || s === 'contain') { const k = (s === 'cover' ? Math.max : Math.min)(box.w / iw, box.h / ih); w = iw * k; h = ih * k; }
      else if (s === 'fill') { w = box.w; h = box.h; }
      else {
        const [a, b = 'auto'] = s.split(/\s+/);
        const len = (v, of) => (v.endsWith('%') ? parseFloat(v) / 100 * of : v === 'auto' ? null : parseFloat(v));
        w = len(a, box.w); h = len(b, box.h);
        if (w == null && h == null) { w = iw; h = ih; } else if (w == null) w = iw * h / ih; else if (h == null) h = ih * w / iw;
      }
      const at = (v, free) => { v = String(v || '50%').trim(); if (v.endsWith('%')) return parseFloat(v) / 100 * free; if (v === 'left' || v === 'top') return 0; if (v === 'right' || v === 'bottom') return free; if (v === 'center') return free / 2; return parseFloat(v) || 0; };
      return {x: box.x + at(posX, box.w - w), y: box.y + at(posY, box.h - h), w, h};
    }
    function hsCrop(drawn, box) {
      const x0 = Math.max(drawn.x, box.x), y0 = Math.max(drawn.y, box.y), x1 = Math.min(drawn.x + drawn.w, box.x + box.w), y1 = Math.min(drawn.y + drawn.h, box.y + box.h);
      if (x1 - x0 < 0.5 || y1 - y0 < 0.5) return null;
      return {x: x0, y: y0, w: x1 - x0, h: y1 - y0, crop: {l: (x0 - drawn.x) / drawn.w, t: (y0 - drawn.y) / drawn.h, r: (drawn.x + drawn.w - x1) / drawn.w, b: (drawn.y + drawn.h - y1) / drawn.h}};
    }
    async function hsRaster(doc, w, hh, {png = true, outW = w} = {}) {
      const xml = new XMLSerializer().serializeToString(doc.documentElement);
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + hh + '"><foreignObject x="0" y="0" width="' + w + '" height="' + hh + '">' + xml + '</foreignObject></svg>';
      const img = new Image();
      await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
      await new Promise((ok) => setTimeout(ok, 60));
      const outH = Math.round(outW * hh / w);
      const c = document.createElement('canvas'); c.width = outW; c.height = outH;
      const g = c.getContext('2d', {willReadFrequently: true});
      if (!png) { g.fillStyle = '#ffffff'; g.fillRect(0, 0, outW, outH); }
      g.drawImage(img, 0, 0, outW, outH);
      return {canvas: c, g};
    }
    // One CSS background layer drawn alone at its box's size (a transparent PNG).
    async function hsLayer(box, layer, size, pos, repeat, radius) {
      try {
        const W = Math.max(1, Math.round(box.w)), Hh = Math.max(1, Math.round(box.h));
        const div = '<div xmlns="http://www.w3.org/1999/xhtml" style="width:' + W + 'px;height:' + Hh + 'px;background-image:' + hsEsc(layer) + ';background-size:' + hsEsc(size || 'auto') + ';background-position:' + hsEsc(pos) + ';background-repeat:' + hsEsc(repeat) + ';border-radius:' + hsEsc(radius || '0') + '"></div>';
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + Hh + '"><foreignObject x="0" y="0" width="' + W + '" height="' + Hh + '">' + div + '</foreignObject></svg>';
        const img = new Image();
        await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
        const k = Math.min(1, 2400 / Math.max(W, Hh));
        const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(W * k)); c.height = Math.max(1, Math.round(Hh * k));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        return c.toDataURL('image/png');
      } catch { return null; }
    }
    async function htmlSlideShapes(d, ctx) {
      const data = await hsInline(d, ctx);
      const {w, h: hh} = hsCanvas(ctx);
      const kx = (d.size === '4:3' ? 1200 : 1600) / w, ky = 900 / hh;
      const colorOf = hsColorReader();
      const media = {}, mediaKey = new Map();
      const keep = (url) => { if (!mediaKey.has(url)) { const k = 'm' + (mediaKey.size + 1); mediaKey.set(url, k); media[k] = url; } return mediaKey.get(url); };
      const asPicture = async (src) => {
        if (/^data:image\/(png|jpeg|gif);base64,/i.test(src)) return src;
        const got = await hsImageSize(src); if (!got) return null;
        const c = document.createElement('canvas'); c.width = Math.min(2400, got.w || 1); c.height = Math.round(c.width * (got.h || 1) / (got.w || 1));
        try { c.getContext('2d').drawImage(got.img, 0, 0, c.width, c.height); return c.toDataURL('image/png'); } catch { return null; }
      };
      const slides = {};
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-same-origin');
      frame.setAttribute('aria-hidden', 'true');
      frame.style.cssText = 'position:fixed;left:-30000px;top:0;width:' + w + 'px;height:' + hh + 'px;border:0;pointer-events:none';
      document.body.appendChild(frame);
      try {
        for (const x of d.slides) {
          if (!x.html) continue;
          try { slides[x.id] = await shapesOf(x); } catch { /* this slide is sent as a picture */ }
        }
      } finally { frame.remove(); }
      return {media, slides};

      async function shapesOf(slide) {
        await new Promise((ok) => { frame.onload = ok; frame.srcdoc = htmlSlideDoc(ctx, slide, (p) => data[p] ?? null); });
        const doc = frame.contentDocument, win = doc.defaultView;
        if (doc.fonts?.ready) await doc.fonts.ready;
        await Promise.all([...doc.images].map((i) => (i.decode ? i.decode().catch(() => null) : null)));
        const items = [];
        const U = (r) => ({x: r.x * kx, y: r.y * ky, w: r.w * kx, h: r.h * ky});
        const order = (el) => { const z = []; for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const s = win.getComputedStyle(n); if (s.position !== 'static' && s.zIndex !== 'auto') z.unshift(Number(s.zIndex) || 0); } return z; };
        const add = (el, item) => items.push({...item, z: order(el), n: items.length});
        const painted = [];
        const INLINE = (s) => s.display === 'inline' || s.display === 'contents';
        const SKIP = new Set(['SCRIPT', 'STYLE', 'HEAD', 'TITLE', 'META', 'LINK', 'TEMPLATE', 'NOSCRIPT']);
        const opacity = new Map();
        const alphaOf = (el) => { if (!el || el.nodeType !== 1) return 1; if (!opacity.has(el)) opacity.set(el, Number(win.getComputedStyle(el).opacity) * alphaOf(el.parentElement)); return opacity.get(el); };
        const fontOf = (s) => (hsSplit(s.fontFamily)[0] || '').replace(/^["']|["']$/g, '').trim();
        const GENERIC = {'sans-serif': 'Arial', serif: 'Georgia', monospace: 'Courier New', 'system-ui': 'Arial', 'ui-sans-serif': 'Arial', 'ui-serif': 'Georgia', 'ui-monospace': 'Courier New', cursive: 'Arial', fantasy: 'Arial'};
        const textGrad = (el, host) => {
          for (let n = el; n && n.nodeType === 1; n = n === host ? null : n.parentElement) {
            const s = win.getComputedStyle(n);
            if ((s.webkitBackgroundClip || s.backgroundClip) === 'text') { const g = hsSplit(s.backgroundImage).map((v) => hsGradient(v, colorOf)).find(Boolean); return g || (colorOf(s.backgroundColor) ? {kind: 'linear', ang: 90, stops: [[0, colorOf(s.backgroundColor).c, colorOf(s.backgroundColor).a], [1, colorOf(s.backgroundColor).c, colorOf(s.backgroundColor).a]]} : null); }
          }
          return null;
        };
        // One text block: its own text and that of its inline children, as paragraphs of runs.
        const textOf = (host, hs) => {
          const paras = [[]];
          const nodes = [];
          const walkInline = (node) => {
            for (const c of node.childNodes) {
              if (c.nodeType === 3) {
                if (!c.data) continue;
                const el = c.parentElement, s = win.getComputedStyle(el);
                const pre = /^(pre|pre-wrap|break-spaces)$/.test(s.whiteSpace);
                const parts = pre || s.whiteSpace === 'pre-line' ? c.data.split('\n') : [c.data];
                parts.forEach((t, i) => {
                  if (i) paras.push([]);
                  let text = pre ? t : t.replace(/\s+/g, ' ');
                  if (s.textTransform === 'lowercase') text = text.toLowerCase();
                  if (s.textTransform === 'capitalize') text = text.replace(/(^|\s)(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());
                  const fill = s.webkitTextFillColor && s.webkitTextFillColor !== s.color ? s.webkitTextFillColor : s.color;
                  const ink = colorOf(fill);
                  const grad = ink ? null : textGrad(el, host);
                  if (!ink && !grad) return;
                  const a = el.closest('a[href]');
                  const fam = fontOf(s);
                  paras.at(-1).push({s: text, f: GENERIC[fam] || fam, z: parseFloat(s.fontSize) * kx, b: (parseInt(s.fontWeight, 10) || 400) >= 600, i: /italic|oblique/.test(s.fontStyle),
                    u: /underline/.test(s.textDecorationLine || s.textDecoration), c: ink?.c ?? '#000000', ca: Math.round((ink?.a ?? 1) * alphaOf(el) * 1000) / 1000,
                    sp: s.letterSpacing === 'normal' ? 0 : parseFloat(s.letterSpacing) * kx || 0, cap: s.textTransform === 'uppercase' || s.fontVariantCaps === 'all-small-caps', grad, href: a ? a.href : null});
                });
                nodes.push(c);
              } else if (c.nodeType === 1 && !SKIP.has(c.tagName)) {
                if (c.tagName === 'BR') { paras.push([]); continue; }
                const s = win.getComputedStyle(c);
                if (s.display === 'none' || s.visibility === 'hidden') continue;
                if (INLINE(s) && !/^(IMG|svg|SVG|CANVAS|VIDEO)$/.test(c.tagName)) walkInline(c);
                else if (paras.at(-1).length) paras.push([]);
              }
            }
          };
          walkInline(host);
          // Spaces collapse as the page shows them: none at the start or end of a line, never two.
          const out = paras.map((runs) => {
            const r2 = runs.filter((r) => r.s);
            for (let i = 0; i < r2.length; i++) if (i && /\s$/.test(r2[i - 1].s) && !/^pre/.test(hs.whiteSpace)) r2[i].s = r2[i].s.replace(/^\s+/, '');
            if (r2.length && !/^pre/.test(hs.whiteSpace)) { r2[0].s = r2[0].s.replace(/^\s+/, ''); r2[r2.length - 1].s = r2[r2.length - 1].s.replace(/\s+$/, ''); }
            return r2.filter((r) => r.s);
          }).filter((r) => r.length);
          if (!out.length) return null;
          // Where the lines landed: every line box of the block's own text.
          const rects = [];
          for (const n of nodes) { const range = doc.createRange(); range.selectNodeContents(n); for (const r of range.getClientRects()) if (r.width > 0.5 && r.height > 0.5) rects.push(r); }
          if (!rects.length) return null;
          const left = Math.min(...rects.map((r) => r.left)), top = Math.min(...rects.map((r) => r.top)), right = Math.max(...rects.map((r) => r.right)), bottom = Math.max(...rects.map((r) => r.bottom));
          const tops = []; for (const r of rects.sort((a, b) => a.top - b.top)) if (!tops.length || r.top - tops.at(-1) > Math.max(4, r.height * 0.5)) tops.push(r.top);
          const lines = tops.length;
          const box = host.getBoundingClientRect();
          const pl = parseFloat(hs.paddingLeft) + parseFloat(hs.borderLeftWidth), pr = parseFloat(hs.paddingRight) + parseFloat(hs.borderRightWidth);
          const al = ({center: 'ctr', right: 'r', end: 'r', justify: 'just', '-webkit-center': 'ctr'})[hs.textAlign] ?? 'l';
          const z = parseFloat(hs.fontSize);
          const lh = hs.lineHeight === 'normal' ? z * 1.2 : parseFloat(hs.lineHeight);
          const wrap = lines > 1 || out.length > 1;
          const x0 = wrap ? box.left + pl : left, w0 = wrap ? box.width - pl - pr : right - left;
          // Fonts measure a little differently in PowerPoint: a wrapped block gets a little more room.
          const slack = wrap && al === 'l' ? w0 * 0.03 : wrap && al === 'ctr' ? w0 * 0.03 : 0;
          return {t: 'text', ...U({x: x0 - (al === 'ctr' ? slack / 2 : al === 'r' ? slack : 0), y: top, w: w0 + slack, h: bottom - top}), wrap, paras: out.map((runs) => ({al: wrap ? al : 'l', lh: lh * ky, bul: hs.display === 'list-item' && hs.listStyleType !== 'none', runs}))};
        };
        const walk = async (el) => {
          if (SKIP.has(el.tagName)) return;
          const s = win.getComputedStyle(el);
          if (s.display === 'none' || Number(s.opacity) === 0) return;
          const a = alphaOf(el);
          const shown = s.visibility !== 'hidden' && el !== doc.documentElement && el !== doc.body;
          const rect = INLINE(s) ? (el.getClientRects()[0] ?? el.getBoundingClientRect()) : el.getBoundingClientRect();
          const box = {x: rect.left, y: rect.top, w: rect.width, h: rect.height};
          const onSlide = box.x < w && box.y < hh && box.x + box.w > 0 && box.y + box.h > 0 && box.w > 0.5 && box.h > 0.5;
          const radius = (() => { const r = s.borderTopLeftRadius; return r.endsWith('%') ? parseFloat(r) / 100 * Math.min(box.w, box.h) : parseFloat(r) || 0; })();
          const ell = radius >= Math.min(box.w, box.h) / 2 - 0.5 && Math.abs(box.w - box.h) < 1 && radius > 0;
          if (shown && onSlide) {
            let mine = false;
            const clipText = (s.webkitBackgroundClip || s.backgroundClip) === 'text';
            const bg = clipText ? null : colorOf(s.backgroundColor);
            if (bg) { add(el, {t: 'box', ...U(box), fill: bg.c, fa: bg.a * a, r: radius * kx, ell}); mine = true; }
            if (!clipText) {
              const layers = hsSplit(s.backgroundImage);
              const sizes = hsSplit(s.backgroundSize), px = hsSplit(s.backgroundPositionX), py = hsSplit(s.backgroundPositionY);
              for (let i = layers.length - 1; i >= 0; i--) {
                const v = layers[i];
                if (v === 'none') continue;
                const g = hsGradient(v, colorOf);
                if (g?.kind === 'linear') { add(el, {t: 'box', ...U(box), grad: g, fa: a, r: radius * kx, ell}); mine = true; continue; }
                if (/gradient\(/.test(v)) {
                  // Radial, conic and repeating gradients have no PowerPoint equal that lands the same: drawn as a picture.
                  const src = await hsLayer(box, v, sizes[i] ?? sizes[0], (px[i] ?? px[0]) + ' ' + (py[i] ?? py[0]), hsSplit(s.backgroundRepeat)[i] ?? 'repeat', s.borderRadius);
                  if (src) { add(el, {t: 'pic', ...U(box), m: keep(src), a}); mine = true; }
                  continue;
                }
                const u = v.match(/^url\(["']?(.*?)["']?\)$/s);
                if (!u) continue;
                const src = await asPicture(u[1]); const size = src && await hsImageSize(src);
                if (!size?.w) continue;
                const at = hsCrop(hsPlace(box, size.w, size.h, sizes[i] ?? sizes[0], px[i] ?? px[0], py[i] ?? py[0]), box);
                if (at) { add(el, {t: 'pic', ...U(at), crop: at.crop, m: keep(src), a, r: radius * kx, ell}); mine = true; }
              }
            }
            if (el.tagName === 'IMG' && el.currentSrc) {
              const src = await asPicture(el.currentSrc); const size = src && await hsImageSize(src);
              if (size?.w) {
                const pl = parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth), pt = parseFloat(s.paddingTop) + parseFloat(s.borderTopWidth);
                const content = {x: box.x + pl, y: box.y + pt, w: el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), h: el.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom)};
                const fit = s.objectFit === 'scale-down' ? (size.w > content.w || size.h > content.h ? 'contain' : 'auto') : s.objectFit === 'none' ? 'auto' : s.objectFit;
                const [ox, oy] = (s.objectPosition || '50% 50%').split(/\s+/);
                const at = hsCrop(hsPlace(content, size.w, size.h, fit, ox, oy), content);
                if (at) { add(el, {t: 'pic', ...U(at), crop: at.crop, m: keep(src), a, r: radius * kx, ell, alt: el.alt || ''}); mine = true; }
              }
            }
            if (el.tagName.toLowerCase() === 'svg' || el.tagName === 'CANVAS') {
              let src = null;
              try {
                if (el.tagName === 'CANVAS') src = el.toDataURL('image/png');
                else {
                  const clone = el.cloneNode(true);
                  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); clone.setAttribute('width', String(box.w)); clone.setAttribute('height', String(box.h));
                  clone.setAttribute('color', s.color); if (!clone.getAttribute('fill') && s.fill) clone.setAttribute('fill', s.fill);
                  const img = new Image();
                  await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone)); });
                  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(box.w * 2)); c.height = Math.max(1, Math.round(box.h * 2));
                  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); src = c.toDataURL('image/png');
                }
              } catch { src = null; }
              if (src) { add(el, {t: 'pic', ...U(box), m: keep(src), a}); mine = true; }
            }
            // Borders: one outline when the four sides match, else a thin shape a side.
            const side = (k) => ({w: s['border' + k + 'Style'] === 'none' || s['border' + k + 'Style'] === 'hidden' ? 0 : parseFloat(s['border' + k + 'Width']) || 0, c: colorOf(s['border' + k + 'Color'])});
            const T = side('Top'), R = side('Right'), B = side('Bottom'), L = side('Left');
            if ([T, R, B, L].every((q) => q.w === T.w && q.c?.c === T.c?.c && q.c?.a === T.c?.a) && T.w > 0 && T.c) { add(el, {t: 'box', ...U(box), ln: T.c.c, la: T.c.a * a, lw: T.w * kx, r: radius * kx, ell}); mine = true; }
            else {
              const strips = [[T, box.x, box.y, box.w, T.w], [B, box.x, box.y + box.h - B.w, box.w, B.w], [L, box.x, box.y, L.w, box.h], [R, box.x + box.w - R.w, box.y, R.w, box.h]];
              for (const [q, sx, sy, sw, sh] of strips) if (q.w > 0 && q.c) { add(el, {t: 'box', ...U({x: sx, y: sy, w: sw, h: sh}), fill: q.c.c, fa: q.c.a * a}); mine = true; }
            }
            if (mine) painted.push(el);
            if (!INLINE(s)) {
              const own = [...el.childNodes].some((c) => (c.nodeType === 3 ? /\S/.test(c.data) : c.nodeType === 1 && c.tagName !== 'BR' && INLINE(win.getComputedStyle(c)) && /\S/.test(c.textContent || '')));
              if (own) { const t = textOf(el, s); if (t) add(el, t); }
            }
          }
          if (el.tagName.toLowerCase() === 'svg') return;
          for (const c of el.children) await walk(c);
        };
        await walk(doc.documentElement);
        items.sort((p, q) => { for (let i = 0; i < Math.max(p.z.length, q.z.length); i++) { const d2 = (p.z[i] ?? 0) - (q.z[i] ?? 0); if (d2) return d2; } return p.n - q.n; });
        // What the shapes did not take: the slide drawn again without them, as a transparent picture.
        const st = doc.createElement('style');
        st.textContent = '*{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important;caret-color:transparent!important}img,svg,canvas{visibility:hidden!important}';
        doc.head.appendChild(st);
        for (const el of painted) { el.style.setProperty('background', 'none', 'important'); el.style.setProperty('border-color', 'transparent', 'important'); }
        let rest = null;
        try {
          const {canvas, g} = await hsRaster(doc, w, hh, {png: true});
          const px = g.getImageData(0, 0, canvas.width, canvas.height).data;
          let ink = 0; for (let i = 3; i < px.length; i += 4 * 7) if (px[i] > 10) ink++;
          if (ink > 20) rest = canvas.toDataURL('image/png');
        } catch { /* the browser will not draw it: nothing more */ }
        const out = items.map(({z, n, ...it}) => it);
        if (rest) {
          // Under everything but what covers the whole slide (its ground).
          let at = 0;
          while (at < out.length && out[at].t !== 'text' && out[at].w >= (w * kx) * 0.9 && out[at].h >= 900 * 0.9) at++;
          out.splice(at, 0, {t: 'pic', x: 0, y: 0, w: w * kx, h: 900, m: keep(rest), a: 1});
        }
        return out.map((it) => Object.fromEntries(Object.entries(it).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 100) / 100 : v])));
      }
    }
    // The presenter view, in a window of its own: the time, the slide and step now, the next one, the notes.
    function PresenterConsole({win, deck, look, charts, at, started, onGo, onEnd}) {
      const [, tick] = useState(0);
      useEffect(() => {
        const t = win.setInterval(() => tick((n) => n + 1), 1000);
        const re = () => tick((n) => n + 1);
        win.addEventListener('resize', re);
        return () => { win.clearInterval(t); win.removeEventListener('resize', re); };
      }, [win]);
      const all = deck.slides; const W = deckWOf(deck);
      const cur = all[at.i] || all[0]; const count = buildSteps(cur).count;
      const next = at.step < count ? {slide: cur, step: at.step + 1} : all[at.i + 1] ? {slide: all[at.i + 1], step: 0} : null;
      const secs = Math.max(0, Math.floor((Date.now() - started) / 1000));
      const clock = String(Math.floor(secs / 3600)).padStart(2, '0') + ':' + String(Math.floor(secs / 60) % 60).padStart(2, '0') + ':' + String(secs % 60).padStart(2, '0');
      const vw = win.innerWidth || 1100, vh = win.innerHeight || 700;
      const big = Math.max(0.05, Math.min((vw * 0.6 - 40) / W, (vh - 150) / 900));
      const small = Math.max(0.05, Math.min((vw * 0.38 - 40) / W, (vh * 0.34) / 900));
      return h('div', {className: 'vxp', 'data-testid': 'slides-presenter'},
        h('header', null, h('b', {'data-testid': 'slides-presenter-clock'}, clock),
          h('span', {'data-testid': 'slides-presenter-at'}, 'Slide ' + (at.i + 1) + ' of ' + all.length + (count ? ' \u00b7 step ' + at.step + ' of ' + count : '')), h('i'),
          h('button', {type: 'button', className: 'end', onClick: onEnd}, 'End show')),
        h('div', {className: 'now'}, h(SlideView, {slide: cur, look, charts, scale: big, width: W, step: count ? at.step : undefined})),
        h('div', {className: 'side'},
          h('h3', null, next ? (next.slide === cur ? 'Next step' : 'Next slide') : 'End of the deck'),
          next ? h('div', {className: 'next'}, h(SlideView, {slide: next.slide, look, charts, scale: small, width: W, step: buildSteps(next.slide).count ? next.step : undefined})) : null,
          h('h3', null, 'Notes'),
          h('div', {className: 'notes' + (cur.notes ? '' : ' none'), 'data-testid': 'slides-presenter-notes'}, cur.notes || 'No notes for this slide.')),
        h('footer', null,
          h('button', {type: 'button', onClick: () => onGo(-1), disabled: at.i === 0 && at.step === 0}, '\u2039 Previous'),
          h('button', {type: 'button', onClick: () => onGo(1), disabled: !next, 'data-testid': 'slides-presenter-next'}, 'Next \u203a'),
          h('span', null, 'Arrow keys move; N shows the notes on the slide; Esc ends.')));
    }

    function SlidesEditor({id, onClose, embedded = false}) {
      ensureSlidesStyle();
      const [state, setState] = useState(null); // {artifact, deck, comments, charts, stamp, sessionId, templates, themes}
      const [error, setError] = useState('');
      const [saving, setSaving] = useState('');
      const [me, setMe] = useState('You');
      const [cur, setCur] = useState(null);
      const [sel, setSel] = useState(null);
      const [editing, setEditing] = useState(null);
      const [pop, setPop] = useState(null); // {kind, x, y}
      const [side, setSide] = useState(false);
      // The slide rail at the left: hidden while the deck is empty, and on request.
      // Unset, it follows the layout: hidden while the chat sits beside the deck, shown otherwise.
      const [railPick, setRailPick] = useState(() => { try { const v = localStorage.getItem('vx.slides.rail'); return v === '1' ? true : v === '0' ? false : null; } catch { return null; } });
      const [, setLayoutTick] = useState(0);
      useEffect(() => {
        const mo = new MutationObserver(() => setLayoutTick((n) => n + 1));
        mo.observe(document.documentElement, {attributes: true, attributeFilter: ['data-vx-art']});
        return () => mo.disconnect();
      }, []);
      const rail = railPick ?? document.documentElement.getAttribute('data-vx-art') !== 'chat';
      const toggleRail = () => { const next = !rail; try { localStorage.setItem('vx.slides.rail', next ? '1' : '0'); } catch { /* private mode */ } setRailPick(next); };
      const [draft, setDraft] = useState(false);
      const [active, setActive] = useState(null);
      const [askOpen, setAskOpen] = useState(false);
      const [waiting, setWaiting] = useState(null);
      const [sharing, setSharing] = useState(false);
      const [history, setHistory] = useState(false);
      const [preview, setPreview] = useState(null); // {number, deck}
      const [present, setPresent] = useState(null); // {i: slide index, step: click step, dir: 1 or -1}
      const [showNotes, setShowNotes] = useState(false);
      const [, setFull] = useState(false);
      const presRef = useRef(null); // the presenter view: {win, root, started}
      const presentKey = useRef(null);
      const [dropAt, setDropAt] = useState(null);
      const [box, setBox] = useState({w: 800, h: 450});
      const [titleText, setTitleText] = useState(null);
      const [, force] = useState(0);
      const rerender = () => force((n) => n + 1);
      const deckRef = useRef(null);
      const pending = useRef(new Map());
      const inflight = useRef(false);
      const timer = useRef(null);
      const stampRef = useRef(null);
      const drag = useRef(null);
      const stageRef = useRef(null);
      const fileRef = useRef(null);
      const dragSlide = useRef(null);

      const adopt = (data) => {
        stampRef.current = data.stamp;
        deckRef.current = structuredClone(data.deck);
        setState((s) => ({...(s || {}), ...data}));
        setCur((c) => (data.deck.slides.some((x) => x.id === c) ? c : data.deck.slides[0]?.id ?? null));
      };
      useEffect(() => { myName().then(setMe); }, []);
      useEffect(() => {
        let live = true;
        setState(null); setError(''); pending.current.clear();
        get('/slides?id=' + encodeURIComponent(id)).then((d) => { if (live) adopt(d); }, (e) => { if (live) setError(e.message); });
        return () => { live = false; };
      }, [id]);
      useEffect(() => {
        let live = true;
        const tick = async () => {
          if (!live || document.hidden || inflight.current || pending.current.size || drag.current || !stampRef.current) return;
          try {
            const d = await get('/slides?id=' + encodeURIComponent(id) + '&stamp=' + encodeURIComponent(stampRef.current));
            if (!live || d.same || inflight.current || pending.current.size || drag.current) return;
            adopt(d);
          } catch { /* next tick */ }
        };
        const t = setInterval(tick, 2500);
        return () => { live = false; clearInterval(t); };
      }, [id]);
      // The stage's size: the slide is scaled to fit it.
      useEffect(() => {
        const el = stageRef.current; if (!el) return undefined;
        const ro = new ResizeObserver(() => setBox({w: el.clientWidth - 40, h: el.clientHeight - 96}));
        ro.observe(el);
        return () => ro.disconnect();
      }, [Boolean(state)]);

      // ---------------------------------------------------------------------- saving
      const flush = async () => {
        clearTimeout(timer.current); timer.current = null;
        if (inflight.current || !pending.current.size) return;
        const ops = [...pending.current.values()];
        pending.current.clear();
        inflight.current = true; setSaving('Saving\u2026');
        try {
          const d = await post('/slides/ops', {id, ops});
          stampRef.current = d.stamp;
          if (!pending.current.size && !drag.current) { deckRef.current = structuredClone(d.deck); setState((s) => ({...s, artifact: d.artifact, deck: d.deck, charts: d.charts, stamp: d.stamp, designSystem: d.designSystem ?? null, kit: d.kit ?? null, templates: d.templates ?? s.templates})); setCur((c) => (d.deck.slides.some((x) => x.id === c) ? c : d.deck.slides[0]?.id ?? null)); }
          else setState((s) => ({...s, artifact: d.artifact, charts: {...s.charts, ...d.charts}, stamp: d.stamp, designSystem: d.designSystem ?? null, kit: d.kit ?? null, templates: d.templates ?? s.templates}));
          setSaving('Saved');
        } catch (e) { setSaving(''); setError(e.message); }
        inflight.current = false;
        if (pending.current.size) schedule();
      };
      const schedule = () => { clearTimeout(timer.current); timer.current = setTimeout(flush, 500); };
      // What the HTML slides measured (text past the slide or its box), sent once per version for the agent's checks.
      const measuredRef = useRef({revision: 0, slides: {}, timer: null});
      const onMeasure = (slideId, issues) => {
        const m = measuredRef.current; const rev = state?.artifact?.revision;
        if (!rev || preview) return;
        if (m.revision !== rev) { m.revision = rev; m.slides = {}; }
        m.slides[slideId] = issues;
        clearTimeout(m.timer);
        m.timer = setTimeout(() => { post('/slides/measure', {id, revision: m.revision, slides: m.slides}).catch(() => {}); }, 1200);
      };
      const queue = (op, key) => { pending.current.set(key || op.op + ':' + Math.random(), op); setSaving('Editing\u2026'); schedule(); rerender(); };
      useEffect(() => () => { if (pending.current.size) { const ops = [...pending.current.values()]; pending.current.clear(); post('/slides/ops', {id, ops}).catch(() => {}); } }, [id]);
      useEffect(() => {
        const away = () => { if (pending.current.size) void flush(); };
        window.addEventListener('beforeunload', away); document.addEventListener('visibilitychange', away);
        return () => { window.removeEventListener('beforeunload', away); document.removeEventListener('visibilitychange', away); };
      }, [id]);

      const deck = () => deckRef.current;
      const slideOf = (sidv) => deck()?.slides.find((s) => s.id === sidv);
      const slide = () => slideOf(cur) || deck()?.slides[0];
      const elOf = (eid) => slide()?.elements.find((e) => e.id === eid);
      const setEl = (e) => { const s = slide(); if (!s) return; const i = s.elements.findIndex((x) => x.id === e.id); if (i < 0) return; s.elements[i] = e; queue({op: 'set_element', slide: s.id, element: e}, 'e:' + s.id + ':' + e.id); };
      const styleSel = (patch) => { const e = elOf(sel); if (!e) return; const next = {...e, style: {...e.style, ...patch}}; for (const k of Object.keys(patch)) if (patch[k] === undefined) delete next.style[k]; setEl(next); };
      const addEl = (e) => { const s = slide(); if (!s) { setPop(null); return e; } s.elements.push(e); queue({op: 'add_element', slide: s.id, element: e}); setSel(e.id); setPop(null); return e; };
      const removeEl = (eid) => { const s = slide(); if (!s) return; s.elements = s.elements.filter((e) => e.id !== eid); queue({op: 'delete_element', slide: s.id, id: eid}); setSel(null); setEditing(null); };
      const orderEl = (to) => { const s = slide(); if (!s) return; const i = s.elements.findIndex((e) => e.id === sel); if (i < 0) return; const [e] = s.elements.splice(i, 1); if (to === 'back') s.elements.unshift(e); else s.elements.push(e); queue({op: 'order_element', slide: s.id, id: sel, to}); };
      const insertSlide = (newSlide, afterId) => {
        const all = deck().slides; const i = afterId ? all.findIndex((s) => s.id === afterId) : -1;
        all.splice(i + 1, 0, newSlide);
        queue({op: 'insert_slide', after: afterId || null, slide: newSlide});
        setCur(newSlide.id); setSel(null); setPop(null);
      };
      const deleteSlide = (sidv) => {
        const all = deck().slides;
        const i = all.findIndex((s) => s.id === sidv); if (i < 0) return;
        all.splice(i, 1); queue({op: 'delete_slide', id: sidv});
        if (cur === sidv) setCur(all[Math.max(0, i - 1)]?.id ?? null);
        setSel(null);
      };
      const moveSlide = (sidv, toIndex) => {
        const all = deck().slides; const i = all.findIndex((s) => s.id === sidv); if (i < 0) return;
        const [s] = all.splice(i, 1); const j = Math.max(0, Math.min(all.length, toIndex > i ? toIndex - 1 : toIndex));
        all.splice(j, 0, s);
        queue({op: 'move_slide', id: sidv, after: j > 0 ? all[j - 1].id : null});
      };
      const setNotes = (text) => { const s = slide(); if (!s) return; s.notes = text; queue({op: 'set_notes', slide: s.id, notes: text}, 'n:' + s.id); };
      const setTheme = (name) => { const t = state.themes?.[name]; if (!t) return; deck().theme = {...t}; queue({op: 'set_theme', theme: name}, 'theme'); setPop(null); };
      // The slide's background, transition and step by step ('default', 'none' and false clear them).
      const setSlideProps = (patch) => {
        const s = slide(); if (!s) return;
        for (const [k2, v] of Object.entries(patch)) { delete s[k2]; if (v !== 'default' && v !== 'none' && v !== false) s[k2] = v; }
        queue({op: 'set_slide_props', slide: s.id, ...patch}, 'p:' + s.id + ':' + Object.keys(patch).join(','));
      };
      // 16:9 or 4:3: every element keeps its place and width in proportion (slides.js resize).
      const setSize = (size) => {
        const d = deck(); const from = deckWOf(d), to = size === '4:3' ? 1200 : 1600;
        setPop(null); if (from === to) return;
        if (size === '4:3') d.size = '4:3'; else delete d.size;
        for (const x of d.slides) for (const el of x.elements) { el.x = Math.round(el.x * to / from); el.w = Math.max(10, Math.round(el.w * to / from)); }
        queue({op: 'set_size', size}, 'size');
      };
      const download = async (format) => {
        setPop(null);
        await flush();
        const d = preview ? preview.deck : deck();
        if (d?.slides?.some((x) => x.html)) {
          setSaving('Preparing the download\u2026');
          try {
            const ctx = withHtml({}, d, state.kit, state.artifact.title).html;
            // PowerPoint: editable text boxes and shapes (a slide that cannot be walked goes as a picture); PDF: pictures.
            const shapes = format === 'pptx' ? await htmlSlideShapes(d, ctx) : null;
            const missing = shapes ? d.slides.filter((x) => x.html && !shapes.slides[x.id]) : d.slides;
            const pictures = missing.some((x) => x.html) ? await htmlSlidePictures({...d, slides: missing}, ctx, 1920) : {};
            if (pictures || shapes) {
              const r = await fetch(API + '/slides/export', {method: 'POST', credentials: 'same-origin', headers: {'content-type': 'application/json', 'x-harness': '1'}, body: JSON.stringify({id, format, version: preview ? preview.number : undefined, size: d.size, pictures: pictures || undefined, shapes: shapes || undefined})});
              if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'The download failed.');
              const url = URL.createObjectURL(await r.blob());
              const name = decodeURIComponent((r.headers.get('content-disposition') || '').match(/filename\*=UTF-8''([^;]+)/i)?.[1] || '') || (state.artifact.title || 'Deck') + '.' + format;
              const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
              setTimeout(() => URL.revokeObjectURL(url), 30_000);
              setSaving('');
              return;
            }
          } catch (e) { setSaving(''); setError(e.message); return; }
          setSaving('');
        }
        const a = document.createElement('a');
        a.href = API + '/slides/export?id=' + encodeURIComponent(id) + '&format=' + format + (preview ? '&version=' + preview.number : '');
        a.download = ''; document.body.appendChild(a); a.click(); a.remove();
      };

      // --------------------------------------------------- moving and resizing elements
      const stopEdit = () => { if (editing) document.activeElement?.blur?.(); setEditing(null); };
      const DW = deckWOf(preview ? preview.deck : deck());
      const scale = Math.max(0.05, Math.min(box.w / DW, box.h / 900));
      const onDown = (ev, e, corner) => {
        if (preview || ev.button !== 0) return;
        ev.stopPropagation(); ev.preventDefault();
        if (editing && editing !== e.id) stopEdit();
        setSel(e.id);
        drag.current = {id: e.id, corner, sx: ev.clientX, sy: ev.clientY, o: {x: e.x, y: e.y, w: e.w, h: e.h}, moved: false};
      };
      useEffect(() => {
        const move = (ev) => {
          const d = drag.current; if (!d) return;
          const dx = (ev.clientX - d.sx) / scale, dy = (ev.clientY - d.sy) / scale;
          if (!d.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
          d.moved = true;
          const e = elOf(d.id); if (!e) return;
          const o = d.o; let {x, y, w, h: hh} = o;
          if (!d.corner) { x = o.x + dx; y = o.y + dy; }
          else {
            if (d.corner.includes('w')) { x = Math.min(o.x + o.w - 20, o.x + dx); w = o.w - (x - o.x); }
            if (d.corner.includes('e')) w = Math.max(20, o.w + dx);
            if (d.corner.includes('n')) { y = Math.min(o.y + o.h - 20, o.y + dy); hh = o.h - (y - o.y); }
            if (d.corner.includes('s')) hh = Math.max(20, o.h + dy);
          }
          Object.assign(e, {x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(hh)});
          rerender();
        };
        const up = () => { const d = drag.current; drag.current = null; if (d?.moved) { const e = elOf(d.id); if (e) setEl({...e}); } };
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
        return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      });
      // Keys on the stage: Delete removes the element, arrows nudge it.
      useEffect(() => {
        const key = (ev) => {
          if (present !== null || editing || !sel || preview) return;
          const t = ev.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
          const e = elOf(sel); if (!e) return;
          if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); removeEl(sel); return; }
          const step = ev.shiftKey ? 50 : 10;
          const d = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step]}[ev.key];
          if (d) { ev.preventDefault(); setEl({...e, x: e.x + d[0], y: e.y + d[1]}); }
          if (ev.key === 'Enter' && (e.kind === 'text' || e.kind === 'shape')) { ev.preventDefault(); setEditing(e.id); }
        };
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
      });

      // ----------------------------------------------------------------------- inserts
      const addText = () => addEl({id: sid('e'), kind: 'text', x: DW / 2 - 400, y: 380, w: 800, h: 140, text: 'Text', style: {size: 40}});
      const addShape = (shape) => addEl({id: sid('e'), kind: 'shape', x: shape === 'line' || shape === 'arrow' ? DW / 2 - 250 : DW / 2 - 150, y: shape === 'line' || shape === 'arrow' ? 420 : 300, w: shape === 'line' || shape === 'arrow' ? 500 : 300, h: shape === 'line' ? 20 : shape === 'arrow' ? 60 : 300, text: '', style: {shape, fill: 'accent', color: '#ffffff', align: 'center', size: 32}});
      const addTable = () => addEl({id: sid('e'), kind: 'table', x: DW / 2 - Math.min(600, DW / 2 - 100), y: 220, w: Math.min(1200, DW - 200), h: 420, rows: [['Column 1', 'Column 2', 'Column 3'], ['', '', ''], ['', '', '']], style: {size: 28, header: true}});
      const addVideo = () => {
        setPop(null);
        const url = window.prompt('Video address: a YouTube or Vimeo link, or an https link to an .mp4 or .webm file', 'https://');
        if (!url || url.trim() === 'https://') return;
        if (!videoOf(url.trim())) { setError('Use a YouTube or Vimeo link, or an https link to an .mp4 or .webm file.'); return; }
        addEl({id: sid('e'), kind: 'video', x: DW / 2 - 540, y: 160, w: 1080, h: 608, src: url.trim(), alt: ''});
      };
      // A table's rows and columns, from the toolbar of a selected table.
      const tableAct = (act) => {
        const e = elOf(sel); if (!e || e.kind !== 'table') return;
        let rows = (e.rows || []).map((r) => [...r]); const n = rows[0]?.length || 1;
        if (act === 'row+') rows.push(Array(n).fill(''));
        if (act === 'row-' && rows.length > 1) rows.pop();
        if (act === 'col+' && n < 12) rows = rows.map((r) => [...r, '']);
        if (act === 'col-' && n > 1) rows = rows.map((r) => r.slice(0, -1));
        if (act === 'header') { setEl({...e, rows, style: {...e.style, header: e.style.header ? undefined : true}}); return; }
        setEl({...e, rows});
      };
      const addChart = () => addEl({id: sid('e'), kind: 'chart', x: DW / 2 - 500, y: 220, w: 1000, h: 560, chart: {kind: 'bar', title: 'Chart', labels: ['A', 'B', 'C', 'D'], series: [{name: 'Series 1', values: [4, 7, 3, 6]}]}});
      const addImage = async (file) => {
        if (!file) return;
        if (!/^image\/(?:png|jpeg|gif|webp)$/.test(file.type)) { setError('Pick a PNG, JPEG, GIF or WebP image.'); return; }
        try {
          let src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(file); });
          const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
          if (img.width > 1600 || src.length > 1_500_000) {
            const k = Math.min(1, 1600 / img.width); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); src = c.toDataURL('image/jpeg', 0.85);
          }
          const ratio = img.height / img.width || 0.6; const w = Math.min(1000, 600 / ratio);
          addEl({id: sid('e'), kind: 'image', x: Math.round(DW / 2 - w / 2), y: 150, w: Math.round(w), h: Math.round(w * ratio), src, alt: file.name.replace(/\.[^.]+$/, '')});
        } catch (e) { setError('Could not read the image: ' + (e?.message || 'unknown error')); }
      };
      const imageLink = () => { const url = window.prompt('Image address', 'https://'); if (url && /^https?:\/\//i.test(url.trim())) addEl({id: sid('e'), kind: 'image', x: DW / 2 - 400, y: 150, w: 800, h: 600, src: url.trim(), alt: ''}); else setPop(null); };

      // ---------------------------------------------------------------------- comments
      const reload = async () => { try { const d = await get('/slides?id=' + encodeURIComponent(id)); if (!pending.current.size) adopt(d); else setState((s) => ({...s, comments: d.comments})); } catch { /* next poll */ } };
      const commentAct = async (input) => {
        try {
          const d = await post('/slides/comment', {id, name: me, ...input});
          setState((s) => ({...s, comments: d.comments, stamp: d.stamp}));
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
      }, [state?.comments, state?.artifact?.version]);
      // Ask: the AskBar sends the request with the slide and the element selected.
      const askAgent = async (text) => {
        await flush();
        const d = await post('/slides/ask', {id, text, slide: cur || undefined, element: sel || undefined});
        setWaiting({at: Date.now()}); setState((s) => ({...s, sessionId: d.sessionId})); stampRef.current = null;
      };
      // The deck keeps a copy of its design system: when the one picked changes, an edit refreshes it.
      useEffect(() => {
        if (!state?.deck || preview) return;
        const live = state.designSystem?.id || null; const kept = deckRef.current?.system?.id || null;
        if (live !== kept && !pending.current.has('sys')) queue({op: 'sync_system'}, 'sys');
      }, [state?.designSystem?.id, state?.deck?.system?.id]);
      const showVersion = async (number) => {
        if (!number || number === state.artifact.version) { setPreview(null); setHistory(false); return; }
        try { const r = await fetch(API + '/raw?id=' + encodeURIComponent(id) + '&version=' + number, {credentials: 'same-origin', cache: 'no-store'}); setPreview({number, deck: JSON.parse(await r.text())}); setHistory(false); setSel(null); } catch (e) { setError(e.message); }
      };
      const restore = async () => {
        if (!preview) return;
        try { await flush(); await post('/slides/restore', {id, version: preview.number}); setPreview(null); stampRef.current = null; await reload(); } catch (e) { setError(e.message); }
      };
      const rename = async (t) => { setTitleText(null); if (!t.trim() || t.trim() === state.artifact.title) return; try { const d = await post('/slides/ops', {id, title: t.trim(), ops: []}); setState((s) => ({...s, artifact: d.artifact})); } catch (e) { setError(e.message); } };

      // ----------------------------------------------------------------------- present
      // Forward: the next click step, then the next slide (its steps hidden); back: the step before,
      // then the slide before with all of its steps shown.
      const go = (dir) => setPresent((p) => {
        if (!p) return p;
        const all = deck()?.slides || []; const n = buildSteps(all[p.i]).count;
        if (dir > 0) return p.step < n ? {...p, step: p.step + 1} : p.i < all.length - 1 ? {i: p.i + 1, step: 0, dir: 1} : p;
        return p.step > 0 ? {...p, step: p.step - 1} : p.i > 0 ? {i: p.i - 1, step: buildSteps(all[p.i - 1]).count, dir: -1} : p;
      });
      const jump = (i) => setPresent((p) => ({i, step: 0, dir: i >= (p?.i ?? 0) ? 1 : -1}));
      const closePresenter = () => {
        const p = presRef.current; presRef.current = null;
        if (!p) return;
        try { p.root.unmount(); } catch { /* the window is already gone */ }
        if (!p.win.closed) p.win.close();
      };
      const endShow = () => { setPresent(null); setShowNotes(false); closePresenter(); if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); };
      presentKey.current = (ev) => {
        const n = deck()?.slides.length || 1;
        if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(ev.key)) { ev.preventDefault(); go(1); }
        else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(ev.key)) { ev.preventDefault(); go(-1); }
        else if (ev.key === 'Home') jump(0);
        else if (ev.key === 'End') jump(n - 1);
        else if (ev.key === 'n' || ev.key === 'N') setShowNotes((v) => !v);
        else if ((ev.key === 'f' || ev.key === 'F') && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
        else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); endShow(); }
      };
      useEffect(() => {
        if (present === null) return undefined;
        const key = (ev) => presentKey.current?.(ev);
        // Leaving full screen ends a show that started in it; with the presenter view the show goes on.
        const off = () => { setFull(Boolean(document.fullscreenElement)); if (!document.fullscreenElement && !presRef.current) endShow(); };
        window.addEventListener('keydown', key, true); document.addEventListener('fullscreenchange', off);
        return () => { window.removeEventListener('keydown', key, true); document.removeEventListener('fullscreenchange', off); };
      }, [present !== null]);
      useEffect(() => () => closePresenter(), []);
      const startShow = (from) => { setSel(null); setEditing(null); setPop(null); setPresent({i: from, step: 0, dir: 0}); document.documentElement.requestFullscreen?.().catch(() => {}); };
      // The presenter view: a window of its own for the notes, the next slide and the time; this window shows the slides.
      const startPresenter = (from) => {
        setPop(null);
        closePresenter();
        const win = createRoot ? window.open('', 'vxs-presenter', 'popup=yes,width=1120,height=720') : null;
        if (!win) { setError('The presenter view opens in a new window: allow pop-ups for Vertex, then try again.'); return; }
        const d = win.document;
        d.title = 'Presenter view';
        d.body.textContent = '';
        const st = d.createElement('style'); st.textContent = SLIDES_CSS + PRESENTER_CSS; d.head.appendChild(st);
        const host = d.createElement('div'); d.body.appendChild(host);
        presRef.current = {win, root: createRoot(host), started: Date.now()};
        win.addEventListener('keydown', (ev) => presentKey.current?.(ev));
        win.addEventListener('pagehide', () => { if (presRef.current?.win === win) presRef.current = null; });
        setSel(null); setEditing(null); setPresent({i: from, step: 0, dir: 0});
      };
      // The presenter view follows the show.
      useEffect(() => {
        const p = presRef.current;
        if (!p || present === null || !deck()?.slides.length) return;
        p.root.render(h(PresenterConsole, {win: p.win, deck: deck(), look: withHtml(lookOf(deck().theme, state?.designSystem ?? deck().system), deck(), state?.kit, state?.artifact?.title), charts: state?.charts, at: present, started: p.started, onGo: go, onEnd: endShow}));
      });

      if (error && !state) return h(ArtifactShell, {onClose, embedded, title: 'Slides', type: 'slides', label: 'Slides'}, h('div', {className: 'vxa-note', role: 'alert'}, error));
      if (!state?.deck || !deck()) return h(ArtifactShell, {onClose, embedded, title: 'Slides', type: 'slides', label: 'Slides'}, h('div', {className: 'vxa-note'}, 'Loading\u2026'));
      const a = state.artifact;
      const shown = preview ? {...preview.deck, theme: preview.deck.theme || deck().theme} : deck();
      const slides = shown.slides || [];
      const curIndex = Math.max(0, slides.findIndex((s) => s.id === cur));
      const s = slides[curIndex] || slides[0] || null;
      const theme = shown.theme;
      const look = withHtml(lookOf(theme, preview ? preview.deck.system : (state.designSystem ?? deck().system)), shown, state.kit, state.artifact.title, onMeasure);
      const sl = slideLookOf(look, s);
      const canEdit = !preview;
      const e = canEdit ? elOf(sel) : null;
      const comments = state.comments || [];
      const openOn = (sidv) => comments.filter((c) => !c.resolved && c.slide === sidv).length;
      // Menus open under a top button, or above a bottom bar button.
      const popAt = (ev, kind, up = false) => { ev.stopPropagation(); const r = ev.currentTarget.getBoundingClientRect(); setPop((p) => (p?.kind === kind ? null : {kind, x: r.left, y: up ? r.top - 6 : r.bottom + 4, up})); };
      const hotEl = active ? comments.find((c) => c.id === active)?.element : null;

      if (present !== null && deck().slides.length) {
        const all = deck().slides; const ps = all[present.i] || all[0];
        const W = deckWOf(deck()); const count = buildSteps(ps).count;
        const k = Math.min(window.innerWidth / W, window.innerHeight / 900);
        return h('div', {className: 'vxs-show', role: 'dialog', 'aria-label': 'Presenting', 'data-testid': 'slides-present', 'data-slide': present.i + 1, 'data-step': present.step, onClick: () => go(1)},
          h('div', {key: ps.id, className: ps.transition && present.dir ? 'vxs-t-' + ps.transition + (present.dir < 0 ? ' back' : '') : undefined, 'data-testid': 'slides-present-slide'},
            h(SlideView, {slide: ps, look, charts: state.charts, scale: k, width: W, live: true, step: count ? present.step : undefined})),
          showNotes ? h('div', {className: 'vxs-shownotes', 'data-testid': 'slides-present-notes', onClick: (ev) => ev.stopPropagation()}, ps.notes || 'No notes for this slide.') : null,
          h('span', {className: 'vxs-count'}, (present.i + 1) + ' / ' + all.length),
          !document.fullscreenElement ? h('button', {type: 'button', className: 'vxs-x fs', onClick: (ev) => { ev.stopPropagation(); document.documentElement.requestFullscreen?.().catch(() => {}); }}, 'Full screen') : null,
          h('button', {type: 'button', className: 'vxs-x', onClick: (ev) => { ev.stopPropagation(); endShow(); }}, 'Exit'));
      }

      const popEl = pop ? h('div', {className: 'vxs-pop', style: {position: 'fixed', left: Math.max(8, Math.min(pop.x, window.innerWidth - 380)), top: pop.y, transform: pop.up ? 'translateY(-100%)' : undefined}, role: 'menu', onClick: (ev) => ev.stopPropagation(), onPointerDown: (ev) => ev.stopPropagation()},
        pop.kind === 'layout' ? LAYOUT_NAMES.map(([l, label]) => h('button', {key: l, type: 'button', role: 'menuitem', 'data-testid': 'slides-layout-' + l, onClick: () => insertSlide(reid(state.templates?.[l] || {layout: l, elements: [], notes: ''}), s?.id)}, label))
          : pop.kind === 'theme' ? [...Object.values(state.themes || {}).map((t) => h('button', {key: t.name, type: 'button', role: 'menuitemradio', 'aria-checked': theme.name === t.name, 'data-testid': 'slides-theme-' + t.name, onClick: () => setTheme(t.name)},
            h('span', {className: 'vxs-sw', style: {background: t.bg}}), h('span', {className: 'vxs-sw', style: {background: t.accent}}), h('span', {style: {fontFamily: SFONTS[t.heading || t.font]}}, (theme.name === t.name ? '\u2713 ' : '') + t.name[0].toUpperCase() + t.name.slice(1)))),
            h('hr', {key: 'hr'}), h('small', {key: 'sz'}, 'Slide size'),
            ...[['16:9', 'Widescreen 16:9'], ['4:3', 'Standard 4:3']].map(([z, label]) => h('button', {key: z, type: 'button', role: 'menuitemradio', 'aria-checked': (deck().size || '16:9') === z, 'data-testid': 'slides-size-' + z.replace(':', 'x'), onClick: () => setSize(z)}, ((deck().size || '16:9') === z ? '\u2713 ' : '') + label))]
          : pop.kind === 'download' ? [h('button', {key: 'pptx', type: 'button', role: 'menuitem', 'data-testid': 'slides-download-pptx', onClick: () => download('pptx')}, 'PowerPoint (.pptx)'), h('button', {key: 'pdf', type: 'button', role: 'menuitem', 'data-testid': 'slides-download-pdf', onClick: () => download('pdf')}, 'PDF')]
          : pop.kind === 'present' ? [h('button', {key: 'here', type: 'button', role: 'menuitem', onClick: () => startShow(curIndex)}, 'From this slide'), h('button', {key: 'start', type: 'button', role: 'menuitem', onClick: () => startShow(0)}, 'From the start'),
            h('button', {key: 'pv', type: 'button', role: 'menuitem', 'data-testid': 'slides-presenter-btn', onClick: () => startPresenter(curIndex)}, 'Presenter view'), h('small', {key: 'pvh'}, 'Notes, next slide and time in a new window')]
          : pop.kind === 'image' ? [h('button', {key: 'u', type: 'button', role: 'menuitem', onClick: () => { setPop(null); fileRef.current?.click(); }}, 'Upload an image\u2026'), h('button', {key: 'l', type: 'button', role: 'menuitem', onClick: imageLink}, 'From a link\u2026')]
          : pop.kind === 'shape' ? [...[['rect', 'Rectangle'], ['round', 'Rounded rectangle'], ['ellipse', 'Ellipse'], ['line', 'Line'], ['arrow', 'Arrow']].map(([k2, label]) => h('button', {key: k2, type: 'button', role: 'menuitem', 'data-testid': 'slides-shape-' + k2, onClick: () => addShape(k2)}, label)),
            h('button', {key: 'chart', type: 'button', role: 'menuitem', onClick: addChart}, 'Chart')]
          : pop.kind === 'chart' && e?.kind === 'chart' ? h(ChartData, {chart: e.chart, onApply: (chart) => { setEl({...e, chart}); setPop(null); }, onCancel: () => setPop(null)})
          : null) : null;

      const tools = h('div', {className: 'vxs-tools', role: 'toolbar', 'aria-label': 'Slide tools', 'data-testid': 'slides-toolbar'},
        h('input', {className: 'vxs-title', value: titleText ?? a.title, 'aria-label': 'Title', 'data-testid': 'slides-title', onChange: (ev) => setTitleText(ev.target.value), onBlur: (ev) => rename(ev.target.value), onKeyDown: (ev) => { if (ev.key === 'Enter') ev.currentTarget.blur(); }}),
        h('span', {className: 'vxd-sep'}),
        e && (e.kind === 'text' || e.kind === 'shape' || e.kind === 'table') && e.style.shape !== 'arrow' && e.style.shape !== 'line' ? [
          h('select', {key: 'size', value: e.style.size || 32, 'aria-label': 'Font size', onChange: (ev) => styleSel({size: Number(ev.target.value)})}, [...new Set([...SIZES, e.style.size || 32])].sort((x, y) => x - y).map((n) => h('option', {key: n, value: n}, n))),
          h('button', {key: 'b', type: 'button', 'aria-pressed': Boolean(e.style.bold), title: 'Bold', onClick: () => styleSel({bold: e.style.bold ? undefined : true})}, h('b', null, 'B')),
          h('button', {key: 'i', type: 'button', 'aria-pressed': Boolean(e.style.italic), title: 'Italic', onClick: () => styleSel({italic: e.style.italic ? undefined : true})}, h('i', null, 'I')),
          h('input', {key: 'c', type: 'color', title: 'Text colour', value: hex6(textColorOf(e, sl) || sl.fg), onChange: (ev) => styleSel({color: ev.target.value})}),
          h('button', {key: 'al', type: 'button', title: 'Align', onClick: () => styleSel({align: ({left: 'center', center: 'right', right: 'left'})[e.style.align || 'left']})}, ({left: '\u2261 Left', center: '\u2261 Center', right: '\u2261 Right'})[e.style.align || 'left']),
          e.kind === 'text' ? h('button', {key: 'li', type: 'button', 'aria-pressed': Boolean(e.style.list), title: 'Bullets', onClick: () => styleSel({list: e.style.list === 'bullet' ? 'number' : e.style.list === 'number' ? undefined : 'bullet'})}, e.style.list === 'number' ? '1. List' : '\u2022 List') : null,
        ] : null,
        e && (e.kind === 'shape' || e.kind === 'text') ? h('input', {type: 'color', title: e.kind === 'shape' ? 'Colour' : 'Fill', value: hex6(fillOf(e.style.fill, sl) || (e.kind === 'shape' ? sl.accent : '#ffffff')), onChange: (ev) => styleSel({fill: ev.target.value})}) : null,
        !e && s?.html ? h('span', {className: 'vxs-sl', 'data-testid': 'slides-html-note'}, 'Drawn by the design system: double click to edit its text, or ask Vertex') : null,
        !e && s && !s.html && canEdit ? [
          h('span', {key: 'sl', className: 'vxs-sl'}, 'Slide'),
          h('select', {key: 'bg', value: s.bg && !BG_NAMES.some(([v]) => v === s.bg) ? 'own' : s.bg || 'default', 'aria-label': 'Slide background', title: 'Slide background', 'data-testid': 'slides-bg', onChange: (ev) => setSlideProps({bg: ev.target.value})},
            BG_NAMES.map(([v, label]) => h('option', {key: v, value: v}, label)), s.bg && !BG_NAMES.some(([v]) => v === s.bg) ? h('option', {key: 'own', value: 'own', disabled: true}, 'Own colour') : null),
          h('select', {key: 'tr', value: s.transition || 'none', 'aria-label': 'Transition', title: 'Transition into this slide when presenting', 'data-testid': 'slides-transition', onChange: (ev) => setSlideProps({transition: ev.target.value})},
            TRANSITION_NAMES.map(([v, label]) => h('option', {key: v, value: v}, label))),
          h('button', {key: 'bd', type: 'button', 'aria-pressed': Boolean(s.build), title: 'When presenting, show the elements and list lines one click at a time', 'data-testid': 'slides-build', onClick: () => setSlideProps({build: !s.build})}, 'Step by step')] : null,
        e && e.kind === 'shape' && look.system ? [h('button', {key: 'fp', type: 'button', title: 'Primary colour of the design system', onClick: () => styleSel({fill: 'primary'})}, h('span', {className: 'vxs-sw', style: {background: look.primary}})), h('button', {key: 'fa', type: 'button', title: 'Accent colour of the design system', onClick: () => styleSel({fill: 'accent'})}, h('span', {className: 'vxs-sw', style: {background: look.accent}}))] : null,
        e && e.kind === 'table' ? [
          h('button', {key: 'r+', type: 'button', title: 'Add a row', onClick: () => tableAct('row+')}, '+ Row'), h('button', {key: 'r-', type: 'button', title: 'Remove the last row', onClick: () => tableAct('row-')}, '\u2212 Row'),
          h('button', {key: 'c+', type: 'button', title: 'Add a column', onClick: () => tableAct('col+')}, '+ Column'), h('button', {key: 'c-', type: 'button', title: 'Remove the last column', onClick: () => tableAct('col-')}, '\u2212 Column'),
          h('button', {key: 'hd', type: 'button', 'aria-pressed': Boolean(e.style.header), title: 'First row as a header', onClick: () => tableAct('header')}, 'Header')] : null,
        e && e.kind === 'video' ? h('button', {type: 'button', title: 'Change the video link', onClick: () => { const url = window.prompt('Video address', e.src || 'https://'); if (url && videoOf(url.trim())) setEl({...e, src: url.trim()}); else if (url) setError('Use a YouTube or Vimeo link, or an https link to an .mp4 or .webm file.'); }}, 'Video link') : null,
        e && e.kind === 'chart' ? h('button', {type: 'button', onClick: (ev) => popAt(ev, 'chart')}, 'Edit data') : null,
        e ? [h('button', {key: 'f', type: 'button', title: 'Bring to front', onClick: () => orderEl('front')}, '\u2912'), h('button', {key: 'k', type: 'button', title: 'Send to back', onClick: () => orderEl('back')}, '\u2913'), h('button', {key: 'd', type: 'button', title: 'Delete', style: {color: '#c0392b'}, onClick: () => removeEl(e.id)}, '\u2715')] : null,
        h('span', {style: {flex: 1}}),
        slides.length ? h('button', {type: 'button', 'aria-pressed': rail, onClick: toggleRail, 'data-testid': 'slides-rail', title: rail ? 'Hide the slide list' : 'Show the slide list'}, ICON(SICONS.rail)) : null,
        slides.length && !rail ? h('span', {className: 'vxs-pager'},
          h('button', {type: 'button', title: 'Previous slide', disabled: curIndex <= 0, onClick: () => { stopEdit(); setSel(null); setCur(slides[curIndex - 1].id); }, 'data-testid': 'slides-prev'}, '\u2039'),
          h('span', null, (curIndex + 1) + ' / ' + slides.length),
          h('button', {type: 'button', title: 'Next slide', disabled: curIndex >= slides.length - 1, onClick: () => { stopEdit(); setSel(null); setCur(slides[curIndex + 1].id); }, 'data-testid': 'slides-next'}, '\u203a'),
          canEdit ? h('button', {type: 'button', title: 'New slide', onClick: (ev) => popAt(ev, 'layout')}, '+') : null) : null,
        look.system ? h('span', {className: 'vxa-wide', style: {fontSize: 12, color: '#8a8f98', padding: '0 6px'}, title: 'The design system of this deck'}, look.system) : null,
        h('button', {type: 'button', disabled: !canEdit, onClick: (ev) => popAt(ev, 'theme'), 'data-testid': 'slides-theme', title: look.system ? 'The design system draws the slides; the theme shows when there is none' : 'Theme'}, h('span', {className: 'vxs-sw', style: {background: theme.accent}}), 'Theme'),
        h('button', {type: 'button', 'aria-pressed': side, onClick: () => setSide((v) => !v), 'data-testid': 'slides-comments', title: 'Comments'}, ICON(SICONS.comment), String(comments.filter((c) => !c.resolved).length)),
        h('button', {type: 'button', disabled: !slides.length, onClick: () => startShow(curIndex), 'data-testid': 'slides-present-btn'}, '\u25b6 Present'),
        h('button', {type: 'button', disabled: !slides.length, title: 'More ways to present', 'aria-label': 'More ways to present', 'aria-haspopup': 'menu', 'aria-expanded': pop?.kind === 'present', 'data-testid': 'slides-present-more', style: {minWidth: 22, padding: '0 4px', marginLeft: -4}, onClick: (ev) => popAt(ev, 'present')}, '\u25be'),
        h('input', {ref: fileRef, type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true, onChange: (ev) => { void addImage(ev.target.files?.[0]); ev.target.value = ''; }}));

      const strip = h('div', {className: 'vxs-strip', 'aria-label': 'Slides', 'data-testid': 'slides-strip'},
        slides.map((x, i) => h('div', {key: x.id, className: 'vxs-th' + (x.id === s?.id ? ' on' : '') + (dropAt === i ? ' drop' : ''), draggable: canEdit, 'data-testid': 'slides-thumb',
          onClick: () => { stopEdit(); setCur(x.id); setSel(null); },
          onDragStart: (ev) => { dragSlide.current = x.id; ev.dataTransfer.effectAllowed = 'move'; try { ev.dataTransfer.setData('text/plain', x.id); } catch { /* old browsers */ } },
          onDragOver: (ev) => { if (!dragSlide.current) return; ev.preventDefault(); const r = ev.currentTarget.getBoundingClientRect(); setDropAt(ev.clientY > r.top + r.height / 2 ? i + 1 : i); },
          onDragEnd: () => { dragSlide.current = null; setDropAt(null); },
          onDrop: (ev) => { ev.preventDefault(); if (dragSlide.current != null && dropAt != null) moveSlide(dragSlide.current, dropAt); dragSlide.current = null; setDropAt(null); }},
          h('span', null, i + 1),
          h('div', {className: 'vxs-mini'}, h(SlideView, {slide: x, look, charts: state.charts, width: DW, scale: (window.innerWidth <= 760 ? 74 : 132) / DW})),
          openOn(x.id) ? h('i', null, openOn(x.id)) : null,
          canEdit ? h('div', {className: 'vxs-act', onClick: (ev) => ev.stopPropagation()},
            h('button', {type: 'button', title: 'Duplicate', onClick: () => insertSlide(reid(x), x.id)}, '\u29c9'),
            h('button', {type: 'button', title: 'Delete slide', onClick: () => deleteSlide(x.id)}, '\u2715')) : null)),
        canEdit ? h('button', {type: 'button', className: 'vxs-new', 'data-testid': 'slides-new', onClick: (ev) => popAt(ev, 'layout')}, '+ New slide') : null);

      const commentCard = (c) => h('div', {key: c.id, className: 'vxd-card' + (active === c.id ? ' on' : ''), 'data-testid': 'slides-comment', onClick: () => { setActive(c.id); if (c.slide && slideOf(c.slide)) setCur(c.slide); }},
        h('div', {className: 'q'}, 'Slide ' + (deck().slides.findIndex((x) => x.id === c.slide) + 1 || '?') + (c.element ? ' \u00b7 an element' : '')),
        c.messages.map((m) => h('div', {key: m.id, className: 'vxd-msg'},
          h('div', {className: 'who'}, h('i', {className: m.author === 'agent' ? 'agent' : ''}, m.author === 'agent' ? '\u2726' : initial(m.name)), m.name || (m.author === 'agent' ? 'Vertex' : 'You'), h('span', null, ago(m.at))),
          h('p', null, m.text))),
        waiting?.commentId === c.id ? h('div', {className: 'vxd-working'}, h('i'), 'Vertex is working on it\u2026') : null,
        c.resolved ? h('div', {className: 'row'}, h('span', null, 'Resolved'), h('button', {type: 'button', className: 'vxa-btn', onClick: () => commentAct({action: 'reopen', comment: c.id})}, 'Reopen'))
          : active === c.id ? h(ReplyBox, {onSend: (text) => commentAct({action: 'reply', comment: c.id, text}), onResolve: () => commentAct({action: 'resolve', comment: c.id}), onDelete: () => { if (window.confirm('Delete this comment thread?')) commentAct({action: 'delete', comment: c.id}); }}) : null);
      const here = s ? comments.filter((c) => c.slide === s.id && !c.resolved) : [];
      const elsewhere = comments.filter((c) => c.slide !== s?.id && !c.resolved);
      const sidePanel = side ? h('div', {className: 'vxs-side', 'aria-label': 'Comments'},
        h('h4', null, s ? 'Slide ' + (curIndex + 1) : 'Comments'),
        here.map(commentCard),
        draft && s ? h('div', {className: 'vxd-card on', 'data-testid': 'slides-comment-draft'}, h('div', {className: 'q'}, sel ? 'On the selected element' : 'On this slide'),
          h(ReplyBox, {first: true, onSend: async (text) => { if (await commentAct({action: 'add', slide: s.id, element: sel || undefined, text})) setDraft(false); }, onCancel: () => setDraft(false)}))
          : canEdit && s ? h('button', {type: 'button', className: 'vxa-btn', style: {width: '100%', marginBottom: 14}, onClick: () => setDraft(true)}, '+ Comment on this slide') : null,
        elsewhere.length ? h('h4', null, 'Other slides') : null,
        elsewhere.map(commentCard),
        comments.some((c) => c.resolved) ? h('h4', null, 'Resolved') : null,
        comments.filter((c) => c.resolved).map(commentCard)) : null;

      // The floating bar at the bottom of the stage: inserts, comment, Ask.
      const barBtn = (key, title, icon, onClick, extra = {}) => h('button', {key, type: 'button', title, 'aria-label': title, disabled: !canEdit || ((!s || s.html) && key !== 'comment'), onClick, 'data-testid': 'slides-bar-' + key, ...extra}, icon);
      const bar = h('div', {className: 'vxs-bar', role: 'toolbar', 'aria-label': 'Insert', 'data-testid': 'slides-bar', onPointerDown: (ev) => ev.stopPropagation(), onClick: (ev) => ev.stopPropagation()},
        barBtn('text', 'Text box', ICON(SICONS.text), addText),
        barBtn('image', 'Image', ICON(SICONS.image), (ev) => popAt(ev, 'image', true), {'aria-expanded': pop?.kind === 'image', 'aria-haspopup': 'menu'}),
        barBtn('video', 'Video', ICON(SICONS.video), addVideo),
        barBtn('table', 'Table', ICON(SICONS.table), addTable),
        barBtn('shape', 'Shapes', ICON(SICONS.shape), (ev) => popAt(ev, 'shape', true), {'aria-expanded': pop?.kind === 'shape', 'aria-haspopup': 'menu'}),
        h('i', {'aria-hidden': 'true'}),
        barBtn('comment', 'Comment', ICON(SICONS.comment), () => { setSide(true); if (s) setDraft(true); }, {'aria-pressed': side}),
        canEdit ? h(AskButton, {onClick: () => { setPop(null); setAskOpen((v) => !v); }}) : null);
      const empty = !slides.length;
      const emptyStage = h('div', {className: 'vxs-empty', 'data-testid': 'slides-empty', onPointerDown: (ev) => ev.stopPropagation()},
        h('span', {className: 'vxs-empty-icon', 'aria-hidden': 'true'}, ICON(SICONS.deck)),
        h('p', null, 'This presentation has no slides yet. Add one, or let the agent add some.'),
        canEdit ? h('button', {type: 'button', className: 'vxa-btn', 'data-testid': 'slides-add-first', onClick: () => insertSlide(reid(state.templates?.title || {layout: 'title', elements: [], notes: ''}), null)}, 'Add slide') : null,
        // Embedded (no chat beside it), the tips and the design system picker show here instead.
        embedded ? h('div', {className: 'tips'}, h(TipStage, {type: 'slides'})) : null,
        embedded ? h(DesignSystemPicker, {id}) : null);

      const versionsLabel = (v) => (v.author === 'agent' ? 'Vertex' : v.author === 'person' ? 'You' : '') + (v.label ? (v.author ? ' \u00b7 ' : '') + v.label : '');
      return h(ArtifactShell, {onClose, embedded, title: a.title, type: 'slides', label: 'Slides', wide: true,
        meta: [preview ? 'Version ' + preview.number + ' of ' + a.version : slides.length + ' slide' + (slides.length === 1 ? '' : 's'), a.projectName || null].filter(Boolean).join(' \u00b7 '),
        right: [
          h('span', {key: 'st', className: 'vxd-status vxa-wide', 'aria-live': 'polite'}, waiting && !waiting.commentId ? 'Vertex is editing\u2026' : saving),
          state.sessionId && openChat ? h('button', {key: 'chat', type: 'button', className: 'vxa-btn vxa-wide', title: 'Open the chat that works on this deck', onClick: () => openChat(state.sessionId)}, 'Chat') : null,
          h('button', {key: 'hist', type: 'button', className: 'vxa-btn', 'aria-expanded': history, title: 'Version history', 'data-testid': 'slides-history', onClick: () => setHistory((v) => !v)}, '\u21ba ' + a.version),
          slides.length ? h('button', {key: 'dl', type: 'button', className: 'vxa-btn', 'aria-haspopup': 'menu', 'aria-expanded': pop?.kind === 'download', title: 'Download as PowerPoint or PDF', 'data-testid': 'slides-download', onClick: (ev) => popAt(ev, 'download')}, 'Download') : null,
          h('button', {key: 'share', type: 'button', className: 'vxa-btn', 'aria-expanded': sharing, onClick: () => setSharing((v) => !v)}, 'Share'),
        ]},
        sharing ? h(SharePanel, {item: a, onClose: () => setSharing(false)}) : null,
        history ? h('div', {className: 'vxd-hist', role: 'dialog', 'aria-label': 'Version history'},
          [...a.versions].reverse().map((v) => h('button', {key: v.id, type: 'button', 'aria-current': (preview?.number ?? a.version) === v.number, onClick: () => showVersion(v.number)},
            h('b', null, 'Version ' + v.number + (v.number === a.version ? ' (current)' : '')), h('span', null, [ago(v.createdAt), versionsLabel(v)].filter(Boolean).join(' \u00b7 '))))) : null,
        h('div', {className: 'vxs-wrap', onClick: () => setPop(null)},
          preview ? h('div', {className: 'vxa-ask', style: {position: 'static', margin: 8}},
            h('p', null, h('b', null, 'Version ' + preview.number), h('span', null, 'You are looking at an earlier version. Restoring it makes it the newest; nothing is lost.')),
            h('button', {type: 'button', className: 'vxa-btn', onClick: () => setPreview(null)}, 'Back to current'),
            h('button', {type: 'button', className: 'vxa-btn primary', onClick: restore}, 'Restore')) : null,
          error ? h('div', {className: 'vxa-ask', role: 'alert', style: {position: 'static', margin: 8}}, h('p', null, error), h('button', {type: 'button', className: 'vxa-btn', onClick: () => setError('')}, 'Dismiss')) : null,
          tools,
          h('div', {className: 'vxs-main'},
            empty || !rail ? null : strip,
            h('div', {className: 'vxs-center'},
              h('div', {className: 'vxs-stage bar', ref: stageRef, 'data-testid': 'slides-stage', onPointerDown: () => { stopEdit(); setSel(null); }},
                empty ? emptyStage : s ? h(SlideView, {slide: s, look, charts: state.charts, scale, width: DW, editable: canEdit, sel, hot: hotEl, editing,
                  onDown, onEdit: (eid) => { setSel(eid); setEditing(eid); },
                  onText: (eid, html) => { setEditing(null); const hx = slideOf(eid); if (hx?.html) { if (hx.html !== html) { hx.html = html; queue({op: 'set_html', slide: hx.id, html}, 'h:' + hx.id); } else rerender(); return; } const x = elOf(eid); if (x && x.text !== html) setEl({...x, text: html}); else rerender(); },
                  onRows: (eid, rows) => { setEditing(null); const x = elOf(eid); if (x && JSON.stringify(x.rows) !== JSON.stringify(rows)) setEl({...x, rows}); else rerender(); },
                  onBack: (ev) => { ev.stopPropagation(); stopEdit(); setSel(null); }}) : null,
                !askOpen && canEdit ? h('div', {className: 'vxs-pill'}, h(WorkingPill, {id})) : null,
                askOpen && canEdit ? h('div', {onPointerDown: (ev) => ev.stopPropagation(), onClick: (ev) => ev.stopPropagation()},
                  h(AskBar, {id, onAsk: askAgent, onClose: () => setAskOpen(false), placeholder: sel ? 'Describe a change to the selected element' : s ? 'Describe a change to this slide or the deck' : 'Describe the slides to make'})) : null,
                bar),
              s ? h('div', {className: 'vxs-notes'}, h('label', {htmlFor: 'vxs-notes-' + id}, 'Speaker notes'),
                h('textarea', {id: 'vxs-notes-' + id, key: s.id, readOnly: !canEdit, value: s.notes || '', placeholder: 'Click to add speaker notes', 'data-testid': 'slides-notes', onChange: (ev) => setNotes(ev.target.value)})) : null),
            sidePanel),
          popEl));
    }
    // A chart's data, edited as its JSON (kind, title, labels, series).
    function ChartData({chart, onApply, onCancel}) {
      const [text, setText] = useState(() => JSON.stringify(chart, null, 1));
      const [bad, setBad] = useState('');
      const apply = () => { try { const c = JSON.parse(text); if (!c || !Array.isArray(c.labels)) throw new Error('labels must be a list'); onApply(c); } catch (e) { setBad(e.message); } };
      return h('div', {style: {display: 'flex', flexDirection: 'column', gap: 6}},
        h('textarea', {value: text, autoFocus: true, 'aria-label': 'Chart data', onChange: (ev) => setText(ev.target.value)}),
        bad ? h('span', {style: {color: '#c0392b', fontSize: 12}}, bad) : h('span', {style: {fontSize: 11.5, color: '#8a8f98'}}, 'kind: bar, line, area or pie'),
        h('div', {style: {display: 'flex', gap: 6, justifyContent: 'flex-end'}}, h('button', {type: 'button', className: 'vxa-btn', onClick: onCancel}, 'Cancel'), h('button', {type: 'button', className: 'vxa-btn primary', onClick: apply}, 'Apply')));
    }
    // The card's picture on the Artifacts page: the first slide in its theme (slides.js deckPreview).
    function SlidesThumb({item}) {
      ensureSlidesStyle();
      const p = item.preview;
      if (!p?.theme) return h('div', {className: 'vxs-card', style: {background: '#fff'}});
      const pc = (v, of) => (v / of * 100) + '%';
      const W = p.size === '4:3' ? 1200 : 1600;
      return h('div', {className: 'vxs-card', style: {background: p.theme.bg, color: p.theme.fg, fontFamily: SFONTS[p.theme.font] || SFONTS.sans, ...(W === 1200 ? {aspectRatio: '4/3', left: '22%', right: '22%'} : {})}},
        (p.elements || []).map((e, i) => h('div', {key: i, style: {left: pc(e.x, W), top: pc(e.y, 900), width: pc(e.w, W), height: pc(e.h, 900), fontSize: ((e.size || 32) / (W / 100)) + 'cqw', fontWeight: e.bold ? 700 : 400, textAlign: e.align || 'left', color: e.color || undefined,
          background: e.k === 'shape' ? (e.shape === 'arrow' ? undefined : e.fill || p.theme.accent) : e.k === 'image' ? 'rgba(128,128,128,.25)' : e.k === 'video' ? '#111' : e.k === 'chart' || e.k === 'table' ? 'rgba(128,128,128,.12)' : (e.fill || undefined), borderRadius: e.shape === 'ellipse' ? '50%' : undefined, padding: e.k === 'text' ? '.3cqw .5cqw' : 0, boxSizing: 'border-box'}},
          e.k === 'chart' ? '\u2581\u2583\u2585\u2587' : e.k === 'shape' && e.shape === 'arrow' ? h('svg', {viewBox: '0 0 10 10', preserveAspectRatio: 'none', style: {width: '100%', height: '100%'}}, h('path', {d: 'M0 5H8M7 2L10 5L7 8', stroke: e.fill || p.theme.accent, fill: 'none'})) : e.list && e.t ? e.t.split('\n').map((l) => '\u2022 ' + l).join('\n') : e.t || '')),
        p.count > 1 ? h('div', {style: {right: '2%', bottom: '3%', fontSize: '3cqw', opacity: 0.5}}, p.count + ' slides') : null);
    }
    KINDS.slides = {label: 'Slides', order: 2, Editor: ({id, onClose, embedded}) => h(SlidesEditor, {id, onClose, embedded}), Thumb: SlidesThumb};
    KIND_TOOLS.push(['slides', 'slides']);
