'use strict';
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
