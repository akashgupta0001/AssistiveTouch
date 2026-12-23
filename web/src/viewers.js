import { Buffer } from 'buffer';
import JSZip from 'jszip';
import { fixPptx } from './pptxfix.js';
import DOMPurify from 'dompurify';
import { decodeText, ext, fmtSize, looksText } from './detect.js';

const user = (h, p) => Object.assign(new Error(h), { user: [h, p] });
const buf = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const later = () => new Promise(r => setTimeout(r));
const V = {};
export async function view(kind, c) {
  if (kind === 'zipfam') kind = await zipKind(c);
  if (kind === 'olefam') kind = await oleKind(c);
  await V[kind](c);
}

// ---- containers ----
async function zipKind(c) {
  let z; try { z = c.zip = await JSZip.loadAsync(c.bytes); } catch { throw user('This file could not be read', 'It looks damaged or was not fully downloaded. Try downloading it again.'); }
  const has = p => Object.keys(z.files).some(f => f.startsWith(p));
  if (has('word/')) return 'docx';
  if (has('xl/')) return 'sheet';
  if (has('ppt/')) return 'pptx';
  const mt = z.file('mimetype') ? (await z.file('mimetype').async('string')).trim() : '';
  if (mt.includes('epub')) return 'epub';
  if (mt.includes('spreadsheet')) return 'sheet';
  if (mt.includes('presentation') || mt.includes('graphics')) return 'odp';
  if (mt.includes('opendocument.text')) return 'odt';
  if (ext(c.name) === 'numbers') return 'sheet';
  return 'zip';
}
async function oleKind(c) {
  const { CFB } = await import('@e965/xlsx');
  const f = c.cfb = CFB.read(c.bytes, { type: 'array' });
  c.CFB = CFB;
  const has = n => f.FullPaths.some(p => p.endsWith('/' + n));
  if (has('EncryptedPackage')) throw user('This Office file is password protected', 'Doc Reader can open locked PDFs, but not locked Word, Excel or PowerPoint files. Open it in the Office app, or ask for an unlocked copy.');
  if (has('WordDocument')) return 'doc';
  if (has('Workbook') || has('Book')) return 'sheet';
  if (has('PowerPoint Document')) return 'ppt';
  if (has('__properties_version1.0')) return 'msg';
  return 'unknown';
}
V.bad = () => { throw user('This file could not be read', 'It looks damaged, or its name does not match what is inside.'); };
V.unknown = () => { throw user('This type of file is not supported', 'Doc Reader does not know this format. Another app on your phone may be able to open it.'); };

