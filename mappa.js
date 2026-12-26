// Disegno su canvas di confini e sfondo. Solo ciò che è visibile, le particelle da vicino.
import * as C from './calcoli.js';

export const ZOOM_PARTICELLE = 15;
const LINEE = { acqua: ['#3f8fc4', 2, []], strada: ['#a8a29a', 3, []], pista: ['#9a6b35', 2, [8, 4]], sentiero: ['#9a6b35', 1.6, [3, 4]] };
const ZOOM_LINEE = { acqua: 11, strada: 11, pista: 13, sentiero: 13 };

/** Decodifica sfondo.dat: linee con coordinate in gradi e riquadro. */
export function apriSfondo(buf) {
  const d = JSON.parse(new TextDecoder().decode(buf));
  for (const l of d.linee) {
    const c = Float64Array.from(l[2]);
    let r = [90, 180, -90, -180];
    for (let k = 0; k < c.length; k += 2) {
      if (k) { c[k] += c[k - 2]; c[k + 1] += c[k - 1]; }
      const a = c[k] / 1e6, o = c[k + 1] / 1e6;
      r = [Math.min(r[0], a), Math.min(r[1], o), Math.max(r[2], a), Math.max(r[3], o)];
    }
    l[2] = c.map(x => x / 1e6); l[3] = r;
  }
  return d;
}

const CIPPI = { termine: ['#d50000', 7, 14], segno: ['#e65100', 5, 15], altro: ['#455a64', 4, 16.5] };
/** Punti fiduciali visibili a questo zoom. */
export const cippiVisibili = (cippi, z) => cippi.filter(c => z >= CIPPI[c.tipo][2]);

function puntoEtichetta(ar, i, memoria) {
  let p = memoria.get(i);
  if (p) return p;
  const [s, o, n, e] = C.riquadroDi(ar, i), lat = (s + n) / 2 + 1e-9;
  p = [lat, (o + e) / 2];
  if (!C.dentro(ar, i, ...p)) { // tratto interno più largo a metà altezza
    const xs = [], l = C.latiDi(ar, i);
    for (let k = 0; k < l.length; k += 4)
      if ((l[k] > lat) !== (l[k + 2] > lat)) xs.push(l[k + 1] + (lat - l[k]) * (l[k + 3] - l[k + 1]) / (l[k + 2] - l[k]));
    xs.sort((a, b) => a - b);
    let largo = 0;
    for (let k = 1; k < xs.length; k += 2) if (xs[k] - xs[k - 1] > largo) { largo = xs[k] - xs[k - 1]; p = [lat, (xs[k] + xs[k - 1]) / 2]; }
  }
  memoria.set(i, p);
  return p;
}

