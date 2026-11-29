'use strict';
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
