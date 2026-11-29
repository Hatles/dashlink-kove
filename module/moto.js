/*
 * Pilote d'écran DashLink pour les Kove (écrans ThinkerRide), version 0.2.1.
 * Fichier généré par tools/build.mjs à partir de src/ : modifie les sources, pas ce fichier.
 */
'use strict';

// ======== src/00-bytes.js ========
// ---- octets : UTF-8 sans TextEncoder (absent du bac à sable), hexadécimal, comparaison ----------------

/** Chaîne JavaScript → UTF-8. Un demi-codet isolé devient U+FFFD, comme TextEncoder. */
function utf8Encode(/** @type {string} */ s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  const b = new Uint8Array(n);
  let k = 0;
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c < 0x80) { b[k++] = c; continue; }
    if (c < 0x800) { b[k++] = 0xc0 | (c >> 6); b[k++] = 0x80 | (c & 63); continue; }
    if (c >= 0xd800 && c < 0xe000) {
      const d = c < 0xdc00 && i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if ((d & 0xfc00) === 0xdc00) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++;
        b[k++] = 0xf0 | (c >> 18); b[k++] = 0x80 | ((c >> 12) & 63); b[k++] = 0x80 | ((c >> 6) & 63); b[k++] = 0x80 | (c & 63);
        continue;
      }
      c = 0xfffd;
    }
    b[k++] = 0xe0 | (c >> 12); b[k++] = 0x80 | ((c >> 6) & 63); b[k++] = 0x80 | (c & 63);
  }
  return b;
}

/**
 * UTF-8 → chaîne, de `start` à `end`. Toute séquence invalide ou tronquée donne U+FFFD, sans jamais lever.
 * @param {Uint8Array} b
 * @param {number} [start]
 * @param {number} [end]
 */
function utf8Decode(b, start, end) {
  let i = start === undefined ? 0 : start;
  const stop = end === undefined ? b.length : end;
  let s = '';
  /** @type {number[]} */ let run = [];
  const cont = (/** @type {number} */ j) => j < stop && (b[j] & 0xc0) === 0x80;
  while (i < stop) {
    const c = b[i];
    let cp = 0xfffd, len = 1;
    if (c < 0x80) cp = c;
    else if (c >= 0xc2 && c < 0xe0 && cont(i + 1)) { cp = ((c & 31) << 6) | (b[i + 1] & 63); len = 2; }
    else if (c >= 0xe0 && c < 0xf0 && cont(i + 1) && cont(i + 2)) {
      const v = ((c & 15) << 12) | ((b[i + 1] & 63) << 6) | (b[i + 2] & 63);
      if (v >= 0x800 && (v < 0xd800 || v > 0xdfff)) { cp = v; len = 3; }
    } else if (c >= 0xf0 && c < 0xf5 && cont(i + 1) && cont(i + 2) && cont(i + 3)) {
      const v = ((c & 7) << 18) | ((b[i + 1] & 63) << 12) | ((b[i + 2] & 63) << 6) | (b[i + 3] & 63);
      if (v >= 0x10000 && v <= 0x10ffff) { cp = v; len = 4; }
    }
    i += len;
    if (cp >= 0x10000) { cp -= 0x10000; run.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff)); }
    else run.push(cp);
    if (run.length >= 4096) { s += String.fromCharCode.apply(null, run); run = []; }
  }
  return run.length ? s + String.fromCharCode.apply(null, run) : s;
}

const HEX = '0123456789abcdef';
function hexOf(/** @type {ArrayLike<number>} */ b) {
  let s = '';
  for (let i = 0; i < b.length; i++) s += HEX[b[i] >> 4] + HEX[b[i] & 15];
  return s;
}

/** Vrai si `b` contient `pattern` à partir de `at`. */
function bytesAt(/** @type {ArrayLike<number>} */ b, /** @type {number} */ at, /** @type {ArrayLike<number>} */ pattern) {
  if (at < 0 || at + pattern.length > b.length) return false;
  for (let i = 0; i < pattern.length; i++) if (b[at + i] !== pattern[i]) return false;
  return true;
}

// ======== src/05-core.js ========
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

// ======== src/10-proto.js ========
// ---- protocole Kove / ThinkerRide : identifiants, messages JSON, cadres binaires ------------------------

const CH_BLE = 'ble';
/** Services GATT connus, par ordre de préférence. Tous déclarés dans manifest.json. */
const SERVICES = [
  '0000e0ff-3c17-d293-8e48-14fe2e4da212',
  '0000e0ff-3c17-d293-8e48-14fe2e4da213',
  '0000e0ff-3e17-d293-8e48-14fe2e4da212',
  '0000e0ff-4017-d293-8e48-14fe2e4da212',
];
const CHR_WRITE = '0000ffe1-0000-1000-8000-00805f9b34fb';
const CHR_NOTIFY = '0000ffe2-0000-1000-8000-00805f9b34fb';

/** Message JSON → octets UTF-8, sans cadre ni retour à la ligne (format BLE). L'ordre des clés est celui écrit. */
function jsonBytes(/** @type {object} */ o) { return utf8Encode(JSON.stringify(o)); }

