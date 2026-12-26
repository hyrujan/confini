// Dati dell'utente: restano solo su questo dispositivo.
// Archivio principale in IndexedDB, copie automatiche e seconda copia delle foto in Cache Storage:
// due archivi diversi del browser, così un guasto di uno non tocca l'altro.
import * as Copia from './copia.js';

const DB = 'confini-catastali', CHIAVE = 'utente', COPIE = 'copie-confini';
export const TIPI_PUNTO = { cippo: 'Cippo', albero: 'Albero segnato', altro: 'Altro' };
/** Colori dei gruppi: distinti tra loro, dal blu della selezione e dal rosso dei cippi. Il primo è di chi non ha gruppo. */
export const COLORI = { verde: '#12614a', arancio: '#d9730d', viola: '#7b2fa8', turchese: '#00838f', marrone: '#795031', rosa: '#c2347e', oliva: '#7d7a00', grigio: '#55606a' };
/** Esito del controllo di un vertice sul terreno. */
export const ESITI = { trovato: 'trovato', assente: 'non trovato' };
export const chiaveVertice = v => `${v.lat.toFixed(7)},${v.lon.toFixed(7)}`;
export const vuoto = () => ({ v: 1, mie: {}, punti: {}, unite: {}, gruppi: {}, vertici: {}, opz: { fascia: 20, margine: 10, schermo: false, grande: true, satellite: true } });

const testo = (x, max) => (typeof x === 'string' ? x.slice(0, max) : '');
const numero = (x, min, max, altrimenti) => (Number.isFinite(x) && x >= min && x <= max ? x : altrimenti);
const RE_ID = /^[\w-]{1,60}$/, RIF = '[A-Z]\\d{3}.\\d{4}..\\.[^\\s|]{1,20}', RE_RIF = RegExp(`^${RIF}$`), RE_COPPIA = RegExp(`^${RIF}\\|${RIF}$`);

/** Accetta solo ciò che riconosce: vale per l'archivio e per le copie importate. */
export function valida(d) {
  const out = vuoto();
  if (!d || typeof d !== 'object') return out;
  for (const [id, g] of Object.entries(d.gruppi || {}))
    if (RE_ID.test(id) && g) out.gruppi[id] = { nome: testo(g.nome, 60) || 'Gruppo', colore: Object.hasOwn(COLORI, g.colore) ? g.colore : 'verde', mod: numero(g.mod, 0, 9e15, 0) };
  for (const [rif, p] of Object.entries(d.mie || {}))
    if (RE_RIF.test(rif) && p) out.mie[rif] = { nome: testo(p.nome, 100), note: testo(p.note, 5000),
      gruppo: typeof p.gruppo === 'string' && Object.hasOwn(out.gruppi, p.gruppo) ? p.gruppo : null, mod: numero(p.mod, 0, 9e15, 0) };
  for (const [id, p] of Object.entries(d.punti || {})) {
    if (!RE_ID.test(id) || !p || numero(p.lat, -90, 90, null) === null || numero(p.lon, -180, 180, null) === null) continue;
    out.punti[id] = { lat: p.lat, lon: p.lon, precisione: numero(p.precisione, 0, 1e5, null), tipo: Object.hasOwn(TIPI_PUNTO, p.tipo) ? p.tipo : 'altro',
      nome: testo(p.nome, 100), note: testo(p.note, 5000), foto: (Array.isArray(p.foto) ? p.foto : []).filter(x => /^[0-9a-f]{64}$/.test(x)),
      quando: numero(p.quando, 0, 9e15, 0), mod: numero(p.mod, 0, 9e15, 0) };
  }
  for (const [k, x] of Object.entries(d.unite || {})) if (RE_COPPIA.test(k) && x) out.unite[k] = { mod: numero(x.mod, 0, 9e15, 0) };
  for (const [k, x] of Object.entries(d.vertici || {}))
    if (/^\d{2}\.\d{7},\d{1,2}\.\d{7}$/.test(k) && x && Object.hasOwn(ESITI, x.esito)) out.vertici[k] = { esito: x.esito, mod: numero(x.mod, 0, 9e15, 0) };
  const o = d.opz || {};
  out.opz = { fascia: numero(o.fascia, 0, 200, 20), margine: numero(o.margine, 0, 100, 10), schermo: o.schermo === true, grande: o.grande !== false, satellite: o.satellite !== false };
  return out;
}

export const esporta = d => JSON.stringify({ app: DB, sistema: 'RDN2008 (EPSG:6706)', esportato: new Date().toISOString(), ...d }, null, 1);

/** Legge il testo di una copia; errore se non è dell'app. */
export function leggiTesto(t) {
  let d;
  try { d = JSON.parse(t); } catch { throw Error('Il file non è una copia di sicurezza leggibile'); }
  if (d?.app !== DB || d.v !== 1) throw Error('Il file non è una copia di sicurezza di questa app');
  return valida(d);
}

