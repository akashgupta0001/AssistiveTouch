// The slide renderer matches placeholders loosely and ignores the master's body text style.
// Write the inherited values into each layout so size, bullets and position come out right.
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main', P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const kid = (e, n) => e && [...e.children].find(c => c.localName === n);
const path = (e, ...ns) => ns.reduce(kid, e);
const ph = sp => path(sp, 'nvSpPr', 'nvPr', 'ph');
const isBu = n => /^bu(None|Char|AutoNum|Blip)$/.test(n);
function fill(to, from) {
  for (const a of from.attributes) if (!to.hasAttribute(a.name) && !a.name.startsWith('xmlns')) to.setAttribute(a.name, a.value);
  for (const c of from.children) {
    const same = [...to.children].find(x => x.localName === c.localName || (isBu(x.localName) && isBu(c.localName)) || (/Fill$/.test(x.localName) && /Fill$/.test(c.localName)));
    if (!same) { const n = to.ownerDocument.importNode(c, true); c.localName === 'defRPr' ? to.append(n) : to.prepend(n); }
    else if (c.localName === 'defRPr') fill(same, c);
  }
}
const sps = d => [...d.getElementsByTagNameNS(P, 'sp')];
const make = (d, ns, q) => d.createElementNS(ns, q);
export async function fixPptx(zip) {
  const read = async f => new DOMParser().parseFromString(await zip.file(f).async('string'), 'application/xml');
  const save = (f, d) => zip.file(f, new XMLSerializer().serializeToString(d));
  const masters = {};
  const names = Object.keys(zip.files);
  const untype = d => { for (const s of sps(d)) { const h = ph(s); if (h?.getAttribute('type') === 'body' && h.hasAttribute('idx')) h.removeAttribute('type'); } };
  for (const f of names.filter(n => /^ppt\/slideLayouts\/[^/]+\.xml$/.test(n))) {
    const rel = zip.file(f.replace('slideLayouts/', 'slideLayouts/_rels/') + '.rels'); if (!rel) continue;
    const mf = /slideMasters\/[^"/]+\.xml/.exec(await rel.async('string'))?.[0]; if (!mf || !zip.file('ppt/' + mf)) continue;
    const m = masters[mf] ||= await read('ppt/' + mf), d = await read(f);
    const body = sps(m).find(s => ph(s)?.getAttribute('type') === 'body'), style = m.getElementsByTagNameNS(P, 'bodyStyle')[0];
    for (const s of sps(d)) {
      const h = ph(s); if (!h || !['', 'body', 'obj', 'subTitle'].includes(h.getAttribute('type') || '')) continue;
      const tx = kid(s, 'txBody'), bp = kid(tx, 'bodyPr'); if (!bp) continue;
      const mb = path(body, 'txBody', 'bodyPr'); if (mb) for (const a of mb.attributes) if (!bp.hasAttribute(a.name)) bp.setAttribute(a.name, a.value);
      if (!bp.hasAttribute('anchor')) bp.setAttribute('anchor', 't');
      let ls = kid(tx, 'lstStyle'); if (!ls) bp.after(ls = make(d, A, 'a:lstStyle'));
      for (let i = 1; i <= 9; i++) {
        const n = `lvl${i}pPr`, src = [path(body, 'txBody', 'lstStyle', n), kid(style, n)].filter(Boolean); if (!src.length) continue;
        let l = kid(ls, n); if (!l) ls.append(l = make(d, A, 'a:' + n)); src.forEach(x => fill(l, x));
      }
      const pr = kid(s, 'spPr'), mx = path(body, 'spPr', 'xfrm'); if (pr && !kid(pr, 'xfrm') && mx) pr.prepend(d.importNode(mx, true));
    }
    untype(d); save(f, d);
  }
  for (const f of names.filter(n => /^ppt\/slides\/[^/]+\.xml$/.test(n))) {
    const d = await read(f); untype(d);
    for (const s of sps(d)) { const b = path(s, 'txBody', 'bodyPr'); if (!ph(s) && b && !b.hasAttribute('anchor')) b.setAttribute('anchor', 't'); }
    save(f, d);
  }
}