const MSG = {
  pairInfo: () => ({ msg_id: 27, func: 'PAIR', act: 'get_pairinfo' }),
  version: () => ({ msg_id: 13 }),
  language: (/** @type {number} */ n) => ({ msg_id: 25, msg_type: 18, msg_source: 2, language: n }),
  clock: (/** @type {string} */ time, /** @type {number} */ tag) => ({ msg_id: 11, time: time, tag: tag }),
  heartbeat: () => ({ msg_id: 25, msg_type: 24, msg_source: 2, status: 1 }),
  mirror: (/** @type {boolean} */ on) => ({ msg_id: 25, msg_type: 23, msg_source: 2, status: on ? 1 : 0 }),
  dvr: (/** @type {boolean} */ on) => ({ msg_id: 25, msg_type: 21, msg_source: 2, status: on ? 1 : 0 }),
  tucGet: () => ({ msg_id: 27, func: 'TUC', act: 'GET' }),
  carInfo: () => ({ msg_id: 27, func: 'CAR_INFO', act: 'get_car_info' }),
  telemetry: (/** @type {number} */ item) => ({ msg_id: 10, item: item }),
  insideNavi: (/** @type {number} */ query) => ({ msg_id: 27, func: 'INSIDENAVI', query: query }),
};

const two = (/** @type {number} */ n) => (n < 10 ? '0' : '') + n;
/** Heure locale du téléphone au format attendu par l'écran : yyyy-MM-dd HH:mm:ss. */
function formatTime(/** @type {Date} */ d) {
  return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds());
}

/** Chaîne « UC=…_DA=…_FL=…_SV=…_TUC=…_CV=… » du rapport de version (msg_id 10, item 6). */
function parseVersion(/** @type {string} */ s) {
  const pick = (/** @type {string} */ k) => { const m = new RegExp('(?:^|_)' + k + '=([^_]*)').exec(s); return m ? m[1] : null; };
  return { uc: pick('UC'), da: pick('DA'), fl: pick('FL'), sv: pick('SV'), tuc: pick('TUC') };
}

// ---- Wi-Fi (palier 2) : cadres du port de contrôle 17818 et en-tête du port vidéo 15456 -------------------

/** Cadre JSON du port de contrôle : EE FD, longueur sur 4 octets gros-boutistes, JSON, FF. */
function framedJson(/** @type {object} */ o) {
  const p = jsonBytes(o), n = p.length, b = new Uint8Array(n + 7);
  b[0] = 0xee; b[1] = 0xfd; b[2] = n >>> 24; b[3] = (n >>> 16) & 255; b[4] = (n >>> 8) & 255; b[5] = n & 255;
  b.set(p, 6); b[n + 6] = 0xff;
  return b;
}

/** Paquet binaire « WifiMessageHead » : type, commande, longueur sur 4 octets gros-boutistes, charge. */
function binaryPacket(/** @type {number} */ type, /** @type {number} */ cmd, /** @type {Uint8Array | null} */ payload) {
  const n = payload ? payload.length : 0, b = new Uint8Array(6 + n);
  b[0] = type; b[1] = cmd; b[2] = n >>> 24; b[3] = (n >>> 16) & 255; b[4] = (n >>> 8) & 255; b[5] = n & 255;
  if (payload) b.set(payload, 6);
  return b;
}

/** Battement : 02 01 00 00 00 00 (ports 17818 en écho, 15456 et 15457). Ne pas modifier : partagé. */
const HEARTBEAT = binaryPacket(2, 1, null);

/** Les 5 paquets d'activation envoyés sur 17818 après la première réponse de l'écran. */
function activationPackets() {
  const mail = new Uint8Array(256);
  mail.set(utf8Encode('yahoo@yahoo.com'), 0);
  return [binaryPacket(1, 0x01, null), binaryPacket(1, 0x17, new Uint8Array([0, 0, 0, 2])), binaryPacket(1, 0x12, mail), binaryPacket(1, 0x0e, null), binaryPacket(1, 0x11, null)];
}

/** En-tête de 69 octets du port vidéo : « android », des zéros jusqu'à 65, puis largeur et hauteur sur 2 octets. */
function videoHeader(/** @type {number} */ width, /** @type {number} */ height) {
  const b = new Uint8Array(69);
  b.set(utf8Encode('android'), 0);
  b[65] = (width >> 8) & 255; b[66] = width & 255; b[67] = (height >> 8) & 255; b[68] = height & 255;
  return b;
}

// ======== src/20-stream.js ========
// ---- réassemblage des messages JSON reçus en BLE ---------------------------------------------------------
//
// L'écran envoie des objets JSON bruts, sans cadre. À MTU 512 un message tient dans une notification ; à MTU 23
// il arrive en morceaux de 20 octets, parfois deux messages collés. On suit les accolades octet par octet (en
// UTF-8 les octets { } " \ ne sont jamais des morceaux d'un autre caractère), sans jamais relire le tampon.

class JsonAssembler {
  constructor(/** @type {number} */ max) {
    this.buf = new Uint8Array(max);
    this.len = 0;
    this.depth = 0;
    this.inString = false;
    this.escaped = false;
    this.overflow = false;
    /** Compteurs de diagnostic : objets rendus, objets illisibles ou trop longs. */
    this.ok = 0;
    this.bad = 0;
  }

  reset() {
    this.len = 0; this.depth = 0; this.inString = false; this.escaped = false; this.overflow = false;
  }

  /** Ajoute des octets ; appelle `emit(objet)` pour chaque message complet. Ne lève jamais. */
  push(/** @type {Uint8Array} */ data, /** @type {(m: KoveJson) => void} */ emit) {
    for (let i = 0; i < data.length; i++) {
      const c = data[i];
      if (this.depth === 0) {
        if (c !== 0x7b) continue;            // bruit entre deux messages
        this.len = 0; this.overflow = false;
      }
      if (this.len < this.buf.length) this.buf[this.len++] = c;
      else this.overflow = true;
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (c === 0x5c) this.escaped = true;
        else if (c === 0x22) this.inString = false;
        continue;
      }
      if (c === 0x22) this.inString = true;
      else if (c === 0x7b) this.depth++;
      else if (c === 0x7d && --this.depth === 0) {
        let o = null;
        if (!this.overflow) { try { o = JSON.parse(utf8Decode(this.buf, 0, this.len)); } catch (e) { o = null; } }
        this.len = 0;
        if (o !== null && typeof o === 'object') { this.ok++; emit(o); } else this.bad++;
      }
    }
  }
}

