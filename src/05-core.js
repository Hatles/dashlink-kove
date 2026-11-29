'use strict';
// ---- socle : réglages, actions du lot en cours, registre des fonctionnalités ----------------------------

const CFG = {
  /** Projection (paliers F11 et F12) : envoie « Mirror ON » et « DVR ON » après l'appairage. Éteint tant que
   *  le module n'écoute pas les ports TCP : l'écran chercherait à s'y connecter pour rien. */
  projection: false,
  /** Journal détaillé (chaque message JSON reçu). Éteint en roulant : un journal est un réveil de plus. */
  debug: false,
  mtu: 512,
  txGapMs: 150,          // écart entre deux écritures BLE
  txRetries: 3,          // réessais d'une écriture refusée
  txMax: 64,             // messages en attente au plus
  heartbeatMs: 5000,     // battement BLE
  pairFallbackMs: 3000,  // sans « send_pairresult » dans ce délai, on continue quand même
  backoffMs: [1000, 2000, 4000, 8000, 16000],
  language: 2,           // 2 : anglais (seule valeur connue)
};

/** Actions du lot en cours ; rendues par onEvent. */
let out = [];

/** Fonctionnalités (F4 à F12) : objets { onReady, onPaired, onJson, onTick, onRide, onTimer, onClosed, onStop }. */
const FEATURES = [];
function each(hook, a) {
  for (let i = 0; i < FEATURES.length; i++) {
    const f = FEATURES[i][hook];
    if (f) f(a);
  }
}

function log(text, level) { out.push(level ? { type: 'log', text: text, level: level } : { type: 'log', text: text }); }
function dbg(text) { if (CFG.debug) log(text); }
function timer(id, ms, repeat) { out.push(repeat ? { type: 'timer', id: id, ms: ms, repeat: true } : { type: 'timer', id: id, ms: ms }); }
function cancelTimer(id) { out.push({ type: 'timer', id: id, cancel: true }); }

let lastStatus = '';
/** État montré au motard ; ne renvoie rien si rien n'a changé. */
function setStatus(connected, text) {
  const key = (connected ? '1' : '0') + text;
  if (key === lastStatus) return;
  lastStatus = key;
  out.push({ type: 'status', connected: connected, text: text });
}
