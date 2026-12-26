import * as C from './calcoli.js';
import * as D from './dati.js';
import * as Copia from './copia.js';
import { Strato, ZOOM_PARTICELLE, apriSfondo, cippiVisibili } from './mappa.js';

const $ = i => document.getElementById(i);
const VECCHIA = 15e3;      // oltre questa età la posizione non viene più usata per gli avvisi
const DURATA_MEDIA = 30e3;
const AVVERTENZA = 'Indicazione approssimativa: non basta per decidere dove tagliare. Il confine va fissato con i cippi ritrovati, l\'accordo con il vicino o un geometra.';

let ar = null, utente = D.vuoto(), pos = null, meta = null, seguo = false, guardia = null, erroreGps = '';
let mieIndici = [], bordo = [], larghezze = new Map(), raccolta = null, blocca = null, aperto = '', aggiornamento = null;
let coppie = [], metro = null, scegliSegno = null, esterna = null, cartella = null, ultimaPrua = null, bussolaAttiva = false;
const avvisi = { interna: '', cartella: '', foto: '' }; // uno per causa: risolverne una non nasconde le altre
let giro = null; // confine che si sta seguendo: { i, tutti, v (vertice di arrivo), auto, libera, fermo }
const vista = { giro: null, ar: null, sfondo: null, cippi: [], vertici: false, forte: true, mie: new Map(), scelta: -1, satellite: false };

/** Crea un elemento; i testi entrano sempre come testo, mai come HTML. */
function h(nome, attr = {}, ...figli) {
  const e = Object.assign(document.createElement(nome), attr);
  e.append(...figli.flat().filter(x => x !== null && x !== undefined && x !== false));
  return e;
}
const p = (t, classe = '') => h('p', { className: classe }, t);
const nota = t => p(t, 'nota');
const bottone = (t, onclick, className = '') => h('button', { type: 'button', onclick, className }, t);
const azioni = (...b) => h('div', { className: 'azioni' }, ...b);
const metri = m => (m < 10 ? m.toFixed(1).replace('.', ',') : Math.round(m).toLocaleString('it-IT')) + ' m';
const eta = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h`; };
const nomeDi = i => utente.mie[C.riferimento(ar, i)]?.nome || `particella ${ar.numeri[i]}`;

// ---------- Mappa ----------
const mappa = L.map('mappa', { zoomControl: false, maxZoom: 21, minZoom: 10, zoomSnap: 0.5, attributionControl: true }).setView([44.53, 9.62], 12);
mappa.attributionControl.setPrefix(false).addAttribution('Confini: Agenzia Entrate CC BY 4.0');
L.control.scale({ imperial: false, position: 'bottomright' }).addTo(mappa);
const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  { maxZoom: 21, maxNativeZoom: 18, attribution: 'Immagini © Esri' });
const strato = new Strato(vista).addTo(mappa);
// vista.satellite dice se le foto si vedono davvero: senza rete si torna ai colori della mappa chiara.
function fotoVisibili(si) {
  if (vista.satellite === si) return;
  vista.satellite = si; satellite.setOpacity(si ? 1 : 0); strato.ridisegna();
}
let fotoArrivate = 0;
satellite.on('loading', () => { fotoArrivate = 0; });
satellite.on('tileload', () => { fotoArrivate++; fotoVisibili(true); });
satellite.on('load', () => { if (!fotoArrivate) fotoVisibili(false); });
addEventListener('online', () => { if (mappa.hasLayer(satellite)) satellite.redraw(); });
const segni = L.layerGroup().addTo(mappa);
const cerchio = L.circle([0, 0], { radius: 1, color: '#1a73e8', weight: 1, fillOpacity: 0.12, interactive: false });
const punto = L.circleMarker([0, 0], { radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1, interactive: false });
const linea = L.polyline([], { color: '#c2185b', weight: 4, dashArray: '8 8', interactive: false });
const scelto = L.circleMarker([0, 0], { radius: 11, color: '#1565c0', weight: 4, fill: false, interactive: false });
const traguardo = L.circleMarker([0, 0], { radius: 11, color: '#c2185b', weight: 4, fill: false, interactive: false });

const stratoMetro = L.layerGroup().addTo(mappa);

const suggerisci = () => {
  document.body.classList.toggle('con-pannello', !$('pannello').hidden); // il riquadro in alto lascia spazio alla mappa
  if (giro) mappa.invalidateSize({ pan: false });
  $('suggerimento').hidden = !ar || mappa.getZoom() >= ZOOM_PARTICELLE || !$('pannello').hidden; };
mappa.on('zoomend', suggerisci);
mappa.on('dragstart', () => { seguo = false; if (giro) giro.libera = true; });
let avvicina = false, inZoom = false;
mappa.on('zoomstart', () => { inZoom = true; }); mappa.on('zoomend', () => { inZoom = false; });
mappa.on('click', e => {
  if (!ar) return;
  const vicino = x => mappa.latLngToContainerPoint([x.lat, x.lon]).distanceTo(e.containerPoint) < 24;
  if (scegliSegno) return segnoVicinoA(e.latlng.lat, e.latlng.lng);
  if (giro) { // si può solo scegliere un altro vertice del giro
    const v = aperto ? null : tappe().find(vicino);
    if (v) { giro.auto = false; vaiTappa(v); }
    return;
  }
  const cippo = cippiVisibili(vista.cippi, mappa.getZoom()).find(vicino);
  if (cippo) return schedaCippo(cippo);
  if (vista.scelta >= 0 && mappa.getZoom() >= 17) {
    const v = C.verticePiuVicino(ar, [vista.scelta], e.latlng.lat, e.latlng.lng);
    if (vicino(v)) return schedaVertice(v, vista.scelta);
  }
  if (mappa.getZoom() < ZOOM_PARTICELLE) return;
  const t = C.contengono(ar, e.latlng.lat, e.latlng.lng);
  if (t.length === 1) schedaParticella(t[0]);
  else if (t.length) apri('sovrapposte', 'Qui le mappe si sovrappongono', elencoParticelle(t));
  else { scegli(-1); apri('vuoto', 'Nessuna particella', p('Strada, acqua o fuori dai comuni caricati.')); }
});

/** Schermo largo o telefono in orizzontale: riquadro e scheda stanno di lato invece che sopra e sotto. */
const diLato = () => innerWidth >= 760 || matchMedia('(orientation: landscape) and (max-height: 500px) and (min-width: 560px)').matches;
/** Quanti pixel di mappa sono coperti su ogni lato da riquadro, linguetta e scheda. */
function coperto() {
  const m = $('mappa').getBoundingClientRect(), c = { su: 0, giu: 0, sx: 0, dx: 0 };
  for (const id of ['stato', 'b-stato', 'pannello']) {
    const r = $(id).getBoundingClientRect();
    if (!r.width) continue;
    if (diLato()) { if (id !== 'b-stato') c.sx = Math.max(c.sx, r.right - m.left); } else if (id === 'pannello') c.giu = m.bottom - r.top; else c.su = Math.max(c.su, r.bottom - m.top);
  }
  return c;
}
const margini = (n = 40) => { const c = coperto(); return { paddingTopLeft: [c.sx + n, c.su + n], paddingBottomRight: [c.dx + n, c.giu + n] }; };
let eraDiLato = diLato();
addEventListener('resize', () => setTimeout(() => { // telefono girato: si inquadra di nuovo ciò che si stava guardando
  if (!ar || diLato() === eraDiLato) return;
  eraDiLato = diLato(); mappa.invalidateSize({ pan: false });
  if (metro && aperto === 'metro') disegnaMetro(); else if (giro && !aperto) inquadraTappa(); else if (vista.scelta >= 0) scegli(vista.scelta, true);
}, 250));

/** Porta un punto al centro della parte di mappa non coperta dal pannello. */
function mostra(x) {
  seguo = false;
  mappa.setView([x.lat, x.lon], 19, { animate: false });
  const c = coperto();
  mappa.panBy([(c.dx - c.sx) / 2, (c.giu - c.su) / 2], { animate: false });
}

/** Nel metro: sceglie il vertice accanto al punto toccato, sulla mappa o sul segno di un punto salvato. */
function segnoVicinoA(lat, lon) {
  if (mappa.getZoom() < 17) return alert('Avvicina la mappa finché vedi i pallini dei vertici.');
  const v = C.verticePiuVicino(ar, C.inRiquadro(ar, lat, lon, lat, lon, 60), lat, lon), px = (a, o) => mappa.latLngToContainerPoint([a, o]);
  if (v && px(v.lat, v.lon).distanceTo(px(lat, lon)) < 24) scegliSegno(v); else alert('Qui vicino non ci sono vertici: tocca uno dei pallini bianchi.');
}

function scegli(i, inquadra = false) {
  vista.scelta = i;
  if (inquadra && i >= 0) {
    const [s, o, n, e] = C.riquadroDi(ar, i);
    seguo = false;
    mappa.fitBounds([[s, o], [n, e]], { maxZoom: 19, ...(diLato() ? { paddingTopLeft: [Math.min(420, innerWidth * 0.38) + 30, 30], paddingBottomRight: [30, 30] } : { paddingTopLeft: [30, 90], paddingBottomRight: [30, Math.round(innerHeight * 0.38) + 20] }) }); // la scheda si apre subito dopo
  }
  strato.ridisegna();
}

// ---------- Dati dell'utente ----------
const coloreDi = x => D.COLORI[utente.gruppi[x.gruppo]?.colore ?? 'verde'];
function applica(d) {
  utente = d;
  if (ar) {
    const nuove = Object.keys(d.mie).map(r => C.perRiferimento(ar, r)).filter(i => i >= 0);
    const nuoveCoppie = Object.keys(d.unite).map(k => k.split('|').map(r => C.perRiferimento(ar, r))).filter(c => c.every(i => nuove.includes(i)));
    if (nuove.join() !== mieIndici.join() || nuoveCoppie.join() !== coppie.join()) {
      mieIndici = nuove; coppie = nuoveCoppie; larghezze = new Map(); bordo = C.bordoEsterno(ar, nuove, coppie);
    }
    vista.mie = new Map(nuove.map(i => [i, coloreDi(d.mie[C.riferimento(ar, i)])]));
  }
  document.body.classList.toggle('bosco', d.opz.grande); vista.forte = d.opz.grande;
  if (d.opz.satellite !== mappa.hasLayer(satellite)) { if (d.opz.satellite) satellite.addTo(mappa); else { satellite.remove(); fotoVisibili(false); } }
  segni.clearLayers();
  for (const [id, x] of Object.entries(d.punti))
    L.marker([x.lat, x.lon], { keyboard: true, title: x.nome || D.TIPI_PUNTO[x.tipo],
      icon: L.divIcon({ className: 'segno', iconSize: [28, 28], html: x.tipo[0].toUpperCase() }) }).on('click', () => (scegliSegno ? segnoVicinoA(x.lat, x.lon) : schedaPunto(id))).addTo(segni);
  if (giro) disegnaGiro();
  strato.ridisegna(); aggiornaStato(); schermoAcceso();
}

const canale = 'BroadcastChannel' in window ? new BroadcastChannel('confini') : null;
if (canale) canale.onmessage = () => D.carica().then(async x => { esterna = await D.leggiVoce('esterna'); applica(x.dati); }).catch(() => {});

async function salva(f, ricomincia = false) {
  try {
    applica(await D.modifica(f, ricomincia));
  } catch (e) { alert(`Non salvato: ${e?.message || e}`); return false; }
  canale?.postMessage(1);
  navigator.storage?.persist?.().catch(() => {});
  await copiaInterna();
  programmaEsterna();
  return true;
}

async function copiaInterna() {
  try { await D.copiaAutomatica(utente); avvisi.interna = ''; } catch (e) { avvisi.interna = `Dati salvati, ma copia automatica non riuscita: ${e?.message || e}. Salva subito una copia fuori dall'app.`; }
  aggiornaStato();
}

