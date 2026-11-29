'use strict';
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
  if (CFG.projection) { txEnqueueJson(MSG.mirror(true), 'mirror'); txEnqueueJson(MSG.dvr(true), 'dvr'); }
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

/** Arrêt : DashLink n'exécute que les `send` et 4 `bleWrite` (api 2). On éteint la projection si on l'avait allumée. */
function sessionStop() {
  each('onStop');
  if (link.state !== 'ready' || !CFG.projection || !session.paired) return;
  const write = (/** @type {object} */ o) => out.push({ type: 'bleWrite', channel: CH_BLE, service: link.service, characteristic: CHR_WRITE, data: jsonBytes(o), response: false });
  write(MSG.mirror(false));
  write(MSG.dvr(false));
}