// ======== src/30-txq.js ========
// ---- file d'écriture BLE : une écriture à la fois, 150 ms d'écart, réessais bornés ------------------------
//
// La minuterie « tx » n'est armée que s'il reste un message à faire attendre : un battement isolé part tout de
// suite et ne coûte aucun réveil de plus.

/** Horloge du téléphone, en millisecondes (remplacée par les tests). */
const clock = { now: () => Date.now() };
const txq = { items: /** @type {TxItem[]} */ ([]), waiting: false, inflight: /** @type {TxItem | null} */ (null), dropped: 0, lastWrite: -1e12 };

function txReset() {
  if (txq.waiting) cancelTimer('tx');
  txq.items = []; txq.waiting = false; txq.inflight = null;
}

/**
 * Met un message en file. `key` : un message encore en attente avec la même clé est remplacé (inutile d'envoyer
 * deux battements ou deux heures d'affilée après une file bouchée).
 * @param {Uint8Array} bytes
 * @param {string} [key]
 */
function txEnqueue(bytes, key) {
  const room = Math.min(512, Math.max(20, link.mtu - 3));
  if (key && bytes.length <= room) {
    for (let i = 0; i < txq.items.length; i++) if (txq.items[i].key === key) { txq.items[i].data = bytes; return; }
  }
  if (txq.items.length >= CFG.txMax) { txq.dropped++; return; }
  if (bytes.length <= room) txq.items.push({ data: bytes, key: key || null, tries: 0 });
  // Message plus long que le MTU : morceaux consécutifs, que l'écran recolle (jamais remplacés par clé).
  else for (let at = 0; at < bytes.length; at += room) txq.items.push({ data: bytes.subarray(at, Math.min(bytes.length, at + room)), key: null, tries: 0 });
  txPump();
}

/**
 * @param {object} o
 * @param {string} [key]
 */
function txEnqueueJson(o, key) { txEnqueue(jsonBytes(o), key); }

function txPump() {
  if (link.state !== 'ready' || txq.waiting || !txq.items.length) return;
  const now = clock.now(), since = now - txq.lastWrite;
  // Trop tôt après la dernière écriture : on attend le reste de l'écart (horloge reculée : l'écart entier).
  if (since < CFG.txGapMs) { txq.waiting = true; timer('tx', since < 0 ? CFG.txGapMs : Math.max(10, CFG.txGapMs - since)); return; }
  const item = /** @type {TxItem} */ (txq.items.shift());
  txq.inflight = item;
  txq.lastWrite = now;
  if (CFG.debug) log('→ ' + utf8Decode(item.data).slice(0, 300));
  out.push({ type: 'bleWrite', channel: CH_BLE, service: link.service, characteristic: CHR_WRITE, data: item.data, response: false });
  if (txq.items.length) { txq.waiting = true; timer('tx', CFG.txGapMs); }
}

function txOnTimer() {
  txq.waiting = false;
  // La minuterie a tenu l'écart : on ne redemande pas l'heure (le rejeu du kit simule les minuteries, pas l'horloge).
  txq.lastWrite = -1e12;
  txPump();
}

/** Résultat d'une écriture (événement « ble », op « write »). */
function txOnWriteResult(/** @type {number | undefined} */ status) {
  const item = txq.inflight;
  txq.inflight = null;
  if (status === 0 || !item) return;
  if (CFG.debug) log('écriture BLE refusée (code ' + status + '), essai ' + (item.tries + 1), 'warn');
  if (item.tries >= CFG.txRetries) { txq.dropped++; log('écriture BLE abandonnée après ' + CFG.txRetries + ' réessais (code ' + status + ')', 'warn'); return; }
  item.tries++;
  txq.items.unshift(item);
  txPump();
}

// ======== src/40-link.js ========
// ---- lien BLE : ouverture, choix du service, notifications, reconnexion -------------------------------
//
// idle → opening → discovering → subscribing → ready ; à la moindre perte : waiting, puis nouvel essai après
// 1, 2, 4, 8 puis 16 s.

const link = { state: /** @type {LinkState} */ ('idle'), service: '', mtu: 23, attempt: 0 };
const rx = new JsonAssembler(8192);

function linkStart(/** @type {StartEvent["bike"]} */ bike) {
  if (!bike || !bike.bluetooth) {
    setStatus(false, 'Choisis l\'écran Kove dans DashLink (Bluetooth de la moto)');
    return;
  }
  linkOpen();
}

function linkOpen() {
  link.state = 'opening';
  link.service = '';
  link.mtu = 23;
  // « balanced » : la priorité haute raccourcit l'intervalle de connexion et coûte de la batterie pour rien ici.
  out.push({ type: 'open', channel: CH_BLE, kind: 'ble', mtu: CFG.mtu, priority: 'balanced' });
  setStatus(false, 'Recherche de l\'écran Kove…');
}

function linkOnOpened() {
  if (link.state === 'opening') link.state = 'discovering';
}

/** Premier service connu qui porte bien les deux caractéristiques. */
function pickService(/** @type {GattService[]} */ services) {
  const has = (/** @type {GattService} */ s, /** @type {string} */ uuid) => (s.characteristics || []).some((c) => String(c.uuid).toLowerCase() === uuid);
  for (let i = 0; i < SERVICES.length; i++) {
    for (let j = 0; j < services.length; j++) {
      const s = services[j];
      if (String(s.uuid).toLowerCase() === SERVICES[i] && has(s, CHR_WRITE) && has(s, CHR_NOTIFY)) return SERVICES[i];
    }
  }
  return null;
}

