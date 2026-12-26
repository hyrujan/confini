// Copie di sicurezza: file ZIP senza compressione, leggibile anche senza l'app.
// Ogni file ha un'impronta SHA-256; dati e impronte sono scritti due volte, all'inizio e alla fine.
import { leggiTesto, esporta, TIPI_PUNTO } from './dati.js';

const TAB = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function crc32(b) {
  let c = ~0;
  for (let i = 0; i < b.length; i++) c = TAB[(c ^ b[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
export const byte = t => new TextEncoder().encode(t);
export async function impronta(b) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
}

export function creaZip(file, quando = new Date()) {
  const parti = [], indice = [];
  const ora = quando.getHours() << 11 | quando.getMinutes() << 5 | quando.getSeconds() >> 1;
  const data = (quando.getFullYear() - 1980) << 9 | (quando.getMonth() + 1) << 5 | quando.getDate();
  let pos = 0;
  for (const [nome, dati] of file) {
    const n = byte(nome), crc = crc32(dati), testa = new DataView(new ArrayBuffer(30)), voce = new DataView(new ArrayBuffer(46));
    testa.setUint32(0, 0x04034b50, true); voce.setUint32(0, 0x02014b50, true); voce.setUint16(4, 20, true);
    for (const [v, o] of [[testa, 4], [voce, 6]]) {
      v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 6, ora, true); v.setUint16(o + 8, data, true);
      v.setUint32(o + 10, crc, true); v.setUint32(o + 14, dati.length, true); v.setUint32(o + 18, dati.length, true); v.setUint16(o + 22, n.length, true);
    }
    voce.setUint32(42, pos, true);
    parti.push(new Uint8Array(testa.buffer), n, dati); indice.push(new Uint8Array(voce.buffer), n);
    pos += 30 + n.length + dati.length;
  }
  const lung = indice.reduce((t, x) => t + x.length, 0), fine = new DataView(new ArrayBuffer(22));
  fine.setUint32(0, 0x06054b50, true); fine.setUint16(8, file.length, true); fine.setUint16(10, file.length, true);
  fine.setUint32(12, lung, true); fine.setUint32(16, pos, true);
  const out = new Uint8Array(pos + lung + 22);
  let k = 0;
  for (const x of [...parti, ...indice, new Uint8Array(fine.buffer)]) { out.set(x, k); k += x.length; }
  return out;
}

/** Legge le voci intatte scorrendo tutto il file: funziona anche se è troncato o rovinato in parte. */
export function leggiZip(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.length), file = new Map();
  let p = 0, rovinate = 0, completo = false;
  while (p + 4 <= b.length) {
    const s = v.getUint32(p, true);
    if (s === 0x04034b50 && p + 30 <= b.length) {
      const lung = v.getUint32(p + 18, true), i = p + 30 + v.getUint16(p + 26, true) + v.getUint16(p + 28, true), fine = i + lung;
      if (v.getUint16(p + 8, true) === 0 && fine <= b.length) {
        const dati = b.slice(i, fine);
        if (crc32(dati) === v.getUint32(p + 14, true)) {
          file.set(new TextDecoder().decode(b.subarray(p + 30, p + 30 + v.getUint16(p + 26, true))), dati);
          p = fine; continue;
        }
      }
      rovinate++;
    }
    if (s === 0x06054b50) completo = true;
    p++;
  }
  return { file, rovinate, completo };
}

const xml = t => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
export function gpx(d) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="confini-catastali" xmlns="http://www.topografix.com/GPX/1/1">\n'
    + Object.values(d.punti).map(x => `<wpt lat="${x.lat.toFixed(8)}" lon="${x.lon.toFixed(8)}"><name>${xml(x.nome || TIPI_PUNTO[x.tipo])}</name><desc>${xml(x.note)}</desc></wpt>`).join('\n') + '\n</gpx>\n';
}