/** Distanza dal bordo del punto più interno del blocco di particelle proprie collegate a i. */
function larghezza(i) {
  if (!larghezze.has(i)) {
    const b = C.blocco(ar, mieIndici, i, coppie), m = C.puntoPiuInterno(ar, b, bordo, coppie).metri;
    for (const j of b) larghezze.set(j, m);
  }
  return larghezze.get(i);
}

function spiegaStretta(i, incertezza) {
  const m = larghezza(i), f = utente.opz.fascia;
  if (m >= f + incertezza) return null;
  return `Qui il terreno è stretto: anche il punto più interno è a circa ${metri(m)} dal confine. Con ${f} m di fascia e ${Math.round(incertezza)} m di errore possibile non resta una zona interna, ovunque tu sia.`;
}

// ---------- GPS ----------
function avviaGps() {
  if (!('geolocation' in navigator)) { erroreGps = 'Questo dispositivo non fornisce la posizione.'; return aggiornaStato(); }
  if (guardia !== null) navigator.geolocation.clearWatch(guardia);
  erroreGps = '';
  guardia = navigator.geolocation.watchPosition(g => {
    const quando = Math.min(g.timestamp, Date.now());
    if (pos && quando < pos.quando) return;
    erroreGps = '';
    pos = { ...C.gpsACatasto(g.coords.latitude, g.coords.longitude, quando), precisione: g.coords.accuracy, quando };
    if (raccolta && quando >= raccolta.inizio) raccolta.letture.push(pos);
    mostraPosizione();
  }, e => {
    erroreGps = e.code === 1 ? 'Posizione non consentita. Attivala nelle impostazioni del telefono, con "Posizione esatta".'
      : 'Posizione non ancora disponibile. All\'aperto può servire qualche minuto.';
    if (e.code === 1) spegniGps(true);
    aggiornaStato();
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 60e3 });
  $('b-gps').setAttribute('aria-pressed', 'true');
  schermoAcceso(); aggiornaStato();
}

function spegniGps(tieniErrore = false) {
  if (guardia !== null) navigator.geolocation.clearWatch(guardia);
  guardia = null; pos = null; seguo = false;
  if (!tieniErrore) erroreGps = '';
  $('b-gps').setAttribute('aria-pressed', 'false');
  for (const x of [cerchio, punto, linea]) x.remove();
  schermoAcceso(); aggiornaStato();
}

function mostraPosizione() {
  const q = [pos.lat, pos.lon];
  cerchio.setLatLng(q).setRadius(pos.precisione).addTo(mappa); punto.setLatLng(q).addTo(mappa);
  if (giro) posizioneNelGiro();
  if (seguo && !inZoom) { // si avvicina una volta sola, poi rispetta lo zoom scelto
    mappa.setView(q, avvicina ? Math.max(mappa.getZoom(), 18) : mappa.getZoom(), { animate: false }); avvicina = false;
  }
  aggiornaStato();
}

$('b-gps').onclick = () => {
  seguo = avvicina = true; chiudi();
  if (guardia === null) avviaGps(); else if (pos) mostraPosizione();
};

let chiedoSchermo = false;
async function schermoAcceso() {
  const serve = () => (utente.opz.schermo || giro) && guardia !== null && document.visibilityState === 'visible';
  if (!serve()) { blocca?.release().catch(() => {}); blocca = null; return; }
  if (chiedoSchermo || (blocca && !blocca.released)) return;
  chiedoSchermo = true; // una richiesta alla volta: un secondo blocco resterebbe senza padrone
  try {
    const b = await navigator.wakeLock.request('screen');
    if (serve()) blocca = b; else b.release().catch(() => {});
  } catch { blocca = null; } finally { chiedoSchermo = false; }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (guardia !== null) avviaGps(); // dopo la sospensione alcuni telefoni non riprendono da soli
  aggiornaStato(); schermoAcceso(); cercaAggiornamenti().catch(() => {}); // senza rete si riprova la volta dopo
});
addEventListener('online', () => cercaAggiornamenti().catch(() => {}));