function linkOnServices(/** @type {BleEvent} */ e) {
  if (link.state !== 'opening' && link.state !== 'discovering') return;
  const service = pickService(e.services || []);
  if (!service) {
    log('aucun service Kove sur cet appareil : ' + (e.services || []).map((s) => s.uuid).join(', '), 'error');
    linkFail(true);
    return;
  }
  link.service = service;
  link.mtu = e.mtu && e.mtu > 23 ? e.mtu : 23;
  link.state = 'subscribing';
  out.push({ type: 'bleNotify', channel: CH_BLE, service: service, characteristic: CHR_NOTIFY, on: true });
}

function linkOnNotifyResult(/** @type {BleEvent} */ e) {
  if (link.state !== 'subscribing') return;
  if (e.status !== 0) {
    log('notifications refusées par l\'écran (code ' + e.status + (e.error ? ', ' + e.error : '') + ')', 'error');
    linkFail(true);
    return;
  }
  link.state = 'ready';
  link.attempt = 0;
  log('écran Kove relié : service ' + link.service.slice(4, 13) + ', MTU ' + link.mtu);
  sessionReady();
}

/** Lien perdu ou inutilisable : on range tout et on programme le prochain essai. */
function linkFail(/** @type {boolean} */ close) {
  const wasReady = link.state === 'ready';
  if (close) out.push({ type: 'close', channel: CH_BLE });
  link.state = 'waiting';
  txReset();
  rx.reset();
  sessionDown(wasReady);
  const steps = CFG.backoffMs, delay = steps[Math.min(link.attempt, steps.length - 1)];
  link.attempt++;
  timer('rc', delay);
  if (!video.open) setStatus(false, 'Écran Kove hors de portée, nouvel essai…');
}

function linkOnClosed(/** @type {ClosedEvent} */ e) {
  if (link.state === 'idle' || link.state === 'waiting') return;   // déjà pris en compte (fermeture demandée)
  log('lien BLE fermé' + (e.step ? ' (' + e.step + ')' : '') + (e.error ? ' : ' + e.error : ''), 'warn');
  linkFail(false);
}

function linkOnRetry() {
  if (link.state === 'waiting') linkOpen();
}

/** Une ouverture refusée par DashLink ne donnera jamais « opened » : on repart sur un nouvel essai. */
function linkOnRefused() {
  if (link.state === 'opening') linkFail(false);
}

// ======== src/41-session.js ========
// ---- session : initialisation, appairage applicatif, battement, version ----------------------------------

const session = { paired: false, pairedBy: /** @type {"screen" | "fallback" | null} */ (null), ticks: 0, version: /** @type {ScreenVersion | null} */ (null) };

/** Notifications actives : les 4 messages d'initialisation, puis le battement toutes les 5 s. */
function sessionReady() {
  session.paired = false; session.pairedBy = null; session.ticks = 0;
  txEnqueueJson(MSG.pairInfo());
  txEnqueueJson(MSG.version());
  txEnqueueJson(MSG.language(CFG.language));
  txEnqueueJson(MSG.clock(formatTime(new Date()), -1), 'clock');
  timer('hb', CFG.heartbeatMs, true);
  timer('pf', CFG.pairFallbackMs);
  statusRefresh();
  each('onReady');
}

/** L'écran a validé l'appairage, ou n'a rien dit pendant 3 s (certains micrologiciels ne répondent pas). */
function sessionPaired(/** @type {"screen" | "fallback"} */ by) {
  if (session.paired) return;
  session.paired = true; session.pairedBy = by;
  if (by !== 'fallback') cancelTimer('pf');
  if (CFG.projection) projectionOn();
  each('onPaired');
}

function sessionOnJson(/** @type {KoveJson} */ m) {
  if (CFG.debug) log('← ' + JSON.stringify(m).slice(0, 300));
  if (m.msg_id === 27 && m.act === 'send_pairresult') {
    if (m.result === 1) sessionPaired('screen');
    else log('appairage refusé par l\'écran (result ' + m.result + ')', 'warn');
  } else if (m.msg_id === 10 && m.item === 6 && typeof m.version === 'string' && !session.version) {
    session.version = parseVersion(m.version);
    log('écran : système ' + (session.version.sv || '?') + ', build ' + (session.version.da || '?'));
  }
  each('onJson', m);
}

/** Rend vrai si la minuterie était à la session. */
function sessionOnTimer(/** @type {string} */ id) {
  if (id === 'hb') {
    if (link.state !== 'ready') return true;
    session.ticks++;
    txEnqueueJson(MSG.heartbeat(), 'hb');
    videoStats();
    each('onTick', session.ticks);
    return true;
  }
  if (id === 'pf') {
    if (link.state === 'ready') sessionPaired('fallback');
    return true;
  }
  return false;
}

function sessionDown(/** @type {boolean} */ wasReady) {
  session.paired = false; session.pairedBy = null;
  if (!wasReady) return;
  cancelTimer('hb'); cancelTimer('pf');
  each('onClosed');
}

/** Arrêt : DashLink n'exécute que les `send` et 4 `bleWrite` (api 2). On éteint la projection si on l'avait allumée.
 *  L'état « DVR » n'est pas touché : le module ne l'éteint jamais. */
function sessionStop() {
  each('onStop');
  if (link.state !== 'ready' || !CFG.projection || !session.paired) return;
  const write = (/** @type {object} */ o) => out.push({ type: 'bleWrite', channel: CH_BLE, service: link.service, characteristic: CHR_WRITE, data: jsonBytes(o), response: false });
  write(MSG.mirror(false));
}

