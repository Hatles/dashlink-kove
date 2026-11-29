'use strict';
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