// ---------- Riquadro in alto ----------
function mostraStato(si) {
  if ($('pannello').hidden) document.body.classList.toggle('stato-chiuso', !si);
  document.body.classList.toggle('stato-forzato', si && !$('pannello').hidden); $('stato').style.transform = '';
  if (giro && !giro.libera && !aperto) inquadraTappa();
}
$('b-nascondi').onclick = () => mostraStato(false);
$('b-stato').onclick = () => mostraStato(true);
{ // trascinamento: verso l'alto nasconde, sulla linguetta verso il basso mostra
  const box = $('stato'), linguetta = $('b-stato');
  let y0 = null, dy = 0;
  box.addEventListener('touchstart', e => { y0 = e.touches.length === 1 ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  box.addEventListener('touchmove', e => {
    if (y0 === null) return;
    const y = e.touches[0].clientY;
    if (!dy && y < y0 && box.scrollTop + box.clientHeight < box.scrollHeight - 1) { y0 = y; return; } // prima si scorre il testo fino in fondo
    dy = Math.min(0, y - y0);
    if (dy) { if (e.cancelable) e.preventDefault(); box.style.transform = `translateY(${dy}px)`; }
  }, { passive: false });
  const fine = () => { if (dy < -25) mostraStato(false); box.style.transform = ''; y0 = null; dy = 0; };
  box.addEventListener('touchend', fine); box.addEventListener('touchcancel', () => { dy = 0; fine(); });
  let l0 = 0;
  linguetta.addEventListener('touchstart', e => { l0 = e.touches[0].clientY; }, { passive: true });
  linguetta.addEventListener('touchend', e => { if (e.changedTouches[0].clientY - l0 > 15) { e.preventDefault(); mostraStato(true); } });
}
const BREVI = { dentro: 'Dentro, confine a', fascia: 'Vicino al confine:', incerto: 'Incerto, confine a', fuori: 'Fuori, a' };
const FRASI = {
  dentro: (n, s) => `Dentro ${n}. Confine a circa ${metri(s.metri)}, con un errore possibile di ${Math.round(s.incertezza)} m.`,
  fascia: (n, s) => `Dentro ${n}, ma vicino al confine: circa ${metri(s.metri)}, con un errore possibile di ${Math.round(s.incertezza)} m.`,
  incerto: (n, s) => `Incerto: il confine è a circa ${metri(Math.abs(s.metri))}, meno dell'errore possibile (${Math.round(s.incertezza)} m).`,
  fuori: (n, s) => `Fuori dalle tue particelle. La più vicina è a circa ${metri(-s.metri)}.`,
};

function aggiornaStato() {
  const box = $('stato'), righe = [];
  let classe = '', quando = '', breve = 'C\'è un avviso';
  if (!ar) return;
  if (giro) return statoGiro();
  for (const t of Object.values(avvisi)) if (t) righe.push(p(t, 'errore'));
  if (erroreGps) righe.push(p(erroreGps, 'errore'));
  if (guardia === null) {
    if (meta) righe.push(p(fraseMeta(null)));
  } else if (!pos) { breve = 'Cerco la posizione'; if (!erroreGps) righe.push(p(breve)); } else {
    const ms = Date.now() - pos.quando, vecchia = ms > VECCHIA;
    const qui = C.contengono(ar, pos.lat, pos.lon);
    righe.push(p(qui.length ? qui.map(i => C.descrivi(ar, i)).join(' e ') : 'Strada, acqua o fuori dai comuni caricati', 'forte'));
    breve = vecchia ? 'Posizione vecchia' : qui.length ? qui.map(i => `Particella ${ar.numeri[i]}`).join(' e ') : 'Fuori dalle particelle';
    if (vecchia) righe.push(p('Posizione vecchia: attendi quella nuova.', 'errore'));
    else {
      const errore = Math.max(pos.precisione, C.GPS_MINIMO) + utente.opz.margine;
      const [ky, kx] = C.scalaMetri(pos.lat), r = errore;
      const altre = C.inRiquadro(ar, pos.lat - r / ky, pos.lon - r / kx, pos.lat + r / ky, pos.lon + r / kx)
        .filter(i => !qui.includes(i) && C.piuVicino(C.latiDi(ar, i), pos.lat, pos.lon).metri <= r);
      if (altre.length) righe.push(nota(`Con ${Math.round(r)} m di errore possibile potresti essere anche in: `
        + (altre.length > 5 ? `altre ${altre.length} particelle vicine` : altre.map(i => ar.numeri[i]).join(', ')) + '.'));
      if (mieIndici.length) {
        const s = C.situazione(ar, mieIndici, bordo, pos, { fascia: utente.opz.fascia, margineMappa: utente.opz.margine, coppie });
        const mia = qui.find(i => vista.mie.has(i)), d = C.direzione(pos, s.vicino);
        classe = s.stato; breve = `${BREVI[s.stato]} ${metri(Math.abs(s.metri))}`;
        righe.push(p(FRASI[s.stato](mia === undefined ? 'il vuoto tra le tue particelle unite' : nomeDi(mia), s) + ` ${s.stato === 'fuori' ? 'Si trova' : 'Il confine è'} a ${d.verso}.`));
        const stretta = mia !== undefined && s.stato !== 'dentro' ? spiegaStretta(mia, s.incertezza) : null;
        if (stretta) righe.push(nota(stretta));
      } else if (qui.length) righe.push(p(`Confine più vicino a circa ${metri(Math.min(...qui.map(i => C.piuVicino(C.latiDi(ar, i), pos.lat, pos.lon).metri)))}.`));
    }
    if (meta) { righe.push(p(fraseMeta(vecchia ? null : pos))); if (!vecchia) { const d = C.direzione(pos, meta); breve = `${metri(d.metri)} a ${d.verso}`; } }
    quando = `GPS: precisione ${Math.round(pos.precisione)} m, ${eta(ms)} fa.`;
  }
  if (meta && pos && guardia !== null) linea.setLatLngs([[pos.lat, pos.lon], [meta.lat, meta.lon]]).addTo(mappa); else linea.remove();
  scriviStato(righe, quando, breve, classe);
  $('b-meta').hidden = !meta;
  $('b-bussola').hidden = !mancaBussola();
  $('stato-azioni').hidden = [...$('stato-azioni').children].every(b => b.hidden);
  $('b-altro').classList.toggle('avviso', daCopiare() || !!aggiornamento);
  giraFreccia();
  box.className = classe;
}
/** Riscrive il testo solo se cambia, per non disturbare i lettori di schermo. */
function scriviStato(righe, quando, breve, classe = '') {
  document.body.classList.toggle('stato-vuoto', !righe.length); // niente da dire: tutto lo schermo alla mappa
  if ($('stato-breve').textContent !== breve) $('stato-breve').textContent = breve;
  $('b-stato').className = classe + (erroreGps || Object.values(avvisi).some(Boolean) ? ' avviso' : '');
  const nuovo = h('div', {}, ...righe);
  if (nuovo.textContent !== $('stato-testo').textContent) $('stato-testo').replaceChildren(...nuovo.childNodes);
  $('stato-eta').textContent = quando;
}
setInterval(() => { if (guardia !== null && document.visibilityState === 'visible') aggiornaStato(); }, 1000);

$('b-meta').onclick = () => { meta = null; traguardo.remove(); aggiornaStato(); };
$('b-bussola').onclick = async () => { await attivaBussola(); if (!bussolaAttiva) alert('Bussola non consentita. Chiudi l\'app, riaprila e scegli Consenti quando chiede movimento e orientamento.'); };

const mancaBussola = () => !!meta && !bussolaAttiva && 'DeviceOrientationEvent' in window && matchMedia('(pointer: coarse)').matches;
async function attivaBussola() {
  if (bussolaAttiva || !('DeviceOrientationEvent' in window)) return;
  try { if (DeviceOrientationEvent.requestPermission && await DeviceOrientationEvent.requestPermission() !== 'granted') return; } catch { return; }
  bussolaAttiva = true;
  const senti = e => {
    const g = C.prua(e, screen.orientation?.angle ?? 0);
    if (g === null) { if (e.absolute || 'webkitCompassHeading' in e) ultimaPrua = null; } else ultimaPrua = { gradi: g + C.declinazione(), quando: Date.now(), incerta: e.webkitCompassAccuracy < 0 || e.webkitCompassAccuracy > 25 };
    giraFreccia();
  };
  addEventListener('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', senti);
  aggiornaStato();
}

function giraFreccia() {
  const usa = meta && pos && guardia !== null && bussolaAttiva && Date.now() - pos.quando <= VECCHIA;
  $('bussola').hidden = !usa;
  if (!usa) return;
  const viva = ultimaPrua && Date.now() - ultimaPrua.quando < 3000;
  $('freccia').hidden = !viva;
  if (viva) $('freccia').style.transform = `rotate(${Math.round(C.direzione(pos, meta).gradi - ultimaPrua.gradi)}deg)`;
  const t = !viva ? 'Tieni il telefono piatto per vedere la freccia.' : ultimaPrua.incerta ? 'Bussola imprecisa: muovi il telefono disegnando un otto, lontano da metalli.' : 'Telefono piatto, lontano da metalli (anche motosega e rotella).';
  if ($('bussola-testo').textContent !== t) $('bussola-testo').textContent = t;
}

function fraseMeta(da) {
  let t = `Verso ${meta.nome}`;
  if (da) {
    const d = C.direzione(da, meta), errore = Math.max(da.precisione, C.GPS_MINIMO) + meta.errore;
    t += d.metri <= errore ? `: sei entro l'errore possibile. Cerca nel raggio di ${Math.round(errore)} m.` : `: ${metri(d.metri)} a ${d.verso} (${Math.round(d.gradi) % 360}°).`;
  } else t += '.';
  return t;
}

function vaiA(x, nome, errore) {
  meta = { lat: x.lat, lon: x.lon, nome, errore };
  traguardo.setLatLng([x.lat, x.lon]).addTo(mappa);
  chiudi(); mostraStato(true);
  attivaBussola();
  if (guardia === null) avviaGps();
  if (pos) mappa.fitBounds([[pos.lat, pos.lon], [x.lat, x.lon]], { maxZoom: 19, ...margini(50) }); else mappa.setView([x.lat, x.lon], 18);
  seguo = false;
  aggiornaStato();
}

// ---------- Segui il confine ----------
const posizioneBuona = () => !!pos && guardia !== null && Date.now() - pos.quando <= VECCHIA;
const esitoDi = v => utente.vertici[D.chiaveVertice(v)]?.esito;
const daVisitare = tutti => tutti.filter(v => v.principale || esitoDi(v));
const tappe = () => daVisitare(giro.tutti);
function contaEsiti(l) {
  const t = l.filter(v => esitoDi(v) === 'trovato').length, a = l.filter(v => esitoDi(v) === 'assente').length;
  return { finito: t + a === l.length, testo: `${t} ${t === 1 ? 'trovato' : 'trovati'}, ${a} non ${a === 1 ? 'trovato' : 'trovati'}, ${l.length - t - a} da controllare` };
}

/** Guida da un vertice all'altro. `da` è la chiave del vertice da cui riprendere. */
function seguiConfine(i, da = null) {
  chiudi(); scegli(i);
  const tutti = C.verticiGiro(ar, i), ripreso = tutti.find(v => D.chiaveVertice(v) === da);
  giro = { i, tutti, v: null, auto: !ripreso && !posizioneBuona(), libera: false, fermo: false };
  giro.v = ripreso ?? tappaVicina();
  mostraStato(true); document.body.classList.add('giro'); $('giro').hidden = false; segni.remove();
  attivaBussola(); // subito: su iPhone il permesso si può chiedere solo durante il tocco
  if (guardia === null) avviaGps();
  vaiTappa(giro.v);
  schermoAcceso();
}

/** Il vertice da controllare più vicino; senza posizione, il primo. */
function tappaVicina() {
  const t = tappe(), l = t.filter(v => !esitoDi(v)), x = l.length ? l : t;
  return posizioneBuona() ? x.reduce((a, b) => (C.distanza(pos, b) < C.distanza(pos, a) ? b : a)) : x[0];
}

function vaiTappa(v) {
  giro.v = v; giro.libera = false;
  meta = { lat: v.lat, lon: v.lon, nome: 'il vertice', errore: utente.opz.margine };
  traguardo.setLatLng([v.lat, v.lon]).addTo(mappa);
  disegnaGiro(); aggiornaStato(); inquadraTappa();
  D.scriviVoce('giro', { rif: C.riferimento(ar, giro.i), v: D.chiaveVertice(v), quando: Date.now() }).catch(e => console.warn(e));
}

function inquadraTappa() {
  mappa.invalidateSize({ pan: false });
  const l = [[giro.v.lat, giro.v.lon], ...(pos && guardia !== null ? [[pos.lat, pos.lon]] : [])];
  mappa.fitBounds(L.latLngBounds(l), { maxZoom: 19, animate: false, ...margini() });
}

function posizioneNelGiro() {
  if (aperto) return;
  if (giro.auto) { giro.auto = false; return vaiTappa(tappaVicina()); } // prima posizione: si parte dal vertice più vicino
  const q = mappa.latLngToContainerPoint([pos.lat, pos.lon]), s = mappa.getSize(), c = coperto();
  if (!giro.libera && !inZoom && (q.x < c.sx + 15 || q.x > s.x - 15 || q.y < c.su + 15 || q.y > s.y - 15)) inquadraTappa();
}

function passo(n) {
  giro.auto = false;
  if (n > 0 && esitoDi(giro.v)) { const v = prossimaDaControllare(); if (v) return vaiTappa(v); }
  const t = tappe();
  vaiTappa(t[(t.indexOf(giro.v) + n + t.length) % t.length]);
}

function prossimaDaControllare() {
  const t = giro.tutti.filter(x => x === giro.v || (x.principale && !esitoDi(x)));
  return t.length > 1 ? t[(t.indexOf(giro.v) + 1) % t.length] : null;
}

/** Segna l'esito. Se trovato resta qui, per la foto; se non trovato passa al prossimo. Ritoccando lo stesso esito lo si toglie. */
async function segnaEsito(esito) {
  const g = giro, v = g.v, k = D.chiaveVertice(v), togli = esitoDi(v) === esito;
  if (g.fermo) return;
  g.fermo = true; g.auto = false; disegnaGiro();
  const ok = await salva(d => { if (togli) delete d.vertici[k]; else d.vertici[k] = { esito, mod: Date.now() }; });
  setTimeout(() => { g.fermo = false; if (giro === g) disegnaGiro(); }, 700); // un doppio tocco non deve segnare anche il vertice dopo
  if (!ok || togli || esito === 'trovato' || giro !== g || g.v !== v) return;
  const dopo = prossimaDaControllare();
  if (dopo) vaiTappa(dopo);
}

/** Le foto di un vertice stanno in un punto salvato, così si ritrovano in "Punti" e nelle copie di sicurezza. */
const puntoDi = v => 'v' + D.chiaveVertice(v).replace(/[^\d]/g, '-');
let fotoPer = null, salvoFoto = false;
function scattaFoto() { fotoPer = { v: giro.v, i: giro.i, n: tappe().indexOf(giro.v) + 1 }; $('foto-giro').click(); }
$('foto-giro').onchange = async () => {
  const f = $('foto-giro').files[0], per = fotoPer; $('foto-giro').value = '';
  if (!f || !per) return;
  salvoFoto = true; if (giro) disegnaGiro();
  try {
    const sha = await D.salvaFoto(await riduci(f)), id = puntoDi(per.v), ora = Date.now();
    await salva(d => {
      const x = d.punti[id] ??= { lat: per.v.lat, lon: per.v.lon, precisione: null, tipo: 'cippo', nome: `Vertice ${per.n}, fg. ${ar.foglio[per.i]} part. ${ar.numeri[per.i]}`, note: '', foto: [], quando: ora };
      if (!x.foto.includes(sha)) x.foto.push(sha);
      x.mod = ora;
    });
  } catch (e) { alert(`Foto non salvata: ${e?.message || e}`); }
  salvoFoto = false; if (giro) disegnaGiro();
};

function disegnaGiro() {
  vista.giro = tappe().map(v => ({ lat: v.lat, lon: v.lon, esito: esitoDi(v) })); strato.ridisegna();
  const e = esitoDi(giro.v), trovati = tappe().filter(v => v !== giro.v && esitoDi(v) === 'trovato');
  const b = (t, f, classe, premuto) => { const x = bottone(t, f, classe); if (premuto !== undefined) { x.setAttribute('aria-pressed', String(premuto)); x.disabled = giro.fermo; } return x; };
  const quante = utente.punti[puntoDi(giro.v)]?.foto.length, foto = b(salvoFoto ? 'Salvo la foto' : quante ? `Foto (${quante})` : 'Foto', scattaFoto);
  foto.disabled = salvoFoto;
  $('giro').replaceChildren(b('Trovato', () => segnaEsito('trovato'), 'si', e === 'trovato'), e === 'trovato' ? foto : b('Non trovato', () => segnaEsito('assente'), 'no', e === 'assente'),
    ...(trovati.length > 1 ? [b('Metro', () => { const [x, y] = C.segniMigliori(trovati, giro.v); pannelloMetro(giro.v, giro.i); [metro.a, metro.b] = [x, y]; mostraMetro(); })] : []),
    b('Indietro', () => passo(-1)), b('Prossimo', () => passo(1)), b('Esci', esciGiro));
  if (trovati.length < 2) for (const x of [...$('giro').children].slice(0, 2)) x.classList.add('mezzo');
}

function esciGiro() {
  const { i } = giro;
  giro = vista.giro = meta = null; traguardo.remove();
  document.body.classList.remove('giro'); $('giro').hidden = true; segni.addTo(mappa); mappa.invalidateSize({ pan: false });
  D.scriviVoce('giro', null).catch(e => console.warn(e));
  schermoAcceso(); schedaParticella(i, true);
}

function statoGiro() {
  const t = tappe(), e = esitoDi(giro.v), c = contaEsiti(t), righe = [p(`Vertice ${t.indexOf(giro.v) + 1} di ${t.length}${e ? `: ${D.ESITI[e]}` : ''}`, 'forte')];
  let quando = '', breve = `Vertice ${t.indexOf(giro.v) + 1}: ${guardia === null ? 'posizione spenta' : !pos ? 'cerco la posizione' : 'posizione vecchia'}`;
  if (c.finito) righe.push(p(`Giro completo: ${c.testo.replace(/, 0 da controllare$/, '')}.`), nota(AVVERTENZA));
  if (erroreGps) righe.push(p(erroreGps, 'errore'));
  if (guardia === null) righe.push(azioni(bottone('Attiva la posizione', () => avviaGps(), 'primo')));
  else if (!pos) { if (!erroreGps) righe.push(p('Cerco la posizione')); }
  else if (!posizioneBuona()) righe.push(p('Posizione vecchia: attendi quella nuova.', 'errore'));
  else {
    const d = C.direzione(pos, giro.v), errore = Math.max(pos.precisione, C.GPS_MINIMO) + utente.opz.margine, vicino = d.metri <= errore;
    breve = vicino ? `Cerca entro ${Math.round(errore)} m` : `${metri(d.metri)} a ${d.verso}`;
    righe.push(p(breve, 'misura'));
    const l = C.piuVicino(C.latiDi(ar, giro.i), pos.lat, pos.lon);
    righe.push(nota(vicino ? `Sulla mappa il vertice è a ${metri(d.metri)}, verso ${d.verso}.`
      : l.metri <= errore ? `Sei vicino alla linea di confine: errore possibile ${Math.round(errore)} m.` : `Linea di confine a circa ${metri(l.metri)}, verso ${C.direzione(pos, l).verso}.`));
    quando = `GPS: precisione ${Math.round(pos.precisione)} m, ${eta(Date.now() - pos.quando)} fa.`;
  }
  if (pos && guardia !== null) linea.setLatLngs([[pos.lat, pos.lon], [giro.v.lat, giro.v.lon]]).addTo(mappa); else linea.remove();
  scriviStato(righe, quando, breve);
  for (const b of $('stato-azioni').children) b.hidden = b.id !== 'b-bussola' || !mancaBussola();
  $('stato-azioni').hidden = !mancaBussola();
  giraFreccia(); $('stato').className = '';
}

// ---------- Pannelli ----------
/** Parte secondaria di una scheda, chiusa finché non serve; se la apri resta aperta anche nelle schede dopo. */
const aperte = new Set();
function sezione(titolo, ...figli) {
  const d = h('details', { open: aperte.has(titolo) }, h('summary', {}, titolo), ...figli);
  d.addEventListener('toggle', () => { if (d.open) aperte.add(titolo); else aperte.delete(titolo); });
  return d;
}
const BOTTONI = { cerca: 'b-cerca', mie: 'b-mie', punti: 'b-punti', altro: 'b-altro' };
function apri(nome, titolo, ...figli) {
  aperto = nome; document.body.classList.remove('stato-forzato');
  if (nome !== 'media') raccolta = null;
  if (nome !== 'metro') fineMetro();
  scelto.remove();
  liberaFoto();
  for (const [k, b] of Object.entries(BOTTONI)) $(b).setAttribute('aria-pressed', String(k === nome));
  const x = bottone('×', chiudi, 'chiudi');
  x.setAttribute('aria-label', 'Chiudi');
  $('pannello').replaceChildren(x, h('h2', {}, titolo), ...figli.flat().filter(Boolean));
  $('pannello').hidden = false; $('pannello').scrollTop = 0;
  suggerisci(); aggiornaStato();
}
function chiudi() {
  aperto = ''; document.body.classList.remove('stato-forzato'); raccolta = null; scelto.remove(); fineMetro(); liberaFoto(); $('pannello').hidden = true;
  for (const b of Object.values(BOTTONI)) $(b).setAttribute('aria-pressed', 'false');
  if (vista.scelta >= 0 && !giro) scegli(-1);
  suggerisci(); aggiornaStato();
  if (giro) inquadraTappa();
}
const alterna = (nome, f) => () => { if (!ar) return; if (aperto === nome) chiudi(); else { raccolta = null; f(); } };

const elencoParticelle = l => h('ul', {}, l.map(i => h('li', {}, bottone(C.descrivi(ar, i), () => schedaParticella(i, true)))));

function campo(etichetta, el) { return h('label', {}, etichetta, el); }

const ultima = { comune: '0', foglio: '', numeri: '' };
$('b-cerca').onclick = alterna('cerca', () => {
  const com = h('select', {}, ar.testa.comuni.map((c, i) => h('option', { value: i }, c.nome)));
  const fg = h('input', { inputMode: 'numeric', value: ultima.foglio, autocomplete: 'off' });
  const num = h('input', { value: ultima.numeri, autocomplete: 'off', placeholder: 'Vuoto = tutto il foglio' });
  com.value = ultima.comune;
  const esito = h('div', { role: 'status' });
  const f = h('form', { onsubmit(e) {
    e.preventDefault(); document.activeElement?.blur();
    Object.assign(ultima, { comune: com.value, foglio: fg.value.trim(), numeri: num.value });
    if (!/^\d+$/.test(ultima.foglio)) return esito.replaceChildren(p('Scrivi il numero del foglio.', 'errore'));
    const { trovate, mancanti } = C.cerca(ar, +ultima.comune, +ultima.foglio, ultima.numeri);
    if (trovate.length === 1 && !mancanti.length) return schedaParticella(trovate[0], true);
    esito.replaceChildren(p(trovate.length ? `Trovate ${trovate.length} particelle.` : 'Nessuna particella trovata.'));
    if (mancanti.length) esito.append(p(`Non trovate: ${mancanti.join(', ')}.`, 'errore'));
    if (trovate.length) {
      const r = trovate.map(i => C.riquadroDi(ar, i));
      seguo = false;
      mappa.fitBounds([[Math.min(...r.map(x => x[0])), Math.min(...r.map(x => x[1]))], [Math.max(...r.map(x => x[2])), Math.max(...r.map(x => x[3]))]], { maxZoom: 19 });
      esito.append(h('div', { className: 'numeri' }, trovate.map(i => bottone(ar.numeri[i] + (String.fromCharCode(ar.sigle[i * 3 + 1]) !== '0' ? ' (all.)' : ''), () => schedaParticella(i, true)))));
    }
  } }, campo('Comune', com), h('div', { className: 'riga' }, campo('Foglio', fg), campo('Particelle', num)), azioni(h('button', { className: 'primo' }, 'Cerca')), esito);
  apri('cerca', 'Cerca particella', f);
});

function schedaParticella(i, inquadra = false) {
  scegli(i, inquadra);
  let leggiCampi = null; // ciò che è scritto nel modulo si salva insieme a ogni altra azione della scheda
  const rif = C.riferimento(ar, i), mia = utente.mie[rif], giri = daVisitare(C.verticiGiro(ar, i));
  const corpo = [mia?.nome && p(mia.nome, 'forte'), p(`Superficie dalla mappa: circa ${Math.round(C.area(ar, i)).toLocaleString('it-IT')} m².`),
    azioni(bottone('Segui il confine', () => seguiConfine(i), 'primo grande')),
    nota(`Ti guida a ${giri.length} vertici: ${giri.some(esitoDi) ? contaEsiti(giri).testo : 'gli angoli e gli incroci con i vicini'}. Tra uno e l'altro il confine in mappa si scosta meno di 2 m dalla linea retta.`)];
  if (mia) {
    const nome = h('input', { value: mia.nome, maxLength: 100 }), note = h('textarea', { value: mia.note, rows: 3, maxLength: 5000 });
    const gruppo = h('select', {}, h('option', { value: '' }, 'Nessun gruppo'), gruppiOrdinati().map(([id, g]) => h('option', { value: id }, `${g.nome} (${g.colore})`)));
    gruppo.value = mia.gruppo ?? '';
    leggiCampi = d => ({ nome: nome.value.trim(), note: note.value, gruppo: Object.hasOwn(d.gruppi, gruppo.value) ? gruppo.value : null, mod: Date.now() });
    const stretta = spiegaStretta(i, C.GPS_MINIMO + utente.opz.margine);
    corpo.push(stretta && nota(stretta), sezione('Nome, gruppo e note', campo('Nome', nome), campo('Gruppo', gruppo), campo('Note', note), azioni(
      bottone('Salva', async () => { if (await salva(d => { d.mie[rif] = leggiCampi(d); })) schedaParticella(i); }, 'primo'),
      bottone('Gestisci i gruppi', async () => { if (await salva(d => { d.mie[rif] = leggiCampi(d); })) pannelloGruppi(); }),
      bottone('Togli dalle mie', async () => {
        if (confirm('Togliere questa particella dalle tue? Nome e note verranno eliminati.') && await salva(d => { delete d.mie[rif]; })) schedaParticella(i);
      }, 'pericolo'))));
  } else corpo.push(azioni(bottone('Segna come mia', async () => {
    if (await salva(d => { d.mie[rif] = { nome: '', note: '', gruppo: null, mod: Date.now() }; })) schedaParticella(i);
  })));
  corpo.push(sezione('Vertici e cippi', nota('Avvicina la mappa e tocca un pallino bianco, oppure:'), azioni(bottone('Vertice più vicino a me', () => {
    if (!pos || Date.now() - pos.quando > VECCHIA) return alert('Prima attiva "Dove sono" e attendi la posizione.');
    schedaVertice(C.verticePiuVicino(ar, [i], pos.lat, pos.lon), i);
  })), h('h3', {}, 'Cippi registrati a catasto'), ...cippiDi(i).filter(Boolean)));
  if (mia) for (const u of C.unibili(ar, mieIndici, i)) {
    const k = [rif, C.riferimento(ar, u.i)].sort().join('|'), unite = !!utente.unite[k];
    corpo.push(sezione('Limite tra i comuni', nota(`Tra questa e la tua ${C.descrivi(ar, u.i)} la mappa lascia un vuoto largo fino a ${metri(u.metri)}. `
      + (unite ? 'Lo hai dichiarato tuo: non viene segnalato come confine.' : 'Ora viene segnalato come confine. Uniscile solo se sai che in mezzo non ci sono strade, torrenti o terreni di altri.')),
    azioni(bottone(unite ? 'Separale di nuovo' : 'Considerale unite', async () => {
      if (!unite && !confirm('Confermi che tra le due particelle non c\'è nulla di altri?')) return;
      if (await salva(d => { d.mie[rif] = leggiCampi(d); if (unite) delete d.unite[k]; else d.unite[k] = { mod: Date.now() }; })) schedaParticella(i);
    }))));
  }
  const vic = C.confinanti(ar, i);
  corpo.push(sezione('Confinanti', vic.length ? h('div', { className: 'numeri' }, vic.map(({ i: j }) => bottone(
    (ar.comune[j] !== ar.comune[i] ? `${ar.testa.comuni[ar.comune[j]].nome} ` : '') + (ar.foglio[j] !== ar.foglio[i] || ar.comune[j] !== ar.comune[i] ? `fg. ${ar.foglio[j]} n. ` : '')
    + ar.numeri[j] + (vista.mie.has(j) ? ' (mia)' : ''), () => schedaParticella(j, true)))) : nota('Nessuna: attorno ci sono strade, acque o il limite dei dati.')));
  apri('particella', C.descrivi(ar, i), corpo);
}

/** Punti fiduciali che stanno sulla particella o a meno di 3 m dal suo bordo, e il più vicino tra gli altri. */
function cippiDi(i) {
  if (!vista.cippi.length) return [nota('Non inclusi in questa versione: non so dire se qui ce ne sono.')];
  const lati = C.latiDi(ar, i), [s, o, n, e] = C.riquadroDi(ar, i), centro = { lat: (s + n) / 2, lon: (o + e) / 2 };
  const con = vista.cippi.map(c => ({ c, d: C.piuVicino(lati, c.lat, c.lon).metri, dentro: C.dentro(ar, i, c.lat, c.lon) }));
  const qui = con.filter(x => x.dentro || x.d <= 3), voce = (c, extra) => h('li', {}, bottone([c.testo, h('small', {}, `${NOME_CIPPO[c.tipo]}${extra}`)], () => { schedaCippo(c); mostra(c); }));
  const altri = con.filter(x => !qui.includes(x) && x.c.tipo !== 'altro').sort((a, b) => a.d - b.d)[0];
  return [qui.length ? h('ul', {}, qui.map(x => voce(x.c, ''))) : nota('Nessuno per questa particella. Un cippo può esserci lo stesso: il catasto pubblico ne registra pochissimi.'),
    altri && altri.d < 2000 && h('ul', {}, voce(altri.c, `, il più vicino: a ${metri(altri.d)} dal bordo, verso ${C.direzione(centro, altri.c).verso}`))];
}
const NOME_CIPPO = { termine: 'Termine di confine', segno: 'Segno fisso', altro: 'Punto di riferimento' };

function schedaCippo(c) {
  apri('cippo', NOME_CIPPO[c.tipo], p(c.testo, 'forte'), nota(`Punto fiduciale ${c.numero}, ${c.comune}, foglio ${c.foglio}, particella ${c.particella}.`),
    c.fuori === null && p('La particella indicata non è più nella mappa: non ho potuto controllare questa posizione.', 'errore'),
    p(c.tipo === 'termine' ? 'Posizione ricavata dalla tabella ufficiale: attesa entro circa 3 m dal vertice in mappa, più l\'errore del GPS.'
      : 'Posizione ricavata dalla tabella ufficiale, convertita con un errore di alcuni metri.'),
    nota('Può essere stato rimosso o coperto. Il disegno del punto si scarica dal sito dell\'Agenzia delle Entrate, servizio "schede monografiche dei punti fiduciali".'),
    azioni(bottone('Portami qui', () => vaiA(c, 'il segno', c.fuori === null ? 15 : c.tipo === 'termine' ? 3 : 8), 'primo')));
}

function schedaVertice(v, i) {
  apri('vertice', 'Vertice del confine', p('Un segno sul terreno, se c\'è, può essere spostato di alcuni metri rispetto alla mappa.'),
    azioni(bottone('Portami qui', () => vaiA(v, 'il vertice', utente.opz.margine), 'primo'), bottone('Trovalo con il metro', () => pannelloMetro(v, i))),
    nota('"Portami qui" usa il GPS e sbaglia di alcuni metri. Il metro è più preciso, ma servono due segni già ritrovati.'));
  scelto.setLatLng([v.lat, v.lon]).addTo(mappa);
}

// ---------- Metro ----------
function fineMetro() { metro = null; $('pannello').classList.remove('basso'); scegliSegno = null; stratoMetro.clearLayers(); if (vista.vertici) { vista.vertici = false; strato.ridisegna(); } }

function pannelloMetro(v, i) {
  const [a, b] = C.verticiAccanto(ar, i, v);
  metro = { v, i, a: null, b: null, accanto: [a, b], pa: 0, pb: 0, vera: '' };
  vista.vertici = true;
  mappa.setView([v.lat, v.lon], Math.max(18, mappa.getZoom())); seguo = false;
  mostraMetro();
}

function mostraMetro() {
  const m = metro, corpo = [];
  scegliSegno = null;
  const scegli = (k, altro) => () => {
    $('pannello').replaceChildren(h('h2', {}, `Segno ${k.toUpperCase()}`), p('Tocca sulla mappa il vertice del segno che hai ritrovato sul terreno.'), azioni(bottone('Annulla', mostraMetro)));
    $('pannello').scrollTop = 0;
    scegliSegno = x => {
      if (C.distanza(x, m.v) < 0.3) return alert('È il vertice che stai cercando: scegline un altro.');
      if (m[altro] && C.distanza(x, m[altro]) < 0.3) return alert('Hai già scelto questo segno: scegline un altro.');
      m[k] = { lat: x.lat, lon: x.lon }; m['p' + k] = 0; m.vera = ''; mostraMetro(); // misure e pendenze erano del segno di prima
    };
  };
  corpo.push(p('Parti da due segni sicuri, A e B: cippi, spigoli o altri vertici che hai già ritrovato. V è il vertice da trovare.'),
    azioni(bottone(m.a ? 'Cambia A' : 'Scegli A sulla mappa', scegli('a', 'b'), m.a ? '' : 'primo'), bottone(m.b ? 'Cambia B' : 'Scegli B sulla mappa', scegli('b', 'a'), m.b ? '' : 'primo'),
      !(m.a && m.b) && bottone('Usa i due vertici accanto', () => { [m.a, m.b] = m.accanto; m.pa = m.pb = 0; m.vera = ''; mostraMetro(); })));
  if (m.a && m.b) {
    const r = C.misure(m.a, m.b, m.v), cm = x => x.toFixed(2).replace('.', ',') + ' m';
    const da = p('', 'misura'), db = p('', 'misura'), esito = h('p', { role: 'status' });
    const calcola = () => {
      da.textContent = `Da A a V: ${cm(C.sulPendio(r.da, m.pa))}`; db.textContent = `Da B a V: ${cm(C.sulPendio(r.db, m.pb))}`;
      const vera = parseFloat(String(m.vera).replace(',', '.')), d = Math.abs(vera - r.base);
      esito.className = vera > 0 && d > Math.max(1, r.base * 0.02) ? 'errore' : '';
      esito.textContent = !(vera > 0) ? '' : esito.className ? `Differenza di ${cm(d)}: troppa. Controlla che A e B siano i segni giusti, che la misura sia in piano, oppure la mappa qui è imprecisa.`
        : `Differenza di ${cm(d)}: A e B sono coerenti con la mappa.`;
    };
    const gradi = k => h('input', { type: 'number', inputMode: 'decimal', min: 0, max: 60, value: m[k], oninput(e) { const g = e.target.valueAsNumber; m[k] = g >= 0 && g <= 60 ? g : 0; calcola(); } });
    corpo.push(h('h3', {}, '1. Controlla i due segni'), p(`In mappa, da A a B: ${cm(r.base)} in piano.`),
      campo('Distanza misurata tra A e B, in piano (m)', h('input', { inputMode: 'decimal', value: m.vera, autocomplete: 'off', oninput(e) { m.vera = e.target.value; calcola(); } })), esito,
      h('h3', {}, '2. Incrocia due nastri'), da, db, p(`V è dove i due nastri si incontrano, a ${r.lato} guardando da A verso B.`),
      Math.max(r.da, r.db) > 50 && p('I segni sono lontani da V: con un nastro così lungo l\'errore cresce. Usane di più vicini, se ne ritrovi.', 'errore'),
      !r.incrocioBuono && p('I due nastri si incrociano quasi in linea: il punto sarebbe impreciso. Scegli altri segni o usa il metodo 3.', 'errore'),
      nota('Se misuri lungo il pendio, scrivi la pendenza: il nastro segna più della distanza in piano. L\'app Misura del telefono la dà in gradi.'),
      h('div', { className: 'riga' }, campo('Pendenza A-V (gradi)', gradi('pa')), campo('Pendenza B-V (gradi)', gradi('pb'))),
      h('h3', {}, '3. Oppure con l\'angolo retto'), p(r.lungo >= 0 ? `Da A cammina ${cm(r.lungo)} verso B${r.lungo > r.base ? ', oltre B sulla stessa linea' : ''}.` : `Da A allontanati da B di ${cm(-r.lungo)}, sulla stessa linea.`),
      p(`Poi ${cm(r.scarto)} a ${r.lato}, ad angolo retto. Tutto in piano.`),
      nota('I centimetri servono a misurare bene, ma la mappa catastale può essere imprecisa anche di metri. Cerca il segno attorno al punto trovato.'));
    calcola();
  }
  const x = bottone('×', chiudi, 'chiudi');
  if (aperto !== 'metro') { aperto = 'metro'; for (const b of Object.values(BOTTONI)) $(b).setAttribute('aria-pressed', 'false'); }
  x.setAttribute('aria-label', 'Chiudi');
  $('pannello').replaceChildren(x, h('h2', {}, 'Trova il vertice con il metro'), ...corpo.flat().filter(Boolean));
  $('pannello').hidden = false; $('pannello').classList.add('basso'); suggerisci(); aggiornaStato(); disegnaMetro(); strato.ridisegna();
}

function disegnaMetro() {
  stratoMetro.clearLayers();
  const { a, b, v } = metro, q = x => [x.lat, x.lon];
  for (const [x, y] of [[a, v], [b, v], [a, b]]) if (x && y) L.polyline([q(x), q(y)], { color: '#4a148c', weight: 3, interactive: false }).addTo(stratoMetro);
  for (const [n, x] of [['A', a], ['B', b], ['V', v]]) if (x) L.circleMarker(q(x), { radius: 9, color: '#4a148c', weight: 4, fillColor: '#fff', fillOpacity: 1, interactive: false })
    .bindTooltip(n, { permanent: true, direction: 'top', className: 'lettera' }).addTo(stratoMetro);
  if (a && b) { const l = [a, b, v]; mappa.fitBounds([[Math.min(...l.map(x => x.lat)), Math.min(...l.map(x => x.lon))], [Math.max(...l.map(x => x.lat)), Math.max(...l.map(x => x.lon))]],
    { maxZoom: 20, ...margini() }); }
}

const gruppiOrdinati = () => Object.entries(utente.gruppi).sort((a, b) => a[1].nome.localeCompare(b[1].nome, 'it', { numeric: true }));
function pallino(colore) { const e = h('span', { className: 'pallino' }); e.style.background = colore; return e; }
const nomeParticella = (rif, x) => { const i = C.perRiferimento(ar, rif); return [x.nome || (i < 0 ? rif : C.descrivi(ar, i)), x.nome && i >= 0 && h('small', {}, C.descrivi(ar, i))]; };

function pannelloGruppi() {
  apri('gruppi', 'Gruppi', p('Ogni gruppo ha un nome e un colore, usato anche sulla mappa.'), azioni(bottone('Nuovo gruppo', () => schedaGruppo(null), 'primo'), bottone('Le mie particelle', () => $('b-mie').click())),
    h('ul', {}, gruppiOrdinati().map(([id, g]) => { const n = Object.values(utente.mie).filter(x => x.gruppo === id).length;
      return h('li', {}, bottone([pallino(D.COLORI[g.colore]), g.nome, h('small', {}, n === 1 ? '1 particella' : `${n} particelle`)], () => schedaGruppo(id))); })));
}

function schedaGruppo(id) {
  const usati = Object.values(utente.gruppi).map(g => g.colore), g = utente.gruppi[id] ?? { nome: '', colore: Object.keys(D.COLORI).slice(1).find(c => !usati.includes(c)) ?? 'arancio' };
  const nome = h('input', { value: g.nome, maxLength: 60 });
  const colori = h('div', { className: 'colori', role: 'radiogroup', ariaLabel: 'Colore' }, Object.entries(D.COLORI).map(([k, c]) => h('label', {}, h('input', { type: 'radio', name: 'colore', value: k, checked: k === g.colore }), pallino(c), k)));
  const scelte = Object.entries(utente.mie).map(([rif, x]) => {
    const altro = x.gruppo && x.gruppo !== id ? utente.gruppi[x.gruppo]?.nome : null;
    return [rif, !!id && x.gruppo === id, h('label', { className: 'spunta' }, h('input', { type: 'checkbox', checked: !!id && x.gruppo === id }), h('span', {}, nomeParticella(rif, x), altro && h('small', {}, ` Ora in "${altro}"`)))];
  });
  apri('gruppo', id ? g.nome : 'Nuovo gruppo', campo('Nome', nome), h('h3', {}, 'Colore'), colori, h('h3', {}, 'Particelle del gruppo'),
    scelte.length ? scelte.map(x => x[2]) : nota('Non hai ancora segnato particelle.'), azioni(bottone('Salva', async () => {
      if (!nome.value.trim()) return alert('Scrivi un nome per il gruppo.');
      const k = id ?? `g${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ora = Date.now();
      if (await salva(d => {
        d.gruppi[k] = { nome: nome.value.trim(), colore: colori.querySelector(':checked').value, mod: ora };
        for (const [rif, prima, el] of scelte) { // solo le spunte cambiate, per non toccare il resto
          const si = el.querySelector('input').checked;
          if (si !== prima && d.mie[rif]) { d.mie[rif].gruppo = si ? k : null; d.mie[rif].mod = ora; }
        }
      })) pannelloGruppi();
    }, 'primo'), id && bottone('Elimina gruppo', async () => {
      if (confirm('Eliminare il gruppo? Le particelle restano tra le tue, senza gruppo.') && await salva(d => {
        delete d.gruppi[id];
        for (const x of Object.values(d.mie)) if (x.gruppo === id) { x.gruppo = null; x.mod = Date.now(); }
      })) pannelloGruppi();
    }, 'pericolo')));
}

$('b-mie').onclick = alterna('mie', () => {
  const voce = ([rif, x]) => {
    const i = C.perRiferimento(ar, rif);
    if (i < 0) return h('li', {}, p(`${x.nome || rif}: non è più nella mappa catastale (${rif})`), x.note && nota(x.note),
      azioni(bottone('Elimina', async () => { if (confirm('Eliminare nome e note?') && await salva(d => { delete d.mie[rif]; })) { chiudi(); $('b-mie').click(); } }, 'pericolo')));
    return h('li', {}, bottone([pallino(coloreDi(x)), ...nomeParticella(rif, x)], () => schedaParticella(i, true)));
  };
  const tutte = Object.entries(utente.mie), conGruppi = gruppiOrdinati().length > 0;
  const voci = [...gruppiOrdinati(), [null, { nome: 'Senza gruppo' }]].flatMap(([id, g]) => {
    const sue = tutte.filter(([, x]) => x.gruppo === id);
    return sue.length ? [conGruppi && h('h3', {}, g.nome), h('ul', {}, sue.map(voce))] : [];
  });
  apri('mie', 'Le mie particelle', tutte.length ? azioni(bottone('Gruppi e colori', pannelloGruppi)) : '', ...voci, !tutte.length && p('Nessuna. Cerca una particella o toccala sulla mappa, poi scegli "Segna come mia".'), nota(AVVERTENZA));
});

$('b-punti').onclick = alterna('punti', () => {
  const voci = Object.entries(utente.punti).sort((a, b) => b[1].quando - a[1].quando).map(([id, x]) => h('li', {}, bottone(
    [x.nome || D.TIPI_PUNTO[x.tipo], h('small', {}, `${D.TIPI_PUNTO[x.tipo]}, ${new Date(x.quando).toLocaleDateString('it-IT')}`)], () => { schedaPunto(id); mostra(x); })));
  apri('punti', 'Punti: cippi e alberi', azioni(bottone('Aggiungi dove sono', puntoDaGps, 'primo'), bottone('Aggiungi al centro della mappa', () => {
    const c = mappa.getCenter(); nuovoPunto({ lat: c.lat, lon: c.lng, precisione: null });
  })), voci.length ? h('ul', {}, voci) : p('Nessun punto salvato.'));
});

function puntoDaGps() {
  if (guardia === null) avviaGps();
  const r = raccolta = { inizio: Date.now(), letture: [] };
  const t = h('p', { role: 'status' }), usa = bottone('Usa le letture fatte finora', () => fine(), 'primo');
  const fine = () => {
    if (raccolta !== r) return;
    const m = C.media(r.letture);
    if (!m) return;
    raccolta = null; clearInterval(orologio); nuovoPunto(m);
  };
  const passo = () => {
    if (raccolta !== r) return clearInterval(orologio);
    const resta = r.inizio + DURATA_MEDIA - Date.now();
    usa.disabled = !r.letture.length;
    t.textContent = resta > 0 ? `Resto in ascolto ancora ${eta(resta)}. Letture: ${r.letture.length}.` : erroreGps || 'Nessuna lettura ancora: attendo la prima.';
    if (resta <= 0) fine();
  };
  const orologio = setInterval(passo, 500);
  apri('media', 'Resta fermo sul punto', p('Faccio la media di più letture GPS.'), t, azioni(usa, bottone('Annulla', chiudi)));
  passo();
}

function modulo(x) {
  const tipo = h('select', {}, Object.entries(D.TIPI_PUNTO).map(([v, n]) => h('option', { value: v }, n)));
  tipo.value = x.tipo || 'cippo';
  const nome = h('input', { value: x.nome || '', maxLength: 100 }), note = h('textarea', { value: x.note || '', rows: 3, maxLength: 5000 });
  return { campi: [campo('Tipo', tipo), campo('Nome', nome), campo('Nota', note)], leggi: () => ({ tipo: tipo.value, nome: nome.value.trim(), note: note.value, mod: Date.now() }) };
}
const comeRilevato = x => nota(x.precisione === null ? 'Posizione presa dalla mappa, non dal GPS.'
  : `Posizione GPS, precisione dichiarata ${Math.round(x.precisione)} m${x.usate ? `, media di ${x.usate} letture` : ''}. L'errore reale sotto gli alberi può essere maggiore.`);

function nuovoPunto(m) {
  const f = modulo({ tipo: 'cippo' }), id = `p${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  apri('nuovo', 'Nuovo punto', comeRilevato(m), f.campi, azioni(bottone('Salva', async () => {
    if (await salva(d => { d.punti[id] = { lat: m.lat, lon: m.lon, precisione: m.precisione, foto: [], quando: Date.now(), ...f.leggi() }; })) schedaPunto(id);
  }, 'primo'), bottone('Annulla', chiudi)));
}

function schedaPunto(id, bozza = null) {
  const x = utente.punti[id];
  if (!x) return chiudi();
  const f = modulo({ ...x, ...bozza });
  apri('punto', x.nome || D.TIPI_PUNTO[x.tipo], comeRilevato(x), azioni(bottone('Portami qui', () => vaiA(x, x.nome || D.TIPI_PUNTO[x.tipo].toLowerCase(), x.precisione ?? utente.opz.margine), 'primo')),
    h('h3', {}, 'Foto'), sezioneFoto(id, f.leggi),
    f.campi, azioni(bottone('Salva modifiche', async () => { if (await salva(d => { if (d.punti[id]) Object.assign(d.punti[id], f.leggi()); })) schedaPunto(id); }),
      bottone('Elimina', async () => { if (confirm('Eliminare questo punto?') && await salva(d => { delete d.punti[id]; })) chiudi(); }, 'pericolo')));
}

// ---------- Foto ----------
let indirizziFoto = [];
function liberaFoto() { for (const u of indirizziFoto) URL.revokeObjectURL(u); indirizziFoto = []; }

/** `leggiModulo` dà i campi scritti nella scheda del punto, da non perdere quando la scheda si ridisegna. */
function sezioneFoto(id, leggiModulo) {
  const togliFoto = async (sha, bozza) => {
    if (!confirm('Eliminare questa foto?') || !await salva(d => { const x = d.punti[id]; if (x) { x.foto = x.foto.filter(k => k !== sha); x.mod = Date.now(); } })) return;
    schedaPunto(id, bozza); controllaFoto();
  };
  const box = h('div', { className: 'foto' }), stato = h('p', { className: 'nota', role: 'status' });
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
    const f = file.files[0]; file.value = '';
    if (!f) return;
    stato.textContent = 'Salvo la foto';
    try {
      const sha = await D.salvaFoto(await riduci(f));
      if (await salva(d => { const x = d.punti[id]; if (!x) throw Error('il punto non esiste più'); if (!x.foto.includes(sha)) x.foto.push(sha); if (box.isConnected) Object.assign(x, leggiModulo()); x.mod = Date.now(); }) && box.isConnected) schedaPunto(id);
    } catch (e) { stato.textContent = `Foto non salvata: ${e?.message || e}`; }
  } });
  (async () => {
    for (const sha of utente.punti[id].foto) {
      const b = await D.leggiFoto(sha);
      if (!box.isConnected) return;
      if (!b) {
        box.append(h('div', {}, p('Foto danneggiata: per recuperarla importa una copia di sicurezza che la contiene.', 'errore'),
          bottone('Rinuncia a questa foto', () => togliFoto(sha, leggiModulo()), 'pericolo')));
        continue;
      }
      const u = URL.createObjectURL(new Blob([b], { type: 'image/jpeg' })); indirizziFoto.push(u);
      const t = bottone([h('img', { src: u, alt: 'Foto del punto' })], () => {
        const bozza = leggiModulo();
        const grande = URL.createObjectURL(new Blob([b], { type: 'image/jpeg' }));
        apri('foto', utente.punti[id]?.nome || 'Foto', h('img', { src: grande, className: 'foto-intera', alt: 'Foto del punto' }), azioni(bottone('Torna al punto', () => schedaPunto(id, bozza), 'primo'),
          bottone('Elimina foto', () => togliFoto(sha, bozza), 'pericolo')));
        indirizziFoto.push(grande);
      });
      box.append(t);
    }
  })();
  return h('div', {}, box, azioni(bottone('Aggiungi foto', () => file.click())), file, stato);
}

/** Riduce la foto a 1600 pixel. Il file nuovo non contiene i dati nascosti dell'originale. */
async function riduci(file) {
  const u = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = u;
    await img.decode().catch(() => { throw Error('formato non leggibile'); });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), c = h('canvas', { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.82));
    if (!b) throw Error('memoria insufficiente');
    return new Uint8Array(await b.arrayBuffer());
  } finally { URL.revokeObjectURL(u); }
}

// ---------- Copie di sicurezza ----------
const haDati = () => Object.keys(utente.mie).length + Object.keys(utente.punti).length + Object.keys(utente.vertici).length > 0;
const impronte = new WeakMap(); // l'impronta si calcola una volta per ogni versione dei dati
function segnoAttuale() { if (!impronte.has(utente)) impronte.set(utente, D.segno(utente)); return impronte.get(utente); }
function daCopiare() { return haDati() && esterna?.segno !== segnoAttuale(); }
const conta = d => `${Object.keys(d.mie).length} particelle, ${Object.keys(d.punti).length} punti, ${Copia.fotoDi(d).length} foto` + (Object.keys(d.vertici).length ? `, ${Object.keys(d.vertici).length} vertici controllati` : '');
const dataOra = t => new Date(t).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });

async function segnaEsterna(d, verificata) {
  esterna = { segno: D.segno(d), quando: Date.now(), verificata };
  await D.scriviVoce('esterna', esterna); aggiornaStato();
}

/** Controlla le foto e aggiorna il loro avviso, che resta finché il problema c'è. */
async function controllaFoto() {
  try {
    const perse = await D.curaFoto(utente);
    avvisi.foto = perse.length ? `Foto danneggiate: ${perse.length}. Importa una copia di sicurezza per recuperarle.` : '';
  } catch (e) { console.warn(e); }
  aggiornaStato();
}

/** Crea lo ZIP e lo rilegge per intero prima di consegnarlo. */
async function preparaCopia() {
  const d = structuredClone(utente), { zip, mancanti } = await Copia.creaCopia(d, await D.tutteLeFoto(d)), v = await Copia.verificaCopia(zip);
  if (JSON.stringify(v.dati) !== JSON.stringify(D.valida(d)) || v.danni.length !== mancanti.length) throw Error('la copia riletta non coincide con i dati');
  return { d, zip, mancanti };
}
const nomeCopia = () => { const t = new Date(), n = x => String(x).padStart(2, '0'); return `confini-copia-${t.getFullYear()}-${n(t.getMonth() + 1)}-${n(t.getDate())}`; };

let attesaEsterna = null;
function programmaEsterna() { if (cartella) { clearTimeout(attesaEsterna); attesaEsterna = setTimeout(scriviInCartella, 1500); } }

/** Solo dove il browser lo permette (Edge e Chrome su PC): scrive la copia del giorno nella cartella scelta e la rilegge dal disco. */
async function scriviInCartella() {
  if (!cartella || !haDati()) return false;
  try {
    if (await cartella.queryPermission?.({ mode: 'readwrite' }) === 'prompt') { avvisi.cartella = 'La copia automatica nella cartella è in pausa: apri Copie di sicurezza e tocca "Riattiva".'; aggiornaStato(); return false; }
    const { d, zip, mancanti } = await preparaCopia();
    // Con foto perse il file va a parte: quello completo della giornata non si tocca.
    const f = await cartella.getFileHandle(nomeCopia() + (mancanti.length ? '-incompleta' : '') + '.zip', { create: true }), w = await f.createWritable();
    await w.write(zip); await w.close();
    const letto = new Uint8Array(await (await f.getFile()).arrayBuffer());
    if (await Copia.impronta(letto) !== await Copia.impronta(zip)) throw Error('il file riletto dal disco è diverso');
    if (mancanti.length) { avvisi.cartella = 'Copia nella cartella incompleta: mancano le foto danneggiate. Il file completo precedente non è stato toccato.'; aggiornaStato(); return false; }
    avvisi.cartella = ''; await segnaEsterna(d, true);
    return true;
  } catch (e) { avvisi.cartella = `Copia nella cartella non riuscita: ${e?.message || e}`; aggiornaStato(); return false; }
}

async function pannelloCopie() {
  const pronta = h('div', { role: 'status' }), elenco = h('ul', {}), copie = await D.copie().catch(() => []);
  const file = h('input', { type: 'file', accept: '.zip,.json,application/zip,application/json', hidden: true, onchange: () => { const f = file.files[0]; file.value = ''; if (f) controllaFile(f); } });
  for (const c of copie) elenco.append(h('li', {}, bottone(dataOra(c.quando), async () => {
    const d = await D.leggiCopia(c.url);
    if (!d) return alert('Questa copia è danneggiata: scegline un\'altra.');
    if (confirm(`Copia del ${dataOra(c.quando)}, integra: ${conta(d)}. Ora hai ${conta(utente)}. Tornare a questa copia? Lo stato attuale resta nell'elenco.`)
      && await salva(x => { for (const k of D.VOCI) x[k] = d[k]; })) pannelloCopie();
  })));
  const prepara = bottone('Prepara la copia', async () => {
    pronta.replaceChildren(p('Preparo e controllo la copia'));
    try {
      const { d, zip, mancanti } = await preparaCopia(), f = new File([zip], `${nomeCopia()}.zip`, { type: 'application/zip' });
      pronta.replaceChildren(p(`Copia pronta e verificata: ${conta(d)}, ${(zip.length / 1e6).toFixed(1).replace('.', ',')} MB.`, 'forte'));
      if (mancanti.length) pronta.append(p(`${mancanti.length} foto danneggiate non sono nella copia.`, 'errore'));
      pronta.append(azioni(bottone('Salva il file', async () => {
        if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [f] })) {
          try { await navigator.share({ files: [f] }); } catch (e) { if (e.name !== 'AbortError') alert(`Non salvata: ${e.message}`); return; }
        } else { const u = URL.createObjectURL(f); h('a', { href: u, download: f.name }).click(); setTimeout(() => URL.revokeObjectURL(u), 60e3); }
        if (!mancanti.length) await segnaEsterna(d, false);
        pronta.replaceChildren(p('Ora controlla il file salvato: tocca "Verifica o importa" e sceglilo.', 'forte'));
      }, 'primo')), nota('Su iPhone scegli "Salva su File" e poi "iPhone": così resta sul telefono.'));
    } catch (e) { pronta.replaceChildren(p(`Copia non creata: ${e?.message || e}`, 'errore')); }
  }, 'primo');
  apri('copie', 'Copie di sicurezza',
    p(!haDati() ? 'Non c\'è ancora nulla da salvare.' : daCopiare() ? 'Ci sono modifiche salvate solo dentro l\'app.' : `Copia esterna aggiornata (${dataOra(esterna.quando)})${esterna.verificata ? ', file riletto e integro.' : ', file non ancora verificato.'}`, daCopiare() ? 'errore' : 'forte'),
    h('h3', {}, 'Fuori dall\'app'), nota('Protegge anche se perdi il telefono o elimini l\'app, ma solo se poi copi il file anche altrove.'),
    azioni(prepara, bottone('Verifica o importa', () => file.click())), pronta, file,
    'showDirectoryPicker' in window ? h('div', {}, nota(cartella ? `Copia automatica nella cartella "${cartella.name}": un file al giorno, aggiornato a ogni modifica.` : 'Su questo dispositivo la copia può essere automatica: scegli una cartella una volta sola.'),
      azioni(bottone(cartella ? 'Riattiva o aggiorna ora' : 'Scegli la cartella', async () => {
        try {
          if (!cartella) { cartella = await showDirectoryPicker({ mode: 'readwrite', id: 'confini' }); await D.scriviVoce('cartella', cartella); } else await cartella.requestPermission?.({ mode: 'readwrite' });
          if (!haDati() || await scriviInCartella()) pannelloCopie();
        } catch (e) { if (e.name !== 'AbortError') alert(e.message); }
      }), cartella && bottone('Smetti', async () => { cartella = null; await D.scriviVoce('cartella', null); avvisi.cartella = ''; pannelloCopie(); })))
      : nota('Questo telefono non permette alle app web di salvare file da sole: per la copia esterna serve il tuo tocco. L\'app te lo ricorda con un pallino giallo su "Altro".'),
    h('h3', {}, 'Dentro l\'app, automatiche'), nota('Una a ogni modifica, controllata subito. Restano le ultime 20 e una al giorno per 30 giorni. Tocca una data per tornare a quel momento.'),
    copie.length ? elenco : nota('Nessuna ancora.'));
}