// ---- PDF ----
V.pdf = async c => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/js/pdf.worker.js';
  const task = pdfjs.getDocument({ data: c.bytes.slice(), cMapUrl: '/pdf/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdf/standard_fonts/', useWorkerFetch: false, isEvalSupported: false, enableXfa: false });
  let cancelled; const stop = new Promise((_, r) => cancelled = r);
  task.onPassword = (cb, reason) => c.password(reason === 2).then(cb, cancelled);
  c.cleanup.push(() => task.destroy());
  const pdf = await Promise.race([task.promise, stop]);
  const n = pdf.numPages, first = (await pdf.getPage(1)).getViewport({ scale: 1 });
  c.mode = 'pdf'; c.pagesSel = '.pdfpage';
  const pages = [];
  const width = () => c.scroll.clientWidth;
  const size = p => { const w = width() * c.zoom; p.box.style.width = w + 'px'; p.box.style.height = w * p.vh / p.vw + 'px'; };
  for (let i = 1; i <= n; i++) {
    const p = { i, box: c.el('div', 'pdfpage'), vw: first.width, vh: first.height, on: false, gen: 0 };
    p.box.p = p; size(p); pages.push(p);
  }
  c.stage.append(...pages.map(p => p.box)); c.stage.style.paddingBottom = '70px';
  const drop = p => { p.gen++; p.task?.cancel(); p.task = null; p.box.replaceChildren(); };
  let query = '';
  const mark = p => { for (const s of p.box.querySelectorAll('.textLayer span')) s.classList.toggle('hit', !!query && s.textContent.toLowerCase().includes(query)); };
  async function draw(p) {
    const g = ++p.gen, page = await pdf.getPage(p.i); if (g !== p.gen || c.dead) return;
    const v1 = page.getViewport({ scale: 1 });
    if (v1.width !== p.vw || v1.height !== p.vh) {
      const above = p.box.getBoundingClientRect().bottom < c.scroll.getBoundingClientRect().top, h = p.box.offsetHeight;
      p.vw = v1.width; p.vh = v1.height; size(p); if (above) c.scroll.scrollTop += p.box.offsetHeight - h;
    }
    const css = width() * c.zoom / p.vw, vp = page.getViewport({ scale: css });
    let r = Math.min(devicePixelRatio || 1, 3); r = Math.min(r, Math.sqrt(12e6 / (vp.width * vp.height)));
    const cv = c.el('canvas'), rv = page.getViewport({ scale: css * r }); cv.width = Math.floor(rv.width); cv.height = Math.floor(rv.height);
    p.task?.cancel(); p.task = page.render({ canvasContext: cv.getContext('2d', { alpha: false }), viewport: rv });
    try { await p.task.promise; } catch { return; }
    if (g !== p.gen || c.dead) return;
    const tl = c.el('div', 'textLayer'); tl.style.setProperty('--scale-factor', css);
    p.box.replaceChildren(cv, tl);
    try {
      await new pdfjs.TextLayer({ textContentSource: await page.getTextContent(), container: tl, viewport: vp }).render(); mark(p);
      for (const a of await page.getAnnotations()) {
        if (a.subtype !== 'Link' || !(a.url || a.dest) || g !== p.gen) continue;
        const q = vp.convertToViewportRectangle(a.rect), e = c.el('a');
        Object.assign(e.style, { left: Math.min(q[0], q[2]) + 'px', top: Math.min(q[1], q[3]) + 'px', width: Math.abs(q[2] - q[0]) + 'px', height: Math.abs(q[3] - q[1]) + 'px' });
        if (a.url) e.href = a.url; else e.onclick = async () => {
          const d = typeof a.dest === 'string' ? await pdf.getDestination(a.dest) : a.dest;
          if (d) pages[typeof d[0] === 'object' ? await pdf.getPageIndex(d[0]) : d[0]]?.box.scrollIntoView();
        };
        e.setAttribute('aria-label', a.url || 'Go to section'); p.box.append(e);
      }
    } catch (e) { console.warn(e); }
  }
  const io = new IntersectionObserver(es => { for (const e of es) { const p = e.target.p; if (e.isIntersecting === p.on) continue; p.on = e.isIntersecting; p.on ? draw(p).catch(console.warn) : drop(p); } }, { root: c.scroll, rootMargin: '700px 0px' });
  pages.forEach(p => io.observe(p.box)); c.cleanup.push(() => io.disconnect());
  c.onZoom = () => { for (const p of pages) { size(p); if (p.on) draw(p).catch(console.warn); } };
  let texts = null, hits = [], at = -1;
  c.find = {
    clear() { query = ''; hits = []; at = -1; pages.forEach(mark); },
    async go(q, fwd, again) {
      query = q.toLowerCase();
      if (!again) {
        const my = query; hits = []; at = -1;
        document.getElementById('hits').textContent = 'Searching…';
        texts ||= [];
        for (let i = 0; i < n; i++) {
          if (texts[i] == null) texts[i] = (await (await pdf.getPage(i + 1)).getTextContent()).items.map(t => t.str + (t.hasEOL ? '\n' : '')).join('').toLowerCase();
          if (c.dead || query !== my) return;
          for (let k = texts[i].indexOf(my); k >= 0; k = texts[i].indexOf(my, k + my.length)) hits.push(i);
        }
        pages.forEach(mark);
        const cur = pages.findIndex(p => p.box.getBoundingClientRect().bottom > 120);
        at = hits.findIndex(h => h >= cur) - 1; if (at === -2) at = -1; fwd = true;
      }
      if (!hits.length) return window.onFind(0, 0);
      at = (at + (fwd ? 1 : -1) + hits.length) % hits.length; window.onFind(at + 1, hits.length);
      const p = pages[hits[at]], nth = hits.slice(0, at).filter(h => h === hits[at]).length;
      p.box.scrollIntoView();
      for (let t = 0; t < 40; t++) { const m = p.box.querySelectorAll('.hit'); if (m.length) { m[Math.min(nth, m.length - 1)].scrollIntoView({ block: 'center', inline: 'nearest' }); break; } await new Promise(r => setTimeout(r, 75)); }
    },
  };
};

// Office bullets use private characters of fonts that phones do not have.
const SYM = { '\uF0B7': '•', '\uF0A7': '▪', '\uF0D8': '➢', '\uF0FC': '✓', '\uF076': '❖', '\uF0A8': '□', '\uF0E0': '→', '\uF0B0': '°', '\uF02D': '–', '\uF06F': '○', '\uF06E': '■', '\uF071': '❑' };
const sym = t => t.replace(/[\uF020-\uF0FF]/g, x => SYM[x] || '•');
function fixSymbols(root) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) if (/[\uF020-\uF0FF]/.test(w.currentNode.data)) w.currentNode.data = sym(w.currentNode.data);
}