// ======== src/60-wifi-control.js ========
// ---- Wi-Fi : écoutes TCP et port de contrôle 17818 (api 2) ---------------------------------------------
//
// L'écran est le point d'accès Wi-Fi mais c'est lui qui se connecte au téléphone, sur trois ports. DashLink
// annonce le Wi-Fi par « network » ; on écoute alors, et l'écran arrive (« opened ») quand « Mirror ON » est passé
// en BLE. Une connexion perdue ferme l'écoute : on la rouvre une seconde plus tard.

const CH_CTL = 'ctl', CH_VID = 'vid', CH_BEAT = 'beat';
const PORTS = { ctl: 17818, vid: 15456, beat: 15457 };
/** @type {ListenChannel[]} */ const LISTEN = ['ctl', 'vid', 'beat'];
/** @returns {ch is ListenChannel} */
function isListen(/** @type {string} */ ch) { return ch === CH_CTL || ch === CH_VID || ch === CH_BEAT; }
const MAX_SEND = 65507;
const MAX_FRAME_JSON = 65536;

/** État de chaque écoute : closed (rien), listening (en attente de l'écran), open (écran connecté). */
const wifi = { joined: false, lis: /** @type {Record<ListenChannel, ListenState>} */ ({ ctl: 'closed', vid: 'closed', beat: 'closed' }), retry: false, kick: false };
const ctl = { buf: new Uint8Array(MAX_FRAME_JSON + 7), len: 0, activated: false, pending: false, echoes: 0, dropped: 0, bad: 0 };

function wifiListen() {
  for (const ch of LISTEN) {
    if (wifi.lis[ch] !== 'closed') continue;
    wifi.lis[ch] = 'listening';
    out.push({ type: 'open', channel: ch, kind: 'tcp', server: true, localPort: PORTS[ch], acceptTimeoutMs: CFG.acceptMs });
  }
}

/** « Mirror ON », et l'état « DVR » de l'appli de référence si CFG.dvr. */
function projectionOn() {
  txEnqueueJson(MSG.mirror(true), 'mirror');
  if (CFG.dvr) txEnqueueJson(MSG.dvr(true), 'dvr');
}

/** Redemande à l'écran d'ouvrir la projection (en BLE) : il relance alors ses connexions TCP. */
function projectionKick() {
  if (link.state !== 'ready' || !session.paired) return;
  txEnqueueJson(MSG.pairInfo(), 'pair');
  projectionOn();
}

function wifiOnNetwork(/** @type {NetworkEvent} */ e) {
  if (e.joined) {
    wifi.joined = true;
    if (!CFG.projection) return;
    wifiListen();
    projectionKick();
    return;
  }
  // Wi-Fi perdu : DashLink a fermé les liaisons.
  wifi.joined = false;
  for (const ch of LISTEN) wifi.lis[ch] = 'closed';
  if (wifi.retry) { cancelTimer('wl'); wifi.retry = false; }
  if (wifi.kick) { cancelTimer('rk'); wifi.kick = false; }
  ctlReset();
  videoDown();
  beatDown();
}

/** Rend vrai si la liaison est une des trois écoutes. */
function wifiOnOpened(/** @type {OpenedEvent} */ e) {
  const ch = e.channel;
  if (!isListen(ch)) return false;
  wifi.lis[ch] = 'open';
  if (ch === CH_CTL) {
    ctlReset();
    log('écran connecté au port de contrôle' + (e.host ? ' depuis ' + e.host : ''));
    out.push({ type: 'send', channel: CH_CTL, data: framedJson(MSG.tucGet()) });
  } else if (ch === CH_VID) {
    // L'écran est revenu de lui-même : la relance en BLE prévue n'a plus lieu d'être.
    if (wifi.kick) { cancelTimer('rk'); wifi.kick = false; }
    videoUp();
  }
  else beatUp();
  return true;
}

function wifiOnClosed(/** @type {ClosedEvent} */ e) {
  const ch = e.channel;
  if (!isListen(ch)) return false;
  const wasOpen = wifi.lis[ch] === 'open';
  if (ch === CH_CTL) ctlReset(); else if (ch === CH_VID) videoDown(); else beatDown();
  // Écran reconnecté : l'écoute reste, un « opened » suit.
  if (e.replaced) { wifi.lis[ch] = 'listening'; return true; }
  wifi.lis[ch] = 'closed';
  if (!wifi.joined || !CFG.projection) return true;
  // L'écran a coupé une liaison ouverte (trou dans le Wi-Fi) : il retente aussitôt, puis seulement une dizaine
  // de secondes plus tard. On rouvre donc l'écoute tout de suite, dans le même lot. Une écoute jamais rejointe
  // (délai, erreur) attend une seconde, pour ne pas tourner en boucle.
  if (wasOpen) wifiListen();
  else if (!wifi.retry) { wifi.retry = true; timer('wl', CFG.relistenMs); }
  // Vidéo coupée par l'écran : comme l'appli de référence, on relance la projection en BLE 2 s plus tard.
  if (ch === CH_VID && wasOpen && !wifi.kick) { wifi.kick = true; timer('rk', CFG.kickMs); }
  return true;
}

/** Rend vrai si la minuterie était au Wi-Fi. */
function wifiOnTimer(/** @type {string} */ id) {
  if (id === 'wf') { beatTick(); return true; }
  if (id === 'wl') { wifi.retry = false; if (wifi.joined && CFG.projection) wifiListen(); return true; }
  if (id === 'rk') { wifi.kick = false; if (wifi.joined) projectionKick(); return true; }
  if (id === 'act') { ctlActivate(); return true; }
  return false;
}