async function controllaFile(file) {
  let v;
  try { v = await Copia.verificaCopia(new Uint8Array(await file.arrayBuffer())); } catch (e) { return alert(`${e.message}. I tuoi dati non sono stati toccati.`); }
  // Le foto perse si rimettono subito: l'impronta garantisce che siano proprio quelle.
  let rimesse = 0;
  try { for (const id of Copia.fotoDi(utente)) if (v.foto.has(id) && !await D.leggiFoto(id)) { await D.salvaFoto(v.foto.get(id)); rimesse++; } } catch (e) { return alert(`Foto non recuperate: ${e?.message || e}`); }
  if (rimesse) { await controllaFoto(); programmaEsterna(); alert(`Foto recuperate dalla copia: ${rimesse}.`); }
  const uguale = D.segno(v.dati) === segnoAttuale();
  if (v.integra && uguale && haDati()) { await segnaEsterna(utente, true); alert(`File integro e identico ai dati di adesso: ${conta(v.dati)}.`); return pannelloCopie(); }
  const stato = v.integra ? 'File integro.' : `File danneggiato in parte (${v.danni.slice(0, 5).join(', ')}). Si recupera quanto segue.`;
  if (!confirm(`${stato} Contiene ${conta(v.dati)}. Aggiungere ai tuoi dati ciò che manca? Se una voce esiste già, resta la più recente. Nulla viene cancellato.`)) return;
  try { for (const b of v.foto.values()) await D.salvaFoto(b); } catch (e) { return alert(`Foto non importate: ${e.message}. I tuoi dati non sono stati toccati.`); }
  let n = 0;
  if (await salva(d => { n = D.unisci(d, v.dati); }, true)) {
    await controllaFoto();
    alert(`Voci aggiunte o aggiornate: ${n}.`); pannelloCopie(); }
}

