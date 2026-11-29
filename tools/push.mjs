#!/usr/bin/env node
/** Envoie module/ dans l'Atelier des modules de DashLink (adb, débogage USB). Usage : node tools/push.mjs [dossier] */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dest = "/sdcard/Android/data/dev.dashlink.app/files/modules-dev/" + (process.argv[2] ?? "kove");
const adb = (...args) => execFileSync("adb", args, { stdio: "inherit" });
try {
  adb("shell", "mkdir", "-p", dest);
  adb("push", path.join(ROOT, "module", "manifest.json"), path.join(ROOT, "module", "moto.js"), dest + "/");
  console.log(`✓ module envoyé dans ${dest}`);
} catch (e) {
  console.error("✖ envoi impossible : " + (e.code === "ENOENT" ? "adb introuvable (installe les platform-tools d'Android et ajoute-les au PATH)" : "vérifie que le téléphone est branché, débogage USB autorisé (adb devices)"));
  process.exit(1);
}