/** Un refus qui parle du Wi-Fi : on attend le prochain « network » plutôt que d'insister. */
function wifiOnRefused(/** @type {string[]} */ reasons) {
  if (!wifi.joined || !/Wi-Fi/.test(reasons.join(' '))) return;
  wifi.joined = false;
  for (const ch of LISTEN) if (wifi.lis[ch] === 'listening') wifi.lis[ch] = 'closed';
}

// ---- port de contrôle : analyse du flux et poignée de main ---------------------------------------------

function ctlReset() {
  ctl.len = 0; ctl.activated = false;
  if (ctl.pending) { cancelTimer('act'); ctl.pending = false; }
}

/** Premier message valable de l'écran : la séquence d'activation part 100 ms plus tard, une seule fois. */
function ctlSeen() {
  if (ctl.activated || ctl.pending) return;
  ctl.pending = true;
  timer('act', CFG.activateMs);
}

/** Les 5 paquets binaires puis les 2 demandes INSIDENAVI, en un seul envoi (c'est un flux TCP). */
function ctlActivate() {
  ctl.pending = false;
  if (wifi.lis.ctl !== 'open' || ctl.activated) return;
  ctl.activated = true;
  const parts = activationPackets();
  parts.push(framedJson(MSG.insideNavi(2)), framedJson(MSG.insideNavi(1)));
  let n = 0;
  for (let i = 0; i < parts.length; i++) n += parts[i].length;
  const all = new Uint8Array(n);
  for (let i = 0, at = 0; i < parts.length; at += parts[i].length, i++) all.set(parts[i], at);
  out.push({ type: 'send', channel: CH_CTL, data: all });
}

function ctlJson(/** @type {number} */ start, /** @type {number} */ end) {
  let m = null;
  try { m = JSON.parse(utf8Decode(ctl.buf, start, end)); } catch (e) { m = null; }
  if (m === null || typeof m !== 'object') { ctl.bad++; return; }
  ctlSeen();
  sessionOnJson(m);
}

/**
 * Fin (exclue) de l'objet JSON brut qui commence en `p` ; -1 s'il est incomplet ; -2 si ce n'en est pas un
 * (octet de contrôle : un battement ou du binaire suit une accolade perdue, il ne faut pas l'attendre).
 */
function jsonEnd(/** @type {Uint8Array} */ b, /** @type {number} */ p, /** @type {number} */ n) {
  let depth = 0, inString = false, escaped = false;
  for (let i = p; i < n; i++) {
    const c = b[i];
    if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) return -2;
    if (inString) {
      if (escaped) escaped = false;
      else if (c === 0x5c) escaped = true;
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) inString = true;
    else if (c === 0x7b) depth++;
    else if (c === 0x7d && --depth === 0) return i + 1;
  }
  return n - p > MAX_FRAME_JSON ? -2 : -1;
}

/**
 * Octets reçus sur 17818. Dans l'ordre : battement 02 01 00 00 00 00 (renvoyé tel quel, tout de suite : sans
 * cet écho les écrans 2026 n'ouvrent pas la vidéo), cadre EE FD, JSON brut, sinon on saute au marqueur suivant.
 */
function ctlOnRecv(/** @type {Uint8Array} */ data) {
  const b = ctl.buf;
  if (data.length > b.length - ctl.len) {
    ctl.len = 0; ctl.dropped++;
    if (data.length > b.length) data = data.subarray(data.length - b.length);
  }
  b.set(data, ctl.len);
  const n = ctl.len + data.length;
  let p = 0;
  while (p < n) {
    const c = b[p];
    if (c === 0x02) {
      const have = Math.min(6, n - p);
      let match = true;
      for (let i = 1; i < have; i++) if (b[p + i] !== HEARTBEAT[i]) { match = false; break; }
      if (!match) { p++; continue; }
      if (have < 6) break;
      out.push({ type: 'send', channel: CH_CTL, data: HEARTBEAT });
      ctl.echoes++;
      ctlSeen();
      p += 6;
    } else if (c === 0xee) {
      if (n - p < 2) break;
      if (b[p + 1] !== 0xfd) { p++; continue; }
      if (n - p < 6) break;
      const len = (b[p + 2] << 24) | (b[p + 3] << 16) | (b[p + 4] << 8) | b[p + 5];
      if (len < 0 || len > MAX_FRAME_JSON) { p += 2; continue; }   // en-tête corrompu : on se resynchronise
      if (n - p < len + 7) break;
      ctlJson(p + 6, p + 6 + len);
      p += len + 7;
    } else if (c === 0x7b) {
      const end = jsonEnd(b, p, n);
      if (end === -1) break;
      if (end === -2) { p++; continue; }
      ctlJson(p, end);
      p = end;
    } else p++;
  }
  if (p > 0 && p < n) b.copyWithin(0, p, n);
  ctl.len = n - p;
}

// ======== src/61-video.js ========
// ---- vidéo (port 15456) et battement dédié (port 15457) -------------------------------------------------
//
// Aucun chiffrement dans ce protocole : la batterie se joue sur trois choses, toutes ici.
//  1. Pas d'image sans écran : DashLink n'encode que tant que le port vidéo est ouvert.
//  2. Aucun travail par image : `frame.data` part tel quel (H.264 Annex B), sans copie ni lecture des NAL.
//  3. Une seule minuterie : le battement de 15457. Le battement de 2 s du port vidéo est accroché aux images
//     (leur horodatage `pts`) ; la minuterie ne le remplace que si aucune image n'est passée.

const video = { open: false, width: 0, height: 0, needKey: true, lastBeatPts: -1, beatSinceCheck: false, frames: 0, skipped: 0, bytes: 0, keys: 0, statFrames: 0, statBytes: 0, statKeys: 0 };
const beat = { open: false, timer: false, ticks: 0 };