// ---------- Altro ----------
$('b-altro').onclick = alterna('altro', () => {
  const offline = h('p', { role: 'status' }, 'Controllo la copia offline');
  controllaOffline().then(ok => {
    offline.className = ok ? 'forte' : 'errore';
    offline.textContent = ok ? 'Pronta offline: puoi usarla senza rete.' : 'Non ancora pronta offline. Tieni l\'app aperta con internet.';
    if (!ok && navigator.serviceWorker?.controller) offline.after(azioni(bottone('Completa il download', ripara)));
  });
  const installata = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const num = (chiave, max) => h('input', { type: 'number', inputMode: 'numeric', min: 0, max, value: utente.opz[chiave], onchange(e) {
    const v = e.target.valueAsNumber;
    if (v >= 0 && v <= max) salva(d => { d.opz[chiave] = v; }); else e.target.value = utente.opz[chiave];
  } });
  const spunta = (t, checked, onchange) => h('label', { className: 'spunta' }, h('input', { type: 'checkbox', checked, onchange }), t);
  const c = ar.testa;
  const versione = rigaAggiornamenti();
  apri('altro', 'Altro', aggiornamento && versione, offline, azioni(bottone('Copie di sicurezza', pannelloCopie, daCopiare() ? 'primo' : '')),
    daCopiare() && nota('Da fare: ci sono modifiche da salvare anche fuori dall\'app.'),
    !aggiornamento && versione,
    !installata && nota('iPhone: in Safari tocca Condividi, poi "Aggiungi alla schermata Home". La prima volta apri l\'icona con internet: i dati salvati in Safari possono non passare all\'icona.'),
    h('h3', {}, 'Avviso vicino al confine'),
    h('div', { className: 'riga' }, campo('Fascia (m)', num('fascia', 200)), campo('Errore della mappa (m)', num('margine', 100))),
    nota('Valori prudenti, non misurati sul posto. All\'errore della mappa si aggiunge quello del GPS, contato almeno 5 m.'), nota(AVVERTENZA),
    h('h3', {}, 'Schermo e mappa'),
    spunta('Testi e pulsanti grandi, contrasto forte', utente.opz.grande, e => salva(d => { d.opz.grande = e.target.checked; })),
    spunta('Schermo acceso con il GPS (consuma più batteria)', utente.opz.schermo, e => salva(d => { d.opz.schermo = e.target.checked; })),
    !('wakeLock' in navigator) && nota('Questo browser non permette di tenere acceso lo schermo.'),
    spunta('Foto satellitari (solo con internet)', utente.opz.satellite, e => salva(d => { d.opz.satellite = e.target.checked; })),
    nota('Con le foto attive, Esri riceve la zona che stai guardando. Senza internet compare la mappa chiara, con sentieri e torrenti.'),
    guardia !== null && azioni(bottone('Spegni il GPS', () => { spegniGps(); chiudi(); })),
    h('h3', {}, 'Elimina'),
    azioni(bottone('Elimina i miei dati', async () => {
      if (!confirm('Eliminare particelle segnate, note, punti, foto, impostazioni e tutte le copie dentro l\'app? Non si può annullare. I file che hai salvato fuori dall\'app restano.')) return;
      try { clearTimeout(attesaEsterna); await D.elimina(); cartella = null; esterna = null; avvisi.interna = avvisi.cartella = avvisi.foto = ''; canale?.postMessage(1); applica(D.vuoto()); meta = null; traguardo.remove(); chiudi(); } catch (e) { alert(`Non eliminati: ${e.message}`); }
    }, 'pericolo'), bottone('Elimina tutto', eliminaTutto, 'pericolo')),
    nota('"Elimina tutto" toglie anche le mappe: per usare di nuovo l\'app servirà internet.'),
    h('h3', {}, 'Dati'),
    nota(`${c.comuni.map(x => `${x.nome}: ${x.particelle.toLocaleString('it-IT')} particelle`).join('. ')}. Confini: Agenzia delle Entrate, cartografia catastale, CC BY 4.0, dati del ${new Date(c.dati).toLocaleDateString('it-IT')}.`),
    vista.sfondo ? nota(`Sentieri, strade e torrenti: ${vista.sfondo.fonte}, dati del ${new Date(vista.sfondo.data).toLocaleDateString('it-IT')}.`) : nota('Sfondo con sentieri e strade non disponibile.'),
    vista.cippi.length ? nota(`${vista.fonteCippi}, dati del ${new Date(vista.dataCippi).toLocaleDateString('it-IT')}: ${vista.cippi.length} punti, di cui ${vista.cippi.filter(x => x.tipo === 'termine').length} termini di confine. ${vista.cippiEsclusi} esclusi perché lontani dalla particella indicata.`) : nota('Cippi a catasto non inclusi in questa versione.'),
    nota(`Versione ${self.ELENCO?.versione ?? 'sconosciuta'}. Posizione, particelle segnate e punti restano su questo dispositivo.`));
});

