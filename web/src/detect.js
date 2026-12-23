const C = { red: '#c0392f', blue: '#2a62b8', green: '#1d7a46', orange: '#c2571a', teal: '#0e6f66', violet: '#6b4aa8', grey: '#5b6a71' };
const T = {
  pdf: ['pdf'], docx: ['docx', 'docm', 'dotx', 'dotm'], doc: ['doc', 'dot'], sheet: ['xlsx', 'xlsm', 'xlsb', 'xltx', 'xltm', 'xls', 'xlt', 'ods', 'fods', 'numbers', 'dbf', 'slk', 'et'],
  csv: ['csv', 'tsv'], pptx: ['pptx', 'pptm', 'ppsx', 'potx'], ppt: ['ppt', 'pps', 'pot'], odt: ['odt', 'ott'], odp: ['odp', 'odg', 'otp'], rtf: ['rtf'], epub: ['epub'],
  md: ['md', 'markdown'], html: ['html', 'htm', 'xhtml', 'mht', 'mhtml'], image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif', 'avif', 'ico', 'jfif'], tiff: ['tif', 'tiff'],
  eml: ['eml'], msg: ['msg'], zip: ['zip', 'cbz', 'jar', 'apk'],
};
const byExt = {}; for (const k in T) for (const e of T[k]) byExt[e] = k;
export const ext = n => { const m = /\.([a-z0-9]{1,9})$/i.exec(n || ''); return m ? m[1].toLowerCase() : ''; };
export const fmtSize = n => n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
export function badge(name) {
  const e = ext(name), k = byExt[e];
  const c = { pdf: C.red, docx: C.blue, doc: C.blue, odt: C.blue, rtf: C.blue, sheet: C.green, csv: C.green, pptx: C.orange, ppt: C.orange, odp: C.orange, epub: C.violet, image: C.teal, tiff: C.teal, eml: C.violet, msg: C.violet }[k] || C.grey;
  return [(e || 'file').slice(0, 4).toUpperCase(), c];
}
const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));
// Look at the content first: names from chat apps are often wrong or missing.
export function detect(name, b) {
  const k = byExt[ext(name)], h = ascii(b, 0, 16);
  if (ascii(b, 0, 1024).includes('%PDF-')) return 'pdf';
  if (h.startsWith('PK\x03\x04') || h.startsWith('PK\x05\x06')) return 'zipfam';
  if (h.startsWith('\xD0\xCF\x11\xE0')) return 'olefam';
  if (h.startsWith('{\\rtf')) return 'rtf';
  if (h.startsWith('II*\0') || h.startsWith('MM\0*')) return 'tiff';
  if (h.startsWith('\x89PNG') || h.startsWith('\xFF\xD8\xFF') || h.startsWith('GIF8') || (h.startsWith('RIFF') && h.slice(8, 12) === 'WEBP') || (h.startsWith('BM') && k === 'image') || /^....ftyp(hei|hev|mif|msf|avi)/s.test(h)) return 'image';
  if (k === 'sheet') return 'sheet';
  if (['pdf', 'docx', 'pptx', 'odt', 'odp', 'epub', 'zip', 'msg', 'ppt', 'rtf', 'tiff'].includes(k)) { if (!looksText(b)) return 'bad'; return 'text'; }
  if (k === 'doc') return /<html|<!doctype/i.test(ascii(b, 0, 512)) ? 'html' : looksText(b) ? 'text' : 'bad';
  if (k) return k;
  return looksText(b) ? 'text' : 'unknown';
}
export function looksText(b) {
  if ((b[0] === 0xFF && b[1] === 0xFE) || (b[0] === 0xFE && b[1] === 0xFF)) return true;
  const n = Math.min(b.length, 8192); let bad = 0;
  for (let i = 0; i < n; i++) if (b[i] === 0) return false; else if (b[i] < 9 || (b[i] > 13 && b[i] < 32 && b[i] !== 27)) bad++;
  return bad / n < .02;
}
export function decodeText(b) {
  if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}