function statusRefresh() {
  if (video.open) setStatus(true, 'Écran Kove : guidage affiché');
  else if (link.state === 'ready') setStatus(true, 'Écran Kove connecté');
}

/** La minuterie « wf » tourne tant qu'un des deux ports est ouvert, et seulement là. */
function beatEnsure() {
  const want = beat.open || video.open;
  if (want && !beat.timer) { beat.timer = true; beat.ticks = 0; timer('wf', CFG.wifiBeatMs, true); }
  else if (!want && beat.timer) { beat.timer = false; cancelTimer('wf'); }
}

function beatUp() { beat.open = true; beatEnsure(); }
function beatDown() { beat.open = false; beatEnsure(); }

function beatTick() {
  if (!beat.timer) return;
  if (beat.open) out.push({ type: 'send', channel: CH_BEAT, data: HEARTBEAT });
  if (++beat.ticks * CFG.wifiBeatMs < CFG.videoBeatMs) return;
  beat.ticks = 0;
  // Secours : image fixe, DashLink n'a rien envoyé depuis 2 s, le port vidéo doit quand même battre.
  if (video.open && !video.beatSinceCheck) out.push({ type: 'send', channel: CH_VID, data: HEARTBEAT });
  video.beatSinceCheck = false;
}

/** Demande d'images : taille de la dalle, bandeaux de l'écran laissés noirs, débit si réglé. */
function framesRequest() {
  /** @type {Extract<DashLinkAction, { type: 'frames', width: number }>} */
  // Tant que le port vidéo est ouvert, la taille reste celle annoncée à l'écran dans l'en-tête.
  const a = { type: 'frames', width: video.open ? video.width : CFG.width, height: video.open ? video.height : CFG.height, fps: CFG.fps, format: 'h264' };
  const i = CFG.insets;
  if (i.top || i.bottom || i.left || i.right) a.insets = { top: i.top, bottom: i.bottom, left: i.left, right: i.right };
  if (CFG.bitrate > 0) a.bitrate = CFG.bitrate;
  return a;
}

/** L'écran vient d'ouvrir le port vidéo : en-tête de 69 octets une fois, puis on demande les images. */
function videoUp() {
  video.open = true; video.width = CFG.width; video.height = CFG.height; video.needKey = true; video.lastBeatPts = -1; video.beatSinceCheck = true;
  out.push({ type: 'send', channel: CH_VID, data: videoHeader(video.width, video.height) });
  out.push(framesRequest());
  beatEnsure();
  statusRefresh();
}

function videoDown() {
  if (!video.open) return;
  video.open = false;
  out.push({ type: 'frames', stop: true });
  beatEnsure();
  statusRefresh();
}

/** Journal détaillé : images, images clés et débit réellement envoyés depuis le dernier relevé (toutes les 5 s). */
function videoStats() {
  if (!CFG.debug || !video.open) return;
  const f = video.frames - video.statFrames, b = video.bytes - video.statBytes, k = video.keys - video.statKeys;
  video.statFrames = video.frames; video.statBytes = video.bytes; video.statKeys = video.keys;
  log('vidéo envoyée : ' + f + ' images dont ' + k + ' clés, ' + Math.round(b * 8 / (CFG.heartbeatMs / 1000) / 1000) + ' kbit/s sur ' + CFG.heartbeatMs / 1000 + ' s');
}

/** Chemin chaud : une image encodée par DashLink. Rien d'autre que des `send`. */
function videoOnFrame(/** @type {FrameEvent} */ e) {
  if (!video.open || e.format !== 'h264') return;
  if (video.needKey) {
    // Après une (re)connexion le décodeur de l'écran ne peut partir que d'une image clé.
    if (!e.key) { video.skipped++; return; }
    video.needKey = false;
  }
  const d = e.data, n = d.length;
  if (n <= MAX_SEND) out.push({ type: 'send', channel: CH_VID, data: d });
  else for (let at = 0; at < n; at += MAX_SEND) out.push({ type: 'send', channel: CH_VID, data: d.subarray(at, Math.min(n, at + MAX_SEND)) });
  video.frames++; video.bytes += n;
  if (e.key) video.keys++;
  // Battement du port vidéo toutes les 2 s, toujours entre deux images, jamais au milieu.
  const pts = e.pts;
  if (video.lastBeatPts < 0 || pts < video.lastBeatPts) video.lastBeatPts = pts;
  else if (pts - video.lastBeatPts >= CFG.videoBeatMs * 1000) {
    out.push({ type: 'send', channel: CH_VID, data: HEARTBEAT });
    video.lastBeatPts = pts;
    video.beatSinceCheck = true;
  }
}

// ======== src/62-settings.js ========
// ---- réglages du motard (manifest.json › settings) -----------------------------------------------------
//
// DashLink donne toutes les valeurs dans « start », puis dans un événement « settings » à chaque changement,
// même en roulant. Sans réglages (DashLink plus ancien), les valeurs de CFG restent celles du code.

/** Journal détaillé forcé par le code (copie d'essai envoyée par « npm run push:debug ») : le réglage ne l'éteint pas. */
const DEBUG_FORCED = CFG.debug;

/** Dalles connues, par valeur du réglage « screen ». */
const SCREENS = { '800x': { width: 600, height: 1024 }, '450': { width: 1024, height: 600 } };
/** Bandeaux de la 800X (défauts des réglages). Sur un autre écran, laissés tels quels, ils valent 0. */
const INSETS_800X = { top: CFG.insets.top, bottom: CFG.insets.bottom };
let screenKey = '800x';

function clampInt(/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) {
  const n = Math.round(v);
  return n < lo ? lo : n > hi ? hi : n;
}