async function eliminaTutto() {
  if (!confirm('Eliminare i tuoi dati, le foto, le copie dentro l\'app e le mappe? Non si può annullare. I file che hai salvato fuori dall\'app restano.')) return;
  try {
    spegniGps(); clearTimeout(attesaEsterna);
    await D.elimina();
    // Prima il service worker: finché è registrato potrebbe riscrivere la copia.
    if (navigator.serviceWorker) for (const r of await navigator.serviceWorker.getRegistrations()) if (r.scope === new URL('./', location.href).href) await r.unregister();
    if (self.caches) for (const n of await caches.keys()) if (n.startsWith('confini-')) await caches.delete(n);
    mappa.off(); // non remove(): un'animazione in corso fallirebbe
    document.body.className = '';
    document.body.replaceChildren(h('section', { id: 'stato' }, p('Tutto eliminato da questo dispositivo.', 'forte'), p('Ora puoi chiudere l\'app e togliere l\'icona. Riaprendola con internet verrà scaricata di nuovo.')));
  } catch (e) { alert(`Eliminazione non completata: ${e.message}`); }
}

// ---------- Copia offline ----------
async function controllaOffline() {
  if (!self.caches || !navigator.serviceWorker?.controller || !self.ELENCO) return false;
  const n = 'confini-' + self.ELENCO.versione;
  if (!await caches.has(n)) return false;
  const c = await caches.open(n), base = new URL('./', location.href);
  for (const f of [...Object.keys(self.ELENCO.file), 'elenco.js']) if (!await c.match(new URL(f, base).href)) return false;
  return true;
}

