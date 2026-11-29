// Réglages du motard (manifest.json › settings) : valeurs de « start », changements en roulant.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Rig, TARGETS, ROOT } from "../helpers/rig.mjs";

const HB = "020100000000";
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "module", "manifest.json"), "utf8"));
const byId = Object.fromEntries(manifest.settings.map((s) => [s.id, s]));

test("manifeste : les défauts des réglages sont ceux du code, dans les plafonds déclarés", () => {
  const rig = new Rig();
  assert.equal(byId.fps.default, rig.eval("CFG.fps"));
  assert.equal(byId.bitrate.default, rig.eval("CFG.bitrate"));
  assert.equal(byId.insetTop.default, rig.eval("CFG.insets.top"));
  assert.equal(byId.insetBottom.default, rig.eval("CFG.insets.bottom"));
  assert.equal(byId.debug.default, rig.eval("CFG.debug"));
  assert.deepEqual(rig.json(`SCREENS[${JSON.stringify(byId.screen.default)}]`), { width: rig.eval("CFG.width"), height: rig.eval("CFG.height") });
  // DashLink refuse une demande d'images au-dessus de screen.frames : aucun réglage ne doit y mener.
  assert.ok(byId.fps.max <= manifest.screen.frames.maxFps);
  for (const o of byId.screen.options) {
    const s = rig.json(`SCREENS[${JSON.stringify(o.value)}]`);
    assert.ok(s.width <= manifest.screen.frames.maxWidth && s.height <= manifest.screen.frames.maxHeight, o.label);
  }
  assert.ok(byId.bitrate.options.every((o) => o.value === 0 || (o.value >= 100_000 && o.value <= 8_000_000)));
});

