// Calcoli puri, senza pagina: provabili con `node --test prove/`.
// Le coordinate sono gradi nel sistema del catasto (RDN2008), salvo dove è scritto WGS84.
const RAD = Math.PI / 180;
export const TOLLERANZA = 0.5; // metri: sotto questa distanza due lati si considerano in comune
export const TOLLERANZA_COMUNI = 3; // le mappe di due comuni lasciano vuoti di qualche metro lungo il limite
export const VUOTO_MASSIMO = 15; // metri: oltre, due particelle ai lati del limite comunale non si possono unire
export const GPS_MINIMO = 5;   // metri: sotto gli alberi la precisione dichiarata è spesso ottimista

// ---------- Archivio ----------
function daPiani(b, Tipo) {
  const k = Tipo.BYTES_PER_ELEMENT, n = b.length / k, v = new Uint8Array(b.length);
  for (let i = 0; i < k; i++) for (let j = 0, p = i * n; j < n; j++) v[j * k + i] = b[p + j];
  return new Tipo(v.buffer);
}

export async function decomprimi(buf) {
  const b = new Uint8Array(buf);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf; // già decompresso dal server
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

export function apriArchivio(buf) {
  const b = new Uint8Array(buf), td = new TextDecoder();
  if (td.decode(b.subarray(0, 4)) !== 'CAT1') throw Error('File dei confini non valido');
  const n = new DataView(buf).getUint32(4, true);
  const testa = JSON.parse(td.decode(b.subarray(8, 8 + n)));
  const tipi = { B: Uint8Array, H: Uint16Array, I: Uint32Array, i: Int32Array }, s = {};
  let pos = 8 + n;
  for (const [nome, tipo, lung] of testa.sezioni) {
    const p = b.subarray(pos, pos + lung);
    if (p.length !== lung) throw Error('File dei confini incompleto');
    s[nome] = tipo === 'utf8' ? td.decode(p).split('\n') : daPiani(p, tipi[tipo]);
    pos += lung;
  }
  const { lat, lon } = s, np = s.numeri.length;
  for (let i = 1; i < lat.length; i++) { lat[i] += lat[i - 1]; lon[i] += lon[i - 1]; }
  const inizioA = new Uint32Array(np + 1), inizioV = new Uint32Array(s.vertici.length + 1);
  for (let i = 0; i < np; i++) inizioA[i + 1] = inizioA[i] + s.anelli[i];
  for (let i = 0; i < s.vertici.length; i++) inizioV[i + 1] = inizioV[i] + s.vertici[i];
  const riq = new Int32Array(np * 4); // sud, ovest, nord, est
  for (let i = 0; i < np; i++) {
    let a = 2 ** 31 - 1, o = a, A = -a, O = -a;
    for (let v = inizioV[inizioA[i]]; v < inizioV[inizioA[i + 1]]; v++) {
      if (lat[v] < a) a = lat[v]; if (lat[v] > A) A = lat[v];
      if (lon[v] < o) o = lon[v]; if (lon[v] > O) O = lon[v];
    }
    riq.set([a, o, A, O], i * 4);
  }
  return { testa, n: np, lat, lon, inizioA, inizioV, riq, numeri: s.numeri, foglio: s.foglio, comune: s.comune,
    sigle: s.sigle, esterno: s.esterno, o0: testa.origine[0], o1: testa.origine[1], scala: testa.scala };
}

const sigla = (ar, i, k) => String.fromCharCode(ar.sigle[i * 3 + k]);
export const latDi = (ar, v) => (ar.lat[v] + ar.o0) / ar.scala;
export const lonDi = (ar, v) => (ar.lon[v] + ar.o1) / ar.scala;

export function riferimento(ar, i) {
  return ar.testa.comuni[ar.comune[i]].codice + sigla(ar, i, 0) + String(ar.foglio[i]).padStart(4, '0')
    + sigla(ar, i, 1) + sigla(ar, i, 2) + '.' + ar.numeri[i];
}

export function descrivi(ar, i) {
  const [sez, all, svil] = [0, 1, 2].map(k => sigla(ar, i, k));
  return `${ar.testa.comuni[ar.comune[i]].nome}, foglio ${ar.foglio[i]}` + (all !== '0' ? ` all. ${all}` : '')
    + (svil !== '0' ? ` svil. ${svil}` : '') + (sez !== '_' ? ` sez. ${sez}` : '') + `, particella ${ar.numeri[i]}`;
}

export function perRiferimento(ar, rif) {
  const m = /^([A-Z]\d{3}).(\d{4})..\.(.+)$/.exec(rif);
  if (!m) return -1;
  const fg = +m[2], c = ar.testa.comuni.findIndex(x => x.codice === m[1]);
  for (let i = 0; i < ar.n; i++)
    if (ar.foglio[i] === fg && ar.comune[i] === c && ar.numeri[i] === m[3] && riferimento(ar, i) === rif) return i;
  return -1;
}

/** Numeri separati da spazi o virgole; nessun numero = tutto il foglio. */
export function cerca(ar, comune, foglio, testo) {
  const num = testo.toUpperCase().split(/[\s,;]+/).filter(Boolean).map(x => x.replace(/^0+(?=.)/, ''));
  const trovate = [];
  for (let i = 0; i < ar.n; i++)
    if (ar.comune[i] === comune && ar.foglio[i] === foglio && (!num.length || num.includes(ar.numeri[i]))) trovate.push(i);
  const visti = new Set(trovate.map(i => ar.numeri[i]));
  return { trovate, mancanti: num.filter(x => !visti.has(x)) };
}

// ---------- Geometria ----------
/** Metri per grado (latitudine, longitudine) sull'ellissoide. */
export function scalaMetri(lat) {
  const f = lat * RAD;
  return [111132.92 - 559.82 * Math.cos(2 * f) + 1.175 * Math.cos(4 * f),
    111412.84 * Math.cos(f) - 93.5 * Math.cos(3 * f) + 0.118 * Math.cos(5 * f)];
}

export function distanza(a, b) {
  const [ky, kx] = scalaMetri((a.lat + b.lat) / 2);
  return Math.hypot((b.lat - a.lat) * ky, (b.lon - a.lon) * kx);
}

const VERSI = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ovest', 'ovest', 'nord-ovest'];
/** Distanza e direzione da a verso b, in gradi dal nord geografico. */
export function direzione(a, b) {
  const [ky, kx] = scalaMetri((a.lat + b.lat) / 2);
  const gradi = (Math.atan2((b.lon - a.lon) * kx, (b.lat - a.lat) * ky) / RAD + 360) % 360;
  return { metri: distanza(a, b), gradi, verso: VERSI[Math.round(gradi / 45) % 8] };
}

/** Particelle il cui riquadro tocca il riquadro dato, allargato di `m` metri. */
export function inRiquadro(ar, sud, ovest, nord, est, m = 0) {
  const [ky, kx] = scalaMetri((sud + nord) / 2), s = ar.scala, r = ar.riq, out = [];
  const a = (sud - m / ky) * s - ar.o0, A = (nord + m / ky) * s - ar.o0;
  const o = (ovest - m / kx) * s - ar.o1, O = (est + m / kx) * s - ar.o1;
  for (let i = 0, k = 0; i < ar.n; i++, k += 4)
    if (r[k] <= A && r[k + 2] >= a && r[k + 1] <= O && r[k + 3] >= o) out.push(i);
  return out;
}

export function riquadroDi(ar, i) {
  const r = ar.riq, k = i * 4, s = ar.scala;
  return [(r[k] + ar.o0) / s, (r[k + 1] + ar.o1) / s, (r[k + 2] + ar.o0) / s, (r[k + 3] + ar.o1) / s];
}

export function dentro(ar, i, lat, lon) {
  const y = lat * ar.scala - ar.o0, x = lon * ar.scala - ar.o1, r = ar.riq, k = i * 4;
  if (y < r[k] || y > r[k + 2] || x < r[k + 1] || x > r[k + 3]) return false;
  let si = false;
  for (let a = ar.inizioA[i]; a < ar.inizioA[i + 1]; a++)
    for (let v = ar.inizioV[a] + 1; v < ar.inizioV[a + 1]; v++) {
      const y1 = ar.lat[v - 1], y2 = ar.lat[v];
      if ((y1 > y) !== (y2 > y) && x < ar.lon[v - 1] + (y - y1) * (ar.lon[v] - ar.lon[v - 1]) / (y2 - y1)) si = !si;
    }
  return si;
}

/** Tutte le particelle che contengono il punto (più di una dove le mappe si sovrappongono). */
export const contengono = (ar, lat, lon) => inRiquadro(ar, lat, lon, lat, lon).filter(i => dentro(ar, i, lat, lon));

/** Chiama f(lat1, lon1, lat2, lon2) per ogni lato della particella. */
function perLati(ar, i, f) {
  for (let a = ar.inizioA[i]; a < ar.inizioA[i + 1]; a++)
    for (let v = ar.inizioV[a] + 1; v < ar.inizioV[a + 1]; v++) f(latDi(ar, v - 1), lonDi(ar, v - 1), latDi(ar, v), lonDi(ar, v));
}

function vicinoSulLato(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, q = dx * dx + dy * dy;
  const t = q ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / q)) : 0;
  const x = x1 + t * dx, y = y1 + t * dy;
  return [Math.hypot(px - x, py - y), x, y];
}