function ripara() {
  const c = new MessageChannel();
  c.port1.onmessage = e => { if (e.data !== 'ok') alert(`Download non completato: ${e.data}`); chiudi(); $('b-altro').click(); };
  navigator.serviceWorker.controller.postMessage('ripara', [c.port2]);
}

/** Chiede al sito se c'è una versione nuova: da sola al massimo una volta al minuto. true se è pronta da attivare. */
let registrazione = null, ultimaRicerca = 0, mostraVersione = null; // mostraVersione: aggiorna la scheda Altro se è aperta
async function cercaAggiornamenti(subito = false) {
  if (!registrazione || (!subito && Date.now() - ultimaRicerca < 60e3)) return !!aggiornamento;
  ultimaRicerca = Date.now();
  await registrazione.update();
  const w = registrazione.installing;
  if (w) await new Promise(ok => { const f = () => { if (w.state !== 'installing') ok(); }; w.addEventListener('statechange', f); f(); });
  if (w?.state === 'redundant') throw Error('download non completato');
  return !!registrazione.waiting;
}

function rigaAggiornamenti() {
  const esito = h('div', { role: 'status' });
  const pronta = () => esito.replaceChildren(p('C\'è una versione nuova. I tuoi dati restano.', 'forte'), azioni(bottone('Aggiorna adesso', () => (registrazione.waiting ?? aggiornamento)?.postMessage('attiva'), 'primo')));
  const cerca = bottone('Cerca aggiornamenti', async () => {
    cerca.disabled = true; esito.replaceChildren(p('Cerco una versione nuova'));
    try { if (await cercaAggiornamenti(true)) pronta(); else esito.replaceChildren(p('Hai già l\'ultima versione.')); } catch (e) { console.warn(e); esito.replaceChildren(p('Non riesco a controllare: serve internet. Riprova.', 'errore')); }
    cerca.disabled = false;
  });
  mostraVersione = pronta;
  if (aggiornamento) pronta();
  return h('div', {}, esito, azioni(cerca));
}