/** Applique les réglages ; si la vidéo tourne et que la demande d'images change, la renvoie (une seule fois). */
function applySettings(/** @type {SettingValues | undefined} */ s) {
  if (!s || typeof s !== 'object') return;
  const before = video.open ? JSON.stringify(framesRequest()) : '';

  if (typeof s.debug === 'boolean') CFG.debug = DEBUG_FORCED || s.debug;
  if (typeof s.fps === 'number' && s.fps > 0) CFG.fps = clampInt(s.fps, 1, 30);
  // 0 : débit choisi par DashLink selon la taille de l'image.
  if (typeof s.bitrate === 'number') CFG.bitrate = s.bitrate > 0 ? clampInt(s.bitrate, 100000, 8000000) : 0;
  const screen = typeof s.screen === 'string' && Object.prototype.hasOwnProperty.call(SCREENS, s.screen) ? SCREENS[/** @type {keyof typeof SCREENS} */ (s.screen)] : null;
  if (screen) { CFG.width = screen.width; CFG.height = screen.height; screenKey = /** @type {string} */ (s.screen); }
  if (typeof s.insetTop === 'number') CFG.insets.top = clampInt(s.insetTop, 0, 400);
  if (typeof s.insetBottom === 'number') CFG.insets.bottom = clampInt(s.insetBottom, 0, 400);
  // Écran autre que la 800X avec les bandeaux de la 800X jamais retouchés : ils ne sont pas les siens.
  if (screenKey !== '800x' && CFG.insets.top === INSETS_800X.top && CFG.insets.bottom === INSETS_800X.bottom) { CFG.insets.top = 0; CFG.insets.bottom = 0; }
  // Des bandeaux qui ne laissent rien à afficher (dalle paysage, valeurs trop grandes) : on les ignore.
  if (CFG.height - CFG.insets.top - CFG.insets.bottom < 64) { CFG.insets.top = 0; CFG.insets.bottom = 0; }

  if (!video.open) return;
  if (CFG.width !== video.width || CFG.height !== video.height) log('taille d\'écran changée : appliquée à la prochaine connexion de l\'écran');
  const request = framesRequest();
  // Une nouvelle demande relance l'encodeur (bref instant figé) : seulement si quelque chose a vraiment changé.
  if (JSON.stringify(request) !== before) out.push(request);
}

// ======== src/90-main.js ========
// ---- point d'entrée : un lot d'événements → les actions à exécuter -----------------------------------

function handle(/** @type {DashLinkEvent} */ e) {
  if (CFG.debug) {
    if (e.type === 'recv') log('recv ' + e.channel + ' ' + (e.characteristic || '-') + ' ' + e.data.length + ' o : ' + hexOf(e.data.subarray(0, 48)));
    else if (e.type === 'ble' && e.op !== 'services') log('ble ' + e.op + ' ' + (e.characteristic || '-') + ' code ' + e.status + (e.error ? ' ' + e.error : ''));
  }
  switch (e.type) {
    case 'start':
      applySettings(e.settings);
      if (CFG.debug) log('start : ' + JSON.stringify(e.bike || null));
      linkStart(e.bike);
      // Module rechargé alors que le Wi-Fi de l'écran est déjà rejoint : DashLink le dit dans « start ».
      if (e.bike && e.bike.address) wifiOnNetwork({ type: 'network', joined: true, address: e.bike.address, gateway: e.bike.gateway, ssid: e.bike.ssid });
      break;
    case 'opened':
      if (e.channel === CH_BLE) linkOnOpened();
      else wifiOnOpened(e);
      break;
    case 'closed':
      if (e.channel === CH_BLE) linkOnClosed(e);
      else wifiOnClosed(e);
      break;
    case 'ble':
      if (e.channel !== CH_BLE) break;
      if (e.op === 'services') linkOnServices(e);
      else if (e.op === 'notify') linkOnNotifyResult(e);
      else if (e.op === 'write') txOnWriteResult(e.status);
      break;
    case 'frame':
      videoOnFrame(e);
      break;
    case 'recv':
      if (e.channel === CH_CTL) { if (wifi.lis.ctl === 'open') ctlOnRecv(e.data); break; }
      // Le rejeu du kit ne donne pas la caractéristique : sans elle, tout ce qui vient du lien BLE est pris.
      if (e.channel === CH_BLE && link.state === 'ready' && (!e.characteristic || String(e.characteristic).toLowerCase() === CHR_NOTIFY)) rx.push(e.data, sessionOnJson);
      break;
    case 'timer':
      if (e.id === 'tx') txOnTimer();
      else if (e.id === 'rc') linkOnRetry();
      else if (!sessionOnTimer(e.id) && !wifiOnTimer(e.id)) each('onTimer', e.id);
      break;
    case 'ride':
      if (link.state === 'ready') each('onRide', e);
      break;
    case 'settings':
      applySettings(e.settings);
      break;
    case 'network':
      wifiOnNetwork(e);
      each('onNetwork', e);
      break;
    case 'refused':
      log('refusé par DashLink : ' + e.reasons.join(' | '), 'warn');
      linkOnRefused();
      wifiOnRefused(e.reasons);
      break;
    case 'stop':
      sessionStop();
      break;
  }
}

globalThis.dashlinkModule = {
  onEvent(events) {
    out = [];
    for (let i = 0; i < events.length; i++) {
      // Une erreur sur un événement ne doit pas arrêter le pilote : on la note et on continue.
      try { handle(events[i]); } catch (err) { log('erreur sur « ' + events[i].type + ' » : ' + (err instanceof Error ? err.message : String(err)), 'error'); }
    }
    return out;
  },
};