// ---- Word ----
V.docx = async c => {
  const { renderAsync } = await import('docx-preview');
  const body = c.el('div', 'paper'), style = c.el('div'); c.stage.append(style, body);
  await renderAsync(c.bytes, body, style, { inWrapper: true, breakPages: true, ignoreLastRenderedPageBreak: false, experimental: true, renderChanges: false, useBase64URL: true, renderComments: false });
  fixSymbols(c.stage);
  c.pagesSel = c.fit = 'section.docx';
};
V.doc = async c => {
  const [{ default: Ole }, { default: Reader }] = await Promise.all([import('word-extractor/lib/word-ole-extractor.js'), import('word-extractor/lib/buffer-reader.js')]);
  const r = new Reader(Buffer.from(c.bytes)); await r.open();
  const d = await new Ole().extract(r);
  const parts = [d.getHeaders({ includeFooters: false }), d.getBody(), d.getTextboxes?.({ includeHeadersAndFooters: false }), d.getFootnotes(), d.getEndnotes()].filter(s => s && s.trim());
  if (!parts.length) throw user('No text found', 'This old Word file has no readable text. It may contain only pictures.');
  c.note('Old Word format: showing the text without pictures or layout.');
  c.stage.className = 'reflow'; const t = c.el('div', 'text'); t.style.font = '16px/1.6 Roboto,sans-serif'; t.style.tabSize = 8;
  t.textContent = parts.join('\n\n'); c.stage.append(t);
};
// The RTF viewer ignores tables, so turn cells into tabs and rows into lines.
function rtfTables(b) {
  const s = new TextDecoder('latin1').decode(b); if (/\\bin\d/.test(s)) return buf(b);
  let raw = ''; for (let i = 0; i < b.length; i += 32768) raw += String.fromCharCode(...b.subarray(i, i + 32768));
  raw = raw.replace(/\\(nest)?cell(?![a-z])/g, '\\emspace  | \\emspace ').replace(/\\(nest)?row(?![a-z])/g, '\\par');
  const o = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) o[i] = raw.charCodeAt(i); return o.buffer;
}
V.rtf = async c => {
  const [R, W, E] = await Promise.all([import('rtf.js/dist/RTFJS.bundle.js'), import('rtf.js/dist/WMFJS.bundle.js'), import('rtf.js/dist/EMFJS.bundle.js')]).then(a => a.map(m => m.default?.Document || m.default?.Renderer || m.default?.RTFJS || m.default?.WMFJS || m.default?.EMFJS ? m.default : m));
  const RTFJS = R.RTFJS || R, WMFJS = W.WMFJS || W, EMFJS = E.EMFJS || E;
  RTFJS.loggingEnabled(false); WMFJS.loggingEnabled(false); EMFJS.loggingEnabled(false);
  const els = await new RTFJS.Document(rtfTables(c.bytes), {}).render();
  const p = c.el('div', 'sheetpaper paper'); p.style.cssText = 'width:794px;padding:60px;min-height:1000px'; p.append(...els); fixSymbols(p);
  c.stage.append(p); c.fit = '.sheetpaper';
};