/** `vista` contiene: ar, sfondo, cippi, mie (Map indice -> colore), scelta (indice o -1), giro (vertici da visitare, o null), satellite, vertici, forte (tratti spessi). Va ridisegnata con ridisegna(). */
export const Strato = L.Renderer.extend({
  initialize(vista) { L.Renderer.prototype.initialize.call(this, { padding: 0.12 }); this._v = vista; this._etichette = new Map(); },
  _initContainer() { this._container = document.createElement('canvas'); },
  _destroyContainer() { this._container.remove(); delete this._container; },
  ridisegna() { if (this._map) this._update(); },
  _update() {
    if (this._map._animatingZoom && this._bounds) return;
    L.Renderer.prototype._update.call(this);
    const b = this._bounds, d = b.getSize(), k = Math.min(3, window.devicePixelRatio || 1), t = this._container;
    L.DomUtil.setPosition(t, b.min);
    t.width = d.x * k; t.height = d.y * k; t.style.width = d.x + 'px'; t.style.height = d.y + 'px';
    const c = t.getContext('2d');
    c.scale(k, k); c.translate(-b.min.x, -b.min.y);
    this._disegna(c, b);
  },
  _disegna(c, b) {
    const m = this._map, v = this._v, z = m.getZoom(), sw = m.layerPointToLatLng([b.min.x, b.max.y]), ne = m.layerPointToLatLng([b.max.x, b.min.y]);
    // Mercatore sviluppato al secondo ordine attorno al centro: errore di millimetri, molto più veloce.
    const lat0 = (sw.lat + ne.lat) / 2, lon0 = (sw.lng + ne.lng) / 2, p0 = m.project([lat0, lon0], z).subtract(m.getPixelOrigin());
    const kx = 256 * 2 ** z / 360, f = lat0 * Math.PI / 180, k1 = kx / Math.cos(f), k2 = k1 * Math.tan(f) * Math.PI / 360;
    const X = lon => p0.x + (lon - lon0) * kx, Y = lat => { const q = lat - lat0; return p0.y - q * (k1 + k2 * q); };
    c.lineJoin = c.lineCap = 'round';
    if (v.sfondo) this._linee(c, z, X, Y, sw, ne);
    const { ar } = v;
    if (!ar) return;
    const { lat, lon, inizioA, inizioV, scala } = ar, ax = kx / scala, x0 = X(ar.o1 / scala), dl = ar.o0 / scala;
    const salto = z >= 18 ? 0 : z >= 16 ? 1.5 : 3;
    const traccia = i => {
      for (let a = inizioA[i]; a < inizioA[i + 1]; a++) {
        let px = 0, py = 0;
        for (let q = inizioV[a]; q < inizioV[a + 1]; q++) {
          const x = x0 + lon[q] * ax, y = Y(lat[q] / scala + dl);
          if (q === inizioV[a]) c.moveTo(x, y);
          else if (Math.abs(x - px) + Math.abs(y - py) < salto) continue; // dettaglio non visibile a questo zoom
          else c.lineTo(x, y);
          px = x; py = y;
        }
        c.closePath();
      }
    };
    const insieme = (indici, riempi, tratto, largo, alone) => {
      c.beginPath(); indici.forEach(traccia);
      if (alone) { c.strokeStyle = '#fffd'; c.lineWidth = largo + 3; c.stroke(); } // sulle foto i colori scuri si perdono
      if (riempi) { c.fillStyle = riempi; c.fill('evenodd'); }
      c.strokeStyle = tratto; c.lineWidth = largo; c.stroke();
    };
    // Da lontano salta le particelle di pochi pixel: il loro contorno è già dato da quelle vicine.
    const minimo = z < 17 ? 5 / ax : 0, q4 = ar.riq;
    const vis = z >= ZOOM_PARTICELLE ? C.inRiquadro(ar, sw.lat, sw.lng, ne.lat, ne.lng)
      .filter(i => q4[i * 4 + 3] - q4[i * 4 + 1] >= minimo || (q4[i * 4 + 2] - q4[i * 4]) * 1.4 >= minimo) : [];
    // A blocchi e con giunzioni semplici: un unico tracciato enorme è molto più lento.
    c.lineJoin = 'bevel'; c.lineCap = 'butt';
    for (let k = 0; k < vis.length; k += 100) insieme(vis.slice(k, k + 100), null, v.satellite ? '#ffe100' : v.forte ? '#26332e' : '#5b6b65', (z >= 17 ? 1.2 : 0.7) * (v.forte ? 1.7 : 1));
    c.lineJoin = c.lineCap = 'round';
    // Una alla volta: con 'evenodd' due particelle sovrapposte si annullerebbero.
    if (!v.giro) for (const [i, colore] of v.mie) insieme([i], colore + (v.satellite ? '40' : '2b'), colore, z >= ZOOM_PARTICELLE ? 2.2 : 4, v.satellite);
    if (v.scelta >= 0) {
      insieme([v.scelta], v.giro ? null : '#1565c030', '#1565c0', 4, v.satellite);
    }
    if (z >= 17 && (!v.giro || v.vertici)) {
      c.fillStyle = '#fff'; c.strokeStyle = '#1565c0'; c.lineWidth = 2; c.beginPath();
      for (const i of v.vertici ? vis : v.scelta >= 0 ? [v.scelta] : [])
        for (let q = inizioV[inizioA[i]]; q < inizioV[inizioA[i + 1]]; q++) {
          const x = x0 + lon[q] * ax, y = Y(lat[q] / scala + dl);
          c.moveTo(x + 4, y); c.arc(x, y, 4, 0, 7);
        }
      c.fill(); c.stroke();
    }
    if (z >= 17) for (const i of vis) {
      const r = ar.riq, larga = (r[i * 4 + 3] - r[i * 4 + 1]) * ax, alta = (r[i * 4 + 2] - r[i * 4]) * ax * 1.4, t = ar.numeri[i];
      if (larga < t.length * 8 + 4 || alta < 16) continue;
      const [a, o] = puntoEtichetta(ar, i, this._etichette);
      this._testo(c, t, X(o), Y(a), v.mie.has(i) ? `700 ${v.forte ? 18 : 15}px system-ui` : `${v.forte ? '600 16' : '13'}px system-ui`, '#1c2b26');
    }
    for (const q of cippiVisibili(v.cippi, z)) {
      if (v.giro && q.tipo !== 'termine') continue;
      if (q.lat < sw.lat || q.lat > ne.lat || q.lon < sw.lng || q.lon > ne.lng) continue;
      const [colore, r] = CIPPI[q.tipo], x = X(q.lon), y = Y(q.lat);
      c.beginPath();
      if (q.tipo === 'termine') c.rect(x - r, y - r, 2 * r, 2 * r); else { c.moveTo(x, y - r - 1); c.lineTo(x + r, y + r); c.lineTo(x - r, y + r); c.closePath(); }
      c.fillStyle = colore; c.strokeStyle = '#fff'; c.lineWidth = 5; c.stroke(); c.fill();
    }
    if (v.giro) this._giro(c, X, Y, v.giro);
  },
  /** Vertici del giro: bianchi da controllare, verdi con la spunta trovati, rossi con la croce non trovati. */
  _giro(c, X, Y, giro) {
    for (const q of giro) {
      const x = X(q.lon), y = Y(q.lat), r = q.esito ? 9 : 6;
      c.beginPath(); c.arc(x, y, r, 0, 7);
      c.fillStyle = { trovato: '#1b7f3b', assente: '#b71c1c' }[q.esito] ?? '#fff'; c.strokeStyle = q.esito ? '#fff' : '#1565c0'; c.lineWidth = 2.5; c.fill(); c.stroke();
      if (!q.esito) continue;
      c.beginPath();
      if (q.esito === 'trovato') { c.moveTo(x - 4, y); c.lineTo(x - 1, y + 4); c.lineTo(x + 4, y - 4); } else { c.moveTo(x - 3, y - 3); c.lineTo(x + 3, y + 3); c.moveTo(x + 3, y - 3); c.lineTo(x - 3, y + 3); }
      c.stroke();
    }
  },
  _testo(c, t, x, y, font, colore) {
    c.font = font; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineWidth = 3; c.strokeStyle = '#fffd'; c.strokeText(t, x, y);
    c.fillStyle = colore; c.fillText(t, x, y);
  },
  _linee(c, z, X, Y, sw, ne) {
    const { linee, luoghi } = this._v.sfondo, nomi = [];
    for (const [tipo, [colore, largo, tratti]] of Object.entries(LINEE)) {
      if (z < ZOOM_LINEE[tipo]) continue;
      c.beginPath();
      for (const [t, nome, p, r] of linee) {
        if (t !== tipo || r[0] > ne.lat || r[2] < sw.lat || r[1] > ne.lng || r[3] < sw.lng) continue;
        c.moveTo(X(p[1]), Y(p[0]));
        for (let k = 2; k < p.length; k += 2) c.lineTo(X(p[k + 1]), Y(p[k]));
        const q = p.length >> 2 << 1;
        if (nome && z >= 15) nomi.push([nome, X(p[q + 1]), Y(p[q]), '12px system-ui', tipo === 'acqua' ? '#1d5f8a' : '#6b4a22']);
      }
      c.strokeStyle = colore; c.lineWidth = z >= 15 ? largo * 1.5 : largo; c.setLineDash(tratti); c.stroke();
    }
    c.setLineDash([]);
    const primi = z < 13 ? [] : luoghi.filter(l => l[2] / 1e6 > sw.lat && l[2] / 1e6 < ne.lat && l[3] / 1e6 > sw.lng && l[3] / 1e6 < ne.lng)
      .map(([t, n, a, o]) => [(t === 'cima' ? '▲ ' : '') + n, X(o / 1e6), Y(a / 1e6), '600 13px system-ui', t === 'sorgente' ? '#1d5f8a' : '#3a3a3a']);
    const messi = [];
    for (const n of [...primi, ...nomi]) {
      const w = n[0].length * 4 + 6;
      if (messi.some(q => Math.abs(q[1] - n[1]) < q[5] + w && Math.abs(q[2] - n[2]) < 18)) continue;
      messi.push([...n, w]);
      this._testo(c, ...n);
    }
  },
});
