'use strict';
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