/** Punto più vicino su un elenco piatto di lati [lat1, lon1, lat2, lon2, ...]. */
export function piuVicino(lati, lat, lon) {
  const [ky, kx] = scalaMetri(lat);
  let m = { metri: Infinity, lat: NaN, lon: NaN };
  for (let k = 0; k < lati.length; k += 4) {
    const [d, x, y] = vicinoSulLato(0, 0, (lati[k + 1] - lon) * kx, (lati[k] - lat) * ky,
      (lati[k + 3] - lon) * kx, (lati[k + 2] - lat) * ky);
    if (d < m.metri) m = { metri: d, lat: lat + y / ky, lon: lon + x / kx };
  }
  return m;
}

export function latiDi(ar, i) {
  const out = [];
  perLati(ar, i, (...l) => out.push(...l));
  return out;
}

export function verticePiuVicino(ar, indici, lat, lon) {
  let m = null;
  for (const i of indici)
    for (let v = ar.inizioV[ar.inizioA[i]]; v < ar.inizioV[ar.inizioA[i + 1]]; v++) {
      const p = { lat: latDi(ar, v), lon: lonDi(ar, v) }, metri = distanza({ lat, lon }, p);
      if (!m || metri < m.metri) m = { ...p, metri };
    }
  return m;
}

/** Superficie in m² dalla mappa: anelli esterni meno buchi. */
export function area(ar, i) {
  let tot = 0;
  for (let a = ar.inizioA[i]; a < ar.inizioA[i + 1]; a++) {
    const v0 = ar.inizioV[a], [ky, kx] = scalaMetri(latDi(ar, v0)), f = kx * ky / ar.scala ** 2;
    let s = 0;
    for (let v = v0 + 1; v < ar.inizioV[a + 1]; v++)
      s += (ar.lon[v - 1] - ar.lon[v0]) * (ar.lat[v] - ar.lat[v0]) - (ar.lon[v] - ar.lon[v0]) * (ar.lat[v - 1] - ar.lat[v0]);
    tot += (ar.esterno[a] ? 1 : -1) * Math.abs(s) / 2 * f;
  }
  return tot;
}

