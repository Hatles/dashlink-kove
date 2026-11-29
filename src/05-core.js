'use strict';
// ---- socle : réglages, actions du lot en cours, registre des fonctionnalités ----------------------------

const CFG = {
  /** Projection : « Mirror ON » après l'appairage, écoutes TCP dès que le Wi-Fi est rejoint.
   *  À false, le pilote reste en Bluetooth seul. */
  projection: true,
  /** Avec « Mirror ON », envoyer aussi l'état 21 (« DVR ») comme l'appli de référence. C'est un état annoncé par
   *  le téléphone (msg_source 2) : « DVR record status » dans les notes de KoveMirror, « CarLife / projection
   *  connection status » dans son portage iOS. Aucune source ne dit s'il est nécessaire. Le module ne l'éteint jamais. */
  dvr: true,
  /** Dalle : 600 × 1024 (800X), 1024 × 600 (450 Rally). */
  width: 600,
  height: 1024,
  /** Images par seconde demandées à DashLink, qui en dessine jusqu'à 10 nouvelles par seconde et répète la dernière.
   *  10 : validé sur une 800X (2026-11-29) ; 30 est la valeur de l'appli de référence, trois fois plus d'images
   *  à encoder et à envoyer pour le même affichage. */
  fps: 10,
  /** Bandeaux que l'écran dessine par-dessus l'image (800X : vitesse et rapport en haut, régime et essence en
   *  bas). DashLink les laisse noirs et dessine le guidage dans le reste (600 × 818). */
  insets: { top: 115, bottom: 91, left: 0, right: 0 },
  /** Débit vidéo en bit/s ; 0 : celui de DashLink, selon la taille (environ 2,4 Mbit/s en 600 × 1024). */
  bitrate: 0,
  wifiBeatMs: 200,       // battement du port 15457 (l'appli officielle est à 450 ms)
  videoBeatMs: 2000,     // battement dans le flux vidéo
  activateMs: 100,       // délai avant la séquence d'activation du port de contrôle
  acceptMs: 600000,      // attente de l'écran sur une écoute (maximum de DashLink)
  relistenMs: 1000,      // délai avant de rouvrir une écoute que l'écran n'a jamais rejointe
  kickMs: 2000,          // délai avant de relancer la projection en BLE après une coupure vidéo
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
/** @type {DashLinkAction[]} */ let out = [];

/** Fonctionnalités à venir (F4 à F9 de PLAN.md) : objets { onReady, onPaired, onJson, onTick, onRide, onTimer,
 *  onClosed, onStop }. Vide dans cette version : les appels each() ne font rien. */
/** @type {Feature[]} */ const FEATURES = [];
/**
 * @param {keyof Feature} hook
 * @param {any} [a]
 */
function each(hook, a) {
  for (let i = 0; i < FEATURES.length; i++) {
    const f = FEATURES[i][hook];
    if (f) /** @type {(a?: any) => void} */ (f)(a);
  }
}

/**
 * @param {string} text
 * @param {"info" | "warn" | "error"} [level]
 */
function log(text, level) { out.push(level ? { type: 'log', text: text, level: level } : { type: 'log', text: text }); }
function dbg(/** @type {string} */ text) { if (CFG.debug) log(text); }
/**
 * @param {string} id
 * @param {number} ms
 * @param {boolean} [repeat]
 */
function timer(id, ms, repeat) { out.push(repeat ? { type: 'timer', id: id, ms: ms, repeat: true } : { type: 'timer', id: id, ms: ms }); }
function cancelTimer(/** @type {string} */ id) { out.push({ type: 'timer', id: id, cancel: true }); }

let lastStatus = '';
/** État montré au motard ; ne renvoie rien si rien n'a changé. */
function setStatus(/** @type {boolean} */ connected, /** @type {string} */ text) {
  const key = (connected ? '1' : '0') + text;
  if (key === lastStatus) return;
  lastStatus = key;
  out.push({ type: 'status', connected: connected, text: text });
}
