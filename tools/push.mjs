#!/usr/bin/env node
/**
 * Envoie module/ dans l'Atelier des modules de DashLink (adb, débogage USB).
 * Usage : node tools/push.mjs [--debug]     --debug : copie avec le journal détaillé allumé (CFG.debug), sans toucher aux sources
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const debug = process.argv.includes("--debug");
const dest = "/sdcard/Android/data/dev.dashlink.app/files/modules-dev/kove";
let moto = path.join(ROOT, "module", "moto.js");
if (debug) {
  const code = fs.readFileSync(moto, "utf8");
  if (!code.includes("  debug: false,")) { console.error("✖ « debug: false, » introuvable dans module/moto.js"); process.exit(1); }
  moto = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "kove-push-")), "moto.js");
  fs.writeFileSync(moto, code.replace("  debug: false,", "  debug: true,"));
}
const adb = (...args) => execFileSync("adb", args, { stdio: "inherit" });
try {
  adb("shell", "mkdir", "-p", dest);
  adb("push", path.join(ROOT, "module", "manifest.json"), moto, dest + "/");
  console.log(`✓ module envoyé dans ${dest}` + (debug ? " (journal détaillé allumé)" : ""));
} catch (e) {
  console.error("✖ envoi impossible : " + (e.code === "ENOENT" ? "adb introuvable (installe les platform-tools d'Android et ajoute-les au PATH)" : "vérifie que le téléphone est branché, débogage USB autorisé (adb devices)"));
  process.exit(1);
}