/** Vero se il punto è dentro la particella o entro `tol` metri dal suo bordo. */
function tocca(ar, i, lati, lat, lon, tol) {
  return dentro(ar, i, lat, lon) || piuVicino(lati, lat, lon).metri <= tol;
}

/** Lati di i spezzati in tratti di al massimo `passo` metri: f(lat1, lon1, lat2, lon2, metri). */
function perTratti(ar, i, passo, f) {
  perLati(ar, i, (a1, o1, a2, o2) => {
    const m = distanza({ lat: a1, lon: o1 }, { lat: a2, lon: o2 }), n = Math.max(1, Math.ceil(m / passo));
    for (let k = 0; k < n; k++)
      f(a1 + (a2 - a1) * k / n, o1 + (o2 - o1) * k / n, a1 + (a2 - a1) * (k + 1) / n, o1 + (o2 - o1) * (k + 1) / n, m / n);
  });
}

/** Particelle con un tratto di bordo in comune: [{i, metri}], dalla più a contatto. */
export function confinanti(ar, i) {
  const out = [], [s, o, n, e] = riquadroDi(ar, i);
  for (const j of inRiquadro(ar, s, o, n, e, TOLLERANZA_COMUNI)) {
    if (j === i) continue;
    const tol = ar.comune[i] === ar.comune[j] ? TOLLERANZA : TOLLERANZA_COMUNI;
    const lati = latiDi(ar, j), [S, O, N, E] = riquadroDi(ar, j), [ky, kx] = scalaMetri(s);
    const my = tol / ky, mx = tol / kx;
    let metri = 0;
    perTratti(ar, i, tol, (a1, o1, a2, o2, m) => {
      const a = (a1 + a2) / 2, b = (o1 + o2) / 2;
      if (a >= S - my && a <= N + my && b >= O - mx && b <= E + mx && tocca(ar, j, lati, a, b, tol)) metri += m;
    });
    // Un semplice spigolo in comune dà al massimo circa 2 volte la tolleranza per lato.
    if (metri > 4 * tol) out.push({ i: j, metri });
  }
  return out.sort((a, b) => b.metri - a.metri);
}

