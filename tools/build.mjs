#!/usr/bin/env node
/**
 * Assemble src/*.js (par ordre de nom) en module/moto.js : un seul script classique, lisible, sans dépendance.
 *   node tools/build.mjs            écrit module/moto.js
 *   node tools/build.mjs --check    échoue si module/moto.js n'est pas à jour
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src"), OUT = path.join(ROOT, "module", "moto.js");

/** Fragments de src/, triés : c'est aussi l'ordre de chargement des tests. */
export function fragments() {
  return fs.readdirSync(SRC).filter((f) => f.endsWith(".js")).sort().map((f) => ({ name: f, file: path.join(SRC, f), code: fs.readFileSync(path.join(SRC, f), "utf8").replace(/\r\n/g, "\n") }));
}

export function build() {
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, "module", "manifest.json"), "utf8")).version;
  const head = `/*\n * Pilote d'écran DashLink pour les Kove (écrans ThinkerRide), version ${version}.\n * Fichier généré par tools/build.mjs à partir de src/ : modifie les sources, pas ce fichier.\n */\n'use strict';\n`;
  const body = fragments().map((f) => `\n// ======== src/${f.name} ========\n` + f.code.replace(/^'use strict';\n/, "").trimEnd() + "\n").join("");
  return head + body;
}

const main = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (main) {
  const code = build();
  if (process.argv.includes("--check")) {
    const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8").replace(/\r\n/g, "\n") : "";
    if (current !== code) { console.error("✖ module/moto.js n'est pas à jour : lance « node tools/build.mjs »"); process.exit(1); }
    console.log("✓ module/moto.js à jour");
  } else {
    fs.writeFileSync(OUT, code);
    console.log(`✓ module/moto.js : ${fragments().length} fragments, ${(Buffer.byteLength(code) / 1024).toFixed(1)} Ko`);
  }
}
