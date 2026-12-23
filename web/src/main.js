import { badge, detect, fmtSize } from './detect.js';

const $ = id => document.getElementById(id);
const N = window.Native;
const I = {
  back: '<path d="M15 5l-7 7 7 7"/>', findBtn: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  share: '<circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="M8.3 10.8l7.4-4.1M8.3 13.2l7.4 4.1"/>',
  ext: '<path d="M13 5h6v6M19 5l-9 9M10 6H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-4"/>',
  prev: '<path d="M6 15l6-6 6 6"/>', next: '<path d="M6 9l6 6 6-6"/>', closeFind: '<path d="M6 6l12 12M18 6L6 18"/>',
  themeHome: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>',
};
I.themeView = I.themeHome;
const svg = p => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
for (const k in I) $(k).innerHTML = svg(I[k]);

// ---- theme ----
let dark = matchMedia('(prefers-color-scheme: dark)').matches;
try { const t = localStorage.getItem('dark'); if (t) dark = t === '1'; } catch {}
function theme() { document.documentElement.classList.toggle('dark', dark); N?.bars(dark); }
$('themeHome').onclick = $('themeView').onclick = () => { dark = !dark; try { localStorage.setItem('dark', dark ? '1' : '0'); } catch {} theme(); };
theme();

// ---- home ----
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
export function badgeEl(name) { const b = badge(name), e = el('span', 'badge', b[0]); e.style.background = b[1]; return e; }
function renderHome() {
  const list = JSON.parse(N?.recents() || '[]');
  $('recentWrap').hidden = !list.length; $('empty').hidden = !!list.length;
  $('recents').replaceChildren(...list.map(d => {
    const li = el('li'), go = el('button', 'go'), t = el('span');
    const when = new Date(d.time).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    t.append(el('b', '', d.name), el('small', '', [d.size >= 0 ? fmtSize(d.size) : '', when].filter(Boolean).join(', ')));
    go.append(badgeEl(d.name), t);
    go.onclick = () => { const o = N.openRecent(d.id); if (o) onDoc(JSON.parse(o)); };
    const x = el('button', 'icon'); x.innerHTML = svg(I.closeFind); x.setAttribute('aria-label', 'Remove from list: ' + d.name);
    x.style.color = 'var(--dim)';
    x.onclick = () => { N.remove(d.id); renderHome(); };
    li.append(go, x); return li;
  }));
}
$('open').onclick = () => N ? N.pick() : pickInBrowser();
function pickInBrowser() {
  const i = el('input'); i.type = 'file';
  i.onchange = async () => { stack.length = 0; openBytes(i.files[0].name, new Uint8Array(await i.files[0].arrayBuffer())); };
  i.click();
}

// ---- viewer ----
const stack = [];      // documents opened inside each other (ZIP, email)
let ctx = null;        // the open view
const fresh = () => ({ zoom: 1, base: 1, mode: 'css', cleanup: [], dead: false });
function reset() {
  if (ctx) { ctx.dead = true; for (const f of ctx.cleanup) try { f(); } catch {} }
  ctx = fresh(); closeFind();
  const s = $('stage'), n = el('div'); n.id = 'stage'; s.replaceWith(n);
  $('scroll').scrollTo(0, 0);
  $('tabs').hidden = $('note').hidden = true; $('tabs').replaceChildren(); $('page').textContent = ''; $('pill').hidden = true;
  return ctx;
}
function showViewer(name) { $('home').hidden = true; $('viewer').hidden = false; $('title').textContent = name; $('busy').hidden = false; }

window.onLoading = () => { reset(); showViewer(''); };
window.onOpenError = () => fail('This file could not be opened', 'It may have been moved or deleted, or the other app did not allow access. Try opening it again from where it is saved.');
window.onDoc = async d => {
  stack.length = 0; reset(); showViewer(d.name);
  const mine = ctx;
  let bytes;
  try {
    const r = await fetch('/doc/' + d.id);
    if (!r.ok) throw 0;
    bytes = new Uint8Array(await r.arrayBuffer());
  } catch { if (ctx === mine) window.onOpenError(); return; }
  if (ctx === mine) openBytes(d.name, bytes, d);
};