/**
 * Bordo esterno di un gruppo di particelle: esclude i tratti in comune tra loro, anche se i vertici non
 * coincidono. Nel dubbio il tratto resta un confine: meglio un avviso in più che uno in meno.
 */
export function bordoEsterno(ar, indici, coppie = [], tol = TOLLERANZA) {
  const out = [], lati = new Map(indici.map(i => [i, latiDi(ar, i)]));
  for (const i of indici) {
    const [s, o, n, e] = riquadroDi(ar, i), [ky, kx] = scalaMetri(s), my = tol / ky, mx = tol / kx;
    const vicine = indici.filter(j => j !== i).map(j => [j, riquadroDi(ar, j)])
      .filter(([, r]) => r[0] <= n + my && r[2] >= s - my && r[1] <= e + mx && r[3] >= o - mx);
    const unite = coppie.filter(c => c.includes(i)).map(c => c[c[0] === i ? 1 : 0]);
    if (!vicine.length && !unite.length) { for (const x of lati.get(i)) out.push(x); continue; }
    const interno = (a, b) => vicine.some(([j, r]) => a >= r[0] - my && a <= r[2] + my && b >= r[1] - mx
      && b <= r[3] + mx && tocca(ar, j, lati.get(j), a, b, tol));
    perTratti(ar, i, tol, (a1, o1, a2, o2) => {
      if (interno(a1, o1) && interno(a2, o2) && interno((a1 + a2) / 2, (o1 + o2) / 2)) return;
      if (unite.some(j => affaccia(ar, i, j, lati.get(j), a1, o1, a2, o2))) return;
      const k = out.length; // unisce i tratti consecutivi dello stesso lato
      if (k && out[k - 2] === a1 && out[k - 1] === o1
        && Math.abs((out[k - 2] - out[k - 4]) * (o2 - o1) - (out[k - 1] - out[k - 3]) * (a2 - a1)) < 1e-18) {
        out[k - 2] = a2; out[k - 1] = o2;
      } else out.push(a1, o1, a2, o2);
    });
  }
  return out;
}

/** Vero se il tratto di i guarda direttamente j attraverso un vuoto senza altre particelle. */
function affaccia(ar, i, j, latiJ, a1, o1, a2, o2) {
  const lat = (a1 + a2) / 2, lon = (o1 + o2) / 2, v = piuVicino(latiJ, lat, lon), [ky, kx] = scalaMetri(lat);
  if (v.metri > VUOTO_MASSIMO) return false;
  if (v.metri < 0.01) return true;
  // Il tratto deve essere quasi perpendicolare alla direzione di j: esclude i lati che si allontanano dal vuoto.
  const tx = (o2 - o1) * kx, ty = (a2 - a1) * ky, dx = (v.lon - lon) * kx, dy = (v.lat - lat) * ky;
  if (Math.abs(tx * dy - ty * dx) < 0.7 * Math.hypot(tx, ty) * v.metri) return false;
  return [0.1, 0.5, 0.9].every(t => !contengono(ar, lat + (v.lat - lat) * t, lon + (v.lon - lon) * t).some(k => k !== j));
}

/** Particelle del gruppo oltre il limite comunale che si potrebbero dichiarare unite a i: [{i, metri}]. */
export function unibili(ar, indici, i) {
  const out = [], [s, o, n, e] = riquadroDi(ar, i);
  for (const j of inRiquadro(ar, s, o, n, e, VUOTO_MASSIMO)) {
    if (ar.comune[j] === ar.comune[i] || !indici.includes(j)) continue;
    const lati = latiDi(ar, j);
    let fronte = 0, metri = 0;
    perTratti(ar, i, 1, (a1, o1, a2, o2, m) => {
      if (!affaccia(ar, i, j, lati, a1, o1, a2, o2)) return;
      fronte += m; metri = Math.max(metri, piuVicino(lati, (a1 + a2) / 2, (o1 + o2) / 2).metri);
    });
    if (fronte >= 3) out.push({ i: j, metri, fronte });
  }
  return out;
}

