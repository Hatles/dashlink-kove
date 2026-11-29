/*
 * Pilote d'écran DashLink pour les Kove (écrans ThinkerRide), version 0.1.0.
 * Fichier généré par tools/build.mjs à partir de src/ : modifie les sources, pas ce fichier.
 */
'use strict';

// ======== src/00-bytes.js ========
// ---- octets : UTF-8 sans TextEncoder (absent du bac à sable), hexadécimal, comparaison ----------------

/** Chaîne JavaScript → UTF-8. Un demi-codet isolé devient U+FFFD, comme TextEncoder. */
function utf8Encode(s) {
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

/** UTF-8 → chaîne, de `start` à `end`. Toute séquence invalide ou tronquée donne U+FFFD, sans jamais lever. */
function utf8Decode(b, start, end) {
  let i = start === undefined ? 0 : start;
  const stop = end === undefined ? b.length : end;
  let s = '', run = [];
  const cont = (j) => j < stop && (b[j] & 0xc0) === 0x80;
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
function hexOf(b) {
  let s = '';
  for (let i = 0; i < b.length; i++) s += HEX[b[i] >> 4] + HEX[b[i] & 15];
  return s;
}

/** Vrai si `b` contient `pattern` à partir de `at`. */
function bytesAt(b, at, pattern) {
  if (at < 0 || at + pattern.length > b.length) return false;
  for (let i = 0; i < pattern.length; i++) if (b[at + i] !== pattern[i]) return false;
  return true;
}

// ======== src/05-core.js ========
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
function jsonBytes(o) { return utf8Encode(JSON.stringify(o)); }

const MSG = {
  pairInfo: () => ({ msg_id: 27, func: 'PAIR', act: 'get_pairinfo' }),
  version: () => ({ msg_id: 13 }),
  language: (n) => ({ msg_id: 25, msg_type: 18, msg_source: 2, language: n }),
  clock: (time, tag) => ({ msg_id: 11, time: time, tag: tag }),
  heartbeat: () => ({ msg_id: 25, msg_type: 24, msg_source: 2, status: 1 }),
  mirror: (on) => ({ msg_id: 25, msg_type: 23, msg_source: 2, status: on ? 1 : 0 }),
  dvr: (on) => ({ msg_id: 25, msg_type: 21, msg_source: 2, status: on ? 1 : 0 }),
  tucGet: () => ({ msg_id: 27, func: 'TUC', act: 'GET' }),
  carInfo: () => ({ msg_id: 27, func: 'CAR_INFO', act: 'get_car_info' }),
  telemetry: (item) => ({ msg_id: 10, item: item }),
  insideNavi: (query) => ({ msg_id: 27, func: 'INSIDENAVI', query: query }),
};

const two = (n) => (n < 10 ? '0' : '') + n;
/** Heure locale du téléphone au format attendu par l'écran : yyyy-MM-dd HH:mm:ss. */
function formatTime(d) {
  return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds());
}

/** Chaîne « UC=…_DA=…_FL=…_SV=…_TUC=…_CV=… » du rapport de version (msg_id 10, item 6). */
function parseVersion(s) {
  const pick = (k) => { const m = new RegExp('(?:^|_)' + k + '=([^_]*)').exec(s); return m ? m[1] : null; };
  return { uc: pick('UC'), da: pick('DA'), fl: pick('FL'), sv: pick('SV'), tuc: pick('TUC') };
}

// ---- Wi-Fi (palier 2) : cadres du port de contrôle 17818 et en-tête du port vidéo 15456 -------------------

/** Cadre JSON du port de contrôle : EE FD, longueur sur 4 octets gros-boutistes, JSON, FF. */
function framedJson(o) {
  const p = jsonBytes(o), n = p.length, b = new Uint8Array(n + 7);
  b[0] = 0xee; b[1] = 0xfd; b[2] = n >>> 24; b[3] = (n >>> 16) & 255; b[4] = (n >>> 8) & 255; b[5] = n & 255;
  b.set(p, 6); b[n + 6] = 0xff;
  return b;
}

/** Paquet binaire « WifiMessageHead » : type, commande, longueur sur 4 octets gros-boutistes, charge. */
function binaryPacket(type, cmd, payload) {
  const n = payload ? payload.length : 0, b = new Uint8Array(6 + n);
  b[0] = type; b[1] = cmd; b[2] = n >>> 24; b[3] = (n >>> 16) & 255; b[4] = (n >>> 8) & 255; b[5] = n & 255;
  if (n) b.set(payload, 6);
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
function videoHeader(width, height) {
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

function JsonAssembler(max) {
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

JsonAssembler.prototype.reset = function () {
  this.len = 0; this.depth = 0; this.inString = false; this.escaped = false; this.overflow = false;
};

/** Ajoute des octets ; appelle `emit(objet)` pour chaque message complet. Ne lève jamais. */
JsonAssembler.prototype.push = function (data, emit) {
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
};

// ======== src/30-txq.js ========
// ---- file d'écriture BLE : une écriture à la fois, 150 ms d'écart, réessais bornés ------------------------
//
// La minuterie « tx » n'est armée que s'il reste un message à faire attendre : un battement isolé part tout de
// suite et ne coûte aucun réveil de plus.

/** Horloge du téléphone, en millisecondes (remplacée par les tests). */
const clock = { now: () => Date.now() };
const txq = { items: [], waiting: false, inflight: null, dropped: 0, lastWrite: -1e12 };

function txReset() {
  if (txq.waiting) cancelTimer('tx');
  txq.items = []; txq.waiting = false; txq.inflight = null;
}

/**
 * Met un message en file. `key` : un message encore en attente avec la même clé est remplacé (inutile d'envoyer
 * deux battements ou deux heures d'affilée après une file bouchée).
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

function txEnqueueJson(o, key) { txEnqueue(jsonBytes(o), key); }

function txPump() {
  if (link.state !== 'ready' || txq.waiting || !txq.items.length) return;
  const now = clock.now(), since = now - txq.lastWrite;
  // Trop tôt après la dernière écriture : on attend le reste de l'écart (horloge reculée : l'écart entier).
  if (since < CFG.txGapMs) { txq.waiting = true; timer('tx', since < 0 ? CFG.txGapMs : Math.max(10, CFG.txGapMs - since)); return; }
  const item = txq.items.shift();
  txq.inflight = item;
  txq.lastWrite = now;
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
function txOnWriteResult(status) {
  const item = txq.inflight;
  txq.inflight = null;
  if (status === 0 || !item) return;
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

const link = { state: 'idle', service: null, mtu: 23, attempt: 0 };
const rx = new JsonAssembler(8192);

function linkStart(bike) {
  if (!bike || !bike.bluetooth) {
    setStatus(false, 'Choisis l\'écran Kove dans DashLink (Bluetooth de la moto)');
    return;
  }
  linkOpen();
}

function linkOpen() {
  link.state = 'opening';
  link.service = null;
  link.mtu = 23;
  // « balanced » : la priorité haute raccourcit l'intervalle de connexion et coûte de la batterie pour rien ici.
  out.push({ type: 'open', channel: CH_BLE, kind: 'ble', mtu: CFG.mtu, priority: 'balanced' });
  setStatus(false, 'Recherche de l\'écran Kove…');
}

function linkOnOpened() {
  if (link.state === 'opening') link.state = 'discovering';
}

/** Premier service connu qui porte bien les deux caractéristiques. */
function pickService(services) {
  const has = (s, uuid) => (s.characteristics || []).some((c) => String(c.uuid).toLowerCase() === uuid);
  for (let i = 0; i < SERVICES.length; i++) {
    for (let j = 0; j < services.length; j++) {
      const s = services[j];
      if (String(s.uuid).toLowerCase() === SERVICES[i] && has(s, CHR_WRITE) && has(s, CHR_NOTIFY)) return SERVICES[i];
    }
  }
  return null;
}

function linkOnServices(e) {
  if (link.state !== 'opening' && link.state !== 'discovering') return;
  const service = pickService(e.services || []);
  if (!service) {
    log('aucun service Kove sur cet appareil : ' + (e.services || []).map((s) => s.uuid).join(', '), 'error');
    linkFail(true);
    return;
  }
  link.service = service;
  link.mtu = e.mtu > 23 ? e.mtu : 23;
  link.state = 'subscribing';
  out.push({ type: 'bleNotify', channel: CH_BLE, service: service, characteristic: CHR_NOTIFY, on: true });
}

function linkOnNotifyResult(e) {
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
function linkFail(close) {
  const wasReady = link.state === 'ready';
  if (close) out.push({ type: 'close', channel: CH_BLE });
  link.state = 'waiting';
  txReset();
  rx.reset();
  sessionDown(wasReady);
  const steps = CFG.backoffMs, delay = steps[Math.min(link.attempt, steps.length - 1)];
  link.attempt++;
  timer('rc', delay);
  setStatus(false, 'Écran Kove hors de portée, nouvel essai…');
}

function linkOnClosed(e) {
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

const session = { paired: false, pairedBy: null, ticks: 0, version: null };

/** Notifications actives : les 4 messages d'initialisation, puis le battement toutes les 5 s. */
function sessionReady() {
  session.paired = false; session.pairedBy = null; session.ticks = 0;
  txEnqueueJson(MSG.pairInfo());
  txEnqueueJson(MSG.version());
  txEnqueueJson(MSG.language(CFG.language));
  txEnqueueJson(MSG.clock(formatTime(new Date()), -1), 'clock');
  timer('hb', CFG.heartbeatMs, true);
  timer('pf', CFG.pairFallbackMs);
  setStatus(true, 'Écran Kove connecté');
  each('onReady');
}

/** L'écran a validé l'appairage, ou n'a rien dit pendant 3 s (certains micrologiciels ne répondent pas). */
function sessionPaired(by) {
  if (session.paired) return;
  session.paired = true; session.pairedBy = by;
  if (by !== 'fallback') cancelTimer('pf');
  if (CFG.projection) { txEnqueueJson(MSG.mirror(true), 'mirror'); txEnqueueJson(MSG.dvr(true), 'dvr'); }
  each('onPaired');
}

function sessionOnJson(m) {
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
function sessionOnTimer(id) {
  if (id === 'hb') {
    if (link.state !== 'ready') return true;
    session.ticks++;
    txEnqueueJson(MSG.heartbeat(), 'hb');
    each('onTick', session.ticks);
    return true;
  }
  if (id === 'pf') {
    if (link.state === 'ready') sessionPaired('fallback');
    return true;
  }
  return false;
}

function sessionDown(wasReady) {
  session.paired = false; session.pairedBy = null;
  if (!wasReady) return;
  cancelTimer('hb'); cancelTimer('pf');
  each('onClosed');
}

/** Arrêt : DashLink n'exécute que les `send` et 4 `bleWrite` (api 2). On éteint la projection si on l'avait allumée. */
function sessionStop() {
  each('onStop');
  if (link.state !== 'ready' || !CFG.projection || !session.paired) return;
  const write = (o) => out.push({ type: 'bleWrite', channel: CH_BLE, service: link.service, characteristic: CHR_WRITE, data: jsonBytes(o), response: false });
  write(MSG.mirror(false));
  write(MSG.dvr(false));
}

// ======== src/90-main.js ========
// ---- point d'entrée : un lot d'événements → les actions à exécuter -----------------------------------

function handle(e) {
  switch (e.type) {
    case 'start':
      linkStart(e.bike);
      break;
    case 'opened':
      if (e.channel === CH_BLE) linkOnOpened();
      break;
    case 'closed':
      if (e.channel === CH_BLE) linkOnClosed(e);
      break;
    case 'ble':
      if (e.channel !== CH_BLE) break;
      if (e.op === 'services') linkOnServices(e);
      else if (e.op === 'notify') linkOnNotifyResult(e);
      else if (e.op === 'write') txOnWriteResult(e.status);
      break;
    case 'recv':
      // Le rejeu du kit ne donne pas la caractéristique : sans elle, tout ce qui vient du lien BLE est pris.
      if (e.channel === CH_BLE && link.state === 'ready' && (!e.characteristic || String(e.characteristic).toLowerCase() === CHR_NOTIFY)) rx.push(e.data, sessionOnJson);
      break;
    case 'timer':
      if (e.id === 'tx') txOnTimer();
      else if (e.id === 'rc') linkOnRetry();
      else if (!sessionOnTimer(e.id)) each('onTimer', e.id);
      break;
    case 'ride':
      if (link.state === 'ready') each('onRide', e);
      break;
    case 'network':
      each('onNetwork', e);
      break;
    case 'refused':
      log('refusé par DashLink : ' + e.reasons.join(' | '), 'warn');
      linkOnRefused();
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
      try { handle(events[i]); } catch (err) { log('erreur sur « ' + events[i].type + ' » : ' + (err && err.message ? err.message : err), 'error'); }
    }
    return out;
  },
};