export async function openBytes(name, bytes, doc = null) {
  stack.push({ name, bytes, doc });
  await render();
}
async function render() {
  const { name, bytes, doc } = stack[stack.length - 1];
  const c = reset(); showViewer(name);
  $('share').hidden = $('ext').hidden = !doc;
  c.stage = $('stage'); c.scroll = $('scroll'); c.name = name; c.doc = doc; c.bytes = bytes; c.el = el;
  c.note = t => { if (!c.dead) { $('note').textContent = t; $('note').hidden = false; } };
  c.tabs = (names, pick) => {
    $('tabs').hidden = names.length < 2;
    $('tabs').replaceChildren(...names.map((n, i) => { const b = el('button', i ? '' : 'on', n); b.onclick = () => { for (const x of $('tabs').children) x.classList.toggle('on', x === b); pick(i); }; return b; }));
  };
  c.page = (i, n) => { if (!c.dead) $('page').textContent = `${i} / ${n}`; };
  c.password = askPassword; c.openBytes = openBytes; c.badgeEl = badgeEl;
  c.setZoom = setZoom;
  await new Promise(r => setTimeout(r, 30));
  try {
    if (!bytes.length) throw Object.assign(new Error(), { user: ['This file is empty', 'There is nothing inside it to show.'] });
    const kind = detect(name, bytes);
    c.kind = kind;
    const v = await import('./viewers.js');
    await v.view(kind, c);
    if (c.dead) return;
    $('pill').hidden = c.noZoom || false;
    if (c.fit) fitWidth(c);
    c.scroll.scrollTo(0, 0); label(); $('busy').hidden = true;
    if (c.pagesSel) trackPages(c);
  } catch (e) {
    if (c.dead) return;
    console.error(e);
    if (e?.cancelled) return onBack();
    const u = e?.user || ['This file could not be read', 'It may be damaged, or in a format this app does not know.'];
    fail(...u, doc);
  }
}
function fail(h, p, doc) {
  const s = $('stage'); s.className = 'reflow'; const m = el('div', 'msg');
  m.append(el('h2', '', h), el('p', '', p));
  if (doc && N) { const b = el('button', '', 'Open with another app'); b.onclick = () => N.send(doc.id, true); m.append(b); }
  s.replaceChildren(m); $('busy').hidden = true; $('pill').hidden = true; $('tabs').hidden = true;
}
window.onBack = () => {
  if ($('pw').open) { $('pwCancel').click(); return true; }
  if (!$('findBar').hidden) { closeFind(); return true; }
  if ($('viewer').hidden) return false;
  if (stack.length > 1) { stack.pop(); render(); return true; }
  stack.length = 0; reset(); $('viewer').hidden = true; $('home').hidden = false; renderHome(); return true;
};
const onBack = window.onBack;
$('back').onclick = onBack;
$('share').onclick = () => N?.send(ctx.doc.id, false);
$('ext').onclick = () => N?.send(ctx.doc.id, true);

function askPassword(wrong) {
  return new Promise((res, rej) => {
    const d = $('pw'); $('pwMsg').textContent = wrong ? 'That password did not work. Try again.' : 'This document is locked.';
    $('pwIn').value = '';
    let done = false;
    const cancel = () => { if (!done) { done = true; d.close(); rej({ cancelled: true }); } };
    $('pwCancel').onclick = cancel;
    d.querySelector('form').onsubmit = e => { e.preventDefault(); if (!done) { done = true; const v = $('pwIn').value; d.close(); res(v); } };
    d.oncancel = e => { e.preventDefault(); cancel(); };
    d.showModal();
  });
}

function trackPages(c) {
  const upd = () => {
    const ps = c.stage.querySelectorAll(c.pagesSel); if (!ps.length) return;
    const mid = c.scroll.getBoundingClientRect().top + c.scroll.clientHeight / 2;
    let lo = 0, hi = ps.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ps[m].getBoundingClientRect().top <= mid) lo = m; else hi = m - 1; }
    const s = c.scroll;
    if (s.scrollTop < 4) lo = 0; else if (s.scrollTop + s.clientHeight >= s.scrollHeight - 4) lo = ps.length - 1;
    c.page(lo + 1, ps.length);
  };
  let t = 0; const on = () => { if (!t) t = requestAnimationFrame(() => { t = 0; if (!c.dead) upd(); }); };
  c.scroll.addEventListener('scroll', on, { passive: true }); c.cleanup.push(() => c.scroll.removeEventListener('scroll', on)); upd();
}