/** Vero se il punto è nel vuoto tra due particelle dichiarate unite. */
export function nelVuoto(ar, coppie, lat, lon) {
  if (!coppie.length || contengono(ar, lat, lon).length) return false;
  const [ky, kx] = scalaMetri(lat);
  return coppie.some(([i, j]) => {
    const a = piuVicino(latiDi(ar, i), lat, lon), b = piuVicino(latiDi(ar, j), lat, lon);
    if (a.metri + b.metri > VUOTO_MASSIMO) return false;
    if (a.metri < 0.01 || b.metri < 0.01) return true;
    const s = (a.lon - lon) * (b.lon - lon) * kx * kx + (a.lat - lat) * (b.lat - lat) * ky * ky;
    return s < -0.7 * a.metri * b.metri;
  });
}

/** Particelle del gruppo collegate a `i` attraverso lati in comune o dichiarate unite. */
export function blocco(ar, indici, i, coppie = []) {
  const resto = new Set(indici), coda = [i], out = [i];
  resto.delete(i);
  while (coda.length && resto.size)
{
    const k = coda.pop();
    for (const j of [...confinanti(ar, k).map(x => x.i), ...coppie.filter(c => c.includes(k)).flat()])
      if (resto.delete(j)) { coda.push(j); out.push(j); }
  }
  return out;
}

/** Metri dal bordo: positivi dentro il gruppo, negativi fuori. */
function conSegno(ar, indici, bordo, lat, lon, coppie) {
  const d = piuVicino(bordo, lat, lon).metri;
  return indici.some(i => dentro(ar, i, lat, lon)) || nelVuoto(ar, coppie, lat, lon) ? d : -d;
}

/** Punto del gruppo più lontano dal bordo, a meno di `prec` metri. */
export function puntoPiuInterno(ar, indici, bordo, coppie = [], prec = 1) {
  const r = indici.map(i => riquadroDi(ar, i));
  const S = Math.min(...r.map(x => x[0])), O = Math.min(...r.map(x => x[1]));
  const N = Math.max(...r.map(x => x[2])), E = Math.max(...r.map(x => x[3]));
  const [ky, kx] = scalaMetri((S + N) / 2), lato = Math.max(1, Math.min((N - S) * ky, (E - O) * kx));
  const cella = (lat, lon, h) => {
    const d = conSegno(ar, indici, bordo, lat, lon, coppie);
    return { lat, lon, h, d, max: d + h * Math.SQRT2 };
  };
  let coda = [], m = { d: -Infinity };
  for (let y = S * ky + lato / 2; y - lato / 2 < N * ky; y += lato)
    for (let x = O * kx + lato / 2; x - lato / 2 < E * kx; x += lato) coda.push(cella(y / ky, x / kx, lato / 2));
  while (coda.length) {
    for (const c of coda) if (c.d > m.d) m = c;
    coda = coda.filter(c => c.max > m.d + prec).flatMap(c => {
      const h = c.h / 2;
      return [[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b]) => cella(c.lat + a * h / ky, c.lon + b * h / kx, h));
    });
  }
  return { lat: m.lat, lon: m.lon, metri: m.d };
}

/**
 * Situazione rispetto alle proprie particelle.
 * stato: 'dentro' (oltre la fascia), 'fascia', 'incerto', 'fuori'. `metri` è positivo dentro.
 */
export function situazione(ar, indici, bordo, pos, { fascia, margineMappa, coppie = [] }) {
  const vicino = piuVicino(bordo, pos.lat, pos.lon);
  const metri = conSegno(ar, indici, bordo, pos.lat, pos.lon, coppie);
  const incertezza = Math.max(pos.precisione, GPS_MINIMO) + margineMappa;
  const stato = metri > incertezza + fascia ? 'dentro' : metri > incertezza ? 'fascia'
    : metri >= -incertezza ? 'incerto' : 'fuori';
  return { stato, metri, incertezza, vicino };
}

// ---------- Metro ----------
/**
 * Come ritrovare il vertice v con la rotella metrica da due segni già ritrovati a e b. Distanze in piano.
 * `lungo` si misura da a verso b, `lato` è lo spostamento ad angolo retto (destra o sinistra guardando b da a).
 */
