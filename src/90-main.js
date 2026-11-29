'use strict';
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