// ---- zoom ----
function fitWidth(c) {
  const w = Math.max(...[...c.stage.querySelectorAll(c.fit)].slice(0, 30).map(x => x.offsetWidth), 1);
  c.base = c.scroll.clientWidth / w; c.stage.style.width = w + 'px'; c.stage.style.zoom = c.base;
}
function label() { $('zoomVal').textContent = Math.round(ctx.zoom * 100) + '%'; }
function setZoom(z, fx, fy) {
  const c = ctx, s = c.scroll; if (!s || c.noZoom) return;
  z = Math.min(6, Math.max(c.mode === 'pdf' || c.fit ? 1 : .5, z));
  fx ??= s.clientWidth / 2; fy ??= s.clientHeight / 2;
  const x = (s.scrollLeft + fx) / s.scrollWidth, y = (s.scrollTop + fy) / s.scrollHeight;
  c.zoom = z;
  if (c.onZoom) c.onZoom(z); else c.stage.style.zoom = c.base * z;
  s.scrollTo({ left: x * s.scrollWidth - fx, top: y * s.scrollHeight - fy, behavior: 'instant' });
  label();
}
$('zoomIn').onclick = () => setZoom(ctx.zoom * 1.25); $('zoomOut').onclick = () => setZoom(ctx.zoom / 1.25); $('zoomVal').onclick = () => setZoom(1);
let pinch = null;
const gap = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
$('scroll').addEventListener('touchstart', e => {
  if (e.touches.length !== 2 || !ctx || ctx.noZoom) return;
  const r = $('scroll').getBoundingClientRect(), t = e.touches;
  pinch = { d: gap(t), k: 1, x: (t[0].clientX + t[1].clientX) / 2 - r.left, y: (t[0].clientY + t[1].clientY) / 2 - r.top };
}, { passive: true });
$('scroll').addEventListener('touchmove', e => {
  if (!pinch || e.touches.length !== 2) return;
  e.preventDefault(); pinch.k = gap(e.touches) / pinch.d;
  const s = $('scroll'), g = $('stage'), z = +g.style.zoom || 1;
  g.style.transformOrigin = `${(s.scrollLeft + pinch.x) / z}px ${(s.scrollTop + pinch.y) / z}px`; g.style.transform = `scale(${pinch.k})`;
}, { passive: false });
const endPinch = () => { if (!pinch) return; const p = pinch; pinch = null; $('stage').style.transform = ''; setZoom(ctx.zoom * p.k, p.x, p.y); };
$('scroll').addEventListener('touchend', endPinch); $('scroll').addEventListener('touchcancel', endPinch);
let rw = innerWidth;
addEventListener('resize', () => { if (innerWidth === rw || !ctx?.stage) return; rw = innerWidth; if (ctx.onZoom) ctx.onZoom(ctx.zoom); else if (ctx.fit) { ctx.base = ctx.scroll.clientWidth / parseFloat(ctx.stage.style.width); ctx.stage.style.zoom = ctx.base * ctx.zoom; } });

// ---- find ----
function closeFind() { $('findBar').hidden = true; $('hits').textContent = ''; $('q').value = ''; N?.clearFind(); ctx?.find?.clear(); lastQ = ''; }
let lastQ = '';
$('findBtn').onclick = () => { $('findBar').hidden = false; $('q').focus(); };
$('closeFind').onclick = closeFind;
window.onFind = (i, n) => { if (!$('findBar').hidden) $('hits').textContent = n ? `${i} of ${n}` : 'No matches'; };
async function runFind(fwd) {
  const q = $('q').value.trim(); if (!q) return;
  const again = q === lastQ; lastQ = q;
  if (ctx.find) return ctx.find.go(q, fwd, again);
  ctx.flush?.();
  if (N) again ? N.findNext(fwd) : N.find(q); else window.find(q, false, !fwd, true);
}
$('findBar').onsubmit = e => { e.preventDefault(); $('q').blur(); runFind(true); };
$('next').onclick = () => runFind(true); $('prev').onclick = () => runFind(false);

// ---- links inside documents go to the phone's browser, never load here ----
document.addEventListener('click', e => {
  const a = e.composedPath().find(n => n.tagName === 'A'); if (!a) return;
  const h = a.getAttribute('href') || '';
  if (/^(https?|mailto|tel):/i.test(h)) return;
  e.preventDefault();
  if (h.startsWith('#') && h.length > 1) { const id = decodeURIComponent(h.slice(1)); a.getRootNode().querySelector(`[id="${CSS.escape(id)}"],[name="${CSS.escape(id)}"]`)?.scrollIntoView(); }
}, true);

renderHome();
N?.ready();
window.__open = (name, bytes) => { stack.length = 0; return openBytes(name, bytes); };