// ---- Excel and tables ----
const colName = i => { let s = ''; for (i++; i; i = (i - 1) / 26 | 0) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
V.csv = c => V.sheet(c, true);
V.sheet = async (c, csv) => {
  const X = await import('@e965/xlsx');
  if (!csv && looksText(c.bytes) && /<html|<table/i.test(decodeText(c.bytes.subarray(0, 4096)))) return V.html(c);
  let wb;
  try {
    wb = csv ? X.read(decodeText(c.bytes).replace(/^\uFEFF/, ''), { type: 'string', raw: true, ...(ext(c.name) === 'tsv' ? { FS: '\t' } : {}) }) : X.read(c.bytes, { type: 'array', cellFormula: false, cellHTML: false });
  } catch (e) {
    if (/password|encrypt/i.test(e.message)) throw user('This Excel file is password protected', 'Doc Reader cannot open locked Excel files. Open it in Excel, or ask for an unlocked copy.');
    throw e;
  }
  const names = wb.SheetNames.filter((n, i) => !wb.Workbook?.Sheets?.[i]?.Hidden);
  const show = i => {
    c.io?.disconnect(); c.stage.replaceChildren(); c.scroll.scrollTo(0, 0);
    const ws = wb.Sheets[names[i]], R = ws?.['!ref'] && X.utils.decode_range(ws['!ref']);
    if (!R) { c.flush = null; const m = c.el('div', 'msg'); m.append(c.el('p', '', 'This sheet is empty.')); c.stage.append(m); return; }
    const at = (r, k) => ws[X.utils.encode_cell({ r, c: k })];
    // Trim formatted-but-empty rows and columns at the end.
    let er = 0, ec = 0; for (const k in ws) if (k[0] !== '!') { const v = ws[k]; if (v.v !== undefined && v.v !== '') { const a = X.utils.decode_cell(k); if (a.r > er) er = a.r; if (a.c > ec) ec = a.c; } }
    const hideC = k => ws['!cols']?.[k]?.hidden, hideR = r => ws['!rows']?.[r]?.hidden;
    const span = new Map(), skip = new Set();
    for (const m of ws['!merges'] || []) {
      const e = Math.min(m.e.r, er), f = Math.min(m.e.c, ec); if (m.s.r > er || m.s.c > ec) continue;
      let rs = 0, cs = 0; for (let r = m.s.r; r <= e; r++) if (!hideR(r)) rs++; for (let k = m.s.c; k <= f; k++) if (!hideC(k)) cs++;
      span.set(m.s.r + ',' + m.s.c, [rs, cs]);
      if ((e - m.s.r) * (f - m.s.c) < 1e5) for (let r = m.s.r; r <= e; r++) for (let k = m.s.c; k <= f; k++) if (r !== m.s.r || k !== m.s.c) skip.add(r + ',' + k);
    }
    const t = c.el('table', 'sheet'), hd = c.el('thead'), hr = c.el('tr'), tb = c.el('tbody'); hr.append(c.el('th'));
    for (let k = 0; k <= ec; k++) if (!hideC(k)) { const h = c.el('th', '', colName(k)), w = ws['!cols']?.[k]?.wpx; if (w) h.style.minWidth = Math.min(w, 300) + 'px'; hr.append(h); }
    hd.append(hr); t.append(hd, tb); const end = c.el('div'); end.style.height = '1px'; c.stage.append(t, end);
    let row = 0;
    const more = n => {
      const f = document.createDocumentFragment();
      for (; n > 0 && row <= er; row++) {
        if (hideR(row)) continue; n--;
        const tr = c.el('tr'); tr.append(c.el('th', '', row + 1));
        for (let k = 0; k <= ec; k++) {
          if (hideC(k) || skip.has(row + ',' + k)) continue;
          const v = at(row, k), s = !v || v.v === undefined ? '' : v.w !== undefined ? v.w : X.utils.format_cell(v);
          const td = c.el('td', v?.t === 'n' || v?.t === 'd' ? 'n' : s.length > 40 || s.includes('\n') ? 'w' : '', s);
          const m = span.get(row + ',' + k); if (m) { if (m[0] > 1) td.rowSpan = m[0]; if (m[1] > 1) td.colSpan = m[1]; }
          tr.append(td);
        }
        f.append(tr);
      }
      tb.append(f); if (row > er) c.io?.disconnect();
    };
    const step = Math.max(20, Math.min(200, 8000 / (ec + 1) | 0));
    c.io = new IntersectionObserver(e => { if (e[0].isIntersecting) { more(step); c.io.unobserve(end); if (row <= er) c.io.observe(end); } }, { root: c.scroll, rootMargin: '1200px 0px' });
    more(step); if (row <= er) c.io.observe(end);
    c.flush = () => more(20000);
  };
  c.cleanup.push(() => c.io?.disconnect());
  c.tabs(names, show); show(0);
};

// ---- PowerPoint ----
V.pptx = async c => {
  const { init } = await import('pptx-preview');
  const d = c.el('div'); c.stage.append(d);
  const w = 960, p = init(d, { width: w, height: 540, mode: 'list' });
  try { await fixPptx(c.zip); } catch (e) { console.warn(e); }
  await p.preview(await c.zip.generateAsync({ type: 'arraybuffer', compression: 'STORE' }));
  c.pagesSel = '.pptx-preview-slide-wrapper'; c.fit = '.pptx-preview-slide-wrapper'; c.cleanup.push(() => p.destroy?.());
  if (!c.stage.querySelector(c.pagesSel)) throw new Error('no slides');
};
V.ppt = async c => {
  const f = c.cfb && c.CFB.find(c.cfb, 'PowerPoint Document'); if (!f) return V.bad();
  const b = Uint8Array.from(f.content), dv = new DataView(b.buffer);
  const outline = [], slides = []; let sink = null;
  const u16 = (o, n) => new TextDecoder('utf-16le').decode(b.subarray(o, o + n)), a8 = (o, n) => new TextDecoder('windows-1252').decode(b.subarray(o, o + n));
  const walk = (o, end, inList) => {
    while (o + 8 <= end) {
      const vi = dv.getUint16(o, true), t = dv.getUint16(o + 2, true), len = dv.getUint32(o + 4, true), s = o + 8, e = Math.min(s + len, end);
      if (t === 4080) { if (vi >> 4 === 0) { outline.length = 0; walk(s, e, true); } }
      else if (t === 1006) { const keep = sink; slides.push(sink = []); walk(s, e, false); sink = keep; }
      else if (t === 1011 && inList) outline.push(sink = []);
      else if (t === 4000) sink?.push(u16(s, e - s)); else if (t === 4008) sink?.push(a8(s, e - s));
      else if ((vi & 15) === 15 && t !== 1016 && t !== 1008) walk(s, e, inList);
      o = s + len;
    }
  };
  walk(0, b.length, false);
  const clean = s => s.replace(/[\r\v]/g, '\n').replace(/\0/g, '').trim(), n = Math.max(outline.length, slides.length);
  c.stage.className = 'reflow'; c.note('Old PowerPoint format: showing the text of each slide without pictures or layout.');
  for (let i = 0; i < n; i++) {
    const txt = [...new Set([...(outline[i] || []), ...(slides[i] || [])].map(clean).filter(x => x && x !== '*'))];
    const s = c.el('div', 'slidetext'); s.append(c.el('h3', '', 'Slide ' + (i + 1)), c.el('div', '', txt.join('\n\n') || 'No text on this slide')); c.stage.append(s);
  }
  if (!n) throw user('No text found', 'This old PowerPoint file has no readable text.');
  c.pagesSel = '.slidetext';
};

// ---- OpenDocument ----
async function odf(c) {
  const xml = async f => new DOMParser().parseFromString(c.zip.file(f) ? await c.zip.file(f).async('string') : '<x/>', 'application/xml');
  const [con, sty] = await Promise.all([xml('content.xml'), xml('styles.xml')]);
  const styles = {}, attrs = e => { const o = {}; for (const a of e?.attributes || []) o[a.name] = a.value; return o; };
  for (const d of [sty, con]) for (const s of d.getElementsByTagName('style:style')) styles[s.getAttribute('style:name')] = { parent: s.getAttribute('style:parent-style-name'), t: attrs(s.getElementsByTagName('style:text-properties')[0]), p: attrs(s.getElementsByTagName('style:paragraph-properties')[0]), g: attrs(s.getElementsByTagName('style:graphic-properties')[0]) };
  const res = (n, k) => { const s = styles[n]; return s ? { ...(s.parent !== n && res(s.parent, k)), ...s[k] } : {}; };
  const css = (e, n, block) => {
    const t = res(n, 't'), p = block ? res(n, 'p') : {}, s = e.style;
    if (t['fo:font-weight'] === 'bold') s.fontWeight = 700; if (t['fo:font-style'] === 'italic') s.fontStyle = 'italic';
    if ((t['style:text-underline-style'] || 'none') !== 'none') s.textDecoration = 'underline'; if ((t['style:text-line-through-style'] || 'none') !== 'none') s.textDecoration += ' line-through';
    if (t['fo:color']) s.color = t['fo:color']; if (/pt$/.test(t['fo:font-size'])) s.fontSize = t['fo:font-size'];
    if (/^#/.test(t['fo:background-color'])) s.backgroundColor = t['fo:background-color'];
    if (p['fo:text-align']) s.textAlign = p['fo:text-align']; if (p['fo:margin-left']) s.marginLeft = p['fo:margin-left'];
  };
  const kids = async (n, into) => { for (const k of n.childNodes) await node(k, into); };
  const wrap = async (tag, n, into, block) => { const e = c.el(tag); css(e, n.getAttribute('text:style-name'), block); await kids(n, e); into.append(e); return e; };
  async function node(n, into) {
    if (n.nodeType === 3) return into.append(n.data);
    if (n.nodeType !== 1) return;
    switch (n.nodeName) {
      case 'text:p': return wrap('p', n, into, true);
      case 'text:h': return wrap('h' + Math.min(6, +n.getAttribute('text:outline-level') || 1), n, into, true);
      case 'text:span': return wrap('span', n, into);
      case 'text:a': { const e = await wrap('a', n, into), h = n.getAttribute('xlink:href') || ''; if (/^(https?|mailto):/i.test(h)) e.href = h; return; }
      case 'text:s': return into.append('\u00a0'.repeat(Math.min(500, +n.getAttribute('text:c') || 1)));
      case 'text:tab': return into.append('\u2003'); case 'text:line-break': return into.append(c.el('br'));
      case 'text:list': return wrap('ul', n, into); case 'text:list-item': case 'text:list-header': return wrap('li', n, into);
      case 'table:table': return wrap('table', n, into); case 'table:table-row': return wrap('tr', n, into);
      case 'table:table-cell': { const e = await wrap('td', n, into); e.colSpan = +n.getAttribute('table:number-columns-spanned') || 1; e.rowSpan = +n.getAttribute('table:number-rows-spanned') || 1; return; }
      case 'draw:image': { const f = c.zip.file((n.getAttribute('xlink:href') || '').replace(/^\.\//, '')); if (f) { const i = c.el('img'); i.src = await blobUrl(c, f, f.name); into.append(i); } return; }
      case 'draw:frame': case 'draw:custom-shape': case 'draw:rect': case 'draw:ellipse': {
        const e = c.el(c.slides ? 'div' : 'span', 'frame'), g = res(n.getAttribute('draw:style-name'), 'g');
        for (const [a, b] of [['svg:width', 'width'], ['svg:height', 'height'], ...(c.slides ? [['svg:x', 'left'], ['svg:y', 'top']] : [])]) if (n.getAttribute(a)) e.style[b] = n.getAttribute(a);
        if (!c.slides) { e.style.display = 'inline-block'; e.style.maxWidth = '100%'; e.style.height = 'auto'; }
        css(e, n.getAttribute('presentation:style-name') || n.getAttribute('draw:style-name'), true); e.style.marginLeft = '';
        if (g['draw:fill'] === 'solid' && g['draw:fill-color'] && n.nodeName !== 'draw:frame') e.style.background = g['draw:fill-color'];
        const img = [...n.children].filter(k => k.nodeName === 'draw:image');
        if (img.length) await node(img[0], e); else await kids(n, e);
        into.append(e); return;
      }
      case 'text:note': case 'office:annotation': case 'presentation:notes': case 'text:tracked-changes': case 'text:sequence-decls': case 'office:forms': case 'svg:title': case 'svg:desc': case 'draw:enhanced-geometry': case 'text:soft-page-break': return;
      default: return kids(n, into);
    }
  }
  return { con, sty, kids };
}
async function blobUrl(c, f, name) {
  const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp' }[ext(name)] || '';
  const u = URL.createObjectURL(new Blob([await f.async('uint8array')], { type })); c.cleanup.push(() => URL.revokeObjectURL(u)); return u;
}
V.odt = async c => {
  const { con, kids } = await odf(c), p = c.el('div', 'sheetpaper paper'); p.style.cssText = 'width:794px;padding:70px;min-height:1000px';
  await kids(con.getElementsByTagName('office:text')[0], p); c.stage.append(p); c.fit = '.sheetpaper';
};
V.odp = async c => {
  c.slides = true; const { con, sty, kids } = await odf(c), g = sty.getElementsByTagName('style:page-layout-properties'), L = [...g].find(x => x.getAttribute('fo:page-width'));
  for (const pg of con.getElementsByTagName('draw:page')) { const s = c.el('div', 'slide'); s.style.width = L?.getAttribute('fo:page-width') || '28cm'; s.style.height = L?.getAttribute('fo:page-height') || '21cm'; await kids(pg, s); c.stage.append(s); }
  c.pagesSel = c.fit = '.slide';
};

// ---- Web pages, Markdown, books, email: cleaned of scripts, kept apart from the app's own page ----
const READ = 'font:17px/1.65 Roboto,system-ui,sans-serif;padding:18px 18px 90px;overflow-wrap:anywhere';
function safe(c, html, { css = '', styled = false } = {}) {
  const host = c.el('div'), r = host.attachShadow({ mode: 'open' });
  const frag = DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true, WHOLE_DOCUMENT: false, FORCE_BODY: true, FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', ...(styled ? [] : ['style'])], ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|data|blob|cid):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i });
  const st = c.el('style'); st.textContent = `:host{display:block;color:var(--ink)}#b{${READ}}img,svg,video{max-width:100%;height:auto}table{border-collapse:collapse;max-width:100%}pre{white-space:pre-wrap;background:var(--bg);padding:10px;border-radius:8px}code{font:.88em 'Roboto Mono',monospace}a{color:var(--accent)}blockquote{margin:1em 0;padding-left:14px;border-left:3px solid var(--line);color:var(--dim)}h1,h2,h3{line-height:1.25}` + css;
  const b = c.el('div'); b.id = 'b'; b.append(frag); r.append(st, b); return host;
}
const TABLE = 'td,th{border:1px solid var(--line);padding:5px 9px;text-align:left}';
V.html = async c => {
  let h = decodeText(c.bytes), imgs = {};
  if (/^(mht|mhtml)$/i.test(ext(c.name)) || /^(from|mime-version|content-type):/im.test(h.slice(0, 300))) {
    const { default: PM } = await import('postal-mime'), m = await PM.parse(c.bytes); h = m.html || '<pre></pre>';
    for (const a of m.attachments) if (a.mimeType.startsWith('image/')) { const u = URL.createObjectURL(new Blob([a.content], { type: a.mimeType })); c.cleanup.push(() => URL.revokeObjectURL(u)); imgs[(a.contentId || '').replace(/[<>]/g, '')] = u; }
    h = h.replace(/cid:([^"'\s>]+)/g, (x, i) => imgs[i] || x);
  }
  c.stage.className = 'reflow'; const host = safe(c, h, { styled: true, css: 'table{font-size:14px}' }); c.stage.append(host);
  if (host.shadowRoot.querySelector('img[src^="http"],img[src^="//"]')) c.note('Pictures stored on the internet are not loaded, because this app works offline.');
};
V.md = async c => {
  const { marked } = await import('marked'); c.stage.className = 'reflow'; c.stage.append(safe(c, marked.parse(decodeText(c.bytes)), { css: TABLE }));
};
V.epub = async c => {
  const z = c.zip, px = s => new DOMParser().parseFromString(s, 'application/xml');
  if (z.file('META-INF/encryption.xml') && /content-key|adept|fairplay|EncryptedKey/i.test(await z.file('META-INF/encryption.xml').async('string'))) throw user('This book is copy protected', 'It can only be opened in the store app it was bought from.');
  const opfPath = px(await z.file('META-INF/container.xml').async('string')).getElementsByTagName('rootfile')[0].getAttribute('full-path');
  const res = (base, rel) => decodeURIComponent(new URL(rel, 'https://x/' + base).pathname.slice(1));
  const opf = px(await z.file(opfPath).async('string')), items = {};
  for (const i of opf.getElementsByTagNameNS('*', 'item')) items[i.getAttribute('id')] = res(opfPath, i.getAttribute('href'));
  const spine = [...opf.getElementsByTagNameNS('*', 'itemref')].map(i => items[i.getAttribute('idref')]).filter(p => p && z.file(p));
  c.stage.className = 'reflow'; const urls = {};
  for (const [k, p] of spine.entries()) {
    const src = await z.file(p).async('string'); let d = new DOMParser().parseFromString(src, 'application/xhtml+xml');
    if (d.querySelector('parsererror') || !d.querySelector('body')) d = new DOMParser().parseFromString(src, 'text/html');
    d = { body: document.implementation.createHTMLDocument('').importNode(d.querySelector('body'), true) }; d.querySelectorAll = q => d.body.querySelectorAll(q);
    for (const im of d.querySelectorAll('img,image')) {
      const a = im.hasAttribute('src') ? 'src' : im.hasAttribute('xlink:href') ? 'xlink:href' : 'href', h = im.getAttribute(a); if (!h || /^data:/.test(h)) continue;
      const q = res(p, h), f = z.file(q); if (f) im.setAttribute(a, urls[q] ||= await blobUrl(c, f, q)); else im.remove();
    }
    if (c.dead) return;
    const s = safe(c, d.body.innerHTML, { css: '#b{padding-bottom:28px;border-bottom:1px solid var(--line)}' }); s.className = 'chap'; c.stage.append(s);
    if (k % 5 === 4) await later();
  }
  c.pagesSel = '.chap';
};
async function mail(c, m) {
  c.stage.className = 'reflow'; const h = c.el('div'); h.style.cssText = 'padding:18px;border-bottom:1px solid var(--line)';
  const s = c.el('div', '', m.subject || '(no subject)'); s.style.cssText = 'font-size:20px;font-weight:600;line-height:1.3;margin-bottom:8px'; h.append(s);
  for (const [k, v] of [['From', m.from], ['To', m.to], ['Cc', m.cc], ['Date', m.date]]) if (v) { const d = c.el('div', '', `${k}: ${v}`); d.style.cssText = 'font-size:14px;color:var(--dim);overflow-wrap:anywhere'; h.append(d); }
  c.stage.append(h);
  if (m.files.length) { const l = c.el('div', 'list'); l.style.padding = 0; for (const f of m.files) l.append(row(c, f.name, fmtSize(f.data.length), () => c.openBytes(f.name, f.data))); c.stage.append(l); }
  if (m.html) c.stage.append(safe(c, m.html, { styled: true })); else { const t = c.el('div', 'text', m.text || ''); t.style.font = '16px/1.6 Roboto,sans-serif'; c.stage.append(t); }
}
V.eml = async c => {
  const { default: PM } = await import('postal-mime'), m = await PM.parse(c.bytes), who = a => (a || []).map(x => x.name ? `${x.name} <${x.address}>` : x.address).join(', ');
  let html = m.html; for (const a of m.attachments) if (html && a.contentId) { const id = a.contentId.replace(/[<>]/g, ''); if (html.includes('cid:' + id)) { const u = URL.createObjectURL(new Blob([a.content], { type: a.mimeType })); c.cleanup.push(() => URL.revokeObjectURL(u)); html = html.replaceAll('cid:' + id, u); } }
  await mail(c, { subject: m.subject, from: who(m.from ? [m.from] : []), to: who(m.to), cc: who(m.cc), date: m.date && new Date(m.date).toLocaleString(), html, text: m.text, files: m.attachments.map(a => ({ name: a.filename || 'attachment', data: new Uint8Array(a.content) })) });
};
V.msg = async c => {
  const mod = await import('@kenjiuno/msgreader'), R = mod.default?.default || mod.default, r = new R(buf(c.bytes)), m = r.getFileData();
  const to = k => (m.recipients || []).filter(x => (x.recipType || 'to') === k).map(x => x.name && x.smtpAddress ? `${x.name} <${x.smtpAddress}>` : x.name || x.smtpAddress || x.email).join(', ');
  await mail(c, { subject: m.subject, from: [m.senderName, m.senderSmtpAddress || m.senderEmail].filter(Boolean).join(', '), to: to('to'), cc: to('cc'), date: m.messageDeliveryTime || m.clientSubmitTime, text: m.body, html: m.body ? null : m.html && decodeText(m.html), files: (m.attachments || []).filter(a => !a.innerMsgContent).map(a => { const f = r.getAttachment(a); return { name: f.fileName || 'attachment', data: f.content }; }) });
};
function row(c, name, sub, go) { const b = c.el('button', 'row'), t = c.el('span'); t.append(c.el('b', '', name), c.el('small', '', sub)); b.append(c.badgeEl(name), t); b.onclick = go; return b; }
V.zip = async c => {
  const fs = Object.values(c.zip.files).filter(f => !f.dir && !/(^|\/)(__MACOSX|\.DS_Store)/.test(f.name)); c.noZoom = true;
  c.stage.className = 'reflow'; const l = c.el('div', 'list');
  for (const f of fs.slice(0, 3000)) {
    const n = f._data?.uncompressedSize || 0;
    l.append(row(c, f.name, fmtSize(n), async () => {
      if (n > 3e8) return alertNote(c, 'That file is too big to open from inside the ZIP.');
      try { const d = await f.async('uint8array'); if (!c.dead) c.openBytes(f.name.split('/').pop(), d); } catch { alertNote(c, 'That file could not be opened. The ZIP may be damaged or locked with a password.'); }
    }));
  }
  if (!fs.length) { const m = c.el('div', 'msg'); m.append(c.el('p', '', 'This ZIP file is empty.')); l.append(m); }
  c.stage.append(l); if (fs.length > 3000) c.note(`Showing the first 3000 of ${fs.length} files.`);
};
const alertNote = (c, t) => c.note(t);

// ---- Text and pictures ----
V.text = async c => {
  let s = decodeText(c.bytes); if (ext(c.name) === 'json' && s.length < 3e6) try { s = JSON.stringify(JSON.parse(s), null, 2); } catch {}
  c.stage.className = 'reflow'; const p = c.el('div', 'text'), end = c.el('div'); end.style.height = '1px'; c.stage.append(p, end);
  if (ext(c.name) === 'txt') p.style.font = '16px/1.6 Roboto,sans-serif';
  let o = 0; const more = n => { if (o >= s.length) return; let e = Math.min(s.length, o + n); const nl = s.indexOf('\n', e); if (nl >= 0 && nl - e < 5000) e = nl + 1; p.append(c.el('span', '', s.slice(o, e))); o = e; if (o >= s.length) io.disconnect(); };
  const io = new IntersectionObserver(e => { if (e[0].isIntersecting) { more(40000); io.unobserve(end); if (o < s.length) io.observe(end); } }, { root: c.scroll, rootMargin: '1500px 0px' });
  c.cleanup.push(() => io.disconnect()); more(40000); if (o < s.length) io.observe(end); c.flush = () => more(5e6);
};
V.image = async c => {
  const type = ext(c.name) === 'svg' ? 'image/svg+xml' : '', u = URL.createObjectURL(new Blob([c.bytes], { type })); c.cleanup.push(() => URL.revokeObjectURL(u));
  const i = c.el('img', 'pic'); i.alt = c.name; const load = s => new Promise((r, x) => { i.onload = r; i.onerror = x; i.src = s; });
  try { await load(u); } catch {
    if (!c.doc) throw user('This picture could not be shown', 'Save it to your phone first, then open it from there.');
    try { await load('/img/' + c.doc.id); } catch { throw user('This picture could not be shown', 'Your phone cannot read this picture format, or the file is damaged.'); }
  }
  c.stage.append(i); c.onZoom = z => i.style.width = z * 100 + '%'; c.fit0 = true;
};
V.tiff = async c => {
  const m = await import('utif2'), U = m.default || m, ab = buf(c.bytes), ifds = U.decode(ab); let n = 0;
  for (const f of ifds) {
    U.decodeImage(ab, f); if (!f.width) continue; const px = U.toRGBA8(f), cv = c.el('canvas', 'pic'); cv.width = f.width; cv.height = f.height;
    cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, f.width * f.height * 4), f.width, f.height), 0, 0); c.stage.append(cv); n++; await later();
  }
  if (!n) V.bad(); c.pagesSel = '.pic'; c.onZoom = z => c.stage.querySelectorAll('.pic').forEach(p => p.style.width = z * 100 + '%');
};