/** Le parti dei dati che si copiano, si uniscono e si ripristinano. */
export const VOCI = ['gruppi', 'mie', 'punti', 'unite', 'vertici'];

/** Aggiunge a `d` il contenuto della copia. Se una voce c'è già, vince la più recente; le foto si sommano. */
export function unisci(d, copia) {
  let n = 0;
  for (const k of VOCI)
    for (const [id, x] of Object.entries(copia[k])) {
      const prima = Object.hasOwn(d[k], id) ? d[k][id] : null, foto = prima?.foto;
      if (!prima || prima.mod < x.mod) { d[k][id] = { ...x }; n++; }
      if (foto) {
        const tutte = [...new Set([...foto, ...x.foto])];
        if (tutte.length > foto.length && prima.mod >= x.mod) n++;
        d[k][id].foto = tutte;
      }
    }
  return n;
}

const crc = t => Copia.crc32(Copia.byte(t));
/** Impronta del contenuto, senza le impostazioni e senza dipendere dall'ordine: dice se una copia esterna è aggiornata. */
export const segno = d => {
  const v = valida(d);
  return crc(JSON.stringify(VOCI.filter(k => k !== 'vertici' || Object.keys(v[k]).length) // senza vertici resta uguale a quella delle copie già fatte
    .map(k => Object.entries(v[k]).sort(([a], [b]) => (a < b ? -1 : 1)))));
};

// ---------- IndexedDB ----------
function transazione(deposito, modo, f) {
  return new Promise((ok, no) => {
    const a = indexedDB.open(DB, 2);
    a.onupgradeneeded = () => { for (const n of ['kv', 'foto']) if (!a.result.objectStoreNames.contains(n)) a.result.createObjectStore(n); };
    a.onerror = () => no(a.error);
    a.onblocked = () => no(Error('Chiudi le altre finestre dell\'app e riprova'));
    a.onsuccess = () => {
      const db = a.result;
      let tx, esito;
      const guasto = e => { db.close(); no(e || tx?.error || Error('Salvataggio non riuscito')); };
      try {
        tx = db.transaction(deposito, modo, { durability: 'strict' });
        tx.oncomplete = () => { db.close(); ok(esito); };
        tx.onabort = () => guasto(esito instanceof Error ? esito : tx.error);
        f(tx.objectStore(deposito), x => { esito = x; }, tx);
      } catch (e) { guasto(e); }
    };
  });
}
const leggi = (dep, k) => transazione(dep, 'readonly', (s, fine) => { const r = s.get(k); r.onsuccess = () => fine(r.result); });
const scrivi = (dep, k, v) => transazione(dep, 'readwrite', s => { s.put(v, k); });
const chiavi = dep => transazione(dep, 'readonly', (s, fine) => { const r = s.getAllKeys(); r.onsuccess = () => fine(r.result); });
const togli = (dep, k) => transazione(dep, 'readwrite', s => { s.delete(k); });
export const leggiVoce = k => leggi('kv', k);
export const scriviVoce = (k, v) => scrivi('kv', k, v);

const imballa = d => { const t = JSON.stringify(d); return { testo: t, crc: crc(t) }; };
/** null se il record è danneggiato; accetta il formato delle prime versioni. */
function sballa(r) {
  if (r === undefined) return vuoto();
  if (r && typeof r.testo === 'string') {
    if (crc(r.testo) !== r.crc) return null;
    try { return valida(JSON.parse(r.testo)); } catch { return null; }
  }
  return r && r.mie && r.punti ? valida(r) : null;
}

/** Legge i dati; se mancano o sono danneggiati li riprende dall'ultima copia automatica intatta. */
export async function carica() {
  let r, d = null;
  try { r = await leggi('kv', CHIAVE); d = sballa(r); } catch (e) { r = e; }
  if (d && r !== undefined) return { dati: d, ripristinati: null };
  for (const c of await copie().catch(() => [])) {
    const x = await leggiCopia(c.url);
    if (!x) continue;
    if (r !== undefined && !(r instanceof Error)) await scrivi('kv', 'guasto', r).catch(() => {});
    await scrivi('kv', CHIAVE, imballa(x));
    return { dati: x, ripristinati: c.quando };
  }
  if (d) return { dati: d, ripristinati: null };
  throw r instanceof Error ? r : Error('archivio danneggiato e nessuna copia automatica disponibile');
}

/**
 * Legge, modifica e riscrive in un'unica transazione: due finestre aperte non si sovrascrivono.
 * Con `ricomincia` un archivio danneggiato viene messo da parte e si riparte da vuoto: solo per le importazioni.
 */