export function misure(a, b, v) {
  const [ky, kx] = scalaMetri(a.lat), bx = (b.lon - a.lon) * kx, by = (b.lat - a.lat) * ky;
  const vx = (v.lon - a.lon) * kx, vy = (v.lat - a.lat) * ky, base = Math.hypot(bx, by);
  const da = Math.hypot(vx, vy), db = Math.hypot(vx - bx, vy - by);
  const lungo = (vx * bx + vy * by) / base, fuori = (vx * by - vy * bx) / base;
  const angolo = Math.acos(Math.max(-1, Math.min(1, (da * da + db * db - base * base) / (2 * da * db)))) / RAD;
  return { base, da, db, lungo, scarto: Math.abs(fuori), lato: fuori >= 0 ? 'destra' : 'sinistra', angolo,
    incrocioBuono: angolo >= 30 && angolo <= 150 };
}

/** Tra i segni ritrovati, i due migliori per trovare v con il metro: nastri che si incrociano bene e corti. */
export function segniMigliori(segni, v) {
  let m = null;
  for (let a = 0; a < segni.length; a++) for (let b = a + 1; b < segni.length; b++) {
    const r = misure(segni[a], segni[b], v), voto = Math.max(r.da, r.db) + (r.incrocioBuono ? 0 : 1e6);
    if (!m || voto < m.voto) m = { voto, due: [segni[a], segni[b]] };
  }
  return m.due;
}

/** Lunghezza del nastro steso su un pendio per coprire `metri` in piano. */
export const sulPendio = (metri, gradi) => metri / Math.cos(gradi * RAD);

/** Metri in piano coperti da più tratti di nastro, ognuno con la sua pendenza in gradi. */
export const inPiano = tratti => tratti.reduce((s, t) => s + t.m * Math.cos(t.g * RAD), 0);

/** Pendenza del lato lungo del telefono, da 0 a 90 gradi, comunque sia girato: `beta` va da -180 a 180. */
export const pendenza = beta => Math.asin(Math.min(1, Math.abs(Math.sin(beta * RAD)))) / RAD;

/** Come raggiungere sulla linea A-B il punto davanti a V, partendo dal segno più vicino. `verso`: si va verso l'altro segno. */
export function piede({ lungo, base }) {
  return Math.abs(lungo) <= Math.abs(base - lungo) ? { da: 'A', metri: Math.abs(lungo), verso: lungo >= 0 } : { da: 'B', metri: Math.abs(base - lungo), verso: lungo <= base };
}

/** Vertici precedente e successivo sullo stesso anello del vertice più vicino a v, a non meno di un metro. */
export function verticiAccanto(ar, i, v) {
  let m = null;
  for (let a = ar.inizioA[i]; a < ar.inizioA[i + 1]; a++) {
    const da = ar.inizioV[a], n = ar.inizioV[a + 1] - da - 1; // l'ultimo ripete il primo
    for (let k = 0; k < n; k++) {
      const d = distanza(v, { lat: latDi(ar, da + k), lon: lonDi(ar, da + k) });
      if (!m || d < m.d) m = { d, da, n, k };
    }
  }
  const p = k => ({ lat: latDi(ar, m.da + k), lon: lonDi(ar, m.da + k) });
  const verso = passo => { // salta i vertici quasi sovrapposti a v, inutili per misurare
    for (let j = 1; j < m.n; j++) { const x = p((m.k + passo * j + m.n * j) % m.n); if (distanza(x, v) >= 1) return x; }
    return p((m.k + passo + m.n) % m.n);
  };
  return [verso(-1), verso(1)];
}

/**
 * Vertici della particella nell'ordine del giro. `principale` segna quelli da visitare: gli angoli (saltando gli altri,
 * la linea si sposta al massimo di `tol` metri) e i punti dove si toccano due o più vicini, anche se in linea retta.
 */
