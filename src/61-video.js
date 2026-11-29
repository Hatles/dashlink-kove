'use strict';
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
  // Le port vidéo doit battre au moins toutes les 2 s : on n'attend pas le battement qui dépasserait.
  if ((++beat.ticks + 1) * CFG.wifiBeatMs <= CFG.videoBeatMs) return;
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