/** Al primo avvio attende la copia locale, così i dati si scaricano una volta sola. */
async function preparaOffline() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  const avevo = !!sw.controller;
  let ricarico = false, controllata = avevo; // il primo controllo arriva con l'installazione: solo dai successivi si ricarica
  sw.addEventListener('controllerchange', () => { if (!controllata) controllata = true; else if (!ricarico) { ricarico = true; location.reload(); } });
  let reg;
  try { reg = await sw.register('sw.js', { updateViaCache: 'none' }); } catch (e) { console.warn('Copia offline non aggiornata:', e); return; }
  registrazione = reg; ultimaRicerca = Date.now();
  const pronta = w => { if (sw.controller) { aggiornamento = w; aggiornaStato(); mostraVersione?.(); } };
  if (reg.waiting) pronta(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    w.addEventListener('statechange', () => { if (w.state === 'installed') pronta(w); });
  });
  if (avevo) return;
  $('stato-testo').textContent = 'Primo avvio: scarico e salvo le mappe (circa 7 MB). Tieni aperta l\'app.';
  const w = reg.installing || reg.waiting || reg.active;
  await new Promise(ok => {
    if (sw.controller) return ok();
    sw.addEventListener('controllerchange', ok, { once: true });
    const guarda = () => { if (w.state === 'redundant') ok(); else if (w.state === 'activated') setTimeout(ok, 2000); };
    w?.addEventListener('statechange', guarda); if (w) guarda(); else ok();
  });
}

async function scarica(f) {
  const r = await fetch(f);
  if (!r.ok) throw Error(`${f}: risposta ${r.status}`);
  return C.decomprimi(await r.arrayBuffer());
}

try {
  await preparaOffline();
  $('stato-testo').textContent = 'Apro la mappa';
  ar = vista.ar = C.apriArchivio(await scarica('dati/confini.dat'));
  const r = ar.testa.riquadro.map(x => x / ar.scala);
  mappa.setMaxBounds([[r[0] - 0.05, r[1] - 0.05], [r[2] + 0.05, r[3] + 0.05]]);
  try { vista.sfondo = apriSfondo(await scarica('dati/sfondo.dat')); mappa.attributionControl.addAttribution('© OpenStreetMap'); } catch (e) { console.warn('Sfondo non disponibile:', e); }
  try {
    const c = JSON.parse(new TextDecoder().decode(await scarica('dati/cippi.dat'))), nomi = Object.fromEntries(ar.testa.comuni.map(x => [x.codice, x.nome]));
    vista.cippi = c.punti.map(([cod, foglio, numero, particella, testo, tipo, lat, lon, fuori]) => ({ comune: nomi[cod], foglio, numero, particella, testo, tipo, lat, lon, fuori }))
      .filter(x => x.fuori === null || x.fuori <= 8); // più lontano dalla sua particella: dato incoerente, meglio non mostrarlo
    vista.cippiEsclusi = c.punti.length - vista.cippi.length;
    vista.fonteCippi = c.fonte; vista.dataCippi = c.data;
  } catch (e) { console.warn('Cippi non disponibili:', e); }
  let d = D.vuoto();
  try {
    const x = await D.carica(); d = x.dati;
    esterna = await D.leggiVoce('esterna'); cartella = await D.leggiVoce('cartella') ?? null;
    if (x.ripristinati) alert(`L'archivio era danneggiato o mancante. Ho ripristinato la copia automatica del ${dataOra(x.ripristinati)}.`);
  } catch (e) { alert(`I tuoi dati non sono leggibili: ${e?.message || e}. Importa una copia di sicurezza da Altro.`); }
  applica(d);
  if (haDati()) {
    if (!(await D.copie().catch(() => [])).length) await copiaInterna();
    if (cartella && daCopiare()) programmaEsterna();
    controllaFoto();
  }
  if (mieIndici.length) {
    const q = mieIndici.map(i => C.riquadroDi(ar, i));
    mappa.fitBounds([[Math.min(...q.map(x => x[0])), Math.min(...q.map(x => x[1]))], [Math.max(...q.map(x => x[2])), Math.max(...q.map(x => x[3]))]], { maxZoom: 18, padding: [30, 130] });
  }
  suggerisci(); document.body.classList.add('pronta');
  // Il telefono può chiudere l'app in tasca: un giro lasciato a metà riprende dal vertice dov'era.
  const g = await D.leggiVoce('giro').catch(() => null), i = g && Date.now() - g.quando < 12 * 3600e3 ? C.perRiferimento(ar, g.rif) : -1;
  if (i >= 0) seguiConfine(i, g.v);
} catch (e) {
  console.error(e); document.body.classList.remove('stato-vuoto', 'stato-chiuso');
  $('stato-testo').replaceChildren(p('La mappa non si è aperta. Controlla internet e riprova.', 'errore'), nota(String(e?.message || e)), azioni(bottone('Riprova', () => location.reload(), 'primo')));
}