export function verticiGiro(ar, i, tol = 2) {
  const vicini = confinanti(ar, i).map(x => latiDi(ar, x.i)), out = []; // `anello`: 0 è il bordo esterno, poi i buchi
  for (let a = ar.inizioA[i]; a < ar.inizioA[i + 1]; a++) {
    const da = ar.inizioV[a], n = ar.inizioV[a + 1] - da - 1; // l'ultimo ripete il primo
    const v = Array.from({ length: n }, (_, k) => ({ lat: latDi(ar, da + k), lon: lonDi(ar, da + k) }));
    const lontano = k => v.reduce((m, x, j) => (distanza(x, v[k]) > distanza(v[m], v[k]) ? j : m), k);
    const p = lontano(0), incrocio = x => vicini.filter(l => piuVicino(l, x.lat, x.lon).metri <= TOLLERANZA).length > 1;
    const scelti = new Set([p, lontano(p), ...[...v.keys()].filter(k => incrocio(v[k]))]);
    const semplifica = (x, y) => {
      let m = tol, dove = -1;
      for (let k = (x + 1) % n; k !== y; k = (k + 1) % n) {
        const d = piuVicino([v[x].lat, v[x].lon, v[y].lat, v[y].lon], v[k].lat, v[k].lon).metri;
        if (d > m) { m = d; dove = k; }
      }
      if (dove >= 0) { scelti.add(dove); semplifica(x, dove); semplifica(dove, y); }
    };
    const fissi = [...scelti].sort((x, y) => x - y);
    if (fissi.length > 1) fissi.forEach((k, j) => semplifica(k, fissi[(j + 1) % fissi.length]));
    v.forEach((x, k) => out.push({ ...x, principale: scelti.has(k), anello: a - ar.inizioA[i] }));
  }
  return out;
}

// ---------- Bussola ----------
/** Direzione del bordo alto del telefono, in gradi dal nord magnetico; null se il telefono è quasi verticale. */
export function prua(e, rotazione = 0) {
  let g = null;
  if (Number.isFinite(e.webkitCompassHeading)) g = e.webkitCompassHeading;
  else if (e.absolute && Number.isFinite(e.alpha) && Math.abs(e.beta) < 75) g = 360 - e.alpha;
  return g === null ? null : (g + rotazione + 360) % 360;
}

/** Declinazione a Compiano, in gradi verso est: modello WMM2025, 3,76 nel 2027 e circa 0,11 in più ogni anno. */
export const declinazione = (quando = Date.now()) => 3.76 + 0.11 * (1970 + quando / 31556952e3 - 2027);

// ---------- GPS ----------
/**
 * WGS84 (ITRF2014 all'epoca della lettura) -> RDN2008 (ETRF2000). EPSG:8405, metodo 1053 "Position Vector".
 */
export function gpsACatasto(lat, lon, quando = Date.now()) {
  const t = 1970 + quando / 31556952e3 - 2010, mas = RAD / 3600e3;
  const T = [54.7 + 0.1 * t, 52.2 + 0.1 * t, -74.1 - 1.9 * t].map(x => x / 1000);
  const [rx, ry, rz] = [1.701 + 0.081 * t, 10.29 + 0.49 * t, -16.632 - 0.792 * t].map(x => x * mas);
  const d = (2.12 + 0.11 * t) * 1e-9, a = 6378137, e2 = 0.00669438002290;
  const f = lat * RAD, l = lon * RAD, sf = Math.sin(f), cf = Math.cos(f), sl = Math.sin(l), cl = Math.cos(l);
  const w = 1 - e2 * sf * sf, n = a / Math.sqrt(w), m = n * (1 - e2) / w;
  const X = n * cf * cl, Y = n * cf * sl, Z = n * (1 - e2) * sf;
  const dx = T[0] + d * X - rz * Y + ry * Z, dy = T[1] + rz * X + d * Y - rx * Z, dz = T[2] - ry * X + rx * Y + d * Z;
  const nord = -sf * cl * dx - sf * sl * dy + cf * dz, est = -sl * dx + cl * dy;
  return { lat: lat + nord / m / RAD, lon: lon + est / (n * cf) / RAD };
}

/**
 * Media di più letture, pesata sulla precisione e senza le letture anomale.
 * La precisione non scende sotto quella tipica delle letture: sotto gli alberi l'errore è in gran parte
 * comune a tutte e la media non lo elimina.
 */