export const modifica = (f, ricomincia = false) => transazione('kv', 'readwrite', (s, fine, tx) => {
  const r = s.get(CHIAVE);
  r.onsuccess = () => {
    try {
      let d = sballa(r.result);
      if (!d && ricomincia) { s.put(r.result, 'guasto'); d = vuoto(); }
      if (!d) throw Error('Archivio danneggiato. Chiudi e riapri l\'app; se succede ancora, importa una copia di sicurezza da Altro');
      f(d); d = valida(d); s.put(imballa(d), CHIAVE); fine(d);
    } catch (e) { fine(e); tx.abort(); }
  };
});

// ---------- Copie automatiche ----------
const indirizzo = n => new URL('__copie/' + n, location.href.split(/[?#]/)[0]).href;

/** Copie automatiche, dalla più recente: [{url, quando}]. */
export async function copie() {
  if (!await caches.has(COPIE)) return [];
  return (await (await caches.open(COPIE)).keys()).map(r => ({ url: r.url, quando: +(/__copie\/(\d+)\.json$/.exec(r.url)?.[1] ?? NaN) }))
    .filter(x => x.quando).sort((a, b) => b.quando - a.quando);
}

/** Contenuto di una copia automatica, o null se l'impronta non torna. */
export async function leggiCopia(url) {
  try {
    const { sha, testo: t } = await (await (await caches.open(COPIE)).match(url)).json();
    return await Copia.impronta(Copia.byte(t)) === sha ? valida(JSON.parse(t)) : null;
  } catch { return null; }
}

/** Salva una copia automatica, la rilegge per verificarla e toglie quelle in più. */
export async function copiaAutomatica(d) {
  const c = await caches.open(COPIE), t = JSON.stringify(d), prima = await copie();
  const url = indirizzo(`${Math.max(Date.now(), (prima[0]?.quando ?? 0) + 1)}.json`);
  await c.put(url, new Response(JSON.stringify({ sha: await Copia.impronta(Copia.byte(t)), testo: t })));
  if (JSON.stringify(await leggiCopia(url)) !== JSON.stringify(valida(d))) throw Error('la copia automatica riletta non coincide');
  const tutte = await copie(), tieni = Copia.daTenere(tutte.map(x => x.quando));
  for (const x of tutte) if (!tieni.has(x.quando)) await c.delete(x.url);
}

// ---------- Foto ----------
const urlFoto = id => indirizzo(`foto-${id}`);
export async function salvaFoto(b) {
  const id = await Copia.impronta(b);
  await (await caches.open(COPIE)).put(urlFoto(id), new Response(b));
  await scrivi('foto', id, { dati: b.slice().buffer, quando: Date.now() });
  if (!await leggiFoto(id)) throw Error('la foto riletta non coincide');
  return id;
}

/** Foto verificata; se una delle due copie è danneggiata o manca, la rifà dall'altra. null se perse entrambe. */
export async function leggiFoto(id) {
  const buona = async f => { try { const b = new Uint8Array(await f()); return b.length && await Copia.impronta(b) === id ? b : null; } catch { return null; } };
  const c = await caches.open(COPIE);
  const a = await buona(async () => (await leggi('foto', id)).dati), b = await buona(async () => (await c.match(urlFoto(id))).arrayBuffer());
  if (a && !b) await c.put(urlFoto(id), new Response(a)).catch(() => {});
  if (b && !a) await scrivi('foto', id, { dati: b.slice().buffer, quando: Date.now() }).catch(() => {});
  return a || b;
}

export async function tutteLeFoto(d) {
  const out = new Map();
  for (const id of Copia.fotoDi(d)) { const b = await leggiFoto(id); if (b) out.set(id, b); }
  return out;
}

/** Controlla ogni foto e toglie quelle che nessun dato e nessuna copia automatica usa più. */
export async function curaFoto(d) {
  const usate = new Set(Copia.fotoDi(d)), perse = [];
  for (const id of usate) if (!await leggiFoto(id)) perse.push(id);
  for (const x of await copie()) {
    const v = await leggiCopia(x.url);
    if (v) for (const id of Copia.fotoDi(v)) usate.add(id);
  }
  for (const id of await chiavi('foto')) {
    if (usate.has(id) || Date.now() - ((await leggi('foto', id))?.quando ?? 0) < 864e5) continue; // forse appena aggiunta
    await togli('foto', id); await (await caches.open(COPIE)).delete(urlFoto(id));
  }
  return perse;
}

export const elimina = async () => {
  await new Promise((ok, no) => {
    const r = indexedDB.deleteDatabase(DB);
    r.onsuccess = () => ok(); r.onerror = () => no(r.error); r.onblocked = () => no(Error('chiudi le altre finestre dell\'app e riprova'));
  });
  await caches.delete(COPIE);
};