const LEGGIMI = `Copia di sicurezza dell'app "Confini catastali".

dati.json      particelle, gruppi, note e punti (coordinate in gradi, sistema RDN2008)
punti.gpx      gli stessi punti, apribili con altre app di mappe
foto/          le foto; in dati.json ogni punto elenca le sue
impronte.json  impronta SHA-256 di ogni file
copia/         seconda copia di dati e impronte

Per rimetterla nell'app: Altro, Copie di sicurezza, Importa.
Non decomprimere e ricomprimere il file: l'app non lo riconoscerebbe.
`;
const nomeFoto = id => `foto/${id}.jpg`;
export const fotoDi = d => [...new Set(Object.values(d.punti).flatMap(p => p.foto))];

/** `foto`: Map id -> Uint8Array. Le foto mancanti sono elencate in `mancanti`. */
export async function creaCopia(d, foto) {
  const dati = byte(esporta(d)), file = [['dati.json', dati], ['punti.gpx', byte(gpx(d))], ['LEGGIMI.txt', byte(LEGGIMI)]];
  const mancanti = fotoDi(d).filter(id => !foto.has(id));
  for (const id of fotoDi(d)) if (foto.has(id)) file.push([nomeFoto(id), foto.get(id)]);
  const impronte = {};
  for (const [n, x] of file) impronte[n] = await impronta(x);
  const m = byte(JSON.stringify({ app: 'confini-catastali', v: 2, mancanti, file: impronte }, null, 1));
  return { zip: creaZip([['impronte.json', m], ...file, ['copia/dati.json', dati], ['copia/impronte.json', m]]), mancanti };
}

/**
 * Rilegge una copia (ZIP, oppure il JSON delle prime versioni) e controlla ogni impronta.
 * Restituisce { dati, foto, integra, danni }. Errore solo se non si recupera nemmeno l'elenco dei dati.
 */
export async function verificaCopia(b) {
  if (b[0] === 0x7b) return { dati: leggiTesto(new TextDecoder().decode(b)), foto: new Map(), integra: true, danni: [] };
  const { file, rovinate, completo } = leggiZip(b), danni = [];
  let m = null, dati = null;
  for (const n of ['impronte.json', 'copia/impronte.json']) {
    try { const x = JSON.parse(new TextDecoder().decode(file.get(n))); if (x.app === 'confini-catastali') m ??= x; else throw 0; } catch { danni.push(n); }
  }
  for (const n of ['dati.json', 'copia/dati.json']) {
    const x = file.get(n);
    if (!x || (m && await impronta(x) !== m.file['dati.json'])) { danni.push(n); continue; }
    try { dati ??= leggiTesto(new TextDecoder().decode(x)); } catch { danni.push(n); }
  }
  if (!dati) throw Error(file.size ? 'Il file non contiene dati recuperabili di questa app' : 'Il file non è una copia di sicurezza di questa app, oppure è illeggibile');
  const foto = new Map();
  for (const id of fotoDi(dati)) {
    const x = file.get(nomeFoto(id));
    if (x && await impronta(x) === id) foto.set(id, x); else danni.push(nomeFoto(id));
  }
  for (const n of ['punti.gpx', 'LEGGIMI.txt']) if (m && (!file.has(n) || await impronta(file.get(n)) !== m.file[n])) danni.push(n);
  if (!completo) danni.push('file incompleto');
  if (rovinate && !danni.length) danni.push('struttura del file');
  return { dati, foto, integra: !danni.length, danni };
}

/** Copie automatiche da conservare: le ultime 20, più l'ultima di ogni giorno per 30 giorni. */
export function daTenere(tempi, ora = Date.now()) {
  const t = [...tempi].sort((a, b) => b - a), out = new Set(t.slice(0, 20)), giorni = new Set();
  for (const x of t) {
    const g = new Date(x).toDateString();
    if (!giorni.has(g) && ora - x < 30 * 864e5) { giorni.add(g); out.add(x); }
  }
  return out;
}