export function media(letture) {
  if (!letture.length) return null;
  const mediana = v => { const s = [...v].sort((a, b) => a - b), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
  const c = { lat: mediana(letture.map(p => p.lat)), lon: mediana(letture.map(p => p.lon)) };
  const dist = letture.map(p => distanza(c, p)), limite = Math.max(3, 3 * mediana(dist));
  const buone = letture.filter((_, i) => dist[i] <= limite);
  let s = 0, a = 0, o = 0;
  for (const p of buone) { const w = 1 / Math.max(p.precisione, 1) ** 2; s += w; a += w * (p.lat - c.lat); o += w * (p.lon - c.lon); }
  const m = { lat: c.lat + a / s, lon: c.lon + o / s };
  const dispersione = Math.sqrt(buone.reduce((t, p) => t + distanza(m, p) ** 2, 0) / buone.length);
  return { ...m, precisione: Math.max(mediana(buone.map(p => p.precisione)), dispersione), dispersione, usate: buone.length, totali: letture.length };
}

// ---------- Coordinate per un GPS esterno ----------
/** RDN2008 -> WGS84 all'epoca indicata: l'inverso di gpsACatasto, per tentativi (lo scarto residuo è trascurabile). */
export function catastoAGps(lat, lon, quando = Date.now()) {
  let x = { lat, lon };
  for (let k = 0; k < 3; k++) { const q = gpsACatasto(x.lat, x.lon, quando); x = { lat: x.lat + lat - q.lat, lon: x.lon + lon - q.lon }; }
  return x;
}

/** Est e nord UTM fuso 32 (ellissoide GRS80, serie di Krüger). */
export function utm32(lat, lon) {
  const f = 1 / 298.257222101, n = f / (2 - f), k0A = 0.9996 * 6378137 / (1 + n) * (1 + n ** 2 / 4 + n ** 4 / 64);
  const a = [n / 2 - 2 * n ** 2 / 3 + 5 * n ** 3 / 16, 13 * n ** 2 / 48 - 3 * n ** 3 / 5, 61 * n ** 3 / 240];
  const e = 2 * Math.sqrt(n) / (1 + n), sf = Math.sin(lat * RAD), l = (lon - 9) * RAD;
  const t = Math.sinh(Math.atanh(sf) - e * Math.atanh(e * sf)), xi = Math.atan2(t, Math.cos(l)), eta = Math.atanh(Math.sin(l) / Math.hypot(1, t));
  let nord = xi, est = eta;
  a.forEach((c, j) => { const m = 2 * (j + 1); nord += c * Math.sin(m * xi) * Math.cosh(m * eta); est += c * Math.cos(m * xi) * Math.sinh(m * eta); });
  return { est: 500000 + k0A * est, nord: k0A * nord };
}

/** Nomi dei vertici: V1, V2... quelli del giro (`visita`), V2.1, V2.2... quelli in mezzo. */
export function nomiVertici(tutti, visita) {
  const nomi = new Array(tutti.length);
  for (const an of new Set(tutti.map(v => v.anello))) {
    const l = [...tutti.keys()].filter(k => tutti[k].anello === an), p = Math.max(0, l.findIndex(k => visita.includes(tutti[k])));
    let base = 0, n = 0;
    for (let j = 0; j < l.length; j++) {
      const k = l[(p + j) % l.length], t = visita.indexOf(tutti[k]);
      if (t >= 0) { base = t + 1; n = 0; nomi[k] = `V${base}`; } else nomi[k] = `V${base}.${++n}`;
    }
  }
  return nomi;
}

/**
 * Punti ogni `passo` metri tra i vertici `da` e `a` (indici in `tutti`), estremi e vertici intermedi compresi (`k`).
 * Segue il confine dalla parte più corta, o dall'altra con `lunga`; con `retta`, o su bordi diversi, va diritto.
 */
export function puntiLinea(tutti, da, a, passo, { retta = false, lunga = false } = {}) {
  let via = [da, a];
  if (!retta && tutti[da].anello === tutti[a].anello) {
    const l = [...tutti.keys()].filter(k => tutti[k].anello === tutti[da].anello), i = l.indexOf(da), j = l.indexOf(a), n = l.length;
    const giro = v => { const r = [da]; for (let k = i; k !== j;) { k = (k + v + n) % n; r.push(l[k]); } return r; };
    const lung = v => v.slice(1).reduce((s, k, x) => s + distanza(tutti[v[x]], tutti[k]), 0);
    const due = [giro(1), giro(-1)].sort((x, y) => lung(x) - lung(y));
    via = due[lunga ? 1 : 0];
  }
  const out = [{ lat: tutti[da].lat, lon: tutti[da].lon, metri: 0, k: da }];
  let fatti = 0;
  for (let x = 1; x < via.length; x++) {
    const p = tutti[via[x - 1]], q = tutti[via[x]], d = distanza(p, q);
    for (let m = (Math.floor(fatti / passo) + 1) * passo; m < fatti + d - 0.1; m += passo) {
      const t = (m - fatti) / d;
      if (t * d > 0.1) out.push({ lat: p.lat + (q.lat - p.lat) * t, lon: p.lon + (q.lon - p.lon) * t, metri: m, k: -1 });
    }
    fatti += d; out.push({ lat: q.lat, lon: q.lon, metri: fatti, k: via[x] });
  }
  return out;
}
