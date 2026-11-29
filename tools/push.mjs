#!/usr/bin/env node
/**
 * Envoie module/ dans l'Atelier des modules de DashLink (adb, débogage USB).
 * Usage : node tools/push.mjs [--debug] [--set clé=valeur]…
 *   --debug            copie avec le journal détaillé allumé (CFG.debug)
 *   --set fps=10       copie avec un réglage numérique de CFG changé, pour un essai (fps, bitrate, wifiBeatMs…)
 * Les sources et module/moto.js ne sont jamais modifiés : seule la copie envoyée l'est.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const stop = (m) => { console.error("✖ " + m); process.exit(1); };
const dest = "/sdcard/Android/data/dev.dashlink.app/files/modules-dev/kove";

/** Réglages à changer dans la copie : nom → valeur (texte JavaScript). */
const changes = new Map();
if (args.includes("--debug")) changes.set("debug", "true");
for (let i = 0; i < args.length; i++) {
  if (args[i] !== "--set") continue;
  const m = /^([A-Za-z]\w*)=(-?\d+(?:\.\d+)?)$/.exec(args[++i] ?? "");
  if (!m) stop("--set attend clé=nombre (ex. --set fps=10)");
  changes.set(m[1], m[2]);
}

let moto = path.join(ROOT, "module", "moto.js");
if (changes.size) {
  let code = fs.readFileSync(moto, "utf8");
  for (const [key, value] of changes) {
    // Une ligne « clé: valeur, » de CFG, au début du fichier (réglage simple, pas un objet).
    const line = new RegExp(`^(  ${key}: )(?:true|false|-?\\d+(?:\\.\\d+)?)(,.*)$`, "m");
    if (!line.test(code)) stop(`réglage « ${key} » introuvable dans CFG (module/moto.js)`);
    code = code.replace(line, `$1${value}$2`);
  }
  moto = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "kove-push-")), "moto.js");
  fs.writeFileSync(moto, code);
}

const adb = (...a) => execFileSync("adb", a, { stdio: "inherit" });
try {
  adb("shell", "mkdir", "-p", dest);
  adb("push", path.join(ROOT, "module", "manifest.json"), moto, dest + "/");
  console.log(`✓ module envoyé dans ${dest}` + (changes.size ? ` (${[...changes].map(([k, v]) => `${k} = ${v}`).join(", ")})` : ""));
} catch (e) {
  stop("envoi impossible : " + (e.code === "ENOENT" ? "adb introuvable (installe les platform-tools d'Android et ajoute-les au PATH)" : "vérifie que le téléphone est branché, débogage USB autorisé (adb devices)"));
}
