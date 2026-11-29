// Kit réel : le module construit passe check, pack et replay de dashlink-kit, sans action refusée.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { ROOT, KIT_CLI } from "../helpers/rig.mjs";
import { build } from "../../tools/build.mjs";

const MODULE = path.join(ROOT, "module");
const cli = (cwd, ...args) => execFileSync(process.execPath, [KIT_CLI, ...args], { cwd, encoding: "utf8" });

test("module/moto.js est à jour avec src/", () => {
  assert.equal(fs.readFileSync(path.join(MODULE, "moto.js"), "utf8").replace(/\r\n/g, "\n"), build());
});

test("le module construit reste un script classique sans API absente du bac à sable", () => {
  const code = build();
  for (const banned of [/\bimport\s/, /\bexport\s/, /\brequire\(/, /new TextEncoder|new TextDecoder/, /setTimeout\(|setInterval\(/, /\bfetch\(/, /Math\.random/]) assert.doesNotMatch(code, banned);
  assert.equal((code.match(/^'use strict';$/gm) ?? []).length, 1);
});

test("check : contrat 2, ce que le motard verra", () => {
  const r = cli(ROOT, "check", MODULE);
  assert.match(r, /✓ Kove \(ThinkerRide\) \d+\.\d+\.\d+ \(io\.github\.hatles\.kove\)/);
  assert.match(r, /Lire et écrire 8 caractéristiques Bluetooth/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(MODULE, "manifest.json"), "utf8")).api, 2);
});

test("qr : le QR code ThinkerRide est lu, celui de l'appli de la marque refusé", () => {
  const ok = "✓ Wi-Fi « CQKY_1a2b3c4d5 », mot de passe de 8 caractères";
  assert.ok(cli(ROOT, "qr", MODULE, "http://g.thinkerride.com?CQKY_1a2b3c4d5&12345678&ap=1").includes(ok));
  assert.ok(cli(ROOT, "qr", MODULE, "CQKY_1a2b3c4d5&12345678&ap=1").includes(ok));
  assert.match(cli(ROOT, "qr", MODULE, "http://g.thinkerride.com?ssid=CQKY_1a2b3c4d5&pwd=12345678&ap=1"), /sous le nom « CQKY_1a2b3c4d5 »/);
  assert.throws(() => execFileSync(process.execPath, [KIT_CLI, "qr", MODULE, "http://g.thinkerride.com/download"], { encoding: "utf8", stdio: "pipe" }));
});

test("pack : seulement manifest.json et moto.js", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kove-pack-"));
  try {
    cli(tmp, "pack", MODULE, path.join(tmp, "kove.dlx"));
    const dlx = fs.readdirSync(tmp).filter((f) => f.endsWith(".dlx"));
    assert.equal(dlx.length, 1);
    // Lecture du répertoire central du zip : noms des fichiers.
    const b = fs.readFileSync(path.join(tmp, dlx[0])), names = [];
    for (let i = 0; i + 46 <= b.length; i++) if (b.readUInt32LE(i) === 0x02014b50) names.push(b.subarray(i + 46, i + 46 + b.readUInt16LE(i + 28)).toString("utf8"));
    assert.deepEqual(names.sort(), ["manifest.json", "moto.js"]);
    assert.ok(zlib && b.length < 64 * 1024);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("replay : session BLE d'exemple, appairage et battements, rien de refusé", () => {
  const r = cli(ROOT, "replay", MODULE, path.join(ROOT, "test", "fixtures", "capture-ble.txt"));
  assert.match(r, /contrat 2/);
  assert.match(r, /liaison ble ouverte \(ble\)/);
  assert.match(r, /écran Kove relié : service e0ff-3c17, MTU 512/);
  assert.match(r, /écran : système 2\.0\.4, build 260228/);
  assert.match(r, /→ ble 0000ffe1 {2}7b226d73675f6964223a32372c2266756e63223a2250414952/);   // get_pairinfo
  assert.ok((r.match(/7b226d73675f6964223a32352c226d73675f74797065223a3234/g) ?? []).length >= 2);   // battements
  assert.doesNotMatch(r, /REFUSÉ|✖|module arrêté|lent :/);
  assert.match(r, /Module resté en marche/);
});

test("replay : projection (Wi-Fi tardif, trois écoutes, écho, images), rien de refusé", () => {
  const r = cli(ROOT, "replay", MODULE, path.join(ROOT, "test", "fixtures", "capture-projection.txt"), "--full");
  assert.match(r, /rejoint après le démarrage/);
  for (const [ch, port] of [["ctl", 17818], ["vid", 15456], ["beat", 15457]]) assert.match(r, new RegExp(`écoute ${ch} sur 192\.168\.10\.20:${port}`));
  assert.match(r, /→ ctl {2}eefd00000026/);                                   // TUC GET à la connexion
  assert.equal((r.match(/→ ctl {2}020100000000\n/g) ?? []).length, 4);         // un écho par battement de l'écran
  assert.match(r, /→ ctl {2}01010000000001170000000400000002011200000100/);    // séquence d'activation
  assert.match(r, /→ vid {2}616e64726f6964(00){58}02580400\n/);                // en-tête de 69 octets
  assert.match(r, /images demandées : 600×1024, 10\/s, h264/);
  assert.match(r, /ÉTAT connecté : Écran Kove : guidage affiché/);
  assert.doesNotMatch(r, /REFUSÉ|✖|module arrêté|lent :/);
  assert.match(r, /Module resté en marche/);
});

test("check et replay : les réglages du manifeste sont listés, et pris en compte par le module", () => {
  const c = cli(ROOT, "check", MODULE);
  for (const id of ["fps", "bitrate", "screen", "insetTop", "insetBottom", "debug"]) assert.ok(c.includes(`(${id})`), id);
  const r = cli(ROOT, "replay", MODULE, path.join(ROOT, "test", "fixtures", "capture-projection.txt"), "--quiet", "--reglages", '{"fps":20,"bitrate":1500000}');
  assert.ok(r.includes("images demandées : 600×1024, 20/s, h264"));
  assert.ok(!/REFUSÉ|module arrêté/.test(r));
});