for (const target of TARGETS) describe(`réglages (${target})`, () => {
  /** Projection en cours avec les réglages donnés (défauts du manifeste pour le reste). */
  const projecting = (settings = {}, o = {}) => {
    const rig = new Rig({ target, settings, ...o }).start();
    rig.advance(1000);
    rig.network(true).connect("ctl").tcp("ctl", HB);
    rig.advance(100);
    rig.connect("beat").connect("vid");
    rig.frame({ key: true });
    return rig;
  };
  const requests = (rig) => rig.framesLog.filter((f) => !f.stop);

  test("défauts du manifeste : 10 images/s, débit automatique, bandeaux de la 800X", () => {
    const rig = projecting();
    const f = rig.frames;
    assert.deepEqual({ w: f.width, h: f.height, fps: f.fps, bitrate: f.bitrate, insets: f.insets },
      { w: 600, h: 1024, fps: 10, bitrate: undefined, insets: { top: 115, bottom: 91, left: 0, right: 0 } });
    assert.deepEqual(rig.refused, []);
  });

  test("réglages choisis avant le départ : appliqués à la première demande d'images", () => {
    const rig = projecting({ fps: 20, bitrate: 3_000_000, insetTop: 100, insetBottom: 80 });
    const f = rig.frames;
    assert.deepEqual({ fps: f.fps, bitrate: f.bitrate, insets: f.insets }, { fps: 20, bitrate: 3_000_000, insets: { top: 100, bottom: 80, left: 0, right: 0 } });
    assert.equal(requests(rig).length, 1);
    assert.deepEqual(rig.refused, []);
  });

  test("450 Rally : dalle paysage, en-tête et images en 1024 × 600, bandeaux ignorés s'ils ne laissent rien", () => {
    const rig = projecting({ screen: "450", insetTop: 300, insetBottom: 300 });
    assert.equal(rig.hex("vid")[0].slice(-8), "04000258");
    assert.deepEqual({ w: rig.frames.width, h: rig.frames.height, insets: rig.frames.insets }, { w: 1024, h: 600, insets: undefined });
    assert.deepEqual(rig.refused, []);
  });

  test("450 Rally sans toucher aux bandeaux : ceux de la 800X ne sont pas appliqués", () => {
    const rig = projecting({ screen: "450" });
    assert.deepEqual({ w: rig.frames.width, h: rig.frames.height, insets: rig.frames.insets }, { w: 1024, h: 600, insets: undefined });
    // Bandeaux choisis par le motard pour sa 450 : respectés.
    const own = projecting({ screen: "450", insetTop: 40, insetBottom: 30 });
    assert.deepEqual(own.frames.insets, { top: 40, bottom: 30, left: 0, right: 0 });
    // Retour à la 800X : ses bandeaux reviennent.
    rig.setSettings({ screen: "800x" });
    rig.hangup("vid").connect("vid");
    assert.deepEqual(rig.frames.insets, { top: 115, bottom: 91, left: 0, right: 0 });
  });

  test("changement en roulant : une nouvelle demande d'images, et une seule", () => {
    const rig = projecting();
    rig.setSettings({ fps: 15 });
    assert.equal(requests(rig).length, 2);
    assert.equal(rig.frames.fps, 15);
    rig.setSettings({ bitrate: 1_500_000 });
    assert.equal(rig.frames.bitrate, 1_500_000);
    rig.setSettings({ insetTop: 120 });
    assert.equal(rig.frames.insets.top, 120);
    assert.equal(requests(rig).length, 4);
    // Retour au débit automatique : le champ disparaît de la demande.
    rig.setSettings({ bitrate: 0 });
    assert.equal(rig.frames.bitrate, undefined);
    assert.deepEqual(rig.refused, []);
  });

  test("réglages renvoyés sans changement : aucune nouvelle demande (l'encodeur n'est pas relancé)", () => {
    const rig = projecting({ fps: 15 });
    rig.setSettings({ fps: 15 }).setSettings({});
    assert.equal(requests(rig).length, 1);
  });

  test("changement hors projection : mémorisé, appliqué à l'ouverture de la vidéo", () => {
    const rig = new Rig({ target, settings: {} }).start();
    rig.advance(1000);
    rig.setSettings({ fps: 25 });
    assert.equal(rig.framesLog.length, 0);
    rig.network(true).connect("ctl").connect("vid");
    assert.equal(rig.frames.fps, 25);
  });

  test("changement d'écran pendant la projection : la taille en cours reste, la nouvelle vaut à la reconnexion", () => {
    const rig = projecting();
    rig.setSettings({ screen: "450", insetTop: 0, insetBottom: 0 });
    assert.deepEqual({ w: rig.frames.width, h: rig.frames.height }, { w: 600, h: 1024 });   // l'écran a reçu l'en-tête 600 × 1024
    assert.ok(rig.logs.some((l) => /taille d'écran changée/.test(l.text)));
    rig.hangup("vid").connect("vid");
    assert.equal(rig.hex("vid").at(-1).slice(-8), "04000258");
    assert.deepEqual({ w: rig.frames.width, h: rig.frames.height }, { w: 1024, h: 600 });
    assert.deepEqual(rig.refused, []);
  });

  test("journal détaillé : allumé et éteint par le réglage, sans relancer l'encodeur", () => {
    const rig = projecting();
    rig.notify({ msg_id: 42 });
    assert.ok(!rig.logs.some((l) => l.text.startsWith("← ")));
    rig.setSettings({ debug: true });
    rig.notify({ msg_id: 42 });
    assert.ok(rig.logs.some((l) => l.text === '← {"msg_id":42}'));
    const n = rig.logs.length;
    rig.setSettings({ debug: false });
    rig.notify({ msg_id: 43 });
    assert.ok(!rig.logs.slice(n).some((l) => l.text.startsWith("← ")));
    assert.equal(requests(rig).length, 1);
  });

  test("valeurs hors limites ou d'un autre type : bornées ou ignorées, jamais d'erreur", () => {
    const rig = projecting();
    // DashLink ne donne que des valeurs valides ; un module doit quand même tenir face à n'importe quoi.
    rig.send({ type: "settings", settings: { fps: 500, bitrate: 50, screen: "inconnu", insetTop: -5, insetBottom: 9999, debug: "oui" } });
    const f = rig.frames;
    assert.deepEqual({ w: f.width, h: f.height, fps: f.fps, bitrate: f.bitrate }, { w: 600, h: 1024, fps: 30, bitrate: 100_000 });
    assert.equal(f.insets.top, 0);
    assert.equal(f.insets.bottom, 400);
    rig.send({ type: "settings", settings: { fps: 0, bitrate: "3000000", insetTop: "x" } }, { type: "settings" }, { type: "settings", settings: null }, { type: "settings", settings: "x" });
    assert.equal(rig.frames.fps, 30);
    assert.equal(rig.logs.filter((l) => l.level === "error").length, 0);
    assert.deepEqual(rig.refused, []);
  });

  test("DashLink sans réglages (avant la 376) : les valeurs du code servent", () => {
    const rig = new Rig({ target }).start();
    rig.advance(1000);
    rig.network(true).connect("ctl").connect("vid");
    assert.equal(rig.frames.fps, 10);
    assert.deepEqual(rig.frames.insets, { top: 115, bottom: 91, left: 0, right: 0 });
  });
});

test("copie d'essai avec journal forcé (push --debug) : le réglage ne l'éteint pas", () => {
  const rig = new Rig({ settings: {} });
  assert.equal(rig.eval("DEBUG_FORCED"), false);
  // Le drapeau est lu au chargement : on rejoue le fragment avec CFG.debug déjà vrai, comme dans la copie d'essai.
  rig.eval("CFG.debug = true");
  const code = fs.readFileSync(path.join(ROOT, "src", "62-settings.js"), "utf8").replace("const DEBUG_FORCED = CFG.debug;", "CFG.__forced = CFG.debug;").replace(/DEBUG_FORCED/g, "CFG.__forced").replace(/^(?:const SCREENS|const INSETS_800X|let screenKey)[^\n]*\n/gm, "");
  rig.eval(code);
  rig.start();
  assert.equal(rig.eval("CFG.debug"), true);
});
