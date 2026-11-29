'use strict';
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
  if (!video.open) setStatus(false, 'Écran Kove hors de portée, nouvel essai…');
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
